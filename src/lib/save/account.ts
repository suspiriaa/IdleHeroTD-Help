// Reads the typed account state out of a decoded save. Pure: the input is not changed, and only the
// fields the model and the state need are read, so personal fields never reach the result.
import {
  checkHeroJoin, heroEntryGaps, parseHeroLists, readActiveHeroes, readHeroRanks, readRankValues,
} from './heroes'
import type { RankValues } from './heroes'
import {
  BEST_WAVE_MAP_FIELDS, EXPONENT_SUFFIX, FIXED_FIELDS, banFieldBase, findMissingFields, planFields, refName,
} from './model-fields'
import type { FieldPlan } from './model-fields'
import {
  isBigDouble, isObscured, numberToLog10, readBigLog10, readBoolean, readDouble, readInteger, readObscuredInt, readScalar,
} from './obscured'
import { SaveFieldError } from './types'
import type {
  AccountState, CurrencyId, HeroClassSource, RateId, RawSave, StoredRate, UpgradeModel,
} from './types'

export { requiredSaveFields } from './model-fields'
export { SaveFieldError } from './types'

const FIELD = FIXED_FIELDS
/**
 * The oldest game version whose saves the page reads. Older saves lay their data out differently or lack
 * fields the model reads (v17.1 added the account fields of its new upgrades), and a missing field is
 * never read as 0, so such a save gets "update the game and save again" instead.
 */
export const FIRST_CURRENT_VERSION = 17.1
/** `lastVersionPlayed` is a single-precision float: 17.02 is stored as 17.0200004. */
const VERSION_DIGITS = 6

function missingFieldsError(fields: string[]): SaveFieldError {
  return new SaveFieldError('missing-fields', fields, `The save lacks fields the model reads: ${fields.join(', ')}`)
}

/** The version the save was last played on, and whether that build is older than 17 (a warning, not an error). */
export function readVersion(raw: RawSave): { version: string; isOldVersion: boolean } {
  const value = raw[FIELD.version]
  const parsed = typeof value === 'string' ? (value.trim() === '' ? Number.NaN : Number(value)) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
    throw new SaveFieldError('bad-shape', [FIELD.version], `${FIELD.version}: expected a version number`)
  }
  const rounded = Number(parsed.toPrecision(VERSION_DIGITS))
  return { version: String(rounded), isOldVersion: rounded < FIRST_CURRENT_VERSION }
}

function readProgress(raw: RawSave): AccountState['progress'] {
  return {
    mapIndex: readInteger(raw[FIELD.mapIndex], FIELD.mapIndex),
    wave: readInteger(raw[FIELD.wave], FIELD.wave),
    bestWave: readInteger(raw[FIELD.bestWave], FIELD.bestWave),
    bestWaveByMap: BEST_WAVE_MAP_FIELDS.map((field) => readInteger(raw[field], field)),
    lastPrestigeWave: readInteger(raw[FIELD.lastPrestigeWave], FIELD.lastPrestigeWave),
  }
}

function readEnemy(raw: RawSave): AccountState['enemy'] {
  return {
    baseHpLog10: readBigLog10(raw[FIELD.baseEnemyHp], FIELD.baseEnemyHp),
    strongClass: readInteger(raw[FIELD.strongClass], FIELD.strongClass),
    weakClass: readInteger(raw[FIELD.weakClass], FIELD.weakClass),
  }
}

// The model names how each stored amount is written: a BigDouble, a double or an int.
function amountLog10(value: unknown, kind: string, label: string): number {
  if (kind === 'big') return readBigLog10(value, label)
  if (kind === 'double') return numberToLog10(readDouble(value, label), label)
  if (kind === 'int') return numberToLog10(readInteger(value, label), label)
  throw new Error(`upgrade model: unknown amount kind "${kind}" for ${label}`)
}

function readCurrencies(raw: RawSave, model: UpgradeModel): AccountState['currencies'] {
  const entries = Object.entries(model.currencies).map(([id, currency]) => [
    id,
    { log10: amountLog10(raw[currency.saveField], currency.kind, currency.saveField) },
  ])
  return Object.fromEntries(entries) as Record<CurrencyId, { log10: number }>
}

const isOutOfRange = (value: unknown): boolean => typeof value === 'number' && (!Number.isFinite(value) || value < 0)

// A stored number that is negative or not finite: as written, as an active Obscured fake value, as
// a BigDouble part, or as a hidden Obscured int.
function isOutOfRangeAmount(value: unknown, kind: string, label: string): boolean {
  if (isBigDouble(value)) return isOutOfRange(value.mantissa) || !Number.isFinite(value.exponent)
  if (!isObscured(value)) return isOutOfRange(value)
  if (!value.inited) return false
  if (value.fakeValueActive) return isOutOfRange(value.fakeValue)
  return kind === 'int' && readObscuredInt(value, label) < 0
}

// Rates are optional: a stored rate of 0 (nothing tracked yet), or one that is negative or not
// finite (a sentinel some saves carry), is no rate. A value of an unknown shape is still an error.
function rateLog10(raw: RawSave, field: string | null, kind: string): number | null {
  if (field === null) return null
  if (isOutOfRangeAmount(raw[field], kind, field)) return null
  const log10 = amountLog10(raw[field], kind, field)
  return Number.isFinite(log10) ? log10 : null
}

function readRates(raw: RawSave, model: UpgradeModel): AccountState['rates'] {
  const entries = Object.entries(model.rates).map(([id, rate]): [string, StoredRate] => [
    id,
    { currentLog10: rateLog10(raw, rate.current, rate.kind), bestLog10: rateLog10(raw, rate.best, rate.kind) },
  ])
  return Object.fromEntries(entries) as Record<RateId, StoredRate>
}

function readLevels(raw: RawSave, plan: FieldPlan): Record<string, number> {
  return Object.fromEntries(plan.levels.map((field) => [field, readInteger(raw[field], field)]))
}

function readFlags(raw: RawSave, plan: FieldPlan): Record<string, boolean> {
  const entries = plan.flags.map((ref): [string, boolean] => {
    const stored = ref.index === undefined ? raw[ref.field] : (raw[ref.field] as unknown[])[ref.index]
    return [refName(ref), readBoolean(stored, refName(ref))]
  })
  return Object.fromEntries(entries)
}

function readBanInput(raw: RawSave, field: string): number | boolean {
  if (!field.endsWith(EXPONENT_SUFFIX)) return readScalar(raw[field], field)
  const stored = raw[banFieldBase(field)]
  if (!isBigDouble(stored) || !Number.isFinite(stored.exponent)) {
    throw new SaveFieldError('bad-shape', [field], `${field}: expected a BigDouble with a finite exponent`)
  }
  return stored.exponent
}

function readBanInputs(raw: RawSave, plan: FieldPlan, ranks: RankValues): Record<string, number | boolean> {
  const inputs = Object.fromEntries(plan.banFields.map((field) => [field, readBanInput(raw, field)]))
  return { ...inputs, heroRankSum: ranks.heroRankSum, maxRankBeforeAscension: ranks.maxRankBeforeAscension }
}

function readLastPlayed(raw: RawSave): string | null {
  const value = raw[FIELD.lastPlayed]
  if (typeof value !== 'string') {
    throw new SaveFieldError('bad-shape', [FIELD.lastPlayed], `${FIELD.lastPlayed}: expected text`)
  }
  return value.trim() === '' ? null : value
}

/**
 * The account state of a decoded save.
 * @throws SaveFieldError `missing-fields` (with the list of absent fields) when the save lacks a
 *   field the model or the state reads, `bad-shape` when a field has an unexpected form.
 */
export function readAccount(raw: RawSave, model: UpgradeModel, gameData: HeroClassSource): AccountState {
  const plan = planFields(model)
  const lists = parseHeroLists(raw)
  const missing = [...findMissingFields(raw, plan.required), ...(lists ? heroEntryGaps(lists) : [])].sort()
  if (missing.length > 0 || lists === null) throw missingFieldsError(missing)
  checkHeroJoin(lists, gameData)

  return {
    ...readVersion(raw),
    progress: readProgress(raw),
    enemy: readEnemy(raw),
    currencies: readCurrencies(raw, model),
    rates: readRates(raw, model),
    levels: readLevels(raw, plan),
    flags: readFlags(raw, plan),
    banInputs: readBanInputs(raw, plan, readRankValues(lists)),
    activeHeroes: readActiveHeroes(lists, gameData),
    heroRanks: readHeroRanks(lists),
    settings: {
      gameSpeed: readInteger(raw[FIELD.gameSpeed], FIELD.gameSpeed),
      automation: readBoolean(raw[FIELD.automation], FIELD.automation),
    },
    times: { lastPlayed: readLastPlayed(raw) },
  }
}
