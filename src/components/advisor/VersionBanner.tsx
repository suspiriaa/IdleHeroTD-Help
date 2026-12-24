import type { Lang } from '../../i18n'
import type { VersionCheck } from '../../lib/advisor'
import { versionMismatchText } from './version-text'

/** A save from another game version than the data: the numbers may be off where the game changed. */
export function VersionBanner({ lang, version }: { lang: Lang; version: VersionCheck }) {
  if (version.matches) return null
  return (
    <section className="version-banner" role="alert">
      <p className="version-banner__text">
        <span aria-hidden="true">⚠</span> {versionMismatchText(version, lang)}
      </p>
    </section>
  )
}
