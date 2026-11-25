// Relative shared imports: this module is also loaded by plain Playwright specs, which do not resolve `@shared`.
import type { AgentUsage } from '../../../../shared/agents'
import { formatCostExact, formatShare, formatTokensExact } from '../../../../shared/usageFormat'

// Paseo reports no auto-compact threshold. Each entry derives a provider's default one from the context
// window Paseo reports for it, and is here only because the provider documents that default and Paseo's
// used and window counts are the ones the provider compares; docs/foundation.html lists the sources.
// A threshold the user configured differently is not visible to SPADE. Every other provider (Claude
// Code: the model's whole window or "about 967K", and overridable per model in the user's settings;
// OpenCode: changed between releases; Copilot: "approximately 80%"; Cursor, Antigravity: undocumented)
// shows no inner ring.
const AUTO_COMPACT_THRESHOLDS: Readonly<Record<string, (windowTokens: number) => number>> = {
  // Codex compacts at 90% of the model's context window (codex-rs/protocol/src/openai_models.rs,
  // `auto_compact_token_limit`), and reports as the window its usable 95% of it (`usable_context_window`).
  codex: (windowTokens) => (windowTokens * 90) / 95,
  // Pi compacts when the context exceeds the window minus `reserveTokens`, 16384 by default
  // (packages/coding-agent/docs/compaction.md).
  pi: (windowTokens) => windowTokens - 16_384
}

export function autoCompactThreshold(provider: string, windowTokens: number): number | null {
  const threshold = AUTO_COMPACT_THRESHOLDS[provider]?.(windowTokens)
  return threshold !== undefined && threshold > 0 ? Math.round(threshold) : null
}

export type ContextUsage = {
  // Null when Paseo reports none.
  usedTokens: number | null
  windowTokens: number | null
  // Used / window, the outer ring; null unless both are known.
  windowShare: number | null
  compactTokens: number | null
  // Used / auto-compact threshold, the inner ring; null unless both are known.
  compactShare: number | null
}

export function contextUsage(provider: string, usage: AgentUsage | null): ContextUsage {
  const usedTokens = usage?.contextWindowUsedTokens ?? null
  const windowTokens = usage?.contextWindowMaxTokens && usage.contextWindowMaxTokens > 0 ? usage.contextWindowMaxTokens : null
  const compactTokens = windowTokens === null ? null : autoCompactThreshold(provider, windowTokens)
  return {
    usedTokens,
    windowTokens,
    windowShare: usedTokens !== null && windowTokens !== null ? usedTokens / windowTokens : null,
    compactTokens,
    compactShare: usedTokens !== null && compactTokens !== null ? usedTokens / compactTokens : null
  }
}

// How close a ring is to full: Paseo's own meter warns from 70% and turns critical above 90%.
export type RingTone = 'normal' | 'warning' | 'danger'

export function ringTone(share: number): RingTone {
  if (share > 0.9) return 'danger'
  if (share >= 0.7) return 'warning'
  return 'normal'
}

const NOT_REPORTED = 'not reported'

// Every usage field with its exact value, one line each, for the hover details.
export function usageDetails(provider: string, usage: AgentUsage | null): string[] {
  const context = contextUsage(provider, usage)
  const tokens = (value: number | undefined): string => (value === undefined ? NOT_REPORTED : formatTokensExact(value))
  return [
    `Context used: ${context.usedTokens === null ? NOT_REPORTED : `${formatTokensExact(context.usedTokens)} tokens`}`,
    `Context window: ${context.windowTokens === null ? NOT_REPORTED : `${formatTokensExact(context.windowTokens)} tokens`}${
      context.windowShare === null ? '' : ` (${formatShare(context.windowShare)} used)`
    }`,
    context.compactTokens === null
      ? 'Auto-compact threshold: unknown for this provider'
      : `Auto-compact threshold: ${formatTokensExact(context.compactTokens)} tokens by default${
          context.compactShare === null ? '' : ` (${formatShare(context.compactShare)} reached)`
        }`,
    `Input tokens: ${tokens(usage?.inputTokens)}`,
    `Cached input tokens: ${tokens(usage?.cachedInputTokens)}`,
    `Output tokens: ${tokens(usage?.outputTokens)}`,
    `Cost: ${usage?.totalCostUsd === undefined ? NOT_REPORTED : formatCostExact(usage.totalCostUsd)}`
  ]
}
