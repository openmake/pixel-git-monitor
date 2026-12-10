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
