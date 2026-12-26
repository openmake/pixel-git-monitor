import { describe, it, expect } from 'vitest'
import { filterPrRows, isFiltering, sortByOldest, repoLabel, splitPrListRows, summarizeRepos } from '../src/shared/prList'
import type { MatrixRow, Overall } from '../src/shared/types'

const row = (number: number, open: boolean, overall: Overall): MatrixRow => ({
  key: `test/repo#${number}`,
  repo: 'test/repo',
  number,
  title: `PR ${number}`,
  author: 'dev',
  branch: `feat/${number}`,
  url: null,
  open,
  overall,
  overallText: overall,
  cells: [],
  station: null,
  lastActivityAt: null,
  automated: null,
})

describe('splitPrListRows', () => {
  it('기본은 열린 미완료 PR만 보여준다', () => {
    const rows = [row(1, true, 'wait'), row(2, true, 'run'), row(3, false, 'wait'), row(4, false, 'done')]
    const view = splitPrListRows(rows, { showMerged: false, showDone: false })
    expect(view.shown.map((r) => r.number)).toEqual([1, 2])
    expect(view.openTotal).toBe(2)
    expect(view.mergedTotal).toBe(2)
    expect(view.doneTotal).toBe(1)
  })

  it('병합 토글을 켜면 미완료인 병합 PR이 열린 PR 뒤에 붙는다 (완료는 안 붙는다)', () => {
    const rows = [row(1, true, 'wait'), row(2, false, 'unknown'), row(3, false, 'done')]
    const view = splitPrListRows(rows, { showMerged: true, showDone: false })
    expect(view.shown.map((r) => r.number)).toEqual([1, 2])
  })

  it('완료는 병합 목록이 펼쳐진 상태에서만 최대 40개까지 붙는다', () => {
    const rows = [row(1, true, 'wait'), ...Array.from({ length: 45 }, (_, i) => row(10 + i, false, 'done' as Overall))]
    const folded = splitPrListRows(rows, { showMerged: true, showDone: false })
    expect(folded.shown.map((r) => r.number)).toEqual([1])
    const unfolded = splitPrListRows(rows, { showMerged: true, showDone: true })
    expect(unfolded.shown).toHaveLength(41) // 열린 1개 + 완료 40개
    expect(unfolded.doneTotal).toBe(45)
  })

  it('완료 토글만 켜져 있어도 병합 목록이 접혀 있으면 완료가 안 보인다', () => {
    const rows = [row(1, true, 'wait'), row(2, false, 'done')]
    const view = splitPrListRows(rows, { showMerged: false, showDone: true })
    expect(view.shown.map((r) => r.number)).toEqual([1])
  })

  it('열린 PR이 없으면 openTotal이 0이다', () => {
    const view = splitPrListRows([row(1, false, 'unknown')], { showMerged: false, showDone: false })
    expect(view.openTotal).toBe(0)
    expect(view.shown).toEqual([])
  })

  it('입력 순서를 유지한다', () => {
    const rows = [row(5, true, 'fail'), row(3, true, 'wait'), row(9, false, 'run')]
    const view = splitPrListRows(rows, { showMerged: true, showDone: false })
    expect(view.shown.map((r) => r.number)).toEqual([5, 3, 9])
  })
})

describe('저장소 이름표', () => {
  it('짧은 이름을 쓰고, 이름이 겹칠 때만 소유자를 붙인다', () => {
    expect(repoLabel('acme/web', ['acme/web', 'acme/api'])).toBe('web')
    expect(repoLabel('acme/web', ['acme/web', 'other/Web'])).toBe('acme/web')
    expect(repoLabel('acme/web', [])).toBe('web')
  })
})

describe('summarizeRepos', () => {
  it('열린 PR이 없거나 PR이 아예 없는 저장소도 순서대로 보여준다', () => {
    const at = (r: MatrixRow, repo: string, lastActivityAt: string | null): MatrixRow => ({ ...r, repo, lastActivityAt })
    const rows = [
      at(row(1, true, 'wait'), 'o/a', '2026-01-01T00:00:00Z'),
      at(row(2, false, 'done'), 'o/b', '2026-01-02T00:00:00Z'),
      at(row(3, false, 'done'), 'o/b', '2026-01-03T00:00:00Z'),
      at(row(4, false, 'done'), 'o/b', null),
      at(row(5, true, 'wait'), 'o/removed', null),
    ]
    expect(summarizeRepos(rows, ['o/a', 'o/b', 'o/c'])).toEqual([
      { repo: 'o/a', open: 1, merged: 0, lastActivityAt: '2026-01-01T00:00:00Z' },
      { repo: 'o/b', open: 0, merged: 3, lastActivityAt: '2026-01-03T00:00:00Z' },
      { repo: 'o/c', open: 0, merged: 0, lastActivityAt: null },
    ])
  })
})

describe('PR 거르기', () => {
  const base = { repo: 'o/app', author: 'kim', branch: 'feat/x', title: 'Add login', overall: 'wait', open: true, lastActivityAt: null }
  const make = (number: number, over: Record<string, unknown> = {}) => ({ ...base, number, ...over }) as unknown as MatrixRow
  const rows = [
    make(1, { overall: 'fail', open: false, lastActivityAt: '2026-01-03T00:00:00Z' }),
    make(2, { title: 'Fix Login bug', author: 'lee', lastActivityAt: '2026-01-01T00:00:00Z' }),
    make(12, { repo: 'o/web', overall: 'done', open: false }),
  ]
  const ids = (list: MatrixRow[]) => list.map((r) => r.number)
  const none = { status: null, repo: null, query: '' }

  it('조건이 없으면 모두 남기고, 빈칸 검색어는 거르는 것으로 보지 않는다', () => {
    expect(ids(filterPrRows(rows, none))).toEqual([1, 2, 12])
    expect(isFiltering({ ...none, query: '  ' })).toBe(false)
    expect(ids(filterPrRows(rows, { ...none, query: '  ' }))).toEqual([1, 2, 12])
  })

  it('상태로 거르면 병합된 PR도 찾는다', () => {
    expect(ids(filterPrRows(rows, { ...none, status: 'fail' }))).toEqual([1])
    expect(ids(filterPrRows(rows, { ...none, status: 'done' }))).toEqual([12])
  })

  it('번호·제목·작성자를 대소문자 없이 찾고, 여러 단어와 조건은 모두 맞아야 한다', () => {
    expect(ids(filterPrRows(rows, { ...none, query: '#12' }))).toEqual([12])
    expect(ids(filterPrRows(rows, { ...none, query: 'LOGIN @lee' }))).toEqual([2])
    expect(ids(filterPrRows(rows, { status: 'wait', repo: 'o/web', query: '' }))).toEqual([])
  })

  it('오래 멈춘 순은 시각을 모르는 행을 맨 뒤에 두고 원본을 바꾸지 않는다', () => {
    expect(ids(sortByOldest(rows))).toEqual([2, 1, 12])
    expect(ids(rows)).toEqual([1, 2, 12])
  })
})
