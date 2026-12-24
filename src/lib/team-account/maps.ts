// The map side of the account: the perks equipped on each map, the level of every perk, and the
// bonus (with its level) on each placement slot. The names of the save fields come from
// goals-maps.json through the derived field list.
import { readInteger } from '../save/obscured'
import type { MapFields } from './fields'
import type { PlacementSlot, TeamAccount } from './types'
import { badShape } from './validate'

export type MapSide = Pick<TeamAccount, 'mapPerksEquipped' | 'mapPerkLevels' | 'placementSlots'>

function readEnumList(raw: Record<string, unknown>, field: string): number[] {
  const list = raw[field]
  if (!Array.isArray(list)) throw badShape(field, 'a list of numbers')
  return list.map((value, at) => readInteger(value, `${field}[${at}]`))
}

function readEquipped(raw: Record<string, unknown>, map: MapFields, perkByEnum: ReadonlyMap<number, string>): string[] {
  if (map.equipped === null) return []
  const field = map.equipped
  return readEnumList(raw, field).map((value, at) => {
    const perk = perkByEnum.get(value)
    if (perk === undefined) throw badShape(`${field}[${at}]`, `a map perk of goals-maps.json (got ${value})`)
    return perk
  })
}

function readSlots(raw: Record<string, unknown>, map: MapFields): PlacementSlot[] {
  const levels = new Map(map.slotLevels.map((bonus) => [bonus.enumIndex, bonus]))
  return readEnumList(raw, map.slotsEquipped).map((value, at) => {
    if (value === map.empty.enumIndex) return { bonus: map.empty.bonus, level: 0 }
    const bonus = levels.get(value)
    if (bonus === undefined) throw badShape(`${map.slotsEquipped}[${at}]`, `a placement bonus of goals-maps.json (got ${value})`)
    return { bonus: bonus.bonus, level: readInteger(raw[bonus.levelField], bonus.levelField) }
  })
}

/** The perks, perk levels and placement slots of every map in the derived field list. */
export function readMaps(raw: Record<string, unknown>, maps: MapFields[]): MapSide {
  const perkByEnum = new Map(maps.flatMap((map) => map.perks.map((perk) => [perk.enumIndex, perk.perk] as const)))
  const side: MapSide = { mapPerksEquipped: {}, mapPerkLevels: {}, placementSlots: {} }
  for (const map of maps) {
    side.mapPerksEquipped[map.mapIndex] = readEquipped(raw, map, perkByEnum)
    side.placementSlots[map.mapIndex] = readSlots(raw, map)
    for (const perk of map.perks) side.mapPerkLevels[perk.perk] = readInteger(raw[perk.levelField], perk.levelField)
  }
  return side
}
