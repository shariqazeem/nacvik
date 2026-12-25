# The kit and the frame

For everyone who builds a screen. See every piece in its states at `/lab/kit` (`?view=pieces`, `stage`, `words`, `order`), day and night.

```tsx
import { Page, Side, Who, Do, Main, Btn } from '@/components/ui/kit'
```

No colours or sizes of your own: classes and tokens are in `app/nacvik.css`, all under `.nv`. Something missing? Ask, and it goes in there once.

## A page

```tsx
<Page>                                  {/* the stage shows through; exactly one screen */}
  <Say><h1/><p className="promise"/></Say>   {/* big words, bottom left */}
  <Side>
    <Who><h1/><p className="lead"/><Doors/></Who>      {/* top of the column */}
    <Do><p className="real"/><Main><Btn/></Main></Do>  {/* bottom of it; Main is always last */}
  </Side>
</Page>

<Page flow>                             {/* words, longer than the screen if they need to be */}
  <Col/>                                {/* left, scrolls */}
  <Side/>                               {/* stays; on a phone its button sticks to the bottom */}
</Page>
```

- CSS decides phone (under 760 px) or laptop. Don't measure, don't branch in a script. `.wide` is only for a laptop, `.tall` only for a phone, `.sr` only for a screen reader.
- The main button is in the same place on every page. It never fades or moves in, so don't animate it.
- The first page of a visit stands still. After that a new page's words rise in by themselves; `<Page still>` turns it off. From page to page the old words go first (`components/app/Leaving.tsx`), and the main button stays where it is.
- Real laptop windows are 650 to 790 px high, not 900. Look at 1440×780 and 1366×650 too. The column has about 480 px at the lowest.
- Bare words don't catch the pointer, so a drag beside them reaches the stage. Give an element that should catch it `className="scroll"` or make it a control.
- In the column: `lead`, `sub` (grey), `real` (one line about real money), `terms` (a list of limits), `aside` (centred over the button; `aside left`), `fine`. Colour: `up`, `down`, `grey`. Numbers: `num`.
- Over a picture of the page's own: `over` (one large number and its line), `under-it` (rows below it), `foot ends` (small links along the bottom). `Room` (`components/app/Room.tsx`) is a box exactly over the stage's room, for what a hand moves in it.

## Pieces

| | |
| --- | --- |
| `Btn` | The main button. `soft` quieter, `short` 44 px, `under` a second line ("loses $5.17 at your stop"), `href` makes it a link. Give `onPress` a promise and it waits: `doing` is what it says meanwhile. **`once` on anything that moves money.** Two stages that share a button share its waiting too: when the next one has to answer at once, don't hand it the promise. |
| `Twice` | Asks once more. `sure` is what the second press does, in full: "Close now, about −$0.65". Escape, a press elsewhere or 6 s puts it back. |
| `Hold` | `onHeld` after 1.5 s; `onHolding(k)` 0 to 1 each frame, for the ring. Enter held works. `sure` is what a screen reader's second press does. |
| `X`, `TextLink` | The round cross with its `label`; underlined words, a link or a press. |
| `Doors`, `Door` | Ways on. At the top of the column the first two lead and the rest are quiet; on a phone all stand on one line, so give long ones `short`. |
| `Rows`, `Row` | A list line: `right` at its other end, and `href`, or `onPress`, or children that open in place (`open`, `onOpen` to keep one open). With none of them it's a fact. `on` when what it opens stands in the column. `<Rows className="picks">`: a list where one is open and the rest wait. |
| `IfRoom` | At the end of a row, and beside the small ring on a phone's Account: `more` is left out where it doesn't fit, `<IfRoom more=", yesterday">$61.20 out</IfRoom>`. Give it a no-break space where it begins with a word. |
| `Fold` | Something that comes later: it opens smoothly, and what's around it makes room. |
| `Slide` | A value on a line. `min`, `max`, `step`, or `stops` for money. `was` marks the old value. `say` is the value read aloud. |
| `Switch`, `Tick` | On or off: it moves at once, and back if `onFlip`'s promise fails. Something you agree to, in full. |
| `Ways` | One of a few words. `as="ways"` underlined, `"frames"` 15m to 1D, `"kinds"` the kinds of market. |
| `Roll` | A number that rolls to its new value: `<Roll>{usd(x)}</Roll>`. Nothing beside it moves. |
| `Money`, `Whose` | `<Money n={x} />` signed and coloured. It doesn't roll: a price moves it all the time. `<Whose real amount={x} />` "Real USDC, $212.40", beside every button that spends some. `cash(n)` leaves out empty cents. |
| `Amount` | Money you type, large, or inside a title: `Add <Amount/>`. `asTyped(25)` is how an amount stands in it. |
| `Wrong` | Why it didn't go through, over the button that asked. It makes its own room, and a screen reader says it. Always there, empty until it's needed. |
| `Whole` | Sentences that break between them, not inside. |
| `Tag`, `Its`, `You`, `Tip` | Example; the agent's ring and your dot in a line of words; what's under your finger. |
| `Go`, `useTo` | Links. They keep `?demo=` and `?preview=`; `to('/agent')` does it for `router.push`. |
| `tell`, `useOnce` | A message under the bar, for what isn't about the thing on screen (what a button did is said beside it); one thing at a time for your own controls. |

A promise that fails says its own words by itself (`tell`). Catch it yourself when they belong beside the button.

## The frame, `components/app`

- `Frame` holds `HxProvider`, the bar, the phone's menu, the messages, the column, and `stage`: `<Frame stage={<Stage />}>`. It's mounted once and stays from page to page.
- The stage draws in `.stage`, which is exactly one screen (`fixed` on a laptop, scrolling with the page on a phone). **Measure that box, never the window**: a phone's bars and keyboard change the window.
- The bar already says `Example` on every `?demo=` page, your balance, and any open trade or question that isn't on the page you're on (`held.ts`). Don't repeat them.
- **A link to a market** needs `usePick()` (`held.ts`) as its `onClick`: the store reads `?m=` only when the app opens. `toMarket(id)` is its address.
- **A trade set up somewhere else**: `carry(...)` before you go to Trade, `carried(market)` there, once (`lib/client/carry.ts`). It opens nothing.

## The column

One thing to do, over any page: connect, add USDC, take it out, the key, limits, fees. Ask for it as ever (`v.connect()`, `v.open('deposit')`); what only Account has is `useColumn().show('moves')`. The page keeps its place, and its words come back.

- `useColumn().at` says what stands there. While something does, the page's own `Side` steps aside and the stage gives the ring its small place.
- `Step` (`components/app/Step.tsx`) is what each of them is made of: `title`, what it takes, `wrong` (null until something is) and `main`, one button with a cross beside it. A step with stages gives back a `Step` for each from one component, so the button stays where it is and keeps the focus. It gets taller when its words need it and never shorter, so its title stays where it is. Only when those stages have a `part` each (the form, then what became of it) does a shorter one settle down onto its button on a phone, and the picture behind it is seen again.
- Back, Escape and the cross leave it. What's half typed is still there when you come back; money on its way goes on.

## Money, `components/screens/money`

- `useHave()` is what's in your account and how sure that is. **Never show `v.real.account` as $0.00 while nobody has said**; `whyOld(have)` is the sentence for it.
- `useLift()` is the amount being typed or sent right now, for a picture that moves with it. `useWinding(ring)` gives back your ring with only the trades that have been counted so far, while they're read for the first time.
