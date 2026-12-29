# How Nacvik works, in detail

The long version of the [README](../README.md): what your agent learns and from what, the rule it has to pass, how real money is handled, and where each piece is in the code.

1. [One picture](#one-picture)
2. [The way through it](#the-way-through-it)
3. [How your agent learns](#how-your-agent-learns)
4. [Learning, Ready, Trading](#learning-ready-trading)
5. [Practice](#practice)
6. [With real money](#with-real-money)
7. [The live test](#the-live-test)
8. [Passing it on](#passing-it-on)
9. [How CoinGecko API is used](#how-coingecko-api-is-used)
10. [How Solana is used](#how-solana-is-used)
11. [How it is built](#how-it-is-built)
12. [What is real](#what-is-real)
13. [What was built, and when](#what-was-built-and-when)

## One picture

You are a dot at the end of the live price. Beside you is your agent: a ring wound from trades, one loop for every trade that has closed, bent the way that trade went. Your loops are ink, its own are magenta. The ring is slack while it learns and pulls tight as its practice gets closer to Ready. Nothing in it is drawn for effect: two people with different trades have different rings, and yours changes each time a trade closes.

Its whole life is one line from left to right, the climb: you, your trades, then a step for each of its practice trades, up on a win and down on a loss, from where luck does just as well to a line called Ready.

There is one chart, one dot and one ring behind every page (`components/stage`). A page says what it wants to see, and the stage takes everything there from where it is. So the trade that has just closed on the chart is the same line that winds into the ring, stands on the climb on your agent's page, and lies back on its own candles when you play it again.

Every page has the same frame. The thing itself fills the left two thirds. The column on the right says one thing about it and ends in one button, always in the same place. On a phone the thing is on top, its words under it, and the button at the bottom. What you do once (connect a wallet, add USDC, let Nacvik place your orders, change a limit) happens in that column, over the page you're on, and Back closes it.

## The way through it

1. **The front page.** Your dot runs along SOL's real prices, and an example trader's 14 trades happen again, each where it was on the chart, and wind an agent. The example is labelled as one everywhere it stands. Its trades were made up, on Pacifica's prices from November 2026. What the agent took from them, its 51 practice trades, its odds against luck and its 30 days on past prices were worked out by the same code that does it for you ([`research/example`](../research/example)).
2. **Trade.** Press Long or Short, or pull your dot away from the price, down for a long and up for a short. The stop stands just past the nearest level behind the trade, and the target at a level ahead that's worth the risk; both are lines you drag, by hand or with the arrow keys. The column says what the order loses at its stop and makes at its target, its size and fees, where the leverage closes you out, and at most two more things worth knowing about this one: that a touch of a level would end it, what holding it costs a day.
3. **The last 30 days, in your trade** (`lib/markets/days.ts`, `components/screens/trade/fan.ts`). Set up an order, pull the dot, or take hold of a line of a trade that's open, and thirty thin threads run from your price: the same trade, opened as each of the last 30 days began. A thread ends red on your stop, green on your target, or pale 24 hours later, and beside each line stands how many did ("20 of the last 30 days"). Drag the line and they're counted again. An hour that reached both lines counts as the stop, and so does a day on which the leverage would have closed the trade out first.
4. **At your price** (`components/screens/trade/order.ts`, `useWaiting.ts`). The same order can wait for a better price. Pick "At your price", or press "Long from here" on a level you drew, and drag the order's own line or type the price: the stop and the target keep their share of it, what it loses is counted from your price, and of the thirty threads only the days that came to it go in, with their number beside the line. It waits up to 30 days on the exchange, stands as a dashed place among your trades, and is changed or cancelled with one tap. Once it has filled it stays on the page until your account shows the trade. How it ended is said once, filled, run out, cancelled, or taken back for your day stop: by the button that cancelled it, by the page that has just sent it, or by a line at the top, where two of them wait for each other (`cancels.ts`, `components/app/ended.ts`, `components/ui/tell.ts`).
5. **Alert me** (`lib/alerts.ts`, `lib/alertplace.ts`, `lib/client/alerts.ts`). Tap a level, a zone or a line you drew, then *Alert me*, and your phone tells you when price gets there: 50 at once, for 30 days. No wallet is needed. Without one an alert belongs to the browser's own notifications, under a random name; once a wallet connects, on whatever page, it goes along to your account with the line it stands on. It stands on its mark and nowhere else: moved, it goes along, and removed, it's over until an undo brings both back. An account's mark and its alert change in one transaction (`app/api/marks`), so it doesn't matter which device did it or whether that device knew of the alert. A browser without a wallet keeps its own marks. What became of them goes out in one word, in the order it happened, again until it's heard and once more as the page closes, and with every reading the browser holds its alerts against its lines and ends what stands on none of them. A line is watched where it stands at that moment. From the moment you asked, the engine compares each mark price it hears and how far each minute has gone, so a spike between two looks counts and what price did before doesn't, and after a restart, or a silence of the stream, it reads the minutes in between. It rings once, beside your other notices and without using up their turns; a phone that was off gets it up to a day later, with how long ago it was. A bell on the chart means that some browser of yours can ring: once the last one is blocked, there is none. The notice says what happened and nothing about what to do, and a tap on it opens the chart with that line chosen, one press from an order at that price.
6. **Your agent, beside you.** While you set up an order it says one thing, from your own trades first ("Right after a loss. Your 4 trades like that lost $9.60", with one of them to watch), then from a rule you made, then whether its rules would take this trade or wait, and for what. Nothing is blocked by it. Only your limits and the price check refuse an order.
7. **After.** When a trade closes it leaves the chart and winds into the ring. The page says what it made, how it ended, what the fees were, and what your agent took from it, with the values: "Stop 1.5% away, target 3.0%", "3×, just past 56.20, a level", "You moved the stop further away. It won't copy that." One tap makes a rule of it.
8. **Your agent's page.** With nothing on, it's a choice: five ready-made setups, an indicator from your chart, your own words, or your own trades, each with every trade it would have made in the last 30 days on the chart, losses included. Once you give it one, the page says where it stands in one word and one sentence, the climb and the ring, what each of you made, and what it may do with your money. Everything behind a number is one tap away: its rules, every trade it practised or made, a live test, the words you give it, its public page, and a place to ask it anything about its record.
9. **One trade** (`components/screens/past`). Any trade, yours or its own, laid back on the candles it came from. It plays once, and then you can pull its stop, its target or the price it went in at, or change its leverage, and the number says what that would have made, fees in. Your agent has a pick of its own, made from what could be seen at the entry and never from how the trade turned out. A change can become a rule, and beside it stands what the same change did on the last 30 days.
10. **Read any trader.** Paste an address that trades on Pacifica, and its trades are read one by one into a ring, with what pays and what costs beside it. It needs no wallet and saves nothing.

Come back after a while and the first thing beside the ring is what changed since you left: a trade that ended at its stop or its target, and how far it has practised.

## How your agent learns

**From your trades.** It needs five closed trades to write a strategy, and your Pacifica history counts from the moment you connect. The learner (`lib/agent/learn.ts`) is plain arithmetic: which side made money and which cost it, entries at a level or with the trend, trades right after a loss, leverage above your usual, how wide your stops were and how far your winners went. Each finding has its dollars and the trades it came from, and so does every rule. When Claude writes the strategy it cites your trades by number and our code works out the words from those trades, so a source can't be made up.

**From what you do in the middle of a trade.** A stop moved to your entry or past it, moved closer, or moved further away; a trade closed by hand before its stop or target; a take profit that filled; a trade that was up first and gave it back. Each is read from Pacifica's order history and from the candles in between, and becomes a finding with its dollars.

**From what you draw** (`lib/agent/marks.ts`, `lib/agent/style.ts`). Mark a level, a zone between two prices, a line that runs on past the live candle, a Fibonacci retracement between two points (it trades at its 0.5 and 0.618), or a note. Your agent says how often price came to it and whether it turned or went through, and then trades at your marks before its own levels, in practice and with real money. It reads which tool you use most and how wide you draw your zones, and draws its own levels the same way on every pair. Moving a mark ends the old one and starts a new one, so what stood when a trade opened can always be read back.

**From your answers.** Its newest practice trade stands at its entry with the rest of the chart not drawn, until you say whether you'd have taken it. When it asks before a real trade, each of three quick corrections (too big, too much leverage, wait for the trend) becomes a rule it keeps from then on.

**From your words** (`lib/agent/taught.ts`, `lib/agent/teach.ts`). "Buy breakouts of the day's high on any coin, short breaks of the low, stop 1.5%, take profit 4%, 5×." Claude reads the words into fields and is told to fill in nothing. Our own code writes every rule you then see from the final numbers, so what's on screen is what it trades, with what you said in ink and what it added in grey. A limit is said as one ("You said 5×. 3× is the most it uses."), what it can't do is listed, and when your words don't say when to go in, it asks for that one thing. The last 30 days run beside the rules while you read them, losses and all.

**From a ready-made setup** (`lib/agent/setups.ts`, `lib/agent/readymade.ts`). Five of them, each one sentence you could have typed: a breakout of the last 24 hours, a dip in a trend, an RSI turn, two averages crossing, a level that held. What each made on the last 30 days, on the five busiest pairs and after fees, is worked out on the server every hour, and you see every trade of it on the chart before you pick one, losses and all. They stand in a fixed order, never sorted by result.

**From an indicator on your chart** (`lib/agent/chartsetup.ts`). Put two averages on, tap **Trade this for me**, and the crossing you're looking at is a setup: both sides, the lengths you chose, the candles you were on, a stop as wide as those candles need. Thirteen of the sixteen indicators have a direction to trade; volume, ADX and ATR don't. A setup is an address, `/agent?setup=ema9x21-1h-SOL`, so one can be shared, and anyone who opens it sees every trade it would have made in the last 30 days. Its sentence is worked out from that address and back again, so nothing else is kept, and a test holds what it says against what it trades.

What you said last wins: your newest words, your newest edit or your own rule are laid over what it learned, and what it learned goes on underneath. Its sentences are then worked out again from what it trades (`lib/agent/lines.ts`), so its pages, its answers, the question Claude gets and a strategy you pass on never say a rule it no longer goes by.

**Four ways in** (`lib/agent/ways.ts`, read in `market-read.ts`, decided in `decide.ts`): at a level price has held or turned down from; with the 1-hour trend, on a dip or a bounce; on a breakout, when a 15-minute candle closes past its 4, 12 or 24-hour high or low; and when RSI turns back from an extreme. Each is a moment on the last closed 15-minute candle, the same one in practice, with real money and on past prices.

**Or your own conditions** (`lib/agent/own.ts`, worked out in `ownread.ts`). "Buy when the 9 EMA crosses above the 21 on the 1-hour chart, with price above VWAP." Up to twelve of them, on 15-minute, 1-hour, 4-hour and daily candles: prices and the candles before, moving averages, Bollinger bands, Supertrend, Ichimoku, RSI, the stochastics, money flow, ADX, MACD, volume and its average, VWAP, the day's and yesterday's levels, highs and lows, how far price has come, and the hours and days it may trade. Claude only turns the words into conditions; plain code decides whether they hold, from closed candles, and it goes in once, when all of them have become true. One it can't trade by is listed with the reason, and never dropped in silence. Beside one of the four ways in, the same conditions are what has to be true when it goes in. Every value is tested against a second calculation from its definition, and the last 30 days go in on exactly the moments live would (`tests/own.test.ts`, `tests/owntaught.test.ts`).

**And your own way out** (`own.ts`, `ownread.ts`, `leaving.ts`). "Sell when RSI is over 70 on the 1-hour chart", "close after 4 hours", "close at 20:00 UTC", or the opposite cross. The same conditions, read by the same code from the same closed candles. A trade closes on the first candle after its setup's on which everything you named becomes true: what was true already then has to come true again, and a candle that went by while nobody looked still counts. When that happens before the order has gone, because Claude was still thinking or you said yes minutes later, the trade isn't opened. It closes by the way out it went in with, whatever its rules say by then, and its stop stands on Pacifica all the while. With a way out and no wait of your own, only a stop starts the wait after a loss, so a strategy that turns around on the opposite cross can. The last 30 days leave on exactly the moments live would (`tests/ownleave.test.ts`, `tests/leaving.test.ts`).

**Its rules, on one page** (`components/screens/rules`). They read as a few sentences, each a setting it really has. Tap one and its other values stand beside it, each with the line of what it would have made on the last 30 days on one scale, and the trades of yours it came from. Pick a value and the sentence, the line and the number change before anything is kept. Those numbers are what the last 30 days did, and the page calls none of them better.

## Learning, Ready, Trading

Your agent is always in one of three states, the same three on every page.

| State | What it does | What moves it on |
| --- | --- | --- |
| **Learning** | Writes its rules from 5 of your closed trades (your history counts), or takes them from your words, and practises them with practice money on live prices, on any pair | Its four checks, all holding |
| **Ready** | Shows its practice and offers to be unlocked. It keeps practising | You hold the button |
| **Trading** | Trades your balance on the rules its practice proved, on its own or asking you before each trade, and keeps learning and practising | One tap takes it back |

**The readiness rule** (`lib/agent/readiness.ts`, pure: the same arithmetic in the server's unlock gate, on every screen and in the tests). It is ready only when every check holds:

1. **It has your strategy:** from at least 5 of your closed trades, from your words, or passed on to you.
2. **It has practised it 10 times:** 10 practice trades closed on that strategy.
3. **Its practice beats luck:** a running bet against luck has reached 1 in 20, and none of its last 30 practice trades was liquidated. A pot starts at 1. On every practice trade it bets a share of the pot (2.5% to 40%, five at once, averaged) that the trade makes money, counted in units of what the trade risked at entry. Practice trades that are open at the same time share one stake, since they can all lose together, and what's still open counts as lost until it closes. With no edge after fees, luck alone takes the pot to 20 at most 1 time in 20, however long it practises and however often it's checked. The climb is that pot, step by step.
4. **Past prices agree:** its rules on the last 30 days of its markets, at $0 or better after fees. Fewer than 5 trades there is too few to judge, and doesn't hold it back.

**Its practice counts for the rules it was made on** (`lib/agent/since.ts`; `countAfter` in `lib/agent/edit.ts` says it for the server and for the button). Give it another way in, a side it didn't trade, trades against the 1-hour trend, or a stop or target more than a quarter away, and the second and third checks start again from zero on the new rules. The button says so before you press it. A change that only leaves some of its trades out, one side fewer or only with the trend, keeps the count, and so does going back from there to what the count was made on. One you put back before it has practised by it costs nothing either. When its own learning gives it another way in, it starts again too.

Our first version of the third check was "its last 10 practice trades at $0 or better". We tested it on strategies with no edge at all, and it called 84% of them ready within 120 days. The bet against luck calls 0.40% of them ready, and 0.65% of those that practise on six pairs at once, all the same way. The test, its code and a year of Pacifica prices are in [`research/ready-rule`](../research/ready-rule).

The server refuses to unlock it until the checks hold (`setAgentMode` in `lib/live/real.ts`, which records `unlocked_at`), and a mode stored without an unlock acts as off. The first time its practice beats luck it tells you, on its page and on your phone (`announceReady` in `lib/agent/gates.ts`), at most once a day. If a run of losses takes it back under the line before you unlock it, it says that too.

**Past prices** (`lib/agent/backtest.ts`, pure; `lib/agent/past.ts` keeps the result). The strategy it trades now, with your rules laid over it, runs over the last 30 days of each of its markets the way it trades live: one look per 15-minute candle with the same read (`readCandles`) and the same decision (`decide`), the hour still forming built from its 15-minute candles so far, entry at the candle's open with the practice book's slippage, the stop counted first in a candle that reaches both, the taker fee both ways, one trade per market, its trades-a-day limit and its wait after a loss. Your marks count from the moment you drew them, never before. Claude's yes or no and funding aren't in it, and the page says so. The engine runs it again whenever the strategy, your rules or your marks change, and every 6 hours as the window moves. A test proves it never looks ahead: cutting the candles at any moment leaves every earlier decision the same.

**When its rules don't hold up there, it looks for one change that does** (`lib/agent/adapt.ts`). It tries the nearby changes (which sides, how it goes in, the 1-hour trend, five stop and take-profit pairs: about 50, or up to 90 when yours goes in on a breakout or an RSI turn), picks the best on the first 20 days only, then checks that one pick on the last 10, days the pick never saw. Trying the next one after a failed check would let those days choose, so it doesn't. A change is offered only when it made money where it was picked, made $0 or better where it was checked, and beat your rules over the whole window. Taking it is up to you, and either way its practice is what makes it ready.

**Your edits never stop it learning** (`lib/agent/edit.ts`; `editDrift` and `driftAll` in `lib/agent/past.ts`). Every trade you close still rewrites the strategy under your edit. Once three trades have closed since you made it, it compares how you traded them with your edit. Where most of them went against it, and what it learned from all your trades leans the same way, it tells you once: "Since your edit, your 3 trades used a 0.8% stop. Your edit: stop 2%." You keep your edit or go back to what it learned.

## Practice

It practises from the moment you connect, on live prices, with practice money, on any pair (`lib/agent/basics.ts`, `lib/agent/pairs.ts`).

- **Before it has your strategy** it practises the basics on the busiest pairs: a level the price has held, the 1-hour trend, a stop on every trade with a take profit twice as far, $25 at 3×. They don't count toward Ready.
- **With your strategy** it practises on your pairs first, then on the busiest ones in turn, four a minute, out of up to 16 that traded over $100,000 in the last day and that CoinGecko prices too, since every real order of its needs that second price. Six practice trades a day at most, and two on any one pair. A strategy you kept to pairs you named stays on them.
- **Each practice trade is the size its real one would be** on your account, held to the same limits, with the same fees and slippage. With no USDC there yet, it's the size of its first real trade.
- **Its record is kept by pair.** A pair where a loss takes its last trades below $0 is left for a week. On a pair that isn't one of yours it needs 5 practice trades or more at $0 or better after fees before it may trade real money there.
- **Claude says yes or no to every setup** once it has your strategy, with its reason, from the setup, the strategy, your rules, your recent answers and the market around it. The basics are the rules alone. When Claude can't be reached or the day's budget is spent, it doesn't trade. The budget is shared fairly, so one busy agent can't use up everyone's practice (`lib/agent/budget.ts`).
- **What didn't happen is listed too:** the setups it turned down, and why.
- **It says what it waits for** (`lib/agent/nearest.ts`, `lib/agent/watching.ts`): the pair that's nearest to a trade by its rules, and what's still missing there, from the same candles and the same rules as its next look. On a chart it says it for that market, and the high and the low a breakout has to pass are the lines you see.
- **You can hear of each one.** Turn it on, and your phone gets a notice when your setup comes up: the pair, the side, the reason, the stop and the target. A tap opens that market with the trade on its chart, and *Take it too* sets up the same trade for your money. Nothing opens until you press the order's own button.

**A day to practise yourself** (`lib/course/firstrun.ts`; off unless a server sets `STRANGERS_TRY`, and nacvik.xyz doesn't: there every trade you make is real). Where it's on: with no wallet yet, or no USDC in your account, the chart winds back exactly one day and stands still until you open a trade; then the day runs on, on the prices that really came, faster while nothing is near and slowly as price comes to a line of yours. It always starts one day before now, so nobody picked the moment. Afterwards the same way of trading runs on the last 30 days, and the result is shown as it is. What you did there goes to your agent when you connect, and none of it counts toward Ready.

## With real money

Unlocked, or in a live test you start, your agent trades the way it practises, and checks each real order against Pacifica before and after it is sent (`lib/live/real.ts`, `lib/live/closes.ts`, `lib/agent/proven.ts`).

- **It starts small.** $25 a trade and 3× at most, less on a small account: unless you change it, a trade may lose 2% of your balance at its stop. After every 5 of its real trades that together close at $0 or better, fees in, it may go up a size, never past your limits; after 5 that close down it steps back one, and after a liquidation at once (`lib/live/earned.ts`).
- **Only the rules its practice proved.** The rules it had when you unlocked it are kept in the same step that unlocks it. When its rules change, practice trades the new ones at once, and its real trades keep the old ones until 5 practice trades since the change close at $0 or better after fees, none liquidated. A change that only makes it safer joins at once: fewer sides, a closer stop, lower leverage, a smaller size, a longer wait. A new strategy in your own words locks it again, and it starts from zero.
- **Every limit is checked on fresh numbers.** Before every order, yours too, the balance, the positions and today's result are read from Pacifica itself, never from the stream. A new order is refused when today's result, what open trades and orders on their way could lose at their stops, and its own worst case would pass the day's stop. Without today's result nothing goes. Lower a limit, switch your agent off or take the key back while an order is on its way, and it isn't sent.
- **The same worst case everywhere.** What a trade can lose at its stop counts the fees both ways and the most a fill may slip (0.5%). The order, the open trade, the server and the tests use one function for it (`lib/live/limits.ts`).
- **A second price.** Before every real order Pacifica's mark is compared with CoinGecko's price, at most a minute old, and refused when they are more than 1% apart.
- **An order with no answer isn't lost.** A timeout or a server error leaves it unknown, and the page says that nobody knows yet and never offers a second try, which could buy twice. Every order and every close goes out with an id of ours that Pacifica puts on each of its fills, and each look (`reconcileOrders`) searches your fills for it. Found, in full or in part, it becomes the trade at its fill price; with no fill after five minutes and no position that says otherwise, it didn't go through. Its fill is still looked for twice after that, in case the history runs later. Until it's known what became of an order of its own, and for a quarter of an hour after one that shows no fill, your agent makes no other. The same goes for a trade that's gone while the history doesn't say yet how it ended: its log says so, and once the longest wait after a loss is over it goes on. A restart in the middle of an order is caught the same way.
- **A close isn't assumed.** The app says a trade has closed once the position has gone: in a fast market an exchange can take a close and fill part of it, or none.
- **Every trade keeps its stop.** Each look checks that every open agent trade still has its stop on Pacifica (`keepStop`). Missing on two looks 45 seconds apart, and still missing when it asks once more, it closes the trade, says why and notifies you. It closes only what its own order opened: what you added to it on Pacifica stays yours. A position that stands as its order left it, at that size and that price, is all its own, whatever the history shows of it yet; one you changed is worked out from the fills, and one the history can’t explain within five minutes is closed for the most that can still be its own.
- **Its own rule closes it too.** A trade that went in with a way out of yours keeps it on its order, and each look asks whether it has come true (`keepRule`). Then the position is read fresh from Pacifica and only what its own order opened is closed, never what you added: while the exchange's history doesn't explain the position as it stands, or when its size has just changed, nothing goes. It looks again each minute, and whatever stands in the way (a close that doesn't go through, a history running late, a key you took back) is in its log and sent to you. Once its own part has closed, what's left of a position you added to is yours, with the stop on it.
- **Moving a stop or a target** (`lib/live/move.ts`). Drag the line of an open trade and let go. The line is dotted until the exchange shows it there, and goes back, with the reason, if it's refused. A stop further away has to fit your limits and the day's stop like a new order. Pacifica replaces both lines of a trade together, so both are sent, and Nacvik never cancels the old stop before the new one stands.
- **An order at a price of yours** (`lib/live/atprice.ts`, `lib/live/atpricewatch.ts`). A long can wait on the exchange until its market falls to a price you picked, a short until it rises to one. It goes out as a limit order with its stop and take profit attached, and runs out after 30 days. It passes the same checks as an order that fills now, with its own price as the price. Until it fills it has a row of its own, and none among your trades; from the first part on it's one of them, once. A market has one opening order or one position at a time, yours or your agent's. What everything that waits could lose at its stops counts in the day's stop for every order after it, your agent's too.
- **A stop from its first part on.** What's attached to such an order works on Pacifica once all of it has filled, and not before. So the first part that fills gets a stop and a take profit on the position itself, at the prices you picked, before anything else is done. A stop you set yourself on a position it filled onto stays. The rest has a minute more, then it's cancelled, and the app says how much of it filled. The live stream tells of a fill as it happens. In case it doesn't, the engine looks too: every few seconds while the market is at your price, every twenty while it's away. However many wait, those looks take the same part of what Pacifica lets us read in a minute. If no stop stands after half a minute, you hear of it, and it's tried until one does. If the price is past the stop already, what filled is closed. A line that an order left behind is never taken for the stop of a later trade, and it's cancelled before one opens there.
- **What takes a waiting order back.** You do. So does your day stop; the newest go first when they no longer all fit under it; a limit you lowered that one is over; a position on its market that you opened somewhere else; and your trading key: they're cancelled before it goes, and the app names any that couldn't be. An order that isn't on the exchange's list any more is never guessed at. Its own events there say whether it filled, and how much of it, was cancelled or ran out.
- **Whose trade it is.** Your trades and its own can be open on one account. The one that opened a position is worked out from our own orders and Pacifica's opening time, and while the exchange hasn't said when it opened, nothing on the page guesses.
- **Its losses teach it at once.** After a losing real trade it waits as long as its rules say. A trade whose position is gone but whose close isn't read yet, or one that changed in a way the history doesn't explain yet, holds its next look, and it's asked once more right before an order goes, so a loss is counted before it trades again.
- **An end is written down whole.** An order can fill in pieces, and the history can show them minutes apart. How a trade ended is kept once the fills explain what's left on the exchange, so half a loss is never written down as all of it. Until the history shows as much of its order as went out, and a list of positions that agrees with the account's own count, it waits: a quarter of an hour at most. What it made counts from its own price in: once you've added to its position, Pacifica counts each close from the average of both.
- **You hear about it.** With notifications on, its question, a fill, a close, a day that stopped and a test that ended each reach your phone, and a tap opens what it's about: a closed trade opens that trade on its candles. When a push service has trouble of its own, the browser that didn't get it is tried again, after longer and longer pauses, for as long as the notice is worth sending, and nobody else's waits for that. Notices about trades have places of their own, so a crowd of price alerts never stands in their way (`lib/push/send.ts`).

**What the app says is what it knows.** A balance nobody has read yet is never shown as $0.00. When Pacifica isn't answering, the page says so and shows the last it said. "Unlocked" and "Taken back" are said once the server has done it.

## The live test

Before it's ready you can let it trade a few dollars for real (`lib/live/livetest.ts`, pure; `lib/live/livetestof.ts`). You hold a button to start it: up to 10 trades, one at a time, each the smallest order its market takes, on the pairs it practises on that minute. The page shows the first order's worst case in dollars before anything is held down. It opens nothing more once another trade could take the test past −$2, after 7 days, or when you stop it, and what's open keeps its stop and target.

It unlocks nothing. The agent stays in Learning, its practice goes on beside it, its test trades never count toward its size, and it still has to pass its four checks to trade your balance. Every other limit holds. The server can open live tests to a few wallets first (`LIVE_TEST_WALLETS`).

## Passing it on

**To one person** (`lib/agent/pass.ts`, `lib/agent/inherit.ts`). A link, good once, gives one person a dated copy: its rules as it trades them, its record with the losses, and your closed real trades with their size, leverage and why you went in. Your wallet, your balance and your unlock never go with it. Their agent starts from your rules, practises on their account and has to get ready there, and an agent that was unlocked is locked again when it takes someone else's rules. Your trades become lessons they can play back on real candles. You can also share the trades you close from then on, which is off unless you choose it.

**To everyone** (`lib/agent/public.ts`). Switch on its public page and give it a name: `/r/<name>` shows its climb and its ring, its rules with where each came from, its practice and its real trades, losses included. No wallet, deposit or transaction shows unless you choose it, and nothing on it says what's in your account: a line of its work that does is marked when it's written, and any sentence that puts a number on the account is left out. `/agents` lists the public ones, newest first and never by what they made.

## How CoinGecko API is used

Two places, both through the CoinGecko Pro API (`lib/coingecko.ts`), with the key on the server only. Wherever its data shows, it is labelled.

- **The price check** before every real order (`lib/live/pricecheck.ts`), [above](#with-real-money).
- **The market around a setup:** rank, market cap, 24-hour volume, 24-hour and 7-day change and distance from the all-time high go to Claude with every setup it judges, and stand under About on that market in Trade.

## How Solana is used

- **Sign in.** Your wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet) signs a one-time message, checked with ed25519 on the server (`lib/session.ts`). No transaction is sent.
- **Deposit.** Your wallet signs a USDC transfer into Pacifica's vault program on Solana mainnet, from 10 USDC, confirmed in seconds for a fraction of a cent (`lib/live/deposit.ts`). Its Solana calls go through the server to an RPC (`app/api/solana/route.ts`), which allows only the calls a deposit needs, so no RPC key reaches the browser. The server follows a deposit from the moment it's sent, so a closed tab loses nothing.
- **Trading.** Real perps on Pacifica. Your wallet signs Pacifica's bind request for a trading key that Nacvik holds encrypted. That key opens and closes trades and can't take money out.
- **Withdraw.** Your wallet signs the withdrawal, and withdrawals go to your own wallet and nowhere else.

## How it is built

**Stack.** Next.js 15 (App Router), React 19, react-query and SQLite (better-sqlite3, WAL). The web app and the engine share the database. The first page is drawn on the server with your session and its market's candles in it, and the browser draws the same page, so nothing jumps. The wallet code loads when you need a wallet.

**The stage** (`components/stage`), our own, with no drawing library:

| Part | What it does |
| --- | --- |
| `chart/` | The candles, both scales, levels, marks and the lines of a trade; pan, zoom, crosshair and older candles; every line by mouse, finger or arrow keys |
| `ring/` | How a trade becomes a loop (`wind.ts`), what winds on and off (`ring.ts`), and the drawing itself, a lit tube for each trade on WebGL2 (`coil.ts`) |
| `climb.ts`, `strands.ts` | The line from your trades to Ready, and which trade each step is |
| `places.ts` | Where the chart, the dot and the ring stand on each page, at every window size |
| `stage.ts` | One loop that moves them, and rests when nothing moves |

When your device asks for less movement, everything is where it's going at once.

**Your indicators** (`chart/studies.ts`, `chart/overlay.ts`): sixteen of them, on the price or in a strip under it, as many as you like. They're worked out by the code your agent trades by (`lib/agent/ownline.ts`), so the average you see cross is the one it goes in on, and they only load once you put one on the chart.

**The newest candle moves every second.** While somebody looks at a chart, the server follows the exchange's own stream for it and passes each word on over one open connection (`lib/markets/pacstream.ts`, `app/api/live`). When nothing comes, the page asks as it did before.

**The screens** are in `components/screens`, one folder a page. Their sums live beside them in files without React (`order.ts`, `fate.ts`, `line.ts`, `play.ts`), so the tests can hold them to the server's own rules: a button you can press is an order that can go.

**The engine** (`engine/main.ts`), always on:

- every 3 seconds it marks every open practice trade to the live price (stops, take profits, liquidations, funding), follows the real orders that wait at a price, compares the price alerts, and sends the notifications that are due;
- every minute real money goes first: it finds any order Pacifica didn't confirm, checks that every open real trade still has its stop, and takes a real look for the agents their traders unlocked or put in a live test;
- then each agent takes a practice look, and says when it's ready;
- up to two agents a minute test their rules on past prices when those have changed;
- it keeps your own history current: a trade made while you're here arrives over Pacifica's live stream and is learned from within a second, one of its own trades that has just closed is read at once, and every account's history is read again as the record, every ten minutes while its owner is here, every hour for the rest of that day, then once a day.

Each of these runs beside the marking and beside the others, so Claude thinking about a practice trade never holds up a real one or a stop.

**A busy process keeps its connections.** Node drops a connection it has just asked for after 250 milliseconds, by a clock that goes on while the process is busy, so a busy engine could lose a question to Claude with nothing sent. Both processes give it 2.5 seconds (`lib/patient.ts`).

**Every request has an end.** On Node 22 a request timed by `AbortSignal.timeout` can be lost while the process is busy: it neither answers nor fails, and whatever waits for it waits for good. Of sixty requests we made on a busy process, 28 ended that way. Each request, with the body of its answer, runs on a clock of our own that always ends it (`lib/deadline.ts`), and a test holds every file to it.

**Prices and candles** (`lib/markets`). Pacifica allows an address 100 credits a minute, and a page of candles takes 12 of them however long it is. One live stream brings every market's price every 3 seconds (`pacstream.ts`). A chart's candles are read when somebody opens it and then kept running by those prices, for everyone; once a candle has closed it is read again behind what's shown, as Pacifica wrote it (`charts.ts`). A market opens with its 1-hour and its 15-minute chart, and one read brings both, because an hour of Pacifica's is exactly its four quarters. Every market has its turn within the hour, the most traded first and only while there's room to spare, so whichever one somebody opens is drawn already (`served.ts`). Closed 15-minute candles are kept for 38 days, one copy for every agent and every test on past prices (`history.ts`). What you do goes first, screens next, background reads last (`pacbudget.ts`), and one visitor can't use up what everybody shares: past 150 charts an hour nobody has here yet, an address gets more only while there's plenty of room (`app/api/candles`), and a replay always leaves room for the screens.

**Claude** (`claude-opus-5-5` through the Anthropic SDK with structured outputs, `lib/agent/claude.ts`) writes your strategy from your own trades as plain rules, gives a yes or a no with its reason on every setup, reads the words you type, and answers what you ask. It never sets a number the code doesn't check, and with no Claude there is no trade.

**`lib/live`**, real money on Pacifica: the trading key is an ed25519 key for your account, bound by your wallet's signature and encrypted at rest with AES-256-GCM (`keys.ts`); taking it back deletes our only copy. It signs set-leverage, market orders, orders at a price and their cancels, and a trade's stop and target. Every order carries its stop loss, triggered on the mark price and held on Pacifica, so it stands even when this app doesn't (`pacifica.ts`).

**How Nacvik makes money:** Pacifica's builder program (`builder.ts`). Your wallet approves 0.03% of an order's size once; from then on the fee counts in every worst case, and declining it still lets you trade.

**A new version while your page is open.** A deploy keeps the files of the build before it, so a page that's open goes on working, and one that's older than that loads itself again and says why (`scripts/keep-static.sh`, `lib/client/late.ts`).

**Going back a version.** The database is only ever added to, so the version before runs on it as it is. Orders that wait at a price have to be cancelled first when that version doesn't know them yet: with `AT_PRICE=0` (`lib/open.ts`) the server takes no new one, and the engine takes back all that wait. The version before would leave them on the exchange for up to 30 days, with their stop attached, and show and count them nowhere: one could fill beside a new order on its market, and if only part of one filled, that part would stand without a stop until the rest had. What filled shows as a position of yours. Going forward again, each is taken up where it stands, once.

**A copy to look around in.** With `NACVIK_COPY=1` a server reads accounts as always and never sends the exchange, or Solana, anything that could move money (`lib/open.ts`). It's how we try a new version with a real account before it goes live.

**Tests.** `npm test` runs all of them with `tsx --test`. They cover:

- the arithmetic: fees, funding, liquidation, what an order loses at its stop, the bet against luck (1,500 coin flips checked after every trade reach Ready at most 1 time in 20), the four ways in, and past prices that never read the future;
- what your agent learns: findings and their sources, your words and what was filled in, your edits, your marks, a strategy passed on, and what may count toward Ready;
- what the screens say: the order against the server's own limits, an order with no answer, a trade played back with a change, and the ring and climb against the trades behind them;
- the money: Pacifica's signing byte for byte, limits changed while an order is on its way, the minutes after midnight, deposits and withdrawals that must never read as a loss, a missing stop, a moved one, and a wallet or a transaction that must never leak from a public page;
- orders at a price of yours, against a made-up exchange (`tests/atprice.test.ts`): filled whole, in parts or never, answers that come late or not at all, a cancel that crosses a fill, an engine that starts again in the middle, and every way a request can fail, at each step. What filled never stands without a stop for longer than those answers take, and what one waiting order may read of the exchange in a minute is held, too;
- all of its real trades against an exchange that fails at random (`tests/faults.test.ts`): answers lost, late, empty or refused, orders and closes filled in part or never, a stream that goes quiet, days that turn at midnight, and you trading, leaving orders at a price, moving stops and money, and changing your limits beside it. Every order it sends is checked as the exchange gets it, and every trade it kept against what really happened.

`scripts/check-vm.sh` runs the types, the tests and a build on a server instead of a laptop.

## What is real

| What | Where to check it |
| --- | --- |
| The live app, Solana mainnet | [nacvik.xyz](https://nacvik.xyz) |
| The first deposit: 10 USDC into Pacifica's vault program `PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH`, 6 Dec 2026 22:56 UTC | [Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2) |
| The first real orders: long SOL, $10.30 at 3× with its stop at $59.97 (22:58 UTC), closed by hand (22:59 UTC) | Pacifica order ids `15498096382` and `15498116340` |
| Nacvik's builder code `NACVIK` at 0.03%, registered by Pacifica on 7 Dec 2026 | `fee_rate` 0.0003 in Pacifica's `GET /api/v1/builder/overview` |
| How fast leverage liquidates: a 20× SOL long opened at 00:00 UTC each day of the past year was liquidated the same day on 150 of 364 days, by the app's own liquidation maths on Pacifica's mark prices | [`research/liquidation`](../research/liquidation) |
| The ready rule, tested on strategies with no edge | [`research/ready-rule`](../research/ready-rule) |

## What was built, and when

The repository's first commit is from 30 November 2026. It held a practice book and its math, the first market clients, Sign in with Solana, a first learner and a first trade screen. `lib/ta` (support, resistance and indicators) was carried over from our earlier ParallaxPay build. Everything else is newer:

- **1–4 December.** Real money on Pacifica: the deposit from your wallet, the trading key, orders with their stops, closing, withdrawing, the day's stop, and reconciling with the exchange. The agent on Claude, the CoinGecko price check, your limits, and your Pacifica history read when you connect.
- **5–8 December.** Every closed trade played back; any amount your balance and limits allow; its size, growing on its real record; Nacvik's fee through Pacifica's builder program; what your own trades say about the order you're setting up; rules you make from a trade; your judgement on its practice. Its demo from 8 December: [youtu.be/yfPlIlHK3dg](https://youtu.be/yfPlIlHK3dg).
- **12–14 December.** Learning, Ready, Trading in place of four modes. Past prices, and the one change that holds up on them. A year of CoinGecko's daily closes against your leverage. One trade with one move changed. Your marks, how you analyse, and whether your marks hold. Lessons before any money. Editing its rules. Passing it on. Only proven rules with real money, orders found in their fills, and a trade closed when its stop goes missing.
- **18 December.** Ready means its practice beat luck: we tested our own rule on strategies with no edge, replaced it, and published the test.
- **22 December.** Practice on any pair, a strategy in your own words, two more ways in, the live test, and a made-up exchange that fails at random to check the real-money code against.
- **From 23 December.** The design described on this page: one chart, one dot and one ring behind every page, drawn by our own code. With it, a stop you can move by hand on an open trade, a day to practise yourself, what changed since you left, and public agents and links that show the whole climb. Since then: sixteen indicators and six drawing tools, a strategy that goes in and out on signals you typed, orders that wait at your price, and price alerts on the lines you draw.

Risks and data in plain words: [`/risks`](https://nacvik.xyz/risks) and [`/privacy`](https://nacvik.xyz/privacy). MIT licensed.
