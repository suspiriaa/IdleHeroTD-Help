import { useMemo, useState } from 'react'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import { humanizeStyle } from './format'
import { openStyles, rankStops, synergyTier } from './rank-scale'
import { RankNumber } from './RankNumber'
import { RankSlider } from './RankSlider'
import { StepTitle } from './StepTitle'

interface RankPickerProps {
  lang: Lang
  /** The number of the step in the setup panel. */
  step: number
  rank: number
  onRankChange: (rank: number) => void
  level: number
  levels: readonly number[]
  onLevelChange: (level: number) => void
  /** Ranks at which a new synergy tier opens. */
  rankOptions: readonly number[]
  /** Combat style -> hero rank that unlocks it. */
  styleUnlockRanks: Readonly<Record<string, number>>
}

export function RankPicker(props: RankPickerProps) {
  const { lang, step, rank, onRankChange, level, levels, onLevelChange, rankOptions, styleUnlockRanks } = props
  // Rank shown while the slider thumb is dragged; null once it is released.
  const [dragged, setDragged] = useState<number | null>(null)
  const stops = useMemo(() => rankStops(rankOptions), [rankOptions])

  const shown = dragged ?? rank
  const tier = synergyTier(rankOptions, shown)
  const styles = openStyles(styleUnlockRanks, shown)
  const topStyle = styles.top ? humanizeStyle(styles.top) : '–'
  const commit = (next: number) => {
    setDragged(null)
    onRankChange(next)
  }

  return (
    <section className="step" aria-labelledby="step-rank">
      <StepTitle id="step-rank" number={step} text={t(lang, 'rank.title')} />
      <div className="rank-box">
        <div className="rank-box__head">
          <RankNumber rank={shown} label={t(lang, 'rank.title')} onCommit={commit} />
          <p className="rank-box__unlocks">
            <span>{t(lang, 'rank.tier', { tier: tier ?? '–' })}</span>
            <span>{t(lang, 'rank.styles', { count: styles.count, top: topStyle })}</span>
          </p>
        </div>
        <RankSlider rank={shown} stops={stops} label={t(lang, 'rank.title')} onDrag={setDragged} onCommit={commit} />
        <label className="level-field">
          <span className="level-field__label">{t(lang, 'level.title')}</span>
          <select
            className="level-field__select"
            value={level}
            onChange={(event) => onLevelChange(Number(event.target.value))}
          >
            {levels.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  )
}
