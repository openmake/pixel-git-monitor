import { describe, it, expect } from 'vitest'
import { startServer, testConfig, REPO } from './helpers'
import { openStore, type Store } from '../src/server/db'
import { buildFacts, evaluate } from '../src/server/engine'
import { FAILED_CHECK_RECHECK_EVERY, RATE_LIMIT_BACKOFF_MS, resyncRepo, type GithubReader } from '../src/server/resync'

const AT = '2026-01-01T00:00:00Z'
const hex = (n: number) => n.toString(16).padStart(40, '0')

function pr(number: number, head: string, state: 'open' | 'closed', updatedAt = AT) {
  return {
    number,
    title: `PR ${number}`,
    user: { login: 'user' },
    head: { ref: `branch-${number}`, sha: head },
    html_url: `https://github.com/${REPO}/pull/${number}`,
    state,
    merged_at: state === 'closed' ? updatedAt : null,
    merge_commit_sha: state === 'closed' ? hex(number + 10_000) : null,
    updated_at: updatedAt,
    created_at: AT,
  }
}

function checkRun(id: number) {
  return {
    id,
    name: 'ci',
    status: 'completed',
    conclusion: 'success',
    started_at: AT,
    completed_at: AT,
    html_url: '',
  }
}

function seedPR(store: Store, p: ReturnType<typeof pr>) {
  store.insertEvent({
    source: 'resync',
    dedupKey: `pr:${REPO}#${p.number}:${p.head.sha}:${p.updated_at}`,
    type: 'pull_request',
    actor: p.user.login,
    repo: REPO,
    occurredAt: p.updated_at,
    receivedAt: AT,
    payload: JSON.stringify(p),
  })
}

function seedCheck(store: Store, number: number, sha: string, run = checkRun(number + 20_000)) {
  store.insertEvent({
    source: 'resync',
    dedupKey: `check:${REPO}:${run.id}:${run.status}:${run.conclusion ?? ''}`,
    type: 'check_run',
    actor: null,
    repo: REPO,
    occurredAt: run.completed_at ?? run.started_at ?? AT,
    receivedAt: AT,
    payload: JSON.stringify({ ...run, pr_number: number, pr_sha: sha }),
  })
}

function fakeReader(pulls: unknown[]) {
  const checkCalls: string[] = []
  const ids = new Map<string, number>()
  let nextId = 1
  const reader: GithubReader = {
    async fetchJson(url) {
      const u = new URL(url)
      if (u.pathname.endsWith('/check-runs')) {
        const sha = u.pathname.split('/')[5]!
        checkCalls.push(sha)
        if (!ids.has(sha)) ids.set(sha, nextId++)
        return { ok: true, status: 200, data: { check_runs: [checkRun(ids.get(sha)!)] } }
      }
      if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: pulls }
      if (u.pathname.endsWith('/releases')) return { ok: true, status: 200, data: [] }
      if (u.pathname.endsWith('/deployments')) return { ok: true, status: 200, data: [] }
      if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
      if (u.pathname.endsWith('/commits')) return { ok: true, status: 200, data: [{ sha: hex(99_999) }] }
      return { ok: false, status: 404, data: { message: 'not found' } }
    },
  }
  return { reader, checkCalls }
}

function run(store: Store, config: ReturnType<typeof testConfig>, reader: GithubReader) {
  return resyncRepo({ store, config, reader, now: () => new Date(AT) }, REPO)
}

describe('resync check collection', () => {
  it('stored PR that is no longer on the first pull page gets its CI checks backfilled', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const old = pr(1, hex(1), 'closed', '2025-12-01T00:00:00Z')
    seedPR(store, old)
    const current = pr(2, hex(2), 'closed')
    const { reader, checkCalls } = fakeReader([current])

    expect(await run(store, config, reader)).toEqual({ ok: true })
    expect(checkCalls).toContain(old.head.sha)

    const facts = buildFacts(store.listEvents(), config)
    const row = evaluate({ facts, config, now: AT }).rows.find((r) => r.number === old.number)!
    expect(row.cells.find((c) => c.stage === 'ci')).toMatchObject({ status: 'pass', text: 'CI 통과' })
    store.close()
  })

  it('spends the 20-request budget on unchecked PRs beyond position 20 instead of rechecking the same ones', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const pulls = Array.from({ length: 30 }, (_, i) => pr(100 + i, hex(100 + i), 'closed'))
    const { reader, checkCalls } = fakeReader(pulls)

    await run(store, config, reader)
    expect(checkCalls).toHaveLength(20)
    await run(store, config, reader)
    expect(checkCalls).toHaveLength(30)

    const checked = new Set(
      store.listEvents()
        .filter((e) => e.type === 'check_run')
        .map((e) => (e.payload as { pr_number: number }).pr_number),
    )
    expect(checked.size).toBe(30)
    store.close()
  })

  it('does not re-fetch a merged PR whose required checks are already complete', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const merged = pr(5, hex(5), 'closed')
    seedPR(store, merged)
    seedCheck(store, merged.number, merged.head.sha)
    const { reader, checkCalls } = fakeReader([merged])

    await run(store, config, reader)
    expect(checkCalls).toEqual([])
    store.close()
  })

  it('refreshes an open PR even when it is beyond position 20 and its checks are complete', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const pulls = Array.from({ length: 30 }, (_, i) => pr(200 + i, hex(200 + i), i === 25 ? 'open' : 'closed'))
    for (const p of pulls) {
      seedPR(store, p)
      seedCheck(store, p.number, p.head.sha)
    }
    const { reader, checkCalls } = fakeReader(pulls)

    await run(store, config, reader)
    expect(checkCalls).toEqual([pulls[25]!.head.sha])
    store.close()
  })
})

describe('resync deployment collection', () => {
  type Deployment = { id: number; sha: string; environment: string; created_at: string }

  function deploymentReader(deployments: Deployment[], statuses: Record<number, { state: string; updated_at: string }>) {
    const statusCalls: number[] = []
    const reader: GithubReader = {
      async fetchJson(url) {
        const u = new URL(url)
        if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: [] }
        if (u.pathname.endsWith('/releases')) return { ok: true, status: 200, data: [] }
        if (u.pathname.endsWith('/deployments')) return { ok: true, status: 200, data: deployments }
        if (u.pathname.endsWith('/statuses')) {
          const id = Number(u.pathname.split('/')[5])
          statusCalls.push(id)
          const st = statuses[id]
          return { ok: true, status: 200, data: st ? [st] : [] }
        }
        if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
        if (u.pathname.endsWith('/commits')) return { ok: true, status: 200, data: [{ sha: hex(99_999) }] }
        return { ok: false, status: 404, data: { message: 'not found' } }
      },
    }
    return { reader, statusCalls }
  }

  function deploymentEvents(store: Store) {
    return store.listEvents().filter((e) => e.type === 'deployment')
  }

  it('최신 배포가 실패하면 이전 성공 배포를 설치 근거로 쓴다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const deployments = [
      { id: 1, sha: hex(11), environment: 'staging', created_at: '2026-01-01T00:00:00Z' },
      { id: 2, sha: hex(22), environment: 'staging', created_at: '2026-01-01T01:00:00Z' },
    ]
    const { reader, statusCalls } = deploymentReader(deployments, {
      1: { state: 'success', updated_at: '2026-01-01T00:00:00Z' },
      2: { state: 'failure', updated_at: '2026-01-01T01:00:00Z' },
    })

    expect(await run(store, config, reader)).toEqual({ ok: true })
    expect(statusCalls).toEqual([2, 1])
    const events = deploymentEvents(store)
    expect(events).toHaveLength(1)
    expect((events[0]!.payload as { sha: string }).sha).toBe(hex(11))
    store.close()
  })

  it('최근 배포가 모두 실패하면 배포 근거를 남기지 않는다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const deployments = [
      { id: 1, sha: hex(11), environment: 'staging', created_at: '2026-01-01T00:00:00Z' },
      { id: 2, sha: hex(22), environment: 'staging', created_at: '2026-01-01T01:00:00Z' },
    ]
    const { reader } = deploymentReader(deployments, {
      1: { state: 'failure', updated_at: '2026-01-01T00:00:00Z' },
      2: { state: 'failure', updated_at: '2026-01-01T01:00:00Z' },
    })

    expect(await run(store, config, reader)).toEqual({ ok: true })
    expect(deploymentEvents(store)).toHaveLength(0)
    store.close()
  })

  it('반환 순서가 뒤섞여도 생성 시각이 가장 최근인 성공 배포를 쓴다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    // API가 오래된 것부터 반환해도, 생성 시각 기준 최신 성공 배포를 골라야 한다
    const deployments = [
      { id: 1, sha: hex(11), environment: 'staging', created_at: '2026-01-01T00:00:00Z' },
      { id: 3, sha: hex(33), environment: 'staging', created_at: '2026-01-01T02:00:00Z' },
    ]
    const { reader, statusCalls } = deploymentReader(deployments, {
      1: { state: 'success', updated_at: '2026-01-01T00:00:00Z' },
      3: { state: 'success', updated_at: '2026-01-01T02:00:00Z' },
    })

    expect(await run(store, config, reader)).toEqual({ ok: true })
    expect(statusCalls).toEqual([3])
    const events = deploymentEvents(store)
    expect(events).toHaveLength(1)
    expect((events[0]!.payload as { sha: string }).sha).toBe(hex(33))
    store.close()
  })
})

describe('resync check budget fairness and commit history', () => {
  it('열린 PR이 20개를 넘어도 닫힌 PR의 CI가 차례를 받는다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const pulls = [
      ...Array.from({ length: 25 }, (_, i) => pr(300 + i, hex(300 + i), 'open')),
      pr(400, hex(400), 'closed'),
    ]
    const { reader, checkCalls } = fakeReader(pulls)

    await run(store, config, reader)
    expect(checkCalls).toHaveLength(20)
    expect(checkCalls).toContain(hex(400))
    store.close()
  })

  it('열린 PR이 25개면 두 회차에 걸쳐 21~25번째 PR도 조회된다 (라운드로빈)', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const pulls = Array.from({ length: 25 }, (_, i) => pr(500 + i, hex(500 + i), 'open'))
    const { reader, checkCalls } = fakeReader(pulls)

    await run(store, config, reader)
    expect(checkCalls).toHaveLength(20)
    await run(store, config, reader)
    // 1회차에 앞 20개만 봤다면 2회차에는 뒤 5개가 반드시 포함돼야 한다
    expect(new Set(checkCalls).size).toBe(25)
    for (let i = 20; i < 25; i++) expect(checkCalls).toContain(hex(500 + i))
    store.close()
  })

  it('실패한 필수 체크가 있는 병합 PR은 매 4번째 주기에 다시 조회해 재실행 성공을 가져온다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const merged = pr(6, hex(6), 'closed')
    seedPR(store, merged)
    seedCheck(store, merged.number, merged.head.sha, { ...checkRun(999), conclusion: 'failure' })
    const { reader, checkCalls } = fakeReader([merged])

    for (let i = 1; i < FAILED_CHECK_RECHECK_EVERY; i++) {
      await run(store, config, reader)
      expect(checkCalls).toEqual([])
    }
    await run(store, config, reader)
    expect(checkCalls).toEqual([merged.head.sha])

    const facts = buildFacts(store.listEvents(), config)
    const row = evaluate({ facts, config, now: AT }).rows.find((r) => r.number === merged.number)!
    expect(row.cells.find((c) => c.stage === 'ci')).toMatchObject({ status: 'pass', text: 'CI 통과' })
    store.close()
  })

  it('90일이 지나도 승인·배포 이벤트는 정리되지 않지만 오래된 PR은 정리된다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const oldAt = '2025-08-01T00:00:00Z'
    store.insertEvent({
      source: 'resync', dedupKey: 'approval:old', type: 'approval', actor: 'alice', repo: REPO,
      occurredAt: oldAt, receivedAt: oldAt,
      payload: JSON.stringify({ env: 'staging', sha: hex(7), decision: 'ok', comment: null }),
    })
    store.insertEvent({
      source: 'resync', dedupKey: 'deploy:old', type: 'deployment', actor: null, repo: REPO,
      occurredAt: oldAt, receivedAt: oldAt,
      payload: JSON.stringify({ id: 1, sha: hex(7), environment: 'staging' }),
    })
    const oldPr = pr(1, hex(1), 'closed', '2025-09-01T00:00:00Z')
    seedPR(store, oldPr)
    const current = pr(2, hex(2), 'closed')
    const { reader } = fakeReader([current])

    await run(store, config, reader)
    const types = store.listEvents().map((e) => e.type)
    // 승인은 결정 기록, 성공 배포는 새 배포가 있기 전까지 설치 근거라 남는다
    expect(types).toContain('approval')
    expect(types).toContain('deployment')
    expect(store.listEvents().filter((e) => e.type === 'pull_request').map((e) => (e.payload as { number: number }).number)).not.toContain(1)
    store.close()
  })

  it('GitHub이 403을 반환하면 백오프하고 다음 주기에 재개한다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    let blocked = true
    let fetchCalls = 0
    const reader: GithubReader = {
      async fetchJson(url) {
        fetchCalls++
        const u = new URL(url)
        if (blocked && u.pathname.endsWith('/pulls')) return { ok: false, status: 403, data: {} }
        if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: [] }
        if (u.pathname.endsWith('/deployments')) return { ok: true, status: 200, data: [] }
        if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
        if (u.pathname.endsWith('/commits')) return { ok: true, status: 200, data: [] }
        return { ok: false, status: 404, data: { message: 'not found' } }
      },
    }
    let nowMs = Date.parse(AT)
    const runAt = () => resyncRepo({ store, config, reader, now: () => new Date(nowMs) }, REPO)

    const first = await runAt()
    expect(first.ok).toBe(false)
    expect(first.rateLimited).toBe(true)
    const callsAfterFirst = fetchCalls
    expect(store.listCollectionRuns()).toHaveLength(1)
    expect(store.listCollectionRuns()[0]!.ok).toBe(false)

    // 백오프 중에는 GitHub을 호출하지 않고 다음 주기로 미룬다
    const second = await runAt()
    expect(second.rateLimited).toBe(true)
    expect(fetchCalls).toBe(callsAfterFirst)

    // 백오프가 지나면 재개한다
    blocked = false
    nowMs += RATE_LIMIT_BACKOFF_MS + 1000
    expect(await runAt()).toEqual({ ok: true })
    expect(fetchCalls).toBeGreaterThan(callsAfterFirst)
    store.close()
  })

  it('배포·커밋 수집이 실패하면 부분 실패를 결과와 수집 기록에 담아 반환한다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const reader: GithubReader = {
      async fetchJson(url) {
        const u = new URL(url)
        if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: [pr(1, hex(1), 'open')] }
        if (u.pathname.endsWith('/check-runs')) return { ok: true, status: 200, data: { check_runs: [checkRun(1)] } }
        if (u.pathname.endsWith('/deployments')) return { ok: false, status: 500, data: {} }
        if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
        if (u.pathname.endsWith('/commits')) return { ok: false, status: 500, data: {} }
        return { ok: false, status: 404, data: { message: 'not found' } }
      },
    }

    const result = await run(store, config, reader)
    expect(result).toEqual({ ok: true, partial: ['deployments', 'commits'] })
    expect(store.listCollectionRuns().at(-1)).toMatchObject({ ok: true, partial: ['deployments', 'commits'] })
    store.close()
  })

  it('릴리스는 판정에 쓰지 않으므로 수집하지 않는다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const { reader } = fakeReader([])

    await run(store, config, reader)
    expect(store.listEvents().filter((e) => e.type === 'release')).toHaveLength(0)
    store.close()
  })

  it('커밋 목록의 중간만 바뀌어도 새 main_commits 이벤트가 생긴다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const commitsReader = (shas: string[]): GithubReader => ({
      async fetchJson(url) {
        const u = new URL(url)
        if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: [] }
        if (u.pathname.endsWith('/releases')) return { ok: true, status: 200, data: [] }
        if (u.pathname.endsWith('/deployments')) return { ok: true, status: 200, data: [] }
        if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
        if (u.pathname.endsWith('/commits')) return { ok: true, status: 200, data: shas.map((sha) => ({ sha })) }
        return { ok: false, status: 404, data: { message: 'not found' } }
      },
    })
    const countCommits = () => store.listEvents().filter((e) => e.type === 'main_commits').length
    const first = [hex(1), hex(2), hex(3)]
    await run(store, config, commitsReader(first))
    expect(countCommits()).toBe(1)
    // 같은 목록으로 다시 돌리면 새 이벤트가 없다
    await run(store, config, commitsReader(first))
    expect(countCommits()).toBe(1)
    // 최신 커밋과 개수는 같고 중간만 바뀌면 새 이벤트가 생긴다
    await run(store, config, commitsReader([hex(1), hex(99), hex(3)]))
    expect(countCommits()).toBe(2)
    store.close()
  })

  it('90일이 지난 오래된 이벤트는 재동기화 때 정리된다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const old = pr(1, hex(1), 'closed', '2025-09-01T00:00:00Z')
    seedPR(store, old)
    const current = pr(2, hex(2), 'closed')
    const { reader } = fakeReader([current])

    await run(store, config, reader)
    const prs = store.listEvents().filter((e) => e.type === 'pull_request')
    expect(prs.map((e) => (e.payload as { number: number }).number)).not.toContain(1)
    expect(prs.map((e) => (e.payload as { number: number }).number)).toContain(2)
    store.close()
  })
})

describe('resync 결과의 API 노출', () => {
  it('부분 실패가 /api/matrix의 collection 항목에도 노출된다', async () => {
    const config = testConfig({ collection: { resyncMinutes: 2, pullsPerRepo: 30 } })
    const store = openStore(':memory:')
    const reader: GithubReader = {
      async fetchJson(url) {
        const u = new URL(url)
        if (u.pathname.endsWith('/pulls')) return { ok: true, status: 200, data: [pr(1, hex(1), 'open')] }
        if (u.pathname.endsWith('/check-runs')) return { ok: true, status: 200, data: { check_runs: [checkRun(1)] } }
        if (u.pathname.endsWith('/deployments')) return { ok: false, status: 500, data: {} }
        if (u.pathname === `/repos/${REPO}`) return { ok: true, status: 200, data: { default_branch: 'main' } }
        if (u.pathname.endsWith('/commits')) return { ok: false, status: 500, data: {} }
        return { ok: false, status: 404, data: { message: 'not found' } }
      },
    }
    await resyncRepo({ store, config, reader, now: () => new Date(AT) }, REPO)
    const srv = await startServer(config, { store })
    try {
      const body = await (await fetch(`${srv.base}/api/matrix`)).json() as { collection: { repo: string; partial: string[] | null }[] }
      expect(body.collection.find((c) => c.repo === REPO)?.partial).toEqual(['deployments', 'commits'])
    } finally {
      await srv.close()
      store.close()
    }
  })

  it('90일이 지난 승인 기록도 /api/matrix에 남는다 (메모리 캐시 유지)', async () => {
    const config = testConfig({ approval: { enabled: true, env: 'staging', approvers: [] } })
    const store = openStore(':memory:')
    store.insertEvent({
      source: 'resync', dedupKey: 'appr:old', type: 'approval', actor: 'alice', repo: REPO,
      occurredAt: '2025-08-01T00:00:00Z', receivedAt: '2025-08-01T00:00:00Z',
      payload: JSON.stringify({ env: 'staging', sha: hex(7), decision: 'ok', comment: null }),
    })
    const srv = await startServer(config, { store, now: () => new Date('2026-01-01T00:00:00Z') })
    try {
      const body = await (await fetch(`${srv.base}/api/matrix`)).json() as { approval: { recent: { actor: string }[] } }
      expect(body.approval.recent.map((a) => a.actor)).toContain('alice')
    } finally {
      await srv.close()
      store.close()
    }
  })
})

describe('병합 당시 없던 필수 체크의 조회', () => {
  it('병합 24시간 뒤 한 번 더 확인하고 나서 조회를 멈춘다', async () => {
    const store = openStore(':memory:')
    const config = testConfig()
    config.github.checks = ['ci', 'windows']
    const merged = pr(1, hex(1), 'closed')
    seedPR(store, merged)
    seedCheck(store, 1, hex(1))
    const { reader, checkCalls } = fakeReader([merged])
    const run = async (hours: number) => {
      const before = checkCalls.length
      await resyncRepo({ store, config, reader, now: () => new Date(Date.parse(AT) + hours * 3600_000) }, REPO)
      return checkCalls.length - before
    }
    expect(await run(1)).toBe(1) // 아직 늦게 생길 수 있어 계속 조회한다
    expect(await run(2)).toBe(1)
    expect(await run(25)).toBe(1) // 마지막 확인
    expect(await run(26)).toBe(0)
    store.close()
  })
})
