import type { CSSProperties } from 'react'
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { LOG10_ZERO } from '../../lib/team-eval/log10'
import type { SimScore } from '../../lib/team-search/types'
import type { ShownResult } from '../useTeamSearch'
import { clearText, compareClearFlags, comparedSummary, farBelowPick, formatYieldLog10, leftOutLines, noComparedPresetKey, noiseBandLog10, pickWinner, savedPresetsState, spreadText, verdictText } from './team-text'

interface CompareCardProps {
  lang: Lang
  shown: ShownResult
}

type Side = 'preset' | 'ours'

/** The shorter bar never shrinks below this share, so it stays visible. */
const MIN_BAR_PCT = 3

interface RowProps {
  label: string
  score: { simYieldLog10: number; stage: SimScore }
  /** Bar length against the larger of the two, 0 to 100. */
  barPct: number
  kind: Side
  isWinner: boolean
  /** Whether this row's team passes the farm wave, shown only when the two rows differ on it. */
  clear: { clears: boolean; wave: number } | null
  lang: Lang
}

function CompareRow({ label, score, barPct, kind, isWinner, clear, lang }: RowProps) {
  const spread = spreadText(score.stage, lang)
  const bar = { '--bar': `${Math.max(MIN_BAR_PCT, barPct)}%` } as CSSProperties
  return (
    <li className={`compare-row compare-row--${kind}${isWinner ? ' is-winner' : ''}`}>
      <span className="compare-row__label">{label}</span>
      <span className="compare-row__bar" style={bar} aria-hidden="true" />
      <span className="compare-row__value">
        {formatYieldLog10(score.simYieldLog10, lang)}
        {spread ? <span className="compare-row__spread">{spread}</span> : null}
      </span>
      {clear ? (
        <span className={clear.clears ? 'compare-row__clear is-ok' : 'compare-row__clear is-bad'}>
          <span aria-hidden="true">{clear.clears ? '✓' : '✗'}</span> {clearText(clear.clears, clear.wave, lang)}
        </span>
      ) : null}
    </li>
  )
}

/**
 * The presets left out of the comparison, each with its fixed reason: it could not be read, or it uses a
 * targeting setting the calculation leaves out.
 */
function LeftOut({ lang, lines }: { lang: Lang; lines: ReadonlyArray<{ label: string; text: string }> }) {
  if (lines.length === 0) return null
  return (
    <div className="compare-out">
      <p className="compare-out__title">{t(lang, 'compare.leftOut')}</p>
      <ul className="compare-out__list">
        {lines.map((line) => (
          <li key={line.label}>
            <b>{line.label}</b>: {line.text}
          </li>
        ))}
      </ul>
    </div>
  )
}

// The bars keep the real ratio, about the same or not; the longer one is full.
const barOf = (diffLog10: number, side: Side, higher: Side): number => (side === higher ? 100 : 100 * 10 ** -diffLog10)

/**
 * "Your best preset vs our pick": the preset the search played in stage 2 against the search's best, on
 * the same seeds and at the same hero levels. When the preset scores higher, the card says so. A preset
 * that uses a targeting setting the calculation leaves out is never the one compared (its number is not
 * what it gives in the game): it is listed as left out, with its reason. When such presets were left out and
 * the preset the calculation could compute is far below the pick (farBelowPick), no ratio is headlined: the
 * player's farming team is likely among those left out.
 */
export function CompareCard({ lang, shown }: CompareCardProps) {
  const saved = shown.ask.presets
  const state = savedPresetsState(saved)
  const summary = comparedSummary(shown.result.compared, saved?.unreadable ?? [])
  const { best } = shown.result
  const preset = summary.best
  const winner = preset ? pickWinner(best.simYieldLog10, preset.simYieldLog10, noiseBandLog10(best, preset)) : 'equal'
  const diff = preset ? Math.abs(best.simYieldLog10 - preset.simYieldLog10) : 0
  const flags = preset ? compareClearFlags(best.yield.clears, preset.evaluation.yield.clears) : null
  const wave = shown.referenceWave
  const higher: Side = preset && preset.simYieldLog10 > best.simYieldLog10 ? 'preset' : 'ours'
  let body
  if (state === 'unread') body = <p className="compare-card__note">{t(lang, 'compare.presetsUnread')}</p>
  else if (state === 'none') body = <p className="compare-card__note">{t(lang, 'compare.noPresets')}</p>
  else if (!preset) body = <p className="compare-card__note">{t(lang, noComparedPresetKey(summary))}</p>
  else if (shown.result.noRecommendation && preset.simYieldLog10 <= LOG10_ZERO) body = <p className="compare-card__note">{t(lang, 'compare.noneReach')}</p>
  else if (farBelowPick(summary, { simYieldLog10: best.simYieldLog10, clears: best.yield.clears }, { simYieldLog10: preset.simYieldLog10, clears: preset.evaluation.yield.clears })) {
    body = <p className="compare-card__note">{t(lang, 'compare.farBelow')}</p>
  }
  else {
    body = (
      <>
        <ul className="compare-card__rows">
          <CompareRow lang={lang} kind="preset" label={preset.label} isWinner={winner === 'preset'} barPct={barOf(diff, 'preset', higher)}
            score={{ simYieldLog10: preset.simYieldLog10, stage: preset.stage2 ?? preset.stage1 }} clear={flags ? { clears: flags.preset, wave } : null} />
          <CompareRow lang={lang} kind="ours" label={t(lang, 'compare.ours')} isWinner={winner === 'ours'} barPct={barOf(diff, 'ours', higher)}
            score={{ simYieldLog10: best.simYieldLog10, stage: best.stage2 }} clear={flags ? { clears: flags.ours, wave } : null} />
        </ul>
        <p className={`compare-card__verdict is-${winner}`} role="note">
          {verdictText(winner, diff, shown.ask.goal, lang)}
        </p>
        <p className="compare-card__foot">
          {t(lang, 'compare.footing')} · {summary.readable === 1 ? t(lang, 'compare.bestOfOne') : t(lang, 'compare.bestOf', { count: summary.readable })}
        </p>
      </>
    )
  }
  return (
    <section className="compare-card" aria-labelledby="compare-title">
      <h2 className="compare-card__title" id="compare-title">
        {t(lang, 'compare.title')}
      </h2>
      {body}
      <LeftOut lang={lang} lines={leftOutLines(summary, lang)} />
    </section>
  )
}
