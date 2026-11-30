// Relative shared imports: this module is also loaded by plain Playwright specs, which do not resolve `@shared`.
import type { AgentModelInfo, AgentProviderInfo, AgentThinkingOptionInfo } from '../../../../shared/agents'

// A running agent's model, thinking option, and mode as its selectors offer them. Ids are opaque provider
// ids; labels are Paseo's.

export type Choice = { id: string; label: string }

// The provider's label for an id, or the id itself when the provider does not list it.
export function choiceLabel(id: string, choices: readonly Choice[] | null): string {
  return choices?.find((choice) => choice.id === id)?.label ?? id
}

// Paseo's choices, plus the reported value when Paseo does not list it, so the selector never misstates it.
export function choicesFor(value: string | null, choices: readonly Choice[]): readonly Choice[] {
  return value !== null && !choices.some((choice) => choice.id === value) ? [...choices, { id: value, label: value }] : choices
}

// The model the agent runs: the one Paseo reports, or the provider's default when it reports none.
export function currentModel(provider: AgentProviderInfo | null, modelId: string | null): AgentModelInfo | null {
  if (!provider) return null
  if (modelId === null) return provider.models.find((model) => model.isDefault) ?? null
  return provider.models.find((model) => model.id === modelId) ?? null
}

// The thinking options of the agent's model; null when it offers none, or when the model is not listed.
export function thinkingChoices(provider: AgentProviderInfo | null, modelId: string | null): readonly AgentThinkingOptionInfo[] | null {
  const options = currentModel(provider, modelId)?.thinkingOptions
  return options && options.length > 0 ? options : null
}

// The thinking option the model uses when none is chosen; null when it offers none or names no default.
export function defaultThinking(provider: AgentProviderInfo | null, modelId: string | null): string | null {
  const model = currentModel(provider, modelId)
  return model?.defaultThinkingOptionId ?? model?.thinkingOptions?.find((option) => option.isDefault)?.id ?? null
}
