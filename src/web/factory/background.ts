// 정적 배경 (한 번만 그린다)
import { t as tr } from '../../shared/i18n'
import { STAGE_KEYS } from '../../shared/types'
import {
  barrel, clock, consoleDesk, desk, extinguisher, inbox, keyboard, machine, monitor,
  PAL, pallet, plant, poster, serverRack, shelf, tool, wallBoard, waterCooler,
} from '../pixel/props'
import { blit, drawText, makeCanvas, rng } from '../pixel/sprite'
import { ACCENT, aisleOf, BELT_Y, colX, DESK_Y, DOCK_X, DOOR_Y0, DOOR_Y1, F11, F9, FLOOR_Y, FRAME, H, INBOX, INK, MACHINE, MACHINE_Y, PART_X, W } from './layout'

export function renderBackground(): HTMLCanvasElement {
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
