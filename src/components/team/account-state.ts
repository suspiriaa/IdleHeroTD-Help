// The team screen's account step for the state of the save the two screens share (useSaveLoader). The load hint
// sends the player to the upgrade guide, so it shows only while no save is there; a save the guide turned away
// (older than the first current version, or unreadable) gets the guide's own verdict here too, and a loaded save
// the switch, or the unreadable-team line when its team part could not be read. Pure: the texts come from i18n.ts.
import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { FIRST_CURRENT_VERSION } from '../../lib/save/account'
import type { LoadState } from '../advisor/useSaveLoader'

/** Where the shared save stands for the team screen. */
export type TeamSaveStatus =
  | { kind: 'none' }
  | { kind: 'old'; version: string }
  | { kind: 'error' }
  | { kind: 'ready' }

/** What the account step shows under its title. */
export type AccountNote =
  | { kind: 'loadHint' }
  | { kind: 'old'; title: string; detail: string }
  | { kind: 'error'; text: string }
  | { kind: 'unreadable'; text: string }
  | { kind: 'switch' }

/** The team screen's view of the loader's state: a save being read counts as none yet. */
export function teamSaveStatus(state: LoadState): TeamSaveStatus {
  switch (state.kind) {
    case 'old': return { kind: 'old', version: state.version }
    case 'error': return { kind: 'error' }
    case 'ready': return { kind: 'ready' }
    default: return { kind: 'none' }
  }
}

/** The account step's note: the load hint only without a save; `teamReadable` says the save's team part was read. */
export function accountNote(status: TeamSaveStatus, teamReadable: boolean, lang: Lang): AccountNote {
  switch (status.kind) {
    case 'none': return { kind: 'loadHint' }
    case 'old': return { kind: 'old', title: t(lang, 'import.old'), detail: t(lang, 'import.oldDetail', { version: status.version, min: FIRST_CURRENT_VERSION }) }
    case 'error': return { kind: 'error', text: t(lang, 'account.saveError') }
    case 'ready': return teamReadable ? { kind: 'switch' } : { kind: 'unreadable', text: t(lang, 'account.unreadable') }
  }
}
