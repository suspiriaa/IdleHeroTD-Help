// Text of the simple view of the upgrade guide: costs and balances in the words a player uses
// ("3 milyon turnuva puanı", "sende 7,3 milyon var"), the lines of a step card and the summary
// over the steps. Pure: no data files, no state.
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { AdviceKpis } from '../../lib/advisor'
import { formatLog10 } from '../../lib/economy/log-number'
import { CURRENCY_ONE_EN } from './advisor-names'
import { NUMBER_LOCALE, banCapText, currencyName, formatAmountLog10, formatCount, treeName, upgradeName } from './advisor-text'
import type { SimpleStep } from './simple-steps'

/** From this amount on, numbers are written in the game's mantissa-exponent form (log10 of 1e15). */
const WORDS_END_LOG10 = 15
/** One unit holds this many of the next smaller one. */
const UNIT_RATIO = 1000
/** Costs within this much of the balance (log10) count as the same amount. */
const SAME_AMOUNT_LOG10 = 1e-9

interface Unit {
  size: number
  tr: string
  en: string
}

/** Smallest first: million, billion, trillion. */
const UNITS: readonly Unit[] = [
  { size: 1e6, tr: 'milyon', en: 'million' },
  { size: 1e9, tr: 'milyar', en: 'billion' },
  { size: 1e12, tr: 'trilyon', en: 'trillion' },
]

const roundTenth = (value: number): number => Math.round(value * 10) / 10

const mantissaText = (value: number, lang: Lang): string =>
  new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 1 }).format(value)

// An amount from a million up in words ("7,3 milyon"); null when rounding takes it past the largest word.
function inWords(amount: number, lang: Lang): string | null {
  let at = 0
  while (at + 1 < UNITS.length && UNITS[at + 1].size <= amount) at += 1
  let mantissa = roundTenth(amount / UNITS[at].size)
  if (mantissa >= UNIT_RATIO && at + 1 < UNITS.length) {
    at += 1
    mantissa = roundTenth(amount / UNITS[at].size)
  }
  return mantissa >= UNIT_RATIO ? null : `${mantissaText(mantissa, lang)} ${UNITS[at][lang]}`
}

/**
 * An amount stored as log10, the way a player says it: below a million in full with a thousands
 * separator ("3.500"), then in words ("3 milyon", "1,5 milyar"), and from 1e15 on in the game's
 * form ("1,2e15"). An empty amount is "0"; NaN and Infinity are '—'.
 */
export function friendlyAmountLog10(log10: number, lang: Lang): string {
  if (log10 === -Infinity) return '0'
  if (Number.isNaN(log10) || log10 === Infinity) return formatAmountLog10(log10, lang)
  if (log10 >= WORDS_END_LOG10) return formatLog10(log10, lang)
  const amount = 10 ** log10
  if (Math.round(amount) < UNITS[0].size) return formatCount(amount, lang)
  return inWords(amount, lang) ?? formatLog10(log10, lang)
}

/** "3 milyon turnuva puanı": the price with the currency's name in lower case, in English singular for one ("1 gem"). */
export function costText(currency: string, costLog10: number, lang: Lang): string {
  const amount = friendlyAmountLog10(costLog10, lang)
  const one = lang === 'en' && amount === '1' && Object.hasOwn(CURRENCY_ONE_EN, currency)
  const name = one ? CURRENCY_ONE_EN[currency] : currencyName(currency, lang)
  return `${amount} ${name.toLocaleLowerCase(NUMBER_LOCALE[lang])}`
}

/** "(sende 7,3 milyon var)"; says so when the cost is more than the balance and income has to make up the rest. */
export function balanceText(balanceLog10: number, costLog10: number, lang: Lang): string {
  const amount = friendlyAmountLog10(balanceLog10, lang)
  return t(lang, costLog10 > balanceLog10 + SAME_AMOUNT_LOG10 ? 'simple.haveIncome' : 'simple.have', { amount })
}

/** The lines of one step: what to buy, where to find it, what it costs against the balance, what it gains. */
export interface StepTexts {
  name: string
  /** "3 seviye al" */
  buy: string
  /** "Düşman HP ölçeği · 3 seviye al" */
  title: string
  tree: string
  /** "Mastery sekmesi" */
  where: string
  /** "3 seviye" */
  levels: string
  cost: string
  /** null when the advice has no balance of this currency. */
  balance: string | null
  gain: string
  /** The game's ban level of this upgrade; null when no cap applies. */
  banNote: string | null
}

function gainText(step: SimpleStep, lang: Lang): string {
  const { waves, lessThanOneWave } = step.row
  if (lessThanOneWave) return t(lang, 'buy.lessThanOne')
  return waves === 1 ? t(lang, 'simple.gainOne') : t(lang, 'simple.gain', { waves: formatCount(waves, lang) })
}

export function stepTexts(step: SimpleStep, kpis: AdviceKpis, lang: Lang): StepTexts {
  const { row } = step
  const count = row.toLevel - row.fromLevel
  const amount = formatCount(count, lang)
  const name = upgradeName(row.upgradeId, lang)
  const buy = count === 1 ? t(lang, 'simple.buyLevel') : t(lang, 'simple.buyLevels', { count: amount })
  const tree = treeName(row.tree, lang)
  const held = kpis.balances.find((balance) => balance.currency === step.currency)
  return {
    name,
    buy,
    title: `${name} · ${buy}`,
    tree,
    where: t(lang, 'simple.where', { tree }),
    levels: count === 1 ? t(lang, 'simple.level') : t(lang, 'simple.levels', { count: amount }),
    cost: costText(step.currency, row.costLog10, lang),
    balance: held ? balanceText(held.log10, row.costLog10, lang) : null,
    gain: gainText(step, lang),
    banNote: row.banAtLevel === null ? null : banCapText(row.banAtLevel, lang),
  }
}

export interface SummaryInput {
  bestWave: number
  /** Whole waves the steps gain together. */
  topWaves: number
  stepCount: number
  /** The best wave plus the whole waves every buy list together gains. */
  reachWave: number
  /** The advice has rows beyond the steps. */
  hasMore: boolean
}

export interface SummaryTexts {
  best: string
  /** "Bu 3 adımla (+909)" */
  after: string
  /** "≈ 33.658" */
  afterWave: string
  /** The wave the whole list reaches; null when the steps already are the whole list. */
  allList: string | null
}

export function summaryTexts(input: SummaryInput, lang: Lang): SummaryTexts {
  const { bestWave, topWaves, stepCount, reachWave, hasMore } = input
  const vars = { count: stepCount, gain: formatCount(topWaves, lang) }
  const afterWave = bestWave + topWaves
  return {
    best: formatCount(bestWave, lang),
    after: t(lang, stepCount === 1 ? 'simple.afterStep' : 'simple.afterSteps', vars),
    afterWave: `≈ ${formatCount(afterWave, lang)}`,
    allList: hasMore && reachWave > afterWave ? t(lang, 'simple.allList', { wave: formatCount(reachWave, lang) }) : null,
  }
}
