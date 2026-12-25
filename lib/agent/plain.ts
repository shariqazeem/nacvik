/** What a sentence of the model's calls -$0.95 is written as the app writes it, with a real minus sign: −$0.95. A range of 2-3 isn't one. */
export const minus = (s: string) => s.replace(/(^|[\s(:/])-(?=\$?\d)/g, '$1−')

/** A sentence of the model's as the app writes one: its minus signs real, and the full stop it left out. */
export function asSentence(s: string): string {
  const t = minus(s.trim())
  return !t || /[.!?…]["”’)]*$/.test(t) ? t : `${t}.`
}

/**
 * Ask's answer as plain text while it streams: any markdown the model slips in is taken out (asterisks and
 * backticks anywhere; # headings and - or • bullets at the start of a line), and a loss gets its minus sign,
 * whatever the chunk boundaries. Ask is told to write plain sentences; this is the net under that.
 */
export function plainStream(): { push(chunk: string): string; end(): string } {
  let lineStart = true
  /** A '-' or '•' that waits for the next character: a space at the start of a line makes it a bullet, a $ or a digit a minus sign. */
  let held = ''
  /** The character before this one. */
  let last = ''
  /** '#'s just skipped at the start of a line: one space after them goes too. */
  let heading = false
  return {
    push(chunk: string) {
      let out = ''
      for (const ch of chunk) {
        if (ch === '*' || ch === '`') continue
        if (held) {
          const h = held
          held = ''
          if (ch === ' ' && lineStart) {
            lineStart = false
            continue
          }
          out += h === '-' && /[$\d]/.test(ch) ? '−' : h
          lineStart = false
        }
        if (heading) {
          heading = false
          if (ch === ' ') continue
        }
        if (lineStart && ch === '#') {
          heading = true
          continue
        }
        if (lineStart ? ch === '-' || ch === '•' : ch === '-' && /[\s(:/]/.test(last)) {
          held = ch
          last = ch
          continue
        }
        out += ch
        last = ch
        lineStart = ch === '\n'
      }
      return out
    },
    end() {
      const h = held
      held = ''
      return h
    },
  }
}
