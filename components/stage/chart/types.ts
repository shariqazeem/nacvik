import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import type { MarkKind, MarkMove } from '@/lib/client/marks'
import type { Study } from './kinds'

/**
 * The chart, seen from outside. It knows nothing of the ring or of the pages: it gets a canvas, a place, candles and
 * what to draw on them, and gives back prices, times and drags. Whoever owns the canvas (the stage) says when to paint.
 *
 * Moments are in milliseconds everywhere, except inside a mark, which keeps the seconds it's saved with.
 */

/** How long a candle is. Eight hours is two of the exchange's: only a long look back asks for it. */
export type Size = Frame | '8h'
export const SIZE_MS: Record<Size, number> = { ...FRAME_MS, '8h': 2 * FRAME_MS['4h'] }

/** CSS pixels, counted from the top left of the canvas. */
export type Box = { x: number; y: number; w: number; h: number }

/** What it's painted with. `colour`: red and green candles in place of hollow and solid ones. */
export type Look = { paper: string; ink: string; grey: string; faint: string; line: string; agent: string; up: string; down: string; colour: boolean; font: string }

/** What a touch on the chart draws, or measures: that isn't kept. */
export type Tool = MarkKind | 'measure'

export type Side = 'long' | 'short'
/** The three lines of a trade. */
export type Part = 'stop' | 'target' | 'entry'

export type OnChart = {
  kind: 'draft' | 'order' | 'open' | 'past'
  by: 'you' | 'agent'
  side: Side
  /** A draft's follows the live price. */
  entry: number
  stop: number | null
  target: number | null
  liq?: number | null
  openedAt?: number
  closedAt?: number
  exit?: number
  /** A trade that's over: its way is drawn as far as this moment, and the candles after it are dimmed. */
  upto?: number
  /** Which trade this is. The same one glides to its new lines, another one draws them afresh. */
  id?: string
  /** Your agent's, with your money in it: the ring with the dot inside. */
  real?: boolean
  /** The lines a hand can move. None unless they're named. */
  moves?: Part[]
  /** Lines the exchange isn't sure of yet: dotted until it is. If it refuses, give the old price again and the line goes back. */
  moving?: Part[]
  /** How far they can go, as prices. Without it, a stop and a target keep to their own side of the price. */
  bounds?: Partial<Record<Part, [number, number]>>
  /** The market's smallest step. A line in your hand is always on one, so the number beside it is the one that goes. */
  tick?: number
  /** Its way in finer steps than the candles have, if you have them: moments and prices. */
  path?: [number, number][]
  /**
   * What it made, in dollars, for one of many over past prices (`others`). Those come one after another, in the order
   * you give them, once the chart stands still. The best and the worst of them say it.
   */
  made?: number
  /** One of those that came in earlier, in another picture: when all of them did, they're simply there. */
  came?: boolean
  /**
   * What it would have done with the lines where they are now, drawn in grey beside what it did. `entry` and `openedAt`
   * when it would have begun somewhere else: then the grey way starts there, and so does its entry's line and handle.
   */
  alt?: { entry?: number; openedAt?: number; exit: number; closedAt: number } | null
}

/** A price the market turned at, and when. `half`: half its width as a share of the price, when it's a zone. */
export type Level = { price: number; at: number[]; role?: 'support' | 'resistance'; touches?: number; half?: number; /** What it is, when it's no place price turned at: "Its 24-hour high". */ name?: string }

/**
 * What you drew, as it's saved (lib/client/marks.ts). `pending`: not saved yet, so it's drawn dotted. `fixed`: the page
 * drew it to point something out, so there's nothing to take hold of or to choose.
 */
export type Mark = { id: number | string; kind: MarkKind; price: number; price2?: number | null; t1?: number | null; t2?: number | null; text?: string | null; pending?: boolean; fixed?: boolean; /** An alert stands on it: at this price, or anywhere along a line. */ bell?: number | true }
/** The parts of a mark you can hold: a level, a zone's low or high edge, the first or second point of a line or a Fib, a note. */
export type MarkPart = 'p' | 'lo' | 'hi' | 'a' | 'b' | 'n'

/** A band of prices behind the candles, for a lesson: a normal day, what a stop risks, where a long makes money. */
export type Band = { from: number; to: number; tone: 'ink' | 'up' | 'down' | 'agent'; words?: string }

export type ChartIn = {
  /** Whose candles these are. Another market clears the chart at once: no price ever stands under another one's candles. */
  market: string
  /** One-minute candles are only for a trade that's over: the page brings them itself. */
  tf: Size
  /** Oldest first. None yet for another candle size: the old ones stay up until they come. */
  candles: Candle[] | null
  /** The newest price. It moves the newest candle, and starts the next one when it's time. */
  price: number | null
  /** The same as the page says it, where it's told less often than it's drawn. Beside the dot there's never another number than on the page. */
  said?: number | null
  /** The moment the chart stands at, when that isn't now. The candles are already cut there. The chart slides with it exactly. */
  at?: number | null
  /** Look at this stretch of time. */
  window?: [number, number] | null
  /** Show just these prices, when the page knows better than what's in view: the home's story knows what comes. */
  prices?: [lo: number, hi: number] | null
  trade?: OnChart | null
  others?: OnChart[]
  levels?: Level[]
  marks?: Mark[]
  /** The mark whose handles are out: the one you tapped. */
  chosen?: number | string | null
  bands?: Band[]
  /** You're marking: what a touch on the chart draws. */
  tool?: Tool | null
  /** How close two prices are to count as one level, as a share. Also how wide a tapped zone starts. */
  tol?: number
  /** The dot can be pulled. */
  pull?: boolean
  /** What a stop pulled to this price makes: the stop as it would be kept, and where the target goes. Without it, the target is twice as far as the stop, the other way. */
  aim?: (side: Side, stop: number, price: number) => { stop: number; target: number | null }
  /** A line in your hand sticks to what's near: the price it takes in place of this one. The same price when there's nothing. */
  catch?: (part: Part, price: number) => number
  /** What to say where the candles end, while older ones load. */
  older?: string | null
  /** Your indicators: on the price, and in strips under it. The same list as before changes nothing. */
  studies?: Study[]
  /** The market's 15-minute candles, for what's worked out from a day of them on any size of candle. */
  quarters?: Candle[] | null
  /** A price it has room for as it has for a trade's lines, while there's a trade: something else is drawn up to there. */
  reach?: number | null
  /** A trade's lines have a second row of words on them. */
  rows?: boolean
}

/** How the chart stands in its box. What's left out stays as it was. */
export type How = {
  /** Exactly here, now. While the stage moves it calls this every frame. */
  instant?: boolean
  /** 0: the working chart. 1: grey candles without a scale, for the home. */
  quiet?: number
  /** How dark the candles are, 0 to 1. Left out, a working chart's are all there and a quiet one's are pale. */
  tone?: number
  /** Pixels kept free between the live price and the right edge of the box. */
  room?: number
  /** Pixels a candle, when a page asks for it. null: the chart's own. */
  step?: number | null
  /** The radius of the dot at the live price: the newest candle stops just before it. 0 when a page has no dot. */
  dot?: number
  /** Where the words on the page start, so the ones on the chart start there too. */
  edge?: number
  /** Down to here the page's own words stand over it: the names of your indicators begin under them, or step aside on a very low chart. */
  below?: number | null
}

/** A finger, a pen or the mouse. `on`: the handle it's on, when it isn't the canvas itself. `lost`: the browser took it away. `shift`: a mouse with that key down measures. */
export type Press = { id: number; x: number; y: number; kind: 'mouse' | 'touch' | 'pen'; t: number; on?: string; lost?: boolean; shift?: boolean }
/** The wheel or two fingers on a trackpad. `pinch`: they're pinching. */
export type Turn = { x: number; y: number; dx: number; dy: number; pinch?: boolean; t: number }

/** A place under a finger: its price, its candle's moment, and the end of that candle's wick when it's within 10 px. */
export type Spot = { price: number; t: number; wick: number | null }

export type Hit =
  | { on: 'dot' }
  | { on: 'line'; part: Part }
  | { on: 'mark'; id: number | string; part: MarkPart | null }
  | { on: 'level'; i: number }
  | { on: 'study'; id: string }
  | { on: 'prices' }
  | { on: 'times' }
  | { on: 'candle'; i: number; candle: Candle }

/** `start` once it really moves, `move` for every step, `end` when you let go, `cancel` when it was taken back. */
export type Phase = 'start' | 'move' | 'end' | 'cancel'

export type ChartEvent =
  /** Something changed: paint the chart again. */
  | { what: 'wake' }
  /** The dot is pulled: down is long, up is short, and it's the stop. `side` is null this close to the price. By keyboard there's no `stop`: you choose. */
  | { what: 'pull'; phase: Phase; side: Side | null; stop: number | null; target: number | null }
  /** One of the trade's lines moves. With the price an order waits for, its stop and its target went along to here. */
  | { what: 'line'; phase: Phase; part: Part; price: number; stop?: number | null; target?: number | null }
  /** One of its lines was tapped and not moved: by a finger, a mouse, or Enter. */
  | { what: 'tap'; part: Part }
  /** A mark of yours moves: `to` is what changed, as it's saved. */
  | { what: 'mark'; phase: Phase; id: number | string; part: MarkPart; to: MarkMove }
  /** You tapped a mark, or away from it (null). */
  | { what: 'choose'; id: number | string | null }
  /** You tapped an indicator's name. */
  | { what: 'study'; id: string }
  /** What you're drawing. `move`: so far (a line may still miss its second point). `end`: it's whole. */
  | { what: 'draw'; phase: Phase; mark: Omit<Mark, 'id' | 'text' | 'pending'> }
  /** The candle under the crosshair, and the level it's on. null when nobody's reading. */
  | { what: 'read'; candle: Candle | null; level: Level | null }
  /** Candles it needs: you went back far enough. Asked once for each stretch. */
  | { what: 'older'; from: number; to: number }
  /** So many of the trades over past prices are drawn by now. */
  | { what: 'drawn'; n: number }
  /** Whether the newest candle is in its place, for a way back when it isn't. */
  | { what: 'now'; here: boolean }

/** Something to hold, for a real slider in the page: where it stands, its price, and how far it goes. */
export type Handle = {
  /** `dot`, `stop`, `target`, `entry`, or `mark:<id>:<part>`. */
  key: string
  x: number
  y: number
  /** How much of it is there, 0 to 1. A mark nobody chose is at 0: the keyboard can still reach it. */
  a: number
  /** The price it's painted at. `aim`: the one it's on its way to, or the same. */
  price: number
  aim: number
  from: number
  to: number
  /** Its words go under its line, not over it. `turning`: they're on their way to its other side, and out of sight. */
  below: boolean
  turning?: boolean
  held: boolean
  /** Only its words: it's under the finger itself, or under the words over the finger. */
  bare: boolean
  /** A finger is on it: its words stand above it and clear of the line. */
  covered: boolean
  /** Pixels from it to the chart's numbers. Words that need more than that begin further left. */
  room: number
  /** How far off the next line is that its words could lie on. Without it there's none on that side. */
  gap?: number
  /** On its way out, with its last words: nobody can take hold of it any more. */
  gone?: boolean
  /** A line's trade as it is right now, also while a pull is still making it: what the words count from. */
  trade?: OnChart
  mark?: Mark
}

export type Chart = {
  /** Call it on every render: only what changed moves. */
  set(next: ChartIn): void
  look(l: Look): void
  place(box: Box, how?: How): void
  /** Before every frame: how much of it the page shows, and whether it stays. Nobody takes hold of a chart that's on its way out, and its handles fade with it. */
  seen(a: number, stays: boolean): void
  /** Paints one frame. True while something still moves. The canvas is cleared by whoever owns it. */
  paint(g: CanvasRenderingContext2D, now: number): boolean

  /** Where the dot belongs: at the live price, under the finger while it's pulled, or on its way back. `a`: how much of it is there (none when you've gone back in time). The stage draws it. */
  dot(): { x: number; y: number; a: number }
  /**
   * What the page draws over the chart, as it was on its last frame: each a row of numbers with a point's x and y in every
   * four. A round price that a wire runs through steps aside.
   */
  over(wires: readonly ArrayLike<number>[]): void
  /** A trade's way on the frame just painted, from where it went in to where it came out, or to the price now. */
  way(t: OnChart): [number, number][]
  /** True for the frame just painted, for any price and any moment, in the box or out of it. */
  y(price: number): number
  /** How high a price will stand once the chart has settled. */
  rest(price: number): number
  /** The same at the end of all these candles, which the chart may not have yet. */
  restAt(price: number, cs?: Candle[]): number
  /** Where its lines end on the right, how high and how low its prices go, and the row its times are on. On the frame just painted. */
  ends(): { xe: number; y0: number; y1: number; times: number }
  x(ms: number): number
  price(y: number): number
  time(x: number): number

  hit(x: number, y: number, kind?: Press['kind']): Hit | null
  /** True when it's the chart's: hold on to the pointer. */
  down(e: Press): boolean
  /** Also without a press: a mouse that passes over reads the candles out. */
  move(e: Press): void
  up(e: Press): void
  /** The mouse left. */
  leave(): void
  /** True when it was used, so the page doesn't scroll as well. */
  wheel(e: Turn): boolean
  /** Arrows, plus and minus, Home, Escape. True when it was used. */
  key(e: Pick<KeyboardEvent, 'key' | 'shiftKey'>): boolean
  /** It holds a finger the page mustn't scroll with. */
  readonly holding: boolean
  /** What a finger on the canvas may still do to the page (CSS `touch-action`): scroll it, or nothing while you draw. */
  readonly touch: 'pan-y' | 'none'

  handles(): Handle[]
  /** Moves a handle by keyboard: up or down a tenth of a percent, or a candle to the side. `far`: ten times that. `tap`: Enter was pressed on it. */
  push(key: string, by: { up?: number; side?: number; far?: boolean; end?: boolean; tap?: boolean }): void

  /** Back to now, at its own size. */
  fit(): void
  /** The dot dips and springs back, to show what it does. 0: no more of it, and it goes back to its price. */
  nudge(times?: number): void

  on(fn: (e: ChartEvent) => void): () => void
}
