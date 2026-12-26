'use client'

import { useState } from 'react'
import { useHx } from '@/components/app/state'
import { Switch, wrong } from '@/components/ui/kit'
import { setCandleTone, useCandleTone } from '@/lib/client/candletone'
import { usePush, useToldOfPractice } from '@/lib/client/push'

/** What this device remembers: night, the colour of the candles, and notifications. They're last: a browser without them has nothing there, and nothing moves. */
export function Switches({ yours }: { yours?: boolean }) {
  const h = useHx()
  const tone = useCandleTone()
  return (
    <div className="flips">
      <Switch on={h.night} onFlip={h.setNight}>
        Night
      </Switch>
      <Switch on={tone === 'colour'} onFlip={on => setCandleTone(on ? 'colour' : 'ink')}>
        Red and green candles
      </Switch>
      {yours && <Notices />}
      {yours && <Practised />}
    </div>
  )
}

/** Its practice trades too: only where notifications are on. */
function Practised() {
  const push = usePush()
  const told = useToldOfPractice()
  const [why, setWhy] = useState<string | null>(null)
  if (push.state !== 'on' || !told.known) return null
  return (
    <Switch on={told.on} onFlip={on => told.turn(on).then(() => setWhy(null), e => setWhy(wrong(e)))} note={why}>
      Its practice trades too
    </Switch>
  )
}

/** When it asks, when it trades, and when a day stops. The browser asks you once, from your press; after a no, only its own settings can undo it. */
function Notices() {
  const push = usePush()
  const [why, setWhy] = useState<string | null>(null)
  if (push.known && push.state === 'unsupported' && !push.needsHomeScreen) return null // this browser can't: there's nothing to switch
  const blocked = push.state === 'denied'
  const flip = (on: boolean) => {
    setWhy(null)
    return (on ? push.enable() : push.disable()).catch(e => setWhy(wrong(e)))
  }
  return (
    <Switch on={push.state === 'on'} onFlip={flip} disabled={!push.known || blocked || push.needsHomeScreen} note={push.needsHomeScreen ? 'Add Nacvik to your Home Screen first.' : blocked ? 'Blocked in this browser’s settings.' : why}>
      Notifications
    </Switch>
  )
}
