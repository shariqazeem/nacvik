import { DAY_STEPS, SIZE_STEPS } from '@/lib/live/earned'
import { BUILDER, feeWords } from '@/lib/live/builder'
import { MY_BOUNDS, MY_DEFAULTS, REAL_LIMITS } from '@/lib/live/limits'
import { TEST_DAYS, TEST_LOSS_USD, TEST_TRADES } from '@/lib/live/livetest'
import { Doc, Facts, Out, Part } from './Doc'

const CONTENTS = [
  { id: 'leverage', words: 'Leverage' },
  { id: 'stops', words: 'Stops' },
  { id: 'limits', words: 'Your limits' },
  { id: 'agent', words: 'Your agent' },
  { id: 'calls', words: 'Practice' },
  { id: 'money', words: 'Where your money is' },
  { id: 'advice', words: 'Not advice' },
  { id: 'who', words: 'Who can use real money' },
  { id: 'credits', words: 'Credits' },
]

/** What can go wrong, in one place: what perps, stops, the agent and the exchange can cost you. Every number is the code's own. */
export function Risks() {
  const L = REAL_LIMITS
  const M = MY_DEFAULTS
  const pct = (n: number) => `${+(n * 100).toFixed(1)}%`
  return (
    <Doc
      title="Risks"
      lead="Perps can lose money fast, and sometimes all of it. You have limits, every order has a stop, and your agent has smaller limits still. None of that makes perps safe."
      contents={CONTENTS}
      other={{ href: '/privacy', words: 'What Nacvik keeps' }}
      updated="25 December 2026"
    >
      <Part id="leverage" title="Leverage cuts both ways">
        <p>
          A perp lets you trade more than you put in. At 5×, $100 trades like $500: a 2% move your way makes about $10, and a 2% move against you costs about $10. A move of under 20% against you liquidates the trade: the exchange closes it, and the $100 is gone.
        </p>
        <p>
          Every trade pays a fee to open and to close, and while it’s open you pay or receive funding.
          {BUILDER ? ` Once you approve it, each order also pays Nacvik’s fee: ${feeWords(BUILDER.fee)} of its size, $${(1000 * BUILDER.fee).toFixed(2)} on a $1,000 order.` : ''} Most people who trade perps lose money.
        </p>
      </Part>

      <Part id="stops" title="A stop limits a loss. It doesn’t prevent it.">
        <p>A stop closes your trade at the market once the price reaches it. In a fast market it can fill worse than its price, so a trade can lose more than its stop said.</p>
        <p>Real stops are held on Pacifica, so they still trigger if Nacvik is down. If Pacifica is down, or the price jumps past your stop, it can fill late and far from its price.</p>
      </Part>

      <Part id="limits" title="Your limits make losses smaller. They don’t stop them.">
        <p>Every order on your account, yours and your agent’s, is checked against your limits before it’s placed. Unless you change them:</p>
        <Facts list={[`A trade loses at most ${pct(M.riskPct)} of your account at its stop`, `${M.maxLeverage}× at most`, `No new orders after a ${pct(M.dailyPct)} loss in a day`]} />
        <p>
          You can set them from {pct(MY_BOUNDS.riskPct[0])} to {pct(MY_BOUNDS.riskPct[1])} a trade, {MY_BOUNDS.maxLeverage[0]}× to {MY_BOUNDS.maxLeverage[1]}×, and {pct(MY_BOUNDS.dailyPct[0])} to {pct(MY_BOUNDS.dailyPct[1])} a day. A change applies at once. Once your day stop is hit, the account opens nothing new until 00:00 UTC, whatever you change. A stop can fill worse than its price, so a trade can still lose more than its limit said.
        </p>
      </Part>

      <Part id="agent" title="Your agent can lose too">
        <p>Your agent trades the strategy it learned from your trades, or one you gave it in your own words, and Claude says yes or no to each setup from your record. All of them can be wrong. Good practice doesn’t promise good real trades.</p>
        <p>It practises with practice money, and trades your money only when you say so: after it says it’s ready and you unlock it, or in a live test you start. You can have it ask you before each trade once it’s unlocked. Every real order it places is held to these limits, and to yours when they’re tighter:</p>
        <Facts list={[`$${L.perTradeUsd} a trade to start`, `${L.maxLeverage}× at most`, 'A stop on every order', `No new orders after −$${L.dailyLossUsd} in a day, to start`]} />
        <p>
          Its size grows only with its own real record: every 5 of its real trades that close even or better together, fees in, give it the next size, from ${SIZE_STEPS[0]} to ${SIZE_STEPS[SIZE_STEPS.length - 1].toLocaleString('en-US')} a trade, then your size, where only your limits apply. Its day stop grows with it, from −${DAY_STEPS[0]} to −${DAY_STEPS[DAY_STEPS.length - 1]}. Five that close down, or one liquidation, step it back. A bigger size means bigger losses too.
        </p>
        <p>
          A live test uses your real USDC before your agent is ready, so expect it to lose. It makes up to {TEST_TRADES} trades, one at a time, each the smallest order its market takes. It opens nothing more once another trade could take it past −${TEST_LOSS_USD}, after {TEST_DAYS} days, or when you stop it. A stop can fill worse than its price, so it can lose a little more than that. A test unlocks nothing and doesn’t mean your agent is ready.
        </p>
        <p>Trades already open stay open until a stop or take profit closes them, so a day can end below its day stop. The limits make losses smaller. They don’t stop them.</p>
        <p>Before every real order, Pacifica’s price is checked against CoinGecko’s; more than 1% apart, and the order isn’t placed. One tap switches your agent off. Trades it has open keep their stops.</p>
      </Part>

      <Part id="calls" title="Practice isn’t the market">
        <p>
          Your agent’s practice trades run on live Pacifica prices, with fees, funding and liquidation, but they place no orders. Real orders can fill worse, most of all when the market is fast or thin. Profit in practice isn’t money, and doesn’t mean its real trades will make any. When it says it’s ready, that is its practice talking, not a promise.
        </p>
      </Part>

      <Part id="money" title="Where your money is">
        <p>Your real USDC sits in your own account on Pacifica, the perps exchange on Solana. Nacvik isn’t an exchange and doesn’t hold your deposit.</p>
        <p>
          When you approve trading, our server makes a trading key for your Pacifica account and keeps it encrypted. Our code uses it for two things: setting leverage, and placing orders with their stops. Anyone who stole that key could trade your account, so take it back when you stop trading real money. That deletes our only copy.
        </p>
        <p>Pacifica and Solana are run by others. An outage, a bug or a hack there could freeze or lose money, and Nacvik can’t undo it. Deposits are Solana transactions you sign in your wallet: check the amount before you sign.</p>
      </Part>

      <Part id="advice" title="Not advice">
        <p>
          Nacvik, your agent and Claude don’t give financial advice. Your agent trades a strategy learned from your own trades, or one you gave it; it isn’t a recommendation for anyone else. You decide whether to use real money, and how much. Only trade money you can afford to lose.
        </p>
      </Part>

      <Part id="who" title="Who can use real money">
        <p>
          Nacvik trades real money, so it is for people who are 18 or older and don’t live in the US or anywhere else Pacifica isn’t available. You confirm both before you add USDC or approve trading. Pacifica’s own rules apply to your account there:{' '}
          <Out href="https://pacifica.gitbook.io/docs/trading-on-pacifica/overview">
            Pacifica’s docs
          </Out>
          .
        </p>
      </Part>

      <Part id="credits" title="Credits">
        <p>
          The second price check, and a coin’s rank, size and moves: Data by CoinGecko API.
        </p>
      </Part>
    </Doc>
  )
}
