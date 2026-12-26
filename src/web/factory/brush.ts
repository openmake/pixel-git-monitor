// 장면 캔버스에 그리는 기본 도구
import { blit, drawText, type Sprite } from '../pixel/sprite'
import { F9 } from './layout'

export interface Brush {
  ctx: CanvasRenderingContext2D
  /** 색칠한 사각형 (좌표는 정수로 맞춘다) */
  r(x: number, y: number, w: number, h: number, c: string): void
  text(s: string, x: number, y: number, color: string, font?: string, align?: 'left' | 'center' | 'right', outline?: string | null): void
  /** 발 위치(x, y)에 사람을 그린다 */
  blitChar(s: Sprite, x: number, y: number, flip: boolean): void
  shadow(x: number, y: number, w?: number): void
}

export function createBrush(ctx: CanvasRenderingContext2D): Brush {
  return {
    ctx,
    r(x, y, w, h, c) {
      ctx.fillStyle = c
      ctx.fillRect(Math.round(x), Math.round(y), w, h)
    },
    text(s, x, y, color, font = F9, align = 'left', outline = null) { drawText(ctx, s, x, y, font, color, align, outline) },
    blitChar(s, x, y, flip) { blit(ctx, s, x - 9, y - 27, flip) },
    shadow(x, y, w = 10) {
      ctx.fillStyle = 'rgba(20,17,31,0.35)'
      ctx.fillRect(Math.round(x - w / 2), Math.round(y) - 1, w, 2)
    },
  }
}
