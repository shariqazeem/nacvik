# Nacvik, real money first: the plan

Written 5 December 2026. Every pass in this change is built and checked against it.

## What the founder asked
1. "Trade perps on Solana as you normally do, but on Nacvik. You get a personal agent that learns your every move and gets trained to trade on your behalf."
2. "You learn, your agent learns, both can trade at any time, and the agent takes your place."
3. "Keep everything on real money. How much people bring is up to them."
4. "Make it attractive: the starting part, the agent learning part, how the agent actually learns, what it learns and what it will be able to trade."
5. "I don't care about the demo part. I care about the real part."
6. "People bring real money to a platform where they don't lose much, they learn, and the agent takes over."
7. Keep every instinct from the start except practice money, and build a better version of it.

## The line
**You trade real money from day one. Your agent has to earn it.**

The old product made you earn real money with five clean practice trades. The new one moves the earning onto the agent: you trade for real, and your agent has to prove itself before it touches your money.

## North star
Open Nacvik and you trade real perps on Solana, beside an agent that learns from every trade you make. After each close it shows what it took from that trade. It calls its own trades on live prices before it is allowed near your money, and it earns your money one job at a time. Within ten seconds you see that this is your own trading turned into an agent, and you want yours trained.

## What stays
- The desk: the trade as one sentence, the stop drawn in dollars, the agent's levels on the live chart.
- The eight jobs and the handover: the ink dot (you), the magenta ring (your agent), the deliberate hold, and the one tap that takes it back.
- Proposals you can coach, and the rules your corrections write.
- The step log, Since you left, and web push.
- Claude for the agent's judgement, under the daily call budget.
- The CoinGecko context and the price check before every real order.
- The real-money stack on Pacifica: deposit, Approve trading, orders with stops, withdraw, the daily stop, reconciling.
- The clean-trade habits, now as how each trade is judged, not as a gate.
- The theme: white, ink, magenta only as the agent's mark, Archivo.

## What goes
- Practice USDC for you: the $1,000 book, the Practice/Real switch, guest practice, and every "practice" word on the screens.
- Five clean practice trades as the way into real money.

The practice tables stay in the database and are no longer used. Nothing is deleted.

## Decisions

### 1. Real money only
You trade your own USDC on Pacifica. You choose how much to bring; Pacifica's minimum deposit is 10 USDC. Signed out, Nacvik shows the live venue and your future agent reading the market, with one action: connect a wallet.

### 2. Your agent learns from your real trades
It learns from two sources:
- **Every trade you make on Nacvik.** These carry the most detail: the stop you chose, the chart at the moment you opened, and what you changed.
- **Your past Pacifica trades,** read from Pacifica by your wallet's address with no signature. That includes trades you made on Pacifica's own app.

Someone who already trades on Pacifica connects a wallet and sees in seconds what the agent took from their record. Someone new starts with 10 USDC, and every trade teaches the agent.

### 3. What it learns: six skills, each from your own trades
| Skill | What it reads | What it becomes |
| --- | --- | --- |
| **Markets** | Your result in each market | It trades the markets you win in and leaves the rest |
| **Direction** | Longs and shorts, with the trend and against it | "Long with the trend, short only with it" |
| **Entries** | The chart when you opened: at a level, a pullback, a breakout, chasing, catching a dip | The setups you win with |
| **Size** | Your risk at the stop, and your leverage | It sizes the way your best trades were sized |
| **Exits** | Stop distance, targets, early closes, time held | Where it puts the stop and the target, and when it closes |
| **Habits** | Revenge trades, chasing, widened stops, too much leverage, liquidations, too many trades | The habits it never copies, priced in dollars |

Each skill shows its state: still learning (with how many trades it needs), or learned (with the rule and the trades and dollars behind it). Claude writes the Playbook from these, in plain rules, each traced to your trades.

### 4. How it learns, shown on every trade
After each close, one card: what it took from that trade. It names the skill that moved and the rule that changed, if one did ("Shorts against the trend: 1 of 6 now, −$42. It won't take them"). This is the learning made visible, trade by trade.

### 5. Its calls: a record before it touches your money
Once it has a Playbook (five of your closed trades), your agent calls its own trades in your markets on live prices, with no money. Each call is sized the way it would place it for real, within its limits, so "+$1.40" means what it would have made with your money. Its record of calls sits beside your real record.

### 6. It earns your money one job at a time
- **Watching** (from your first trade): it reads, notices, learns, and debriefs.
- **It asks you first:** the first hold opens when it has called five trades. It proposes real trades, and you approve, skip or coach.
- **It trades:** the second hold opens when three of its real trades, the ones you approved, have closed. It then trades on its own within its limits.
- One tap takes it back at any time.

### 7. Two sets of limits
- **Yours, to keep you trading tomorrow:**
  - a stop on every order;
  - at most 2% of your account at risk at the stop (you choose 0.5–5%);
  - 5× at most (you choose up to 10×);
  - no new trades that day after −5% (you choose 2–10%).
- **Your agent's, small and hard:** $25 a trade, 3×, a stop on every order, and no more trading that day after −$10.

The server checks every real order against the right set before it's sent.

### 8. Both trade at any time
You and your agent share one Pacifica account, where each market holds one position. So:
- your agent never opens a market where you already hold a position;
- your ticket says so when you trade a market your agent is in.

### 9. Protection you can feel before you trade
Before you open a trade, the ticket shows what your own record says about it: "Your SOL longs at a level: 7 of 9 won, +$64", or "You lost 4 minutes ago. The last six trades like this cost $48". It's one line, and the choice stays yours.

## Passes

### M1. Your real trades teach your agent
- Sync your Pacifica fills and orders, paged and incremental, kept in SQLite (`lib/live/history.ts`).
- Pair the fills into trades, handling adds, partial closes, flips and liquidations (`lib/live/roundtrips.ts`). Enrich them from our own order rows (who placed it, stop, target, leverage, the read at entry) and from Pacifica's stop orders.
- Read the chart at entry for imported trades, from candles at that time (trend, levels, RSI), computed once and cached.
- The learner reads your real trades. Your agent's real trades become its record, not its lessons.
- The agent page shows the six skills, the Playbook, and what it took from your last trade.
- **Checked:** pairing tests (adds, partial closes, flips, liquidations, fees); sync that's safe to repeat; the learner on real histories.
- **Done when:** a wallet with Pacifica history sees its agent's skills drawn from those trades.

### M2. Real money only
- Remove the switch, guest practice and practice copy.
- Signed out shows the venue and the live read, with one action: connect a wallet.
- The header shows You have, At risk now and Today, all real.
- First steps: connect, read your history, add USDC, approve trading (with the declaration), trade.
- The ticket sizes from your risk limit, needs a stop, and carries the one-line check from your record.
- Your limits and your agent's limits, separate, in `lib/live/limits.ts`, with tests.
- **Done when:** no screen mentions practice USDC, and a stranger can see the venue signed out and go from connecting to their first trade.

### M3. Your agent earns it
- Calls: the agent's no-money trades on live prices, sized to its real limits, with its record beside yours.
- The two holds open on real evidence (five calls; three approved real trades closed).
- The rules for sharing one account: the agent never opens a market you're in.
- Since you left, push, and the public page show real records only.
- **Done when:** the handover reads its gates from real trades and calls, and the public page shows only real records.

### M4. Show it
Then the film, the README and the screenshots for the new product.

## Status
- M1: started 5 Dec.
