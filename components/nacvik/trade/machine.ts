/**
 * Your agent's machine on the chart: a rail along the top, a carriage on it, an arm, and the agent's ring at
 * its end. It moves one axis at a time (along the rail, then down the arm), and only to do a job: read the
 * candles, draw a level, measure between two prices, check the price, run a closed trade back. Between jobs
 * the arm goes up to the rail and waits. Every job leaves something on the chart and one line in the strip.
 *
 * The machine works in the chart's own terms, a fraction across the candles (0 is the oldest candle shown, 1
 * the live one) and a price, so whatever it drew stays right when the scale moves. The chart draws it.
 */

export type Verb = 'Reads' | 'Draws' | 'Measures' | 'Checks' | 'Notes' | 'Runs it back'
export type Tone = 'ink' | 'down' | 'up' | 'agent'

/** `half`: drawn as a zone this share of the price either side, when zones are how you analyse (lib/agent/style.ts). */
export type MLevel = { key: string; price: number; touches: number; was: string; role: 'support' | 'resistance'; at: number[]; half?: number | null }

export type Job =
  | { kind: 'read'; key: string; doing: string; line: string }
  | { kind: 'draw'; key: string; level: MLevel; line: string }
  | { kind: 'measure'; key: string; a: number; b: number; fx: number; label: string; tone: Tone; line: string; /** ms the ruler stays up after, so its label can be read */ hold?: number; /** b is only where the chart ends: what it measures lies past the edge, so the ruler ends in an arrow */ open?: boolean }
  | { kind: 'check'; key: string; p: number; label: string; line: string }
  | { kind: 'park'; key: string }
  | { kind: 'say'; key: string; line: string }
  | { kind: 'trace'; key: string; line: string; ms?: number }
  /** Inks one of the thirteen graduations on its rail (a trade, a call or a yes that counted). */
  | { kind: 'ink'; key: string; at: number; line: string }

export type Ruler = { a: number; b: number; fx: number; label: string; tone: Tone; k: number; key?: string; open?: boolean }

export type MState = {
  /** The head: a fraction across the candles, and a price (null: the arm is up, just under the rail). */
  fx: number
  p: number | null
  /** Pen down: it's drawing something that stays. */
  pen: boolean
  /** A short label beside the ring ("6.8% apart"). */
  tag: string | null
  /** How far each level is drawn, 0 to 1. */
  drawn: Record<string, number>
  ruler: Ruler | null
  /** A closed trade's run-back, 0 to 1; null when none is on. */
  trace: number | null
  /** What it's doing or just did, for the strip, and when. */
  verb: Verb | null
  line: string | null
  lineAt: number
  /** The key of the last job it played, so the same line never plays twice in a row. */
  last: string | null
  busy: boolean
  /** Everything it did, newest first, with the time: the desktop's log. */
  log: { verb: Verb; line: string; at: number }[]
  /** The graduation it is inking right now, 0–12. */
  ink: number | null
}

/** What the machine needs from the chart: how wide the candles are, and where a price sits, in pixels. */
export type Geo = { w: number; y: (p: number) => number; inv: (y: number) => number; railY: number; markFx?: (i: number) => number; /** The price scale's ends, in pixels. */ top?: number; bot?: number }

/** Where the ring hangs under the rail with the arm up, in pixels below the rail. */
export const RAISED = 19

const io = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2)
const lin = (k: number) => k

export const IDLE: MState = { fx: 1, p: null, pen: false, tag: null, drawn: {}, ruler: null, trace: null, verb: null, line: null, lineAt: 0, last: null, busy: false, log: [], ink: null }

export class Machine {
  s: MState = { ...IDLE, drawn: {} }
  geo: Geo = { w: 300, y: () => 0, inv: () => 0, railY: 10 }
  /** Set while the machine is held still (a reduced-motion setting): moves land at once. */
  still = false
  private gen = 0
  private subs = new Set<() => void>()
  private frame = 0

  subscribe(fn: () => void) {
    this.subs.add(fn)
    return () => void this.subs.delete(fn)
  }
  private emit() {
    if (this.frame || typeof window === 'undefined') return
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0
      this.subs.forEach(f => f())
    })
  }
  private set(p: Partial<MState>) {
    this.s = { ...this.s, ...p }
    this.emit()
  }

  /** Forget the drawings (a new market or candle size): the next read draws them again. */
  reset() {
    this.gen++
    this.s = { ...IDLE, drawn: {}, line: this.s.line, lineAt: this.s.lineAt, verb: this.s.verb, log: this.s.log }
    this.emit()
  }

  /**
   * Resolves once the machine has nothing in hand (the job now, and whatever follows straight after it), or after
   * `max` ms. A job that must not cut in (inking a mark) waits for this instead of a guess.
   */
  idle(max = 15000): Promise<void> {
    if (!this.s.busy) return Promise.resolve()
    return new Promise(res => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        off()
        clearTimeout(cap)
        res()
      }
      const off = this.subscribe(() => {
        if (!this.s.busy) finish()
      })
      const cap = setTimeout(finish, max)
    })
  }

  /** Stops the job in hand. What it drew stays. */
  cancel() {
    this.gen++
    this.set({ busy: false, pen: false })
  }

  /** A finished job: its line goes to the strip and the log. */
  private done(verb: Verb, line: string, key: string, extra: Partial<MState> = {}) {
    const at = Date.now()
    const log = this.s.log[0]?.line === line ? this.s.log : [{ verb, line, at }, ...this.s.log].slice(0, 40)
    this.set({ ...extra, verb, line, lineAt: at, last: key, log })
  }

  /** Says a line in the strip without a move (a fact with nothing to draw). */
  say(line: string, verb: Verb = 'Notes', key: string | null = null) {
    this.done(verb, line, key ?? this.s.last ?? 'say')
  }

  /** Plays the jobs one at a time. A newer call stops this one where it is. True when every job finished. */
  async run(jobs: Job[]): Promise<boolean> {
    const g = ++this.gen
    const list = jobs.filter((j, i) => !(i === 0 && j.key === this.s.last && j.kind !== 'park' && j.kind !== 'trace'))
    if (!list.length) return true
    this.set({ busy: true })
    for (const j of list) {
      if (g !== this.gen) return false
      await this.play(j, g)
    }
    if (g !== this.gen) return false
    this.set({ busy: false })
    return true
  }

  private tween(ms: number, fn: (k: number) => void, g: number, ease = io): Promise<boolean> {
    if (this.still || ms <= 0 || typeof window === 'undefined') {
      fn(1)
      return Promise.resolve(g === this.gen)
    }
    return new Promise(res => {
      const t0 = performance.now()
      const step = (t: number) => {
        if (g !== this.gen) return res(false)
        const k = Math.min(1, Math.max(0, (t - t0) / ms))
        fn(ease(k))
        if (k < 1) window.requestAnimationFrame(step)
        else res(true)
      }
      window.requestAnimationFrame(step)
    })
  }

  private wait(ms: number, g: number): Promise<boolean> {
    if (this.still) return Promise.resolve(g === this.gen)
    return new Promise(res => setTimeout(() => res(g === this.gen), ms))
  }

  private py(p: number | null) {
    return p == null ? this.geo.railY + RAISED : this.geo.y(p)
  }

  /** Along the rail first, then down the arm (or the arm first when it is already low and must clear). */
  private async to(fx: number, p: number | null, g: number, armFirst = false): Promise<boolean> {
    const legs: ('x' | 'y')[] = armFirst ? ['y', 'x'] : ['x', 'y']
    for (const leg of legs) {
      if (leg === 'x') {
        const from = this.s.fx
        const dx = Math.abs(fx - from) * this.geo.w
        if (dx > 0.5 && !(await this.tween(120 + dx * 1.7, k => this.set({ fx: from + (fx - from) * k }), g))) return false
      } else {
        const fromP = this.s.p
        const y0 = this.py(fromP)
        const y1 = this.py(p)
        const dy = Math.abs(y1 - y0)
        if (dy > 0.5) {
          // Between two prices it tweens the price; to or from the rail it tweens the arm's length in pixels.
          const ok =
            fromP != null && p != null
              ? await this.tween(120 + dy * 2.2, k => this.set({ p: fromP + (p - fromP) * k }), g)
              : await this.tween(120 + dy * 2.2, k => this.set({ p: this.geo.inv(y0 + (y1 - y0) * k) }), g)
          if (!ok) return false
        }
        this.set({ p })
      }
    }
    return g === this.gen
  }

  private async play(j: Job, g: number) {
    const now = Date.now()
    if (j.kind === 'read') {
      // The sweep: the carriage runs the rail from the oldest candle to the live one, arm up.
      this.set({ verb: 'Reads', line: j.doing, lineAt: now, tag: null, ruler: null })
      if (!(await this.to(0, null, g, true))) return
      if (!(await this.tween(Math.min(1500, 500 + this.geo.w * 1.6), k => this.set({ fx: k }), g, lin))) return
      this.done('Reads', j.line, j.key)
      return
    }
    if (j.kind === 'draw') {
      const key = j.level.key
      this.set({ verb: 'Draws', tag: null, ruler: null })
      if (!(await this.to(0, j.level.price, g, this.s.p != null && this.s.fx > 0.05))) return
      this.set({ pen: true })
      if (!(await this.wait(90, g))) return
      if (!(await this.tween(760, k => this.set({ fx: k, drawn: { ...this.s.drawn, [key]: k } }), g, lin))) return
      this.done('Draws', j.line, j.key, { pen: false, drawn: { ...this.s.drawn, [key]: 1 } })
      return
    }
    if (j.kind === 'measure') {
      this.set({ verb: 'Measures', tag: null, ruler: null })
      if (!(await this.to(j.fx, j.a, g, this.s.p != null))) return
      const r = { fx: j.fx, label: j.label, tone: j.tone, key: j.key, open: j.open }
      this.set({ pen: true, ruler: { ...r, a: j.a, b: j.a, k: 0 } })
      if (!(await this.tween(420, k => this.set({ p: j.a + (j.b - j.a) * k, ruler: { ...r, a: j.a, b: j.a + (j.b - j.a) * k, k } }), g))) return
      this.done('Measures', j.line, j.key, { pen: false, tag: j.label })
      if (j.hold) await this.wait(j.hold, g)
      return
    }
    if (j.kind === 'check') {
      this.set({ verb: 'Checks', tag: null, ruler: null })
      if (!(await this.to(1, j.p, g, this.s.p != null && this.s.fx < 0.9))) return
      this.done('Checks', j.line, j.key, { tag: j.label })
      await this.wait(900, g)
      return
    }
    if (j.kind === 'park') {
      // Between jobs the arm goes up to the rail and the carriage waits over the live candle. No motion of its own.
      if (this.s.p != null && !(await this.to(this.s.fx, null, g))) return
      if (!(await this.to(1, null, g))) return
      this.set({ tag: null, ruler: null })
      return
    }
    if (j.kind === 'say') {
      this.done('Notes', j.line, j.key)
      return
    }
    if (j.kind === 'ink') {
      // Along the rail to the graduation, arm up; the ring presses under it and the mark goes from pencil to ink.
      const fx = this.geo.markFx ? this.geo.markFx(j.at) : 0
      this.set({ verb: 'Notes', tag: null, ruler: null })
      if (this.s.p != null && !(await this.to(this.s.fx, null, g))) return
      if (!(await this.to(fx, null, g))) return
      this.set({ pen: true, ink: j.at })
      if (!(await this.wait(650, g))) return
      this.done('Notes', j.line, j.key, { pen: false })
      if (!(await this.wait(900, g))) return
      this.set({ ink: null })
      return
    }
    if (j.kind === 'trace') {
      this.set({ verb: 'Runs it back', tag: null, ruler: null, trace: 0, line: j.line, lineAt: Date.now() })
      this.set({ pen: true })
      if (!(await this.tween(j.ms ?? 1500, k => this.set({ trace: k }), g, lin))) return
      this.done('Runs it back', j.line, j.key, { pen: false, trace: 1 })
    }
  }
}
