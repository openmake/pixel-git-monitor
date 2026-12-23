// 서버와 웹 UI가 공유하는 타입. UI는 이 타입의 값만 그리며 상태를 직접 계산하지 않는다.

export type CellStatus = 'pass' | 'fail' | 'run' | 'wait' | 'unknown' | 'na'
export type Overall = 'fail' | 'unknown' | 'run' | 'wait' | 'done'
/** 공장 라인 순서: 개발 → CI 검사 → main 병합 → Staging 설치 → 검증(자동) → 운영 출하 */
export type StageKey = 'dev' | 'ci' | 'merge' | 'staging' | 'verify' | 'production'
export type EnvRole = 'dev' | 'staging' | 'production'

export const STAGE_KEYS: StageKey[] = ['dev', 'ci', 'merge', 'staging', 'verify', 'production']
export const OVERALL_KEYS: Overall[] = ['fail', 'unknown', 'run', 'wait', 'done']

export interface Cell {
  stage: StageKey
  status: CellStatus
  text: string
  sha: string | null
}

export interface MatrixRow {
  key: string
  repo: string
  number: number
  title: string
  author: string
  branch: string
  url: string | null
  /** 열린 PR (아직 병합되지 않음). 목록 기본 화면은 열린 PR만 보여준다 */
  open: boolean
  overall: Overall
  overallText: string
  cells: Cell[]
  /** 공장 라인에서 이 PR 상자가 놓인 스테이션 (완료면 null = 출하됨) */
  station: StageKey | null
  lastActivityAt: string | null
  /** 자동화 PR (봇 등) */
  automated: string | null
}

export interface EnvStatus {
  env: string
  role: EnvRole
  host: string
  repo: string
  sha: string | null
  observedAt: string | null
  fresh: boolean
  /** 설치 커밋을 알려 준 근거: 서명된 관측 에이전트 / GitHub 배포 기록 / 없음 */
  source: 'agent' | 'github' | null
  /** 서명 검증을 통과한 관측 에이전트 키 */
  keyId: string | null
  release: string | null
}

export interface CollectionStatus {
  repo: string
  lastRunAt: string | null
  ok: boolean | null
  error: string | null
  /** 배포·커밋 등 부분 실패한 수집 항목 (없으면 null) */
  partial?: string[] | null
}

/** 서명 검사대 — 관측 제출·웹훅 서명 검증 결과 */
export interface SecurityStatus {
  accepted: number
  rejected: number
  recent: { at: string; channel: 'agent' | 'github'; ok: boolean; keyId: string | null; reason: string }[]
}

export interface ApprovalRecord {
  env: string
  sha: string
  decision: 'ok' | 'ng'
  actor: string
  comment: string | null
  at: string
}

export interface ApprovalStatus {
  enabled: boolean
  env: string
  /** 지금 확인할 대상 = 해당 환경에 설치된(관측된) SHA */
  target: { repo: string; sha: string; observedAt: string | null; fresh: boolean } | null
  /** 대상 SHA에 대한 마지막 결정 */
  decided: ApprovalRecord | null
  recent: ApprovalRecord[]
  session: { actor: string; csrf: string } | null
}

/** 공장 단계 — 픽셀 아트 UI의 스테이션 하나 */
export interface FactoryStage {
  key: StageKey
  label: string
  /** 이 단계에 있는 PR 수 */
  count: number
  /** 실패한 PR 수 (경고등) */
  failCount: number
  /** 진행 중인 PR 수 (기계 가동) */
  runCount: number
  /** 확인 불가 PR 수 */
  unknownCount: number
}

/** 공장 전체 현황 */
export interface FactoryStatus {
  stages: FactoryStage[]
  /** 최근 완료(운영 배포)된 PR */
  recentDone: { number: number; title: string; at: string }[]
  /** 전체 PR 수 */
  totalPRs: number
  /** 카운트 */
  counts: Record<Overall, number>
}

/** 개발 폴더(worktree)의 브랜치 하나. 코드·파일 이름은 담지 않는다 */
export interface WorkBranch {
  name: string
  sha: string
  committed_at: string
  /** 원격에 없는 커밋 수 */
  unpushed: number
  /** 커밋하지 않은 파일 수 */
  changed: number
}

/** 관측 에이전트의 로컬 작업 제출 본문 (서명 대상). 매번 전체 목록을 보내 이전 것을 대신한다 */
export interface WorkSubmission {
  kind: 'work'
  seq: number
  env: string
  repo: string
  branches: WorkBranch[]
  observed_at: string
}

/** 화면에 보일 로컬 작업 한 줄 */
export interface LocalWork {
  repo: string
  env: string
  branch: string
  sha: string
  committedAt: string
  unpushed: number
  changed: number
  observedAt: string
  fresh: boolean
}

export interface MatrixResponse {
  generatedAt: string
  rows: MatrixRow[]
  /** 아직 GitHub에 올리지 않은 작업. 예전 서버의 응답에는 없다 */
  work?: LocalWork[]
  counts: Record<Overall, number>
  environments: EnvStatus[]
  collection: CollectionStatus[]
  factory: FactoryStatus
  security: SecurityStatus
  approval: ApprovalStatus
}

export interface MetaResponse {
  title: string
  demo: boolean
  stages: { key: StageKey; label: string }[]
  refreshSeconds: number
  resyncMinutes: number
  repos: string[]
}

/** 관측 에이전트 제출 본문 (서명 대상) */
export interface ObservationSubmission {
  kind: 'observation'
  /** 키별 단조 증가 번호 — 재전송 방지 */
  seq: number
  env: string
  repo: string
  sha: string
  observed_at: string
}

/** GET /api/repos — 감시 중인 저장소와, 이 요청이 목록을 바꿀 수 있는지 */
export interface ReposResponse {
  repos: string[]
  max: number
  /** login: 승인자 로그인 필요 · local: 서버 컴퓨터(localhost)에서만 · demo: 데모라 연결 불가 */
  mode: 'login' | 'local' | 'demo'
  canEdit: boolean
  /** login 모드에서 로그인돼 있으면 승인자 이름과 CSRF 토큰 */
  session: { actor: string; csrf: string } | null
}
