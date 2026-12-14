import type { Metadata } from 'next'
import { DocPage, Facts, P, Section } from '@/components/nacvik/Doc'
import { MY_BOUNDS, MY_DEFAULTS, REAL_LIMITS } from '@/lib/live/limits'
import { DAY_STEPS, SIZE_STEPS } from '@/lib/live/earned'
import { BUILDER, feeWords } from '@/lib/live/builder'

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
  { id: 'limits', title: 'Your limits' },
  { id: 'agent', title: 'Your agent can lose too' },
  { id: 'calls', title: 'Practice isn’t the market' },
  { id: 'money', title: 'Where your money is' },
  { id: 'advice', title: 'Not advice' },
  { id: 'who', title: 'Who can use real money' },
]

/** The risks, in one place: what perps, stops, the agent and the venue can cost you. Every number is the code's own. */
export default function Page() {
  const L = REAL_LIMITS
  const M = MY_DEFAULTS
  const pct = (n: number) => `${+(n * 100).toFixed(1)}%`
  return (
    <DocPage
      kicker="Risks"
      title="Perps can lose money fast, and sometimes all of it."
      lead="Nacvik is built to help you lose less: your own limits on every trade, a stop on every order, and smaller limits on your agent. None of that makes perps safe. This page says what can go wrong, in plain words."
      toc={TOC}
      other={{ href: '/privacy', label: 'What Nacvik keeps' }}
    >
      <Section id="leverage" title="Leverage cuts both ways">
        <P>
          A perp lets you trade more than you put in. At 5×, $100 trades like $500: a 2% move your way makes about $10, and a 2% move against you costs about $10. A move of under 20% against you liquidates the trade: the exchange closes it, and the $100 is gone.
        </P>
        <P>
          Every trade pays a fee to open and to close, and while it’s open you pay or receive funding.
          {BUILDER ? ` Once you approve it, each order also pays Nacvik’s fee: ${feeWords(BUILDER.fee)} of its size, $${(1000 * BUILDER.fee).toFixed(2)} on a $1,000 order.` : ''} Most people who trade perps lose money.
        </P>
      </Section>

      <Section id="stops" title="A stop limits a loss. It doesn’t prevent it.">
        <P>A stop closes your trade at the market once the price reaches it. In a fast market it can fill worse than its price, so a trade can lose more than its stop said.</P>
        <P>Real stops are held on Pacifica, so they still trigger if Nacvik is down. If Pacifica is down, or the price jumps past your stop, it can fill late and far from its price.</P>
      </Section>

      <Section id="limits" title="Your limits make losses smaller. They don’t stop them.">
        <P>Every order on your account, yours and your agent’s, is checked against your limits before it’s placed. Unless you change them:</P>
        <Facts items={[`A trade loses at most ${pct(M.riskPct)} of your account at its stop`, `${M.maxLeverage}× at most`, `No new orders after a ${pct(M.dailyPct)} loss in a day`]} />
        <P>
          You can set them from {pct(MY_BOUNDS.riskPct[0])} to {pct(MY_BOUNDS.riskPct[1])} a trade, {MY_BOUNDS.maxLeverage[0]}× to {MY_BOUNDS.maxLeverage[1]}×, and {pct(MY_BOUNDS.dailyPct[0])} to {pct(MY_BOUNDS.dailyPct[1])} a day. A change applies at once. Once your day stop is hit, the account opens nothing new until 00:00 UTC, whatever you change. A stop can fill worse than its price, so a trade can still lose more than its limit said.
        </P>
      </Section>

      <Section id="agent" title="Your agent can lose too">
        <P>Your agent trades the strategy it learned from your trades, and Claude says yes or no to each setup from your record. Both can be wrong. Good practice doesn’t promise good real trades.</P>
        <P>It practises with practice money first, and trades your money only after it says it’s ready and you unlock it. You can have it ask you before each trade. Every real order it places is held to these limits, and to yours when they’re tighter:</P>
        <Facts items={[`$${L.perTradeUsd} a trade to start`, `${L.maxLeverage}× at most`, 'A stop on every order', `No new orders after −$${L.dailyLossUsd} in a day, to start`]} />
        <P>
          Its size grows only with its own real record: every 5 of its real trades that close even or better together, fees in, earn it the next size, from ${SIZE_STEPS[0]} to ${SIZE_STEPS[SIZE_STEPS.length - 1].toLocaleString('en-US')} a trade, then your size, where only your limits apply. Its day stop grows with it, from −${DAY_STEPS[0]} to −${DAY_STEPS[DAY_STEPS.length - 1]}. Five that close down, or one liquidation, step it back. A bigger size means bigger losses too.
        </P>
        <P>Trades already open stay open until a stop or take profit closes them, so a day can end below its day stop. The limits make losses smaller. They don’t stop them.</P>
        <P>Before every real order, Pacifica’s price is checked against CoinGecko’s; more than 1% apart, and the order isn’t placed. One tap switches your agent off. Trades it has open keep their stops.</P>
      </Section>

      <Section id="calls" title="Practice isn’t the market">
        <P>
          Your agent’s practice trades run on live Pacifica prices, with fees, funding and liquidation, but they place no orders. Real orders can fill worse, most of all when the market is fast or thin. Profit in practice isn’t money, and doesn’t mean its real trades will make any. When it says it’s ready, that is its practice talking, not a promise.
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
          Nacvik trades real money, so it is for people who are 18 or older and don’t live in the US or anywhere else Pacifica isn’t available. You confirm both before you add USDC or approve trading. Pacifica’s own rules apply to your account there:{' '}
          <a href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
            Pacifica’s docs
          </a>
          .
        </P>
      </Section>

      <Section id="credits" title="Credits">
        <P>
          Market history and the second price check: Data by CoinGecko API. Charts: TradingView Lightweight Charts™, Copyright © 2025 TradingView, Inc.,{' '}
          <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-[3px]" style={{ color: 'var(--ink)' }}>
            tradingview.com
          </a>
          .
        </P>
      </Section>
    </DocPage>
  )
}
