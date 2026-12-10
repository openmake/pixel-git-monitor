import type { MonitorConfig } from './config'
import type { StoredEvent } from './db'
import type {
  ApprovalRecord, Cell, CellStatus, EnvRole, EnvStatus, FactoryStage, FactoryStatus, MatrixRow, Overall, StageKey,
} from '../shared/types'
import { STAGE_KEYS } from '../shared/types'

/** PR 이벤트에서 사실을 모아 각 단계의 상태를 판정한다 (순수 함수). */

export interface PRFact {
  number: number
  title: string
  author: string
  branch: string
  url: string | null
  repo: string
  headSha: string
  mergeSha: string | null
  state: string
  mergedAt: string | null
  updatedAt: string
  automated: string | null
  checks: { name: string; status: string; conclusion: string | null; at: string; prSha?: string }[]
}

/** 저장소별 기본 브랜치 커밋 순서 (0 = 최신) */
export type CommitOrder = Map<string, Map<string, number>>

/** 환경별 최신 설치 근거 */
export interface EnvFact {
  env: string
  repo: string
  sha: string
  at: string
  source: 'agent' | 'github'
  keyId: string | null
}

export interface Facts {
  prs: Map<string, PRFact>
  commits: CommitOrder
  /** `${env}|${repo}` → 마지막 관측 */
  observations: Map<string, EnvFact>
  /** `${env}|${repo}` → 마지막 GitHub 배포 기록 */
  deployments: Map<string, EnvFact>
  approvals: (ApprovalRecord & { repo: string })[]
}

function isAutomated(config: MonitorConfig, author: string, branch: string): string | null {
  const auto = config.github.automation
  if (auto.authors.some((a) => a.toLowerCase() === author.toLowerCase())) return `작성자 ${author}`
  // 브랜치 비교는 대소문자를 구분하지 않는다 (작성자는 소문자로 비교한다)
  const lowerBranch = branch.toLowerCase()
  if (auto.branches.some((b) => {
    const lower = b.toLowerCase()
    if (lower.endsWith('*')) return lowerBranch.startsWith(lower.slice(0, -1))
    return lowerBranch === lower
  })) return `브랜치 ${branch}`
  return null
}

const envKey = (env: string, repo: string) => `${env}|${repo}`

export function buildFacts(events: StoredEvent[], config: MonitorConfig): Facts {
  const prs = new Map<string, PRFact>()
  const commits: CommitOrder = new Map()
  const observations = new Map<string, EnvFact>()
  const deployments = new Map<string, EnvFact>()
  const approvals: Facts['approvals'] = []

  // PR 이벤트 → 사실
  for (const e of events) {
    if (e.type === 'pull_request' && e.repo) {
      const p = e.payload as Record<string, unknown>
      const num = (p.number ?? (p as any).pull_request?.number) as number
      if (!num) continue
      const key = `${e.repo}#${num}`
      const existing = prs.get(key)
      const user = p.user as { login: string } | undefined
      const head = p.head as { ref: string; sha: string } | undefined
      const author = user?.login ?? existing?.author ?? ''
      const branch = head?.ref ?? existing?.branch ?? ''
      const newHeadSha = head?.sha ?? existing?.headSha ?? ''
      // HEAD가 바뀌면 이전 HEAD의 체크는 무효 — 새 체크가 올 때까지 CI 대기
      const headChanged = !!existing?.headSha && !!newHeadSha && existing.headSha !== newHeadSha
      prs.set(key, {
        number: num,
        title: (p.title as string) ?? existing?.title ?? '',
        author,
        branch,
        url: (p.html_url as string) ?? existing?.url ?? null,
        repo: e.repo,
        headSha: newHeadSha,
        mergeSha: (p.merge_commit_sha as string | null) ?? existing?.mergeSha ?? null,
        state: (p.state as string) ?? existing?.state ?? 'open',
        mergedAt: (p.merged_at as string | null) ?? existing?.mergedAt ?? null,
        updatedAt: (p.updated_at as string) ?? existing?.updatedAt ?? '',
        automated: isAutomated(config, author, branch),
        checks: headChanged ? [] : existing?.checks ?? [],
      })
    }
  }

  for (const e of events) {
    if (!e.repo) continue
    const p = e.payload as Record<string, unknown>
    switch (e.type) {
      case 'check_run': {
        // Check run 이벤트 → PR에 연결 (현재 HEAD의 체크만 반영)
        const prNum = p.pr_number as number | undefined
        const prSha = p.pr_sha as string | undefined
        if (!prNum) break
        const pr = prs.get(`${e.repo}#${prNum}`)
        if (!pr) break
        if (prSha && prSha !== pr.headSha) break
        pr.checks.push({ name: p.name as string, status: p.status as string, conclusion: p.conclusion as string | null, at: e.occurredAt, prSha })
        break
      }
      case 'main_commits': {
        // 가장 최근 수집본이 이전 것을 대체한다
        const shas = (p.shas as string[] | undefined) ?? []
        commits.set(e.repo, new Map(shas.map((s, i) => [s.toLowerCase(), i])))
        break
      }
      case 'observation': {
        const env = p.env as string
        const prev = observations.get(envKey(env, e.repo))
        if (!prev || prev.at <= e.occurredAt) {
          observations.set(envKey(env, e.repo), { env, repo: e.repo, sha: (p.sha as string).toLowerCase(), at: e.occurredAt, source: 'agent', keyId: (p.key_id as string) ?? null })
        }
        break
      }
      case 'deployment': {
        const env = p.environment as string
        const sha = p.sha as string | undefined
        if (!env || !sha) break
        const prev = deployments.get(envKey(env, e.repo))
        if (!prev || prev.at <= e.occurredAt) {
          deployments.set(envKey(env, e.repo), { env, repo: e.repo, sha: sha.toLowerCase(), at: e.occurredAt, source: 'github', keyId: null })
        }
        break
      }
      case 'approval': {
        approvals.push({
          repo: e.repo,
          env: p.env as string,
          sha: (p.sha as string).toLowerCase(),
          decision: p.decision === 'ok' ? 'ok' : 'ng',
          actor: e.actor ?? '?',
          comment: (p.comment as string | null) ?? null,
          at: e.occurredAt,
        })
        break
      }
    }
  }
  approvals.sort((a, b) => a.at.localeCompare(b.at))

  return { prs, commits, observations, deployments, approvals }
}

/**
 * 설치된 커밋(installed)이 대상 커밋(target)을 포함하는가.
 * true/false = 기본 브랜치 이력으로 판단됨, null = 이력에 없어 판단 불가.
 */
export function includesCommit(commits: CommitOrder, repo: string, installed: string, target: string): boolean | null {
  const a = installed.toLowerCase()
  const b = target.toLowerCase()
  if (a === b) return true
  const order = commits.get(repo)
  if (!order) return null
  const ia = order.get(a)
  if (ia === undefined) return null
  const ib = order.get(b)
  // 대상이 이력에 없으면 판단 불가(null)다. 최근 100개보다 오래된
  // 병합 커밋인지, 이력에 애초에 없는 커밋(다른 브랜치·포크·잘못된 SHA)인지
  // 수집된 이력만으로는 구분할 수 없기 때문이다. 모른다고 통과로
  // 보는 대신 확인 불가로 두는 것이 안전하다.
  if (ib === undefined) return null
  return ia <= ib
}

function evaluateCI(pr: PRFact, config: MonitorConfig): CellStatus {
  const requiredChecks = config.github.checks
  if (!pr.checks.length) return 'wait'

  const latest = new Map<string, { status: string; conclusion: string | null }>()
  // 체크에 기록된 HEAD가 현재 HEAD와 다르면 무시한다 (예전 HEAD의 결과로 오판 방지)
  for (const c of pr.checks) {
    if (c.prSha && c.prSha !== pr.headSha) continue
    latest.set(c.name, { status: c.status, conclusion: c.conclusion })
  }

  let allPass = true
  let anyFail = false
  let anyRunning = false

  for (const name of requiredChecks) {
    const c = latest.get(name)
    if (!c) { allPass = false; continue }
    if (c.status !== 'completed') { anyRunning = true; allPass = false; continue }
    if (c.conclusion === 'success' || c.conclusion === 'skipped' || c.conclusion === 'neutral') continue
    if (c.conclusion === 'failure' || c.conclusion === 'cancelled' || c.conclusion === 'timed_out') { anyFail = true; allPass = false }
    else allPass = false
  }

  if (anyFail) return 'fail'
  if (anyRunning) return 'run'
  if (allPass) return 'pass'
  return 'wait'
}

export interface ResolvedEnv extends EnvStatus {}

/** 환경의 현재 설치 SHA: 신선한 관측 > GitHub 배포 기록. 관측이 끊겼으면 fresh=false */
export function resolveEnvironments(facts: Facts, config: MonitorConfig, now: string): ResolvedEnv[] {
  const limitMs = config.freshness.observationMinutes * 60_000
  const out: ResolvedEnv[] = []
  for (const repo of config.repos) {
    for (const env of config.environments) {
      const obs = facts.observations.get(envKey(env.key, repo))
      const dep = facts.deployments.get(envKey(env.key, repo))
      const agentConfigured = config.agents.some((a) => a.env === env.key)
      const pick = obs ?? (agentConfigured ? undefined : dep)
      // GitHub 배포 기록은 에이전트 관측과 달리 심장박동이 아니라 사건이다.
      // 에이전트가 없는 환경의 폴백으로만 쓰이므로, 성공 배포는 그 뒤에
      // 새 배포가 있기 전까지 설치된 상태로 본다. 그래서 신선도 제한은
      // 에이전트 관측에만 적용하고, GitHub 기록에는 적용하지 않는다.
      // (의도된 폴백이다. 에이전트가 있으면 배포 기록은 쓰지 않는다.)
      const fresh = !!pick && (pick.source === 'github' || Date.parse(now) - Date.parse(pick.at) <= limitMs)
      out.push({
        env: env.key,
        role: env.role,
        host: env.host,
        repo,
        sha: pick?.sha ?? null,
        observedAt: pick?.at ?? null,
        fresh,
        source: pick?.source ?? null,
        keyId: pick?.keyId ?? null,
        release: null,
      })
    }
  }
  return out
}

function envCell(stage: StageKey, env: ResolvedEnv | undefined, pr: PRFact, facts: Facts, label: string): Cell {
  const target = pr.mergeSha
  if (!env?.sha) return { stage, status: 'unknown', text: `${label} 관측 없음`, sha: null }
  if (!target) return { stage, status: 'unknown', text: '병합 커밋 모름', sha: env.sha }
  const inc = includesCommit(facts.commits, pr.repo, env.sha, target)
  if (inc === null) return { stage, status: 'unknown', text: '커밋 이력 밖', sha: env.sha }
  if (!env.fresh) return { stage, status: 'unknown', text: '관측 끊김', sha: env.sha }
  if (inc) return { stage, status: 'pass', text: `${label} 설치됨`, sha: env.sha }
  return { stage, status: 'wait', text: `${label} 배포 대기`, sha: env.sha }
}

function overallFromCells(cells: Cell[]): Overall {
  // 개발 단계는 안내용 — 열린 PR의 '개발 중'이 전체 판정을 막지 않는다
  const judged = cells.filter((c) => c.stage !== 'dev')
  if (judged.some((c) => c.status === 'fail')) return 'fail'
  if (judged.some((c) => c.status === 'unknown')) return 'unknown'
  if (judged.some((c) => c.status === 'run')) return 'run'
  if (judged.every((c) => c.status === 'pass' || c.status === 'na')) return 'done'
  return 'wait'
}

/** PR 상자가 놓인 스테이션 = 처음으로 통과하지 못한 단계 */
function stationOf(cells: Cell[]): StageKey | null {
  for (const c of cells) {
    if (c.stage === 'dev' && c.status === 'run') continue
    if (c.status === 'pass' || c.status === 'na') continue
    return c.stage
  }
  return null
}

export interface EngineOutput {
  rows: MatrixRow[]
  counts: Record<Overall, number>
  factory: FactoryStatus
  environments: ResolvedEnv[]
  approvals: Facts['approvals']
}

const NA = (stage: StageKey, text: string, sha: string | null = null): Cell => ({ stage, status: 'na', text, sha })

export function evaluate(opts: { facts: Facts; config: MonitorConfig; now: string }): EngineOutput {
  const { facts, config, now } = opts
  const rows: MatrixRow[] = []
  const counts: Record<Overall, number> = { fail: 0, unknown: 0, run: 0, wait: 0, done: 0 }
  const environments = resolveEnvironments(facts, config, now)
  const stagingEnv = config.environments.find((e) => e.role === 'staging')!.key
  const prodEnv = config.environments.find((e) => e.role === 'production')!.key
  const label = (k: StageKey) => config.glossary.stages.find((s) => s.key === k)?.label ?? k

  for (const [key, pr] of facts.prs) {
    // 연결을 끊은 저장소의 PR은 보이지 않는다 (기록은 남겨 둔다)
    if (!config.repos.includes(pr.repo)) continue
    // 병합 없이 닫힌 PR은 라인에서 뺀다 (폐기)
    if (pr.state === 'closed' && !pr.mergedAt) continue

    const open = !pr.mergedAt
    const ciStatus = evaluateCI(pr, config)
    const envOf = (envName: string) => environments.find((e) => e.env === envName && e.repo === pr.repo)

    const dev: Cell = open
      ? { stage: 'dev', status: 'run', text: '개발 중', sha: pr.headSha }
      : { stage: 'dev', status: 'pass', text: '병합됨', sha: pr.mergeSha }
    const ci: Cell = {
      stage: 'ci',
      status: ciStatus,
      text: ciStatus === 'pass' ? 'CI 통과' : ciStatus === 'fail' ? 'CI 실패' : ciStatus === 'run' ? 'CI 실행 중' : 'CI 대기',
      sha: pr.headSha,
    }

    let staging: Cell
    let verify: Cell
    let production: Cell
    if (open) {
      staging = ciStatus === 'pass' ? { stage: 'staging', status: 'wait', text: '병합 대기', sha: null } : NA('staging', '미병합')
      verify = NA('verify', '미병합')
      production = NA('production', '미병합')
    } else {
      staging = envCell('staging', envOf(stagingEnv), pr, facts, label('staging'))
      production = envCell('production', envOf(prodEnv), pr, facts, label('production'))

      if (!config.approval.enabled) {
        // 자동 검증: 병합 커밋이 staging에 설치된 것이 서명된 관측으로 확인되면 자동으로 통과한다
        if (staging.status === 'pass') verify = { stage: 'verify', status: 'pass', text: '자동 검증 통과', sha: staging.sha }
        else if (staging.status === 'unknown') verify = { stage: 'verify', status: 'unknown', text: '검증 불가 (staging 확인 불가)', sha: null }
        else if (production.status === 'pass') verify = NA('verify', 'staging 거치지 않음')
        else verify = { stage: 'verify', status: 'wait', text: '검증 대기 (staging 설치 전)', sha: null }
      } else {
        const covering = facts.approvals.filter((a) =>
          a.repo === pr.repo && a.env === config.approval.env && pr.mergeSha && includesCommit(facts.commits, pr.repo, a.sha, pr.mergeSha) === true)
        // 마지막 결정이 이긴다: OK 뒤에 NG가 오면 반려, NG 뒤에 OK가 오면 승인.
        // covering은 buildFacts()에서 시간순으로 정렬돼 있어 at(-1)이 가장 최근 결정이다.
        const last = covering.at(-1)
        if (last?.decision === 'ok') verify = { stage: 'verify', status: 'pass', text: `승인 완료 · ${last.actor}`, sha: last.sha }
        else if (production.status === 'pass') verify = { stage: 'verify', status: 'fail', text: '승인 없이 운영 배포', sha: null }
        else if (last?.decision === 'ng') verify = { stage: 'verify', status: 'fail', text: `반려 · ${last.actor}`, sha: last.sha }
        else if (staging.status === 'pass') verify = { stage: 'verify', status: 'wait', text: '승인 대기', sha: null }
        else verify = NA('verify', 'staging 대기')
      }
      // 수동 승인 전이면 운영 '배포 대기'는 아직 해당 없음으로 둔다
      if (config.approval.enabled && verify.status !== 'pass' && production.status === 'wait') production = NA('production', '승인 대기', production.sha)
    }

    const cells: Cell[] = [dev, ci, staging, verify, production]
    const overall = overallFromCells(cells)
    counts[overall]++

    rows.push({
      key,
      repo: pr.repo,
      number: pr.number,
      title: pr.title,
      author: pr.author,
      branch: pr.branch,
      url: pr.url,
      overall,
      overallText: config.glossary.overall[overall] ?? overall,
      cells,
      station: stationOf(cells),
      lastActivityAt: pr.updatedAt,
      automated: pr.automated,
    })
  }

  // 최근 활동순 정렬
  rows.sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''))

  // 공장 현황 계산
  const stageMap = Object.fromEntries(STAGE_KEYS.map((k) => [k, { key: k, label: label(k), count: 0, failCount: 0, runCount: 0, unknownCount: 0 }])) as Record<StageKey, FactoryStage>
  for (const row of rows) {
    if (!row.station) continue
    const s = stageMap[row.station]
    const cell = row.cells.find((c) => c.stage === row.station)!
    s.count++
    if (cell.status === 'fail') s.failCount++
    if (cell.status === 'run') s.runCount++
    if (cell.status === 'unknown') s.unknownCount++
  }
  // 열린 PR은 개발 스테이션에서 작업 중으로도 센다 (작업자 애니메이션용)
  stageMap.dev.runCount = rows.filter((r) => r.cells[0]!.status === 'run').length

  const recentDone = rows
    .filter((r) => r.overall === 'done')
    .slice(0, 5)
    .map((r) => ({ number: r.number, title: r.title, at: r.lastActivityAt ?? '' }))

  return {
    rows,
    counts,
    environments,
    approvals: facts.approvals,
    factory: {
      stages: STAGE_KEYS.map((k) => stageMap[k]),
      recentDone,
      totalPRs: rows.length,
      counts,
    },
  }
}

export function envRoleOf(config: MonitorConfig, env: string): EnvRole | null {
  return config.environments.find((e) => e.key === env)?.role ?? null
}
