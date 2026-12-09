// 치비 작업자 캐릭터: 머리·몸·팔·다리 파츠를 겹쳐 그리고 외곽선을 자동으로 두른다.
// 16×26 도트 (머리 위 장식 여유 2줄 포함). 발끝 가운데가 기준점이다.
import { cached, Painter, shade, sprite, type Sprite } from './sprite'

export type HairStyle = 'short' | 'long' | 'bun' | 'spiky' | 'curly' | 'bald' | 'ponytail'
export type Dir = 'down' | 'up' | 'side'
/** stand·walk(0~3)·sit(앉음)·type(앉아서 타이핑 0~1)·reach(서서 손 뻗어 작업 0~1)·carry(머리 위로 들기)·sleep(앉아서 졸기) */
export type Pose = 'stand' | 'walk' | 'sit' | 'type' | 'reach' | 'carry' | 'sleep'

export interface Look {
  id: string
  skin: string
  hair: string
  style: HairStyle
  shirt: string
  pants: string
  shoes: string
  /** 안전모 색 */
  helmet?: string
  /** 경비 모자 색 */
  cap?: string
  /** 형광 안전조끼 */
  vest?: boolean
}

const EYE = '#2b2233'
const Y0 = 2
export const CHAR_W = 16
export const CHAR_H = 26
/** 스프라이트 캔버스(외곽선 포함)에서 발끝 가운데 좌표 */
export const FOOT_X = 9
export const FOOT_Y = CHAR_H

export function character(look: Look, dir: Dir, pose: Pose, frame = 0): Sprite {
  const f = pose === 'walk' ? frame % 4 : pose === 'type' || pose === 'reach' ? frame % 2 : 0
  return cached(`ch:${look.id}:${dir}:${pose}:${f}`, () =>
    sprite(CHAR_W, CHAR_H, (p) => {
      if (dir === 'side') drawSide(p, look, pose, f)
      else drawFrontBack(p, look, dir, pose, f)
    }))
}

// ---------------- 정면·뒷면 ----------------
function drawFrontBack(p: Painter, L: Look, dir: 'down' | 'up', pose: Pose, f: number) {
  const walk = pose === 'walk'
  const seated = pose === 'sit' || pose === 'type' || pose === 'sleep'
  // 걷는 중간 프레임에서 몸이 1칸 올라간다 / 앉으면 2칸 내려간다
  const oy = Y0 + (walk && f % 2 === 1 ? -1 : 0) + (seated ? 2 : 0) + (pose === 'sleep' ? 1 : 0)

  // 다리
  if (!seated) {
    const lUp = walk && f === 1 ? 1 : 0
    const rUp = walk && f === 3 ? 1 : 0
    p.rect(5, Y0 + 18, 3, 4 - lUp, L.pants)
    p.rect(8, Y0 + 18, 3, 4 - rUp, L.pants)
    p.rect(7, Y0 + 19, 1, 3, shade(L.pants, 0.7))
    p.rect(5, Y0 + 22 - lUp, 3, 2, L.shoes)
    p.rect(8, Y0 + 22 - rUp, 3, 2, L.shoes)
  }

  // 몸통
  p.rect(4, oy + 11, 8, 7, L.shirt)
  p.rect(11, oy + 11, 1, 7, shade(L.shirt, 0.78))
  p.rect(4, oy + 17, 8, 1, shade(L.pants, 0.85)) // 허리띠
  if (L.vest) {
    const v = '#f08a24'
    p.rect(4, oy + 11, 3, 6, v)
    p.rect(9, oy + 11, 3, 6, v)
    p.rect(4, oy + 14, 3, 1, '#e8e8e0')
    p.rect(9, oy + 14, 3, 1, '#e8e8e0')
    p.rect(11, oy + 11, 1, 6, shade(v, 0.8))
  }
  if (dir === 'down' && !L.vest) p.rect(7, oy + 11, 2, 1, shade(L.shirt, 0.7)) // 옷깃

  // 팔
  const sleeve = L.shirt
  if (pose === 'type' || pose === 'reach') {
    // 팔을 앞으로 — 손이 번갈아 움직인다
    const a = f === 0 ? 0 : 1
    p.rect(3, oy + 11, 1, 2, sleeve)
    p.rect(12, oy + 11, 1, 2, sleeve)
    p.rect(3 + 1, oy + 12 - a, 1, 2, L.skin)
    p.rect(11, oy + 12 - (1 - a), 1, 2, L.skin)
  } else if (pose === 'carry') {
    p.rect(3, oy + 5, 1, 7, sleeve)
    p.rect(12, oy + 5, 1, 7, sleeve)
    p.rect(3, oy + 4, 1, 1, L.skin)
    p.rect(12, oy + 4, 1, 1, L.skin)
  } else if (pose === 'sleep') {
    p.rect(3, oy + 12, 1, 4, sleeve)
    p.rect(12, oy + 12, 1, 4, sleeve)
  } else {
    const ls = walk && f === 1 ? 1 : walk && f === 3 ? -1 : 0
    p.rect(3, oy + 11 + ls, 1, 3, sleeve)
    p.rect(12, oy + 11 - ls, 1, 3, sleeve)
    p.rect(3, oy + 14 + ls, 1, 2, L.skin)
    p.rect(12, oy + 14 - ls, 1, 2, L.skin)
  }

  // 머리 (졸 때는 고개를 숙인다)
  const hy = oy + (pose === 'sleep' ? 2 : 0)
  if (dir === 'down') {
    p.rect(4, hy + 3, 8, 7, L.skin)
    p.rect(5, hy + 10, 6, 1, shade(L.skin, 0.82))
    p.rect(3, hy + 6, 1, 2, L.skin)
    p.rect(12, hy + 6, 1, 2, L.skin)
    if (pose === 'sleep') {
      p.rect(5, hy + 7, 2, 1, EYE)
      p.rect(9, hy + 7, 2, 1, EYE)
    } else {
      p.rect(6, hy + 6, 1, 2, EYE)
      p.rect(9, hy + 6, 1, 2, EYE)
      p.px(5, hy + 8, shade(L.skin, 0.9))
      p.px(10, hy + 8, shade(L.skin, 0.9))
    }
    hairFront(p, L, hy)
  } else {
    p.rect(4, hy + 3, 8, 7, L.style === 'bald' ? L.skin : L.hair)
    p.rect(6, hy + 10, 4, 1, shade(L.skin, 0.85)) // 목
    p.rect(3, hy + 6, 1, 2, L.skin)
    p.rect(12, hy + 6, 1, 2, L.skin)
    hairBack(p, L, hy)
  }
  headgear(p, L, hy, dir)
}

function hairFront(p: Painter, L: Look, y: number) {
  const h = L.hair
  const dark = shade(h, 0.75)
  switch (L.style) {
    case 'bald':
      p.px(6, y + 3, shade(L.skin, 1.25))
      return
    case 'short':
      p.rect(4, y + 1, 8, 1, h)
      p.rect(3, y + 2, 10, 2, h)
      p.rect(4, y + 4, 3, 1, h)
      p.rect(9, y + 4, 3, 1, h)
      p.rect(3, y + 4, 1, 2, dark)
      p.rect(12, y + 4, 1, 2, dark)
      break
    case 'spiky':
      p.rect(3, y + 2, 10, 2, h)
      for (const x of [3, 6, 9, 12]) p.px(x, y + 1, h)
      for (const x of [4, 8, 11]) p.px(x, y, h)
      p.rect(4, y + 4, 2, 1, h)
      p.rect(7, y + 4, 2, 1, h)
      p.rect(10, y + 4, 2, 1, h)
      break
    case 'curly':
      p.rect(2, y + 1, 12, 4, h)
      for (const x of [3, 6, 9, 12]) p.rect(x, y, 2, 1, h)
      p.rect(2, y + 5, 2, 5, h)
      p.rect(12, y + 5, 2, 5, h)
      for (const x of [3, 7, 11]) p.px(x, y + 2, dark)
      p.rect(5, y + 5, 2, 1, h)
      p.rect(9, y + 5, 2, 1, h)
      break
    case 'long':
    case 'ponytail':
    case 'bun':
      p.rect(4, y + 1, 8, 1, h)
      p.rect(3, y + 2, 10, 2, h)
      p.rect(4, y + 4, 4, 1, h)
      p.rect(10, y + 4, 2, 1, h)
      if (L.style === 'long') {
        p.rect(3, y + 4, 1, 9, h)
        p.rect(12, y + 4, 1, 9, h)
        p.rect(3, y + 10, 1, 3, dark)
        p.rect(12, y + 10, 1, 3, dark)
      } else {
        p.rect(3, y + 4, 1, 3, dark)
        p.rect(12, y + 4, 1, 3, dark)
      }
      if (L.style === 'bun') {
        p.rect(6, y - 2, 4, 3, h)
        p.px(7, y - 1, shade(h, 1.3))
      }
      break
  }
  p.px(5, y + 2, shade(h, 1.35)) // 머리 윤기
}

function hairBack(p: Painter, L: Look, y: number) {
  const h = L.hair
  const dark = shade(h, 0.75)
  if (L.style === 'bald') {
    p.rect(4, y + 3, 8, 7, L.skin)
    p.rect(4, y + 9, 8, 1, shade(L.skin, 0.85))
    return
  }
  p.rect(4, y + 1, 8, 1, h)
  p.rect(3, y + 2, 10, 7, h)
  p.rect(3, y + 8, 10, 1, dark)
  if (L.style === 'spiky') for (const x of [4, 8, 11]) p.px(x, y, h)
  if (L.style === 'curly') {
    p.rect(2, y + 1, 12, 9, h)
    for (const x of [3, 6, 9, 12]) p.rect(x, y, 2, 1, h)
    for (const [x, yy] of [[4, 4], [8, 3], [11, 6], [6, 7]] as const) p.px(x, y + yy, dark)
  }
  if (L.style === 'long') p.rect(3, y + 8, 10, 5, h)
  if (L.style === 'ponytail') {
    p.rect(7, y + 9, 2, 4, h)
    p.rect(7, y + 8, 2, 1, '#d04648') // 머리끈
  }
  if (L.style === 'bun') p.rect(6, y - 2, 4, 3, h)
}

function headgear(p: Painter, L: Look, y: number, dir: Dir) {
  if (L.helmet) {
    const c = L.helmet
    p.rect(5, y - 1, 6, 1, c)
    p.rect(4, y, 8, 3, c)
    p.rect(3, y + 3, 10, 1, shade(c, 0.8))
    if (dir === 'side') p.rect(10, y + 3, 4, 1, shade(c, 0.8))
    p.rect(5, y, 2, 1, shade(c, 1.4))
    p.rect(7, y - 1, 2, 4, shade(c, 0.88)) // 가운데 리브
  } else if (L.cap) {
    const c = L.cap
    p.rect(4, y, 8, 3, c)
    p.rect(3, y + 1, 10, 2, c)
    if (dir === 'down') {
      p.rect(4, y + 3, 8, 1, shade(c, 0.65))
      p.rect(7, y + 1, 2, 1, '#ffcd75') // 배지
    }
    if (dir === 'side') p.rect(10, y + 3, 4, 1, shade(c, 0.65))
  }
}

// ---------------- 측면 (오른쪽을 본다 — 왼쪽은 좌우 반전) ----------------
function drawSide(p: Painter, L: Look, pose: Pose, f: number) {
  const walk = pose === 'walk'
  const oy = Y0 + (walk && f % 2 === 1 ? -1 : 0)

  // 다리: 0·2 = 모음, 1 = 앞발 앞으로, 3 = 뒷발 앞으로
  const back = shade(L.pants, 0.78)
  if (walk && f === 1) {
    p.rect(5, Y0 + 18, 2, 4, back)
    p.rect(9, Y0 + 18, 2, 4, L.pants)
    p.rect(4, Y0 + 22, 3, 2, shade(L.shoes, 0.8))
    p.rect(9, Y0 + 22, 3, 2, L.shoes)
  } else if (walk && f === 3) {
    p.rect(9, Y0 + 18, 2, 4, back)
    p.rect(5, Y0 + 18, 2, 4, L.pants)
    p.rect(9, Y0 + 22, 3, 2, shade(L.shoes, 0.8))
    p.rect(4, Y0 + 22, 3, 2, L.shoes)
  } else {
    p.rect(6, Y0 + 18, 4, 4, L.pants)
    p.rect(6, Y0 + 22, 5, 2, L.shoes)
  }

  // 몸통
  p.rect(5, oy + 11, 6, 7, L.shirt)
  p.rect(5, oy + 11, 1, 7, shade(L.shirt, 0.8))
  p.rect(5, oy + 17, 6, 1, shade(L.pants, 0.85))
  if (L.vest) {
    p.rect(5, oy + 11, 5, 6, '#f08a24')
    p.rect(5, oy + 14, 5, 1, '#e8e8e0')
  }

  // 팔
  if (pose === 'carry') {
    p.rect(8, oy + 5, 1, 7, L.shirt)
    p.px(8, oy + 4, L.skin)
  } else if (pose === 'reach' || pose === 'type') {
    p.rect(8, oy + 11, 3, 2, L.shirt)
    p.rect(11, oy + 12 - f, 2, 1, L.skin)
  } else {
    const swing = walk ? (f === 1 ? 1 : f === 3 ? -1 : 0) : 0
    p.rect(7 + swing, oy + 11, 2, 4, L.shirt)
    p.rect(7 + swing, oy + 15, 2, 1, L.skin)
  }

  // 머리
  p.rect(5, oy + 3, 8, 7, L.skin)
  p.px(13, oy + 7, L.skin) // 코
  p.rect(6, oy + 10, 5, 1, shade(L.skin, 0.82))
  p.rect(10, oy + 6, 1, 2, EYE)
  const h = L.hair
  if (L.style !== 'bald') {
    p.rect(5, oy + 1, 7, 1, h)
    p.rect(4, oy + 2, 9, 2, h)
    p.rect(4, oy + 4, 4, 4, h)
    p.rect(11, oy + 4, 2, 1, h)
    p.rect(7, oy + 6, 1, 2, L.skin) // 귀
    if (L.style === 'long') p.rect(4, oy + 4, 3, 9, h)
    if (L.style === 'curly') { p.rect(3, oy + 1, 6, 9, h); p.rect(5, oy, 6, 1, h) }
    if (L.style === 'spiky') { p.px(5, oy, h); p.px(8, oy, h); p.px(11, oy + 1, h) }
    if (L.style === 'ponytail') { p.rect(2, oy + 5, 2, 5, h); p.px(4, oy + 5, '#d04648') }
    if (L.style === 'bun') p.rect(4, oy - 1, 3, 3, h)
    p.px(9, oy + 2, shade(h, 1.35))
  } else {
    p.rect(5, oy + 3, 3, 4, shade(L.skin, 0.92))
  }
  headgear(p, L, oy, 'side')
}
