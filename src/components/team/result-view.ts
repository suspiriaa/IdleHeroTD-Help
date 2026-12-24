// What the team screen draws for a team of the search: one pin per member on its placement slot, the
// strip (copies with the same style and settings shown once, with their count), and one card per active
// synergy with its owner and how many owner copies activate it. Pure: the data comes in as arguments,
// image paths stay relative to public/game-assets/.
import type { TeamEvaluation } from '../../lib/team-eval/evaluate'
import type { EvalGameData, Goal } from '../../lib/team-eval/types'
import type { TeamSynergy } from '../../lib/team-view'
import type { EffectTag, MapData, PixelPoint } from '../../lib/types'
import type { TeamNames } from './team-text'

/** The range setting of a member that gives none: the full range (cp.rangeSlider 1). */
const FULL_RANGE = 1

/** A member standing on its spot of the map picture. */
export interface ResultPin {
  /** The strip entry the pin belongs to (stripKeyOf). */
  stripKey: string
  heroId: string
  name: string
  /** Head picture path under public/game-assets/; null when the hero has no art. */
  head: string | null
  slot: number
  px: PixelPoint
  style: string
  skillSupport: boolean
  /** The range setting, 0 to 1. */
  rangeSlider: number
  /** The member's share of the wave's kills at the reference wave, 0 to 1. */
  shareOfKills: number
}

/** Copies of a hero with the same style and settings. */
export interface ResultStripEntry {
  key: string
  heroId: string
  name: string
  head: string | null
  count: number
  style: string
  skillSupport: boolean
  rangeSlider: number
}

/** A synergy card of the result: the game's card, with the hero whose slot lists the synergy. */
export interface ResultSynergy extends TeamSynergy {
  ownerId: string
}

export interface ResultView {
  pins: ResultPin[]
  strip: ResultStripEntry[]
  synergies: ResultSynergy[]
}

interface EffectInfo {
  label: string
  token: string
  tags: EffectTag[]
}

/** The game's label, token and tags of every synergy effect name, from the merged synergy records. */
function effectIndexOf(gameData: EvalGameData): Map<string, EffectInfo> {
  const index = new Map<string, EffectInfo>()
  for (const record of gameData.synergies) {
    if (!index.has(record.effectName)) index.set(record.effectName, { label: record.effectLabel, token: record.effectToken, tags: [...record.tags] })
  }
  return index
}

/** The names the result texts need, looked up in the game data. */
export function teamNamesOf(gameData: EvalGameData): TeamNames {
  const heroes = new Map(gameData.heroes.map((hero) => [hero.id, hero.name]))
  const owners = new Map(gameData.ownedSynergies.map((record) => [record.id, record.ownerHeroId]))
  const effects = effectIndexOf(gameData)
  return {
    hero: (heroId) => heroes.get(heroId) ?? null,
    synergyOwner: (synergyId) => owners.get(synergyId) ?? null,
    effect: (name) => {
      const info = effects.get(name)
      return info ? { label: info.label, token: info.token, tag: info.tags[0] ?? 'utility' } : null
    },
  }
}

export interface ResultViewArgs {
  team: Pick<TeamEvaluation, 'members' | 'yield' | 'activeSynergies'>
  goal: Goal
  gameData: EvalGameData
  mapData: MapData
  mapIndex: number
}

/** Copies with the same hero, style and settings share a strip entry. */
export const stripKeyOf = (pin: Pick<ResultPin, 'heroId' | 'style' | 'skillSupport' | 'rangeSlider'>): string =>
  `${pin.heroId}|${pin.style}|${pin.skillSupport}|${pin.rangeSlider}`

const headOf = (mapData: MapData, heroId: string): string | null =>
  (Object.hasOwn(mapData.heroes, heroId) ? mapData.heroes[heroId].head || null : null)

function buildPins({ team, gameData, mapData, mapIndex }: ResultViewArgs): ResultPin[] {
  const map = mapData.maps.find((entry) => entry.index === mapIndex)
  if (!map) throw new Error(`Map index ${mapIndex} is not in the map data`)
  const pxBySlot = new Map(map.placements.map((placement) => [placement.num, placement.px]))
  const shareBySlot = new Map(team.yield.perHero.map((hero) => [hero.slot, hero.shareOfKills]))
  const names = new Map(gameData.heroes.map((hero) => [hero.id, hero.name]))
  return [...team.members]
    .sort((a, b) => a.slot - b.slot)
    .map((member) => {
      const px = pxBySlot.get(member.slot)
      if (!px) throw new Error(`Map "${map.key}" has no placement ${member.slot}`)
      const settings = { heroId: member.heroId, style: member.style, skillSupport: member.skillSupport ?? false, rangeSlider: member.rangeSlider ?? FULL_RANGE }
      return {
        stripKey: stripKeyOf(settings),
        heroId: member.heroId,
        name: names.get(member.heroId) ?? member.heroId,
        head: headOf(mapData, member.heroId),
        slot: member.slot,
        px: { x: px.x, y: px.y },
        style: member.style,
        skillSupport: settings.skillSupport,
        rangeSlider: settings.rangeSlider,
        shareOfKills: shareBySlot.get(member.slot) ?? 0,
      }
    })
}

/** Copies with the same hero, style and settings, in the order their hero first stands on the map. */
function buildStrip(pins: ReadonlyArray<ResultPin>): ResultStripEntry[] {
  const entries = new Map<string, ResultStripEntry>()
  for (const pin of pins) {
    const key = pin.stripKey
    const known = entries.get(key)
    entries.set(key, known ? { ...known, count: known.count + 1 } : {
      key, heroId: pin.heroId, name: pin.name, head: pin.head, count: 1, style: pin.style, skillSupport: pin.skillSupport, rangeSlider: pin.rangeSlider,
    })
  }
  const firstOfHero = new Map<string, number>()
  pins.forEach((pin, at) => {
    if (!firstOfHero.has(pin.heroId)) firstOfHero.set(pin.heroId, at)
  })
  return [...entries.values()].sort((a, b) => (firstOfHero.get(a.heroId) ?? 0) - (firstOfHero.get(b.heroId) ?? 0))
}

function buildSynergies({ team, goal, gameData, mapData }: ResultViewArgs): ResultSynergy[] {
  const records = new Map(gameData.ownedSynergies.map((record) => [record.id, record]))
  const effects = effectIndexOf(gameData)
  const groups = new Map<string, ResultViewArgs['team']['activeSynergies']>()
  for (const entry of [...team.activeSynergies].sort((a, b) => a.ownerSlot - b.ownerSlot)) {
    groups.set(entry.synergyId, [...(groups.get(entry.synergyId) ?? []), entry])
  }
  const cards = [...groups.entries()].map(([synergyId, entries]): ResultSynergy => {
    const record = records.get(synergyId)
    if (!record) throw new Error(`Synergy "${synergyId}" is not in the game data`)
    const effect = effects.get(record.effectName)
    const tags = effect?.tags ?? []
    return {
      id: synergyId,
      ownerId: record.ownerHeroId,
      heroIds: [...record.memberHeroIds],
      heads: record.memberHeroIds.map((heroId) => headOf(mapData, heroId)),
      effectKey: tags.includes(goal) ? goal : (tags[0] ?? 'utility'),
      effectToken: effect?.token ?? record.effectName,
      amount: entries[0].amount,
      count: entries.length,
      scope: entries[0].scope,
      label: effect?.label ?? record.effectName,
    }
  })
  return cards.sort((a, b) => b.count - a.count || (b.amount ?? 0) - (a.amount ?? 0) || a.id.localeCompare(b.id))
}

/** The pins, strip and synergy cards of a team of the search on its map. */
export function buildResultView(args: ResultViewArgs): ResultView {
  const pins = buildPins(args)
  return { pins, strip: buildStrip(pins), synergies: buildSynergies(args) }
}
