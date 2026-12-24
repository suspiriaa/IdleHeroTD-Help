// The account side of a term: save levels and flags, map perks (ci::bjn) and placement-slot bonuses
// (ci::bjo) from goals-maps.json, the map perk bonus (aggregation.json astralScaling.mapPerkBonus),
// and the account entries of goals-account-*.json read by one method (their `ops`).
import type { TeamAccount } from '../team-account/types'
import { literal } from './accumulate'
import { automationFactor } from './automation'
import type { Factor, Precision } from './accumulate'
import { add32, div32, f32, mul32, onePlus32, oneMinus32, roundHalfEven, scaled32 } from './f32'
import { bbp, fieldName, percent } from './tables'
import type { AccountEntry, PerkSpec, PlacementBonusSpec, PurchaseScale, TableIndex } from './tables'
import type { EvalContext, Instance } from './types'

/**
 * goals-account ops that give no factor in a goal method: the terms that depend on run state or events
 * (they count as 1 or 0), and the inputs of the automation values (automationAmount, automationStep and
 * the gate are read by automation.ts, the goal methods take the values through `automation` entries).
 */
export const ACCOUNT_OPS_NOT_MODELLED = Object.freeze([
  'astralGroup', 'automationAmount', 'automationStep', 'gate', 'wavePerk', 'threshold',
])

/** The op of an entry that multiplies or adds a cf.autoIdle… value (automation.ts). */
const AUTOMATION_OP = 'automation'

/**
 * A purchase flag (op flagPurchase, for example iapDamage × 3 and iapKillGold × 2) is permanent account
 * state: while the flag is set it multiplies by ci::bjr(k), k scaled by the best wave (purchaseScale).
 */
const PURCHASE_OP = 'flagPurchase'

/** The placement-bonus rule whose value is the best wave a slot bonus needs (goals-maps.json). */
const PLACEMENT_WAVE_GATE = 'waveGate'

/** An account level by save field ("bt::prestigeRange" or "prestigeRange"); an absent field is 0. */
export function accountLevel(account: TeamAccount, field: string): number {
  const name = fieldName(field)
  if (Object.hasOwn(account.levels, name)) return account.levels[name]
  if (Object.hasOwn(account.flags, name)) return account.flags[name] ? 1 : 0
  return 0
}

/** An account flag, a list entry as `field[index]`; an absent flag is off. */
export function accountFlag(account: TeamAccount, field: string, index?: number): boolean {
  const name = fieldName(field)
  const key = index === undefined ? name : `${name}[${index}]`
  if (Object.hasOwn(account.flags, key)) return account.flags[key]
  return Object.hasOwn(account.levels, key) ? account.levels[key] > 0 : false
}

const bonusCache = new WeakMap<TableIndex, WeakMap<TeamAccount, number>>()

/** cf.mapPerkBonus = ci::bfu: the product of the astralScaling.mapPerkBonus terms (float32). */
export function mapPerkBonus(tables: TableIndex, account: TeamAccount): number {
  let byAccount = bonusCache.get(tables)
  if (!byAccount) {
    byAccount = new WeakMap()
    bonusCache.set(tables, byAccount)
  }
  const cached = byAccount.get(account)
  if (cached !== undefined) return cached
  let bonus = f32(1)
  for (const term of tables.aggregation.astralScaling.mapPerkBonus.terms) {
    if (term.perLevel !== undefined) bonus = mul32(bonus, onePlus32(term.perLevel, accountLevel(account, term.reads)))
    else if (term.value !== undefined && accountFlag(account, term.reads)) bonus = mul32(bonus, f32(term.value))
  }
  byAccount.set(account, bonus)
  return bonus
}

/** True when a perk acts now: on its own map and equipped there. */
export function perkActive(perk: PerkSpec, ctx: EvalContext): boolean {
  if (perk.onMapNum !== ctx.mapIndex) return false
  return (ctx.account.mapPerksEquipped[ctx.mapIndex] ?? []).includes(perk.perk)
}

/** ci::bjn: round((baseAmt + statAmt × L) × mapPerkBonus), 0 while the perk is locked or not acting. */
export function perkValue(perk: PerkSpec, ctx: EvalContext, tables: TableIndex): number {
  if (!perkActive(perk, ctx)) return 0
  const level = ctx.account.mapPerkLevels[perk.perk]
  if (level === undefined || level < 0) return 0
  return bbp(tables, mul32(f32(perk.cell.baseAmt + perk.cell.statAmt * level), mapPerkBonus(tables, ctx.account)))
}

/** The perk read at an IL reference (the call of ci::bjn in the reading method). */
export function perkReadAt(tables: TableIndex, ref: string): PerkSpec | undefined {
  return tables.goalsMaps.mapPerks.perks.find((perk) => perk.readers.includes(ref))
}

/** The placement bonus read at an IL reference (the call of ci::bjo in the reading method). */
export function bonusReadAt(tables: TableIndex, ref: string): PlacementBonusSpec | undefined {
  return tables.goalsMaps.placementBonuses.bonuses.find((bonus) => bonus.reader === ref)
}

/** ci::bjo: statAmt × level of the bonus on the instance's slot of this map; 0 below the wave gate or for another bonus. */
export function placementValue(bonus: PlacementBonusSpec, inst: Instance, ctx: EvalContext, tables: TableIndex): number {
  const gate = tables.goalsMaps.placementBonuses.rules.find((rule) => rule.term === PLACEMENT_WAVE_GATE)
  if (gate?.value === undefined) throw new Error('goals-maps.json has no placement wave gate')
  if (ctx.account.bestWave < gate.value) return 0
  const slot = ctx.account.placementSlots[ctx.mapIndex]?.[inst.slot]
  return slot?.bonus === bonus.bonus ? bonus.cell.statAmt * slot.level : 0
}

/** The factor a percent value v gives in the shape its reader applies it (goals-maps.json mapPerks.shapes). */
export function shapeFactor(shape: string, value: number, tables: TableIndex): Factor | null {
  if (value === 0) return null
  const share = percent(tables, value)
  if (shape === 'mulPct') return { op: 'mul', value: f32(1 + share) }
  if (shape === 'mulReducePct') return { op: 'mul', value: f32(1 - share) }
  if (shape === 'addPct') return { op: 'add', value: share }
  if (shape === 'add') return { op: 'add', value }
  throw new Error(`no factor for the map shape ${shape}`)
}

interface EntryState {
  /** The per-level constant a scaleFactor or baseLinear entry keeps for the next entry. */
  carried: number | null
}

function entryConstant(entry: AccountEntry, tables: TableIndex): number {
  if (entry.k !== undefined) return entry.k
  if (entry.upgrade === undefined) return 1
  const upgrade = tables.upgrades.get(entry.upgrade)
  if (!upgrade) throw new Error(`upgrade-model.json has no upgrade ${entry.upgrade}`)
  return upgrade.perLevel
}

function carriedConstant(entry: AccountEntry, level: number, tables: TableIndex): number {
  if (entry.op === 'baseLinear') {
    if (entry.base === undefined || entry.k === undefined) throw new Error(`${entry.id}: baseLinear without base or k`)
    return entry.base + entry.k * level
  }
  const upgrade = entry.upgrade === undefined ? undefined : tables.upgrades.get(entry.upgrade)
  if (!upgrade?.perLevelBonus) throw new Error(`${entry.id}: scaleFactor without an upgrade perLevelBonus`)
  return mul32(f32(upgrade.perLevel), onePlus32(upgrade.perLevelBonus.perLevel, level))
}

const triangle = (level: number): number => (level * (level + 1)) / 2

const carriedFactor = (carried: number, level: number): number => f32(1 + mul32(carried, level))

const LINEAR_OPS = new Set(['mulLinear', 'mulReduceLinear', 'addLinear', 'addRounded', 'mulField', 'mulStep', 'triangularMul', 'triangularAdd'])

// One entry whose op is in LINEAR_OPS. A stored multiplier of 0 (mulField) is a neutral account,
// where the table counts every mul term as 1.
function linearFactor(entry: AccountEntry, level: number, precision: Precision, tables: TableIndex): Factor | null {
  const k = entryConstant(entry, tables)
  if (entry.op === 'mulLinear') return { op: 'mul', value: onePlus32(k, level) }
  if (entry.op === 'mulReduceLinear') return { op: 'mul', value: oneMinus32(k, level) }
  if (entry.op === 'addLinear') return { op: 'add', value: k * level }
  if (entry.op === 'addRounded') return { op: 'add', value: bbp(tables, scaled32(k, level)) }
  if (entry.op === 'mulField') return { op: 'mul', value: level > 0 ? literal(precision, level) : 1 }
  if (entry.op === 'mulStep') return { op: 'mul', value: onePlus32(k, Math.floor(level / (entry.step ?? 1))) }
  if (level <= 0) return null
  if (entry.op === 'triangularMul') return { op: 'mul', value: (entry.scale ?? 1) * k * triangle(level) }
  return { op: 'add', value: k * triangle(level) }
}

/**
 * ci::bjr(k, false): (float)k × (1 + (float)bestWave / divisor) in float32 once the best wave reaches
 * fromWave (k below), then Math.Round(x, digits) half to even, back to float32 (purchaseScale).
 */
export function purchaseFactor(k: number, bestWave: number, scale: PurchaseScale): number {
  const scaled = bestWave >= scale.fromWave ? mul32(f32(k), add32(1, div32(f32(bestWave), f32(scale.divisor)))) : f32(k)
  const step = 10 ** scale.digits
  return f32(roundHalfEven(scaled * step) / step)
}

function flagFactor(entry: AccountEntry, account: TeamAccount, precision: Precision, tables: TableIndex): Factor | null {
  if (!accountFlag(account, entry.field, entry.index)) return null
  const k = entry.k ?? 0
  if (entry.op === 'flagAdd') return { op: 'add', value: k }
  const value = entry.op === PURCHASE_OP ? purchaseFactor(k, account.bestWave, tables.purchaseScale) : k
  return { op: 'mul', value: literal(precision, value) }
}

function entryFactor(entry: AccountEntry, state: EntryState, account: TeamAccount, precision: Precision, tables: TableIndex): Factor | null {
  if (ACCOUNT_OPS_NOT_MODELLED.includes(entry.op)) return null
  if (entry.op === AUTOMATION_OP) return automationFactor(entry, account, precision, tables)
  const level = accountLevel(account, entry.field)
  if (entry.op === 'flagMul' || entry.op === 'flagAdd' || entry.op === PURCHASE_OP) return flagFactor(entry, account, precision, tables)
  if (entry.op === 'baseLinear' || entry.op === 'scaleFactor') {
    state.carried = carriedConstant(entry, level, tables)
    return null
  }
  if (entry.op === 'scaledLinear') {
    if (state.carried === null) throw new Error(`${entry.id}: scaledLinear without a constant before it`)
    const carried = state.carried
    state.carried = null
    return entry.mode === 'mul' ? { op: 'mul', value: carriedFactor(carried, level) } : { op: 'add', value: carried * level }
  }
  if (!LINEAR_OPS.has(entry.op)) throw new Error(`${entry.id}: unknown account op ${entry.op}`)
  return linearFactor(entry, level, precision, tables)
}

function buildEntryFactors(method: string, account: TeamAccount, precision: Precision, tables: TableIndex): ReadonlyArray<Factor | null> {
  const entries = tables.accountByMethod.get(method) ?? []
  const state: EntryState = { carried: null }
  return Object.freeze(entries.map((entry) => entryFactor(entry, state, account, precision, tables)))
}

// The account terms of a method depend only on the account: they are worked out once per account
// object (an account is not changed after it is built).
const factorCache = new WeakMap<TableIndex, WeakMap<TeamAccount, Partial<Record<Precision, Map<string, ReadonlyArray<Factor | null>>>>>>()

/**
 * The factor of each account entry a method reads, aligned with the method's entries in IL order
 * (tables.accountByMethod); null for an entry that gives nothing (a neutral level, an unset flag, a
 * constant kept for the next entry).
 */
export function accountEntryFactors(method: string, account: TeamAccount, precision: Precision, tables: TableIndex): ReadonlyArray<Factor | null> {
  let byAccount = factorCache.get(tables)
  if (!byAccount) {
    byAccount = new WeakMap()
    factorCache.set(tables, byAccount)
  }
  let byPrecision = byAccount.get(account)
  if (!byPrecision) {
    byPrecision = {}
    byAccount.set(account, byPrecision)
  }
  const byMethod = (byPrecision[precision] ??= new Map())
  let factors = byMethod.get(method)
  if (!factors) {
    factors = buildEntryFactors(method, account, precision, tables)
    byMethod.set(method, factors)
  }
  return factors
}

/** The factors of the account entries a method reads, in IL order, without the entries that give none. */
export function accountFactors(method: string, account: TeamAccount, precision: Precision, tables: TableIndex): Factor[] {
  return accountEntryFactors(method, account, precision, tables).filter((factor): factor is Factor => factor !== null)
}
