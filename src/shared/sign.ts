import { createHmac, timingSafeEqual } from 'node:crypto'

// 관측 에이전트 제출 서명 규약. 서명 대상 = `${timestamp}.${원본 본문}` (재전송 시각 위조 방지)
export const HEADER_KEY_ID = 'x-px-key-id'
export const HEADER_TIMESTAMP = 'x-px-timestamp'
export const HEADER_SIGNATURE = 'x-px-signature-256'
/** GitHub 웹훅 서명 헤더 */
export const HEADER_GITHUB_SIGNATURE = 'x-hub-signature-256'

export function hmacSha256Hex(secret: string, data: Buffer | string): string {
  return createHmac('sha256', secret).update(data).digest('hex')
}

export function signSubmission(secret: string, timestamp: string, body: string | Buffer): string {
  return 'sha256=' + hmacSha256Hex(secret, Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.from(body)]))
}

/** GitHub 웹훅 규약: sha256=HMAC(secret, 원본 본문) */
export function signGithub(secret: string, body: string | Buffer): string {
  return 'sha256=' + hmacSha256Hex(secret, body)
}

/** 'sha256=<64 hex>' 형식 확인 후 상수 시간 비교. */
export function signatureMatches(expectedHex: string, header: string | undefined): boolean {
  if (typeof header !== 'string' || !/^sha256=[0-9a-f]{64}$/.test(header)) return false
  return timingSafeEqual(Buffer.from(header.slice(7), 'hex'), Buffer.from(expectedHex, 'hex'))
}
