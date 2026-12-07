# Nacvik

**Train the agent that trades for you.** Perps on Solana with real USDC, from $10. Your agent works on the chart in front of you: a small machine on a rail reads the candles, draws the levels price respected, measures your stop against them, and runs every closed trade back second by second. It learns how you trade from every trade you close, and earns each step toward trading for you on evidence you can check. One tap takes it back. Live on Solana mainnet at **[nacvik.xyz](https://nacvik.xyz)**.

<p align="center"><img src="docs/screens/machine.gif" width="390" alt="Your agent at work on the live SOL chart: the carriage sweeps the candles, the arm draws the two levels price turned at, then measures the 7% between them, and each step is one line under the chart"></p>

Trained the way robots are: it watches you trade, it shadows you with calls that use no money, it trades while you supervise, then it trades on its own inside its limits and yours. The off switch is always yours.

- **Try it before you connect.** The trade screen is the first screen. Long or Short opens the real ticket on the live chart (on a desktop the ticket sits open beside the chart, with Long and Short at its top), the stop and the take profit drag on the chart in dollars, and your agent measures your stop against its levels: "Your stop is 0.4% above 58.38, where price turned twice. A test of that level would hit it first." Nothing is placed until you connect, and connecting is read only. Start with $10: on $10, your limits keep a trade's worst case to $0.20.
- **Already trading.** Connect, and your agent reads up to 2,000 of your past fills, prices your edge and your leaks in dollars with the trades behind each, and writes your strategy from them. Your history counts toward its first five trades: with five closed trades in it, your strategy is written on connect and its calls start within minutes. It follows your edge and never copies your leaks.

Most people who try perps lose money, and most perps apps teach nothing: a chart, a ticket, a number going up or down. Nacvik makes every close count twice: once as a lesson for you, and once as evidence for your agent.

## Two minutes with Nacvik

1. **Open [nacvik.xyz](https://nacvik.xyz)** on a desktop or a phone. Your agent reads the live chart in front of you and draws the two levels price respected.
2. **Try a trade.** Press Long or Short, drag the stop on the chart and change the leverage. Your agent measures the stop against its levels and draws where that leverage liquidates you. Nothing is placed until you connect, and connecting is read only.
3. **See the steps that take real trades to reach**, each labelled EXAMPLE on screen:
   - [a trade closing](https://nacvik.xyz/?demo=closed): your agent runs it back on the last two hours of real prices, then the result after fees and what it took from the trade;
   - [the read of a trader's history](https://nacvik.xyz/?demo=read), right after connecting;
   - [Shadow mode](https://nacvik.xyz/?demo=beside): its calls beside you, with no money;
   - [Supervised](https://nacvik.xyz/?demo=ask): it asks first with its stop, target and reason, and you coach it ([its Agent tab](https://nacvik.xyz/agent?demo=ask));
   - [On its own](https://nacvik.xyz/?demo=auto), and [what it did while you were away](https://nacvik.xyz/?demo=back).
4. **Real money is live** on Solana mainnet: deposits from your wallet, orders with their stops on Pacifica, closes and withdrawals. Our own first real trade through Nacvik opened and closed on 7 December.

![On a phone: the trade screen signed out, with your agent's two levels and its line; the try ticket with its note on the stop; an open trade with its levels, stop and take profit; a closed trade run back second by second, with what it cost](docs/screens/phone.jpg)

<sub>On a phone, 7 December 2026. The first two are production, signed out. The open trade and its run-back are the app's development previews, labelled EXAMPLE on screen.</sub>

![The desktop, signed out: every market on the left; the chart with your agent's rail, its levels and the try ticket's stop in the middle; the ticket and the log of what your agent did on the right](docs/screens/desktop.jpg)

## Your agent on the chart

Your agent is a machine you can watch: a rail along the top of the chart, a carriage on it, an arm, and the agent's magenta ring at the end of the arm. It moves one axis at a time, along the rail and then down the arm, and only to do a job. Every job leaves something on the chart and one line in the strip under it, on your numbers.

| It | What it leaves on the chart | Its line, as the app says it |
| --- | --- | --- |
| **Reads** | The carriage sweeps the candles, oldest to live. | "Read 5 days of SOL on the hour. Two levels it respected." |
| **Draws** | Each level, drawn across the chart, with the candles that touched it ringed and what price did there ("turned 4×"). | "62.49 turned price 4 times. I marked it." |
| **Measures** | A ruler between two prices: between its levels, from the price to a level, to the stop you just let go of, or to where your leverage liquidates you. | "SOL is between 58.38 and 62.49, 7% apart. Between them is where I'd trade it." |
| **Checks** | Before your order, the price beside CoinGecko's. | "Checked before your order: (price) here, (price) on CoinGecko, (gap) apart." |
| **Notes** | One of the thirteen graduations on its rail, inked from pencil when a trade, a call or a yes counts. | "Your trade 3 of 5, inked on my rail. 2 more, then I write your strategy." |
| **Runs it back** | The path price took while you were in, with the worst point and how it ended. | "0.07% against you at worst, then out by hand." |

- **Its levels are real.** They are the read the agent makes when it trades: levels price respected at least twice on the market's hourly candles, the nearest below and above (`lib/ta/structure`, `agentRead` in `components/venue/lib.ts`).
- **Your stop against its levels.** Let go of a stop just inside one of its levels, and it says a plain test of that level would hit it first. Anywhere else, it says what the stop costs and the trade-off ("Closer costs less, and gets hit more often."). A take profit goes on its level in one tap ("Take profit at its level, $62.49: +$1.85 if it fills.").
- **Leverage, measured before you trade.** Open the ticket or change the leverage, and it measures on the chart where that leverage liquidates you, then says it beside your stop: "At 3×, a 30.8% fall liquidates you. Your stop closes it first, at −$0.47." The line keeps to what holds while you decide; the prices move with the market, so the chart shows them live. The liquidation price stays on the chart while you decide and while a trade is open: a dotted red line when it's in view, or an arrow at the edge with its distance when it's past the scale ("Liquidation 42.68 · 30.8% below"). The percentage is the ticket's own, to one decimal (`Liq` in `components/nacvik/trade/TradeChart.tsx`, job 9 in `useArm.ts`).
- **A chart you can move.** Green and red candles, 500 of them loaded. Drag to go back in time; pinch, scroll or tap − and + to zoom; double-tap to fit, and Now to come back; hover, or press and hold on a phone, for a crosshair with the candle's open, high, low, close and time. On a phone the price scale fits the part above the ticket, so your price, your stop and your liquidation never sit under it. The machine's rail stays put while the candles move.
- **With a trade open,** the result moves with the live price (to the fraction of a cent on a small account), and the machine measures how far the stop and the take profit are, in dollars, and what funding costs the trade an hour.
- **When it asks,** it reads the chart first, then measures its own stop and target on it in dollars, with its reason ("SOL is back near $58.38, a level it has held. My stop goes just under it."), and only then says it is asking: "Nothing is placed until you say yes." Its stop and target stay drawn while you decide; coach it and it measures the new size.
- **The robot's rules.** One axis at a time. Between jobs the arm rises to the rail and the carriage parks over the live candle, with no motion of its own. A line stays at least two seconds, and the same job never plays twice in a row. A newer job stops the one in hand where it is; what it drew stays, and levels a trade cut short are drawn after. It works in the chart's own terms (a fraction across the candles, and a price), so what it drew stays right when the scale moves. With reduced motion on, every move lands at once (`components/nacvik/trade/machine.ts`, `useArm.ts`).
- **The run-back is what this page saw.** The browser keeps the price every two seconds for the last hour (`lib/client/samples.ts`; nothing is sent anywhere). When a trade closes, the chart becomes "Your trade, second by second" and the machine traces the path from those readings, with where you went in, the worst it went against you and how it ended, each computed from the path. Under ten readings it says "Too short to show a path" instead of drawing one (`lib/client/runback.ts`).
- **The result, honestly.** Until the fill lands, the close shows an estimate with fees in. Then the result comes from the fill: the price move, the fees to open and close, the funding, and what you learned in dollars ("$0.008 in fees on $10.32 of SOL. SOL had to rise 0.08% before you made anything."). Under it, what your agent took from the trade: the entry, the size and the exit, skill by skill (`components/nacvik/trade/Cards.tsx`, `lib/client/facts.ts`).
- **On a desktop,** the same machine works over a wider chart, with every market beside it and a log of everything it did, newest first: each line is a move it made on the chart.

## The ready line

Thirteen marks in three groups say how ready your agent is. On the chart they are graduations on the machine's rail; on the Agent tab they are drawn with the two marks the brand owns, you the ink dot and your agent the magenta ring.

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
  - on the chart: the thirteen marks are graduations on the machine's rail, in pencil until they're earned, and the machine inks each one as it counts;
  - in the strip under the chart: the mode and its count ("Supervised · 0 of 3 yeses");
  - on the Agent tab: the same track, big. The rail and the carriage parked over the next mark it needs, the four modes named under their marks, one sentence for where it is, and one button that changes with the step (Connect wallet, Make a trade, Watch it work, See its calls, Let it trade on its own, Take it back). Under it, its six skills as tiles with a meter each, its limits as four tiles, and every other section one tap away: its trades and calls, its strategy, today's steps, Ask your agent, In public and the chart it reads; "The line, trade by trade" shows every inked mark with the trade or the call behind it, each opening its replay;
  - on the handover page: the same track, small;
  - in the read after connect;
  - at the end of every replay: "One close closer." when that close counted.
- **Mode changes:** on the Agent tab, a hairline box sits around the mode word for five seconds, the way a flight deck shows a mode change (`components/nacvik/Ready.tsx`).

## How you learn

1. **A trade to try, before you connect.** Long or Short on the first screen opens the real ticket on the live chart: "Long SOL with $20 at 3×, stop 2%." The stop and the take profit drag on the chart in dollars, and your agent measures the stop you let go of against its levels. Nothing is placed until you connect (`components/nacvik/trade/TradeScreen.tsx`, `TicketSheet.tsx`).
2. **The close teaches at once.** When a trade closes, the machine runs it back second by second on the chart, and the result card counts it in dollars: the move, the fees, the funding, and the move the trade needed before it made anything (see [Your agent on the chart](#your-agent-on-the-chart)).
3. **Every trade plays back.** From the result card, History or Replays, the replay plays on that trade's own candles in under nine seconds, skippable:
   - **Five moves:** the setup, the entry, the stop, the wait and the exit, each with its verdict: Right, Noted, or Cost $X when the dollars can be counted.
   - **Losses too:** a loss gets the same replay as a win.
   - **The stop's worth:** when a stop closed the trade, the replay shows what holding without it would be worth now.
   - **Two lessons:** it ends on what you learned, in one line, and what your agent learned, from a rule in your strategy when one matches (`movesOf` and `lessonOf` in `lib/client/replay.ts`, `components/nacvik/Replay.tsx`).
4. **Replays.** A tab beside Trade: every closed trade, newest first, with its picture, its lesson and what it cost. The headline is computed from your own trades: how many lessons, what they cost or paid you, and whether every loss ended at its stop. Until your first close it holds lessons on real SOL charts (`/replays`).
5. **The trade itself teaches.** A trade is one sentence ("Long SOL with $20 at 3×, stop 2%"). Before you open it, the chart draws it in dollars ("Stop −$1.55") and the ticket says it plainly: "If SOL falls to $59.23, the stop closes it. You lose $1.55. Fee $0.024." The stop's dollars count the fees both ways and the most an order's fill may slip (`lossAtStop` in `lib/live/limits.ts`). With the trade open, it shows what closing now would give after fees, the worst case from here, and the liquidation price.
   - **Any amount:** type it, or pick from amounts scaled to your free USDC; Most is the most your limit allows at that stop and leverage. There is no dollar cap on your own trades, only your balance and your limits (`amountPresets` in `lib/live/limits.ts`).
6. **Your limits:** by default 2% of your balance at risk at the stop, 5× at most, and no more trading that day after −5%. You can set 0.5–5%, 1–10× and 2–10%. A tighter limit applies at once; a looser one waits for 00:00 UTC, so a limit is never loosened in the middle of a bad day.

| The replay | The lesson it ends on |
| --- | --- |
| ![A replay at night: the trade in one sentence, its result riding the candles, and the move it is on with its verdict](docs/screens/replay.jpg) | ![The lesson card: what you learned, what your agent learned, the five moves with their verdicts, and what the lesson cost](docs/screens/lesson.jpg) |

<sub>From 5 December 2026; the replay is unchanged since.</sub>

The free steps are the try ticket and the lessons on real past candles in Replays. There is no practice money: every trade you make is real USDC on Pacifica, from $10, with its stop.

## Your agent learns with you

The strip under the chart always says which mode your agent is in and its count, and the Agent tab says what its next step needs. Your agent is the magenta ring, you are the ink dot, on every screen.

1. **It learns how you trade.**
   - **Your history first:** when you connect, it reads your Pacifica history by your wallet's public address (up to 2,000 fills) and the chart at your last 60 entries. After that it reads what's new every two minutes, trades you make on Pacifica outside Nacvik included (`lib/live/learnreal.ts`).
   - **The read:** while the fills arrive, the screen counts them as they land and the first five marks fill as your closed trades are found. Then it shows one sentence about your money (Claude's, when it has written your strategy), your edge and your leaks in dollars with the trades behind each, and the net over all your trades. Nothing is placed by connecting (`components/nacvik/Read.tsx`).
   - **Six skills:** Markets, Direction, Entries, Size, Exits and Habits. Each is plain arithmetic on your closed trades, so every number traces back to them. Habits are what cost you (revenge trades, chasing, widened stops, too much leverage), and the agent never copies them (`lib/agent/skills.ts`).
   - **Your strategy:** after five of your trades, Claude writes your strategy as plain rules, each with the trades and dollars behind it. Each replay's "Your agent learned" line comes from it.
2. **It earns your trading, step by step,** on evidence shown before every step. The server checks each step on every change (`lib/agent/gates.ts`); stepping down is always open.
   1. **Shadow mode: it makes calls.** Once it has your strategy, it makes calls: trades with no money on live Pacifica prices, with fees, funding and liquidation, closed like real ones. Each call is the size its real trade would be on your account now: your equity and free USDC, your limits, its earned size and 3×, and Pacifica's smallest order (`lib/live/callsize.ts`). A setup it couldn't take for real is a step that says why.
   2. **The evidence.** The handover page (`/account`, opened from the Agent tab) shows where it is on its steps and its latest calls as replays on their own candles, "no money" beside every result. It leads with discipline ("It set a stop on all 5, so no call lost more than $1.25"), then you beside it (`components/nacvik/PassView.tsx`).
   3. **Supervised: it asks first.** After five of its calls have closed, you can hold to let it ask: it brings you real trades with side, size, what the stop costs and a meter for every limit the trade must fit. Nothing is placed until you say yes.
      - **Coaching:** Too big, Wait for the trend, or Too much leverage. Each correction resizes the trade and becomes a rule in its Playbook ("From your correction, today").
      - **Your answers teach it:** skip two of its proposals of one market and side in a row and it leaves that trade alone for a day, and says so. Claude reads your recent answers before every yes or no, and two new answers (skips, corrections, "would you have taken it?") make Claude rewrite your strategy.
   4. **On its own.** After three real trades you said yes to have closed, you can hold again to let it trade your USDC on its own: at its earned size ($25 a trade to start), 3× at most, a stop on every order, and its own day stop (−$10 to start), or your limits where they're tighter. Its real trades replay like yours, in its voice. It tells you when it asks, fills or stops, and when you come back, what it did, in one sentence.

**Your agent in public, if you choose:** `/r/<name>` shows its calls beside your real trades, its Playbook rules with where each came from, its steps with times, and its real orders with their stops. Your wallet stays hidden unless you choose to show it (`lib/agent/public.ts`).

## How Solana is used

**Why Solana:** a $10 account only works where a deposit settles in seconds and costs a fraction of a cent, and where real perps markets sit on the same chain as your wallet.

- **Sign in with Solana:** your wallet signs a one-time message, and no transaction is sent. A signed cookie keeps you signed in for 30 days.
- **Markets:** all 80 Pacifica perps (crypto, memes, stocks, gold and oil), live from Pacifica, the perps exchange on Solana, each with its logo from Pacifica.
- **Real money on Pacifica, Solana mainnet:**
  - **Deposit:**
    - Your wallet signs a USDC transfer into Pacifica's vault program (`PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`).
    - The transfer is built in the browser from Pacifica's published SDK (`lib/live/deposit.ts`). The minimum is 10 USDC.
    - Its Solana calls go through the server to a Helius RPC (`app/api/solana/route.ts`). The route allows only the calls a deposit needs and limits each address per hour, so no RPC key reaches the browser.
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
- **Your history:** fills and orders are read from Pacifica's public API by address (`lib/live/history.ts`), one page at a time, within Pacifica's rate limit. With `PACIFICA_API_KEY` set (a Pacifica API config key), market reads carry it as `PF-API-KEY`, for Pacifica's higher limit.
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

**Risks and data, in plain words:** [`/risks`](https://nacvik.xyz/risks) says what can go wrong, with you or your agent trading, and [`/privacy`](https://nacvik.xyz/privacy) lists everything the server keeps and who else sees what. Both are linked from the declaration and from your limits.

## How Nacvik earns

Nacvik earns through Pacifica's builder program: a small fee on the orders it places, added to Pacifica's own fee and paid to Nacvik by Pacifica (`lib/live/builder.ts`).

Live since 7 December 2026: builder code `NACVIK`, registered by Pacifica at 0.03% (`fee_rate` 0.0003 in `GET /api/v1/builder/overview`).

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

`npm test` runs 212 tests in 31 files with `tsx --test`. They cover:
- the trade math: fees, funding and liquidation;
- the run-back: a trade too short for a path says so, the worst point read off the path for a long and a short, a stop or a take profit named in the line, readings before the entry kept as context only, the move a trade needed before it made anything, and the price kept every two seconds for an hour;
- the example close: two hours by the clock even when Pacifica skipped a quiet five-minute candle, the stop filling inside the candle that reached it, never the candle still forming, fees and funding adding up to the result, no example for a market too quiet to draw, and its lessons read by the same code as a real trade's;
- the replay: the five moves and their verdicts, the two lessons, what holding without the stop would be worth, and lessons found on real candles (a stop example never reaches its target first, a chase example never recovers); your agent's calls in its own voice, with no money and never a profit line;
- the learner, and the words for the agent's levels (what price did there, never where price is now);
- the agent's mind;
- the earned steps, and the ready line: an empty line for a stranger, history counting as the first five, supervised opening only at five closed calls, the marks kept when you take it back, never fewer inked marks than the step the agent stands on, and never a percentage, timer, score or a promise of thirteen;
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
- **Learning first** (5 December): lesson one on real SOL candles with a stop you drag (on 7 December the try ticket on the live chart took its place), the replay of every closed trade with its two lessons, Replays, and the step-up evidence: its calls replayed, discipline first.
- **Ready** (5 December): "Train the agent that trades for you." The ready line with its four modes, the two doors on the first screen, the read of your history after connect, the beat after every close, and the share card.
- **Your size, your agent's size, Nacvik's fee** (6 December): any amount your balance and limits allow, your agent's size earned on its real record, and Nacvik's fee through Pacifica's builder program.
- **Your agent on the chart** (7 December), after our first real-money test on a phone: the trade screen as the first screen, with a ticket you can try before connecting; the machine on the rail that reads, draws, measures, checks, notes and runs it back; your stop measured against its levels; the close run back second by second from prices recorded every two seconds, with the result counted from the fill; the thirteen marks as graduations the machine inks; Trade, Agent and Replays as three tabs; the desktop as a venue with every market, the chart and a log of the machine's moves; and fixes for false closes and stuck fills (Pacifica's live stream, and a rate limit that puts your taps first).
- **Clarity** (7 December): a chart you can move (drag, zoom, crosshair, green and red candles), one track for your agent on the chart, the Agent tab and the handover page, and leverage measured on the chart before you trade.
- **Details** (7 and 8 December): every market wears its logo from Pacifica, Long and Short sit plainly on the desktop ticket, each skill tile says when it is learned, and the leverage line keeps to numbers that hold while you decide.
- **The Nacvik name and design.**
- **Most of the 30 test files.**

MIT licensed.
