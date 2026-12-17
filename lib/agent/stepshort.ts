/**
 * A step's short form for the log (17 Dec, the clean round): four words at most, and a note when the row has no
 * dollar figure, so the Agent page's log reads as a list. The sentence the agent wrote stays as it is and opens
 * under its row ("Its words"). Pure, and read from the sentence itself, so every step has one, old ones too; a
 * kind of sentence this doesn't know yet shows its first words.
 */

export type Short = { short: string; note?: string }

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const low = (s: string) => s.toLowerCase()
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean)

// Words a short form never ends on, so a cut reads whole: "Stop filled", never "Stop filled on a".
const TAIL = new Set(['a', 'an', 'the', 'to', 'on', 'at', 'of', 'for', 'after', 'near', 'with', 'and', 'by', 'in', 'from', 'is', 'was', 'my', 'your', 'its'])

/** The first clause, at most four words and never ending on a small word: the fallback for a sentence with no rule. */
function firstWords(text: string): string {
  const clause = text.split(/[:.;,—]/)[0] ?? text
  const w = words(clause.replace(/^I /, '')).slice(0, 4)
  while (w.length > 1 && TAIL.has(low(w[w.length - 1]))) w.pop()
  return cap(w.join(' ')) || 'A step'
}

export function shortOf(text: string): Short {
  const t = text.trim()
  let m: RegExpMatchArray | null

  // Its trades, practice and real.
  if ((m = t.match(/^I opened a practice trade: (long|short) (\S+?),/i))) return { short: `Opened ${m[2]} ${low(m[1])}`, note: 'practice' }
  if ((m = t.match(/^I opened my (\S+) (long|short)\b/i))) return { short: `Opened ${m[1]} ${low(m[2])}` }
  if ((m = t.match(/^I placed my (\S+) (long|short) on/i))) return { short: `Placed ${m[1]} ${low(m[2])}`, note: 'real USDC' }
  if ((m = t.match(/^The stop on my (\S+) (long|short)\b/i))) return { short: `${m[1]} ${low(m[2])}, stop filled` }
  if ((m = t.match(/^The stop on your (\S+) (long|short)\b/i))) return { short: `Your ${m[1]} ${low(m[2])}, stop filled` }
  if ((m = t.match(/^Took profit on my (\S+) (long|short)\b/i))) return { short: `${m[1]} ${low(m[2])}, took profit` }
  if ((m = t.match(/^Took profit on your (\S+) (long|short)\b/i))) return { short: `Your ${m[1]} ${low(m[2])}, took profit` }
  if ((m = t.match(/^You closed (?:my|your) (\S+) (long|short)\b/i))) return { short: `You closed ${m[1]} ${low(m[2])}` }
  if ((m = t.match(/^(?:My|Your) (\S+) (long|short)(?: practice trade)? was liquidated/i))) return { short: `${m[1]} ${low(m[2])} liquidated` }
  if ((m = t.match(/^I asked you first about my (\S+) (long|short)/i))) return { short: `Asked you: ${m[1]} ${low(m[2])}` }
  if ((m = t.match(/^You skipped my (\S+) (long|short)/i))) return { short: `You skipped ${m[1]} ${low(m[2])}` }
  if ((m = t.match(/^You said you(?:’|')d have taken my (\S+) (long|short)/i))) return { short: `You’d take ${m[1]} ${low(m[2])}` }
  if ((m = t.match(/^You said you wouldn(?:’|')t have taken my (\S+) (long|short)/i))) return { short: `You’d skip ${m[1]} ${low(m[2])}` }

  // What it read, passed on and noticed.
  if ((m = t.match(/^I passed on (\S+?):/i))) return { short: `Passed on ${m[1]}`, note: 'skipped' }
  if ((m = t.match(/^I read (\S+?):/i))) return { short: `Read ${m[1]}` }
  if ((m = t.match(/^(\S+) \$[\d.,]+ on (?:Nacvik|Pacifica), \$[\d.,]+ on CoinGecko/i))) return { short: `Checked ${m[1]} price`, note: 'two sources' }
  if (/^I noticed:/i.test(t)) return { short: 'Noticed a pattern' }

  // What it learned and changed.
  if ((m = t.match(/I tested (\d+) changes?/i))) return { short: `${m[1]} changes tested`, note: /\bone held up\b/i.test(t) ? 'one held' : /\bnone held up\b/i.test(t) ? 'none held' : undefined }
  if (/^You edited my rules/i.test(t)) return { short: 'Your edit, tested' }
  if (/^Back to your rules/i.test(t)) return { short: 'Back to your rules' }
  if (/^You took my change/i.test(t)) return { short: 'You took its change' }
  if (/^My rules made .* on the last \d+ days/i.test(t)) return { short: 'Past prices tested' }
  if ((m = t.match(/^I wrote your strategy from your (\d+) trades?/i))) return { short: 'Wrote your strategy', note: `${m[1]} trades` }
  if (/^I have a strategy from your trades/i.test(t)) return { short: 'Practising your strategy' }
  if (/^Until I have your strategy, I practise the basics/i.test(t)) return { short: 'Practising the basics' }
  if ((m = t.match(/^I(?:’|')m leaving (\S+) until (\d+ \w+)/i))) return { short: `Off ${m[1]} until ${m[2]}` }
  if ((m = t.match(/^I start from (\S+?)(?:’|')s/i))) return { short: `Started from ${m[1]}` }
  if (/^You draw /i.test(t)) return { short: 'Learned how you draw' }
  if ((m = t.match(/^You said (.+?), so I/i))) return { short: words(m[1]).length <= 3 ? `You said ${m[1]}` : 'You corrected it' }
  if (/^I(?:’|')ve reached /i.test(t)) return { short: 'Paused at a limit' }

  // The example's sentences (components/nacvik/state.tsx), so the labelled example's log reads the same way.
  if ((m = t.match(/^Holding\. (?:My )?stop (?:is at )?(\$[\d.,]*\d)/i))) return { short: 'Holding', note: `stop ${m[1]}` }
  if ((m = t.match(/^(Long|Short) (\S+) near (\$[\d.,]*\d)/))) return { short: `${m[2]} ${low(m[1])} near ${m[3]}` }
  if ((m = t.match(/^(\S+) came back to (\$[\d.,]*\d)/))) return { short: `${m[1]} back at ${m[2]}` }
  if ((m = t.match(/^(?:You said yes\. )?Placed: \$(\d+(?:\.\d+)?) at (\d+)×/))) return { short: 'Placed it', note: `$${m[1]} at ${m[2]}×` }
  if ((m = t.match(/^Placed a (\S+) (long|short): \$(\d+(?:\.\d+)?) at (\d+)×/))) return { short: `Placed ${m[1]} ${m[2]}`, note: `$${m[3]} at ${m[4]}×` }
  if ((m = t.match(/^Skipped a (long|short) \d+ minutes after a loss/))) return { short: `Skipped a ${m[1]}`, note: 'after a loss' }
  if ((m = t.match(/^Skipped a (long|short) after (\S+) ran ([\d.]+%)/))) return { short: `Skipped a ${m[1]}`, note: `${m[2]} ran ${m[3]}` }
  if ((m = t.match(/^(Take profit|Stop) filled on (?:the |a )?(?:(?:first|second|morning) )?(\S+) (long|short)/)))
    return { short: `${m[2]} ${m[3]}, ${m[1] === 'Stop' ? 'stop filled' : 'took profit'}` }
  if (/^You said skip/i.test(t)) return { short: 'You said skip' }

  // What a closed trade taught: "My BTC short hit its stop, …", "Your SOL long: It went against the 1-hour trend."
  if ((m = t.match(/^(My|Your) (\S+) (long|short)\b[:,]? ?(.*)$/i))) {
    const what = `${m[1] === 'Your' || m[1] === 'your' ? 'your ' : ''}${m[2]} ${low(m[3])}`
    const rest = m[4]
    if (/hit its stop|stop did its job/i.test(rest)) return { short: 'The stop did its job', note: what }
    if (/took profit at your target|as planned/i.test(rest)) return { short: 'Target filled, as planned', note: what }
    if (/against the 1-hour trend/i.test(rest)) return { short: 'Against the 1-hour trend', note: what }
    if (/right after a loss/i.test(rest)) return { short: 'Opened after a loss', note: what }
    if (/after fees/i.test(rest)) return { short: 'Result after fees', note: what }
    return { short: `What ${m[2]} ${low(m[3])} taught` }
  }
  return { short: firstWords(t) }
}
