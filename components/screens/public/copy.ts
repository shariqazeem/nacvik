import { tell } from '@/components/ui/kit'

/**
 * Gives you a link to send: a phone opens its own sheet, anything else puts it on the clipboard and says so. Where the
 * browser won't let it, it says that, and the link is on the page to copy by hand.
 */
export async function send(url: string, title: string): Promise<void> {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ url, title })
    await navigator.clipboard.writeText(url)
    tell('Copied.', 'ok')
  } catch (e) {
    // The sheet was closed: nothing to say.
    if (e instanceof DOMException && e.name === 'AbortError') return
    tell('Your browser didn’t copy it. Select the link and copy it.')
  }
}

/** A link as it's read: without https://. */
export const plain = (url: string) => url.replace(/^https?:\/\//, '')
