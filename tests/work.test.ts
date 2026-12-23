import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { postSubmission } from '../src/agent/client'
import { createObserver, readLocalWork, validateAgentConfig } from '../src/agent/observer'
import type { MatrixResponse, WorkSubmission } from '../src/shared/types'
import { REPO, SECRETS, sha, startServer, testConfig } from './helpers'

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const f of cleanups.splice(0).reverse()) await f() })

/** 원격 하나, 개발 폴더 하나, worktree 네 개(커밋만 / 수정만 / 변경 없음 / 분리된 HEAD) */
function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'pixel-work-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' })
  const dev = join(root, 'dev')
  git(root, 'init', '-q', '--bare', 'origin.git')
  git(root, 'init', '-q', '-b', 'main', 'dev')
  git(dev, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(dev, 'remote', 'add', 'origin', join(root, 'origin.git'))
  git(dev, 'push', '-q', 'origin', 'main')
  for (const b of ['committed', 'dirty', 'clean']) git(dev, 'worktree', 'add', '-q', '-b', `feat/${b}`, join(root, b))
  git(dev, 'worktree', 'add', '-q', '--detach', join(root, 'detached'))
  git(join(root, 'committed'), 'commit', '-q', '--allow-empty', '-m', 'work')
  writeFileSync(join(root, 'dirty', 'a.txt'), 'x')
  return dev
}

const work = (extra: Partial<WorkSubmission> = {}): WorkSubmission => ({
  kind: 'work', seq: Date.now(), env: 'staging', repo: REPO, observed_at: new Date().toISOString(),
  branches: [{ name: 'feat/a', sha: sha('a'), committed_at: '2026-01-01T09:00:00+09:00', unpushed: 2, changed: 0 }],
  ...extra,
})

async function setup(now?: () => Date) {
  const s = await startServer(testConfig(), { now })
  cleanups.push(s.close)
  const post = (b: WorkSubmission, at?: () => Date) => postSubmission({ monitorUrl: s.base, keyId: 'stg-key', secret: SECRETS.STG_SECRET!, now: at }, b)
  const matrix = async () => await (await fetch(`${s.base}/api/matrix`)).json() as MatrixResponse
  return { ...s, post, matrix }
}

describe('로컬 작업', () => {
  it('올리지 않은 커밋이나 수정이 있는 브랜치만 읽는다', async () => {
    const found = await readLocalWork(makeRepo())
    expect(found.map((b) => [b.name, b.unpushed, b.changed]).sort()).toEqual([['feat/committed', 1, 0], ['feat/dirty', 0, 1]])
  })

  it('에이전트가 보고한 작업이 화면 데이터에 나온다', async () => {
    const s = await setup()
    const dev = makeRepo()
    const observer = createObserver(
      { monitorUrl: s.base, env: 'staging', keyId: 'stg-key', secretEnv: 'STG_SECRET', intervalSeconds: 60, targets: [{ repo: REPO, gitDir: dev, workDir: dev }] },
      { secret: SECRETS.STG_SECRET! },
    )
    expect((await observer.tick()).map((r) => r.status)).toEqual([202, 202])
    expect((await s.matrix()).work!.map((w) => w.branch).sort()).toEqual(['feat/committed', 'feat/dirty'])
  })

  it('새 보고가 이전 목록을 대신한다', async () => {
    const s = await setup()
    await s.post(work({ seq: 1 }))
    expect((await s.matrix()).work).toHaveLength(1)
    await s.post(work({ seq: 2, branches: [] }))
    expect((await s.matrix()).work).toEqual([])
  })

  it('열린 PR이 있는 브랜치는 PR 줄로만 보인다', async () => {
    const s = await setup()
    s.store.insertEvent({ source: 'resync', dedupKey: 'p1', type: 'pull_request', actor: 'dev', repo: REPO, occurredAt: new Date().toISOString(), receivedAt: new Date().toISOString(), payload: JSON.stringify({ number: 1, state: 'open', title: 'A', user: { login: 'dev' }, head: { ref: 'feat/a', sha: sha('a') } }) })
    await s.post(work())
    const m = await s.matrix()
    expect(m.rows).toHaveLength(1)
    expect(m.work).toEqual([])
  })

  it('보고가 끊기면 fresh가 false가 된다', async () => {
    let t = Date.now()
    const s = await setup(() => new Date(t))
    await s.post(work())
    expect((await s.matrix()).work![0]!.fresh).toBe(true)
    t += 6 * 60_000
    expect((await s.matrix()).work![0]!.fresh).toBe(false)
  })

  it('형식이 틀리거나 다른 환경·재전송이면 거부한다', async () => {
    const s = await setup()
    const b = work().branches[0]!
    expect((await s.post(work({ branches: [{ ...b, sha: 'x' }] }))).status).toBe(400)
    expect((await s.post(work({ branches: [{ ...b, diff: 'code' } as never] }))).status).toBe(400)
    expect((await s.post(work({ branches: Array(51).fill(b) }))).status).toBe(400)
    expect((await s.post(work({ env: 'production' }))).status).toBe(403)
    expect((await s.post(work({ seq: 5 }))).status).toBe(202)
    expect((await s.post(work({ seq: 5 }))).status).toBe(409)
  })

  it('workDir 설정을 검사한다', () => {
    const cfg = (workDir: unknown) => ({ monitorUrl: 'http://127.0.0.1:1', env: 'local', keyId: 'k', secretEnv: 'S', intervalSeconds: 60, targets: [{ repo: 'o/r', gitDir: '~/r', workDir }] })
    expect(validateAgentConfig(cfg('~/r'))).toEqual([])
    expect(validateAgentConfig(cfg('')).join()).toMatch(/workDir/)
  })
})
