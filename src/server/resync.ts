import { createHash } from 'node:crypto'
import type { MonitorConfig } from './config'
import { EVENT_RETENTION_DAYS, type Store, type NewEvent } from './db'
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
    const deduped = targets.filter((t) => {
      const key = `${t.number}@${t.sha}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    // 열린 PR만 20개를 넘기면 닫힌 PR이 영원히 밀린다. 예산의 일부(5회)는
    // 열린 PR이 아닌 대상(미완료 병합·백필)에 먼저 배정하고, 나머지를
    // 우선순위 순으로 채운다. 닫힌 PR도 언젠가는 차례가 온다.
    const RESERVED_FOR_NON_OPEN = 5
    const nonOpen = deduped.filter((t) => t.priority > 0)
    const reserved = nonOpen.slice(0, RESERVED_FOR_NON_OPEN)
    const rest = deduped.filter((t) => !reserved.includes(t))
    const selected = [...reserved, ...rest].slice(0, CHECK_BUDGET)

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

    // 3. 릴리스는 수집하지 않는다 — 판정 엔진이 release 이벤트를 쓰지 않아
    //    저장만 하고 DB만 키우기 때문이다. 릴리스를 판정에 쓰게 되면 그때 다시 수집한다.

    // 4. 배포 기록 — 환경별로 가장 최근의 성공 배포를 '설치됨' 근거로 쓴다.
    //    최신 배포가 실패했어도 이전 성공 배포가 아직 깔려 있을 수 있으니,
    //    환경당 최근 3개까지 거슬러 올라가며 첫 성공을 찾는다.
    //    '최신'은 GitHub 반환 순서에 맡기지 않고 생성 시각으로 정렬한다.
    const deplRes = await reader.fetchJson(`${base}/repos/${repo}/deployments?per_page=30`)
    if (deplRes.ok) {
      const deployments = deplRes.data as { id: number; sha: string; environment: string; created_at: string }[]
      const sorted = [...deployments].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
      const recentByEnv = new Map<string, (typeof deployments)[number][]>()
      for (const dep of sorted) {
        if (!config.environments.some((e) => e.key === dep.environment)) continue
        const list = recentByEnv.get(dep.environment) ?? []
        if (list.length < 3) list.push(dep)
        recentByEnv.set(dep.environment, list)
      }
      for (const deps of recentByEnv.values()) {
        for (const dep of deps) {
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
          break
        }
      }
    }

    // 5. 기본 브랜치 커밋 순서 — '설치된 SHA가 PR 병합 커밋을 포함하는가' 판단용
    const repoRes = await reader.fetchJson(`${base}/repos/${repo}`)
    const branch = repoRes.ok ? (repoRes.data as { default_branch?: string }).default_branch ?? 'main' : 'main'
    const comRes = await reader.fetchJson(`${base}/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=100`)
    if (comRes.ok) {
      const shas = (comRes.data as { sha: string }[]).map((c) => c.sha)
      // 최신 커밋과 개수만 보면 force-push·rebase로 중간만 바뀐 경우를 놓친다.
      // 전체 목록의 해시를 키에 넣어 중간 변경도 새 이벤트로 만든다.
      const listHash = createHash('sha256').update(shas.join(',')).digest('hex').slice(0, 12)
      store.insertEvent({
        source: 'resync',
        dedupKey: `commits:${repo}:${shas[0] ?? 'none'}:${shas.length}:${listHash}`,
        type: 'main_commits',
        actor: null,
        repo,
        occurredAt: at,
        receivedAt: at,
        payload: JSON.stringify({ branch, shas }),
      })
    }

    store.insertCollectionRun({ repo, ok: true, at, error: null })
    // 보관 기한(90일)을 넘긴 오래된 이벤트와 수집 기록을 정리한다.
    // 판정은 최근 이력만으로 하므로, 오래된 PR·승인 기록은 화면에서 빠진다.
    store.pruneEvents(new Date(now().getTime() - EVENT_RETENTION_DAYS * 24 * 3600_000).toISOString())
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    store.insertCollectionRun({ repo, ok: false, at, error: msg })
    return { ok: false, error: msg }
  }
}
