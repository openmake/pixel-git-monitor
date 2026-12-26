import { describe, expect, it } from 'vitest'
import { openStore } from '../src/server/db'
import { buildFacts, evaluate, includesCommit } from '../src/server/engine'
import { stagesOf, type MonitorConfig } from '../src/server/config'
import { STAGE_KEYS } from '../src/shared/types'
import { REPO, sha, testConfig } from './helpers'

const NOW = '2026-11-28T00:10:00.000Z'
const T = '2026-11-28T00:08:00.000Z'

function line(opts: { staging?: string; production?: string; approval?: { sha: string; decision: 'ok' | 'ng' }; observedAt?: string; approvalOn?: boolean; repoSettings?: MonitorConfig['repoSettings']; open?: boolean }) {
  const config = testConfig({
    ...(opts.approvalOn === false ? {} : { approval: { enabled: true, env: 'staging', approvers: [] } }),
    ...(opts.repoSettings ? { repoSettings: opts.repoSettings } : {}),
  })
  const store = openStore(':memory:')
  const ev = (type: string, payload: unknown, extra: Partial<{ actor: string; at: string }> = {}) => store.insertEvent({
    source: 'resync', dedupKey: `${type}:${Math.random()}`, type, actor: extra.actor ?? null, repo: REPO,
    occurredAt: extra.at ?? T, receivedAt: T, payload: JSON.stringify(payload),
  })
  // 기본 브랜치: c(최신) → b(PR 병합) → a
  ev('main_commits', { shas: [sha('c'), sha('b'), sha('a')] })
  ev('pull_request', opts.open
    ? { number: 1, title: 'PR', user: { login: 'u' }, head: { ref: 'x', sha: sha('9') }, state: 'open', merged_at: null, merge_commit_sha: null, updated_at: T }
    : { number: 1, title: 'PR', user: { login: 'u' }, head: { ref: 'x', sha: sha('9') }, state: 'closed', merged_at: T, merge_commit_sha: sha('b'), updated_at: T })
  ev('check_run', { id: 1, name: 'ci', status: 'completed', conclusion: 'success', pr_number: 1, pr_sha: sha('9') })
  const at = opts.observedAt ?? T
  if (opts.staging) ev('observation', { env: 'staging', sha: opts.staging, key_id: 'stg-key' }, { at })
  if (opts.production) ev('observation', { env: 'production', sha: opts.production, key_id: 'prod-key' }, { at })
  if (opts.approval) ev('approval', { env: 'staging', ...opts.approval, comment: null }, { actor: 'alice' })
  const out = evaluate({ facts: buildFacts(store.listEvents(), config), config, now: NOW })
  return out.rows[0]!
}

const statusOf = (row: ReturnType<typeof line>) => Object.fromEntries(row.cells.map((c) => [c.stage, c.status]))

describe('커밋 포함 판정', () => {
  it('기본 브랜치 순서로 포함 여부를 판단한다', () => {
    const order = new Map([[REPO, new Map([[sha('c'), 0], [sha('b'), 1], [sha('a'), 2]])]])
    expect(includesCommit(order, REPO, sha('c'), sha('b'))).toBe(true)
    expect(includesCommit(order, REPO, sha('a'), sha('b'))).toBe(false)
    expect(includesCommit(order, REPO, sha('e'), sha('b'))).toBeNull()
    // 대상이 이력에 없으면 오래된 병합 커밋인지 없는 커밋인지 구분할 수 없어 판단 불가다
    expect(includesCommit(order, REPO, sha('c'), sha('d'))).toBeNull()
  })

  it('이력에 없는 병합 커밋은 staging 통과로 보지 않는다', () => {
    const config = testConfig()
    const store = openStore(':memory:')
    const ev = (type: string, payload: unknown, at = T) => store.insertEvent({
      source: 'resync', dedupKey: `${type}:${Math.random()}`, type, actor: null, repo: REPO,
      occurredAt: at, receivedAt: at, payload: JSON.stringify(payload),
    })
    // 기본 브랜치 이력에는 c·b·a만 있다. 병합 커밋 d는 이력에 없다.
    ev('main_commits', { shas: [sha('c'), sha('b'), sha('a')] })
    ev('pull_request', { number: 1, title: 'PR', user: { login: 'u' }, head: { ref: 'x', sha: sha('9') }, state: 'closed', merged_at: T, merge_commit_sha: sha('d'), updated_at: T })
    ev('check_run', { id: 1, name: 'ci', status: 'completed', conclusion: 'success', pr_number: 1, pr_sha: sha('9') })
    ev('observation', { env: 'staging', sha: sha('c'), key_id: 'stg-key' })
    const row = evaluate({ facts: buildFacts(store.listEvents(), config), config, now: NOW }).rows[0]!
    const staging = row.cells.find((c) => c.stage === 'staging')!
    expect(staging.status).toBe('unknown')
    expect(staging.text).toBe('커밋 이력 밖')
    store.close()
  })
})

describe('공장 라인 판정 — 수동 승인 모드 (approval.enabled)', () => {
  it('staging 관측이 없으면 확인 불가', () => {
    const row = line({})
    expect(statusOf(row).staging).toBe('unknown')
    expect(row.overall).toBe('unknown')
  })

  it('staging에 병합 전 커밋이 깔려 있으면 배포 대기', () => {
    const row = line({ staging: sha('a'), production: sha('a') })
    expect(statusOf(row).staging).toBe('wait')
    expect(row.station).toBe('staging')
  })

  it('staging 설치 후 승인 대기', () => {
    const row = line({ staging: sha('c'), production: sha('a') })
    expect(statusOf(row)).toMatchObject({ staging: 'pass', verify: 'wait', production: 'na' })
    expect(row.station).toBe('verify')
  })

  it('반려되면 실패', () => {
    const row = line({ staging: sha('c'), production: sha('a'), approval: { sha: sha('c'), decision: 'ng' } })
    expect(statusOf(row).verify).toBe('fail')
    expect(row.overall).toBe('fail')
  })

  it('승인 후 운영 출하 대기 → 운영 설치되면 완료', () => {
    const waiting = line({ staging: sha('c'), production: sha('a'), approval: { sha: sha('c'), decision: 'ok' } })
    expect(statusOf(waiting)).toMatchObject({ verify: 'pass', production: 'wait' })
    expect(waiting.station).toBe('production')
    const done = line({ staging: sha('c'), production: sha('c'), approval: { sha: sha('c'), decision: 'ok' } })
    expect(done.overall).toBe('done')
    expect(done.station).toBeNull()
  })

  it('승인 없이 운영에 나가면 실패로 표시한다', () => {
    const row = line({ staging: sha('c'), production: sha('c') })
    expect(statusOf(row).verify).toBe('fail')
  })

  it('관측이 끊기면 확인 불가', () => {
    const row = line({ staging: sha('c'), production: sha('c'), approval: { sha: sha('c'), decision: 'ok' }, observedAt: '2026-11-27T23:00:00.000Z' })
    expect(statusOf(row).staging).toBe('unknown')
    expect(row.overall).toBe('unknown')
  })

})

describe('공장 라인 판정 — 자동 검증 (기본)', () => {
  it('staging에 설치된 것이 관측되면 검증을 자동으로 통과하고 운영 배포를 기다린다', () => {
    const row = line({ staging: sha('c'), production: sha('a'), approvalOn: false })
    expect(statusOf(row)).toMatchObject({ staging: 'pass', verify: 'pass', production: 'wait' })
    expect(row.cells.find((c) => c.stage === 'verify')!.text).toBe('자동 검증 통과')
    expect(row.station).toBe('production')
  })

  it('운영까지 설치되면 사람 없이 완료된다', () => {
    const row = line({ staging: sha('c'), production: sha('c'), approvalOn: false })
    expect(statusOf(row).verify).toBe('pass')
    expect(row.overall).toBe('done')
  })

  it('staging에 아직 없으면 검증 대기', () => {
    const row = line({ staging: sha('a'), production: sha('a'), approvalOn: false })
    expect(statusOf(row)).toMatchObject({ staging: 'wait', verify: 'wait' })
    expect(row.station).toBe('staging')
  })

  it('staging 관측이 끊기면 검증도 확인 불가', () => {
    const row = line({ staging: sha('c'), production: sha('c'), approvalOn: false, observedAt: '2026-11-27T23:00:00.000Z' })
    expect(statusOf(row).verify).toBe('unknown')
  })

  it('staging을 거치지 않고 운영에 나갔으면 검증은 해당 없음', () => {
    const row = line({ staging: sha('a'), production: sha('c'), approvalOn: false })
    expect(statusOf(row).verify).toBe('na')
  })
})

describe('저장소별 설정 (repoSettings)', () => {
  const localOnly = { [REPO.toUpperCase()]: { skipStages: ['staging', 'verify', 'production'] as const } } as unknown as MonitorConfig['repoSettings']

  it('배포 단계가 없는 저장소는 CI만 통과하면 완료다 (키 대소문자 무시)', () => {
    for (const approvalOn of [true, false]) {
      const row = line({ repoSettings: localOnly, approvalOn })
      expect(statusOf(row)).toEqual({ dev: 'pass', ci: 'pass', merge: 'pass', staging: 'na', verify: 'na', production: 'na' })
      expect(row.overall).toBe('done')
      expect(row.station).toBeNull()
    }
  })

  it('배포 단계가 없어도 열린 PR은 완료가 아니다', () => {
    const row = line({ repoSettings: localOnly, open: true })
    expect(row.overall).toBe('wait')
    expect(row.station).toBe('merge')
  })

  it('staging만 없으면 검증도 빠지고 운영 설치를 기다린다', () => {
    const rs = { [REPO]: { skipStages: ['staging'] } } as MonitorConfig['repoSettings']
    expect(statusOf(line({ repoSettings: rs }))).toMatchObject({ staging: 'na', verify: 'na', production: 'unknown' })
    const done = line({ repoSettings: rs, production: sha('c') })
    expect(statusOf(done)).toMatchObject({ staging: 'na', verify: 'na', production: 'pass' })
    expect(done.overall).toBe('done')
    // 수동 승인이 켜져 있어도 검증이 없으니 운영 '배포 대기'를 승인 대기로 가리지 않는다
    expect(statusOf(line({ repoSettings: rs, production: sha('a') })).production).toBe('wait')
    // CI를 통과한 열린 PR은 main 병합 단계에서 병합을 기다린다
    const open = line({ repoSettings: rs, open: true })
    expect(open.station).toBe('merge')
    expect(statusOf(open).production).toBe('na')
  })

  it('없는 배포 단계의 환경은 관측 목록에 넣지 않는다', () => {
    const envs = (repoSettings?: MonitorConfig['repoSettings']) => {
      const config = testConfig(repoSettings ? { repoSettings } : {})
      return evaluate({ facts: buildFacts([], config), config, now: NOW }).environments.map((e) => e.env)
    }
    expect(envs()).toEqual(['local', 'staging', 'production'])
    expect(envs(localOnly)).toEqual(['local'])
  })

  it('저장소별 필수 체크 이름을 쓴다', () => {
    const row = line({ repoSettings: { [REPO]: { checks: ['other'] } }, approvalOn: false })
    expect(statusOf(row).ci).toBe('wait')
    expect(statusOf(line({ repoSettings: { [REPO]: { checks: ['ci'] } }, approvalOn: false })).ci).toBe('pass')
  })
})

describe('main 병합 단계', () => {
  const mergeCell = (row: ReturnType<typeof line>) => row.cells.find((c) => c.stage === 'merge')!

  it('CI를 통과한 열린 PR은 병합 대기, 통과 전이면 해당 없음이다', () => {
    const ready = line({ open: true })
    expect(mergeCell(ready)).toMatchObject({ status: 'wait', text: '병합 대기' })
    expect(statusOf(ready)).toMatchObject({ staging: 'na', verify: 'na', production: 'na' })
    expect(ready.station).toBe('merge')
    const notReady = line({ open: true, repoSettings: { [REPO]: { checks: ['other'] } } })
    expect(mergeCell(notReady)).toMatchObject({ status: 'na', text: '미병합' })
    expect(notReady.station).toBe('ci')
  })

  it('병합되면 main에 들어간 커밋을 보여준다', () => {
    const cell = mergeCell(line({}))
    expect(cell.status).toBe('pass')
    expect(cell.text).toBe(`병합 ${cell.sha!.slice(0, 7)}`)
  })

  it('단계 이름이 5개뿐인 예전 설정에서도 단계가 빠지지 않는다', () => {
    const config = testConfig()
    config.glossary.stages = config.glossary.stages.filter((s) => s.key !== 'merge')
    expect(stagesOf(config).map((s) => s.key)).toEqual(STAGE_KEYS)
    expect(stagesOf(config)[2]!.label).toBe('main 병합')
  })
})

describe('CI 러너 대기와 취소', () => {
  /** 체크를 [이름, status, conclusion] 순서대로 받아 CI 칸을 돌려준다 */
  const ci = (...checks: [string, string, string | null][]) => {
    const config = testConfig({ repoSettings: { [REPO]: { checks: ['mac', 'win'] } } })
    const store = openStore(':memory:')
    const ev = (type: string, payload: unknown, at = T) => store.insertEvent({ source: 'resync', dedupKey: `${type}:${Math.random()}`, type, actor: null, repo: REPO, occurredAt: at, receivedAt: T, payload: JSON.stringify(payload) })
    ev('pull_request', { number: 1, title: 'PR', user: { login: 'u' }, head: { ref: 'x', sha: sha('9') }, state: 'open', merged_at: null, merge_commit_sha: null, updated_at: T })
    checks.forEach(([name, status, conclusion], i) => ev('check_run', { id: i, name, status, conclusion, pr_number: 1, pr_sha: sha('9') }, `2026-11-28T00:08:${String(10 + i)}.000Z`))
    const row = evaluate({ facts: buildFacts(store.listEvents(), config), config, now: NOW }).rows[0]!
    const cell = row.cells.find((c) => c.stage === 'ci')!
    return [cell.status, cell.text, row.overall]
  }

  it('큐에만 있으면 러너 대기 중, 하나라도 돌면 실행 중이다', () => {
    expect(ci(['win', 'completed', 'success'], ['mac', 'queued', null])).toEqual(['wait', '러너 대기 중', 'wait'])
    expect(ci(['win', 'in_progress', null], ['mac', 'queued', null])).toEqual(['run', 'CI 실행 중', 'run'])
  })

  it('취소는 실패로 세지 않지만, 진짜 실패를 가리지도 않는다', () => {
    expect(ci(['win', 'completed', 'success'], ['mac', 'completed', 'cancelled'])).toEqual(['unknown', 'CI 취소됨', 'unknown'])
    expect(ci(['win', 'completed', 'failure'], ['mac', 'completed', 'cancelled'])[1]).toBe('CI 실패')
    expect(ci(['win', 'completed', 'failure'], ['mac', 'queued', null])[1]).toBe('CI 실패')
  })

  it('취소된 체크를 다시 실행하면 새 상태를 따른다', () => {
    const base: [string, string, string | null][] = [['win', 'completed', 'success'], ['mac', 'completed', 'cancelled'], ['mac', 'queued', null]]
    expect(ci(...base)[1]).toBe('러너 대기 중')
    expect(ci(...base, ['mac', 'in_progress', null])[1]).toBe('CI 실행 중')
    expect(ci(...base, ['mac', 'completed', 'success'])[1]).toBe('CI 통과')
  })
})

describe('끝난 PR의 남은 CI 기록', () => {
  const MERGED = '2026-11-28T00:00:00.000Z'
  const at = (hours: number) => new Date(Date.parse(MERGED) + hours * 3600_000).toISOString()
  type Check = [name: string, conclusion: string | null, status?: string]
  function judge(opts: { checks: Check[]; now: string; production?: string; observedAt?: string; open?: boolean; noDeploy?: boolean }) {
    const config = testConfig({ repoSettings: { [REPO]: { checks: ['core', 'windows'], ...(opts.noDeploy ? { skipStages: ['staging', 'production'] as const } : {}) } } } as Partial<MonitorConfig>)
    const store = openStore(':memory:')
    const ev = (type: string, payload: unknown, when = MERGED) => store.insertEvent({ source: 'resync', dedupKey: `${type}:${Math.random()}`, type, actor: null, repo: REPO, occurredAt: when, receivedAt: when, payload: JSON.stringify(payload) })
    ev('main_commits', { shas: [sha('c'), sha('b'), sha('a')] })
    ev('pull_request', { number: 1, title: 'PR', user: { login: 'u' }, head: { ref: 'x', sha: sha('9') }, state: opts.open ? 'open' : 'closed', merged_at: opts.open ? null : MERGED, merge_commit_sha: opts.open ? null : sha('b'), updated_at: MERGED })
    opts.checks.forEach(([name, conclusion, status = 'completed'], id) => ev('check_run', { id, name, status, conclusion, pr_number: 1, pr_sha: sha('9') }))
    if (opts.production) for (const env of ['staging', 'production']) ev('observation', { env, sha: opts.production, key_id: 'k' }, opts.observedAt ?? opts.now)
    const row = evaluate({ facts: buildFacts(store.listEvents(), config), config, now: opts.now }).rows[0]!
    store.close()
    return { ci: row.cells[1]!.status, text: row.cells[1]!.text, overall: row.overall, station: row.station }
  }

  it('병합 당시 없던 필수 체크는 24시간 뒤부터 기다리지 않는다', () => {
    const checks: Check[] = [['core', 'success']]
    expect(judge({ checks, now: at(23), noDeploy: true })).toMatchObject({ ci: 'wait', overall: 'wait' })
    expect(judge({ checks, now: at(25), noDeploy: true })).toMatchObject({ ci: 'pass', overall: 'done', station: null })
  })

  it('기록이 있는 체크가 통과하지 않았거나 기록이 전혀 없으면 통과로 보지 않는다', () => {
    expect(judge({ checks: [['core', 'failure']], now: at(25), noDeploy: true }).ci).toBe('fail')
    expect(judge({ checks: [['core', 'cancelled']], now: at(25), noDeploy: true }).ci).toBe('unknown')
    expect(judge({ checks: [['core', 'success'], ['windows', null, 'in_progress']], now: at(25), noDeploy: true }).ci).toBe('run')
    expect(judge({ checks: [], now: at(25), noDeploy: true }).ci).toBe('wait')
    expect(judge({ checks: [['lint', 'success']], now: at(25), noDeploy: true }).ci).toBe('wait')
  })

  it('열린 PR은 오래돼도 빠진 체크를 기다린다', () => {
    expect(judge({ checks: [['core', 'success']], now: at(100), open: true }).ci).toBe('wait')
  })

  it('실패한 채 병합된 PR은 운영에 설치돼야 완료되고, CI 칸에는 실패가 남는다', () => {
    const checks: Check[] = [['core', 'failure'], ['windows', 'success']]
    expect(judge({ checks, now: at(1), production: sha('a') })).toMatchObject({ overall: 'fail', station: 'ci', text: 'CI 실패' })
    expect(judge({ checks, now: at(1), production: sha('c') })).toEqual({ ci: 'fail', text: '실패한 채 병합', overall: 'done', station: null })
    // 운영이 없는 저장소는 나간 것을 확인할 수 없으므로 실패로 남는다
    expect(judge({ checks, now: at(1), noDeploy: true }).overall).toBe('fail')
    // 관측이 끊기면 다시 '실패'가 아니라 '확인 불가'가 된다
    expect(judge({ checks, now: at(5), production: sha('c'), observedAt: at(1) }).overall).toBe('unknown')
  })
})
