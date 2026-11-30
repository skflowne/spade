import { useState } from 'react'
import type { Result } from '@shared/ipc'
import { choiceLabel, choicesFor, type Choice } from './settingChoices'

type AgentSelectProps = {
  // Accessible name, e.g. "Model", or "Mode of Worker" in an owner's list.
  label: string
  // What Paseo reports for the agent; null when it reports none.
  value: string | null
  // Paseo's choices; null when it lists none, and the value is shown as text.
  options: readonly Choice[] | null
  // Shown for a null value when there is no fallback.
  emptyLabel: string
  // What a null value means, e.g. the model's default thinking option; shown in its place.
  fallback?: string | null
  // Names the setting in a failure notice, e.g. "the model".
  subject: string
  // Why the setting cannot be changed right now; null when it can.
  blocked: string | null
  // Asks Paseo for the change. The select shows what Paseo then reports, never what was picked.
  change(id: string): Promise<Result>
  notify(message: string): void
}

// One setting of a running agent, changed through Paseo. Ids are opaque provider ids with Paseo's labels.
export function AgentSelect(props: AgentSelectProps): React.JSX.Element | null {
  const { label, options, blocked } = props
  const value = props.value ?? props.fallback ?? null
  const [pending, setPending] = useState<string | null>(null)
  if (options === null || options.length === 0) {
    return value === null ? null : (
      <span className="agent-select agent-select--text mono" aria-label={label} title={label}>
        {value}
      </span>
    )
  }
  const choices = choicesFor(value, options)

  const change = async (id: string): Promise<void> => {
    setPending(id)
    const result = await props
      .change(id)
      .catch((reason: unknown) => ({ ok: false as const, error: { code: 'failed', message: String(reason) } }))
    setPending(null)
    if (!result.ok) props.notify(`Could not change ${props.subject} to ${choiceLabel(id, choices)}: ${result.error.message}`)
  }

  return (
    <select
      className="cr-input agent-select"
      aria-label={label}
      title={blocked ?? (pending !== null ? `Changing ${props.subject}…` : value === null ? label : `${label}: ${choiceLabel(value, choices)}`)}
      value={pending ?? value ?? ''}
      disabled={blocked !== null || pending !== null}
      onChange={(event) => void change(event.target.value)}
    >
      {value === null ? (
        <option value="" disabled>
          {props.emptyLabel}
        </option>
      ) : null}
      {choices.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.label}
        </option>
      ))}
    </select>
  )
}
