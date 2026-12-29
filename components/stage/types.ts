import type { Candle } from '@/lib/markets/types'
import type { Handle, ChartEvent, ChartIn, Look, Mark, OnChart, Part, Phase, Said, Size } from './chart'
import type { Pen } from './chart/paint'
import type { Climb, ClimbIn } from './climb'
import type { Place, Room } from './places'
import type { By, Id, LoopIn, RingIn } from './ring/ring'
import type { Points } from './ring/wind'

export type { By, Climb, ClimbIn, Id, LoopIn, Look, Pen, Place, Points, RingIn, Room, Said, Size }

/**
 * What a page wants to see behind its words. It says what's there and where, and the stage takes everything there from
 * where it is: one chart, one dot and one ring behind every page.
 *
 * The chart's own fields (components/stage/chart/types.ts) pass through as they are.
 */
export type Scene = Omit<ChartIn, 'market' | 'tf' | 'candles' | 'price'> & {
  place: Place

  // ---- the chart ----
  /** Whose candles these are. Without one, the page has no chart. */
  market?: { id: string; symbol: string } | null
  tf?: Size
  /** Leave them out, and the stage brings the live ones, and older ones as you go back. */
  candles?: ChartIn['candles']
  /** Leave it out for the live price. */
  price?: number | null
  /**
   * A page's own clock, for a day that runs or winds back: asked before every frame, with the time a frame has. The moment,
   * the price and the candles it stands at, and null while nothing moves. `at`, `price` and `candles` are still right on
   * every render, so nothing jumps when it stops.
   */
  run?: (now: number) => Moment | null
  /** All of it, from this moment to now, in the finest candles that still look like candles. For a laptop: a phone has no room for it. */
  since?: number | null
  /** The candles stop where the trade did: there's no live price at their end. */
  over?: boolean
  /** There's nothing to draw yet, and why. */
  empty?: string | null
  /** How dark the candles are where they're a picture, when it isn't the place's own. */
  tone?: number
  /** What a handle says (components/stage/chart/Handles.tsx). */
  say?: (h: Handle) => Said
  /** Everything the chart tells, but its own housekeeping. */
  on?: (e: ChartEvent) => void
  /** Only what a hand does to a trade's line. */
  onLine?: (phase: Phase, part: Part, price: number) => void
  /** Delete was pressed on a mark. */
  onRemove?: (m: Mark) => void

  // ---- the ring ----
  ring?: RingIn | null
  /** Only these keep their colour, in the ring and on the climb. */
  lit?: ((id: Id, by: By) => boolean) | null
  /** Where the ring's loose end is. Without it the place decides: with the dot on the home, at the end of its climb on Agent, at its own open trade on Trade. */
  tie?: 'dot' | 'climb' | { trade: OnChart; id?: Id } | null
  /** The home's story: your trades wind into the ring one after another, then its practice. Told once a visit, or `again` each time its ring comes. */
  story?: boolean | 'again'
  /** This is a step's own picture: it has the whole stage, though there's a step in the column. */
  alone?: boolean
  /** Where a tap on the ring goes, and what a screen reader says it is. */
  to?: Way | null
  /** What a loop or a step is, for whoever points at it, and where a click on it goes. */
  tell?: (id: Id, by: By) => { words: string; href?: string } | null

  // ---- the dot ----
  /** You're in the ring: your agent trades for you. */
  inside?: boolean
  /** Where a tap on the dot goes. */
  you?: Way | null

  // ---- the page's own ----
  climb?: ClimbIn | null
  thing?: Thing | null
}

/**
 * Where a page's own clock stands. `said`: the price as the page's words have it, which hear it less often than it's
 * drawn. `prices`: what to show, when it runs too fast for the chart to follow by itself.
 */
export type Moment = { at: number; price: number; said?: number | null; candles: Candle[] | null; prices?: [number, number] | null }

/** A place to go to, and what a screen reader says it is. */
export type Way = { href: string; words: string }

/** What a page draws beside the ring: your trades end to end, your balance, a market's last days. */
export type Thing = {
  /** Another key: the last one leaves while this one is drawn. The same one only changes. */
  key: string
  /** How long it takes to be drawn, in seconds. */
  s?: number
  /** One frame of it. `a`: how much of it is there. `k`: how much of it is drawn. True while something in it still moves. */
  paint: (p: Pen, o: { room: Room; a: number; k: number; dt: number; now: number }) => boolean
  /** Asked right after it's painted: how high the ring stands beside it, where the dot stands on it, and its last two points, from where it runs on into the ring. */
  height?: () => number | null
  dot?: () => { x: number; y: number } | null
  tail?: () => Points | null
}

/** Where things are on the frame just painted, in pixels of the stage. */
export type At = {
  W: number
  H: number
  phone: boolean
  /** The page's margin, the column's width and left edge, the bottom margin, and the top of the main button. */
  E: number
  C: number
  colX: number
  foot: number
  act: number
  /** The dot, its radius, and how much of it is there. `price`: how high the live price is, wherever the dot is. */
  dot: { x: number; y: number; r: number; a: number; price: number }
  /** The chart: where its lines end on the right, how high and how low its prices go, and the row its times are on. */
  chart: { xe: number; y0: number; y1: number; times: number }
  ring: { x: number; y: number; R: number; out: number; a: number }
  climb: Climb | null
  room: Room
  place: Place | null
  /** The home's story is being told. */
  running: boolean
  /** Meanwhile, how many trades have wound into the ring: yours, and its own. Null when there's no story on. */
  told: [yours: number, its: number] | null
  /** You're on your way up the climb, or down it. */
  going: boolean
  /** For any price and any moment on the chart. */
  x: (ms: number) => number
  y: (price: number) => number
}
