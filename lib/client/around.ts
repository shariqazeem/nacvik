/** What goes along with your words: the candles your chart is on, as the chart kept them, and how far your clock is from UTC. */
export function around(): { chart: string; ahead: number } {
  let chart = '1h'
  try {
    chart = localStorage.getItem('nacvik:size') ?? chart
  } catch {}
  return { chart, ahead: -new Date().getTimezoneOffset() }
}
