import { ImageResponse } from 'next/og'
import { publicAgent } from '@/lib/agent/public'
import SiteCard from '@/app/opengraph-image'
import { INK, INK_2, INK_3, LINE, LOSS, OG_SIZE, OgDot, OgLogo, OgRing, PANEL, PAPER, PROFIT, ogFonts } from '@/lib/og/card'

/**
 * The card an agent's public link shows: its name, its practice beside its trader's real trades, how many real
 * orders it has, and the logo. Every number is the server's. When there's no such agent, it is the site card.
 */
export const alt = 'A trading agent on Nacvik: its practice beside its trader’s real trades, and its real orders.'
export const size = OG_SIZE
export const contentType = 'image/png'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WIDE = { fontFamily: 'Archivo Wide', fontWeight: 900, letterSpacing: -1.8 } as const
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`
const tone = (n: number) => (n > 0 ? PROFIT : n < 0 ? LOSS : INK)

type Side = { trades: number; wins: number; pnl: number }

function Col({ label, s, agent = false, unit = 'trade' }: { label: string; s: Side; agent?: boolean; unit?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, padding: '28px 32px', background: PANEL, borderRadius: 28, border: `1px solid ${LINE}` }}>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        {agent ? <OgRing size={24} /> : <OgDot size={22} />}
        <div style={{ display: 'flex', flexShrink: 0, marginLeft: 14, fontSize: 26, fontWeight: 800, letterSpacing: -0.5 }}>{label}</div>
      </div>
      <div style={{ display: 'flex', flexShrink: 0, marginTop: 20, fontSize: 76, lineHeight: 1, color: s.trades ? tone(s.pnl) : INK_3, ...WIDE }}>{s.trades ? signed(s.pnl) : '$0.00'}</div>
      <div style={{ display: 'flex', flexShrink: 0, marginTop: 14, fontSize: 24, fontWeight: 500, color: INK_2 }}>{s.trades ? `${s.trades} ${s.trades === 1 ? unit : `${unit}s`}, ${s.wins} won${agent ? ', practice money' : ''}` : `No closed ${unit}s yet`}</div>
    </div>
  )
}

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  let a = null
  try {
    a = publicAgent(decodeURIComponent(name))
  } catch {}
  if (!a) return SiteCard()
  const n = a.orders.length
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: PAPER, padding: '50px 64px 44px', fontFamily: 'Archivo', color: INK }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <OgLogo size={32} />
          <div style={{ display: 'flex', flexShrink: 0, fontSize: 20, fontWeight: 500, color: INK_3 }}>An agent in public</div>
        </div>
        <div style={{ display: 'flex', flexShrink: 0, marginTop: 40, fontSize: 60, lineHeight: 1.05, ...WIDE }}>{`${a.name}’s agent`}</div>
        <div style={{ display: 'flex', flexShrink: 0, marginTop: 12, fontSize: 25, fontWeight: 500, color: INK_2 }}>Its practice beside its trader’s real trades. Practice money, live prices.</div>
        <div style={{ display: 'flex', flex: 1, marginTop: 30 }}>
          <Col label="Its practice" s={a.calls} agent unit="practice trade" />
          <div style={{ display: 'flex', width: 24 }} />
          <Col label="Its trader, real USDC" s={a.real.you} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, paddingTop: 20, borderTop: `1px solid ${LINE}` }}>
          <div style={{ display: 'flex', flexShrink: 0, fontSize: 22, fontWeight: 800, letterSpacing: -0.4 }}>{n ? `${n} real ${n === 1 ? 'order' : 'orders'} on Solana, each with its stop` : 'No real orders yet'}</div>
          <div style={{ display: 'flex', flexShrink: 0, fontSize: 19, fontWeight: 500, color: INK_3 }}>{`nacvik.xyz/r/${a.name}`}</div>
        </div>
      </div>
    ),
    { ...size, fonts: ogFonts() },
  )
}
