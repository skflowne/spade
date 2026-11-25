import type { AgentRuntime } from '@shared/agents'
import { AgentSelect } from './AgentSelect'
import { AgentUsageMeter } from './AgentUsageMeter'
import { thinkingChoices } from './settingChoices'
import { ModeSelect } from './ModeSelect'
import { useProviderInfo } from './providerModes'

type AgentSettingsProps = {
  provider: string
  // Shown as text when there is no managed agent to change.
  model: string | null
  // The Paseo-managed agent; null for a provider-native sub-agent, which Paseo gives no model or mode to
  // change, and until Paseo reported the agent.
  agent: AgentRuntime | null
  // Where the agent runs.
  cwd: string
  // Why the agent's settings cannot be changed right now; null when they can.
  blocked: string | null
  notify(message: string): void
}

// The compact row under the composer: provider · model · thinking (when the model has options) · mode,
// then the agent's usage. Each setting is changed on the running agent through Paseo and shown as Paseo
// then reports it.
export function AgentSettings({ provider, model, agent, cwd, blocked, notify }: AgentSettingsProps): React.JSX.Element {
  const info = useProviderInfo(provider)
  return (
    <div className="agent-settings" role="group" aria-label="Agent settings">
      <span className="agent-settings__provider" title={cwd}>
        {info?.label ?? provider}
      </span>
      {agent ? (
        <>
          <AgentSelect
            label="Model"
            value={agent.model}
            options={info && info.models.length > 0 ? info.models : null}
            emptyLabel="Default model"
            subject="the model"
            blocked={blocked}
            change={(modelId) => window.spadeHost.agents.setModel(agent.agentId, modelId)}
            notify={notify}
          />
          <AgentSelect
            label="Thinking"
            value={agent.thinkingOptionId}
            options={thinkingChoices(info, agent.model)}
            emptyLabel="Default thinking"
            subject="thinking"
            blocked={blocked}
            change={(thinkingOptionId) => window.spadeHost.agents.setThinking(agent.agentId, thinkingOptionId)}
            notify={notify}
          />
          <ModeSelect agentId={agent.agentId} provider={agent.provider} mode={agent.mode} label="Mode" blocked={blocked} notify={notify} />
          <AgentUsageMeter provider={agent.provider} usage={agent.usage} />
        </>
      ) : model ? (
        <span className="agent-select agent-select--text mono" aria-label="Model" title="Model">
          {model}
        </span>
      ) : null}
    </div>
  )
}
