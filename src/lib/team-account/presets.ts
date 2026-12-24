// The presets a player saved for a map: `map{N}Preset{n}HeroData` holds one JSON string per hero of
// the preset (cp::bnh), with its HeroId, placement slot, combat style, level and target settings: Skill
// Support (targetSkillSupport) and the range setting (rangeSlider), which the evaluator models, and
// targetNoSkills, targetSkillBossesOnly and targetFocusBosses, which it does not (they only flag the
// preset). Empty presets (the save keeps all of them) are left out. A preset that cannot be read is
// listed with the reason, and the other presets of the map are read all the same. The preset names a
// player types are dropped when the save is decoded and are not read here.
import { parseEntry } from '../save/heroes'
import { readBoolean, readDouble, readInteger } from '../save/obscured'
import { SaveFieldError } from '../save/types'
import type { RawSave } from '../save/types'
import { deriveTeamFields } from './fields'
import type { MapPreset, MapPresets, PresetMember, PresetReadProblem, TeamGameData, TeamModels, UnreadablePreset } from './types'
import { badShape, missingFieldsError } from './validate'

/** The settings of an entry the evaluator does not model: any of them set flags the preset. */
const OTHER_TARGETING = ['targetNoSkills', 'targetSkillBossesOnly', 'targetFocusBosses'] as const
const ENTRY_FIELDS = ['heroId', 'placementNum', 'combatStyle', 'level', 'targetSkillSupport', 'rangeSlider', ...OTHER_TARGETING] as const

type Entry = Record<string, unknown>

/** What a member of a preset is read against. */
interface Context {
  gameData: TeamGameData
  styles: Map<number, string>
  /** The placement slots of the map. */
  slots: number
}

/** Why one preset cannot be read, raised inside the reading of that preset only. */
class PresetProblemError extends Error {
  constructor(readonly reason: PresetReadProblem, readonly member: number | null, readonly fields: string[]) {
    super(`a preset cannot be read: ${reason}`)
  }
}

const problem = (reason: PresetReadProblem, member: number | null, fields: string[]): PresetProblemError =>
  new PresetProblemError(reason, member, fields)

// A value of the entry: a save value that cannot be read is a member whose shape is not one hero's.
function valueOf<T>(read: () => T, at: number): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof SaveFieldError) throw problem('memberShape', at, error.fields)
    throw error
  }
}

// The preset lists of a map by preset number: the keys `map<mapIndex>Preset<n>HeroData`.
function presetKeys(raw: RawSave, mapIndex: number): Array<{ preset: number; key: string }> {
  const pattern = new RegExp(`^map${mapIndex}Preset(\\d+)HeroData$`)
  return Object.keys(raw)
    .flatMap((key) => {
      const match = pattern.exec(key)
      return match ? [{ preset: Number(match[1]), key }] : []
    })
    .sort((a, b) => a.preset - b.preset)
}

function styleNames(models: Pick<TeamModels, 'styles'>): Map<number, string> {
  return new Map(Object.entries(models.styles.styles).map(([name, style]) => [style.enumValue, name]))
}

function readRange(value: unknown, label: string): number {
  const range = readDouble(value, label)
  if (!(range >= 0 && range <= 1)) throw badShape(label, `a range setting from 0 to 1 (got ${range})`)
  return range
}

function readMember(entry: Entry, at: number, label: string, context: Context): PresetMember {
  const { gameData, styles, slots } = context
  const field = (name: string): string => `${label}.${name}`
  const heroId = valueOf(() => readInteger(entry.heroId, field('heroId')), at)
  const hero = Number.isInteger(heroId) ? gameData.heroes[heroId] : undefined
  if (!hero) throw problem('unknownHero', at, [field('heroId')])
  const slot = valueOf(() => readInteger(entry.placementNum, field('placementNum')), at)
  if (!Number.isInteger(slot) || slot < 0 || slot >= slots) throw problem('slotOffMap', at, [field('placementNum')])
  const style = styles.get(valueOf(() => readInteger(entry.combatStyle, field('combatStyle')), at))
  if (style === undefined) throw problem('unknownStyle', at, [field('combatStyle')])
  const level = valueOf(() => readInteger(entry.level, field('level')), at)
  if (!Number.isInteger(level) || level < 0) throw problem('memberShape', at, [field('level')])
  const skillSupport = valueOf(() => readBoolean(entry.targetSkillSupport, field('targetSkillSupport')), at)
  const rangeSlider = valueOf(() => readRange(entry.rangeSlider, field('rangeSlider')), at)
  return { heroId: hero.id, style, slot, level, skillSupport, rangeSlider }
}

/** True when an entry sets a targeting setting the evaluator does not model. */
const usesOtherTargeting = (entry: Entry, at: number, label: string): boolean =>
  OTHER_TARGETING.some((name) => valueOf(() => readBoolean(entry[name], `${label}.${name}`), at))

function entriesOf(raw: RawSave, key: string): Entry[] {
  const list = raw[key]
  if (!Array.isArray(list)) throw problem('notATeam', null, [key])
  const entries = list.map((value, at) => valueOf(() => parseEntry(value, `${key}[${at}]`), at))
  const gaps = ENTRY_FIELDS.filter((name) => entries.some((entry) => !Object.hasOwn(entry, name)))
  if (gaps.length > 0) {
    const first = entries.findIndex((entry) => gaps.some((name) => !Object.hasOwn(entry, name)))
    throw problem('memberShape', first, gaps.map((name) => `${key}[].${name}`))
  }
  return entries
}

/** One preset: its members, or null when it is empty; throws PresetProblemError when it cannot be read. */
function readPreset(raw: RawSave, preset: number, key: string, context: Context): MapPreset | null {
  const entries = entriesOf(raw, key)
  if (entries.length === 0) return null
  const taken = new Set<number>()
  const members = entries.map((entry, at) => {
    const member = readMember(entry, at, `${key}[${at}]`, context)
    if (taken.has(member.slot)) throw problem('duplicateSlot', at, [`${key}[${at}].placementNum`])
    taken.add(member.slot)
    return member
  })
  const otherTargeting = entries.map((entry, at) => usesOtherTargeting(entry, at, `${key}[${at}]`)).some(Boolean)
  return { preset, members, otherTargeting }
}

// The number of placement slots of a map: the length of the save's list of slot bonuses.
function slotCount(raw: RawSave, field: string): number {
  if (!Object.hasOwn(raw, field)) throw missingFieldsError([field])
  const list = raw[field]
  if (!Array.isArray(list)) throw badShape(field, 'a list of placement bonuses')
  return list.length
}

/**
 * The saved presets of a map, in preset order: those that can be read, each with its heroes (hero,
 * style, slot, the level the preset stores and the target settings), and those that cannot, each with
 * the reason (the codes of the search's PresetProblem), the entry and the fields concerned. Empty
 * presets are in neither list.
 * @param mapIndex `onMapNum` of the map, 0 to 6
 * @param models `styles` gives the combat style names of the enum values; `goalsMaps` the maps
 * @throws RangeError for a map index that is not a map
 * @throws SaveFieldError `missing-fields` for a save without presets of the map or without the list of
 *   slots of the map; `bad-shape` for a list of slots that is not a list
 */
export function readMapPresets(raw: RawSave, mapIndex: number, gameData: TeamGameData, models: TeamModels): MapPresets {
  const map = deriveTeamFields(models).maps.find((entry) => entry.mapIndex === mapIndex)
  if (!Number.isInteger(mapIndex) || map === undefined) throw new RangeError(`mapIndex ${String(mapIndex)} is not a map of the game`)
  const keys = presetKeys(raw, mapIndex)
  if (keys.length === 0) throw missingFieldsError([`map${mapIndex}Preset1HeroData`])

  const context: Context = { gameData, styles: styleNames(models), slots: slotCount(raw, map.slotsEquipped) }
  const presets: MapPreset[] = []
  const unreadable: UnreadablePreset[] = []
  for (const { preset, key } of keys) {
    try {
      const read = readPreset(raw, preset, key, context)
      if (read) presets.push(read)
    } catch (error) {
      if (!(error instanceof PresetProblemError)) throw error
      unreadable.push({ preset, reason: error.reason, member: error.member, fields: error.fields })
    }
  }
  return { presets, unreadable }
}
