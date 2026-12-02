# Nacvik

Trade perps on Solana with an AI agent that learns your strategy. Live at **[parallaxpay.xyz](https://parallaxpay.xyz)**.

Most people who try perps lose money, and most people never try because of it. Nacvik is the way in, pointed at real money from the first screen:

1. **Practise free, on live prices.** Write a trade as one sentence ("Long SOL with $100 at 5×, stop loss 2%"). Tap any word to change it and the chart shows what it means: the liquidation line walks toward the price as leverage rises; a stop paints what you'd lose. $1,000 practice USDC, no wallet needed.
2. **Your agent learns your strategy.** Every trade is recorded with the market read at that moment, the reason you gave and what you changed before opening (the leverage you backed off from, the warnings you kept). Your agent turns that into your strategy in plain rules, each with the trades and dollars behind it, and trades it beside you.
3. **Five clean trades, then real money.** Clean means the habits that keep a real account alive: a stop set before you open, 5% or less of the balance at risk at that stop, 5× or less, no widened stop, no chasing, no bigger trade straight after a loss. Profit doesn't count. Every trade says before you open it whether it counts.
4. **Real money, small, on Solana.** Your USDC with small limits to start: a stop on every order and a daily loss stop. You trade it yourself, or let your agent trade it through delegated trading rights; withdrawals always need your wallet, and one signature takes the agent's key back. *In progress: the Phoenix mainnet test is on 3 Dec ([docs/phoenix-test.md](docs/phoenix-test.md)); Pacifica is built as the fallback.*

## How CoinGecko API is used

The CoinGecko Pro API gives your agent its market context and a second price before a real order goes out (`lib/coingecko.ts`; the key stays on the server).

## How Solana is used

- **Sign in with Solana**: your wallet signs one message (no transaction); anything practised as a guest comes with you.
- **Practice on Solana markets**: perps prices from Pacifica and any Solana token through Jupiter.
- **Real money on Solana**: on Phoenix, Solana's onchain perps order book, your wallet registers and deposits, and `DelegateTrader` gives your agent's key trading rights on your account (it can place and close orders and set stops; it cannot withdraw or send collateral to anyone else). Stops are held on Phoenix. The checked plan and evidence: [docs/phoenix-test.md](docs/phoenix-test.md). Pacifica live trading (agent API keys, deposits from your wallet) is in `lib/live`.

## How it's built

- Next.js 15, React 19, Tailwind 4, framer-motion; SQLite (better-sqlite3, WAL) shared by the web app and the engine.
- `engine/main.ts`: marks every open practice position every few seconds (stops, take profits, liquidations, funding) and runs the agents every minute.
- `lib/agent/learn.ts`: best moves, mistakes and the strategy from your own trades; `lib/path.ts`: the road to real money; `lib/graduation/rules.ts`: what makes a trade clean.
- `lib/phoenix`: the Phoenix lab for delegated trading, every transaction simulated before a wallet sees it.

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev                  # the app on http://localhost:3100
npm run engine               # positions and agents
npm test
```

The repository started on 30 November with the practice book, the market data clients, wallet sign-in and the first version of the agent's learner, some of it carried over from an earlier ParallaxPay build (the unused chart drawing code in `lib/chart` is from it).

MIT licensed.
