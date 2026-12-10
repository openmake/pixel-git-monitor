import { afterEach, describe, expect, it } from 'vitest'
import { postSubmission } from '../src/agent/client'
import { hashPassword, verifyPassword } from '../src/server/approval'
import type { MatrixResponse } from '../src/shared/types'
import { REPO, SECRETS, sha, startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { await close?.(); close = null })

async function setup() {
  const config = testConfig({ approval: { enabled: true, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword('correct horse battery') }] } })
  const s = await startServer(config)
  close = s.close
  const origin = s.base
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${s.base}/api/approval${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, body: JSON.stringify(body) })
  const observe = (shaValue: string, seq: number) =>
    postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET! }, { kind: 'observation', seq, env: 'staging', repo: REPO, sha: shaValue, observed_at: new Date().toISOString() })
  const login = async () => {
    const res = await post('/login', { name: 'alice', password: 'correct horse battery' })
    expect(res.status).toBe(200)
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!
    const { csrf } = await res.json() as { csrf: string }
    return { cookie, csrf }
  }
  return { ...s, post, observe, login }
}

describe('비밀번호 해시', () => {
  it('scrypt 해시를 검증한다', async () => {
    const h = await hashPassword('pw-123456789012')
    expect(h).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/)
    expect(await verifyPassword('pw-123456789012', h)).toBe(true)
    expect(await verifyPassword('wrong', h)).toBe(false)
  })
})

describe('사람 확인 승인', () => {
  it('로그인 후 현재 staging SHA를 승인한다', async () => {
    const s = await setup()
    await s.observe(sha('a'), 1)
    const { cookie, csrf } = await s.login()
    const res = await s.post('/decide', { sha: sha('a'), decision: 'ok' }, { cookie, 'x-px-csrf': csrf })
    expect(res.status).toBe(200)
    const m = await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
    expect(m.approval.decided?.decision).toBe('ok')
    expect(m.approval.decided?.actor).toBe('alice')
  })

  it('비밀번호가 틀리면 거부하고, 반복하면 잠근다', async () => {
    const s = await setup()
    for (let i = 0; i < 5; i++) expect((await s.post('/login', { name: 'alice', password: 'x' })).status).toBe(401)
    expect((await s.post('/login', { name: 'alice', password: 'correct horse battery' })).status).toBe(429)
  })

  it('CSRF 토큰 없이는 승인할 수 없다', async () => {
    const s = await setup()
    await s.observe(sha('a'), 1)
    const { cookie } = await s.login()
    expect((await s.post('/decide', { sha: sha('a'), decision: 'ok' }, { cookie })).status).toBe(403)
    expect((await s.post('/decide', { sha: sha('a'), decision: 'ok' }, { cookie, 'x-px-csrf': 'forged' })).status).toBe(403)
  })

  it('로그인하지 않으면 승인할 수 없다', async () => {
    const s = await setup()
    await s.observe(sha('a'), 1)
    expect((await s.post('/decide', { sha: sha('a'), decision: 'ok' }, { 'x-px-csrf': 'x' })).status).toBe(401)
  })

  it('다른 출처(Origin)의 요청은 막는다', async () => {
    const s = await setup()
    const res = await fetch(`${s.base}/api/approval/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ name: 'alice', password: 'correct horse battery' }),
    })
    expect(res.status).toBe(403)
  })

  it('설치된 SHA와 다른 SHA는 승인할 수 없다 (오래된 화면)', async () => {
    const s = await setup()
    await s.observe(sha('a'), 1)
    const { cookie, csrf } = await s.login()
    await s.observe(sha('b'), 2) // 그새 새 커밋이 설치됨
    const res = await s.post('/decide', { sha: sha('a'), decision: 'ok' }, { cookie, 'x-px-csrf': csrf })
    expect(res.status).toBe(409)
  })

  it('반려할 때는 이유가 필요하다', async () => {
    const s = await setup()
    await s.observe(sha('a'), 1)
    const { cookie, csrf } = await s.login()
    expect((await s.post('/decide', { sha: sha('a'), decision: 'ng' }, { cookie, 'x-px-csrf': csrf })).status).toBe(400)
    expect((await s.post('/decide', { sha: sha('a'), decision: 'ng', comment: '로그인 버튼이 안 눌림' }, { cookie, 'x-px-csrf': csrf })).status).toBe(200)
  })

  it('로그아웃은 Host·Origin 검사를 받고, 세션을 지운다', async () => {
    const s = await setup()
    const { cookie } = await s.login()
    // Origin이 없으면 로그아웃도 막는다
    const noOrigin = await fetch(`${s.base}/api/approval/logout`, { method: 'POST', headers: { cookie } })
    expect(noOrigin.status).toBe(403)
    const res = await s.post('/logout', {}, { cookie })
    expect(res.status).toBe(200)
    const m = await (await fetch(`${s.base}/api/matrix`, { headers: { cookie } })).json() as MatrixResponse
    expect(m.approval.session).toBeNull()
  })

  it('세션은 DB에 저장돼 서버를 다시 띄워도 유지된다', async () => {
    const config = testConfig({ approval: { enabled: true, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword('correct horse battery') }] } })
    const s1 = await startServer(config)
    const loginRes = await fetch(`${s1.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s1.base }, body: JSON.stringify({ name: 'alice', password: 'correct horse battery' }) })
    expect(loginRes.status).toBe(200)
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0]!
    await s1.close()
    // 같은 DB로 서버를 다시 띄우면 세션이 그대로 살아 있다
    const s2 = await startServer(config, { store: s1.store })
    close = s2.close
    const m = await (await fetch(`${s2.base}/api/matrix`, { headers: { cookie } })).json() as MatrixResponse
    expect(m.approval.session?.actor).toBe('alice')
  })
})

describe('화면 상태 응답', () => {
  it('로그인 세션이 /api/matrix 응답에도 보인다 (쿠키 경로)', async () => {
    const config = testConfig({ approval: { enabled: true, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword('correct horse battery') }] } })
    const s = await startServer(config)
    close = s.close
    const res = await fetch(`${s.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: JSON.stringify({ name: 'alice', password: 'correct horse battery' }) })
    const setCookie = res.headers.get('set-cookie')!
    const path = /Path=([^;]+)/.exec(setCookie)![1]!
    expect('/api/matrix'.startsWith(path)).toBe(true)
    const m = await (await fetch(`${s.base}/api/matrix`, { headers: { cookie: setCookie.split(';')[0]! } })).json() as MatrixResponse
    expect(m.approval.session?.actor).toBe('alice')
  })
})
