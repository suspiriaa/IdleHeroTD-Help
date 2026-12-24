// The Immortal Boss part of a decoded save: the league, the event's modifier, the attempts made in the event
// and the statistics the game keeps of the last and of the best attempt, read with the field names of
// pipeline/team-model/goals-pvp-boss.json (save). Pure; only those fields are read. A field the table names
// that the save lacks is an error naming every such field; a value out of shape is an error naming its field.
// No error carries text of the save.
import { readDouble, readInteger } from '../save/obscured'
import type { RawSave } from '../save/types'
import type { PvpBossStat, PvpBossTable, TeamModels } from './types'
import { badShape, missingFieldsError } from './validate'

/** The statistics of one attempt, as the save keeps them. */
export type PvpBossAttempt = Record<PvpBossStat, number>

export interface PvpBossSave {
  /** 1 Bronze, 2 Silver, 3 Gold, 4 Diamond, 5 and up Master; 0 before the first event joined. */
  league: number
  /** The event's modifier (goals-pvp-boss.json enums.modifier); 0, empty, before the first event joined. */
  modifier: number
  /** Attempts made in the current event. */
  attempts: number
  last: PvpBossAttempt
  best: PvpBossAttempt
}

const STATS: ReadonlyArray<PvpBossStat> = ['score', 'hits', 'seconds', 'normalCrits', 'superCrits', 'ultraCrits', 'divineCrits']
/** Statistics kept as fractions (seconds) or doubles (the score); the others are counts. */
const DOUBLE_STATS: ReadonlySet<PvpBossStat> = new Set(['score', 'seconds'])

/** Every save field the table names, in a fixed order. */
export function pvpBossSaveFields(models: Pick<TeamModels, 'goalsPvpBoss'>): string[] {
  const { save } = models.goalsPvpBoss
  return [save.league.field, save.modifier.field, save.attempts.field, ...STATS.map((stat) => save.last.fields[stat]), ...STATS.map((stat) => save.best.fields[stat])]
}

function wholeFrom(raw: RawSave, field: string, min: number): number {
  const value = readInteger(raw[field], field)
  if (!Number.isInteger(value) || value < min) throw badShape(field, `a whole number of at least ${min}`)
  return value
}

function numberFrom(raw: RawSave, field: string): number {
  const value = readDouble(raw[field], field)
  if (value < 0) throw badShape(field, 'a number of at least 0')
  return value
}

function attemptOf(raw: RawSave, fields: Record<PvpBossStat, string>): PvpBossAttempt {
  const entries = STATS.map((stat) => [stat, DOUBLE_STATS.has(stat) ? numberFrom(raw, fields[stat]) : wholeFrom(raw, fields[stat], 0)])
  return Object.fromEntries(entries) as PvpBossAttempt
}

function modifierFrom(raw: RawSave, table: PvpBossTable): number {
  const { field } = table.save.modifier
  const value = wholeFrom(raw, field, 0)
  if (!Object.values(table.enums.modifier).includes(value)) throw badShape(field, 'a modifier of the table')
  return value
}

/**
 * The Immortal Boss part of a save.
 * @throws SaveFieldError (missing-fields, naming every field the save lacks; or a shape error naming one field)
 */
export function readPvpBoss(raw: RawSave, models: Pick<TeamModels, 'goalsPvpBoss'>): PvpBossSave {
  const table = models.goalsPvpBoss
  const missing = pvpBossSaveFields(models).filter((field) => !Object.hasOwn(raw, field))
  if (missing.length > 0) throw missingFieldsError(missing)
  return {
    league: wholeFrom(raw, table.save.league.field, 0),
    modifier: modifierFrom(raw, table),
    attempts: wholeFrom(raw, table.save.attempts.field, 0),
    last: attemptOf(raw, table.save.last.fields),
    best: attemptOf(raw, table.save.best.fields),
  }
}
