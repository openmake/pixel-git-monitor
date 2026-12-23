// 환경 관측 에이전트: 배포 디렉터리의 설치 커밋을 읽어 서명한 뒤 모니터로 보고만 한다.
// 모니터는 이 장비에 접속하지 않으며, 에이전트 계정은 배포 디렉터리 읽기 권한만 있으면 된다.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { WorkBranch } from '../shared/types'
import { postSubmission, seqGenerator } from './client'

export interface AgentTarget {
  repo: string
  /** 배포 시 기록되는 커밋 파일 (예: REVISION) */
  revisionFile?: string
  /** 또는 배포 사본의 git 디렉터리 */
  gitDir?: string
  /** (선택) 개발용 저장소 폴더. 딸린 worktree까지 살펴 GitHub에 없는 작업 브랜치를 보고한다 */
  workDir?: string
}

export interface AgentConfig {
  monitorUrl: string
  env: string
  keyId: string
  /** 비밀값을 담은 환경변수 이름 */
  secretEnv: string
  intervalSeconds: number
  targets: AgentTarget[]
}

const run = promisify(execFile)

/** 에이전트 설정 검증 — 기동 전에 호출한다. 문제점을 문자열 목록으로 돌려준다 (없으면 빈 배열).
 * 잘못된 설정이 크래시(`targets` 누락)나 요청 폭탄(`intervalSeconds: 0`)이 되지 않게
 * 기동 시점에 명확한 메시지로 걸러낸다 (U1). */
export function validateAgentConfig(cfg: unknown): string[] {
  const errors: string[] = []
  if (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg)) return ['설정은 객체여야 합니다']
  const c = cfg as Partial<AgentConfig> & Record<string, unknown>
  if (typeof c.monitorUrl !== 'string' || !c.monitorUrl) errors.push('monitorUrl이 필요합니다 (예: http://127.0.0.1:4820)')
  else {
    try {
      const u = new URL(c.monitorUrl)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') errors.push(`monitorUrl은 http:// 또는 https://여야 합니다: ${c.monitorUrl}`)
    } catch {
      errors.push(`monitorUrl 형식이 잘못됐습니다: ${c.monitorUrl}`)
    }
  }
  if (typeof c.env !== 'string' || !c.env.trim()) errors.push('env가 필요합니다 (예: staging)')
  if (typeof c.keyId !== 'string' || !c.keyId.trim()) errors.push('keyId가 필요합니다 (예: staging-agent)')
  if (typeof c.secretEnv !== 'string' || !c.secretEnv) errors.push('secretEnv가 필요합니다 (예: PIXEL_AGENT_SECRET_STAGING)')
  else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.secretEnv)) errors.push(`secretEnv는 환경변수 이름이어야 합니다: ${c.secretEnv}`)
  if (!Number.isInteger(c.intervalSeconds) || (c.intervalSeconds as number) <= 0) errors.push('intervalSeconds는 양의 정수여야 합니다 (초 단위, 예: 60)')
  if (!Array.isArray(c.targets) || c.targets.length === 0) errors.push('targets는 비어 있지 않은 배열이어야 합니다')
  else {
    c.targets.forEach((t, i) => {
      const label = `targets[${i}]`
      if (typeof t !== 'object' || t === null) {
        errors.push(`${label}은 객체여야 합니다`)
        return
      }
      const tt = t as Partial<AgentTarget>
      if (typeof tt.repo !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(tt.repo)) errors.push(`${label}.repo는 owner/repo 형식이어야 합니다`)
      if (tt.workDir !== undefined && (typeof tt.workDir !== 'string' || !tt.workDir.trim())) errors.push(`${label}.workDir은 비어 있지 않은 문자열이어야 합니다`)
      if (typeof tt.revisionFile !== 'string' && typeof tt.gitDir !== 'string') errors.push(`${label}에는 revisionFile 또는 gitDir 중 하나가 필요합니다`)
      else {
        if (typeof tt.revisionFile === 'string' && !tt.revisionFile.trim()) errors.push(`${label}.revisionFile이 비어 있습니다`)
        if (typeof tt.gitDir === 'string' && !tt.gitDir.trim()) errors.push(`${label}.gitDir이 비어 있습니다`)
      }
    })
  }
  return errors
}

/** 설정 파일에 쓴 `~/...` 경로를 실제 홈 디렉터리로 펼친다. */
export function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

export async function readInstalledSha(t: AgentTarget): Promise<string> {
  let sha: string
  if (t.revisionFile) sha = (await readFile(expandHome(t.revisionFile), 'utf8')).trim().toLowerCase()
  else if (t.gitDir) sha = (await run('git', ['-C', expandHome(t.gitDir), 'rev-parse', 'HEAD'], { timeout: 15_000 })).stdout.trim().toLowerCase()
  else throw new Error(`${t.repo}: revisionFile 또는 gitDir 필요`)
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`${t.repo}: 설치 커밋 형식 오류`)
  return sha
}

/** 한 번에 보고하는 브랜치 수 상한 (서버도 같은 값으로 검사한다) */
const MAX_WORK_BRANCHES = 50

/** 개발 폴더와 딸린 worktree에서 GitHub에 없는 작업(올리지 않은 커밋이나 커밋하지 않은 변경)이 있는 브랜치를 읽는다 */
export async function readLocalWork(workDir: string): Promise<WorkBranch[]> {
  // --no-optional-locks: 개발 중인 폴더의 index를 잠그지 않는다
  const git = async (dir: string, ...args: string[]) =>
    (await run('git', ['--no-optional-locks', '-C', dir, ...args], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 })).stdout
  const list = await git(expandHome(workDir), 'worktree', 'list', '--porcelain')
  const out: WorkBranch[] = []
  for (const block of list.split('\n\n')) {
    const dir = /^worktree (.+)$/m.exec(block)?.[1]
    const name = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
    if (!dir || !name || /^prunable/m.test(block)) continue
    try {
      const [sha, committedAt] = (await git(dir, 'log', '-1', '--format=%H %cI')).trim().split(' ')
      const unpushed = Number((await git(dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes')).trim())
      const changed = (await git(dir, 'status', '--porcelain')).split('\n').filter(Boolean).length
      if (unpushed || changed) out.push({ name, sha: sha!, committed_at: committedAt!, unpushed, changed })
    } catch (err) {
      // worktree 하나가 깨졌다고 나머지 보고까지 막지 않는다
      console.error(`[agent] ${name} 읽기 실패: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return out.sort((a, b) => Date.parse(b.committed_at) - Date.parse(a.committed_at)).slice(0, MAX_WORK_BRANCHES)
}

export interface ObserverOptions {
  secret: string
  fetch?: typeof fetch
  now?: () => Date
  /** 설치 커밋 읽기 (기본: revisionFile/gitDir). 데모·테스트에서 바꾼다 */
  readSha?: (t: AgentTarget) => Promise<string>
}

export function createObserver(cfg: AgentConfig, opts: ObserverOptions) {
  const now = opts.now ?? (() => new Date())
  const nextSeq = seqGenerator(() => now().getTime())
  const readSha = opts.readSha ?? readInstalledSha
  // tick 중복 실행 방지 (U2): 모니터가 느려 이전 tick이 안 끝났는데 다음
  // tick이 시작되면 seq 순서가 뒤집혀 서버가 409로 거부한다. 진행 중이면
  // 이번 tick은 건너뛰고 빈 결과를 돌려준다.
  let running = false
  return {
    async tick() {
      if (running) return []
      running = true
      try {
        const results: { repo: string; ok: boolean; status?: number; sha?: string; error?: string }[] = []
        for (const t of cfg.targets) {
          try {
            const sha = await readSha(t)
            const r = await postSubmission(
              { monitorUrl: cfg.monitorUrl, keyId: cfg.keyId, secret: opts.secret, fetch: opts.fetch, now },
              { kind: 'observation', seq: nextSeq(), env: cfg.env, repo: t.repo, sha, observed_at: now().toISOString() },
            )
            results.push({ repo: t.repo, ok: r.status < 300, status: r.status, sha, error: r.error })
          } catch (err) {
            results.push({ repo: t.repo, ok: false, error: err instanceof Error ? err.message : String(err) })
          }
          if (!t.workDir) continue
          try {
            const branches = await readLocalWork(t.workDir)
            const r = await postSubmission(
              { monitorUrl: cfg.monitorUrl, keyId: cfg.keyId, secret: opts.secret, fetch: opts.fetch, now },
              { kind: 'work', seq: nextSeq(), env: cfg.env, repo: t.repo, branches, observed_at: now().toISOString() },
            )
            results.push({ repo: `${t.repo} work(${branches.length})`, ok: r.status < 300, status: r.status, error: r.error })
          } catch (err) {
            results.push({ repo: `${t.repo} work`, ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        }
        return results
      } finally {
        running = false
      }
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] ?? process.env['AGENT_CONFIG']
  if (!path) {
    console.error('사용법: npm run agent -- <agent.config.json> (또는 AGENT_CONFIG 환경변수)')
    process.exit(1)
  }
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err) {
    console.error(`에이전트 설정 파일을 읽을 수 없습니다 (${path}): ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
  let cfg: unknown
  try {
    cfg = JSON.parse(raw)
  } catch (err) {
    console.error(`에이전트 설정 파일 JSON 오류 (${path}): ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
  const errors = validateAgentConfig(cfg)
  if (errors.length) {
    for (const e of errors) console.error(`에이전트 설정 오류: ${e}`)
    process.exit(1)
  }
  const valid = cfg as AgentConfig
  const secret = process.env[valid.secretEnv]
  if (!secret) {
    console.error(`에이전트 설정 오류: ${valid.secretEnv} 환경변수에 제출 키가 필요합니다`)
    process.exit(1)
  }
  const observer = createObserver(valid, { secret })
  const loop = async () => {
    for (const r of await observer.tick()) {
      console.log(`[agent ${valid.env}] ${r.repo} ${r.ok ? 'ok' : 'FAIL'} ${r.status ?? ''} ${r.sha?.slice(0, 7) ?? ''} ${r.error ?? ''}`)
    }
  }
  await loop()
  setInterval(() => void loop(), valid.intervalSeconds * 1000)
}
