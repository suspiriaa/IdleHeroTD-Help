// Value of a purchase as waves gained: the player is taken to be at the damage limit at the best
// wave, and a purchase moves the wave where enemy HP meets that damage (enemy HP growth of cf::bau,
// hero level cost and damage of dm::bov).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { LOCAL_TIMING, ROOT } from './helpers/env.mjs'

const {
  NO_EFFECT, accountParams, fractionalWave, hpPeriod, log10HpAtFractional, upgradeEffect, wavesGained, wavesGainedFractional,
} = await loadTsModule('src/lib/economy/value.ts')
const { log10HpAt, reachableWave } = await loadTsModule('src/lib/economy/enemy-hp.ts')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))
const model = readJson('pipeline', 'upgrade-model.json')
const upgradeData = readJson('src', 'data', 'upgrade-data.json')

const upgradeById = (id) => model.upgrades.find((upgrade) => upgrade.id === id)
const cellOf = (upgrade) => upgradeData.trees[upgrade.tree].cells.find((cell) => cell.cell === upgrade.cell)

const near = (actual, expected, epsilon = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)

// Every level and flag the model reads, set to 0 / false, with the given overrides.
function syntheticAccount({ bestWave = 32749, levels = {}, flags = {}, heroCostsLog10 = [152.9] } = {}) {
  const zeroLevels = {}
  for (const upgrade of model.upgrades) {
    zeroLevels[upgrade.saveField] = 0
    if (upgrade.perLevelBonus) zeroLevels[upgrade.perLevelBonus.saveField] = 0
    if (upgrade.maxLevelBonus) zeroLevels[upgrade.maxLevelBonus.saveField] = 0
  }
  const zeroFlags = {}
  for (const input of model.paramInputs) {
    if (input.kind === 'level') zeroLevels[input.saveField] = 0
    else zeroFlags[input.index === undefined ? input.saveField : `${input.saveField}[${input.index}]`] = false
  }
  return {
    progress: { bestWave, wave: bestWave },
    levels: { ...zeroLevels, ...levels },
    flags: { ...zeroFlags, ...flags },
    activeHeroes: heroCostsLog10.map((levelCostLog10, heroId) => ({ heroId, levelCostLog10 })),
  }
}

// Mid-game account close to the research save: 3% skip, bhd 0.83125, flat HP factor below 1.
const midLevels = {
  tournEnemyHpSkipChance: 1, runeEnemyHpSkipChance: 25, ticketHeroLevelCost: 25, runeHeroLevelCost: 10,
  researchEnemyHp: 15, techEnemyHp: 17, supTechEnemyHpMaxLevel: 2, runeEnemyHp: 15, supTechDmg1Bonus: 2,
  techDmg1: 1800, prestigeDmg7: 3, gemsDmgProgressive: 1,
}
const midParams = () => accountParams(syntheticAccount({ levels: midLevels, flags: { lbIconGems3: true } }), model)

const effectOf = (id, from, to, params = midParams()) => upgradeEffect(upgradeById(id), cellOf(upgradeById(id)), from, to, params)

test('accountParams combines the upgrades and the inputs as ci.bhc / bhd / bhj / bec do', () => {
  const account = syntheticAccount({
    levels: { ...midLevels, masteryEnemyHpScaleReduction: 2, ultimusEnemyHpScaleReduction: 3, runeMasterEnemyHpScaling: 4 },
    flags: { lbIconGems3: true, 'fontColorChallengeCompleted[18]': true },
  })
  const params = accountParams(account, model)
  near(params.bhc, (1 - 0.01) * (1 - 0.015) * (1 - 0.02))
  near(params.skipChance, 0.5 + 2.5 + 1)
  near(params.flatHp, (1 - 0.45) * (1 - 0.51) * (1 - 0.45) * 0.9)
  near(params.bhd, (1 - 0.125) * (1 - 0.05))
  near(params.goldExponent, Math.log(1.05) / Math.log(1 + 0.065 * 0.83125))
  assert.equal(params.bestWave, 32749)
  assert.deepEqual(params.heroLevels, [{ levelCostLog10: 152.9 }])
  assert.throws(() => accountParams({ ...account, levels: { ...account.levels, runeEnemyHp: undefined } }, model), /runeEnemyHp/)
})

test('linear damage L->L+1 gives log10((1+(L+1)k)/(1+Lk))', () => {
  const prestige = effectOf('prestige.damage7', 3, 4)
  near(prestige.damageLog10, Math.log10((1 + 4 * 1.25) / (1 + 3 * 1.25)))
  assert.deepEqual({ ...prestige, damageLog10: 0 }, NO_EFFECT)
  // tech damage 1: k = 0.1 x (1 + 0.1 x supTechDmg1Bonus)
  near(effectOf('tech.damage1', 1800, 1801).damageLog10, Math.log10((1 + 1801 * 0.12) / (1 + 1800 * 0.12)))
  near(effectOf('tech.damage1', 1800, 1810).damageLog10, Math.log10((1 + 1810 * 0.12) / (1 + 1800 * 0.12)))
  // gems damage (progressive): x 10 n(n+1)/2 once bought
  near(effectOf('gems.damageProgressive', 0, 1).damageLog10, 1)
  near(effectOf('gems.damageProgressive', 1, 2).damageLog10, Math.log10(3))
  near(effectOf('gems.damageProgressive', 2, 3).damageLog10, Math.log10(2))
})

test('hpScale level raises reachable wave', () => {
  const params = midParams()
  const effect = effectOf('mastery.enemyHpScaling', 0, 1, params)
  near(effect.bhcFactor, 0.995)
  const gained = wavesGained(effect, params)
  assert.ok(gained > 0)
  const target = log10HpAt(params.bestWave, params)
  const after = { ...params, bhc: params.bhc * effect.bhcFactor }
  assert.ok(log10HpAt(params.bestWave + gained, after) <= target)
  assert.ok(log10HpAt(params.bestWave + gained + 1, after) > target)

  assert.ok(wavesGained(effectOf('tournament.enemyHpSkip', 1, 2, params), params) > 0)
  near(effectOf('tournament.enemyHpSkip', 1, 3, params).skipDelta, 1)
  near(effectOf('research.enemyHp', 14, 15, params).flatHpFactor, (1 - 0.45) / (1 - 0.42))
  const flat = effectOf('research.enemyHp', 0, 15, params)
  near(flat.flatHpFactor, 1 - 0.45)
  assert.ok(wavesGained(flat, params) > 0)
})

test('waves are whole: an effect smaller than the next boss wave step gains nothing', () => {
  // 32750 is a boss wave (growth 0.25 x 0.3); one flat HP level (x0.948) does not cover it.
  const params = midParams()
  const bossStep = log10HpAt(params.bestWave + 1, params) - log10HpAt(params.bestWave, params)
  const oneLevel = effectOf('research.enemyHp', 14, 15, params)
  assert.ok(-Math.log10(oneLevel.flatHpFactor) < bossStep)
  assert.equal(wavesGained(oneLevel, params), 0)
  assert.equal(wavesGained({ ...NO_EFFECT, damageLog10: bossStep }, params), 1)
})

test('levelCost uses hero levelCost to derive extra levels', () => {
  const params = accountParams(syntheticAccount({ levels: midLevels, heroCostsLog10: [150, 155] }), model)
  const effect = effectOf('mastery.heroLevelCost', 0, 1, params)
  near(effect.bhdFactor, 0.995)
  const growthBefore = Math.log10(1 + 0.065 * params.bhd)
  const growthAfter = Math.log10(1 + 0.065 * (params.bhd * 0.995))
  const extraLevels = 152.5 / growthAfter - 152.5 / growthBefore
  assert.ok(extraLevels > 0)
  const asDamage = { ...NO_EFFECT, damageLog10: extraLevels * Math.log10(1.05) }
  assert.equal(wavesGained(effect, params), wavesGained(asDamage, params))
  assert.ok(wavesGained(effect, params) > 0)
})

test('gold multiplier -> G^e', () => {
  const params = midParams()
  const exponent = Math.log(1.05) / Math.log(1 + 0.065 * params.bhd)
  near(effectOf('research.gold6', 0, 1, params).damageLog10, exponent * Math.log10(2))
  near(effectOf('gems.goldProgressive', 1, 2, params).damageLog10, exponent * Math.log10(3))
  const fresh = accountParams(syntheticAccount(), model)
  near(fresh.goldExponent, Math.log(1.05) / Math.log(1.065))
  near(fresh.goldExponent, 0.7748, 1e-4)
})

test('maxed or above-max level -> zero effect', () => {
  const params = midParams()
  assert.deepEqual(effectOf('tech.enemyHp', 17, 18, params), NO_EFFECT)
  const unraised = accountParams(syntheticAccount({ levels: { ...midLevels, supTechEnemyHpMaxLevel: 0 } }), model)
  assert.deepEqual(effectOf('tech.enemyHp', 17, 18, unraised), NO_EFFECT)
  assert.deepEqual(effectOf('research.enemyHp', 15, 16, params), NO_EFFECT)
  assert.deepEqual(effectOf('prestige.damage7', 4, 4, params), NO_EFFECT)
  assert.deepEqual(effectOf('research.enemyHp', 14, 20, params), effectOf('research.enemyHp', 14, 15, params))
  assert.equal(wavesGained(NO_EFFECT, params), 0)
})

test('new account (all zero levels, wave 1) -> finite, non-negative', () => {
  for (const bestWave of [0, 1]) {
    const params = accountParams(syntheticAccount({ bestWave, heroCostsLog10: [1] }), model)
    assert.deepEqual([params.bhc, params.bhd, params.skipChance, params.flatHp], [1, 1, 0, 1])
    for (const upgrade of model.upgrades) {
      const effect = upgradeEffect(upgrade, cellOf(upgrade), 0, 1, params)
      assert.ok(Object.values(effect).every(Number.isFinite), `${upgrade.id}: effect not finite`)
      const gained = wavesGained(effect, params)
      assert.ok(Number.isInteger(gained) && gained >= 0, `${upgrade.id}: ${gained}`)
    }
  }
  const noHeroes = accountParams(syntheticAccount({ heroCostsLog10: [] }), model)
  assert.equal(wavesGained(effectOf('mastery.heroLevelCost', 0, 1, noHeroes), noHeroes), 0)
})

test('accountParams and 100 wavesGained calls stay fast (budget 100 ms, fails only at 10x)', () => {
  const account = syntheticAccount({ levels: midLevels, flags: { lbIconGems3: true } })
  const effects = model.upgrades.map((upgrade) => [upgrade, cellOf(upgrade)])
  const started = performance.now()
  const params = accountParams(account, model)
  let slowest = 0
  for (let call = 0; call < 100; call++) {
    const [upgrade, cell] = effects[call % effects.length]
    const level = params.levels[upgrade.saveField]
    const one = performance.now()
    wavesGained(upgradeEffect(upgrade, cell, level, level + 1 + (call % 3), params), params)
    slowest = Math.max(slowest, performance.now() - one)
  }
  const total = performance.now() - started
  assert.ok(total < 1000, `took ${total.toFixed(1)} ms`)
  // One call's time is tight enough for a garbage-collection pause on a shared runner to trip it.
  if (!LOCAL_TIMING.skip) assert.ok(slowest < 10, `slowest call ${slowest.toFixed(2)} ms`)
})

test('a hero without a finite level cost is left out of the level cost value', () => {
  const both = accountParams(syntheticAccount({ levels: midLevels, heroCostsLog10: [150, 155] }), model)
  const withEmpty = accountParams(syntheticAccount({ levels: midLevels, heroCostsLog10: [150, -Infinity, 155, Number.NaN] }), model)
  const effect = effectOf('mastery.heroLevelCost', 0, 1, both)
  assert.ok(wavesGained(effect, both) > 0)
  assert.equal(wavesGained(effect, withEmpty), wavesGained(effect, both))
  assert.equal(wavesGainedFractional(effect, withEmpty), wavesGainedFractional(effect, both))
  const none = accountParams(syntheticAccount({ levels: midLevels, heroCostsLog10: [-Infinity] }), model)
  assert.equal(wavesGained(effect, none), 0)
  assert.equal(wavesGainedFractional(effect, none), 0)
})

// bhc 1, no skip, no flat HP reduction: the plain HP curve of a new account.
const plainParams = (bestWave) => accountParams(syntheticAccount({ bestWave }), model)
const plainCurve = { bhc: 1, skipChance: 0, model }
const times = (factor) => ({ ...NO_EFFECT, damageLog10: Math.log10(factor) })

test('the HP period is the lcm of the everyN growth classes of the model', () => {
  assert.equal(hpPeriod(model.formulas.enemyHp), 10)
  const other = { ...model.formulas.enemyHp, growth: { default: 0.04, every4: 0.1, every6: 0.25 }, growthPrecedence: ['every6', 'every4', 'default'] }
  assert.equal(hpPeriod(other), 12)
})

test('golden scale at bhc 1 and no skip from wave 3000: x10 -> 116-117 waves, x2 -> 35', () => {
  for (let wave = 3000; wave < 3040; wave++) {
    const ten = wavesGainedFractional(times(10), plainParams(wave))
    assert.ok(ten >= 116 && ten <= 117, `x10 from ${wave}: ${ten}`)
    assert.equal(Math.floor(wavesGainedFractional(times(2), plainParams(wave))), 35, `x2 from ${wave}`)
  }
  // Whole waves depend on where the boss waves fall; over one period they average the same scale.
  const meanWhole = (factor) => {
    let sum = 0
    for (let wave = 3000; wave < 3010; wave++) sum += wavesGained(times(factor), plainParams(wave))
    return sum / 10
  }
  assert.ok(meanWhole(10) >= 116 && meanWhole(10) <= 117, `x10 mean ${meanWhole(10)}`)
  assert.equal(Math.round(meanWhole(2)), 35)
})

test('fractional waves: no effect gains exactly 0 and a x1.01 effect gains the same at every wave of a period', () => {
  const periodLog10 = log10HpAt(32750, plainCurve) - log10HpAt(32740, plainCurve)
  const expected = (10 * Math.log10(1.01)) / periodLog10
  assert.ok(expected > 0.45 && expected < 0.55, `x1.01 gains ${expected}`)
  for (let wave = 32740; wave <= 32750; wave++) {
    assert.equal(wavesGainedFractional(NO_EFFECT, plainParams(wave)), 0)
    near(wavesGainedFractional(times(1.01), plainParams(wave)), expected, 1e-9)
    assert.equal(wavesGained(times(1.01), plainParams(wave)), 0, 'less than one whole wave')
  }
  assert.equal(wavesGainedFractional(NO_EFFECT, midParams()), 0)
})

test('fractional waves are monotone in the effect and in the HP target, and invert to the target', () => {
  let last = 0
  for (let step = 1; step <= 60; step++) {
    const gain = wavesGainedFractional(times(1 + step / 20), midParams())
    assert.ok(gain > last, `x${1 + step / 20}`)
    last = gain
  }
  let previous = -Infinity
  for (let target = log10HpAt(1, plainCurve); target < log10HpAt(4000, plainCurve); target += 0.013) {
    const position = fractionalWave(target, plainCurve)
    assert.ok(position >= previous, `position at ${target}`)
    assert.ok(Math.abs(position - reachableWave(target, plainCurve)) <= 10, 'within one period of the whole wave')
    near(log10HpAtFractional(position, plainCurve), target, 1e-9)
    previous = position
  }
})

test('curve effects gain fractional waves: hpScale, skip and flat HP', () => {
  const params = midParams()
  for (const [id, from, to] of [['mastery.enemyHpScaling', 0, 1], ['tournament.enemyHpSkip', 1, 2], ['research.enemyHp', 14, 15]]) {
    const effect = effectOf(id, from, to, params)
    const fractional = wavesGainedFractional(effect, params)
    assert.ok(fractional > 0, id)
    assert.ok(Math.abs(fractional - wavesGained(effect, params)) <= 10, `${id}: whole and fractional waves stay within a period`)
  }
})
