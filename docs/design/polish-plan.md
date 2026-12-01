# Nacvik: the polish plan

Written 1 December 2026. Every screen in scope is built and checked against this. The decision behind it, made by five directions and a blind panel, is in `brand/design/app/EXPERIENCE.md`.

## What was asked

1. "yes implement but i think theres much polish and enhancements needed to be done on design and ux to make it feel a good modern experience"
2. "pink like here feels generic dashboard rather than a wholesome experience"
3. "we need to use natural terms and keywords … web3, crypto, agents, rather than ai slop"
4. "attractive rather than generic and highlighting perps on solana, that will win"
5. "agentic use and adoption and learning in it should be simpler … wholesome and attractive easy not packed"
6. "think of it like already successful million dollar product"

## What stays

- **Practice:** perps on Pacifica's 81 markets and any Solana token, with $1,000 practice USDC and real rules (fees, slippage, funding, liquidation).
- **The agent:** it learns from your closed trades (best moves and mistakes), writes a strategy, trades it beside you on practice money, and goes live on Pacifica with your limits.
- **Sign-in and live trading:**
  - sign in with a Solana wallet;
  - deposit to Pacifica, bind the agent key, set limits, start or pause.
- **The brand:** the name Nacvik, the struck-question mark, paper and ink, magenta only for the agent, and up and down colours only for profit and loss.

## First look (before)

- **Phone, first ten seconds:**
  - A stranger sees a headline and a dark chart full of agent drawings, and understands "trading app".
  - They can only connect a wallet, so most stop there.
- **Desktop:** it's an exchange terminal: chart, order form and tables, the category's template.
- **What felt wrong:**
  - "Generic dashboard".
  - The agent is a panel of lists.
  - No journey from first trade to agent to live.
  - Words a newcomer has to decode.
  - The founder rejected the pink Nacvik mockups.

## The hero and the north star

- **Hero:** the trade as one sentence. Your agent's line sits under the word your own trades disagree with.
- **North star:** "Open Nacvik and you're already holding a trade: 'Long SOL with $100 at 10×.' Tap 20× and the liquidation line walks up the real chart to 2.5% away. Within ten seconds you understand what a perp is and what it can cost you, and you want to try one, with practice money and no wallet."
- **Next-generation ideas:**
  1. Sentences instead of order forms, for the trade, the strategy and the live limits.
  2. An agent that learns *you* and shows it: the ring, then rules priced by your own trades.
  3. The race: same $1,000, same prices, and live only when it beats you.

## Causes

- **Reads as a dashboard:** an exchange layout, notation everywhere and magenta on every line. Fix: sentences, ink candles, and magenta reduced to three agent shapes (`components/agent/AgentMarks.tsx`).
- **Strangers bounce:** practice needed a wallet. Fix: guest sessions, adopted on sign-in (`lib/practice/guest.ts`).
- **The agent felt complicated:** its strategy was eight long sentences. Fix: short rules, each with its own money, made in the one place it's learned (`plainLines` in `lib/agent/learn.ts`).
- **Jargon in the agent's reasons:** "support" and "resistance". Fix: plain words at the source (`lib/agent/trader.ts`), plus a display fallback for old trades (`plain()` in `Trades.tsx`).
- **Wrong teaching numbers in the designs:** fixed. Every liquidation number comes from `liquidationPrice()`.

## Screens

| Screen | Its one job | Hero in 10 s? | Works instead of explains |
| --- | --- | --- | --- |
| First screen `/` | Hand a stranger a trade to play with | The playable sentence on live SOL | The liquidation line moves as they tap |
| Trade `/trade` | Place a practice trade | The sentence and its chart | Chips, the stop band, and "risk $10" on the button |
| Your agent `/agent` | Show what it learned, and start it | Ring, then rules, then race | Money beside every rule |
| Live `/live` | Take it live safely | "It beat you by $X" | Limits as one sentence, three steps |

## Passes

- **P1. The hero is true:** the sentence, the chart overlays, and real liquidation maths. *Done.*
- **P2. The first ten seconds:** the first screen and guest practice. *Done; checked at 375 and 1440.*
- **P3. The core flow:** start, trade, your agent learning, ready, start, the race. *Done; checked in the preview.*
- **P4. Live:** the beat-you moment, the sentence of limits, and the steps. *Built; the real-money test waits for the founder.*
- **P5. States and details:** empty, loading and errors, the phone race labels, contrast. *In progress.*

**Status, 1 Dec:** P1–P4 shipped in d734855. Next:
- the P5 details;
- a "what it noticed" path on the learning screen;
- desktop use of the empty right column under the sentence;
- the README for judges.
