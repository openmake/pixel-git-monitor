// 환경 관측 에이전트: 배포 디렉터리의 설치 커밋을 읽어 서명한 뒤 모니터로 보고만 한다.
// 모니터는 이 장비에 접속하지 않으며, 에이전트 계정은 배포 디렉터리 읽기 권한만 있으면 된다.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { postSubmission, seqGenerator } from './client'

export interface AgentTarget {
  repo: string
  /** 배포 시 기록되는 커밋 파일 (예: REVISION) */
  revisionFile?: string
  /** 또는 배포 사본의 git 디렉터리 */
  gitDir?: string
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
  return {
    async tick() {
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
      }
      return results
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2] ?? process.env['AGENT_CONFIG']
  if (!path) throw new Error('사용법: npm run agent -- <agent.config.json>')
  const cfg = JSON.parse(await readFile(path, 'utf8')) as AgentConfig
  const secret = process.env[cfg.secretEnv]
  if (!secret) throw new Error(`${cfg.secretEnv} 환경변수에 제출 키가 필요합니다`)
  const observer = createObserver(cfg, { secret })
  const loop = async () => {
    for (const r of await observer.tick()) {
      console.log(`[agent ${cfg.env}] ${r.repo} ${r.ok ? 'ok' : 'FAIL'} ${r.status ?? ''} ${r.sha?.slice(0, 7) ?? ''} ${r.error ?? ''}`)
    }
  }
  await loop()
  setInterval(() => void loop(), cfg.intervalSeconds * 1000)
}
