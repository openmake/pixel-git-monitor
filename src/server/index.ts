import { chmodSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from './app'
import { defaultDataDir, loadConfig } from './config'
import { openStore } from './db'
import { initRepos } from './repos'
import { createPublicReader, createTokenReader, estimateHourlyCalls, resyncRepo, type GithubReader } from './resync'
import { loadGithubToken } from './token'

const config = loadConfig()
const store = openStore(defaultDataDir())
// 화면에서 연결한 저장소 목록(DB)이 있으면 설정 파일 대신 쓴다
initRepos(config, store)
// 기본은 이 컴퓨터(127.0.0.1)에서만 듣는다. 기본 설정에서는 읽기 API에 인증이 없어서
// 0.0.0.0으로 열어 두면 같은 네트워크의 누구나 PR 목록을 볼 수 있다.
// 다른 기기에서 보고 싶으면 HOST=0.0.0.0 으로 명시적으로 열 것.
const port = Number(process.env['PORT'] || 4820)
const host = process.env['HOST'] || '127.0.0.1'
if (host !== '127.0.0.1' && host !== 'localhost' && !config.access?.requireLogin) {
  console.warn(`[pixel-monitor] 경고: ${host}:${port} 로 외부에 열려 있습니다. 읽기 API(/api/matrix 등)에 인증이 없으니 필요한 경우에만 여세요. 로그인을 요구하려면 access.requireLogin을 켜세요.`)
}
const extraHosts = (process.env['PIXEL_ALLOWED_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean)
if (extraHosts.length) {
  const baseHosts = config.approval.allowedHosts?.length ? config.approval.allowedHosts : [`127.0.0.1:${port}`, `localhost:${port}`]
  config.approval.allowedHosts = [...new Set([...baseHosts, ...extraHosts])]
}

console.log(`[pixel-monitor] 감시 대상: ${config.repos.length ? config.repos.join(', ') : '없음 — 화면에서 GitHub 저장소 주소를 입력해 연결하세요'}`)

// 비밀 파일은 0600(소유자만 읽기)이어야 한다. 문서에만 적혀 있고 강제하지
// 않으면, 토큰·비밀값이 담긴 파일이 다른 사용자에게 그대로 읽힌다.
function enforceSecretFileMode(path: string, label: string): void {
  try {
    if ((statSync(path).mode & 0o077) !== 0) {
      chmodSync(path, 0o600)
      console.log(`[pixel-monitor] ${label} 권한을 0600으로 바꿨습니다: ${path}`)
    }
  } catch (err) {
    // 파일이 없으면 할 일이 없다. 그 밖의 오류만 알린다.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[pixel-monitor] ${label} 권한을 확인하지 못했습니다: ${path} (${(err as Error).message})`)
    }
  }
}
const configDir = join(process.env['XDG_CONFIG_HOME'] ?? join(homedir(), '.config'), 'pixel-git-monitor')
enforceSecretFileMode(join(configDir, 'monitor.env'), 'monitor.env')

// GitHub 재동기화
const tokenPath = process.env[config.github.tokenEnv]
let reader: GithubReader
if (tokenPath) {
  const loaded = loadGithubToken(tokenPath)
  if (loaded.kind === 'error') {
    // EACCES·EISDIR 등은 "직접 토큰값"이 아니다. 경로 문자열을 토큰으로
    // 쓰면 로컬 경로가 외부 API로 나가므로 기동을 멈춘다.
    console.error(`[pixel-monitor] ${loaded.message}`)
    process.exit(1)
  }
  // chmod 실패가 토큰 대체 경로로 빠지지 않게, 권한 강제는 읽기 성공 뒤
  // 별도로 한다 (enforceSecretFileMode는 실패해도 던지지 않고 경고만 한다).
  if (loaded.kind === 'file') enforceSecretFileMode(tokenPath, 'GitHub 토큰 파일')
  reader = createTokenReader({ token: loaded.token, baseUrl: config.github.apiBaseUrl })
  console.log(loaded.kind === 'file' ? '[resync] 토큰 파일로 재동기화합니다.' : '[resync] 토큰 값으로 재동기화합니다.')
} else {
  reader = createPublicReader(config.github.apiBaseUrl)
  // public API는 시간당 60회다. 재동기화 1회는 저장소 1개당 최대 30여 회를 쓴다
  // (PR 1 + 체크 최대 20 + 배포 상태 최대 9 + 저장소·커밋 2). 토큰이 없으면
  // 주기를 늘려 한도를 지킨다.
  const fallbackMinutes = Math.max(30, config.collection.resyncMinutes)
  if (fallbackMinutes !== config.collection.resyncMinutes) {
    config.collection.resyncMinutes = fallbackMinutes
    console.warn(`[resync] 토큰 없음 — public API 60회/시간 보호를 위해 ${fallbackMinutes}분 주기로 수집합니다.`)
  } else {
    console.log('[resync] 토큰 없음 — public API로 재동기화합니다 (60회/시간 제한).')
  }
}

const syncOne = async (repo: string) => {
  const r = await resyncRepo({ store, config, reader, now: () => new Date() }, repo)
  if (r.ok) console.log(`[resync] ${repo} 수집 완료${r.partial?.length ? ` (부분 실패: ${r.partial.join(', ')})` : ''}`)
  else if (r.rateLimited) console.warn(`[resync] ${repo} 속도 제한 백오프 중: ${r.error}`)
  else console.warn(`[resync] ${repo} 실패: ${r.error}`)
}

let running = false
const run = async () => {
  if (running) return
  running = true
  try {
    // 수집 중에 목록이 바뀌어도 안전하도록 복사본을 돈다
    for (const repo of [...config.repos]) await syncOne(repo)
  } finally {
    running = false
  }
}

let pushTimer: NodeJS.Timeout | null = null
const webApp = createApp({
  config,
  store,
  port,
  reader,
  // 화면에서 새로 연결한 저장소는 다음 주기를 기다리지 않고 바로 수집한다
  onRepoAdded: (repo) => void syncOne(repo),
  // push 웹훅이 몰려 와도 재동기화는 10초에 한 번만
  onPush: () => {
    if (pushTimer) return
    pushTimer = setTimeout(() => { pushTimer = null; void run() }, 10_000)
  },
})
const server = webApp.listen(port, host, () => console.log(`[pixel-monitor] http://${host}:${port}`))
server.on('error', (err: Error) => {
  // 포트가 이미 사용 중이면(예: 예전 모니터 프로세스가 그대로 돌고 있음)
  // Node 스택만 뱉고 죽는 대신 원인을 알아볼 수 있게 남기고 종료한다.
  // launchd KeepAlive가 재시작을 반복해도 포트가 비지 않으면 같은 메시지가 남는다.
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(`[pixel-monitor] 포트 ${port}가 이미 사용 중입니다. 이미 실행 중인 모니터가 있는지 확인하세요 (lsof -i :${port}). 이 프로세스는 종료합니다.`)
    process.exit(1)
  }
  throw err
})

for (const a of config.agents) {
  if (!process.env[a.secretEnv]) console.warn(`[ingest] 관측 키 ${a.keyId}: ${a.secretEnv} 환경변수가 없어 이 키의 제출은 거부됩니다.`)
}
if (config.approval.enabled && !config.approval.approvers.length) console.warn('[approval] 승인자가 없습니다. npm run approver -- <이름> 으로 추가하세요.')

void run()
// 저장소 수×주기 기반 시간당 호출량 추정 — 토큰 한도(5,000회/시간)를
// 넘길 것 같으면 경고를 남긴다. 403을 받으면 resync가 백오프해 다음
// 주기로 미루므로 수집이 멈추지는 않지만, 주기를 늘리는 것이 근본 대책이다.
const estimatedHourly = estimateHourlyCalls(config.repos.length, config.collection.resyncMinutes)
if (estimatedHourly > 5000) {
  console.warn(`[resync] 시간당 예상 GitHub API 호출 ${estimatedHourly}회로 토큰 한도(5,000회/시간)를 넘길 수 있습니다. 저장소를 줄이거나 collection.resyncMinutes를 늘리세요.`)
}
setInterval(() => void run(), config.collection.resyncMinutes * 60_000)
