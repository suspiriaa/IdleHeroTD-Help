// The waves at the reference wave: what spawns per wave (goals-waves.json waveComposition), the HP of
// each enemy kind (the base HP of upgrade-model.json formulas.enemyHp through src/lib/economy, the tier
// and boss factors, the account's flat HP factor), the walk speeds, the spawn spacing, the Mimic Chest
// and extra boss chances, and the shield scenarios. The yields are per wave, as an average over the
// ten wave kinds k = wave % 10 of a set, all at the HP of the reference wave. Boss rush (a run state)
// and the supreme shadow (wave 10000 and up, paid outside the four goals) are left out: neither is part
// of a team or an account.
import { accountParams } from '../economy/value'
import type { EconomyAccount } from '../economy/value'
import { log10HpAt } from '../economy/enemy-hp'
import type { EconomyModel } from '../economy/types'
import type { TeamAccount, TeamModels } from '../team-account/types'
import { accountFlag } from './account'
import { chanceShare } from './log10'
import type { ReadEnv } from './reads'
import { runMethod } from './stats'
import { add32, sub32 } from './f32'
import { goalsValue, ilMethod, percent } from './tables'
import type { TableIndex } from './tables'
import type { CurrentShield, EvalContext } from './types'

interface WaveTerm {
  term: string
  value?: number
  factor?: number
  calls?: string
  loads?: string
  enemyClasses?: string[]
  says?: Array<{ loads?: string }>
  il?: { k?: string }
}

interface WavesView {
  waveComposition: {
    perK: Record<string, { tier1: number; tier2: number; tier3: number; boss: number }>
    terms: WaveTerm[]
    hpMultipliers: WaveTerm[]
  }
  enemy: { spawn: WaveTerm[]; walk: WaveTerm[] }
}

interface BossInfoView { terms: WaveTerm[] }

interface ShieldFormula {
  startWave: number
  blockSize: number
  shieldPct: Array<[number | null, number]>
}

/** One kind of enemy of the waves (or a timed boss): class, golden variant, count per wave, HP and speed. */
export interface WaveEnemy {
  id: string
  /** normal, boss, goldBoss, energyBoss or expBoss (goals-waves.json enemyClasses). */
  enemyClass: string
  golden: boolean
  /** Expected number per wave; 0 for the timed bosses. */
  perWave: number
  hpLog10: number
  speed: number
}

/** One (strong, weak) shield pair with its weight, as log10 damage factors by hero class. */
export interface ShieldScenario {
  weight: number
  classFactorLog10: number[]
}

export interface WaveModel {
  wave: number
  baseHpLog10: number
  /** Expected game seconds between two spawns (the extra boss factor weighted by its chance), and before the first. */
  spacing: number
  firstDelay: number
  /** Game seconds between two spawns of a wave without the extra boss, and the factor of a wave with it. */
  spawnSpacing: number
  extraBossFactor: number
  /** Chance a boss spawn is the Mimic Chest, and chance of an extra boss per wave (0 with its setting off). */
  mimic: number
  extraBoss: number
  enemies: WaveEnemy[]
  timedBosses: WaveEnemy[]
  scenarios: ShieldScenario[]
}

const NORMAL_TIERS = ['tier1', 'tier2', 'tier3'] as const

export const wavesView = (models: TeamModels): WavesView => models.goalsWaves as unknown as WavesView

function termOf(terms: WaveTerm[], id: string, where: string): WaveTerm {
  const term = terms.find((entry) => entry.term === id)
  if (!term) throw new Error(`goals-waves.json ${where} has no term ${id}`)
  return term
}

const numberOf = (term: WaveTerm): number => {
  const value = term.value ?? term.factor
  if (typeof value !== 'number') throw new Error(`goals-waves.json term ${term.term} has no value`)
  return value
}

/** The walk speed of an enemy class (goals-waves.json enemy.walk). */
export function walkSpeed(models: TeamModels, enemyClass: string): number {
  const term = wavesView(models).enemy.walk.find((entry) => entry.enemyClasses?.includes(enemyClass))
  if (!term) throw new Error(`goals-waves.json has no walk speed for ${enemyClass}`)
  return numberOf(term)
}

// The account as the economy reads it: a level or flag the team account lacks counts as 0 or off.
function economyAccount(account: TeamAccount, model: EconomyModel): EconomyAccount {
  const levels: Record<string, number> = {}
  const flags: Record<string, boolean> = {}
  for (const upgrade of model.upgrades) levels[upgrade.saveField] = 0
  for (const input of model.paramInputs) {
    if (input.kind === 'flag') flags[input.index === undefined ? input.saveField : `${input.saveField}[${input.index}]`] = false
    else levels[input.saveField] = 0
  }
  return { progress: { bestWave: account.bestWave }, levels: { ...levels, ...account.levels }, flags: { ...flags, ...account.flags }, activeHeroes: [] }
}

/** log10 of the base HP at a wave and the account's flat HP factor (ci::ber). */
export function baseHpOf(ctx: EvalContext, wave: number): { baseHpLog10: number; flatHp: number } {
  const model = ctx.models.upgradeModel as unknown as EconomyModel
  const params = accountParams(economyAccount(ctx.account, model), model)
  return { baseHpLog10: log10HpAt(wave, { bhc: params.bhc, skipChance: params.skipChance, model }), flatHp: params.flatHp }
}

/**
 * Spawn spacing of the wave (goals-waves.json enemy.spawn): the interval of its wave range, × the
 * extra boss factor on the share of waves an extra boss spawns in, × ci::bet.
 */
function spacingOf(env: ReadEnv, wave: number, extraBoss: number): Pick<WaveModel, 'spacing' | 'firstDelay' | 'spawnSpacing' | 'extraBossFactor'> {
  const spawn = wavesView(env.ctx.models).enemy.spawn
  const at = (id: string): number => numberOf(termOf(spawn, id, 'enemy.spawn'))
  const base = wave <= at('firstThreshold') ? at('intervalUpToWave10') : wave <= at('secondThreshold') ? at('intervalUpToWave20') : at('intervalFromWave21')
  const reduction = termOf(spawn, 'spawnSpeedReduction', 'enemy.spawn').calls
  if (!reduction) throw new Error('goals-waves.json spawnSpeedReduction calls no method')
  const extraBossFactor = at('extraBossFactor')
  const spawnSpacing = base * runMethod(reduction, env, 'single', { mode: 'product' })
  const extraFactor = 1 - extraBoss + extraBoss * extraBossFactor
  return { spacing: spawnSpacing * extraFactor, firstDelay: at('firstDelay'), spawnSpacing, extraBossFactor }
}

// The chance a boss spawn is the Mimic Chest, and the chance of an extra boss per wave (with its setting).
function bossChances(env: ReadEnv): { mimic: number; extra: number } {
  const terms = wavesView(env.ctx.models).waveComposition.terms
  const roll = env.tables.numbers.rollRange
  const chance = (id: string): number => {
    const method = termOf(terms, id, 'waveComposition').calls
    if (!method) throw new Error(`goals-waves.json ${id} calls no method`)
    return chanceShare(runMethod(method, env, 'int', { mode: 'sum' }), roll)
  }
  const extraTerm = termOf(terms, 'extraBoss', 'waveComposition')
  const setting = extraTerm.says?.find((say) => say.loads !== undefined)?.loads
  const extra = setting !== undefined && accountFlag(env.ctx.account, setting) ? chance('extraBoss') : 0
  return { mimic: chance('mimicChest'), extra }
}

/** The HP factor of a goals-waves.json hpMultipliers term. */
const hpFactor = (models: TeamModels, id: string): number => numberOf(termOf(wavesView(models).waveComposition.hpMultipliers, id, 'hpMultipliers'))

function waveEnemies(env: ReadEnv, hpLog10: number, chances: { mimic: number; extra: number }): WaveEnemy[] {
  const { models } = env.ctx
  const perK = Object.values(wavesView(models).waveComposition.perK)
  const perWave = (key: 'tier1' | 'tier2' | 'tier3' | 'boss'): number => perK.reduce((sum, entry) => sum + entry[key], 0) / perK.length
  const normal = walkSpeed(models, 'normal')
  const enemies: WaveEnemy[] = NORMAL_TIERS.map((tier) => ({
    id: tier, enemyClass: 'normal', golden: false, perWave: perWave(tier), hpLog10: hpLog10 + Math.log10(hpFactor(models, tier)), speed: normal,
  }))
  const { mimic, extra } = chances
  const bosses = perWave('boss') + extra
  const bossHp = hpLog10 + Math.log10(hpFactor(models, 'boss'))
  const bossSpeed = walkSpeed(models, 'boss')
  enemies.push({ id: 'boss', enemyClass: 'boss', golden: false, perWave: bosses * (1 - mimic), hpLog10: bossHp, speed: bossSpeed })
  if (mimic > 0) {
    enemies.push({ id: 'boss+golden', enemyClass: 'boss', golden: true, perWave: bosses * mimic, hpLog10: bossHp + Math.log10(hpFactor(models, 'golden')), speed: bossSpeed })
  }
  return enemies
}

// The gold, energy and exp bosses of goals.json info.bosses: HP factor and walk speed.
function timedBosses(models: TeamModels, hpLog10: number): WaveEnemy[] {
  const bosses = (models.goals as unknown as { info: { bosses: Record<string, BossInfoView> } }).info.bosses
  return Object.entries(bosses).map(([enemyClass, boss]) => ({
    id: enemyClass, enemyClass, golden: false, perWave: 0,
    hpLog10: hpLog10 + Math.log10(numberOf(termOf(boss.terms, 'hp', `info.bosses.${enemyClass}`))), speed: walkSpeed(models, enemyClass),
  }))
}

/** The shield percent of a wave: the band of upgrade-model.json formulas.shield the block start falls in. */
function shieldPercent(shield: ShieldFormula, blockStart: number): number {
  const band = shield.shieldPct.find(([limit]) => limit === null || blockStart < limit)
  if (!band) throw new Error('upgrade-model.json formulas.shield has no open band')
  return band[1]
}

/**
 * The shield pairs at the wave: none up to goals.json enemyShield (the wave must be above it); the
 * save's pair when it was read in the same 50-wave block; else every ordered (strong, weak) pair of
 * the hero classes with the same weight (goals.json shieldRotation, modelChoice shieldAtUnknownWave).
 */
export function shieldScenarios(ctx: EvalContext, tables: TableIndex, wave: number, current?: CurrentShield): ShieldScenario[] {
  const classes = [...new Set(ctx.gameData.heroes.map((hero) => hero.heroClassIndex))].sort((a, b) => a - b)
  const size = Math.max(...classes) + 1
  if (wave <= goalsValue(tables, 'enemyShield')) return [{ weight: 1, classFactorLog10: new Array(size).fill(0) }]
  const shield = (ctx.models.upgradeModel as unknown as { formulas: { shield: ShieldFormula } }).formulas.shield
  const block = (w: number): number => Math.floor(w / shield.blockSize)
  // ci::beu and ci::bev scale the amounts by account levels the model tables do not list: taken as 1.
  const amount = shieldPercent(shield, block(wave) * shield.blockSize)
  // cl::bmo: × (1 + 0.01f × weakness) for the strong class, × (1 − 0.01f × shield) for the weak one, in float32.
  const share = percent(tables, amount)
  const strongLog10 = Math.log10(add32(1, share))
  const weakLog10 = Math.log10(sub32(1, share))
  const pair = (strong: number, weak: number): number[] =>
    Array.from({ length: size }, (_, heroClass) => (heroClass === strong ? strongLog10 : heroClass === weak ? weakLog10 : 0))
  if (current && block(current.wave) === block(wave)) return [{ weight: 1, classFactorLog10: pair(current.strongClass, current.weakClass) }]
  const pairs = classes.flatMap((strong) => classes.filter((weak) => weak !== strong).map((weak) => pair(strong, weak)))
  return pairs.map((classFactorLog10) => ({ weight: 1 / pairs.length, classFactorLog10 }))
}

interface CachedWave {
  ctx: Pick<EvalContext, 'models' | 'gameData' | 'mapData'>
  model: WaveModel
}

// The wave model depends on the account, the map and the save's shield pair only, not on the team:
// it is built once per account object (an account is not changed after it is built).
const waveCache = new WeakMap<TeamAccount, Map<string, CachedWave>>()

/**
 * The wave model at the account's reference wave; `env` is any instance of the team (the terms read
 * no hero). The model is shared between the evaluations of one account: it is not to be changed.
 */
export function waveModel(env: ReadEnv): WaveModel {
  const { ctx } = env
  const shield = currentShieldOf(ctx)
  const key = `${ctx.mapIndex}|${shield ? `${shield.wave},${shield.strongClass},${shield.weakClass}` : ''}`
  let byKey = waveCache.get(ctx.account)
  if (!byKey) {
    byKey = new Map()
    waveCache.set(ctx.account, byKey)
  }
  const cached = byKey.get(key)
  if (cached && cached.ctx.models === ctx.models && cached.ctx.gameData === ctx.gameData && cached.ctx.mapData === ctx.mapData) return cached.model
  const model = buildWaveModel(env)
  byKey.set(key, { ctx: { models: ctx.models, gameData: ctx.gameData, mapData: ctx.mapData }, model })
  return model
}

function buildWaveModel(env: ReadEnv): WaveModel {
  const { ctx, tables } = env
  const wave = ctx.account.referenceWave
  const { baseHpLog10, flatHp } = baseHpOf(ctx, wave)
  const hpLog10 = baseHpLog10 + Math.log10(flatHp)
  const chances = bossChances(env)
  return {
    wave,
    baseHpLog10,
    ...spacingOf(env, wave, chances.extra),
    mimic: chances.mimic,
    extraBoss: chances.extra,
    enemies: waveEnemies(env, hpLog10, chances),
    timedBosses: timedBosses(ctx.models, hpLog10),
    scenarios: shieldScenarios(ctx, tables, wave, currentShieldOf(ctx)),
  }
}

/** The shield pair of the context, else the one of the account's saved run (TeamAccount.currentShield). */
export function currentShieldOf(ctx: EvalContext): CurrentShield | undefined {
  if (ctx.currentShield) return ctx.currentShield
  const saved = ctx.account.currentShield
  return saved ? { wave: ctx.account.currentWave, strongClass: saved.strong, weakClass: saved.weak } : undefined
}

/** The method a goals.json term names: the method of its constant (il.k), its call, or the method it is read in. */
export function termMethod(term: { il?: { k?: string; read?: string }; calls?: string }, what: string): string {
  if (term.il?.k) return ilMethod(term.il.k)
  if (term.calls) return term.calls
  if (term.il?.read) return ilMethod(term.il.read)
  throw new Error(`goals.json ${what} names no method`)
}

interface ProjectileTerm {
  term: string
  value?: number
  says?: Array<{ text?: string; value?: number }>
  /** windUp: the attack speed below which the wind-up takes this value instead (cl::bkv). */
  floor?: { value: number }
}

interface StepTerm {
  value: number
  atMost: number | null
}

/**
 * When the hit of a one-shot hero lands (goals-waves.json enemy.projectile and gameSpeedEffect) at the
 * evaluator's game speed.
 */
export interface ShotTiming {
  /** cl::bkv: windUp / (max(floor, attSpeed) × gameSpeed + add). */
  windUp: { numerator: number; floor: number; add: number }
  projectileSpeed: number
  /** gameSpeedWithTempEffects the yields assume. */
  gameSpeed: number
  /** The projectile delays are × gameSpeedEffect while it is below 1 (cl::bmp). */
  delayFactor: number
}

/**
 * The game speed the yields are evaluated at: 1. The account does not carry the run's game speed; the
 * wave simulation plays at 1 by default too.
 */
export const EVAL_GAME_SPEED = 1

const timingCache = new WeakMap<TeamModels, ShotTiming>()

/** The shot timing of the tables, read once per goals-waves.json object. */
export function shotTiming(models: TeamModels): ShotTiming {
  const known = timingCache.get(models)
  if (known) return known
  const { enemy } = models.goalsWaves as unknown as { enemy: { projectile: ProjectileTerm[]; gameSpeedEffect: { steps: StepTerm[] } } }
  const windUp = enemy.projectile.find((term) => term.term === 'windUp')
  const speed = enemy.projectile.find((term) => term.term === 'speed')?.value
  const floor = windUp?.floor?.value
  const add = windUp?.says?.find((say) => typeof say.value === 'number')?.value
  if (windUp?.value === undefined || floor === undefined || add === undefined || speed === undefined) {
    throw new Error('goals-waves.json enemy.projectile lacks the shot timing')
  }
  const step = enemy.gameSpeedEffect.steps.find((entry) => entry.atMost === null || EVAL_GAME_SPEED <= entry.atMost)
  if (!step) throw new Error('goals-waves.json gameSpeedEffect has no step for the game speed')
  const timing: ShotTiming = {
    windUp: { numerator: windUp.value, floor, add },
    projectileSpeed: speed,
    gameSpeed: EVAL_GAME_SPEED,
    delayFactor: Math.min(1, step.value),
  }
  timingCache.set(models, timing)
  return timing
}

/** Game seconds from an attack to its hit landing on an enemy `distance` away: the wind-up and the flight (cl::bkv, cl::bmp). */
export function flightSeconds(timing: ShotTiming, attackSpeed: number, distance: number): number {
  const { numerator, floor, add } = timing.windUp
  const windUp = numerator / (Math.max(floor, attackSpeed) * timing.gameSpeed + add)
  return (windUp + distance / timing.projectileSpeed) * timing.delayFactor
}

/** When a one-shot hero fires after an enemy enters its range, and when its hit lands, in game seconds. */
export interface ShotTimes {
  wait: number
  total: number
}

/**
 * The shot of a one-shot hero in the steady state of the overkill guard (goals-waves.json targeting
 * overkillGuard, a modelChoice of goals.json killRules.killShare): after a shot the hero keeps its spent
 * target, and its attack timer runs on until the hit lands. When the flight (the wind-up and distance /
 * projectile speed at the moment it fires) is shorter than the attack interval, the timer stops at the
 * flight when the target dies, so the hero fires interval − flight after the next enemy enters and the hit
 * lands one interval after the entry. Otherwise the timer fills while the target is spent, finds no
 * other enemy and starts again from 0: the hero fires a whole interval after the entry and the hit lands
 * one flight later. `distanceAt(wait)` is the distance from the hero to the enemy that many game seconds
 * after it entered (cl::bmp measures the flight at the fire).
 */
export function shotTimes(timing: ShotTiming, attackSpeed: number, distanceAt: (wait: number) => number): ShotTimes {
  const interval = 1 / attackSpeed
  const flightAt = (wait: number): number => flightSeconds(timing, attackSpeed, distanceAt(wait))
  let flight = flightAt(interval / 2)
  for (let i = 0; i < 4; i += 1) flight = flightAt(Math.max(0, interval - flight))
  if (flight < interval) return { wait: interval - flight, total: interval }
  return { wait: interval, total: interval + flightAt(interval) }
}
