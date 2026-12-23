// 픽셀 공장 장면 (3/4 탑다운): 서버 판정(MatrixResponse)을 받아 작업자·상자·드론이 움직이는 모습으로 그린다.
// 상태는 서버가 계산하고, 이 파일은 '어떻게 보일지'만 정한다. 캔버스는 원본 해상도(W×H)로 그리고 CSS로 확대한다.
// 캔버스 글자는 화면 언어로 (main.ts가 장면을 만들기 전에 언어를 정한다)
import { lcdText, stageName, t as tr } from '../shared/i18n'
import type { CellStatus, MatrixResponse, MatrixRow, StageKey } from '../shared/types'
import { STAGE_KEYS } from '../shared/types'
import { character, type Dir, type Look, type Pose } from './pixel/characters'
import {
  barrel, chairBack, clock, consoleDesk, desk, drone, envelope, extinguisher, inbox, keyboard, machine, monitor,
  PAL, pallet, plant, poster, prBox, serverRack, shelf, stampMark, statusIcon, tool, truck, waterCooler, wallBoard,
  type StatusIconKind,
} from './pixel/props'
import { blit, drawText, makeCanvas, microTag, rng, shade, type Sprite } from './pixel/sprite'

export const W = 573
export const H = 288

const F9 = '10px Galmuri9, monospace'
const F11 = '12px Galmuri11, monospace'
const F11B = 'bold 12px Galmuri11, monospace'
const INK = '#f4f4f4'
const DIM = '#9aa3b5'
const FRAME = '#14111f'

// ---- 배치 ----
const FLOOR_Y = 56
const PART_X = 112
const DOOR_Y0 = 172
const DOOR_Y1 = 214
const DOCK_X = 495
const colX = (i: number) => 126 + i * 61
const MACHINE_Y = 42
const BELT_Y = 112
const BELT_X0 = 120
const BELT_X1 = 513
const BOX_Y = 104
const BELT_SPOT_Y = 148
const DESK_Y = 188
const SEAT_Y = 226
const SLOTS = 4
const TRUCK_X = 513
const TRUCK_HOME_Y = 60
const INBOX = { x: 82, y: 96 }
const GUARD_HOME = { x: 92, y: 214 }
const DOORWAY = { x: 116, y: 196 }

const LOOKS: Record<StageKey | 'guard', Look> = {
  dev: { id: 'dev', skin: '#f2c79a', hair: '#4a2f23', style: 'short', shirt: '#3b5dc9', pants: '#2d3550', shoes: '#2a2433' },
  ci: { id: 'ci', skin: '#c98a5e', hair: '#1f1a24', style: 'curly', shirt: '#257179', pants: '#3a3a48', shoes: '#2a2433' },
  merge: { id: 'merge', skin: '#e0a878', hair: '#3a2a4a', style: 'long', shirt: '#7a4fb0', pants: '#2d3550', shoes: '#2a2433' },
  staging: { id: 'staging', skin: '#f5d0b0', hair: '#c45a2c', style: 'ponytail', shirt: '#5d275d', pants: '#2d3550', shoes: '#4a3428', helmet: '#ffcd75', vest: true },
  verify: { id: 'verify', skin: '#8d5a3b', hair: '#2b2233', style: 'bun', shirt: '#b13e53', pants: '#333c57', shoes: '#2a2433' },
  production: { id: 'production', skin: '#f2c79a', hair: '#d9c27a', style: 'spiky', shirt: '#3e6e3a', pants: '#2d3550', shoes: '#4a3428', helmet: '#38b764', vest: true },
  guard: { id: 'guard', skin: '#e0a878', hair: '#2b2233', style: 'short', shirt: '#264b8a', pants: '#1b2a55', shoes: '#14111f', cap: '#1b2a55' },
}
const TOOLS: Record<StageKey, Parameters<typeof tool>[0]> = { dev: 'hammer', ci: 'magnifier', merge: 'fork', staging: 'wrench', verify: 'stamp', production: 'scanner' }
/** 번호표 색 [배경, 글자] — 범례 색과 같다 */
const TAG_COLOR: Partial<Record<CellStatus, [string, string]>> = {
  fail: ['#d04648', '#ffffff'],
  unknown: ['#8b8f99', '#14111f'],
  run: ['#29adff', '#0b1a2c'],
  wait: ['#ffcd75', '#3a2a08'],
  pass: ['#f4f4f4', '#1f2740'],
  na: ['#f4f4f4', '#1f2740'],
}
/** 스테이션 강조색 (간판 윗줄·기계 띠·벨트 레일 구역 표시에 같이 쓴다) */
const ACCENT = [PAL.yellow, PAL.blue, '#b48ae8', '#ef7d57', '#f4f4f4', PAL.green]
/** 기계 모양 번호 (props.ts의 machine) */
const MACHINE: Record<StageKey, number> = { dev: 0, ci: 1, merge: 5, staging: 2, verify: 3, production: 4 }
const CHAIR: Record<StageKey, string> ={ dev: '#3b5dc9', ci: '#257179', merge: '#7a4fb0', staging: '#5d275d', verify: '#b13e53', production: '#3e6e3a' }

// ---- 엔티티 ----
interface Pt { x: number; y: number }
interface Bubble { text: string; color: string; ttl: number }

interface Box {
  key: string
  row: MatrixRow
  x: number
  tx: number
  y: number
  status: CellStatus
  leaving: boolean
  /** 벨트 위 자리 (번호표를 짝수는 낮게, 홀수는 높게 엇갈려 단다) */
  slot: number
}

interface Walker { x: number; y: number; dir: Dir; flip: boolean; anim: number; path: Pt[] }

interface Worker extends Walker {
  stage: StageKey
  look: Look
  pose: Pose
  speed: number
  /** seat = 자리에 앉음, belt = 벨트 앞에서 작업, walk = 이동 중 */
  at: 'seat' | 'belt' | 'walk'
  next: 'seat' | 'belt'
  timer: number
  idle: number
  bubble: Bubble | null
  /** 뒤쪽 한 바퀴 산책 중 */
  strolling: boolean
  /** 산책에서 돌아와 콧노래를 부르는 남은 프레임 */
  hum: number
  /** 졸 때 Zzz 말풍선이 보이는 남은 프레임 / 다음에 보일 때까지 남은 프레임 */
  chat: number
  chatWait: number
}

interface Guard extends Walker {
  pose: Pose
  alert: number
  bubble: Bubble | null
  /** "이상 무!" 말풍선이 보이는 남은 프레임 / 다음에 보일 때까지 남은 프레임 */
  chat: number
  chatWait: number
}

/** 사람에게 마우스를 올렸을 때의 설명 */
export interface PersonInfo { title: string; role: string; status: string }

// 말풍선은 계속 띄우지 않고 잠깐 보였다 숨는다 (프레임 = 약 1/60초)
const ZZZ_STEP = 40 // z → zZ → zZz 한 단계
const ZZZ_SHOW = ZZZ_STEP * 3
const GUARD_SHOW = 150
const between = (min: number, max: number) => min + Math.floor(Math.random() * (max - min))

interface Drone {
  env: string
  repo: string
  home: Pt
  x: number
  y: number
  flying: 'out' | 'back' | null
  carrying: boolean
  /** 에이전트 관측이 끊김 (어둡게 + "관측 끊김") */
  stale: boolean
  /** 에이전트 없이 GitHub 배포 기록만으로 설치를 확인 중 (정상 표시 + "GitHub 기록" 라벨) */
  github: boolean
}

interface Envelope { x: number; y: number; tx: number; ty: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; color: string; gravity: number }
interface Stamp { x: number; y: number; ok: boolean; ttl: number }
interface Floater { x: number; y: number; text: string; color: string; ttl: number }

export interface Scene {
  update(data: MatrixResponse): void
  frame(): void
  hit(lx: number, ly: number): MatrixRow | null
  /** 사람(직원·경비원)을 가리키면 그 사람의 설명 */
  hitPerson(lx: number, ly: number): PersonInfo | null
}

/** 스테이션 가운데의 x (원본 해상도 기준) — 모바일에서 해당 스테이션으로 스크롤할 때 쓴다 */
export const stageCenterX = (stage: string): number => {
  const i = STAGE_KEYS.indexOf(stage as StageKey)
  return i < 0 ? W / 2 : colX(i) + 28
}

const seatOf = (i: number): Pt => ({ x: colX(i) + 28, y: SEAT_Y })
const aisleOf = (i: number): number => colX(i) - 4

export function createScene(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): Scene {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  const calm = opts.reducedMotion
  const bg = renderBackground()

  let data: MatrixResponse | null = null
  let t = 0
  let first = true
  let prevRejected = 0
  let prevDecision: string | null = null
  const prevObserved = new Map<string, string | null>()

  const boxes = new Map<string, Box>()
  const workers: Worker[] = STAGE_KEYS.map((stage, i) => {
    const seat = seatOf(i)
    return {
      stage, look: LOOKS[stage], x: seat.x, y: seat.y, dir: 'up', flip: false, pose: 'sit', anim: i * 13,
      path: [], speed: 0.55, at: 'seat', next: 'seat', timer: 40 + i * 30, idle: 0, bubble: null, strolling: false, hum: 0, chat: 0, chatWait: between(30, 240),
    }
  })
  const guard: Guard = { ...GUARD_HOME, dir: 'down', flip: false, pose: 'stand', anim: 0, path: [], alert: 0, bubble: null, chat: 0, chatWait: between(120, 600) }
  const drones: Drone[] = []
  const forged: Envelope[] = []
  const particles: Particle[] = []
  const stamps: Stamp[] = []
  const floaters: Floater[] = []
  const truckState = { y: TRUCK_HOME_Y, load: 0, mode: 'parked' as 'parked' | 'leaving' | 'returning', wait: 0 }
  let towerFlash = 0
  let alarm = 0

  const stageIndex = (k: StageKey) => STAGE_KEYS.indexOf(k)
  const stats = (k: StageKey) => data?.factory.stages.find((s) => s.key === k)
  const busyOf = (k: StageKey) => {
    const s = stats(k)
    return k === 'dev' ? (s?.runCount ?? 0) > 0 : (s?.count ?? 0) > 0
  }

  // ================= 데이터 반영 =================
  function update(next: MatrixResponse) {
    data = next

    const perStation = new Map<StageKey, MatrixRow[]>()
    for (const row of next.rows) {
      if (!row.station) continue
      const list = perStation.get(row.station) ?? []
      list.push(row)
      perStation.set(row.station, list)
    }
    const seen = new Set<string>()
    const order: CellStatus[] = ['fail', 'run', 'unknown', 'wait', 'pass', 'na']
    for (const [stage, rows] of perStation) {
      rows.sort((a, b) => order.indexOf(cellOf(a, stage)) - order.indexOf(cellOf(b, stage)))
      rows.slice(0, SLOTS).forEach((row, idx) => {
        seen.add(row.key)
        const tx = colX(stageIndex(stage)) + 6 + idx * 12
        const status = cellOf(row, stage)
        const b = boxes.get(row.key)
        if (b) Object.assign(b, { row, tx, status, leaving: false, slot: idx })
        else {
          // 새 PR 상자는 개발 기계 배출구에서 떨어져 나온다
          const sx = first ? tx : colX(0) + 22
          boxes.set(row.key, { key: row.key, row, x: sx, tx, y: first ? BOX_Y : BOX_Y - 12, status, leaving: false, slot: idx })
        }
      })
    }
    for (const b of [...boxes.values()]) {
      if (seen.has(b.key)) continue
      const row = next.rows.find((r) => r.key === b.key)
      if (row && row.station === null && row.overall === 'done') Object.assign(b, { leaving: true, tx: TRUCK_X - 10, status: 'pass' as CellStatus })
      else boxes.delete(b.key)
    }

    // 관측 드론: 저장소×환경 조합마다 한 대. 환경 키만으로 구분하면
    // 저장소가 2개일 때 staging 드론이 하나뿐이라 관측 변화가 섞인다.
    for (const env of next.environments) {
      if (env.role === 'dev') continue
      const key = `${env.env}|${env.repo}`
      const i = stageIndex(env.role === 'production' ? 'production' : 'staging')
      let d = drones.find((x) => x.env === env.env && x.repo === env.repo)
      if (!d) {
        // 같은 단계의 다른 저장소 드론과 겹치지 않게 집을 옆으로 띄운다
        const siblings = drones.filter((x) => x.env === env.env).length
        const home = { x: colX(i) + 12 + siblings * 10, y: MACHINE_Y - 4 }
        d = { env: env.env, repo: env.repo, home, x: home.x, y: home.y, flying: null, carrying: false, stale: false, github: false }
        drones.push(d)
      }
      // stale은 관측 신선도로만 정한다. 에이전트가 없고 GitHub 배포 기록으로만
      // 설치를 확인하는 환경(source === 'github', fresh)은 문서화된 정상 경로라
      // 어둡게 하지 않는다 (환경 패널·주의 띠와 같은 기준, U3).
      d.stale = !env.fresh
      d.github = env.source === 'github' && env.fresh
      if (!first && env.source === 'agent' && env.observedAt && env.observedAt !== prevObserved.get(key) && !d.flying) {
        d.flying = 'out'
        d.carrying = true
      }
      prevObserved.set(key, env.observedAt)
    }

    // 위조 봉투: 거부 수가 늘면 출하장 문으로 날아들어 경비원에게 막힌다
    const rejected = next.security.rejected
    if (!first && rejected > prevRejected) {
      for (let i = 0; i < Math.min(rejected - prevRejected, 3); i++) forged.push({ x: DOCK_X + 42 + i * 6, y: 24 + i * 4, tx: DOORWAY.x + 6, ty: DOORWAY.y - 20 })
      guard.path = [{ x: DOORWAY.x - 8, y: GUARD_HOME.y }, { x: DOORWAY.x - 8, y: DOORWAY.y }]
      guard.alert = 260
    }
    prevRejected = rejected

    // 수동 승인 결과(승인을 켰을 때만): 도장 쾅
    const d = next.approval.decided
    const sig = d ? `${d.sha}|${d.decision}|${d.at}` : null
    if (!first && sig && sig !== prevDecision) {
      const i = stageIndex('verify')
      stamps.push({ x: colX(i) + 28, y: DESK_Y - 24, ok: d!.decision === 'ok', ttl: 180 })
      const w = workers[i]!
      w.bubble = { text: d!.decision === 'ok' ? tr('쾅! 승인') : tr('반려!'), color: d!.decision === 'ok' ? PAL.green : PAL.red, ttl: 140 }
      w.timer = Math.max(w.timer, 120)
    }
    prevDecision = sig
    first = false
  }

  function cellOf(row: MatrixRow, stage: StageKey): CellStatus {
    return row.cells.find((c) => c.stage === stage)?.status ?? 'na'
  }

  // ================= 행동 =================
  function goTo(w: Worker, target: 'seat' | 'belt', boxX?: number) {
    const i = stageIndex(w.stage)
    const aisle = aisleOf(i)
    const seat = seatOf(i)
    const spot = { x: Math.round((boxX ?? colX(i) + 24) + 5), y: BELT_SPOT_Y }
    if (target === 'belt') w.path = w.at === 'belt' ? [spot] : [{ x: aisle, y: seat.y }, { x: aisle, y: BELT_SPOT_Y }, spot]
    else w.path = [{ x: aisle, y: BELT_SPOT_Y }, { x: aisle, y: seat.y }, seat]
    w.at = 'walk'
    w.next = target
  }

  function think(w: Worker) {
    const s = stats(w.stage)
    const mine = [...boxes.values()].filter((b) => !b.leaving && b.row.station === w.stage)
    const busy = busyOf(w.stage)

    if (s && s.failCount > 0) {
      // 실패: 빨간 상자 앞으로 뛰어가 이리저리 살핀다
      const bad = mine.filter((b) => b.status === 'fail')
      const pool = bad.length ? bad : mine
      goTo(w, 'belt', pool[Math.floor(Math.random() * pool.length)]?.tx)
      w.speed = 1.1
      w.timer = 50 + Math.random() * 40
      w.bubble = { text: '!', color: PAL.red, ttl: 70 }
      return
    }
    w.speed = 0.55
    if (busy) {
      w.idle = 0
      if (w.at === 'seat' && mine.length && Math.random() < 0.55) {
        goTo(w, 'belt', mine[Math.floor(Math.random() * mine.length)]!.tx)
        w.timer = 140 + Math.random() * 120
      } else if (w.at === 'belt') {
        goTo(w, 'seat')
        w.timer = 160 + Math.random() * 160
      } else {
        w.timer = 120 + Math.random() * 140
      }
      if (s && s.unknownCount > 0 && Math.random() < 0.4) w.bubble = { text: '?', color: PAL.gray, ttl: 100 }
      if (w.stage === 'merge' && Math.random() < 0.6) w.bubble = { text: tr('병합 대기…'), color: '#7a4fb0', ttl: 130 }
      if (w.stage === 'verify' && Math.random() < 0.6) w.bubble = { text: tr('검증 대기…'), color: '#a0700f', ttl: 130 }
      return
    }
    // 일이 없으면 자리로 돌아가 졸다가, 가끔 기지개를 켜고 한 바퀴 돈다
    if (w.at !== 'seat') {
      goTo(w, 'seat')
      w.timer = 200
      return
    }
    w.idle++
    w.timer = 240 + Math.random() * 240
    if (w.idle % 4 === 3) {
      const i = stageIndex(w.stage)
      w.path = [{ x: aisleOf(i), y: SEAT_Y }, { x: aisleOf(i), y: 248 }, { x: colX(i) + 24, y: 250 }, { x: aisleOf(i), y: 248 }, { x: aisleOf(i), y: SEAT_Y }, seatOf(i)]
      w.at = 'walk'
      w.next = 'seat'
      w.strolling = true
    }
  }

  function walk(e: Walker, speed: number): boolean {
    const target = e.path[0]
    if (!target) return false
    const dx = target.x - e.x
    const dy = target.y - e.y
    const dist = Math.hypot(dx, dy)
    if (dist <= speed) {
      e.x = target.x
      e.y = target.y
      e.path.shift()
    } else {
      e.x += (dx / dist) * speed
      e.y += (dy / dist) * speed
    }
    if (Math.abs(dx) > Math.abs(dy)) { e.dir = 'side'; e.flip = dx < 0 } else e.dir = dy < 0 ? 'up' : 'down'
    e.anim++
    return true
  }

  function step() {
    t++
    for (const w of workers) {
      if (w.bubble && --w.bubble.ttl <= 0) w.bubble = null
      if (w.at === 'walk') {
        if (!walk(w, w.speed)) {
          w.at = w.next
          w.dir = 'up'
          w.flip = false
          if (w.strolling) { w.strolling = false; w.hum = 300 }
        }
        w.pose = 'walk'
        continue
      }
      w.anim++
      const busy = busyOf(w.stage)
      if (w.hum > 0) w.hum--
      // 자리에서 할 일이 없으면 바로 존다 (산책 직후 콧노래 부를 때만 깨어 있다)
      w.pose = w.at === 'seat' ? (busy ? 'type' : w.hum > 0 ? 'sit' : 'sleep') : 'reach'
      // 졸 때 Zzz는 세 번 바뀌는 동안만 보이고, 한참 뒤에 다시 보인다
      if (w.pose !== 'sleep') { w.chat = 0; w.chatWait = between(30, 120) }
      else if (w.chat > 0) w.chat--
      else if (--w.chatWait <= 0) { w.chat = ZZZ_SHOW; w.chatWait = between(900, 1800) }
      // 망치질·렌치질 불꽃
      if (w.at === 'belt' && !calm && w.anim % 16 === 0 && (w.stage === 'dev' || w.stage === 'staging')) {
        for (let k = 0; k < 3; k++) particles.push({ x: w.x + 2, y: BOX_Y + 2, vx: (Math.random() - 0.5) * 1.6, vy: -Math.random() * 1.4, life: 14, color: PAL.yellow, gravity: 0.1 })
      }
      if (--w.timer <= 0) think(w)
    }

    // 경비원
    if (guard.bubble && --guard.bubble.ttl <= 0) guard.bubble = null
    if (guard.path.length) {
      walk(guard, guard.alert ? 1.4 : 0.6)
      guard.pose = 'walk'
    } else {
      guard.pose = 'stand'
      if (guard.alert > 0) {
        guard.dir = 'side'
        guard.flip = false
        if (--guard.alert === 0) guard.path = [{ x: DOORWAY.x - 8, y: GUARD_HOME.y }, { ...GUARD_HOME }]
      } else {
        guard.dir = Math.floor(t / 300) % 3 === 1 ? 'side' : 'down'
        guard.flip = Math.floor(t / 900) % 2 === 1
      }
    }
    // "이상 무!"는 문 옆에 서 있을 때 가끔만 말한다
    if (guard.path.length || guard.alert > 0) guard.chat = 0
    else if (guard.chat > 0) guard.chat--
    else if (--guard.chatWait <= 0) { guard.chat = GUARD_SHOW; guard.chatWait = between(1200, 2400) }

    // 상자: 벨트를 따라 이동, 새 상자는 배출구에서 떨어진다
    for (const b of [...boxes.values()]) {
      if (b.y < BOX_Y) b.y = Math.min(BOX_Y, b.y + 0.8)
      const dx = b.tx - b.x
      const v = b.leaving ? 1.2 : 0.9
      if (Math.abs(dx) > v) b.x += Math.sign(dx) * v
      else {
        b.x = b.tx
        if (b.leaving && truckState.mode === 'parked') {
          boxes.delete(b.key)
          truckState.load++
          truckState.wait = 120
          floaters.push({ x: TRUCK_X + 22, y: 148, text: tr('출하!'), color: PAL.green, ttl: 80 })
        }
      }
    }

    // 트럭: 짐을 싣고 오는 상자가 없으면 문 밖으로 나갔다 돌아온다
    const incoming = [...boxes.values()].some((b) => b.leaving)
    if (truckState.mode === 'parked' && truckState.load > 0 && !incoming && --truckState.wait <= 0) truckState.mode = 'leaving'
    if (truckState.mode === 'leaving') {
      truckState.y -= 1.2
      if (truckState.y < -90) { truckState.mode = 'returning'; truckState.load = 0 }
    } else if (truckState.mode === 'returning') {
      truckState.y += 1
      if (truckState.y >= TRUCK_HOME_Y) { truckState.y = TRUCK_HOME_Y; truckState.mode = 'parked' }
    }

    // 드론: 서명된 관측 봉투를 관제실 수신함으로
    for (const d of drones) {
      if (!d.flying) continue
      const target = d.flying === 'out' ? { x: INBOX.x + 2, y: INBOX.y - 16 } : d.home
      const dx = target.x - d.x
      const dy = target.y - d.y
      const dist = Math.hypot(dx, dy)
      if (dist > 2) {
        d.x += (dx / dist) * 2
        d.y += (dy / dist) * 2
      } else if (d.flying === 'out') {
        d.flying = 'back'
        d.carrying = false
        towerFlash = 50
      } else {
        d.flying = null
        d.x = d.home.x
        d.y = d.home.y
      }
    }

    // 위조 봉투 → 경비원 방패에 막혀 찢어진다
    for (const e of [...forged]) {
      const dx = e.tx - e.x
      const dy = e.ty - e.y
      const dist = Math.hypot(dx, dy)
      if (dist > 2.6) {
        e.x += (dx / dist) * 2.6
        e.y += (dy / dist) * 2.6
      } else {
        forged.splice(forged.indexOf(e), 1)
        for (let k = 0; k < 18; k++) {
          particles.push({ x: e.x + 4, y: e.y + 3, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 2.4, life: 30 + Math.random() * 20, color: k % 3 ? PAL.red : '#f4f4f4', gravity: 0.12 })
        }
        guard.bubble = { text: tr('✕ 서명 불일치!'), color: PAL.red, ttl: 170 }
        alarm = 90
      }
    }

    for (const p of [...particles]) {
      p.x += p.vx
      p.y += p.vy
      p.vy += p.gravity
      if (--p.life <= 0) particles.splice(particles.indexOf(p), 1)
    }
    // 가동 중인 기계는 증기를 뿜는다
    if (!calm && t % 9 === 0) {
      STAGE_KEYS.forEach((k, i) => {
        const s = stats(k)
        const running = k === 'dev' ? busyOf('dev') : (s?.runCount ?? 0) > 0
        if (running) particles.push({ x: colX(i) + 40 + Math.random() * 6, y: MACHINE_Y + 2, vx: (Math.random() - 0.5) * 0.3, vy: -0.35, life: 40, color: 'rgba(230,234,242,0.55)', gravity: 0 })
      })
    }
    for (const s of [...stamps]) if (--s.ttl <= 0) stamps.splice(stamps.indexOf(s), 1)
    for (const f of [...floaters]) { f.y -= 0.25; if (--f.ttl <= 0) floaters.splice(floaters.indexOf(f), 1) }
    if (towerFlash > 0) towerFlash--
    if (alarm > 0) alarm--
  }

  // ================= 그리기 =================
  const r = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c
    ctx.fillRect(Math.round(x), Math.round(y), w, h)
  }
  const text = (s: string, x: number, y: number, color: string, font = F9, align: 'left' | 'center' | 'right' = 'left', outline: string | null = null) =>
    drawText(ctx, s, x, y, font, color, align, outline)
  const blitChar = (s: Sprite, x: number, y: number, flip: boolean) => blit(ctx, s, x - 9, y - 27, flip)
  const shadow = (x: number, y: number, w = 10) => {
    ctx.fillStyle = 'rgba(20,17,31,0.35)'
    ctx.fillRect(Math.round(x - w / 2), Math.round(y) - 1, w, 2)
  }

  function drawMachines() {
    STAGE_KEYS.forEach((k, i) => {
      const s = stats(k)
      const mx = colX(i) + 4
      const my = MACHINE_Y
      const busy = busyOf(k)
      const color = !s ? PAL.gray : s.failCount ? PAL.red : s.unknownCount ? PAL.gray : s.runCount && k !== 'dev' ? PAL.blue : s.count ? PAL.yellow : PAL.green

      // 경광등 (실패면 빙글빙글 돌며 벽에 붉은 빛). 현황이 없으면(오프라인) 불이 꺼진 채로 둔다
      const lx = mx + 38
      const ly = my + 4
      const spin = Math.floor(t / 6) % 4
      r(lx, ly, 6, 6, shade(color, 0.6))
      if (s && (!s.failCount || spin % 2 === 0 || calm)) r(lx + 1, ly + 1, 4, 4, color)
      if (s) r(lx + 1, ly + 1, 1, 1, shade(color, 1.5))
      if (s?.failCount && !calm) {
        ctx.fillStyle = 'rgba(208,70,72,0.22)'
        ctx.fillRect(spin < 2 ? lx - 14 : lx + 6, ly - 24, 14, 24)
      }

      // LCD — 큰 숫자는 아래 상태 문구와 같은 의미의 개수다 (실패 1건이면 1, 확인 불가 17건이면 17).
      // 단계에 머문 전체 PR 수를 그대로 쓰면 '13 실패'처럼 실패 수로 오해된다.
      const n = !s ? 0
        : k === 'dev' ? s.runCount
        : s.failCount > 0 ? s.failCount
        : s.unknownCount > 0 ? s.unknownCount
        : s.runCount > 0 ? s.runCount
        : s.count
      text(s ? String(n) : '-', mx + 8, my + 16, color, F11B)
      // 상태 모양 아이콘 (LCD 오른쪽 위): 실패 ✕ / 확인 불가 ? / 오프라인 ⊘ / 병합·검증 대기 ‖
      const icon: StatusIconKind | null = !s ? 'offline' : s.failCount ? 'fail' : s.unknownCount ? 'unknown'
        : (k === 'verify' || k === 'merge') && s.count ? 'wait' : null
      // 대기 아이콘(‖)이 뜬 기계는 글자도 '대기'로 맞춘다 (실패·확인 불가가 먼저)
      const sub = lcdText(!s ? '' : s.failCount ? '실패' : s.unknownCount ? '확인?' : s.runCount && k !== 'dev' ? '가동' : busy && icon !== 'wait' ? '작업' : '대기')
      text(sub, mx + 8, my + 27, shade(color, 0.85), F9)
      if (icon) blit(ctx, statusIcon(icon), mx + 25, my + 17)

      // CI 기계는 검사 광선을 벨트로 쏜다
      if (k === 'ci' && (s?.runCount ?? 0) > 0) {
        const bx = colX(i) + 6 + ((t * 0.6) % 44)
        ctx.fillStyle = 'rgba(41,173,255,0.22)'
        ctx.fillRect(Math.round(bx), BOX_Y - 4, 3, 16)
        r(bx, BELT_Y + 1, 3, 1, PAL.blue)
      }
    })
  }

  function drawScreens() {
    STAGE_KEYS.forEach((k, i) => {
      const s = stats(k)
      const busy = busyOf(k)
      const w = workers[i]!
      const sx = colX(i) + 18
      const sy = DESK_Y - 7
      if (w.pose === 'sleep' && !busy) { r(sx, sy, 10, 6, '#0b0f1a'); return }
      switch (k) {
        case 'dev': {
          const off = busy ? Math.floor(t / 10) : 0
          for (let row = 0; row < 3; row++) {
            const seed = (row + off) * 7
            r(sx + 1 + (seed % 3), sy + 1 + row * 2, 3 + (seed % 6), 1, [PAL.green, PAL.blue, PAL.yellow, '#d77bba'][seed % 4]!)
          }
          break
        }
        case 'ci': {
          const fail = (s?.failCount ?? 0) > 0
          r(sx + 1, sy + 1, 8, 2, '#1c2740')
          r(sx + 1, sy + 1, Math.round(busy ? (t * 0.15) % 9 : 8), 2, fail ? PAL.red : PAL.blue)
          for (let d = 0; d < 4; d++) r(sx + 1 + d * 2, sy + 4, 1, 1, fail && d === 2 ? PAL.red : PAL.green)
          break
        }
        case 'merge': // 가지가 본선에 합쳐지는 그림
          r(sx + 1, sy + 4, 8, 1, PAL.steelLight)
          r(sx + 2, sy + 1, 3, 1, '#b48ae8')
          r(sx + 5, sy + 2, 1, 2, '#b48ae8')
          if (busy) r(sx + 1 + (Math.floor(t / 10) % 8), sy + 4, 1, 1, PAL.yellow)
          break
        case 'staging':
          r(sx + 1, sy + 2, 8, 2, '#1c2740')
          if (busy) r(sx + 1 + (Math.floor(t / 8) % 8), sy + 2, 1, 2, PAL.yellow)
          r(sx + 1, sy + 1, 2, 1, PAL.green)
          break
        case 'verify':
          r(sx + 2, sy + 1, 6, 5, PAL.paper)
          r(sx + 3, sy + 2, 4, 1, PAL.gray)
          r(sx + 3, sy + 4, 2, 1, busy && Math.floor(t / 20) % 2 ? PAL.yellow : PAL.green)
          break
        case 'production':
          r(sx + 1, sy + 2, 8, 3, '#1c2740')
          r(sx + 2 + (Math.floor(t / 12) % 5), sy + 3, 2, 1, PAL.green)
          break
      }
    })
    // staging 서버 랙 LED
    const rx = colX(stageIndex('staging')) + 40
    for (let k = 0; k < 5; k++) {
      const on = busyOf('staging') ? (Math.floor(t / (5 + k)) + k) % 3 !== 0 : k === 0
      r(rx + 3, 244 + k * 5, 2, 1, on ? (k % 2 ? PAL.green : PAL.blue) : '#2a2f40')
      r(rx + 6, 244 + k * 5, 1, 1, on && Math.floor(t / 7) % 2 ? PAL.yellow : '#2a2f40')
    }
    // 관제실 벽 현황판: 서명 검사 통과·거부 수
    const sec = data?.security
    text(tr('서명 통과'), 17, 16, DIM, F9)
    text(String(sec?.accepted ?? 0), 88, 16, PAL.green, F9, 'right')
    text(tr('위조 거부'), 17, 26, DIM, F9)
    text(String(sec?.rejected ?? 0), 88, 26, (sec?.rejected ?? 0) > 0 ? PAL.red : DIM, F9, 'right')
    // 콘솔 화면 3개: 통과 체크 / 거부 경보 / 신호 파형
    const cy = 43
    const ok = towerFlash > 0 && Math.floor(t / 6) % 2 === 0
    const okC = ok ? PAL.green : '#1f5a37'
    for (const [x, y] of [[23, 48], [24, 49], [25, 50], [26, 49], [27, 48], [28, 47], [29, 46], [30, 45]] as const) r(x, y, 1, 1, okC)
    const bad = alarm > 0 && Math.floor(t / 6) % 2 === 0
    const badC = bad ? PAL.red : '#5a2430'
    for (let k = 0; k < 6; k++) { r(45 + k, cy + 2 + k, 1, 1, badC); r(50 - k, cy + 2 + k, 1, 1, badC) }
    for (let x = 0; x < 14; x++) {
      const v = towerFlash > 0 ? Math.round(Math.sin((x + t * 0.5) * 0.9) * 3)
        : alarm > 0 ? ((x + Math.floor(t / 3)) % 4 < 2 ? -3 : 3)
        : Math.round(Math.sin((x + t * 0.1) * 0.6))
      r(61 + x, cy + 5 + v, 1, 1, alarm > 0 ? PAL.red : towerFlash > 0 ? PAL.green : PAL.blue)
    }
  }

  function drawBelt() {
    r(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 10, '#4a4440')
    r(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 1, '#6b625a')
    const off = calm ? 0 : Math.floor(t * 0.45) % 6
    for (let x = BELT_X0 + off; x < BELT_X1; x += 6) r(x, BELT_Y + 1, 1, 9, '#3a3532')
    r(BELT_X0, BELT_Y + 10, BELT_X1 - BELT_X0, 6, '#2c2826')
    for (let x = BELT_X0 + 3; x < BELT_X1; x += 10) {
      r(x, BELT_Y + 11, 4, 4, '#55504c')
      r(x + 1, BELT_Y + 12, 1, 1, calm || Math.floor(t / 6) % 2 ? '#8a8078' : '#55504c')
    }
    // 레일 구역 띠: 각 스테이션 앞 벨트 구간을 간판과 같은 색으로 가늘게 표시 (사이의 틈이 구역 경계)
    STAGE_KEYS.forEach((_, i) => r(colX(i) + 2, BELT_Y + 10, 54, 1, shade(ACCENT[i]!, 0.7)))
    r(BELT_X0, BELT_Y + 16, BELT_X1 - BELT_X0, 1, FRAME)
    for (let x = BELT_X0 + 8; x < BELT_X1; x += 40) r(x, BELT_Y + 17, 3, 6, '#3a3544')
    // 기계 배출구 → 벨트
    STAGE_KEYS.forEach((_, i) => {
      r(colX(i) + 22, MACHINE_Y + 58, 12, BELT_Y - MACHINE_Y - 58, PAL.steelDark)
      r(colX(i) + 23, MACHINE_Y + 58, 10, BELT_Y - MACHINE_Y - 58, '#3a4360')
    })
  }

  function drawBoxes() {
    for (const b of boxes.values()) {
      const bob = b.status === 'run' && !calm ? Math.round(Math.sin((t + b.x) * 0.15)) : 0
      blit(ctx, prBox(b.status), b.x, b.y + bob)
      if (b.row.automated) r(b.x + 9, b.y + 2, 2, 2, PAL.blue)
    }
    // #번호표: 상자 위에 매달린 꼬리표. 색이 곧 상태 (실패는 깜빡임). 이웃과 겹치지 않게 두 줄로 엇갈린다
    for (const b of boxes.values()) {
      const [bg, fg] = TAG_COLOR[b.status] ?? TAG_COLOR.pass!
      const blink = b.status === 'fail' && !calm && Math.floor(t / 15) % 2 === 1
      const tag = microTag(`#${b.row.number}`, blink ? '#7a2a2e' : bg, blink ? '#ffd0d0' : fg)
      const cx = Math.round(b.x) + 6
      const top = Math.round(b.y) - (b.slot % 2 ? 19 : 11)
      if (b.slot % 2) r(cx, top + 9, 1, Math.round(b.y) - top - 9, FRAME)
      blit(ctx, tag, cx - Math.floor(tag.w / 2), top)
    }
    if (!data) return
    for (const s of data.factory.stages) {
      const hidden = s.count - SLOTS
      if (hidden > 0) {
        const more = microTag(`+${hidden}`, '#1f2740', INK)
        blit(ctx, more, colX(stageIndex(s.key)) + 58 - more.w, BELT_Y + 12)
      }
    }
  }

  function drawWorker(w: Worker) {
    const frame = w.pose === 'walk' ? Math.floor(w.anim / 8) : Math.floor(w.anim / (w.pose === 'type' ? 10 : 14))
    shadow(w.x, w.y)
    blitChar(character(w.look, w.dir, w.pose, frame), w.x, w.y, w.flip)
    if (w.pose === 'reach') blit(ctx, tool(TOOLS[w.stage]), w.x + 1, w.y - 31 + (calm ? 0 : frame % 2) * 2)
    if (w.pose === 'walk' && w.stage === 'production' && w.next === 'belt') blit(ctx, tool('scanner'), w.x + 4, w.y - 18)
  }

  /** 멈춰 있을 때의 상태 말풍선: 작업 중 …, 휴식 중 Zzz, 산책 다녀와서 ♪ (이벤트 말풍선이 있으면 그쪽이 먼저) */
  function idleBubble(w: Worker): Bubble | null {
    if (w.at === 'walk') return null
    const step = (period: number, n: number) => (calm ? n - 1 : Math.floor((t + w.anim) / period) % n)
    if (w.pose === 'sleep') {
      if (w.chat <= 0) return null
      const k = calm ? 2 : Math.min(2, Math.floor((ZZZ_SHOW - w.chat) / ZZZ_STEP))
      return { text: ['z', 'zZ', 'zZz'][k]!, color: '#5a6988', ttl: 1 }
    }
    if (w.hum > 0) return { text: ['♪', '♪♫'][step(30, 2)]!, color: '#7a3fb0', ttl: 1 }
    if (w.pose === 'reach') return { text: tr('열일 중'), color: '#b13e53', ttl: 1 }
    if (w.pose === 'type') return { text: ['.', '..', '...'][step(20, 3)]!, color: '#333c57', ttl: 1 }
    return null
  }

  function drawGuard() {
    shadow(guard.x, guard.y)
    blitChar(character(LOOKS.guard, guard.dir, guard.pose, guard.pose === 'walk' ? Math.floor(guard.anim / 6) : 0), guard.x, guard.y, guard.flip)
    if (guard.alert > 0 && !guard.path.length) {
      // 방패를 든다 (서명 검증)
      const sx = Math.round(guard.x) + 6
      const sy = Math.round(guard.y) - 21
      r(sx, sy, 7, 10, FRAME)
      r(sx + 1, sy + 1, 5, 8, guard.bubble ? PAL.red : PAL.steelLight)
      r(sx + 3, sy + 2, 1, 6, guard.bubble ? '#ff9c9c' : '#ffffff')
      r(sx + 2, sy + 4, 3, 1, guard.bubble ? '#ff9c9c' : '#ffffff')
    }
  }

  /** 머리 옆에 붙는 작은 말풍선 — 위쪽의 모니터·벨트를 가리지 않는다. 꼬리는 머리 쪽.
   *  side = 말풍선이 머리의 어느 쪽에 뜨는지 (x는 그쪽 머리 가장자리) */
  function drawSideBubble(x: number, y: number, b: Bubble, side: 'right' | 'left' = 'right') {
    ctx.font = F9
    const w = Math.max(13, Math.ceil(ctx.measureText(b.text).width) + 6)
    const h = 13
    const bx = side === 'right' ? Math.round(Math.min(x + 3, W - w - 2)) : Math.round(Math.max(x - 3 - w, 2))
    const by = Math.round(y)
    r(bx + 1, by, w - 2, h, FRAME)
    r(bx, by + 1, w, h - 2, FRAME)
    r(bx + 1, by + 1, w - 2, h - 2, '#ffffff')
    if (side === 'right') {
      r(bx - 2, by + 6, 2, 1, FRAME)
      r(bx - 1, by + 5, 1, 1, FRAME)
      r(bx, by + 5, 1, 2, '#ffffff')
    } else {
      r(bx + w, by + 6, 2, 1, FRAME)
      r(bx + w, by + 5, 1, 1, FRAME)
      r(bx + w - 1, by + 5, 1, 2, '#ffffff')
    }
    text(b.text, bx + 2, by + 2, b.color, F9)
  }

  function drawBubble(x: number, y: number, b: Bubble, minW = 0) {
    ctx.font = F9
    const w = Math.max(minW, Math.ceil(ctx.measureText(b.text).width) + 7)
    const h = 13
    const bx = Math.round(Math.min(Math.max(x - w / 2, 4), W - w - 4))
    const by = Math.round(y - h - 4)
    r(bx + 1, by, w - 2, h, FRAME)
    r(bx, by + 1, w, h - 2, FRAME)
    r(bx + 1, by + 1, w - 2, h - 2, '#ffffff')
    r(bx + 1, by + h - 3, w - 2, 1, '#e3e3ee')
    const tx = Math.round(Math.min(Math.max(x, bx + 3), bx + w - 5))
    r(tx, by + h, 3, 1, FRAME)
    r(tx + 1, by + h - 1, 1, 2, '#ffffff')
    r(tx + 1, by + h + 1, 1, 1, FRAME)
    text(b.text, bx + 4, by + 1, b.color, F9)
  }

  function drawTruck() {
    ctx.save()
    ctx.beginPath()
    ctx.rect(DOCK_X + 12, 16, 66, H - 16)
    ctx.clip()
    const ty = Math.round(truckState.y)
    ctx.fillStyle = 'rgba(20,17,31,0.35)'
    ctx.fillRect(TRUCK_X + 3, ty + 6, 44, 78)
    blit(ctx, truck(), TRUCK_X, ty)
    text(tr('출하'), TRUCK_X + 23, ty + 36, '#6e5418', F11B, 'center')
    for (let i = 0; i < Math.min(truckState.load, 6); i++) blit(ctx, prBox('pass'), TRUCK_X + 6 + (i % 3) * 12, ty + 56 - Math.floor(i / 3) * 10)
    ctx.restore()
  }

  function drawDrones() {
    const labeled = new Set<number>()
    // 스테이션 가운데 바닥에 붙는 라벨 — 끊김은 ⊘ 아이콘과 함께, GitHub 기록은 글자만.
    // 같은 스테이션의 드론이 여러 대면 라벨은 한 번만 그린다.
    const drawDroneLabel = (d: Drone, label: string, offline: boolean) => {
      const cx = d.home.x + 16 // = colX(i) + 28
      if (labeled.has(cx)) return
      labeled.add(cx)
      const ly = BELT_Y + 26 + 16 // 통로선(LANE_Y = BELT_Y + 26, '>>'는 ±2) 아래, 책상 위 도색선(DESK_Y - 14)보다 위
      ctx.font = F9
      const tw = Math.ceil(ctx.measureText(label).width)
      const iw = offline ? 8 : 0 // 끊김 아이콘(5px) + 간격(3px)
      const left = Math.round(cx - (iw + tw) / 2)
      ctx.fillStyle = 'rgba(20,17,31,0.78)'
      ctx.fillRect(left - 2, ly - 2, iw + tw + 4, 12)
      if (offline) blit(ctx, statusIcon('offline'), left, ly + 2)
      text(label, left + iw, ly, DIM, F9)
    }
    for (const d of drones) {
      const hover = d.flying || d.stale || calm ? 0 : Math.round(Math.sin(t * 0.08 + d.home.x) * 1.5)
      const x = Math.round(d.x)
      const y = Math.round(d.y) + hover
      if (y > FLOOR_Y - 10) shadow(x + 9, y + 28, 10)
      blit(ctx, drone(d.stale ? 0 : Math.floor(t / 2) % 2, d.stale), x, y)
      if (d.carrying) blit(ctx, envelope(false), x + 3, y + 8)
      if (d.stale && !d.flying) {
        // 관측 끊김: 표시등을 끄고 ⊘ 표시 (확인 불가 ?와 모양으로도 구분)
        r(x + 7, y + 4, 2, 1, '#2a2f40')
        // 글자는 드론 위(벽 간판과 겹침)가 아니라 해당 스테이션 가운데, '>>' 통로선 아래·책상 위 빈 바닥에 둔다
        drawDroneLabel(d, tr('관측 끊김'), true)
      } else if (!d.flying) {
        r(x + 7, y + 4, 2, 1, Math.floor(t / 12) % 2 ? PAL.green : PAL.blue)
        // GitHub 기록만 있는 환경은 정상이라 드론은 밝게 두고 근거만 라벨로 밝힌다
        if (d.github) drawDroneLabel(d, tr('GitHub 기록'), false)
      }
    }
  }

  function drawStamps() {
    for (const s of stamps) {
      const label = tr(s.ok ? '승인' : '반려')
      ctx.font = F11B
      const sprite = stampMark(s.ok, label, Math.ceil(ctx.measureText(label).width))
      const pop = s.ttl > 168 ? 1 + (s.ttl - 168) / 6 : 1
      ctx.globalAlpha = Math.min(1, s.ttl / 40)
      const w = Math.round(sprite.w * pop)
      const h = Math.round(sprite.h * pop)
      ctx.drawImage(sprite.c, Math.round(s.x - w / 2), Math.round(s.y - h / 2), w, h)
      if (pop === 1) text(label, s.x, s.y - 7, s.ok ? PAL.green : PAL.red, F11B, 'center')
      ctx.globalAlpha = 1
    }
  }

  function frame() {
    if (!calm || t % 2 === 0) step()
    else t++
    ctx.drawImage(bg, 0, 0)
    drawMachines()
    if (towerFlash > 0) {
      ctx.fillStyle = `rgba(56,183,100,${(towerFlash / 50) * 0.35})`
      ctx.fillRect(INBOX.x - 3, INBOX.y - 3, 26, 18)
    }
    drawBelt()
    drawBoxes()
    drawTruck()
    drawScreens()

    // 깊이 정렬: 발 위치(y)가 작은 것부터. 앉은 사람 앞에는 의자 등받이를 그린다
    const items: { y: number; draw: () => void }[] = []
    for (const w of workers) {
      items.push({ y: w.y, draw: () => drawWorker(w) })
      if (w.at === 'seat') {
        const seat = seatOf(stageIndex(w.stage))
        items.push({ y: w.y + 0.5, draw: () => blit(ctx, chairBack(CHAIR[w.stage]), seat.x - 7, seat.y - 11) })
      }
    }
    items.push({ y: guard.y, draw: drawGuard })
    for (const it of items.sort((a, b) => a.y - b.y)) it.draw()

    for (const p of particles) r(p.x, p.y, 1, 1, p.color)
    for (const e of forged) blit(ctx, envelope(true), e.x, e.y)
    drawDrones()
    drawStamps()
    for (const w of workers) {
      if (w.bubble) drawBubble(w.x, w.y - 28, w.bubble)
      else {
        const s = idleBubble(w)
        if (s) drawSideBubble(w.x + 7, w.y - 25, s)
      }
    }
    if (guard.bubble) drawBubble(guard.x + 6, guard.y - 28, guard.bubble)
    // 문 옆에 서서 지키는 중: 오른쪽은 벽·출입구라 말풍선을 왼쪽에 띄운다
    else if (guard.chat > 0) drawSideBubble(guard.x - 7, guard.y - 25, { text: tr('이상 무!'), color: '#264b8a', ttl: 1 }, 'left')
    for (const f of floaters) {
      ctx.globalAlpha = Math.min(1, f.ttl / 30)
      text(f.text, f.x, f.y, f.color, F11B, 'center')
      ctx.globalAlpha = 1
    }
    if (!data) text(tr('공장 가동 준비 중…'), W / 2, H / 2, INK, F11B, 'center')
  }

  function hit(lx: number, ly: number): MatrixRow | null {
    // 상자 또는 그 번호표를 가리키면 맞은 것으로 본다
    for (const b of boxes.values()) if (lx >= b.x - 2 && lx <= b.x + 15 && ly >= b.y - (b.slot % 2 ? 20 : 12) && ly <= b.y + 12) return b.row
    return null
  }

  // ---- 사람 설명 (툴팁) ----
  const ROLE: Record<StageKey, string> = {
    dev: '열린 PR에서 코드를 만드는 단계를 맡아요.',
    ci: 'CI 자동 검사(테스트·빌드) 결과를 지켜봐요.',
    merge: 'CI를 통과한 PR이 main에 병합됐는지 확인해요.',
    staging: 'PR이 테스트 서버(Staging)에 설치됐는지 확인해요.',
    verify: '사람이 최종 확인하고 승인하는 단계를 맡아요.',
    production: 'PR이 실제 운영 서버에 배포됐는지 확인해요.',
  }

  function workerStatus(w: Worker): string {
    const s = stats(w.stage)
    if (s && s.failCount > 0) return tr('실패 {n}건을 살피는 중', { n: s.failCount })
    if (busyOf(w.stage)) {
      const n = w.stage === 'dev' ? (s?.runCount ?? 0) : (s?.count ?? 0)
      const doing = w.at === 'belt' || (w.at === 'walk' && w.next === 'belt') ? tr('벨트에서 상자를 확인하는 중') : tr('자리에서 작업하는 중')
      const unknown = s?.unknownCount ? tr(' (확인 불가 {n}건)', { n: s.unknownCount }) : ''
      return `${doing} · ${tr('{n}건', { n })}${unknown}`
    }
    if (w.strolling) return tr('할 일이 없어 잠깐 산책하는 중')
    if (w.hum > 0) return tr('산책 다녀와서 콧노래 부르는 중')
    if (w.at === 'walk') return tr('자리로 돌아가는 중')
    return tr('할 일이 없어 쉬는 중')
  }

  function hitPerson(lx: number, ly: number): PersonInfo | null {
    const on = (e: { x: number; y: number }) => lx >= e.x - 7 && lx <= e.x + 7 && ly >= e.y - 27 && ly <= e.y + 1
    for (const w of workers) {
      if (!on(w)) continue
      const label = stats(w.stage)?.label ?? w.stage
      return { title: tr('{stage} 담당', { stage: stageName(w.stage, label) }), role: tr(ROLE[w.stage]), status: workerStatus(w) }
    }
    if (on(guard)) {
      const sec = data?.security
      const status = guard.alert > 0 || guard.path.length
        ? tr('위조된 보고를 막으러 출입구로 가는 중')
        : tr('출입구를 지키는 중 · 통과 {ok} · 거부 {bad}', { ok: (sec?.accepted ?? 0).toLocaleString(), bad: (sec?.rejected ?? 0).toLocaleString() })
      return { title: tr('경비원'), role: tr('에이전트가 보내는 설치 보고의 서명을 검사하고, 위조된 보고는 막아요.'), status }
    }
    return null
  }

  return { update, frame, hit, hitPerson }
}

// ================= 정적 배경 (한 번만 그린다) =================
function renderBackground(): HTMLCanvasElement {
  const c = makeCanvas(W, H)
  const g = c.getContext('2d')!
  g.imageSmoothingEnabled = false
  const r = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h) }
  const label = (s: string, x: number, y: number, col: string, font = F9, align: 'left' | 'center' | 'right' = 'center') =>
    drawText(g, s, x, y, font, col, align)
  const rand = rng(7)

  r(0, 0, W, H, FRAME)

  // ---- 바닥 ----
  // 관제실: 카펫 타일
  for (let y = FLOOR_Y; y < H - 8; y += 16) {
    for (let x = 8; x < PART_X; x += 16) {
      r(x, y, 16, 16, ((x + y) / 16) % 2 === 0 ? '#35507e' : '#314a77')
      r(x, y, 16, 1, '#2b416a')
      r(x, y, 1, 16, '#2b416a')
    }
  }
  // 생산 라인: 콘크리트 타일 + 얼룩
  for (let y = FLOOR_Y; y < H - 8; y += 16) {
    for (let x = PART_X + 8; x < DOCK_X; x += 16) {
      const v = rand()
      r(x, y, 16, 16, v < 0.33 ? '#5d5c66' : v < 0.66 ? '#595862' : '#615f69')
      r(x, y + 15, 16, 1, '#4b4a53')
      r(x + 15, y, 1, 16, '#4b4a53')
      if (rand() < 0.25) r(x + 2 + Math.floor(rand() * 10), y + 2 + Math.floor(rand() * 10), 2 + Math.floor(rand() * 3), 1, '#53525b')
    }
  }
  // 통로 도색선. 벨트 쪽 선은 스테이션 경계와 출하장 앞에서 끊고 진행 방향 '>>'를 칠해 PR이 흘러가는 길을 보인다
  const PAINT = '#b8973a'
  const LANE_Y = BELT_Y + 26
  const turns = [...STAGE_KEYS.slice(1).map((_, i) => aisleOf(i + 1)), DOCK_X - 6]
  for (let x = PART_X + 8; x < DOCK_X; x += 8) {
    if (!turns.some((bx) => x + 5 > bx - 4 && x < bx + 5)) r(x, LANE_Y, 5, 2, PAINT)
    r(x, DESK_Y - 14, 5, 2, PAINT)
  }
  const CHEVRON = [0, 1, 2, 1, 0]
  for (const bx of turns) {
    for (const cx of [bx - 3, bx + 1]) CHEVRON.forEach((dx, k) => r(cx + dx, LANE_Y - 2 + k, 2, 1, PAINT))
  }
  // 출하장: 미끄럼 방지 철판 + 경계 줄무늬
  for (let y = FLOOR_Y; y < H - 8; y += 8) {
    for (let x = DOCK_X; x < W - 8; x += 8) {
      r(x, y, 8, 8, '#6b7480')
      r(x + 2, y + 2, 2, 1, '#7d8794')
      r(x + 5, y + 5, 2, 1, '#7d8794')
      r(x, y + 7, 8, 1, '#5c6470')
    }
  }
  for (let y = FLOOR_Y; y < H - 8; y += 6) {
    r(DOCK_X, y, 4, 3, PAL.yellow)
    r(DOCK_X, y + 3, 4, 3, '#2a2433')
  }
  label(tr('출하장'), DOCK_X + 42, 160, '#9aa3ad', F11)

  // ---- 뒷벽 ----
  r(8, 8, W - 16, 6, '#1d2237')
  // 관제실 벽 (패널)
  r(8, 14, PART_X - 8, 42, '#3a4a70')
  for (let x = 8; x < PART_X; x += 20) r(x, 14, 1, 42, '#33416a')
  r(8, 50, PART_X - 8, 6, '#2c3858')
  // 공장 벽 (골함석)
  r(PART_X, 14, W - 8 - PART_X, 42, '#3b4566')
  for (let x = PART_X; x < W - 8; x += 4) r(x, 14, 1, 42, '#353e5d')
  r(PART_X, 14, W - 8 - PART_X, 3, '#2c3450')
  r(PART_X, 50, W - 8 - PART_X, 6, '#2a3149')
  // 벽 배관
  r(PART_X, 33, DOCK_X - PART_X, 4, '#5a6988')
  r(PART_X, 33, DOCK_X - PART_X, 1, '#8b9bb4')
  for (let x = PART_X + 14; x < DOCK_X; x += 61) r(x, 31, 4, 8, '#4a5674')
  // 출하장 문 (셔터가 반쯤 올라감)
  r(DOCK_X + 12, 14, 58, 42, '#0f0d18')
  r(DOCK_X + 14, 16, 54, 10, '#7d8794')
  for (let y = 17; y < 26; y += 2) r(DOCK_X + 14, y, 54, 1, '#68717e')
  r(DOCK_X + 12, 14, 2, 42, PAL.yellow)
  r(DOCK_X + 68, 14, 2, 42, PAL.yellow)
  for (let y = 14; y < 56; y += 6) { r(DOCK_X + 12, y, 2, 3, '#2a2433'); r(DOCK_X + 68, y, 2, 3, '#2a2433') }
  blit(g, extinguisher(), DOCK_X + 2, 36)

  // 관제실: 벽 장식 · 콘솔 · 수신함
  blit(g, wallBoard(80, 24), 12, 14)
  blit(g, clock(), 97, 20)
  label(tr('관제실'), 60, 156, '#6f86b4', F11)
  blit(g, consoleDesk(), 14, 40)
  blit(g, inbox(), INBOX.x, INBOX.y)
  label(tr('수신함'), INBOX.x + 10, INBOX.y + 14, '#cfe0ff', F9)

  // 스테이션: 간판 · 기계 · 책상
  STAGE_KEYS.forEach((k, i) => {
    const x = colX(i)
    const name = tr({ dev: '개발', ci: 'CI 검사', merge: 'main', staging: 'Staging', verify: '검증', production: '운영' }[k])
    const accent = ACCENT[i]!
    // 라틴 문자가 든 이름만 Galmuri11 (Galmuri9에서는 'CI'가 붙어 보인다), 한글은 Galmuri9로 폭을 아낀다
    const font = /[A-Za-z]/.test(name) ? F11 : F9
    g.font = font
    const tw = Math.ceil(g.measureText(name).width) + 6
    const sx = Math.round(x + 28 - tw / 2)
    r(sx - 1, 15, tw + 2, 17, FRAME)
    r(sx, 16, tw, 15, '#1f2740')
    r(sx, 16, tw, 1, accent)
    label(name, x + 28, font === F11 ? 18 : 19, INK, font)
    blit(g, machine(accent, MACHINE[k]), x + 4, MACHINE_Y)

    blit(g, desk(40), x + 7, DESK_Y)
    blit(g, monitor(), x + 15, DESK_Y - 9)
    blit(g, keyboard(), x + 16, DESK_Y + 2)
    if (k === 'dev') { r(x + 38, DESK_Y - 2, 7, 4, '#c24a4a'); r(x + 39, DESK_Y - 3, 5, 1, '#8a2f2f') } // 공구함
    if (k === 'ci') { r(x + 37, DESK_Y - 2, 4, 4, '#f4f4f4'); r(x + 38, DESK_Y - 1, 2, 2, '#6e4a2f') } // 커피
    if (k === 'verify') { r(x + 36, DESK_Y - 3, 8, 5, PAL.paper); r(x + 36, DESK_Y - 1, 8, 1, '#d6cfbf'); blit(g, tool('stamp'), x + 8, DESK_Y - 5) }
    if (k === 'production') { r(x + 37, DESK_Y - 3, 6, 5, '#3a3a48'); r(x + 38, DESK_Y - 2, 4, 2, PAL.paper) } // 라벨 프린터
  })

  // 바닥 소품
  blit(g, serverRack(), colX(3) + 40, 236)
  blit(g, plant(true), 14, 236)
  blit(g, waterCooler(), 90, 236)
  blit(g, shelf(3), 40, 252)
  blit(g, plant(false), PART_X + 12, 254)
  blit(g, pallet(), colX(0) + 30, 254)
  blit(g, barrel(), colX(1) + 30, 256)
  blit(g, barrel('#b13e53'), colX(1) + 43, 258)
  blit(g, pallet(), colX(4) + 28, 254)
  blit(g, plant(true), colX(5) + 42, 246)
  blit(g, poster(), DOCK_X + 10, 236)
  label(tr('안전'), DOCK_X + 21, 252, PAL.yellow, F9)

  // 칸막이 벽 (관제실 ↔ 생산 라인), 출입문 하나
  for (const [y0, y1] of [[FLOOR_Y, DOOR_Y0], [DOOR_Y1, H - 8]] as const) {
    r(PART_X, y0, 8, y1 - y0, '#1d2237')
    r(PART_X + 1, y0, 6, y1 - y0, '#262c46')
    if (y1 < H - 8) {
      r(PART_X, y1 - 10, 8, 10, '#3a4a70')
      r(PART_X, y1 - 10, 8, 1, '#4a5b85')
    }
  }

  // 아래 벽
  r(8, H - 8, W - 16, 8, '#1d2237')
  return c
}
