import { createHash } from 'node:crypto'
import { checksFor, type MonitorConfig } from './config'
import { EVENT_RETENTION_DAYS, type Store, type NewEvent } from './db'
import { buildFacts, type PRFact, checksSettled, requiredChecksOf } from './engine'

/** public API 60회/시간 보호 — 재동기화 1회당 체크 실행 조회 예산 */
const CHECK_BUDGET = 20

/** 실패한 필수 체크가 있는 병합 PR을 다시 조회하는 주기 (매 N번째 resync마다) */
export const FAILED_CHECK_RECHECK_EVERY = 4

/** 403 속도 제한 응답을 받으면 다음 주기로 미루는 백오프 */
export const RATE_LIMIT_BACKOFF_MS = 10 * 60_000

/** resync 1회·저장소 1개당 GitHub API 호출 상한 추정치 (PR 1 + 체크 20 + 배포 상태 9 + 저장소·커밋 2) */
export const ESTIMATED_CALLS_PER_RESYNC_PER_REPO = 32

/** 저장소 수와 수집 주기로 시간당 예상 GitHub API 호출량을 계산한다 */
export function estimateHourlyCalls(repoCount: number, resyncMinutes: number): number {
  return Math.ceil(ESTIMATED_CALLS_PER_RESYNC_PER_REPO * repoCount * (60 / resyncMinutes))
}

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

/** 필수 체크 중 하나라도 최종 실패 결론으로 끝났는가 (재실행 성공을 놓치지 않기 위한 판단) */
function hasFailedChecks(pr: PRFact | undefined, required: string[]): boolean {
  if (!pr) return false
  const latest = new Map<string, string | null>()
  for (const c of pr.checks) latest.set(c.name, c.conclusion)
  const failConclusions = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure'])
  return required.some((name) => failConclusions.has(latest.get(name) ?? ''))
}

export interface ResyncResult {
  ok: boolean
  error?: string
  /** 배포·커밋 등 부분 실패한 수집 항목 */
  partial?: string[]
  /** GitHub API 속도 제한(403)으로 백오프 중이면 true */
  rateLimited?: boolean
}

export async function resyncRepo(deps: {
  store: Store
  config: MonitorConfig
  reader: GithubReader
  now: () => Date
}, repo: string): Promise<ResyncResult> {
  const { store, config, reader, now } = deps
  const base = config.github.apiBaseUrl
  const at = now().toISOString()
  const backoffKey = `resync:backoff-until:${repo}`
  const cycleKey = `resync:cycle:${repo}`
  const offsetKey = `resync:check-offset:${repo}`
  const markRateLimited = () => {
    store.setMeta(backoffKey, new Date(now().getTime() + RATE_LIMIT_BACKOFF_MS).toISOString())
  }

  try {
    // 속도 제한 백오프 중이면 GitHub을 호출하지 않고 다음 주기로 미룬다
    const backoffUntil = store.getMeta(backoffKey)
    if (backoffUntil && now().getTime() < Date.parse(backoffUntil)) {
      return { ok: false, error: `GitHub API 속도 제한 백오프 중 (${backoffUntil}까지 재동기화를 미룹니다)`, rateLimited: true }
    }

    // 1. 열린 PR + 최근 닫힌/병합된 PR 수집
    const perPage = config.collection.pullsPerRepo
    const prRes = await reader.fetchJson(`${base}/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${perPage}`)
    if (!prRes.ok) {
      if (prRes.status === 403) {
        markRateLimited()
        const error = `GitHub API 속도 제한(403): ${RATE_LIMIT_BACKOFF_MS / 60_000}분 백오프 뒤 다음 주기에 재시도합니다`
        store.insertCollectionRun({ repo, ok: false, at, error })
        return { ok: false, error, rateLimited: true }
      }
      return { ok: false, error: `PR 조회 실패: ${prRes.status}` }
    }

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
    //    열린 PR이 예산을 넘기면 매 주기 시작점을 라운드로빈으로 돌려
    //    뒤쪽 PR도 차례를 받는다 (오프셋은 저장소에 저장해 재시작 뒤에도 이어진다).
    //    실패한 필수 체크가 있는 병합 PR은 매 FAILED_CHECK_RECHECK_EVERY번째
    //    주기마다 다시 조회해 CI 재실행 성공을 놓치지 않는다.
    const cycle = (Number(store.getMeta(cycleKey) ?? '0') || 0) + 1
    store.setMeta(cycleKey, String(cycle))
    const recheckFailed = cycle % FAILED_CHECK_RECHECK_EVERY === 0
    const facts = buildFacts(store.listEvents(), config)
    const checks = checksFor(config, repo)
    // 병합 당시 없던 필수 체크는 기다리지 않는다. 다만 모니터가 꺼진 사이 생긴 체크를 놓치지 않게,
    // 병합 후 충분히 지난 뒤 한 번은 조회하고 나서 멈춘다.
    const finalKey = (number: number, sha: string) => `resync:checks-final:${repo}#${number}@${sha}`
    const settled = (fact: PRFact | undefined): boolean => !!fact && (hasCompleteChecks(fact, checks)
      || (hasCompleteChecks(fact, requiredChecksOf(fact, checks, at)) && !!store.getMeta(finalKey(fact.number, fact.headSha))))
    const currentNumbers = new Set(prs.map((pr) => pr.number))
    const targets: { number: number; sha: string; priority: number; order: number }[] = []

    for (const [index, pr] of prs.entries()) {
      const fact = facts.prs.get(`${repo}#${pr.number}`)
      const complete = settled(fact)
      // 열린 PR은 체크 재실행을 반영해야 하므로 완료됐어도 매번 조회한다
      if (pr.state === 'open' || !complete || (recheckFailed && hasFailedChecks(fact, checks))) {
        targets.push({ number: pr.number, sha: pr.head.sha, priority: pr.state === 'open' ? 0 : 1, order: index })
      }
    }

    // 페이지 밖으로 밀렸지만 아직 CI 근거가 없는 병합 PR은 한 번씩 채워 준다
    for (const fact of facts.prs.values()) {
      if (fact.repo !== repo || currentNumbers.has(fact.number) || !fact.headSha) continue
      if (fact.state !== 'open' && !fact.mergedAt) continue
      if (settled(fact) && !(recheckFailed && hasFailedChecks(fact, checks))) continue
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
    const openTargets = deduped.filter((t) => t.priority === 0)
    const nonOpenTargets = deduped.filter((t) => t.priority > 0)
    let rotatedOpen = openTargets
    let offset = 0
    if (openTargets.length > 1) {
      offset = (Number(store.getMeta(offsetKey) ?? '0') || 0) % openTargets.length
      rotatedOpen = [...openTargets.slice(offset), ...openTargets.slice(0, offset)]
    }
    const ordered = [...rotatedOpen, ...nonOpenTargets]
    const reserved = nonOpenTargets.slice(0, RESERVED_FOR_NON_OPEN)
    const rest = ordered.filter((t) => !reserved.includes(t))
    const selected = [...reserved, ...rest].slice(0, CHECK_BUDGET)
    const selectedOpenCount = selected.filter((t) => t.priority === 0).length
    if (selectedOpenCount > 0) {
      store.setMeta(offsetKey, String((offset + selectedOpenCount) % openTargets.length))
    }

    for (const target of selected) {
      const checksRes = await reader.fetchJson(`${base}/repos/${repo}/commits/${target.sha}/check-runs?per_page=50`)
      if (!checksRes.ok) {
        if (checksRes.status === 403) {
          markRateLimited()
          const error = `GitHub API 속도 제한(403): ${RATE_LIMIT_BACKOFF_MS / 60_000}분 백오프 뒤 다음 주기에 재시도합니다`
          store.insertCollectionRun({ repo, ok: false, at, error })
          return { ok: false, error, rateLimited: true }
        }
        continue
      }
      const fact = facts.prs.get(`${repo}#${target.number}`)
      if (fact && fact.headSha === target.sha && checksSettled(fact, at) && !hasCompleteChecks(fact, checks)) store.setMeta(finalKey(target.number, target.sha), at)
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

    // 배포·커밋 수집이 실패해도 PR·체크 수집이 성공했으면 전체를 실패로
    // 보지 않고, 실패한 항목을 partial에 담아 반환·기록한다 (C8).
    const partial: string[] = []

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
          if (!stRes.ok && stRes.status === 403) markRateLimited()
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
    } else {
      partial.push('deployments')
      if (deplRes.status === 403) markRateLimited()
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
    } else {
      partial.push('commits')
      if (comRes.status === 403) markRateLimited()
    }

    store.insertCollectionRun({ repo, ok: true, at, error: null, partial: partial.length ? partial : null })
    // 보관 기한(90일)을 넘긴 오래된 이벤트와 수집 기록을 정리한다.
    // 단, 승인·배포 이벤트는 prune 대상에서 제외한다 (pruneEvents 참조):
    // 승인은 결정 기록이고, 성공 배포는 새 배포가 있기 전까지 설치 근거로 남는다.
    store.pruneEvents(new Date(now().getTime() - EVENT_RETENTION_DAYS * 24 * 3600_000).toISOString())
    return partial.length ? { ok: true, partial } : { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    store.insertCollectionRun({ repo, ok: false, at, error: msg })
    return { ok: false, error: msg }
  }
}
