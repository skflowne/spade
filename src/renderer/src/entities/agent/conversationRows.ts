import type { ConversationItem } from '../../../../shared/agents'

// The two conversation layers. Messages, errors, and notices are the conversation; tool calls, thinking, and
// task lists are the agent's work, a secondary layer shown as one group per uninterrupted run.
export type ConversationRow =
  | { kind: 'item'; item: ConversationItem }
  // Keyed by its first item, so a run that grows at the end keeps its rendered group.
  | { kind: 'steps'; id: string; items: ConversationItem[] }

export function isStep(item: ConversationItem): boolean {
  return item.kind === 'tool-call' || item.kind === 'thinking' || item.kind === 'todo'
}

export function conversationRows(items: readonly ConversationItem[]): ConversationRow[] {
  const rows: ConversationRow[] = []
  for (const item of items) {
    const last = rows.at(-1)
    if (!isStep(item)) rows.push({ kind: 'item', item })
    else if (last?.kind === 'steps') last.items.push(item)
    else rows.push({ kind: 'steps', id: item.id, items: [item] })
  }
  return rows
}
