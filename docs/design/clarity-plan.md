# Nacvik: the clarity pass

Written 7 December 2026, 06:50 UTC, after the founder's note at the end of a long night. It is the reference
the chart, the agent page and every place the agent appears are built and checked against.

## What was asked

1. "work on the chart, its a bit hard to identify it, move around and see the structure and all and we cant drag it too or zoom in out"
2. "in agent page, there is more text, we need a differetn way we represent robotics and agentic part, like understandable, people tired and sleepy can understand too like can able to do everything"
3. "should be consistent everywhere"
4. "there should be no confusion in any app, easy to use"
5. "compare all my prompts where i put more focus like in educational part, with perps combined"

## What the founder's prompts asked for most (30 Nov to 7 Dec)

Read again in full, in order. What they asked for, in their words, and whether a tired stranger sees it today:

| They asked for | Their words | Today |
| --- | --- | --- |
| Real money, never a demo | "demo never wins", "real money and mainnet on priority" | Yes: real USDC from $10, try mode only before connecting |
| Practical education for perps | "real practical education too for people who want to learn perps", "no one focuses on educational part" | Partly: the run-back and "You learned" after a close; nothing teaches while you decide |
| A robot getting ready while you trade | "think of it like a robot, that is getting ready while beginners learn and trades both" | On the chart, yes (the machine on its rail); on the agent page it becomes paragraphs |
| See it happen, at a glance | "they can see live happeneing it, that kinda movie experience", "with just an eye feels like hes at control" | The trade screen moves; the agent page is twelve sections to read |
| You and your agent, clearly related | "making things clear like correlation between us and agent ... it makes confusing" | Dots (you) and rings (it) are consistent, but explained in sentences everywhere |
| Simple, not packed | "wholesome and attractive easy not packed or difficult" | The trade screen is close; the agent page is not |
| Exchange quality | "its not like any exchaange app" | The chart is a fixed strip of ink candles: no drag, no zoom, no crosshair |
| Every trade teaches | "every trade people will close with something learned" | Yes: the close card and the run-back |

## What stays

- The machine on the rail, its jobs (read, draw, measure, check, run back), its log and its 13 graduations (5 · 5 · 3).
- Dots are you, rings are your agent, dot-in-ring is the two of you. Magenta only as the agent's mark.
- The step names (Watching, Shadow mode, Supervised, On its own) and their counts; the size it earns; your limits.
- Every agent-page feature: its sentence now, the ask and coaching, the six skills, your trades beside its calls,
  its strategy and rules, today's log, Ask your agent, Make it public, the chart it reads with CoinGecko.
- The theme: white, ink, Archivo, profit green and loss red. No re-skin.

## Causes

- **The chart is hard to read:** candles are ink outlines, so up and down look alike at a glance, and 160 candles
  are fixed to the width. → Green and red candles (the profit and loss tokens, the convention on every exchange),
  500 candles loaded, and a view you can drag, zoom and fit, in `TradeChart.tsx`.
- **The agent page is text:** every section explains itself in sentences, all on one page. → The robot's journey as
  one picture (the same machine as on the chart, big, on its track, at its mark), one sentence, one button; skills
  and limits as tiles; every other section folded to a row that opens on a tap.
- **The agent looks different in each place:** a ladder of rows here, ticks on the rail there, a status line under
  the chart. → One component, the track, at three sizes: the agent page, the trade screen, the desktop log.

## Passes

### P1. A chart you can move
- Green and red candles; the price line and labels unchanged.
- Drag (mouse, or one finger sideways) to go back in time; a vertical swipe still scrolls the page on a phone.
- Pinch, the mouse wheel or a trackpad to zoom around the pointer; sideways on a trackpad moves in time.
- Double-tap or double-click fits back to now. − and + buttons beside the timeframes, and a "Now" button when
  you have moved away from the latest candle.
- Hover (desktop) or press and hold (phone) for a crosshair with the candle's open, high, low, close and time.
- The price scale fits the candles in view. The machine keeps working while you move.
- **Done when:** a recording on a phone and a desktop shows drag, pinch or wheel, the crosshair and Now.

### P2. The robot at a glance
- The agent page opens on its track: the rail, 13 marks, the carriage parked at its mark, the four steps
  named under it with one short line each. One sentence says where it is and what's next. One button.
- What it learned: six tiles with a meter each. Its limits: four tiles. The rest: rows that open on a tap.
- **Done when:** a stranger can say what the agent is doing and what to do next in five seconds, from a screenshot.

### P3. One way everywhere
- The same track, small, under the chart on the trade screen and in the desktop log; the same words in the ask,
  the close card and the README.
- **Done when:** the track, the step names and the counts match on every screen at phone and desktop sizes.

### P4. Learn while you decide (if time allows)
- On the chart while the ticket is open: where this leverage closes you out, measured by the machine, so 3×
  means something before the first trade.

## Status

- **P1 done (7 Dec).** Green and red candles; 500 candles loaded; drag or one finger sideways to move back in
  time; pinch, the wheel or a trackpad to zoom (anchored at the latest candle while you're at now); double-tap
  to fit; − and + beside the chart; "Now" when you've moved away; hover or press and hold for a crosshair with
  open, high, low, close and time. The rail and the machine stay put while the candles move. Checked by hand at
  390×844 and 1440×900: wheel zoom 76 → 35 candles with no page scroll, drag back shows Now, Now returns.
- **P2 done (7 Dec).** The agent page opens on the mode in one big word, one sentence, the track (the chart's
  rail and carriage, parked over the next graduation it needs, the four modes named under their groups) and one
  button that changes with the step: Connect wallet, Make a trade, Watch it work, See its calls, Let it trade on its
  own, Take it back. Then what it says now, the six skills as tiles with a meter each, its limits as four tiles
  ($25 a trade, 3×, a stop on every order, −$10 ends its day), and every other section folded to a row that opens
  in place. Nothing removed: the record, the line trade by trade, the strategy and rules, today's log, Ask, In
  public and the chart it reads are each one tap away.
- **P3 done (7 Dec).** One track everywhere: the agent page, the handover page and the chart's own rail now draw the
  same graduations (dots for your trades, rings for its calls, a dot and a ring for your yeses). The rail's inking
  moment had been drawn white on white (the animation shared a class name with the inverted page); fixed.
- **P4 done (7 Dec).** Open the ticket or change the leverage, and the machine measures where that leverage liquidates
  you: a ruler from the price to the liquidation price, or to the edge with an arrow when it lies past the scale, and
  one line beside your stop ("At 3×, a 30.8% fall to 42.68 liquidates you. Your stop at 60.47 closes it first, at
  −$0.47."). The chart keeps it while you decide and while a trade is open: a dotted red line with an outlined axis
  pill in view, an arrow and its distance at the edge past it. Found on the way: on a phone the ticket covered the
  chart's lower part, so a falling market could hide your price and your stop under the sheet. The price scale now
  fits the part above the sheet. Checked at 390×844 (long 3× and 5×, short 3×) and 1440×900 (ZEC daily at 5×, in view).
