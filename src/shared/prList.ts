import type { MatrixRow, Overall } from './types'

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

/** 저장소 하나의 PR 요약 */
export interface RepoPrSummary {
  repo: string
  open: number
  merged: number
  /** 이 저장소 PR의 가장 최근 활동 시각. PR이 없으면 null */
  lastActivityAt: string | null
}

/** 감시 중인 저장소마다 PR을 센다. 열린 PR이 없는 저장소도 빠뜨리지 않는다 (repos 순서 유지) */
export function summarizeRepos(rows: readonly MatrixRow[], repos: readonly string[]): RepoPrSummary[] {
  return repos.map((repo) => {
    const own = rows.filter((r) => r.repo === repo)
    const open = own.filter((r) => r.open).length
    const lastActivityAt = own.reduce<string | null>((a, r) => (r.lastActivityAt && (!a || r.lastActivityAt > a) ? r.lastActivityAt : a), null)
    return { repo, open, merged: own.length - open, lastActivityAt }
  })
}

/** 화면에 쓸 짧은 저장소 이름. 소유자만 다른 같은 이름이 있으면 owner/repo로 구분한다 */
export function repoLabel(repo: string, all: readonly string[]): string {
  const name = (r: string) => r.slice(r.indexOf('/') + 1)
  const clash = all.some((r) => r !== repo && name(r).toLowerCase() === name(repo).toLowerCase())
  return clash ? repo : name(repo)
}

export interface PrFilter {
  status: Overall | null
  repo: string | null
  query: string
}

export const isFiltering = (f: PrFilter): boolean => !!(f.status || f.repo || f.query.trim())

/** 검색어를 공백으로 나눠 모두 들어 있는지 본다 (대소문자 무시) */
export function matchesQuery(query: string, fields: readonly string[]): boolean {
  const text = fields.join('\n').toLowerCase()
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word))
}

/** 상태·저장소·검색어를 모두 만족하는 행만 남긴다. 병합·완료된 PR도 찾는다 (입력 순서 유지) */
export function filterPrRows(rows: readonly MatrixRow[], f: PrFilter): MatrixRow[] {
  return rows.filter((r) => (!f.status || r.overall === f.status)
    && (!f.repo || r.repo === f.repo)
    && matchesQuery(f.query, [`#${r.number}`, r.title, `@${r.author}`, r.branch, r.repo]))
}

/** 활동이 오래 없던 순. 시각을 모르는 행은 맨 뒤로 보낸다 */
export function sortByOldest(rows: readonly MatrixRow[]): MatrixRow[] {
  const at = (r: MatrixRow) => (r.lastActivityAt ? Date.parse(r.lastActivityAt) : Infinity)
  return [...rows].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))
}
