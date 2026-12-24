// The constants of the wave simulation, read from the tables: what a wave spawns (goals-waves.json
// waveComposition, k = wave mod the period of kOfWave), the projectile speed and the wind-up (wave.ts
// shotTiming), the game speed effect on the projectile delays and the retarget timer, the walk factors of
// high game speeds, the distanceToTower refresh, the overkill guard (the hero types cl::bmn exempts and
// the futureHp reset), the aura refresh and the form of the live crit roll (goals.json critRoll). Nothing
// here is a game constant itself.
import type { TeamModels } from '../team-account/types'
import { goalsTerm, tablesOf } from '../team-eval/tables'
import { shotTiming } from '../team-eval/wave'

interface Say {
  text?: string
  value?: number
  op?: string
}

interface Term {
  term: string
  op?: string
  value?: number | null
  atMost?: number | null
  says?: Say[]
  heroes?: Array<{ hero: string }>
}

interface WavesView {
  waveComposition: { perK: Record<string, Composition>; terms: Term[] }
  enemy: {
    walk: Term[]
    gameSpeedEffect: { steps: Term[] }
    targeting: Term[]
    futureHp: Term[]
    auras: Term[]
  }
}

/** The spawns of one wave kind k. */
export interface Composition {
  tier1: number
  tier2: number
  tier3: number
  boss: number
}

/** cl::bkv: hev = numerator / (max(floor, attSpeed) × gameSpeed + add). */
export interface WindUp {
  numerator: number
  floor: number
  add: number
}

export interface SimRules {
  /** Spawns by k = wave mod period. */
  composition: Record<number, Composition>
  period: number
  /** Projectile speed, units per game second. */
  projectileSpeed: number
  windUp: WindUp
  /** cf.gameSpeedEffect at the game speed: scales the projectile delays; the retarget timer runs to it. */
  speedEffect: number
  /** Share of the game-time distance an enemy walks at the game speed (1 below the first step). */
  walkFactor: number
  /** Game seconds between two refreshes of an enemy's distanceToTower. */
  distanceRefresh: number
  /** Hero types cl::bmn exempts from the overkill guard while their skill is ready. */
  skillHeroes: ReadonlySet<string>
  /** Game seconds a spent futureHp waits before it is set back to the HP left. */
  futureHpReset: number
  /** Real seconds between two evaluations of an enemy's auras (v17.1: whatever the game speed). */
  auraRefresh: number
  /** Outcomes added to the plain crit chance by its roll (1 when a roll equal to the chance crits). */
  critRollExtra: number
}

const view = (models: TeamModels): WavesView => models.goalsWaves as unknown as WavesView

function termOf(terms: Term[], id: string, where: string): Term {
  const term = terms.find((entry) => entry.term === id)
  if (!term) throw new Error(`goals-waves.json ${where} has no term ${id}`)
  return term
}

function valueOf(term: Term): number {
  if (typeof term.value !== 'number') throw new Error(`goals-waves.json term ${term.term} has no value`)
  return term.value
}

/** gameSpeedEffect at a game speed: the first step whose atMost the speed does not exceed. */
function speedEffectAt(steps: Term[], gameSpeed: number): number {
  const step = steps.find((entry) => entry.atMost === null || entry.atMost === undefined || gameSpeed <= entry.atMost)
  if (!step) throw new Error('goals-waves.json gameSpeedEffect has no open step')
  return valueOf(step)
}

/** The walk factor at a game speed: the walk term with the highest ">= n" threshold the speed reaches. */
function walkFactorAt(walk: Term[], gameSpeed: number): number {
  let best: { threshold: number; value: number } | null = null
  for (const term of walk) {
    const threshold = term.op === 'mul' && typeof term.value === 'number' ? term.says?.find((say) => typeof say.value === 'number')?.value : undefined
    if (threshold === undefined || gameSpeed < threshold || (best && best.threshold >= threshold)) continue
    best = { threshold, value: valueOf(term) }
  }
  return best ? best.value : 1
}

// goals.json critRoll: the plain crit rolls Random.Range(0, n) against the chance with bgt, so a roll
// equal to the chance crits too (one more outcome); super and ultra roll with < (bge).
function critRollExtra(models: TeamModels): number {
  const roll = (goalsTerm(tablesOf(models), 'critRoll').says as Say[] | undefined)?.[0]
  if (roll?.op !== 'bgt' && roll?.op !== 'bge') throw new Error('goals.json critRoll names no comparison')
  return roll.op === 'bgt' ? 1 : 0
}

/** The simulation constants at a game speed (gameSpeedWithTempEffects). */
export function simRules(models: TeamModels, gameSpeed: number): SimRules {
  if (!(gameSpeed > 0)) throw new RangeError(`game speed must be above 0, got ${gameSpeed}`)
  const { waveComposition, enemy } = view(models)
  const composition: Record<number, Composition> = {}
  for (const [k, entry] of Object.entries(waveComposition.perK)) composition[Number(k)] = entry
  const timing = shotTiming(models)
  const skillReady = termOf(enemy.targeting, 'skillReady', 'enemy.targeting').heroes
  if (!skillReady) throw new Error('goals-waves.json skillReady lists no hero')
  return {
    composition,
    period: valueOf(termOf(waveComposition.terms, 'kOfWave', 'waveComposition')),
    projectileSpeed: timing.projectileSpeed,
    windUp: timing.windUp,
    speedEffect: speedEffectAt(enemy.gameSpeedEffect.steps, gameSpeed),
    walkFactor: walkFactorAt(enemy.walk, gameSpeed),
    distanceRefresh: valueOf(termOf(enemy.targeting, 'distanceRefresh', 'enemy.targeting')),
    skillHeroes: new Set(skillReady.map((entry) => entry.hero)),
    futureHpReset: valueOf(termOf(enemy.futureHp, 'futureHpReset', 'enemy.futureHp')),
    auraRefresh: valueOf(termOf(enemy.auras, 'auraRefresh', 'enemy.auras')),
    critRollExtra: critRollExtra(models),
  }
}

/** The wind-up of a hero at its attack speed and the game speed (cl::bkv). */
export const windUpSeconds = (rule: WindUp, attackSpeed: number, gameSpeed: number): number =>
  rule.numerator / (Math.max(rule.floor, attackSpeed) * gameSpeed + rule.add)
