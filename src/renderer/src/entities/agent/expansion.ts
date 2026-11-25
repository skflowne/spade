import type { ConversationItem } from '../../../../shared/agents'
import type { ConversationExpansionPreferences } from '../../../../shared/domain'

// Conversation expansion preferences (plan §7.1): one global default per pane type, and per-pane toggles
// that never change it.

export type PaneKind = keyof ConversationExpansionPreferences

// The preference that decides an item's initial expansion; null for items that are never collapsed.
export function paneKindOf(item: ConversationItem): PaneKind | null {
  if (item.kind === 'thinking') return 'thinking'
  if (item.kind !== 'tool-call') return null
  if (item.toolKind === 'read') return 'read'
  if (item.toolKind === 'edit' && item.diff !== null) return 'diff'
  return 'toolCall'
}
