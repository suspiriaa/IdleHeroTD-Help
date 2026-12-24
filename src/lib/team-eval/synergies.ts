// Synergy activation, as aggregation.json activation states it: every placed owner instance evaluates
// the synergies of its hero type once; a member counts only within the owner's reach (styles.json
// rangeRule), and only when the rank of its own hero type reaches the tier of the slot; the roles of the
// slot must be filled, with the ascension allowance letting one partner of a 3-hero slot (two of three
// of a 4-hero slot) be missing. Partner copies add nothing; each owner copy activates again.
import { teamBase } from './aggregate'
import type { TeamBase } from './aggregate'
import { synergyAmount } from './amounts'
import { inReach } from './geometry'
import { attributeLevel } from './team'
import { fieldName, tablesOf } from './tables'
import type { TableIndex } from './tables'
import type { ActiveSynergy, EvalContext, EvalTeam, Instance, OwnedSynergy } from './types'

/** The rank a member's hero type needs to fill a role of a synergy slot (activation.memberRank.tiers). */
export function slotTier(tables: TableIndex, slot: number): number {
  const tier = tables.aggregation.activation.memberRank.tiers.find((entry) => entry.slots.includes(slot))
  if (!tier) throw new Error(`aggregation.json has no rank tier for synergy slot ${slot}`)
  return tier.rank
}

/** Partners a slot of this many heroes needs, with or without the owner's ascension allowance. */
export function partnersNeeded(tables: TableIndex, memberCount: number, allowance: boolean): number {
  const rule = tables.aggregation.activation.missingPartnerAllowance
  const needed = (allowance ? rule.partnersNeeded : rule.partnersNeededWithout)[String(memberCount)]
  if (needed === undefined) throw new Error(`aggregation.json has no partner count for a ${memberCount}-hero slot`)
  return needed
}

/** True for the synergy slots where a member takes one role only (activation.roles.oneRolePerMember). */
const takesOneRole = (tables: TableIndex, slot: number): boolean => tables.aggregation.activation.roles.oneRolePerMember.slots.includes(slot)

/** The roles of a slot that the members in reach fill, by role index (0 is the owner). */
function filledRoles(record: OwnedSynergy, counts: Map<string, number>, oneRoleEach: boolean): boolean[] {
  const left = new Map(counts)
  return record.memberHeroIds.map((heroId) => {
    const available = left.get(heroId) ?? 0
    if (available <= 0) return false
    if (oneRoleEach) left.set(heroId, available - 1)
    return true
  })
}

function isActive(record: OwnedSynergy, reach: Instance[], owner: Instance, tables: TableIndex): boolean {
  const tier = slotTier(tables, record.slot)
  const counts = new Map<string, number>()
  for (const member of reach) {
    if (member.state.rank >= tier) counts.set(member.heroId, (counts.get(member.heroId) ?? 0) + 1)
  }
  const memberCount = record.memberHeroIds.length
  const roles = filledRoles(record, counts, takesOneRole(tables, record.slot))
  if (!roles[0]) return false
  const allowanceField = fieldName(tables.aggregation.activation.missingPartnerAllowance.loads)
  const allowance = attributeLevel(owner, allowanceField) > 0
  const partners = roles.slice(1).filter(Boolean).length
  return partners >= partnersNeeded(tables, memberCount, allowance)
}

function ownedByHero(ctx: EvalContext): Map<string, OwnedSynergy[]> {
  const result = new Map<string, OwnedSynergy[]>()
  for (const record of ctx.gameData.ownedSynergies) {
    const list = result.get(record.ownerHeroId) ?? []
    list.push(record)
    result.set(record.ownerHeroId, list)
  }
  for (const list of result.values()) list.sort((a, b) => a.slot - b.slot)
  return result
}

const ownedCache = new WeakMap<EvalContext['gameData'], Map<string, OwnedSynergy[]>>()

function ownedOf(ctx: EvalContext): Map<string, OwnedSynergy[]> {
  let owned = ownedCache.get(ctx.gameData)
  if (!owned) {
    owned = ownedByHero(ctx)
    ownedCache.set(ctx.gameData, owned)
  }
  return owned
}

/** The active synergies of a team whose base (instances, aggregates, ranges) is already built. */
export function activeSynergiesOf(base: TeamBase, ctx: EvalContext): ActiveSynergy[] {
  const tables = tablesOf(ctx.models)
  const owned = ownedOf(ctx)
  const active: ActiveSynergy[] = []
  for (const owner of base.instances) {
    const range = base.ranges.get(owner.slot) ?? 0
    const reach = base.instances.filter((member) => inReach(owner.position, member.position, range))
    for (const record of owned.get(owner.heroId) ?? []) {
      if (!isActive(record, reach, owner, tables)) continue
      active.push({
        synergyId: record.id,
        ownerSlot: owner.slot,
        ownerHeroId: owner.heroId,
        synergySlot: record.slot,
        effectName: record.effectName,
        scope: record.scope,
        amount: synergyAmount(record.amount, record.slot, owner, base.aggregates, ctx),
      })
    }
  }
  return active
}

/** The synergies a team activates on its map, one entry per owner instance and slot. */
export function activeSynergies(team: EvalTeam, ctx: EvalContext): ActiveSynergy[] {
  return activeSynergiesOf(teamBase(team, ctx), ctx)
}
