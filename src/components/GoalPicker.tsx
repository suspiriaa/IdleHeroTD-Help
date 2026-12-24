import { t } from '../i18n'
import type { Lang } from '../i18n'
import { EffectIcon } from './EffectIcon'
import { GOALS, iconForEffect } from './format'
import type { GoalKey } from './format'
import { StepTitle } from './StepTitle'

interface GoalPickerProps {
  lang: Lang
  goal: GoalKey
  onChange: (goal: GoalKey) => void
}

export function GoalPicker({ lang, goal, onChange }: GoalPickerProps) {
  return (
    <section className="step" aria-labelledby="step-goal">
      <StepTitle id="step-goal" number={1} text={t(lang, 'goal.title')} />
      <div className="goal-grid" role="group" aria-labelledby="step-goal">
        {GOALS.map((key) => {
          const icon = iconForEffect(key)
          return (
            <button
              key={key}
              type="button"
              className="goal-tile"
              aria-pressed={key === goal}
              onClick={() => onChange(key)}
            >
              {icon ? <EffectIcon icon={icon} size={52} /> : null}
              <span className="goal-tile__label">{t(lang, `goal.${key}`)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
