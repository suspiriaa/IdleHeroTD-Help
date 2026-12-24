import { Fragment, useState } from 'react'
import { t } from '../i18n'
import type { Lang } from '../i18n'
import type { TeamSynergy } from '../lib/team-view'
import { EffectIcon } from './EffectIcon'
import { effectName, formatAmount } from './effect-text'
import { iconForEffect, splitByGoal } from './format'
import type { GoalKey } from './format'
import { HeroHead } from './HeroHead'

/** A card's synergy; a synergy of the search names the hero whose slot lists it. */
export type CardSynergy = TeamSynergy & { ownerId?: string }

interface SynergyCardsProps {
  lang: Lang
  goal: GoalKey
  synergies: readonly CardSynergy[]
  nameById: ReadonlyMap<string, string>
  selectedId: string | null
  onSelect: (synergyId: string) => void
  /** Called when collapsing the extra cards hides the selected one. */
  onHideSelected: () => void
}

interface SynergyCardProps {
  lang: Lang
  synergy: CardSynergy
  isGoal: boolean
  nameById: ReadonlyMap<string, string>
  isSelected: boolean
  onSelect: (synergyId: string) => void
}

const HEAD_SIZE = 48
const ICON_SIZE = 26

function cardClass(isGoal: boolean, memberCount: number) {
  const classes = ['syn-card']
  if (isGoal) classes.push('is-goal')
  if (memberCount >= 4) classes.push('is-crowded')
  return classes.join(' ')
}

/** A synergy in the layout of the game's own card: member heads joined by "+", the effect, the scope. */
function SynergyCard({ lang, synergy, isGoal, nameById, isSelected, onSelect }: SynergyCardProps) {
  const icon = iconForEffect(synergy.effectKey)
  return (
    <li className="syn-grid__item">
      <button
        type="button"
        className={cardClass(isGoal, synergy.heroIds.length)}
        aria-pressed={isSelected}
        onClick={() => onSelect(synergy.id)}
      >
        {synergy.count > 1 ? <span className="count-badge syn-card__count">×{synergy.count}</span> : null}
        <span className="syn-card__heads">
          {synergy.heroIds.map((heroId, index) => {
            const name = nameById.get(heroId) ?? heroId
            return (
              <Fragment key={heroId}>
                {index > 0 ? (
                  <span className="syn-card__plus" aria-hidden="true">
                    +
                  </span>
                ) : null}
                <span className="syn-member">
                  <HeroHead
                    head={synergy.heads[index] ?? null}
                    name={name}
                    size={HEAD_SIZE}
                    className="syn-member__head"
                  />
                  {/* Game names are English; lang keeps uppercase from turning i into a dotted İ. */}
                  <span className="syn-member__name" lang="en" aria-hidden="true">
                    {name}
                  </span>
                </span>
              </Fragment>
            )
          })}
        </span>
        <span className="syn-card__effect">
          <span className="syn-card__amount">
            {formatAmount(synergy.amount, synergy.effectToken, synergy.effectKey, lang)}
          </span>
          {icon ? <EffectIcon icon={icon} size={ICON_SIZE} /> : null}
          <span className="syn-card__name">{effectName(synergy.label, synergy.effectToken, lang)}</span>
        </span>
        <span className={`syn-card__scope syn-card__scope--${synergy.scope}`}>
          ({t(lang, `scope.${synergy.scope}`)})
        </span>
        {synergy.ownerId ? (
          <span className="syn-card__owner">
            {t(lang, 'synergy.ownerLabel')} <span lang="en">{nameById.get(synergy.ownerId) ?? synergy.ownerId}</span>
          </span>
        ) : null}
      </button>
    </li>
  )
}

export function SynergyCards(props: SynergyCardsProps) {
  const { lang, goal, synergies, nameById, selectedId, onSelect, onHideSelected } = props
  const [expanded, setExpanded] = useState(false)
  const { goalCards, rest } = splitByGoal(synergies, goal)

  const toggle = () => {
    if (expanded && rest.some((synergy) => synergy.id === selectedId)) onHideSelected()
    setExpanded(!expanded)
  }

  const card = (synergy: CardSynergy) => (
    <SynergyCard
      key={synergy.id}
      lang={lang}
      synergy={synergy}
      isGoal={synergy.effectKey === goal}
      nameById={nameById}
      isSelected={synergy.id === selectedId}
      onSelect={onSelect}
    />
  )

  return (
    <section className="synergies" aria-labelledby="synergies-title">
      <h2 className="section-title" id="synergies-title">
        <EffectIcon icon="synergy" size={30} />
        {t(lang, 'synergies.title')}
        <span className="section-title__count">{synergies.length}</span>
      </h2>
      {goalCards.length > 0 ? <ul className="syn-grid">{goalCards.map(card)}</ul> : null}
      {rest.length > 0 ? (
        <>
          <button
            type="button"
            className="syn-more"
            aria-expanded={expanded}
            aria-controls="synergies-rest"
            onClick={toggle}
          >
            {expanded ? t(lang, 'synergies.less') : t(lang, 'synergies.more', { count: rest.length })}
          </button>
          <ul className="syn-grid syn-grid--rest" id="synergies-rest" hidden={!expanded}>
            {rest.map(card)}
          </ul>
        </>
      ) : null}
    </section>
  )
}
