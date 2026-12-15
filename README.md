# Nacvik

**Learn perps on real money. Train the agent that trades for you.**

**Demo video (2:20, a real trade on mainnet):** [youtu.be/_14SzwDI3aM](https://youtu.be/_14SzwDI3aM) · **Live:** [nacvik.xyz](https://nacvik.xyz)

- **The user and the problem:** someone new to perps, or someone who keeps losing at them. Perps venues are built for volume and teach nothing. Nacvik is a perps venue on Solana that teaches: real USDC from $10, a stop on every order, and the first five trades are a course.
- **Works end to end on Solana mainnet** at **[nacvik.xyz](https://nacvik.xyz)**: deposit from your wallet, approve trading, place with a stop, close, the debrief, the rule, withdraw. The first round trip: a 10 USDC deposit ([Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2)), then Pacifica orders `15498096382` (long SOL at 3×, stop $59.97) and `15498116340` (the close), 6 December 2026.
- **Why Solana:** a $10 trade and a $0.47 lesson only make sense where a USDC deposit confirms in seconds for a fraction of a cent, next to real perps markets (Pacifica) on the same chain as the wallet.
- **CoinGecko, inside the trade:** before you place, [How it moves](#how-it-moves-a-year-of-coingecko-data-on-your-ticket) prices the coin's last year of daily closes on your own size and leverage: "A normal SOL day moves 1.6%. At 3×, that's about $0.97 of your $20, up or down." Every real order also passes a CoinGecko price check, and every setup your agent judges carries CoinGecko market context.
- **Built in December 2026.** The repository's first commit is from 30 November. The perps build ran 1 to 8 December; How it moves, the CoinGecko feature, was built on 12 December as its own feature. What was carried over is named in [What was built](#what-was-built).

![Three phone screens. Home for a visitor: Train the agent that trades for you, with your agent's two levels on live SOL and Start here. Start here, step 2 of 7, Leverage: at 20×, liquidation is 2.5% below, a normal SOL day moves 1.6% and a rough one 6.8%, so a rough day would wipe it out, data by CoinGecko API. The Agent page in the example account: Learning, Ready, Trading, I'm ready, its four checks with their evidence, and Hold to unlock](docs/screens/phone.jpg)

<sub>Home for a visitor; Start here's leverage step, priced on a year of CoinGecko data; your agent saying it's ready, with its evidence (the example account, labelled on screen). Live SOL data, 13 December 2026.</sub>

**The whole loop, in one paragraph.** New to perps, you begin with Start here: seven steps on the live chart with example money, where leverage is priced against a year of CoinGecko data, and your answers write your agent's first strategy. Then you trade for real, from $10 with a stop on every order: Start here's last step sizes your first trade to your limit, and your first five trades are a course. Your agent learns from what you do: your closed trades (your Pacifica history counts), the levels and zones you draw and how wide you draw them, and what you do mid-trade, like moving a stop to break-even. It writes your strategy from them, practises it all day with practice money on live prices, and tests it on the last 30 days of prices. When its rules lose there, it looks for one change that holds up on days it never saw. If you're experienced, you edit its rules yourself and watch past prices rerun. When its practice holds up, it tells you it's ready, with the evidence. Unlock is your hold, with the worst case in dollars in front of you: it then trades your balance inside your limits, or asks before each trade, and one tap takes it back. With real money it trades only the rules its practice proved. **Every trade teaches you, and every lesson trains it.**

It works on the chart in plain sight: it draws the levels price respected, with the touches that made them, answers every mark you draw with what price did there, measures each trade before you place it, and runs every close back second by second, a small machine on a rail drawing as it goes.

## The loop

The rule is the wire between the two halves: it holds your next ticket and your agent to the same lesson.

1. **Start here, if you're new.** Seven steps on the real Trade screen with example money: long or short, leverage (liquidation at 10× and 20× against a normal and a rough day of CoinGecko data), the stop, size, costs, reading the chart (a level, a zone and a trend line, each answered with whether price turned there or went through), then your first real $25 trade, which you place. Your answers write your agent's starting strategy, labelled "from your lessons", until your own trades write one. "I know perps" skips it.
2. **A real trade.** The ticket opens on its lesson ("Trade 2 of 5. This one is about leverage.") and the machine measures it on the chart: the stop in dollars, where the leverage liquidates you, the move the fees need. Then you hold to place.
3. **The debrief.** Every close ends in three lines, each one sentence with one dollar figure: ● **You learned**, the move that decided the trade; ○ **I learned**, what your agent will copy or never copy; ◉ **Next time**, what the machine does at your next ticket.
4. **The rule.** One tap, **Make it a rule**, writes the lesson into the playbook you share, switched on and labelled with its source: "A stop no wider than 2%. From trade 1."
5. **The next ticket.** When a draft repeats a pattern, the machine measures it and names the trade that taught you, in the format "This is 6 minutes after a loss on SOL. Your 4 trades like that lost $9.60." Two quiet controls: **Watch trade 9** opens that trade in What if, **Wait** counts the rule as kept. Nothing is blocked: your limits and the price check stay the only things that refuse an order.
6. **The agent practises.** It learns from what you do: your closed trades (your Pacifica history counts), the marks you draw on the chart and how you draw them (zones your width become its levels on every chart), the changes you make to an order. Once it has your strategy it practises it all the time with practice money on live prices, each practice trade sized like its real one and held to the same limits as yours. On an open practice trade you can say whether you'd take it, and your answer is kept as evidence. When it asks first with real money, each proposal names the rule of yours it keeps: "Your rule, from trade 3: go in at a level price has respected." It tests the strategy on the last 30 days of prices, looks for one change when that loses, and lets you edit its rules with past prices rerunning as you tap.
7. **It says when it's ready.** When its practice holds up, it tells you itself, in its work and on your phone, with the evidence: "I'm ready. I learned your strategy and practised it 10 times: the last 10 won 6, +$4.06 after fees." Unlocking is your hold. It then trades your balance inside your limits, and one tap takes it back.

Four tabs: **Desk**, your account, where your agent is and the record of what each of you did; **Trade**, the chart and the ticket; **Agent**, its checks, what it learned from you, its practice and its work; **Learn**, the course and every closed trade. Once you're signed in, your agent's state (Learning, Ready or Trading) sits in the header.

## How it moves: a year of CoinGecko data on your ticket

Leverage is only a number until you see it in dollars. Before you place, the ticket reads the coin's last year from CoinGecko and prices it on your own size and leverage:

> A normal SOL day moves **1.6%**. At 3×, that's about **$0.97** of your $20, up or down.

Open it and the year lines up against your trade on one scale: a normal day (±1.6%, ±$0.97), a rough day that comes 1 day in 20 (±6.8%, ±$4.11), the worst day this year for your side (−16.4%, −$9.82), and where your leverage liquidates (−30.8%, all $20). Then one plain verdict: "Even its worst day this year stops short of where 3× liquidates." When a rough day or the year's worst day would reach your liquidation, it says which, and that your stop is set to close the trade before that.

<p align="center"><img src="docs/screens/how-it-moves.jpg" width="360" alt="How it moves on the phone ticket: a long SOL with $20 at 3×, the stop at 2% and −$1.56 if it fills; a normal SOL day moves 1.6%, about $0.97 of your $20; normal, rough and worst on one scale with where 3× liquidates; the table of normal day ±1.6% ±$0.97, rough day 1 in 20 ±6.8% ±$4.11, worst day this year −16.4% −$9.82 and liquidation at 3× −30.8%, all $20; Even its worst day this year stops short of where 3× liquidates; Data by CoinGecko API"></p>

- **The data:** CoinGecko Pro `GET /coins/{id}/market_chart?vs_currency=usd&days=365&interval=daily`, read on the server with the key from the environment (`dailyCloses` in `lib/coingecko.ts`, `app/api/moves/route.ts`). Today's partial close is dropped. Each coin is read at most every 12 hours, since a year of daily closes changes once a day.
- **The math** (`lib/markets/moves.ts`, pure and tested): daily moves are close-to-close changes; a normal day is the median absolute move, a rough day the 95th percentile, the worst day the largest fall for a long or the largest rise for a short. Dollars are the move times your leverage times your margin, never more than the margin. With fewer than 20 daily moves it shows nothing.
- **Where it shows:** on the ticket of every market CoinGecko has a coin for. On a desktop the sentence shows, on a phone one line ("Normal SOL day ±1.6% · about ±$0.97 at 3×"); either opens to the year, and it follows your size, leverage and side as you change them. Markets CoinGecko has no coin for (stocks, gold, oil) show nothing rather than a guess. Labelled "Data by CoinGecko API".
- **Built on 12 December 2026** as its own feature: one route, one pure module, one component (`components/nacvik/trade/HowItMoves.tsx`) and 6 tests (`tests/moves.test.ts`).

## Learning, Ready, Trading

Your agent is always in one of three states, the same three on every screen. Under each one, both halves: yours in ink, its in magenta.

| State | Both halves | What it does | What moves it on |
| --- | --- | --- | --- |
| **Learning** | You trade. It learns. It practises. You check. | Writes your strategy from 5 of your closed trades (your history counts) and the marks you draw, then practises it with practice money on live prices | Its checks, all holding |
| **Ready** | It says it's ready. You decide. | Shows its evidence, check by check, and offers Unlock | Your hold |
| **Trading** | It trades. You watch. | Trades your balance inside your limits on the rules its practice proved, or asks you before each trade if you choose; keeps learning and practising | One tap takes it back |

**The readiness rule** (`lib/agent/readiness.ts`, pure: the same arithmetic in the server's unlock gate, on every screen and in the tests). It is ready only when every check holds, each one a line with its number on the Agent page:

1. **Learned your strategy:** from at least 5 of your closed trades, or a strategy passed on to you.
2. **Practised it 10 times:** 10 of its practice trades closed on your strategy.
3. **Practice at $0 or better:** its last 10 practice trades, after fees and funding, and none liquidated.
4. **Past prices agree:** its rules on the last 30 days of its markets, at $0 or better after fees. Fewer than 5 trades there is too few to judge, and doesn't hold it back.

The server refuses to unlock it until they hold (`setAgentMode` in `lib/live/real.ts`, which records `unlocked_at`); a mode stored without an unlock acts as off. **It tells you itself** (`announceReady` in `lib/agent/gates.ts`, every look of the engine): the first time its practice holds up it says so in its work and on your phone, at most once a day, and if its practice stops holding up before you unlock it, it says that too. It never says it will make money: its practice, not a promise.

**Past prices** (`lib/agent/backtest.ts`, pure; `lib/agent/past.ts` keeps the result). The strategy it trades now, with your rules laid over it, runs over the last 30 days of each of its markets the way it trades live: one look per 15-minute candle with the same read (`readCandles`) and the same decision (`decide`), the hour still forming built from its 15-minute candles so far, entry at the candle's open with the practice book's slippage, the stop counted first in a candle that reaches both, the taker fee both ways, one trade per market, its trades-a-day limit and its wait after a loss. Your marks count from the moment you drew them, never before. Each trade is its starting real size, $25 at 3×. Claude's yes or no and funding aren't in it, and the Agent page says so. The engine tests again whenever the strategy, your rules or your marks change, and every 6 hours as the window moves; Pacifica's candles are read once per market for everyone, in the background lane of the rate limit. A test proves it never looks ahead: cutting the candles at any moment leaves every earlier decision the same.

**When its rules don't hold up, it looks for one change that does** (`lib/agent/adapt.ts`). It tries the nearby changes (which sides, how it goes in, the 1-hour trend, five stop and take-profit pairs: about 50) on the same 30 days, picks the best on the first 20 days only, then checks that one pick on the last 10, days the pick never saw; trying the next one after a failed check would let those days choose, so it doesn't. A change is offered only when it made money where it was picked, made $0 or better where it was checked, and beat your rules over the whole window: "Short SOL on a bounce in a downtrend, stop 1%, take profit 2%. Picked on 13 Nov–3 Dec: +$7.12. Checked on 3–13 Dec: +$1.20." You choose: **Practise it** lays the change over your strategy (`lib/agent/change.ts`, in practice and with real money) and it is tested again; **Keep mine** keeps yours; **Back to yours** undoes it. Either way its practice, not past prices, is what makes it ready. When nothing holds up, it says which pick failed and by how much, in its work and on the Agent page.

**You can edit its rules yourself** (`lib/agent/edit.ts`; `tryEdit` and `keepEdit` in `lib/agent/past.ts`). On the Agent page, Edit its rules sets which way it trades, how it goes in, the 1-hour trend, the stop and the take profit. Each change reruns past prices on the server, beside what its rules make now: the candles are cached and a run of taps asks once, so a rerun takes a few hundred milliseconds. Practise this lays your edit over its strategy the same way a change it found is laid, in practice and with real money. It's marked as yours ("Your edit, on 13 Dec"), with what past prices said when you made it, and it says so in its work. Undo my edit goes back. Its practice, not past prices, still decides ready.

**Your edit never stops it learning** (`driftOf` in `lib/agent/edit.ts`; `editDrift` and `driftAll` in `lib/agent/past.ts`). Every trade you close still rewrites the strategy under your edit. Once three trades have closed since you made it, it compares how you traded them with your edit. Where most of them went against it (another side, the other way in, against the trend, a stop or take profit a quarter or more away) and what it learned from all your trades leans the same way, it tells you once in its work and on the Agent page: "Since your edit, your 3 trades used a 0.8% stop. Your edit: stop 2%. What it learned from all your trades: stop 0.8%." Keep my edit counts your trades again from there; Trade what it learned drops the edit. The search for a change when its rules lose runs in the engine, one backtest at a time, so screens stay quick.

**It practises from the moment you connect, on any pair** (`lib/agent/basics.ts`, `lib/agent/pairs.ts`). Before it has your strategy it practises the basics on the busiest pairs: a level the price has held, the 1-hour trend, a stop on every trade with a take profit twice as far, $25 at 3×. Those are the rules alone, with no Claude, labelled on every row, and they never count toward ready. With no USDC on the account yet, each practice trade is the size of its first real trade ($25 at 3×, never below the market's smallest order); after a deposit, the size its real trade would be on your account. With your strategy it practises on your pairs first, then on a few of the busiest in turn (three a minute, the same three for every agent, so each market is read once for all of them), two trades a day at most there. Its record is kept by pair. A pair where a loss takes its last trades below $0 is left for a week. A pair with 5 practice trades or more at $0 or better after fees is earned: once you unlock it, it trades your pairs and the ones it earned, with the same limits and size. Each of these is a line in its work.

- **Start here, before any money.** Seven steps on the real Trade screen with example money (`/trade?start`, `components/nacvik/trade/StartHere.tsx`), each one a choice that moves the live chart and ticket: long or short; leverage, with liquidation measured at 1–5× and at 10× and 20× against a normal and a rough day of CoinGecko data; the stop, dragged on the chart or set just past a level the price turned at; size, as the stop's share of an account; costs, the fee in and out and funding now; reading the chart, where you mark a level with its own lines hidden and it checks how often price turned there; and the first real trade, which you place: sized to your limit, up to $25 at 3×, with connect, add USDC and approve trading in the step itself, and what each deposit allows. Your answers are kept with your wallet (`lib/agent/start.ts`) and write the strategy it practises until your trades write one (`lessonsStrategy` in `lib/course/start.ts`): your sides, leverage, stop, risk and tool, inside your limits, labelled "your lessons" on every row and never counted toward ready. "I know perps" skips it, and it practises the basics instead.
- **The five basics.** Your first five trades are named lessons, in order (`BASICS` in `lib/course/debrief.ts`). Before each one the ticket leads with that lesson's measure: for the stop, "If price gets to 58.25, this trade loses $1.55, fees in. You choose that number before you open." (`lessonLead` in `lib/course/check.ts`). Today lists the way there: each lesson with its trade and what it made or cost (it opens in What if), then the three steps after them.
- **The tuition, capped before it starts.** Before the first deposit, the add-USDC sheet prices the whole course on your limits: "Your first five trades are the course. With your limits on $25 they can lose at most $2.50 at their stops." (`tuitionLine` in `lib/course/debrief.ts`). Your limits by default: 2% of the balance at risk at the stop, 5× at most, and no more trading that day after −5%.
- **Habits come first once they show.** After a loss, chasing a run, against the 1-hour trend, above your usual leverage, a stop wider than you first set: when a close carries one, the debrief teaches that instead, priced on your own trades (`habitOf`).
- **Only what closed counts.** No percentage, timer or score. A practice trade counts once it has closed, and its losses count too. Taking it back keeps everything it learned; it can be unlocked again while its checks still hold.

## With real money

Unlocked, your agent trades the way it practised, and checks each real order against Pacifica before and after it is sent (`lib/live/real.ts`, `lib/live/closes.ts`, `lib/agent/proven.ts`):

- **Only the rules its practice proved.** The rules it had when you unlocked it are kept. When its rules change (your new trades rewrite them, you edit them, or you take a change it found), practice trades the new rules at once, and its real trades keep the old ones until 5 practice trades since the change close at $0 or better after fees, none liquidated. A change that only makes it safer joins at once: fewer sides, a closer stop, lower leverage, a smaller size, fewer trades a day, a longer wait, a tighter limit on chasing, a market dropped. A number that moved a quarter or less isn't a change. The Agent page shows a change waiting, with its count ("2 of 5 trades").
- **Its rules hold with real money as in practice.** After a losing real trade it waits as long as its rules say, and writes until when. Before every order it reads today's result and your positions fresh from Pacifica, never from the stream; without today's result it places nothing, because the day stop can't be checked. A trade whose position is gone but whose close isn't read yet holds its next look, so a loss is always counted before it trades again. When the 15-minute candles stop arriving, its read has nothing to act on.
- **An order Pacifica didn't answer isn't lost.** A timeout or a server error leaves the order unknown, not failed. Each look (`reconcileOrders`) searches your fills for it: its side, after it was sent, the amount within 2%. Found, it becomes the trade at its fill price; with no fill after two minutes, it didn't go through, and the agent says so. A restart in the middle of an order is caught the same way.
- **Every trade keeps its stop.** Each look checks that every open agent trade still has its stop on Pacifica (`keepStop`). Missing on two looks 45 seconds apart, it closes the trade, says why and notifies you.
- **A yes doesn't outlive a trade.** Claude's yes on a setup holds for 10 minutes within 1% of the price, and is dropped when a trade on that market closes, so the next one is judged again.
- **Unlock shows the worst case first:** one trade at its stop, and a day, in dollars on your account. "Unlock, and ask me before each trade" makes every real trade yours to approve.

## What if

Any trade you closed opens in **What if**, from its result, Today or the Playbook: "Change one move. Same candles."

- **One move at a time,** only the ones that apply to your trade (`whatIfsOf` in `lib/course/whatif.ts`): lower leverage (3×, or half your leverage from 8× up, at most 5×); a take profit at the level ahead; a stop just past the level behind; a limit at that level, when you went in more than 0.4% away from it ("Price never came back, so no trade: $0."); or no trade.
- **Priced on the same candles, fees in,** through the simulator the replay uses (`simulate` in `lib/course/beats.ts`). Inside one candle the stop counts before the take profit. When the change does worse than your trade, it says "Worse by" in the same type.
- **Its pick, from what it could see at your entry,** never from how the trade turned out: no trade when you went in against the trend or chased a run, then the limit, then lower leverage above 5×, then a take profit when you had none, then the stop.
- **On the chart:** the candles in ink, the levels dashed, your path in ink and the changed path traced in magenta, with your agent's head over its exit. Under it, AS IT WAS → THIS WAY in dollars and one sentence: "Better by $1.25. No trade: $0, nothing at risk, instead of −$1.25."
- **Make it a rule:** on your own trades, one tap writes the move into your playbook ("3× at most"), labelled with the trade it came from.
- **Its own trades and practice trades** still play back in the replay, its trace on the real candles (`components/nacvik/Replay.tsx`).

## Your marks, and passing an agent on

Your agent trades by what it learned from your trades, and you can show it more on the chart itself.

- **Mark the chart** (`lib/agent/marks.ts`, `components/nacvik/trade/NChart.tsx`): a level, a zone between two prices, a line through two turns that runs on past the live candle, or a note pinned to a candle. Each one moves by its handles, on a phone or with the arrow keys; moving one ends the old row and starts a new one, so what stood when a trade opened can still be read.
- **Your agent answers each mark** from the hourly candles: "Price came into 59.55–60.12 4 times, last on 11 Dec. I'll watch it."
- **It trades at your marks first** (`yourLevels` in `lib/agent/marks.ts`, then `readCandles` in `lib/agent/market-read.ts` and `decide.ts`): the nearest of your marks below and above price take the place of its own support and resistance, on practice trades and on real trades, and its reason names the mark: "Price dipped into your zone $57.40–$58.20 and closed back above it".
- **Your trades are read against your marks** (`nearMarks`), so your record says whether they work: "Going in at your own marks you won 3 of 4".
- **Pass it on** (`lib/agent/pass.ts`, `lib/agent/inherit.ts`): one link, good once, gives one person a dated copy of your agent's skill: the strategy as it trades on your account, the record, and your closed real trades with their size, leverage and why you went in. Your wallet never shows. Their agent starts with your skill but not your unlock: it practises on their account and says when it's ready there, always inside their limits, and an agent that was unlocked is locked again when it takes a new skill. In Learn, your trades become their lessons, under "From <your agent's name>": each one on its real candles, with what closed it and what it cost. You can also share your later trades on a link, so each trade you close from then on reaches them as a lesson; it is off unless you choose it, and you can stop it any time (`setFollow`, `laterTradesOf`).

**How you analyse** (`lib/agent/style.ts`, pure). From the marks you draw it reads the tool you use most (levels, zones or lines: at least 2, and more than any other; a mark removed within the hour is a slip), how wide you draw zones (the median, as a share of price), and on which pairs. It then draws its own levels the same way on every pair: zones your width on the chart, labelled "like yours". Its read counts a dip into one of its zones the way you mark yours, because your zone's half-width becomes how close price must come. The same read runs in practice, with real money and on past prices, whose test runs again when your style changes. A test shows a dip 0.4% above a level counting as a touch with 1%-wide zones, and not without them.

**What you do mid-trade** (`lib/agent/learn.ts`). A stop moved to your entry or past it, a stop moved closer, a stop moved further away, a trade closed by hand before its stop or target (against the ones left to them), and a take profit that filled: each is read from the practice book or from Pacifica's order history, and each becomes a finding with its dollars. When one costs you, the strategy says what it does instead ("Let the stop or the target close each trade."). Every finding and every rule says where it came from, worked out from the trades behind it: "from your SOL trades, 11–13 Dec". When Claude writes the strategy it cites the trades by number and the words are computed from those trades, so a source can't be invented; a strategy passed on names whose trades they were.
## What is real

| What | Where to check it |
| --- | --- |
| The live app, Solana mainnet | [nacvik.xyz](https://nacvik.xyz) |
| The first deposit: 10 USDC into Pacifica's vault program `PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`, 6 Dec 2026 22:56 UTC | [Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2) |
| The first real orders: long SOL, $10.30 at 3× with its stop at $59.97 (22:58 UTC), closed by hand (22:59 UTC) | Pacifica order ids `15498096382` and `15498116340` |
| Nacvik's builder code `NACVIK` at 0.03%, registered by Pacifica on 7 Dec 2026 | `fee_rate` 0.0003 in Pacifica's `GET /api/v1/builder/overview` |
| An agent in public: its practice, its trader's real trades, its playbook rules with where each came from, its real orders with their stops | `/r/<name>`, switched on by its trader from the Agent tab (`lib/agent/public.ts`); an unknown name answers 404 |
| 325 tests in 49 files | `npm test` |

## Three minutes to a real trade

You need a Solana wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet), 10 USDC and a little SOL for fees.

1. **Connect.** Your wallet signs one message, and no transaction is sent. Your Pacifica history is read by your public address the moment you connect. Real money asks for one declaration: "I'm 18 or older, and I don't live in the US or anywhere else Pacifica isn't available."
2. **Add USDC.** Your wallet signs a USDC transfer into Pacifica's vault program, from 10 USDC. Long and Short open the moment your account shows it, usually within a minute.
3. **Approve trading.** Your wallet signs Pacifica's bind request for a trading key Nacvik holds encrypted, and, if you choose, Nacvik's 0.03% builder fee for exactly the rate shown.
4. **Hold to place.** Long or Short, the stop is already on the order, and the machine has measured it. Hold the button until the fill crosses it.

## How CoinGecko API is used

Three places, all through the CoinGecko Pro API (`lib/coingecko.ts`), with the key on the server only. Wherever its data shows, it is labelled "Data by CoinGecko API".

- **How it moves**, the feature built for this entry: on the ticket of every market CoinGecko has a coin for, a year of daily closes (`/coins/{id}/market_chart`) becomes a normal day (the median move), a rough day (the 1-in-20 move) and the year's worst day, in dollars at your own size and leverage, set against where your leverage liquidates (`lib/markets/moves.ts`, `app/api/moves`, [above](#how-it-moves-a-year-of-coingecko-data-on-your-ticket)). Start here teaches leverage on the same numbers.
- **The price check** before every real order (`lib/live/pricecheck.ts`): Pacifica's mark against CoinGecko's price, at most a minute old, refused when more than 1% apart.
- **Market context** on every setup the agent judges: rank, market cap, 24-hour volume, 24-hour and 7-day change, distance from its all-time high.

## How Solana is used

- **Sign in:** your wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet) signs a one-time message, checked with ed25519 on the server (`lib/session.ts`). No transaction is sent.
- **Deposit:** your wallet signs a USDC transfer into Pacifica's vault program on Solana mainnet, from 10 USDC, confirmed in seconds for a fraction of a cent (`lib/live/deposit.ts`). Its Solana calls go through the server to a Helius RPC (`app/api/solana/route.ts`), which allows only the calls a deposit needs.
- **Trading:** real perps on Pacifica, on Solana. Your wallet signs Pacifica's bind request for a trading key Nacvik holds encrypted, and every order carries its stop, held on Pacifica ([How it is built](#how-it-is-built)).
- **Withdraw:** your wallet signs the withdrawal, and withdrawals go to your own wallet.
- **On chain:** the first round trip, 6 Dec 2026, is on Solscan under [What is real](#what-is-real).

## How it is built

- **Stack:** Next.js 15 (App Router), React 19, Tailwind 4, framer-motion and react-query, on SQLite (better-sqlite3, WAL). The web app and the engine share the database. The first screen is rendered on the server with your session, so it arrives ready.
- **`lib/course`**, the teaching, pure and tested:
  - `debrief.ts`: the three lines for every close, the five basics, the habits, the lesson label ("LESSON 3 OF 5 · COST"), the tuition line;
  - `check.ts`: the ticket remembers. While you write an order it works out the context the trade would open with and checks it against your own trades, in order: after a loss, chasing, against the trend, leverage, the stop, then the rules only a draft can break (a take profit, its size against the fees, the level). The first match speaks;
  - `rules.ts`: the playbook rules, kept and broken, your trades priced inside and outside them ("Inside your rules" and "Outside them" on the Playbook, each with its trades and dollars), and the rule a proposal keeps (`callRule`);
  - `evidence.ts`: one append-only table for every decision that teaches either of you (`rule_made`, `rule_kept`, `rule_broken`, `hint_waited`, `call_judged`);
  - `whatif.ts`: What if, the moves that apply to a closed trade, each priced on the same candles, and the pick made from the entry alone;
  - `beats.ts`: the simulator every result uses, the levels that stood at the entry, and the replay's beats and path.
- **The machine** (`components/nacvik/trade/machine.ts`, `useArm.ts`): a rail, a carriage, an arm and the agent's magenta ring. It moves one axis at a time and only to do a job: Reads, Draws, Measures, Checks, Notes, Runs it back, and in the replay Compares. Each job leaves something on the chart and one line in the strip under it; a line stays at least two seconds; with reduced motion every move lands at once. Its levels are the read the agent trades on: levels price respected at least twice on the hourly candles (`lib/ta/structure`, `agentRead` in `components/venue/lib.ts`). The chart (`components/nacvik/trade/NChart.tsx`, on lightweight-charts) draws the candles in ink and the levels as solid lines that say what they are ("Support · 2 touches"); **Its levels** hides them so you can read the bare chart, and the choice stays on your device. With the ticket open on a phone, the chart keeps its lines and drops their words.
- **`engine/main.ts`**, always on:
  - every 3 seconds it marks every open practice trade to the live price (stops, take profits, liquidations, funding) and sends the notifications that are due;
  - every minute each agent takes a look, practice and then real, tests its rules on past prices when they've changed, and says when it's ready; before the real look it finds any order Pacifica didn't confirm and checks that every open real trade still has its stop;
  - every two minutes it reads what's new in each wallet's Pacifica history, and the agent relearns when it finds a new trade;
  - looks run beside the marking, so Claude thinking never holds up a stop.
- **`lib/agent`:** the one next step on the Desk (`next.ts`: connect, its question, your open trade, the next lesson, then where your agent is), readiness and its announcement (`readiness.ts`, `gates.ts`), the three states (`ready.ts`), your answers on its practice (`judge.ts`, `would.ts`), the six skills (`skills.ts`: Markets, Direction, Entries, Size, Exits, Habits, each plain arithmetic on your closed trades), the learner and the strategy, the step log, proposals and coaching, the verdict cache, the daily summary.
- **Claude** (`claude-opus-5-5` through the Anthropic SDK with structured outputs, `lib/agent/claude.ts`): writes your strategy from your own trades as plain rules with the trades and dollars behind each; gives a yes or a no with its reason on every setup, from the setup, your strategy, your rules, your recent answers and the CoinGecko context; answers Ask about your own trades. No Claude, no trade: if Claude can't be reached or today's budget is spent, the agent proposes and places nothing (`lib/agent/budget.ts`).
- **CoinGecko** (`lib/coingecko.ts`): its three uses are under [How CoinGecko API is used](#how-coingecko-api-is-used).
- **`lib/live`**, real money on Pacifica:
  - **Deposit:** built in the browser from Pacifica's published SDK (`deposit.ts`). Its Solana calls go through the server to a Helius RPC (`app/api/solana/route.ts`), which allows only the calls a deposit needs, so no RPC key reaches the browser.
  - **Trading key:** an ed25519 key for your account, bound by your wallet's signature, encrypted at rest with AES-256-GCM (`keys.ts`). Taking it back deletes our only copy.
  - **Orders:** the trading key signs set-leverage and market orders. Every order carries its stop loss (and take profit when there is one), triggered on the mark price and held on Pacifica (`pacifica.ts`).
  - **Withdraw:** your wallet signs the withdrawal, and withdrawals go to your own wallet.
  - **Limits, one set of pure checks** in the browser, on the server, in the engine and in the tests (`limits.ts`): what a trade can lose at its stop counts the fees both ways and the most a fill may slip (0.5%); a new order is refused when today's result, what open trades could still lose at their stops and its own worst case would pass the day stop; the stop on every order can't be switched off.
  - **Your agent's size is earned** on its own real record (`earned.ts`): $25 a trade and 3× to start, the next size after every 5 real trades that close even or better together, fees in, a step back after 5 that close down, never past your limits.
- **How Nacvik earns:** Pacifica's builder program (`builder.ts`). Your wallet approves the rate once, in dollars before you sign; once approved, the fee counts in every worst case; declining it still lets you trade.
- **Web push:** `web-push` with VAPID keys made on each server, and `public/sw.js`: notifications when your agent asks, fills or stops with real money, and when it says it's ready. Practice trades never notify.

**Tests:** `npm test` runs 325 tests in 49 files with `tsx --test`: the trade math (fees, funding, liquidation); the course, the debrief's three lines and its habits; the ticket checks and their order; rules kept and broken, inside and outside; the replay's beats, its version (no trade, the level that never fills, the stop past the level, lower leverage, worse than yours), its path from the page's readings or the candles, and candles filled forward; What if's moves, leverage scaled, the take profit that fills and the pick made from the entry alone; How it moves (the median day, the 1-in-20 day, the worst day each way, dollars never past the margin, too few days says nothing); the one next step on the Desk (Start here before any money); readiness (each check, a liquidation, past prices, a strategy passed on) and the three states; past prices (fills, fees and slippage, the stop first, its limits, and no decision that reads the future) and the change it finds (the pick never sees the days that check it; taking a change and going back); your own edit (kept inside its limits, tried with nothing kept and in under a second, kept as yours and undone); practice on the basics (the rules alone, never counted toward ready), on the strategy your Start here answers wrote (kept inside your limits, never counted toward ready) and by pair (the busiest in turn, a pair left after a loss, a pair earned for real money); how you analyse (your tool and zone width from your marks, slips left out, and a dip into a zone your width counted as a touch); what you do mid-trade as findings with their dollars, and every lesson's source; the unlock gate and the ready announcement; your answers kept as evidence and the rule a proposal names; practice trades sized as the real trade would be on $1,000, $150, $30 and $10, and as its first real trade with no USDC; Claude's budget; your limits, the agent's limits, the day stop with trades open and earned size; Nacvik's fee, byte for byte; Pacifica signing and its rate limit; the CoinGecko price check; public agent pages, with no wallet or transaction leaking unless its owner chooses; your marks (levels, zones, lines and notes, their checks and moves, and your agent trading at them first); passing an agent on (the single-use link, readiness shown again and an unlocked agent locked, the teacher's trades as lessons with their size and why, and later trades shared only while the teacher chooses); real money carried out (an order Pacifica didn't confirm, found in the fills or failed; a missing stop closed; candles that stopped; the wait after a loss; a close not yet read; no order without today's result); and the rules it trades with real money (a change waits for 5 practice trades at $0 or better, a safer one joins at once).

![The desktop, signed out: every market on the left; the chart with your agent's two levels (resistance, 4 touches; support, 3 touches), the try ticket's stop and where 3× liquidates, and its line under the chart; the ticket with its measure (this long is against SOL's 1-hour trend), Wait, and How it moves open](docs/screens/desktop.jpg)

## Setup

Run it locally with Node 22 or later. `.env.example` lists every variable with what it is for; the CoinGecko features need `COINGECKO_API_KEY`, a CoinGecko Pro key, used only on the server.

```bash
npm install
cp .env.example .env.local   # then fill in the values
node scripts/vapid-keys.cjs  # push keys, made once per machine
npm run dev                  # the app on http://localhost:3100
npm run engine               # marking, agents, history, notifications
npm test
```

## What is not there yet

- **Real orders are ours so far:** seven by 14 December, all from our own account on the deployed build, and no other account has placed one. No agent has been unlocked yet, so its real-money path runs in `tests/real-flow.test.ts` and `tests/execution.test.ts`, against Pacifica's responses stubbed.
- **Moving a real trade's stop or take profit in Nacvik.** Both are set on the order. Moved on Pacifica, the move is read from your order history, and your agent learns from it.
- **What if is computed after the close,** on the same candles, not a no-money twin opened the moment you open.
- **Engine-side prices for real trades.** The engine marks practice trades every 3 seconds; a real trade's replay uses the page's 2-second readings when you watched it, and mark-price candles otherwise.
- **Before your first close, the Playbook holds three labelled examples** on real SOL candles rather than real trades.
- **A web app, not a store app.** It installs to the home screen from the browser, with push.

## What was built

The perps hackathon opened on 1 December 2026, and the repository's first commit is from the night before, 30 November. That first commit held the practice book and its math, the Pacifica and Jupiter market clients, Sign in with Solana, a first learner and practice agent, and a first trade screen. `lib/ta` (support, resistance and indicators, used by the agent's chart read) was carried over unchanged from our earlier ParallaxPay build.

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
- **The Nacvik name and design,** and most of the test files.

The perps build's own demo, from 8 December: [youtu.be/yfPlIlHK3dg](https://youtu.be/yfPlIlHK3dg).

From 9 December, for CoinGecko's Long Tail:

- **Learning, Ready, Trading** (13 December): one path in place of the four modes; past prices, its rules on the last 30 days, the fourth of its checks; and when they don't hold up, one change it found that did, yours to take; and practice from the moment you connect, on the basics and then on your pairs and the busiest ones, each pair's record feeding back; and how you analyse, read from your marks, with its levels drawn like yours on every pair and read the same way. Your agent learns from your trades and the marks you draw, practises your strategy with practice money all the time, and says it's ready on evidence you can check; unlocking it is yours.
- **How it moves** (12 December), the CoinGecko feature, separate from everything above: a year of CoinGecko daily closes on the ticket of every market CoinGecko has a coin for, as a normal, rough and worst day in dollars at your leverage, against where it liquidates.
- **What if** (12 December): every trade you close opens as the same candles with one move changed, priced with fees in, with your agent's pick made from the entry alone, and Make it a rule. It replaces the replay for your trades.
- **Today** (12 December): home for your account, with your agent's sentence, the one next step and the way there; Today, Trade and Playbook as the three tabs; your agent's face, mode and progress in the header.
- **The chart, rebuilt** (12 December): candles in ink, levels that say what they are, its face on the rail, Its levels to read the bare chart, the axis kept clear of labels, and a calmer chart with the ticket open.
- **The lesson lands** (12 December): when a close is on screen, a dot carries what you learned into your agent's eye, and the next lesson is one tap away.
- **The desk** (13 December): Desk, Trade, Agent and Learn redrawn as one platform on phone and desktop, with a public page for any agent whose trader switches it on, and night.
- **Your marks** (13 December): levels, zones, lines and notes on the chart, each answered by your agent, which trades at your marks before its own levels.
- **How you analyse** (13 December): the tool you draw most and how wide your zones are, read from your marks; its levels become zones your width on every chart, and its read counts a dip into one the way you mark yours. What you do mid-trade (a stop to break-even, closer or further, closed by hand) becomes findings with their dollars, each lesson with its source.
- **Whether your marks hold** (13 December): each time price comes to a level, zone or line, it turned or went through (`lib/agent/held.ts`); your agent says so when you mark one ("Price came to it 5 times in 5 days: it turned twice and went through twice"), and How you analyse counts it from the hour you drew each mark.
- **Start here** (13 December): seven steps for newcomers on the live chart with example money, where leverage is taught on How it moves' CoinGecko data; your answers write the strategy your agent practises until your trades write one.
- **Edit its rules** (13 December): which way, how it goes in, the trend, the stop and the take profit, with past prices rerunning as you tap; kept as yours, with an undo.
- **Your edit never stops it learning** (14 December): when the trades you close after an edit go against it, it says how, next to what it learned, and you keep your edit or trade what it learned.
- **With real money, carried out well** (14 December): it trades only the rules its practice proved, waits after a loss as its rules say, finds an order Pacifica didn't confirm in its fills, closes a trade whose stop went missing, and needs today's result and fresh positions before an order. Start here's last step sizes your first real trade to your limit. Every screen tells the same story: its day in real money on the Desk beside its practice, its real trades with their replays on the Agent page, and the worst case in dollars before Unlock.
- **Pass it on** (13 December): one link gives one person your agent's skill and your real trades as their lessons, and, if you choose, your later trades as you close them; trust is earned again on their account.

Risks and data in plain words: [`/risks`](https://nacvik.xyz/risks) and [`/privacy`](https://nacvik.xyz/privacy). MIT licensed.
