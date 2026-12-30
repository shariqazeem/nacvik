// Draws results/all.json: carries.svg, what is still true of a trader in their next 40 trades (960×560, for this page), and
// again.svg, who got liquidated again (4:5, 1080×1350, a post image).
//   node research/habits/chart.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const res = JSON.parse(readFileSync(path.join(HERE, 'results', 'all.json'), 'utf8'))
const INK = '#111111', INK2 = '#555555', INK3 = '#8a8a8a', LINE = '#e4e4e4', OFF = '#dcdcdc'
const FONT = "Archivo, 'Helvetica Neue', Arial, sans-serif"
const NAMES = { 'how big': 'How big their trades are', 'how much of it is on BTC': 'How many of them are BTC', 'how soon after a loss they are back in': 'How soon after a loss they’re back' }
const open = (w, h) => [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}">`, `<rect width="${w}" height="${h}" fill="#ffffff"/>`]
const text = (x, y, size, fill, words, more = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${more}>${words}</text>`
const save = (name, o) => writeFileSync(path.join(HERE, name), [...o, '</svg>'].join('\n') + '\n')

// One row a trait: an open circle for what 5 trades showed, a filled one for what 40 did.
{
  const [W, H, X0, X1, LEFT] = [960, 560, 372, 900, 84]
  const x = v => +(X0 + ((v + 0.1) / 1.1) * (X1 - X0)).toFixed(1)
  const o = open(W, H)
  o.push(text(LEFT, 50, 26, INK, 'What’s still true of a trader in their next 40 trades', ' font-weight="760"'))
  o.push(text(LEFT, 77, 15, INK3, `${res.accounts} public accounts, ${res.trades.toLocaleString('en-US')} trades. At 1 the traders keep their order, at 0 nothing carries over.`))
  const money = ['what a trade makes', 'which side does better']
  const groups = [['How they trade', Object.entries(res.style).filter(([k]) => !money.includes(k)).sort((a, b) => b[1][3] - a[1][3])], ['What it makes', money.map(k => [k, res.style[k]])]]
  let y = 128
  const rows = []
  for (const [head, those] of groups) {
    rows.push(text(LEFT, y, 14, INK3, head))
    for (const [k, v] of those) {
      y += 29
      const [five, forty] = [x(v[0]), x(v[3])]
      const [a, b] = five < forty ? [five + 6, forty - 6] : [forty + 6, five - 6]
      rows.push(text(LEFT, y + 5, 16, INK, NAMES[k] ?? k[0].toUpperCase() + k.slice(1)))
      if (b > a) rows.push(`<line x1="${a}" y1="${y}" x2="${b}" y2="${y}" stroke="${INK}" stroke-width="2"/>`)
      rows.push(`<circle cx="${five}" cy="${y}" r="5" fill="#ffffff" stroke="${INK}" stroke-width="2"/>`, `<circle cx="${forty}" cy="${y}" r="6" fill="${INK}"/>`)
    }
    y += 42
  }
  const end = y - 24
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    o.push(`<line x1="${x(v)}" y1="140" x2="${x(v)}" y2="${end}" stroke="${v ? LINE : INK3}" stroke-width="1"/>`)
    o.push(text(x(v), end + 20, 13, INK3, String(v), ' text-anchor="middle"'))
  }
  o.push(...rows)
  // Who's who, over the first row.
  o.push(`<circle cx="${X1 - 214}" cy="${123}" r="5" fill="#ffffff" stroke="${INK}" stroke-width="2"/>`, text(X1 - 202, 128, 14, INK2, 'after 5 trades'))
  o.push(`<circle cx="${X1 - 92}" cy="${123}" r="6" fill="${INK}"/>`, text(X1 - 80, 128, 14, INK2, 'after 40'))
  save('carries.svg', o)
}

// Every dot is an account: filled where it was liquidated in the second half of its trades.
{
  const h = res.liquidated.halves
  const [W, H, X] = [1080, 1350, 84]
  const o = open(W, H)
  const again = Math.round(h.again_in_the_second * h.liquidated_in_the_first), others = Math.round(h.in_the_second * h.not_in_the_first)
  const pc = v => `${Math.round(v * 100)}%`
  const dots = (y, n, on) => {
    const [per, pitch, r] = [24, 38.7, 13]
    for (let i = 0; i < n; i++) o.push(`<circle cx="${(X + r + (i % per) * pitch).toFixed(1)}" cy="${(y + r + Math.floor(i / per) * pitch).toFixed(1)}" r="${r}" fill="${i < on ? INK : OFF}"/>`)
    return y + Math.ceil(n / per) * pitch
  }
  o.push(text(X - 8, 330, 268, INK, pc(h.again_in_the_second), ' font-weight="800" letter-spacing="-7"'))
  o.push(text(X, 412, 46, INK, 'of traders who got liquidated', ' font-weight="760"'), text(X, 470, 46, INK, 'got liquidated again', ' font-weight="760"'))
  let y = dots(530, h.liquidated_in_the_first, again)
  o.push(text(X, y + 34, 32, INK2, `${again} of ${h.liquidated_in_the_first} accounts`))
  y += 128
  o.push(text(X, y, 46, INK, `${pc(h.in_the_second)} of those who hadn’t been`, ' font-weight="760"'))
  y = dots(y + 40, h.not_in_the_first, others)
  o.push(text(X, y + 34, 32, INK2, `${others} of ${h.not_in_the_first} accounts`))
  o.push(text(X, H - 128, 30, INK3, `${res.trades.toLocaleString('en-US')} perps trades of ${res.accounts} public accounts on Pacifica.`))
  o.push(text(X, H - 86, 30, INK3, 'Each account’s trades cut in two: the first half, then the second.'))
  save('again.svg', o)
}
