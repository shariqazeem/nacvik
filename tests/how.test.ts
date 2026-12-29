import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterHow, HOW, howAt, howBy } from '../components/screens/how/steps'
import { STUDIES } from '../components/stage/chart/kinds'
import { standing, type Page, type Place } from '../components/stage/places'
import { LUCK_ODDS } from '../lib/agent/readiness'
import { REAL_LIMITS } from '../lib/live/limits'

test('the five steps say what the app does, with the app’s own numbers', () => {
  const says = (key: string) => HOW.find(s => s.key === key)!.says
  assert.ok(says('chart').includes(` ${Object.keys(STUDIES).length} indicators`))
  assert.ok(says('practice').includes(`1 agent in ${LUCK_ODDS} `))
  assert.ok(says('unlock').includes(`$${REAL_LIMITS.perTradeUsd} a trade or less`))
  for (const s of HOW) {
    // Two short lines of big words, then a line that fits under them on a phone.
    for (const line of s.title) assert.ok(line.length <= 20, line)
    assert.ok(s.says.length <= 150, `${s.key}: ${s.says.length}`)
    assert.doesNotMatch(`${s.title.join(' ')} ${s.says}`, /!|—|here’s|\bbot\b|guardrail|profit/i)
  }
})

test('an address leads to its step, anything else to the first, and the last one has none after it', () => {
  assert.deepEqual(HOW.map(s => s.key), ['chart', 'learn', 'setup', 'practice', 'unlock'])
  for (const s of HOW) assert.equal(howBy(new URL(howAt(s.key), 'https://x.test').searchParams.get('step')), s)
  for (const q of [null, undefined, '', 'nothing', '2']) assert.equal(howBy(q).key, 'chart')
  assert.deepEqual(HOW.map(s => afterHow(s.key)?.key ?? null), ['learn', 'setup', 'practice', 'unlock', null])
})

test('its practice climbs over the big words, with the ring where the home’s is, and the chart to work with stands there too', () => {
  const page = (W: number, H: number, top: number): Page => ({ W, H, phone: W < 760, slack: 0, free: { top, over: null, under: null, beside: null } })
  const at = (place: Place, p: Page) => standing(place, p)
  for (const [W, H, top] of [[1440, 900, 600], [1366, 650, 400], [1280, 720, 450], [1024, 768, 480], [820, 1180, 800]] as const) {
    const p = page(W, H, top)
    const [home, rise] = [at('first', p), at('rise', p)]
    assert.equal(rise.ring.x, home.ring.x)
    assert.equal(rise.ring.R, home.ring.R)
    assert.deepEqual(rise.ring.stay, home.ring.ride)
    assert.equal(rise.chart.on, false)
    assert.equal(rise.dot.at, 'start')
    // The chart: as wide as the page, with its times over the words.
    const open = at('open', p)
    assert.equal(open.chart.box.w, W - open.E)
    assert.ok(open.chart.box.y + open.chart.box.h <= top - 60 && open.chart.box.h >= 100)
    // Under the market's name, over the words, and it ends before the ring begins.
    assert.ok(rise.room.y0 >= 160 && rise.room.y1 <= top - 60, `${W}x${H}: ${rise.room.y0}–${rise.room.y1}`)
    assert.ok(rise.room.y1 - rise.room.y0 >= 100, `${W}x${H}: ${rise.room.y1 - rise.room.y0} high`)
    assert.ok(rise.room.x + rise.room.w < rise.ring.x - rise.ring.R * 1.1)
  }
  const small = at('rise', page(390, 844, 520))
  assert.ok(small.room.y1 <= 520 - 60 && small.room.y1 - small.room.y0 > 200)
  assert.ok(small.ring.x + small.ring.R < 390)
})
