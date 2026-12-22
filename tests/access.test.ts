import { afterEach, describe, expect, it } from 'vitest'
import { hashPassword } from '../src/server/approval'
import { hmacSha256Hex } from '../src/shared/sign'
import { REPO, SECRETS, sha, startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { await close?.(); close = null })

const PASSWORD = 'correct horse battery'
async function setup(requireLogin = true, now?: () => Date) {
  const config = testConfig({
    approval: { enabled: false, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword(PASSWORD) }] },
    access: { requireLogin },
  })
  const s = await startServer(config, { now })
  close = s.close
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
    fetch(`${s.base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base, ...headers }, body: JSON.stringify(body) })
  const get = (path: string, cookie = '') => fetch(`${s.base}/api${path}`, { headers: { cookie } })
  const login = async () => (await post('/approval/login', { name: 'alice', password: PASSWORD })).headers.get('set-cookie')!.split(';')[0]!
  return { ...s, config, post, get, login }
}

describe('조회 로그인 (access.requireLogin)', () => {
  it('로그인하지 않으면 데이터를 주지 않는다', async () => {
    const s = await setup()
    for (const path of ['/meta', '/matrix', '/repos', '/MATRIX', '/matrix/', '//matrix', '/health/../matrix', '/approval', '/nope']) {
      const res = await s.get(path)
      const body = await res.text()
      expect(res.status, path).toBe(401)
      expect(body, path).not.toContain(REPO)
    }
    expect((await s.get('/matrix', 'px_session=forged')).status).toBe(401)
    expect((await s.post('/repos', { url: 'a/b' })).status).toBe(401)
    expect((await s.get('/health')).status).toBe(200)
  })

  it('로그인하면 보이고 로그아웃하면 다시 막힌다', async () => {
    const s = await setup()
    expect((await s.post('/approval/login', { name: 'alice', password: 'wrong' })).status).toBe(401)
    const cookie = await s.login()
    for (const path of ['/meta', '/matrix', '/repos']) expect((await s.get(path, cookie)).status, path).toBe(200)
    expect((await s.post('/approval/logout', {}, { cookie })).status).toBe(200)
    expect((await s.get('/matrix', cookie)).status).toBe(401)
  })

  it('세션이 만료되거나 계정이 지워지면 막힌다', async () => {
    let t = Date.parse('2026-11-28T00:00:00Z')
    const s = await setup(true, () => new Date(t))
    const expired = await s.login()
    t += 12 * 3600_000 + 1
    expect((await s.get('/matrix', expired)).status).toBe(401)
    const removed = await s.login()
    expect((await s.get('/matrix', removed)).status).toBe(200)
    s.config.approval.approvers.length = 0
    expect((await s.get('/matrix', removed)).status).toBe(401)
  })

  it('서명된 에이전트 제출은 로그인 없이 받는다', async () => {
    const s = await setup()
    const body = JSON.stringify({ kind: 'observation', seq: 1, env: 'staging', repo: REPO, sha: sha('a'), observed_at: new Date().toISOString() })
    const ts = String(Math.floor(Date.now() / 1000))
    const res = await fetch(`${s.base}/ingest/agent`, { method: 'POST', body, headers: { 'x-px-key-id': 'stg-key', 'x-px-timestamp': ts, 'x-px-signature-256': `sha256=${hmacSha256Hex(SECRETS['STG_SECRET']!, `${ts}.${body}`).replace(/^sha256=/, '')}` } })
    expect(res.status).toBe(202)
  })

  it('끄면(기본) 로그인 없이 볼 수 있다', async () => {
    const s = await setup(false)
    expect((await s.get('/matrix')).status).toBe(200)
    expect(testConfig().access).toEqual({ requireLogin: false })
  })

  it('계정 없이 켜거나 boolean이 아니면 설정 오류다', () => {
    expect(() => testConfig({ access: { requireLogin: true } })).toThrow(/approvers/)
    expect(() => testConfig({ access: { requireLogin: 'false' as unknown as boolean } })).toThrow()
    expect(() => testConfig({ access: {} as { requireLogin: boolean } })).toThrow()
  })
})
