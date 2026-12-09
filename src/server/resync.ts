import type { MonitorConfig } from './config'
import type { Store, NewEvent } from './db'
import { buildFacts, type PRFact } from './engine'

/** public API 60회/시간 보호 — 재동기화 1회당 체크 실행 조회 예산 */
const CHECK_BUDGET = 20

/** GitHub REST API에서 PR과 CI 상태를 수집한다. 토큰 없이도 public 저장소는 동작한다. */
export interface GithubReader {
  fetchJson(url: string): Promise<{ ok: boolean; status: number; data: unknown }>
}

export function createTokenReader(opts: { token: string; baseUrl: string }): GithubReader {
  return {
    async fetchJson(url) {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${opts.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      })
      const data = await res.json()
      return { ok: res.ok, status: res.status, data }
    },
  }
}

/** public 저장소용 — 토큰 없이 rate limit 60회/시간 */
export function createPublicReader(baseUrl: string): GithubReader {
  return {
    async fetchJson(url) {
      const res = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      })
      const data = await res.json()
      return { ok: res.ok, status: res.status, data }
    },
  }
}

interface PRData {
  number: number
  title: string
  user: { login: string }
  head: { ref: string; sha: string }
  html_url: string
  state: string
  merged_at: string | null
  merge_commit_sha: string | null
  updated_at: string
  created_at: string
}

interface CheckRunData {
  id: number
  name: string
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
  html_url: string
}

/** 필수 체크가 모두 최종 상태로 관측됐는가 — 병합된 PR은 다시 조회하지 않기 위한 판단 */
function hasCompleteChecks(pr: PRFact | undefined, required: string[]): boolean {
  if (!pr) return false
  const latest = new Map<string, string>()
  for (const c of pr.checks) latest.set(c.name, c.status)
  return required.every((name) => latest.get(name) === 'completed')
}

export async function resyncRepo(deps: {
  store: Store
  config: MonitorConfig
  reader: GithubReader
  now: () => Date
}, repo: string): Promise<{ ok: boolean; error?: string }> {
  const { store, config, reader, now } = deps
  const base = config.github.apiBaseUrl
  const at = now().toISOString()

  try {
    // 1. 열린 PR + 최근 닫힌/병합된 PR 수집
    const perPage = config.collection.pullsPerRepo
    const prRes = await reader.fetchJson(`${base}/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${perPage}`)
    if (!prRes.ok) return { ok: false, error: `PR 조회 실패: ${prRes.status}` }

    const prs = prRes.data as PRData[]
    for (const pr of prs) {
      const dedupKey = `pr:${repo}#${pr.number}:${pr.head.sha}:${pr.updated_at}`
      store.insertEvent({
        source: 'resync',
        dedupKey,
        type: 'pull_request',
        actor: pr.user.login,
        repo,
        occurredAt: pr.updated_at,
        receivedAt: at,
        payload: JSON.stringify(pr),
      })
    }

    // 2. 체크 실행 수집 — 20회 예산 안에서 '아직 확인이 필요한' PR을 고른다.
    //    앞에서부터 20개만 고정 조회하면 21번째 이후와 페이지 밖으로 밀린 PR이 영원히 CI 대기로 남는다.
    const facts = buildFacts(store.listEvents(), config)
    const currentNumbers = new Set(prs.map((pr) => pr.number))
    const targets: { number: number; sha: string; priority: number; order: number }[] = []

    for (const [index, pr] of prs.entries()) {
      const complete = hasCompleteChecks(facts.prs.get(`${repo}#${pr.number}`), config.github.checks)
      // 열린 PR은 체크 재실행을 반영해야 하므로 완료됐어도 매번 조회한다
      if (pr.state === 'open' || !complete) {
        targets.push({ number: pr.number, sha: pr.head.sha, priority: pr.state === 'open' ? 0 : 1, order: index })
      }
    }

    // 페이지 밖으로 밀렸지만 아직 CI 근거가 없는 병합 PR은 한 번씩 채워 준다
    for (const fact of facts.prs.values()) {
      if (fact.repo !== repo || currentNumbers.has(fact.number) || !fact.headSha) continue
      if (fact.state !== 'open' && !fact.mergedAt) continue
      if (hasCompleteChecks(fact, config.github.checks)) continue
      targets.push({ number: fact.number, sha: fact.headSha, priority: 2, order: -fact.number })
    }

    targets.sort((a, b) => a.priority - b.priority || a.order - b.order)
    const seen = new Set<string>()
    const selected = targets.filter((t) => {
      const key = `${t.number}@${t.sha}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, CHECK_BUDGET)

    for (const target of selected) {
      const checksRes = await reader.fetchJson(`${base}/repos/${repo}/commits/${target.sha}/check-runs?per_page=50`)
      if (!checksRes.ok) continue
      const runs = ((checksRes.data as { check_runs?: CheckRunData[] }).check_runs ?? [])
      for (const run of runs) {
        const dedupKey = `check:${repo}:${run.id}:${run.status}:${run.conclusion ?? ''}`
        store.insertEvent({
          source: 'resync',
          dedupKey,
          type: 'check_run',
          actor: null,
          repo,
          occurredAt: run.completed_at ?? run.started_at ?? at,
          receivedAt: at,
          payload: JSON.stringify({ ...run, pr_number: target.number, pr_sha: target.sha }),
        })
      }
    }

    // 3. 최근 릴리스/태그 수집
    const relRes = await reader.fetchJson(`${base}/repos/${repo}/releases?per_page=10`)
    if (relRes.ok) {
      const releases = relRes.data as { id: number; tag_name: string; target_commitish: string; published_at: string; html_url: string; name: string }[]
      for (const rel of releases) {
        const dedupKey = `release:${repo}:${rel.id}`
        store.insertEvent({
          source: 'resync',
          dedupKey,
          type: 'release',
          actor: null,
          repo,
          occurredAt: rel.published_at,
          receivedAt: at,
          payload: JSON.stringify(rel),
        })
      }
    }

    // 4. 배포 기록 — 환경별 최신 배포 하나의 상태가 success일 때만 '설치됨' 근거로 쓴다
    const deplRes = await reader.fetchJson(`${base}/repos/${repo}/deployments?per_page=30`)
    if (deplRes.ok) {
      const deployments = deplRes.data as { id: number; sha: string; environment: string; created_at: string }[]
      const latestByEnv = new Map<string, (typeof deployments)[number]>()
      for (const dep of deployments) if (!latestByEnv.has(dep.environment)) latestByEnv.set(dep.environment, dep)
      for (const dep of latestByEnv.values()) {
        if (!config.environments.some((e) => e.key === dep.environment)) continue
        const stRes = await reader.fetchJson(`${base}/repos/${repo}/deployments/${dep.id}/statuses?per_page=1`)
        const st = stRes.ok ? (stRes.data as { state: string; updated_at: string }[])[0] : undefined
        if (st?.state !== 'success') continue
        store.insertEvent({
          source: 'resync',
          dedupKey: `deploy:${repo}:${dep.id}`,
          type: 'deployment',
          actor: null,
          repo,
          occurredAt: st.updated_at ?? dep.created_at,
          receivedAt: at,
          payload: JSON.stringify({ id: dep.id, sha: dep.sha, environment: dep.environment }),
        })
      }
    }

    // 5. 기본 브랜치 커밋 순서 — '설치된 SHA가 PR 병합 커밋을 포함하는가' 판단용
    const repoRes = await reader.fetchJson(`${base}/repos/${repo}`)
    const branch = repoRes.ok ? (repoRes.data as { default_branch?: string }).default_branch ?? 'main' : 'main'
    const comRes = await reader.fetchJson(`${base}/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=100`)
    if (comRes.ok) {
      const shas = (comRes.data as { sha: string }[]).map((c) => c.sha)
      store.insertEvent({
        source: 'resync',
        dedupKey: `commits:${repo}:${shas[0] ?? 'none'}:${shas.length}`,
        type: 'main_commits',
        actor: null,
        repo,
        occurredAt: at,
        receivedAt: at,
        payload: JSON.stringify({ branch, shas }),
      })
    }

    store.insertCollectionRun({ repo, ok: true, at, error: null })
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    store.insertCollectionRun({ repo, ok: false, at, error: msg })
    return { ok: false, error: msg }
  }
}
