// 도트 스프라이트 도구: 작은 오프스크린 캔버스에 그린 뒤 1px 외곽선을 자동으로 두른다.
// 모든 스프라이트는 한 번만 만들고 캐시한다.

export const OUTLINE = '#1b1424'

export interface Sprite {
  c: HTMLCanvasElement
  /** 외곽선 여백(1px)을 포함한 크기 */
  w: number
  h: number
}

export class Painter {
  constructor(readonly ctx: CanvasRenderingContext2D) {}
  rect(x: number, y: number, w: number, h: number, color: string) {
    if (w <= 0 || h <= 0) return
    this.ctx.fillStyle = color
    this.ctx.fillRect(Math.round(x), Math.round(y), w, h)
  }
  px(x: number, y: number, color: string) {
    this.rect(x, y, 1, 1, color)
  }
  /** 가로줄 여러 개를 한 번에 — [y, x0, x1] */
  rows(color: string, rows: [number, number, number][]) {
    for (const [y, x0, x1] of rows) this.rect(x0, y, x1 - x0 + 1, 1, color)
  }
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** w×h 영역에 그리고 1px 외곽선을 두른 스프라이트 (실제 크기 w+2 × h+2, 그림은 (1,1)부터) */
export function sprite(w: number, h: number, draw: (p: Painter) => void, outline: string | null = OUTLINE): Sprite {
  const c = makeCanvas(w + 2, h + 2)
  const ctx = c.getContext('2d')!
  ctx.translate(1, 1)
  draw(new Painter(ctx))
  if (outline) addOutline(c, outline)
  return { c, w: w + 2, h: h + 2 }
}

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function addOutline(c: HTMLCanvasElement, color: string) {
  const ctx = c.getContext('2d')!
  const W = c.width
  const H = c.height
  const img = ctx.getImageData(0, 0, W, H)
  const d = img.data
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3]! > 8
  const marks: number[] = []
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (solid(x, y)) continue
      if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) marks.push((y * W + x) * 4)
    }
  }
  const [r, g, b] = hexRgb(color)
  for (const i of marks) {
    d[i] = r
    d[i + 1] = g
    d[i + 2] = b
    d[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
}

const cache = new Map<string, Sprite>()
export function cached(key: string, make: () => Sprite): Sprite {
  let s = cache.get(key)
  if (!s) {
    s = make()
    cache.set(key, s)
  }
  return s
}

/** f < 1 이면 어둡게, f > 1 이면 밝게 (흰색 쪽으로 섞음) */
export function shade(hex: string, f: number): string {
  const [r, g, b] = hexRgb(hex)
  const mix = (v: number) => (f <= 1 ? v * f : v + (255 - v) * (f - 1))
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(mix(v)))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

/** 결정적 난수 (배경 무늬가 새로고침해도 같게) */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 스프라이트를 (x, y) 왼쪽 위 기준으로 그린다. flip이면 좌우 반전 */
export function blit(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number, flip = false) {
  const rx = Math.round(x)
  const ry = Math.round(y)
  if (!flip) {
    ctx.drawImage(s.c, rx, ry)
    return
  }
  ctx.save()
  ctx.translate(rx + s.w, ry)
  ctx.scale(-1, 1)
  ctx.drawImage(s.c, 0, 0)
  ctx.restore()
}

/**
 * 도트 글자: 오프스크린에 그린 뒤 알파를 0/255로 잘라 안티앨리어싱 번짐을 없앤다.
 * 픽셀 폰트(Galmuri)를 제 크기로 쓰면 도트가 그대로 살아난다. 글자·글꼴·색 조합마다 캐시한다.
 */
export function textSprite(text: string, font: string, color: string, outline: string | null = null): Sprite {
  return cached(`txt:${font}:${color}:${outline}:${text}`, () => {
    const probe = makeCanvas(1, 1).getContext('2d')!
    probe.font = font
    const m = probe.measureText(text)
    const size = Number(/(\d+)px/.exec(font)?.[1] ?? 10)
    const w = Math.max(1, Math.ceil(m.width)) + 2
    const h = size + 4
    const c = makeCanvas(w, h)
    const g = c.getContext('2d')!
    g.font = font
    g.textBaseline = 'top'
    g.fillStyle = color
    g.fillText(text, 1, 1)
    const img = g.getImageData(0, 0, w, h)
    const d = img.data
    const [r, gg, b] = hexRgb(color)
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3]! >= 110) { d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255 } else d[i + 3] = 0
    }
    g.putImageData(img, 0, 0)
    if (outline) addOutline(c, outline)
    return { c, w, h }
  })
}

/** 도트 글자를 정렬해서 그린다 (y = 글자 윗선) */
export function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, align: 'left' | 'center' | 'right' = 'left', outline: string | null = null) {
  const s = textSprite(text, font, color, outline)
  const dx = align === 'center' ? Math.round(x - s.w / 2) : align === 'right' ? Math.round(x - s.w) : Math.round(x)
  ctx.drawImage(s.c, dx, Math.round(y) - 1)
}

// 3×5 초소형 숫자 글꼴 — 상자 번호표처럼 자리가 좁은 곳에 쓴다 (숫자 폭 3px, '#'은 'H'와 헷갈리지 않게 5px, 간격 1px)
const MICRO: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'], '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'], '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'], '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'], '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'], '9': ['111', '101', '111', '001', '111'],
  '#': ['01010', '11111', '01010', '11111', '01010'], '+': ['000', '010', '111', '010', '000'],
}

/** 번호표: 배경색 칸 안에 초소형 글자, 바깥 1px 외곽선 (크기 = 글자폭+4 × 9) */
export function microTag(text: string, bg: string, fg: string): Sprite {
  return cached(`tag:${text}:${bg}:${fg}`, () => {
    const glyphs = [...text].filter((ch) => MICRO[ch])
    const tw = Math.max(1, glyphs.reduce((w, ch) => w + MICRO[ch]![0]!.length + 1, 0) - 1)
    return sprite(tw + 2, 7, (p) => {
      p.rect(0, 0, tw + 2, 7, bg)
      p.rect(0, 6, tw + 2, 1, shade(bg, 0.8))
      let gx = 1
      for (const ch of glyphs) {
        const rows = MICRO[ch]!
        rows.forEach((row, y) => [...row].forEach((bit, x) => { if (bit === '1') p.px(gx + x, 1 + y, fg) }))
        gx += rows[0]!.length + 1
      }
    })
  })
}
