import { useRef } from 'react'
import type { CSSProperties, ChangeEvent, KeyboardEvent } from 'react'
import { positionToRank, rankAfterKey, rankToPosition, sliderMax, stopPercent } from './rank-scale'
import type { StepKey } from './rank-scale'

interface RankSliderProps {
  rank: number
  /** Ranks with a tick mark, spread evenly over the track (see rank-scale). */
  stops: readonly number[]
  label: string
  /** Called while the thumb is dragged; the team waits for `onCommit`. */
  onDrag: (rank: number) => void
  onCommit: (rank: number) => void
}

const STEP_KEYS = new Set<string>([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End',
] satisfies StepKey[])

/**
 * Rank slider on a piecewise scale. Dragging only previews the rank; releasing the thumb applies it,
 * so the recommendation is computed once per drag instead of once per pixel. Keys apply at once.
 */
export function RankSlider({ rank, stops, label, onDrag, onCommit }: RankSliderProps) {
  const dragging = useRef(false)
  const latest = useRef(rank)

  const finishDrag = () => {
    if (!dragging.current) return
    dragging.current = false
    onCommit(latest.current)
  }

  const onPointerDown = () => {
    dragging.current = true
    latest.current = rank
    // The thumb can be released outside the slider.
    window.addEventListener('pointerup', finishDrag, { once: true })
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = positionToRank(Number(event.target.value), stops)
    latest.current = next
    if (dragging.current) onDrag(next)
    else onCommit(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!STEP_KEYS.has(event.key)) return
    event.preventDefault()
    onCommit(rankAfterKey(rank, event.key as StepKey, stops))
  }

  const position = rankToPosition(rank, stops)
  const fill = { '--fill': `${(position / sliderMax(stops)) * 100}%` } as CSSProperties

  return (
    <div className="rank-slider">
      <input
        className="rank-slider__input"
        type="range"
        min={0}
        max={sliderMax(stops)}
        step={1}
        value={position}
        style={fill}
        aria-label={label}
        aria-valuetext={String(rank)}
        onChange={onChange}
        onPointerDown={onPointerDown}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onBlur={finishDrag}
        onKeyDown={onKeyDown}
      />
      <ol className="rank-slider__ticks" aria-hidden="true">
        {stops.map((stop, index) => (
          <li
            key={stop}
            className={stop <= rank ? 'rank-slider__tick is-open' : 'rank-slider__tick'}
            style={{ left: `${stopPercent(index, stops)}%` }}
          >
            {stop}
          </li>
        ))}
      </ol>
    </div>
  )
}
