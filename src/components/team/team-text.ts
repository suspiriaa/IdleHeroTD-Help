// Text of the team builder's result: the farm wave default, yields (log10) written the way the game
// writes big numbers, the "±" of a simulated yield, the pointer from a quick no-clear answer to the deep
// search, the "why" line of every factor the evaluator gives, the comparison of the player's best preset
// with the search's pick and the fixed texts of a preset that cannot be read. Pure: no data files, no
// state; names come in through `TeamNames`.
import { t } from '../../i18n'
import type { Lang, MessageKey } from '../../i18n'
import { formatLog10 } from '../../lib/economy/log-number'
import type { Factor } from '../../lib/team-eval/factors'
import { LOG10_ZERO } from '../../lib/team-eval/log10'
import type { Goal } from '../../lib/team-eval/types'
import type { ComparedEntry, ComparedTeam, InvalidPreset, NoRecommendationReason, PresetProblem, SearchResult, SimScore } from '../../lib/team-search/types'
import type { EffectTag } from '../../lib/types'
import { NUMBER_LOCALE, formatCount, formatFactorLog10 } from '../advisor/advisor-text'
import { effectName, formatAmount } from '../effect-text'
import { humanizeStyle } from '../format'
import type { SearchMode } from './search-plan'

/** The reference wave without a save. */
export const DEFAULT_FARM_WAVE = 1000
/** The highest wave the farm wave box takes: a bound of this page's input, not a value of the game. */
export const FARM_WAVE_MAX = 1_000_000

const NO_VALUE = '—'
/** Yields below this (log10 of 100) keep three significant digits; larger ones are written as the game writes them. */
const SIGNIFICANT_BELOW_LOG10 = 2
/** Yields below this (log10 of 0.001) are written as mantissa and exponent. */
const TINY_BELOW_LOG10 = -3
const SIGNIFICANT_DIGITS = 3
/** A percentage from this on is written whole, below it with one decimal. */
const WHOLE_PERCENT_FROM = 10
/** A percentage below this is "less than" it. */
const SMALLEST_PERCENT = 0.1
/** From double on, a difference is written as a factor and a spread as the range of the runs. */
const FACTOR_FROM = 2

/** Names the texts need, from the game data. */
export interface TeamNames {
  /** The hero's name (game names stay English); null for an id the data does not have. */
  hero: (heroId: string) => string | null
  /** The owner hero of an owned synergy; null for an id the data does not have. */
  synergyOwner: (synergyId: string) => string | null
  /** The game's label, token and tag of a synergy effect name (`expSuperAmount_global`); null when unknown. */
  effect: (effectName: string) => { label: string; token: string; tag: EffectTag } | null
}

// ---- Farm wave ----

/** The reference wave a screen starts with: the wave of the saved run (at least the first), else 1000. */
export function defaultFarmWave(currentWave: number | null): number {
  if (currentWave === null) return DEFAULT_FARM_WAVE
  return Math.max(1, Math.round(currentWave))
}

/**
 * The wave of the saved run the farm wave starts at: only while the search runs with the save's account
 * ("With my account" on); a new account cannot reach it, so with the switch off the default applies.
 */
export const saveWaveFor = (currentWave: number | null, withSave: boolean): number | null => (withSave ? currentWave : null)

/** A typed farm wave as a whole wave from 1 to FARM_WAVE_MAX. */
export const clampFarmWave = (value: number): number => Math.min(FARM_WAVE_MAX, Math.max(1, Math.round(value)))

// ---- Numbers ----

const decimals = (value: number, digits: number, lang: Lang): string =>
  new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: digits }).format(value)

function mantissaForm(log10: number, lang: Lang): string {
  let exponent = Math.floor(log10)
  let mantissa = Math.round(10 ** (log10 - exponent) * 10) / 10
  if (mantissa >= 10) {
    mantissa /= 10
    exponent += 1
  }
  return `${new Intl.NumberFormat(NUMBER_LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mantissa)}e${exponent}`
}

/**
 * A yield given as log10, the way the game writes big numbers: from 100 on as formatLog10 ("123.456",
 * "1,2e6"), below it with three significant digits ("3,46"), below 0.001 as "1,5e-7". No yield is "0";
 * NaN and +Infinity are '—'.
 */
export function formatYieldLog10(log10: number, lang: Lang): string {
  if (Number.isNaN(log10) || log10 === Infinity) return NO_VALUE
  if (log10 <= LOG10_ZERO) return '0'
  if (log10 >= SIGNIFICANT_BELOW_LOG10) return formatLog10(log10, lang)
  if (log10 < TINY_BELOW_LOG10) return mantissaForm(log10, lang)
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumSignificantDigits: SIGNIFICANT_DIGITS }).format(10 ** log10)
}

/** A multiplier: two decimals below 10, one below 1000, whole from there ("×1,26", "×12,5", "×10.239"). */
const multiplierText = (value: number, lang: Lang): string => decimals(value, value < 10 ? 2 : value < 1000 ? 1 : 0, lang)

/** A percentage: whole from 10 on, one decimal below. */
const percentText = (pct: number, lang: Lang): string => decimals(pct, pct >= WHOLE_PERCENT_FROM ? 0 : 1, lang)

/**
 * How far one run of the simulation strays: "±12%" for half the ratio of the highest to the lowest run
 * either side, or the range of the runs ("1,0e6–1,0e7") from double on. Nothing when no run was played
 * (the dps goal: the value is the formula's) or when every run yielded nothing.
 */
export function spreadText(score: Pick<SimScore, 'runs' | 'rangeLog10'>, lang: Lang): string {
  const [low, high] = score.rangeLog10
  if (score.runs === 0 || high <= LOG10_ZERO) return ''
  const half = 10 ** ((high - low) / 2)
  if (!(half < FACTOR_FROM)) return `${formatYieldLog10(low, lang)}–${formatYieldLog10(high, lang)}`
  return t(lang, 'spread.pct', { pct: percentText((half - 1) * 100, lang) })
}

const MS_PER_SECOND = 1000

/** The time of a running search: elapsed seconds with one decimal out of the whole budget ("2,1 / 4 sn"). */
export function searchTimeText(elapsedMs: number, budgetMs: number, lang: Lang): string {
  const elapsed = new Intl.NumberFormat(NUMBER_LOCALE[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(elapsedMs / MS_PER_SECOND)
  return t(lang, 'search.time', { elapsed, budget: decimals(budgetMs / MS_PER_SECOND, 0, lang) })
}

/** The yield over the yield without one input: "×2,35", "×0,8", "×100.000". */
export const factorImpactText = (impactLog10: number, lang: Lang): string => `×${formatFactorLog10(impactLog10, lang)}`

// ---- Search status ----

/** Some of the side-by-side searches could not finish: how many, and that the result is the others'. */
export const partialText = (failed: number, total: number, lang: Lang): string => t(lang, 'search.partial', { failed, total })

export interface DoneInput {
  noRecommendation: boolean
  /** Why there is no team to recommend (the search result's noRecommendationReason). */
  reason?: string | null
  yieldLog10: number
  goal: Goal
}

/** What a screen reader hears once a search is done: the yield, or the no-team line with its cause. */
export function doneText(done: DoneInput, lang: Lang): string {
  const what = done.noRecommendation ? noRecommendationText(done.reason ?? null, lang) : `${formatYieldLog10(done.yieldLog10, lang)} ${yieldUnit(done.goal, lang)}`
  return t(lang, 'search.done', { what })
}

// ---- Yield card ----

const UNIT_KEYS: Readonly<Record<Goal, MessageKey>> = {
  dps: 'yield.unit.dps', gold: 'yield.unit.gold', energy: 'yield.unit.energy', exp: 'yield.unit.exp',
}

export const yieldUnit = (goal: Goal, lang: Lang): string => t(lang, UNIT_KEYS[goal])

const NO_RECOMMENDATION_KEYS: Readonly<Record<NoRecommendationReason, MessageKey>> = {
  noHeroes: 'yield.none.noHeroes', overflow: 'yield.none.overflow', noYield: 'yield.none.noYield', noClear: 'yield.none',
}

/** Why there is no team to recommend; a cause this site does not know, or none, gets the farm-wave line. */
export const noRecommendationText = (reason: string | null, lang: Lang): string =>
  t(lang, reason !== null && Object.hasOwn(NO_RECOMMENDATION_KEYS, reason) ? NO_RECOMMENDATION_KEYS[reason as NoRecommendationReason] : 'yield.none')

/** Whether the team clears the reference wave in the game's offline clear test. */
export const clearText = (clears: boolean, wave: number, lang: Lang): string =>
  t(lang, clears ? 'yield.clears' : 'yield.fails', { wave: formatCount(wave, lang) })

/** No team the search found clears the reference wave: the one shown is the best of those that do not. */
export const noClearText = (wave: number, lang: Lang): string => t(lang, 'yield.noClear', { wave: formatCount(wave, lang) })

/** What the pointer to the deep search needs to know of the shown result, the screen and the search in progress. */
export interface DeepHintInput {
  /** The finished search the card shows: its key (the settings it answers), its mode and the flags of its result. */
  shown: { key: string; mode: SearchMode; result: Pick<SearchResult, 'noClear' | 'noRecommendation' | 'noRecommendationReason'> }
  /** The key of the settings now on the screen: the deep button searches for these. */
  currentKey: string
  /** The search in progress, if any. */
  running: { key: string; mode: SearchMode } | null
}

/** The shown team does not pass the farm wave, or no team reaches it; the other causes of no team are not about depth. */
const isNoClearAnswer = ({ noClear, noRecommendation, noRecommendationReason }: DeepHintInput['shown']['result']): boolean =>
  noRecommendation ? noRecommendationReason === 'noClear' : noClear

/** The best team yields nothing for a cause the deep search cannot change (no hero, overflow, no damage). */
const isOtherCause = ({ noRecommendation, noRecommendationReason }: DeepHintInput['shown']['result']): boolean =>
  noRecommendation && noRecommendationReason !== 'noClear'

/**
 * One line that points a quick answer to the deep search, by its button's label: near the wall when the team
 * does not pass the farm wave (or no team reaches it), else that the quick answer can be improved on (the
 * quick walk's depth follows the machine's load: on the first screen a busy machine stopped at a quarter of
 * what the deep search finds). Null when it does not apply: a deep answer, a cause the deep search cannot
 * change, a result for settings no longer on the screen, or a deep search for these settings already running.
 */
export function deepHintText({ shown, currentKey, running }: DeepHintInput, lang: Lang): string | null {
  if (shown.mode !== 'fast' || shown.key !== currentKey || isOtherCause(shown.result)) return null
  if (running !== null && running.mode === 'deep' && running.key === currentKey) return null
  const key = isNoClearAnswer(shown.result) ? 'yield.deepHint' : 'yield.deepHintStronger'
  return t(lang, key, { button: t(lang, 'search.deepLabel') })
}

const BOSS_KEYS: Readonly<Record<string, { boss: MessageKey; goal: Goal }>> = {
  'boss:expBoss': { boss: 'boss.expBoss', goal: 'exp' },
  'boss:goldBoss': { boss: 'boss.goldBoss', goal: 'gold' },
  'boss:energyBoss': { boss: 'boss.energyBoss', goal: 'energy' },
}

/**
 * The timed boss of the goal, outside the yield (goals.ts info: what one kill of the trainer, the gold
 * boss or the energy boss pays the team); null without such a line or when it pays nothing.
 */
export function bossNoteText(yieldInfo: { goal: Goal; info: ReadonlyArray<{ id: string; valueLog10: number }> }, lang: Lang): string | null {
  const line = yieldInfo.info.find((entry) => Object.hasOwn(BOSS_KEYS, entry.id) && BOSS_KEYS[entry.id].goal === yieldInfo.goal)
  if (!line || !(line.valueLog10 > LOG10_ZERO)) return null
  const { boss, goal } = BOSS_KEYS[line.id]
  return t(lang, 'yield.bossNote', { amount: formatYieldLog10(line.valueLog10, lang), what: t(lang, NOUN_KEYS[goal]), boss: t(lang, boss) })
}

/** The yield averages over every enemy shield, the shield of the farm wave not being known. */
export const shieldNoteText = (lang: Lang): string => t(lang, 'yield.shieldNote')

// ---- Factors ----

const GOAL_TITLES: Readonly<Record<Goal, MessageKey>> = { dps: 'goal.dps', gold: 'goal.gold', energy: 'goal.energy', exp: 'goal.exp' }

const isGoal = (value: unknown): value is Goal => typeof value === 'string' && Object.hasOwn(GOAL_TITLES, value)
const textParam = (params: Factor['params'], key: string): string | null => (typeof params[key] === 'string' ? (params[key] as string) : null)
const numberParam = (params: Factor['params'], key: string): number | null =>
  (typeof params[key] === 'number' && Number.isFinite(params[key]) ? (params[key] as number) : null)

/** " (4 kopya)" after a name for more than one copy: words, so it does not read as a second factor. */
const copiesSuffix = (count: number | null, lang: Lang): string => (count !== null && count > 1 ? ` (${t(lang, 'factor.copies', { count })})` : '')

const heroLabel = (heroId: string, names: TeamNames): string => names.hero(heroId) ?? heroId

const unknownFactor = (lang: Lang): string => t(lang, 'factor.unknown')

const SKILL_KEYS: Readonly<Record<string, MessageKey>> = { aura: 'factor.aura', mark: 'factor.mark' }

function skillText(params: Factor['params'], names: TeamNames, lang: Lang): string {
  const heroId = textParam(params, 'heroId')
  if (heroId === null) return unknownFactor(lang)
  const kind = textParam(params, 'kind') ?? ''
  const key = Object.hasOwn(SKILL_KEYS, kind) ? SKILL_KEYS[kind] : 'factor.skill'
  return `${t(lang, key, { hero: heroLabel(heroId, names) })}${copiesSuffix(numberParam(params, 'copies'), lang)}`
}

function procText(which: 'superProc' | 'ultraProc', params: Factor['params'], lang: Lang): string {
  const goal = params.goal
  const chance = numberParam(params, 'chance')
  const amount = numberParam(params, 'amount')
  if (!isGoal(goal) || chance === null || amount === null) return unknownFactor(lang)
  return t(lang, `factor.${which}`, { what: t(lang, GOAL_TITLES[goal]), chance: decimals(chance, 1, lang), amount: multiplierText(amount, lang) })
}

function styleText(params: Factor['params'], names: TeamNames, lang: Lang): string {
  const style = textParam(params, 'style')
  const count = numberParam(params, 'count')
  if (style === null || count === null) return unknownFactor(lang)
  const styleName = humanizeStyle(style)
  const heroId = textParam(params, 'heroId')
  if (heroId !== null) return t(lang, 'factor.styleHero', { style: styleName, hero: `${heroLabel(heroId, names)}${copiesSuffix(count, lang)}` })
  return count === 1 ? t(lang, 'factor.styleOne', { style: styleName }) : t(lang, 'factor.style', { style: styleName, count })
}

function synergyText(params: Factor['params'], names: TeamNames, lang: Lang): string {
  const synergyId = textParam(params, 'synergyId')
  const owner = synergyId === null ? null : names.synergyOwner(synergyId)
  const effectId = textParam(params, 'effectName')
  const effect = effectId === null ? null : names.effect(effectId)
  const amount = numberParam(params, 'amount')
  if (owner === null || effect === null || amount === null) return unknownFactor(lang)
  const line = t(lang, 'factor.synergy', {
    owner: heroLabel(owner, names),
    amount: formatAmount(amount, effect.token, effect.tag, lang),
    effect: effectName(effect.label, effect.token, lang),
  })
  return `${line}${copiesSuffix(numberParam(params, 'count'), lang)}`
}

/** factorImpactText writes a factor near 1 with two decimals: this many hundredths make 1. */
const HUNDREDTHS = 100
/** At most this many factors are shown (the evaluator gives at most as many). */
const MAX_SHOWN_FACTORS = 5

/** The kind of a factor id: the part before its first colon (`skill`, `style`, `synergy`) or the whole id. */
export const factorKind = (id: string): string => id.split(':')[0]

/** The warnings of a team with no valid yield (past the float range, or over the copy cap): no impact by construction. */
const WARNING_KINDS: ReadonlySet<string> = new Set(['overflow', 'overCap'])

/** True for a factor that is a warning, not an input of the yield. */
export const isWarningFactor = (id: string): boolean => WARNING_KINDS.has(factorKind(id))

/**
 * The factors worth a line, at most MAX_SHOWN_FACTORS: those whose factor does not read ×1, and the
 * warnings (overflow, over the copy cap), which have no impact by construction. The evaluator keeps at
 * least three, weak or not; fewer than three may be left, as a ×1 line tells the player nothing.
 */
export function shownFactors(factors: ReadonlyArray<Factor>): Factor[] {
  return factors
    .filter((factor) => isWarningFactor(factor.id) || Math.round(10 ** factor.impactLog10 * HUNDREDTHS) !== HUNDREDTHS)
    .slice(0, MAX_SHOWN_FACTORS)
}

/**
 * One short line for a factor of the evaluator (team-eval/factors.ts): a hero's aura or marks, a super
 * or ultra proc, a combat style, a synergy, values past the game's limits, or more copies than the game allows. An id or a parameter this
 * site does not know gets a fixed line, never the raw id.
 */
export function factorText(factor: Factor, names: TeamNames, lang: Lang): string {
  const kind = factorKind(factor.id)
  if (kind === 'skill') return skillText(factor.params, names, lang)
  if (kind === 'superProc' || kind === 'ultraProc') return procText(kind, factor.params, lang)
  if (kind === 'style') return styleText(factor.params, names, lang)
  if (kind === 'synergy') return synergyText(factor.params, names, lang)
  if (kind === 'overflow') return t(lang, 'factor.overflow')
  if (kind === 'overCap') return overCapText(factor.params, names, lang)
  if (kind === 'automation') return automationText(factor.params, lang)
  return unknownFactor(lang)
}

/** The automation boost of the goal: its level and values; the super part only from the first super step. */
function automationText(params: Factor['params'], lang: Lang): string {
  const { goal } = params
  const level = numberParam(params, 'level')
  const amount = numberParam(params, 'amount')
  const superAmount = numberParam(params, 'superAmount')
  const superChance = numberParam(params, 'superChance')
  if (!isGoal(goal) || level === null || amount === null || superAmount === null || superChance === null) return unknownFactor(lang)
  const values = { what: t(lang, GOAL_TITLES[goal]), level, amount: multiplierText(amount, lang) }
  if (superChance === 0) return t(lang, 'factor.automationNoSuper', values)
  return t(lang, 'factor.automation', { ...values, superAmount: multiplierText(superAmount, lang), superChance })
}

/** The heroes a team holds too many copies of, by name, and the cap. */
function overCapText(params: Factor['params'], names: TeamNames, lang: Lang): string {
  const { heroes, cap } = params
  if (typeof heroes !== 'string' || typeof cap !== 'number') return unknownFactor(lang)
  const list = heroes.split(' ').filter(Boolean).map((heroId) => heroLabel(heroId, names)).join(', ')
  return t(lang, 'factor.overCap', { heroes: list, cap: String(cap) })
}

// ---- Comparison ----

export interface ComparedSummary {
  /**
   * The preset the comparison shows: the one the search played in stage 2 (its best by stage 1 among the
   * presets whose targeting the calculation covers); null when there is none.
   */
  best: ComparedTeam | null
  /** Presets the comparison covers: read by the search, with a targeting setting the calculation covers. */
  readable: number
  invalid: InvalidPreset[]
  /**
   * Labels of the presets the search read but the comparison leaves out, in preset order: they use a
   * targeting setting the calculation leaves out, so their value is not one it can give.
   */
  otherTargeting: string[]
  /** There were presets and none could be read. */
  allInvalid: boolean
}

const isInvalid = (entry: ComparedEntry): entry is InvalidPreset => 'invalid' in entry

const byLabel = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true })
const byPresetLabel = (a: { label: string }, b: { label: string }): number => byLabel(a.label, b.label)

/**
 * The comparison of the search's result: the preset it shows, how many it covers, and every preset left
 * out, those the save could not read (`unreadable`) with those the search could not, in preset order, and
 * those whose targeting setting the calculation leaves out. Such a preset is never the one shown, however
 * high its number: the number is not what it gives in the game.
 */
export function comparedSummary(compared: ReadonlyArray<ComparedEntry>, unreadable: ReadonlyArray<InvalidPreset> = []): ComparedSummary {
  const read = compared.filter((entry): entry is ComparedTeam => !isInvalid(entry))
  const covered = read.filter((entry) => entry.otherTargeting !== true)
  const played = covered.find((entry) => entry.stage2 !== undefined)
  const highest = covered.reduce<ComparedTeam | null>((top, entry) => (top === null || entry.simYieldLog10 > top.simYieldLog10 ? entry : top), null)
  return {
    best: played ?? highest,
    readable: covered.length,
    invalid: [...unreadable, ...compared.filter(isInvalid)].sort(byPresetLabel),
    otherTargeting: read.filter((entry) => entry.otherTargeting === true).map((entry) => entry.label).sort(byLabel),
    allInvalid: compared.length + unreadable.length > 0 && read.length === 0,
  }
}

/** Why no preset is compared, when there are some: none could be read, none the calculation covers, else unread. */
export function noComparedPresetKey(summary: ComparedSummary): MessageKey {
  if (summary.allInvalid) return 'compare.allInvalid'
  return summary.otherTargeting.length > 0 ? 'compare.noneModelled' : 'compare.presetsUnread'
}

/**
 * How far below the pick (log10) a compared preset is taken as not set up for the goal: two orders of
 * magnitude. Seed noise moves the ratio of the two rows by about 0.2 log10, and the largest model gaps known
 * on a team built for the goal (the member order, up to about 0.5 log10 on a preset without Skill Support;
 * near-wall exp) stay under 1. The case that asked for it: Snow Fort EXP, a preset at 2.0e27 against a pick
 * at 6.9e42, the player's EXP presets left out for their targeting. A setting of this page, not a value of
 * the game.
 */
export const FAR_BELOW_LOG10 = 2

/** One row of the comparison: its mean, and whether its team passes the farm wave. */
export interface CompareSide {
  simYieldLog10: number
  clears: boolean
}

/**
 * Whether the comparison should headline no ratio: presets were left out for their targeting (so the
 * player's real farming team is likely among them) and the preset it could compute is far below the pick,
 * failing the farm wave the pick passes or more than FAR_BELOW_LOG10 under it.
 */
export function farBelowPick(summary: ComparedSummary, ours: CompareSide, preset: CompareSide): boolean {
  if (summary.otherTargeting.length === 0) return false
  return (ours.clears && !preset.clears) || ours.simYieldLog10 - preset.simYieldLog10 > FAR_BELOW_LOG10
}

/** The presets left out of the comparison, each with its fixed reason, in preset order. */
export function leftOutLines(summary: ComparedSummary, lang: Lang): Array<{ label: string; text: string }> {
  const invalid = summary.invalid.map((entry) => ({ label: entry.label, text: presetProblemText(entry.invalid.reason, lang) }))
  const targeting = summary.otherTargeting.map((label) => ({ label, text: t(lang, 'preset.otherTargeting') }))
  return [...invalid, ...targeting].sort(byPresetLabel)
}

/** The saved presets of a map as the screen holds them (search-plan PresetSeeds); null when they could not be read. */
export interface SavedPresets {
  seeds: ReadonlyArray<unknown>
  unreadable: ReadonlyArray<InvalidPreset>
  otherTargeting: ReadonlyArray<string>
}

/** The map's presets could not be read, none is saved, or there are some (read or listed as unreadable). */
export function savedPresetsState(presets: SavedPresets | null): 'unread' | 'none' | 'some' {
  if (presets === null) return 'unread'
  return presets.seeds.length === 0 && presets.unreadable.length === 0 ? 'none' : 'some'
}

export type Winner = 'preset' | 'ours' | 'equal'

/**
 * The smallest gap (log10, about 12 %) the comparison calls a difference: about the spread of one 12 × 40
 * mean across seed sets (0.05 to 0.07 on a saved account). A setting of this page, not a value of the game.
 */
export const NOISE_FLOOR_LOG10 = 0.05

/**
 * The gap below which the two rows are about the same: NOISE_FLOOR_LOG10, or half the wider spread
 * (highest minus lowest run) of the two rows when that is larger, the "±" each row shows; both were
 * played on the same seeds.
 */
export const noiseBandLog10 = (a: { simSpreadLog10: number }, b: { simSpreadLog10: number }): number =>
  Math.max(NOISE_FLOOR_LOG10, Math.max(a.simSpreadLog10, b.simSpreadLog10) / 2)

/** The preset when it scores at least `bandLog10` higher than the search's pick, the pick when it does, else equal. */
export function pickWinner(oursLog10: number, presetLog10: number, bandLog10 = 0): Winner {
  const gap = presetLog10 - oursLog10
  if (gap === 0 || Math.abs(gap) < bandLog10) return 'equal'
  return gap > 0 ? 'preset' : 'ours'
}

/** The clear flag of each row, when the pick and the preset differ on passing the farm wave; else null. */
export function compareClearFlags(oursClears: boolean, presetClears: boolean): { ours: boolean; preset: boolean } | null {
  return oursClears === presetClears ? null : { ours: oursClears, preset: presetClears }
}

const NOUN_KEYS: Readonly<Record<Goal, MessageKey>> = { dps: 'noun.dps', gold: 'noun.gold', energy: 'noun.energy', exp: 'noun.exp' }

/**
 * Significant figures of a comparison's factor: the seed noise of a 12 × 40 mean moves the ratio of the two
 * rows by about 0.2 log10 on a saved account, so a third figure would show only that noise. A setting of
 * this page, not a value of the game.
 */
const FACTOR_FIGURES = 2
/** From this factor on (log10 of a million) the game's mantissa form, whose one decimal keeps two figures. */
const FACTOR_MANTISSA_FROM_LOG10 = 6

/** A factor given as log10, to FACTOR_FIGURES significant figures: "4.1", "12", "1,200", "2.0e12". */
function timesText(diffLog10: number, lang: Lang): string {
  if (diffLog10 >= FACTOR_MANTISSA_FROM_LOG10) return formatLog10(diffLog10, lang)
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumSignificantDigits: FACTOR_FIGURES }).format(10 ** diffLog10)
}

/** How much more one team gives, by log10 of the ratio: "35% more EXP" below double, "4.1× the EXP" from it. */
export function moreText(diffLog10: number, goal: Goal, lang: Lang): string {
  const what = t(lang, NOUN_KEYS[goal])
  const ratio = 10 ** diffLog10
  if (!(ratio < FACTOR_FROM)) return t(lang, 'compare.moreTimes', { times: timesText(diffLog10, lang), what })
  const pct = (ratio - 1) * 100
  if (pct < SMALLEST_PERCENT) return t(lang, 'compare.moreTiny', { pct: decimals(SMALLEST_PERCENT, 1, lang), what })
  return t(lang, 'compare.morePct', { pct: percentText(pct, lang), what })
}

/** The comparison's verdict; `diffLog10` is how far apart the two are (not negative). */
export function verdictText(winner: Winner, diffLog10: number, goal: Goal, lang: Lang): string {
  if (winner === 'equal') return t(lang, 'compare.equal')
  const amount = moreText(diffLog10, goal, lang)
  return t(lang, winner === 'preset' ? 'compare.presetBetter' : 'compare.oursBetter', { amount })
}

/** The name of a saved preset: its number in the game (1 to 9). The names a player types are not read. */
export const presetLabel = (preset: number): string => `Preset ${preset}`

const PROBLEM_KEYS: Readonly<Record<PresetProblem, MessageKey>> = {
  notATeam: 'preset.notATeam',
  memberShape: 'preset.memberShape',
  unknownHero: 'preset.unknownHero',
  unknownStyle: 'preset.unknownStyle',
  slotOffMap: 'preset.slotOffMap',
  duplicateSlot: 'preset.duplicateSlot',
  tooManyCopies: 'preset.tooManyCopies',
  overCards: 'preset.overCards',
}

export const PRESET_PROBLEMS = Object.keys(PROBLEM_KEYS) as PresetProblem[]

/** The fixed text of why a preset cannot be read; a code this site does not know gets a general one. */
export function presetProblemText(code: string, lang: Lang): string {
  return t(lang, Object.hasOwn(PROBLEM_KEYS, code) ? PROBLEM_KEYS[code as PresetProblem] : 'preset.unknown')
}
