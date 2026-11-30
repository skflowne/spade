import type { AgentRuntime } from '@shared/agents'
import { AgentSelect } from './AgentSelect'
import { AgentUsageMeter } from './AgentUsageMeter'
import { settingsFor, withModel, type DraftSettings } from './draftSettings'
import { choicesFor, defaultThinking, thinkingChoices, type Choice } from './settingChoices'
import { ModeSelect } from './ModeSelect'
import { useProviderInfo, useProviders } from './providerModes'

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

// The settings in the composer's toolbar: provider · model · thinking (when the model has options) · mode, then
// the agent's usage. Each setting is changed on the running agent through Paseo and shown as Paseo then reports it.
// A setting Paseo reports no value for shows the provider's default.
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
            fallback={info?.models.find((candidate) => candidate.isDefault)?.id ?? null}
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
            fallback={defaultThinking(info, agent.model)}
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

type DraftAgentSettingsProps = {
  settings: DraftSettings
  // Where the agent will run.
  cwd: string
  change(settings: DraftSettings): void
}

// A draft's settings, chosen freely until its first message starts the agent with them.
export function DraftAgentSettings({ settings, cwd, change }: DraftAgentSettingsProps): React.JSX.Element {
  const catalog = useProviders()
  const info = useProviderInfo(settings.provider)
  const available = catalog.providers.filter((provider) => provider.available || provider.id === settings.provider)
  const providers: readonly Choice[] =
    available.length > 0 ? available : [{ id: settings.provider, label: info?.label ?? settings.provider }]
  const models = info?.models ?? []
  const thinking = thinkingChoices(info, settings.model)
  const modes = info?.modes ?? []
  return (
    <div className="agent-settings" role="group" aria-label="Agent settings" title={`Runs in ${cwd}`}>
      <DraftSelect
        label="Provider"
        value={settings.provider}
        options={providers}
        onChange={(id) => {
          const next = catalog.providers.find((provider) => provider.id === id)
          if (next) change(settingsFor(next, null))
        }}
      />
      {models.length > 0 ? (
        <DraftSelect
          label="Model"
          value={settings.model ?? models.find((model) => model.isDefault)?.id ?? null}
          options={models}
          onChange={(model) => change(withModel(info, settings, model))}
        />
      ) : null}
      {thinking ? (
        <DraftSelect
          label="Thinking"
          value={settings.thinking ?? defaultThinking(info, settings.model)}
          options={thinking}
          onChange={(id) => change({ ...settings, thinking: id })}
        />
      ) : null}
      {modes.length > 0 ? (
        <DraftSelect
          label="Mode"
          value={settings.mode ?? info?.defaultModeId ?? null}
          options={modes}
          onChange={(mode) => change({ ...settings, mode })}
        />
      ) : null}
    </div>
  )
}

function DraftSelect(props: { label: string; value: string | null; options: readonly Choice[]; onChange(id: string): void }): React.JSX.Element {
  const choices = choicesFor(props.value, props.options)
  return (
    <select
      className="cr-input agent-select"
      aria-label={props.label}
      title={props.label}
      value={props.value ?? ''}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {props.value === null ? (
        <option value="" disabled>
          Default
        </option>
      ) : null}
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.label}
        </option>
      ))}
    </select>
  )
}
