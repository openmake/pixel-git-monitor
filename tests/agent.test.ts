import { describe, expect, it } from 'vitest'
import { FETCH_TIMEOUT_MS, postSubmission } from '../src/agent/client'
import { createObserver, validateAgentConfig, type AgentConfig } from '../src/agent/observer'
import type { ObservationSubmission } from '../src/shared/types'

const valid: AgentConfig = {
  monitorUrl: 'http://127.0.0.1:4820',
  env: 'staging',
  keyId: 'staging-agent',
  secretEnv: 'PIXEL_AGENT_SECRET_STAGING',
  intervalSeconds: 60,
  targets: [{ repo: 'owner/app', gitDir: '~/deploy/staging/app' }],
}

const sub: ObservationSubmission = {
  kind: 'observation',
  seq: 1,
  env: 'staging',
  repo: 'owner/app',
  sha: 'a'.repeat(40),
  observed_at: new Date().toISOString(),
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

describe('에이전트 설정 검증 (U1)', () => {
  it('올바른 설정은 오류가 없다', () => {
    expect(validateAgentConfig(valid)).toEqual([])
    expect(validateAgentConfig(structuredClone(valid))).toEqual([])
  })

  it('설정이 객체가 아니면 오류', () => {
    expect(validateAgentConfig(null)).toHaveLength(1)
    expect(validateAgentConfig('staging')).toHaveLength(1)
    expect(validateAgentConfig([])).toHaveLength(1)
  })

  it('targets가 없거나 비어 있으면 오류', () => {
    const { targets: _t, ...noTargets } = valid
    expect(validateAgentConfig(noTargets).join(' ')).toMatch(/targets/)
    expect(validateAgentConfig({ ...valid, targets: [] }).join(' ')).toMatch(/targets/)
    expect(validateAgentConfig({ ...valid, targets: 'owner/app' }).join(' ')).toMatch(/targets/)
  })

  it('intervalSeconds는 양의 정수여야 한다', () => {
    for (const bad of [0, -5, 1.5, NaN, '60', undefined]) {
      expect(validateAgentConfig({ ...valid, intervalSeconds: bad }).join(' ')).toMatch(/intervalSeconds/)
    }
    expect(validateAgentConfig({ ...valid, intervalSeconds: 1 })).toEqual([])
  })

  it('monitorUrl은 http(s) URL이어야 한다', () => {
    for (const bad of ['', 'not-a-url', 'ftp://example.com', '127.0.0.1:4820']) {
      expect(validateAgentConfig({ ...valid, monitorUrl: bad }).join(' ')).toMatch(/monitorUrl/)
    }
    expect(validateAgentConfig({ ...valid, monitorUrl: 'https://monitor.example.com:4820' })).toEqual([])
  })

  it('secretEnv는 환경변수 이름 형식이어야 한다', () => {
    for (const bad of ['', 'PIXEL SECRET', '1PIXEL_SECRET', 'PIXEL-SECRET']) {
      expect(validateAgentConfig({ ...valid, secretEnv: bad }).join(' ')).toMatch(/secretEnv/)
    }
  })

  it('target마다 repo와 revisionFile/gitDir 중 하나가 필요하다', () => {
    expect(validateAgentConfig({ ...valid, targets: [{ repo: 'owner/app' }] }).join(' ')).toMatch(/revisionFile 또는 gitDir/)
    expect(validateAgentConfig({ ...valid, targets: [{ gitDir: '~/deploy/app' }] }).join(' ')).toMatch(/repo/)
    expect(validateAgentConfig({ ...valid, targets: [{ repo: 'ownerapp', gitDir: '~/deploy/app' }] }).join(' ')).toMatch(/repo/)
    expect(validateAgentConfig({ ...valid, targets: [{ repo: 'owner/app', revisionFile: '~/REVISION' }] })).toEqual([])
  })

  it('여러 문제는 한 번에 모두 보고한다', () => {
    const errors = validateAgentConfig({ ...valid, intervalSeconds: 0, targets: [], monitorUrl: 'xxx' })
    expect(errors.length).toBeGreaterThanOrEqual(3)
  })
})

describe('제출 fetch 타임아웃 (U2)', () => {
  it('기본 타임아웃은 10초이다', () => {
    expect(FETCH_TIMEOUT_MS).toBe(10_000)
  })

  it('정상 응답이면 status를 돌려준다', async () => {
    const ok = (async () => ({ status: 200 })) as unknown as typeof fetch
    await expect(postSubmission({ monitorUrl: valid.monitorUrl, keyId: 'k', secret: 's', fetch: ok }, sub)).resolves.toEqual({ status: 200 })
  })

  it('오류 응답이면 status와 서버 오류를 돌려준다', async () => {
    const bad = (async () => ({ status: 401, json: async () => ({ error: '서명 불일치' }) })) as unknown as typeof fetch
    await expect(postSubmission({ monitorUrl: valid.monitorUrl, keyId: 'k', secret: 's', fetch: bad }, sub)).resolves.toEqual({ status: 401, error: '서명 불일치' })
  })

  it('signal을 무시하는 느린 fetch도 짧은 타임아웃으로 끊긴다', async () => {
    const hanging = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
    await expect(postSubmission({ monitorUrl: valid.monitorUrl, keyId: 'k', secret: 's', fetch: hanging, timeoutMs: 50 }, sub)).rejects.toThrow(/시간 초과/)
  })

  it('AbortSignal을 받는 fetch는 abort로 끊긴다', async () => {
    const aborting = ((_url: unknown, init?: { signal?: AbortSignal }) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })) as unknown as typeof fetch
    await expect(postSubmission({ monitorUrl: valid.monitorUrl, keyId: 'k', secret: 's', fetch: aborting, timeoutMs: 50 }, sub)).rejects.toThrow(/시간 초과/)
  })

  it('기본 타임아웃으로 느린 서버에서 10초 내외로 끊긴다', async () => {
    const hanging = (() => new Promise<Response>(() => {})) as unknown as typeof fetch
    const start = Date.now()
    await expect(postSubmission({ monitorUrl: valid.monitorUrl, keyId: 'k', secret: 's', fetch: hanging }, sub)).rejects.toThrow(/시간 초과/)
    const elapsed = Date.now() - start
    expect(elapsed).toBeGreaterThanOrEqual(9000)
    expect(elapsed).toBeLessThan(13000)
  }, 20_000)
})

describe('tick 중복 실행 방지 (U2)', () => {
  it('진행 중인 tick이 있으면 다음 tick을 건너뛴다', async () => {
    const gate = deferred<string>()
    let calls = 0
    const fetchMock = (async () => { calls++; return { status: 200 } }) as unknown as typeof fetch
    const observer = createObserver(valid, { secret: 's', fetch: fetchMock, readSha: () => gate.promise })
    const first = observer.tick()
    // 첫 tick이 끝나기를 기다리지 않고 바로 다시 호출한다
    const skipped = await observer.tick()
    expect(skipped).toEqual([])
    gate.resolve('a'.repeat(40))
    const results = await first
    expect(results).toHaveLength(1)
    expect(results[0]!.ok).toBe(true)
    expect(calls).toBe(1)
    // 끝난 뒤에는 다음 tick이 다시 돈다
    const again = await observer.tick()
    expect(again).toHaveLength(1)
    expect(calls).toBe(2)
  })

  it('tick이 실패해도 가드가 해제돼 다음 tick이 돈다', async () => {
    const observer = createObserver(valid, { secret: 's', readSha: async () => { throw new Error('읽기 실패') } })
    const results = await observer.tick()
    expect(results).toHaveLength(1)
    expect(results[0]!.ok).toBe(false)
    const again = await observer.tick()
    expect(again).toHaveLength(1)
  })
})
