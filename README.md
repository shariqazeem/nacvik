# ParallaxPay

Trade perps on Solana with an agent that learns from you.

Most people who try perps lose, and most people never try because of that. ParallaxPay is the way in:

1. **Trade with practice USDC.** Long or short any Solana token, or Pacifica's 80+ perps (crypto, memecoins, stocks, gold, FX). Live prices, real fees, hourly funding and liquidations. $1,000 to start, no deposit.
2. **Your agent learns you.** At every trade you take it reads the chart you traded: the 1-hour trend, the move before you got in, RSI, the nearest support and resistance, your leverage, your stop. When the trade closes it compares. Your best moves and your mistakes come back with what each one made or cost you, traced to your own trades.
3. **It trades your way, minus your mistakes.** After five closed trades it writes its strategy in plain words. Start it and it trades that strategy with its own practice USDC next to you, so you can see whether it beats you before any real money moves.
4. **Go live when it's ready.** Live trading runs on Pacifica from your own wallet with your own limits. (In progress.)

## How it's built

- `lib/markets`: Pacifica's public API for perps (markets, mark prices, funding, candles) and Jupiter for any Solana token (search, prices, candles).
- `lib/practice/math.ts`: the practice rules, kept close to a real exchange: 0.05% taker fee each side, slippage that grows with size on thin tokens, hourly funding, liquidation at half the maximum-leverage margin. Tested in `tests/math.test.ts`.
- `lib/practice/book.ts`: positions, stops, take profits, liquidations and funding, the same for you and your agent.
- `lib/agent/read.ts`: what the market looked like at each trade.
- `lib/agent/learn.ts`: best moves, mistakes, the strategy and the note on every trade. Plain arithmetic on your own trades, so every line can be traced back to them. Tested in `tests/learn.test.ts`.
- `lib/agent/trader.ts` and `engine/main.ts`: the engine marks every open position every few seconds and lets each running agent look for its next trade every minute.
- Sign in with a Solana wallet: one signed message, no transaction.

## Run it

```bash
npm install
npm run dev      # the app on http://localhost:3100
npm run engine   # stops, take profits, liquidations, funding and the agents
npm test
```

`.env.local` needs `SESSION_SECRET` (32+ random characters).

The design system and the chart's drawing code (levels, trendlines, money flow) come from an earlier ParallaxPay build. Everything else here was written for the Solana Perps hackathon.

MIT licensed.
