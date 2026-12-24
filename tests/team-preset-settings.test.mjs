// A saved preset keeps its Skill Support and range settings all the way from the save to the comparison:
// readMapPresets → presetSeeds → the search request → searchTeam's `compared`, whose evaluation is the
// preset as the player set it. Synthetic save, real game data, a neutral account.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { presetEntry } from './fixtures/team-account-fixture.mjs'
import { DESERT, neutral, realCtx, SCREENSHOT, search, stepClock } from './fixtures/team-search-fixture.mjs'
import { evaluator, models, realGameData } from './fixtures/team-eval-fixture.mjs'

const { readMapPresets } = await loadTsModule('src/lib/team-account/presets.ts')
const { presetSeeds, searchRequests } = await loadTsModule('src/components/team/search-plan.ts')

const heroIndex = (heroId) => realGameData.heroes.findIndex((hero) => hero.id === heroId)
const styleValue = (name) => models.styles.styles[name].enumValue
/** The screenshot team as a player may set it: the skill heroes on Skill Support, the archer at a shorter range. */
const SUPPORT = ['wizard', 'veteran', 'necromancer']
const settingsOf = (heroId) => ({ skillSupport: SUPPORT.includes(heroId), rangeSlider: heroId === 'archer' ? 0.75 : 1 })
const AS_SET = SCREENSHOT.map((member) => ({ ...member, ...settingsOf(member.heroId) }))
const RAW = {
  map2Preset1HeroData: [],
  map2Preset2HeroData: AS_SET.map(({ heroId, slot, style, skillSupport, rangeSlider }) =>
    presetEntry(heroIndex(heroId), slot, styleValue(style), 'plain', 5, { targetSkillSupport: skillSupport, rangeSlider })),
  // The presets are numbered from map 0, the slot lists from map 1.
  map3Slots_equipped: Array(10).fill(0),
}

test('a saved preset with Skill Support reaches the comparison with its settings, evaluated as set', () => {
  const ctx = realCtx(neutral())
  const presets = presetSeeds(readMapPresets(RAW, DESERT, realGameData, models))
  assert.deepEqual(presets.labels, ['Preset 2'])
  const [req] = searchRequests({ goal: 'dps', mapIndex: DESERT, mode: 'fast', ownedOnly: false, presets }, 1)
  assert.deepEqual(req.extraSeeds, [AS_SET])
  const result = search.searchTeam({ ...req, maxEvaluations: 20 }, ctx, { now: stepClock(0.001).now })
  const [entry] = result.compared
  assert.equal(entry.label, 'Preset 2')
  const asSet = evaluator.evaluateTeam(AS_SET, 'dps', ctx)
  const dropped = evaluator.evaluateTeam(SCREENSHOT, 'dps', ctx)
  assert.deepEqual(entry.evaluation, asSet)
  assert.ok(Math.abs(asSet.yield.valueLog10 - dropped.yield.valueLog10) > 0.1, 'the settings change the yield, so the check can tell them apart')
  // The preset is also a start of the search, with its settings.
  const start = result.starts.find((point) => point.label === 'Preset 2')
  assert.deepEqual(start.members.map(({ skillSupport, rangeSlider }) => ({ skillSupport, rangeSlider })), AS_SET.map(({ skillSupport, rangeSlider }) => ({ skillSupport, rangeSlider })))
})
