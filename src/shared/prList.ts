import type { MatrixRow } from './types'

/** PR 목록 나누기 결과 */
export interface PrListSplit {
  /** 보여줄 행 (입력 순서 유지) */
  shown: MatrixRow[]
  /** 열린 PR 전체 수 */
  openTotal: number
  /** 병합된 PR 전체 수 */
  mergedTotal: number
  /** 완료된 PR 전체 수 */
  doneTotal: number
}

/**
 * PR 목록을 열린/병합됨으로 나누고 토글 상태에 따라 보여줄 행을 고른다 (순수 함수).
 * 기본 화면은 열린 PR 중 미완료 행만 보여준다. 병합된 PR을 펼치면 미완료인
 * 병합 PR이 뒤에 붙고, 완료 PR은 병합 목록이 펼쳐진 상태에서만 (최대 40개) 보인다.
 */
export function splitPrListRows(
  rows: MatrixRow[],
  opts: { showMerged: boolean; showDone: boolean },
): PrListSplit {
  const open = rows.filter((r) => r.open)
  const merged = rows.filter((r) => !r.open)
  const done = rows.filter((r) => r.overall === 'done')
  const shown = [
    ...open.filter((r) => r.overall !== 'done'),
    ...(opts.showMerged ? merged.filter((r) => r.overall !== 'done') : []),
    ...(opts.showMerged && opts.showDone ? done.slice(0, 40) : []),
  ]
  return { shown, openTotal: open.length, mergedTotal: merged.length, doneTotal: done.length }
}

/** 화면에 쓸 짧은 저장소 이름. 소유자만 다른 같은 이름이 있으면 owner/repo로 구분한다 */
export function repoLabel(repo: string, all: readonly string[]): string {
  const name = (r: string) => r.slice(r.indexOf('/') + 1)
  const clash = all.some((r) => r !== repo && name(r).toLowerCase() === name(repo).toLowerCase())
  return clash ? repo : name(repo)
}
