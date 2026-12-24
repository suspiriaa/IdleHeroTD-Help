// Spend statistics: a purchase can raise a save statistic that a ban rule reads (every gem upgrade
// adds its price to statGemsSpent). Each one is `currencies.<id>.spentField` in
// pipeline/upgrade-model.json, so the advisor can keep its plans under those rules. A held-balance
// statistic (`heldField`, the most energy ever held) follows the balance, so the advisor projects
// it for the ban rules. The IL tests re-read the code kept in forensics/research/ and skip without
// those files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const model = readJson(path.join(ROOT, 'pipeline', 'upgrade-model.json'))
const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-save-economy', 'il')
const LOCAL = skipUnless(fs.existsSync(IL_DIR), 'requires the local IL dumps in forensics/research')
const IL_REF = /\w+::\w+ IL_[0-9A-F]{4}/
const IL_BUILD_FILE = path.join(IL_DIR, 'BUILD')

function ruleFields(condition, into = new Set()) {
  if (condition.field) into.add(condition.field)
  for (const inner of condition.all ?? condition.any ?? []) ruleFields(inner, into)
  if (condition.and) ruleFields(condition.and, into)
  return into
}
const banFields = new Set(model.banRules.flatMap((rule) => [...ruleFields(rule.condition)]))

test('every currency names its spend statistic (or null); each one is read by a ban rule and cites the code', () => {
  for (const [id, currency] of Object.entries(model.currencies)) {
    assert.ok(currency.spentField === null || typeof currency.spentField === 'string', `${id}: spentField`)
    if (currency.spentField === null) continue
    assert.ok(banFields.has(currency.spentField), `${id}: ${currency.spentField} is read by a ban rule`)
    assert.match(currency.spentEvidence, IL_REF, `${id}: spentEvidence`)
  }
  const spent = Object.entries(model.currencies).filter(([, currency]) => currency.spentField).map(([id, currency]) => [id, currency.spentField])
  assert.deepEqual(spent, [['gems', 'statGemsSpent']])
})

test('readAccount reads every spend statistic, even one no ban rule names', async () => {
  const { planFields } = await loadTsModule('src/lib/save/model-fields.ts')
  const changed = { ...model, currencies: { ...model.currencies, tech: { ...model.currencies.tech, spentField: 'statTechSpentTest' } } }
  assert.ok(planFields(changed).banFields.includes('statTechSpentTest'))
  assert.ok(planFields(model).banFields.includes('statGemsSpent'))
})

test('the energy currency names the statistic that keeps its highest balance; a ban rule reads it and it cites the code', async () => {
  const held = Object.entries(model.currencies).filter(([, currency]) => currency.heldField).map(([id, currency]) => [id, currency.heldField])
  assert.deepEqual(held, [['energy', 'statMostEnergyHeld']])
  assert.ok(banFields.has('statMostEnergyHeld'))
  assert.match(model.currencies.energy.heldEvidence, IL_REF)
  const { planFields } = await loadTsModule('src/lib/save/model-fields.ts')
  const changed = { ...model, currencies: { ...model.currencies, tech: { ...model.currencies.tech, heldField: 'statTechHeldTest' } } }
  assert.ok(planFields(changed).banFields.includes('statTechHeldTest'), 'read even when no ban rule names it')
})

function assertIlBuild() {
  assert.ok(fs.existsSync(IL_BUILD_FILE), 'il/BUILD names the build the IL dumps were made from')
  assert.equal(fs.readFileSync(IL_BUILD_FILE, 'utf8').trim(), model.buildGuid, 'the IL dumps are of another build than the model')
}

test('the IL dumps are of the build the model was read from', LOCAL, () => assertIlBuild())

function readIl(method) {
  assertIlBuild()
  const file = path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`)
  assert.ok(fs.existsSync(file), `missing IL dump of ${method} (tools/GameIl dump-il --method-name ${method})`)
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    return match ? [{ off: match[1], op: match[2], arg: match[3] ?? '' }] : []
  })
}

// Obfuscated names of the reviewed build: the BigDouble subtraction and the classes of the buy
// handlers of the modelled trees (gems, mastery, prestige, research, tech, tournament, ultimus, weekly).
const BIG_DOUBLE_SUBTRACT = 'BigDouble::cfs('
const BUY_HANDLERS = ['hx', 'ia', 'if', 'ii', 'iw', 'ix', 'ja', 'jd']

const fieldOf = (row, owner) => (row?.op === 'ldfld' || row?.op === 'stfld' ? new RegExp(` ${owner}::(\\w+)$`).exec(row.arg)?.[1] : undefined)
// The index of the first row at or after `at` that is not a conv.* instruction.
function nextReal(rows, at) {
  const skipped = rows.slice(at).findIndex((row) => !/^conv/.test(row.op))
  return skipped === -1 ? Math.max(at, rows.length) : at + skipped
}

// The price of a handler: its own field subtracted from a currency balance (sub, or the BigDouble
// subtraction call), then stored back into that balance.
function priceFields(rows, handler, balances) {
  return new Set(rows.flatMap((row, at) => {
    const price = fieldOf(row, handler)
    const k = nextReal(rows, at + 1)
    const subtracts = rows[k]?.op === 'sub' || (rows[k]?.arg ?? '').includes(BIG_DOUBLE_SUBTRACT)
    const stored = fieldOf(rows[nextReal(rows, k + 1)], 'bt') ?? fieldOf(rows[nextReal(rows, k + 2)], 'bt')
    return price && subtracts && balances.has(stored) ? [price] : []
  }))
}

// bt fields a method raises by one of its arguments: load field, load argument, add, store field.
function raisedByArgument(method) {
  const rows = readIl(method)
  return rows.flatMap((row, at) => {
    const field = fieldOf(row, 'bt')
    const isRaise = row.op === 'ldfld' && /^ldarg/.test(rows[at + 1]?.op ?? '') && rows[nextReal(rows, at + 2)]?.op === 'add'
    return field && isRaise && fieldOf(rows[nextReal(rows, at + 2) + 1], 'bt') === field ? [field] : []
  })
}

// Ban rule fields a handler raises by its price: directly (field + price, stored back) or by
// passing the price to a method that adds it to a field.
function raisedByPrice(handler, balances) {
  const rows = readIl(`${handler}::clickedUpgradeButton`)
  const prices = priceFields(rows, handler, balances)
  assert.ok(prices.size > 0, `${handler}: no price field found`)
  const raised = rows.flatMap((row, at) => {
    if (!prices.has(fieldOf(row, handler))) return []
    const k = nextReal(rows, at + 1)
    if (rows[k]?.op === 'add') return [fieldOf(rows[nextReal(rows, k + 1)], 'bt')].filter(Boolean)
    const call = /^System\.Void ([\w.]+::\w+)\(/.exec(rows[k]?.op === 'call' ? rows[k].arg : '')
    return call ? raisedByArgument(call[1]) : []
  })
  return new Set(raised.filter((field) => banFields.has(field)))
}

test('the held energy statistic is set from the energy balance where heldEvidence points, only when the balance is higher', LOCAL, () => {
  const [method, offset] = /^(\w+::\w+) IL_([0-9A-F]{4})/.exec(model.currencies.energy.heldEvidence).slice(1)
  const rows = readIl(method)
  const at = rows.findIndex((row) => row.off === offset)
  assert.equal(rows[at]?.op, 'stfld')
  assert.equal(fieldOf(rows[at], 'bt'), 'statMostEnergyHeld', 'the cited row stores statMostEnergyHeld')
  const stored = rows.slice(0, at).reverse().find((row) => row.op === 'ldfld')
  assert.equal(fieldOf(stored, 'bt'), model.currencies.energy.saveField, 'the stored value is the energy balance')
  const guard = rows.slice(0, at).findIndex((row) => /^ble/.test(row.op))
  assert.ok(guard >= 0, 'the store is skipped unless the balance is higher')
  const compared = rows.slice(0, guard).filter((row) => row.op === 'ldfld').map((row) => fieldOf(row, 'bt'))
  assert.deepEqual(compared, [model.currencies.energy.saveField, 'statMostEnergyHeld'])
})

test('every ban rule field a buy handler raises by the price is the spentField of its currency', LOCAL, () => {
  const spentTrees = new Set(model.upgrades.map((upgrade) => upgrade.tree))
  const spentCurrencies = new Set([...spentTrees].flatMap((tree) => {
    const { currency, tokenColorCurrencies } = model.trees[tree]
    return currency === 'tokenColor' ? Object.values(tokenColorCurrencies) : [currency]
  }))
  const byHandler = new Map()
  for (const id of spentCurrencies) {
    const handler = /(\w+)::clickedUpgradeButton IL_/.exec(model.currencies[id].evidence)?.[1]
    assert.ok(handler, `${id}: the evidence names the buy handler`)
    byHandler.set(handler, [...(byHandler.get(handler) ?? []), id])
  }
  assert.deepEqual([...byHandler.keys()].sort(), BUY_HANDLERS)
  for (const [handler, ids] of byHandler) {
    const balances = new Set(ids.map((id) => model.currencies[id].saveField))
    const expected = ids.map((id) => model.currencies[id].spentField).filter(Boolean).sort()
    assert.deepEqual([...raisedByPrice(handler, balances)].sort(), expected, `${handler}: spend statistics`)
  }
})
