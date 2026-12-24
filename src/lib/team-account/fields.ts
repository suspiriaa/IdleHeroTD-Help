// The save fields the team account reads, derived from the model tables (pipeline/team-model/*.json
// and pipeline/upgrade-model.json), the way src/lib/save/model-fields.ts derives them for the
// upgrade guide. A new term in a table brings its field; nothing here lists an account field by name.
import { FIXED_FIELDS, planFields, refName } from '../save/model-fields'
import type { FieldRef } from '../save/model-fields'
import { goalsAccountMentions, mergeKinds, scanTable } from './scan'
import type { AccountKind, FieldMention, GoalsMapsTable, TeamModels } from './types'

/** Fields of a hero type's entry in `listHeroDataPrefabs` that no model table lists. */
export const HERO_FIELDS = {
  rank: 'rank',
  mastery: 'skillMasteryLevel',
  ascension: 'ascensionLevel',
  /** Which of the attribute presets `_p1` to `_p3` is in use (0 counts as 1). */
  preset: 'activeAttributePreset',
} as const

/** The lists a map keeps next to its levels: `map{N}Perks_equipped` and `map{N}Slots_equipped`. */
const PERKS_EQUIPPED = 'Perks_equipped'
const SLOTS_EQUIPPED = 'Slots_equipped'
/** The map number of a slot level field of goals-maps.json. */
const MAP_TEMPLATE = 'map{N}'

export interface AccountField {
  field: string
  kind: AccountKind
  /** The entries of a list field the model reads (may be empty: every entry is read). */
  indexes: number[]
  /** A flag's value on a new account when a table gives it (FieldMention newAccount); the neutral account holds it. */
  newAccount?: boolean
}

export interface MapFields {
  /** `onMapNum` of the map, 0 to 6. */
  mapIndex: number
  /** The map in save field names: `map1` for map index 0. */
  prefix: string
  /** The list of equipped perks, or null when no model table reads one for this map. */
  equipped: string | null
  /** The list of the bonus on each placement slot; its length is the number of slots of the map. */
  slotsEquipped: string
  /** What a slot without a bonus holds in that list. */
  empty: { bonus: string; enumIndex: number }
  perks: Array<{ perk: string; enumIndex: number; levelField: string }>
  slotLevels: Array<{ bonus: string; enumIndex: number; levelField: string }>
}

export interface HeroFields {
  rank: string
  mastery: string
  ascension: string
  preset: string
  /** The card count of a hero type's entry (aggregation.json activation.copyCap.cards.field). */
  cards: string
  /** The most cards a hero type holds: the copy cap (activation.copyCap.value), which a neutral account holds of every hero. */
  maxCards: number
  /** The rank attributes of hero-attributes.json; each is read as `<name>_p<preset>`. */
  rankAttributes: string[]
  /** The ascension upgrades of hero-attributes.json. */
  ascensionAttributes: string[]
}

export interface TeamFields {
  /** Account fields by name, sorted. */
  account: AccountField[]
  maps: MapFields[]
  hero: HeroFields
  /** Every top-level save field the reader needs. */
  required: FieldRef[]
}

const byField = (a: { field: string }, b: { field: string }): number => (a.field < b.field ? -1 : a.field > b.field ? 1 : 0)

function upgradeMentions(model: TeamModels['upgradeModel']): FieldMention[] {
  const read = planFields(model)
  const levels = read.levels.map((field): FieldMention => ({ field, kind: 'level' }))
  const flags = read.flags.map((ref): FieldMention => (
    ref.index === undefined ? { field: ref.field, kind: 'flag' } : { field: ref.field, kind: 'list', index: ref.index }
  ))
  return [...levels, ...flags]
}

/** A save field written as the tables write it: `bt::name`. */
const SAVE_FIELD = /^bt::([A-Za-z_]\w*)$/

interface AutomationBlock {
  slots: { reads: string[] }
  upgrades: Array<{ reads: string }>
}

// The automation block of the goals-account tables (goals-account-other.json): the slots hold a function
// number and the workshop upgrades a level, so every field it reads is a number.
function automationMentions(goalsAccount: TeamModels['goalsAccount']): FieldMention[] {
  return Object.values(goalsAccount).flatMap((table) => {
    const block = (table as unknown as { automation?: AutomationBlock }).automation
    if (!block) return []
    return [...block.slots.reads, ...block.upgrades.map((upgrade) => upgrade.reads)].map((read): FieldMention => {
      const field = SAVE_FIELD.exec(read)?.[1]
      if (!field) throw new Error(`goals-account automation: ${read} is not a save field`)
      return { field, kind: 'level' }
    })
  })
}

function modelMentions(models: TeamModels): FieldMention[] {
  const { upgradeModel, goalsAccount, ...tables } = models
  return [
    ...upgradeMentions(upgradeModel),
    ...goalsAccountMentions(goalsAccount, upgradeModel),
    ...automationMentions(goalsAccount),
    // Every string of every table: a field named only in a note or an evidence text counts too.
    ...[...Object.values(goalsAccount), ...Object.values(tables)].flatMap((table) => scanTable(table)),
  ]
}

const newAccountOf = (mention: FieldMention): Pick<AccountField, 'newAccount'> => (mention.newAccount === undefined ? {} : { newAccount: mention.newAccount })

function mergeMentions(mentions: FieldMention[]): Map<string, AccountField> {
  const merged = new Map<string, AccountField>()
  for (const mention of mentions) {
    const known = merged.get(mention.field)
    const indexes = mention.index === undefined ? [] : [mention.index]
    if (!known) {
      merged.set(mention.field, { field: mention.field, kind: mention.kind, indexes, ...newAccountOf(mention) })
    } else {
      known.kind = mergeKinds(known.kind, mention.kind, mention.field)
      known.indexes.push(...indexes)
      if (mention.newAccount === undefined) continue
      if (known.newAccount !== undefined && known.newAccount !== mention.newAccount) throw new Error(`team model: ${mention.field} has two values for a new account`)
      known.newAccount = mention.newAccount
    }
  }
  for (const entry of merged.values()) entry.indexes = [...new Set(entry.indexes)].sort((a, b) => a - b)
  return merged
}

function deriveMaps(goalsMaps: GoalsMapsTable, read: ReadonlySet<string>): MapFields[] {
  const { maps, perks } = goalsMaps.mapPerks
  return maps.map((map) => {
    const equipped = `${map.prefix}${PERKS_EQUIPPED}`
    return {
      mapIndex: map.onMapNum,
      prefix: map.prefix,
      equipped: read.has(equipped) ? equipped : null,
      slotsEquipped: `${map.prefix}${SLOTS_EQUIPPED}`,
      empty: { bonus: goalsMaps.placementBonuses.empty.bonus, enumIndex: goalsMaps.placementBonuses.empty.enumIndex },
      perks: perks
        .filter((perk) => perk.onMapNum === map.onMapNum)
        .map(({ perk, enumIndex, levelField }) => ({ perk, enumIndex, levelField })),
      slotLevels: goalsMaps.placementBonuses.bonuses.map(({ bonus, enumIndex, levelField }) => ({
        bonus,
        enumIndex,
        levelField: levelField.replace(MAP_TEMPLATE, map.prefix),
      })),
    }
  })
}

/**
 * Where the cards of a hero type are kept and how many it holds at most, from aggregation.json
 * activation.copyCap.
 * @throws Error when the table names no field of the hero list, or no whole cap from 1
 */
function cardsOf(models: TeamModels): Pick<HeroFields, 'cards' | 'maxCards'> {
  const copyCap = models.aggregation.activation?.copyCap
  const field = copyCap?.cards?.field
  if (copyCap?.cards?.list !== FIXED_FIELDS.heroPrefabs || typeof field !== 'string' || field === '') {
    throw new Error(`aggregation.json activation.copyCap.cards must name a field of ${FIXED_FIELDS.heroPrefabs}`)
  }
  if (!Number.isInteger(copyCap.value) || copyCap.value < 1) throw new Error('aggregation.json activation.copyCap has no whole value from 1')
  return { cards: field, maxCards: copyCap.value }
}

function deriveHero(models: TeamModels): HeroFields {
  return {
    ...HERO_FIELDS,
    ...cardsOf(models),
    rankAttributes: Object.keys(models.heroAttributes.rankAttributes),
    ascensionAttributes: Object.keys(models.heroAttributes.ascension),
  }
}

// A list field is needed up to its highest entry the model names; a plain field as it is.
function accountRef(entry: AccountField): FieldRef {
  return entry.kind === 'list' && entry.indexes.length > 0 ? { field: entry.field, index: Math.max(...entry.indexes) } : { field: entry.field }
}

function mapRefs(maps: MapFields[]): FieldRef[] {
  const names = maps.flatMap((map) => [
    ...(map.equipped ? [map.equipped] : []),
    map.slotsEquipped,
    ...map.perks.map((perk) => perk.levelField),
    ...map.slotLevels.map((bonus) => bonus.levelField),
  ])
  return names.map((field) => ({ field }))
}

function requiredRefs(account: AccountField[], maps: MapFields[]): FieldRef[] {
  const fixed: FieldRef[] = [
    FIXED_FIELDS.bestWave, FIXED_FIELDS.wave, FIXED_FIELDS.strongClass, FIXED_FIELDS.weakClass, FIXED_FIELDS.activeHeroes, FIXED_FIELDS.heroPrefabs,
  ].map((field) => ({ field }))
  const byName = new Map<string, FieldRef>()
  for (const ref of [...account.map(accountRef), ...mapRefs(maps), ...fixed]) {
    const known = byName.get(ref.field)
    // The same list named with two entries: the higher one decides how long it must be.
    byName.set(ref.field, known?.index !== undefined && (ref.index ?? -1) < known.index ? known : ref)
  }
  return [...byName.values()].sort(byField)
}

const cache = new WeakMap<TeamModels, TeamFields>()

/**
 * The save fields the team account reads for these model tables. The result is kept per `models`
 * object, so the tables must not be changed after the first call.
 */
export function deriveTeamFields(models: TeamModels): TeamFields {
  const cached = cache.get(models)
  if (cached) return cached
  const merged = mergeMentions(modelMentions(models))
  const maps = deriveMaps(models.goalsMaps, new Set(merged.keys()))
  // The equipped lists are read as map fields, not as account fields.
  for (const map of maps) if (map.equipped) merged.delete(map.equipped)
  const account = [...merged.values()].sort(byField)
  const fields: TeamFields = { account, maps, hero: deriveHero(models), required: requiredRefs(account, maps) }
  cache.set(models, fields)
  return fields
}

/** Every top-level save field the team account reads (`field[index]` for a list entry), sorted. */
export function requiredTeamSaveFields(models: TeamModels): string[] {
  return deriveTeamFields(models).required.map(refName).sort()
}
