import type { Lang } from '../i18n'
import type { EffectTag } from '../lib/types'

export interface AmountFormat {
  sign: '+' | '−'
  unit: '' | '%'
}

const PERCENT: AmountFormat = { sign: '+', unit: '%' }
const FLAT: AmountFormat = { sign: '+', unit: '' }
const LESS_PERCENT: AmountFormat = { sign: '−', unit: '%' }

/**
 * Sign and unit per effect token, as the game's own synergy text writes the amount
 * (e.g. "+<value>% Damage", "+<value> Energy Income", "-<value>% Skill Cooldown").
 * Tokens missing here are shown as a bare signed number.
 */
export const AMOUNT_FORMATS: Readonly<Record<string, AmountFormat>> = {
  attSpeed: PERCENT,
  critChance: PERCENT,
  critDmg: PERCENT,
  damage: PERCENT,
  killGold: PERCENT,
  skillCd: LESS_PERCENT,
  expSuperChance: PERCENT,
  expSuperAmount: PERCENT,
  energySuperAmount: PERCENT,
  energySuperChance: PERCENT,
  goldSuperAmount: PERCENT,
  goldSuperChance: PERCENT,
  superCritChance: PERCENT,
  superCritDmg: PERCENT,
  energyUltraAmount: PERCENT,
  energyUltraChance: PERCENT,
  expUltraAmount: PERCENT,
  expUltraChance: PERCENT,
  goldUltraAmount: PERCENT,
  goldUltraChance: PERCENT,
  ultraCritChance: PERCENT,
  ultraCritDmg: PERCENT,
  bossExp: PERCENT,
  bossDmg: PERCENT,
  ultraBossDmg: PERCENT,
  bossGold: PERCENT,
  powerMageEnergy: PERCENT,
  killExp: FLAT,
  skillDuration: FLAT,
  skillPower: FLAT,
  energyIncome: FLAT,
  alienTech: FLAT,
  battlepassExp: FLAT,
  shadowRunes: FLAT,
}

/** Short Turkish effect names per token; hero and map names are never translated. */
export const TR_EFFECT_NAMES: Readonly<Record<string, string>> = {
  attSpeed: 'Saldırı Hızı',
  critChance: 'Kritik Şansı',
  critDmg: 'Kritik Hasar',
  damage: 'Hasar',
  killGold: 'Öldürme Altını',
  killExp: 'Öldürme EXP',
  skillCd: 'Yetenek Bekleme',
  skillDuration: 'Yetenek Süresi',
  skillPower: 'Yetenek Gücü',
  energyIncome: 'Enerji Geliri',
  energySuperAmount: 'Enerji Süper',
  energySuperChance: 'Enerji Süper Şansı',
  energyUltraAmount: 'Enerji Ultra',
  energyUltraChance: 'Enerji Ultra Şansı',
  goldSuperAmount: 'Altın Süper',
  goldSuperChance: 'Altın Süper Şansı',
  goldUltraAmount: 'Altın Ultra',
  goldUltraChance: 'Altın Ultra Şansı',
  expSuperAmount: 'EXP Süper',
  expSuperChance: 'EXP Süper Şansı',
  expUltraAmount: 'EXP Ultra',
  expUltraChance: 'EXP Ultra Şansı',
  superCritChance: 'Süper Kritik Şansı',
  superCritDmg: 'Süper Kritik Hasar',
  ultraCritChance: 'Ultra Kritik Şansı',
  ultraCritDmg: 'Ultra Kritik Hasar',
  bossExp: 'Boss EXP',
  bossDmg: 'Boss Hasarı',
  ultraBossDmg: 'Ultra Boss Hasarı',
  bossGold: 'Boss Altını',
  powerMageEnergy: 'Power Mage Enerjisi',
  alienTech: 'Alien Tech',
  battlepassExp: 'Battlepass EXP',
  shadowRunes: 'Shadow Runes',
}

const NUMBER_LOCALE: Record<Lang, string> = { en: 'en-US', tr: 'tr-TR' }
const SCOPE_SUFFIX = /\s*\((?:global|personal|special)\)$/i

const ownEntry = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined

/**
 * Amount as the game's synergy card writes it: whole number with digit grouping, the token's sign
 * and unit. A token without a known format gets a bare number, negative for the cooldown family.
 * An unknown amount stays visibly unknown.
 */
export function formatAmount(amount: number | null, effectToken: string, effectKey: EffectTag, lang: Lang): string {
  if (amount === null) return '?'
  const fallback: AmountFormat = effectKey === 'cooldown' ? { sign: '−', unit: '' } : FLAT
  const { sign, unit } = ownEntry(AMOUNT_FORMATS, effectToken) ?? fallback
  const number = new Intl.NumberFormat(NUMBER_LOCALE[lang], { maximumFractionDigits: 0 }).format(amount)
  return `${sign}${number}${unit}`
}

/** Effect name for a card: Turkish from the table in TR, else the label without its scope suffix. */
export function effectName(label: string, effectToken: string, lang: Lang): string {
  const turkish = lang === 'tr' ? ownEntry(TR_EFFECT_NAMES, effectToken) : undefined
  return turkish ?? label.replace(SCOPE_SUFFIX, '')
}
