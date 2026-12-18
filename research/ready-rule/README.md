# We tested our own ready rule

Nacvik's agent learns how you trade, practises your strategy with practice money, and tells you when it's ready.
Unlock, the step that lets it trade your real balance, opens only then. So "ready" has to mean something.

We tested it the hard way. We gave the agent strategies with no edge at all and counted how often it told them they were
ready. Until 18 December 2026, most of them heard it.

![Strategies with no edge, told ready](luck.svg)

## The test

- **No edge, by construction.** Each strategy's rules fire at random 15-minute moments on a random side, a coin flip.
  Everything else is real: stops and take profits sized from each market's hourly range (1.5 to 2 times further to
  the target, as the agent writes them), leverage of 2 to 5, Pacifica's taker fee both ways, slippage, a limit of 3 or
  6 trades a day and a wait after a loss.
- **Real prices.** A year of Pacifica's 15-minute mark prices, 18 Dec 2025 to 17 Dec 2026, for SOL, BTC, ETH, XRP,
  DOGE and HYPE (`data/`, from `fetch-candles.py`). Each agent starts on a random day and runs 120 days.
- **Played the way the app plays it.** Practice trades go forward from the day the agent has its strategy, about 3 a
  day. The past-prices check reruns its rules on the 30 days before every check, every 6 hours, as the engine does.
  A candle that touches both the stop and the take profit counts as the stop. A practice trade still open on day 120
  doesn't count.
- **Asked the way the app asks.** After every practice trade and every re-test, the harness calls the app's own ready
  function (`before/readiness.ts`, exactly as it ran until 18 Dec; `lib/agent/readiness.ts` for the rule that
  replaced it) and records the first time it says ready. The engine asks all day, so luck gets every chance it gets in
  the app.

2,000 agents a case without an edge, 1,000 with one, and 500 when it takes every change it offers (slower to run). Seeded, so a rerun gives the same numbers.

## What we found

Today's rule until 18 Dec: ready when its last 10 practice trades are at $0 or better after fees, none liquidated, and
its rules made $0 or better on the last 30 days of prices.

| Strategies with no edge | Told ready within 30 days | Within 120 days |
| --- | --- | --- |
| Coin flips, about 3 practice trades a day | 48.8% | 83.6% |
| About 2.6 practice trades a day | 49.1% | 85.0% |
| Trading one side only, as a strategy can | 52.3% | 90.2% |
| Taking every change it offers when past prices disagree | 98.4% | 100% |
| No fees and no slippage at all | 87.3% | 99.8% |

Two things made it weak. Its last 10 trades slide forward after every trade, so luck gets a new chance each time.
And when its rules lose on past prices, it looks for a change that wins there; taking that change mostly clears the
past-prices check, which was holding luck back.

A textbook test doesn't fix this on its own. "Its last 30 trades beat zero at 95% confidence" (t > 1.645), checked
after every trade, told 52.7% of coin flips they were ready within 120 days.

## The fix: a bet against luck

From 18 Dec, its practice has to beat luck (`luckOf` in `lib/agent/readiness.ts`):

1. A pot starts at 1.
2. On every practice trade it bets a share of the pot that the trade makes money. The result counts in units of what
   the trade risked when it went in: the loss if its stop had filled, fees in. A loss beyond twice that counts as
   twice, and a liquidation in its last 30 practice trades holds it back on its own.
3. It bets five shares at once (2.5%, 5%, 10%, 20% and 40%) and averages the five pots.
4. It is ready when the pot reaches 20.

With no edge after fees, the pot is expected never to grow. Ville's inequality then says luck alone takes it to 20 at
most 1 time in 20, however long it practises and however often it's checked. Nothing slides, so an old loss stays in
the bet. On screen the pot is the odds: "1 in 6" means luck alone gets this far at most 1 time in 6, and ready is
1 in 20. The other checks stay: at least 10 practice trades, and past prices agree.

| Strategies with no edge | Rule until 18 Dec, within 120 days | Bet against luck, within 120 days |
| --- | --- | --- |
| Coin flips, about 3 practice trades a day | 83.6% | 0.35% |
| About 2.6 practice trades a day | 85.0% | 0.45% |
| Trading one side only | 90.2% | 1.3% |
| Taking every change it offers | 100% | 0.6% |
| No fees and no slippage at all | 99.8% | 3.1% |

## What it costs a real edge

A real edge has to show itself, and that takes trades. We gave strategies an edge by letting a share of their trades
take the side that wins (only a test can look ahead like that). In units of what each trade risked, after fees:

![A real edge still gets through](edge.svg)

| Edge per trade, after fees | Ready within 30 days | 60 days | 90 days | 120 days |
| --- | --- | --- | --- | --- |
| +0.21 of the risk | 23.0% | 43.6% | 62.1% | 74.0% |
| +0.12 of the risk | 8.7% | 17.1% | 27.7% | 37.8% |
| +0.03 of the risk | 2.2% | 3.7% | 5.4% | 7.4% |

So "ready" now takes weeks to months of practice for a strong strategy and may never come for a weak one. That is
what it takes to tell an edge from luck at 1 in 20. More practice trades a day get there sooner.

We tried other sets of bet sizes. They let a strong edge through about 10% sooner, but with no fees they came to
5.3–6.1% within 120 days, past the 1-in-20 line. The app keeps the set above.

## Limits

- Practice here is played on 15-minute candles, not the app's 3-second marks, and leaves out funding.
- In the app, Claude says yes or no to each setup before it practises. Here that yes is a random 60%, so it adds
  nothing. In the app it's part of the strategy being tested.
- The 1-in-20 promise is about luck. A market that moves one way for months pays any strategy that trades only that
  way, and the bet can't tell that from skill (one-sided coin flips reached ready 1.3% of the time here). Ready says
  its practice beat luck. It doesn't say the future will look like its practice.
- The smaller gates still use "at $0 or better" over 5 trades: a change joining its real trades, a pair earned for
  real money, and its earned sizes. They act only after you unlock it, inside your limits. They get the same test next.

## Run it

```bash
npx tsx research/ready-rule/run.ts --agents 2000 --days 120 --rate 4 --rules today,app
```

```bash
bash research/ready-rule/suite.sh
```

```bash
node research/ready-rule/chart.mjs
```

`run.ts` takes `--edge 0.35`, `--free` (no fees or slippage), `--adapt` (take every change it offers), `--sides written`
(one side only), `--rate` and `--seed`. `python3 research/ready-rule/fetch-candles.py 365` fetches fresh prices from
Pacifica's public API. The whole suite takes about 15 minutes on a laptop, and its results are in `results/`.

MIT, like the rest of the repo.
