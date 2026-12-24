import type { CSSProperties } from 'react'
import { mapData } from '../../app-data'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { Factor } from '../../lib/team-eval/factors'
import type { Goal } from '../../lib/team-eval/types'
import { EffectIcon } from '../EffectIcon'
import { iconForEffect } from '../format'
import { HeroHead } from '../HeroHead'
import { factorImpactText, factorKind, factorText, isWarningFactor, shownFactors } from './team-text'
import type { TeamNames } from './team-text'

interface FactorCardsProps {
  lang: Lang
  goal: Goal
  factors: ReadonlyArray<Factor>
  names: TeamNames
}

const HEAD_SIZE = 36
const ICON_SIZE = 30
/** The bar of the smallest factor never shrinks below this share of the largest. */
const MIN_BAR_PCT = 6

/** The hero a factor is about: the skill's hero, the style's only hero, or the synergy's owner. */
function heroOf(factor: Factor, names: TeamNames): string | null {
  const { params } = factor
  if (typeof params.heroId === 'string') return params.heroId
  if (factorKind(factor.id) === 'synergy' && typeof params.synergyId === 'string') return names.synergyOwner(params.synergyId)
  return null
}

function FactorIcon({ factor, goal, names }: { factor: Factor; goal: Goal; names: TeamNames }) {
  const heroId = heroOf(factor, names)
  if (heroId) {
    const head = Object.hasOwn(mapData.heroes, heroId) ? mapData.heroes[heroId].head || null : null
    return <HeroHead head={head} name={names.hero(heroId) ?? heroId} size={HEAD_SIZE} className="factor__head" />
  }
  const icon = iconForEffect(goal)
  const kind = factorKind(factor.id)
  if (icon && (kind === 'superProc' || kind === 'ultraProc')) return <EffectIcon icon={icon} size={ICON_SIZE} />
  return (
    <span className="factor__glyph" aria-hidden="true">
      {isWarningFactor(factor.id) ? '!' : kind === 'style' ? '⚔' : '✦'}
    </span>
  )
}

/** Up to 5 inputs that move the best team's yield most (those that would read ×1 are left out), each with how much the yield owes it. */
export function FactorCards({ lang, goal, factors: all, names }: FactorCardsProps) {
  const factors = shownFactors(all)
  if (factors.length === 0) return null
  const largest = Math.max(...factors.map((factor) => Math.abs(factor.impactLog10)))
  return (
    <section className="factors" aria-labelledby="factors-title">
      <h2 className="section-title" id="factors-title">
        {t(lang, 'factors.title')}
      </h2>
      <ol className="factors__list">
        {factors.map((factor) => {
          const share = largest > 0 ? (100 * Math.abs(factor.impactLog10)) / largest : 0
          const bar = { '--bar': `${Math.max(MIN_BAR_PCT, share)}%` } as CSSProperties
          return (
            <li key={factor.id} className={factor.impactLog10 < 0 ? 'factor is-down' : 'factor'}>
              <FactorIcon factor={factor} goal={goal} names={names} />
              <span className="factor__text">{factorText(factor, names, lang)}</span>
              <span className="factor__impact">{factorImpactText(factor.impactLog10, lang)}</span>
              <span className="factor__bar" style={bar} aria-hidden="true" />
            </li>
          )
        })}
      </ol>
      <p className="factors__legend">{t(lang, 'factors.legend')}</p>
    </section>
  )
}
