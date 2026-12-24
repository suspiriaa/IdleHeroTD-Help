import { t } from '../i18n'
import type { Lang } from '../i18n'
import { humanizeStyle } from './format'
import { HeroHead } from './HeroHead'
import type { ResultStripEntry } from './team/result-view'

interface TeamStripProps {
  lang: Lang
  entries: readonly ResultStripEntry[]
  focusIds: ReadonlySet<string> | null
  selectedKey: string | null
  onSelect: (stripKey: string) => void
}

const PORTRAIT_SIZE = 60
/** The range setting of a hero that keeps its full range: no badge. */
const FULL_RANGE = 1

// The picked hero stays visible even when it is outside the selected synergy.
function entryClass(heroId: string, focusIds: ReadonlySet<string> | null, isSelected: boolean) {
  if (!focusIds) return 'strip-hero'
  if (focusIds.has(heroId)) return 'strip-hero is-focus'
  return isSelected ? 'strip-hero' : 'strip-hero is-dim'
}

const rangePct = (rangeSlider: number): number => Math.round(rangeSlider * 100)

/** The settings the player sets in game: Skill Support and a shortened range, as small badges. */
function Settings({ lang, entry }: { lang: Lang; entry: ResultStripEntry }) {
  if (!entry.skillSupport && entry.rangeSlider >= FULL_RANGE) return null
  return (
    <span className="strip-hero__settings">
      {entry.skillSupport ? (
        <span className="setting-chip setting-chip--support" title={t(lang, 'strip.support')}>
          SS
        </span>
      ) : null}
      {entry.rangeSlider < FULL_RANGE ? (
        <span className="setting-chip" title={t(lang, 'strip.range', { pct: rangePct(entry.rangeSlider) })}>
          ⌖ {t(lang, 'strip.rangeShort', { pct: rangePct(entry.rangeSlider) })}
        </span>
      ) : null}
    </span>
  )
}

/** The team as portraits: copies with the same style and settings once, with their count, style and settings. */
export function TeamStrip({ lang, entries, focusIds, selectedKey, onSelect }: TeamStripProps) {
  return (
    <ul className="strip">
      {entries.map((entry) => (
        <li key={entry.key}>
          <button
            type="button"
            className={entryClass(entry.heroId, focusIds, entry.key === selectedKey)}
            aria-pressed={entry.key === selectedKey}
            onClick={() => onSelect(entry.key)}
          >
            <span className="strip-hero__portrait">
              <HeroHead head={entry.head} name={entry.name} size={PORTRAIT_SIZE} />
              {entry.count > 1 ? <span className="count-badge">×{entry.count}</span> : null}
            </span>
            {/* The portrait's alt already names the hero for screen readers. */}
            <span className="strip-hero__name" aria-hidden="true">
              {entry.name}
            </span>
            <span className="style-chip" lang="en">
              {humanizeStyle(entry.style)}
            </span>
            <Settings lang={lang} entry={entry} />
          </button>
        </li>
      ))}
    </ul>
  )
}
