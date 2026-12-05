# Nacvik

**Train the agent that trades for you.** Perps on Solana, real USDC from $10. Every trade you close teaches you something and gets your agent closer to ready. It earns each step on evidence you can check, and one tap takes it back. Live on Solana mainnet at **[parallaxpay.xyz](https://parallaxpay.xyz)**.

Trained the way robots are: it watches you trade, it shadows you with calls that use no money, it trades while you supervise, then it trades on its own inside its limits and yours. The off switch is always yours.

- **New to perps.** Lesson one plays on real SOL candles before you connect anything: a $20 long at 3× runs to its stop, "−$1.25, not your $20", then the stop is yours to drag. Start with $10: on $10, your limits keep a trade's worst case to $0.20. Every trade you close plays back on its own candles and ends with what you learned and what your agent learned.
- **Already trading.** Connect, and your agent reads up to 2,000 of your past fills, prices your edge and your leaks in dollars with the trades behind each, and writes your strategy from them. Your history counts toward its first five trades: with five closed trades in it, your strategy is written on connect and its calls start within minutes. It follows your edge and never copies your leaks.

Most people who try perps lose money, and most perps apps teach nothing: a chart, a ticket, a number going up or down. Nacvik makes every close count twice: once as a lesson for you, and once as evidence for your agent.

![The first screen: the line, how an agent gets ready (watching, shadow mode, supervised, on its own, with the marks each needs), and two doors, I'm new to perps and I already trade](docs/screens/first.jpg)

![On a phone: the first screen, the read of a trader's history (labelled example), the lesson a replay ends on, and the evidence your agent shows before it asks to trade](docs/screens/phone.jpg)

| The replay | The lesson it ends on |
| --- | --- |
| ![A replay at night: the trade in one sentence, its result riding the candles, and the move it is on with its verdict](docs/screens/replay.jpg) | ![The lesson card: what you learned, what your agent learned, the five moves with their verdicts, and what the lesson cost](docs/screens/lesson.jpg) |

<sub>Screenshots from the app on 5 December 2026, signed out. The read and the step-up are their labelled examples.</sub>

## The ready line

One object on every screen says how ready your agent is: thirteen marks in three groups, drawn with the two marks the brand owns, you the ink dot and your agent the magenta ring.

| Mode | What it does | What moves it on | Marks |
| --- | --- | --- | --- |
| **Watching** | It learns from your trades. | 5 of your closed trades. Your history counts. | 5 ink dots |
| **Shadow mode** | It makes calls: trades with no money, on live prices. | 5 of its closed calls | 5 magenta rings |
| **Supervised** | It asks first, and you say yes. | 3 closed real trades you said yes to | 3 dots inside rings |
| **On its own** | It trades inside its limits and yours. | Your hold. One tap takes it back. | |

- **Only what closed counts.** There is no percentage, timer or score. Thirteen is the fastest path, never a promise, because two of the steps are your decisions.
- **Its size is earned too.** On its own it starts at $25 a trade, 3×. Every 5 of its real trades that close even or better together, fees in, earn it the next size, up to yours; 5 that close down step it back (see [Earned size](#earned-size)).
- **Checked on the server.** The server checks each step on every change (`lib/agent/gates.ts`). The marks stay when you take it back.
- **One model everywhere.** The line's arithmetic is one pure function, read by every screen and the tests (`lib/agent/ready.ts`).
- **Where it shows:**
  - the first screen, empty for someone new;
  - under the chart on the phone;
  - at the head of the desktop agent column, as a ladder;
  - the agent's sheet and the step-up;
  - the read after connect;
  - the end of every replay: "One close closer." when that close counted.
- **Mode changes:** a hairline box sits around the mode word for five seconds, the way a flight deck shows a mode change, and a new mark drops into its slot (`components/nacvik/Ready.tsx`).

## How you learn

1. **Lesson one, before you connect.** The first screen plays a real long on SOL's last 24 days of 1-hour candles: $20 at 3×, stop 2%, to its stop, "−$1.25, not your $20." Then the stop is yours to drag (or move with the arrow keys), and the same candles answer: a tighter stop fills sooner for less, a wider one fills later for more, and one too wide never fills while the loss keeps growing. The lessons are found in the candles, not drawn by hand (`realChartLessons` in `lib/client/replay.ts`, `components/nacvik/LessonOne.tsx`).
2. **Every trade plays back.** When a trade closes, the desk says "Closed. Watch it back with me," and the replay plays on that trade's own candles in under nine seconds, skippable:
   - **Five moves:** the setup, the entry, the stop, the wait and the exit, each with its verdict: Right, Noted, or Cost $X when the dollars can be counted.
   - **Losses too:** a loss gets the same replay as a win.
   - **The stop's worth:** when a stop closed the trade, the replay shows what holding without it would be worth now.
   - **Two lessons:** it ends on what you learned, in one line, and what your agent learned, from a rule in your strategy when one matches (`movesOf` and `lessonOf` in `lib/client/replay.ts`, `components/nacvik/Replay.tsx`).
3. **Replays.** A tab beside Trade: every closed trade, newest first, with its picture, its lesson and what it cost. The headline is computed from your own trades: how many lessons, what they cost or paid you, and whether every loss ended at its stop. Until your first close it holds lessons on real SOL charts (`/replays`).
4. **The trade itself teaches.** A trade is one sentence ("Long SOL with $20 at 3×, stop 2%"). Before you open it, the chart draws its future in dollars: the stop as "−$1.54, not your $20" (the fees and the most an order's fill may slip, in), the take profit, and liquidation.
   - **Any amount:** type it, or pick from amounts scaled to your free USDC; Most is the most your limit allows at that stop and leverage. There is no dollar cap on your own trades, only your balance and your limits (`amountPresets` in `lib/live/limits.ts`).
5. **Your limits:** by default 2% of your balance at risk at the stop, 5× at most, and no more trading that day after −5%. You can set 0.5–5%, 1–10× and 2–10%. A tighter limit applies at once; a looser one waits for 00:00 UTC, so a limit is never loosened in the middle of a bad day.

The free step is the lesson on real past candles. There is no practice money: every trade you make is real USDC on Pacifica, from $10, with its stop.

## Your agent learns with you

The ready line on the desk always says which mode your agent is in and what its next step needs. Your agent is the magenta ring, you are the ink dot, on every screen.

1. **It learns how you trade.**
   - **Your history first:** when you connect, it reads your Pacifica history by your wallet's public address (up to 2,000 fills) and the chart at your last 60 entries. After that it reads what's new every two minutes, trades you make on Pacifica outside Nacvik included (`lib/live/learnreal.ts`).
   - **The read:** while the fills arrive, the screen counts them as they land and the first five marks fill as your closed trades are found. Then it shows one sentence about your money (Claude's, when it has written your strategy), your edge and your leaks in dollars with the trades behind each, and the net over all your trades. Nothing is placed by connecting (`components/nacvik/Read.tsx`).
   - **Six skills:** Markets, Direction, Entries, Size, Exits and Habits. Each is plain arithmetic on your closed trades, so every number traces back to them. Habits are what cost you (revenge trades, chasing, widened stops, too much leverage), and the agent never copies them (`lib/agent/skills.ts`).
   - **Your strategy:** after five of your trades, Claude writes your strategy as plain rules, each with the trades and dollars behind it. Each replay's "Your agent learned" line comes from it.
2. **It earns your trading, step by step,** on evidence shown before every step. The server checks each step on every change (`lib/agent/gates.ts`); stepping down is always open.
   1. **Shadow mode: it makes calls.** Once it has your strategy, it makes calls: trades with no money on live Pacifica prices, with fees, funding and liquidation, closed like real ones. Each call is the size its real trade would be on your account now: your equity and free USDC, your limits, its earned size and 3×, and Pacifica's smallest order (`lib/live/callsize.ts`). A setup it couldn't take for real is a step that says why.
   2. **The evidence.** Your agent's page shows where it is on its steps and its latest calls as replays on their own candles, "no money" beside every result. It leads with discipline ("It set a stop on all 5, so no call lost more than $1.25"), then you beside it (`components/nacvik/PassView.tsx`).
   3. **Supervised: it asks first.** After five of its calls have closed, you can hold to let it ask: it brings you real trades with side, size, what the stop costs and a meter for every limit the trade must fit. Nothing is placed until you say yes.
      - **Coaching:** Too big, Wait for the trend, or Too much leverage. Each correction resizes the trade and becomes a rule in its Playbook ("From your correction, today").
      - **Your answers teach it:** skip two of its proposals of one market and side in a row and it leaves that trade alone for a day, and says so. Claude reads your recent answers before every yes or no, and two new answers (skips, corrections, "would you have taken it?") make Claude rewrite your strategy.
   4. **On its own.** After three real trades you said yes to have closed, you can hold again to let it trade your USDC on its own: at its earned size ($25 a trade to start), 3× at most, a stop on every order, and its own day stop (−$10 to start), or your limits where they're tighter. Its real trades replay like yours, in its voice. It tells you when it asks, fills or stops, and when you come back, what it did, in one sentence.

**Your agent in public, if you choose:** `/r/<name>` shows its calls beside your real trades, its Playbook rules with where each came from, its steps with times, and its real orders with their stops. Your wallet stays hidden unless you choose to show it (`lib/agent/public.ts`).

## How Solana is used

- **Sign in with Solana:** your wallet signs a one-time message, and no transaction is sent. A signed cookie keeps you signed in for 30 days.
- **Markets:** all 80 Pacifica perps (crypto, memes, stocks, gold and oil), live from Pacifica, the perps exchange on Solana.
- **Real money on Pacifica, Solana mainnet:**
  - **Deposit:**
    - Your wallet signs a USDC transfer into Pacifica's vault program (`PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`).
    - The transfer is built in the browser from Pacifica's published SDK (`lib/live/deposit.ts`). The minimum is 10 USDC.
  - **Approve trading:**
    - The server makes an ed25519 trading key for your account, and your wallet signs Pacifica's bind request.
    - The key is encrypted at rest with AES-256-GCM (`lib/live/keys.ts`).
  - **Nacvik's fee:** your wallet signs Pacifica's builder-code approval (`approve_builder_code`), for exactly the rate shown. See [How Nacvik earns](#how-nacvik-earns).
  - **Orders:**
    - The trading key signs two kinds of request: set leverage, and a market order.
    - Every order carries its stop loss (and take profit when there is one). They trigger on the mark price and are held on Pacifica (`lib/live/pacifica.ts`).
    - Once your wallet approved Nacvik's fee, every order also carries Nacvik's builder code, signed with the order.
  - **Withdraw:** your wallet signs the withdrawal, and withdrawals go to your own wallet.
  - **Take the key back:** this deletes our only copy of the trading key.
- **Your history:** fills and orders are read from Pacifica's public API by address (`lib/live/history.ts`), one page at a time, within Pacifica's rate limit.
- **The Phoenix lab** (`lib/phoenix`, `/live/lab`):
  - A private lab for trading on Phoenix, Solana's onchain order book.
  - Every transaction is simulated before a wallet sees it.
  - It is off in public deployments.

## How CoinGecko API is used

- **Context for every setup your agent judges:** each one, for a call or for real money, carries the market's CoinGecko Pro context:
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
  - Claude writes your strategy from your own trades, your Pacifica history included, as plain rules.
  - Each rule shows the trades and dollars behind it.
- **Every setup, calls and real:**
  - **The call:** a yes or a no with its reason, from the setup, your strategy, your coach rules, your recent answers and the CoinGecko context.
  - **Stored:** the reason is kept with the proposal or order, and shown to you.
  - **Cached:** a no is reused for 30 minutes and a yes for 10, unless the read changes, so a setup that lasts doesn't call Claude every minute.
- **Ask your agent:** answers about your own trades in plain sentences, streamed, at most 30 an hour per wallet.
- **Since you left:** one sentence about the day, at most one request per person a day.
- **No Claude, no trade:** if Claude can't be reached, or today's budget is used up (`CLAUDE_DAILY_CALLS` requests), the agent doesn't trade or propose until it can ask again.
- **Real money first:** Ask stops at 80% of the day's requests and the agents' calls at 85%, so a busy day of calls never pauses an agent trading real money (`lib/agent/budget.ts`).

## Your limits and your agent's

| | You | Your agent |
| --- | --- | --- |
| Per trade | 2% of your balance at risk at the stop (0.5–5%), any amount up to your free USDC | Earned: $25 to start, up to your size, inside your risk limit |
| Leverage | 5× (1–10×) | 3×, or yours if lower |
| Daily stop | −5% of the day's starting balance (2–10%) | Earned: −$10 to start, or yours if tighter |
| Stop on every order | always | always |

**One set of pure checks** (`lib/live/limits.ts`) runs in the browser, on the server, in the engine and in the tests:
- **Bolder strategies:** your strategy can be bolder than the limits, but a real order is held to them ("Your strategy says $60 at 5×. Real money is held to $25 and 3×, so that is what I place.").
- **Coach rules:** they are clamped by the server.
- **The stop:** the rule that every order has a stop can't be switched off.
- **The worst case:** what a trade can lose at its stop counts a fill as far off the price as the order allows (0.5%) and the fees both ways (Pacifica's taker fee, and Nacvik's once approved), with the stop on Pacifica's tick. The ticket, your agent's sizes and the server use the same formula, so the most the ticket offers always passes.
- **The day stop, with trades open:** a new order, yours or your agent's, is refused when today's result, what the open positions could still lose at their stops (all the way to liquidation for one with no stop) and its own worst case would pass the day stop. Your agent checks this before Claude is asked, and says why it passed.
- **Orders that may still fill:** one Pacifica doesn't answer blocks that market for two minutes, so a second tap can't double it. A stop or take profit left on a market by a closed position is cancelled before a new one opens there. If Pacifica shows no stop on a trade your agent opened, it closes it at once and tells you.
- **The price check:** every real order first passes the CoinGecko price check above.

### Earned size

Your agent's size grows only with its own real record (`lib/live/earned.ts`, checked on every order by the server):

| Its size a trade | $25 | $50 | $100 | $250 | $500 | $1,000 | Your size |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Its day stop | −$10 | −$20 | −$40 | −$100 | −$200 | −$400 | Yours |

- **Up:** every 5 of its real trades that close even or better together, fees in, earn the next size. At the top, only your limits apply.
- **Down:** 5 that close down step it back a size, never below $25, and a liquidation steps it back at once.
- **Always inside yours:** 3× at most, and your risk limit, your leverage and your day stop come first at every size.
- **Shown where it acts:** its size and what earns the next one sit under its ladder ("2 more real trades that close even or better together, fees in, and it’s $50 a trade. 3 of 5 so far, +$1.84."), and the step-up and Approve trading say its size in words. Calls are sized the same way, so its calls show the trades it would really place.

**Who can use it:** Nacvik is real money only. Its first step asks for one declaration: "I'm 18 or older, and I don't live in the US or anywhere else Pacifica isn't available." The server keeps when it was given, and Approve trading won't proceed without it. Pacifica's own terms bar some countries, and Nacvik places orders from its server, so it must not become a way around that.

**Risks and data, in plain words:** [`/risks`](https://parallaxpay.xyz/risks) says what can go wrong, with you or your agent trading, and [`/privacy`](https://parallaxpay.xyz/privacy) lists everything the server keeps and who else sees what. Both are linked from the declaration and from your limits.

## How Nacvik earns

Nacvik earns through Pacifica's builder program: a small fee on the orders it places, added to Pacifica's own fee and paid to Nacvik by Pacifica (`lib/live/builder.ts`).

- **Approved once, by your wallet:** one more signature in Approve trading (no transaction), for exactly the rate shown and never more. Pacifica refuses an order whose code charges more than the wallet approved.
- **In dollars, before you sign:** the approval says the rate and what it is on a $1,000 order, and the ticket's fee line shows Nacvik's part of every order. Account shows it and whether you approved it.
- **In every worst case:** once approved, the fee counts in the stop's worst case, the most the ticket offers, your agent's sizes and calls, and the server's checks.
- **Never in the way of a trade:** declining it still lets you trade. An order Pacifica refuses because of the code is sent once more without it, and the approval is asked for again.
- **Two settings:** `PACIFICA_BUILDER_CODE` and `PACIFICA_BUILDER_FEE`, a fraction of the order's size (0.0003 for 0.03%, at most 0.1%). Until both are set, Nacvik charges nothing and none of this shows.

## How it's built

- **Stack:** Next.js 15 (App Router), React 19, Tailwind 4, framer-motion and react-query, on SQLite (better-sqlite3, WAL). The web app and the engine share the database. The first screen is rendered on the server with your session, so it arrives ready.
- **`engine/main.ts`** is always on.
  - **Every 3 seconds:** it marks every open call to the live price (stops, take profits, liquidations, funding), and sends the notifications that are due.
  - **Every minute:** each agent that's on takes a look, calls and then real.
  - **Every two minutes:** it reads what's new in each wallet's Pacifica history, and the agent relearns when it finds a new trade.
  - **Real trades:** they are followed on Pacifica, to see whether a stop or a take profit closed them.
  - **Looks run beside the marking,** so Claude thinking never holds up a stop. Each look leaves a heartbeat for "Next look in".
- **`lib/agent`:**
  - the earned steps (`gates.ts`);
  - the six skills (`skills.ts`);
  - the learner and the strategy;
  - the step log (everything the agent did and why, calls and real);
  - proposals, corrections and coach rules;
  - the verdict cache;
  - the daily summary.
- **`lib/live`:**
  - the Pacifica client and request signing;
  - your Pacifica history;
  - the deposit;
  - keys;
  - your limits and the agent's;
  - the real-money loop.
- **`lib/practice`:** the book your agent's calls run on (fees, funding and liquidation, on live prices).
- **Web push:**
  - `web-push`, with VAPID keys made on each server;
  - `public/sw.js`;
  - notifications when your agent asks, fills or stops with real money, and when the daily stop is reached. Calls never notify.

## Tests

`npm test` runs 189 tests in 27 files with `tsx --test`. They cover:
- the trade math: fees, funding and liquidation;
- the replay: the five moves and their verdicts, the two lessons, what holding without the stop would be worth, and lessons found on real candles (a stop example never reaches its target first, a chase example never recovers); your agent's calls in its own voice, with no money and never a profit line;
- the learner, and the words for the agent's levels (what price did there, never where price is now);
- the agent's mind;
- the earned steps, and the ready line: an empty line for a stranger, history counting as the first five, supervised opening only at five closed calls, the marks kept when you take it back, and never a percentage, timer, score or a promise of thirteen;
- calls sized as the real trade would be on your account: $1,000, $150, $30 and $10, no USDC, and Pacifica not answering;
- the step log;
- Ask, and Claude's daily budget with its shares for Ask, calls and real money;
- learning from your answers: skips, corrections and "would you have taken it?";
- push;
- the daily summary;
- Pacifica request signing, and its burst limit: a read waits out a 429, a signed request is never sent twice;
- your Pacifica history and the real trades read from it;
- the real-money flow, your limits, the agent's limits and the declaration, including a small account where only a closer stop fits;
- earned size: up on 5 real trades that close even or better together, fees in, down on 5 that close down and at once on a liquidation, never below $25, your size at the top, and the amounts offered for your balance;
- Nacvik's fee: nothing until both settings are well-formed, the approval your wallet signs byte for byte and checked before Pacifica sees it, the code on orders and closes only once approved, an order refused for the code sent once more without it, and every worst case counting it;
- the day stop: a first deposit before Pacifica has any equity history is never a loss, dust is no stop, and the stop grows with deposits;
- the day stop with trades open: what they could still lose at their stops counts against a new order, yours and your agent's, and your agent's check comes before Claude is asked;
- the worst case and sizing: the most a trade can be at your limit passes the order checks across three markets, four stops, three leverages and both sides;
- an order Pacifica never answers, a stop left behind by a closed position, and your agent's trade showing no stop;
- switching your agent while its look is still asking Claude: to ask first nothing is sent, to off nothing is proposed, and a stored mode its earned steps don't reach does nothing;
- the CoinGecko price check;
- public agent pages, including that no wallet or transaction leaks unless its owner chooses;
- that sessions without a wallet are closed: no new ones, and an old one's agent stays still;
- the market data's last good answer and warm start: an old price is never served as live, and a hung refresh can't freeze a market;
- the Phoenix lab.

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the values
node scripts/vapid-keys.cjs  # push keys, made once per machine
npm run dev                  # the app on http://localhost:3100
npm run engine               # marking, agents, history, notifications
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
- **Asking and trading for you:**
  - proposals you can coach, and the rules your corrections write;
  - the step log and the engine's heartbeat;
  - web push;
  - Since you left.
- **Real money first** (4 December): your limits, the earned steps (calls, asking first, trading on its own), your Pacifica history read when you connect, and the six skills. Practice without a wallet was closed.
- **The CoinGecko price check** before real orders, and CoinGecko market context on screen.
- **Learning first** (5 December): lesson one on real SOL candles with a stop you drag, the replay of every closed trade with its two lessons, Replays, and the step-up evidence: its calls replayed, discipline first.
- **Ready** (5 December): "Train the agent that trades for you." The ready line with its four modes, the two doors on the first screen, the read of your history after connect, the beat after every close, and the share card.
- **Your size, your agent's size, Nacvik's fee** (6 December): any amount your balance and limits allow, your agent's size earned on its real record, and Nacvik's fee through Pacifica's builder program.
- **The Nacvik name and design.**
- **Most of the 27 test files.**

MIT licensed.
