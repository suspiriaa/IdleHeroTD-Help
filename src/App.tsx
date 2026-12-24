import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { mapData, upgradeData } from './app-data'
import { useSaveLoader } from './components/advisor/useSaveLoader'
import { assetUrl } from './components/assets'
import { ErrorBoundary } from './components/ErrorBoundary'
import { withLoadFallback } from './components/guide-loader'
import { GuideLoadFailed } from './components/GuideLoadFailed'
import { LangToggle } from './components/LangToggle'
import { SCREENS, guideViewFromHash, hashOf, screenFromHash } from './components/screen-hash'
import type { GuideView, Screen } from './components/screen-hash'
import { TeamBuilder } from './components/TeamBuilder'
import { detectLang, t } from './i18n'
import type { Lang, MessageKey } from './i18n'

// Plain pictures, not EffectIcon: the header sits outside the error boundaries, so it must never throw.
const BRAND_ICON = mapData.icons.synergy
const SCREEN_ICONS: Readonly<Record<Screen, string | undefined>> = {
  team: mapData.icons.synergy,
  upgrades: upgradeData.icons.tech,
}
const SCREEN_LABELS: Readonly<Record<Screen, MessageKey>> = { team: 'nav.team', upgrades: 'nav.upgrades' }
// The guide's code loads when the guide first opens; the page opens on the team screen. A chunk that
// cannot be fetched shows a reload prompt instead of an error that "Start over" could never clear.
type GuideProps = ComponentProps<typeof import('./components/advisor/AdvisorScreen').AdvisorScreen>
const AdvisorScreen = lazy(
  withLoadFallback<GuideProps>(
    () => import('./components/advisor/AdvisorScreen').then((module) => module.AdvisorScreen),
    GuideLoadFailed,
  ),
)

const SCREEN_TITLES: Readonly<Record<Screen, MessageKey>> = { team: 'title.team', upgrades: 'title.upgrades' }

function initialLang(): Lang {
  return detectLang(typeof navigator === 'undefined' ? '' : (navigator.language ?? ''))
}

interface HashRoute {
  screen: Screen
  guideView: GuideView
}

// A hash that names another screen keeps the guide view it had, so Back finds the guide as it was left.
function routeOf(hash: string, guideView: GuideView): HashRoute {
  const screen = screenFromHash(hash)
  return { screen, guideView: screen === 'upgrades' ? guideViewFromHash(hash) : guideView }
}

/** The screen and the guide view the URL hash names; follows links, back and forward. */
function useHashRoute(): HashRoute {
  const [route, setRoute] = useState<HashRoute>(() => routeOf(window.location.hash, 'simple'))
  useEffect(() => {
    const onHashChange = () => setRoute((current) => routeOf(window.location.hash, current.guideView))
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  return route
}

/**
 * Keeps the page title on the open screen and, after a switch (not on the first render), moves focus
 * to that screen's heading. Returns the ref setter for each screen's heading.
 */
function useScreenFocus(screen: Screen, lang: Lang): (entry: Screen) => (element: HTMLHeadingElement | null) => void {
  const headings = useRef<Partial<Record<Screen, HTMLHeadingElement | null>>>({})
  const focused = useRef(screen)

  useEffect(() => {
    document.title = t(lang, SCREEN_TITLES[screen])
  }, [lang, screen])

  useEffect(() => {
    if (focused.current === screen) return
    focused.current = screen
    headings.current[screen]?.focus()
  }, [screen])

  return (entry) => (element) => {
    headings.current[entry] = element
  }
}

function ScreenNav({ lang, screen }: { lang: Lang; screen: Screen }) {
  return (
    <nav className="screen-nav" aria-label={t(lang, 'nav.label')}>
      {SCREENS.map((entry) => {
        const icon = SCREEN_ICONS[entry]
        return (
          <a key={entry} className="screen-nav__link" href={hashOf(entry)} aria-current={entry === screen ? 'page' : undefined}>
            {icon ? <img className="screen-nav__icon" src={assetUrl(icon)} alt="" width={26} height={26} decoding="async" /> : null}
            {t(lang, SCREEN_LABELS[entry])}
          </a>
        )
      })}
    </nav>
  )
}

interface ScreenPaneProps {
  lang: Lang
  entry: Screen
  active: Screen
  headingRef: (element: HTMLHeadingElement | null) => void
  children: ReactNode
}

/** One screen: hidden while another is open, with a heading that takes focus after a switch. */
function ScreenPane({ lang, entry, active, headingRef, children }: ScreenPaneProps) {
  return (
    <div className="screen" hidden={entry !== active}>
      <h2 className="sr-only" tabIndex={-1} ref={headingRef}>
        {t(lang, SCREEN_LABELS[entry])}
      </h2>
      {children}
    </div>
  )
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang)
  const { screen, guideView } = useHashRoute()
  const headingRef = useScreenFocus(screen, lang)
  // A screen stays mounted once opened, so a loaded save survives a visit to the other screen.
  const [opened, setOpened] = useState<ReadonlySet<Screen>>(() => new Set([screen]))
  // Bumped by "start over" after a failure; remounts that screen with its first state.
  const [teamAttempt, setTeamAttempt] = useState(0)
  const [guideAttempt, setGuideAttempt] = useState(0)
  // One loaded save for both screens: the guide reads its account, the team builder its team part.
  const saveLoader = useSaveLoader()
  const save = saveLoader.state

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  useEffect(() => {
    if (!opened.has(screen)) setOpened(new Set([...opened, screen]))
  }, [opened, screen])

  const isShown = (entry: Screen) => entry === screen || opened.has(entry)

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="brand">
          {BRAND_ICON && (
            <img className="brand__icon" src={assetUrl(BRAND_ICON)} alt="" width={44} height={44} decoding="async" />
          )}
          <span className="brand__text">
            <span className="brand__name">Idle Hero TD</span>
            <span className="brand__sub">{t(lang, screen === 'upgrades' ? 'app.subtitleUpgrades' : 'app.subtitle')}</span>
          </span>
        </h1>
        <LangToggle lang={lang} onChange={setLang} />
      </header>
      <ScreenNav lang={lang} screen={screen} />
      {isShown('team') ? (
        <ScreenPane lang={lang} entry="team" active={screen} headingRef={headingRef('team')}>
          <ErrorBoundary lang={lang} resetKey={teamAttempt} onReset={() => setTeamAttempt((count) => count + 1)}>
            <TeamBuilder
              key={teamAttempt}
              lang={lang}
              teamSave={save.kind === 'ready' ? save.team : null}
              saveState={save}
              saveVersion={save.kind === 'ready' ? save.version : null}
              active={screen === 'team'}
            />
          </ErrorBoundary>
        </ScreenPane>
      ) : null}
      {isShown('upgrades') ? (
        <ScreenPane lang={lang} entry="upgrades" active={screen} headingRef={headingRef('upgrades')}>
          <ErrorBoundary
            lang={lang}
            resetKey={guideAttempt}
            onReset={() => {
              // A fresh guide starts without a save, as it did before the save was shared.
              saveLoader.clear()
              setGuideAttempt((count) => count + 1)
            }}
            messageKey="error.guide"
          >
            <Suspense fallback={<p className="screen-loading">{t(lang, 'app.loading')}</p>}>
              <AdvisorScreen key={guideAttempt} lang={lang} guideView={guideView} loader={saveLoader} />
            </Suspense>
          </ErrorBoundary>
        </ScreenPane>
      ) : null}
    </div>
  )
}
