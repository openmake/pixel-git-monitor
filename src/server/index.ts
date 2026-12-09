import { readFileSync } from 'node:fs'
import { createApp } from './app'
import { defaultDataDir, loadConfig } from './config'
import { openStore } from './db'
import { initRepos } from './repos'
import { createPublicReader, createTokenReader, resyncRepo, type GithubReader } from './resync'

const config = loadConfig()
const store = openStore(defaultDataDir())
// 화면에서 연결한 저장소 목록(DB)이 있으면 설정 파일 대신 쓴다
initRepos(config, store)
const port = Number(process.env['PORT'] || 4820)
const host = process.env['HOST'] || '0.0.0.0'
const extraHosts = (process.env['PIXEL_ALLOWED_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean)
if (extraHosts.length) {
  const baseHosts = config.approval.allowedHosts?.length ? config.approval.allowedHosts : [`127.0.0.1:${port}`, `localhost:${port}`]
  config.approval.allowedHosts = [...new Set([...baseHosts, ...extraHosts])]
}

console.log(`[pixel-monitor] 감시 대상: ${config.repos.length ? config.repos.join(', ') : '없음 — 화면에서 GitHub 저장소 주소를 입력해 연결하세요'}`)

// GitHub 재동기화
const tokenPath = process.env[config.github.tokenEnv]
let reader: GithubReader
if (tokenPath) {
  try {
    const token = readFileSync(tokenPath, 'utf8').trim()
    reader = createTokenReader({ token, baseUrl: config.github.apiBaseUrl })
    console.log('[resync] 토큰 파일로 재동기화합니다.')
  } catch {
    // 토큰 파일이 아니라 직접 토큰값일 수 있다
    reader = createTokenReader({ token: tokenPath, baseUrl: config.github.apiBaseUrl })
    console.log('[resync] 토큰 값으로 재동기화합니다.')
  }
} else {
  reader = createPublicReader(config.github.apiBaseUrl)
  // public API는 시간당 60회다. 재동기화 1회에 20여 회를 쓰므로, 토큰이 없으면 주기를 늘려 한도를 지킨다.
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
  if (r.ok) console.log(`[resync] ${repo} 수집 완료`)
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
webApp.listen(port, host, () => console.log(`[pixel-monitor] http://${host}:${port}`))

for (const a of config.agents) {
  if (!process.env[a.secretEnv]) console.warn(`[ingest] 관측 키 ${a.keyId}: ${a.secretEnv} 환경변수가 없어 이 키의 제출은 거부됩니다.`)
}
if (config.approval.enabled && !config.approval.approvers.length) console.warn('[approval] 승인자가 없습니다. npm run approver -- <이름> 으로 추가하세요.')

void run()
setInterval(() => void run(), config.collection.resyncMinutes * 60_000)
