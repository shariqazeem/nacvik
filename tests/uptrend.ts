/**
 * A pair in a 1-hour uptrend whose last closed 15-minute candle dips to its average and holds: the moment "with the
 * trend" goes in. Seven days of 15-minute candles on the quarter hour, as Pacifica gives them; the last is the one
 * forming now, and hours are built from these (lib/markets/history.ts), so nothing else is needed.
 */
const M15 = 900_000

/**
 * The candles below end where these tests start. A run that would cross a quarter hour has its clock set back, so its
 * newest candle stays the newest; so has one that begins right after a quarter, where a minute ago was another candle.
 */
const clock = Date.now
const into = (clock() - 8_000) % M15
const back = M15 - into < 150_000 ? 150_000 : into < 150_000 ? into + 200_000 : 0
if (back) Date.now = () => clock() - back

export type Row = { t: number; o: number; h: number; l: number; c: number; v: number }

export function uptrend(mark: number, now = Date.now(), n = 680): Row[] {
  const forming = Math.floor((now - 8_000) / M15) * M15
  const rows = Array.from({ length: n }, (_, i) => {
    // About 0.1% an hour.
    const line = mark - (n - 1 - i) * mark * 0.000247
    return { t: forming - (n - 1 - i) * M15, o: line, h: line + mark * 0.0028, l: line - mark * 0.0028, c: line + (i % 2 ? 1 : -1) * mark * 0.0021, v: 1 }
  })
  Object.assign(rows[n - 2], { o: mark - mark * 0.00073, l: mark - mark * 0.00426, c: mark + mark * 0.00068, h: mark + mark * 0.00138 })
  return rows
}

/** As Pacifica answers them: the ones asked for, numbers as text. */
export function klineReply(rows: Row[], url: string) {
  const q = new URL(url).searchParams
  const [from, to] = [Number(q.get('start_time') ?? 0), Number(q.get('end_time') ?? Infinity)]
  return rows.filter(k => k.t >= from && k.t <= to).map(k => ({ t: k.t, o: String(k.o), h: String(k.h), l: String(k.l), c: String(k.c), v: String(k.v) }))
}
