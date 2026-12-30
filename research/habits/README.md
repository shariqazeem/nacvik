# What carries over from your trades to your next ones

Nacvik's agent learns from the trades you close. Before we let it write a rule from them, we checked what a trading record
can teach at all: 37,596 real trades from 250 public accounts on Pacifica, each stretch of an account's trades held
against the stretch right after it.

How somebody trades carries over, and five trades already show it. Whether it makes money hardly does, even after forty.

![What's still true of a trader in their next 40 trades: how they trade carries over, what it makes doesn't](carries.svg)

So the agent takes how you trade from all your trades, whatever they made. A loss becomes a rule only when it's more than
luck, and whether the strategy makes money is for its practice to prove ([`../ready-rule`](../ready-rule)).

## The test

- **250 public accounts, taken by chance.** On 30 December 2026, 1,249 of the 5,000 accounts on Pacifica's leaderboard had
  traded $2,000 to $3 million in 30 days, held $100,000 or less and had privacy mode off. `collect.py` drew from those and
  read each one's newest 1,000 fills. No address, name or balance was kept.
- **Whole trades.** `trades.ts` puts the fills together as the app does (`tripsFrom` in `lib/live/roundtrips.ts`): from no
  position to no position, after fees. The account in the middle has 109 of them, and 40% of all trades won.
- **Read like yours.** For 30,717 trades on 13 markets the app's own code also reads the chart at the entry
  (`lib/agent/market-read.ts`): the 1-hour trend, the nearest level, the hour before.
- **Before against after.** An account counts once, however many stretches it has. Ranges are 95% of 2,000 redraws of the
  accounts.
- **Three times over.** All trades, then without accounts that make more than 30 a day, then only trades held half an hour
  or more. Nothing below changes sides. Every number is in [`results/`](results).

## What we found

**1. How somebody trades carries over.** At 1 the traders keep their order in their next 40 trades, at 0 nothing carries
over (Spearman's rank correlation).

| | After 5 trades | After 10 | After 20 | After 40 |
| --- | --- | --- | --- | --- |
| How big their trades are | 0.87 | 0.88 | 0.89 | 0.89 |
| Whether they add to a trade | 0.78 | 0.83 | 0.84 | 0.83 |
| How many of them are BTC | 0.74 | 0.77 | 0.79 | 0.80 |
| How soon after a loss they're back | 0.65 | 0.71 | 0.76 | 0.80 |
| How long they hold | 0.67 | 0.71 | 0.78 | 0.78 |
| How far a trade goes, up or down | 0.66 | 0.71 | 0.75 | 0.77 |
| How often they go long | 0.58 | 0.61 | 0.69 | 0.75 |
| Whether they close in parts | 0.71 | 0.79 | 0.76 | 0.73 |
| How often they win | 0.52 | 0.60 | 0.63 | 0.65 |
| Whether they buy what just rose | 0.31 | 0.44 | 0.39 | 0.58 |
| **What a trade makes** | 0.12 | 0.01 | 0.03 | −0.09 |
| **Which side does better** | 0.03 | 0.00 | −0.09 | −0.05 |

**2. Being up says little about the next trades.** Of the accounts that were up after 40 trades, 23% were up again over
their next 40. Of those that were down, 32%. Of 176 accounts with 50 trades or more, 26 made money and 7 did so well that
luck alone would do it 1 time in 20 or less. Luck alone would give about 9 of those.

**3. What had lost lost again no more often than for anybody else.** After 20 trades, over the next 40:

| Lost in 20 trades | Lost again in the next 40 | For those it hadn't lost for |
| --- | --- | --- |
| One side, while the other paid | 68% (62% to 74%) | 66% |
| One side, by more than luck | 70% (58% to 80%) | 67% |
| One market | 67% (62% to 72%) | 70% |
| Back in within 15 minutes of a loss | 66% (59% to 72%) | 68% |
| Half as big again, or more, after a loss | 63% (55% to 70%) | 69% |
| Against the 1-hour trend | 62% (58% to 67%) | 70% |
| Close to a level | 64% (59% to 69%) | 68% |

Most things lose over 40 trades, because most of these accounts do. After 10 and after 40 trades it's the same picture.

**4. Getting liquidated does come back.** We cut each account's trades in two. Of the 67 that were liquidated in the first
half, 64% were liquidated again in the second. Of the 116 that weren't, 22% were. It isn't that they trade more: over 40
trades and then 40, it's 47% against 19%. Liquidations were 2% of the trades and 27% of all the dollars lost.

![64% of traders who got liquidated got liquidated again, against 22% of those who hadn't been](again.svg)

**5. Exits taken from somebody's own trades didn't measurably improve their next ones.** We tried a take profit where their
losing trades had first been up to, one at their usual win, a stop at their usual loss, one at twice that, and both
together, after 10, 20 and 40 trades. They came to between −0.002% and +0.097% of the size a trade, and one of the fifteen
ranges lay above zero.

## What the agent does with it

- **It learns how you trade, from five trades on.** Which ways you go, at a level or with the trend, how big, at what
  leverage, how far your stop: from all of your trades, whatever they made (`strategyFrom` in `lib/agent/learn.ts`).
- **It asks luck about a loss.** As many of your own trades are picked by chance, in every way there is while that's 5,000
  or fewer, else 2,000 times (`lib/agent/chance.ts`). The worst of five markets counts as five tries. Only what luck does 1
  time in 20 or less can become a rule; the rest says "That could be luck."
- **That's care, and no forecast.** As the second row above shows, a side that lost by more than luck didn't lose again more
  often either. The line keeps luck out of its rules. Practice decides whether the rules are any good.
- **A danger isn't held against luck.** Liquidations, losing trades without a stop, and losses at high leverage count as
  they are. And the agent opens nothing without a stop.
- **Then it has to prove itself.** It can't use your money until its practice beats luck
  ([`../ready-rule`](../ready-rule)).

## Limits

- **Accounts that still trade.** Whoever stopped before December isn't in here, and they may well have done worse.
- **One exchange, mostly the second half of 2026.** The oldest trade is from August 2025, and the market spent long stretches
  going one way.
- **Forty trades aren't four hundred.** Longer records do say something: of the accounts up over the first half of all their
  trades, 40% were up over the second, against 15% of the others.

## Run it

```bash
python3 -I research/habits/collect.py /tmp/habits/histories
```

```bash
python3 -I research/habits/candles.py /tmp/habits/candles BTC ETH SOL HYPE XAU BNB ZEC XAG LIT XRP PAXG NEAR LINK
```

```bash
npx tsx research/habits/trades.ts /tmp/habits/histories /tmp/habits/candles /tmp/habits/trades.jsonl
```

```bash
python3 -I research/habits/run.py /tmp/habits/trades.jsonl --json /tmp/habits/all.json
```

Reading the histories takes about 40 minutes and the candles about 20, one page at a time, so both stay inside Pacifica's
public allowance. The leaderboard moves, so a new run draws other accounts.

The histories themselves aren't in this folder: a trade's exact time and size could be matched to an address. The results
hold counts only. `chart.mjs` draws both pictures from `results/all.json`.

MIT, like the rest of the repo.
