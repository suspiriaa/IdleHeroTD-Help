// Finds the save fields the model tables read. The account terms of goals-account-*.json name their
// field directly. Every other string of every table is searched for a save field written as
// `bt::researchSynergyBonus` or `bt.researchSynergyBonus`: a gate named only in a note or an evidence
// text counts as read. The kind of a field comes from the term that names it under a reading key
// (`reads`, `loads`, ...); a field no term gives a kind is `open`.
import type { AccountKind, AccountUpgradeModel, FieldMention, GoalsAccountTable } from './types'

/** Ops of goals-account-*.json whose field is a number (a level, a stored multiplier, a chance). */
const LEVEL_OPS: ReadonlySet<string> = new Set([
  'mulField', 'mulLinear', 'mulReduceLinear', 'addLinear', 'addRounded', 'baseLinear', 'scaleFactor', 'scaledLinear',
  'mulStep', 'astralGroup', 'triangularMul', 'triangularAdd', 'threshold', 'wavePerk', 'automationAmount', 'automationStep',
])
/** Ops whose field is a switch: a challenge, an icon, a purchase, a setting. */
const FLAG_OPS: ReadonlySet<string> = new Set(['flagMul', 'flagAdd', 'flagPurchase', 'gate', 'automation'])

/** A save field in text: `bt::field` (the class that holds the save) or `bt.field`. */
const SAVE_TOKEN = /\bbt(?:::|\.)([A-Za-z_]\w*)/g
/**
 * Names that follow `bt` in the tables but are not save fields the account reads, each with the
 * reason. A name here must occur in the tables: a stale entry is a test failure.
 */
export const NOT_SAVE_FIELDS: Readonly<Record<string, string>> = {
  yk: 'a method of the save class (`bt::yk`), cited as a place in the IL',
  yp: 'a method of the save class (`bt::yp`), cited as a place in the IL',
  yn: 'a method of the save class (`bt::yn`, the load clamp of the automation levels), cited as a place in the IL',
  wavePerk: 'the prefix of a family of fields in running text (`bt.wavePerk*`)',
  hoarderCd: 'a timer of timed bosses, named only in evidence text',
  producerCd: 'a timer of timed bosses, named only in evidence text',
  trainerCd: 'a timer of timed bosses, named only in evidence text',
  resGold_big: 'written by a skill (a sink), never read',
}

/** A list entry read in an evidence text: `bt.field[3]`. */
const INDEXED_TOKEN = /\bbt\.([A-Za-z_]\w*)\[(\d+)\]/g
/** Keys whose text names the save fields a term reads. */
const READ_KEYS: ReadonlySet<string> = new Set(['reads', 'loads', 'guard', 'source', 'save'])
/** `form` of a skill term that adds its value when a switch is on (skill-power.json forms). */
const FLAG_FORM = 'value if flag'
/** `level` of a term that reads an account value rather than a run value. */
const ACCOUNT_LEVEL = 'account'

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The kind a term gives the fields it reads: a per-level constant makes a level, a plain value or a new account's switch a switch. */
function termKind(term: JsonObject): AccountKind {
  if (typeof term.perLevel === 'number') return 'level'
  if (typeof term.newAccount === 'boolean') return 'flag'
  if (term.form === FLAG_FORM) return 'flag'
  if (term.level === ACCOUNT_LEVEL && typeof term.value === 'number') return 'flag'
  return 'open'
}

function readTexts(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function mentionsOfTerm(term: JsonObject): FieldMention[] {
  const kind = termKind(term)
  // A term that gives the value a new account holds (skills.json liveBuffs splash setting) gives it to the fields it loads.
  const extra = typeof term.newAccount === 'boolean' ? { newAccount: term.newAccount } : {}
  const mentions: FieldMention[] = []
  for (const key of READ_KEYS) {
    for (const text of readTexts(term[key])) {
      for (const match of text.matchAll(SAVE_TOKEN)) mentions.push({ field: match[1], kind, ...extra })
    }
  }
  return mentions
}

function mentionsOfIndexes(text: string): FieldMention[] {
  return [...text.matchAll(INDEXED_TOKEN)].map((match) => ({ field: match[1], kind: 'list', index: Number(match[2]) }))
}

// Any save field named in a string; its kind is whatever a term gives it, found by mentionsOfTerm.
function mentionsOfText(text: string): FieldMention[] {
  return [...text.matchAll(SAVE_TOKEN)].map((match): FieldMention => ({ field: match[1], kind: 'open' }))
}

function walk(value: unknown, into: FieldMention[]): void {
  if (typeof value === 'string') {
    into.push(...mentionsOfText(value), ...mentionsOfIndexes(value))
  } else if (Array.isArray(value)) {
    value.forEach((inner) => walk(inner, into))
  } else if (isObject(value)) {
    into.push(...mentionsOfTerm(value))
    Object.values(value).forEach((inner) => walk(inner, into))
  }
}

/** The save fields a model table names, with the kind its terms give them. */
export function scanTable(table: unknown): FieldMention[] {
  const mentions: FieldMention[] = []
  walk(table, mentions)
  return mentions.filter((mention) => !Object.hasOwn(NOT_SAVE_FIELDS, mention.field))
}

function entryKind(op: string, hasIndex: boolean, id: string): AccountKind {
  if (hasIndex) return 'list'
  if (FLAG_OPS.has(op)) return 'flag'
  if (LEVEL_OPS.has(op)) return 'level'
  throw new Error(`goals-account: the op "${op}" of ${id} is not one the account layer knows`)
}

// The field of an entry that names an upgrade is the upgrade's own save field (or its bonus field).
function checkUpgradeField(entry: GoalsAccountTable['entries'][number], upgradeModel: AccountUpgradeModel): void {
  const upgrade = upgradeModel.upgrades.find((candidate) => candidate.id === entry.upgrade)
  if (!upgrade) throw new Error(`goals-account: ${entry.field} names the upgrade ${entry.upgrade}, which upgrade-model.json lacks`)
  const part = entry.upgradePart === 'perLevelBonus' || entry.upgradePart === 'maxLevelBonus' ? upgrade[entry.upgradePart] : undefined
  const saveField = entry.upgradePart ? part?.saveField : upgrade.saveField
  if (saveField !== entry.field) {
    throw new Error(`goals-account: ${entry.field} is not the save field of ${entry.upgrade} (${saveField ?? 'no such part'})`)
  }
}

/** The account terms of goals-account-*.json, each with the kind its op gives its field. */
export function goalsAccountMentions(tables: Record<string, GoalsAccountTable>, upgradeModel: AccountUpgradeModel): FieldMention[] {
  const mentions: FieldMention[] = []
  for (const table of Object.values(tables)) {
    for (const entry of table.entries) {
      const id = `${entry.field}${entry.index === undefined ? '' : `[${entry.index}]`}`
      const kind = entryKind(entry.op, entry.index !== undefined, id)
      if (entry.upgrade) checkUpgradeField(entry, upgradeModel)
      mentions.push(entry.index === undefined ? { field: entry.field, kind } : { field: entry.field, kind, index: entry.index })
    }
  }
  return mentions
}

/** Two kinds one field is read as: a list entry is a flag too; two different real kinds are a conflict. */
export function mergeKinds(first: AccountKind, second: AccountKind, field: string): AccountKind {
  if (first === second) return first
  if (first === 'open') return second
  if (second === 'open') return first
  if (first === 'list' || second === 'list') {
    if (first === 'flag' || second === 'flag') return 'list'
  }
  throw new Error(`team model: ${field} is read as ${first} and as ${second}`)
}
