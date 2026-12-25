import { useEffect, useState } from 'react'

/** For what opens smoothly: `there` while it opens, while it's open and until it has closed; `wide` once it may take its room (.fold). */
export function useFold(on: boolean) {
  const [there, setThere] = useState(on)
  const [wide, setWide] = useState(on)
  useEffect(() => {
    if (on) {
      setThere(true)
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setWide(true)))
      return () => cancelAnimationFrame(raf)
    }
    setWide(false)
    const t = setTimeout(() => setThere(false), 380)
    return () => clearTimeout(t)
  }, [on])
  return { there, wide }
}
