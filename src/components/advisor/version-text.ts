// Text of the game version lines: the version the guide was built for, and the banner of a save of
// another version. Pure: no data files.
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import type { VersionCheck } from '../../lib/advisor/types'

/** The banner of a save from another game version than the data. */
export const versionMismatchText = (version: VersionCheck, lang: Lang): string =>
  t(lang, 'version.mismatch', { supported: version.supported, save: version.save })

/** The small line naming the game version the guide was built for. */
export const supportedVersionText = (label: string, lang: Lang): string => t(lang, 'version.supported', { version: label })
