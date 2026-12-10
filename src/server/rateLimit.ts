// 간단한 메모리 내 속도 제한 — /ingest 제출과 로그인 남용을 막는다.
// 상태는 메모리에만 둔다. 재시작하면 카운터가 초기화되지만, 속도 제한은
// 영속 상태가 아니라 남용 완화 장치라서 그걸로 충분하다.
// (세션과 달리, 제한 카운터가 사라진다고 보안이 깨지지 않는다.)
export interface RateLimiter {
  /** 이 키의 이번 요청을 허용하면 true, 한도를 넘었으면 false */
  allow(key: string): boolean
}

export function createRateLimiter(opts: { windowMs: number; max: number }): RateLimiter {
  const hits = new Map<string, number[]>()
  return {
    allow(key) {
      const t = Date.now()
      const windowStart = t - opts.windowMs
      const recent = (hits.get(key) ?? []).filter((x) => x > windowStart)
      if (recent.length >= opts.max) {
        hits.set(key, recent)
        return false
      }
      recent.push(t)
      hits.set(key, recent)
      return true
    },
  }
}
