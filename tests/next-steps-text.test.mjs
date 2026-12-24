// The lines of the "what to do now" section (src/components/advisor/next-steps-text.ts) and its input from a
// loaded save (next-steps-input.ts): the gain as a factor, the step titles and details, the cost against the gold
// balance, the ascension gates, the weekly tasks with their map or hero, in both languages.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const text = await loadTsModule('src/components/advisor/next-steps-text.ts')
const { WEEKLY_TASK_NAMES } = await loadTsModule('src/components/advisor/next-steps-names.ts')
const { nextStepsInput } = await loadTsModule('src/components/advisor/next-steps-input.ts')
const MODEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'progress-model.json'), 'utf8'))
const UPGRADE_MODEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8'))
const GAME_DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'game-data.json'), 'utf8'))
const SAVE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')

const milestone = { kind: 'milestone', heroId: 'archer', from: 8043, to: 10000, goldLog10: 215.1, milestoneEffect: 'Damage (personal)', patches: [] }
const rank = { kind: 'rank', heroId: 'archer', from: 40, to: 50, goldLog10: null, unlocksStyles: ['magus', 'goldFarmer'], unlocksTier: true, patches: [] }
const mastery = { kind: 'mastery', heroId: 'archer', from: 1, to: 2, goldLog10: null, rankNeeded: 2100, patches: [] }

test('a gain reads as a factor; a gain under a factor 1.001 is no change', () => {
  assert.equal(text.gainText({ gainLog10: Math.log10(1.35) }, 'en'), '×1.35')
  assert.equal(text.gainText({ gainLog10: Math.log10(1.35) }, 'tr'), '×1,35')
  assert.equal(text.gainText({ gainLog10: 41.98 }, 'en'), '×9.5e41')
  assert.equal(text.gainText({ gainLog10: 0.0001 }, 'en'), 'no change')
  assert.equal(text.gainText({ gainLog10: -0.0001 }, 'tr'), 'değişiklik yok')
  assert.equal(text.isNoGain({ gainLog10: 0.0004 }), true)
  assert.equal(text.isNoGain({ gainLog10: 0.001 }), false)
})

test('the step titles and details name levels, ranks, styles and the rank a mastery level needs', () => {
  assert.equal(text.stepTitle(milestone, 'en'), 'Level 8,043 → 10,000')
  assert.equal(text.stepTitle(rank, 'tr'), 'Rank 40 → 50')
  assert.equal(text.stepTitle(mastery, 'en'), 'Mastery 1 → 2')
  assert.equal(text.stepDetail(milestone, 0, 'en'), 'Next milestone: Damage (personal)')
  assert.equal(text.stepDetail(rank, 40, 'en'), 'Unlocks Magus, Gold Farmer and a synergy tier')
  assert.equal(text.stepDetail({ ...rank, unlocksTier: false }, 40, 'en'), 'Unlocks Magus, Gold Farmer')
  assert.equal(text.stepDetail({ ...rank, unlocksStyles: [] }, 40, 'tr'), 'Bir sinerji kademesi açılır')
  assert.equal(text.stepDetail(mastery, 2050, 'en'), 'Needs rank 2,100, and mastery progress the page does not count')
  assert.equal(text.stepDetail(mastery, 2100, 'en'), 'Rank 2,100 reached; mastery progress is not counted')
})

test('a milestone costs its gold against the balance; the other steps name why they have no cost', () => {
  assert.equal(text.costText(milestone, 169.88, 'en'), '1.3e215 gold (you have 7.6e169)')
  assert.equal(text.costText({ ...milestone, goldLog10: null }, 169.88, 'en'), 'Not placed in this run: no gold cost')
  assert.equal(text.costText(rank, 169.88, 'tr'), "Hero EXP'siyle gelir; sayfa bunu saymıyor")
})

test('an ascension gate shows where the account stands', () => {
  const names = { hero: 'Archer', heroes: 'Archer, Ballista, Veteran', rank: 5000 }
  assert.equal(text.gateText({ id: 'panelHeroRanks', current: 133663, required: 212500, met: false }, 'en', names), 'Total hero ranks: 133,663 / 212,500')
  assert.equal(text.gateText({ id: 'panelHeroesAtRank', current: 0, required: 42, met: false }, 'en', names), 'Heroes that reached rank 5,000: 0 / 42')
  assert.equal(text.gateText({ id: 'heroRank', current: 3536, required: 5000, met: false }, 'tr', names), 'Archer: rank 3.536 / 5.000')
  assert.equal(text.gateText({ id: 'limitOneOf', current: 0, required: 1, met: true }, 'en', names), 'Archer: none of Archer, Ballista, Veteran may be waiting in that list (0 now)')
})

test('every weekly task has a name in both languages; a task names its map or hero', () => {
  assert.deepEqual(Object.keys(WEEKLY_TASK_NAMES).sort(), [...MODEL.weeklyTasks.members].sort())
  for (const names of Object.values(WEEKLY_TASK_NAMES)) assert.ok(names.tr && names.en)
  const task = { task: 'reachWaveOnMap', tier: 1, current: 4000, required: 5000, param: 2 }
  assert.deepEqual(text.weeklyText(task, 'en', 'Barren Desert'), { name: 'Reach a wave on a map: Barren Desert', progress: '4,000 / 5,000', done: false })
  assert.equal(text.weeklyText({ ...task, current: 5000 }, 'tr', null).done, true)
})

test('the input of the map in play: its presets, its default preset, the placed copies and the level cost helper', skipUnless(fs.existsSync(SAVE), 'requires forensics/NewUserData.v17.json'), async () => {
  const { readAccount } = await loadTsModule('src/lib/save/account.ts')
  const { readTeamSave } = await loadTsModule('src/components/team/team-save.ts')
  const { readProgressSave } = await loadTsModule('src/lib/next-steps/read.ts')
  const { loadTeamModels } = await import('./fixtures/team-account-fixture.mjs')
  const raw = JSON.parse(fs.readFileSync(SAVE, 'utf8'))
  const account = readAccount(raw, UPGRADE_MODEL, GAME_DATA)
  const team = readTeamSave(raw, loadTeamModels(), GAME_DATA, [0, 1, 2, 3, 4, 5, 6])
  const progress = readProgressSave(raw, MODEL, GAME_DATA)
  const input = nextStepsInput(account, team, progress, UPGRADE_MODEL, GAME_DATA.heroes)
  assert.equal(input.mapIndex, progress.mapIndex)
  assert.equal(input.defaultPreset, progress.defaultPresets[progress.mapIndex])
  assert.equal(input.activeCopies.length, account.activeHeroes.length)
  assert.ok(input.bhy > 0 && input.presets.length > 0)
  assert.equal(nextStepsInput(account, null, progress, UPGRADE_MODEL, GAME_DATA.heroes), 'noTeam')
  assert.equal(nextStepsInput(account, { ...team, presets: { ...team.presets, [progress.mapIndex]: null } }, progress, UPGRADE_MODEL, GAME_DATA.heroes), 'presetsUnread')
  assert.equal(nextStepsInput(account, team, null, UPGRADE_MODEL, GAME_DATA.heroes).defaultPreset, 0, 'no progress part: the best preset')
})

test('an unmeasurable gain says so; a step the player cannot take yet is blocked', () => {
  assert.equal(text.gainText({ gainLog10: 0, unmeasurable: true }, 'en'), 'not measurable')
  assert.equal(text.isNoGain({ gainLog10: 0, unmeasurable: true }), true)
  assert.equal(text.isBlocked(mastery, 2050, 300), true, 'the rank the mastery level needs is not reached')
  assert.equal(text.isBlocked(mastery, 2100, 300), false)
  assert.equal(text.isBlocked(milestone, 0, 169.88), true, 'the gold is above the balance')
  assert.equal(text.isBlocked(milestone, 0, 216), false)
  assert.equal(text.isBlocked({ ...milestone, goldLog10: null }, 0, 0), false)
  assert.equal(text.isBlocked(rank, 40, 0), false)
})
