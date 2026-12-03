/**
 * Next calls register() once when a server starts. On the Node.js server it warms the market caches the desk
 * opens on (every perp, SOL, SOL's 1-hour candles; lib/markets/served.ts), so the first visitor after a start
 * or a deploy isn't the one waiting on Pacifica. The server doesn't wait for it, and how it went is one line
 * in the log; a failure only means those load on their first request, as before.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { warmServed } = await import('./lib/markets/served')
    void warmServed().then(
      line => console.log(line),
      e => console.warn(`Market caches not warmed: ${e instanceof Error ? e.message : String(e)}`),
    )
  }
}
