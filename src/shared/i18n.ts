// 화면 언어: 영어(en)·한국어(ko).
// 화면 문구는 한국어 원문을 열쇠로 쓴다 (원문이 곧 한국어 번역). 영어는 EN 표에서 찾는다.
// 서버가 만드는 문구(판정 칸, 서명 거부 이유, 오류 메시지)도 한국어로 오므로 trServer()가 영어로 바꾼다.
// tests/i18n.test.ts가 화면·서버 코드의 한국어 문구가 모두 번역되는지 검사한다.

export type Lang = 'en' | 'ko'
export const LANGS: Lang[] = ['en', 'ko']

type Params = Record<string, string | number>

/** 화면 문구: 한국어 원문 → 영어. `{name}`은 자리표시자 */
export const EN: Record<string, string> = {
  // 머리글·공통
  '공장': 'Factory',
  '데모': 'Demo',
  '동기화 대기 중…': 'Waiting for sync…',
  'PR {n}개': 'PRs: {n}',
  'GitHub 수집 {ago}': 'GitHub synced {ago}',
  ' · 실패': ' · failed',
  ' · 일부 실패: {kinds}': ' · partial failure: {kinds}',
  '일부 수집 실패': 'Partial collection failure',
  'GitHub 수집 대기 중': 'Waiting for GitHub sync',
  '수집 주기({m}분)의 2배가 지났습니다': 'More than twice the sync interval ({m} min) has passed',
  '서버 연결 끊김': 'Server disconnected',
  '서버 응답 시간 초과 (10초)': 'Server did not respond within 10 seconds',
  '언어': 'Language',
  '{s}초 전': '{s}s ago',
  '{m}분 전': '{m}m ago',
  '{h}시간 전': '{h}h ago',
  '{d}일 전': '{d}d ago',

  // 정적 화면 (index.html)
  '지금 볼 곳': 'Look here',
  '공장 라인 현황': 'Factory line status',
  'PR 상자가 개발부터 운영까지 흘러가는 픽셀 공장 (요약은 아래 글로 제공)': 'Pixel factory where PR boxes flow from development to production (text summary below)',
  '← 공장을 좌우로 밀어서 보세요 · 상자를 탭하면 PR 정보 →': '← Swipe the factory sideways · tap a box for PR details →',
  '진행 중': 'In progress',
  '대기': 'Waiting',
  '실패': 'Failed',
  '확인 불가': 'Unknown',
  '정상': 'OK',
  '완료': 'Done',
  '상자 꼬리표 = #PR 번호(색이 상태) · 드론 = 서명된 설치 보고 · 경비원 = 위조 봉투 차단 · 상자를 가리키면 PR 정보':
    'Box tag = #PR number (color = status) · drone = signed install report · guard = blocks forged envelopes · hover a box for PR details',
  'PR 상태별 개수': 'PRs by status',
  '저장소 연결': 'Repositories',
  '승인 데스크': 'Approval desk',
  '환경 관측': 'Environments',
  '서명 검사대': 'Signature check',
  'PR 흐름': 'PR flow',
  '상태로 PR 거르기': 'Filter PRs by status',
  '단계별 PR 수': 'PRs by stage',
  '공장 접기 ▴': 'Fold factory ▴',
  '공장 펼치기 ▾': 'Show factory ▾',
  '번호·제목·작성자 검색': 'Search number, title, author',
  '정렬': 'Sort',
  '급한 순': 'Most urgent',
  '오래 멈춘 순': 'Longest idle',
  '필터 지우기': 'Clear filters',
  '운영과 설정': 'Operations and settings',
  'PR {total}개 중 {n}개 표시': 'Showing {n} of {total} PRs',
  '조건에 맞는 PR이 없습니다': 'No PRs match these filters',
  '해당 없음': 'Not applicable',
  '열림': 'Open',
  '감시할 저장소를 연결하세요': 'Connect a repository to monitor',

  // 지금 볼 곳
  '✕ 실패 {n}건 · {repo} #{num} {title}': '✕ Failed: {n} · {repo} #{num} {title}',
  '… 승인 대기 · {env} {sha}': '… Awaiting approval · {env} {sha}',
  ' (PR {n}건)': ' (PRs: {n})',
  '? 확인 불가 {n}건 · {repo} #{num}': '? Unknown: {n} · {repo} #{num}',
  '관측 끊김 · {envs}': 'Observation lost · {envs}',
  '✕ 서명 거부 {n}건 (최근 10분)': '✕ Rejected signatures: {n} (last 10 min)',
  '✕ GitHub 수집 실패': '✕ GitHub sync failed',
  '✕ GitHub 수집 실패 · {repos}': '✕ GitHub sync failed · {repos}',
  'GitHub 수집 지연 · {ago}': 'GitHub sync delayed · {ago}',
  'GitHub 수집 지연 · {repos} {ago}': 'GitHub sync delayed · {repos} {ago}',
  '✓ 지금 손댈 곳이 없습니다': '✓ Nothing needs attention',

  // PR 목록
  '수집된 PR이 없습니다. GitHub 동기화를 기다려 주세요…': 'No PRs collected yet. Waiting for GitHub sync…',
  '제목': 'Title',
  '진행 중인 PR이 없습니다': 'No PRs in progress',
  '열린 PR이 없습니다': 'No open PRs',
  '로컬': 'Local',
  '개발 중': 'In dev',
  '로컬 작업 {n}': '{n} local',
  '올리지 않은 커밋 {n}개': 'unpushed commits: {n}',
  '수정 중 파일 {n}개': 'changed files: {n}',
  '마지막 커밋 {ago}': 'last commit {ago}',
  '보고 끊김 · {ago}': 'report lost · {ago}',
  'GitHub에 없음': 'not on GitHub',
  '저장소별 PR 요약': 'PR summary by repository',
  '열림 {n}': '{n} open',
  '병합 {n}': '{n} merged',
  '최근 활동 {ago}': 'last activity {ago}',
  '봇': 'bot',
  '병합된 PR 숨기기 ▴': 'Hide merged PRs ▴',
  '병합된 PR {n}개 보기 ▾': 'Show merged PRs ({n}) ▾',
  '완료 숨기기 ▴': 'Hide done ▴',
  '완료 {n}개 보기 ▾': 'Show done ({n}) ▾',
  'GitHub에서 열기 →': 'Open on GitHub →',
  '개발': 'Dev',
  'CI': 'CI',
  'STG': 'STG',
  '검증': 'Verify',
  '운영': 'Prod',

  // 환경 관측
  '서명 관측': 'Signed report',
  'GitHub 기록': 'GitHub record',
  '근거 없음': 'No evidence',
  '키: {key}': 'Key: {key}',
  '끊김 · {ago}': 'Lost · {ago}',
  '관측 없음': 'Not observed',

  // 서명 검사대
  '에이전트': 'Agent',
  'GitHub 웹훅': 'GitHub webhook',
  '통과 {n}': 'Accepted {n}',
  '거부 {n}': 'Rejected {n}',
  '아직 받은 제출이 없습니다': 'No submissions yet',

  // 승인 데스크
  '{env}에 설치된 커밋': 'Commit installed on {env}',
  '서명 관측됨': 'Signed report',
  '관측 끊김': 'Observation lost',
  '✓ 확인 완료': '✓ Approved',
  '✕ 반려': '✕ Rejected',
  '… 이 커밋은 아직 승인되지 않았습니다': '… This commit has not been approved yet',
  '승인자 이름': 'Approver name',
  '로그인하면 모니터를 볼 수 있습니다': 'Log in to view the monitor',
  '비밀번호': 'Password',
  '로그인': 'Log in',
  '직접 써 봤고 OK': 'Tried it — OK',
  '문제 있음 (반려)': 'Problem (reject)',
  '승인자로 로그인하면 승인·반려할 수 있습니다': 'Log in as an approver to approve or reject',
  '로그인: ': 'Logged in: ',
  '로그아웃': 'Log out',
  '메모 (반려할 때는 이유 필수)': 'Note (reason required to reject)',
  '{env}의 {sha}를 직접 써 보고 확인했습니까?': 'Did you actually try {sha} on {env}?',

  // 저장소 연결
  '데모에서는 저장소를 연결할 수 없습니다': 'Repositories cannot be connected in the demo',
  '승인자로 로그인하면 저장소를 연결·해제할 수 있습니다': 'Log in as an approver to connect or remove repositories',
  '이 주소는 허용된 Host가 아니라 저장소를 바꿀 수 없습니다': 'This address is not an allowed host, so repositories cannot be changed here',
  '저장소 연결은 모니터 서버 컴퓨터(localhost)에서 열었을 때만 할 수 있습니다': 'Repositories can only be connected when this page is opened on the monitor machine (localhost)',
  '저장소는 {max}개까지 연결할 수 있습니다': 'Up to {max} repositories can be connected',
  '공개 저장소는 바로, 비공개 저장소는 읽기 권한이 있는 토큰이 있어야 연결됩니다': 'Public repositories connect right away; private ones need a token with read access',
  'GitHub 저장소 주소': 'GitHub repository address',
  '연결': 'Connect',
  '{repo} 연결 해제': 'Remove {repo}',
  '해제': 'Remove',
  '아직 감시 중인 저장소가 없습니다. 위에 GitHub 저장소 주소를 입력하세요.': 'No repositories are monitored yet. Enter a GitHub repository address above.',
  'GitHub에서 저장소를 확인하는 중…': 'Checking the repository on GitHub…',
  '{repo} 연결됨 — 수집을 시작했습니다': '{repo} connected — collection started',
  '{repo} 감시를 멈출까요? (지금까지의 기록은 남습니다)': 'Stop monitoring {repo}? (History so far is kept)',

  // 화면 낭독기 요약
  '실패 {fail}, 확인 불가 {unknown}, 진행 중 {run}, 대기 {wait}, 완료 {done}. ': 'Failed {fail}, unknown {unknown}, in progress {run}, waiting {wait}, done {done}. ',
  '주의: {items}': 'Attention: {items}',
  '손댈 곳 없음': 'Nothing needs attention',

  // 공장 캔버스
  'CI 검사': 'CI',
  'Staging': 'Staging',
  '서명 통과': 'Signed',
  '위조 거부': 'Forged',
  '출하': 'SHIP',
  '출하장': 'Dock',
  '관제실': 'Control',
  '수신함': 'Inbox',
  '안전': 'OK',
  '공장 가동 준비 중…': 'Starting the factory…',
  '쾅! 승인': 'Stamp! OK',
  '반려!': 'Rejected!',
  '검증 대기…': 'Verifying…',
  '열일 중': 'On it!',
  '이상 무!': 'All clear!',
  'CI를 통과한 PR이 main에 병합됐는지 확인해요.': 'Checks that PRs that passed CI are merged into main.',
  '병합 대기…': 'To merge…',
  '열린 PR에서 코드를 만드는 단계를 맡아요.': 'Looks after the stage where code is written in open PRs.',
  'CI 자동 검사(테스트·빌드) 결과를 지켜봐요.': 'Watches the CI checks (tests and builds).',
  'PR이 테스트 서버(Staging)에 설치됐는지 확인해요.': 'Checks whether each PR is installed on the test server (Staging).',
  '사람이 최종 확인하고 승인하는 단계를 맡아요.': 'Looks after the final human check and approval.',
  'PR이 실제 운영 서버에 배포됐는지 확인해요.': 'Checks whether each PR is deployed to production.',
  '실패 {n}건을 살피는 중': 'Looking into {n} failures',
  '벨트에서 상자를 확인하는 중': 'Checking boxes at the belt',
  '자리에서 작업하는 중': 'Working at the desk',
  ' (확인 불가 {n}건)': ' ({n} unverifiable)',
  '{n}건': '{n} PRs',
  '할 일이 없어 잠깐 산책하는 중': 'Nothing to do, taking a short walk',
  '산책 다녀와서 콧노래 부르는 중': 'Back from a walk, humming',
  '자리로 돌아가는 중': 'Heading back to the desk',
  '할 일이 없어 쉬는 중': 'Nothing to do, resting',
  '{stage} 담당': '{stage} worker',
  '경비원': 'Guard',
  '에이전트가 보내는 설치 보고의 서명을 검사하고, 위조된 보고는 막아요.': 'Checks the signature on every install report from the agents and stops forged ones.',
  '위조된 보고를 막으러 출입구로 가는 중': 'Heading to the door to stop a forged report',
  '출입구를 지키는 중 · 통과 {ok} · 거부 {bad}': 'Guarding the door · {ok} passed · {bad} rejected',
  '출하!': 'Shipped!',
  '✕ 서명 불일치!': '✕ Bad signature!',
  '승인': 'OK',
  '반려': 'NG',
}

/** 상태 이름 — 설정의 glossary가 한국어여도 영어 화면에서는 이 이름을 쓴다 */
const OVERALL_EN: Record<string, string> = { fail: 'Failed', run: 'In progress', wait: 'Waiting', unknown: 'Unknown', done: 'Done' }
const STAGE_EN: Record<string, string> = { dev: 'Dev', ci: 'CI checks', merge: 'Merge to main', staging: 'Staging', verify: 'Verify', production: 'Production' }

/** 공장 기계 화면(LCD)은 칸이 좁아 짧은 말을 따로 쓴다 */
const LCD_EN: Record<string, string> = { '실패': 'FAIL', '확인?': 'UNKN', '가동': 'RUN', '작업': 'BUSY', '대기': 'WAIT' }
export function lcdText(ko: string, lang: Lang = current): string {
  return lang === 'en' ? (LCD_EN[ko] ?? ko) : ko
}

let current: Lang = 'ko'
export function setLang(lang: Lang) { current = lang }
export function getLang(): Lang { return current }

function fill(s: string, params?: Params): string {
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s
}

/** 화면 문구 번역. 열쇠는 한국어 원문 */
export function t(ko: string, params?: Params, lang: Lang = current): string {
  return fill(lang === 'en' ? (EN[ko] ?? ko) : ko, params)
}

export function overallName(key: string, fallback: string, lang: Lang = current): string {
  return lang === 'en' ? (OVERALL_EN[key] ?? fallback) : fallback
}
export function stageName(key: string, fallback: string, lang: Lang = current): string {
  return lang === 'en' ? (STAGE_EN[key] ?? fallback) : fallback
}

// ---- 서버가 만든 문구 ----

// 판정 문구는 PR 표의 좁은 칸에 들어가므로 영어는 10자 안팎으로 짧게 쓴다 (칸 위치가 단계를 말해 준다)
const SERVER_EXACT: Record<string, string> = {
  // 판정 (engine)
  '병합 커밋 모름': 'No merge SHA',
  '커밋 이력 밖': 'Not in log',
  '관측 끊김': 'No signal',
  '개발 중': 'In dev',
  '개발 완료': 'Dev done',
  '병합됨': 'Merged',
  'CI 통과': 'CI passed',
  'CI 실패': 'CI failed',
  '실패한 채 병합': 'Merged red',
  'CI 실행 중': 'CI running',
  'CI 대기': 'CI pending',
  '러너 대기 중': 'Waiting for runner',
  'CI 취소됨': 'CI cancelled',
  'CI 확인 불가': 'CI unverifiable',
  '결론 없음': 'No conclusion',
  '병합 대기': 'To merge',
  '미병합': 'Not merged',
  '자동 검증 통과': 'Verified',
  '검증 불가 (staging 확인 불가)': 'Unverified',
  'staging 거치지 않음': 'No staging',
  '검증 대기 (staging 설치 전)': 'Not staged',
  '승인 없이 운영 배포': 'Unapproved',
  '승인 대기': 'To approve',
  'staging 대기': 'Not staged',
  // 서명 거부 이유 (ingest)
  '본문이 객체가 아님': 'Body is not an object',
  'kind는 observation이어야 함': 'kind must be "observation"',
  'seq는 양의 정수여야 함': 'seq must be a positive integer',
  'env·repo 필수': 'env and repo are required',
  'sha는 40자리 소문자 hex': 'sha must be 40 lowercase hex characters',
  'observed_at 형식 오류': 'Invalid observed_at',
  '등록되지 않은 키': 'Unregistered key',
  '서버에 키 비밀값이 설정되지 않음': 'Key secret is not configured on the server',
  '타임스탬프 형식 오류': 'Invalid timestamp',
  '타임스탬프 허용 범위 밖': 'Timestamp outside the allowed window',
  '서명 불일치': 'Signature mismatch',
  'JSON 아님': 'Not JSON',
  '감시 대상이 아닌 저장소': 'Repository is not monitored',
  '재전송된 제출 (seq)': 'Replayed submission (seq)',
  '웹훅 비밀값이 설정되지 않음': 'Webhook secret is not configured',
  '웹훅 서명 불일치': 'Webhook signature mismatch',
  'x-github-delivery 헤더가 없습니다': 'Missing x-github-delivery header',
  'pull_request 본문 없음': 'Missing pull_request body',
  'check_run 본문 없음': 'Missing check_run body',
  'deployment 본문 없음': 'Missing deployment body',
  // 저장소 연결 오류 (repos)
  '데모에서는 저장소를 연결할 수 없습니다': 'Repositories cannot be connected in the demo',
  '승인자로 로그인해야 저장소를 바꿀 수 있습니다': 'Log in as an approver to change repositories',
  '저장소 연결은 모니터 서버 컴퓨터(localhost)에서만 할 수 있습니다': 'Repositories can only be changed from the monitor machine (localhost)',
  'GitHub 저장소 주소를 확인하세요 (예: https://github.com/owner/repo)': 'Check the GitHub repository address (e.g. https://github.com/owner/repo)',
  'GitHub에 연결하지 못했습니다': 'Could not reach GitHub',
  '저장소를 찾을 수 없거나 토큰에 읽기 권한이 없습니다': 'Repository not found, or the token has no read access',
  '연결되지 않은 저장소입니다': 'This repository is not connected',
  // 승인·요청 검사 오류 (approval, app)
  '허용되지 않은 Host': 'Host not allowed',
  'Origin 헤더 필요': 'Origin header required',
  '다른 출처의 요청': 'Cross-origin request',
  'Origin 형식 오류': 'Invalid Origin',
  '수동 승인이 꺼져 있음 (자동 검증 사용 중)': 'Manual approval is off (automatic verification in use)',
  '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.': 'Too many login attempts. Try again later.',
  '요청이 너무 많습니다. 잠시 후 다시 시도하세요.': 'Too many requests. Try again later.',
  '이름 또는 비밀번호가 틀렸습니다': 'Wrong name or password',
  '로그인이 필요합니다': 'Login required',
  'CSRF 토큰 불일치': 'CSRF token mismatch',
  'sha 형식 오류': 'Invalid sha',
  'decision은 ok 또는 ng': 'decision must be ok or ng',
  '메모는 500자까지': 'Note can be at most 500 characters',
  '반려할 때는 이유를 적어 주세요': 'Please give a reason when rejecting',
  '화면의 SHA가 현재 설치된 SHA와 다릅니다. 새로고침하세요': 'The SHA on screen differs from the installed SHA. Reload the page',
  '없는 경로': 'Not found',
  '요청 본문이 너무 큽니다': 'Request body too large',
  '요청 본문이 올바르지 않습니다': 'Invalid request body',
  '요청을 처리하지 못했습니다': 'Could not process the request',
}

const SERVER_PATTERNS: [RegExp, (...m: string[]) => string][] = [
  [/^(.+) 관측 없음$/, () => 'No report'],
  [/^병합 \S+$/, () => 'Merged'],
  [/^(.+) 설치됨$/, () => 'Installed'],
  [/^(.+) 배포 대기$/, () => 'To deploy'],
  [/^승인 완료 · (.+)$/, (a) => `Approved · ${a}`],
  [/^반려 · (.+)$/, (a) => `Rejected · ${a}`],
  [/^작성자 (.+)$/, (a) => `author ${a}`],
  [/^브랜치 (.+)$/, (b) => `branch ${b}`],
  [/^알 수 없는 필드: (.*)$/, (f) => `Unknown fields: ${f}`],
  [/^이 키는 (.+) 환경만 보고할 수 있음$/, (e) => `This key may only report the ${e} environment`],
  [/^로컬 작업 형식 오류$/, () => 'Malformed local work report'],
  [/^(.+) 로컬 작업 (\d+)건$/, (e, n) => `${e} local work: ${n}`],
  [/^(.+) 관측$/, (s) => `${s} observed`],
  [/^(.+) 수신$/, (e) => `${e} received`],
  [/^이미 연결된 저장소입니다: (.+)$/, (r) => `Already connected: ${r}`],
  [/^저장소는 (\d+)개까지 연결할 수 있습니다$/, (n) => `Up to ${n} repositories can be connected`],
  [/^GitHub 응답 오류 \((\d+)\)$/, (s) => `GitHub error (${s})`],
  [/^(.+)에 설치된 SHA가 관측되지 않았습니다$/, (e) => `No installed SHA has been observed on ${e}`],
  [/^(.+) 관측이 끊겼습니다\. 에이전트를 확인하세요$/, (e) => `Observation of ${e} is lost. Check the agent`],
  [/^PR 조회 실패: (.+)$/, (s) => `Failed to fetch PRs: ${s}`],
  // 저장소에 없는 단계 (repoSettings.skipStages): 'Staging 없음', '검증 없음'
  [/^(.+) 없음$/, () => 'None'],
  [/^CI 확인 불가 \((.+)\)$/, (d) => `CI unverifiable (${trServer(d, 'en')})`],
  [/^GitHub API 속도 제한 백오프 중 \((.+)까지 재동기화를 미룹니다\)$/, (u) => `GitHub API rate limit backoff in effect (resync deferred until ${u})`],
  [/^GitHub API 속도 제한\(403\): (.+)분 백오프 뒤 다음 주기에 재시도합니다$/, (n) => `GitHub API rate limit (403): retrying next cycle after a ${n}-minute backoff`],
]

/** 서버가 보낸 한국어 문구를 화면 언어로 바꾼다. 모르는 문구는 그대로 둔다 */
export function trServer(text: string, lang: Lang = current): string {
  if (lang === 'ko' || !text) return text
  const exact = SERVER_EXACT[text]
  if (exact) return exact
  for (const [re, f] of SERVER_PATTERNS) {
    const m = re.exec(text)
    if (m) return f(...m.slice(1))
  }
  return text
}

/** 저장된 값 → 브라우저 언어 → 영어 */
export function detectLang(stored: string | null, browser: readonly string[]): Lang {
  if (stored === 'en' || stored === 'ko') return stored
  return browser.some((l) => l.toLowerCase().startsWith('ko')) ? 'ko' : 'en'
}
