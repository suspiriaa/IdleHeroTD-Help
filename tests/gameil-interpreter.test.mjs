// GameIl's IL interpreter, driven through `GameIl eval` on the fixture assembly
// (tools/GameIl.Fixtures/Fixtures.cs) with the fixture's neutral table.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { ToolError, buildFixtures, runGameIl } from '../scripts/pipeline/tools.mjs'

const FIXTURE_NEUTRAL = path.join(import.meta.dirname, 'fixtures', 'fixture-neutral.json')
const FAILURE_EXIT_CODE = 1
// Fixture methods (FxEvalCases) that must make eval fail.
const ERROR_CASES = {
  unknownField: 'UsesUnknownField',
  unsupported: 'UsesUnsupported',
  externalCall: 'CallsExternal',
  recursion: 'Recurse',
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-gameil-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let fixture
// Builds the fixture assembly and indexes it, once per test process.
function prepareFixture() {
  fixture ??= (async () => {
    const dll = await buildFixtures()
    const index = path.join(tempDir, 'index.json')
    await runGameIl(['index', '--assembly', dll, '--out', index])
    return { dll, index }
  })()
  return fixture
}

async function runEval(selector, effect, slot, { neutral = FIXTURE_NEUTRAL, index, dll } = {}) {
  const prepared = await prepareFixture()
  return runGameIl([
    'eval',
    '--assembly', dll ?? prepared.dll,
    '--index', index ?? prepared.index,
    '--neutral', neutral,
    ...selector,
    '--effect', effect,
    '--slot', String(slot),
  ])
}

async function evalFx(method, effect, slot, options) {
  const { stdout } = await runEval(['--method', method], effect, slot, options)
  return JSON.parse(stdout)
}

async function evalByName(methodName, slot) {
  const { stdout } = await runEval(['--method-name', methodName], 'e0', slot)
  return JSON.parse(stdout)
}

// Returns stderr of an eval that must fail, after checking the exit code.
async function evalFailure(selector, { slot = 1, ...options } = {}) {
  const error = await runEval(selector, 'e2', slot, options).then(
    () => assert.fail(`eval ${selector.join(' ')} should have failed`),
    (caught) => caught,
  )
  assert.ok(error instanceof ToolError, `expected a ToolError, got ${error}`)
  assert.equal(error.exitCode, FAILURE_EXIT_CODE)
  return error.stderr
}

const evalFxError = (errorCase) => evalFailure(['--method-name', ERROR_CASES[errorCase]])

const fixtureNeutral = JSON.parse(fs.readFileSync(FIXTURE_NEUTRAL, 'utf8'))

let neutralFiles = 0
// Writes a neutral table (an object, or raw text) to a new temp file and returns its path.
function writeNeutral(content) {
  neutralFiles += 1
  const file = path.join(tempDir, `neutral-${neutralFiles}.json`)
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  return file
}

// The fixture neutral table with one fields entry replaced.
const withField = (fieldName, entry) => ({ ...fixtureNeutral, fields: { ...fixtureNeutral.fields, [fieldName]: entry } })

// A temp copy of the fixture neutral table with one field's neutral value replaced.
const neutralWith = (fieldName, neutral) =>
  writeNeutral(withField(fieldName, { ...fixtureNeutral.fields[fieldName], neutral }))

const cases = [
  ['synergy', 'e2', 1, 3], ['synergy', 'e2', 2, 6], ['synergy', 'e2', 3, 10],
  ['synergy', 'e2', 7, 40], // the range branch only applies to slots the exact matches missed
  ['synergy', 'e11', 1, 3], // ldc.i4.s path
  ['milestone', 'e5', 0, 1], ['milestone', 'e5', 4, 5],
]
for (const [method, effect, slot, expected] of cases) {
  test(`fixture ${method} ${effect}#${slot} = ${expected}`, async () =>
    assert.equal((await evalFx(method, effect, slot)).value, expected))
}

test('unknown field read fails, no default', async () => {
  const stderr = await evalFxError('unknownField')
  assert.match(stderr, /UnknownExternalException|not in neutral table/)
  assert.match(stderr, /not in neutral table/)
  assert.match(stderr, /secretBonus/)
})

test('unsupported opcode fails', async () => {
  const stderr = await evalFxError('unsupported')
  assert.match(stderr, /UnsupportedOpcodeException/)
  assert.match(stderr, /newarr/)
})

test('external call not in the neutral table fails', async () => {
  const stderr = await evalFxError('externalCall')
  assert.match(stderr, /UnknownExternalException/)
  assert.match(stderr, /System\.Math::Abs/)
})

test('runaway recursion stops at the call depth limit', async () => {
  const stderr = await evalFxError('recursion')
  assert.match(stderr, /call depth/i)
  assert.match(stderr, /Recurse/)
})

test('a field name read from two owner types is ambiguous', async () => {
  const stderr = await evalFailure(['--method-name', 'ReadsCombatStyleTwice'])
  assert.match(stderr, /Field name 'combatStyle' is read from two owner types \(FxHeroData and FxStyleCell\)/)
})

test('neutral values reach the method: data manager bonus and combat style', async () => {
  // bonus 100 doubles the amount: 3 * 2 = 6
  assert.equal((await evalFx('synergy', 'e2', 1, { neutral: neutralWith('bonus', 100) })).value, 6)
  // Synergist (2) adds 10%: 40 * 1.1 = 44
  assert.equal((await evalFx('synergy', 'e2', 7, { neutral: neutralWith('combatStyle', 2) })).value, 44)
})

test('a .un branch is taken when the float operands are unordered (NaN)', async () => {
  assert.equal((await evalByName('UnorderedLess', 0)).value, 2) // NaN < 1 is false
  assert.equal((await evalByName('UnorderedLess', -1)).value, 1) // -Infinity < 1 is true
})

test('conv.i4 truncates a float toward zero', async () => {
  assert.equal((await evalByName('TruncateNegative', 3)).value, -2)
})

test('float32 arithmetic is computed in float32: 2^24 + 1f rounds back to 2^24', async () => {
  // In double the sum would be 16777217.
  assert.equal((await evalByName('Float32Add', 16777216)).value, 16777216)
})

// Opcodes and external semantics the real amount methods need (FxEvalCases; each comment there
// names the IL the C# compiles to). Values are [method, slot, expected].
const evaluatedCases = [
  ['CompareInts', 4, 1], ['CompareInts', 5, 10], ['CompareInts', 6, 110], // bge, blt, ble
  ['CompareFloats', 8, 1], ['CompareFloats', 2, 10], ['CompareFloats', 0, 0], // blt.un, bgt.un; NaN skips both
  ['NullCheck', 1, 1], ['NullCheck', 0, 2], // ldnull, brfalse
  ['IntRemainder', 7, 1], ['IntRemainder', -7, -1], // rem keeps the dividend's sign
  ['FloatRemainder', 1, 5], ['FloatRemainder', -1, -5], ['FloatRemainder', 2, 0],
  ['WritesText', 9, 9], // ldstr to an external void call ("noop")
  ['RoundsBothWays', 5, 198], ['RoundsBothWays', 4, 99], // "ceil" / "floor"
  ['CallsInstanceMethod', 4, 8], // callvirt into a non-virtual method of the assembly
  ['FinallyRuns', 2, 231], // leave runs the finally block
  ['NestedFinally', 2, 35], // one leave out of two try blocks: finally blocks innermost first
]
for (const [method, slot, expected] of evaluatedCases) {
  test(`eval ${method}#${slot} = ${expected}`, async () => assert.equal((await evalByName(method, slot)).value, expected))
}

// Refused: [method, slot, stderr pattern].
const refusedCases = [
  ['IntRemainder', 0, /InterpreterException: Integer division overflow/],
  ['AddressOfInt', 1, /ldloca of V_0 \(System\.Int32\): addresses are only modelled for structs held by reference/],
  ['CallsOnNull', 1, /callvirt System\.Int32 System\.String::get_Length\(\) on null/],
  ['CallsVirtual', 1, /callvirt System\.Int32 FxShape::Sides\(\) may dispatch to an override/],
  ['ReadsPastEnd', 0, /get_Item\(0\) on the list for field 'listMilestoneUpgrades' with 0 element\(s\) \(the game would throw ArgumentOutOfRangeException\)/],
  ['CountsFlags', 1, /The length and elements of the all-false list for field 'challengeFlags' are unknown/],
]
for (const [method, slot, message] of refusedCases) {
  test(`eval ${method}#${slot} is refused`, async () => {
    assert.match(await evalFailure(['--method-name', method], { slot }), message)
  })
}

test('the fixture synergy runs its foreach (enumerator, constrained., finally) and all-false list read', async () => {
  // RealSynergy's tail reads challengeFlags[2] and enumerates the empty equippedPerks; the
  // neutral values must leave the amount unchanged.
  assert.equal((await evalFx('synergy', 'e2', 7)).value, 40)
  const stderr = await evalFailure(['--method', 'synergy'], {
    slot: 7,
    neutral: writeNeutral({ ...fixtureNeutral, externalCalls: { ...fixtureNeutral.externalCalls, 'System.IDisposable::Dispose': undefined } }),
  })
  assert.match(stderr, /External call System\.IDisposable::Dispose .+ IL_00D2/)
})

test('ret inside a finally handler is refused', async () => {
  const { dll } = await prepareFixture()
  // C# cannot put ret in a finally block. FinallyRuns' finally block is
  // "ldloc.0; ldc.i4.s 77; mul; stloc.0; endfinally" (06 1F 4D 5A 0A DC), unique in the assembly:
  // a copy with that endfinally (DC) patched into ret (2A) has a ret inside a finally.
  const bytes = fs.readFileSync(dll)
  const finallyBlock = Buffer.from([0x06, 0x1f, 0x4d, 0x5a, 0x0a, 0xdc])
  const at = bytes.indexOf(finallyBlock)
  assert.ok(at >= 0, 'FinallyRuns finally block not found')
  assert.equal(bytes.indexOf(finallyBlock, at + 1), -1, 'FinallyRuns finally block is not unique')
  const patched = Buffer.from(bytes)
  patched[at + finallyBlock.length - 1] = 0x2a
  const patchedDll = path.join(tempDir, 'GameIl.Fixtures.ret-in-finally.dll')
  fs.writeFileSync(patchedDll, patched)
  const index = path.join(tempDir, 'index-ret-in-finally.json')
  await runGameIl(['index', '--assembly', patchedDll, '--out', index])

  const stderr = await evalFailure(['--method-name', 'FinallyRuns'], { slot: 2, dll: patchedDll, index })
  assert.match(stderr, /ret inside a finally handler is invalid IL\. \(at System\.Int32 FxEvalCases::FinallyRuns\(FxHero,FxUpgrade,System\.Int32\) IL_000D\)/)
})

// Every malformed table, or one that does not fit the IL, stops eval with exit code 1 and says why.
const { bonus, heroData } = fixtureNeutral.fields
const rejectedNeutralTables = [
  ['not valid JSON', '{ "fields": ', /error: Neutral table .+ is not valid JSON/],
  [
    'missing section',
    { fields: fixtureNeutral.fields, statics: fixtureNeutral.statics },
    /error: Neutral table .+: the root has no "externalCalls" section\./,
  ],
  ['missing why', withField('bonus', { neutral: 0 }), /error: Neutral table .+: fields\.bonus needs a non-empty "why" string\./],
  ['empty why', withField('bonus', { ...bonus, why: ' ' }), /error: Neutral table .+: fields\.bonus needs a non-empty "why" string\./],
  [
    'bad neutral value',
    withField('bonus', { ...bonus, neutral: 'zero' }),
    /error: Neutral table .+: fields\.bonus\.neutral is "zero"; expected a number, "object", "emptyList", "falseList" or "unmodeled"\./,
  ],
  [
    'probes on an unmodeled field',
    withField('bonus', { ...bonus, neutral: 'unmodeled' }),
    /error: Neutral table .+: fields\.bonus is "unmodeled"; it has no value to probe from, so it takes no "probes"\./,
  ],
  [
    'unmodeled field read by the method',
    withField('bonus', { neutral: 'unmodeled', why: 'asset data' }),
    /error: UnmodeledFieldException: Field FxDataManager::bonus is "unmodeled" in the neutral table/,
  ],
  [
    'empty probes',
    withField('bonus', { ...bonus, probes: [] }),
    /error: Neutral table .+: fields\.bonus\.probes must be a non-empty list of numbers, "enum:each" or "enum:all"\./,
  ],
  [
    'unknown key',
    withField('bonus', { ...bonus, extra: 1 }),
    /error: Neutral table .+: fields\.bonus has an unknown entry "extra" \(allowed: neutral, probes, why\)\./,
  ],
  [
    'external semantics that is not implemented',
    { ...fixtureNeutral, externalCalls: { 'UnityEngine.Debug::Log': 'logToConsole' } },
    /error: Neutral table: externalCalls\.UnityEngine\.Debug::Log names the semantics "logToConsole", which is not implemented/,
  ],
  [
    'non-integer value for an int field',
    withField('bonus', { ...bonus, neutral: 0.5 }),
    /error: InterpreterException: The neutral table gives field 'bonus' the value 0\.5, which its type System\.Int32 cannot hold\./,
  ],
  [
    'number for a reference-typed field',
    withField('heroData', { ...heroData, neutral: 3 }),
    /error: InterpreterException: The neutral table gives field 'heroData' the value 3, which its type FxHeroData cannot hold\./,
  ],
  [
    'missing static',
    { ...fixtureNeutral, statics: {} },
    /error: UnknownExternalException: Static field 'Instance' \(FxDataManager::Instance\) is not in neutral table \("statics"\)\./,
  ],
]
for (const [name, table, message] of rejectedNeutralTables) {
  test(`neutral table rejected: ${name}`, async () => {
    assert.match(await evalFailure(['--method', 'synergy'], { neutral: writeNeutral(table) }), message)
  })
}

test('eval refuses an index built for another assembly', async () => {
  const { index } = await prepareFixture()
  const stale = path.join(tempDir, 'stale-index.json')
  const document = JSON.parse(fs.readFileSync(index, 'utf8'))
  fs.writeFileSync(stale, JSON.stringify({ ...document, assemblySha256: '0'.repeat(64) }))
  const stderr = await evalFailure(['--method', 'synergy'], { index: stale })
  assert.match(stderr, /SHA-256 mismatch/)
})
