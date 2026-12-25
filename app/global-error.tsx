'use client'

/**
 * The last net, if the frame itself fails: plain, in the app's colours, with one way back. That's the whole page again: a
 * file of the app that didn't load isn't asked for a second time without it.
 */
export default function GlobalError() {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#FFFFFF', color: '#0B0B0C', fontFamily: 'Archivo, ui-sans-serif, system-ui, sans-serif' }}>
        <main style={{ maxWidth: 560, padding: '64px 20px' }}>
          <p style={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.035em', margin: 0 }}>nacvik</p>
          <h1 style={{ fontSize: 28, lineHeight: 1.15, margin: '28px 0 0' }}>This page didn’t load.</h1>
          <p style={{ fontSize: 16, lineHeight: 1.4, color: '#3F3F46', margin: '12px 0 0' }}>Your trades, their stops and your USDC are where they were.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 20, height: 52, padding: '0 24px', borderRadius: 18, border: 0, background: '#0B0B0C', color: '#FFFFFF', fontSize: 16, fontWeight: 600, cursor: 'pointer' }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  )
}
