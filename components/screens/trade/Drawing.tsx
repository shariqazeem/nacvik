'use client'

import { useEffect, useRef } from 'react'
import { Btn, Do, Main, Twice, X } from '@/components/ui/kit'
import { NOTE_MAX, type Marking } from './useMarking'

/** The column while you draw: how, and the way out. A note waits here for its words. */
export function Drawing({ marking: m }: { marking: Marking }) {
  const field = useRef<HTMLInputElement>(null)
  const noting = m.note != null
  useEffect(() => {
    if (noting) field.current?.focus({ preventScroll: true })
  }, [noting])
  // Escape leaves the note, then the drawing. The chart takes back a line you've half drawn before that.
  const { note, pick } = m
  const leave = useRef(() => {})
  leave.current = () => (note ? note.leave() : pick(null))
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && leave.current()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])

  if (note)
    return (
      <Do>
        <form
          id="note"
          className="ask"
          onSubmit={e => {
            e.preventDefault()
            void note.keep()
          }}
        >
          <input ref={field} value={note.text} onChange={e => note.write(e.target.value)} maxLength={NOTE_MAX} placeholder="What did you see here?" aria-label="Your note" autoComplete="off" enterKeyHint="done" />
        </form>
        <Main>
          <Btn onPress={note.keep} disabled={!note.text.trim()} doing="Keeping it">
            Keep it
          </Btn>
          <X label="Put the note away" onPress={note.leave} />
        </Main>
      </Do>
    )
  const n = m.all.length
  const { undo } = m
  return (
    <Do>
      {/* A line for each: the tools take up the same room, so the chart doesn't move when you change them. */}
      <p className="aside left two" role="status">
        <span>{m.how}.</span>{' '}
        {m.tool === 'measure' ? (
          <>
            <span className="mouse">With Shift held down it works any time.</span>
            <span className="finger">A tap puts it away.</span>
          </>
        ) : (
          m.whose !== 'account' && <span>{m.whose === 'screen' ? 'This is an example: nothing here is kept.' : 'What you draw stays in this browser.'}</span>
        )}
      </p>
      <Main>
        <Btn onPress={() => pick(null)}>Done</Btn>
        {undo && (
          <Btn soft onPress={undo}>
            Undo
          </Btn>
        )}
        {n > 0 && (
          <Twice soft sure={n > 1 ? `Clear all ${n}` : 'Clear it'} onSure={m.clear} doing="Clearing">
            Clear
          </Twice>
        )}
      </Main>
    </Do>
  )
}
