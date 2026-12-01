import { ImageResponse } from 'next/og'
import { shared } from '@/lib/days/share'
import { archivoFonts } from '@/lib/og/font'

export const runtime = 'nodejs'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'A Hard Day on Nacvik: a real crypto day, played blind'

const INK = '#0B0B0C'
const DOWN = '#C8401C'
const UP = '#12805A'
const AGENT = '#D21DBE'

/** The card for X: the day, what you did, and what every leverage went through. */
export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const s = shared(token)
  const fonts = await archivoFonts()
  const W = 1200
  const H = 630
  const line = s?.line ?? []
  const lo = Math.min(...line)
  const hi = Math.max(...line)
  const pts = line.map((p, i) => `${((i / Math.max(1, line.length - 1)) * W).toFixed(1)},${(H - 24 - ((p - lo) / (hi - lo || 1)) * 150).toFixed(1)}`).join(' ')
  const tone = s?.tone === 'up' ? UP : s?.tone === 'down' ? DOWN : INK
  return new ImageResponse(
    (
      <div style={{ width: W, height: H, display: 'flex', flexDirection: 'column', background: '#FFFFFF', fontFamily: 'Archivo', color: INK, position: 'relative', padding: '52px 64px' }}>
        <svg width={W} height={H} style={{ position: 'absolute', left: 0, top: 0 }}>
          <polyline points={pts} fill="none" stroke="#E7E7E3" strokeWidth={4} strokeLinejoin="round" />
        </svg>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 22, height: 22, borderRadius: 11, background: INK }} />
            <div style={{ width: 22, height: 22, borderRadius: 11, border: `6px solid ${AGENT}` }} />
            <div style={{ fontSize: 34, fontWeight: 900, letterSpacing: -1, marginLeft: 6 }}>nacvik</div>
          </div>
          <div style={{ display: 'flex', background: INK, color: '#FFFFFF', fontSize: 18, fontWeight: 800, letterSpacing: 2, padding: '8px 16px', borderRadius: 999 }}>HARD DAY</div>
        </div>
        {s ? (
          <div style={{ display: 'flex', marginTop: 40, gap: 48 }}>
            <div style={{ display: 'flex', flexDirection: 'column', width: 560 }}>
              <div style={{ fontSize: 40, fontWeight: 900, letterSpacing: -1 }}>{`${s.symbol} · ${s.dates}`}</div>
              {s.event && <div style={{ fontSize: 26, fontWeight: 500, color: '#5B5B63', marginTop: 6 }}>{s.event}</div>}
              <div style={{ fontSize: 64, fontWeight: 900, letterSpacing: -2.2, color: tone, marginTop: 30, lineHeight: 1.02 }}>{s.headline}</div>
              <div style={{ fontSize: 25, fontWeight: 500, color: '#3F3F46', marginTop: 18, lineHeight: 1.3 }}>{s.sub}</div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 8 }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#8D8D94', letterSpacing: 1 }}>{`THE SAME ${s.side.toUpperCase()}, EVERY LEVERAGE`}</div>
              {s.lanes.slice(0, 6).map(l => (
                <div key={l.lev} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div style={{ width: 54, fontSize: 24, fontWeight: l.own ? 900 : 800, color: l.own ? INK : '#5B5B63' }}>{`${l.lev}×`}</div>
                  <div style={{ display: 'flex', position: 'relative', width: 240, height: 26, alignItems: 'center' }}>
                    <div style={{ position: 'absolute', left: 0, width: 240, height: 3, background: '#EDEDEA' }} />
                    <div style={{ position: 'absolute', left: 0, width: Math.round(240 * l.frac), height: 6, borderRadius: 3, background: l.liquidated ? DOWN : INK }} />
                    {l.liquidated ? (
                      <div style={{ position: 'absolute', left: Math.round(240 * l.frac) - 9, fontSize: 24, fontWeight: 900, color: DOWN }}>×</div>
                    ) : (
                      <div style={{ position: 'absolute', left: 233, width: 14, height: 14, borderRadius: 7, background: INK }} />
                    )}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: l.liquidated ? DOWN : l.pnl >= 0 ? UP : '#5B5B63' }}>{l.liquidated ? 'liquidated' : `${l.pnl >= 0 ? '+' : '−'}$${Math.abs(l.pnl).toFixed(0)}`}</div>
                  {l.own && <div style={{ fontSize: 17, fontWeight: 800, color: '#8D8D94' }}>you</div>}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 72, fontWeight: 900, marginTop: 60, letterSpacing: -2.5 }}>Trade a real day, blind.</div>
        )}
        <div style={{ display: 'flex', position: 'absolute', left: 64, bottom: 40, fontSize: 20, fontWeight: 500, color: '#8D8D94' }}>Played blind on nacvik · real prices from CoinGecko</div>
      </div>
    ),
    { ...size, fonts },
  )
}
