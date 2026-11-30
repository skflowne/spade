import { AgentSelect } from './AgentSelect'
import { useProviderModes } from './providerModes'

type ModeSelectProps = {
  // The Paseo agent whose mode this is.
  agentId: string
  provider: string
  mode: string | null
  // Accessible name, e.g. "Mode" on the agent's own node, "Mode of Worker" in an owner's list.
  label: string
  // Why the mode cannot be changed right now; null when it can.
  blocked: string | null
  notify(message: string): void
}

// An agent's permission mode, changed on the running agent. With no list from Paseo, the mode is shown as text.
export function ModeSelect({ agentId, provider, mode, label, blocked, notify }: ModeSelectProps): React.JSX.Element | null {
  const modes = useProviderModes(provider)
  return (
    <AgentSelect
      label={label}
      value={mode}
      options={modes}
      emptyLabel="No mode"
      subject="the mode"
      blocked={blocked}
      change={(modeId) => window.spadeHost.agents.setMode(agentId, modeId)}
      notify={notify}
    />
  )
}
