// Normalized agent state shared by the main process, the renderer, and the agent CLI.
// Paseo is authoritative; nothing here is persisted except what a canvas node caches.

export type PaseoConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'disabled'

export type PaseoConnection = {
  state: PaseoConnectionState
  url: string
  error: string | null
}

export type AgentModeInfo = { id: string; label: string; description?: string }
export type AgentThinkingOptionInfo = { id: string; label: string; isDefault?: boolean }
export type AgentModelInfo = {
  id: string
  label: string
  isDefault?: boolean
  // The reasoning levels this model offers; absent when it offers none.
  thinkingOptions?: AgentThinkingOptionInfo[]
  defaultThinkingOptionId?: string
}

// Paseo's provider discovery state; `loading` until the daemon has probed the provider for a cwd.
export type AgentProviderStatus = 'ready' | 'loading' | 'error' | 'unavailable'

export type AgentProviderInfo = {
  id: string
  label: string
  // True only when the provider is enabled and `ready`.
  available: boolean
  status: AgentProviderStatus
  error: string | null
  models: AgentModelInfo[]
  modes: AgentModeInfo[]
  defaultModeId: string | null
}

// Paseo's lifecycle status is passed through as a string; `activity` is SPADE's coarse reading of it.
export type AgentActivity = 'starting' | 'running' | 'idle' | 'attention' | 'error' | 'closed' | 'unknown'

export type AgentPermissionRequest = {
  id: string
  kind: string
  name: string
  title: string | null
  description: string | null
  // Bounded (AGENT_PERMISSION_DETAIL_LIMIT), display-only rendering of what is being approved.
  detail: string | null
}

export const AGENT_PERMISSION_DETAIL_LIMIT = 4_000

export type PermissionBehavior = 'allow' | 'deny'

// A provider-native sub-agent: listed inside its parent agent node, not placed on the canvas by default.
export type ProviderSubagentInfo = {
  id: string
  parentSubagentId: string | null
  // The sub-agent's type or name as the provider reports it.
  title: string | null
  // The task the parent delegated.
  description: string | null
  status: string
  updatedAt: string
}

// A Paseo agent whose Paseo parent is another agent (SPADE-38). It is listed on its owner's node and is
// "collapsed" until the user expands it into a node of its own. Ownership is direct only.
export type ChildAgentInfo = {
  agentId: string
  title: string | null
  provider: string
  model: string | null
  mode: string | null
  status: string
  activity: AgentActivity
  resourceState: AgentResourceState
  pendingPermissions: AgentPermissionRequest[]
  lastError: string | null
  updatedAt: string
  // The child's own node on this canvas when expanded; null while collapsed.
  nodeId: string | null
  // A collapsed child's own children, so anything waiting on the user surfaces on the nearest expanded
  // owner. Always empty when the child is expanded: its node lists them.
  children: ChildAgentInfo[]
}

// Paseo's `AgentUsage`, as the agent last reported it. Providers report different subsets, so every
// field may be absent. Paseo replaces it on `usage_updated` and merges a turn's usage into it on
// `turn_completed`.
export type AgentUsage = {
  inputTokens?: number
  cachedInputTokens?: number
  outputTokens?: number
  totalCostUsd?: number
  contextWindowMaxTokens?: number
  contextWindowUsedTokens?: number
}

export type AgentResourceState =
  // Read from Paseo since the last (re)connection.
  | 'live'
  // Last known values; the daemon is unreachable or the read failed.
  | 'stale'
  // Paseo no longer has this agent.
  | 'missing'

export type AgentRuntime = {
  projectId: string
  nodeId: string
  // For a provider-native sub-agent opened as a node: the provider's sub-agent id.
  agentId: string
  resourceState: AgentResourceState
  // Paseo's durable parent identity; for a provider-native sub-agent, the agent that launched it.
  parentAgentId: string | null
  provider: string
  // Null: the provider's default model.
  model: string | null
  mode: string | null
  // The reasoning level in effect, as Paseo reports it; null for the provider's default or none.
  thinkingOptionId: string | null
  title: string | null
  status: string
  activity: AgentActivity
  cwd: string | null
  pendingPermissions: AgentPermissionRequest[]
  providerSubagents: ProviderSubagentInfo[]
  // Paseo-managed children of this agent (empty for a provider-native sub-agent node).
  children: ChildAgentInfo[]
  lastError: string | null
  // Paseo's `lastUsage`; null when it reports none, and for a provider-native sub-agent.
  usage: AgentUsage | null
  updatedAt: string
}

export type ToolCallKind = 'read' | 'edit' | 'shell' | 'search' | 'fetch' | 'subagent' | 'other'
export type ToolCallStatus = 'running' | 'completed' | 'failed' | 'canceled'

export type ConversationImage = {
  // A data: URL or an absolute file path.
  source: string
  mimeType: string | null
}

// The size of a whole text, measured before CONVERSATION_FIELD_LIMIT truncates it. Paseo reports no tokens
// per tool call, so they are estimated as characters ÷ 4 and always shown as approximate.
export type TextSize = { lines: number; approxTokens: number }

// What Paseo reports about one tool call besides its text. Each field is present only when Paseo reports it
// for that kind of tool; the edit line counts are counted from the call's own diff.
export type ToolCallFacts = {
  // read: the window the agent asked for, in the provider's own terms.
  offset?: number
  limit?: number
  // edit
  linesAdded?: number
  linesRemoved?: number
  // shell
  exitCode?: number
  // search
  files?: number
  matches?: number
  truncated?: boolean
  // fetch
  httpStatus?: number
  httpStatusText?: string
  bytes?: number
  // sub-agent: the tool calls Paseo lists for it.
  actions?: number
  // search, fetch
  durationMs?: number
}

type ConversationItemBase = {
  // Stable across re-reads within one timeline epoch.
  id: string
  timestamp: string
  // The Paseo turn the item belongs to; absent when Paseo reports none.
  turnId?: string
}

export type ConversationItem = ConversationItemBase &
  (
    | {
        kind: 'user-message'
        text: string
        images: ConversationImage[]
        // The agent that sent this input (a parent's prompt, a child's finish notice); null for the user.
        sender: { agentId: string; title: string | null } | null
        // The id the message was sent with (Paseo's client message id); null when Paseo reports none.
        messageId: string | null
      }
    | { kind: 'assistant-message'; text: string; images: ConversationImage[] }
    | { kind: 'thinking'; text: string }
    | {
        kind: 'tool-call'
        // The provider's call id; a provider-native sub-agent launched by this call may share it.
        callId: string
        toolKind: ToolCallKind
        name: string
        status: ToolCallStatus
        // One line: the command, path, query, or URL.
        summary: string
        // Bounded text of input and output; never a full unbounded payload.
        input: string | null
        output: string | null
        // Bounded failure text when the call failed.
        error: string | null
        // Unified diff text for edits: the provider's own, or derived from the replaced and new text,
        // in which case hunk line numbers count from the start of the replaced snippet.
        diff: string | null
        // File the call read or edited, when known.
        path: string | null
        images: ConversationImage[]
        // The whole output, or the whole diff for an edit; null when there is none.
        size: TextSize | null
        facts: ToolCallFacts
      }
    | { kind: 'todo'; items: Array<{ text: string; done: boolean }> }
    | { kind: 'error'; message: string }
    | { kind: 'notice'; text: string }
  )

export type ConversationItemKind = ConversationItem['kind']

export const AGENT_TIMELINE_PAGE_LIMIT = 60
// Per text field of a conversation item (message text is exempt up to MESSAGE_TEXT_LIMIT).
export const CONVERSATION_FIELD_LIMIT = 20_000
export const CONVERSATION_MESSAGE_TEXT_LIMIT = 200_000
// Inline (data: URL) images larger than this are omitted with a visible marker in the item's output.
export const CONVERSATION_IMAGE_DATA_LIMIT = 2_000_000

export type AgentTimelineQuery = {
  // Absent: the newest page. Otherwise the `olderCursor` of a previous page.
  before?: string
  limit?: number
}

// A turn Paseo reported completed (`turn_completed`) while SPADE watched the agent. Paseo keeps no per-turn
// usage, so a turn that completed while SPADE was not watching has no record.
export type AgentTurn = {
  turnId: string
  // Paseo's usage for that turn; null when it reported none.
  usage: AgentUsage | null
  // From Paseo's `turn_started` to its `turn_completed`; null when SPADE did not see the turn start.
  durationMs: number | null
}

export type AgentTimelinePage = {
  nodeId: string
  // Changes when the daemon restarts or rewrites history; cursors and item ids from another epoch are void.
  epoch: string | null
  // Oldest first.
  items: ConversationItem[]
  // Null when there is nothing older.
  olderCursor: string | null
  // The recorded turns among the items' turns.
  turns: AgentTurn[]
}

// Bounded reference to a canvas node handed to an agent as context (plan §9).
export type AgentContextReference = {
  node_type: string
  node_id: string
  node_name: string
  short_description?: string
  relation: 'parent' | 'child' | 'references' | 'selected'
  workspace?: { id: string; cwd: string }
  locator?: { kind: string; value: string }
  revision?: string
  excerpt?: string
}

export const AGENT_CONTEXT_EXCERPT_LIMIT = 1_200
export const AGENT_CONTEXT_REFERENCE_LIMIT = 12

// An image sent with a prompt, as Paseo's `send_agent_message` takes it: base64 data without a data: prefix.
export type PromptImage = { data: string; mimeType: string }

export type PromptInput = { text: string; contextNodeIds?: string[]; images?: PromptImage[] }

// The formats every provider Paseo drives accepts (Claude takes exactly these four).
export const PROMPT_IMAGE_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
// Claude on Amazon Bedrock and Google-managed Vertex refuses an image over 5 MB base64-encoded (the Claude API
// allows 10 MB); 3.75 MiB of image bytes is exactly 5 MiB of base64.
export const PROMPT_IMAGE_BYTE_LIMIT = 3.75 * 1024 * 1024
// Claude applies a stricter per-image size to requests with more than 20 images, and the whole message must fit
// one Paseo WebSocket message (100 MiB); 10 images at the byte limit is 50 MiB of base64.
export const PROMPT_IMAGE_COUNT_LIMIT = 10

// Bytes encoded by a base64 string, which must be well-formed.
export function base64ByteLength(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return (data.length / 4) * 3 - padding
}

export function formatImageBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2).replace(/\.?0+$/, '')} MB`
}
