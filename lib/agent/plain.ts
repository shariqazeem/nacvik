/**
 * Ask's answer as plain text while it streams: any markdown the model slips in is taken out (asterisks and
 * backticks anywhere; # headings and - or • bullets at the start of a line), whatever the chunk boundaries.
 * Ask is told to write plain sentences; this is the net under that.
 */
export function plainStream(): { push(chunk: string): string; end(): string } {
  let lineStart = true
  /** A '-' or '•' at the start of a line, waiting to see whether a space follows (a bullet) or not. */
  let held = ''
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
          if (ch === ' ') {
            lineStart = false
            continue
          }
          out += h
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
        if (lineStart && (ch === '-' || ch === '•')) {
          held = ch
          continue
        }
        out += ch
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
