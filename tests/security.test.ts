import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { postSubmission, seqGenerator } from '../src/agent/client'
import { createObserver } from '../src/agent/observer'
import { openStore } from '../src/server/db'
import { createRateLimiter } from '../src/server/rateLimit'
import { loadGithubToken } from '../src/server/token'
import { signGithub, signSubmission } from '../src/shared/sign'
import type { MatrixResponse } from '../src/shared/types'
import { REPO, SECRETS, sha, startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { await close?.(); close = null })

async function setup() {
  const s = await startServer(testConfig())
  close = s.close
  return s
}

const obs = (over: Record<string, unknown> = {}) => ({ kind: 'observation' as const, seq: 1, env: 'staging', repo: REPO, sha: sha('a'), observed_at: new Date().toISOString(), ...over })

describe('관측 에이전트 서명 검증', () => {
  it('올바른 서명은 받아들이고 관측으로 저장한다', async () => {
    const s = await setup()
    const r = await postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET! }, obs())
    expect(r.status).toBe(202)
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    const stg = m.environments.find((e) => e.env === 'staging')!
    expect(stg.sha).toBe(sha('a'))
    expect(stg.source).toBe('agent')
    expect(stg.keyId).toBe('stg-key')
    expect(m.security.accepted).toBe(1)
  })

  it('비밀값이 틀리면 거부하고 기록한다', async () => {
    const s = await setup()
    const r = await postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: 'wrong' }, obs())
    expect(r.status).toBe(401)
    expect(r.error).toBe('서명 불일치')
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    expect(m.security.rejected).toBe(1)
    expect(m.environments.find((e) => e.env === 'staging')!.sha).toBeNull()
  })

  it('서명 후 본문을 바꾸면 거부한다', async () => {
    const s = await setup()
    const ts = String(Math.floor(Date.now() / 1000))
    const body = JSON.stringify(obs())
    const res = await fetch(`${s.base}/ingest/agent`, {
      method: 'POST',
      headers: { 'x-px-key-id': 'stg-key', 'x-px-timestamp': ts, 'x-px-signature-256': signSubmission(SECRETS.STG_SECRET!, ts, body) },
      body: body.replace(sha('a'), sha('b')),
    })
    expect(res.status).toBe(401)
  })

  it('오래된 타임스탬프는 거부한다', async () => {
    const s = await setup()
    const old = new Date(Date.now() - 10 * 60_000)
    const r = await postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET!, now: () => old }, obs())
    expect(r.status).toBe(401)
    expect(r.error).toBe('타임스탬프 허용 범위 밖')
  })

  it('같은 seq를 다시 보내면 재전송으로 거부한다', async () => {
    const s = await setup()
    const opts = { monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET! }
    expect((await postSubmission(opts, obs({ seq: 5 }))).status).toBe(202)
    const again = await postSubmission(opts, obs({ seq: 5 }))
    expect(again.status).toBe(409)
    expect((await postSubmission(opts, obs({ seq: 4 }))).status).toBe(409)
  })

  it('staging 키로 운영 관측을 보내면 거부한다', async () => {
    const s = await setup()
    const r = await postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET! }, obs({ env: 'production' }))
    expect(r.status).toBe(403)
  })

  it('등록되지 않은 키·알 수 없는 필드·감시 밖 저장소를 거부한다', async () => {
    const s = await setup()
    expect((await postSubmission({ monitorUrl: s.base, keyId: 'nobody', secret: 'x' }, obs())).status).toBe(401)
    const opts = { monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET! }
    expect((await postSubmission(opts, { ...obs({ seq: 10 }), extra: 1 } as never)).status).toBe(400)
    expect((await postSubmission(opts, obs({ seq: 11, repo: 'evil/repo' }))).status).toBe(403)
    expect((await postSubmission(opts, obs({ seq: 12, sha: 'not-a-sha' }))).status).toBe(400)
  })

  it('재시작해도 seq가 이전 번호보다 작아지지 않는다', () => {
    let now = 1_700_000_000_000
    const first = seqGenerator(() => now)
    const a = first()
    const b = first()
    expect(b).toBeGreaterThan(a)
    // 마지막 제출 1초 뒤에 재시작해도 새 생성기의 첫 번호가 이전보다 크다
    now += 1000
    const restarted = seqGenerator(() => now)
    expect(restarted()).toBeGreaterThan(b)
    // 시각이 흐르면 번호도 따라 오른다
    now += 60_000
    expect(restarted()).toBe(now)
  })

  it('속도 제한을 넘기면 429로 거부한다', async () => {
    const s = await startServer(testConfig(), { app: { ingestRateLimit: { windowMs: 60_000, max: 3 } } })
    close = s.close
    const opts = { monitorUrl: s.base, keyId: 'stg-key', secret: 'wrong' }
    expect((await postSubmission(opts, obs())).status).toBe(401)
    expect((await postSubmission(opts, obs())).status).toBe(401)
    expect((await postSubmission(opts, obs())).status).toBe(401)
    expect((await postSubmission(opts, obs())).status).toBe(429)
  })

  it('관측 에이전트가 설치 SHA를 서명해 보고한다', async () => {
    const s = await setup()
    const observer = createObserver(
      { monitorUrl: s.base, env: 'production', keyId: 'prod-key', secretEnv: 'PROD_SECRET', intervalSeconds: 60, targets: [{ repo: REPO }] },
      { secret: SECRETS.PROD_SECRET!, readSha: async () => sha('c') },
    )
    const [r1] = await observer.tick()
    const [r2] = await observer.tick()
    expect(r1!.ok).toBe(true)
    expect(r2!.ok).toBe(true) // seq는 계속 증가한다
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    expect(m.environments.find((e) => e.env === 'production')!.sha).toBe(sha('c'))
  })
})

describe('GitHub 웹훅 서명 검증', () => {
  const prBody = JSON.stringify({ action: 'opened', repository: { full_name: REPO, default_branch: 'main' }, pull_request: { number: 7, title: 'hook', user: { login: 'u' }, head: { ref: 'b', sha: sha('d') }, state: 'open', merged_at: null, updated_at: new Date().toISOString() } })
  const send = (base: string, sig: string, delivery = 'd-1') => fetch(`${base}/ingest/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': delivery, 'x-hub-signature-256': sig },
    body: prBody,
  })

  it('올바른 서명이면 PR을 저장한다', async () => {
    const s = await setup()
    expect((await send(s.base, signGithub(SECRETS.WEBHOOK_SECRET!, prBody))).status).toBe(202)
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    expect(m.rows.map((r) => r.number)).toEqual([7])
  })

  it('서명이 틀리면 거부한다', async () => {
    const s = await setup()
    expect((await send(s.base, signGithub('nope', prBody))).status).toBe(401)
    expect((await send(s.base, 'sha256=zz')).status).toBe(401)
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    expect(m.rows).toHaveLength(0)
    expect(m.security.rejected).toBe(2)
  })

  it('deployment_status에 deployment가 없으면 400으로 거부한다 (500 아님)', async () => {
    const s = await setup()
    const body = JSON.stringify({
      repository: { full_name: REPO, default_branch: 'main' },
      deployment_status: { state: 'success', updated_at: new Date().toISOString() },
    })
    const res = await fetch(`${s.base}/ingest/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'deployment_status', 'x-github-delivery': 'd-deploy-1', 'x-hub-signature-256': signGithub(SECRETS.WEBHOOK_SECRET!, body) },
      body,
    })
    expect(res.status).toBe(400)
  })

  it('deployment가 있는 성공 배포 상태는 받아들인다', async () => {
    const s = await setup()
    const body = JSON.stringify({
      repository: { full_name: REPO, default_branch: 'main' },
      deployment: { id: 9, sha: sha('a'), environment: 'staging' },
      deployment_status: { state: 'success', updated_at: new Date().toISOString() },
    })
    const res = await fetch(`${s.base}/ingest/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'deployment_status', 'x-github-delivery': 'd-deploy-2', 'x-hub-signature-256': signGithub(SECRETS.WEBHOOK_SECRET!, body) },
      body,
    })
    expect(res.status).toBe(202)
  })
})

describe('속도 제한기', () => {
  it('한도를 넘기면 거부하고, 다른 키는 따로 센다', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2 })
    expect(limiter.allow('a')).toBe(true)
    expect(limiter.allow('a')).toBe(true)
    expect(limiter.allow('a')).toBe(false)
    expect(limiter.allow('b')).toBe(true)
  })
})

describe('전역 에러 핸들러 (S1)', () => {
  it('잘못된 JSON 로그인 본문에 스택·경로 없는 JSON 에러를 반환한다', async () => {
    const s = await startServer(testConfig({ approval: { enabled: true, env: 'staging', approvers: [] } }))
    close = s.close
    const res = await fetch(`${s.base}/api/approval/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${s.port}` },
      body: '{not json',
    })
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/json')
    const text = await res.text()
    const body = JSON.parse(text) as { error: unknown }
    expect(typeof body.error).toBe('string')
    expect(text).not.toContain('node_modules')
    expect(text).not.toContain('SyntaxError')
    expect(text).not.toMatch(/\/home\/|\/workspace\//)
    expect(text).not.toMatch(/\n\s+at\s/)
  })

  it('64KB를 넘는 웹훅 본문도 JSON 413으로 답한다', async () => {
    const s = await setup()
    const res = await fetch(`${s.base}/ingest/github`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-github-event': 'ping', 'x-github-delivery': 'd-big', 'x-hub-signature-256': 'sha256=00' },
      body: 'x'.repeat(70_000),
    })
    expect(res.status).toBe(413)
    expect(res.headers.get('content-type')).toContain('application/json')
    const text = await res.text()
    expect(text).not.toContain('node_modules')
    expect(text).not.toMatch(/\n\s+at\s/)
  })
})

describe('DB 파일 권한 (S4)', () => {
  it('openStore 후 DB·WAL·SHM은 0600, 데이터 디렉토리는 0700이다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'px-store-'))
    try {
      chmodSync(dir, 0o755) // umask와 무관하게 넓은 권한에서 시작한다
      const store = openStore(dir)
      try {
        const mode = (p: string) => statSync(p).mode & 0o777
        expect(mode(dir)).toBe(0o700)
        expect(mode(join(dir, 'pixel-monitor.sqlite'))).toBe(0o600)
        expect(mode(join(dir, 'pixel-monitor.sqlite-wal'))).toBe(0o600)
        expect(mode(join(dir, 'pixel-monitor.sqlite-shm'))).toBe(0o600)
      } finally {
        store.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('GitHub 토큰 로딩 (S5)', () => {
  const errWithCode = (code: string) => {
    const e = new Error(code) as NodeJS.ErrnoException
    e.code = code
    return e
  }

  it('파일이 있으면 내용을 토큰으로 쓴다', () => {
    expect(loadGithubToken('/some/token', () => '  ghp_abc\n')).toEqual({ kind: 'file', token: 'ghp_abc' })
  })

  it('파일이 없으면(ENOENT) 값을 직접 토큰으로 본다', () => {
    expect(loadGithubToken('ghp_direct', () => { throw errWithCode('ENOENT') })).toEqual({ kind: 'literal', token: 'ghp_direct' })
  })

  it('EISDIR·EACCES는 기동 실패용 오류로 반환한다', () => {
    for (const code of ['EISDIR', 'EACCES']) {
      const r = loadGithubToken('/some/token', () => { throw errWithCode(code) })
      expect(r.kind).toBe('error')
      if (r.kind === 'error') expect(r.message).toContain('/some/token')
    }
  })
})
