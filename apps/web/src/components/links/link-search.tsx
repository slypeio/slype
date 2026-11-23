import { SearchInput } from "@underpin/ui/search-input"
import { useEffect, useEffectEvent, useState } from "react"

/** How long the typing pauses before a search reaches the URL and the API. */
const SEARCH_DELAY_MS = 200

interface LinkSearchProps {
  /** The search the URL holds. */
  value: string
  onValueChange: (value: string) => void
}

/**
 * The search above the link list. Every search runs the list, so it waits for a pause in the
 * typing. Clearing it applies at once.
 */
export function LinkSearch({ value, onValueChange }: LinkSearchProps) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const [written, setWritten] = useState(value)

  // A search changed from outside (Back, clearing the filters) replaces the text. One this field
  // wrote itself does not, so a word typed since its last pause stays, trailing space included.
  if (value !== seen) {
    setSeen(value)

    if (value !== written.trim()) {
      setText(value)
      setWritten(value)
    }
  }

  // Read as an event, so a new callback from the caller does not restart the pause.
  const write = useEffectEvent((next: string) => {
    setWritten(next)
    onValueChange(next.trim())
  })

  useEffect(() => {
    if (text === written) {
      return
    }

    const timer = setTimeout(() => write(text), text ? SEARCH_DELAY_MS : 0)

    return () => clearTimeout(timer)
  }, [text, written])

  return (
    <SearchInput
      value={text}
      placeholder="Search links"
      aria-label="Search links"
      maxLength={200}
      onValueChange={setText}
    />
  )
}
