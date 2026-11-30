// Relative shared imports: this module is also loaded by plain Playwright specs, which do not resolve `@shared`.
import type { AgentProviderInfo } from '../../../../shared/agents'
import { AGENT_ENTITY, type AgentConfig } from '../../../../shared/builtinEntities'
import type { NodeSeed } from '../../../../shared/commands'
import type { AgentDefaults } from '../../../../shared/domain'

// What a draft agent starts with: provider, model, mode, and thinking, all provider ids.
export type DraftSettings = Pick<AgentConfig, 'provider' | 'model' | 'mode' | 'thinking'>

// The saved defaults when they name an available provider, else the first available provider's own defaults.
export function initialDraftSettings(providers: readonly AgentProviderInfo[], defaults: AgentDefaults | null): DraftSettings | null {
  const saved = defaults ? providers.find((provider) => provider.available && provider.id === defaults.provider) : undefined
  const provider = saved ?? providers.find((candidate) => candidate.available)
  if (!provider) return null
  return settingsFor(provider, saved ? defaults : null)
}

// The provider's settings, keeping each saved default the provider (or its model) still offers.
export function settingsFor(provider: AgentProviderInfo, defaults: AgentDefaults | null): DraftSettings {
  const model =
    (defaults && provider.models.some((candidate) => candidate.id === defaults.model) ? defaults.model : null) ??
    provider.models.find((candidate) => candidate.isDefault)?.id ??
    provider.models[0]?.id ??
    null
  const mode =
    (defaults?.mode && provider.modes.some((candidate) => candidate.id === defaults.mode) ? defaults.mode : null) ??
    provider.defaultModeId ??
    provider.modes[0]?.id ??
    null
  return { provider: provider.id, model, mode, thinking: thinkingFor(provider, model, defaults?.thinking ?? null) }
}

// The settings once the model changes: a thinking option the new model does not offer falls back to its default.
export function withModel(provider: AgentProviderInfo | null, settings: DraftSettings, model: string): DraftSettings {
  return { ...settings, model, thinking: provider ? thinkingFor(provider, model, settings.thinking) : null }
}

function thinkingFor(provider: AgentProviderInfo, modelId: string | null, wanted: string | null): string | null {
  const options = provider.models.find((model) => model.id === modelId)?.thinkingOptions ?? []
  return wanted !== null && options.some((option) => option.id === wanted) ? wanted : null
}

// A new draft agent node: the saved defaults when Paseo cannot list its providers, else what it offers.
export function draftAgentSeed(
  providers: { ok: true; providers: readonly AgentProviderInfo[] } | { ok: false; message: string },
  defaults: AgentDefaults | null
): NodeSeed {
  const settings = providers.ok
    ? initialDraftSettings(providers.providers, defaults)
    : defaults && { provider: defaults.provider, model: defaults.model || null, mode: defaults.mode, thinking: defaults.thinking ?? null }
  if (!settings) {
    throw new Error(
      providers.ok ? 'No agent provider is available in Paseo.' : `Paseo is not reachable, so no agent can be set up: ${providers.message}`
    )
  }
  const config: AgentConfig = { ...settings, prompt: null }
  return { entityType: AGENT_ENTITY, config }
}
