// 서명 검사대: 관측 에이전트 제출과 GitHub 웹훅을 받아 서명을 검증한 뒤에만 이벤트로 저장한다.
// 검증 실패는 이유와 함께 기록되어 화면의 경비원이 막아 낸 봉투로 보인다 (비밀값·본문은 남기지 않는다).
import express, { type Request, type Response } from 'express'
import { createHash } from 'node:crypto'
import type { ObservationSubmission, SecurityStatus, WorkSubmission } from '../shared/types'
import {
  HEADER_GITHUB_SIGNATURE, HEADER_KEY_ID, HEADER_SIGNATURE, HEADER_TIMESTAMP,
  hmacSha256Hex, signatureMatches,
} from '../shared/sign'
import type { MonitorConfig } from './config'
import type { Store } from './db'
import { saveWork } from './work'
import { createRateLimiter, type RateLimiter } from './rateLimit'

const BODY_LIMIT = '64kb'
const RECENT_LIMIT = 20
const SHA = /^[0-9a-f]{40}$/

export interface SecurityLog {
  record(entry: SecurityStatus['recent'][number]): void
  status(): SecurityStatus
}

export function createSecurityLog(): SecurityLog {
  let accepted = 0
  let rejected = 0
  const recent: SecurityStatus['recent'] = []
  return {
    record(entry) {
      if (entry.ok) accepted++
      else rejected++
      recent.unshift(entry)
      if (recent.length > RECENT_LIMIT) recent.pop()
    },
    status: () => ({ accepted, rejected, recent: [...recent] }),
  }
}

export interface IngestDeps {
  config: MonitorConfig
  store: Store
  security: SecurityLog
  now: () => Date
  /** 비밀값 조회 (기본 process.env). 테스트·데모에서 바꾼다 */
  secret?: (envName: string) => string | undefined
  /** 기본 브랜치 push 웹훅을 받으면 재동기화를 앞당긴다 */
  onPush?: (repo: string) => void
  /** IP별 속도 제한 (기본: 1분 60회). 테스트에서 낮춰 쓸 수 있다 */
  rateLimit?: { windowMs: number; max: number }
}

type Verdict = { ok: true; duplicate?: boolean } | { ok: false; status: number; reason: string }

function isIsoDate(s: unknown): s is string {
  return typeof s === 'string' && s.length <= 40 && !Number.isNaN(Date.parse(s))
}

export function validateObservation(raw: unknown): ObservationSubmission | string {
  if (!raw || typeof raw !== 'object') return '본문이 객체가 아님'
  const b = raw as Record<string, unknown>
  if (b.kind !== 'observation') return 'kind는 observation이어야 함'
  if (!Number.isSafeInteger(b.seq) || (b.seq as number) <= 0) return 'seq는 양의 정수여야 함'
  if (typeof b.env !== 'string' || typeof b.repo !== 'string') return 'env·repo 필수'
  if (typeof b.sha !== 'string' || !SHA.test(b.sha)) return 'sha는 40자리 소문자 hex'
  if (!isIsoDate(b.observed_at)) return 'observed_at 형식 오류'
  const extra = Object.keys(b).filter((k) => !['kind', 'seq', 'env', 'repo', 'sha', 'observed_at'].includes(k))
  if (extra.length) return `알 수 없는 필드: ${extra.join(',')}`
  return b as unknown as ObservationSubmission
}

export function validateWork(raw: Record<string, unknown>): WorkSubmission | string {
  const onlyKeys = (o: object, keys: string[]) => Object.keys(o).every((k) => keys.includes(k))
  const isCount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0
  if (!Number.isSafeInteger(raw.seq) || (raw.seq as number) <= 0) return 'seq는 양의 정수여야 함'
  if (typeof raw.env !== 'string' || typeof raw.repo !== 'string') return 'env·repo 필수'
  if (!isIsoDate(raw.observed_at)) return 'observed_at 형식 오류'
  const valid = onlyKeys(raw, ['kind', 'seq', 'env', 'repo', 'branches', 'observed_at'])
    && Array.isArray(raw.branches) && raw.branches.length <= 50
    && raw.branches.every((b) => b && typeof b === 'object' && onlyKeys(b, ['name', 'sha', 'committed_at', 'unpushed', 'changed'])
      && typeof b.name === 'string' && b.name.length > 0 && b.name.length <= 250
      && typeof b.sha === 'string' && SHA.test(b.sha) && isIsoDate(b.committed_at) && isCount(b.unpushed) && isCount(b.changed))
  return valid ? raw as unknown as WorkSubmission : '로컬 작업 형식 오류'
}

export function createIngestRouter(deps: IngestDeps): express.Router {
  const { config, store, security, now } = deps
  const secretOf = deps.secret ?? ((name: string) => process.env[name])
  const router = express.Router()
  const raw = express.raw({ type: () => true, limit: BODY_LIMIT })

  const reject = (res: Response, channel: 'agent' | 'github', keyId: string | null, status: number, reason: string) => {
    security.record({ at: now().toISOString(), channel, ok: false, keyId, reason })
    res.status(status).json({ error: reason })
  }

  // 서명 검사를 하기 전에 IP별 속도 제한을 건다. 서명이 틀린 요청을
  // 무한히 보내 CPU(HMAC)·DB를 태우는 것을 막는다. 에이전트는 60초에
  // 1번, 웹훅은 이벤트가 있을 때만 오므로 1분 60회는 넉넉하다.
  const limiter: RateLimiter = createRateLimiter(deps.rateLimit ?? { windowMs: 60_000, max: 60 })
  const limited = (req: Request, res: Response, channel: 'agent' | 'github'): boolean => {
    if (limiter.allow(req.ip ?? '')) return false
    reject(res, channel, null, 429, '요청이 너무 많습니다. 잠시 후 다시 시도하세요.')
    return true
  } 


  // ---- 관측 에이전트 제출 ----
  router.post('/agent', raw, (req: Request, res: Response) => {
    if (limited(req, res, 'agent')) return
    const keyId = req.get(HEADER_KEY_ID) ?? null
    const ts = req.get(HEADER_TIMESTAMP)
    const sig = req.get(HEADER_SIGNATURE)
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)

    const key = config.agents.find((a) => a.keyId === keyId)
    if (!key) return reject(res, 'agent', keyId, 401, '등록되지 않은 키')
    const secret = secretOf(key.secretEnv)
    if (!secret) return reject(res, 'agent', keyId, 503, '서버에 키 비밀값이 설정되지 않음')

    const tsNum = Number(ts)
    if (!ts || !/^\d{10,13}$/.test(ts)) return reject(res, 'agent', keyId, 401, '타임스탬프 형식 오류')
    const tsMs = ts.length <= 10 ? tsNum * 1000 : tsNum
    if (Math.abs(now().getTime() - tsMs) > config.freshness.maxClockSkewSeconds * 1000) return reject(res, 'agent', keyId, 401, '타임스탬프 허용 범위 밖')

    const expected = hmacSha256Hex(secret, Buffer.concat([Buffer.from(`${ts}.`), body]))
    if (!signatureMatches(expected, sig)) return reject(res, 'agent', keyId, 401, '서명 불일치')

    let parsed: unknown
    try {
      parsed = JSON.parse(body.toString('utf8'))
    } catch {
      return reject(res, 'agent', keyId, 400, 'JSON 아님')
    }
    const isWork = !!parsed && (parsed as { kind?: unknown }).kind === 'work'
    const sub = isWork ? validateWork(parsed as Record<string, unknown>) : validateObservation(parsed)
    if (typeof sub === 'string') return reject(res, 'agent', keyId, 400, sub)
    if (sub.env !== key.env) return reject(res, 'agent', keyId, 403, `이 키는 ${key.env} 환경만 보고할 수 있음`)
    if (!config.repos.includes(sub.repo)) return reject(res, 'agent', keyId, 403, '감시 대상이 아닌 저장소')

    const seqKey = `seq:${key.keyId}`
    const lastSeq = Number(store.getMeta(seqKey) ?? 0)
    if (sub.seq <= lastSeq) return reject(res, 'agent', keyId, 409, '재전송된 제출 (seq)')

    const at = now().toISOString()
    // 에이전트 시계를 그대로 믿지 않는다: 관측 시각이 미래면 수신 시각으로 둔다
    const observedAt = Date.parse(sub.observed_at) > now().getTime() ? at : new Date(sub.observed_at).toISOString()
    if (sub.kind === 'work') {
      saveWork(store, sub, observedAt)
      store.setMeta(seqKey, String(sub.seq))
      security.record({ at, channel: 'agent', ok: true, keyId: key.keyId, reason: `${sub.env} 로컬 작업 ${sub.branches.length}건` })
      return void res.status(202).json({ ok: true })
    }
    // seq 검사는 getMeta → insert → setMeta 순서다. 이 핸들러는 동기라
    // 검사와 기록 사이에 다른 요청이 끼어들 수 없지만, 혹시 같은 seq가
    // 두 번 들어와도 dedupKey(obs:key:seq)가 두 번째 저장을 막는다.
    // 그 경우 202를 주지 않고 409로 거부한다 — 저장되지 않은 제출을
    // 받아들인 것으로 세면 안 되기 때문이다.
    const inserted = store.insertEvent({
      source: 'agent',
      dedupKey: `obs:${key.keyId}:${sub.seq}`,
      type: 'observation',
      actor: key.keyId,
      repo: sub.repo,
      occurredAt: observedAt,
      receivedAt: at,
      payload: JSON.stringify({ env: sub.env, sha: sub.sha, key_id: key.keyId, seq: sub.seq }),
    })
    if (inserted.duplicate) return reject(res, 'agent', keyId, 409, '재전송된 제출 (seq)')
    store.setMeta(seqKey, String(sub.seq))
    security.record({ at, channel: 'agent', ok: true, keyId: key.keyId, reason: `${sub.env} ${sub.sha.slice(0, 7)} 관측` })
    res.status(202).json({ ok: true })
  })

  // ---- GitHub 웹훅 ----
  router.post('/github', raw, (req: Request, res: Response) => {
    if (limited(req, res, 'github')) return
    const secretEnv = config.github.webhookSecretEnv
    const secret = secretEnv ? secretOf(secretEnv) : undefined
    if (!secret) return reject(res, 'github', null, 503, '웹훅 비밀값이 설정되지 않음')
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    if (!signatureMatches(hmacSha256Hex(secret, body), req.get(HEADER_GITHUB_SIGNATURE))) return reject(res, 'github', null, 401, '웹훅 서명 불일치')

    const event = req.get('x-github-event') ?? ''
    const delivery = req.get('x-github-delivery')
    // delivery가 없으면 dedupKey가 'gh:'로 고정돼 서로 다른 PR이 조용히
    // 유실된다. GitHub은 항상 delivery를 보내므로, 없으면 거부한다.
    if (!delivery) return reject(res, 'github', null, 400, 'x-github-delivery 헤더가 없습니다')
    let p: Record<string, any>
    try {
      p = JSON.parse(body.toString('utf8'))
    } catch {
      return reject(res, 'github', null, 400, 'JSON 아님')
    }
    const repo = p.repository?.full_name as string | undefined
    if (!repo || !config.repos.includes(repo)) return reject(res, 'github', null, 403, '감시 대상이 아닌 저장소')

    const at = now().toISOString()
    const verdict = storeWebhook(store, event, delivery, repo, p, at, body)
    if (!verdict.ok) return reject(res, 'github', null, verdict.status, verdict.reason)
    // 중복 재전송은 GitHub 재시도를 막으려고 2xx로 답하되, 저장하지 않고
    // accepted로 세지 않는다.
    if (verdict.duplicate) return res.status(200).json({ ok: true, duplicate: true })
    if (event === 'push' && p.ref === `refs/heads/${p.repository?.default_branch}`) deps.onPush?.(repo)
    security.record({ at, channel: 'github', ok: true, keyId: null, reason: `${event} 수신` })
    res.status(202).json({ ok: true })
  })

  return router
}

// GitHub 웹훅에는 타임스탬프가 없어 서명된 원본을 그대로 재전송하면 막을 수
// 없다. 그래서 두 겹으로 막는다: (1) x-github-delivery 기반 dedupKey,
// (2) occurredAt·본문 해시 기반 2차 dedup — delivery를 회전시켜도 같은
// 본문은 두 번 저장하지 않는다. 해시 표식은 meta에 남는다.
function webhookBodyKey(event: string, occurredAt: string, body: Buffer): string {
  const hash = createHash('sha256').update(event).update('\n').update(occurredAt).update('\n').update(body).digest('hex')
  return `gh-body:${hash}`
}

function storeWebhook(store: Store, event: string, delivery: string, repo: string, p: Record<string, any>, at: string, body: Buffer): Verdict {
  const base = { source: 'github' as const, repo, receivedAt: at }
  const seenBody = (occurredAt: string): boolean => store.getMeta(webhookBodyKey(event, occurredAt, body)) !== null
  const markBodySeen = (occurredAt: string): void => { store.setMeta(webhookBodyKey(event, occurredAt, body), at) }
  switch (event) {
    case 'ping':
    case 'push':
      return { ok: true }
    case 'pull_request': {
      const pr = p.pull_request
      if (!pr?.number) return { ok: false, status: 400, reason: 'pull_request 본문 없음' }
      const occurredAt = pr.updated_at ?? at
      if (seenBody(occurredAt)) return { ok: true, duplicate: true }
      const inserted = store.insertEvent({ ...base, dedupKey: `gh:${delivery}`, type: 'pull_request', actor: pr.user?.login ?? null, occurredAt, payload: JSON.stringify(pr) })
      if (inserted.duplicate) return { ok: true, duplicate: true }
      markBodySeen(occurredAt)
      return { ok: true }
    }
    case 'check_run': {
      const run = p.check_run
      if (!run?.id) return { ok: false, status: 400, reason: 'check_run 본문 없음' }
      const occurredAt = run.completed_at ?? run.started_at ?? at
      if (seenBody(occurredAt)) return { ok: true, duplicate: true }
      const prs = (run.pull_requests ?? []) as { number: number }[]
      let anyInserted = false
      for (const pr of prs) {
        const inserted = store.insertEvent({
          ...base,
          dedupKey: `gh:${delivery}:${pr.number}`,
          type: 'check_run',
          actor: null,
          occurredAt,
          payload: JSON.stringify({ id: run.id, name: run.name, status: run.status, conclusion: run.conclusion, pr_number: pr.number, pr_sha: run.head_sha }),
        })
        if (!inserted.duplicate) anyInserted = true
      }
      if (prs.length > 0 && !anyInserted) return { ok: true, duplicate: true }
      markBodySeen(occurredAt)
      return { ok: true }
    }
    case 'deployment_status': {
      // 성공한 배포만 '설치됨' 근거로 쓴다
      if (p.deployment_status?.state !== 'success') return { ok: true }
      const d = p.deployment
      if (!d?.id || !d.sha || !d.environment) return { ok: false, status: 400, reason: 'deployment 본문 없음' }
      const occurredAt = p.deployment_status.updated_at ?? at
      if (seenBody(occurredAt)) return { ok: true, duplicate: true }
      const inserted = store.insertEvent({ ...base, dedupKey: `gh:${delivery}`, type: 'deployment', actor: null, occurredAt, payload: JSON.stringify({ id: d.id, sha: d.sha, environment: d.environment }) })
      if (inserted.duplicate) return { ok: true, duplicate: true }
      markBodySeen(occurredAt)
      return { ok: true }
    }
    default:
      return { ok: true }
  }
}
