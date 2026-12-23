// 수동 승인 데스크 (approval.enabled일 때만 — 기본은 자동 검증): 로그인한 승인자가 staging에 '지금 설치된' SHA를 직접 써 보고 OK/NG를 누른다.
// 서버는 요청의 SHA가 서명된 관측으로 확인된 현재 설치 SHA와 같을 때만 기록한다 (오래된 화면에서 누른 승인을 막는다).
// 세션은 DB에 저장해 재시작 뒤에도 유지되고, 쿠키(HttpOnly·SameSite=Strict, HTTPS면 Secure)
// + CSRF 토큰 + Origin·Host 검사로 다른 사이트에서 대신 누르는 것을 막는다.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import express, { type Request, type Response } from 'express'
import type { ApprovalRecord, ApprovalStatus } from '../shared/types'
import type { MonitorConfig } from './config'
import type { SessionRecord, Store } from './db'
import type { ResolvedEnv } from './engine'
import { createRateLimiter } from './rateLimit'

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const
const SESSION_MS = 12 * 60 * 60_000
const FAIL_WINDOW_MS = 10 * 60_000
const FAIL_LIMIT = 5
const COOKIE = 'px_session'
const DUMMY_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) => (err ? reject(err) : resolve(key))))
}

/** 승인자 비밀번호 해시 만들기 (scripts/approver.ts에서 쓴다) */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${(await scryptAsync(password, salt)).toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split('$')
  if (!saltHex || !hashHex) return false
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'))
  const expected = Buffer.from(hashHex, 'hex')
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

/** 세션에 묶어 둘 비밀번호 해시의 지문 */
const credentialOf = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('hex')

function cookieValue(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null
  }
  return null
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export interface ApprovalDeps {
  config: MonitorConfig
  store: Store
  now: () => Date
  /** 최신 판정의 환경 상태 */
  environments: () => readonly ResolvedEnv[]
  /** 저장된 승인 기록 (오래된 것 → 최신) */
  approvals: () => readonly (ApprovalRecord & { repo: string })[]
  /** 서버가 듣는 포트 (Host 기본 허용 목록) */
  port: number
}

export interface ApprovalDesk {
  router: express.Router
  status(req: Request): ApprovalStatus
  /** 상태를 바꾸는 요청인지 검사: 허용된 Host + 같은 출처 Origin. 문제가 있으면 이유 */
  trusted(req: Request): string | null
  /** 로그인 세션이 있고 CSRF 토큰이 맞으면 승인자 이름 */
  actorWithCsrf(req: Request): string | null
  /** Host 헤더가 허용 목록에 있는지 (Origin이 없는 조회 요청용) */
  hostAllowed(req: Request): boolean
  /** 유효한 로그인 세션이 있는지 (조회 요청용) */
  loggedIn(req: Request): boolean
}

export function createApprovalDesk(deps: ApprovalDeps): ApprovalDesk {
  const { config, store, now } = deps
  // 로그인 실패 기록은 메모리 내 잠금(10분·이름별)이다. 재시작하면 초기화되지만
  // 세션 자체는 DB에 있어 재시작 뒤에도 유지된다.
  const failures = new Map<string, number[]>()
  // IP별 로그인 시도 제한 — 이름만 바꿔 가며 대입하는 것을 막는다
  const loginIpLimiter = createRateLimiter({ windowMs: FAIL_WINDOW_MS, max: 30 })
  const allowedHosts = new Set(config.approval.allowedHosts?.length
    ? config.approval.allowedHosts
    : [`127.0.0.1:${deps.port}`, `localhost:${deps.port}`])

  const sessionOf = (req: Request): SessionRecord | null => {
    const id = cookieValue(req.get('cookie'), COOKIE)
    if (!id) return null
    const s = store.getSession(id)
    if (!s) return null
    // 만료됐거나, 계정이 지워졌거나, 비밀번호가 바뀐 세션은 끊는다
    const approver = config.approval.approvers.find((a) => a.name === s.actor)
    if (s.expiresAt <= now().getTime() || !approver || s.credential !== credentialOf(approver.passwordHash)) {
      store.deleteSession(id)
      return null
    }
    return s
  }

  // Secure 쿠키는 HTTPS에서만 의미가 있고, 평문 HTTP에서는 브라우저가
  // 아예 저장하지 않아 로그인이 안 된다. 그래서 HTTPS 요청일 때만 붙인다.
  const cookieFlags = (req: Request) => (req.secure ? '; Secure' : '')

  /** 상태를 바꾸는 요청: 허용된 Host + 같은 출처 Origin */
  const trustedRequest = (req: Request): string | null => {
    const host = req.get('host')
    if (!host || !allowedHosts.has(host)) return '허용되지 않은 Host'
    const origin = req.get('origin')
    if (!origin) return 'Origin 헤더 필요'
    try {
      if (new URL(origin).host !== host) return '다른 출처의 요청'
    } catch {
      return 'Origin 형식 오류'
    }
    const site = req.get('sec-fetch-site')
    if (site && site !== 'same-origin') return '다른 출처의 요청'
    return null
  }

  const target = () => {
    const env = deps.environments().find((e) => e.env === config.approval.env && e.sha)
    return env ? { repo: env.repo, sha: env.sha!, observedAt: env.observedAt, fresh: env.fresh } : null
  }

  const status = (req: Request): ApprovalStatus => {
    const t = target()
    const all = deps.approvals().filter((a) => a.env === config.approval.env)
    const s = sessionOf(req)
    return {
      enabled: config.approval.enabled,
      env: config.approval.env,
      target: t,
      decided: t ? [...all].reverse().find((a) => a.sha === t.sha && a.repo === t.repo) ?? null : null,
      recent: [...all].reverse().slice(0, 5).map(({ repo: _repo, ...a }) => a),
      session: s ? { actor: s.actor, csrf: s.csrf } : null,
    }
  }

  const router = express.Router()
  router.use(express.json({ limit: '4kb' }))
  // 수동 승인이 꺼져 있어도 승인자 계정이 있으면 로그인·로그아웃은 연다.
  // 로그인은 저장소 연결·해제(외부에서 열린 모니터)에도 쓰이기 때문이다. 승인(/decide)·상태 조회만 막는다.
  router.use((req, res, next) => {
    const sessionPath = req.method === 'POST' && (req.path === '/login' || req.path === '/logout')
    if (!config.approval.enabled && !(sessionPath && config.approval.approvers.length > 0)) return void res.status(404).json({ error: '수동 승인이 꺼져 있음 (자동 검증 사용 중)' })
    next()
  })

  router.get('/', (req, res) => {
    res.json(status(req))
  })

  router.post('/login', async (req: Request, res: Response) => {
    const bad = trustedRequest(req)
    if (bad) return void res.status(403).json({ error: bad })
    if (!loginIpLimiter.allow(req.ip ?? '')) return void res.status(429).json({ error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.' })
    const name = typeof req.body?.name === 'string' ? req.body.name : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    const limiterKey = `${req.ip}|${name}`
    const t = now().getTime()
    const recent = (failures.get(limiterKey) ?? []).filter((x) => t - x < FAIL_WINDOW_MS)
    if (recent.length >= FAIL_LIMIT) return void res.status(429).json({ error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.' })

    // 비밀번호 확인(비동기) 전에 실패로 먼저 세어 둔다. 확인 뒤에 세면 동시에 보낸 요청이 잠금을 지나친다.
    // 성공하면 아래에서 지운다.
    failures.set(limiterKey, [...recent, t])
    const approver = config.approval.approvers.find((a) => a.name === name)
    // 없는 이름도 같은 시간이 걸리게 한다
    const ok = await verifyPassword(password, approver?.passwordHash ?? DUMMY_HASH) && !!approver
    if (!ok) return void res.status(401).json({ error: '이름 또는 비밀번호가 틀렸습니다' })
    failures.delete(limiterKey)
    const id = randomBytes(32).toString('base64url')
    const session: SessionRecord = { id, actor: approver!.name, csrf: randomBytes(24).toString('base64url'), expiresAt: t + SESSION_MS, credential: credentialOf(approver!.passwordHash) }
    store.saveSession(session)
    store.deleteExpiredSessions(t)
    res.setHeader('Set-Cookie', `${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${SESSION_MS / 1000}${cookieFlags(req)}`)
    res.json({ actor: session.actor, csrf: session.csrf })
  })

  router.post('/logout', (req, res) => {
    // 로그아웃도 상태를 바꾸는 요청이라 Host·Origin 검사를 받는다.
    // 다른 사이트가 몰래 로그아웃시키는 것을 막는다.
    const bad = trustedRequest(req)
    if (bad) return void res.status(403).json({ error: bad })
    const id = cookieValue(req.get('cookie'), COOKIE)
    if (id) store.deleteSession(id)
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0${cookieFlags(req)}`)
    res.json({ ok: true })
  })

  router.post('/decide', (req: Request, res: Response) => {
    const bad = trustedRequest(req)
    if (bad) return void res.status(403).json({ error: bad })
    const s = sessionOf(req)
    if (!s) return void res.status(401).json({ error: '로그인이 필요합니다' })
    if (!sameText(req.get('x-px-csrf') ?? '', s.csrf)) return void res.status(403).json({ error: 'CSRF 토큰 불일치' })

    const { sha, decision, comment } = (req.body ?? {}) as Record<string, unknown>
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) return void res.status(400).json({ error: 'sha 형식 오류' })
    if (decision !== 'ok' && decision !== 'ng') return void res.status(400).json({ error: 'decision은 ok 또는 ng' })
    if (comment !== undefined && comment !== null && (typeof comment !== 'string' || comment.length > 500)) return void res.status(400).json({ error: '메모는 500자까지' })
    if (decision === 'ng' && !(typeof comment === 'string' && comment.trim())) return void res.status(400).json({ error: '반려할 때는 이유를 적어 주세요' })

    const t = target()
    if (!t) return void res.status(409).json({ error: `${config.approval.env}에 설치된 SHA가 관측되지 않았습니다` })
    if (!t.fresh) return void res.status(409).json({ error: `${config.approval.env} 관측이 끊겼습니다. 에이전트를 확인하세요` })
    if (t.sha !== sha) return void res.status(409).json({ error: '화면의 SHA가 현재 설치된 SHA와 다릅니다. 새로고침하세요' })

    const at = now().toISOString()
    store.insertEvent({
      source: 'human',
      dedupKey: `approval:${config.approval.env}:${sha}:${s.actor}:${at}`,
      type: 'approval',
      actor: s.actor,
      repo: t.repo,
      occurredAt: at,
      receivedAt: at,
      payload: JSON.stringify({ env: config.approval.env, sha, decision, comment: typeof comment === 'string' && comment.trim() ? comment.trim() : null }),
    })
    res.json({ ok: true, at })
  })

  const actorWithCsrf = (req: Request): string | null => {
    const s = sessionOf(req)
    if (!s || !sameText(req.get('x-px-csrf') ?? '', s.csrf)) return null
    return s.actor
  }

  const hostAllowed = (req: Request) => allowedHosts.has(req.get('host') ?? '')

  return { router, status, trusted: trustedRequest, actorWithCsrf, hostAllowed, loggedIn: (req) => sessionOf(req) !== null }
}
