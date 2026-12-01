/**
 * Archivo for share images, fetched from Google Fonts on first use and kept in memory (the image renderer
 * needs TTF). If it can't be had, the image falls back to the renderer's own font rather than failing,
 * and the next image tries again.
 */
const cache = new Map<number, Promise<ArrayBuffer | null>>()

export function archivo(weight: 500 | 800 | 900): Promise<ArrayBuffer | null> {
  const had = cache.get(weight)
  if (had) return had
  const p = (async () => {
    try {
      const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Archivo:wght@${weight}`, { signal: AbortSignal.timeout(5000) })).text()
      const url = css.match(/url\((https:[^)]+\.ttf)\)/)?.[1]
      if (!url) throw new Error('no ttf')
      return await (await fetch(url, { signal: AbortSignal.timeout(8000) })).arrayBuffer()
    } catch {
      cache.delete(weight)
      return null
    }
  })()
  cache.set(weight, p)
  return p
}

export async function archivoFonts() {
  const [a, b, c] = await Promise.all([archivo(500), archivo(800), archivo(900)])
  return [
    ...(a ? [{ name: 'Archivo', data: a, weight: 500 as const, style: 'normal' as const }] : []),
    ...(b ? [{ name: 'Archivo', data: b, weight: 800 as const, style: 'normal' as const }] : []),
    ...(c ? [{ name: 'Archivo', data: c, weight: 900 as const, style: 'normal' as const }] : []),
  ]
}
