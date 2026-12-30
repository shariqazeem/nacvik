# Nacvik

**Train the agent that trades for you.**

Chart and trade perps on Solana with your own USDC, and your AI agent trades your setup when you can't. It practises on live prices with practice money first. It can't use your USDC until its practice beats luck and you unlock it.

**[nacvik.xyz](https://nacvik.xyz)** · [Pitch deck](https://nacvik.xyz/deck) · [A real trade from start to finish, 2:20](https://youtu.be/_14SzwDI3aM) · [@nacvik](https://x.com/nacvik)

![On a laptop, a SOL chart with two averages on it and the button "Trade this for me". On a phone, the trades that setup would have made in the last 30 days](docs/screens/home.jpg)

<sub>Two averages on your chart, one press on "Trade this for me", and you see every trade they would have made in the last 30 days. This one lost $10.14, so you know that before your agent does anything with it.</sub>

## How it works

Watch it on the app's own chart, step by step: [nacvik.xyz/how](https://nacvik.xyz/how).

1. **You chart and trade.** 80 markets, from $10, with a stop on every order. Sixteen indicators, six drawing tools and candles that move every second. When you set a stop, the chart shows on how many of the last 30 days it would have been hit. Not at this price? Drag the order to the line you drew, and it waits on the exchange with its stop attached. Or tap the line, press "Alert me", and your phone tells you when price gets there. The same alert beside an indicator tells you every time it gives its signal. Alerts are free too.
2. **You give your agent a setup.** The indicators on your chart together, a ready-made setup, or your own words, down to the signals you go in and out on, the low your stop stands under and the resistance you sell at. Or it learns one from your trades, and every rule shows the trades it came from. You see each trade a setup would have made in the last 30 days before you pick it, losses included. Typing one needs no wallet, and your phone can tell you every time it comes up.
3. **It practises.** Practice money, live prices, any pair, all day. Claude says yes or no to every setup, with its reason, and you can be told each time yours comes up.
4. **It says when it's ready.** Only when luck alone would do as well at most 1 time in 20.
5. **You unlock it.** Hold a button and it trades your balance: $25 a trade and 3× to start, and its day ends at your daily loss limit. One tap takes it back.

No wallet yet? The chart is free and needs none. [Type how you trade](https://nacvik.xyz/agent/words): Claude reads it back as rules, and you see every trade they would have made in the last 30 days. Or pull the black dot: it's a real order on the live price, with what it loses at its stop in front of you. It asks for a wallet only when you want to open it.

## Why "ready" means something

A lucky streak looks like skill. So we tested our own rule on 2,000 strategies with no edge at all, over 120 days of practice each.

| The rule | How many no-edge strategies it called ready |
| --- | --- |
| Our first one: its last ten practice trades at $0 or better | 84% |
| The one Nacvik uses now: a running bet against luck, 1 in 20 | fewer than 1 in 200 |

![How many strategies with no edge each rule calls ready, day by day](research/ready-rule/luck.svg)

The code, the data and the results are in [`research/ready-rule`](research/ready-rule). The server checks the rule again before it unlocks anything, so a screen can't get around it.

## Why Solana

- **A $10 trade makes sense here.** A USDC deposit confirms in seconds for a fraction of a cent, and learning needs many small trades.
- **The markets are here.** Nacvik is built on Pacifica, where 44% of Solana's perps volume traded [from July to September 2026](https://app.blockworks.com/report/solana-token-holder-report-q3-2026).
- **Your wallet stays in charge.** It signs the deposit, the trading key and the withdrawal. Withdrawals only go to your own wallet.

## What is real today

| What | Where to check it |
| --- | --- |
| The live app on Solana mainnet | [nacvik.xyz](https://nacvik.xyz) |
| The first deposit into Pacifica's vault program, 6 December 2026 | [Solscan](https://solscan.io/tx/HpdVEbYPkxjakqmh43QiBw3QqCeacR1ZrCadcgXveJba2j3MMhRwoKqrW96Q7SL35ffnzzqY9uiaVh1WtMrGxd2) |
| The first real orders, opened and closed | Pacifica orders `15498096382` and `15498116340` |
| Nacvik's 0.03% fee, registered by Pacifica as builder code `NACVIK` | `fee_rate` in Pacifica's `GET /api/v1/builder/overview` |
| How fast leverage liquidates: a 20× SOL long opened at midnight was gone the same day on 150 of 364 days | [`research/liquidation`](research/liquidation) |
| The ready rule, tested on strategies with no edge | [`research/ready-rule`](research/ready-rule) |
| What carries over from a trader's trades to their next ones: 37,596 real trades of 250 public accounts | [`research/habits`](research/habits) |

**What isn't there yet.** Every real order so far is our own: 18 by 28 December, placed by hand. No agent has been unlocked yet, ours included: it's still learning, and its practice hasn't beaten luck.

## How it's built

Next.js 15 and React 19, an always-on engine in TypeScript, and SQLite. Claude writes the strategies and judges every setup. CoinGecko checks every real price, and Claude sees the market around each setup from its data.

| Folder | What's in it |
| --- | --- |
| `lib/agent` | How it learns, practises, gets ready and takes a strategy in your words |
| `lib/live` | Real money: keys, orders, stops, limits, the live test |
| `lib/markets` | Prices and candles from Pacifica and CoinGecko |
| `lib/course` | Replays, "what if" and what each trade taught |
| `engine` | The loop that marks practice trades, looks for setups and looks after real ones |
| `tests` | 1,614 tests in 124 files, with a made-up exchange that loses, delays and empties its answers |

Everything in detail, from the readiness maths to what happens when an order gets no answer: [`docs/ENGINEERING.md`](docs/ENGINEERING.md).

## Run it

Node 22 or later. `.env.example` lists every variable and what it's for.

```bash
npm install
cp .env.example .env.local   # then fill in the values
node scripts/vapid-keys.cjs  # push keys, made once per machine
npm run dev                  # the app on http://localhost:3100
npm run engine               # marking, agents, history, notifications
npm test
```

Risks and data in plain words: [nacvik.xyz/risks](https://nacvik.xyz/risks) and [nacvik.xyz/privacy](https://nacvik.xyz/privacy). You can lose what you put in.

MIT licensed.
