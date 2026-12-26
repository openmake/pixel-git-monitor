// 생산 라인 그리기: 기계·화면·벨트·상자·트럭
import { lcdText, t as tr } from '../../shared/i18n'
import { STAGE_KEYS } from '../../shared/types'
import { PAL, prBox, statusIcon, truck, type StatusIconKind } from '../pixel/props'
import { blit, microTag, shade } from '../pixel/sprite'
import type { Brush } from './brush'
import { ACCENT, BELT_X0, BELT_X1, BELT_Y, BOX_Y, colX, DESK_Y, DIM, DOCK_X, F11B, F9, FRAME, H, INK, MACHINE_Y, SLOTS, stageIndex, TAG_COLOR, TRUCK_X } from './layout'
import { busyOf, stats, type FactoryState } from './state'

/** 현황판 칸은 네 글자까지 들어간다. 큰 수는 12k·3M으로 줄인다 (정확한 수는 서명 검사대에 있다) */
export function boardCount(n: number): string {
  return n < 10_000 ? String(n) : n < 1_000_000 ? `${Math.floor(n / 1000)}k` : `${Math.floor(n / 1_000_000)}M`
}

export function drawMachines(g: Brush, st: FactoryState) {
  STAGE_KEYS.forEach((k, i) => {
    const s = stats(st, k)
    const mx = colX(i) + 4
    const my = MACHINE_Y
    const busy = busyOf(st, k)
    const color = !s ? PAL.gray : s.failCount ? PAL.red : s.unknownCount ? PAL.gray : s.runCount && k !== 'dev' ? PAL.blue : s.count ? PAL.yellow : PAL.green

    // 경광등 (실패면 빙글빙글 돌며 벽에 붉은 빛). 현황이 없으면(오프라인) 불이 꺼진 채로 둔다
    const lx = mx + 38
    const ly = my + 4
    const spin = Math.floor(st.t / 6) % 4
    g.r(lx, ly, 6, 6, shade(color, 0.6))
    if (s && (!s.failCount || spin % 2 === 0 || st.calm)) g.r(lx + 1, ly + 1, 4, 4, color)
    if (s) g.r(lx + 1, ly + 1, 1, 1, shade(color, 1.5))
    if (s?.failCount && !st.calm) {
      g.ctx.fillStyle = 'rgba(208,70,72,0.22)'
      g.ctx.fillRect(spin < 2 ? lx - 14 : lx + 6, ly - 24, 14, 24)
    }

    // LCD — 큰 숫자는 아래 상태 문구와 같은 의미의 개수다 (실패 1건이면 1, 확인 불가 17건이면 17).
    // 단계에 머문 전체 PR 수를 그대로 쓰면 '13 실패'처럼 실패 수로 오해된다.
    const n = !s ? 0
      : k === 'dev' ? s.runCount
      : s.failCount > 0 ? s.failCount
      : s.unknownCount > 0 ? s.unknownCount
      : s.runCount > 0 ? s.runCount
      : s.count
    g.text(s ? String(n) : '-', mx + 8, my + 16, color, F11B)
    // 상태 모양 아이콘 (LCD 오른쪽 위): 실패 ✕ / 확인 불가 ? / 오프라인 ⊘ / 병합·검증 대기 ‖
    const icon: StatusIconKind | null = !s ? 'offline' : s.failCount ? 'fail' : s.unknownCount ? 'unknown'
      : (k === 'verify' || k === 'merge') && s.count ? 'wait' : null
    // 대기 아이콘(‖)이 뜬 기계는 글자도 '대기'로 맞춘다 (실패·확인 불가가 먼저)
    const sub = lcdText(!s ? '' : s.failCount ? '실패' : s.unknownCount ? '확인?' : s.runCount && k !== 'dev' ? '가동' : busy && icon !== 'wait' ? '작업' : '대기')
    g.text(sub, mx + 8, my + 27, shade(color, 0.85), F9)
    if (icon) blit(g.ctx, statusIcon(icon), mx + 25, my + 17)

    // CI 기계는 검사 광선을 벨트로 쏜다
    if (k === 'ci' && (s?.runCount ?? 0) > 0) {
      const bx = colX(i) + 6 + ((st.t * 0.6) % 44)
      g.ctx.fillStyle = 'rgba(41,173,255,0.22)'
      g.ctx.fillRect(Math.round(bx), BOX_Y - 4, 3, 16)
      g.r(bx, BELT_Y + 1, 3, 1, PAL.blue)
    }
  })
}

export function drawScreens(g: Brush, st: FactoryState) {
  STAGE_KEYS.forEach((k, i) => {
    const s = stats(st, k)
    const busy = busyOf(st, k)
    const w = st.workers[i]!
    const sx = colX(i) + 18
    const sy = DESK_Y - 7
    if (w.pose === 'sleep' && !busy) { g.r(sx, sy, 10, 6, '#0b0f1a'); return }
    switch (k) {
      case 'dev': {
        const off = busy ? Math.floor(st.t / 10) : 0
        for (let row = 0; row < 3; row++) {
          const seed = (row + off) * 7
          g.r(sx + 1 + (seed % 3), sy + 1 + row * 2, 3 + (seed % 6), 1, [PAL.green, PAL.blue, PAL.yellow, '#d77bba'][seed % 4]!)
        }
        break
      }
      case 'ci': {
        const fail = (s?.failCount ?? 0) > 0
        g.r(sx + 1, sy + 1, 8, 2, '#1c2740')
        g.r(sx + 1, sy + 1, Math.round(busy ? (st.t * 0.15) % 9 : 8), 2, fail ? PAL.red : PAL.blue)
        for (let d = 0; d < 4; d++) g.r(sx + 1 + d * 2, sy + 4, 1, 1, fail && d === 2 ? PAL.red : PAL.green)
        break
      }
      case 'merge': // 가지가 본선에 합쳐지는 그림
        g.r(sx + 1, sy + 4, 8, 1, PAL.steelLight)
        g.r(sx + 2, sy + 1, 3, 1, '#b48ae8')
        g.r(sx + 5, sy + 2, 1, 2, '#b48ae8')
        if (busy) g.r(sx + 1 + (Math.floor(st.t / 10) % 8), sy + 4, 1, 1, PAL.yellow)
        break
      case 'staging':
        g.r(sx + 1, sy + 2, 8, 2, '#1c2740')
        if (busy) g.r(sx + 1 + (Math.floor(st.t / 8) % 8), sy + 2, 1, 2, PAL.yellow)
        g.r(sx + 1, sy + 1, 2, 1, PAL.green)
        break
      case 'verify':
        g.r(sx + 2, sy + 1, 6, 5, PAL.paper)
        g.r(sx + 3, sy + 2, 4, 1, PAL.gray)
        g.r(sx + 3, sy + 4, 2, 1, busy && Math.floor(st.t / 20) % 2 ? PAL.yellow : PAL.green)
        break
      case 'production':
        g.r(sx + 1, sy + 2, 8, 3, '#1c2740')
        g.r(sx + 2 + (Math.floor(st.t / 12) % 5), sy + 3, 2, 1, PAL.green)
        break
    }
  })
  // staging 서버 랙 LED
  const rx = colX(stageIndex('staging')) + 40
  for (let k = 0; k < 5; k++) {
    const on = busyOf(st, 'staging') ? (Math.floor(st.t / (5 + k)) + k) % 3 !== 0 : k === 0
    g.r(rx + 3, 244 + k * 5, 2, 1, on ? (k % 2 ? PAL.green : PAL.blue) : '#2a2f40')
    g.r(rx + 6, 244 + k * 5, 1, 1, on && Math.floor(st.t / 7) % 2 ? PAL.yellow : '#2a2f40')
  }
  // 관제실 벽 현황판: 서명 검사 통과·거부 수
  const sec = st.data?.security
  g.text(tr('서명 통과'), 17, 16, DIM, F9)
  g.text(boardCount(sec?.accepted ?? 0), 88, 16, PAL.green, F9, 'right')
  g.text(tr('위조 거부'), 17, 26, DIM, F9)
  g.text(boardCount(sec?.rejected ?? 0), 88, 26, (sec?.rejected ?? 0) > 0 ? PAL.red : DIM, F9, 'right')
  // 콘솔 화면 3개: 통과 체크 / 거부 경보 / 신호 파형
  const cy = 43
  const ok = st.towerFlash > 0 && Math.floor(st.t / 6) % 2 === 0
  const okC = ok ? PAL.green : '#1f5a37'
  for (const [x, y] of [[23, 48], [24, 49], [25, 50], [26, 49], [27, 48], [28, 47], [29, 46], [30, 45]] as const) g.r(x, y, 1, 1, okC)
  const bad = st.alarm > 0 && Math.floor(st.t / 6) % 2 === 0
  const badC = bad ? PAL.red : '#5a2430'
  for (let k = 0; k < 6; k++) { g.r(45 + k, cy + 2 + k, 1, 1, badC); g.r(50 - k, cy + 2 + k, 1, 1, badC) }
  for (let x = 0; x < 14; x++) {
    const v = st.towerFlash > 0 ? Math.round(Math.sin((x + st.t * 0.5) * 0.9) * 3)
      : st.alarm > 0 ? ((x + Math.floor(st.t / 3)) % 4 < 2 ? -3 : 3)
      : Math.round(Math.sin((x + st.t * 0.1) * 0.6))
    g.r(61 + x, cy + 5 + v, 1, 1, st.alarm > 0 ? PAL.red : st.towerFlash > 0 ? PAL.green : PAL.blue)
  }
}

export function drawBelt(g: Brush, st: FactoryState) {
  g.r(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 10, '#4a4440')
  g.r(BELT_X0, BELT_Y, BELT_X1 - BELT_X0, 1, '#6b625a')
  const off = st.calm ? 0 : Math.floor(st.t * 0.45) % 6
  for (let x = BELT_X0 + off; x < BELT_X1; x += 6) g.r(x, BELT_Y + 1, 1, 9, '#3a3532')
  g.r(BELT_X0, BELT_Y + 10, BELT_X1 - BELT_X0, 6, '#2c2826')
  for (let x = BELT_X0 + 3; x < BELT_X1; x += 10) {
    g.r(x, BELT_Y + 11, 4, 4, '#55504c')
    g.r(x + 1, BELT_Y + 12, 1, 1, st.calm || Math.floor(st.t / 6) % 2 ? '#8a8078' : '#55504c')
  }
  // 레일 구역 띠: 각 스테이션 앞 벨트 구간을 간판과 같은 색으로 가늘게 표시 (사이의 틈이 구역 경계)
  STAGE_KEYS.forEach((_, i) => g.r(colX(i) + 2, BELT_Y + 10, 54, 1, shade(ACCENT[i]!, 0.7)))
  g.r(BELT_X0, BELT_Y + 16, BELT_X1 - BELT_X0, 1, FRAME)
  for (let x = BELT_X0 + 8; x < BELT_X1; x += 40) g.r(x, BELT_Y + 17, 3, 6, '#3a3544')
  // 기계 배출구 → 벨트
  STAGE_KEYS.forEach((_, i) => {
    g.r(colX(i) + 22, MACHINE_Y + 58, 12, BELT_Y - MACHINE_Y - 58, PAL.steelDark)
    g.r(colX(i) + 23, MACHINE_Y + 58, 10, BELT_Y - MACHINE_Y - 58, '#3a4360')
  })
}

export function drawBoxes(g: Brush, st: FactoryState) {
  for (const b of st.boxes.values()) {
    const bob = b.status === 'run' && !st.calm ? Math.round(Math.sin((st.t + b.x) * 0.15)) : 0
    blit(g.ctx, prBox(b.status), b.x, b.y + bob)
    if (b.row.automated) g.r(b.x + 9, b.y + 2, 2, 2, PAL.blue)
  }
  // #번호표: 상자 위에 매달린 꼬리표. 색이 곧 상태 (실패는 깜빡임). 이웃과 겹치지 않게 두 줄로 엇갈린다
  for (const b of st.boxes.values()) {
    const [bg, fg] = TAG_COLOR[b.status] ?? TAG_COLOR.pass!
    const blink = b.status === 'fail' && !st.calm && Math.floor(st.t / 15) % 2 === 1
    const tag = microTag(`#${b.row.number}`, blink ? '#7a2a2e' : bg, blink ? '#ffd0d0' : fg)
    const cx = Math.round(b.x) + 6
    const top = Math.round(b.y) - (b.slot % 2 ? 19 : 11)
    if (b.slot % 2) g.r(cx, top + 9, 1, Math.round(b.y) - top - 9, FRAME)
    blit(g.ctx, tag, cx - Math.floor(tag.w / 2), top)
  }
  if (!st.data) return
  for (const s of st.data.factory.stages) {
    const hidden = s.count - SLOTS
    if (hidden > 0) {
      const more = microTag(`+${hidden}`, '#1f2740', INK)
      blit(g.ctx, more, colX(stageIndex(s.key)) + 58 - more.w, BELT_Y + 12)
    }
  }
}

export function drawTruck(g: Brush, st: FactoryState) {
  g.ctx.save()
  g.ctx.beginPath()
  g.ctx.rect(DOCK_X + 12, 16, 66, H - 16)
  g.ctx.clip()
  const ty = Math.round(st.truckState.y)
  g.ctx.fillStyle = 'rgba(20,17,31,0.35)'
  g.ctx.fillRect(TRUCK_X + 3, ty + 6, 44, 78)
  blit(g.ctx, truck(), TRUCK_X, ty)
  g.text(tr('출하'), TRUCK_X + 23, ty + 36, '#6e5418', F11B, 'center')
  for (let i = 0; i < Math.min(st.truckState.load, 6); i++) blit(g.ctx, prBox('pass'), TRUCK_X + 6 + (i % 3) * 12, ty + 56 - Math.floor(i / 3) * 10)
  g.ctx.restore()
}
