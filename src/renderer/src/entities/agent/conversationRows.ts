import type { AgentTurn, ConversationItem } from '../../../../shared/agents'

// One finished turn, summed over its loaded items.
export type TurnSummary = {
  turnId: string
  // Paseo's usage and SPADE's timing of the turn; null when it completed while SPADE was not watching.
  record: AgentTurn | null
  toolCalls: number
  // The tool calls' estimated output tokens.
  toolOutputTokens: number
  // The turn may have begun before the oldest loaded item, so its sums are lower bounds.
  partial: boolean
}

// The two conversation layers. Messages, errors, and notices are the conversation; tool calls, thinking, and
// task lists are the agent's work, a secondary layer shown as one group per uninterrupted run. Each finished
// turn ends with its footer.
export type ConversationRow =
  | { kind: 'item'; item: ConversationItem }
  // Keyed by its first item, so a run that grows at the end keeps its rendered group.
  | { kind: 'steps'; id: string; items: ConversationItem[] }
  | { kind: 'turn'; id: string; turn: TurnSummary }

export type TurnContext = {
  turns: Readonly<Record<string, AgentTurn>>
  // The agent is working, so its newest turn may not be finished.
  running: boolean
  // Items older than the first loaded one exist.
  hasOlder: boolean
}

const NO_TURNS: TurnContext = { turns: {}, running: false, hasOlder: false }

export function isStep(item: ConversationItem): boolean {
  return item.kind === 'tool-call' || item.kind === 'thinking' || item.kind === 'todo'
}

export function conversationRows(items: readonly ConversationItem[], context: TurnContext = NO_TURNS): ConversationRow[] {
  const ends = turnEnds(items, context)
  const rows: ConversationRow[] = []
  for (const [index, item] of items.entries()) {
    const last = rows.at(-1)
    if (!isStep(item)) rows.push({ kind: 'item', item })
    else if (last?.kind === 'steps') last.items.push(item)
    else rows.push({ kind: 'steps', id: item.id, items: [item] })
    const turn = ends.get(index)
    if (turn) rows.push({ kind: 'turn', id: `turn:${turn.turnId}`, turn })
  }
  return rows
}

// The footer of each finished turn, by the index of the turn's last item. A turn is finished when Paseo
// reported it completed, when a newer turn follows it, or when the agent is not working.
function turnEnds(items: readonly ConversationItem[], { turns, running, hasOlder }: TurnContext): Map<number, TurnSummary> {
  const byTurn = new Map<string, { first: number; last: number; toolCalls: number; toolOutputTokens: number }>()
  for (const [index, item] of items.entries()) {
    if (!item.turnId) continue
    const turn = byTurn.get(item.turnId) ?? { first: index, last: index, toolCalls: 0, toolOutputTokens: 0 }
    turn.last = index
    if (item.kind === 'tool-call') {
      turn.toolCalls += 1
      turn.toolOutputTokens += item.size?.approxTokens ?? 0
    }
    byTurn.set(item.turnId, turn)
  }
  const newest = [...items].reverse().find((item) => item.turnId)?.turnId
  const ends = new Map<number, TurnSummary>()
  for (const [turnId, turn] of byTurn) {
    const record = turns[turnId] ?? null
    if (record === null && turnId === newest && running) continue
    // An unrecorded turn that called no tool has nothing to report.
    if (record === null && turn.toolCalls === 0) continue
    ends.set(turn.last, {
      turnId,
      record,
      toolCalls: turn.toolCalls,
      toolOutputTokens: turn.toolOutputTokens,
      partial: hasOlder && turn.first === 0
    })
  }
  return ends
}
