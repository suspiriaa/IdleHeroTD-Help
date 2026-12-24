// buildSteps (src/lib/next-steps/steps.ts): the steps of each hero type of a team, from the account and the
// game data: the next milestone with its gold (dl::bpv, levels.ts) and the level damage it brings, the next rank
// threshold with the synergy tier and the styles it unlocks, and the next mastery level with the rank it needs.
// ascensionGates (the same file): where the account stands on each gate of pipeline/progress-model.json.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'
import { models, realGameData } from './fixtures/team-eval-fixture.mjs'

const steps = await loadTsModule('src/lib/next-steps/steps.ts')
const { buildSteps, ascensionGates } = steps
const { advanceLevels, levelCostGrowth, levelDpsGrowth } = await loadTsModule('src/lib/next-steps/levels.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const PROGRESS = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'progress-model.json'), 'utf8'))
const RULE = models.upgradeModel.formulas.heroLevel
const MASTERY = models.skillMastery.rules

const withHero = (account, heroId, change) => ({ ...account, heroes: { ...account.heroes, [heroId]: { ...account.heroes[heroId], ...change } } })
const team = [{ heroId: 'archer', slot: 0, style: 'balanced' }, { heroId: 'archer', slot: 1, style: 'balanced' }, { heroId: 'ballista', slot: 2, style: 'balanced' }]
const inputs = (account, activeCopies = []) => ({ team, account, gameData: realGameData, masteryRules: MASTERY, levelRule: RULE, bhy: 1, activeCopies })
const byKind = (steps, heroId, kind) => steps.find((step) => step.heroId === heroId && step.kind === kind)

test('each hero type of the team gets its next milestone, rank and mastery step once', () => {
  const steps = buildSteps(inputs(neutralTeamAccount(40, 60, realGameData, models, 100)))
  assert.deepEqual(steps.map((step) => `${step.heroId}:${step.kind}`), ['archer:milestone', 'archer:rank', 'archer:mastery', 'ballista:milestone', 'ballista:rank', 'ballista:mastery'])
})

test('the next milestone is the first milestone level above the hero level; its gold sums the levels of each placed copy below it', () => {
  const account = withHero(neutralTeamAccount(40, 60, realGameData, models, 100), 'archer', { level: 60, levelDpsLog10: 5 })
  const copies = [{ heroId: 'archer', level: 60, levelCostLog10: 6 }, { heroId: 'archer', level: 70, levelCostLog10: 6.5 }, { heroId: 'ballista', level: 80, levelCostLog10: 7 }]
  const step = byKind(buildSteps(inputs(account, copies)), 'archer', 'milestone')
  assert.deepEqual([step.from, step.to], [60, 75])
  const growth = levelCostGrowth(RULE, 1)
  const expected = Math.log10(10 ** advanceLevels(6, 15, growth, RULE.costAdd).sumLog10 + 10 ** advanceLevels(6.5, 5, growth, RULE.costAdd).sumLog10)
  assert.ok(Math.abs(step.goldLog10 - expected) < 1e-12)
  assert.deepEqual(step.patches, [[{ heroId: 'archer', level: 75, levelDpsLog10: advanceLevels(5, 15, levelDpsGrowth(RULE), RULE.dpsAdd).endLog10 }]])
  assert.ok(step.milestoneEffect.length > 0)
  assert.equal(byKind(buildSteps(inputs(account)), 'archer', 'milestone').goldLog10, null, 'no placed copy: no gold')
})

test('a hero past its last milestone gets no milestone step', () => {
  const last = realGameData.heroes.find((hero) => hero.id === 'archer').milestones.at(-1).level
  const steps = buildSteps(inputs(withHero(neutralTeamAccount(40, 60, realGameData, models, 100), 'archer', { level: last })))
  assert.equal(byKind(steps, 'archer', 'milestone'), undefined)
})

test('the next rank threshold is the nearer of the next synergy tier and the next style unlock; each new style is a variant', () => {
  const account = withHero(neutralTeamAccount(40, 60, realGameData, models, 100), 'archer', { rank: 40 })
  const step = byKind(buildSteps(inputs(account)), 'archer', 'rank')
  assert.deepEqual([step.from, step.to], [40, 50])
  assert.deepEqual(step.unlocksStyles, ['magus'])
  assert.equal(step.unlocksTier, true)
  assert.deepEqual(step.patches, [[{ heroId: 'archer', rank: 50 }], [{ heroId: 'archer', rank: 50, style: 'magus' }]])
  const high = byKind(buildSteps(inputs(withHero(account, 'archer', { rank: 4600 }))), 'archer', 'rank')
  assert.equal(high, undefined, 'no tier or style above the last')
})

test('the next mastery level needs rankForLevel of the current level; none past the last level', () => {
  const account = withHero(neutralTeamAccount(40, 60, realGameData, models, 100), 'archer', { rank: 2050, masteryLevel: 1 })
  const step = byKind(buildSteps(inputs(account)), 'archer', 'mastery')
  assert.deepEqual([step.from, step.to, step.rankNeeded], [1, 2, MASTERY.rankForLevel.values[1]])
  assert.deepEqual(step.patches, [[{ heroId: 'archer', masteryLevel: 2 }]])
  assert.equal(byKind(buildSteps(inputs(withHero(account, 'archer', { masteryLevel: MASTERY.maxLevel.value }))), 'archer', 'mastery'), undefined)
})

test('the ascension gates: the panel, the hero rank and the limit of the ascended list', () => {
  const save = {
    mapIndex: 0, defaultPresets: [], weekly: [],
    ascension: { heroRanks: 150000, totalAscensions: 0, ascended: ['archer'], highestRankBeforeAscension: Object.fromEntries(realGameData.heroes.map((hero, at) => [hero.id, at < 10 ? 5000 : 3000])) },
  }
  const gates = ascensionGates(save, PROGRESS, 'ballista', 4200)
  const byId = Object.fromEntries(gates.map((gate) => [gate.id, gate]))
  assert.deepEqual([byId.panelHeroRanks.current, byId.panelHeroRanks.required, byId.panelHeroRanks.met], [150000, 212500, false])
  assert.deepEqual([byId.panelHeroesAtRank.current, byId.panelHeroesAtRank.required, byId.panelHeroesAtRank.met], [10, 42, false])
  assert.deepEqual([byId.panelAscended.met, byId.heroRank.current, byId.heroRank.met], [false, 4200, false])
  assert.deepEqual([byId.limitCount.current, byId.limitCount.required, byId.limitCount.met], [1, 3, true])
  assert.equal(byId.limitOneOf.met, false, 'an archer in the list holds the ballista back')
  assert.equal(ascensionGates(save, PROGRESS, 'warlord', 5000).find((gate) => gate.id === 'limitOneOf'), undefined, 'the one-of gate only for the three')
  const opened = ascensionGates({ ...save, ascension: { ...save.ascension, totalAscensions: 1 } }, PROGRESS, 'ballista', 4200)
  assert.equal(opened.find((gate) => gate.id === 'panelAscended').met, true)
})

test('the ascension panel opens on both panel gates, or after the first ascension', () => {
  const { ascensionPanelOpen } = steps
  const gate = (id, met) => ({ id, current: 0, required: 0, met })
  assert.equal(ascensionPanelOpen([gate('panelHeroRanks', true), gate('panelHeroesAtRank', true), gate('panelAscended', false)]), true)
  assert.equal(ascensionPanelOpen([gate('panelHeroRanks', true), gate('panelHeroesAtRank', false), gate('panelAscended', false)]), false)
  assert.equal(ascensionPanelOpen([gate('panelHeroRanks', false), gate('panelHeroesAtRank', false), gate('panelAscended', true)]), true)
  assert.equal(ascensionPanelOpen([gate('heroRank', true)]), false)
})
