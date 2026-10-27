// Lets Node scripts and tests run the TypeScript recommendation engine (src/lib/team-builder.ts)
// without a second implementation: it is bundled with esbuild into forensics/.cache/engine.mjs
// (git-ignored) and imported from there.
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

/**
 * Bundles src/lib/team-builder.ts and imports it.
 * @returns {Promise<{ selectBestRecommendation: Function, analyzePreset: Function }>}
 */
export async function loadEngine() {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [ENGINE_ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
    outfile: ENGINE_BUNDLE,
  })
  const code = result.outputFiles[0].text

  // Rewrite only when the bundle changed, so parallel test processes do not rewrite a file another one is importing.
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const current = fs.existsSync(ENGINE_BUNDLE) ? fs.readFileSync(ENGINE_BUNDLE, 'utf8') : null
  if (current !== code) fs.writeFileSync(ENGINE_BUNDLE, code)

  // The content hash keeps a second loadEngine() call in the same process from getting a stale module.
  const version = createHash('sha1').update(code).digest('hex').slice(0, 12)
  return import(`${pathToFileURL(ENGINE_BUNDLE).href}?v=${version}`)
}
