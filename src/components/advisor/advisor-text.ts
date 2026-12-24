// Text of the upgrade guide: display names (see advisor-names.ts), number formats that never show
// Infinity or NaN, and the sentences of the buy rows, the bottleneck card, the goals and the ban
// warnings. Pure: no data files, no state.
import { t } from '../../i18n'
import type { Lang, MessageKey } from '../../i18n'
import type { AdviceBottleneck, AdviceGoal, BanWarning, BuyRow } from '../../lib/advisor/types'
import { formatLog10 } from '../../lib/economy/log-number'
import { SaveDecodeError } from '../../lib/save/decode'
import { SaveFieldError } from '../../lib/save/types'
import {
  ASSUMPTION_NAMES, BAN_FIELD_NAMES, BAN_RULE_GROUPS, CURRENCY_NAMES, HERO_CLASS_NAMES, NOT_MODELLED_NAMES, TREE_NAMES,
  UPGRADE_KIND_NAMES,
} from './advisor-names'
import type { Names } from './advisor-names'
import { SaveFileTypeError } from './save-errors'

export { SaveDecodeError, SaveFieldError, SaveFileTypeError }

/** Rows a buy list shows before its "+N more" toggle. */
export const BUY_ROWS_SHOWN = 8

/**
 * The PowerShell line that copies the save to the clipboard. It reads the one registry value whose
 * name starts with NewUserData_h, drops its trailing NUL and writes nothing but the clipboard.
 */
export const SAVE_COMMAND =
  "$k='HKCU:\\Software\\Swell Games LLC\\IdleHeroTD';$n=(Get-Item $k).GetValueNames()|?{$_ -like 'NewUserData_h*'};"
  + '[Text.Encoding]::ASCII.GetString((Get-ItemPropertyValue $k $n)).TrimEnd([char]0)|Set-Clipboard'

const NO_VALUE = '—'
const OPEN_LIMIT = '∞'
export const NUMBER_LOCALE: Readonly<Record<Lang, string>> = { en: 'en-US', tr: 'tr-TR' }
/** Plain counts below this are written in full; larger ones in the game's mantissa-exponent form. */
const FULL_COUNT_LIMIT = 1e15
/** Factors below 10 get two decimals, below 1000 one; larger ones are written like amounts. */
const TWO_DECIMALS_BELOW_LOG10 = 1
const ONE_DECIMAL_BELOW_LOG10 = 3
/** Upgrade id: tree, dot, kind, optional number ("research.damage1"). */
const UPGRADE_ID = /^([A-Za-z]+)\.([A-Za-z]+?)(\d*)$/
const LOAD_ERROR_CODES: ReadonlySet<string> = new Set(['not-base64', 'not-gzip', 'not-json', 'not-idleherotd', 'too-large'])
/** Missing save fields a load error names before "+N". */
export const MISSING_FIELDS_SHOWN = 10

const nameIn = (table: Readonly<Record<string, Names>>, id: string, lang: Lang): string | null =>
  (Object.hasOwn(table, id) ? table[id][lang] : null)

export function upgradeName(id: string, lang: Lang): string {
  const match = UPGRADE_ID.exec(id)
  const kind = match ? nameIn(UPGRADE_KIND_NAMES, match[2], lang) : null
  if (!match || kind === null || !Object.hasOwn(TREE_NAMES, match[1])) return id
  return match[3] ? `${kind} ${match[3]}` : kind
}

/** The tree part of an upgrade id. */
export const treeOf = (upgradeId: string): string => upgradeId.split('.')[0]

export const treeName = (id: string, lang: Lang): string => nameIn(TREE_NAMES, id, lang) ?? id

export const currencyName = (id: string, lang: Lang): string => nameIn(CURRENCY_NAMES, id, lang) ?? id

/** Name of a value of the game's HeroClass enum; null for a value the enum does not have. */
export const heroClassName = (index: number, lang: Lang): string | null => HERO_CLASS_NAMES[index]?.[lang] ?? null

/** Name of a field a ban warning names: a modelled upgrade by its save field, else the field table. */
export function banFieldName(field: string, lang: Lang, upgrades: ReadonlyArray<{ id: string; saveField: string }>): string {
  const upgrade = upgrades.find((entry) => entry.saveField === field)
  if (upgrade) return `${upgradeName(upgrade.id, lang)} (${treeName(treeOf(upgrade.id), lang)})`
  return nameIn(BAN_FIELD_NAMES, field, lang) ?? field
}

/** A model `notModelled` entry: looked up by the text before its first colon or parenthesis. */
export function notModelledText(entry: string, lang: Lang): string {
  const key = entry.split(/[:(]/)[0].trim()
  return nameIn(NOT_MODELLED_NAMES, key, lang) ?? entry
}

/** The short name of one of the game's ban rules (its family); the raw id for a rule this site does not know. */
export function banRuleName(id: string, lang: Lang): string {
  return BAN_RULE_GROUPS.find(([pattern]) => pattern.test(id))?.[1][lang] ?? id
}

const RULE_LIST_ASSUMPTIONS: ReadonlySet<string> = new Set(['runtimeBanRulesSkipped', 'banRulesWithoutData'])

function listItemName(key: string, item: string, lang: Lang): string {
  if (key === 'rateOnlyFor') return currencyName(item, lang)
  return RULE_LIST_ASSUMPTIONS.has(key) ? banRuleName(item, lang) : item
}

/** An assumption id; one with a list after a colon names the list (currencies and ban rules by their names, each once). */
export function assumptionText(id: string, lang: Lang): string {
  const [key, list] = id.includes(':') ? [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)] : [id, null]
  const textOf = nameIn(ASSUMPTION_NAMES, key, lang)
  if (textOf === null || textOf.includes('{list}') !== (list !== null)) return id
  if (list === null) return textOf
  const items = [...new Set(list.split(',').map((item) => listItemName(key, item, lang)))]
  return textOf.replace('{list}', items.join(', '))
}

// ---- Numbers ----

/** An amount stored as log10, as the game writes it; '—' for NaN and +Infinity. */
export function formatAmountLog10(log10: number, lang: Lang): string {
  if (Number.isNaN(log10) || log10 === Infinity) return NO_VALUE
  return formatLog10(log10, lang)
}

/** A whole number with a thousands separator; '—' when it is not finite. */
export function formatCount(value: number, lang: Lang): string {
  if (!Number.isFinite(value)) return NO_VALUE
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 0 }).format(Math.round(value))
}

/** A multiplier given as log10: "1,35", "45,7", "12.345", "2,0e12"; '—' when it is not finite. */
export function formatFactorLog10(log10: number, lang: Lang): string {
  if (!Number.isFinite(log10)) return NO_VALUE
  if (log10 >= ONE_DECIMAL_BELOW_LOG10) return formatLog10(log10, lang)
  const digits = log10 < TWO_DECIMALS_BELOW_LOG10 ? 2 : 1
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: digits }).format(10 ** log10)
}

function formatPercent(value: number, lang: Lang): string {
  const number = Number.isFinite(value)
    ? new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 1 }).format(value)
    : NO_VALUE
  return t(lang, 'neck.percent', { value: number })
}

/** A value of a ban warning: a log10 amount, a plain count, a flag, or the open limit of an "infinite" rule. */
export function formatBanValue(value: number | boolean, isLog10: boolean, lang: Lang): string {
  if (typeof value === 'boolean') return t(lang, value ? 'warn.yes' : 'warn.no')
  if (value === Infinity) return OPEN_LIMIT
  if (isLog10) return formatAmountLog10(value, lang)
  if (!Number.isFinite(value)) return NO_VALUE
  if (Math.abs(value) < FULL_COUNT_LIMIT) return new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 2 }).format(value)
  return formatLog10(Math.log10(Math.abs(value)), lang)
}

// ---- Buy rows ----

export const levelsText = (row: Pick<BuyRow, 'fromLevel' | 'toLevel'>, lang: Lang): string =>
  t(lang, 'buy.levels', { from: formatCount(row.fromLevel, lang), to: formatCount(row.toLevel, lang) })

/** "≈ +N waves", or "<1 wave" when the levels gain less than one whole wave. */
export function wavesText(row: Pick<BuyRow, 'waves' | 'lessThanOneWave'>, lang: Lang): string {
  if (row.lessThanOneWave) return t(lang, 'buy.lessThanOne')
  if (row.waves === 1) return t(lang, 'buy.wavesOne')
  return t(lang, 'buy.waves', { waves: formatCount(row.waves, lang) })
}

/** The ban cap note of a row: `level` is the first level the game bans. */
export const banCapText = (level: number, lang: Lang): string => t(lang, 'buy.banCap', { level: formatCount(level, lang) })

/** The damage multiplier that would reach as far as the row's levels do: "×1,35 hasar". */
export const damageText = (row: Pick<BuyRow, 'damageLog10Equivalent'>, lang: Lang): string =>
  t(lang, 'buy.damage', { factor: formatFactorLog10(row.damageLog10Equivalent, lang) })

/** The first rows of a list and how many stay behind the toggle. */
export function splitRows<T>(rows: readonly T[], shown: number): { visible: T[]; hidden: number } {
  return { visible: rows.slice(0, shown), hidden: Math.max(0, rows.length - shown) }
}

// ---- Bottleneck card ----

export interface BottleneckText {
  title: string
  detail: string
  /** The gain of the cheap buy; null for the other cards. */
  waves: string | null
}

/** `periodWaves`: the waves the damage card's HP factor spans (the period of the HP growth). */
export function bottleneckText(bottleneck: AdviceBottleneck, lang: Lang, periodWaves: number): BottleneckText {
  if (bottleneck.kind === 'cheapBigBuy') {
    return {
      title: t(lang, 'neck.cheapBigBuy'),
      detail: upgradeName(bottleneck.upgradeId, lang),
      waves: t(lang, 'neck.gain', { waves: formatCount(bottleneck.waves, lang) }),
    }
  }
  if (bottleneck.kind === 'shield') {
    const heroClass = heroClassName(bottleneck.heroClassIndex, lang)
    const pct = formatPercent(bottleneck.reductionPct, lang)
    const detail = heroClass === null ? t(lang, 'neck.shieldAny', { pct }) : t(lang, 'neck.shieldClass', { class: heroClass, pct })
    return { title: t(lang, 'neck.shield'), detail, waves: null }
  }
  const factor = formatFactorLog10(Math.log10(bottleneck.hpFactorNext10), lang)
  const detail = t(lang, 'neck.damageDetail', { factor, waves: formatCount(periodWaves, lang) })
  return { title: t(lang, 'neck.damage'), detail, waves: null }
}

// ---- Goals ----

/** The headline over the goals: where all buy lists together take the player. */
export const reachText = (wave: number, lang: Lang): string => t(lang, 'target.reach', { wave: formatCount(wave, lang) })

export const goalText = (goal: AdviceGoal, lang: Lang): string => t(lang, 'target.line', {
  wave: formatCount(goal.wave, lang),
  need: formatFactorLog10(goal.damageLog10Needed, lang),
})

/** Covered by the buy lists ("✓"), or the damage factor still missing after them ("×R more needed"). */
export function goalStatus(goal: AdviceGoal, lang: Lang): { covered: boolean; text: string } {
  const covered = goal.coveredLog10 >= goal.damageLog10Needed
  if (covered) return { covered, text: t(lang, 'target.covered') }
  return { covered, text: t(lang, 'target.more', { factor: formatFactorLog10(goal.damageLog10Needed - goal.coveredLog10, lang) }) }
}

/** The share of a goal's damage the buy lists cover, 0 to 1 (on the log scale the factors multiply on). */
export function goalCoverage(goal: AdviceGoal): number {
  if (Number.isNaN(goal.coveredLog10) || Number.isNaN(goal.damageLog10Needed)) return 0
  if (goal.damageLog10Needed <= 0) return 1
  return Math.min(1, Math.max(0, goal.coveredLog10 / goal.damageLog10Needed))
}

// ---- Ban warnings ----

export type WarningKind = BanWarning['kind']

const WARNING_TITLES: Readonly<Record<WarningKind, MessageKey>> = {
  over: 'warn.over', near: 'warn.near', atLimit: 'warn.atLimit', planCrosses: 'warn.planCrosses',
}

export const warningTitle = (kind: WarningKind, lang: Lang): string => t(lang, WARNING_TITLES[kind])

// ---- Load errors ----

/** The fixed message of a failed load. The error's own text is never shown: it may quote the input. */
export function loadErrorKey(error: unknown): MessageKey {
  if (error instanceof SaveDecodeError && LOAD_ERROR_CODES.has(error.code)) return `import.error.${error.code}` as MessageKey
  if (error instanceof SaveFieldError) return 'import.error.fields'
  if (error instanceof SaveFileTypeError) return 'import.error.fileType'
  return 'import.error.unknown'
}

/** The save fields a load error found missing (names of the game's fields, never their values); empty otherwise. */
export const missingFieldsOf = (error: unknown): string[] =>
  (error instanceof SaveFieldError && error.code === 'missing-fields' ? [...error.fields] : [])

/** "Missing: a, b, c +N": the first MISSING_FIELDS_SHOWN names and how many more; null for none. */
export function missingFieldsText(fields: readonly string[], lang: Lang): string | null {
  if (fields.length === 0) return null
  const shown = fields.slice(0, MISSING_FIELDS_SHOWN).join(', ')
  const rest = fields.length - MISSING_FIELDS_SHOWN
  return t(lang, 'import.missingFields', { list: rest > 0 ? `${shown} +${rest}` : shown })
}
