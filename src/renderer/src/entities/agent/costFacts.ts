// Relative shared imports: this module is also loaded by plain Playwright specs, which do not resolve `@shared`.
import type { ConversationItem } from '../../../../shared/agents'
import { formatCost, formatCostExact, formatDuration, formatTokens, formatTokensExact } from '../../../../shared/usageFormat'
import type { TurnSummary } from './conversationRows'

// One short fact for a collapsed tool-call header or a turn footer. `detail` is its exact reading, for the
// tooltip and assistive technology.
export type CostFact = { text: string; detail: string; tone?: 'added' | 'removed' | 'danger' }

type ToolCall = Extract<ConversationItem, { kind: 'tool-call' }>

// What the call did, then its duration, then how large its output is and the images it returned. Only what
// Paseo reports appears.
export function toolCallFacts(call: Pick<ToolCall, 'toolKind' | 'facts' | 'size'> & Partial<Pick<ToolCall, 'images'>>): CostFact[] {
  const { facts, size } = call
  const result: CostFact[] = []
  if (facts.linesAdded !== undefined) {
    result.push({ text: `+${facts.linesAdded}`, detail: `${plural(facts.linesAdded, 'line')} added`, tone: 'added' })
  }
  if (facts.linesRemoved !== undefined) {
    result.push({ text: `−${facts.linesRemoved}`, detail: `${plural(facts.linesRemoved, 'line')} removed`, tone: 'removed' })
  }
  if (facts.offset !== undefined) result.push({ text: `offset ${facts.offset}`, detail: `Read from offset ${facts.offset}` })
  if (facts.limit !== undefined) result.push({ text: `limit ${facts.limit}`, detail: `Read limit ${facts.limit}` })
  if (facts.exitCode !== undefined) {
    result.push({
      text: `exit ${facts.exitCode}`,
      detail: `Exit code ${facts.exitCode}`,
      ...(facts.exitCode !== 0 ? { tone: 'danger' as const } : {})
    })
  }
  if (facts.httpStatus !== undefined) {
    const status = facts.httpStatusText ? `${facts.httpStatus} ${facts.httpStatusText}` : String(facts.httpStatus)
    result.push({ text: status, detail: `HTTP ${status}`, ...(facts.httpStatus >= 400 ? { tone: 'danger' as const } : {}) })
  }
  if (facts.files !== undefined) result.push({ text: plural(facts.files, 'file'), detail: `${plural(facts.files, 'file')} found` })
  if (facts.matches !== undefined) {
    result.push({ text: plural(facts.matches, 'match', 'matches'), detail: `${plural(facts.matches, 'match', 'matches')} found` })
  }
  if (facts.truncated) result.push({ text: 'truncated', detail: 'The results were truncated' })
  if (facts.actions !== undefined) {
    result.push({ text: plural(facts.actions, 'tool call'), detail: `The sub-agent made ${plural(facts.actions, 'tool call')}` })
  }
  if (facts.bytes !== undefined) result.push({ text: formatBytes(facts.bytes), detail: `${formatTokensExact(facts.bytes)} bytes fetched` })
  if (facts.durationMs !== undefined) {
    result.push({ text: formatDuration(facts.durationMs), detail: `Took ${formatDuration(facts.durationMs)}` })
  }
  if (size) {
    const what = call.toolKind === 'edit' ? 'diff' : 'output'
    // An edit's added and removed lines already say how large it is.
    if (call.toolKind !== 'edit') result.push({ text: plural(size.lines, 'line'), detail: `${plural(size.lines, 'line')} of ${what}` })
    result.push({
      text: `≈${formatTokens(size.approxTokens)} tok`,
      detail: `About ${formatTokensExact(size.approxTokens)} tokens of ${what} (characters ÷ 4)`
    })
  }
  const images = call.images?.length ?? 0
  if (images > 0) result.push({ text: plural(images, 'image'), detail: `${plural(images, 'image')} returned` })
  return result
}

// Paseo's usage for the turn and SPADE's timing of it, then what its tool calls returned.
export function turnFacts(turn: TurnSummary): CostFact[] {
  const usage = turn.record?.usage ?? null
  const result: CostFact[] = []
  const tokens = (value: number | undefined, label: string, detail: string): void => {
    if (value !== undefined) result.push({ text: `${formatTokens(value)} ${label}`, detail: `${formatTokensExact(value)} ${detail}` })
  }
  tokens(usage?.inputTokens, 'in', 'input tokens')
  tokens(usage?.cachedInputTokens, 'cached', 'cached input tokens')
  tokens(usage?.outputTokens, 'out', 'output tokens')
  if (usage?.totalCostUsd !== undefined) {
    result.push({ text: formatCost(usage.totalCostUsd), detail: `Cost ${formatCostExact(usage.totalCostUsd)}` })
  }
  const durationMs = turn.record?.durationMs ?? null
  if (durationMs !== null) result.push({ text: formatDuration(durationMs), detail: `Took ${formatDuration(durationMs)}` })
  const atLeast = turn.partial ? '+' : ''
  const earlier = turn.partial ? ', counting only the loaded messages' : ''
  result.push({
    text: `${formatTokensExact(turn.toolCalls)}${atLeast} ${turn.toolCalls === 1 ? 'tool call' : 'tool calls'}`,
    detail: `${plural(turn.toolCalls, 'tool call')}${earlier}`
  })
  if (turn.toolCalls > 0) {
    result.push({
      text: `≈${formatTokens(turn.toolOutputTokens)}${atLeast} tok tool output`,
      detail: `About ${formatTokensExact(turn.toolOutputTokens)} tokens of tool output (characters ÷ 4)${earlier}`
    })
  }
  return result
}

// 512 B, 14.2 kB, 3.1 MB.
export function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(1)} kB`
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatTokensExact(count)} ${count === 1 ? singular : pluralForm}`
}
