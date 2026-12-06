import type { UpdateStatus } from '../env'

/** Reminder strip shown under the toolbar when a new version exists. Nothing installs without a click. */
export function UpdateBanner(props: { status: UpdateStatus; onDismiss: () => void }): React.JSX.Element | null {
  const { status, onDismiss } = props
  switch (status.state) {
    case 'available':
      return (
        <div className="banner">
          <span>
            <strong>SciStage {status.version}</strong> is available.
          </span>
          <button className="primary" onClick={() => window.scistage.downloadUpdate()}>
            Download update
          </button>
          <button className="ghost" onClick={onDismiss}>
            Later
          </button>
        </div>
      )
    case 'downloading':
      return (
        <div className="banner">
          <span>Downloading SciStage {status.version}… {status.percent}%</span>
          <progress max={100} value={status.percent} />
        </div>
      )
    case 'ready':
      return (
        <div className="banner">
          <span>
            <strong>SciStage {status.version}</strong> is ready to install. Save your work first.
          </span>
          <button className="primary" onClick={() => window.scistage.installUpdate()}>
            Restart and install
          </button>
          <button className="ghost" onClick={onDismiss}>
            Later
          </button>
        </div>
      )
    case 'error':
      return (
        <div className="banner error">
          <span>Update: {status.message}</span>
          <button className="ghost" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )
    default:
      return null
  }
}
