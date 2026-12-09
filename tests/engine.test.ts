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
