import { CircleAlert, Download } from 'lucide-react'
import type { UpdateStatus } from '../env'
import { Banner, Button, Icon } from '../ui'

/** Reminder strip shown under the toolbar when a new version exists. Nothing installs without a click. */
export function UpdateBanner(props: { status: UpdateStatus; onDismiss: () => void }): React.JSX.Element | null {
  const { status, onDismiss } = props
  switch (status.state) {
    case 'available':
      return (
        <Banner
          icon={<Icon of={Download} />}
          actions={
            <>
              <Button onClick={onDismiss}>Later</Button>
              <Button variant="primary" onClick={() => window.scistage.downloadUpdate()}>
                Download update
              </Button>
            </>
          }
        >
          <strong>SciStage {status.version}</strong> is available.
        </Banner>
      )
    case 'downloading':
      return (
        <Banner icon={<Icon of={Download} />} actions={<progress max={100} value={status.percent} />}>
          Downloading SciStage {status.version}… {status.percent}%
        </Banner>
      )
    case 'ready':
      return (
        <Banner
          icon={<Icon of={Download} />}
          actions={
            <>
              <Button onClick={onDismiss}>Later</Button>
              <Button variant="primary" onClick={() => window.scistage.installUpdate()}>
                Restart and install
              </Button>
            </>
          }
        >
          <strong>SciStage {status.version}</strong> is ready to install. Save your work first.
        </Banner>
      )
    case 'error':
      return (
        <Banner tone="danger" icon={<Icon of={CircleAlert} />} actions={<Button onClick={onDismiss}>Dismiss</Button>}>
          Update: {status.message}
        </Banner>
      )
    default:
      return null
  }
}
