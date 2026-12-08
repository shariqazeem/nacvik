# Nacvik

**Learn perps on real money. Train the agent that trades for you.**

**Demo video (3 min, a real trade on mainnet):** [youtu.be/yfPlIlHK3dg](https://youtu.be/yfPlIlHK3dg) · **Live:** [nacvik.xyz](https://nacvik.xyz)

- **The user and the problem:** someone new to perps, or someone who keeps losing at them. Perps venues are built for volume and teach nothing. Nacvik is a perps venue on Solana that teaches: real USDC from $10, a stop on every order, and the first five trades are a course.
- **Works end to end on Solana mainnet** at **[nacvik.xyz](https://nacvik.xyz)**: deposit from your wallet, approve trading, place with a stop, close, the debrief, the rule, withdraw. The first round trip: a 10 USDC deposit ([Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2)), then Pacifica orders `15498096382` (long SOL at 3×, stop $59.97) and `15498116340` (the close), 6 December 2026.
- **Why Solana:** a $10 trade and a $0.47 lesson only make sense where a USDC deposit confirms in seconds for a fraction of a cent, next to real perps markets (Pacifica) on the same chain as the wallet.
- **Built during the hackathon,** 1 to 8 December 2026. The repository's first commit is from 30 November, and the one part carried over is named in [What was built during the hackathon](#what-was-built-during-the-hackathon).

<p align="center"><img src="docs/screens/machine.gif" width="390" alt="Your agent at work on the live SOL chart: the carriage sweeps the candles, the arm draws the two levels price turned at, then measures the 7% between them, and each step is one line under the chart"></p>

Your agent starts as your tutor and ends as your trader. It works on the chart in plain sight: a small machine on a rail reads the candles, draws the levels price respected, measures each trade before you place it, runs every close back, and holds you to what you learned. **Every trade teaches you, and every lesson trains it.**

## The loop

The rule is the wire between the two halves: it holds your next ticket and your agent to the same lesson.

1. **A real trade.** The ticket opens on its lesson ("Trade 2 of 5. This one is about leverage.") and the machine measures it on the chart: the stop in dollars, where the leverage liquidates you, the move the fees need. Then you hold to place.
2. **The debrief.** Every close ends in three lines, each one sentence with one dollar figure: ● **You learned**, the move that decided the trade; ○ **I learned**, what your agent will copy or never copy; ◉ **Next time**, what the machine does at your next ticket.
3. **The rule.** One tap, **Make it a rule**, writes the lesson into the playbook you share, switched on and labelled with its source: "A stop no wider than 2%. From trade 1."
4. **The next ticket.** When a draft repeats a pattern, the machine measures it and names the trade that taught you, in the format "This is 6 minutes after a loss on SOL. Your 4 trades like that lost $9.60." Two quiet controls: **Watch trade 9** plays that replay, **Wait** counts the rule as kept. Nothing is blocked: your limits and the price check stay the only things that refuse an order.
5. **The agent.** It trades only inside the rules you both keep, and its calls and orders pass the same limits and the same price check as yours. In Shadow mode you judge each call before you see its result ("Would you have taken it?"), and the handover page prices your judgement: "You judged all 5. The 2 you would have taken made $2.25. The 3 you would have skipped lost $3.75." When it asks first, each proposal names the rule of yours it keeps: "Your rule, from trade 3: go in at a level price has respected."
6. **The mark.** Every close inks one of thirteen marks on its rail, and the marks move it from watching you to trading on its own.

![On a phone, production, signed out: the trade screen with the headline, your agent's two levels and its line; Learn with the course and lessons on real SOL charts; the Agent tab with both halves under each mode](docs/screens/phone.jpg)

<sub>Production, signed out, 8 December 2026.</sub>

## The course

The four modes are four stages of one course, for you and for your agent. Under every mode name, both halves: yours in ink, its in magenta.

| Mode | Both halves | What you learn | What moves it on |
| --- | --- | --- | --- |
| **Watching** | You trade. It watches. | The five basics, one per trade: the stop, leverage, cost, the level, the exit | 5 of your closed trades (your history counts) |
| **Shadow mode** | It calls. You judge. | Reading a setup: you judge each call before its result shows | 5 of its calls, closed and judged |
| **Supervised** | It asks. You decide. | Running a trader: the worst case in dollars, saying no, correcting it | 3 closed real trades you said yes to |
| **On its own** | It trades. You watch. | Reviewing a trader that is yours | Your hold. One tap takes it back. |

- **The five basics.** Your first five trades are named lessons, in order (`BASICS` in `lib/course/debrief.ts`). Before each one the ticket leads with that lesson's measure: for the stop, "If price gets to 58.25, this trade loses $1.55, fees in. You choose that number before you open." (`lessonLead` in `lib/course/check.ts`). Learn lists the course with each lesson's trade, what it made or cost, and its replay.
- **The tuition, capped before it starts.** Before the first deposit, the add-USDC sheet prices the whole course on your limits: "Your first five trades are the course. With your limits on $25 they can lose at most $2.50 at their stops." (`tuitionLine` in `lib/course/debrief.ts`). Your limits by default: 2% of the balance at risk at the stop, 5× at most, and no more trading that day after −5%.
- **Habits come first once they show.** After a loss, chasing a run, against the 1-hour trend, above your usual leverage, a stop wider than you first set: when a close carries one, the debrief teaches that instead, priced on your own trades (`habitOf`).
- **Only what closed counts.** No percentage, timer or score. Thirteen is the fastest path, never a promise, because two of the steps are your decisions. The server checks each step on every change (`lib/agent/gates.ts`): a call counts once it has closed and you have judged it (`lib/agent/judge.ts`), and the marks stay when you take it back.

## The replay

Every closed trade plays back in three beats run by the machine, and ends on the same three lines as the close.

1. **Set up, about 2.5 s.** Candles up to your entry. The machine draws the levels that stood at that moment, or says there were none: "Before you opened: no level, and a 2.5% run."
2. **The deciding move, held for a tap.** The machine rings it and rules it: "You opened 2.5% into a run. Cost $1.25." Then **Compares**, its one new job: its version of that one move, in magenta.
3. **The path, about 3 s.** Your trade traces in ink with the result counting. Its version runs beside it in magenta, labelled no money: "Mine: no trade. $0 instead of −$1.25. No money."

![An example replay on real SOL candles, production: the machine measures the deciding move, compares its version, runs both paths, and the end card with the three lines](docs/screens/replay.jpg)

<sub>An example lesson on real SOL candles, labelled EXAMPLE on screen. Production, 8 December 2026.</sub>

- **Its version changes one move only,** using only what was on the chart at your entry: no trade (a run and no level), a limit at the level ("Price never came back. Mine: no trade, $0." when it never fills), a stop just past the level, a lower leverage, a take profit at the next level, or the same trade. It is priced on the same candles with fees in, the stop counts before the take profit inside one candle, and when its version does worse than yours it says so in the same type (`mineOf` and `simulate` in `lib/course/beats.ts`).
- **The path is never missing.** The browser keeps the price every two seconds for the last hour (`lib/client/samples.ts`; nothing is sent anywhere), and the replay uses those readings when they cover the trade, candles for any gap. Candles are Pacifica's mark-price candles, the price stops and liquidations trigger on, which have no holes in quiet minutes (`klines` in `lib/markets/pacifica.ts`); a trade under 25 minutes plays on one-minute candles, and any missing candle is filled forward from the last close. The source is labelled under the chart: "Prices as this page saw them, every 2 s" or "From 1-minute mark-price candles".
- **Controls:** a tap pauses, the Set up · Open · Closed bar scrubs, the arrow keys step beats, Skip goes to the end card, and every line holds at least two seconds. With reduced motion, the replay is three still frames with Next.
- **The end card:** the three lines, then "All five moves" as a closed fold (the setup, the entry, the stop, the wait and the exit, each with its verdict), then Watch again and Next trade (`components/nacvik/Replay.tsx`).

## What is real

| What | Where to check it |
| --- | --- |
| The live app, Solana mainnet | [nacvik.xyz](https://nacvik.xyz) |
| The first deposit: 10 USDC into Pacifica's vault program `PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`, 6 Dec 2026 22:56 UTC | [Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2) |
| The first real orders: long SOL, $10.30 at 3× with its stop at $59.97 (22:58 UTC), closed by hand (22:59 UTC) | Pacifica order ids `15498096382` and `15498116340` |
| Nacvik's builder code `NACVIK` at 0.03%, registered by Pacifica on 7 Dec 2026 | `fee_rate` 0.0003 in Pacifica's `GET /api/v1/builder/overview` |
| An agent in public: its calls, its trader's real trades, its playbook rules with where each came from, its real orders with their stops | `/r/<name>`, switched on by its trader from the Agent tab (`lib/agent/public.ts`); an unknown name answers 404 |
| 253 tests in 36 files | `npm test` |

## Three minutes to a real trade

You need a Solana wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet), 10 USDC and a little SOL for fees.

1. **Connect.** Your wallet signs one message, and no transaction is sent. Your Pacifica history is read by your public address the moment you connect. Real money asks for one declaration: "I'm 18 or older, and I don't live in the US or anywhere else Pacifica isn't available."
2. **Add USDC.** Your wallet signs a USDC transfer into Pacifica's vault program, from 10 USDC. Long and Short open the moment your account shows it, usually within a minute.
3. **Approve trading.** Your wallet signs Pacifica's bind request for a trading key Nacvik holds encrypted, and, if you choose, Nacvik's 0.03% builder fee for exactly the rate shown.
4. **Hold to place.** Long or Short, the stop is already on the order, and the machine has measured it. Hold the button until the fill crosses it.

## How it is built

- **Stack:** Next.js 15 (App Router), React 19, Tailwind 4, framer-motion and react-query, on SQLite (better-sqlite3, WAL). The web app and the engine share the database. The first screen is rendered on the server with your session, so it arrives ready.
- **`lib/course`**, the teaching, pure and tested:
  - `debrief.ts`: the three lines for every close, the five basics, the habits, the lesson label ("LESSON 3 OF 5 · COST"), the tuition line;
  - `check.ts`: the ticket remembers. While you write an order it works out the context the trade would open with and checks it against your own trades, in order: after a loss, chasing, against the trend, leverage, the stop, then the rules only a draft can break (a take profit, its size against the fees, the level). The first match speaks;
  - `rules.ts`: the playbook rules, kept and broken, your trades priced inside and outside them ("Inside your rules" and "Outside them" on Learn, each with its trades and dollars), and the rule a proposal keeps (`callRule`);
  - `evidence.ts`: one append-only table for every decision that teaches either of you (`rule_made`, `rule_kept`, `rule_broken`, `hint_waited`, `call_judged`);
  - `beats.ts`: the replay's three beats, the levels that stood at the entry, its version and its path.
- **The machine** (`components/nacvik/trade/machine.ts`, `useArm.ts`): a rail, a carriage, an arm and the agent's magenta ring. It moves one axis at a time and only to do a job: Reads, Draws, Measures, Checks, Notes, Runs it back, and in the replay Compares. Each job leaves something on the chart and one line in the strip under it; a line stays at least two seconds; with reduced motion every move lands at once. Its levels are the read the agent trades on: levels price respected at least twice on the hourly candles (`lib/ta/structure`, `agentRead` in `components/venue/lib.ts`).
- **`engine/main.ts`**, always on:
  - every 3 seconds it marks every open call to the live price (stops, take profits, liquidations, funding) and sends the notifications that are due;
  - every minute each agent that's on takes a look, calls and then real;
  - every two minutes it reads what's new in each wallet's Pacifica history, and the agent relearns when it finds a new trade;
  - looks run beside the marking, so Claude thinking never holds up a stop.
- **`lib/agent`:** the earned steps (`gates.ts`), judged calls (`judge.ts`), the ready line (`ready.ts`), the six skills (`skills.ts`: Markets, Direction, Entries, Size, Exits, Habits, each plain arithmetic on your closed trades), the learner and the strategy, the step log, proposals and coaching, the verdict cache, the daily summary.
- **Claude** (`claude-opus-5-5` through the Anthropic SDK with structured outputs, `lib/agent/claude.ts`): writes your strategy from your own trades as plain rules with the trades and dollars behind each; gives a yes or a no with its reason on every setup, from the setup, your strategy, your rules, your recent answers and the CoinGecko context; answers Ask about your own trades. No Claude, no trade: if Claude can't be reached or today's budget is spent, the agent proposes and places nothing (`lib/agent/budget.ts`).
- **CoinGecko** (`lib/coingecko.ts`, `lib/live/pricecheck.ts`): every setup the agent judges carries the market's CoinGecko Pro context (rank, market cap, 24-hour volume, 24-hour and 7-day change, distance from its all-time high), and every real order first passes a price check: Pacifica's mark against CoinGecko's price, at most a minute old, refused when more than 1% apart.
- **`lib/live`**, real money on Pacifica:
  - **Deposit:** built in the browser from Pacifica's published SDK (`deposit.ts`). Its Solana calls go through the server to a Helius RPC (`app/api/solana/route.ts`), which allows only the calls a deposit needs, so no RPC key reaches the browser.
  - **Trading key:** an ed25519 key for your account, bound by your wallet's signature, encrypted at rest with AES-256-GCM (`keys.ts`). Taking it back deletes our only copy.
  - **Orders:** the trading key signs set-leverage and market orders. Every order carries its stop loss (and take profit when there is one), triggered on the mark price and held on Pacifica (`pacifica.ts`).
  - **Withdraw:** your wallet signs the withdrawal, and withdrawals go to your own wallet.
  - **Limits, one set of pure checks** in the browser, on the server, in the engine and in the tests (`limits.ts`): what a trade can lose at its stop counts the fees both ways and the most a fill may slip (0.5%); a new order is refused when today's result, what open trades could still lose at their stops and its own worst case would pass the day stop; the stop on every order can't be switched off.
  - **Your agent's size is earned** on its own real record (`earned.ts`): $25 a trade and 3× to start, the next size after every 5 real trades that close even or better together, fees in, a step back after 5 that close down, never past your limits.
- **How Nacvik earns:** Pacifica's builder program (`builder.ts`). Your wallet approves the rate once, in dollars before you sign; once approved, the fee counts in every worst case; declining it still lets you trade.
- **Web push:** `web-push` with VAPID keys made on each server, and `public/sw.js`: notifications when your agent asks, fills or stops with real money. Calls never notify.

**Tests:** `npm test` runs 253 tests in 36 files with `tsx --test`: the trade math (fees, funding, liquidation); the course, the debrief's three lines and its habits; the ticket checks and their order; rules kept and broken, inside and outside; the replay's beats, its version (no trade, the level that never fills, the stop past the level, lower leverage, worse than yours), its path from the page's readings or the candles, and candles filled forward; the earned steps and the ready line; judged calls, the gate's cutoff and the rule a proposal names; calls sized as the real trade would be on $1,000, $150, $30 and $10; Claude's budget; your limits, the agent's limits, the day stop with trades open and earned size; Nacvik's fee, byte for byte; Pacifica signing and its rate limit; the CoinGecko price check; public agent pages, with no wallet or transaction leaking unless its owner chooses.

```bash
npm install
cp .env.example .env.local   # then fill in the values
node scripts/vapid-keys.cjs  # push keys, made once per machine
npm run dev                  # the app on http://localhost:3100
npm run engine               # marking, agents, history, notifications
npm test
```

![The desktop, production, signed out: every market on the left; the chart with your agent's rail, its two levels and the try ticket's stop; the ticket with the machine's measure (this long is against SOL's 1-hour trend) and Wait; the log of what your agent did](docs/screens/desktop.jpg)

## What is not there yet

- **Real orders are ours so far.** The round trip above is our own, on the deployed build; no outside trader had funded an account by 8 December.
- **Its version is computed after the close,** on the same candles, not a no-money twin opened the moment you open.
- **Engine-side prices for real trades.** The engine marks calls every 3 seconds; a real trade's replay uses the page's 2-second readings when you watched it, and mark-price candles otherwise.
- **Before your first close, Learn holds three labelled examples** on real SOL candles rather than real trades.
- **A web app, not a store app.** It installs to the home screen from the browser, with push.

## What was built during the hackathon

The hackathon opened on 1 December 2026, and the repository's first commit is from the night before, 30 November. That first commit held the practice book and its math, the Pacifica and Jupiter market clients, Sign in with Solana, a first learner and practice agent, and a first trade screen. `lib/ta` (support, resistance and indicators, used by the agent's chart read) was carried over unchanged from our earlier ParallaxPay build.

Everything else is new from 1 December:

- **Real money on Pacifica:** the deposit from your wallet, Approve trading, orders with stops, close, withdraw, the daily stop, and reconciling with Pacifica.
- **Your agent on Claude:** your strategy, a yes or no on every setup with CoinGecko context, Ask, the daily sentence, the spend limit; proposals you can coach and the rules your corrections write; the step log and the engine's heartbeat; web push; Since you left.
- **Real money first** (4 December): your limits, the earned steps, your Pacifica history read when you connect, the six skills. Practice without a wallet was closed.
- **The CoinGecko price check** before real orders, and CoinGecko market context on screen.
- **Learning first** (5 December): the replay of every closed trade, the Replays tab, and the step-up evidence with its calls replayed.
- **Ready** (5 December): the ready line with its four modes and thirteen marks, the read of your history after connect, the share card.
- **Your size, your agent's size, Nacvik's fee** (6 December): any amount your balance and limits allow, your agent's size earned on its real record, and Nacvik's fee through Pacifica's builder program.
- **Your agent on the chart** (7 December): the trade screen as the first screen with a ticket you can try before connecting, the machine on the rail, your stop measured against its levels, the close run back second by second from prices recorded every two seconds, Trade, Agent and Learn as three tabs, the desktop as a venue, a chart you can move, and leverage measured on the chart.
- **The handover loop** (8 December): the course of five named lessons and the tuition cap; the debrief's three lines on every close with Make it a rule; the playbook you share, with each rule's source and "you kept 3 of 4"; the ticket that remembers, with its ruler, its line, Watch and Wait, kept and broken; the replay rebuilt in three beats with its version (Compares) and a path that is never missing, on mark-price candles; "Learn perps on real money. Train the agent that trades for you." and both halves under every mode; judged calls in Shadow mode, with your judgement as evidence, and the rule of yours each proposal names.
- **The Nacvik name and design,** and most of the 36 test files.

Risks and data in plain words: [`/risks`](https://nacvik.xyz/risks) and [`/privacy`](https://nacvik.xyz/privacy). MIT licensed.
