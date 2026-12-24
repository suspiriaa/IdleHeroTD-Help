import { Component } from 'react'
import type { ReactNode } from 'react'
import { t } from '../i18n'
import type { Lang, MessageKey } from '../i18n'

interface ErrorBoundaryProps {
  lang: Lang
  /** A new value clears the error and shows the children again. */
  resetKey: number
  onReset: () => void
  /** The sentence shown in place of the failed screen. */
  messageKey?: MessageKey
  children: ReactNode
}

interface ErrorBoundaryState {
  failed: boolean
}

/**
 * Keeps a failure in one screen (missing map, synergy or icon in the data) from blanking the whole
 * page. React still reports the error itself to the console.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    const { lang, onReset, messageKey = 'error.title', children } = this.props
    if (!this.state.failed) return children
    return (
      <div className="panel crash" role="alert">
        <p className="crash__text">{t(lang, messageKey)}</p>
        <button type="button" className="crash__retry" onClick={onReset}>
          {t(lang, 'error.retry')}
        </button>
      </div>
    )
  }
}
