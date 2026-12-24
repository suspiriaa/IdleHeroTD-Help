// Display rules of the team screen: amount signs and units, Turkish effect names, style names and
// the order of the synergy cards.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { AMOUNT_FORMATS, TR_EFFECT_NAMES, effectName, formatAmount } = await loadTsModule('src/components/effect-text.ts')
const { GOALS, humanizeStyle, iconForEffect, splitByGoal } = await loadTsModule('src/components/format.ts')

const dataset = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'game-data.json'), 'utf8'))
const shippedTokens = [...new Set(dataset.synergies.map((synergy) => synergy.effectToken))]

const card = (id, effectKey, amount) => ({ id, effectKey, amount })

test('every effect token of the shipped data has a known sign and unit', () => {
  const missing = shippedTokens.filter((token) => !Object.hasOwn(AMOUNT_FORMATS, token))
  assert.deepEqual(missing, [])
})

test('percent effects show a percent sign, flat effects a bare number', () => {
  assert.equal(formatAmount(35, 'energyUltraAmount', 'energy', 'en'), '+35%')
  assert.equal(formatAmount(10, 'damage', 'dps', 'en'), '+10%')
  assert.equal(formatAmount(3, 'killExp', 'exp', 'en'), '+3')
  assert.equal(formatAmount(5, 'energyIncome', 'energy', 'en'), '+5')
  assert.equal(formatAmount(8, 'skillPower', 'dps', 'en'), '+8')
  assert.equal(formatAmount(2, 'shadowRunes', 'utility', 'en'), '+2')
})

test('skill cooldown is a reduction', () => {
  assert.equal(formatAmount(10, 'skillCd', 'cooldown', 'en'), '−10%')
})

test('a token without a known format gets a bare number, negative in the cooldown family', () => {
  assert.equal(formatAmount(7, 'someNewEffect', 'gold', 'en'), '+7')
  assert.equal(formatAmount(7, 'someNewCooldown', 'cooldown', 'en'), '−7')
  assert.equal(formatAmount(7, 'toString', 'gold', 'en'), '+7')
})

test('amounts are whole numbers grouped like the language writes them', () => {
  assert.equal(formatAmount(2250, 'goldUltraAmount', 'gold', 'en'), '+2,250%')
  assert.equal(formatAmount(2250, 'goldUltraAmount', 'gold', 'tr'), '+2.250%')
})

test('an unknown amount stays visibly unknown', () => {
  assert.equal(formatAmount(null, 'damage', 'dps', 'en'), '?')
})

test('effect names are Turkish in TR and the label without scope in EN', () => {
  assert.equal(effectName('Energy Ultra Amount (global)', 'energyUltraAmount', 'tr'), 'Enerji Ultra')
  assert.equal(effectName('Crit Damage (personal)', 'critDmg', 'tr'), 'Kritik Hasar')
  assert.equal(effectName('Energy Ultra Amount (global)', 'energyUltraAmount', 'en'), 'Energy Ultra Amount')
})

test('an effect without a Turkish name falls back to the English label', () => {
  assert.equal(effectName('Brand New Effect (global)', 'brandNew', 'tr'), 'Brand New Effect')
})

test('every effect token of the shipped data has a Turkish name', () => {
  const missing = shippedTokens.filter((token) => !Object.hasOwn(TR_EFFECT_NAMES, token))
  assert.deepEqual(missing, [])
})

test('combat style names read like the game writes them', () => {
  assert.equal(humanizeStyle('expFactory'), 'Exp Factory')
  assert.equal(humanizeStyle('kingSlayer'), 'King Slayer')
  assert.equal(humanizeStyle('balanced'), 'Balanced')
})

test('every goal has a game icon', () => {
  for (const goal of GOALS) assert.ok(iconForEffect(goal), goal)
  assert.equal(iconForEffect('crit'), null)
})

test('goal cards come first, strongest first, unknown amounts last; the rest keeps engine order', () => {
  const synergies = [
    card('a', 'gold', 5),
    card('b', 'energy', 25),
    card('c', 'energy', null),
    card('d', 'crit', 100),
    card('e', 'energy', 35),
  ]
  const { goalCards, rest } = splitByGoal(synergies, 'energy')

  assert.deepEqual(goalCards.map(({ id }) => id), ['e', 'b', 'c'])
  assert.deepEqual(rest.map(({ id }) => id), ['a', 'd'])
  assert.deepEqual(synergies.map(({ id }) => id), ['a', 'b', 'c', 'd', 'e'], 'the input keeps its order')
})
