// diffGameData compares two payloads (amounts per cell, added/removed entries, stats, levels and
// ranks); formatDiff renders the result as markdown.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildGameData } from '../scripts/pipeline/build-game-data.mjs'
import { diffGameData, formatDiff } from '../scripts/pipeline/diff-report.mjs'

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'))
const clone = (value) => structuredClone(value)

const payload = () =>
  buildGameData({
    master: fixture('mini-master.json'),
    amounts: fixture('mini-amounts.json'),
    source: { buildGuid: 'd'.repeat(32), steamBuildId: null, unityVersion: '6000.0.0f1', label: null },
  })

const EMPTY = {
  amountChanges: [],
  addedSynergies: [],
  removedSynergies: [],
  synergyUnlockChanges: [],
  addedHeroes: [],
  removedHeroes: [],
  heroStatChanges: [],
  addedMilestones: [],
  removedMilestones: [],
  milestoneLevelChanges: [],
  rankOptionsChange: null,
  combatStyleUnlockChanges: [],
}

const synergyOf = (data, effectName) => data.synergies.find((synergy) => synergy.effectName === effectName)

// The report with only the given sections filled in: every other section must stay empty.
const onlyChanges = (report, sections) => assert.deepEqual(report, { ...EMPTY, ...sections })

test('identical payloads give an empty report', () => {
  assert.deepEqual(diffGameData(payload(), payload()), EMPTY)
})

test('a synergy baseAmount change is an amount change', () => {
  const prev = payload()
  const next = clone(prev)
  synergyOf(prev, 'skillPower_personal').baseAmount = 10
  synergyOf(next, 'skillPower_personal').baseAmount = 12

  onlyChanges(diffGameData(prev, next), {
    amountChanges: [{ kind: 'synergy', effectName: 'skillPower_personal', position: 3, members: ['alpha'], before: 10, after: 12 }],
  })
})

test('a milestone baseAmount change names the hero and the index', () => {
  const prev = payload()
  const next = clone(prev)
  next.heroes[1].milestones[1].baseAmount = 3

  onlyChanges(diffGameData(prev, next), {
    amountChanges: [{ kind: 'milestone', effectName: 'attSpeed_global', position: 1, heroId: 'beta', before: 2, after: 3 }],
  })
})

// beta's milestone #1 becomes damage_global; `amount` is its new baseAmount.
function withMilestoneSwap(amount) {
  const prev = payload()
  const next = clone(prev)
  next.heroes[1].milestones[1] = { ...next.heroes[1].milestones[1], effectName: 'damage_global', baseAmount: amount }
  return diffGameData(prev, next)
}

const SWAPPED_OUT = { heroId: 'beta', index: 1, effectName: 'attSpeed_global', baseAmount: 2 }

test('a milestone effect swap with the same amount is a removed and an added milestone', () => {
  onlyChanges(withMilestoneSwap(2), {
    removedMilestones: [SWAPPED_OUT],
    addedMilestones: [{ heroId: 'beta', index: 1, effectName: 'damage_global', baseAmount: 2 }],
  })
})

test('a milestone effect swap with another amount is not an amount change of either effect', () => {
  onlyChanges(withMilestoneSwap(7), {
    removedMilestones: [SWAPPED_OUT],
    addedMilestones: [{ heroId: 'beta', index: 1, effectName: 'damage_global', baseAmount: 7 }],
  })
})

test('an added or dropped milestone of a hero is listed', () => {
  const prev = payload()
  const next = clone(prev)
  next.heroes[0].milestones.pop()
  next.heroes[1].milestones.push({ ...next.heroes[1].milestones[0], baseAmount: 9 })

  onlyChanges(diffGameData(prev, next), {
    removedMilestones: [{ heroId: 'alpha', index: 1, effectName: 'killExp_global', baseAmount: 5 }],
    addedMilestones: [{ heroId: 'beta', index: 2, effectName: 'killExp_global', baseAmount: 9 }],
  })
})

test('added and removed synergies and heroes are listed by id', () => {
  const prev = payload()
  const next = clone(prev)
  next.synergies = [...next.synergies.slice(1), { ...next.synergies[0], id: 'damage_global::alpha+beta', effectName: 'damage_global' }]
  next.heroes = [...next.heroes.slice(1), { ...next.heroes[0], id: 'gamma' }]

  onlyChanges(diffGameData(prev, next), {
    addedSynergies: ['damage_global::alpha+beta'],
    removedSynergies: ['attSpeed_global::alpha+beta'],
    addedHeroes: ['gamma'],
    removedHeroes: ['alpha'],
  })
})

test('a synergy that moves to another slot or rank is a slot and rank change', () => {
  const prev = payload()
  const next = clone(prev)
  Object.assign(synergyOf(next, 'skillPower_personal'), { slot: 4, requiredRank: 50 })
  synergyOf(next, 'attSpeed_global').requiredRank = 15

  onlyChanges(diffGameData(prev, next), {
    synergyUnlockChanges: [
      { id: 'attSpeed_global::alpha+beta', field: 'requiredRank', before: 1, after: 15 },
      { id: 'skillPower_personal::alpha', field: 'slot', before: 3, after: 4 },
      { id: 'skillPower_personal::alpha', field: 'requiredRank', before: 15, after: 50 },
    ],
  })
})

test('hero stat changes name the hero, the stat and both values', () => {
  const prev = payload()
  const next = clone(prev)
  next.heroes[0].baseCost = 6
  next.heroes[1].skillTitle = 'Beta Volley'
  delete next.heroes[1].baseCritChance

  onlyChanges(diffGameData(prev, next), {
    heroStatChanges: [
      { heroId: 'alpha', field: 'baseCost', before: 5, after: 6 },
      { heroId: 'beta', field: 'baseCritChance', before: 2, after: null },
      { heroId: 'beta', field: 'skillTitle', before: 'Beta Shot', after: 'Beta Volley' },
    ],
  })
})

test('milestone level changes are listed per index', () => {
  const prev = payload()
  const next = { ...clone(prev), milestoneLevels: [25, 80, 150] }

  onlyChanges(diffGameData(prev, next), {
    milestoneLevelChanges: [
      { index: 1, before: 75, after: 80 },
      { index: 2, before: null, after: 150 },
    ],
  })
})

test('a rankOptions change shows both lists', () => {
  const prev = payload()
  const next = { ...clone(prev), rankOptions: [1, 15, 60] }

  onlyChanges(diffGameData(prev, next), { rankOptionsChange: { before: [1, 15, 50], after: [1, 15, 60] } })
})

test('combat style unlock changes cover changed, added and removed styles', () => {
  const prev = payload()
  const next = { ...clone(prev), combatStyleUnlockRanks: { balanced: 0, skiller: 10, fighter: 25 } }
  delete prev.combatStyleUnlockRanks.balanced
  prev.combatStyleUnlockRanks.economist = 40

  onlyChanges(diffGameData(prev, next), {
    combatStyleUnlockChanges: [
      { style: 'balanced', before: null, after: 0 },
      { style: 'economist', before: 40, after: null },
      { style: 'fighter', before: null, after: 25 },
      { style: 'skiller', before: 5, after: 10 },
    ],
  })
})

test('a dataset without a combat style table counts as an empty table', () => {
  const next = payload()
  const { combatStyleUnlockRanks: _ignored, ...prev } = clone(next)

  onlyChanges(diffGameData(prev, next), {
    combatStyleUnlockChanges: [
      { style: 'balanced', before: null, after: 0 },
      { style: 'skiller', before: null, after: 5 },
    ],
  })
})

test('amount changes are ordered by kind, effect and position', () => {
  const prev = payload()
  const next = clone(prev)
  next.synergies[1].baseAmount = 99
  next.synergies[0].baseAmount = 98
  next.heroes[0].milestones[0].baseAmount = 97

  assert.deepEqual(
    diffGameData(prev, next).amountChanges.map(({ kind, effectName }) => `${kind}:${effectName}`),
    ['synergy:attSpeed_global', 'synergy:skillPower_personal', 'milestone:damage_personal'],
  )
})

test('formatDiff names the effect and shows the change', () => {
  const prev = payload()
  const next = clone(prev)
  synergyOf(prev, 'skillPower_personal').baseAmount = 10
  synergyOf(next, 'skillPower_personal').baseAmount = 12

  const markdown = formatDiff(diffGameData(prev, next), 'v17.01 vs v17.02')

  assert.match(markdown, /^# v17\.01 vs v17\.02$/m)
  assert.match(markdown, /skillPower_personal/)
  assert.match(markdown, /10 → 12/)
})

test('formatDiff groups one effect cell shared by several synergies into one row', () => {
  const prev = payload()
  prev.synergies.push({ ...synergyOf(prev, 'skillPower_personal'), id: 'skillPower_personal::beta', memberIds: ['beta'] })
  const next = clone(prev)
  next.synergies.forEach((synergy) => {
    if (synergy.effectName === 'skillPower_personal') synergy.baseAmount = 20
  })

  const markdown = formatDiff(diffGameData(prev, next), 'title')

  assert.equal(markdown.split('\n').filter((line) => line.includes('skillPower_personal')).length, 1)
  assert.match(markdown, /2 synergies/)
})

test('formatDiff lists additions and removals, and says when nothing changed', () => {
  const markdown = formatDiff({ ...EMPTY, addedSynergies: ['damage_global::a+b'], removedHeroes: ['gamma'] }, 'title')

  assert.match(markdown, /damage_global::a\+b/)
  assert.match(markdown, /gamma/)
  assert.doesNotMatch(markdown, /No changes/)
  assert.equal(formatDiff(EMPTY, 'title'), '# title\n\nNo changes.\n')
})

test('formatDiff shows a milestone effect swap as a removed and an added row', () => {
  const markdown = formatDiff(withMilestoneSwap(2), 'title')

  assert.match(markdown, /^## Removed milestones \(1\)$/m)
  assert.match(markdown, /^\| milestone:attSpeed_global#1 \| beta \| 2 \|$/m)
  assert.match(markdown, /^## Added milestones \(1\)$/m)
  assert.match(markdown, /^\| milestone:damage_global#1 \| beta \| 2 \|$/m)
  assert.doesNotMatch(markdown, /No changes|Amount changes/)
})

// One report per non-amount section, each with a single change.
const SINGLE_SECTION_REPORTS = {
  'Synergy slot and rank changes': {
    synergyUnlockChanges: [{ id: 'skillPower_personal::alpha', field: 'slot', before: 3, after: 4 }],
    row: /^\| `skillPower_personal::alpha` \| slot \| 3 → 4 \|$/m,
  },
  'Hero stat changes': {
    heroStatChanges: [{ heroId: 'alpha', field: 'skillTitle', before: 'Alpha Strike', after: 'A | B' }],
    row: /^\| alpha \| skillTitle \| "Alpha Strike" → "A \\\| B" \|$/m,
  },
  'Milestone level changes': {
    milestoneLevelChanges: [{ index: 3, before: 250, after: null }],
    row: /^\| #3 \| 250 → none \|$/m,
  },
  'Rank options': {
    rankOptionsChange: { before: [1, 15], after: [1, 20] },
    row: /^`\[1,15\]` → `\[1,20\]`$/m,
  },
  'Combat style unlock changes': {
    combatStyleUnlockChanges: [{ style: 'skiller', before: 5, after: 10 }],
    row: /^\| skiller \| 5 → 10 \|$/m,
  },
}

test('formatDiff renders every non-amount section, and none of them is "No changes."', () => {
  for (const [heading, { row, ...sections }] of Object.entries(SINGLE_SECTION_REPORTS)) {
    const markdown = formatDiff({ ...EMPTY, ...sections }, 'title')

    assert.match(markdown, new RegExp(`^## ${heading}( \\(1\\))?$`, 'm'), heading)
    assert.match(markdown, row, heading)
    assert.doesNotMatch(markdown, /No changes/, heading)
  }
})
