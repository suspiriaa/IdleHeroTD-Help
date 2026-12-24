// `npm run game:sync-combat-styles`: the combat style priors of the old recommendation engine
// (src/data/combat-style-priors.json) from the player's own map presets. Reads what
// `npm run save:heroes` wrote from a v17 save (forensics/NewUserData.heroes.json).
//
//   node scripts/generate-combat-style-priors.mjs [--in <json under forensics/>]
//
// Per hero: how often each combat style appears in the presets, and the (style, rank) samples. A
// v17 preset stores no rank, so a sample's rank is the hero's rank when the save was written. A hero
// list from a pre-v17 save (no `meta.saveFormat`) is refused: its style numbers predate the enum
// the team model reads. Exit codes: 0 written, 1 failed, 2 bad arguments.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isInsideForensics } from './decode-reg-save.mjs'
import { SAVE_FORMAT } from './extract-save-heroes.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const DEFAULT_INPUT = path.join(ROOT, 'forensics', 'NewUserData.heroes.json')
const OUTPUT_PATH = path.join(ROOT, 'src', 'data', 'combat-style-priors.json')
const DEFAULT_STYLE = 'balanced'
const USAGE = 'Usage: node scripts/generate-combat-style-priors.mjs [--in <json under forensics/>]'

function presetMembers(payload) {
  if (payload?.meta?.saveFormat !== SAVE_FORMAT) {
    throw new Error(`the hero list is not from a ${SAVE_FORMAT} save; run npm run save:decode and npm run save:heroes first`)
  }
  return Object.entries(payload.presets ?? {}).flatMap(([key, members]) => {
    if (!Array.isArray(members)) throw new Error(`presets.${key} is not a list`)
    return members.map((member, at) => checkedMember(member, `presets.${key}[${at}]`))
  })
}

function checkedMember({ heroId, combatStyle, rank }, label) {
  if (typeof heroId !== 'string' || heroId === '') throw new Error(`${label}.heroId is not a hero name`)
  if (typeof combatStyle !== 'string' || combatStyle === '') throw new Error(`${label}.combatStyle is not a style name`)
  if (!Number.isInteger(rank) || rank < 0) throw new Error(`${label}.rank is not a rank`)
  return { heroId, style: combatStyle, rank }
}

function countPresets(members) {
  const heroes = new Map()
  for (const { heroId, style, rank } of members) {
    if (!heroes.has(heroId)) heroes.set(heroId, { overall: new Map(), rankSamples: new Map() })
    const bucket = heroes.get(heroId)
    bucket.overall.set(style, (bucket.overall.get(style) ?? 0) + 1)
    const key = `${style}:${rank}`
    const sample = bucket.rankSamples.get(key)
    bucket.rankSamples.set(key, { style, rank, count: (sample?.count ?? 0) + 1 })
  }
  return heroes
}

const byName = (left, right) => left.localeCompare(right)

function heroPrior({ overall, rankSamples }) {
  return {
    overall: Object.fromEntries([...overall].sort((left, right) => right[1] - left[1] || byName(left[0], right[0]))),
    rankSamples: [...rankSamples.values()].sort(
      (left, right) => left.rank - right.rank || right.count - left.count || byName(left.style, right.style),
    ),
  }
}

/** The priors: every style seen (plus the default style) and, per hero, its style counts and rank samples. */
export function buildCombatStylePriors(payload) {
  const members = presetMembers(payload)
  const heroes = countPresets(members)
  return {
    styles: [...new Set([DEFAULT_STYLE, ...members.map((member) => member.style)])].sort(byName),
    heroPriors: Object.fromEntries([...heroes].sort((left, right) => byName(left[0], right[0])).map(([heroId, bucket]) => [heroId, heroPrior(bucket)])),
  }
}

export async function main(argv) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { in: { type: 'string' } } })
  } catch (error) {
    return fail(2, `${error.message}\n${USAGE}`)
  }
  const input = path.resolve(parsed.values.in ?? DEFAULT_INPUT)
  if (!isInsideForensics(input)) return fail(2, `--in must name a file under forensics/\n${USAGE}`)
  if (!fs.existsSync(input)) return fail(1, `${path.relative(ROOT, input)} does not exist; run npm run save:heroes first`)

  try {
    const priors = buildCombatStylePriors(JSON.parse(fs.readFileSync(input, 'utf8')))
    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(priors, null, 2))
    console.log(`Wrote ${path.relative(ROOT, OUTPUT_PATH)}: ${Object.keys(priors.heroPriors).length} heroes, ${priors.styles.length} styles`)
    return 0
  } catch (error) {
    return fail(1, `Cannot build the combat style priors: ${error.message}`)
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
