import type { ApprovalStatus, CollectionStatus, EnvStatus, LocalWork, MatrixResponse, MatrixRow, MetaResponse, Overall, ReposResponse, SecurityStatus, StageKey } from '../shared/types'
import { createScene, H, stageCenterX, W, type PersonInfo, type Scene } from './factory'
import { detectLang, getLang, overallName, setLang, stageName, t, trServer, type Lang } from '../shared/i18n'
import { repoLabel, splitPrListRows, summarizeRepos } from '../shared/prList'

// ---- 화면 언어 (영어·한국어) ----
const LANG_KEY = 'px-lang'
function storedLang(): string | null { try { return localStorage.getItem(LANG_KEY) } catch { return null } }
setLang(detectLang(storedLang(), navigator.languages ?? [navigator.language]))
document.documentElement.lang = getLang()
/** 정적 화면(index.html)의 data-i18n 문구를 바꾼다 */
function applyStaticText() {
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset['i18n']!) })
  document.querySelectorAll<HTMLElement>('[data-i18n-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset['i18nLabel']!)))
  const btn = document.getElementById('langBtn')
  if (btn) {
    const next: Lang = getLang() === 'en' ? 'ko' : 'en'
    btn.textContent = next === 'ko' ? '한국어' : 'English'
    btn.setAttribute('lang', next)
    btn.setAttribute('aria-label', `${t('언어')}: ${next === 'ko' ? '한국어' : 'English'}`)
    btn.onclick = () => {
      try { localStorage.setItem(LANG_KEY, next) } catch { /* 저장 못 해도 이번 화면은 바꾼다 */ }
      // 캔버스 배경에 글자를 미리 그려 두므로 새로 읽어 들인다
      location.reload()
    }
  }
}
applyStaticText()

// ============================================================
// Pixel Git Monitor — 메인 진입점
// ============================================================

let meta: MetaResponse | null = null
let latest: MatrixResponse | null = null

/** 조회에도 로그인이 필요한데 세션이 없을 때 (access.requireLogin) */
class LoginRequired extends Error {}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  // 서버가 멈춰도 요청이 영원히 안 끝나지 않게 10초 타임아웃을 둔다 (U2).
  // 타임아웃되면 fetch가 거부돼 호출부의 catch → finally로 busy가 해제된다.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    const res = await fetch(url, { credentials: 'same-origin', ...init, signal: controller.signal })
    const body = await res.json().catch(() => ({}))
    if (res.status === 401 && (body as { loginRequired?: boolean }).loginRequired) throw new LoginRequired()
    if (!res.ok) throw new Error(trServer((body as { error?: string }).error ?? `${url}: ${res.status}`))
    return body as T
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error(t('서버 응답 시간 초과 (10초)'))
    throw err
  } finally {
    clearTimeout(timer)
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** 저장소 이름표에 쓸 짧은 이름 */
const repoName = (repo: string) => repoLabel(repo, latest?.collection.map((c) => c.repo) ?? [])

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : '—')
const ageSec = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)) : Infinity)

function ago(iso: string | null): string {
  if (!iso) return '—'
  const s = ageSec(iso)
  if (s < 60) return t('{s}초 전', { s })
  if (s < 3600) return t('{m}분 전', { m: Math.round(s / 60) })
  if (s < 86400) return t('{h}시간 전', { h: Math.round(s / 3600) })
  return t('{d}일 전', { d: Math.round(s / 86400) })
}

/** 상태 아이콘·이름 한 벌 — 표·카운터·주의 띠에서 같이 쓴다 */
const STATUS_ICON: Record<string, string> = { pass: '✓', done: '✓', fail: '✕', run: '⚙', wait: '…', unknown: '?', na: '–' }
const STAGE_SHORT: Record<string, string> = { dev: t('개발'), ci: t('CI'), merge: 'main', staging: t('STG'), verify: t('검증'), production: t('운영') }

// ---- 공장 캔버스 ----

const canvas = document.getElementById('factoryCanvas') as HTMLCanvasElement
const floor = document.getElementById('factoryFloor') as HTMLElement
const tooltip = document.getElementById('tooltip') as HTMLDivElement
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
// 픽셀 폰트가 준비된 뒤에 장면을 만든다 (정적 배경에 글자를 미리 그리므로)
let scene: Scene | null = null
async function loadFonts() {
  await Promise.all(['10px Galmuri9', '12px Galmuri11', 'bold 12px Galmuri11'].map((f) => document.fonts.load(f, '가A1'))).catch(() => null)
}

/**
 * 도트가 고르게 보이도록 기기 픽셀 기준 정수 배율로만 확대한다.
 * 화면이 캔버스 폭(W)보다 좁으면(모바일) 1배를 유지하고 좌우로 밀어서 본다 — 글자를 읽을 수 있는 최소 크기.
 */
let scale = 1
function fitCanvas() {
  const dpr = window.devicePixelRatio || 1
  const avail = floor.clientWidth
  scale = Math.max(1, Math.floor((avail * dpr) / W) / dpr)
  canvas.style.width = `${W * scale}px`
  canvas.style.height = `${H * scale}px`
  floor.classList.toggle('scrolls', W * scale > avail + 1)
}
fitCanvas()
window.addEventListener('resize', fitCanvas)

/** 모바일에서 손댈 곳이 있는 스테이션이 화면 가운데 오도록 */
let autoScrolled = ''
function scrollToStage(stage: string | null) {
  if (!floor.classList.contains('scrolls') || !stage || autoScrolled === stage) return
  autoScrolled = stage
  floor.scrollTo({ left: stageCenterX(stage) * scale - floor.clientWidth / 2, behavior: reducedMotion ? 'auto' : 'smooth' })
}

function logicalPoint(ev: MouseEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect()
  return { x: ((ev.clientX - rect.left) / rect.width) * W, y: ((ev.clientY - rect.top) / rect.height) * H }
}

function showTooltip(ev: MouseEvent, row: MatrixRow, pinned: boolean) {
  const cell = row.cells.find((c) => c.stage === row.station)
  tooltip.innerHTML = `<b>${esc(repoName(row.repo))} #${row.number}</b> ${esc(row.title)}<br><span class="dim">@${esc(row.author)}</span> · ${esc(cell ? trServer(cell.text) : overallName(row.overall, row.overallText))}`
    + (pinned && row.url ? `<br><a href="${esc(row.url)}" target="_blank" rel="noopener">${t('GitHub에서 열기 →')}</a>` : '')
  tooltip.classList.toggle('pinned', pinned)
  const fr = floor.getBoundingClientRect()
  const x = ev.clientX - fr.left + floor.scrollLeft
  const maxX = floor.scrollLeft + floor.clientWidth - Math.min(320, floor.clientWidth - 16) - 8
  tooltip.style.left = `${Math.max(floor.scrollLeft + 8, Math.min(x + 12, maxX))}px`
  tooltip.style.top = `${ev.clientY - fr.top + 12}px`
  tooltip.hidden = false
}

function showPersonTooltip(ev: MouseEvent, p: PersonInfo, pinned: boolean) {
  tooltip.innerHTML = `<b>${esc(p.title)}</b><br>${esc(p.role)}<br><span class="dim">${esc(p.status)}</span>`
  tooltip.classList.toggle('pinned', pinned)
  const fr = floor.getBoundingClientRect()
  const x = ev.clientX - fr.left + floor.scrollLeft
  const maxX = floor.scrollLeft + floor.clientWidth - Math.min(320, floor.clientWidth - 16) - 8
  tooltip.style.left = `${Math.max(floor.scrollLeft + 8, Math.min(x + 12, maxX))}px`
  tooltip.style.top = `${ev.clientY - fr.top + 12}px`
  tooltip.hidden = false
}

let lastPointer = 'mouse'
canvas.addEventListener('pointerdown', (ev) => { lastPointer = ev.pointerType })
canvas.addEventListener('mousemove', (ev) => {
  if (lastPointer === 'touch' || tooltip.classList.contains('pinned')) return
  const row = scene?.hit(logicalPoint(ev).x, logicalPoint(ev).y) ?? null
  canvas.style.cursor = row?.url ? 'pointer' : 'default'
  if (row) { showTooltip(ev, row, false); return }
  const person = scene?.hitPerson(logicalPoint(ev).x, logicalPoint(ev).y) ?? null
  if (person) showPersonTooltip(ev, person, false)
  else tooltip.hidden = true
})
canvas.addEventListener('mouseleave', () => { if (!tooltip.classList.contains('pinned')) tooltip.hidden = true })
canvas.addEventListener('click', (ev) => {
  const p = logicalPoint(ev)
  const row = scene?.hit(p.x, p.y) ?? null
  // 터치는 마우스 올리기가 없으므로: 한 번 탭하면 정보 + 열기 링크를 고정해서 보여 준다
  if (lastPointer === 'touch') {
    const person = row ? null : scene?.hitPerson(p.x, p.y) ?? null
    if (row) showTooltip(ev, row, true)
    else if (person) showPersonTooltip(ev, person, true)
    else { tooltip.hidden = true; tooltip.classList.remove('pinned') }
    return
  }
  if (row?.url) window.open(row.url, '_blank', 'noopener')
})

// ---- 주의 필요 띠: 지금 사람이 손댈 곳만 모은다 ----

interface Attention { cls: 'fail' | 'wait' | 'unknown' | 'ok'; text: string; href: string | null }

// PR 행 DOM id: 번호만 쓰면 다른 저장소의 같은 번호와 충돌한다. 저장소를 함께 쓴다.
const prRowId = (row: MatrixRow) => `pr-${row.repo.replace(/[^A-Za-z0-9_-]/g, '-')}-${row.number}`

function attentionItems(d: MatrixResponse): Attention[] {
  const items: Attention[] = []
  const fails = d.rows.filter((r) => r.overall === 'fail')
  if (fails.length) items.push({ cls: 'fail', text: t('✕ 실패 {n}건 · {repo} #{num} {title}', { n: fails.length, repo: repoName(fails[0]!.repo), num: fails[0]!.number, title: fails[0]!.title }), href: `#${prRowId(fails[0]!)}` })

  const verifying = d.rows.filter((r) => r.station === 'verify')
  const a = d.approval
  if (a.enabled && a.target && !a.decided) items.push({ cls: 'wait', text: t('… 승인 대기 · {env} {sha}', { env: a.env, sha: short(a.target.sha) }) + (verifying.length ? t(' (PR {n}건)', { n: verifying.length }) : ''), href: '#approvalPanel' })

  const unknown = d.rows.filter((r) => r.overall === 'unknown')
  if (unknown.length) items.push({ cls: 'unknown', text: t('? 확인 불가 {n}건 · {repo} #{num}', { n: unknown.length, repo: repoName(unknown[0]!.repo), num: unknown[0]!.number }), href: `#${prRowId(unknown[0]!)}` })

  // 개발(local)은 보고를 받은 적이 있을 때만 끊김을 알린다
  const lost = d.environments.filter((e) => (e.role !== 'dev' || e.sha) && (!e.sha || !e.fresh))
  if (lost.length) items.push({ cls: 'unknown', text: t('관측 끊김 · {envs}', { envs: lost.map((e) => (d.collection.length > 1 ? `${repoName(e.repo)} ${e.env}` : e.env)).join(', ') }), href: '#envPanel' })

  const forged = d.security.recent.filter((r) => !r.ok && ageSec(r.at) < 600)
  if (forged.length) items.push({ cls: 'fail', text: t('✕ 서명 거부 {n}건 (최근 10분)', { n: forged.length }), href: '#secPanel' })

  const lateSec = (meta?.resyncMinutes ?? 5) * 60 * 2
  if (meta?.demo) return items // 데모는 GitHub 수집을 하지 않는다
  // 수집 상태는 첫 저장소만 보지 않고 모든 저장소를 본다
  const failed = d.collection.filter((r) => r.ok === false)
  if (failed.length) items.push({ cls: 'fail', text: t('✕ GitHub 수집 실패 · {repos}', { repos: failed.map((r) => r.repo).join(', ') }), href: null })
  else {
    const late = d.collection.filter((r) => r.lastRunAt && ageSec(r.lastRunAt) > lateSec)
    if (late.length) {
      const oldest = late.reduce((a, b) => (a.lastRunAt! < b.lastRunAt! ? a : b))
      items.push({ cls: 'wait', text: t('GitHub 수집 지연 · {repos} {ago}', { repos: late.map((r) => r.repo).join(', '), ago: ago(oldest.lastRunAt) }), href: null })
    }
  }

  return items
}

function renderAttention(el: HTMLElement, items: Attention[]) {
  el.innerHTML = items.length
    ? `<span class="attn-title">${t('지금 볼 곳')}</span>${items.map((i) => i.href
      ? `<a class="attn ${i.cls}" href="${i.href}">${esc(i.text)}</a>`
      : `<span class="attn ${i.cls}">${esc(i.text)}</span>`).join('')}`
    : `<span class="attn ok">${t('✓ 지금 손댈 곳이 없습니다')}</span>`
}

// ---- PR 목록 렌더링 ----

const OVERALL_ORDER: Overall[] = ['fail', 'unknown', 'wait', 'run', 'done']
let showDone = false
let showMerged = false
let lastListHtml = ''

function sortRows(rows: MatrixRow[]): MatrixRow[] {
  const rank = (r: MatrixRow) => OVERALL_ORDER.indexOf(r.overall) * 2 + (r.overall === 'wait' && r.station !== 'verify' ? 1 : 0)
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r)
}

/** 저장소별 요약 줄. 열린 PR이 없는 저장소도 감시 중임을 보여준다 */
function renderRepoSummary(container: HTMLElement, d: MatrixResponse) {
  const work = d.work ?? []
  container.innerHTML = summarizeRepos(d.rows, d.collection.map((c) => c.repo)).map((s) => `<li>
      <span class="repo-tag" title="${esc(s.repo)}">${esc(repoName(s.repo))}</span>
      ${work.length ? `<b>${esc(t('로컬 작업 {n}', { n: work.filter((w) => w.repo === s.repo).length }))}</b>` : ''}
      <b>${esc(t('열림 {n}', { n: s.open }))}</b>
      <span class="dim">${esc(t('병합 {n}', { n: s.merged }))}${s.lastActivityAt ? ` · ${esc(t('최근 활동 {ago}', { ago: ago(s.lastActivityAt) }))}` : ''}</span>
    </li>`).join('')
}

/** 아직 GitHub에 없는 로컬 작업 한 줄 */
function workRowHtml(w: LocalWork, stages: { key: StageKey }[]): string {
  const detail = [
    w.unpushed ? t('올리지 않은 커밋 {n}개', { n: w.unpushed }) : '',
    w.changed ? t('수정 중 파일 {n}개', { n: w.changed }) : '',
    t('마지막 커밋 {ago}', { ago: ago(w.committedAt) }),
    w.fresh ? '' : t('보고 끊김 · {ago}', { ago: ago(w.observedAt) }),
  ].filter(Boolean).join(' · ')
  const status = w.fresh ? 'run' : 'unknown'
  const text = w.fresh ? t('개발 중') : t('확인 불가')
  return `<div class="pr-row overall-${status}">`
    + `<div class="pr-cell number work">${t('로컬')}</div>`
    + `<div class="pr-cell title-cell"><span class="repo-tag" title="${esc(w.repo)}">${esc(repoName(w.repo))}</span> <span class="title-text" title="${esc(`${w.env} · ${short(w.sha)}`)}">${esc(w.branch)}</span> <span class="author">${esc(detail)}</span><span class="overall-text ${status}">${STATUS_ICON[status]} ${esc(text)} · ${t('GitHub에 없음')}</span></div>`
    + stages.map(({ key }) => {
      const cell = key === 'dev' ? status : 'na'
      return `<div class="stage-cell ${cell}${key === 'dev' ? ' here' : ''}"><span class="icon" aria-hidden="true">${STATUS_ICON[cell]}</span><span class="stage-name">${STAGE_SHORT[key] ?? key}</span><span class="txt">${key === 'dev' ? esc(text) : ''}</span></div>`
    }).join('')
    + `</div>`
}

function renderPRList(container: HTMLElement, rows: MatrixRow[], work: LocalWork[]) {
  if (!rows.length && !work.length) {
    const empty = `<div class="empty-state">${t('수집된 PR이 없습니다. GitHub 동기화를 기다려 주세요…')}</div>`
    if (empty !== lastListHtml) {
      container.innerHTML = empty
      lastListHtml = empty
    }
    return
  }
  const stages = meta?.stages ?? []
  const sorted = sortRows(rows)
  // 기본 화면은 열린 PR만 보여준다. 병합된 PR은 토글 뒤에 붙는다.
  const view = splitPrListRows(sorted, { showMerged, showDone })
  const shown = view.shown

  let html = `<div class="pr-row header"><div>PR</div><div>${t('제목')}</div>${stages.map((s) => `<div>${esc(stageName(s.key, s.label))}</div>`).join('')}</div>`
  for (const w of work) html += workRowHtml(w, stages)
  if (!view.openTotal) html += `<div class="empty-state small">${t('열린 PR이 없습니다')}</div>`
  for (const row of shown) {
    html += `<div class="pr-row overall-${row.overall}" id="${prRowId(row)}">`
    html += `<div class="pr-cell number">#${row.number}</div>`
    const title = row.url ? `<a href="${esc(row.url)}" target="_blank" rel="noopener">${esc(row.title)}</a>` : esc(row.title)
    html += `<div class="pr-cell title-cell"><span class="repo-tag" title="${esc(row.repo)}">${esc(repoName(row.repo))}</span> <span class="title-text">${title}</span> <span class="author">@${esc(row.author)}</span>${row.automated ? ` <span class="bot">${t('봇')}</span>` : ''}<span class="overall-text ${row.overall}">${STATUS_ICON[row.overall]} ${esc(overallName(row.overall, row.overallText))}</span></div>`
    for (const cell of row.cells) {
      const here = cell.stage === row.station ? ' here' : ''
      html += `<div class="stage-cell ${cell.status}${here}" title="${esc(trServer(cell.text))}${cell.sha ? ` · ${short(cell.sha)}` : ''}">`
        + `<span class="icon" aria-hidden="true">${STATUS_ICON[cell.status]}</span>`
        + `<span class="stage-name">${STAGE_SHORT[cell.stage] ?? cell.stage}</span>`
        + `<span class="txt">${cell.status === 'na' ? '' : esc(trServer(cell.text))}</span></div>`
    }
    html += `</div>`
  }
  if (view.mergedTotal) {
    html += `<button type="button" class="more-btn" id="toggleMerged" aria-expanded="${showMerged}">${showMerged ? t('병합된 PR 숨기기 ▴') : t('병합된 PR {n}개 보기 ▾', { n: view.mergedTotal })}</button>`
  }
  if (showMerged && view.doneTotal) {
    html += `<button type="button" class="more-btn" id="toggleDone" aria-expanded="${showDone}">${showDone ? t('완료 숨기기 ▴') : t('완료 {n}개 보기 ▾', { n: view.doneTotal })}</button>`
  }
  // 데이터가 그대로면 다시 그리지 않아 30초 갱신 때 포커스가 사라지지 않는다
  if (html === lastListHtml) return

  // 접기·펼치기나 데이터 변경으로 목록을 다시 그려도 키보드 포커스를 같은 곳에 둔다
  const focused = document.activeElement instanceof HTMLElement && container.contains(document.activeElement)
    ? { id: document.activeElement.id, href: document.activeElement.getAttribute('href') }
    : null

  container.innerHTML = html
  lastListHtml = html
  document.getElementById('toggleMerged')?.addEventListener('click', () => {
    showMerged = !showMerged
    if (!showMerged) showDone = false
    if (latest) renderPRList(container, latest.rows, latest.work ?? [])
  })
  document.getElementById('toggleDone')?.addEventListener('click', () => {
    showDone = !showDone
    if (latest) renderPRList(container, latest.rows, latest.work ?? [])
  })

  if (focused?.id) document.getElementById(focused.id)?.focus({ preventScroll: true })
  else if (focused?.href) {
    const link = Array.from(container.querySelectorAll('a')).find((a) => a.getAttribute('href') === focused.href)
    link?.focus({ preventScroll: true })
  }
}

function renderCounters(container: HTMLElement, counts: Record<string, number>) {
  // 손댈 일이 있는 숫자부터: 실패 → 확인 불가 → 진행 → 대기 → 완료
  const items = [
    { key: 'fail', label: t('실패') },
    { key: 'unknown', label: t('확인 불가') },
    { key: 'run', label: t('진행 중') },
    { key: 'wait', label: t('대기') },
    { key: 'done', label: t('완료') },
  ]
  container.innerHTML = items.map((item) => {
    const n = counts[item.key] ?? 0
    const hot = (item.key === 'fail' || item.key === 'unknown') && n > 0 ? ' hot' : ''
    return `<div class="counter-card ${item.key}${hot}"><span class="count"><span class="count-icon" aria-hidden="true">${STATUS_ICON[item.key]}</span>${n}</span><span class="label">${item.label}</span></div>`
  }).join('')
}

function renderEnvironments(container: HTMLElement, envs: EnvStatus[]) {
  // 개발(local) 환경도 관측 에이전트가 있으면 함께 보인다. 보고가 한 번도 없으면 숨긴다
  container.innerHTML = envs.filter((e) => e.role !== 'dev' || e.sha).map((e) => {
    const state = !e.sha ? 'unknown' : e.fresh ? 'pass' : 'fail'
    const src = e.source === 'agent' ? t('서명 관측') : e.source === 'github' ? t('GitHub 기록') : t('근거 없음')
    return `<div class="env-row ${state}">
      <span class="env-name">${esc(e.env)}${new Set(envs.map((x) => x.repo)).size > 1 ? ` <span class="repo-tag" title="${esc(e.repo)}">${esc(repoName(e.repo))}</span>` : ''}</span>
      <code>${short(e.sha)}</code>
      <span class="dim" title="${esc(e.keyId ? t('키: {key}', { key: e.keyId }) : src)}">${src}</span>
      <span class="env-when">${e.sha ? (e.fresh ? ago(e.observedAt) : t('끊김 · {ago}', { ago: ago(e.observedAt) })) : t('관측 없음')}</span>
    </div>`
  }).join('')
}

function renderSecurity(container: HTMLElement, sec: SecurityStatus) {
  // 같은 결과가 연달아 오면 한 줄로 묶고, 가장 최근 거부는 맨 위에 고정한다
  const pinned = sec.recent.find((r) => !r.ok) ?? null
  const groups: { r: SecurityStatus['recent'][number]; n: number }[] = []
  for (const r of sec.recent) {
    if (r === pinned) continue
    const last = groups[groups.length - 1]
    if (last && last.r.ok === r.ok && last.r.keyId === r.keyId && last.r.channel === r.channel && last.r.reason.replace(/[0-9a-f]{7}/, '') === r.reason.replace(/[0-9a-f]{7}/, '')) last.n++
    else groups.push({ r, n: 1 })
  }
  const line = (r: SecurityStatus['recent'][number], n: number, pin = false) => `<li class="${r.ok ? 'ok' : 'bad'}${pin ? ' pinned' : ''}">
      <span class="sec-mark">${r.ok ? '✓' : '✕'}</span>
      <span class="sec-chan">${r.channel === 'agent' ? esc(r.keyId ?? t('에이전트')) : t('GitHub 웹훅')}</span>
      <span class="sec-reason">${esc(trServer(r.reason))}${n > 1 ? ` <b class="times">×${n}</b>` : ''}</span>
      <span class="dim">${ago(r.at)}</span>
    </li>`
  const rows = (pinned ? line(pinned, 1, true) : '') + groups.slice(0, pinned ? 4 : 5).map((g) => line(g.r, g.n)).join('')
  container.innerHTML = `<div class="sec-summary"><span class="ok">${t('통과 {n}', { n: sec.accepted })}</span><span class="bad">${t('거부 {n}', { n: sec.rejected })}</span></div>
    <ul class="sec-list">${rows || `<li class="dim sec-empty">${t('아직 받은 제출이 없습니다')}</li>`}</ul>`
}

// ---- 승인 데스크 (approval.enabled일 때만 보인다) ----

let approvalBusy = false
let approvalKey = ''

const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(getLang() === 'ko' ? 'ko-KR' : 'en-US', { hour12: false }) : '—')

function renderApproval(container: HTMLElement, a: ApprovalStatus) {
  const panel = document.getElementById('approvalPanel')!
  if (!a.enabled) {
    panel.hidden = true
    return
  }
  panel.hidden = false
  // 내용이 바뀔 때만 다시 그린다 — 입력 중인 칸·버튼이 갱신 주기마다 새로 만들어지지 않게
  // 대상 저장소도 키에 넣는다. 첫 번째 저장소의 staging SHA가 대상이라, 저장소가
  // 바뀌면 같은 SHA라도 패널을 다시 그려야 한다 (U4).
  const key = JSON.stringify([a.target?.repo, a.target?.sha, a.target?.fresh, a.decided?.at, a.session?.actor, a.recent.map((r) => r.at)])
  if (key === approvalKey) return
  if (container.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT' && (document.activeElement as HTMLInputElement).value) return
  approvalKey = key

  const tg = a.target
  const decided = a.decided
  let html = `<div class="approval-target">
      <div><span class="dim">${esc(t('{env}에 설치된 커밋', { env: a.env }))}</span> ${tg ? `<code>${esc(tg.repo)}</code> <code>${short(tg.sha)}</code>` : '—'} ${tg ? (tg.fresh ? `<span class="dim">${t('서명 관측됨')}</span>` : `<span class="bad">${t('관측 끊김')}</span>`) : `<span class="bad">${t('관측 없음')}</span>`}</div>
      <div class="approval-state ${decided ? (decided.decision === 'ok' ? 'ok' : 'bad') : 'waiting'}">${decided
        ? `${decided.decision === 'ok' ? t('✓ 확인 완료') : t('✕ 반려')} · ${esc(decided.actor)} · ${clock(decided.at)}${decided.comment ? ` — ${esc(decided.comment)}` : ''}`
        : t('… 이 커밋은 아직 승인되지 않았습니다')}</div>
    </div>`

  if (!a.session) {
    // 로그인 전에도 승인 버튼을 보여 줘서 '여기서 승인한다'는 걸 알 수 있게
    html += `<form class="approval-login" id="loginForm">
        <input name="name" autocomplete="username" placeholder="${t('승인자 이름')}" required aria-label="${t('승인자 이름')}">
        <input name="password" type="password" autocomplete="current-password" placeholder="${t('비밀번호')}" required aria-label="${t('비밀번호')}">
        <button type="submit">${t('로그인')}</button>
      </form>
      <div class="approval-buttons locked" aria-hidden="true">
        <button type="button" class="ok" disabled tabindex="-1">${t('직접 써 봤고 OK')}</button>
        <button type="button" class="bad" disabled tabindex="-1">${t('문제 있음 (반려)')}</button>
      </div>
      <div class="dim hint">${t('승인자로 로그인하면 승인·반려할 수 있습니다')}</div>`
  } else {
    const canDecide = !!tg && tg.fresh
    html += `<form class="approval-decide" id="decideForm">
        <div class="dim">${t('로그인: ')}<b>${esc(a.session.actor)}</b> · <button type="button" class="link" id="logoutBtn">${t('로그아웃')}</button></div>
        <input name="comment" maxlength="500" placeholder="${t('메모 (반려할 때는 이유 필수)')}" aria-label="${t('메모 (반려할 때는 이유 필수)')}">
        <div class="approval-buttons">
          <button type="submit" name="decision" value="ok" class="ok" ${canDecide ? '' : 'disabled'}>${t('직접 써 봤고 OK')}</button>
          <button type="submit" name="decision" value="ng" class="bad" ${canDecide ? '' : 'disabled'}>${t('문제 있음 (반려)')}</button>
        </div>
      </form>`
  }
  html += `<div class="approval-msg" id="approvalMsg" role="status"></div>`
  if (a.recent.length) {
    html += `<ul class="approval-recent">${a.recent.map((r) => `<li class="${r.decision === 'ok' ? 'ok' : 'bad'}">${r.decision === 'ok' ? '✓' : '✕'} <code>${short(r.sha)}</code> ${esc(r.actor)} <span class="dim">${clock(r.at)}</span></li>`).join('')}</ul>`
  }
  container.innerHTML = html

  const msg = (s: string, bad = false) => {
    const el = document.getElementById('approvalMsg')
    if (el) { el.textContent = s; el.className = `approval-msg ${bad ? 'bad' : 'ok'}` }
  }

  document.getElementById('loginForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (approvalBusy) return
    approvalBusy = true
    const f = new FormData(ev.target as HTMLFormElement)
    try {
      await fetchJson('/api/approval/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.get('name'), password: f.get('password') }),
      })
      ;(document.activeElement as HTMLElement | null)?.blur()
      approvalKey = ''
      await refresh()
    } catch (err) {
      msg(err instanceof Error ? err.message : String(err), true)
    } finally {
      approvalBusy = false
    }
  })

  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    await fetchJson('/api/approval/logout', { method: 'POST' }).catch(() => null)
    approvalKey = ''
    await refresh()
  })

  document.getElementById('decideForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (approvalBusy || !a.session || !tg) return
    const submitter = (ev as SubmitEvent).submitter as HTMLButtonElement | null
    const decision = submitter?.value === 'ng' ? 'ng' : 'ok'
    const comment = String(new FormData(ev.target as HTMLFormElement).get('comment') ?? '')
    if (decision === 'ok' && !confirm(t('{env}의 {sha}를 직접 써 보고 확인했습니까?', { env: a.env, sha: short(tg.sha) }))) return
    approvalBusy = true
    try {
      await fetchJson('/api/approval/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-px-csrf': a.session.csrf },
        body: JSON.stringify({ sha: tg.sha, decision, comment: comment || null }),
      })
      ;(document.activeElement as HTMLElement | null)?.blur()
      approvalKey = ''
      await refresh()
    } catch (err) {
      msg(err instanceof Error ? err.message : String(err), true)
    } finally {
      approvalBusy = false
    }
  })
}

// ---- 저장소 연결 ----

let repoKey = ''
let repoBusy = false
/** approvalShown: 승인 데스크가 보이면 로그인 폼은 그쪽에 있으니 여기서는 그리지 않는다 */
function renderRepos(container: HTMLElement, r: ReposResponse, approvalShown: boolean) {
  const csrf = r.session?.csrf ?? null
  const ownLogin = r.mode === 'login' && !approvalShown
  const key = JSON.stringify([r.repos, r.mode, r.canEdit, r.session?.actor, ownLogin])
  if (key === repoKey) return
  // 주소를 입력하는 중이면 갱신 주기마다 다시 그리지 않는다
  if (container.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT' && (document.activeElement as HTMLInputElement).value) return
  repoKey = key

  const full = r.repos.length >= r.max
  const editable = r.canEdit && !full
  const hint = r.mode === 'demo'
    ? t('데모에서는 저장소를 연결할 수 없습니다')
    : !r.canEdit
      ? (r.mode === 'login'
        ? (r.session ? t('이 주소는 허용된 Host가 아니라 저장소를 바꿀 수 없습니다') : t('승인자로 로그인하면 저장소를 연결·해제할 수 있습니다'))
        : t('저장소 연결은 모니터 서버 컴퓨터(localhost)에서 열었을 때만 할 수 있습니다'))
      : full ? t('저장소는 {max}개까지 연결할 수 있습니다', { max: r.max }) : t('공개 저장소는 바로, 비공개 저장소는 읽기 권한이 있는 토큰이 있어야 연결됩니다')

  let html = `<form class="repo-form" id="repoForm">
      <input name="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repo" aria-label="${t('GitHub 저장소 주소')}" ${editable ? '' : 'disabled'} required>
      <button type="submit" ${editable ? '' : 'disabled'}>${t('연결')}</button>
    </form>
    <div class="dim hint">${esc(hint)}</div>`
  if (ownLogin && !r.session) {
    html += `<form class="approval-login repo-login" id="repoLoginForm">
        <input name="name" autocomplete="username" placeholder="${t('승인자 이름')}" required aria-label="${t('승인자 이름')}">
        <input name="password" type="password" autocomplete="current-password" placeholder="${t('비밀번호')}" required aria-label="${t('비밀번호')}">
        <button type="submit">${t('로그인')}</button>
      </form>`
  } else if (ownLogin && r.session) {
    html += `<div class="dim repo-login">${t('로그인: ')}<b>${esc(r.session.actor)}</b> · <button type="button" class="link" id="repoLogoutBtn">${t('로그아웃')}</button></div>`
  }
  html += `<div class="approval-msg" id="repoMsg" role="status"></div>`
  html += r.repos.length
    ? `<ul class="repo-list">${r.repos.map((repo) => `<li>
        <a href="https://github.com/${esc(repo)}" target="_blank" rel="noopener noreferrer">${esc(repo)}</a>
        ${r.canEdit ? `<button type="button" class="link" data-remove="${esc(repo)}" aria-label="${esc(t('{repo} 연결 해제', { repo }))}">${t('해제')}</button>` : ''}
      </li>`).join('')}</ul>`
    : `<div class="repo-empty">${t('아직 감시 중인 저장소가 없습니다. 위에 GitHub 저장소 주소를 입력하세요.')}</div>`
  container.innerHTML = html

  const msg = (s: string, bad = false) => {
    const el = document.getElementById('repoMsg')
    if (el) { el.textContent = s; el.className = `approval-msg ${bad ? 'bad' : 'ok'}` }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(csrf ? { 'x-px-csrf': csrf } : {}) }

  document.getElementById('repoLoginForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (repoBusy) return
    repoBusy = true
    const f = new FormData(ev.target as HTMLFormElement)
    try {
      await fetchJson('/api/approval/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.get('name'), password: f.get('password') }),
      })
      ;(document.activeElement as HTMLElement | null)?.blur()
      repoKey = ''
      await refresh()
    } catch (err) {
      msg(err instanceof Error ? err.message : String(err), true)
    } finally {
      repoBusy = false
    }
  })

  document.getElementById('repoLogoutBtn')?.addEventListener('click', async () => {
    await fetchJson('/api/approval/logout', { method: 'POST' }).catch(() => null)
    repoKey = ''
    await refresh()
  })

  document.getElementById('repoForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (repoBusy) return
    const url = String(new FormData(ev.target as HTMLFormElement).get('url') ?? '')
    repoBusy = true
    msg(t('GitHub에서 저장소를 확인하는 중…'))
    try {
      const res = await fetchJson<{ repo: string }>('/api/repos', { method: 'POST', headers, body: JSON.stringify({ url }) })
      ;(document.activeElement as HTMLElement | null)?.blur()
      repoKey = ''
      await refresh()
      msg(t('{repo} 연결됨 — 수집을 시작했습니다', { repo: res.repo }))
    } catch (err) {
      msg(err instanceof Error ? err.message : String(err), true)
    } finally {
      repoBusy = false
    }
  })

  container.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach((btn) => btn.addEventListener('click', async () => {
    const repo = btn.dataset['remove']!
    if (repoBusy || !confirm(t('{repo} 감시를 멈출까요? (지금까지의 기록은 남습니다)', { repo }))) return
    repoBusy = true
    try {
      await fetchJson(`/api/repos/${repo.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE', headers })
      repoKey = ''
      await refresh()
    } catch (err) {
      msg(err instanceof Error ? err.message : String(err), true)
    } finally {
      repoBusy = false
    }
  }))
}

// ---- 화면 낭독기용 요약 (캔버스 내용을 글로) ----

let lastSummary = ''
function renderSummary(el: HTMLElement, d: MatrixResponse, items: Attention[]) {
  const c = d.counts
  const text = t('실패 {fail}, 확인 불가 {unknown}, 진행 중 {run}, 대기 {wait}, 완료 {done}. ', { ...c })
    + (items.length ? t('주의: {items}', { items: items.map((i) => i.text.replace(/^[✕…?✓]\s*/, '')).join('; ') }) : t('손댈 곳 없음'))
  if (text !== lastSummary) { el.textContent = text; lastSummary = text }
}

// ---- 메인 루프 ----

/** 데이터 대신 로그인 폼만 보여 준다. 로그인하면 새로 읽어 들인다 */
function showLoginGate() {
  document.getElementById('main')!.hidden = true
  for (const id of ['lastSync', 'prCount']) document.getElementById(id)!.hidden = true
  document.getElementById('loginGate')!.hidden = false
  document.getElementById('gateBody')!.innerHTML = `<form class="approval-login" id="gateForm">
      <input name="name" autocomplete="username" placeholder="${t('승인자 이름')}" required aria-label="${t('승인자 이름')}">
      <input name="password" type="password" autocomplete="current-password" placeholder="${t('비밀번호')}" required aria-label="${t('비밀번호')}">
      <button type="submit">${t('로그인')}</button>
    </form>
    <div class="dim hint">${t('로그인하면 모니터를 볼 수 있습니다')}</div>
    <div class="approval-msg bad" id="gateMsg" role="alert"></div>`
  const form = document.getElementById('gateForm') as HTMLFormElement
  form.querySelector('input')!.focus()
  let busy = false
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (busy) return
    busy = true
    const f = new FormData(form)
    try {
      await fetchJson('/api/approval/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.get('name'), password: f.get('password') }),
      })
      location.reload()
    } catch (err) {
      document.getElementById('gateMsg')!.textContent = err instanceof Error ? err.message : String(err)
    } finally {
      busy = false
    }
  })
}

async function init() {
  try {
    meta = await fetchJson<MetaResponse>('/api/meta')
  } catch (err) {
    if (err instanceof LoginRequired) return showLoginGate()
    // 서버가 잠깐 안 뜨면 첫 /api/meta 호출이 던져서 화면이 빈 채로 멈춘다.
    // 이 경우 setInterval도 안 걸리므로, 상태를 보여 주고 5초 뒤 다시 시도한다.
    console.error('초기 로딩 실패:', err)
    const syncEl = document.getElementById('lastSync')
    if (syncEl) { syncEl.textContent = t('서버 연결 끊김'); syncEl.classList.add('bad') }
    setTimeout(init, 5000)
    return
  }
  const titleEl = document.getElementById('title')
  if (titleEl && meta) titleEl.textContent = meta.title
  document.title = `${meta.title} — ${t('공장')}`
  const demoChip = document.getElementById('demoChip')
  if (demoChip) demoChip.hidden = !meta.demo

  await loadFonts()
  scene = createScene(canvas, { reducedMotion })
  fitCanvas()
  await refresh()
  const animate = () => {
    scene!.frame()
    requestAnimationFrame(animate)
  }
  animate()

  setInterval(refresh, (meta?.refreshSeconds ?? 30) * 1000)
}

async function refresh() {
  try {
    const [data, repos] = await Promise.all([fetchJson<MatrixResponse>('/api/matrix'), fetchJson<ReposResponse>('/api/repos')])
    latest = data
    renderRepos(document.getElementById('repoBody')!, repos, data.approval.enabled)
    scene?.update(data)

    const items = attentionItems(data)
    renderAttention(document.getElementById('attention')!, items)
    renderSummary(document.getElementById('srSummary')!, data, items)
    renderRepoSummary(document.getElementById('repoSummary')!, data)
    renderPRList(document.getElementById('prList')!, data.rows, data.work ?? [])
    renderCounters(document.getElementById('counters')!, data.counts)
    renderEnvironments(document.getElementById('envList')!, data.environments)
    renderSecurity(document.getElementById('securityList')!, data.security)
    renderApproval(document.getElementById('approvalBody')!, data.approval)

    const focus = data.rows.find((r) => r.overall === 'fail')?.station ?? data.rows.find((r) => r.station === 'verify')?.station ?? null
    scrollToStage(focus)

    const syncEl = document.getElementById('lastSync')
    // 수집 칩도 첫 저장소만 보지 않는다: 실패가 하나라도 있으면 실패,
    // 지연은 가장 오래된 수집 시각으로 판단한다
    const failedRun = data.collection.find((r) => r.ok === false)
    const withRun = data.collection.filter((r) => r.lastRunAt)
    const oldestRun = withRun.reduce<CollectionStatus | undefined>((a, b) => (!a || b.lastRunAt! < a.lastRunAt! ? b : a), undefined)
    // 부분 실패(C8): PR·체크 수집은 성공했지만 배포·커밋 수집이 실패하면 ok:true에
    // partial이 붙는다. partial이 없는 응답(구 서버)에서는 조용히 동작하지 않는다.
    const partialRuns = data.collection.filter((r) => r.partial?.length)
    const partialKinds = [...new Set(partialRuns.flatMap((r) => r.partial ?? []))]
    if (syncEl) {
      const late = !!oldestRun?.lastRunAt && ageSec(oldestRun.lastRunAt) > (meta?.resyncMinutes ?? 5) * 60 * 2
      syncEl.textContent = oldestRun?.lastRunAt ? t('GitHub 수집 {ago}', { ago: ago(oldestRun.lastRunAt) }) + (failedRun ? t(' · 실패') : partialKinds.length ? t(' · 일부 실패: {kinds}', { kinds: partialKinds.join(', ') }) : '') : t('GitHub 수집 대기 중')
      syncEl.classList.toggle('bad', !!failedRun)
      syncEl.classList.toggle('warn', !failedRun && (late || partialKinds.length > 0))
      syncEl.title = failedRun?.error ? trServer(failedRun.error)
        : partialRuns.length ? `${t('일부 수집 실패')}: ${partialRuns.map((r) => `${r.repo} — ${(r.partial ?? []).join(', ')}`).join(' · ')}`
        : (late ? t('수집 주기({m}분)의 2배가 지났습니다', { m: meta?.resyncMinutes ?? 5 }) : '')
    }
    const countEl = document.getElementById('prCount')
    if (countEl) countEl.textContent = t('PR {n}개', { n: data.rows.length })
  } catch (err) {
    // 세션이 끝났거나 로그아웃했다: 새로 읽어 들여 남은 데이터를 지우고 로그인 폼을 띄운다
    if (err instanceof LoginRequired) return location.reload()
    console.error('갱신 실패:', err)
    const syncEl = document.getElementById('lastSync')
    if (syncEl) { syncEl.textContent = t('서버 연결 끊김'); syncEl.classList.add('bad') }
  }
}

init()
