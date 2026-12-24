// The game's own example teams (the "Example Presets" panel) as test cases for team scoring:
// analysis/game-recommended-teams.json, written by scripts/extract-recommended-teams.py from the
// snapshot of the reviewed build. The heroes, their places and combat styles are the preset data the
// game loads; goal and rank come from the English title, the primary attacker from the English
// description when it names one hero. The checks on the committed file need no game files; the
// parsing checks need the Python venv; the comparison with a fresh extraction needs the snapshot.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { runGameIl, runPython } from '../scripts/pipeline/tools.mjs'
import { NO_REVIEWED_SNAPSHOT, ROOT, reviewedSnapshotDir, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-recommended-teams.py')
const TEAMS_FILE = path.join(ROOT, 'analysis', 'game-recommended-teams.json')
const GAME_DATA_FILE = path.join(ROOT, 'src', 'data', 'game-data.json')
const MAP_DATA_FILE = path.join(ROOT, 'src', 'data', 'map-data.json')

const GAME_DATA = readJson(GAME_DATA_FILE)
const MAP_DATA = readJson(MAP_DATA_FILE)
const teamsFile = () => readJson(TEAMS_FILE)

const GOALS = new Set(['push', 'exp', 'gold', 'energy', 'battlepass'])
const TARGETS = new Set(['attacking', 'support', 'chilling'])

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-teams-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

// ---- the committed file ----

test('recommended teams parse to known hero ids', () => {
  const { source, teams } = teamsFile()
  const knownHeroes = new Set(GAME_DATA.heroes.map((hero) => hero.id))

  assert.equal(source.buildGuid, GAME_DATA.source.buildGuid, 'read from the build of the shipped game data')
  assert.equal(teams.length, 10)
  for (const team of teams) {
    assert.ok(team.heroes.length > 0, team.key)
    for (const { heroId, count } of team.heroes) {
      assert.ok(knownHeroes.has(heroId), `${team.key}: ${heroId}`)
      assert.ok(Number.isInteger(count) && count > 0, `${team.key}: ${heroId} x${count}`)
    }
    if (team.primaryAttacker !== undefined) {
      assert.ok(team.heroes.some(({ heroId }) => heroId === team.primaryAttacker), `${team.key}: attacker in team`)
    }
  }
})

test('every team fills distinct places of its map and its counts match its places', () => {
  const placesByMap = new Map(MAP_DATA.maps.map((map) => [map.key, map.placements.length]))
  const styles = new Set(Object.keys(GAME_DATA.combatStyleUnlockRanks))

  for (const team of teamsFile().teams) {
    assert.ok(placesByMap.has(team.map), `${team.key}: map ${team.map}`)
    assert.ok(GOALS.has(team.goal), `${team.key}: goal ${team.goal}`)
    assert.ok(team.rank === undefined || (Number.isInteger(team.rank) && team.rank > 0), `${team.key}: rank`)
    assert.equal(typeof team.sourceKey, 'string')

    const places = team.placements.map(({ placement }) => placement)
    assert.equal(new Set(places).size, places.length, `${team.key}: one hero per place`)
    for (const { placement, style, target } of team.placements) {
      assert.ok(Number.isInteger(placement) && placement >= 0 && placement < placesByMap.get(team.map), `${team.key}: place ${placement}`)
      assert.ok(styles.has(style), `${team.key}: style ${style}`)
      assert.ok(TARGETS.has(target), `${team.key}: target ${target}`)
    }

    const counted = Object.groupBy(team.placements, ({ heroId }) => heroId)
    assert.deepEqual(
      Object.fromEntries(team.heroes.map(({ heroId, count }) => [heroId, count])),
      Object.fromEntries(Object.entries(counted).map(([heroId, list]) => [heroId, list.length])),
      `${team.key}: counts`,
    )
    for (const { heroId } of team.heroes) {
      const styleCounts = Object.values(team.styles[heroId] ?? {}).reduce((sum, count) => sum + count, 0)
      assert.equal(styleCounts, counted[heroId].length, `${team.key}: styles of ${heroId}`)
    }
  }
})

test('every unparsed text names its team, its key and why', () => {
  const { teams, unparsed } = teamsFile()
  const teamKeys = new Set(teams.map((team) => team.key))

  assert.ok(Array.isArray(unparsed))
  for (const entry of unparsed) {
    assert.ok(teamKeys.has(entry.key), entry.key)
    assert.equal(typeof entry.sourceKey, 'string')
    assert.equal(typeof entry.field, 'string')
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 0)
    assert.equal(teams.find((team) => team.key === entry.key)[entry.field], undefined, `${entry.key}: ${entry.field} is not set`)
  }
})

// The hero counts each example panel checks before it lets the player load its preset: the panel's
// display code (gi::bum on v17.02, gh::bvk on v17.1: the same body, constants included, by GameIl il-map)
// compares the player's card count of each hero type with these numbers, per preset id. A reading of the
// same teams that does not go through the preset data.
const V17_PANEL_HERO_CHECKS = {
  forest_1: { militia: 3, apprentice: 1, druid: 1, scout: 2, hunter: 3 },
  snow_1: { militia: 3, apprentice: 2, druid: 1, scout: 1, hunter: 3 },
  snow_2: { militia: 3, druid: 3, battlemage: 1, arbalest: 3 },
  desert_1: { assassin: 1, wizard: 3, elementalist: 1, forester: 1, archer: 3 },
  desert_2: { ninja: 1, scout: 1, archer: 3, rogue: 3, ballista: 1 },
  cemetery_1: { peacekeeper: 3, templar: 2, scout: 3, sniper: 1, captain: 1 },
  lava_1: { warlord: 1, scout: 1, apprentice: 2, witch: 3, wizard: 2, skymage: 1 },
  lava_2: { berserker: 1, warlord: 1, scout: 3, hunter: 1, arbalest: 1, rogue: 1, captain: 2 },
  sunny_1: { assassin: 3, berserker: 1, sorcerer: 1, warlock: 1, arbalest: 3, captain: 1 },
  sunny_2: { arbalest: 3, rogue: 3, captain: 3, veteran: 1 },
}
const PANEL_HERO_CHECKS = {
  '19a1cc8d410a425f8187e49b6ec86038': V17_PANEL_HERO_CHECKS,
  c597294a228a43e8bbde7b33d029fb64: V17_PANEL_HERO_CHECKS,
}

test('every team has the hero counts its panel checks before loading it', () => {
  const { source, teams } = teamsFile()
  const checks = PANEL_HERO_CHECKS[source.buildGuid]
  assert.ok(checks, `no panel hero checks recorded for build ${source.buildGuid}`)

  const sortedEntries = (counts) => Object.entries(counts).sort(([left], [right]) => left.localeCompare(right))
  assert.deepEqual(teams.map((team) => team.key).sort(), Object.keys(checks).sort())
  for (const team of teams) {
    const counts = Object.fromEntries(team.heroes.map(({ heroId, count }) => [heroId, count]))
    assert.deepEqual(sortedEntries(counts), sortedEntries(checks[team.key]), team.key)
  }
})

// ---- parsing (needs the Python venv) ----

const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))
const venvOnly = { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }

// Imports the extractor by path and runs its parsing functions on synthetic texts and entries.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const PARSE_DRIVER = `
import importlib.util, json, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('teams', sys.argv[1])
teams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(teams)

NAMES = teams.hero_ids_by_name([{'id': 'scout', 'name': 'Scout'}, {'id': 'captain', 'name': 'Captain'}], {'scout', 'captain'})
ENUMS = {'heroId': {3: 'scout', 7: 'captain'}, 'combatStyle': {0: 'balanced', 2: 'longshot'}}

def obscured(value, key=1234, active=True, inited=True, hidden=None):
    return {'currentCryptoKey': key, 'hiddenValue': value ^ key if hidden is None else hidden,
            'fakeValue': value, 'fakeValueActive': active, 'inited': inited}

def entry(**changes):
    data = {'heroId': 3, 'placementNum': obscured(4), 'combatStyle': 2,
            'targetSkillSupport': False, 'targetNoSkills': False, 'rangeSlider': 1.0, **changes}
    return json.dumps(data)

def outcome(action):
    try:
        return {'value': action()}
    except teams.ExtractionError as error:
        return {'error': str(error)}

def attacker(text):
    return list(teams.parse_primary_attacker(text, NAMES))

def hero(**changes):
    return outcome(lambda: teams.read_hero_entry(entry(**changes), ENUMS, 'preset x'))

print(json.dumps({
    'titles': [teams.parse_title(text) for text in (
        "'Rank 100 Gold Farm'", "'First Push Team'", '"Rank 1,500 Battlepass Farm"', "'Rank 50 Exp Farm'",
        "'First EXP Team'", "'Rank 15 Push Team'", "'Rank 100 Mystery Farm'", 'Push Team', "'Rank X Push Team'")],
    'attackers': [attacker(text) for text in (
        'Intro.</indent>\\n><indent=2.5%>The highlighted Scout hero is your primary attacker. More.',
        '><indent=2.5%>Captain is the only attacker to ensure all enemies die.',
        'Place any hero you want in the highlighted slot.',
        'The highlighted Druid hero is your primary attacker.',
        'The highlighted Scout hero is your primary attacker. Captain is the only attacker.')],
    'heroes': {
        'valid': hero(),
        'support': hero(targetSkillSupport=True),
        'chilling': hero(targetSkillSupport=True, targetNoSkills=True),
        'inactive': hero(placementNum=obscured(4, active=False)),
        'tampered': hero(placementNum=obscured(4, hidden=99)),
        'unknownHero': hero(heroId=12),
        'unknownStyle': hero(combatStyle=9),
        'flagNotBool': hero(targetSkillSupport=1),
        'noSlider': hero(rangeSlider=0),
    },
    'duplicateName': outcome(lambda: teams.hero_ids_by_name(
        [{'id': 'scout', 'name': 'Scout'}, {'id': 'ranger', 'name': 'Scout'}], {'scout', 'ranger'})),
    'notAnEnumName': outcome(lambda: teams.hero_ids_by_name([{'id': 'scout', 'name': 'Scout'}], {'captain'})),
}))
`

let parsePromise = null
function parsed() {
  if (!parsePromise) {
    parsePromise = (async () => {
      const driver = path.join(tempDir, 'parse-check.py')
      fs.writeFileSync(driver, PARSE_DRIVER)
      const { stdout } = await runPython(driver, [EXTRACTOR])
      return JSON.parse(stdout)
    })()
  }
  return parsePromise
}

test('titles give goal and rank only in their stated form', venvOnly, async () => {
  const { titles } = await parsed()

  assert.deepEqual(titles, [
    ['gold', 100],
    ['push', null],
    ['battlepass', 1500],
    ['exp', 50],
    ['exp', null],
    ['push', 15],
    null,
    null,
    null,
  ])
})

test('a primary attacker is read only when the text names exactly one known hero', venvOnly, async () => {
  const { attackers } = await parsed()

  assert.deepEqual(attackers, [
    ['scout', null],
    ['captain', null],
    [null, 'the text names no single primary attacker'],
    [null, "'Druid' is not the English name of a hero"],
    [null, 'the text names more than one primary attacker'],
  ])
})

test('a hero entry needs a trusted place and known enum values', venvOnly, async () => {
  const { heroes } = await parsed()

  assert.deepEqual(heroes.valid, { value: { placement: 4, heroId: 'scout', style: 'longshot', target: 'attacking', rangeSlider: 1 } })
  assert.equal(heroes.support.value.target, 'support')
  assert.equal(heroes.chilling.value.target, 'chilling')
  assert.match(heroes.inactive.error, /preset x: placementNum .*fakeValueActive/)
  assert.match(heroes.tampered.error, /preset x: placementNum .*does not match/)
  assert.match(heroes.unknownHero.error, /value 12 is not a member of enum 'heroId'/)
  assert.match(heroes.unknownStyle.error, /value 9 is not a member of enum 'combatStyle'/)
  assert.match(heroes.flagNotBool.error, /targetSkillSupport is not a boolean/)
  assert.match(heroes.noSlider.error, /rangeSlider 0 is not in \(0, 1\]/)
})

test('English hero names map one to one onto HeroId enum names', venvOnly, async () => {
  const { duplicateName, notAnEnumName } = await parsed()

  assert.match(duplicateName.error, /'Scout' is the name of more than one hero/)
  assert.match(notAnEnumName.error, /hero id 'scout' is not a HeroId enum name/)
})

// ---- a fresh extraction (needs the reviewed snapshot, the venv and the .NET SDK) ----

const snapshotDir = reviewedSnapshotDir()

test(
  'the committed file equals a fresh extraction from the reviewed snapshot',
  { ...skipUnless(snapshotDir && hasVenv ? true : null, `${NO_REVIEWED_SNAPSHOT} (or no venv)`) },
  async () => {
    const dll = path.join(snapshotDir, 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
    const index = path.join(tempDir, 'index.json')
    const out = path.join(tempDir, 'teams.json')
    await runGameIl(['index', '--assembly', dll, '--out', index])
    await runPython(EXTRACTOR, [
      '--snapshot', snapshotDir, '--index', index, '--game-data', GAME_DATA_FILE, '--map-data', MAP_DATA_FILE, '--out', out,
    ])

    assert.equal(fs.readFileSync(out, 'utf8'), fs.readFileSync(TEAMS_FILE, 'utf8').replaceAll('\r\n', '\n'))
  },
)
