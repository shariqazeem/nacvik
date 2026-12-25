/**
 * Next calls register() once when a server starts. On the Node.js server it warms the market caches the desk
 * opens on (every perp, SOL, SOL's 1-hour candles; lib/markets/served.ts), so the first visitor after a start
 * or a deploy isn't the one waiting on Pacifica. The server doesn't wait for it, and how it went is one line
 * in the log; a failure only means those load on their first request, as before. Before anything is asked of anyone, it
 * learns to wait for its connections (lib/patient.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { bePatient } = await import('./lib/patient')
    bePatient()
    const { keepReady, warmServed } = await import('./lib/markets/served')
    void warmServed().then(
      line => console.log(line),
      e => console.warn(`Market caches not warmed: ${e instanceof Error ? e.message : String(e)}`),
    )
    // And they stay warm: a page arrives with its chart (firstLook) however quiet the last hour was.
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') keepReady()
  }
}
