// Lets Node scripts and tests run the TypeScript modules under src/lib/ (the recommendation engine,
// the placement engine) without a second implementation: each one is bundled with esbuild into
// forensics/.cache/ (git-ignored) and imported from there.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ENGINE_ENTRY = path.join(ROOT, 'src', 'lib', 'team-builder.ts')
const CACHE_DIR = path.join(ROOT, 'forensics', '.cache')
const ENGINE_BUNDLE = path.join(CACHE_DIR, 'engine.mjs')

const SCENARIO_RANKS = [1, 50, 250, 1000, 1500]
const SCENARIO_EFFECTS = ['dps', 'gold', 'attack-speed', 'energy', 'cooldown', 'crit', 'skill', 'exp']
const SCENARIO_MILESTONES = [500, 2500, 7500]
const SCENARIO_HERO_RANK_CAP = 1500

// Every rank x effect x milestone combination (120 scenarios), each with the hero rank cap fixed.
export const SCENARIO_MATRIX = SCENARIO_RANKS.flatMap((rank) =>
  SCENARIO_EFFECTS.flatMap((effect) =>
    SCENARIO_MILESTONES.map((milestone) => ({ rank, effect, milestone, cap: SCENARIO_HERO_RANK_CAP })),
  ),
)

// The comparable part of a selectBestRecommendation result (null when nothing is recommended).
export function pickRecommendation(recommendation) {
  return {
    targetSynergyId: recommendation?.targetSynergy.id ?? null,
    presetEntries: recommendation?.recommendationPack.recommendation.presetEntries ?? null,
    totalScore: recommendation?.recommendationPack.recommendation.totalScore ?? null,
  }
}

// Bundles a TypeScript entry with esbuild, writes it to bundleFile and imports it.
async function bundleAndImport(entry, bundleFile) {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    // As tsconfig.app.json (react-jsx): a .tsx component renders in a test without importing React.
    jsx: 'automatic',
    write: false,
    logLevel: 'silent',
    outfile: bundleFile,
  })
  const code = result.outputFiles[0].text

  // Rewrite only when the bundle changed, so parallel test processes do not rewrite a file another one is importing.
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const current = fs.existsSync(bundleFile) ? fs.readFileSync(bundleFile, 'utf8') : null
  if (current !== code) fs.writeFileSync(bundleFile, code)

  // The content hash keeps a second import in the same process from getting a stale module.
  const version = createHash('sha1').update(code).digest('hex').slice(0, 12)
  return import(`${pathToFileURL(bundleFile).href}?v=${version}`)
}

/**
 * Bundles src/lib/team-builder.ts and imports it.
 * @returns {Promise<{ selectBestRecommendation: Function, analyzePreset: Function }>}
 */
export function loadEngine() {
  return bundleAndImport(ENGINE_ENTRY, ENGINE_BUNDLE)
}

/**
 * Bundles any TypeScript module of the repo (for example 'src/lib/placement.ts') and imports it.
 * The bundle is cached as forensics/.cache/<path with dashes>.mjs.
 * @param {string} relPath module path relative to the repository root
 * @returns {Promise<Record<string, any>>}
 */
export function loadTsModule(relPath) {
  const entry = path.resolve(ROOT, relPath)
  const relative = path.relative(ROOT, entry)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`loadTsModule: ${relPath} is outside the repository`)
  }
  if (!fs.existsSync(entry)) throw new Error(`loadTsModule: ${relPath} does not exist`)

  const bundleName = relative.replace(/\.[^./\\]+$/, '').split(/[\\/]/).join('-')
  return bundleAndImport(entry, path.join(CACHE_DIR, `${bundleName}.mjs`))
}
