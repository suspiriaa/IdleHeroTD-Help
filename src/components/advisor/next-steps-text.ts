// The lines of the "what to do now" section, pure: a step's title, what it unlocks or needs, its cost, its gain
// as a factor; an ascension gate; a weekly task with its map or hero. Numbers follow the guide's formatting
// (advisor-text.ts).
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { StepTime } from '../../lib/next-steps/times'
import type { AscensionGate, Step, StepGain, WeeklyTask } from '../../lib/next-steps/types'
import { humanizeStyle } from '../format'
import { formatAmountLog10, formatCount, formatFactorLog10 } from './advisor-text'
import { WEEKLY_TASK_NAMES } from './next-steps-names'

/** A gain below this (log10, a factor 1.001) is no change the section shows. */
const SHOWN_GAIN_LOG10 = 0.0005

/** True for a gain too small to show (a factor within 1.001 of 1), or one the calculation cannot measure. */
export const isNoGain = (gain: StepGain): boolean => gain.unmeasurable === true || Math.abs(gain.gainLog10) < SHOWN_GAIN_LOG10

/** The gain as a factor ("×1,35", "×2,0e41"); "no change" for a gain the calculation does not see. */
export function gainText(gain: StepGain, lang: Lang): string {
  if (gain.unmeasurable) return t(lang, 'next.gainUnmeasurable')
  if (isNoGain(gain)) return t(lang, 'next.gainNone')
  return `×${formatFactorLog10(gain.gainLog10, lang)}`
}

/** The step's title: the level, rank or mastery level before and after. */
export function stepTitle(step: Step, lang: Lang): string {
  const vars = { from: formatCount(step.from, lang), to: formatCount(step.to, lang) }
  if (step.kind === 'milestone') return t(lang, 'next.milestone', vars)
  if (step.kind === 'rank') return t(lang, 'next.rank', vars)
  return t(lang, 'next.mastery', vars)
}

/** What the step brings or needs: the milestone's effect, the styles and synergy tier, the rank a mastery level needs. */
export function stepDetail(step: Step, heroRank: number, lang: Lang): string {
  if (step.kind === 'milestone') return t(lang, 'next.milestoneDetail', { effect: step.milestoneEffect ?? '' })
  if (step.kind === 'rank') {
    const styles = (step.unlocksStyles ?? []).map(humanizeStyle).join(', ')
    if (styles && step.unlocksTier) return t(lang, 'next.rankStylesTier', { styles })
    return styles ? t(lang, 'next.rankStyles', { styles }) : t(lang, 'next.rankTier')
  }
  const rank = formatCount(step.rankNeeded ?? 0, lang)
  return heroRank >= (step.rankNeeded ?? 0) ? t(lang, 'next.masteryRankMet', { rank }) : t(lang, 'next.masteryRankNeeded', { rank })
}

/** A step the player cannot take yet: a mastery level whose rank is not reached, a milestone whose gold is above the balance. */
export function isBlocked(step: Step, heroRank: number, goldBalanceLog10: number): boolean {
  if (step.kind === 'mastery') return heroRank < (step.rankNeeded ?? 0)
  return step.kind === 'milestone' && step.goldLog10 !== null && step.goldLog10 > goldBalanceLog10
}

/** What the step costs: the gold of a milestone's levels against the balance, or why there is no cost. */
export function costText(step: Step, goldBalanceLog10: number, lang: Lang): string {
  if (step.kind !== 'milestone') return t(lang, 'next.noCost')
  if (step.goldLog10 === null) return t(lang, 'next.notPlaced')
  return t(lang, 'next.cost', { cost: formatAmountLog10(step.goldLog10, lang), balance: formatAmountLog10(goldBalanceLog10, lang) })
}

const MINUTES_PER_HOUR = 60
const HOURS_PER_DAY = 24
/** Past this a time reads "> 1 year": the rates it rests on change long before (gold per kill grows with the wave). */
const MAX_SHOWN_HOURS = 365 * HOURS_PER_DAY

/**
 * A duration in hours: "45 min", "2 h 10 min", "3 d 4 h" (whole minutes, whole hours past a day); "< 1 min" below a
 * minute, "> 1 year" past a year.
 */
export function durationText(hours: number, lang: Lang): string {
  if (hours * MINUTES_PER_HOUR < 1) return t(lang, 'time.lessThanMinute')
  if (hours > MAX_SHOWN_HOURS) return t(lang, 'time.overYear')
  const minutes = Math.round(hours * MINUTES_PER_HOUR)
  if (minutes < MINUTES_PER_HOUR) return t(lang, 'time.minutes', { m: formatCount(minutes, lang) })
  const wholeHours = Math.floor(minutes / MINUTES_PER_HOUR)
  if (wholeHours < HOURS_PER_DAY) return t(lang, 'time.hoursMinutes', { h: formatCount(wholeHours, lang), m: formatCount(minutes % MINUTES_PER_HOUR, lang) })
  return t(lang, 'time.daysHours', { d: formatCount(Math.floor(wholeHours / HOURS_PER_DAY), lang), h: formatCount(wholeHours % HOURS_PER_DAY, lang) })
}

/** The time line of a step: how long it takes at the rate it names, or why there is no time. */
export function stepTimeText(time: StepTime, lang: Lang): string {
  if (time.kind === 'now') return t(lang, 'next.time.now')
  if (time.kind === 'newWavesOnly') return t(lang, 'next.time.newWavesOnly')
  if (time.kind === 'noKills') return t(lang, 'next.time.noKills')
  if (time.kind === 'noRate') return t(lang, `next.time.noRate.${time.rate}`)
  const key = `next.time.${time.rate}${time.basis === 'current' ? 'Current' : 'Best'}` as const
  const duration = durationText(time.hours, lang)
  // "≈" only before a counted time, not before the bounds "< 1 min" and "> 1 year".
  const counted = time.hours * MINUTES_PER_HOUR >= 1 && time.hours <= MAX_SHOWN_HOURS
  return t(lang, key, { time: counted ? `≈ ${duration}` : duration })
}

/** One ascension gate with where the account stands. */
export function gateText(gate: AscensionGate, lang: Lang, names: { hero: string; heroes: string; rank: number }): string {
  const vars = { current: formatCount(gate.current, lang), required: formatCount(gate.required, lang), hero: names.hero, heroes: names.heroes, rank: formatCount(names.rank, lang) }
  return t(lang, `next.gate.${gate.id}`, vars)
}

/** A weekly task: its name with the map or hero its param names, its progress and whether it is done. */
export function weeklyText(task: WeeklyTask, lang: Lang, paramName: string | null): { name: string; progress: string; done: boolean } {
  const base = WEEKLY_TASK_NAMES[task.task]?.[lang] ?? task.task
  return {
    name: paramName ? t(lang, 'next.weeklyParam', { task: base, param: paramName }) : base,
    progress: t(lang, 'next.weeklyProgress', { current: formatCount(task.current, lang), required: formatCount(task.required, lang) }),
    done: task.current >= task.required,
  }
}
