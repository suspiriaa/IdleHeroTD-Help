// Hero attack range in scene units (heroes.<id>.rangeWorld of scripts/extract-map-assets.py, computed
// by scripts/hero_range.py). The game keeps a hero's range as a radius on the ground plane, compared
// with the distance between scene positions, so it is in the units of the extracted placements and
// lanes. The hero's range method is
//   4 * baseRangeRatio * (1 + 0.02 * (heroRarity - 1)) * (1 + bonuses)
// where every bonus (milestones, combat styles, rank upgrades, perks, map placement, active skill or
// spell) is additive and 0 without progress, and the range in use is that times the hero's range
// slider (1 = full range). rangeWorld is the value without bonuses at full range. The snapshot test
// skips without the reviewed build; v17.02 and v17.1 share the range method (its body and every
// method it calls read the same) and the hero components, so the values below hold for both. The
// checks on synthetic inputs need only the Python venv.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { runGameIl, runPython } from '../scripts/pipeline/tools.mjs'
import { NO_REVIEWED_SNAPSHOT, ROOT, reviewedSnapshotDir, skipUnless } from './helpers/env.mjs'

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-map-assets.py')
const RANGE_MODULE = path.join(ROOT, 'scripts', 'hero_range.py')

const HERO_COUNT = 42
const TOLERANCE = 0.01
// Worked by hand from the formula with the serialized inputs of the v17.02 hero components:
// militia: baseRangeRatio 0.9, heroRarity 1 -> 4 * 0.9 * (1 + 0.02 * 0) = 3.6
// deadeye: baseRangeRatio 1.2, heroRarity 7 -> 4 * 1.2 * (1 + 0.02 * 6) = 5.376
const HAND_COMPUTED = { militia: 3.6, deadeye: 5.376 }
// v17.02 range ratios run from 0.8 to 1.2 and rarities from 1 to 7: 3.2 to 5.4 scene units, against
// placements 4 units apart.
const PLAUSIBLE_MIN = 3
const PLAUSIBLE_MAX = 6

const snapshotDir = reviewedSnapshotDir()
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-range-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

// Indexes the snapshot's Assembly-CSharp.dll and runs the extractor; resolves to { raw, index }.
async function extraction() {
  const dll = path.join(snapshotDir, 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
  const indexPath = path.join(tempDir, 'index.json')
  const out = path.join(tempDir, 'raw-maps.json')
  await runGameIl(['index', '--assembly', dll, '--out', indexPath])
  await runPython(EXTRACTOR, ['--snapshot', snapshotDir, '--index', indexPath, '--assets-out', path.join(tempDir, 'game-assets'), '--out', out])
  return { raw: JSON.parse(fs.readFileSync(out, 'utf8')), index: JSON.parse(fs.readFileSync(indexPath, 'utf8')) }
}

test('the reviewed build: every hero has a finite positive range in scene units, two of them worked by hand', { ...skipUnless(snapshotDir, NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw, index } = await extraction()
  const heroIds = index.enums.heroId.members.map((member) => member.name)
  assert.equal(heroIds.length, HERO_COUNT)

  for (const heroId of heroIds) {
    const { rangeWorld } = raw.heroes[heroId]
    assert.equal(typeof rangeWorld, 'number', `${heroId} has no rangeWorld`)
    assert.ok(Number.isFinite(rangeWorld) && rangeWorld > 0, `${heroId}: rangeWorld ${rangeWorld}`)
    assert.ok(rangeWorld >= PLAUSIBLE_MIN && rangeWorld <= PLAUSIBLE_MAX, `${heroId}: rangeWorld ${rangeWorld} is implausible`)
  }
  for (const [heroId, expected] of Object.entries(HAND_COMPUTED)) {
    const { rangeWorld } = raw.heroes[heroId]
    assert.ok(Math.abs(rangeWorld - expected) <= TOLERANCE, `${heroId}: rangeWorld ${rangeWorld}, expected ${expected}`)
  }
})

// Imports the range module by path and judges it on synthetic serialized hero data.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const RANGE_DRIVER = `
import importlib.util, json, math, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('hero_range', sys.argv[1])
hero_range = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hero_range)

def outcome(action):
    try:
        return {'value': action()}
    except hero_range.RangeInputError as error:
        return {'error': str(error)}

def obscured(value, active=1, inited=1):
    return {'currentCryptoKey': 7, 'hiddenValue': 11, 'fakeValue': value, 'fakeValueActive': active, 'inited': inited}

def hero(ratio=obscured(0.8999999761581421), rarity=1):
    return {'baseRangeRatio': ratio, 'heroRarity': rarity}

print(json.dumps({
    'unit': hero_range.neutral_range(1.0, 1),
    'rarityOnly': hero_range.neutral_range(1.0, 6),
    'militia': hero_range.range_world(hero(), 'militia'),
    'deadeye': hero_range.range_world(hero(obscured(1.2000000476837158), 7), 'deadeye'),
    'inactiveFake': outcome(lambda: hero_range.range_world(hero(obscured(1.0, active=0)), 'h1')),
    'notInited': outcome(lambda: hero_range.range_world(hero(obscured(1.0, inited=0)), 'h2')),
    'plainRatio': outcome(lambda: hero_range.range_world(hero(1.0), 'h3')),
    'noRatio': outcome(lambda: hero_range.range_world({'heroRarity': 1}, 'h4')),
    'zeroRatio': outcome(lambda: hero_range.range_world(hero(obscured(0.0)), 'h5')),
    'infiniteRatio': outcome(lambda: hero_range.range_world(hero(obscured(math.inf)), 'h6')),
    'noRarity': outcome(lambda: hero_range.range_world({'baseRangeRatio': obscured(1.0)}, 'h7')),
    'zeroRarity': outcome(lambda: hero_range.range_world(hero(rarity=0), 'h8')),
    'boolRarity': outcome(lambda: hero_range.range_world(hero(rarity=True), 'h9')),
    'fractionRarity': outcome(lambda: hero_range.range_world(hero(rarity=1.5), 'h10')),
}))
`

test('range module: formula, rounding and refusal of untrusted inputs', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const driver = path.join(tempDir, 'range-check.py')
  fs.writeFileSync(driver, RANGE_DRIVER)
  const { stdout } = await runPython(driver, [RANGE_MODULE])
  const outcomes = JSON.parse(stdout)

  assert.equal(outcomes.unit, 4)
  // 4 * (1 + 0.02 * 5)
  assert.ok(Math.abs(outcomes.rarityOnly - 4.4) < 1e-9, String(outcomes.rarityOnly))
  // Four decimals: the float32 ratio 0.8999999761581421 gives 3.5999999046..., stored as 3.6.
  assert.equal(outcomes.militia, 3.6)
  assert.equal(outcomes.deadeye, 5.376)
  assert.match(outcomes.inactiveFake.error, /h1.*fakeValueActive/)
  assert.match(outcomes.notInited.error, /h2.*inited/)
  assert.match(outcomes.plainRatio.error, /h3.*baseRangeRatio/)
  assert.match(outcomes.noRatio.error, /h4.*baseRangeRatio/)
  assert.match(outcomes.zeroRatio.error, /h5.*baseRangeRatio/)
  assert.match(outcomes.infiniteRatio.error, /h6.*baseRangeRatio/)
  assert.match(outcomes.noRarity.error, /h7.*heroRarity/)
  assert.match(outcomes.zeroRarity.error, /h8.*heroRarity/)
  assert.match(outcomes.boolRarity.error, /h9.*heroRarity/)
  assert.match(outcomes.fractionRarity.error, /h10.*heroRarity/)
})
