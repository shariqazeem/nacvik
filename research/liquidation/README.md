# How fast leverage liquidates

Nacvik teaches leverage before any money: Start here's leverage step and the ticket's How it moves both set your
leverage against how the coin really moves. This is the year behind that. Every day for a year we opened a long and a
short at 00:00 UTC with no stop, at leverage from 2× to the market's maximum, and counted how often the app's own
liquidation maths ended the trade before midnight.

At 20×, the most Pacifica allows on SOL, a long was liquidated the same day on 150 of 364 days.

![A 20× SOL long opened at 00:00 UTC, liquidated the same day on 150 of 364 days](calendar.svg)

## The test

- **Real prices.** A year of Pacifica's 15-minute mark prices, 18 Dec 2025 to 17 Dec 2026, for SOL, BTC, ETH, XRP,
  DOGE and HYPE. They're the same files the ready-rule test uses (`../ready-rule/data`, from `fetch-candles.py`).
- **The app's liquidation maths.** The liquidation price comes from `liquidationPrice` in `lib/practice/math.ts`, the
  function practice trades use and real orders are checked against. It is the move that leaves only the maintenance margin, which is half of what a
  position at the market's maximum leverage puts up:
  - 2.5% on SOL, XRP, DOGE and HYPE, whose maximum is 20×;
  - 1% on BTC and ETH, whose maximum is 50×.

  The maximums are Pacifica's, from its `GET /api/v1/info`.
- **Opened at 00:00 UTC, held with no stop.** Each day a long and a short open at that candle's mark price, at 2×,
  3×, 5×, 10× and 20× (25× and 50× too where the market allows them).
- **Checked on every 15-minute candle.** A long is liquidated when a candle's low reaches its liquidation price, and a
  short when a candle's high does.
- **Counted two ways.** Liquidated the same day means before 24:00 UTC. Held 30 days counts every start with a full
  30 days of prices after it.
- **Midnight isn't special.** The test also opens a long and a short at every 15-minute mark of the year (34,944
  starts each) and holds them for 24 hours.
- **One gap.** The data has no 00:00 candle on 14 Jul 2026, so that day is left out: 364 days, not 365.

## What we found

| SOL, no stop | Liquidated by a move of | Long, same day | Short, same day | Long, any start, within 24 h | Long, held 30 days |
| --- | --- | --- | --- | --- | --- |
| 2× | 47.5% | 0 of 364 | 0 of 364 | none | 14 of 335 |
| 3× | 30.8% | 0 of 364 | 0 of 364 | none | 69 of 335 |
| 5× | 17.5% | 1 of 364 | 0 of 364 | 0.5% | 119 of 335 |
| 10× | 7.5% | 16 of 364 | 17 of 364 | 5.0% | 210 of 335 |
| 20× | 2.5% | 150 of 364 | 112 of 364 | 39.2% | 298 of 335 |

- **Shorts too.** SOL fell by more than half over the year, so longs fared worse. But 20× shorts were also liquidated
  the same day on 112 of 364 days. At 20× it's the daily swing that does it, whichever way it goes.

Every market at 20×, and at 50× where Pacifica allows it:

| Market (its maximum) | Leverage | Liquidated by a move of | Long, same day | Short, same day | Long, any start, within 24 h |
| --- | --- | --- | --- | --- | --- |
| SOL (20×) | 20× | 2.5% | 150 of 364 | 112 of 364 | 39.2% |
| BTC (50×) | 20× | 4% | 39 of 364 | 31 of 364 | 9.8% |
| BTC (50×) | 50× | 1% | 208 of 364 | 195 of 364 | 58.4% |
| ETH (50×) | 20× | 4% | 63 of 364 | 51 of 364 | 17.6% |
| ETH (50×) | 50× | 1% | 240 of 364 | 233 of 364 | 65.4% |
| XRP (20×) | 20× | 2.5% | 142 of 364 | 108 of 364 | 36.9% |
| DOGE (20×) | 20× | 2.5% | 155 of 364 | 112 of 364 | 40.7% |
| HYPE (20×) | 20× | 2.5% | 182 of 364 | 190 of 364 | 51.2% |

## Next to the app's limits

- **The agent's real orders go up to 3×.** At 3×, no SOL long or short opened at any 15-minute mark of the year was
  liquidated within 24 hours.
- **Your own limit starts at 5× and goes no higher than 10×** (`MY_DEFAULTS` and `MY_BOUNDS` in `lib/live/limits.ts`).
  At 5×, a SOL long was liquidated the same day once in the year. At 10×, on 16 days.
- **Every real order needs a stop, set before its liquidation price** (`buildOrder`, same file). Lower leverage alone
  doesn't keep a trade alive: with no stop, even a 3× SOL long held 30 days was liquidated from 69 of 335 starts.

## Limits

- **This is the app's maths.** It leaves out fees and funding. Pacifica's engine decides real liquidations, with its
  own margin rules.
- **One year of six markets.** Another year moves differently. The counts describe this year, and don't forecast the
  next.

## Run it

```bash
npx tsx research/liquidation/run.ts
```

```bash
node research/liquidation/calendar.mjs
```

`run.ts` writes one file per market to `results/`, with every same-day date, in about two seconds on a laptop.

`calendar.mjs` draws `calendar.svg` for this page and `card.svg`, the same year as a 4:5 image. It takes a market,
a leverage and a side:

```bash
node research/liquidation/calendar.mjs BTC 50 short
```

To bring it up to date, fetch fresh prices from Pacifica's public API and run both again:

```bash
python3 research/ready-rule/fetch-candles.py 365
```

MIT, like the rest of the repo.
