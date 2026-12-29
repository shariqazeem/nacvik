import { clamp } from './chart/scale'
import type { Box } from './chart/types'

/**
 * Where the ring, the dot and the chart stand on each page, in pixels of the stage. Only sums.
 *
 * There's one frame for everything: an edge E, and on a laptop a column on the right, C wide, that ends in the main
 * button (app/nacvik.css has the same numbers). The ring is as wide as that column, so the ring, the words and the
 * button share two edges. On a phone the thing is on top, its words under it, and the ring has two places: large on the
 * home, After and Agent, small in the corner anywhere else.
 */

/**
 * `first`: the home. `after`: a trade has just closed and winds in. `answer`: the last 30 days, all of them.
 * `trade`: the chart as the tool. `open`: the same over the page's big words, as wide as the page. `past`: one trade played back. `setup`: 30 days of a setup's trades, on the chart.
 * `agent`: its practice, climbing to Ready. `share`: the same, for others to see. `rise`: the same over the page's big words, as the home's chart is.
 * `wire`, `account`: a picture of the page's own, beside the ring; in `account` it ends in the dot.
 * `corner`: only the small ring.
 */
export type Place = 'first' | 'after' | 'answer' | 'trade' | 'open' | 'past' | 'setup' | 'agent' | 'share' | 'rise' | 'wire' | 'account' | 'corner'

export type Span = [from: number, to: number]
/** Where a page's own picture goes. */
export type Room = { x: number; w: number; y0: number; y1: number }

/** What the page's words leave free: where those under the thing begin, and what stands over and under a picture. */
export type Free = { top: number | null; over: number | null; under: number | null; /** On a phone the words beside the ring stand over the chart's top: they end here. */ beside: number | null }

export type Page = {
  W: number
  H: number
  phone: boolean
  /** 1 is a slack ring, which reaches further than a tight one. */
  slack: number
  free: Free
  /** The candles stop where the trade did, so there's no live price at their end. */
  over?: boolean
  /** How dark the candles are, when it isn't the place's own. */
  tone?: number
  /** There's one thing to do in the column (components/app/column.tsx): the ring makes room for it. */
  step?: boolean
  /** You're in the ring, and nobody stands over the first dot of the climb. */
  inside?: boolean
}

export type Standing = {
  /** The page's measures: its margin, the column's width and left edge, the bottom margin, and the top of the main button. */
  E: number
  C: number
  colX: number
  foot: number
  act: number
  /**
   * The ring's middle and radius. `ride`: it stands at the height of the live price, no higher and no lower than this.
   * `stay`: as high as its practice has got, between these.
   */
  ring: { x: number; y: number; R: number; ride: Span | null; stay: Span | null }
  /** The chart's box. `now`: where the live price is. `step`: pixels a candle, or null for the chart's own. */
  chart: { on: boolean; box: Box; now: number; quiet: number; tone: number; step: number | null }
  /** Where the dot belongs: at the live price, where its practice starts, where the page's own picture ends, or nowhere. */
  dot: { at: 'price' | 'start' | 'end' | 'none'; r: number }
  room: Room
  /** A phone's words leave no room for its climb: the page goes without it, and the ring stands in its corner. */
  flat: boolean
}

/** A window narrower than this is a phone's, as in app/nacvik.css. Narrower than `SLIM` it's a tablet held upright, or half a screen. */
export const PHONE = 760
export const SLIM = 1000
/** A phone lower than this has its browser's bars in: the words give way to the picture. */
const LOW = 720
/** With less room than this a phone's page has no chart, and no dot either: it would lie on the words. */
const LEAST = 60
/** A climb lower than this says nothing. Once you're in the ring there's no word over its first dot, and it can be lower. */
const FLAT = 44
const FLAT_INSIDE = 36

export function standing(place: Place, page: Page): Standing {
  const { W, H, phone, slack, free } = page
  /** How far a ring reaches, in radii. A ready one has a little slack and a trading one has none: they get the same room, so nothing moves aside as you go in. */
  const full = 1.115 + 0.21 * Math.max(0.13, slack)
  const slim = !phone && W < SLIM
  const low = phone && H < LOW
  const E = phone ? 20 : slim ? 32 : 48
  const C = phone ? W - 40 : Math.round(clamp(W * 0.24, 320, 400))
  const colX = W - E - C
  const foot = H - (phone ? 24 : 40)
  const top = free.top ?? H * 0.62
  const over = free.over ?? (phone ? 164 : 132)
  const under = free.under ?? foot

  // The ring as wide as the column, its name and one line between it and the button's own.
  const R = (phone ? 64 : Math.min(C / 2, H * 0.205)) / full
  const out = R * full
  const big: Standing['ring'] = { x: phone ? W - E - out : colX + out, y: H * 0.4, R, ride: phone ? [80 + out, top - out - 84] : [92 + out, Math.min(H * 0.655, H - 244) - out], stay: null }
  const small: Standing['ring'] = phone
    ? { x: W - E - 24, y: 128, R: 21, ride: null, stay: null }
    : H < 700
      ? { x: colX + 54, y: 146, R: 47, ride: null, stay: null }
      : { x: colX + 66, y: 176, R: 58, ride: null, stay: null }

  /** From the page's left edge to `right`, with the live price at `now`. */
  const box = (y: number, bottom: number, right: number): Box => ({ x: 0, y, w: right, h: Math.max(0, bottom - y) })

  // The chart as the picture, ending in you, and then your agent. On a phone "You" stands clear of the words under the ring,
  // whatever the price: they reach further left than the ring does.
  const last = colX - (slim ? 60 : 84)
  const wide: Standing['chart'] = phone
    ? { on: true, box: box(132, top - 36, W - E), now: big.x - out - 46, quiet: 1, tone: 0.5, step: 5.6 }
    : { on: true, box: box(164, Math.min(H * 0.625, (free.top ?? H) - 34), colX + 40), now: last, quiet: 1, tone: 0.5, step: last / 101 }

  // The chart as the tool: prices, times, and room for what comes next.
  const edge = phone ? W - E : colX - 40
  const tool: Standing['chart'] = { on: true, box: phone ? box(176, top - 46, edge) : box(164, H - 158, edge), now: edge - (phone ? 150 : slim ? 156 : 200), quiet: 0, tone: 1, step: null }

  // Its practice, climbing to Ready, and the ring at its end.
  const half = phone ? 44 : Math.min(clamp(H * 0.116, 84, 112), W * 0.078)
  const rim = half * full
  const gap = phone ? 14 : slim ? 16 : 26
  // (On a phone, under what the page says of the setup it has, and the ring at the top of it clear of that.)
  const climb: Room = phone
    ? { x: E, w: W - E * 2 - rim * 2 - gap, y0: place === 'agent' ? (low ? 160 : 174) : low ? 112 : 142, y1: top - (low ? 68 : 88) }
    : { x: E, w: colX - (slim ? 36 : 56) - rim * 2 - gap - E, y0: H * 0.262, y1: H * 0.79 }
  const end: Standing['ring'] = {
    x: climb.x + climb.w + gap + rim,
    y: climb.y1,
    R: half,
    ride: null,
    stay: [(phone ? 70 : 92) + rim, phone ? top - 40 - rim : foot - 50 - half * (1.115 + 0.244 * slack)],
  }

  // A picture of the page's own. Behind a step on a low phone there's less of it, and none of it lies under the step.
  const room: Room = phone ? { x: E, w: W - E * 2 - 12, y0: over + 36, y1: low && page.step ? Math.max(over + 74, top - 26) : Math.max(over + 100, top - 44) } : { x: E, w: climb.w, y0: over + 52, y1: under - 86 }

  const frame = { E, C, colX, foot, act: foot - 56 }
  const none: Standing['dot'] = { at: 'none', r: 0 }
  const live: Standing['dot'] = { at: 'price', r: phone ? 9 : place === 'first' || place === 'after' || place === 'answer' ? 11 : 10 }
  const blank: Standing['chart'] = { ...wide, on: false }
  const at = (ring: Standing['ring'], chart: Standing['chart'], dot: Standing['dot'], where: Room = room): Standing => {
    const bare = phone && chart.on && chart.box.h < LEAST
    return {
      ...frame,
      ring: page.step && ring.R > small.R ? small : ring,
      chart: { ...chart, on: chart.on && !bare, tone: page.tone ?? chart.tone },
      dot: bare ? none : dot,
      room: where,
      flat: false,
    }
  }
  const flat = phone && climb.y1 - climb.y0 < (page.inside ? FLAT_INSIDE : FLAT) ? { ...at(small, blank, none), flat: true } : null

  switch (place) {
    case 'first':
      return at(big, wide, live)
    case 'after': {
      const under = Math.max(92 + out, foot - 372 - out)
      const chart = { ...wide, tone: 0.3, ...(page.over && { box: { ...wide.box, w: wide.now } }) }
      return at(phone ? big : { ...big, ride: [92 + out, under] }, chart, page.over ? none : live)
    }
    case 'answer':
      // On a phone, and in a short window, the ring makes room for all 30 days.
      return phone
        ? at({ ...small, y: 102 }, { ...wide, now: W - E - 16, tone: 0.22, step: (W - E - 46) / 181 }, live) // higher: at the top of its 30 days your dot is just under it
        : at(H < 700 ? small : { ...big, y: 92 + out, ride: null }, { ...wide, tone: 0.22, step: (last - (slim ? 30 : 60)) / 181 }, live)
    case 'trade':
      // On a phone its question can be longer than what usually stands beside the ring: the chart begins under it.
      return at(small, phone && free.over != null ? { ...tool, box: box(Math.max(176, over - 6), top - 46, edge) } : tool, live)
    case 'open':
      return phone
        ? at(small, { ...tool, box: box(132, top - 46, edge), now: edge - 112 }, live)
        : at(small, { ...tool, box: box(164, Math.min(H * 0.625, (free.top ?? H) - 34) - 28, W - E), now: W - E - (slim ? 156 : 220) }, live)
    case 'past':
      return at(small, tool, none)
    case 'setup':
      // All 30 days of them fit, in 4-hour candles. On a laptop they begin under what the page says of them, and the live price stands clear of the prices beside it: nearer, the chart fades it.
      return phone
        ? at(small, { ...tool, box: box(176, top - 46, edge), now: edge - 14, quiet: 1, step: (edge - 44) / 181 }, live)
        : at(small, { ...tool, box: box(Math.max(164, over - 2), H - 158, edge), now: edge - 118, step: (edge - 118 - E / 2) / 181 }, live)
    case 'agent':
      return flat ?? at(end, blank, { at: 'start', r: phone ? 8 : 11 }, climb)
    case 'share': {
      const own = { ...room, y0: room.y0 + 20 }
      // On a tall phone its line comes up to the small ring from under it. On others they stand side by side, as on the agent's own page.
      if (phone && H >= 760 && top - 44 - own.y0 >= LEAST) return at(small, blank, { at: 'start', r: 8 }, own)
      return flat ?? at(end, blank, { at: 'start', r: phone ? 8 : 11 }, climb)
    }
    case 'rise':
      // The ring stands where the home's does, and as high as its practice has got.
      return phone
        ? (flat ?? at(end, blank, { at: 'start', r: 8 }, climb))
        : at({ ...big, ride: null, stay: big.ride }, blank, { at: 'start', r: 11 }, { x: E, w: last - E, y0: 188, y1: Math.min(H * 0.625, (free.top ?? H) - 34) - 34 })
    case 'wire':
      return at(phone ? small : end, blank, none)
    case 'account':
      return at(small, blank, { at: 'end', r: phone ? 9 : 11 }, { ...room, w: (phone ? W - E : edge) - E - (phone ? 14 : 24), y1: phone ? room.y1 : under - 64 })
    case 'corner':
      return at(small, blank, none)
  }
}
