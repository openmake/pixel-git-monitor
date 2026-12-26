// 픽셀 공장 장면 (3/4 탑다운): 서버 판정(MatrixResponse)을 받아 작업자·상자·드론이 움직이는 모습으로 그린다.
// 상태는 서버가 계산하고, 이 장면은 '어떻게 보일지'만 정한다. 캔버스는 원본 해상도(W×H)로 그리고 CSS로 확대한다.
// 캔버스 글자는 화면 언어로 (main.ts가 장면을 만들기 전에 언어를 정한다)
//
// factory/layout 배치·색  → state 상태  → update 데이터 반영  → simulate 움직임  → draw* 그리기, hit 마우스 판정
import { t as tr } from '../shared/i18n'
import type { MatrixResponse, MatrixRow } from '../shared/types'
import { renderBackground } from './factory/background'
import { createBrush, type Brush } from './factory/brush'
import { drawBubble, drawDrones, drawGuard, drawSideBubble, drawStamps, drawWorker, idleBubble } from './factory/drawActors'
import { drawBelt, drawBoxes, drawMachines, drawScreens, drawTruck } from './factory/drawLine'
import { hit, hitPerson, type PersonInfo } from './factory/hit'
import { CHAIR, F11B, H, INBOX, INK, seatOf, stageIndex, W } from './factory/layout'
import { step } from './factory/simulate'
import { createState, type FactoryState } from './factory/state'
import { update } from './factory/update'
import { chairBack, envelope } from './pixel/props'
import { blit } from './pixel/sprite'

export { H, stageCenterX, W } from './factory/layout'
export type { PersonInfo } from './factory/hit'

export interface Scene {
  update(data: MatrixResponse): void
  frame(): void
  hit(lx: number, ly: number): MatrixRow | null
  /** 사람(직원·경비원)을 가리키면 그 사람의 설명 */
  hitPerson(lx: number, ly: number): PersonInfo | null
}

export function createScene(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): Scene {
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  const brush = createBrush(ctx)
  const bg = renderBackground()
  const st = createState(opts.reducedMotion)

  return {
    update: (data) => update(st, data),
    frame() {
      // 움직임 줄이기: 절반 속도로 움직인다
      if (!st.calm || st.t % 2 === 0) step(st)
      else st.t++
      drawFrame(brush, st, bg)
    },
    hit: (lx, ly) => hit(st, lx, ly),
    hitPerson: (lx, ly) => hitPerson(st, lx, ly),
  }
}

function drawFrame(g: Brush, st: FactoryState, bg: HTMLCanvasElement) {
  g.ctx.drawImage(bg, 0, 0)
  drawMachines(g, st)
  if (st.towerFlash > 0) {
    g.ctx.fillStyle = `rgba(56,183,100,${(st.towerFlash / 50) * 0.35})`
    g.ctx.fillRect(INBOX.x - 3, INBOX.y - 3, 26, 18)
  }
  drawBelt(g, st)
  drawBoxes(g, st)
  drawTruck(g, st)
  drawScreens(g, st)

  // 깊이 정렬: 발 위치(y)가 작은 것부터. 앉은 사람 앞에는 의자 등받이를 그린다
  const items: { y: number; draw: () => void }[] = []
  for (const w of st.workers) {
    items.push({ y: w.y, draw: () => drawWorker(g, st, w) })
    if (w.at === 'seat') {
      const seat = seatOf(stageIndex(w.stage))
      items.push({ y: w.y + 0.5, draw: () => blit(g.ctx, chairBack(CHAIR[w.stage]), seat.x - 7, seat.y - 11) })
    }
  }
  items.push({ y: st.guard.y, draw: () => drawGuard(g, st) })
  for (const it of items.sort((a, b) => a.y - b.y)) it.draw()

  for (const p of st.particles) g.r(p.x, p.y, 1, 1, p.color)
  for (const e of st.forged) blit(g.ctx, envelope(true), e.x, e.y)
  drawDrones(g, st)
  drawStamps(g, st)
  for (const w of st.workers) {
    if (w.bubble) drawBubble(g, w.x, w.y - 28, w.bubble)
    else {
      const s = idleBubble(st, w)
      if (s) drawSideBubble(g, w.x + 7, w.y - 25, s)
    }
  }
  if (st.guard.bubble) drawBubble(g, st.guard.x + 6, st.guard.y - 28, st.guard.bubble)
  // 문 옆에 서서 지키는 중: 오른쪽은 벽·출입구라 말풍선을 왼쪽에 띄운다
  else if (st.guard.chat > 0) drawSideBubble(g, st.guard.x - 7, st.guard.y - 25, { text: tr('이상 무!'), color: '#264b8a', ttl: 1 }, 'left')
  for (const f of st.floaters) {
    g.ctx.globalAlpha = Math.min(1, f.ttl / 30)
    g.text(f.text, f.x, f.y, f.color, F11B, 'center')
    g.ctx.globalAlpha = 1
  }
  if (!st.data) g.text(tr('공장 가동 준비 중…'), W / 2, H / 2, INK, F11B, 'center')
}
