import { t } from '../i18n'
import type { Lang } from '../i18n'

interface GuideLoadFailedProps {
  lang: Lang
}

/** Shown when the guide's code could not be fetched: only a reload gets the current files. */
export function GuideLoadFailed({ lang }: GuideLoadFailedProps) {
  return (
    <div className="panel crash" role="alert">
      <p className="crash__text">{t(lang, 'error.guideLoad')}</p>
      <button type="button" className="crash__retry" onClick={() => window.location.reload()}>
        {t(lang, 'error.reload')}
      </button>
    </div>
  )
}
