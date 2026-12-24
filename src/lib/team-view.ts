import { placeTeam } from './placement'
import type { PlacedHero } from './placement'
import type { selectBestRecommendation } from './team-builder'
import type {
  EffectKey,
  EffectScope,
  EffectTag,
  GameDataset,
  MapData,
  MapInfo,
  PixelPoint,
  RecommendedBuild,
  SynergyRecord,
} from './types'

type Recommendation = ReturnType<typeof selectBestRecommendation>
type PresetEntry = RecommendedBuild['presetEntries'][number]
type SynergyStack = NonNullable<RecommendedBuild['activeSynergyStacks']>[number]

/** A hero copy standing on its spot of the map picture. */
export interface TeamPin {
  heroId: string
  name: string
  /** Head picture path under public/game-assets/; null when the hero has no art. */
  head: string | null
  px: PixelPoint
  style?: string
  reasonKey: 'coverage'
  /** Share of the enemy lanes inside the hero's range from its spot, in whole percent. */
  coveragePct: number
}

export interface TeamStripEntry {
  heroId: string
  name: string
  head: string | null
  count: number
  style?: string
}

export interface TeamSynergy {
  id: string
  /** Head pictures of the members, in the order of `heroIds`. */
  heads: Array<string | null>
  heroIds: string[]
  effectKey: EffectTag
  /** The game's effect token, e.g. `energyUltraAmount`. */
  effectToken: string
  /** Base amount from the game data; null when the game data has none. */
  amount: number | null
  /** How many times the preset can instantiate the synergy. */
  count: number
  scope: EffectScope
  label: string
}

export interface TeamView {
  kind: 'team'
  pins: TeamPin[]
  strip: TeamStripEntry[]
  synergies: TeamSynergy[]
  totals: { effect: EffectKey; synergyCount: number }
}

export interface EmptyTeamView {
  kind: 'empty'
  reasonKey: 'noRecommendation'
}

export interface TeamViewArgs {
  recommendation: Recommendation
  dataset: GameDataset
  mapData: MapData
  mapIndex: number
  effect: EffectKey
}

interface ResolvedStack {
  stack: SynergyStack
  record: SynergyRecord
}

/** The map with the given index; an unknown index is an explicit error. */
export function findMap(mapData: MapData, mapIndex: number): MapInfo {
  const map = mapData.maps.find((candidate) => candidate.index === mapIndex)
  if (!map) throw new Error(`Map index ${mapIndex} is not in the map data`)
  return map
}

function headOf(mapData: MapData, heroId: string): string | null {
  const art = Object.hasOwn(mapData.heroes, heroId) ? mapData.heroes[heroId] : undefined
  return art?.head || null
}

function styleField(entry: PresetEntry): { style?: string } {
  return entry.combatStyle ? { style: entry.combatStyle } : {}
}

function resolveStacks(build: RecommendedBuild, dataset: GameDataset): ResolvedStack[] {
  const recordsById = new Map(dataset.synergies.map((record) => [record.id, record]))
  return (build.activeSynergyStacks ?? []).map((stack) => {
    const record = recordsById.get(stack.synergyId)
    if (!record) throw new Error(`Synergy "${stack.synergyId}" is not in the dataset`)
    return { stack, record }
  })
}

/** The selected goal when the synergy serves it, otherwise the synergy's own first tag. */
function effectKeyOf(record: SynergyRecord, effect: EffectKey): EffectTag {
  return record.tags.includes(effect) ? effect : (record.tags[0] ?? 'utility')
}

function goalHeroIds(resolved: ResolvedStack[], effect: EffectKey): Set<string> {
  return new Set(
    resolved.filter(({ record }) => record.tags.includes(effect)).flatMap(({ record }) => record.memberIds),
  )
}

function buildSynergies(resolved: ResolvedStack[], mapData: MapData, effect: EffectKey): TeamSynergy[] {
  return resolved.map(({ stack, record }) => ({
    id: stack.synergyId,
    heads: record.memberIds.map((heroId) => headOf(mapData, heroId)),
    heroIds: [...record.memberIds],
    effectKey: effectKeyOf(record, effect),
    effectToken: record.effectToken,
    amount: stack.baseAmount,
    count: stack.count,
    scope: stack.scope,
    label: stack.effectLabel,
  }))
}

function buildStrip(entries: PresetEntry[], mapData: MapData): TeamStripEntry[] {
  return entries.map((entry) => ({
    heroId: entry.heroId,
    name: entry.heroName,
    head: headOf(mapData, entry.heroId),
    count: entry.count,
    ...styleField(entry),
  }))
}

/** One pin per hero copy, in the order of the preset entries (then copy index). */
function buildPins(entries: PresetEntry[], placed: PlacedHero[], map: MapInfo, mapData: MapData): TeamPin[] {
  const placedByCopy = new Map(placed.map((hero) => [`${hero.heroId}#${hero.copy}`, hero]))
  const pxByNum = new Map(map.placements.map((placement) => [placement.num, placement.px]))
  const nextCopy = new Map<string, number>()

  return entries.flatMap((entry) =>
    Array.from({ length: entry.count }, () => {
      const copy = nextCopy.get(entry.heroId) ?? 0
      nextCopy.set(entry.heroId, copy + 1)

      const hero = placedByCopy.get(`${entry.heroId}#${copy}`)
      const px = hero ? pxByNum.get(hero.num) : undefined
      if (!hero || !px) throw new Error(`No placement for ${entry.heroId} copy ${copy} on map "${map.key}"`)

      return {
        heroId: entry.heroId,
        name: entry.heroName,
        head: headOf(mapData, entry.heroId),
        px: { x: px.x, y: px.y },
        ...styleField(entry),
        reasonKey: 'coverage' as const,
        coveragePct: Math.round(hero.coverage * 100),
      }
    }),
  )
}

function placeResolved(build: RecommendedBuild, resolved: ResolvedStack[], dataset: GameDataset, mapData: MapData, map: MapInfo, effect: EffectKey): PlacedHero[] {
  return placeTeam({
    presetEntries: build.presetEntries,
    map,
    heroes: mapData.heroes,
    heroRecords: dataset.heroes,
    effect,
    synergyHeroIds: goalHeroIds(resolved, effect),
  })
}

/** The spot of every hero copy of a recommended build on the map, as the result screen places them. */
export function placeBuild(build: RecommendedBuild, dataset: GameDataset, mapData: MapData, mapIndex: number, effect: EffectKey): PlacedHero[] {
  return placeResolved(build, resolveStacks(build, dataset), dataset, mapData, findMap(mapData, mapIndex), effect)
}

/**
 * Everything the result screen draws for a recommendation: hero pins on the picture of the chosen
 * map, the team strip and the synergy cards. Image paths stay relative to public/game-assets/.
 */
export function buildTeamView({
  recommendation,
  dataset,
  mapData,
  mapIndex,
  effect,
}: TeamViewArgs): TeamView | EmptyTeamView {
  if (!recommendation) return { kind: 'empty', reasonKey: 'noRecommendation' }

  const map = findMap(mapData, mapIndex)
  const build = recommendation.recommendationPack.recommendation
  const resolved = resolveStacks(build, dataset)

  const placed = placeResolved(build, resolved, dataset, mapData, map, effect)
  const synergies = buildSynergies(resolved, mapData, effect)

  return {
    kind: 'team',
    pins: buildPins(build.presetEntries, placed, map, mapData),
    strip: buildStrip(build.presetEntries, mapData),
    synergies,
    totals: { effect, synergyCount: synergies.length },
  }
}
