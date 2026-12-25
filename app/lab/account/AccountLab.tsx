'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Account } from '@/components/screens/account/Account'
import { Stage } from '@/components/stage'

/** The new Account. A check can ask it to read everything again at once (`lab:again`), and until the frame has the stage it brings its own. */
export function AccountLab() {
  const qc = useQueryClient()
  const [place, setPlace] = useState<Element | null>(null)
  useEffect(() => {
    const el = document.querySelector('.nv .stage')
    if (el && !el.childElementCount) setPlace(el)
    const again = () => void qc.invalidateQueries()
    window.addEventListener('lab:again', again)
    return () => window.removeEventListener('lab:again', again)
  }, [qc])
  return (
    <>
      <Account />
      {place && createPortal(<Stage />, place)}
    </>
  )
}
