// The team account read from a decoded save (src/lib/save/decode.ts: personal fields are already
// dropped there). Pure: the input is not changed, and only the fields of the derived field list are
// read. A field the model needs that the save lacks is an error that names it; so is a value of an
// unexpected shape. No error carries text of the save.
import { checkHeroJoin, parseHeroLists } from '../save/heroes'
import { FIXED_FIELDS, findMissingFields } from '../save/model-fields'
import { readBoolean, readInteger, readScalar } from '../save/obscured'
import type { RawSave } from '../save/types'
import { deriveTeamFields } from './fields'
import type { AccountField } from './fields'
import { heroEntryGaps, readHeroStates } from './heroes'
import { readMaps } from './maps'
import type { ReadTeamAccountOptions, TeamAccount, TeamGameData, TeamModels } from './types'
import { assertWholeNumber, badShape, missingFieldsError } from './validate'

type Values = Pick<TeamAccount, 'levels' | 'flags'>

/** The first wave of a run: the lowest reference wave. */
const FIRST_WAVE = 1

function readNumber(value: unknown, label: string): number {
  const scalar = readScalar(value, label)
  if (typeof scalar !== 'number') throw badShape(label, 'a number')
  return scalar
}

function readFlagList(value: unknown, label: string, flags: Record<string, boolean>): void {
  if (!Array.isArray(value)) throw badShape(label, 'a list of booleans')
  value.forEach((entry, at) => {
    flags[`${label}[${at}]`] = readBoolean(entry, `${label}[${at}]`)
  })
}

// A field the model reads without saying what it is: a list, a boolean or a number, as it is stored.
function readOpen(value: unknown, label: string, values: Values): void {
  if (Array.isArray(value)) {
    readFlagList(value, label, values.flags)
    return
  }
  const scalar = readScalar(value, label)
  if (typeof scalar === 'boolean') values.flags[label] = scalar
  else values.levels[label] = scalar
}

function readAccountField(raw: RawSave, entry: AccountField, values: Values): void {
  const { field, kind } = entry
  if (kind === 'level') values.levels[field] = readNumber(raw[field], field)
  else if (kind === 'flag') values.flags[field] = readBoolean(raw[field], field)
  else if (kind === 'list') readFlagList(raw[field], field, values.flags)
  else readOpen(raw[field], field, values)
}

function readAccountValues(raw: RawSave, account: AccountField[]): Values {
  const values: Values = { levels: {}, flags: {} }
  for (const entry of account) readAccountField(raw, entry, values)
  return values
}

/** A wave number of the save: a whole number from 0. */
function readWave(raw: RawSave, field: string): number {
  const wave = readInteger(raw[field], field)
  if (!Number.isInteger(wave) || wave < 0) throw badShape(field, 'a whole wave number from 0')
  return wave
}

/** The shield pair of the saved run: the strong and weak hero classes. */
function readShield(raw: RawSave): { strong: number; weak: number } {
  const read = (field: string): number => {
    const value = readInteger(raw[field], field)
    if (!Number.isInteger(value) || value < 0) throw badShape(field, 'a hero class number')
    return value
  }
  return { strong: read(FIXED_FIELDS.strongClass), weak: read(FIXED_FIELDS.weakClass) }
}

/**
 * The account of a decoded save: every hero type with its rank, level, mastery and attributes, the
 * account levels and flags the model terms read, the map perks and placement slots, and the waves.
 * @param options.referenceWave the wave a team is evaluated at; the wave of the saved run (at least 1) when omitted
 * @throws SaveFieldError `missing-fields` (listing the absent fields) or `bad-shape`
 * @throws RangeError for a reference wave that is not a whole number from 1
 */
export function readTeamAccount(raw: RawSave, models: TeamModels, gameData: TeamGameData, options: ReadTeamAccountOptions = {}): TeamAccount {
  if (options.referenceWave !== undefined) assertWholeNumber(options.referenceWave, 'referenceWave', 1)
  const fields = deriveTeamFields(models)
  const lists = parseHeroLists(raw)
  const missing = [...findMissingFields(raw, fields.required), ...(lists ? heroEntryGaps(lists, fields.hero) : [])]
  if (missing.length > 0 || lists === null) throw missingFieldsError(missing)
  checkHeroJoin(lists, gameData)

  const bestWave = readWave(raw, FIXED_FIELDS.bestWave)
  const currentWave = readWave(raw, FIXED_FIELDS.wave)
  const { heroes, runLevel } = readHeroStates(lists, fields.hero, gameData)
  return {
    source: 'save',
    heroes,
    ...readAccountValues(raw, fields.account),
    ...readMaps(raw, fields.maps),
    // The run's wave is where the team farms; a save that never reached a wave still has a first one.
    referenceWave: options.referenceWave ?? Math.max(FIRST_WAVE, currentWave),
    bestWave,
    currentWave,
    currentShield: readShield(raw),
    runLevel,
  }
}
