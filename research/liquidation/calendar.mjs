// Draws the year as a calendar from results/: every day a 20× SOL long opened at 00:00 UTC was liquidated before
// midnight. calendar.svg is for this README (960×540); card.svg is the same year as a 4:5 post image (1080×1350).
//   node research/liquidation/calendar.mjs [MARKET] [LEVERAGE] [long|short]
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const [market = 'SOL', lev = '20', side = 'long'] = process.argv.slice(2)
const res = JSON.parse(readFileSync(path.join(HERE, 'results', `${market}.json`), 'utf8'))
const row = res.rows.find(r => r.leverage === Number(lev) && r.side === side)
if (!row) throw new Error(`no ${lev}× ${side} in results/${market}.json`)

const INK = '#111111', INK2 = '#555555', INK3 = '#8a8a8a', OFF = '#ececec', EMPTY = '#cfcfcf'
const FONT = "Archivo, 'Helvetica Neue', Arial, sans-serif"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const hit = new Set(row.sameDayDates)
const none = new Set(res.meta.noPriceAtMidnight)
const DAY = 86_400_000
const from = Date.parse(`${res.meta.from}T00:00:00Z`)
const to = Date.parse(`${res.meta.to}T00:00:00Z`)

// One row per calendar month in the window, one column per day of the month.
const months = []
for (let t = from; t <= to; t += DAY) {
  const d = new Date(t)
  const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`
  if (!months.length || months[months.length - 1].key !== key) months.push({ key, y: d.getUTCFullYear(), m: d.getUTCMonth(), days: [] })
  const iso = d.toISOString().slice(0, 10)
  months[months.length - 1].days.push({ dom: d.getUTCDate(), state: none.has(iso) ? 'none' : hit.has(iso) ? 'hit' : 'off' })
}
const nice = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}` }
const label = (mo, i) => (i === 0 || i === months.length - 1 || mo.m === 0 ? `${MONTHS[mo.m]} ’${String(mo.y).slice(2)}` : MONTHS[mo.m])

function grid(o, x0, y0, pitch, cell, fs) {
  const r = Math.max(2, Math.round(cell / 6))
  months.forEach((mo, i) => {
    const y = y0 + i * pitch
    o.push(`<text x="${x0 - 14}" y="${y + cell * 0.78}" font-size="${fs}" fill="${INK2}" text-anchor="end">${label(mo, i)}</text>`)
    for (const d of mo.days) {
      const x = x0 + (d.dom - 1) * pitch
      if (d.state === 'none') o.push(`<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="${r}" fill="#ffffff" stroke="${EMPTY}" stroke-width="2"/>`)
      else o.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="${r}" fill="${d.state === 'hit' ? INK : OFF}"/>`)
    }
  })
}

const counts = { hit: row.sameDay, off: row.opened - row.sameDay, none: res.meta.noPriceAtMidnight.length }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

// README version, 960×540.
{
  const W = 960, H = 540, X = 150, Y = 128, P = 24, C = 20
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`, `<rect width="${W}" height="${H}" fill="#ffffff"/>`]
  o.push(`<text x="84" y="52" font-size="26" font-weight="760" fill="${INK}">A ${lev}× ${market} ${side} opened at 00:00 UTC, liquidated the same day</text>`)
  o.push(`<text x="84" y="80" font-size="15" fill="${INK3}">${row.sameDay} of ${row.opened} days, no stop, by the app's liquidation maths on Pacifica's ${market} marks, ${nice(res.meta.from)} to ${nice(res.meta.to)}</text>`)
  for (const dom of [1, 10, 20, 31]) o.push(`<text x="${X + (dom - 1) * P + C / 2}" y="${Y - 10}" font-size="12" fill="${INK3}" text-anchor="middle">${dom}</text>`)
  grid(o, X, Y, P, C, 14)
  const ly = Y + months.length * P + 34
  const key = [[INK, `liquidated that day (${counts.hit})`], [OFF, `not that day (${counts.off})`]]
  let lx = X
  for (const [fill, text] of key) {
    o.push(`<rect x="${lx}" y="${ly - 13}" width="16" height="16" rx="3" fill="${fill}"/><text x="${lx + 24}" y="${ly}" font-size="14" fill="${INK2}">${text}</text>`)
    lx += 24 + text.length * 7.4 + 28
  }
  if (counts.none) o.push(`<rect x="${lx + 1}" y="${ly - 12}" width="14" height="14" rx="3" fill="#ffffff" stroke="${EMPTY}" stroke-width="2"/><text x="${lx + 24}" y="${ly}" font-size="14" fill="${INK2}">no price at 00:00 (${counts.none})</text>`)
  o.push('</svg>')
  writeFileSync(path.join(HERE, 'calendar.svg'), o.join('\n') + '\n')
}

// Post version, 1080×1350 (4:5): the number first, then the year.
{
  const W = 1080, H = 1350, X = 184, P = 27, C = 23
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`, `<rect width="${W}" height="${H}" fill="#ffffff"/>`]
  o.push(`<text x="76" y="320" fill="${INK}"><tspan font-size="290" font-weight="800" letter-spacing="-7">${row.sameDay}</tspan><tspan dx="24" font-size="64" fill="${INK2}">of ${row.opened} days</tspan></text>`)
  o.push(`<text x="84" y="414" font-size="44" fill="${INK}">A ${lev}× ${market} ${side} opened at 00:00 UTC each day,</text>`)
  o.push(`<text x="84" y="472" font-size="44" font-weight="760" fill="${INK}">liquidated the same day</text>`)
  const Y = 590
  for (const dom of [1, 10, 20, 31]) o.push(`<text x="${X + (dom - 1) * P + C / 2}" y="${Y - 16}" font-size="26" fill="${INK3}" text-anchor="middle">${dom}</text>`)
  grid(o, X, Y, P, C, 26)
  const ly = Y + months.length * P + 64
  const key = [['hit', 'liquidated', 145], ['off', 'not that day', 174]]
  if (counts.none) key.push(['none', 'no price at 00:00', 246])
  let lx = X
  for (const [kind, text, w] of key) {
    o.push(kind === 'none' ? `<rect x="${lx + 1}" y="${ly - 24}" width="26" height="26" rx="5" fill="#ffffff" stroke="${EMPTY}" stroke-width="2"/>` : `<rect x="${lx}" y="${ly - 25}" width="28" height="28" rx="5" fill="${kind === 'hit' ? INK : OFF}"/>`)
    o.push(`<text x="${lx + 40}" y="${ly}" font-size="30" fill="${INK2}">${text}</text>`)
    lx += 40 + w + 44
  }
  o.push(`<text x="84" y="1112" font-size="32" fill="${INK2}">No stop. Pacifica's ${market} mark prices, 15-minute candles,</text>`)
  o.push(`<text x="84" y="1156" font-size="32" fill="${INK2}">${nice(res.meta.from)} to ${nice(res.meta.to)}, by the app's liquidation maths.</text>`)
  o.push(`<text x="84" y="1236" font-size="36" font-weight="640" fill="${INK}">github.com/shariqazeem/nacvik · research/liquidation</text>`)
  o.push('</svg>')
  writeFileSync(path.join(HERE, 'card.svg'), o.join('\n') + '\n')
}
console.log(`${market} ${lev}× ${side}: ${plural(counts.hit, 'day')} liquidated of ${row.opened}; ${months.length} months; no price on ${res.meta.noPriceAtMidnight.join(', ') || 'none'}`)
