import type { NodeStatus } from '../entities/types'

export function StatusBadge({ status }: { status: NodeStatus }): React.JSX.Element {
  return (
    <span className={`cr-badge cr-badge--${status.tone}`} title={status.description}>
      {status.running ? <RunningMark /> : null}
      {status.label}
    </span>
  )
}

// The one sign of work in progress, wherever something runs: a badge, a toggle, a project row.
export function RunningMark(): React.JSX.Element {
  return <span className="cr-running" aria-hidden="true" />
}
