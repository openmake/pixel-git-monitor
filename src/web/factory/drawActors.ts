// 움직이는 것 그리기: 직원·경비원·말풍선·드론·도장
import { t as tr } from '../../shared/i18n'
import { character } from '../pixel/characters'
import { drone, envelope, PAL, stampMark, statusIcon, tool } from '../pixel/props'
import { blit } from '../pixel/sprite'
import type { Brush } from './brush'
import { BELT_Y, DIM, F11B, F9, FLOOR_Y, FRAME, LOOKS, TOOLS, W } from './layout'
import { ZZZ_SHOW, ZZZ_STEP, type Bubble, type Drone, type FactoryState, type Worker } from './state'

export function drawWorker(g: Brush, st: FactoryState, w: Worker) {
  const frame = w.pose === 'walk' ? Math.floor(w.anim / 8) : Math.floor(w.anim / (w.pose === 'type' ? 10 : 14))
  g.shadow(w.x, w.y)
  g.blitChar(character(w.look, w.dir, w.pose, frame), w.x, w.y, w.flip)
  if (w.pose === 'reach') blit(g.ctx, tool(TOOLS[w.stage]), w.x + 1, w.y - 31 + (st.calm ? 0 : frame % 2) * 2)
  if (w.pose === 'walk' && w.stage === 'production' && w.next === 'belt') blit(g.ctx, tool('scanner'), w.x + 4, w.y - 18)
}

/** 멈춰 있을 때의 상태 말풍선: 작업 중 …, 휴식 중 Zzz, 산책 다녀와서 ♪ (이벤트 말풍선이 있으면 그쪽이 먼저) */
export function idleBubble(st: FactoryState, w: Worker): Bubble | null {
  if (w.at === 'walk') return null
  const step = (period: number, n: number) => (st.calm ? n - 1 : Math.floor((st.t + w.anim) / period) % n)
  if (w.pose === 'sleep') {
    if (w.chat <= 0) return null
    const k = st.calm ? 2 : Math.min(2, Math.floor((ZZZ_SHOW - w.chat) / ZZZ_STEP))
    return { text: ['z', 'zZ', 'zZz'][k]!, color: '#5a6988', ttl: 1 }
  }
  if (w.hum > 0) return { text: ['♪', '♪♫'][step(30, 2)]!, color: '#7a3fb0', ttl: 1 }
  if (w.pose === 'reach') return { text: tr('열일 중'), color: '#b13e53', ttl: 1 }
  if (w.pose === 'type') return { text: ['.', '..', '...'][step(20, 3)]!, color: '#333c57', ttl: 1 }
  return null
}

export function drawGuard(g: Brush, st: FactoryState) {
  g.shadow(st.guard.x, st.guard.y)
  g.blitChar(character(LOOKS.guard, st.guard.dir, st.guard.pose, st.guard.pose === 'walk' ? Math.floor(st.guard.anim / 6) : 0), st.guard.x, st.guard.y, st.guard.flip)
  if (st.guard.alert > 0 && !st.guard.path.length) {
    // 방패를 든다 (서명 검증)
    const sx = Math.round(st.guard.x) + 6
    const sy = Math.round(st.guard.y) - 21
    g.r(sx, sy, 7, 10, FRAME)
    g.r(sx + 1, sy + 1, 5, 8, st.guard.bubble ? PAL.red : PAL.steelLight)
    g.r(sx + 3, sy + 2, 1, 6, st.guard.bubble ? '#ff9c9c' : '#ffffff')
    g.r(sx + 2, sy + 4, 3, 1, st.guard.bubble ? '#ff9c9c' : '#ffffff')
  }
}

/** 머리 옆에 붙는 작은 말풍선 — 위쪽의 모니터·벨트를 가리지 않는다. 꼬리는 머리 쪽.
 *  side = 말풍선이 머리의 어느 쪽에 뜨는지 (x는 그쪽 머리 가장자리) */
export function drawSideBubble(g: Brush, x: number, y: number, b: Bubble, side: 'right' | 'left' = 'right') {
  g.ctx.font = F9
  const w = Math.max(13, Math.ceil(g.ctx.measureText(b.text).width) + 6)
  const h = 13
  const bx = side === 'right' ? Math.round(Math.min(x + 3, W - w - 2)) : Math.round(Math.max(x - 3 - w, 2))
  const by = Math.round(y)
  g.r(bx + 1, by, w - 2, h, FRAME)
  g.r(bx, by + 1, w, h - 2, FRAME)
  g.r(bx + 1, by + 1, w - 2, h - 2, '#ffffff')
  if (side === 'right') {
    g.r(bx - 2, by + 6, 2, 1, FRAME)
    g.r(bx - 1, by + 5, 1, 1, FRAME)
    g.r(bx, by + 5, 1, 2, '#ffffff')
  } else {
    g.r(bx + w, by + 6, 2, 1, FRAME)
    g.r(bx + w, by + 5, 1, 1, FRAME)
    g.r(bx + w - 1, by + 5, 1, 2, '#ffffff')
  }
  g.text(b.text, bx + 2, by + 2, b.color, F9)
}

export function drawBubble(g: Brush, x: number, y: number, b: Bubble, minW = 0) {
  g.ctx.font = F9
  const w = Math.max(minW, Math.ceil(g.ctx.measureText(b.text).width) + 7)
  const h = 13
  const bx = Math.round(Math.min(Math.max(x - w / 2, 4), W - w - 4))
  const by = Math.round(y - h - 4)
  g.r(bx + 1, by, w - 2, h, FRAME)
  g.r(bx, by + 1, w, h - 2, FRAME)
  g.r(bx + 1, by + 1, w - 2, h - 2, '#ffffff')
  g.r(bx + 1, by + h - 3, w - 2, 1, '#e3e3ee')
  const tx = Math.round(Math.min(Math.max(x, bx + 3), bx + w - 5))
  g.r(tx, by + h, 3, 1, FRAME)
  g.r(tx + 1, by + h - 1, 1, 2, '#ffffff')
  g.r(tx + 1, by + h + 1, 1, 1, FRAME)
  g.text(b.text, bx + 4, by + 1, b.color, F9)
}

export function drawDrones(g: Brush, st: FactoryState) {
  const labeled = new Set<number>()
  // 스테이션 가운데 바닥에 붙는 라벨 — 끊김은 ⊘ 아이콘과 함께, GitHub 기록은 글자만.
  // 같은 스테이션의 드론이 여러 대면 라벨은 한 번만 그린다.
  const drawDroneLabel = (d: Drone, label: string, offline: boolean) => {
    const cx = d.home.x + 16 // = colX(i) + 28
    if (labeled.has(cx)) return
    labeled.add(cx)
    const ly = BELT_Y + 26 + 16 // 통로선(LANE_Y = BELT_Y + 26, '>>'는 ±2) 아래, 책상 위 도색선(DESK_Y - 14)보다 위
    g.ctx.font = F9
    const tw = Math.ceil(g.ctx.measureText(label).width)
    const iw = offline ? 8 : 0 // 끊김 아이콘(5px) + 간격(3px)
    const left = Math.round(cx - (iw + tw) / 2)
    g.ctx.fillStyle = 'rgba(20,17,31,0.78)'
    g.ctx.fillRect(left - 2, ly - 2, iw + tw + 4, 12)
    if (offline) blit(g.ctx, statusIcon('offline'), left, ly + 2)
    g.text(label, left + iw, ly, DIM, F9)
  }
  for (const d of st.drones) {
    const hover = d.flying || d.stale || st.calm ? 0 : Math.round(Math.sin(st.t * 0.08 + d.home.x) * 1.5)
    const x = Math.round(d.x)
    const y = Math.round(d.y) + hover
    if (y > FLOOR_Y - 10) g.shadow(x + 9, y + 28, 10)
    blit(g.ctx, drone(d.stale ? 0 : Math.floor(st.t / 2) % 2, d.stale), x, y)
    if (d.carrying) blit(g.ctx, envelope(false), x + 3, y + 8)
    if (d.stale && !d.flying) {
      // 관측 끊김: 표시등을 끄고 ⊘ 표시 (확인 불가 ?와 모양으로도 구분)
      g.r(x + 7, y + 4, 2, 1, '#2a2f40')
      // 글자는 드론 위(벽 간판과 겹침)가 아니라 해당 스테이션 가운데, '>>' 통로선 아래·책상 위 빈 바닥에 둔다
      drawDroneLabel(d, tr('관측 끊김'), true)
    } else if (!d.flying) {
      g.r(x + 7, y + 4, 2, 1, Math.floor(st.t / 12) % 2 ? PAL.green : PAL.blue)
      // GitHub 기록만 있는 환경은 정상이라 드론은 밝게 두고 근거만 라벨로 밝힌다
      if (d.github) drawDroneLabel(d, tr('GitHub 기록'), false)
    }
  }
}

export function drawStamps(g: Brush, st: FactoryState) {
  for (const s of st.stamps) {
    const label = tr(s.ok ? '승인' : '반려')
    g.ctx.font = F11B
    const sprite = stampMark(s.ok, label, Math.ceil(g.ctx.measureText(label).width))
    const pop = s.ttl > 168 ? 1 + (s.ttl - 168) / 6 : 1
    g.ctx.globalAlpha = Math.min(1, s.ttl / 40)
    const w = Math.round(sprite.w * pop)
    const h = Math.round(sprite.h * pop)
    g.ctx.drawImage(sprite.c, Math.round(s.x - w / 2), Math.round(s.y - h / 2), w, h)
    if (pop === 1) g.text(label, s.x, s.y - 7, s.ok ? PAL.green : PAL.red, F11B, 'center')
    g.ctx.globalAlpha = 1
  }
}
