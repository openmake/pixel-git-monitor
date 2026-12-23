import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STAGE_KEYS, type EnvRole, type StageKey } from '../shared/types'

export interface EnvironmentConfig {
  key: string
  role: EnvRole
  host: string
}

/** 관측 에이전트 제출 키. 한 키는 자기 환경(env)만 보고할 수 있다 */
export interface AgentKeyConfig {
  keyId: string
  env: string
  /** HMAC 비밀값을 담은 환경변수 이름 (비밀값은 설정 파일에 두지 않는다) */
  secretEnv: string
}

export interface ApproverConfig {
  name: string
  /** scrypt$<salt hex>$<hash hex> — `npm run approver -- <이름>`으로 만든다 */
  passwordHash: string
}

export interface ApprovalConfig {
  enabled: boolean
  /** 수동 승인 대상 환경 (보통 staging). enabled가 false면 검증 단계는 자동으로 진행한다 */
  env: string
  approvers: ApproverConfig[]
  /** 승인 요청을 받을 Host 헤더 목록 (DNS 리바인딩 방지). 비우면 127.0.0.1·localhost:포트만 */
  allowedHosts?: string[]
}

/** 저장소마다 다른 점. 지정하지 않은 항목은 전체 설정을 따른다 */
export interface RepoSettings {
  /** 이 저장소의 필수 CI 체크 이름 (없으면 github.checks) */
  checks?: string[]
  /** 이 저장소에는 없는 단계. staging을 빼면 사람 확인(verify)도 해당 없음이 된다 */
  skipStages?: SkippableStage[]
}
export type SkippableStage = 'staging' | 'verify' | 'production'
const SKIPPABLE: readonly SkippableStage[] = ['staging', 'verify', 'production']

export interface MonitorConfig {
  title: string
  repos: string[]
  /** 키는 owner/repo (대소문자 무시) */
  repoSettings?: Record<string, RepoSettings>
  environments: EnvironmentConfig[]
  github: {
    tokenEnv: string
    apiBaseUrl: string
    /** 웹훅 서명 비밀값 환경변수. 값이 없으면 /ingest/github는 닫힌다 */
    webhookSecretEnv?: string
    checks: string[]
    automation: { authors: string[]; branches: string[] }
  }
  agents: AgentKeyConfig[]
  approval: ApprovalConfig
  /** requireLogin: 화면·조회 API도 로그인한 승인자만 볼 수 있다 (기본 false). /ingest는 서명으로 따로 검증한다 */
  access?: { requireLogin: boolean }
  freshness: { observationMinutes: number; maxClockSkewSeconds: number }
  collection: { resyncMinutes: number; pullsPerRepo: number }
  ui: { refreshSeconds: number }
  glossary: {
    stages: { key: StageKey; label: string }[]
    cell: Record<string, { label: string; icon: string }>
    overall: Record<string, string>
  }
}

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function defaultConfigPath(): string {
  return process.env['PIXEL_CONFIG'] ?? join(projectRoot, 'config', 'monitor.config.json')
}

export function defaultDataDir(): string {
  return process.env['PIXEL_DATA'] ?? join(projectRoot, 'data')
}

export function loadConfig(path = defaultConfigPath()): MonitorConfig {
  return validateConfig(JSON.parse(readFileSync(path, 'utf8')))
}

function fail(msg: string): never {
  throw new Error(`monitor.config: ${msg}`)
}

export function validateConfig(raw: unknown): MonitorConfig {
  const c = raw as MonitorConfig
  if (!c || typeof c !== 'object') fail('객체가 아님')
  // 비어 있어도 된다: 화면에서 GitHub 주소를 입력해 연결한다
  if (!Array.isArray(c.repos)) fail('repos 배열 필수')
  for (const r of c.repos) if (!/^[\w.-]+\/[\w.-]+$/.test(r)) fail(`repos 형식 오류: ${r}`)
  for (const role of ['dev', 'staging', 'production'] as const) {
    const n = (c.environments ?? []).filter((e) => e.role === role).length
    if (n !== 1) fail(`environments에 role=${role} 환경이 정확히 1개 필요 (현재 ${n})`)
  }
  if (!c.github?.tokenEnv) fail('github.tokenEnv 필수')
  if (!c.github.checks?.length) fail('github.checks 필수')
  if (!c.github.apiBaseUrl) fail('github.apiBaseUrl 필수')
  // 끝의 /는 URL을 이어붙일 때 //가 되어 GitHub 호출을 망가뜨린다
  c.github.apiBaseUrl = c.github.apiBaseUrl.replace(/\/+$/, '')
  if (!(c.collection?.resyncMinutes > 0)) fail('collection.resyncMinutes 양수 필요')
  if (!(Number.isInteger(c.collection?.pullsPerRepo) && c.collection.pullsPerRepo > 0)) fail('collection.pullsPerRepo 양의 정수 필요')
  if (!(c.ui?.refreshSeconds > 0)) fail('ui.refreshSeconds 양수 필요')

  c.repoSettings ??= {}
  if (typeof c.repoSettings !== 'object' || Array.isArray(c.repoSettings)) fail('repoSettings는 객체여야 함')
  for (const [repo, rs] of Object.entries(c.repoSettings)) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) fail(`repoSettings 키 형식 오류: ${repo}`)
    if (rs.checks !== undefined && !(Array.isArray(rs.checks) && rs.checks.length && rs.checks.every((x) => typeof x === 'string' && x))) fail(`repoSettings[${repo}].checks는 비어 있지 않은 문자열 배열이어야 함`)
    if (rs.skipStages !== undefined && !(Array.isArray(rs.skipStages) && rs.skipStages.every((x) => SKIPPABLE.includes(x)))) fail(`repoSettings[${repo}].skipStages는 ${SKIPPABLE.join('·')} 중에서만`)
  }

  const envKeys = new Set(c.environments.map((e) => e.key))
  if (envKeys.size !== c.environments.length) fail('environments.key 중복')
  c.agents ??= []
  const keyIds = new Set<string>()
  const secretEnvs = new Set<string>()
  for (const a of c.agents) {
    if (!/^[A-Za-z0-9._-]{2,64}$/.test(a.keyId ?? '')) fail(`agents.keyId 형식 오류: ${a.keyId}`)
    if (keyIds.has(a.keyId)) fail(`agents.keyId 중복: ${a.keyId}`)
    keyIds.add(a.keyId)
    if (!envKeys.has(a.env)) fail(`agents[${a.keyId}].env가 environments에 없음: ${a.env}`)
    if (!a.secretEnv) fail(`agents[${a.keyId}].secretEnv 필수`)
    if (secretEnvs.has(a.secretEnv)) fail(`agents.secretEnv 중복: ${a.secretEnv}`)
    secretEnvs.add(a.secretEnv)
  }

  c.approval ??= { enabled: false, env: envByRole(c, 'staging').key, approvers: [] }
  c.approval.approvers ??= []
  if (c.approval.enabled && !envKeys.has(c.approval.env)) fail(`approval.env가 environments에 없음: ${c.approval.env}`)
  // 승인자 계정은 수동 승인이 꺼져 있어도 저장소 연결용 로그인에 쓰이므로 항상 검사한다
  const approverNames = new Set<string>()
  for (const p of c.approval.approvers) {
    if (!/^[a-z0-9._-]{2,32}$/.test(p.name ?? '')) fail(`approval.approvers.name 형식 오류: ${p.name}`)
    if (approverNames.has(p.name)) fail(`approval.approvers.name 중복: ${p.name}`)
    approverNames.add(p.name)
    if (!/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(p.passwordHash ?? '')) fail(`approval.approvers[${p.name}].passwordHash 형식 오류`)
  }

  c.access ??= { requireLogin: false }
  // 문자열 "false" 같은 값이 조용히 켜지거나 꺼지지 않게 boolean만 받는다
  if (typeof c.access.requireLogin !== 'boolean') fail('access.requireLogin은 true 또는 false')
  if (c.access.requireLogin && !c.approval.approvers.length) fail('access.requireLogin을 켜려면 approval.approvers에 계정이 필요합니다 (npm run approver -- <이름>)')

  c.freshness = { observationMinutes: c.freshness?.observationMinutes ?? 5, maxClockSkewSeconds: c.freshness?.maxClockSkewSeconds ?? 300 }
  if (!(c.freshness.observationMinutes > 0)) fail('freshness.observationMinutes 양수 필요')
  if (!(c.freshness.maxClockSkewSeconds > 0)) fail('freshness.maxClockSkewSeconds 양수 필요')
  return c
}

export function envByRole(config: MonitorConfig, role: EnvRole): EnvironmentConfig {
  return config.environments.find((e) => e.role === role)!
}

const STAGE_LABEL: Record<StageKey, string> = { dev: '개발', ci: 'CI 검사', merge: 'main 병합', staging: 'Staging', verify: '검증', production: '운영' }

/** 화면에 보일 단계 전체를 라인 순서대로. 설정에 이름이 없는 단계(예전 설정 파일)는 기본 이름을 쓴다 */
export function stagesOf(config: MonitorConfig): { key: StageKey; label: string }[] {
  return STAGE_KEYS.map((key) => ({ key, label: config.glossary.stages.find((s) => s.key === key)?.label ?? STAGE_LABEL[key] }))
}

/** 저장소별 설정 (키 대소문자 무시) */
export function repoSettingsOf(config: MonitorConfig, repo: string): RepoSettings {
  const lower = repo.toLowerCase()
  for (const [k, v] of Object.entries(config.repoSettings ?? {})) if (k.toLowerCase() === lower) return v
  return {}
}

/** 저장소의 필수 CI 체크 이름 */
export function checksFor(config: MonitorConfig, repo: string): string[] {
  return repoSettingsOf(config, repo).checks ?? config.github.checks
}
