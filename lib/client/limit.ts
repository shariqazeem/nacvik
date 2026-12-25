/**
 * Ends a request nobody has answered for this long. A phone that lost its connection waits for minutes otherwise, and the
 * page says it's still at it. It's `AbortSignal.timeout`, which Safari has only since 16.
 */
export function limit(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms)
  const c = new AbortController()
  setTimeout(() => c.abort(), ms)
  return c.signal
}
