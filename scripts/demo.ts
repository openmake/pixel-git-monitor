/** 데모: 메모리 DB에 가상 저장소를 만들고 공장 라인이 실제로 돌아가는 모습을 흉내 낸다.
 *  - PR이 생기고 CI가 돌고, 병합되면 staging에 배포된다
 *  - staging·운영 관측 에이전트가 실제 HTTP로 '서명된' 관측을 보낸다 (서명 검증 경로를 그대로 탄다)
 *  - 가끔 위조된 봉투가 와서 서명 검사대에서 막힌다
 *  - 사람 확인: 화면에서 demo / pixel-demo-1234 로 로그인해 직접 승인할 수 있다 (40초 동안 아무도 안 하면 demo-qa가 승인) */
import { randomBytes } from 'node:crypto'
import { createObserver } from '../src/agent/observer'
import { postSubmission } from '../src/agent/client'
import { createApp } from '../src/server/app'
import { hashPassword } from '../src/server/approval'
import { loadConfig } from '../src/server/config'
import { openStore } from '../src/server/db'

const REPO = 'example-org/example-app'
const PORT = Number(process.env['PORT'] || 4820)
// 기본은 모든 네트워크 인터페이스에서 접속 가능. 이 컴퓨터 안에서만 보려면 HOST=127.0.0.1
const HOST = process.env['HOST'] || '0.0.0.0'
// 외부 주소로 승인 로그인을 하려면 그 Host를 허용 목록에 추가 (쉼표 구분, 예: example.com:8080)
const EXTRA_HOSTS = (process.env['PIXEL_ALLOWED_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean)
const URL_BASE = `http://127.0.0.1:${PORT}`
const TICK_MS = 4000

const config = loadConfig()
config.repos = [REPO]
config.ui.refreshSeconds = 3
config.github.checks = ['build', 'test', 'lint']
const configuredHosts = config.approval.allowedHosts ?? []
const allowedHosts = [...new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...configuredHosts, ...EXTRA_HOSTS])]
config.approval = {
  enabled: true,
  env: 'staging',
  approvers: [{ name: 'demo', passwordHash: await hashPassword('pixel-demo-1234') }],
  allowedHosts,
}
// 데모 전용 비밀값 — 서버와 에이전트가 같은 값을 쓴다
const secrets: Record<string, string> = {}
for (const a of config.agents) secrets[a.secretEnv] = randomBytes(32).toString('hex')

const store = openStore(':memory:')
store.setMeta('demo', 'true')

const sha = () => randomBytes(20).toString('hex')
const iso = () => new Date().toISOString()
const pick = <T>(xs: T[]): T | undefined => xs[Math.floor(Math.random() * xs.length)]

// ---- 가상 저장소 상태 ----
const main: string[] = Array.from({ length: 12 }, sha) // 0 = 최신
let stagingSha = main[0]!
let prodSha = main[0]!
let stagingChangedAt = Date.now()

type Ci = 'wait' | 'run' | 'pass' | 'fail'
interface SimPR { number: number; title: string; author: string; branch: string; head: string; ci: Ci; merged: string | null; mergedAt: string | null }

const TITLES = [
  ['✨ Add sprite animation system', 'pixel-dev', 'feat/sprites'],
  ['🐛 Fix character collision detection', 'bug-hunter', 'fix/collision'],
  ['🎨 Factory layout editor', 'designer', 'feat/editor'],
  ['⚡ Optimize rendering pipeline', 'perf-wizard', 'perf/render'],
  ['📦 Update dependencies', 'dependabot[bot]', 'dependabot/npm'],
  ['🔧 Configure extension build', 'pixel-dev', 'feat/build'],
  ['📝 Standalone CLI README', 'docs-writer', 'docs/readme'],
  ['🎮 Keyboard shortcut support', 'pixel-dev', 'feat/keyboard'],
  ['🌙 Dark theme support', 'designer', 'feat/dark-theme'],
  ['🔊 Sound notification system', 'audio-dev', 'feat/sound'],
  ['🧪 Add engine regression tests', 'qa-lead', 'test/engine'],
  ['🚚 Conveyor speed tuning', 'perf-wizard', 'perf/conveyor'],
  ['🔐 Rotate agent signing keys', 'sec-ops', 'chore/keys'],
  ['🗺️ Multi-floor factory map', 'designer', 'feat/floors'],
] as const

let nextNumber = 30
let titleIdx = 0
const prs: SimPR[] = []

function newPR(ci: Ci = 'wait'): SimPR {
  const [title, author, branch] = TITLES[titleIdx++ % TITLES.length]!
  const pr: SimPR = { number: ++nextNumber, title, author, branch: `${branch}-${nextNumber}`, head: sha(), ci, merged: null, mergedAt: null }
  prs.push(pr)
  return pr
}

function writePR(pr: SimPR) {
  const now = iso()
  store.insertEvent({
    source: 'resync', dedupKey: `pr:${pr.number}:${pr.head}:${pr.merged ?? ''}:${now}:${Math.random()}`, type: 'pull_request',
    actor: pr.author, repo: REPO, occurredAt: now, receivedAt: now,
    payload: JSON.stringify({
      number: pr.number, title: pr.title, user: { login: pr.author }, head: { ref: pr.branch, sha: pr.head },
      html_url: null, state: pr.merged ? 'closed' : 'open', merged_at: pr.mergedAt, merge_commit_sha: pr.merged, updated_at: now, created_at: now,
    }),
  })
}

function writeChecks(pr: SimPR) {
  if (pr.ci === 'wait') return
  const now = iso()
  for (const [i, name] of config.github.checks.entries()) {
    // 실패는 test 하나만 — 나머지는 통과
    const failed = pr.ci === 'fail' && name === 'test'
    const status = pr.ci === 'run' ? 'in_progress' : 'completed'
    const conclusion = pr.ci === 'run' ? null : failed ? 'failure' : 'success'
    store.insertEvent({
      source: 'resync', dedupKey: `check:${pr.head}:${name}:${status}:${conclusion}`, type: 'check_run',
      actor: null, repo: REPO, occurredAt: now, receivedAt: now,
      payload: JSON.stringify({ id: pr.number * 100 + i, name, status, conclusion, pr_number: pr.number, pr_sha: pr.head }),
    })
  }
}

function writeMain() {
  const now = iso()
  store.insertEvent({
    source: 'resync', dedupKey: `commits:${main[0]}:${main.length}`, type: 'main_commits',
    actor: null, repo: REPO, occurredAt: now, receivedAt: now, payload: JSON.stringify({ branch: 'main', shas: main }),
  })
}

function latestApproval(): { sha: string; decision: string } | null {
  const a = store.listEvents().filter((e) => e.type === 'approval').at(-1)
  return a ? (a.payload as { sha: string; decision: string }) : null
}

// ---- 초기 라인: 이미 운영까지 나간 PR 2개 + 작업 중인 PR 여러 개 ----
for (let i = 0; i < 2; i++) {
  const pr = newPR('pass')
  pr.merged = main[2 + i]!
  pr.mergedAt = new Date(Date.now() - (i + 1) * 3600_000).toISOString()
}
for (const ci of ['run', 'pass', 'fail', 'wait', 'run', 'pass'] as Ci[]) newPR(ci)
writeMain()
for (const pr of prs) { writePR(pr); writeChecks(pr) }
store.insertEvent({
  source: 'human', dedupKey: 'approval:init', type: 'approval', actor: 'demo-qa', repo: REPO,
  occurredAt: iso(), receivedAt: iso(), payload: JSON.stringify({ env: 'staging', sha: main[0], decision: 'ok', comment: '초기 상태' }),
})
store.insertCollectionRun({ repo: REPO, ok: true, at: iso(), error: null })

// ---- 시뮬레이션 한 걸음 ----
function step() {
  const open = prs.filter((p) => !p.merged)
  const actions: (() => string | null)[] = [
    () => { const p = pick(open.filter((x) => x.ci === 'wait')); if (!p) return null; p.ci = 'run'; writeChecks(p); return `#${p.number} CI 시작` },
    () => { const p = pick(open.filter((x) => x.ci === 'run')); if (!p) return null; p.ci = Math.random() < 0.75 ? 'pass' : 'fail'; writeChecks(p); return `#${p.number} CI ${p.ci}` },
    () => { const p = pick(open.filter((x) => x.ci === 'fail')); if (!p) return null; p.head = sha(); p.ci = 'wait'; writePR(p); return `#${p.number} 수정 커밋 push` },
    () => {
      const p = pick(open.filter((x) => x.ci === 'pass')); if (!p) return null
      p.merged = sha(); p.mergedAt = iso(); main.unshift(p.merged); writeMain(); writePR(p); return `#${p.number} 병합`
    },
    () => { if (stagingSha === main[0]) return null; stagingSha = main[0]!; stagingChangedAt = Date.now(); return `staging 배포 ${stagingSha.slice(0, 7)}` },
    () => {
      const a = latestApproval()
      if (!a || a.decision !== 'ok' || a.sha === prodSha || !main.includes(a.sha)) return null
      prodSha = a.sha; return `운영 출하 ${prodSha.slice(0, 7)}`
    },
    () => { if (open.length >= 8) return null; const p = newPR(); writePR(p); return `#${p.number} 새 PR` },
  ]
  // 사람이 40초 동안 확인하지 않으면 demo-qa가 대신 확인한다 (데모가 멈추지 않게)
  const a = latestApproval()
  if (a?.sha !== stagingSha && Date.now() - stagingChangedAt > 40_000) {
    store.insertEvent({
      source: 'human', dedupKey: `approval:auto:${stagingSha}`, type: 'approval', actor: 'demo-qa', repo: REPO,
      occurredAt: iso(), receivedAt: iso(), payload: JSON.stringify({ env: 'staging', sha: stagingSha, decision: 'ok', comment: '데모 자동 확인' }),
    })
    console.log(`[demo] demo-qa가 ${stagingSha.slice(0, 7)} 확인`)
  }
  for (let tries = 0; tries < 4; tries++) {
    const msg = pick(actions)!()
    if (msg) { console.log(`[demo] ${msg}`); break }
  }
}

// ---- 서버 + 관측 에이전트 ----
const app = createApp({ config, store, port: PORT, secret: (name) => secrets[name] })
app.listen(PORT, HOST, () => {
  console.log(`[demo] http://${HOST}:${PORT}`)
  if (HOST !== '127.0.0.1') console.warn('[demo] 경고: 외부에서 접속 가능 — 데모 승인 비밀번호가 공개되어 있으니 오래 열어 두지 마세요')
  console.log('[demo] 사람 확인 로그인: demo / pixel-demo-1234')
})

const observers = config.agents.map((a) => createObserver(
  { monitorUrl: URL_BASE, env: a.env, keyId: a.keyId, secretEnv: a.secretEnv, intervalSeconds: 5, targets: [{ repo: REPO }] },
  { secret: secrets[a.secretEnv]!, readSha: async () => (a.env === 'production' ? prodSha : stagingSha) },
))
const observe = async () => {
  for (const o of observers) for (const r of await o.tick()) if (!r.ok) console.warn(`[demo agent] 실패 ${r.status} ${r.error}`)
}

// 위조 봉투: 키 이름은 맞지만 비밀값을 모르는 공격자
const forge = async () => {
  const r = await postSubmission(
    { monitorUrl: URL_BASE, keyId: 'production-agent', secret: 'not-the-real-secret' },
    { kind: 'observation', seq: Date.now(), env: 'production', repo: REPO, sha: sha(), observed_at: iso() },
  ).catch(() => null)
  if (r) console.log(`[demo] 위조 봉투 → ${r.status} ${r.error ?? ''}`)
}

setTimeout(() => void observe(), 500)
setInterval(() => void observe(), 5000)
setInterval(step, TICK_MS)
setInterval(() => void forge(), 35_000)
setTimeout(() => void forge(), 12_000)
