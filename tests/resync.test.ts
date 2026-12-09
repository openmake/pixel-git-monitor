import { describe, it, expect } from 'vitest'
import { testConfig, REPO } from './helpers'
import { openStore, type Store } from '../src/server/db'
import { buildFacts, evaluate } from '../src/server/engine'
import { resyncRepo, type GithubReader } from '../src/server/resync'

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
