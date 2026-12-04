# Nacvik

Learn perps by trading them, beside an agent that learns how you trade. When it has earned it, it trades for you, in small amounts. Live on Solana mainnet at **[parallaxpay.xyz](https://parallaxpay.xyz)**.

Most people who try perps lose money. Nacvik is built for them: beginners, people who have lost on perps for years, school leavers who want to earn. You learn by doing. Your agent learns from what you do. Then you hand it the work, one job at a time.

![The desk: a trade is one sentence, its stop drawn in dollars on the live chart, with your agent's levels and its eight jobs beside it](docs/screens/desk.jpg)

| Your agent | A market, with CoinGecko's context |
| --- | --- |
| ![Your agent's page: its read of SOL in one sentence, the levels it drew, CoinGecko's rank and volume, and who holds each of the eight jobs](docs/screens/agent.jpg) | ![The market sheet: Pacifica's price, funding and fees, CoinGecko's rank, market cap and 7-day change, and the price check between them](docs/screens/market.jpg) |

![On a phone: the trade sentence, your agent's read, and the handover](docs/screens/phone.jpg)

<sub>Screenshots from parallaxpay.xyz on 4 December 2026, practice accounts.</sub>

## The handover

A trade is eight jobs: read, notice, learn, propose, place, manage, close, debrief. Every screen shows which jobs are in your hands (an ink dot) and which your agent holds (a magenta ring). A job passes to the agent only when the evidence is in front of you. Handing work over takes a deliberate hold; one tap switches the agent off.

1. **You trade.**
   - **Practice:** $1,000 practice USDC on live Pacifica prices, with fees, funding and liquidation. No wallet needed.
   - **The sentence:** a trade is one sentence ("Long SOL with $100 at 5×, stop 2%"). Before you open it, the chart draws its future in dollars: the stop as "−$10.40, not your $100", the take profit, and liquidation.
   - **Your agent:** it reads the chart, notices what you change, learns from every close and debriefs you.
2. **It asks you first.**
   - **The proposal:** once it has a record beside yours, your agent proposes trades: side, size, what the stop costs, what the target makes, and a meter for every limit the trade must fit.
   - **Coaching:** you coach it with Too big, Wait for the trend, or Too much leverage. Each correction resizes the trade and becomes a rule in its Playbook ("From your correction, today").
   - **Your answers teach it:** skip two of its proposals of one market and side in a row and it leaves that trade alone for a day, and says so. Claude reads your recent answers before every yes or no. Two new answers (skips, corrections, "would you have taken it?") and Claude rewrites your strategy, even when you no longer trade yourself.
3. **Your agent trades.**
   - **Getting there:** after five clean trades you open a real account.
   - **What it does:** your agent trades your USDC on Pacifica within the real-money limits: $25 a trade, 3× at most, a stop on every order, and no more trading that day after −$10.
   - **While you're away:** it tells you when it asks, fills or stops. When you come back, it tells you what it did, in one sentence.

**Your agent in public, if you choose:** `/r/<name>` shows its record beside yours, its Playbook rules with where each came from, its steps with times, and its real orders with their stops. Your wallet stays hidden unless you choose to show it (`lib/agent/public.ts`).

A clean trade is one with the habits that keep a real account alive:
- a stop set before you open;
- 5% or less of the balance at risk at that stop;
- 5× or less;
- the stop never widened;
- no chasing;
- no bigger trade straight after a loss.

Profit doesn't count. Every trade says, before you open it, whether it counts.

## How Solana is used

- **Sign in with Solana:**
  - Your wallet signs a one-time message, and no transaction is sent.
  - Anything you practised as a guest comes with you.
- **Markets:**
  - All 80 Pacifica perps, from Pacifica, the perps exchange on Solana.
  - Solana tokens, priced through Jupiter.
- **Real money on Pacifica, Solana mainnet:**
  - **Deposit:**
    - Your wallet signs a USDC transfer into Pacifica's vault program (`PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`).
    - The transfer is built in the browser from Pacifica's published SDK (`lib/live/deposit.ts`). The minimum is 10 USDC.
  - **Approve trading:**
    - The server makes an ed25519 trading key for your account, and your wallet signs Pacifica's bind request.
    - The key is encrypted at rest with AES-256-GCM (`lib/live/keys.ts`).
  - **Orders:**
    - The trading key signs two kinds of request: set leverage, and a market order.
    - Every order carries its stop loss (and take profit when there is one). They trigger on the mark price and are held on Pacifica (`lib/live/pacifica.ts`).
  - **Withdraw:** your wallet signs the withdrawal, and withdrawals go to your own wallet.
  - **Take the key back:** this deletes our only copy of the trading key.
- **The Phoenix lab** (`lib/phoenix`, `/live/lab`):
  - A private lab for trading on Phoenix, Solana's onchain order book.
  - Every transaction is simulated before a wallet sees it.
  - It is off in public deployments.

## How CoinGecko API is used

- **Context for every call your agent makes:** each one, practice or real, carries the market's CoinGecko Pro context:
  - rank;
  - market cap;
  - 24-hour volume across exchanges;
  - 24-hour and 7-day change;
  - distance from its all-time high.

  This is how the agent tells a setup on SOL in a market-wide sell-off from one on SOL alone (`lib/coingecko.ts` → `lib/agent/verdict.ts`).
- **The price check before every real order:**
  - Pacifica's mark is compared with CoinGecko's price, at most a minute old (`lib/live/pricecheck.ts`).
  - More than 1% apart, and the order isn't placed, yours or your agent's.
  - Your agent places a real order only on a passing check. If CoinGecko doesn't answer, or has no price for a market (stock, metal and FX perps), it doesn't trade that market with real money.
  - Every check is a line in the agent's step log ("SOL $66.83 on Pacifica, $66.79 on CoinGecko").
- **The same context on screen:** the market sheet and the agent's Reads station show it, with the coin's CoinGecko price (`/api/market/context`).
- **Server only:** context is cached on the server, and the key never reaches the browser.

## How Claude is used

The agent's judgement is Claude (`claude-opus-5-5`, through the Anthropic SDK with structured outputs, `lib/agent/claude.ts`).

- **Your strategy:**
  - Claude writes your strategy from your own trades, as plain rules.
  - Each rule shows the trades and dollars behind it.
- **Every setup, practice and real:**
  - **The call:** a yes or a no with its reason, from the setup, your strategy, your coach rules and the CoinGecko context.
  - **Stored:** the reason is kept with the proposal or order, and shown to you.
  - **Cached:** a no is reused for 30 minutes and a yes for 10, unless the read changes, so a setup that lasts doesn't call Claude every minute.
- **Ask your agent:** answers in plain sentences, streamed, at most 30 an hour per person.
- **Since you left:** one sentence about the day, at most one call per person a day.
- **No Claude, no trade:** if Claude can't be reached, or today's call budget is used up (`CLAUDE_DAILY_CALLS`), the agent doesn't trade or propose until it can ask again.
- **Real money first:** Ask stops at 80% of the day's calls and practice at 85%, so a busy day in practice never pauses an agent trading real money (`lib/agent/budget.ts`).

## Real-money limits

$25 a trade, 3× at most, a stop on every order, and trading stops for the day at −$10.

**One set of pure checks** (`lib/live/limits.ts`) runs in the browser, on the server, in the engine and in the tests:
- **Bolder strategies:** your strategy can be bolder than the limits, but a real order is held to them ("Your strategy says $60 at 5×. Real money is held to $25 and 3×, so that is what I place.").
- **Coach rules:** they are clamped by the server.
- **The stop:** the rule that every order has a stop can't be switched off.
- **The price check:** every real order first passes the CoinGecko price check above.

**Who can use real money:** practice is open to everyone. Real money needs one declaration on its first step: "I'm 18 or older, and I don't live in the US or anywhere else Pacifica isn't available." The server keeps when it was given, and Approve trading won't proceed without it. Pacifica's own terms bar some countries, and Nacvik places orders from its server, so it must not become a way around that.

**Risks and data, in plain words:** [`/risks`](https://parallaxpay.xyz/risks) says what can go wrong, with you or your agent trading, and [`/privacy`](https://parallaxpay.xyz/privacy) lists everything the server keeps and who else sees what. Both are linked from the declaration and from the real-money limits.

## How it's built

- **Stack:** Next.js 15 (App Router), React 19, Tailwind 4, framer-motion and react-query, on SQLite (better-sqlite3, WAL). The web app and the engine share the database.
- **`engine/main.ts`** is always on.
  - **Every 3 seconds:** it marks every open practice position to the live price (stops, take profits, liquidations, funding), and sends the notifications that are due.
  - **Every minute:** each agent that's on takes a look, practice and then real.
  - **Real trades:** they are followed on Pacifica, to see whether a stop or a take profit closed them.
  - **Looks run beside the marking,** so Claude thinking never holds up a stop. Each look leaves a heartbeat for "Next look in".
- **`lib/agent`:**
  - the step log (everything the agent did and why, practice and real);
  - proposals and corrections;
  - coach rules;
  - the verdict cache;
  - the daily summary;
  - the learner.
- **`lib/live`:**
  - the Pacifica client;
  - request signing;
  - the deposit;
  - keys;
  - limits;
  - the real-money loop.
- **`lib/practice`:** the practice book (fees, funding, liquidation).
- **`lib/graduation/rules.ts`:** what makes a trade clean. **`lib/path.ts`:** five clean trades to real money.
- **Web push:**
  - `web-push`, with VAPID keys made on each server;
  - `public/sw.js`;
  - notifications when your agent asks, fills or stops, and when the daily stop is reached.

## Tests

`npm test` runs 132 tests in 21 files with `tsx --test`. They cover:
- practice math;
- graduation;
- the learner, and the words for the agent's levels (what price did there, never where price is now);
- the agent's mind;
- the step log;
- Ask, and Claude's daily call budget with its shares for Ask, practice and real money;
- learning from your answers: skips, corrections and "would you have taken it?";
- push;
- the daily summary;
- Pacifica request signing, and its burst limit: a read waits out a 429, a signed request is never sent twice;
- the real-money flow, its limits and the declaration;
- the CoinGecko price check;
- public agent pages, including that no wallet or transaction leaks unless its owner chooses;
- the practice hand-off between browsers;
- the market data's last good answer and warm start: an old price is never served as live, and a hung refresh can't freeze a market;
- the Phoenix lab.

`scripts/walk-practice.ts` walks practice end to end against a local database with a test wallet, with no real money.

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the values
node scripts/vapid-keys.cjs  # push keys, made once per machine
npm run dev                  # the app on http://localhost:3100
npm run engine               # marking, agents, notifications
npm test
```

## What was built during the hackathon

The hackathon opened on 1 December 2026, and the repository's first commit is from the night before, 30 November.

**That first commit held:**
- the practice book and its math;
- the Pacifica and Jupiter market clients;
- Sign in with Solana;
- the first version of the learner and of the practice agent;
- a first trade screen.

`lib/ta` (support, resistance and indicators, used by the agent's chart read) was carried over unchanged from our earlier ParallaxPay build.

**Everything else is new from 1 December:**
- **Real money on Pacifica:** the deposit from your wallet, Approve trading, orders with stops, close, withdraw, the daily stop, and reconciling with Pacifica.
- **Your agent on Claude:**
  - your strategy;
  - a yes or no on every setup, with CoinGecko context;
  - Ask;
  - the daily sentence;
  - the spend limit.
- **The handover:**
  - the eight jobs;
  - proposals you can coach, and the rules your corrections write;
  - the step log and the engine's heartbeat;
  - web push;
  - Since you left.
- **The CoinGecko price check** before real orders, and CoinGecko market context on screen.
- **Guest practice** without a wallet, and the Nacvik name and design.
- **Most of the 21 test files.**

MIT licensed.
