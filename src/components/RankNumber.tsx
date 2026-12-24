import { useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import { RANK_MAX, RANK_MIN, clampRank, isStepChange } from './rank-scale'

interface RankNumberProps {
  rank: number
  label: string
  onCommit: (rank: number) => void
}

const isArrowStep = (key: string) => key === 'ArrowUp' || key === 'ArrowDown'

/**
 * Exact rank entry. Typed text is applied (clamped) on Enter or blur only, so typing "1000" does not
 * recompute for 1, 10 and 100 on the way. Stepping with the arrow keys or the spin buttons applies at once.
 */
export function RankNumber({ rank, label, onCommit }: RankNumberProps) {
  // Text typed into the field and not applied yet; null shows the current rank.
  const [draft, setDraft] = useState<string | null>(null)
  const arrowKeyDown = useRef(false)

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value
    const { inputType } = event.nativeEvent as InputEvent
    const stepped = Number(text)
    if (isStepChange(inputType, arrowKeyDown.current) && text.trim() !== '' && Number.isFinite(stepped)) {
      setDraft(null)
      onCommit(clampRank(stepped))
      return
    }
    setDraft(text)
  }

  const commitDraft = () => {
    if (draft === null) return
    const value = Number(draft)
    if (draft.trim() !== '' && Number.isFinite(value)) onCommit(clampRank(value))
    setDraft(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    arrowKeyDown.current = isArrowStep(event.key)
    if (event.key === 'Enter') commitDraft()
  }

  const onKeyUp = () => {
    arrowKeyDown.current = false
  }

  const onBlur = () => {
    arrowKeyDown.current = false
    commitDraft()
  }

  return (
    <input
      className="rank-number"
      type="number"
      inputMode="numeric"
      min={RANK_MIN}
      max={RANK_MAX}
      step={1}
      value={draft ?? String(rank)}
      aria-label={label}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    />
  )
}
