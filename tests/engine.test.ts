import { describe, it, expect } from 'vitest'
import { validateConfig } from '../src/server/config'
import { openStore } from '../src/server/db'
import { buildFacts, evaluate } from '../src/server/engine'

const minConfig = {
  title: 'Test',
  repos: ['test/repo'],
  environments: [
    { key: 'local', role: 'dev', host: 'local' },
    { key: 'stg', role: 'staging', host: 'stg' },
    { key: 'prod', role: 'production', host: 'prod' },
  ],
  github: {
    tokenEnv: 'TEST_TOKEN',
    apiBaseUrl: 'https://api.github.com',
    checks: ['ci'],
    automation: { authors: ['bot[bot]'], branches: ['release-*'] },
  },
  freshness: { observationMinutes: 5 },
  collection: { resyncMinutes: 2, pullsPerRepo: 50 },
  ui: { refreshSeconds: 30 },
  glossary: {
    stages: [
      { key: 'dev', label: '개발' },
      { key: 'ci', label: 'CI' },
      { key: 'staging', label: 'Staging' },
      { key: 'verify', label: '사람 확인' },
      { key: 'production', label: '운영' },
    ],
    cell: {
      pass: { label: '통과', icon: '✓' },
      fail: { label: '실패', icon: '✕' },
      run: { label: '진행중', icon: '⚙' },
      wait: { label: '대기', icon: '…' },
      unknown: { label: '?', icon: '?' },
      na: { label: '-', icon: '-' },
    },
    overall: { fail: '실패', run: '진행중', wait: '대기', unknown: '?', done: '완료' },
  },
}

describe('config', () => {
  it('유효한 설정을 검증한다', () => {
    expect(() => validateConfig(minConfig)).not.toThrow()
  })

  it('repos는 비어 있어도 된다 (화면에서 연결한다)', () => {
    expect(() => validateConfig({ ...minConfig, repos: [] })).not.toThrow()
  })

  it('repos가 배열이 아니거나 형식이 틀리면 거부한다', () => {
    expect(() => validateConfig({ ...minConfig, repos: undefined })).toThrow()
    expect(() => validateConfig({ ...minConfig, repos: ['not-a-repo'] })).toThrow()
  })

  it('환경이 빠지면 거부한다', () => {
    expect(() => validateConfig({ ...minConfig, environments: [] })).toThrow()
  })

  it('환경 키가 중복되면 거부한다', () => {
    expect(() => validateConfig({
      ...minConfig,
      environments: [
        { key: 'stg', role: 'staging', host: 'stg' },
        { key: 'stg', role: 'production', host: 'prod' },
        { key: 'local', role: 'dev', host: 'local' },
      ],
    })).toThrow(/key 중복/)
  })

  it('maxClockSkewSeconds가 0이면 거부한다', () => {
    expect(() => validateConfig({ ...minConfig, freshness: { observationMinutes: 5, maxClockSkewSeconds: 0 } })).toThrow()
  })

  it('pullsPerRepo가 양의 정수가 아니면 거부한다', () => {
    expect(() => validateConfig({ ...minConfig, collection: { resyncMinutes: 2, pullsPerRepo: 0 } })).toThrow()
    expect(() => validateConfig({ ...minConfig, collection: { resyncMinutes: 2, pullsPerRepo: 2.5 } })).toThrow()
  })

  it('repoSettings 형식을 검사한다', () => {
    expect(() => validateConfig({ ...minConfig, repoSettings: { 'a/b': { checks: ['x'], skipStages: ['staging', 'verify', 'production'] } } })).not.toThrow()
    expect(() => validateConfig({ ...minConfig, repoSettings: { 'a/b': { skipStages: ['ci'] } } })).toThrow()
    expect(() => validateConfig({ ...minConfig, repoSettings: { 'a/b': { checks: [] } } })).toThrow()
    expect(() => validateConfig({ ...minConfig, repoSettings: { 'not-a-repo': {} } })).toThrow()
  })

  it('apiBaseUrl 끝의 /는 떼어낸다', () => {
    const c = validateConfig({ ...minConfig, github: { ...minConfig.github, apiBaseUrl: 'https://api.github.com/' } })
    expect(c.github.apiBaseUrl).toBe('https://api.github.com')
  })

  it('agents의 secretEnv가 중복되면 거부한다', () => {
    expect(() => validateConfig({
      ...minConfig,
      agents: [
        { keyId: 'stg-key', env: 'stg', secretEnv: 'SAME_SECRET' },
        { keyId: 'prod-key', env: 'prod', secretEnv: 'SAME_SECRET' },
      ],
    })).toThrow(/secretEnv 중복/)
  })
})

describe('db', () => {
  it('이벤트 삽입 · 중복 제거', () => {
    const store = openStore(':memory:')
    const e = {
      source: 'resync' as const,
      dedupKey: 'test:1',
      type: 'pull_request',
      actor: 'user',
      repo: 'test/repo',
      occurredAt: '2026-01-01T00:00:00Z',
      receivedAt: '2026-01-01T00:00:00Z',
      payload: '{}',
    }
    const r1 = store.insertEvent(e)
    expect(r1.duplicate).toBe(false)
    expect(r1.id).toBeGreaterThan(0)

    const r2 = store.insertEvent(e)
    expect(r2.duplicate).toBe(true)
    expect(r2.id).toBeNull()

    expect(store.listEvents()).toHaveLength(1)
    store.close()
  })

  it('손상된 페이로드가 있어도 목록 조회가 터지지 않는다', () => {
    const store = openStore(':memory:')
    store.insertEvent({
      source: 'resync',
      dedupKey: 'broken:1',
      type: 'pull_request',
      actor: 'user',
      repo: 'test/repo',
      occurredAt: '2026-01-01T00:00:00Z',
      receivedAt: '2026-01-01T00:00:00Z',
      payload: '{broken json',
    })
    const events = store.listEvents()
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toEqual({})
    store.close()
  })

  it('pruneEvents는 승인·배포 이벤트를 지우지 않는다', () => {
    const store = openStore(':memory:')
    const old = '2025-08-01T00:00:00Z'
    const recent = '2026-01-01T00:00:00Z'
    const insert = (type: string, at: string, dedup: string) => store.insertEvent({
      source: 'resync', dedupKey: dedup, type, actor: null, repo: 'test/repo',
      occurredAt: at, receivedAt: at, payload: '{}',
    })
    insert('approval', old, 'appr:old')
    insert('deployment', old, 'depl:old')
    insert('pull_request', old, 'pr:old')
    insert('check_run', old, 'check:old')
    insert('pull_request', recent, 'pr:new')

    // 오래된 PR·체크만 지우고, 승인(결정 기록)과 배포(설치 근거)는 남긴다
    expect(store.pruneEvents('2025-12-01T00:00:00Z')).toBe(2)
    const types = store.listEvents().map((e) => e.type)
    expect(types).toContain('approval')
    expect(types).toContain('deployment')
    expect(types).not.toContain('check_run')
    expect(store.listEvents()).toHaveLength(3)
    store.close()
  })
})

describe('engine', () => {
  it('열린 PR을 개발 중으로 판정한다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()

    store.insertEvent({
      source: 'resync',
      dedupKey: 'pr:test/repo#1:abc:now',
      type: 'pull_request',
      actor: 'dev',
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        number: 1,
        title: 'Test PR',
        user: { login: 'dev' },
        head: { ref: 'feat/test', sha: 'abc123' },
        html_url: null,
        state: 'open',
        merged_at: null,
        updated_at: now,
      }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[0]!.status).toBe('run') // dev = 개발 중
    expect(result.rows[0]!.overall).toBe('wait') // CI 대기
    store.close()
  })

  it('행에 open 플래그를 담는다 (열린 PR true, 병합된 PR false)', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()

    const prEvent = (number: number, merged: boolean) => ({
      source: 'resync' as const,
      dedupKey: `pr:test/repo#${number}`,
      type: 'pull_request' as const,
      actor: 'dev',
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        number,
        title: `PR ${number}`,
        user: { login: 'dev' },
        head: { ref: `feat/${number}`, sha: `sha${number}` },
        html_url: null,
        state: merged ? 'closed' : 'open',
        merged_at: merged ? now : null,
        merge_commit_sha: merged ? `merge${number}` : null,
        updated_at: now,
      }),
    })
    store.insertEvent(prEvent(1, false))
    store.insertEvent(prEvent(2, true))

    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    expect(result.rows).toHaveLength(2)
    const byNumber = new Map(result.rows.map((r) => [r.number, r]))
    expect(byNumber.get(1)!.open).toBe(true)
    expect(byNumber.get(2)!.open).toBe(false)
    store.close()
  })

  it('CI 통과한 PR을 올바르게 판정한다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()
    const sha = 'abc123'

    store.insertEvent({
      source: 'resync',
      dedupKey: 'pr:test/repo#2:abc:now',
      type: 'pull_request',
      actor: 'dev',
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        number: 2,
        title: 'Test PR 2',
        user: { login: 'dev' },
        head: { ref: 'feat/test2', sha },
        html_url: null,
        state: 'open',
        merged_at: null,
        updated_at: now,
      }),
    })

    store.insertEvent({
      source: 'resync',
      dedupKey: 'check:test/repo:100:completed:success',
      type: 'check_run',
      actor: null,
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        id: 100,
        name: 'ci',
        status: 'completed',
        conclusion: 'success',
        pr_number: 2,
        pr_sha: sha,
      }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[1]!.status).toBe('pass') // CI 통과
    store.close()
  })

  it('CI 실패를 감지한다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()
    const sha = 'def456'

    store.insertEvent({
      source: 'resync',
      dedupKey: 'pr:test/repo#3',
      type: 'pull_request',
      actor: 'dev',
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        number: 3, title: 'Fail PR', user: { login: 'dev' },
        head: { ref: 'feat/fail', sha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })

    store.insertEvent({
      source: 'resync',
      dedupKey: 'check:test/repo:200:completed:failure',
      type: 'check_run',
      actor: null,
      repo: 'test/repo',
      occurredAt: now,
      receivedAt: now,
      payload: JSON.stringify({
        id: 200, name: 'ci', status: 'completed', conclusion: 'failure',
        pr_number: 3, pr_sha: sha,
      }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows[0]!.cells[1]!.status).toBe('fail')
    expect(result.rows[0]!.overall).toBe('fail')
    store.close()
  })

  it('수동 승인: OK 뒤 NG가 오면 반려가 된다', () => {
    const store = openStore(':memory:')
    const config = validateConfig({ ...minConfig, approval: { enabled: true, env: 'stg', approvers: [] } })
    const now = new Date().toISOString()
    const mergeSha = 'deadbeef'

    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#4', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 4, title: 'Approval PR', user: { login: 'dev' },
        head: { ref: 'feat/approval', sha: 'abc123' }, html_url: null,
        state: 'closed', merged_at: now, merge_commit_sha: mergeSha, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'approval:test/repo#4:ok', type: 'approval',
      actor: 'approver1', repo: 'test/repo',
      occurredAt: '2026-01-01T00:00:00Z', receivedAt: '2026-01-01T00:00:00Z',
      payload: JSON.stringify({ env: 'stg', sha: mergeSha, decision: 'ok', comment: null }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'approval:test/repo#4:ng', type: 'approval',
      actor: 'approver2', repo: 'test/repo',
      occurredAt: '2026-01-01T00:01:00Z', receivedAt: '2026-01-01T00:01:00Z',
      payload: JSON.stringify({ env: 'stg', sha: mergeSha, decision: 'ng', comment: null }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[3]!.status).toBe('fail') // verify = 반려
    expect(result.rows[0]!.cells[3]!.text).toContain('반려')
    store.close()
  })

  it('수동 승인: NG 뒤 OK가 오면 승인된다', () => {
    const store = openStore(':memory:')
    const config = validateConfig({ ...minConfig, approval: { enabled: true, env: 'stg', approvers: [] } })
    const now = new Date().toISOString()
    const mergeSha = 'deadbeef'

    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#5', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 5, title: 'Approval PR 2', user: { login: 'dev' },
        head: { ref: 'feat/approval2', sha: 'abc123' }, html_url: null,
        state: 'closed', merged_at: now, merge_commit_sha: mergeSha, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'approval:test/repo#5:ng', type: 'approval',
      actor: 'approver1', repo: 'test/repo',
      occurredAt: '2026-01-01T00:00:00Z', receivedAt: '2026-01-01T00:00:00Z',
      payload: JSON.stringify({ env: 'stg', sha: mergeSha, decision: 'ng', comment: null }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'approval:test/repo#5:ok', type: 'approval',
      actor: 'approver2', repo: 'test/repo',
      occurredAt: '2026-01-01T00:01:00Z', receivedAt: '2026-01-01T00:01:00Z',
      payload: JSON.stringify({ env: 'stg', sha: mergeSha, decision: 'ok', comment: null }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[3]!.status).toBe('pass') // verify = 승인 완료
    expect(result.rows[0]!.cells[3]!.text).toContain('승인 완료')
    expect(result.rows[0]!.cells[3]!.text).toContain('approver2')
    store.close()
  })

  it('새 push 뒤에는 예전 HEAD의 CI 통과가 남지 않는다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()
    const oldSha = 'abc123'
    const newSha = 'def456'

    // 예전 HEAD로 CI 통과
    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#6:old', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 6, title: 'Push PR', user: { login: 'dev' },
        head: { ref: 'feat/push', sha: oldSha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'check:test/repo#6:old', type: 'check_run',
      actor: null, repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({ id: 600, name: 'ci', status: 'completed', conclusion: 'success', pr_number: 6, pr_sha: oldSha }),
    })
    // 새 커밋을 push — 새 체크는 아직 안 옴
    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#6:new', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 6, title: 'Push PR', user: { login: 'dev' },
        head: { ref: 'feat/push', sha: newSha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[1]!.status).toBe('wait') // CI 대기, 예전 통과가 아님
    store.close()
  })

  it('새 HEAD에 새 체크가 오면 CI 통과로 판정한다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()
    const oldSha = 'abc123'
    const newSha = 'def456'

    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#7:old', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 7, title: 'Push PR 2', user: { login: 'dev' },
        head: { ref: 'feat/push2', sha: oldSha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#7:new', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 7, title: 'Push PR 2', user: { login: 'dev' },
        head: { ref: 'feat/push2', sha: newSha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'check:test/repo#7:new', type: 'check_run',
      actor: null, repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({ id: 700, name: 'ci', status: 'completed', conclusion: 'success', pr_number: 7, pr_sha: newSha }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[1]!.status).toBe('pass')
    store.close()
  })

  it('자동화 브랜치 판정은 대소문자를 구분하지 않는다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()

    for (const [num, branch] of [[20, 'Release-foo'], [21, 'RELEASE-bar']] as const) {
      store.insertEvent({
        source: 'resync', dedupKey: `pr:test/repo#${num}`, type: 'pull_request',
        actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
        payload: JSON.stringify({
          number: num, title: `PR ${num}`, user: { login: 'dev' },
          head: { ref: branch, sha: `sha-${num}` }, html_url: null,
          state: 'open', merged_at: null, updated_at: now,
        }),
      })
    }

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(2)
    for (const row of result.rows) expect(row.automated).toContain('브랜치')
    store.close()
  })

  it('GitHub 배포 기록은 오래돼도 설치 근거로 남는다 (에이전트 없을 때 폴백)', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const mergeSha = 'deadbeef'
    const now = '2026-06-01T00:00:00Z'

    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#22', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 22, title: 'Deploy PR', user: { login: 'dev' },
        head: { ref: 'feat/deploy', sha: 'abc123' }, html_url: null,
        state: 'closed', merged_at: now, merge_commit_sha: mergeSha, updated_at: now,
      }),
    })
    // 5개월 전 성공 배포 기록 — 에이전트 관측이 아니므로 신선도 제한을 받지 않는다
    store.insertEvent({
      source: 'resync', dedupKey: 'deploy:test/repo:1', type: 'deployment',
      actor: null, repo: 'test/repo',
      occurredAt: '2026-01-01T00:00:00Z', receivedAt: '2026-01-01T00:00:00Z',
      payload: JSON.stringify({ id: 1, sha: mergeSha, environment: 'stg' }),
    })

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.cells[2]!.status).toBe('pass') // staging 설치됨
    store.close()
  })

  it('공장 현황을 계산한다', () => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()

    // 2개 PR — 하나는 CI 실패, 하나는 CI 진행중
    for (const [num, conclusion, status] of [[10, 'failure', 'completed'], [11, null, 'in_progress']] as const) {
      const sha = `sha-${num}`
      store.insertEvent({
        source: 'resync', dedupKey: `pr:test/repo#${num}`, type: 'pull_request',
        actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
        payload: JSON.stringify({ number: num, title: `PR ${num}`, user: { login: 'dev' }, head: { ref: `b${num}`, sha }, html_url: null, state: 'open', merged_at: null, updated_at: now }),
      })
      store.insertEvent({
        source: 'resync', dedupKey: `check:test/repo:${num}00`, type: 'check_run',
        actor: null, repo: 'test/repo', occurredAt: now, receivedAt: now,
        payload: JSON.stringify({ id: num * 100, name: 'ci', status, conclusion, pr_number: num, pr_sha: sha }),
      })
    }

    const facts = buildFacts(store.listEvents(), config)
    const result = evaluate({ facts, config, now })

    expect(result.factory.totalPRs).toBe(2)
    expect(result.factory.stages[1]!.failCount).toBe(1) // CI 단계 실패 1
    expect(result.factory.stages[1]!.runCount).toBe(1)   // CI 단계 가동 1
    store.close()
  })
})

describe('C3: 끊긴 관측은 GitHub 배포 기록으로 폴백한다', () => {
  const agentsConfig = () => validateConfig({
    ...minConfig,
    agents: [
      { keyId: 'stg-key', env: 'stg', secretEnv: 'STG_SECRET' },
      { keyId: 'prod-key', env: 'prod', secretEnv: 'PROD_SECRET' },
    ],
  })
  const ev = (store: ReturnType<typeof openStore>, type: string, payload: unknown, at: string, dedup: string, actor: string | null = null) => store.insertEvent({
    source: 'resync', dedupKey: dedup, type, actor, repo: 'test/repo',
    occurredAt: at, receivedAt: at, payload: JSON.stringify(payload),
  })

  it('관측이 끊겼으면 GitHub 배포 기록으로 폴백한다 (source github, fresh)', () => {
    const store = openStore(':memory:')
    const config = agentsConfig()
    const mergeSha = 'deadbeef'
    const now = '2026-01-01T02:00:00Z'
    ev(store, 'pull_request', {
      number: 30, title: 'Fallback PR', user: { login: 'dev' },
      head: { ref: 'feat/fallback', sha: 'abc123' }, html_url: null,
      state: 'closed', merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: mergeSha, updated_at: now,
    }, now, 'pr:test/repo#30', 'dev')
    // 2시간 전 staging 관측 — 신선도 5분을 넘겨 stale이다
    ev(store, 'observation', { env: 'stg', sha: mergeSha, key_id: 'stg-key' }, '2026-01-01T00:00:00Z', 'obs:stale')
    // 1분 전 GitHub 성공 배포
    ev(store, 'deployment', { id: 1, sha: mergeSha, environment: 'stg' }, '2026-01-01T01:59:00Z', 'deploy:1')

    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    const env = result.environments.find((e) => e.env === 'stg')!
    expect(env.source).toBe('github')
    expect(env.fresh).toBe(true)
    expect(result.rows[0]!.cells[2]!.status).toBe('pass') // staging 설치됨
    store.close()
  })

  it('관측이 신선하면 배포 기록보다 관측을 우선한다', () => {
    const store = openStore(':memory:')
    const config = agentsConfig()
    const now = '2026-01-01T02:00:00Z'
    ev(store, 'observation', { env: 'stg', sha: 'a'.repeat(40), key_id: 'stg-key' }, '2026-01-01T01:59:00Z', 'obs:fresh')
    ev(store, 'deployment', { id: 1, sha: 'b'.repeat(40), environment: 'stg' }, '2026-01-01T01:58:00Z', 'deploy:1')

    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    const env = result.environments.find((e) => e.env === 'stg')!
    expect(env.source).toBe('agent')
    expect(env.sha).toBe('a'.repeat(40))
    expect(env.fresh).toBe(true)
    store.close()
  })

  it('관측이 끊겼고 배포 기록도 없으면 관측 끊김으로 남는다', () => {
    const store = openStore(':memory:')
    const config = agentsConfig()
    const now = '2026-01-01T02:00:00Z'
    ev(store, 'observation', { env: 'stg', sha: 'a'.repeat(40), key_id: 'stg-key' }, '2026-01-01T00:00:00Z', 'obs:stale')

    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    const env = result.environments.find((e) => e.env === 'stg')!
    expect(env.source).toBe('agent')
    expect(env.fresh).toBe(false)
    store.close()
  })
})

describe('C6: merge_commit_sha가 null인 병합 PR의 폴백', () => {
  const mergedNullPr = (store: ReturnType<typeof openStore>, at: string) => store.insertEvent({
    source: 'resync', dedupKey: 'pr:test/repo#40', type: 'pull_request',
    actor: 'dev', repo: 'test/repo', occurredAt: at, receivedAt: at,
    payload: JSON.stringify({
      number: 40, title: 'Null merge PR', user: { login: 'dev' },
      head: { ref: 'feat/nullmerge', sha: 'abc123' }, html_url: null,
      state: 'closed', merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: null, updated_at: at,
    }),
  })
  const observe = (store: ReturnType<typeof openStore>, sha: string, at: string) => store.insertEvent({
    source: 'resync', dedupKey: `obs:${sha}`, type: 'observation',
    actor: null, repo: 'test/repo', occurredAt: at, receivedAt: at,
    payload: JSON.stringify({ env: 'stg', sha, key_id: 'stg-key' }),
  })
  const stagingOf = (store: ReturnType<typeof openStore>, now: string) => {
    const config = validateConfig(minConfig)
    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    return result.rows[0]!.cells.find((c) => c.stage === 'staging')!
  }

  it('병합 이후 수집된 기본 브랜치 tip을 병합 커밋으로 쓴다', () => {
    const store = openStore(':memory:')
    mergedNullPr(store, '2026-01-01T01:00:00Z')
    // 병합(00:00) 이후 수집된 main 이력 — tip이 곧 병합 커밋이다
    store.insertEvent({
      source: 'resync', dedupKey: 'commits:1', type: 'main_commits',
      actor: null, repo: 'test/repo', occurredAt: '2026-01-01T01:00:00Z', receivedAt: '2026-01-01T01:00:00Z',
      payload: JSON.stringify({ branch: 'main', shas: ['deadbeef', 'older001'] }),
    })
    observe(store, 'deadbeef', '2026-01-01T01:00:00Z')
    expect(stagingOf(store, '2026-01-01T01:02:00Z')).toMatchObject({ status: 'pass', text: 'Staging 설치됨' })
    store.close()
  })

  it('체크 이벤트의 head SHA를 병합 커밋으로 쓴다', () => {
    const store = openStore(':memory:')
    mergedNullPr(store, '2026-01-01T01:00:00Z')
    store.insertEvent({
      source: 'resync', dedupKey: 'check:40', type: 'check_run',
      actor: null, repo: 'test/repo', occurredAt: '2026-01-01T00:30:00Z', receivedAt: '2026-01-01T00:30:00Z',
      payload: JSON.stringify({ id: 4000, name: 'ci', status: 'completed', conclusion: 'success', pr_number: 40, pr_sha: 'abc123' }),
    })
    observe(store, 'abc123', '2026-01-01T01:00:00Z')
    expect(stagingOf(store, '2026-01-01T01:02:00Z')).toMatchObject({ status: 'pass', text: 'Staging 설치됨' })
    store.close()
  })

  it('폴백할 근거가 없으면 기존대로 병합 커밋 모름(unknown)이다', () => {
    const store = openStore(':memory:')
    mergedNullPr(store, '2026-01-01T01:00:00Z')
    observe(store, 'deadbeef', '2026-01-01T01:00:00Z')
    expect(stagingOf(store, '2026-01-01T01:02:00Z')).toMatchObject({ status: 'unknown', text: '병합 커밋 모름' })
    store.close()
  })

  it('병합 전에 수집된 기본 브랜치 tip은 병합 커밋으로 쓰지 않는다', () => {
    const store = openStore(':memory:')
    mergedNullPr(store, '2026-01-01T01:00:00Z')
    // 병합(00:00) 전에 수집된 이력 — tip은 병합 커밋이 아니다
    store.insertEvent({
      source: 'resync', dedupKey: 'commits:1', type: 'main_commits',
      actor: null, repo: 'test/repo', occurredAt: '2025-12-31T23:00:00Z', receivedAt: '2025-12-31T23:00:00Z',
      payload: JSON.stringify({ branch: 'main', shas: ['deadbeef', 'older001'] }),
    })
    observe(store, 'deadbeef', '2026-01-01T01:00:00Z')
    expect(stagingOf(store, '2026-01-01T01:02:00Z')).toMatchObject({ status: 'unknown', text: '병합 커밋 모름' })
    store.close()
  })
})

describe('커밋 이력 합집합: 최신 100개 창을 벗어난 설치·병합 커밋도 판단한다', () => {
  // 라이브 사례: staging 관측이 끊겨 설치 SHA가 최신 100개 창 밖으로
  // 밀려나자, 병합 PR 218건이 전부 '커밋 이력 밖' 확인 불가가 됐다.
  // 수집본들을 합치면 오래된 수집본에만 있는 커밋도 판단할 수 있다.
  const mergedPr = (store: ReturnType<typeof openStore>, mergeSha: string | null) => store.insertEvent({
    source: 'resync', dedupKey: 'pr:test/repo#40', type: 'pull_request',
    actor: 'dev', repo: 'test/repo', occurredAt: '2026-01-01T01:00:00Z', receivedAt: '2026-01-01T01:00:00Z',
    payload: JSON.stringify({
      number: 40, title: 'Union PR', user: { login: 'dev' },
      head: { ref: 'feat/union', sha: 'abc123' }, html_url: null,
      state: 'closed', merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: mergeSha, updated_at: '2026-01-01T01:00:00Z',
    }),
  })
  const commits = (store: ReturnType<typeof openStore>, dedup: string, shas: string[], at: string) => store.insertEvent({
    source: 'resync', dedupKey: dedup, type: 'main_commits',
    actor: null, repo: 'test/repo', occurredAt: at, receivedAt: at,
    payload: JSON.stringify({ branch: 'main', shas }),
  })
  const observe = (store: ReturnType<typeof openStore>, sha: string, at: string) => store.insertEvent({
    source: 'resync', dedupKey: `obs:${sha}`, type: 'observation',
    actor: null, repo: 'test/repo', occurredAt: at, receivedAt: at,
    payload: JSON.stringify({ env: 'stg', sha, key_id: 'stg-key' }),
  })
  const stagingOf = (store: ReturnType<typeof openStore>, now: string) => {
    const config = validateConfig(minConfig)
    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    return result.rows[0]!.cells.find((c) => c.stage === 'staging')!
  }
  // 오래된 수집본에만 있는 병합 커밋 + 최신 tip 설치(신선한 관측) → 통과
  const setup = (store: ReturnType<typeof openStore>, mergeSha: string | null, installedSha: string) => {
    mergedPr(store, mergeSha)
    commits(store, 'commits:old', ['tipOld', 'merge001', 'older001'], '2026-01-01T01:00:00Z')
    commits(store, 'commits:new', ['tipNew', 'newer001', 'newer002'], '2026-01-01T02:00:00Z')
    observe(store, installedSha, '2026-01-01T02:00:00Z')
  }

  it('병합 커밋이 오래된 수집본에만 있어도 설치됨으로 판단한다', () => {
    const store = openStore(':memory:')
    setup(store, 'merge001', 'tipNew')
    expect(stagingOf(store, '2026-01-01T02:02:00Z')).toMatchObject({ status: 'pass', text: 'Staging 설치됨' })
    store.close()
  })

  it('설치 SHA가 오래된 수집본에만 있어도 설치됨으로 판단한다', () => {
    const store = openStore(':memory:')
    setup(store, 'merge001', 'tipOld')
    expect(stagingOf(store, '2026-01-01T02:02:00Z')).toMatchObject({ status: 'pass', text: 'Staging 설치됨' })
    store.close()
  })

  it('설치 SHA보다 병합 커밋이 더 새로우면 배포 대기로 판단한다 (순서 유지)', () => {
    const store = openStore(':memory:')
    setup(store, 'merge001', 'older001')
    expect(stagingOf(store, '2026-01-01T02:02:00Z')).toMatchObject({ status: 'wait', text: 'Staging 배포 대기' })
    store.close()
  })

  it('어떤 수집본에도 없는 병합 커밋은 여전히 커밋 이력 밖(확인 불가)이다', () => {
    const store = openStore(':memory:')
    setup(store, 'neverSeen', 'tipNew')
    expect(stagingOf(store, '2026-01-01T02:02:00Z')).toMatchObject({ status: 'unknown', text: '커밋 이력 밖' })
    store.close()
  })
})

describe('C7: 미분류 CI 완료 결론 처리', () => {
  it.each([
    // 결론 → CI 셀 상태·문구. action_required/startup_failure는 실패,
    // 그 밖의 미분류 완료 결론은 unknown + 결론 표시로 구분한다.
    { conclusion: 'action_required', status: 'fail', text: 'CI 실패' },
    { conclusion: 'startup_failure', status: 'fail', text: 'CI 실패' },
    { conclusion: 'failure', status: 'fail', text: 'CI 실패' },
    { conclusion: 'cancelled', status: 'unknown', text: 'CI 취소됨' },
    { conclusion: 'stale', status: 'unknown', text: 'CI 확인 불가 (stale)' },
    { conclusion: null, status: 'unknown', text: 'CI 확인 불가 (결론 없음)' },
    { conclusion: 'success', status: 'pass', text: 'CI 통과' },
    { conclusion: 'skipped', status: 'pass', text: 'CI 통과' },
  ])('결론 $conclusion → $status / $text', ({ conclusion, status, text }) => {
    const store = openStore(':memory:')
    const config = validateConfig(minConfig)
    const now = new Date().toISOString()
    const sha = 'abc123'
    store.insertEvent({
      source: 'resync', dedupKey: 'pr:test/repo#50', type: 'pull_request',
      actor: 'dev', repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({
        number: 50, title: 'CI 결론 PR', user: { login: 'dev' },
        head: { ref: 'feat/ci', sha }, html_url: null,
        state: 'open', merged_at: null, updated_at: now,
      }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'check:test/repo:5000', type: 'check_run',
      actor: null, repo: 'test/repo', occurredAt: now, receivedAt: now,
      payload: JSON.stringify({ id: 5000, name: 'ci', status: 'completed', conclusion, pr_number: 50, pr_sha: sha }),
    })

    const result = evaluate({ facts: buildFacts(store.listEvents(), config), config, now })
    expect(result.rows[0]!.cells[1]).toMatchObject({ status, text })
    store.close()
  })
})
