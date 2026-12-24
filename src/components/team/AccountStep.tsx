import { t } from '../../i18n'
import type { Lang } from '../../i18n'
import { guideHashOf } from '../screen-hash'
import { StepTitle } from '../StepTitle'
import { accountNote } from './account-state'
import type { TeamSaveStatus } from './account-state'

interface AccountStepProps {
  lang: Lang
  step: number
  /** The state of the save shared with the upgrade guide (account-state.ts). */
  saveStatus: TeamSaveStatus
  /** The team part of the loaded save could be read. */
  teamReadable: boolean
  useSave: boolean
  onUseSave: (useSave: boolean) => void
  /** The line on a save of another game version than the data; null for none. */
  versionNote: string | null
}

/**
 * Which account the search runs with: "with my account" (the save's heroes, ranks and levels, only the
 * heroes the player owns) once a save is loaded, else a new account at the rank below. Without a save the
 * step points to the guide; a save the guide turned away (too old, unreadable) gets the guide's verdict. Under
 * the switch, a save of another game version than the data gets a line saying the results may be off.
 */
export function AccountStep({ lang, step, saveStatus, teamReadable, useSave, onUseSave, versionNote }: AccountStepProps) {
  const note = accountNote(saveStatus, teamReadable, lang)
  let body
  if (note.kind === 'loadHint') {
    body = (
      <p className="account-box__note">
        {t(lang, 'account.loadHint')}{' '}
        <a className="account-box__link" href={guideHashOf('simple')}>
          {t(lang, 'account.loadLink')}
        </a>
      </p>
    )
  } else if (note.kind === 'old') {
    body = (
      <p className="account-box__note account-box__note--warn">
        <strong>{note.title}</strong>
        <br />
        {note.detail}
      </p>
    )
  } else if (note.kind !== 'switch') {
    body = <p className="account-box__note account-box__note--warn">{note.text}</p>
  } else {
    body = (
      <button type="button" role="switch" aria-checked={useSave} className="switch" onClick={() => onUseSave(!useSave)}>
        <span className="switch__track" aria-hidden="true">
          <span className="switch__thumb" />
        </span>
        <span className="switch__text">
          <span className="switch__label">{t(lang, 'account.useSave')}</span>
          <span className="switch__hint">{t(lang, 'account.useSaveHint')}</span>
        </span>
      </button>
    )
  }
  return (
    <section className="step" aria-labelledby="step-account">
      <StepTitle id="step-account" number={step} text={t(lang, 'account.title')} />
      <div className="account-box">
        {body}
        {versionNote ? <p className="account-box__note account-box__version">{versionNote}</p> : null}
      </div>
    </section>
  )
}
