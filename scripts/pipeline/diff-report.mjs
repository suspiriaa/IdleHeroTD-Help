// Compares two game-data payloads (the shipped one and a freshly built one) and renders the result
// as a markdown report: amount changes per cell; added and removed synergies, heroes and milestones;
// changes to synergy slots and required ranks, hero stats, milestone levels, rank options and combat
// style unlock ranks. Pure: no file or process access.
import { isDeepStrictEqual } from 'node:util'

/** @typedef {import('./build-game-data.mjs').GameDataPayload} GameDataPayload */

/**
 * @typedef {object} AmountChange
 * @property {'synergy' | 'milestone'} kind
 * @property {string} effectName
 * @property {number} position synergy slot, or index in the hero's milestones
 * @property {string[]} [members] hero ids of the synergy (synergy changes only)
 * @property {string} [heroId] the hero whose milestone changed (milestone changes only)
 * @property {number | null} before
 * @property {number | null} after
 */

/**
 * A milestone that exists on one side only. Milestones are matched by (hero, index, effect), so a
 * milestone whose effect changed is one removed and one added entry.
 * @typedef {object} MilestoneEntry
 * @property {string} heroId
 * @property {number} index position in the hero's milestones
 * @property {string} effectName
 * @property {number | null} baseAmount
 */

/**
 * @typedef {object} DiffReport
 * @property {AmountChange[]} amountChanges cells present on both sides whose amount changed
 * @property {string[]} addedSynergies synergy ids (`effect::members`)
 * @property {string[]} removedSynergies synergy ids
 * @property {Array<{ id: string, field: 'slot' | 'requiredRank', before: unknown, after: unknown }>} synergyUnlockChanges
 * @property {string[]} addedHeroes hero ids
 * @property {string[]} removedHeroes hero ids
 * @property {Array<{ heroId: string, field: string, before: unknown, after: unknown }>} heroStatChanges
 *   every hero field except id and milestones (name, text and numeric stats)
 * @property {MilestoneEntry[]} addedMilestones
 * @property {MilestoneEntry[]} removedMilestones
 * @property {Array<{ index: number, before: number | null, after: number | null }>} milestoneLevelChanges
 * @property {{ before: number[], after: number[] } | null} rankOptionsChange null when unchanged
 * @property {Array<{ style: string, before: number | null, after: number | null }>} combatStyleUnlockChanges
 */

const KIND_ORDER = { synergy: 0, milestone: 1 }
const SYNERGY_UNLOCK_FIELDS = ['slot', 'requiredRank']
const HERO_NON_STAT_FIELDS = new Set(['id', 'milestones'])

const compareText = (left, right) => (left < right ? -1 : left > right ? 1 : 0)

const byId = (items) => new Map(items.map((item) => [item.id, item]))

const idsNotIn = (items, other) => items.filter((item) => !other.has(item.id)).map((item) => item.id)

const ownValue = (table, key) => (Object.hasOwn(table, key) ? table[key] : null)

const unionOfKeys = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])]

// ---- synergies ----

function synergyAmountChanges(prevById, nextSynergies) {
  return nextSynergies.flatMap((synergy) => {
    const prevSynergy = prevById.get(synergy.id)
    const before = prevSynergy?.baseAmount ?? null
    const after = synergy.baseAmount ?? null
    if (!prevSynergy || before === after) {
      return []
    }

    return [
      {
        kind: 'synergy',
        effectName: synergy.effectName,
        position: synergy.slot,
        members: [...synergy.memberIds],
        before,
        after,
      },
    ]
  })
}

// A synergy id is its effect and members, so the same id can move to another slot or rank.
function synergyUnlockChanges(prevById, nextSynergies) {
  return nextSynergies
    .filter((synergy) => prevById.has(synergy.id))
    .flatMap((synergy) => {
      const prevSynergy = prevById.get(synergy.id)
      return SYNERGY_UNLOCK_FIELDS.filter((field) => !isDeepStrictEqual(prevSynergy[field], synergy[field])).map((field) => ({
        id: synergy.id,
        field,
        before: prevSynergy[field] ?? null,
        after: synergy[field] ?? null,
      }))
    })
    .sort((left, right) => compareText(left.id, right.id) || SYNERGY_UNLOCK_FIELDS.indexOf(left.field) - SYNERGY_UNLOCK_FIELDS.indexOf(right.field))
}

// ---- heroes and milestones ----

function heroStatChanges(prevHero, nextHero) {
  return unionOfKeys(prevHero, nextHero)
    .filter((field) => !HERO_NON_STAT_FIELDS.has(field) && !isDeepStrictEqual(prevHero[field], nextHero[field]))
    .map((field) => ({ heroId: nextHero.id, field, before: prevHero[field] ?? null, after: nextHero[field] ?? null }))
}

// (index, effect) -> the milestone at that index; one hero has at most one milestone per index.
function milestonesByKey(hero) {
  return new Map(hero.milestones.map((milestone, index) => [`${index}\u0000${milestone.effectName}`, { index, milestone }]))
}

const milestoneEntry = (heroId, { index, milestone }) => ({
  heroId,
  index,
  effectName: milestone.effectName,
  baseAmount: milestone.baseAmount ?? null,
})

function diffHeroMilestones(prevHero, nextHero) {
  const prevByKey = milestonesByKey(prevHero)
  const nextByKey = milestonesByKey(nextHero)
  const amountChanges = []
  const added = []
  for (const [key, next] of nextByKey) {
    const prev = prevByKey.get(key)
    if (!prev) {
      added.push(milestoneEntry(nextHero.id, next))
      continue
    }

    const before = prev.milestone.baseAmount ?? null
    const after = next.milestone.baseAmount ?? null
    if (before !== after) {
      amountChanges.push({ kind: 'milestone', effectName: next.milestone.effectName, position: next.index, heroId: nextHero.id, before, after })
    }
  }

  const removed = [...prevByKey].filter(([key]) => !nextByKey.has(key)).map(([, prev]) => milestoneEntry(prevHero.id, prev))
  return { amountChanges, added, removed }
}

function diffHeroes(prevHeroes, nextHeroes) {
  const shared = nextHeroes.filter((hero) => prevHeroes.has(hero.id)).map((hero) => [prevHeroes.get(hero.id), hero])
  const milestones = shared.map(([prevHero, nextHero]) => diffHeroMilestones(prevHero, nextHero))
  return {
    heroStatChanges: shared.flatMap(([prevHero, nextHero]) => heroStatChanges(prevHero, nextHero)),
    milestoneAmountChanges: milestones.flatMap((diff) => diff.amountChanges),
    addedMilestones: milestones.flatMap((diff) => diff.added),
    removedMilestones: milestones.flatMap((diff) => diff.removed),
  }
}

// ---- tables shared by every hero and synergy ----

function milestoneLevelChanges(prev, next) {
  const before = prev.milestoneLevels ?? []
  const after = next.milestoneLevels ?? []
  return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => ({
    index,
    before: before[index] ?? null,
    after: after[index] ?? null,
  })).filter((change) => change.before !== change.after)
}

function rankOptionsChange(prev, next) {
  const before = prev.rankOptions ?? []
  const after = next.rankOptions ?? []
  return isDeepStrictEqual(before, after) ? null : { before: [...before], after: [...after] }
}

// A dataset without a combat style table (the March-2026 one) counts as an empty table.
function combatStyleUnlockChanges(prev, next) {
  const before = prev.combatStyleUnlockRanks ?? {}
  const after = next.combatStyleUnlockRanks ?? {}
  return unionOfKeys(before, after)
    .sort(compareText)
    .map((style) => ({ style, before: ownValue(before, style), after: ownValue(after, style) }))
    .filter((change) => change.before !== change.after)
}

const subjectOf = (change) => change.heroId ?? change.members.join('+')

function compareChanges(left, right) {
  return (
    KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
    compareText(left.effectName, right.effectName) ||
    left.position - right.position ||
    compareText(subjectOf(left), subjectOf(right))
  )
}

/**
 * @param {GameDataPayload} prev
 * @param {GameDataPayload} next
 * @returns {DiffReport}
 */
export function diffGameData(prev, next) {
  const prevSynergies = byId(prev.synergies)
  const nextSynergies = byId(next.synergies)
  const prevHeroes = byId(prev.heroes)
  const nextHeroes = byId(next.heroes)
  const heroes = diffHeroes(prevHeroes, next.heroes)

  return {
    amountChanges: [...synergyAmountChanges(prevSynergies, next.synergies), ...heroes.milestoneAmountChanges].sort(compareChanges),
    addedSynergies: idsNotIn(next.synergies, prevSynergies),
    removedSynergies: idsNotIn(prev.synergies, nextSynergies),
    synergyUnlockChanges: synergyUnlockChanges(prevSynergies, next.synergies),
    addedHeroes: idsNotIn(next.heroes, prevHeroes),
    removedHeroes: idsNotIn(prev.heroes, nextHeroes),
    heroStatChanges: heroes.heroStatChanges,
    addedMilestones: heroes.addedMilestones,
    removedMilestones: heroes.removedMilestones,
    milestoneLevelChanges: milestoneLevelChanges(prev, next),
    rankOptionsChange: rankOptionsChange(prev, next),
    combatStyleUnlockChanges: combatStyleUnlockChanges(prev, next),
  }
}

// ---- markdown ----

const formatAmount = (amount) => (amount === null || amount === undefined ? 'none' : String(amount))

// Any field value: absent as none, text quoted, the rest as JSON. Safe inside a table cell.
function formatValue(value) {
  if (value === null || value === undefined) {
    return 'none'
  }

  const text = typeof value === 'number' ? String(value) : JSON.stringify(value)
  return text.replaceAll('|', '\\|')
}

const formatChange = (before, after, format = formatValue) => `${format(before)} → ${format(after)}`

// One row per cell and change: the synergies (or heroes) that share the cell are folded into it.
function groupChanges(amountChanges) {
  const groups = new Map()
  for (const change of amountChanges) {
    const key = [change.kind, change.effectName, change.position, change.before, change.after].join('\u0000')
    const group = groups.get(key) ?? { change, subjects: [] }
    groups.set(key, { change, subjects: [...group.subjects, subjectOf(change)] })
  }

  return [...groups.values()]
}

function affectedText({ change, subjects }) {
  if (change.kind === 'milestone') {
    return subjects.join(', ')
  }

  return subjects.length === 1 ? `1 synergy (${subjects[0]})` : `${subjects.length} synergies`
}

const table = (heading, columns, rows) => [
  heading,
  '',
  `| ${columns.join(' | ')} |`,
  `| ${columns.map(() => '---').join(' | ')} |`,
  ...rows.map((cells) => `| ${cells.join(' | ')} |`),
]

function amountChangeSection(amountChanges) {
  const rows = groupChanges(amountChanges).map((group) => {
    const { kind, effectName, position, before, after } = group.change
    return [`${kind}:${effectName}#${position}`, formatChange(before, after, formatAmount), affectedText(group)]
  })

  return table(`## Amount changes (${amountChanges.length})`, ['Cell', 'Change', 'Affected'], rows)
}

const listSection = (heading, ids) => [`## ${heading} (${ids.length})`, '', ...ids.map((id) => `- \`${id}\``)]

const synergyUnlockSection = (changes) =>
  table(
    `## Synergy slot and rank changes (${changes.length})`,
    ['Synergy', 'Field', 'Change'],
    changes.map(({ id, field, before, after }) => [`\`${id}\``, field, formatChange(before, after)]),
  )

const heroStatSection = (changes) =>
  table(
    `## Hero stat changes (${changes.length})`,
    ['Hero', 'Stat', 'Change'],
    changes.map(({ heroId, field, before, after }) => [heroId, field, formatChange(before, after)]),
  )

const milestoneSection = (heading, entries) =>
  table(
    `## ${heading} (${entries.length})`,
    ['Cell', 'Hero', 'Amount'],
    entries.map(({ heroId, index, effectName, baseAmount }) => [`milestone:${effectName}#${index}`, heroId, formatAmount(baseAmount)]),
  )

const milestoneLevelSection = (changes) =>
  table(
    `## Milestone level changes (${changes.length})`,
    ['Milestone', 'Change'],
    changes.map(({ index, before, after }) => [`#${index}`, formatChange(before, after)]),
  )

const rankOptionsSection = ({ before, after }) => ['## Rank options', '', `\`${JSON.stringify(before)}\` → \`${JSON.stringify(after)}\``]

const combatStyleSection = (changes) =>
  table(
    `## Combat style unlock changes (${changes.length})`,
    ['Style', 'Change'],
    changes.map(({ style, before, after }) => [style, formatChange(before, after)]),
  )

// [select, render] pairs in report order; a section is rendered only when its selection is non-empty.
const SECTIONS = [
  [(report) => report.amountChanges, amountChangeSection],
  [(report) => report.addedSynergies, (ids) => listSection('Added synergies', ids)],
  [(report) => report.removedSynergies, (ids) => listSection('Removed synergies', ids)],
  [(report) => report.synergyUnlockChanges, synergyUnlockSection],
  [(report) => report.addedHeroes, (ids) => listSection('Added heroes', ids)],
  [(report) => report.removedHeroes, (ids) => listSection('Removed heroes', ids)],
  [(report) => report.heroStatChanges, heroStatSection],
  [(report) => report.addedMilestones, (entries) => milestoneSection('Added milestones', entries)],
  [(report) => report.removedMilestones, (entries) => milestoneSection('Removed milestones', entries)],
  [(report) => report.milestoneLevelChanges, milestoneLevelSection],
  [(report) => (report.rankOptionsChange ? [report.rankOptionsChange] : []), ([change]) => rankOptionsSection(change)],
  [(report) => report.combatStyleUnlockChanges, combatStyleSection],
]

/**
 * @param {DiffReport} report
 * @param {string} title
 * @returns {string} markdown; "No changes." only when every section is empty
 */
export function formatDiff(report, title) {
  const sections = SECTIONS.map(([select, render]) => [select(report), render])
    .filter(([items]) => items.length > 0)
    .map(([items, render]) => render(items).join('\n'))

  const body = sections.length > 0 ? sections.join('\n\n') : 'No changes.'
  return `# ${title}\n\n${body}\n`
}
