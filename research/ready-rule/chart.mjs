// Draws the test's two charts from results/ as SVG: luck told ready, by day, under the old rule and the new one; and
// how a real edge gets through the new one.   node research/ready-rule/chart.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const load = name => JSON.parse(readFileSync(path.join(HERE, 'results', `${name}.json`), 'utf8'))
const curveOf = (name, rule) => load(name).table.find(t => t.rule === rule).curve

const INK = '#111111'
const INK3 = '#8a8a8a'
const LINE = '#e6e6e6'
const AGENT = '#D21DBE'
const FONT = "Archivo, 'Helvetica Neue', Arial, sans-serif"
/** Whole percents from 10%, one decimal from 1%, two under it (2,000 agents make every share a multiple of 0.05%). */
const pct = v => { const p = v * 100; return p >= 10 ? `${Math.round(p)}%` : p >= 1 ? `${(Math.round(p * 10 + 1e-9) / 10).toFixed(1)}%` : `${(Math.round(p * 100 + 1e-9) / 100).toFixed(2)}%` }

function chart({ title, sub, series, file, note }) {
  const W = 960, H = 540, L = 84, R = 180, T = 112, B = 72
  const w = W - L - R, h = H - T - B
  const x = d => L + (d / 120) * w
  const y = v => T + h - v * h
  const out = []
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`)
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`)
  out.push(`<text x="${L}" y="52" font-size="26" font-weight="760" fill="${INK}">${title}</text>`)
  out.push(`<text x="${L}" y="80" font-size="15" fill="${INK3}">${sub}</text>`)
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    out.push(`<line x1="${L}" x2="${L + w}" y1="${y(v)}" y2="${y(v)}" stroke="${LINE}" stroke-width="1"/>`)
    out.push(`<text x="${L - 12}" y="${y(v) + 5}" font-size="13" fill="${INK3}" text-anchor="end">${Math.round(v * 100)}%</text>`)
  }
  for (const d of [0, 30, 60, 90, 120]) out.push(`<text x="${x(d)}" y="${T + h + 26}" font-size="13" fill="${INK3}" text-anchor="middle">${d === 0 ? 'day 0' : `day ${d}`}</text>`)
  for (const s of series) {
    const pts = s.curve.map((v, d) => `${x(d).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
    out.push(`<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 3}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round" stroke-linecap="round"/>`)
    const end = s.curve[120]
    out.push(`<text x="${x(120) + 12}" y="${y(end) + 5 + (s.dy ?? 0)}" font-size="15" font-weight="700" fill="${s.color}">${pct(end)}</text>`)
    out.push(`<text x="${x(120) + 12}" y="${y(end) + 23 + (s.dy ?? 0)}" font-size="12.5" fill="${s.color === INK3 ? INK3 : s.color}">${s.label}</text>`)
  }
  if (note) out.push(`<text x="${L}" y="${H - 22}" font-size="12.5" fill="${INK3}">${note}</text>`)
  out.push('</svg>')
  writeFileSync(path.join(HERE, file), out.join('\n'))
}

chart({
  title: 'Strategies with no edge, told “ready”',
  sub: '2,000 coin-flip strategies with real stops, sizes and fees on a year of Pacifica prices, checked after every trade',
  file: 'luck.svg',
  series: [
    { curve: curveOf('null-rate4', 'today'), color: INK, label: 'the rule until 18 Dec', dy: -4 },
    { curve: curveOf('null-rate4', 'app'), color: AGENT, label: 'the bet against luck', width: 3.5, dy: -8 },
  ],
  note: 'About 3 practice trades a day. With no fees at all, the old rule told 99.8% and the new one 3.1%.',
})

chart({
  title: 'A real edge still gets through',
  sub: 'The bet against luck, on strategies that make about a fifth or a tenth of what they risk on each trade, after fees',
  file: 'edge.svg',
  series: [
    { curve: curveOf('edge0.35-rate4', 'app'), color: AGENT, label: '+0.21 of the risk a trade', width: 3.5 },
    { curve: curveOf('edge0.25-rate4', 'app'), color: INK, label: '+0.12 of the risk a trade' },
    { curve: curveOf('null-rate4', 'app'), color: INK3, label: 'no edge', width: 2, dash: '5 5', dy: -16 },
  ],
  note: 'About 3 practice trades a day. More practice trades a day get there sooner.',
})
console.log('wrote luck.svg and edge.svg')
