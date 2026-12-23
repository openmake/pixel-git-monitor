import { request } from 'node:http'
import { format } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../src/server/approval'
import { startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { vi.restoreAllMocks(); await close?.(); close = null })

const PASSWORD = 'correct horse battery'
async function setup() {
  const config = testConfig({
    approval: { enabled: false, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword(PASSWORD) }] },
    access: { requireLogin: true },
  })
  const s = await startServer(config)
  close = s.close
  const raw = (body: string, headers: Record<string, string> = {}) =>
    fetch(`${s.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base, ...headers }, body })
  const login = (password: string, headers: Record<string, string> = {}) => raw(JSON.stringify({ name: 'alice', password }), headers)
  return { ...s, config, raw, login }
}

describe('로그인 보강', () => {
  it('동시에 보낸 틀린 로그인도 5회에서 잠긴다', async () => {
    const s = await setup()
    const codes = (await Promise.all(Array.from({ length: 12 }, () => s.login('wrong')))).map((r) => r.status)
    expect(codes.filter((c) => c === 401)).toHaveLength(5)
    expect(codes.filter((c) => c === 429)).toHaveLength(7)
  })

  it('비밀번호를 바꾸면 기존 세션이 끊긴다', async () => {
    const s = await setup()
    const cookie = (await s.login(PASSWORD)).headers.get('set-cookie')!.split(';')[0]!
    const meta = () => fetch(`${s.base}/api/meta`, { headers: { cookie } })
    expect((await meta()).status).toBe(200)
    s.config.approval.approvers[0]!.passwordHash = await hashPassword('another long password')
    expect((await meta()).status).toBe(401)
  })

  it('형식이 깨진 로그인 요청의 본문을 로그에 남기지 않는다', async () => {
    const s = await setup()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await s.raw('{"name":"alice","password":"SENTINEL",}')).status).toBe(400)
    const out = log.mock.calls.map((c) => format(...c)).join('\n')
    expect(out).toContain('400')
    expect(out).not.toContain('SENT')
    expect(out).not.toContain('NEL')
  })

  it('같은 컴퓨터의 HTTPS 프록시를 거치면 Secure 쿠키를 준다', async () => {
    const s = await setup()
    expect((await s.login(PASSWORD, { 'x-forwarded-proto': 'https' })).headers.get('set-cookie')).toContain('; Secure')
    expect((await s.login(PASSWORD)).headers.get('set-cookie')).not.toContain('Secure')
  })

  it('프록시 뒤에서는 접속 IP별로 따로 잠근다', async () => {
    const s = await setup()
    for (let i = 0; i < 5; i++) await s.login('wrong', { 'x-forwarded-for': '192.0.2.1' })
    expect((await s.login(PASSWORD, { 'x-forwarded-for': '192.0.2.1' })).status).toBe(429)
    expect((await s.login(PASSWORD, { 'x-forwarded-for': '192.0.2.2' })).status).toBe(200)
  })
})

it('승인자가 없을 때 프록시를 거친 요청은 로컬로 보지 않는다', async () => {
  const s = await startServer(testConfig(), { app: { reader: { fetchJson: async () => ({ ok: true, status: 200, data: { full_name: 'acme/widgets' } }) } } })
  close = s.close
  const add = (headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
    const req = request(`${s.base}/api/repos`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base, ...headers } }, (res) => { res.resume(); resolve(res.statusCode!) })
    req.on('error', reject)
    req.end('{"url":"acme/widgets"}')
  })
  for (const h of ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via']) expect(await add({ [h]: '127.0.0.1' }), h).toBe(403)
  expect(await add({})).toBe(201)
})
