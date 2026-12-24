// `npm run save:heroes`: the heroes and map presets of a decoded v17 save, by name, for the combat
// style priors (`npm run game:sync-combat-styles`). Reads what `npm run save:decode` wrote
// (forensics/NewUserData.v17.json) and writes forensics/NewUserData.heroes.json.
//
//   node scripts/extract-save-heroes.mjs [--in <json under forensics/>] [--out <json under forensics/>]
//
// The save is read with the page's own code (src/lib/save/). In a v17 save a hero's rank is only in
// listHeroDataPrefabs, whose index is the HeroId (the entries' own heroId is always 0); the active
// list, the removed list and the presets name their heroes by HeroId and take the rank from there,
// so a preset's rank is the hero's rank when the save was written, not when the preset was saved.
// Hero names come from src/data/game-data.json (HeroId order), combat style names from
// pipeline/team-model/styles.json (by enumValue). An unknown HeroId or style is an error, never a
// guess. Only the fields below are copied: no personal field of the save reaches the output.
// Input and output stay under forensics/ (git-ignored). Exit codes: 0 written, 1 failed, 2 bad arguments.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isInsideForensics } from './decode-reg-save.mjs'
import { loadTsModule } from './lib/load-engine.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const DEFAULT_INPUT = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const DEFAULT_OUTPUT = path.join(ROOT, 'forensics', 'NewUserData.heroes.json')
const GAME_DATA = path.join(ROOT, 'src', 'data', 'game-data.json')
const STYLES_MODEL = path.join(ROOT, 'pipeline', 'team-model', 'styles.json')
const USAGE = 'Usage: node scripts/extract-save-heroes.mjs [--in <json under forensics/>] [--out <json under forensics/>]'

export const SAVE_FORMAT = 'v17'
const PREFAB_LIST = 'listHeroDataPrefabs'
const ACTIVE_LIST = 'listHeroDataActive'
const REMOVED_LIST = 'listHeroDataRemoved'
const PRESET_KEY = /^map(\d+)Preset(\d+)HeroData$/
// Whole numbers copied from each prefab entry when present (rank is required).
const PREFAB_FIELDS = ['numCards', 'ascensionLevel', 'highestRankBeforeAscension']

/** Hero names in HeroId order. */
export const heroNamesOf = (gameData) => gameData.heroes.map((hero) => hero.id)

/** Combat style names by the enum value the save stores. */
export const styleNamesOf = (stylesModel) =>
  new Map(Object.entries(stylesModel.styles).map(([name, style]) => [style.enumValue, name]))

/** The save readers of the page (src/lib/save/), bundled for Node. */
export async function loadSaveReaders() {
  const [heroes, obscured] = await Promise.all([
    loadTsModule('src/lib/save/heroes.ts'),
    loadTsModule('src/lib/save/obscured.ts'),
  ])
  return { parseList: heroes.parseList, checkHeroJoin: heroes.checkHeroJoin, readHeroRanks: heroes.readHeroRanks, readInteger: obscured.readInteger }
}

function readPrefab(entry, heroIndex, rank, context) {
  const { readInteger, heroIds } = context
  const prefab = { heroId: heroIds[heroIndex], heroIndex, rank }
  for (const field of PREFAB_FIELDS) {
    if (Object.hasOwn(entry, field)) prefab[field] = readInteger(entry[field], `${PREFAB_LIST}[${heroIndex}].${field}`)
  }
  return prefab
}

function readMember(entry, label, context) {
  const { readInteger, heroIds, styles, ranks } = context
  const heroIndex = readInteger(entry.heroId, `${label}.heroId`)
  if (!Number.isInteger(heroIndex) || heroIds[heroIndex] === undefined) {
    throw new Error(`${label}.heroId: no hero ${heroIndex} in the game data (0 to ${heroIds.length - 1})`)
  }
  const combatStyleIndex = readInteger(entry.combatStyle, `${label}.combatStyle`)
  const combatStyle = styles.get(combatStyleIndex)
  if (combatStyle === undefined) throw new Error(`${label}.combatStyle: no combat style ${combatStyleIndex} in the team model`)
  return {
    heroId: heroIds[heroIndex],
    heroIndex,
    combatStyle,
    combatStyleIndex,
    rank: ranks[heroIndex],
    placementNum: readInteger(entry.placementNum, `${label}.placementNum`),
    level: readInteger(entry.level, `${label}.level`),
  }
}

function readTeam(raw, field, context) {
  return context.parseList(raw, field).map((entry, at) => readMember(entry, `${field}[${at}]`, context))
}

function presetFields(raw) {
  return Object.keys(raw)
    .map((key) => [key, PRESET_KEY.exec(key)])
    .filter(([, match]) => match)
    .sort(([, a], [, b]) => Number(a[1]) - Number(b[1]) || Number(a[2]) - Number(b[2]))
    .map(([key]) => key)
}

/**
 * The heroes of a decoded v17 save by name: every prefab entry with its rank, the active and removed
 * heroes and every map preset (empty ones included), each member with the rank of its hero.
 * @throws when a hero list is absent or of another length than the game data, or a HeroId or
 *   combat style is unknown
 */
export function buildHeroesPayload(raw, { readers, heroIds, styles }) {
  const { parseList, checkHeroJoin, readHeroRanks, readInteger } = readers
  if (!Object.hasOwn(raw, PREFAB_LIST)) throw new Error(`the save has no ${PREFAB_LIST}; is it a v17 save from npm run save:decode?`)
  const prefabs = parseList(raw, PREFAB_LIST)
  checkHeroJoin({ prefabs }, { heroes: heroIds })
  const ranks = readHeroRanks({ prefabs })
  const context = { parseList, readInteger, heroIds, styles, ranks }
  return {
    meta: {
      saveFormat: SAVE_FORMAT,
      rankSource: `${PREFAB_LIST} by HeroId: the rank when the save was written`,
      lastVersionPlayed: raw.lastVersionPlayed,
      onMapNum: readInteger(raw.onMapNum, 'onMapNum'),
      onWaveNum: readInteger(raw.onWaveNum, 'onWaveNum'),
      playerLevel: readInteger(raw.playerLevel, 'playerLevel'),
      topLevelKeyCount: Object.keys(raw).length,
    },
    heroPrefabs: prefabs.map((entry, at) => readPrefab(entry, at, ranks[at], context)),
    activeHeroes: readTeam(raw, ACTIVE_LIST, context),
    removedHeroes: Object.hasOwn(raw, REMOVED_LIST) ? readTeam(raw, REMOVED_LIST, context) : [],
    presets: Object.fromEntries(presetFields(raw).map((key) => [key, readTeam(raw, key, context)])),
  }
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const shownPath = (file) => path.relative(ROOT, file)

export async function main(argv) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { in: { type: 'string' }, out: { type: 'string' } } })
  } catch (error) {
    return fail(2, `${error.message}\n${USAGE}`)
  }
  const input = path.resolve(parsed.values.in ?? DEFAULT_INPUT)
  const output = path.resolve(parsed.values.out ?? DEFAULT_OUTPUT)
  if (!isInsideForensics(input) || !isInsideForensics(output)) return fail(2, `--in and --out must name files under forensics/\n${USAGE}`)
  if (!fs.existsSync(input)) return fail(1, `${shownPath(input)} does not exist; run npm run save:decode first`)

  try {
    const payload = buildHeroesPayload(readJson(input), {
      readers: await loadSaveReaders(),
      heroIds: heroNamesOf(readJson(GAME_DATA)),
      styles: styleNamesOf(readJson(STYLES_MODEL)),
    })
    fs.writeFileSync(output, JSON.stringify(payload, null, 2))
    console.log(`Wrote ${shownPath(output)}`)
    console.log(`Hero prefabs: ${payload.heroPrefabs.length}, active heroes: ${payload.activeHeroes.length}, presets: ${Object.keys(payload.presets).length}`)
    return 0
  } catch (error) {
    return fail(1, `Cannot read the heroes of the save: ${error.message}`)
  }
}

function fail(code, message) {
  console.error(message)
  return code
}

function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
}

if (isMainModule()) process.exitCode = await main(process.argv.slice(2))
