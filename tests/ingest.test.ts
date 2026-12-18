import { afterEach, describe, expect, it } from 'vitest'
import { signGithub } from '../src/shared/sign'
import type { MatrixResponse } from '../src/shared/types'
import { REPO, SECRETS, sha, startServer, testConfig } from './helpers'

let close: (() => Promise<void>) | null = null
afterEach(async () => { await close?.(); close = null })

const prBody = (number: number, title: string, updatedAt: string) => JSON.stringify({
  action: 'opened',
  repository: { full_name: REPO, default_branch: 'main' },
  pull_request: { number, title, user: { login: 'u' }, head: { ref: 'b', sha: sha('d') }, state: 'open', merged_at: null, updated_at: updatedAt },
})

const sendPr = (base: string, body: string, delivery?: string) => fetch(`${base}/ingest/github`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-github-event': 'pull_request',
    ...(delivery ? { 'x-github-delivery': delivery } : {}),
    'x-hub-signature-256': signGithub(SECRETS.WEBHOOK_SECRET!, body),
  },
  body,
})

async function matrix(base: string) {
  return (await (await fetch(`${base}/api/matrix`)).json()) as MatrixResponse
}

describe('GitHub 웹훅 중복 재전송 (S2)', () => {
  it('동일 delivery 재전송은 duplicate로 답하고 accepted를 늘리지 않는다', async () => {
    const s = await startServer(testConfig())
    close = s.close
    const body = prBody(7, 'hook', new Date().toISOString())
    expect((await sendPr(s.base, body, 'd-1')).status).toBe(202)
    const second = await sendPr(s.base, body, 'd-1')
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({ ok: true, duplicate: true })
    expect(s.store.listEvents()).toHaveLength(1)
    const m = await matrix(s.base)
    expect(m.security.accepted).toBe(1)
    expect(m.rows.map((r) => r.number)).toEqual([7])
  })

  it('delivery만 바꾼 동일 본문 재전송은 저장·카운트되지 않는다', async () => {
    const s = await startServer(testConfig())
    close = s.close
    const body = prBody(7, 'hook', new Date().toISOString())
    expect((await sendPr(s.base, body, 'd-1')).status).toBe(202)
    const rotated = await sendPr(s.base, body, 'd-2')
    expect(rotated.status).toBe(200)
    expect(await rotated.json()).toEqual({ ok: true, duplicate: true })
    expect(s.store.listEvents()).toHaveLength(1)
    expect((await matrix(s.base)).security.accepted).toBe(1)
    // 본문이 바뀐(업데이트된) PR은 정상 저장된다 — 2차 dedup이 과차단하지 않음
    const updated = prBody(7, 'hook v2', new Date(Date.now() + 1000).toISOString())
    expect((await sendPr(s.base, updated, 'd-3')).status).toBe(202)
    expect(s.store.listEvents()).toHaveLength(2)
    expect((await matrix(s.base)).security.accepted).toBe(2)
  })
})

describe('x-github-delivery 누락 (S3)', () => {
  it('delivery 헤더 없이 보낸 PR #8, #9는 둘 다 400이고 저장되지 않는다', async () => {
    const s = await startServer(testConfig())
    close = s.close
    const now = new Date().toISOString()
    expect((await sendPr(s.base, prBody(8, 'eight', now))).status).toBe(400)
    expect((await sendPr(s.base, prBody(9, 'nine', now))).status).toBe(400)
    expect(s.store.listEvents()).toHaveLength(0)
    const m = await matrix(s.base)
    expect(m.rows).toHaveLength(0)
    expect(m.security.rejected).toBe(2)
  })
})
