# Nacvik

Learn perps on Solana on the days that wiped people out. Live at **[parallaxpay.xyz](https://parallaxpay.xyz)**.

Most people who try perps lose money, and most people never try because of it. Nacvik teaches by doing, with practice USDC:

1. **Hard Days.** You land inside a real day from crypto history (SOL's FTX collapse, the COVID crash, the 10 October 2025 liquidation cascade) with the coin and the date hidden and $1,000 practice USDC. Long, short or watch. The day plays one hour at a time; your leverage is drawn as the room you have before liquidation. When it ends, the coin and the date are revealed and your trade replays at every leverage, so you see which survived and when the others were liquidated.
2. **Your agent learns from your decisions.** Every trade, on a Hard Day or in practice, is recorded with the market read at that moment, the reason you gave and what you changed before opening (the leverage you backed off from, the warnings you kept). After five trades it writes your strategy as plain rules, each with the trades and dollars behind it, and trades it beside you with its own practice USDC.
3. **Graduate, like a token on a launchpad.** You and your agent each have a curve. Only clean trades fill it (a stop set before opening, 5% or less of the balance at risk, 5× or less, no widened stop, no chasing, no bigger trade straight after a loss); a broken rule pulls it back and names the trade. PnL never moves it. At 80 the Five opens: five blind Hard Days that you and your agent both sit. Pass, and the curve reaches 100.
4. **Then live, small, on Solana.** Graduation opens a small live account on Phoenix: $25 to start, up to 3×, a stop loss on every order. Your agent can trade it through delegated trading rights; withdrawals always need your wallet. *In progress: the mainnet test is on 3 Dec, see [docs/phoenix-test.md](docs/phoenix-test.md).*

## Built during the hackathon

Everything below was built from 2 December 2026 onwards (the commit history shows each step):

- **Hard Days** (`lib/days`, `lib/replay`): the day finder over CoinGecko's hourly history, the replay engine (fills, stops, take profits and liquidations on candle highs and lows; the worst case is assumed inside a candle), blind play one candle at a time, the reveal, the leverage lanes and the share card.
- **No peeking**: the server sends the next candle only after your move is stored, so nobody can trade a candle they've already seen. The result is computed by the server from the real prices.
- **Your agent sits the same day**, reading only what had happened so far (`lib/replay/agent.ts`), and learns from Hard Day trades as it does from practice (`lib/days/positions.ts`).
- **Graduation** (`lib/graduation`): clean-trade rules, both curves, the Five, all as pure functions with tests.
- **Today's Hard Day**: yesterday's biggest mover among CoinGecko's top 1,000 coins, the same blind day for everyone.
- The app around it: the Hard Days home, Graduate, the agent's notes on Hard Days, the curve preview on every trade, the decision log ("because" chips, edits, advice kept or taken).

The repository started on 30 November with the practice book, the market data clients, wallet sign-in and the first version of the agent's learner, some of it carried over from an earlier ParallaxPay build (the unused chart drawing code in `lib/chart` is from it). Everything in the list above is new.

## How CoinGecko API is used

The CoinGecko Pro API (Analyst plan) is the source of every Hard Day. The key is used on the server only and never reaches the browser.

| Endpoint | What it does in Nacvik |
| --- | --- |
| `/coins/{id}/ohlc/range` (hourly) | Years of hourly candles for SOL, BTC, ETH, BONK, WIF and JUP, back to 2018. The day finder (`lib/days/finder.ts`, `scripts/find-days.ts`) scans them for the biggest crashes, pumps and quietest stretches, a week apart and with no missing hours, and keeps each day with ten days of history for the agent's read. |
| `/coins/top_gainers_losers` | Today's Hard Day (`lib/days/daily.ts`): just after midnight UTC, the biggest 24-hour mover among the top 1,000 coins becomes everyone's blind day, then joins the catalogue. The catalogue grows by one real day a day, from the long tail. |
| `/simple/price` | A second price check before live orders (client in `lib/days/coingecko.ts`; wired in with live trading). |

Every screen that shows a Hard Day credits CoinGecko: the day, the reveal, the share card and the footer.

## How Solana is used

- **Sign in with Solana**: your wallet signs one message (no transaction); a guest who played first keeps everything when they connect.
- **Practice on Solana markets**: perps prices from Pacifica and any Solana token through Jupiter.
- **Live on Phoenix**, Solana's onchain perps order book: your wallet registers and deposits; `DelegateTrader` gives your agent's key trading rights on a dedicated account (it can place and close orders and set stops; it cannot withdraw or send collateral to anyone else); one signature takes the key back. Stops are held on Phoenix. The checked plan and evidence are in [docs/phoenix-test.md](docs/phoenix-test.md).

## How it's built

- Next.js 15, React 19, Tailwind 4, framer-motion; SQLite (better-sqlite3, WAL) shared by the web app and the engine.
- `engine/main.ts`: marks every open practice position every few seconds (stops, take profits, liquidations, funding), runs the agents every minute, and fetches today's Hard Day.
- `lib/replay/engine.ts`: one pure engine plays a day in the browser, on the server and in tests, for you and for your agent.
- `lib/agent/learn.ts`: best moves, mistakes and the strategy, plain arithmetic on your own trades; no LLM.
- Liquidations on Hard Days are modelled from CoinGecko spot prices (maintenance margin, taker fee, a typical funding rate, the worst case inside a candle), and the screens say so.

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the values
npx tsx scripts/find-days.ts # builds the Hard Days catalogue from CoinGecko
npm run dev                  # the app on http://localhost:3100
npm run engine               # positions, agents and today's Hard Day
npm test
```

MIT licensed.
