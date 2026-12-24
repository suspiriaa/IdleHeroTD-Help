import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { VersionCheck } from '../../lib/advisor'
import { versionMismatchText } from './warning-text'

/** A save from another game version than the data: its ban limits may differ, so the risky buys are left out. */
export function VersionBanner({ lang, version }: { lang: Lang; version: VersionCheck }) {
  if (version.matches) return null
  return (
    <section className="version-banner" role="alert">
      <p className="version-banner__text">
        <span aria-hidden="true">⚠</span> {versionMismatchText(version, lang)}
      </p>
      <p className="version-banner__note">{t(lang, 'version.hidden')}</p>
    </section>
  )
}
