import { HEADER_KEY_ID, HEADER_SIGNATURE, HEADER_TIMESTAMP, signSubmission } from '../shared/sign'
import type { ObservationSubmission, WorkSubmission } from '../shared/types'

export interface ClientOptions {
  monitorUrl: string
  keyId: string
  secret: string
  fetch?: typeof fetch
  now?: () => Date
  /** 제출 요청 타임아웃 (밀리초). 기본 10초 — 모니터가 멈춰도 tick이 겹치지 않게 한다 (U2) */
  timeoutMs?: number
}

/** 제출 요청 타임아웃 — 모니터가 느려도 10초 뒤에는 끊고 다음 tick으로 넘어간다 (U2) */
export const FETCH_TIMEOUT_MS = 10_000

/** 서명해서 모니터에 제출한다. 서명 대상 = `${timestamp}.${본문}` */
export async function postSubmission(opts: ClientOptions, body: ObservationSubmission | WorkSubmission): Promise<{ status: number; error?: string }> {
  const f = opts.fetch ?? fetch
  const json = JSON.stringify(body)
  const ts = String(Math.floor((opts.now?.() ?? new Date()).getTime() / 1000))
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // signal을 무시하는 fetch(테스트 목 등)도 타임아웃이 보장되게 race로 끊는다.
  // 실제 fetch가 AbortError로 먼저 끊겨도 같은 시간 초과 오류로 바꿔 준다.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`모니터 요청 시간 초과 (${timeoutMs}ms)`))
    }, timeoutMs)
  })
  try {
    const res = await Promise.race([
      f(new URL('/ingest/agent', opts.monitorUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [HEADER_KEY_ID]: opts.keyId,
          [HEADER_TIMESTAMP]: ts,
          [HEADER_SIGNATURE]: signSubmission(opts.secret, ts, json),
        },
        body: json,
        signal: controller.signal,
      }),
      timeout,
    ])
    if (res.status < 300) return { status: res.status }
    const err = await res.json().catch(() => ({})) as { error?: string }
    return { status: res.status, error: err.error }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error(`모니터 요청 시간 초과 (${timeoutMs}ms)`)
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** 재시작해도 줄지 않는 단조 증가 번호 (밀리초 시각 기반).
 * 재시작 직후 첫 번호는 현재 시각 + 1초 여유에서 시작한다. 이전 실행의
 * 마지막 번호는 마지막 제출 시각(밀리초) 근처라, 1초 여유가 있으면
 * 재시작이 아무리 빨라도 이전 번호보다 작아지지 않는다. 같은 밀리초
 * 안에서 번호가 1씩 늘어나는 일은 있어도 1초치(1000번)까지는 불가능하다. */
export function seqGenerator(clock: () => number): () => number {
  let last = clock() + 1000
  return () => {
    last = Math.max(last + 1, clock())
    return last
  }
}
