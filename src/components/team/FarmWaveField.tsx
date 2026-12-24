import { useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { formatCount } from '../advisor/advisor-text'
import { isStepChange } from '../rank-scale'
import { StepTitle } from '../StepTitle'
import { FARM_WAVE_MAX, clampFarmWave } from './team-text'

interface FarmWaveFieldProps {
  lang: Lang
  step: number
  wave: number
  /** The wave of the saved run, when a save is loaded: the default. */
  savedWave: number | null
  defaultWave: number
  onCommit: (wave: number) => void
}

const isArrowStep = (key: string) => key === 'ArrowUp' || key === 'ArrowDown'

/**
 * The wave the team is worked out for. Typed text applies (clamped) on Enter or blur only, as the rank
 * box does; the arrow keys and the spin buttons apply at once.
 */
export function FarmWaveField({ lang, step, wave, savedWave, defaultWave, onCommit }: FarmWaveFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const arrowKeyDown = useRef(false)

  const commitDraft = () => {
    if (draft === null) return
    const value = Number(draft)
    if (draft.trim() !== '' && Number.isFinite(value)) onCommit(clampFarmWave(value))
    setDraft(null)
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value
    const { inputType } = event.nativeEvent as InputEvent
    const stepped = Number(text)
    if (isStepChange(inputType, arrowKeyDown.current) && text.trim() !== '' && Number.isFinite(stepped)) {
      setDraft(null)
      onCommit(clampFarmWave(stepped))
      return
    }
    setDraft(text)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    arrowKeyDown.current = isArrowStep(event.key)
    if (event.key === 'Enter') commitDraft()
  }

  const hint = savedWave === null
    ? t(lang, 'wave.default', { wave: formatCount(defaultWave, lang) })
    : t(lang, 'wave.fromSave', { wave: formatCount(defaultWave, lang) })

  return (
    <section className="step" aria-labelledby="step-wave">
      <StepTitle id="step-wave" number={step} text={t(lang, 'wave.title')} />
      <div className="wave-box">
        <input
          className="wave-number"
          type="number"
          inputMode="numeric"
          min={1}
          max={FARM_WAVE_MAX}
          step={1}
          value={draft ?? String(wave)}
          aria-labelledby="step-wave"
          aria-describedby="wave-hint"
          onChange={onChange}
          onBlur={() => {
            arrowKeyDown.current = false
            commitDraft()
          }}
          onKeyDown={onKeyDown}
          onKeyUp={() => {
            arrowKeyDown.current = false
          }}
        />
        <p className="wave-box__hint" id="wave-hint">
          <span>{t(lang, 'wave.hint')}</span>
          <span>{hint}</span>
        </p>
      </div>
    </section>
  )
}
