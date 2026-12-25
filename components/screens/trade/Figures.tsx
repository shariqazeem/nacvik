import { TextLink } from '@/components/ui/kit'
import type { Fact } from './facts'

/** A line of figures. Its last words can open what's in the loss at the stop, and close it again. */
export function Figures({ fact: { words, opens }, open, onOpen }: { fact: Pick<Fact, 'words' | 'opens'>; open: boolean; onOpen: () => void }) {
  if (!opens) return words
  return (
    <>
      {words.slice(0, -opens.length)}
      <TextLink aria-expanded={open} onPress={onOpen}>
        {opens}
      </TextLink>
    </>
  )
}
