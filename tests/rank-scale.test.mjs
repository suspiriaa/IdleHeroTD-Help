// The rank slider scale (synergy tiers spread evenly over the track) and the unlock line under it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const {
  RANK_MAX,
  RANK_MIN,
  STEPS_PER_SEGMENT,
  clampRank,
  isStepChange,
  openStyles,
  positionToRank,
  rankAfterKey,
  rankStops,
  rankToPosition,
  sliderMax,
  stopPercent,
  synergyTier,
} = await loadTsModule('src/components/rank-scale.ts')

const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'game-data.json'), 'utf8'))
const stops = rankStops(dataset.rankOptions)

test('stops are the synergy tiers and the top rank', () => {
  assert.deepEqual(stops, [1, 15, 50, 100, 150, 250, 500, 1000, 1500, 5000])
  assert.deepEqual(rankStops([250, 1, 15, 15]), [1, 15, 250, 5000])
})

test('stops are spread evenly over the track', () => {
  assert.equal(sliderMax(stops), (stops.length - 1) * STEPS_PER_SEGMENT)
  stops.forEach((stop, index) => {
    assert.equal(rankToPosition(stop, stops), index * STEPS_PER_SEGMENT, `stop ${stop}`)
    assert.equal(positionToRank(index * STEPS_PER_SEGMENT, stops), stop, `position of stop ${stop}`)
  })
  assert.equal(stopPercent(0, stops), 0)
  assert.equal(stopPercent(stops.length - 1, stops), 100)
})

test('the slider covers 1 to 5000 and never leaves that range', () => {
  assert.equal(positionToRank(0, stops), RANK_MIN)
  assert.equal(positionToRank(sliderMax(stops), stops), RANK_MAX)
  assert.equal(positionToRank(-50, stops), RANK_MIN)
  assert.equal(positionToRank(sliderMax(stops) + 50, stops), RANK_MAX)
  assert.equal(rankToPosition(0, stops), 0)
  assert.equal(rankToPosition(9999, stops), sliderMax(stops))
})

test('ranks grow with the slider position', () => {
  for (let position = 1; position <= sliderMax(stops); position++) {
    assert.ok(positionToRank(position, stops) >= positionToRank(position - 1, stops), `position ${position}`)
  }
})

test('in short segments every rank is reachable on the slider', () => {
  const reachable = new Set(Array.from({ length: sliderMax(stops) + 1 }, (_, position) => positionToRank(position, stops)))
  for (let index = 0; index < stops.length - 1; index++) {
    if (stops[index + 1] - stops[index] > STEPS_PER_SEGMENT) continue
    for (let rank = stops[index]; rank <= stops[index + 1]; rank++) assert.ok(reachable.has(rank), `rank ${rank}`)
  }
})

test('a rank maps to a slider position that maps back close to it', () => {
  for (let rank = RANK_MIN; rank <= RANK_MAX; rank++) {
    const back = positionToRank(rankToPosition(rank, stops), stops)
    const segment = stops.findIndex((stop, index) => rank >= stop && rank <= (stops[index + 1] ?? RANK_MAX))
    const tolerance = Math.ceil((stops[segment + 1] - stops[segment]) / STEPS_PER_SEGMENT / 2)
    assert.ok(Math.abs(back - rank) <= tolerance, `rank ${rank} came back as ${back}`)
  }
})

test('every whole rank from 1 to 5000 can be typed', () => {
  for (let rank = RANK_MIN; rank <= RANK_MAX; rank++) assert.equal(clampRank(rank), rank)
  assert.equal(clampRank(0), RANK_MIN)
  assert.equal(clampRank(7000), RANK_MAX)
  assert.equal(clampRank(249.6), 250)
})

test('slider keys move by one rank or jump between stops', () => {
  assert.equal(rankAfterKey(250, 'ArrowRight', stops), 251)
  assert.equal(rankAfterKey(250, 'ArrowDown', stops), 249)
  assert.equal(rankAfterKey(1, 'ArrowLeft', stops), 1)
  assert.equal(rankAfterKey(5000, 'ArrowUp', stops), 5000)
  assert.equal(rankAfterKey(250, 'PageUp', stops), 500)
  assert.equal(rankAfterKey(260, 'PageDown', stops), 250)
  assert.equal(rankAfterKey(5000, 'PageUp', stops), 5000)
  assert.equal(rankAfterKey(1, 'PageDown', stops), 1)
  assert.equal(rankAfterKey(777, 'Home', stops), 1)
  assert.equal(rankAfterKey(777, 'End', stops), 5000)
})

test('typed edits of the number box are told apart from steps', () => {
  // Typing, deleting and pasting carry an input type; arrow keys and spin buttons do not.
  for (const inputType of ['insertText', 'deleteContentBackward', 'insertFromPaste']) {
    assert.equal(isStepChange(inputType, false), false, inputType)
  }
  assert.equal(isStepChange(undefined, false), true, 'a spin button click')
  assert.equal(isStepChange('', false), true, 'an event without an input type')
  assert.equal(isStepChange(undefined, true), true, 'an arrow key')
  assert.equal(isStepChange('insertText', true), true, 'an arrow key held down counts as a step')
})

test('the synergy tier is the highest tier rank at or below the rank', () => {
  assert.equal(synergyTier(dataset.rankOptions, 1), 1)
  assert.equal(synergyTier(dataset.rankOptions, 249), 150)
  assert.equal(synergyTier(dataset.rankOptions, 250), 250)
  assert.equal(synergyTier(dataset.rankOptions, 5000), 1500)
  assert.equal(synergyTier([15, 50], 1), null)
})

test('open combat styles: count and the one unlocking last', () => {
  const unlocks = { balanced: 0, skiller: 5, goldFarmer: 10, capitalist: 250, commander: 300 }
  assert.deepEqual(openStyles(unlocks, 250), { count: 4, top: 'capitalist' })
  assert.deepEqual(openStyles(unlocks, 9), { count: 2, top: 'skiller' })
  assert.deepEqual(openStyles({ magus: 50 }, 1), { count: 0, top: null })
})
