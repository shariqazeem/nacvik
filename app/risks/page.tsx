import type { Metadata } from 'next'
import { DocPage, Facts, P, Section } from '@/components/nacvik/Doc'
import { REAL_LIMITS } from '@/lib/live/limits'

const description = 'What can go wrong when you trade perps on Nacvik, yourself or through your agent, in plain words.'

export const metadata: Metadata = {
  title: 'Risks',
  description,
  openGraph: { title: 'Risks · Nacvik', description },
  alternates: { canonical: '/risks' },
}

const TOC = [
  { id: 'leverage', title: 'Leverage cuts both ways' },
  { id: 'stops', title: 'Stops limit losses' },
  { id: 'agent', title: 'Your agent can lose too' },
  { id: 'practice', title: 'Practice isn’t the market' },
  { id: 'money', title: 'Where your money is' },
  { id: 'advice', title: 'Not advice' },
  { id: 'who', title: 'Who can use real money' },
]

/** The risks, in one place: what perps, stops, the agent and the venue can cost you. Every number is the code's own. */
export default function Page() {
  const L = REAL_LIMITS
  return (
    <DocPage
      kicker="Risks"
      title="Perps can lose money fast, and sometimes all of it."
      lead="Nacvik is built to help you lose less while you learn: practice first, a stop on every trade, and small limits on real money. None of that makes perps safe. This page says what can go wrong, in plain words."
      toc={TOC}
      other={{ href: '/privacy', label: 'What Nacvik keeps' }}
    >
      <Section id="leverage" title="Leverage cuts both ways">
        <P>
          A perp lets you trade more than you put in. At 5×, $100 trades like $500: a 2% move your way makes about $10, and a 2% move against you costs about $10. A move of under 20% against you liquidates the trade: the exchange closes it, and the $100 is gone.
        </P>
        <P>Every trade pays a fee to open and to close, and while it’s open you pay or receive funding. Most people who trade perps lose money.</P>
      </Section>

      <Section id="stops" title="A stop limits a loss. It doesn’t prevent it.">
        <P>A stop closes your trade at the market once the price reaches it. In a fast market it can fill worse than its price, so a trade can lose more than its stop said.</P>
        <P>Real stops are held on Pacifica, so they still trigger if Nacvik is down. If Pacifica is down, or the price jumps past your stop, it can fill late and far from its price.</P>
      </Section>

      <Section id="agent" title="Your agent can lose too">
        <P>Your agent trades the strategy it learned from your trades, and Claude says yes or no to each setup from your record. Both can be wrong. A good practice record doesn’t promise a good real one.</P>
        <P>With real money, every order your agent places is held to these limits:</P>
        <Facts items={[`$${L.perTradeUsd} a trade`, `${L.maxLeverage}× at most`, 'A stop on every order', `No new orders after −$${L.dailyLossUsd} in a day`]} />
        <P>
          Trades already open stay open until a stop or take profit closes them, so a day can end below <span className="whitespace-nowrap">−${L.dailyLossUsd}</span>. The limits make losses smaller. They don’t stop them.
        </P>
        <P>Before every real order, Pacifica’s price is checked against CoinGecko’s; more than 1% apart, and the order isn’t placed. One tap switches your agent off. Trades it has open keep their stops.</P>
      </Section>

      <Section id="practice" title="Practice isn’t the market">
        <P>
          Practice runs on live Pacifica prices, with fees, funding and liquidation, but its orders never reach the market. Real orders can fill worse, most of all when the market is fast or thin. Practice builds habits: a practice profit isn’t money, and doesn’t mean you’ll make it with real money.
        </P>
      </Section>

      <Section id="money" title="Where your money is">
        <P>Your real USDC sits in your own account on Pacifica, the perps exchange on Solana. Nacvik isn’t an exchange and doesn’t hold your deposit.</P>
        <P>
          When you approve trading, our server makes a trading key for your Pacifica account and keeps it encrypted. Our code uses it for two things: setting leverage, and placing orders with their stops. Anyone who stole that key could trade your account, so take it back when you stop trading real money. That deletes our only copy.
        </P>
        <P>Pacifica and Solana are run by others. An outage, a bug or a hack there could freeze or lose money, and Nacvik can’t undo it. Deposits are Solana transactions you sign in your wallet: check the amount before you sign.</P>
      </Section>

      <Section id="advice" title="Not advice">
        <P>
          Nacvik, your agent and Claude don’t give financial advice. Your agent trades a strategy learned from your own trades; it isn’t a recommendation for anyone else. You decide whether to use real money, and how much. Only trade money you can afford to lose.
        </P>
      </Section>

      <Section id="who" title="Who can use real money">
        <P>
          Practice is open to everyone. Real money is for people who are 18 or older and don’t live in the US or anywhere else Pacifica isn’t available, and you confirm both before your first step to real money. Pacifica’s own rules apply to your account there:{' '}
          <a href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
            Pacifica’s docs
          </a>
          .
        </P>
      </Section>
    </DocPage>
  )
}
