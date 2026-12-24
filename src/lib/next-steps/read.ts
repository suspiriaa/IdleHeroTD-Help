// The part of a decoded save the "what to do now" section reads besides the account and the team part
// (pipeline/progress-model.json): the map in play and the preset each map loads, the ascension statistics
// and the weekly tasks. Read once at decode time; the decoded save is not kept. An absent field is a
// missing-fields error, a field of another shape a bad-shape error; neither message carries a save value.
import { parseList } from '../save/heroes'
import { readInteger } from '../save/obscured'
import { SaveFieldError } from '../save/types'
import type { RawSave } from '../save/types'
import { readTimeSave } from '../time/read'
import type { TimeModel, TimeSave } from '../time/types'
import type { ProgressModel, ProgressSave, WeeklyTask } from './types'

/** The hero list whose index is the HeroId (team-account and save readers alike). */
const PREFAB_LIST = 'listHeroDataPrefabs'

interface HeroIds { heroes: ReadonlyArray<{ id: string }> }

const badShape = (field: string): SaveFieldError => new SaveFieldError('bad-shape', [field], `the save field ${field} does not have the expected shape`)

function integerList(raw: RawSave, field: string): number[] {
  const list = raw[field]
  if (!Array.isArray(list)) throw badShape(field)
  return list.map((value, at) => {
    try {
      return readInteger(value, `${field}[${at}]`)
    } catch {
      throw badShape(field)
    }
  })
}

function integer(raw: RawSave, field: string): number {
  try {
    return readInteger(raw[field], field)
  } catch {
    throw badShape(field)
  }
}

function heroIdAt(index: number, gameData: HeroIds, field: string): string {
  const hero = Number.isInteger(index) ? gameData.heroes[index] : undefined
  if (!hero) throw badShape(field)
  return hero.id
}

function requiredFields(model: ProgressModel): string[] {
  const { panel, limit } = model.ascension
  return [
    model.defaultPreset.mapField, model.defaultPreset.saveField, panel.heroRanks.saveField, panel.orAscended.saveField, limit.saveField,
    PREFAB_LIST, ...Object.values(model.weeklyTasks.saveFields),
  ]
}

function readWeekly(raw: RawSave, model: ProgressModel): WeeklyTask[] {
  const fields = model.weeklyTasks.saveFields
  const [types, tiers, current, required, params] = [fields.type, fields.tier, fields.current, fields.required, fields.param].map((field) => integerList(raw, field))
  const mismatched = [fields.tier, fields.current, fields.required, fields.param].find((_, at) => [tiers, current, required, params][at].length !== types.length)
  if (mismatched) throw badShape(mismatched)
  return types.map((type, at) => {
    const task = model.weeklyTasks.members[type]
    if (task === undefined) throw badShape(fields.type)
    return { task, tier: tiers[at], current: current[at], required: required[at], param: params[at] }
  })
}

function highestRanks(raw: RawSave, model: ProgressModel, gameData: HeroIds): Record<string, number> {
  const { field } = model.ascension.panel.heroesAtRank
  let entries: Array<Record<string, unknown>>
  try {
    entries = parseList(raw, PREFAB_LIST)
  } catch {
    throw badShape(PREFAB_LIST)
  }
  return Object.fromEntries(entries.map((entry, at) => {
    try {
      return [heroIdAt(at, gameData, PREFAB_LIST), readInteger(entry[field], `${PREFAB_LIST}[${at}].${field}`)]
    } catch {
      throw badShape(`${PREFAB_LIST}[].${field}`)
    }
  }))
}

// The time part, or null when the save lacks one of its fields: the section then shows no times.
function timeOf(raw: RawSave, timeModel: TimeModel | undefined): TimeSave | null {
  if (!timeModel) return null
  try {
    return readTimeSave(raw, timeModel)
  } catch (error) {
    if (error instanceof SaveFieldError) return null
    throw error
  }
}

/** The progress part of a decoded save; with the time model also its time part (pipeline/time-model.json). */
export function readProgressSave(raw: RawSave, model: ProgressModel, gameData: HeroIds, timeModel?: TimeModel): ProgressSave {
  const missing = requiredFields(model).filter((field) => !Object.hasOwn(raw, field))
  if (missing.length > 0) throw new SaveFieldError('missing-fields', missing, 'the save lacks fields the next steps read')
  const { panel, limit } = model.ascension
  return {
    mapIndex: integer(raw, model.defaultPreset.mapField),
    defaultPresets: integerList(raw, model.defaultPreset.saveField),
    ascension: {
      heroRanks: integer(raw, panel.heroRanks.saveField),
      totalAscensions: integer(raw, panel.orAscended.saveField),
      ascended: integerList(raw, limit.saveField).map((index) => heroIdAt(index, gameData, limit.saveField)),
      highestRankBeforeAscension: highestRanks(raw, model, gameData),
    },
    weekly: readWeekly(raw, model),
    time: timeOf(raw, timeModel),
  }
}
