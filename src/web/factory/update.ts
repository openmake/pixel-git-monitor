// 서버 판정을 장면 상태에 반영한다. 이전 값과 달라진 것만 움직임(드론·위조 봉투·도장)으로 바꾼다.
import { t as tr } from '../../shared/i18n'
import type { CellStatus, MatrixResponse, MatrixRow, StageKey } from '../../shared/types'
import { PAL } from '../pixel/props'
import { BOX_Y, colX, DESK_Y, DOCK_X, DOORWAY, GUARD_HOME, MACHINE_Y, SLOTS, stageIndex, TRUCK_X } from './layout'
import type { FactoryState } from './state'

export function update(st: FactoryState, next: MatrixResponse) {
  st.data = next
  updateBoxes(st, next)
  updateDrones(st, next)
  updateForged(st, next)
  updateDecision(st, next)
  st.first = false
}

function cellOf(row: MatrixRow, stage: StageKey): CellStatus {
  return row.cells.find((c) => c.stage === stage)?.status ?? 'na'
}

function updateBoxes(st: FactoryState, next: MatrixResponse) {
  const perStation = new Map<StageKey, MatrixRow[]>()
  for (const row of next.rows) {
    if (!row.station) continue
    const list = perStation.get(row.station) ?? []
    list.push(row)
    perStation.set(row.station, list)
  }
  const seen = new Set<string>()
  const order: CellStatus[] = ['fail', 'run', 'unknown', 'wait', 'pass', 'na']
  for (const [stage, rows] of perStation) {
    rows.sort((a, b) => order.indexOf(cellOf(a, stage)) - order.indexOf(cellOf(b, stage)))
    rows.slice(0, SLOTS).forEach((row, idx) => {
      seen.add(row.key)
      const tx = colX(stageIndex(stage)) + 6 + idx * 12
      const status = cellOf(row, stage)
      const b = st.boxes.get(row.key)
      if (b) Object.assign(b, { row, tx, status, leaving: false, slot: idx })
      else {
        // 새 PR 상자는 개발 기계 배출구에서 떨어져 나온다
        const sx = st.first ? tx : colX(0) + 22
        st.boxes.set(row.key, { key: row.key, row, x: sx, tx, y: st.first ? BOX_Y : BOX_Y - 12, status, leaving: false, slot: idx })
      }
    })
  }
  for (const b of [...st.boxes.values()]) {
    if (seen.has(b.key)) continue
    const row = next.rows.find((r) => r.key === b.key)
    if (row && row.station === null && row.overall === 'done') Object.assign(b, { leaving: true, tx: TRUCK_X - 10, status: 'pass' as CellStatus })
    else st.boxes.delete(b.key)
  }
}

function updateDrones(st: FactoryState, next: MatrixResponse) {
  // 관측 드론: 저장소×환경 조합마다 한 대. 환경 키만으로 구분하면
  // 저장소가 2개일 때 staging 드론이 하나뿐이라 관측 변화가 섞인다.
  for (const env of next.environments) {
    if (env.role === 'dev') continue
    const key = `${env.env}|${env.repo}`
    const i = stageIndex(env.role === 'production' ? 'production' : 'staging')
    let d = st.drones.find((x) => x.env === env.env && x.repo === env.repo)
    if (!d) {
      // 같은 단계의 다른 저장소 드론과 겹치지 않게 집을 옆으로 띄운다
      const siblings = st.drones.filter((x) => x.env === env.env).length
      const home = { x: colX(i) + 12 + siblings * 10, y: MACHINE_Y - 4 }
      d = { env: env.env, repo: env.repo, home, x: home.x, y: home.y, flying: null, carrying: false, stale: false, github: false }
      st.drones.push(d)
    }
    // stale은 관측 신선도로만 정한다. 에이전트가 없고 GitHub 배포 기록으로만
    // 설치를 확인하는 환경(source === 'github', fresh)은 문서화된 정상 경로라
    // 어둡게 하지 않는다 (환경 패널·주의 띠와 같은 기준, U3).
    d.stale = !env.fresh
    d.github = env.source === 'github' && env.fresh
    if (!st.first && env.source === 'agent' && env.observedAt && env.observedAt !== st.prevObserved.get(key) && !d.flying) {
      d.flying = 'out'
      d.carrying = true
    }
    st.prevObserved.set(key, env.observedAt)
  }
}

function updateForged(st: FactoryState, next: MatrixResponse) {
  // 위조 봉투: 거부 수가 늘면 출하장 문으로 날아들어 경비원에게 막힌다
  const rejected = next.security.rejected
  if (!st.first && rejected > st.prevRejected) {
    for (let i = 0; i < Math.min(rejected - st.prevRejected, 3); i++) st.forged.push({ x: DOCK_X + 42 + i * 6, y: 24 + i * 4, tx: DOORWAY.x + 6, ty: DOORWAY.y - 20 })
    st.guard.path = [{ x: DOORWAY.x - 8, y: GUARD_HOME.y }, { x: DOORWAY.x - 8, y: DOORWAY.y }]
    st.guard.alert = 260
  }
  st.prevRejected = rejected
}

function updateDecision(st: FactoryState, next: MatrixResponse) {
  // 수동 승인 결과(승인을 켰을 때만): 도장 쾅
  const d = next.approval.decided
  const sig = d ? `${d.sha}|${d.decision}|${d.at}` : null
  if (!st.first && sig && sig !== st.prevDecision) {
    const i = stageIndex('verify')
    st.stamps.push({ x: colX(i) + 28, y: DESK_Y - 24, ok: d!.decision === 'ok', ttl: 180 })
    const w = st.workers[i]!
    w.bubble = { text: d!.decision === 'ok' ? tr('쾅! 승인') : tr('반려!'), color: d!.decision === 'ok' ? PAL.green : PAL.red, ttl: 140 }
    w.timer = Math.max(w.timer, 120)
  }
  st.prevDecision = sig
}
