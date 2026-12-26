// 공장 장면의 배치·색·글꼴 상수. 좌표는 모두 원본 해상도(W×H) 기준이다.
import type { CellStatus, StageKey } from '../../shared/types'
import { STAGE_KEYS } from '../../shared/types'
import type { Look } from '../pixel/characters'
import { PAL, type tool } from '../pixel/props'

export interface Pt { x: number; y: number }

export const W = 573
export const H = 288

export const F9 = '10px Galmuri9, monospace'
export const F11 = '12px Galmuri11, monospace'
export const F11B = 'bold 12px Galmuri11, monospace'
export const INK = '#f4f4f4'
export const DIM = '#9aa3b5'
export const FRAME = '#14111f'

// ---- 배치 ----
export const FLOOR_Y = 56
export const PART_X = 112
export const DOOR_Y0 = 172
export const DOOR_Y1 = 214
export const DOCK_X = 495
export const colX = (i: number) => 126 + i * 61
export const MACHINE_Y = 42
export const BELT_Y = 112
export const BELT_X0 = 120
export const BELT_X1 = 513
export const BOX_Y = 104
export const BELT_SPOT_Y = 148
export const DESK_Y = 188
export const SEAT_Y = 226
export const SLOTS = 4
export const TRUCK_X = 513
export const TRUCK_HOME_Y = 60
export const INBOX = { x: 82, y: 96 }
export const GUARD_HOME = { x: 92, y: 214 }
export const DOORWAY = { x: 116, y: 196 }

export const LOOKS: Record<StageKey | 'guard', Look> = {
  dev: { id: 'dev', skin: '#f2c79a', hair: '#4a2f23', style: 'short', shirt: '#3b5dc9', pants: '#2d3550', shoes: '#2a2433' },
  ci: { id: 'ci', skin: '#c98a5e', hair: '#1f1a24', style: 'curly', shirt: '#257179', pants: '#3a3a48', shoes: '#2a2433' },
  merge: { id: 'merge', skin: '#e0a878', hair: '#3a2a4a', style: 'long', shirt: '#7a4fb0', pants: '#2d3550', shoes: '#2a2433' },
  staging: { id: 'staging', skin: '#f5d0b0', hair: '#c45a2c', style: 'ponytail', shirt: '#5d275d', pants: '#2d3550', shoes: '#4a3428', helmet: '#ffcd75', vest: true },
  verify: { id: 'verify', skin: '#8d5a3b', hair: '#2b2233', style: 'bun', shirt: '#b13e53', pants: '#333c57', shoes: '#2a2433' },
  production: { id: 'production', skin: '#f2c79a', hair: '#d9c27a', style: 'spiky', shirt: '#3e6e3a', pants: '#2d3550', shoes: '#4a3428', helmet: '#38b764', vest: true },
  guard: { id: 'guard', skin: '#e0a878', hair: '#2b2233', style: 'short', shirt: '#264b8a', pants: '#1b2a55', shoes: '#14111f', cap: '#1b2a55' },
}
export const TOOLS: Record<StageKey, Parameters<typeof tool>[0]> = { dev: 'hammer', ci: 'magnifier', merge: 'fork', staging: 'wrench', verify: 'stamp', production: 'scanner' }
/** 번호표 색 [배경, 글자] — 범례 색과 같다 */
export const TAG_COLOR: Partial<Record<CellStatus, [string, string]>> = {
  fail: ['#d04648', '#ffffff'],
  unknown: ['#8b8f99', '#14111f'],
  run: ['#29adff', '#0b1a2c'],
  wait: ['#ffcd75', '#3a2a08'],
  pass: ['#f4f4f4', '#1f2740'],
  na: ['#f4f4f4', '#1f2740'],
}
/** 스테이션 강조색 (간판 윗줄·기계 띠·벨트 레일 구역 표시에 같이 쓴다) */
export const ACCENT = [PAL.yellow, PAL.blue, '#b48ae8', '#ef7d57', '#f4f4f4', PAL.green]
/** 기계 모양 번호 (props.ts의 machine) */
export const MACHINE: Record<StageKey, number> = { dev: 0, ci: 1, merge: 5, staging: 2, verify: 3, production: 4 }
export const CHAIR: Record<StageKey, string> ={ dev: '#3b5dc9', ci: '#257179', merge: '#7a4fb0', staging: '#5d275d', verify: '#b13e53', production: '#3e6e3a' }

export const stageIndex = (k: StageKey) => STAGE_KEYS.indexOf(k)

/** 스테이션 가운데의 x (원본 해상도 기준) — 모바일에서 해당 스테이션으로 스크롤할 때 쓴다 */
export const stageCenterX = (stage: string): number => {
  const i = STAGE_KEYS.indexOf(stage as StageKey)
  return i < 0 ? W / 2 : colX(i) + 28
}

export const seatOf = (i: number): Pt => ({ x: colX(i) + 28, y: SEAT_Y })
export const aisleOf = (i: number): number => colX(i) - 4
