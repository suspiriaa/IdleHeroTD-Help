// What a term reads, resolved for one instance: a team aggregate, a field of the instance, a hero
// attribute of its type (with the rank gate of hero-attributes.json), the mastery level, or an account
// level. The bucket of a field comes from goals-inputs.json (Vocabulary), never from its class name.
import { accountLevel } from './account'
import { attributeLevel } from './team'
import { bucketOf, fieldName } from './tables'
import type { AttrSpec, TableIndex } from './tables'
import type { Aggregates, EvalContext, Instance } from './types'

export interface ReadEnv {
  inst: Instance
  aggregates: Aggregates
  ctx: EvalContext
  tables: TableIndex
}

/** The hero-attributes.json spec of an attribute name, rank or ascension. */
export function attributeSpec(tables: TableIndex, name: string): AttrSpec | undefined {
  return tables.heroAttributes.rankAttributes[name] ?? tables.heroAttributes.ascension[name]
}

/**
 * An attribute level of the instance's type; 0 while the type's rank is below the attribute's gate rank,
 * unless the type has ascended (hero-attributes.json gateRule.ascended: every gate is open from ascension 1).
 */
export function gatedAttribute(inst: Instance, name: string, tables: TableIndex): number {
  const gate = attributeSpec(tables, name)?.gateRank ?? 0
  return inst.state.rank >= gate || inst.state.ascensionLevel > 0 ? attributeLevel(inst, name) : 0
}

/** The bucket of a qualified field. */
export const bucket = (env: Pick<ReadEnv, 'tables'>, qualified: string): string => bucketOf(env.tables, qualified)

/**
 * The value a term reads from a qualified field: a team aggregate, an account level (a flag as 0/1),
 * the mastery level, a hero attribute, or a field of the instance (its personal aggregates; a field
 * written by another hero's skill is absent and reads 0). Throws for runtime, event and enemy fields,
 * which the callers handle first.
 */
export function readLevel(qualified: string, env: ReadEnv): number {
  const name = fieldName(qualified)
  const kind = bucket(env, qualified)
  if (kind === 'team') return env.aggregates.global[name] ?? 0
  if (kind === 'save') return accountLevel(env.ctx.account, name)
  if (kind !== 'hero') throw new Error(`no level is read from ${qualified}`)
  if (qualified === env.tables.vocabulary.masteryLevelField) return env.inst.state.masteryLevel
  if (attributeSpec(env.tables, name)) return gatedAttribute(env.inst, name, env.tables)
  return env.aggregates.personal[env.inst.slot]?.[name] ?? 0
}
