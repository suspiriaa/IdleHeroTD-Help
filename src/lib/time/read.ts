// The part of a decoded save the time module reads: the speed setting and upgrade levels, what the game tracked
// since the last prestige, the best rates, the offline terms and every hero's rank exp. The fields come from
// pipeline/time-model.json, so a field the table names and the save lacks is an explicit error, never a silent 0.
import { parseEntry } from '../save/heroes'
import { readBigLog10, readBoolean, readDouble, readInteger } from '../save/obscured'
import { SaveFieldError } from '../save/types'
import type { RawSave } from '../save/types'
import type { TimeModel, TimeSave } from './types'

const TRACKED = ['waves', 'gold', 'energy', 'exp'] as const

/** Every top-level save field readTimeSave reads, sorted. */
export function timeSaveFields(model: TimeModel): string[] {
  const { gameSpeed, rates, offline, rankExp } = model
  const fields = [
    gameSpeed.setting.saveField,
    ...gameSpeed.add.map((term) => term.saveField),
    gameSpeed.spell.saveField,
    ...gameSpeed.highestSetting.saveFields,
    rates.trackedTime.saveField,
    ...TRACKED.map((key) => rates.tracked[key].saveField),
    offline.wavesPerHour.saveField,
    offline.capSecondsWithPerk.saveField,
    offline.gemsPerLevel.saveField,
    offline.stuckFactor.saveField,
    offline.gold.saveField,
    offline.energy.saveField,
    offline.exp.saveField,
    offline.exp.ascensionsField,
    rankExp.saveFields.list,
    rankExp.newWave.saveField,
  ]
  return [...new Set(fields)].sort()
}

function readHeroes(raw: RawSave, model: TimeModel): TimeSave['heroes'] {
  const { list, exp, rank, ascension } = model.rankExp.saveFields
  const entries = raw[list]
  if (!Array.isArray(entries)) throw new SaveFieldError('bad-shape', [list], `${list}: expected a list`)
  return entries.map((value, at) => {
    const label = `${list}[${at}]`
    const entry = parseEntry(value, label)
    return {
      rank: readInteger(entry[rank], `${label}.${rank}`),
      ascension: readInteger(entry[ascension], `${label}.${ascension}`),
      rankExp: readDouble(entry[exp], `${label}.${exp}`),
    }
  })
}

/**
 * The time part of a decoded save.
 * @throws SaveFieldError `missing-fields` naming the absent fields, `bad-shape` for a field of an unexpected form
 */
export function readTimeSave(raw: RawSave, model: TimeModel): TimeSave {
  const missing = timeSaveFields(model).filter((field) => !Object.hasOwn(raw, field))
  if (missing.length > 0) throw new SaveFieldError('missing-fields', missing, `The save lacks fields the time model reads: ${missing.join(', ')}`)
  const number = (field: string) => readDouble(raw[field], field)
  const integer = (field: string) => readInteger(raw[field], field)
  const { gameSpeed, rates, offline } = model
  const termOf = (name: string) => gameSpeed.add.find((term) => term.term === name)?.saveField
  const optional = (field: string | undefined) => (field === undefined ? 0 : integer(field))
  return {
    speed: {
      setting: integer(gameSpeed.setting.saveField),
      runeMaster: optional(termOf('runeMaster')),
      wavePerk: optional(termOf('wavePerk')),
      spellLevel: integer(gameSpeed.spell.saveField),
      upgradeLevels: gameSpeed.highestSetting.saveFields.map(integer),
    },
    tracked: {
      seconds: number(rates.trackedTime.saveField),
      waves: integer(rates.tracked.waves.saveField),
      goldLog10: readBigLog10(raw[rates.tracked.gold.saveField], rates.tracked.gold.saveField),
      energy: number(rates.tracked.energy.saveField),
      exp: number(rates.tracked.exp.saveField),
    },
    best: {
      goldLog10: readBigLog10(raw[offline.gold.saveField], offline.gold.saveField),
      energy: number(offline.energy.saveField),
      exp: number(offline.exp.saveField),
    },
    wavesPerHour: integer(offline.wavesPerHour.saveField),
    offline: {
      hasPerk: readBoolean(raw[offline.capSecondsWithPerk.saveField], offline.capSecondsWithPerk.saveField),
      gemsLevel: integer(offline.gemsPerLevel.saveField),
      prestigeUnlocked: readBoolean(raw[offline.stuckFactor.saveField], offline.stuckFactor.saveField),
      totalAscensions: integer(offline.exp.ascensionsField),
    },
    runHighestWave: integer(model.rankExp.newWave.saveField),
    heroes: readHeroes(raw, model),
  }
}
