// Text of the ban warnings and the notes around them: the values a warning compares (and where a
// day's buy lists take them), the brackets a rule applies in, the red line for a list that would
// cross a rule, the room a spend limit leaves, and the game version line. Pure: no data files.
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { BanBracket, BanWarning, VersionCheck } from '../../lib/advisor/types'
import { FIXED_FIELDS } from '../../lib/save/model-fields'
import { BRACKET_FIELD_NAMES, SPEND_NOTES } from './advisor-names'
import { banFieldName, currencyName, formatBanValue, formatCount } from './advisor-text'

const BRACKET_OPS: Readonly<Record<BanBracket['op'], string>> = { lt: '<', lte: '≤' }
const LOWER_CASE_LOCALE: Readonly<Record<Lang, string>> = { en: 'en-US', tr: 'tr-TR' }

type Upgrades = ReadonlyArray<{ id: string; saveField: string }>

// A short name where there is one, else the warning name, starting lower case inside the line.
function bracketFieldName(field: string, lang: Lang, upgrades: Upgrades): string {
  if (Object.hasOwn(BRACKET_FIELD_NAMES, field)) return BRACKET_FIELD_NAMES[field][lang]
  const name = banFieldName(field, lang, upgrades)
  return name.charAt(0).toLocaleLowerCase(LOWER_CASE_LOCALE[lang]) + name.slice(1)
}

/** A rule's brackets in one short line ("günlük hediye < 10 ve harcama < 25"); null for none. */
export function bracketCondition(brackets: readonly BanBracket[], lang: Lang, upgrades: Upgrades = []): string | null {
  if (brackets.length === 0) return null
  const terms = brackets.map((bracket) => {
    const limit = formatBanValue(bracket.limit, bracket.isLog10, lang)
    return `${bracketFieldName(bracket.field, lang, upgrades)} ${BRACKET_OPS[bracket.op]} ${limit}`
  })
  return terms.join(t(lang, 'warn.and'))
}

/** "while daily gifts < 10 and money spent < 25"; null for a rule that applies to everyone. */
export function bracketText(brackets: readonly BanBracket[], lang: Lang, upgrades: Upgrades = []): string | null {
  const condition = bracketCondition(brackets, lang, upgrades)
  return condition === null ? null : t(lang, 'warn.while', { condition })
}

/** What a warning compares, with the value after a day's buy lists when they move it. */
export function warningValuesText(warning: Pick<BanWarning, 'current' | 'limit' | 'after' | 'isLog10'>, lang: Lang): string {
  const values = {
    current: formatBanValue(warning.current, warning.isLog10, lang),
    limit: formatBanValue(warning.limit, warning.isLog10, lang),
  }
  if (warning.after === null || warning.after === warning.current) return t(lang, 'warn.values', values)
  return t(lang, 'warn.valuesAfter', { ...values, after: formatBanValue(warning.after, warning.isLog10, lang) })
}

/** The red line of a rule the whole list would cross: the wave (or value) it passes and the bracket it bans in. */
export function planCrossesText(warning: BanWarning, lang: Lang, upgrades: Upgrades = []): string {
  const condition = bracketCondition(warning.brackets, lang, upgrades)
  const limit = formatBanValue(warning.limit, warning.isLog10, lang)
  if (warning.field === FIXED_FIELDS.bestWave) {
    return condition === null
      ? t(lang, 'warn.planCrossesWaveAlways', { limit })
      : t(lang, 'warn.planCrossesWave', { limit, condition })
  }
  const field = banFieldName(warning.field, lang, upgrades)
  return condition === null
    ? t(lang, 'warn.planCrossesValueAlways', { field, limit })
    : t(lang, 'warn.planCrossesValue', { field, limit, condition })
}

/** What else in the game adds to a spend statistic; null for a field without such a note. */
export const spendNoteText = (field: string, lang: Lang): string | null =>
  (Object.hasOwn(SPEND_NOTES, field) ? SPEND_NOTES[field][lang] : null)

/** "Room left under the limit after this list: 1 (gems)". */
export function roomLeftText(roomLeft: number, currency: string, lang: Lang): string {
  const unit = currencyName(currency, lang).toLocaleLowerCase(LOWER_CASE_LOCALE[lang])
  return t(lang, 'buy.spendRoom', { room: formatCount(roomLeft, lang), unit })
}

/** The banner of a save from another game version than the data. */
export const versionMismatchText = (version: VersionCheck, lang: Lang): string =>
  t(lang, 'version.mismatch', { supported: version.supported, save: version.save })

/** The small line naming the game version the guide was built for. */
export const supportedVersionText = (label: string, lang: Lang): string => t(lang, 'version.supported', { version: label })
