// 공장 소품 스프라이트 (3/4 탑다운 시점). 움직이는 부분(화면·LED·경광등)은 장면에서 따로 덧그린다.
import type { CellStatus } from '../../shared/types'
import { cached, Painter, shade, sprite, type Sprite } from './sprite'

export const PAL = {
  wood: '#9c6b43',
  woodLight: '#b98256',
  woodDark: '#6e4a2f',
  steel: '#8b9bb4',
  steelLight: '#b4c2d6',
  steelDark: '#5a6988',
  navy: '#29366f',
  navyDark: '#1f2852',
  screen: '#0d1424',
  green: '#38b764',
  red: '#d04648',
  blue: '#29adff',
  yellow: '#ffcd75',
  gray: '#8b8f99',
  leaf: '#3f8f4a',
  leafLight: '#62b45e',
  pot: '#a5553a',
  paper: '#f0ece0',
  cardboard: '#c08a52',
  cardboardDark: '#8c5f32',
  tape: '#e6c77d',
}

/** 스테이션 기계: 윗면(밝음) + 앞면 + 바닥 받침. 앞면의 LCD 자리는 (외곽선 포함) (6,15)부터 28×22 */
export function machine(accent: string, variant: number): Sprite {
  return cached(`machine:${accent}:${variant}`, () => sprite(48, 56, (p) => {
    const body = PAL.navy
    // 윗면 (맨 위 2줄은 비워 두고 스테이션별 지붕 장치만 솟게 해서 윤곽으로도 구분되게 한다)
    p.rect(0, 2, 48, 10, shade(body, 1.25))
    p.rect(0, 11, 48, 1, shade(body, 1.1))
    p.rect(3, 3, 14, 5, shade(body, 0.9)) // 점검 해치
    p.rect(4, 4, 12, 3, shade(body, 1.05))
    p.rect(36, 2, 8, 8, PAL.steelDark) // 경광등 받침
    p.rect(37, 3, 6, 6, PAL.steel)
    machineCrown(p, variant)
    // 앞면
    p.rect(0, 12, 48, 40, body)
    p.rect(0, 12, 48, 2, accent)
    p.rect(46, 14, 2, 38, shade(body, 0.75))
    // LCD 베젤
    p.rect(3, 13, 30, 24, PAL.steelDark)
    p.rect(4, 14, 28, 22, PAL.screen)
    p.rect(4, 14, 28, 1, '#1c2740')
    // 통풍구
    for (let i = 0; i < 4; i++) p.rect(36, 16 + i * 3, 8, 1, shade(body, 0.6))
    // 스테이션별 장식
    if (variant === 0) { p.rect(37, 30, 6, 6, PAL.steelDark); p.rect(38, 31, 4, 4, PAL.yellow) } // 조립 프레스 버튼
    if (variant === 1) for (let i = 0; i < 3; i++) p.rect(36 + i * 3, 31, 2, 4, [PAL.green, PAL.yellow, PAL.red][i]!)
    if (variant === 2) { p.rect(36, 29, 9, 8, PAL.steelDark); for (let i = 0; i < 3; i++) p.rect(37, 30 + i * 2, 7, 1, PAL.steel) }
    if (variant === 3) { p.rect(37, 29, 7, 8, PAL.paper); p.rect(38, 31, 5, 1, PAL.gray); p.rect(38, 33, 4, 1, PAL.gray) }
    if (variant === 4) { p.rect(36, 30, 9, 6, PAL.cardboard); p.rect(40, 30, 1, 6, PAL.tape) }
    if (variant === 5) { p.rect(38, 29, 1, 8, PAL.steelLight); p.rect(42, 29, 1, 3, '#b48ae8'); p.rect(39, 32, 3, 1, '#b48ae8') } // 가지가 본선에 합쳐지는 표시
    // 경고 줄무늬 받침
    for (let x = 0; x < 48; x += 4) p.rect(x, 52, 2, 4, PAL.yellow)
    for (let x = 2; x < 48; x += 4) p.rect(x, 52, 2, 4, '#2a2433')
    // 배출구
    p.rect(17, 41, 14, 11, PAL.steelDark)
    p.rect(19, 43, 10, 9, '#141a2a')
  }))
}

/** 지붕 장치 (윗면 x 19~35 빈자리. 드론이 내려앉는 Staging·운영은 x 24~35): 개발=프레스 램, CI=검사 렌즈, Staging=톱니, 검증=도장, 운영=바코드 라벨, main 병합=합류관 */
function machineCrown(p: Painter, variant: number) {
  switch (variant) {
    case 0: // 프레스: 가로대 + 피스톤
      p.rect(20, 0, 13, 3, PAL.steelDark)
      p.rect(21, 0, 11, 1, PAL.steel)
      p.rect(24, 3, 5, 7, PAL.steel)
      p.rect(24, 3, 1, 7, PAL.steelLight)
      p.rect(23, 9, 7, 2, PAL.steelDark)
      break
    case 1: // 검사 렌즈 (둥근 돔)
      p.rect(22, 0, 9, 1, PAL.steelDark)
      p.rect(21, 1, 11, 8, PAL.steelDark)
      p.rect(22, 2, 9, 6, '#a6d6f0')
      p.rect(23, 1, 7, 1, '#a6d6f0')
      p.px(23, 3, '#ffffff')
      p.rect(22, 9, 9, 1, shade(PAL.steelDark, 0.8))
      break
    case 2: { // 톱니바퀴 (x 24~34: 대기 드론(x 8~23)과 경광등 받침(x 36~) 사이로 옮김)
      const c = '#ef7d57'
      p.rect(28, 0, 3, 11, c)
      p.rect(24, 4, 11, 3, c)
      p.rect(25, 1, 9, 9, c)
      p.rect(27, 3, 5, 5, shade(c, 0.7))
      p.rect(28, 4, 3, 3, PAL.steelDark)
      break
    }
    case 3: // 도장: 손잡이 + 붉은 인면
      p.rect(25, 0, 3, 3, PAL.woodDark)
      p.px(25, 0, PAL.woodLight)
      p.rect(26, 3, 1, 3, PAL.woodDark)
      p.rect(21, 6, 11, 3, '#b13e53')
      p.rect(21, 9, 11, 1, shade('#b13e53', 0.7))
      break
    case 4: // 출하 바코드 라벨 + 안테나 (x 24~35: 대기 드론과 경광등 받침 사이로 옮김)
      p.rect(34, 0, 1, 4, PAL.steelLight)
      p.rect(24, 3, 12, 7, PAL.paper)
      for (const x of [25, 27, 28, 30, 32, 33]) p.rect(x, 4, 1, 5, '#2a2433')
      break
    case 5: // 합류관: 두 갈래가 하나로
      p.rect(21, 0, 3, 5, '#b48ae8')
      p.rect(29, 0, 3, 5, '#b48ae8')
      p.rect(21, 4, 11, 3, '#b48ae8')
      p.rect(25, 6, 3, 5, '#b48ae8')
      p.rect(21, 0, 1, 5, '#d6bcf5')
      p.rect(29, 0, 1, 5, '#d6bcf5')
      break
  }
}

/** 상태 아이콘 5×5 — 실패 ✕, 검증 대기 ‖, 확인 불가 ?, 관측 끊김 ⊘ (모양과 색을 함께 바꾼다) */
export type StatusIconKind = 'fail' | 'wait' | 'unknown' | 'offline'
const ICON: Record<StatusIconKind, [string, string[]]> = {
  fail: [PAL.red, ['10001', '01010', '00100', '01010', '10001']],
  wait: [PAL.yellow, ['11011', '11011', '11011', '11011', '11011']],
  unknown: ['#c3c7d0', ['01110', '00010', '00100', '00000', '00100']],
  offline: ['#6b7184', ['11111', '10011', '10101', '11001', '11111']],
}
export function statusIcon(kind: StatusIconKind): Sprite {
  return cached(`icon:${kind}`, () => sprite(5, 5, (p) => {
    const [color, rows] = ICON[kind]
    rows.forEach((row, y) => [...row].forEach((bit, x) => { if (bit === '1') p.px(x, y, color) }))
  }, null))
}

export function desk(w = 40): Sprite {
  return cached(`desk:${w}`, () => sprite(w, 20, (p) => {
    p.rect(0, 0, w, 7, PAL.woodLight)
    p.rect(0, 6, w, 1, shade(PAL.woodLight, 0.9))
    for (let x = 6; x < w; x += 9) p.rect(x, 1, 1, 5, shade(PAL.woodLight, 0.92)) // 나뭇결
    p.rect(0, 7, w, 9, PAL.wood)
    p.rect(2, 9, 10, 5, PAL.woodDark)
    p.rect(6, 11, 2, 1, PAL.yellow) // 서랍 손잡이
    p.rect(0, 16, 3, 4, PAL.woodDark)
    p.rect(w - 3, 16, 3, 4, PAL.woodDark)
  }))
}

/** 모니터: 화면 자리는 (2,1)부터 10×6 */
export function monitor(): Sprite {
  return cached('monitor', () => sprite(14, 11, (p) => {
    p.rect(0, 0, 14, 8, '#cfd6e2')
    p.rect(1, 0, 12, 8, '#dfe5ee')
    p.rect(2, 1, 10, 6, PAL.screen)
    p.rect(0, 7, 14, 1, '#aab3c2')
    p.rect(5, 8, 4, 2, '#aab3c2')
    p.rect(3, 10, 8, 1, '#8f98a8')
  }))
}

export function keyboard(): Sprite {
  return cached('keyboard', () => sprite(12, 3, (p) => {
    p.rect(0, 0, 12, 3, '#cfd6e2')
    for (let x = 1; x < 11; x += 2) p.px(x, 1, '#8f98a8')
  }))
}

/** 뒤에서 본 의자 등받이 (앉은 사람 앞에 그린다) */
export function chairBack(color: string): Sprite {
  return cached(`chair:${color}`, () => sprite(12, 9, (p) => {
    p.rect(0, 0, 12, 6, color)
    p.rect(1, 1, 10, 1, shade(color, 1.25))
    p.rect(0, 5, 12, 1, shade(color, 0.75))
    p.rect(5, 6, 2, 3, '#3a3a48')
  }))
}

/** 서버 랙: LED 자리는 각 칸 (3, 3+5k) */
export function serverRack(): Sprite {
  return cached('rack', () => sprite(16, 30, (p) => {
    p.rect(0, 0, 16, 4, '#4a5068')
    p.rect(0, 4, 16, 26, '#2c3044')
    for (let k = 0; k < 5; k++) {
      p.rect(2, 6 + k * 5, 12, 4, '#1a1d2b')
      p.rect(8, 7 + k * 5, 5, 1, '#3c4258')
    }
    p.rect(15, 4, 1, 26, '#22263a')
  }))
}

export function plant(tall = false): Sprite {
  return cached(`plant:${tall}`, () => sprite(14, tall ? 24 : 16, (p) => {
    const h = tall ? 24 : 16
    const potY = h - 6
    const leaves: [number, number, number, number][] = tall
      ? [[6, 0, 2, 10], [2, 3, 3, 8], [9, 2, 3, 8], [0, 8, 4, 5], [10, 7, 4, 6], [4, 6, 6, 10]]
      : [[5, 0, 4, 6], [1, 3, 4, 5], [9, 3, 4, 5], [3, 5, 8, 6]]
    for (const [x, y, w, hh] of leaves) p.rect(x, y, w, hh, PAL.leaf)
    for (const [x, y] of tall ? [[7, 1], [3, 5], [10, 4], [5, 9]] : [[6, 1], [2, 4], [10, 4]]) p.rect(x, y, 1, 3, PAL.leafLight)
    p.rect(2, potY, 10, 6, PAL.pot)
    p.rect(1, potY, 12, 2, shade(PAL.pot, 1.2))
    p.rect(10, potY + 2, 2, 4, shade(PAL.pot, 0.8))
  }))
}

/** 벽 선반: 부품 상자가 놓여 있다 */
export function shelf(seed: number): Sprite {
  return cached(`shelf:${seed}`, () => sprite(30, 16, (p) => {
    const colors = [PAL.cardboard, PAL.blue, PAL.red, PAL.yellow, PAL.green, PAL.steel]
    for (let row = 0; row < 2; row++) {
      let x = 1
      let i = seed + row * 3
      while (x < 28) {
        const w = 3 + ((i * 7) % 4)
        const h = 4 + ((i * 3) % 3)
        p.rect(x, row * 8 + 7 - h, Math.min(w, 29 - x), h, colors[i % colors.length]!)
        p.rect(x, row * 8 + 7 - h, 1, h, shade(colors[i % colors.length]!, 1.2))
        x += w + 1
        i++
      }
      p.rect(0, row * 8 + 7, 30, 1, PAL.woodDark)
    }
  }))
}

export function clock(): Sprite {
  return cached('clock', () => sprite(11, 11, (p) => {
    p.rect(2, 0, 7, 11, '#f4f4f4')
    p.rect(0, 2, 11, 7, '#f4f4f4')
    p.rect(1, 1, 9, 9, '#f4f4f4')
    p.rect(5, 2, 1, 4, '#2b2233')
    p.rect(5, 5, 3, 1, '#2b2233')
    p.px(5, 0, PAL.red)
  }))
}

/** 안전 포스터 — 안전모 그림 (글자는 장면에서 덧그린다) */
export function poster(): Sprite {
  return cached('poster', () => sprite(20, 24, (p) => {
    p.rect(0, 0, 20, 24, PAL.yellow)
    p.rect(1, 1, 18, 22, '#ffe2a0')
    p.rect(6, 4, 8, 3, '#f08a24')
    p.rect(5, 7, 10, 2, '#f08a24')
    p.rect(4, 9, 12, 1, shade('#f08a24', 0.8))
    p.rect(1, 14, 18, 9, '#2a2433')
  }))
}

export function waterCooler(): Sprite {
  return cached('cooler', () => sprite(10, 22, (p) => {
    p.rect(1, 0, 8, 8, '#7fc8f0')
    p.rect(2, 1, 2, 5, '#bfe6fa')
    p.rect(0, 8, 10, 14, '#dfe5ee')
    p.rect(8, 8, 2, 14, '#b8c0cc')
    p.rect(3, 11, 2, 2, PAL.blue)
    p.rect(6, 11, 2, 2, PAL.red)
  }))
}

export function extinguisher(): Sprite {
  return cached('ext', () => sprite(6, 13, (p) => {
    p.rect(1, 2, 4, 11, PAL.red)
    p.rect(1, 2, 1, 11, shade(PAL.red, 1.3))
    p.rect(2, 0, 2, 2, '#2a2433')
    p.rect(4, 0, 2, 1, '#2a2433')
    p.rect(1, 6, 4, 2, PAL.paper)
  }))
}

export function barrel(color = '#3f6fb0'): Sprite {
  return cached(`barrel:${color}`, () => sprite(12, 15, (p) => {
    p.rect(0, 0, 12, 4, shade(color, 1.25))
    p.rect(2, 1, 8, 2, shade(color, 0.7))
    p.rect(0, 3, 12, 12, color)
    p.rect(0, 6, 12, 1, shade(color, 0.7))
    p.rect(0, 11, 12, 1, shade(color, 0.7))
    p.rect(9, 3, 2, 12, shade(color, 0.8))
    p.rect(1, 4, 1, 10, shade(color, 1.3))
  }))
}

export function pallet(): Sprite {
  return cached('pallet', () => sprite(24, 18, (p) => {
    p.rect(0, 13, 24, 5, PAL.woodDark)
    p.rect(0, 13, 24, 1, PAL.wood)
    for (const x of [1, 10, 19]) p.rect(x, 15, 4, 3, '#4d3420')
    for (const [x, y, w, h] of [[1, 3, 10, 10], [12, 5, 10, 8], [5, 0, 9, 4]] as const) {
      p.rect(x, y, w, h, PAL.cardboard)
      p.rect(x, y, w, 3, shade(PAL.cardboard, 1.15))
      p.rect(x + Math.floor(w / 2), y, 1, h, PAL.tape)
      p.rect(x + w - 1, y + 3, 1, h - 3, PAL.cardboardDark)
    }
  }))
}

/** 관제실 콘솔: 화면 자리 3개 (4+20k, 3)부터 16×10 */
export function consoleDesk(): Sprite {
  return cached('console', () => sprite(66, 28, (p) => {
    for (let k = 0; k < 3; k++) {
      p.rect(3 + k * 20, 1, 18, 13, '#cfd6e2')
      p.rect(4 + k * 20, 2, 16, 11, PAL.screen)
      p.rect(10 + k * 20, 14, 6, 2, '#aab3c2')
    }
    p.rect(0, 16, 66, 5, PAL.steelLight)
    p.rect(0, 20, 66, 1, PAL.steel)
    p.rect(0, 21, 66, 7, PAL.steelDark)
    for (let x = 6; x < 60; x += 4) p.rect(x, 17, 2, 2, x % 8 ? '#7e8aa3' : '#5f6b84')
  }))
}

/** 수신함 (드론이 봉투를 내려놓는 곳) */
export function inbox(): Sprite {
  return cached('inbox', () => sprite(18, 12, (p) => {
    p.rect(0, 0, 18, 4, PAL.steelLight)
    p.rect(2, 1, 14, 2, '#3a4360')
    p.rect(0, 4, 18, 8, PAL.steel)
    p.rect(0, 4, 18, 1, PAL.steelDark)
    p.rect(6, 7, 6, 2, PAL.steelDark)
  }))
}

/** 위에서 본 트럭 (앞 = 위쪽). 짐칸 지붕에 '출하' 글자는 장면에서 덧그린다 */
export function truck(): Sprite {
  return cached('truck', () => sprite(44, 78, (p) => {
    // 바퀴
    for (const y of [10, 54, 64]) {
      p.rect(0, y, 3, 9, '#1a1a22')
      p.rect(41, y, 3, 9, '#1a1a22')
    }
    // 운전석
    p.rect(4, 0, 36, 20, '#d0a23c')
    p.rect(6, 2, 32, 6, '#7fc8f0')
    p.rect(8, 3, 10, 2, '#bfe6fa')
    p.rect(4, 18, 36, 2, shade('#d0a23c', 0.75))
    // 짐칸
    p.rect(2, 21, 40, 57, '#e8e2d4')
    p.rect(2, 21, 40, 3, '#ffffff')
    p.rect(40, 21, 2, 57, '#c9c2b2')
    for (let y = 30; y < 76; y += 8) p.rect(3, y, 37, 1, '#d6cfbf')
    p.rect(2, 74, 40, 4, '#8a8478')
  }))
}

export function drone(frame: number, dim: boolean): Sprite {
  return cached(`drone:${frame}:${dim}`, () => sprite(16, 7, (p) => {
    const body = dim ? '#6b7488' : PAL.steelLight
    const prop = frame ? '#e6eaf2' : '#9aa3b5'
    p.rect(0, 0, frame ? 6 : 3, 1, prop)
    p.rect(frame ? 10 : 13, 0, frame ? 6 : 3, 1, prop)
    p.rect(2, 1, 1, 2, body)
    p.rect(13, 1, 1, 2, body)
    p.rect(3, 2, 10, 4, body)
    p.rect(3, 2, 10, 1, shade(body, 1.2))
    p.rect(6, 6, 4, 1, shade(body, 0.7))
  }))
}

export function envelope(forged: boolean): Sprite {
  return cached(`env:${forged}`, () => sprite(9, 6, (p) => {
    p.rect(0, 0, 9, 6, forged ? '#ead2d2' : '#f4f4f4')
    p.px(1, 1, '#c9c2b2'); p.px(2, 2, '#c9c2b2'); p.px(7, 1, '#c9c2b2'); p.px(6, 2, '#c9c2b2')
    p.rect(3, 2, 3, 3, forged ? PAL.red : PAL.green) // 봉인
  }))
}

/** PR 상자 (위에서 본 정육면체) */
export function prBox(status: CellStatus): Sprite {
  return cached(`box:${status}`, () => sprite(11, 10, (p) => {
    const base = status === 'fail' ? '#c24a4a' : status === 'unknown' ? '#8b8f99' : PAL.cardboard
    p.rect(0, 0, 11, 4, shade(base, 1.18))
    p.rect(0, 4, 11, 6, base)
    p.rect(10, 4, 1, 6, shade(base, 0.75))
    p.rect(5, 0, 1, 10, status === 'fail' ? '#ffb0a8' : PAL.tape)
    p.rect(0, 1, 11, 1, status === 'fail' ? '#ffb0a8' : shade(PAL.tape, 0.95))
    if (status === 'run') p.rect(1, 6, 3, 2, PAL.blue)
    // 앞면 왼쪽에 상태 모양을 찍는다: 실패 ✕ · 대기 ‖ · 확인 불가 ?
    if (status === 'fail') for (const [x, y] of [[1, 5], [3, 5], [2, 6], [1, 7], [3, 7]] as const) p.px(x, y, '#ffe0dc')
    if (status === 'wait') { p.rect(1, 5, 1, 3, '#3a2a08'); p.rect(3, 5, 1, 3, '#3a2a08') }
    if (status === 'unknown') {
      p.rect(1, 4, 3, 1, '#e6e8ee'); p.px(3, 5, '#e6e8ee'); p.px(2, 6, '#e6e8ee'); p.px(2, 8, '#e6e8ee')
    }
  }))
}

/** 도구: 망치·돋보기·렌치·도장·스캐너·갈래(병합) */
export function tool(kind: 'hammer' | 'magnifier' | 'wrench' | 'stamp' | 'scanner' | 'fork'): Sprite {
  return cached(`tool:${kind}`, () => sprite(7, 7, (p) => {
    switch (kind) {
      case 'hammer':
        p.rect(3, 2, 1, 5, PAL.woodDark)
        p.rect(1, 0, 5, 2, PAL.steel)
        p.px(1, 0, PAL.steelLight)
        break
      case 'magnifier':
        p.rect(1, 0, 4, 1, PAL.steel); p.rect(0, 1, 1, 3, PAL.steel); p.rect(5, 1, 1, 3, PAL.steel); p.rect(1, 4, 4, 1, PAL.steel)
        p.rect(1, 1, 4, 3, '#a6d6f0')
        p.px(2, 1, '#ffffff')
        p.rect(5, 5, 2, 2, PAL.woodDark)
        break
      case 'wrench':
        p.rect(0, 0, 3, 1, PAL.steel); p.rect(0, 1, 1, 1, PAL.steel); p.rect(2, 1, 1, 1, PAL.steel)
        p.rect(1, 2, 1, 5, PAL.steel)
        break
      case 'stamp':
        p.rect(2, 0, 3, 3, PAL.woodDark)
        p.rect(0, 3, 7, 2, '#b13e53')
        p.rect(0, 5, 7, 1, shade('#b13e53', 0.7))
        break
      case 'scanner':
        p.rect(0, 0, 6, 3, '#3a3a48')
        p.rect(4, 3, 2, 4, '#3a3a48')
        p.px(0, 1, PAL.red)
        break
      case 'fork':
        p.rect(1, 0, 1, 3, '#b48ae8'); p.rect(5, 0, 1, 3, '#b48ae8'); p.rect(1, 3, 5, 1, '#b48ae8')
        p.rect(3, 4, 1, 3, PAL.steel)
        break
    }
  }))
}

/** 승인/반려 도장 자국 */
export function stampMark(ok: boolean, text: string, textWidth: number): Sprite {
  return cached(`stampmark:${ok}:${text}`, () => {
    const w = textWidth + 8
    return sprite(w, 15, (p: Painter) => {
      const c = ok ? PAL.green : PAL.red
      p.rect(0, 0, w, 2, c); p.rect(0, 13, w, 2, c); p.rect(0, 0, 2, 15, c); p.rect(w - 2, 0, 2, 15, c)
      p.rect(2, 2, w - 4, 11, ok ? 'rgba(56,183,100,0.15)' : 'rgba(208,70,72,0.15)')
    }, null)
  })
}

/** 관제실 벽걸이 현황판 (글자는 장면에서 덧그린다) */
export function wallBoard(w: number, h: number): Sprite {
  return cached(`board:${w}:${h}`, () => sprite(w, h, (p) => {
    p.rect(0, 0, w, h, PAL.steelDark)
    p.rect(1, 1, w - 2, h - 2, PAL.screen)
    p.rect(1, 1, w - 2, 1, '#1c2740')
    p.rect(Math.floor(w / 2) - 3, h, 6, 1, PAL.steelDark)
  }))
}
