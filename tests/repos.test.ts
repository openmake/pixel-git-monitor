import { afterEach, describe, expect, it } from 'vitest'
import { hashPassword } from '../src/server/approval'
import { openStore } from '../src/server/db'
import { initRepos, MAX_REPOS, parseRepoInput } from '../src/server/repos'
import type { GithubReader } from '../src/server/resync'
import type { ReposResponse } from '../src/shared/types'
import { REPO, startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { await close?.(); close = null })

/** GitHub 대역: known에 있는 저장소만 있다고 답한다 (정식 이름은 known의 값) */
function fakeReader(known: Record<string, string>): GithubReader & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    async fetchJson(url) {
      calls.push(url)
      const key = url.replace(/^.*\/repos\//, '').toLowerCase()
      const full = known[key]
      return full ? { ok: true, status: 200, data: { full_name: full } } : { ok: false, status: 404, data: { message: 'Not Found' } }
    },
  }
}

async function setup(opts: { local?: boolean; reader?: GithubReader | null; login?: boolean; manualApproval?: boolean } = {}) {
  const config = testConfig(opts.login
    ? { approval: { enabled: opts.manualApproval ?? true, env: 'staging', approvers: [{ name: 'alice', passwordHash: await hashPassword('correct horse battery') }] } }
    : {})
  const added: string[] = []
  const reader = opts.reader === null ? undefined : opts.reader ?? fakeReader({ 'acme/widgets': 'Acme/Widgets' })
  const s = await startServer(config, { app: { reader, isLocalRequest: () => opts.local ?? true, onRepoAdded: (r) => added.push(r) } })
  close = s.close
  const headers = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', origin: s.base, ...extra })
  const add = (url: unknown, extra: Record<string, string> = {}) =>
    fetch(`${s.base}/api/repos`, { method: 'POST', headers: headers(extra), body: JSON.stringify({ url }) })
  const remove = (repo: string, extra: Record<string, string> = {}) =>
    fetch(`${s.base}/api/repos/${repo}`, { method: 'DELETE', headers: headers(extra) })
  const list = async (extra: Record<string, string> = {}) => (await fetch(`${s.base}/api/repos`, { headers: extra })).json() as Promise<ReposResponse>
  return { ...s, config, added, add, remove, list }
}

describe('GitHub 주소 해석', () => {
  it('여러 형식을 owner/repo로 바꾼다', () => {
    expect(parseRepoInput('https://github.com/acme/widgets')).toBe('acme/widgets')
    expect(parseRepoInput('https://github.com/acme/widgets.git')).toBe('acme/widgets')
    expect(parseRepoInput('https://github.com/acme/widgets/pulls?q=1')).toBe('acme/widgets')
    expect(parseRepoInput('http://www.github.com/acme/widgets/')).toBe('acme/widgets')
    expect(parseRepoInput('github.com/acme/widgets')).toBe('acme/widgets')
    expect(parseRepoInput('git@github.com:acme/widgets.git')).toBe('acme/widgets')
    expect(parseRepoInput('  acme/widgets  ')).toBe('acme/widgets')
  })

  it('github.com이 아니거나 형식이 틀리면 거부한다', () => {
    for (const bad of ['', 'acme', 'https://gitlab.com/acme/widgets', 'https://github.com.evil.example/acme/widgets', 'javascript:alert(1)', 'acme/../etc', '../x/y', 'acme/wid gets', 42, null]) {
      expect(parseRepoInput(bad)).toBeNull()
    }
  })
})

describe('저장소 연결', () => {
  it('서버 컴퓨터에서 주소를 넣으면 존재를 확인하고 정식 이름으로 연결한다', async () => {
    const s = await setup()
    const res = await s.add('https://github.com/acme/widgets')
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ repo: 'Acme/Widgets' })
    expect(s.config.repos).toEqual([REPO, 'Acme/Widgets'])
    expect(s.added).toEqual(['Acme/Widgets'])
    expect(JSON.parse(s.store.getMeta('repos')!)).toEqual([REPO, 'Acme/Widgets'])
    expect((await s.list()).repos).toEqual([REPO, 'Acme/Widgets'])
  })

  it('없는 저장소·잘못된 주소·중복·상한을 거부한다', async () => {
    const s = await setup()
    expect((await s.add('https://github.com/nobody/nothing')).status).toBe(404)
    expect((await s.add('https://example.com/acme/widgets')).status).toBe(400)
    expect((await s.add(REPO)).status).toBe(409)
    s.config.repos.push(...Array.from({ length: MAX_REPOS }, (_, i) => `fill/r${i}`))
    expect((await s.add('acme/widgets')).status).toBe(409)
  })

  it('다른 컴퓨터에서 온 요청은 바꿀 수 없다', async () => {
    const s = await setup({ local: false })
    expect((await s.add('acme/widgets')).status).toBe(403)
    expect((await s.remove(REPO)).status).toBe(403)
    expect(s.config.repos).toEqual([REPO])
    expect((await s.list()).canEdit).toBe(false)
  })

  it('허용되지 않은 Host로 열면 바꿀 수 없다고 알려 준다', async () => {
    const s = await setup()
    // fetch는 Host 헤더를 바꿀 수 없어 http.request로 보낸다
    const { request } = await import('node:http')
    const body = await new Promise<string>((resolve, reject) => {
      request({ host: '127.0.0.1', port: s.port, path: '/api/repos', headers: { host: 'other.example:4820' } }, (res) => {
        let d = ''
        res.on('data', (c) => { d += c })
        res.on('end', () => resolve(d))
      }).on('error', reject).end()
    })
    expect((JSON.parse(body) as ReposResponse).canEdit).toBe(false)
    expect((await s.list()).canEdit).toBe(true)
  })

  it('다른 출처(Origin)에서 온 요청은 막는다', async () => {
    const s = await setup()
    expect((await s.add('acme/widgets', { origin: 'https://evil.example' })).status).toBe(403)
    expect(s.config.repos).toEqual([REPO])
  })

  it('승인자 로그인이 있으면 로그인과 CSRF 토큰이 필요하다', async () => {
    const s = await setup({ login: true })
    expect((await s.add('acme/widgets')).status).toBe(401)
    const login = await fetch(`${s.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: JSON.stringify({ name: 'alice', password: 'correct horse battery' }) })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const { csrf } = await login.json() as { csrf: string }
    expect((await s.add('acme/widgets', { cookie })).status).toBe(401)
    expect((await s.list({ cookie })).canEdit).toBe(true)
    expect((await s.add('acme/widgets', { cookie, 'x-px-csrf': csrf })).status).toBe(201)
  })

  it('수동 승인이 꺼져 있어도 승인자 계정이 있으면 외부에서 로그인해 바꿀 수 있다', async () => {
    const s = await setup({ login: true, manualApproval: false, local: false })
    const before = await s.list()
    expect(before.mode).toBe('login')
    expect(before.canEdit).toBe(false)
    expect((await s.add('acme/widgets')).status).toBe(401)
    const login = await fetch(`${s.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: JSON.stringify({ name: 'alice', password: 'correct horse battery' }) })
    expect(login.status).toBe(200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const { csrf } = await login.json() as { csrf: string }
    const after = await s.list({ cookie })
    expect(after.canEdit).toBe(true)
    expect(after.session).toEqual({ actor: 'alice', csrf })
    expect((await s.add('acme/widgets', { cookie, 'x-px-csrf': csrf })).status).toBe(201)
    // 수동 승인 자체는 여전히 꺼져 있다
    const decide = await fetch(`${s.base}/api/approval/decide`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base, cookie, 'x-px-csrf': csrf }, body: JSON.stringify({ sha: 'a'.repeat(40), decision: 'ok' }) })
    expect(decide.status).toBe(404)
  })

  it('승인자 계정이 없으면 수동 승인이 꺼진 상태에서 로그인 경로도 닫혀 있다', async () => {
    const s = await setup()
    const login = await fetch(`${s.base}/api/approval/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: JSON.stringify({ name: 'alice', password: 'x' }) })
    expect(login.status).toBe(404)
    expect((await s.list()).session).toBeNull()
  })

  it('데모(GitHub 리더 없음)에서는 연결할 수 없다', async () => {
    const s = await setup({ reader: null })
    expect((await s.add('acme/widgets')).status).toBe(503)
    expect((await s.list()).mode).toBe('demo')
  })

  it('연결을 해제하면 목록과 화면에서 빠진다', async () => {
    const s = await setup()
    const res = await s.remove(REPO)
    expect(res.status).toBe(200)
    expect(s.config.repos).toEqual([])
    expect(JSON.parse(s.store.getMeta('repos')!)).toEqual([])
    expect((await s.remove(REPO)).status).toBe(404)
  })
})

describe('저장된 목록 불러오기', () => {
  it('처음에는 설정 파일 값을 저장하고, 다음부터는 저장된 목록을 쓴다', () => {
    const store = openStore(':memory:')
    const first = testConfig()
    initRepos(first, store)
    expect(JSON.parse(store.getMeta('repos')!)).toEqual([REPO])
    store.setMeta('repos', JSON.stringify(['acme/widgets', 'not a repo']))
    const next = testConfig()
    initRepos(next, store)
    expect(next.repos).toEqual(['acme/widgets'])
  })
})
