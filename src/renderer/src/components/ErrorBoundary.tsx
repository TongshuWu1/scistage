import { Component, type ReactNode } from 'react'
import { stopAutosave } from '../session'
import { Button } from '../ui'

/**
 * If the page's own code fails, show a plain message instead of a blank window.
 * Autosave stops at that moment, so the file keeps the last good state; Reload reads it again.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    stopAutosave()
    return { failed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.error('SciStage stopped because of an error:', error)
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div className="crash" role="alert">
        <div className="crash-card">
          <h1>Something went wrong.</h1>
          <p>Your work up to a few seconds ago is saved.</p>
          <Button variant="primary" size={32} onClick={() => window.scistage.reload()}>
            Reload
          </Button>
        </div>
      </div>
    )
  }
}
