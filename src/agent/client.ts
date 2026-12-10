import { HEADER_KEY_ID, HEADER_SIGNATURE, HEADER_TIMESTAMP, signSubmission } from '../shared/sign'
import type { ObservationSubmission } from '../shared/types'

export interface ClientOptions {
  monitorUrl: string
  keyId: string
  secret: string
  fetch?: typeof fetch
  now?: () => Date
}

/** 서명해서 모니터에 제출한다. 서명 대상 = `${timestamp}.${본문}` */
export async function postSubmission(opts: ClientOptions, body: ObservationSubmission): Promise<{ status: number; error?: string }> {
  const f = opts.fetch ?? fetch
  const json = JSON.stringify(body)
  const ts = String(Math.floor((opts.now?.() ?? new Date()).getTime() / 1000))
  const res = await f(new URL('/ingest/agent', opts.monitorUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [HEADER_KEY_ID]: opts.keyId,
      [HEADER_TIMESTAMP]: ts,
      [HEADER_SIGNATURE]: signSubmission(opts.secret, ts, json),
    },
    body: json,
  })
  if (res.status < 300) return { status: res.status }
  const err = await res.json().catch(() => ({})) as { error?: string }
  return { status: res.status, error: err.error }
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
