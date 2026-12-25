/**
 * Runs `work` for `ms` at the longest, then fails with a TimeoutError and stops what it started. `AbortSignal.timeout` on a
 * fetch isn't enough: when the process is busy and an answer is already coming in, the request can be let go of at its time
 * without a word, and whoever waits for it waits for good (measured 25 Dec, Node 22.23: 28 of 60 pages of candles read
 * beside a test on past prices). A read that others share, or that a round of the engine waits for, would then hold up
 * everything behind it until a restart. The clock here is our own, so there is always an end.
 */
export function deadline<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      const e = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      fail(e)
      stop.abort(e)
    }, ms)
  })
  return Promise.race([(async () => work(stop.signal))(), late]).finally(() => clearTimeout(timer))
}
