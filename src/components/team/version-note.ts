// The team screen's line on a save of another game version than the data the team engine reads. The
// versions are compared with the upgrade guide's own check (versionCheck); the guide's measures on a
// mismatch (leaving out ban-capped upgrades and the gems list) stay the guide's. Pure: the texts come from
// i18n.ts.
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { versionCheck } from '../../lib/advisor/version'

/**
 * The line to show while the search runs with the save's account and the save is of another version
 * than the data; null without a save, with the save's account switched off, when the versions match, or
 * when the game data names no version. The note only informs, so a data file without a label leaves it out
 * rather than stopping the screen; the guide, whose ban safety rests on the label, refuses such data.
 * @param saveVersion the save's version as readVersion writes it ("17.04"), null without a save
 * @param dataVersion the game data's version label (game-data.json source.label, "v17.02")
 */
export function saveVersionNote(saveVersion: string | null, withSave: boolean, dataVersion: string | null | undefined, lang: Lang): string | null {
  if (!withSave || saveVersion === null || typeof dataVersion !== 'string') return null
  const check = versionCheck(saveVersion, dataVersion)
  return check.matches ? null : t(lang, 'account.versionNote', { data: check.supported, save: check.save })
}
