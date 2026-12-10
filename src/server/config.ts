import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EnvRole, StageKey } from '../shared/types'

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

export interface MonitorConfig {
  title: string
  repos: string[]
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
  if (c.approval.enabled) {
    if (!envKeys.has(c.approval.env)) fail(`approval.env가 environments에 없음: ${c.approval.env}`)
    const names = new Set<string>()
    for (const p of c.approval.approvers ?? []) {
      if (!/^[a-z0-9._-]{2,32}$/.test(p.name ?? '')) fail(`approval.approvers.name 형식 오류: ${p.name}`)
      if (names.has(p.name)) fail(`approval.approvers.name 중복: ${p.name}`)
      names.add(p.name)
      if (!/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(p.passwordHash ?? '')) fail(`approval.approvers[${p.name}].passwordHash 형식 오류`)
    }
  }

  c.freshness = { observationMinutes: c.freshness?.observationMinutes ?? 5, maxClockSkewSeconds: c.freshness?.maxClockSkewSeconds ?? 300 }
  if (!(c.freshness.observationMinutes > 0)) fail('freshness.observationMinutes 양수 필요')
  if (!(c.freshness.maxClockSkewSeconds > 0)) fail('freshness.maxClockSkewSeconds 양수 필요')
  return c
}

export function envByRole(config: MonitorConfig, role: EnvRole): EnvironmentConfig {
  return config.environments.find((e) => e.role === role)!
}
