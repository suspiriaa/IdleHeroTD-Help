// The player's presets on the same footing as the search's teams: each at the account's levels (the
// levels a preset stores are dropped, as every team of the space has the account's levels), by the closed
// form and by stage 1; the best of them by stage 1 also by stage 2, on the best team's stage-2 seeds, for
// the comparison the screen shows. A preset that is already a team of the space shares the search's
// cache, so the search scoring the same line-up gives the same numbers, and the time each of its runs
// took is kept with the search's run times, so the reserve never times a cached run. As in the re-rank, dps plays no
// stage (its scores are the closed form's) and stage 2 is not played when every stage-1 run of the best
// preset gave its closed-form value. A preset the context cannot read is marked, not evaluated. A preset
// that uses a targeting setting the model leaves out (extraSeedOtherTargeting) is evaluated by the closed
// form only and marked: the model cannot give its yield, so no stage is played for it and it is never the
// best preset the comparison shows.
import { evaluateTeam } from '../team-eval/evaluate'
import type { EvalMember } from '../team-eval/types'
import { cachedScore, formulaScore, matchesFormula, simScore } from './rerank'
import type { RerankInput } from './rerank'
import { extraLabel } from './seeds'
import { genomeKey, membersKey, membersOf, toGenome } from './space'
import type { ComparedEntry, SearchRequest, SimScore } from './types'
import type { PresetIssue } from './validate'
import type { RunTimes } from './reserve'

export interface PresetsInput extends Omit<RerankInput, 'top'> {
  req: SearchRequest
  /** The problem of each preset (presetProblems), null for a preset the context can read. */
  problems: Array<PresetIssue | null>
  /** The search's run times by team key, where a run played here into the shared cache is recorded. */
  times: RunTimes
}

export interface PresetsOutcome {
  compared: ComparedEntry[]
  stage1Ms: number
  stage2Ms: number
}

/** A preset member without its stored level: its hero, style, slot and, when given, its settings. */
const atAccountLevel = (member: EvalMember): EvalMember => ({
  heroId: member.heroId,
  style: member.style,
  slot: member.slot,
  ...(member.skillSupport === undefined ? {} : { skillSupport: member.skillSupport }),
  ...(member.rangeSlider === undefined ? {} : { rangeSlider: member.rangeSlider }),
})

/**
 * A stage of a preset: from the search's cache when the preset is a team of the space as it stands, the
 * time of a run played into that cache recorded with the search's run times.
 */
function scoreOf(members: EvalMember[], stage: 'stage1' | 'stage2', input: PresetsInput): SimScore {
  const genome = toGenome(members, input.space)
  if (membersKey(membersOf(genome, input.space)) !== membersKey(members)) return simScore(members, input.goal, input.ctx, input.plans[stage])
  const key = genomeKey(genome)
  if (input.cache[stage].has(key)) return cachedScore({ key, genome }, stage, input)
  const started = input.now()
  const score = cachedScore({ key, genome }, stage, input)
  input.times.set(key, { ...input.times.get(key), [stage === 'stage1' ? 'stage1Ms' : 'stage2Ms']: input.now() - started })
  return score
}

const spreadOf = (score: SimScore): number => score.rangeLog10[1] - score.rangeLog10[0]

interface PresetRun {
  at: number
  members: EvalMember[]
  evaluation: ReturnType<typeof evaluateTeam>
  stage1: SimScore
  otherTargeting: boolean
}

function readable(input: PresetsInput): PresetRun[] {
  return (input.req.extraSeeds ?? []).flatMap((preset, at) => {
    if (input.problems[at]) return []
    const members = preset.map(atAccountLevel)
    const evaluation = evaluateTeam(members, input.goal, input.ctx)
    const value = evaluation.yield.valueLog10
    const otherTargeting = input.req.extraSeedOtherTargeting?.[at] === true
    const played = input.goal !== 'dps' && !otherTargeting
    return [{ at, members, evaluation, stage1: played ? scoreOf(members, 'stage1', input) : formulaScore(value), otherTargeting }]
  })
}

/** The best preset's stage 2: not played for dps, nor when its stage-1 runs all gave its closed form. */
function stage2Of(run: PresetRun, input: PresetsInput): SimScore {
  const value = run.evaluation.yield.valueLog10
  if (input.goal === 'dps') return formulaScore(value)
  return matchesFormula(run.stage1, value) ? run.stage1 : scoreOf(run.members, 'stage2', input)
}

export function comparePresets(input: PresetsInput): PresetsOutcome {
  const started = input.now()
  const runs = readable(input)
  const middle = input.now()
  // The best preset by stage 1 among those the model covers; equal means keep the first.
  const best = runs.reduce<PresetRun | null>((top, run) => (!run.otherTargeting && (top === null || run.stage1.yieldLog10 > top.stage1.yieldLog10) ? run : top), null)
  const stage2 = best ? stage2Of(best, input) : null
  const byIndex = new Map(runs.map((run) => [run.at, run]))
  const compared = (input.req.extraSeeds ?? []).map((_, at): ComparedEntry => {
    const label = extraLabel(input.req, at)
    const problem = input.problems[at]
    if (problem) return { label, invalid: { reason: problem.reason, member: problem.member } }
    const run = byIndex.get(at) as PresetRun
    const deepest = run === best && stage2 ? stage2 : run.stage1
    return {
      label, evaluation: run.evaluation, stage1: run.stage1, ...(run === best && stage2 ? { stage2 } : {}),
      simYieldLog10: deepest.yieldLog10, simSpreadLog10: spreadOf(deepest), ...(run.otherTargeting ? { otherTargeting: true } : {}),
    }
  })
  return { compared, stage1Ms: middle - started, stage2Ms: input.now() - middle }
}
