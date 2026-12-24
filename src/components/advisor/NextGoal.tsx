import type { CSSProperties } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceGoal } from '../../lib/advisor'
import { goalCoverage, goalStatus, goalText, reachText } from './advisor-text'

interface NextGoalProps {
  lang: Lang
  goals: readonly AdviceGoal[]
  /** Where all buy lists together take the player. */
  reachWave: number
}

function GoalItem({ lang, goal }: { lang: Lang; goal: AdviceGoal }) {
  const status = goalStatus(goal, lang)
  const bar = { '--pct': `${Math.round(goalCoverage(goal) * 100)}%` } as CSSProperties
  return (
    <li className={status.covered ? 'goal is-covered' : 'goal'}>
      <p className="goal__line">
        <span aria-hidden="true">🎯</span> {goalText(goal, lang)}
      </p>
      <p className="goal__status">{status.text}</p>
      {status.covered ? null : <span className="goal__bar" style={bar} aria-hidden="true" />}
    </li>
  )
}

/** Where the buy lists take the player, then best wave + 100 and the next 1000: covered, or what is still missing. */
export function NextGoal({ lang, goals, reachWave }: NextGoalProps) {
  return (
    <section className="panel goals" aria-labelledby="goals-title">
      <h2 className="section-title" id="goals-title">
        {t(lang, 'target.title')}
      </h2>
      <p className="goals__reach">{reachText(reachWave, lang)}</p>
      {goals.length > 0 ? (
        <ul className="goals__list" role="list">
          {goals.map((goal) => (
            <GoalItem key={goal.wave} lang={lang} goal={goal} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}
