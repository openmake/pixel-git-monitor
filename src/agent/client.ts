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

/** 재시작해도 줄지 않는 단조 증가 번호 (밀리초 시각 기반) */
export function seqGenerator(clock: () => number): () => number {
  let last = 0
  return () => {
    last = Math.max(last + 1, clock())
    return last
  }
}
