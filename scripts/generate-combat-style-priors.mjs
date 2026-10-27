import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const SOURCE_PATH = resolve(ROOT, 'forensics', 'NewUserData.heroes.json')
const OUTPUT_PATH = resolve(ROOT, 'src', 'data', 'combat-style-priors.json')

const source = JSON.parse(readFileSync(SOURCE_PATH, 'utf8'))
const presets = source.presets ?? {}

/** @type {Map<string, { overall: Map<string, number>, rankSamples: Map<string, { style: string, rank: number, count: number }> }>} */
const heroPriors = new Map()
const styleNames = new Set(['balanced'])

function getHeroBucket(heroId) {
  if (!heroPriors.has(heroId)) {
    heroPriors.set(heroId, {
      overall: new Map(),
      rankSamples: new Map(),
    })
  }

  return heroPriors.get(heroId)
}

for (const value of Object.values(presets)) {
  if (!Array.isArray(value)) {
    continue
  }

  for (const hero of value) {
    const heroId = String(hero.heroId ?? '').trim()
    const style = String(hero.combatStyle ?? 'balanced').trim() || 'balanced'
    const rank = Number(hero.rank ?? 0)

    if (!heroId) {
      continue
    }

    styleNames.add(style)

    const bucket = getHeroBucket(heroId)
    bucket.overall.set(style, (bucket.overall.get(style) ?? 0) + 1)

    const sampleKey = `${style}:${rank}`
    const existingSample = bucket.rankSamples.get(sampleKey)
    if (existingSample) {
      existingSample.count += 1
    } else {
      bucket.rankSamples.set(sampleKey, {
        style,
        rank,
        count: 1,
      })
    }
  }
}

const result = {
  styles: [...styleNames].sort((left, right) => left.localeCompare(right)),
  heroPriors: Object.fromEntries(
    [...heroPriors.entries()]
      .sort((left, right) => left[0].localeCompare(right[0]))
      .map(([heroId, bucket]) => [
        heroId,
        {
          overall: Object.fromEntries(
            [...bucket.overall.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])),
          ),
          rankSamples: [...bucket.rankSamples.values()].sort(
            (left, right) => left.rank - right.rank || right.count - left.count || left.style.localeCompare(right.style),
          ),
        },
      ]),
  ),
}

mkdirSync(resolve(ROOT, 'src', 'data'), { recursive: true })
writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2))

console.log(`Wrote combat style priors to ${OUTPUT_PATH}`)
