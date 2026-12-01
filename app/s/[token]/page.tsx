import type { Metadata } from 'next'
import Link from 'next/link'
import { shared } from '@/lib/days/share'

type P = { params: Promise<{ token: string }> }

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { token } = await params
  const s = shared(token)
  const title = s ? `${s.symbol} · ${s.dates} · ${s.headline}` : 'A Hard Day on Nacvik'
  const description = s ? `${s.event ? `${s.event} ` : ''}${s.sub} Played blind on Nacvik.` : 'Trade a real day from crypto history, blind.'
  return { title, description, openGraph: { title, description }, twitter: { card: 'summary_large_image', title, description } }
}

/** A shared Hard Day: the result, and an invitation to play one blind. */
export default async function Page({ params }: P) {
  const { token } = await params
  const s = shared(token)
  return (
    <div className="max-w-[760px] mx-auto px-4 md:px-8 pt-6 md:pt-12 pb-28">
      {s ? (
        <>
          <div className="text-[13px] font-semibold text-ink-3">A Hard Day, played blind</div>
          <h1 className="font-heading font-black tight text-[34px] md:text-[52px] leading-[1.02] mt-2">
            {s.symbol} · {s.dates}
          </h1>
          {s.event && <p className="text-[18px] text-ink-2 mt-1.5">{s.event}</p>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/s/${token}/opengraph-image`} alt={`${s.headline} ${s.sub}`} width={1200} height={630} className="mt-6 w-full h-auto rounded-[20px] border border-line" />
        </>
      ) : (
        <h1 className="font-heading font-black tight text-[34px] md:text-[52px] leading-[1.02]">This day isn’t shared any more.</h1>
      )}
      <div className="mt-8 rounded-[22px] border border-line p-5">
        <div className="font-heading font-black text-[24px] tight">Trade a real day yourself.</div>
        <p className="text-[15px] text-ink-2 mt-1.5 leading-snug">A real crash, pump or quiet day from crypto history. The coin and the date stay hidden until it’s over. $1,000 practice USDC, no account needed.</p>
        <Link href="/" className="mt-4 h-[54px] rounded-[16px] bg-ink text-white text-[16px] font-semibold grid place-items-center press">
          Play a Hard Day blind
        </Link>
      </div>
    </div>
  )
}
