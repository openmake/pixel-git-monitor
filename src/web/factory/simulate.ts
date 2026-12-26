// 한 프레임의 움직임. 캔버스를 쓰지 않으므로 브라우저 없이 테스트할 수 있다.
import { t as tr } from '../../shared/i18n'
import { STAGE_KEYS } from '../../shared/types'
import { PAL } from '../pixel/props'
import { aisleOf, BELT_SPOT_Y, BOX_Y, colX, DOORWAY, GUARD_HOME, INBOX, MACHINE_Y, SEAT_Y, seatOf, stageIndex, TRUCK_HOME_Y, TRUCK_X } from './layout'
import { between, busyOf, GUARD_SHOW, stats, ZZZ_SHOW, type FactoryState, type Walker, type Worker } from './state'

/** 순서를 바꾸면 안 된다: 뒤 단계가 앞 단계에서 바뀐 값(상자·드론 등)을 본다 */
export function step(st: FactoryState) {
  st.t++
  stepWorkers(st)
  stepGuard(st)
  stepBoxes(st)
  stepTruck(st)
  stepDrones(st)
  stepForged(st)
  stepEffects(st)
}

function goTo(w: Worker, target: 'seat' | 'belt', boxX?: number) {
  const i = stageIndex(w.stage)
  const aisle = aisleOf(i)
  const seat = seatOf(i)
  const spot = { x: Math.round((boxX ?? colX(i) + 24) + 5), y: BELT_SPOT_Y }
  if (target === 'belt') w.path = w.at === 'belt' ? [spot] : [{ x: aisle, y: seat.y }, { x: aisle, y: BELT_SPOT_Y }, spot]
  else w.path = [{ x: aisle, y: BELT_SPOT_Y }, { x: aisle, y: seat.y }, seat]
  w.at = 'walk'
  w.next = target
}

function think(st: FactoryState, w: Worker) {
  const s = stats(st, w.stage)
  const mine = [...st.boxes.values()].filter((b) => !b.leaving && b.row.station === w.stage)
  const busy = busyOf(st, w.stage)

  if (s && s.failCount > 0) {
    // 실패: 빨간 상자 앞으로 뛰어가 이리저리 살핀다
    const bad = mine.filter((b) => b.status === 'fail')
    const pool = bad.length ? bad : mine
    goTo(w, 'belt', pool[Math.floor(Math.random() * pool.length)]?.tx)
    w.speed = 1.1
    w.timer = 50 + Math.random() * 40
    w.bubble = { text: '!', color: PAL.red, ttl: 70 }
    return
  }
  w.speed = 0.55
  if (busy) {
    w.idle = 0
    if (w.at === 'seat' && mine.length && Math.random() < 0.55) {
      goTo(w, 'belt', mine[Math.floor(Math.random() * mine.length)]!.tx)
      w.timer = 140 + Math.random() * 120
    } else if (w.at === 'belt') {
      goTo(w, 'seat')
      w.timer = 160 + Math.random() * 160
    } else {
      w.timer = 120 + Math.random() * 140
    }
    if (s && s.unknownCount > 0 && Math.random() < 0.4) w.bubble = { text: '?', color: PAL.gray, ttl: 100 }
    if (w.stage === 'merge' && Math.random() < 0.6) w.bubble = { text: tr('병합 대기…'), color: '#7a4fb0', ttl: 130 }
    if (w.stage === 'verify' && Math.random() < 0.6) w.bubble = { text: tr('검증 대기…'), color: '#a0700f', ttl: 130 }
    return
  }
  // 일이 없으면 자리로 돌아가 졸다가, 가끔 기지개를 켜고 한 바퀴 돈다
  if (w.at !== 'seat') {
    goTo(w, 'seat')
    w.timer = 200
    return
  }
  w.idle++
  w.timer = 240 + Math.random() * 240
  if (w.idle % 4 === 3) {
    const i = stageIndex(w.stage)
    w.path = [{ x: aisleOf(i), y: SEAT_Y }, { x: aisleOf(i), y: 248 }, { x: colX(i) + 24, y: 250 }, { x: aisleOf(i), y: 248 }, { x: aisleOf(i), y: SEAT_Y }, seatOf(i)]
    w.at = 'walk'
    w.next = 'seat'
    w.strolling = true
  }
}

function walk(e: Walker, speed: number): boolean {
  const target = e.path[0]
  if (!target) return false
  const dx = target.x - e.x
  const dy = target.y - e.y
  const dist = Math.hypot(dx, dy)
  if (dist <= speed) {
    e.x = target.x
    e.y = target.y
    e.path.shift()
  } else {
    e.x += (dx / dist) * speed
    e.y += (dy / dist) * speed
  }
  if (Math.abs(dx) > Math.abs(dy)) { e.dir = 'side'; e.flip = dx < 0 } else e.dir = dy < 0 ? 'up' : 'down'
  e.anim++
  return true
}

function stepWorkers(st: FactoryState) {
  for (const w of st.workers) {
    if (w.bubble && --w.bubble.ttl <= 0) w.bubble = null
    if (w.at === 'walk') {
      if (!walk(w, w.speed)) {
        w.at = w.next
        w.dir = 'up'
        w.flip = false
        if (w.strolling) { w.strolling = false; w.hum = 300 }
      }
      w.pose = 'walk'
      continue
    }
    w.anim++
    const busy = busyOf(st, w.stage)
    if (w.hum > 0) w.hum--
    // 자리에서 할 일이 없으면 바로 존다 (산책 직후 콧노래 부를 때만 깨어 있다)
    w.pose = w.at === 'seat' ? (busy ? 'type' : w.hum > 0 ? 'sit' : 'sleep') : 'reach'
    // 졸 때 Zzz는 세 번 바뀌는 동안만 보이고, 한참 뒤에 다시 보인다
    if (w.pose !== 'sleep') { w.chat = 0; w.chatWait = between(30, 120) }
    else if (w.chat > 0) w.chat--
    else if (--w.chatWait <= 0) { w.chat = ZZZ_SHOW; w.chatWait = between(900, 1800) }
    // 망치질·렌치질 불꽃
    if (w.at === 'belt' && !st.calm && w.anim % 16 === 0 && (w.stage === 'dev' || w.stage === 'staging')) {
      for (let k = 0; k < 3; k++) st.particles.push({ x: w.x + 2, y: BOX_Y + 2, vx: (Math.random() - 0.5) * 1.6, vy: -Math.random() * 1.4, life: 14, color: PAL.yellow, gravity: 0.1 })
    }
    if (--w.timer <= 0) think(st, w)
  }
}

function stepGuard(st: FactoryState) {
  // 경비원
  if (st.guard.bubble && --st.guard.bubble.ttl <= 0) st.guard.bubble = null
  if (st.guard.path.length) {
    walk(st.guard, st.guard.alert ? 1.4 : 0.6)
    st.guard.pose = 'walk'
  } else {
    st.guard.pose = 'stand'
    if (st.guard.alert > 0) {
      st.guard.dir = 'side'
      st.guard.flip = false
      if (--st.guard.alert === 0) st.guard.path = [{ x: DOORWAY.x - 8, y: GUARD_HOME.y }, { ...GUARD_HOME }]
    } else {
      st.guard.dir = Math.floor(st.t / 300) % 3 === 1 ? 'side' : 'down'
      st.guard.flip = Math.floor(st.t / 900) % 2 === 1
    }
  }
  // "이상 무!"는 문 옆에 서 있을 때 가끔만 말한다
  if (st.guard.path.length || st.guard.alert > 0) st.guard.chat = 0
  else if (st.guard.chat > 0) st.guard.chat--
  else if (--st.guard.chatWait <= 0) { st.guard.chat = GUARD_SHOW; st.guard.chatWait = between(1200, 2400) }
}

function stepBoxes(st: FactoryState) {
  // 상자: 벨트를 따라 이동, 새 상자는 배출구에서 떨어진다
  for (const b of [...st.boxes.values()]) {
    if (b.y < BOX_Y) b.y = Math.min(BOX_Y, b.y + 0.8)
    const dx = b.tx - b.x
    const v = b.leaving ? 1.2 : 0.9
    if (Math.abs(dx) > v) b.x += Math.sign(dx) * v
    else {
      b.x = b.tx
      if (b.leaving && st.truckState.mode === 'parked') {
        st.boxes.delete(b.key)
        st.truckState.load++
        st.truckState.wait = 120
        st.floaters.push({ x: TRUCK_X + 22, y: 148, text: tr('출하!'), color: PAL.green, ttl: 80 })
      }
    }
  }
}

function stepTruck(st: FactoryState) {
  // 트럭: 짐을 싣고 오는 상자가 없으면 문 밖으로 나갔다 돌아온다
  const incoming = [...st.boxes.values()].some((b) => b.leaving)
  if (st.truckState.mode === 'parked' && st.truckState.load > 0 && !incoming && --st.truckState.wait <= 0) st.truckState.mode = 'leaving'
  if (st.truckState.mode === 'leaving') {
    st.truckState.y -= 1.2
    if (st.truckState.y < -90) { st.truckState.mode = 'returning'; st.truckState.load = 0 }
  } else if (st.truckState.mode === 'returning') {
    st.truckState.y += 1
    if (st.truckState.y >= TRUCK_HOME_Y) { st.truckState.y = TRUCK_HOME_Y; st.truckState.mode = 'parked' }
  }
}

function stepDrones(st: FactoryState) {
  // 드론: 서명된 관측 봉투를 관제실 수신함으로
  for (const d of st.drones) {
    if (!d.flying) continue
    const target = d.flying === 'out' ? { x: INBOX.x + 2, y: INBOX.y - 16 } : d.home
    const dx = target.x - d.x
    const dy = target.y - d.y
    const dist = Math.hypot(dx, dy)
    if (dist > 2) {
      d.x += (dx / dist) * 2
      d.y += (dy / dist) * 2
    } else if (d.flying === 'out') {
      d.flying = 'back'
      d.carrying = false
      st.towerFlash = 50
    } else {
      d.flying = null
      d.x = d.home.x
      d.y = d.home.y
    }
  }
}

function stepForged(st: FactoryState) {
  // 위조 봉투 → 경비원 방패에 막혀 찢어진다
  for (const e of [...st.forged]) {
    const dx = e.tx - e.x
    const dy = e.ty - e.y
    const dist = Math.hypot(dx, dy)
    if (dist > 2.6) {
      e.x += (dx / dist) * 2.6
      e.y += (dy / dist) * 2.6
    } else {
      st.forged.splice(st.forged.indexOf(e), 1)
      for (let k = 0; k < 18; k++) {
        st.particles.push({ x: e.x + 4, y: e.y + 3, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 2.4, life: 30 + Math.random() * 20, color: k % 3 ? PAL.red : '#f4f4f4', gravity: 0.12 })
      }
      st.guard.bubble = { text: tr('✕ 서명 불일치!'), color: PAL.red, ttl: 170 }
      st.alarm = 90
    }
  }
}

function stepEffects(st: FactoryState) {
  for (const p of [...st.particles]) {
    p.x += p.vx
    p.y += p.vy
    p.vy += p.gravity
    if (--p.life <= 0) st.particles.splice(st.particles.indexOf(p), 1)
  }
  // 가동 중인 기계는 증기를 뿜는다
  if (!st.calm && st.t % 9 === 0) {
    STAGE_KEYS.forEach((k, i) => {
      const s = stats(st, k)
      const running = k === 'dev' ? busyOf(st, 'dev') : (s?.runCount ?? 0) > 0
      if (running) st.particles.push({ x: colX(i) + 40 + Math.random() * 6, y: MACHINE_Y + 2, vx: (Math.random() - 0.5) * 0.3, vy: -0.35, life: 40, color: 'rgba(230,234,242,0.55)', gravity: 0 })
    })
  }
  for (const s of [...st.stamps]) if (--s.ttl <= 0) st.stamps.splice(st.stamps.indexOf(s), 1)
  for (const f of [...st.floaters]) { f.y -= 0.25; if (--f.ttl <= 0) st.floaters.splice(st.floaters.indexOf(f), 1) }
  if (st.towerFlash > 0) st.towerFlash--
  if (st.alarm > 0) st.alarm--
}
