// 공장 장면의 상태. 데이터 반영(update)·움직임(simulate)·그리기(draw*)가 이 객체 하나를 함께 쓴다.
import type { CellStatus, MatrixResponse, MatrixRow, StageKey } from '../../shared/types'
import { STAGE_KEYS } from '../../shared/types'
import type { Dir, Look, Pose } from '../pixel/characters'
import { GUARD_HOME, LOOKS, seatOf, TRUCK_HOME_Y, type Pt } from './layout'

export interface Bubble { text: string; color: string; ttl: number }

export interface Box {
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

export interface Walker { x: number; y: number; dir: Dir; flip: boolean; anim: number; path: Pt[] }

export interface Worker extends Walker {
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

export interface Guard extends Walker {
  pose: Pose
  alert: number
  bubble: Bubble | null
  /** "이상 무!" 말풍선이 보이는 남은 프레임 / 다음에 보일 때까지 남은 프레임 */
  chat: number
  chatWait: number
}

// 말풍선은 계속 띄우지 않고 잠깐 보였다 숨는다 (프레임 = 약 1/60초)
export const ZZZ_STEP = 40 // z → zZ → zZz 한 단계
export const ZZZ_SHOW = ZZZ_STEP * 3
export const GUARD_SHOW = 150
export const between = (min: number, max: number) => min + Math.floor(Math.random() * (max - min))

export interface Drone {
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

export interface Envelope { x: number; y: number; tx: number; ty: number }
export interface Particle { x: number; y: number; vx: number; vy: number; life: number; color: string; gravity: number }
export interface Stamp { x: number; y: number; ok: boolean; ttl: number }
export interface Floater { x: number; y: number; text: string; color: string; ttl: number }

export interface Truck { y: number; load: number; mode: 'parked' | 'leaving' | 'returning'; wait: number }

export interface FactoryState {
  /** 움직임 줄이기 설정 */
  readonly calm: boolean
  data: MatrixResponse | null
  /** 지난 프레임 수 */
  t: number
  /** 첫 데이터를 받기 전. 처음 받은 값은 '변화'로 보지 않는다 */
  first: boolean
  prevRejected: number
  prevDecision: string | null
  readonly prevObserved: Map<string, string | null>
  readonly boxes: Map<string, Box>
  readonly workers: Worker[]
  readonly guard: Guard
  readonly drones: Drone[]
  readonly forged: Envelope[]
  readonly particles: Particle[]
  readonly stamps: Stamp[]
  readonly floaters: Floater[]
  readonly truckState: Truck
  /** 관측 봉투가 도착한 뒤 수신함이 빛나는 남은 프레임 */
  towerFlash: number
  /** 위조 봉투를 막은 뒤 경보가 울리는 남은 프레임 */
  alarm: number
}

export function createState(calm: boolean): FactoryState {
  const workers: Worker[] = STAGE_KEYS.map((stage, i) => {
    const seat = seatOf(i)
    return {
      stage, look: LOOKS[stage], x: seat.x, y: seat.y, dir: 'up', flip: false, pose: 'sit', anim: i * 13,
      path: [], speed: 0.55, at: 'seat', next: 'seat', timer: 40 + i * 30, idle: 0, bubble: null, strolling: false, hum: 0, chat: 0, chatWait: between(30, 240),
    }
  })
  return {
    calm,
    data: null,
    t: 0,
    first: true,
    prevRejected: 0,
    prevDecision: null,
    prevObserved: new Map(),
    boxes: new Map(),
    workers,
    guard: { ...GUARD_HOME, dir: 'down', flip: false, pose: 'stand', anim: 0, path: [], alert: 0, bubble: null, chat: 0, chatWait: between(120, 600) },
    drones: [],
    forged: [],
    particles: [],
    stamps: [],
    floaters: [],
    truckState: { y: TRUCK_HOME_Y, load: 0, mode: 'parked', wait: 0 },
    towerFlash: 0,
    alarm: 0,
  }
}

export const stats = (st: FactoryState, k: StageKey) => st.data?.factory.stages.find((s) => s.key === k)

/** 이 단계에 할 일이 있는지. 개발은 열린 PR, 나머지는 머문 PR로 본다 */
export function busyOf(st: FactoryState, k: StageKey): boolean {
  const s = stats(st, k)
  return k === 'dev' ? (s?.runCount ?? 0) > 0 : (s?.count ?? 0) > 0
}
