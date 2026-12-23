// 감시할 GitHub 저장소를 화면에서 연결·해제한다.
// 목록은 DB(meta 'repos')에 저장해 재시작 뒤에도 유지하고, config.repos 배열을 그 자리에서 바꿔
// 수집·판정·수신 경로가 모두 같은 목록을 보게 한다.
// 목록을 바꾸는 요청은 Host·Origin 검사에 더해, 승인자 로그인이 있으면 로그인+CSRF를,
// 없으면 서버 컴퓨터(localhost)에서 온 요청만 받는다. 외부에 열린 모니터를 아무나 바꾸지 못하게.
import express, { type Request, type Response } from 'express'
import type { ReposResponse } from '../shared/types'
import type { ApprovalDesk } from './approval'
import type { MonitorConfig } from './config'
import type { Store } from './db'
import type { GithubReader } from './resync'

/** public API 한도(60회/시간)와 화면 밀도를 생각한 상한 */
export const MAX_REPOS = 10
const META_KEY = 'repos'
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/

/**
 * 입력을 `owner/repo`로 바꾼다. 받는 형식:
 * `https://github.com/owner/repo`, 뒤에 붙은 경로·`.git`, `github.com/owner/repo`,
 * `git@github.com:owner/repo.git`, `owner/repo`. 그 밖은 null.
 */
export function parseRepoInput(input: unknown): string | null {
  if (typeof input !== 'string') return null
  let s = input.trim()
  if (!s || s.length > 300) return null
  const ssh = /^git@github\.com:(.+)$/i.exec(s)
  if (ssh) s = ssh[1]!
  else if (/^(https?:\/\/)?(www\.)?github\.com\//i.test(s)) {
    let url: URL
    try {
      url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    } catch {
      return null
    }
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null
    s = url.pathname
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    return null // github.com이 아닌 주소
  }
  const parts = s.replace(/^\/+/, '').split('/')
  if (parts.length < 2) return null
  const owner = parts[0]!
  const repo = parts[1]!.replace(/\.git$/i, '')
  if (!NAME.test(owner) || !NAME.test(repo) || repo === '.' || repo === '..') return null
  return `${owner}/${repo}`
}

/** 저장된 목록이 있으면 설정 파일의 repos 대신 쓴다. 처음 실행이면 설정 파일 값을 저장해 둔다. */
export function initRepos(config: MonitorConfig, store: Store): void {
  const saved = store.getMeta(META_KEY)
  if (saved === null) {
    store.setMeta(META_KEY, JSON.stringify(config.repos))
    return
  }
  try {
    const list = JSON.parse(saved) as unknown
    if (Array.isArray(list)) {
      const valid = list.map(parseRepoInput).filter((r): r is string => !!r)
      config.repos.splice(0, config.repos.length, ...new Set(valid))
    }
  } catch {
    // 깨진 값이면 설정 파일 값을 그대로 쓴다
  }
}

const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'via']

/** 서버 컴퓨터에서 직접 온 요청인지. 같은 컴퓨터의 프록시가 넘긴 요청은 실제 발신지를 믿을 수 없어 로컬로 보지 않는다 */
function isLoopback(req: Request): boolean {
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false
  const a = req.socket.remoteAddress ?? ''
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}

export interface ReposDeps {
  config: MonitorConfig
  store: Store
  desk: ApprovalDesk
  /** 없으면 데모 — 연결할 수 없다 */
  reader?: GithubReader
  /** 서버 컴퓨터에서 온 요청인지 (테스트에서 바꾼다) */
  isLocal?: (req: Request) => boolean
  onAdded?: (repo: string) => void
  onChanged?: () => void
}

export function createReposRouter(deps: ReposDeps): express.Router {
  const { config, store, desk } = deps
  const isLocal = deps.isLocal ?? isLoopback
  // 승인자 계정이 있으면 (수동 승인이 꺼져 있어도) 로그인한 승인자가 바꾼다
  const loginMode = () => config.approval.approvers.length > 0
  const mode = (): ReposResponse['mode'] => (!deps.reader ? 'demo' : loginMode() ? 'login' : 'local')

  /** 목록을 바꿀 수 있는지. 안 되면 [상태 코드, 이유] */
  const denied = (req: Request): [number, string] | null => {
    if (!deps.reader) return [503, '데모에서는 저장소를 연결할 수 없습니다']
    const bad = desk.trusted(req)
    if (bad) return [403, bad]
    if (loginMode()) return desk.actorWithCsrf(req) ? null : [401, '승인자로 로그인해야 저장소를 바꿀 수 있습니다']
    return isLocal(req) ? null : [403, '저장소 연결은 모니터 서버 컴퓨터(localhost)에서만 할 수 있습니다']
  }

  const save = () => {
    store.setMeta(META_KEY, JSON.stringify(config.repos))
    deps.onChanged?.()
  }

  const router = express.Router()
  router.use(express.json({ limit: '2kb' }))

  router.get('/', (req, res) => {
    const m = mode()
    // 조회 요청에는 Origin이 없으니, 바꿀 수 있는지는 Origin을 뺀 조건(Host + 로그인/로컬)으로 알려 준다
    const session = m === 'login' ? desk.status(req).session : null
    const canEdit = m !== 'demo' && desk.hostAllowed(req) && (m === 'login' ? !!session : isLocal(req))
    const body: ReposResponse = { repos: [...config.repos], max: MAX_REPOS, mode: m, canEdit, session }
    res.json(body)
  })

  router.post('/', async (req: Request, res: Response) => {
    const no = denied(req)
    if (no) return void res.status(no[0]).json({ error: no[1] })
    const repo = parseRepoInput((req.body as { url?: unknown } | undefined)?.url)
    if (!repo) return void res.status(400).json({ error: 'GitHub 저장소 주소를 확인하세요 (예: https://github.com/owner/repo)' })
    if (config.repos.some((r) => r.toLowerCase() === repo.toLowerCase())) return void res.status(409).json({ error: `이미 연결된 저장소입니다: ${repo}` })
    if (config.repos.length >= MAX_REPOS) return void res.status(409).json({ error: `저장소는 ${MAX_REPOS}개까지 연결할 수 있습니다` })

    let found: { ok: boolean; status: number; data: unknown }
    try {
      found = await deps.reader!.fetchJson(`${config.github.apiBaseUrl}/repos/${repo}`)
    } catch {
      return void res.status(502).json({ error: 'GitHub에 연결하지 못했습니다' })
    }
    if (found.status === 404) return void res.status(404).json({ error: '저장소를 찾을 수 없거나 토큰에 읽기 권한이 없습니다' })
    if (!found.ok) return void res.status(502).json({ error: `GitHub 응답 오류 (${found.status})` })
    // GitHub가 알려 준 정식 이름(대소문자·이름 변경 반영)을 쓴다
    const fullName = parseRepoInput((found.data as { full_name?: unknown }).full_name) ?? repo
    if (config.repos.some((r) => r.toLowerCase() === fullName.toLowerCase())) return void res.status(409).json({ error: `이미 연결된 저장소입니다: ${fullName}` })

    config.repos.push(fullName)
    save()
    deps.onAdded?.(fullName)
    res.status(201).json({ repo: fullName })
  })

  router.delete('/:owner/:name', (req: Request, res: Response) => {
    const no = denied(req)
    if (no) return void res.status(no[0]).json({ error: no[1] })
    const target = `${req.params['owner']}/${req.params['name']}`.toLowerCase()
    const i = config.repos.findIndex((r) => r.toLowerCase() === target)
    if (i < 0) return void res.status(404).json({ error: '연결되지 않은 저장소입니다' })
    const [removed] = config.repos.splice(i, 1)
    save()
    res.json({ removed })
  })

  return router
}
