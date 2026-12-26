// 마우스가 가리키는 상자·사람 찾기 (툴팁)
import { stageName, t as tr } from '../../shared/i18n'
import type { MatrixRow, StageKey } from '../../shared/types'
import { busyOf, stats, type FactoryState, type Worker } from './state'

/** 사람에게 마우스를 올렸을 때의 설명 */
export interface PersonInfo { title: string; role: string; status: string }

export function hit(st: FactoryState, lx: number, ly: number): MatrixRow | null {
  // 상자 또는 그 번호표를 가리키면 맞은 것으로 본다
  for (const b of st.boxes.values()) if (lx >= b.x - 2 && lx <= b.x + 15 && ly >= b.y - (b.slot % 2 ? 20 : 12) && ly <= b.y + 12) return b.row
  return null
}

const ROLE: Record<StageKey, string> = {
  dev: '열린 PR에서 코드를 만드는 단계를 맡아요.',
  ci: 'CI 자동 검사(테스트·빌드) 결과를 지켜봐요.',
  merge: 'CI를 통과한 PR이 main에 병합됐는지 확인해요.',
  staging: 'PR이 테스트 서버(Staging)에 설치됐는지 확인해요.',
  verify: '사람이 최종 확인하고 승인하는 단계를 맡아요.',
  production: 'PR이 실제 운영 서버에 배포됐는지 확인해요.',
}

function workerStatus(st: FactoryState, w: Worker): string {
  const s = stats(st, w.stage)
  if (s && s.failCount > 0) return tr('실패 {n}건을 살피는 중', { n: s.failCount })
  if (busyOf(st, w.stage)) {
    const n = w.stage === 'dev' ? (s?.runCount ?? 0) : (s?.count ?? 0)
    const doing = w.at === 'belt' || (w.at === 'walk' && w.next === 'belt') ? tr('벨트에서 상자를 확인하는 중') : tr('자리에서 작업하는 중')
    const unknown = s?.unknownCount ? tr(' (확인 불가 {n}건)', { n: s.unknownCount }) : ''
    return `${doing} · ${tr('{n}건', { n })}${unknown}`
  }
  if (w.strolling) return tr('할 일이 없어 잠깐 산책하는 중')
  if (w.hum > 0) return tr('산책 다녀와서 콧노래 부르는 중')
  if (w.at === 'walk') return tr('자리로 돌아가는 중')
  return tr('할 일이 없어 쉬는 중')
}

export function hitPerson(st: FactoryState, lx: number, ly: number): PersonInfo | null {
  const on = (e: { x: number; y: number }) => lx >= e.x - 7 && lx <= e.x + 7 && ly >= e.y - 27 && ly <= e.y + 1
  for (const w of st.workers) {
    if (!on(w)) continue
    const label = stats(st, w.stage)?.label ?? w.stage
    return { title: tr('{stage} 담당', { stage: stageName(w.stage, label) }), role: tr(ROLE[w.stage]), status: workerStatus(st, w) }
  }
  if (on(st.guard)) {
    const sec = st.data?.security
    const status = st.guard.alert > 0 || st.guard.path.length
      ? tr('위조된 보고를 막으러 출입구로 가는 중')
      : tr('출입구를 지키는 중 · 통과 {ok} · 거부 {bad}', { ok: (sec?.accepted ?? 0).toLocaleString(), bad: (sec?.rejected ?? 0).toLocaleString() })
    return { title: tr('경비원'), role: tr('에이전트가 보내는 설치 보고의 서명을 검사하고, 위조된 보고는 막아요.'), status }
  }
  return null
}
