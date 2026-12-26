import { describe, expect, it } from 'vitest'
import type { CellStatus, MatrixResponse, MatrixRow, StageKey } from '../src/shared/types'
import { STAGE_KEYS } from '../src/shared/types'
import { boardCount } from '../src/web/factory/drawLine'
import { hit } from '../src/web/factory/hit'
import { step } from '../src/web/factory/simulate'
import { createState, type FactoryState } from '../src/web/factory/state'
import { update } from '../src/web/factory/update'

function row(number: number, station: StageKey | null, status: CellStatus = 'wait'): MatrixRow {
  return {
    key: `o/app#${number}`, repo: 'o/app', number, title: '', author: 'dev', branch: '', url: null, open: true,
    overall: station ? 'wait' : 'done', overallText: '', station, lastActivityAt: null, automated: null,
    cells: station ? [{ stage: station, status, text: '', sha: null }] : [],
  }
}

function data(rows: MatrixRow[], over: { rejected?: number; observedAt?: string } = {}): MatrixResponse {
  const counts = { fail: 0, unknown: 0, run: 0, wait: 0, done: 0 }
  return {
    generatedAt: '', rows, work: [], counts, collection: [],
    environments: [{ env: 'staging', role: 'staging', host: '', repo: 'o/app', sha: 'a', observedAt: over.observedAt ?? 't1', fresh: true, source: 'agent', keyId: 'k', release: null }],
    factory: {
      stages: STAGE_KEYS.map((key) => ({ key, label: key, count: rows.filter((r) => r.station === key).length, failCount: 0, runCount: 0, unknownCount: 0 })),
      recentDone: [], totalPRs: rows.length, counts,
    },
    security: { accepted: 0, rejected: over.rejected ?? 0, recent: [] },
    approval: { enabled: false, env: 'staging', target: null, decided: null, recent: [], session: null },
  }
}
const run = (st: FactoryState, frames: number) => { for (let i = 0; i < frames; i++) step(st) }

describe('공장 장면', () => {
  it('처음 받은 데이터는 변화로 보지 않는다', () => {
    const st = createState(false)
    update(st, data([row(1, 'ci')], { rejected: 5 }))
    expect(st.forged).toHaveLength(0)
    expect(st.drones[0]!.flying).toBeNull()
    expect(st.boxes.get('o/app#1')!.x).toBe(st.boxes.get('o/app#1')!.tx)
  })

  it('급한 상자부터 한 단계에 네 개까지 올린다', () => {
    const st = createState(false)
    update(st, data([row(1, 'ci'), row(2, 'ci'), row(3, 'ci'), row(4, 'ci'), row(5, 'ci', 'fail')]))
    expect([...st.boxes.values()].map((b) => b.row.number)).toEqual([5, 1, 2, 3])
  })

  it('완료된 상자는 트럭에 실리고, 없어진 PR의 상자는 바로 치운다', () => {
    const st = createState(false)
    update(st, data([row(1, 'production'), row(2, 'ci')]))
    update(st, data([row(1, null)]))
    expect([...st.boxes.keys()]).toEqual(['o/app#1'])
    run(st, 100)
    expect(st.boxes.size).toBe(0)
    expect(st.truckState.load).toBe(1)
    run(st, 600)
    expect(st.truckState).toMatchObject({ mode: 'parked', load: 0 })
  })

  it('새 관측은 드론이 나르고, 거부된 봉투는 경비원이 막는다', () => {
    const st = createState(false)
    update(st, data([]))
    update(st, data([], { rejected: 1, observedAt: 't2' }))
    expect(st.drones[0]!.flying).toBe('out')
    expect(st.forged).toHaveLength(1)
    run(st, 400)
    expect(st.drones[0]!.flying).toBeNull()
    expect(st.forged).toHaveLength(0)
  })

  it('가리킨 자리의 상자를 찾는다', () => {
    const st = createState(false)
    update(st, data([row(7, 'ci')]))
    const b = st.boxes.get('o/app#7')!
    expect(hit(st, b.x + 5, b.y + 5)?.number).toBe(7)
    expect(hit(st, 5, 5)).toBeNull()
  })

  it('현황판 숫자는 네 글자를 넘지 않게 줄인다', () => {
    expect([0, 9999, 10_000, 12_521, 999_999, 1_000_000].map(boardCount)).toEqual(['0', '9999', '10k', '12k', '999k', '1M'])
  })
})
