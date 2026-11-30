import type {
  AgentProviderInfo,
  AgentRuntime,
  AgentTimelinePage,
  AgentTimelineQuery,
  PaseoConnection,
  PermissionBehavior,
  PromptInput
} from '../shared/agents'
import type { ImageSource } from '../shared/builtinEntities'
import type { CanvasCommand, CanvasCommandOutcome } from '../shared/commands'
import type { Actor, AppSettings, Canvas, CanvasNode, Project, ResourceRef, Size } from '../shared/domain'
import type { ImageInfo, PathAccessOptions, PathInfo } from '../shared/ipc'

// Seams between the main-process services. Each service depends on these interfaces, never on
// another service's implementation; `src/main/index.ts` is the only place they are wired together.

export type EntityCreateInput = {
  // The id the new node will have.
  nodeId: string
  config: unknown
  project: Project
  // The node the new one is spawned from, when there is one.
  sourceNode: CanvasNode | null
  actor: Actor
  title?: string
}

export type EntityCreateResult = {
  resourceRef: ResourceRef | null
  // Each of these overrides the seed's value only when the seed left it unset.
  title?: string
  shortDescription?: string
  size?: Size
  workspaceId?: string | null
  // Replaces the seed's config, for adapters that normalize it.
  config?: unknown
}

// Main-process half of an entity: creates the resource a new node points at.
// Entity types without an adapter create nodes with a null resourceRef.
export type MainEntityAdapter = {
  type: string
  create(input: EntityCreateInput): Promise<EntityCreateResult>
  // Called when the command fails after `create` succeeded, so the adapter can release the resource
  // it just created instead of leaving it without a node.
  discard?(input: EntityCreateInput, created: EntityCreateResult): Promise<void>
}

export type WorkspaceGatewayEvent =
  | { type: 'canvas-changed'; canvas: Canvas; command: CanvasCommand; actor: Actor }
  | { type: 'projects-changed' }
  | { type: 'settings-changed' }

// The single serialized owner of SPADE's records. Every change to a canvas goes through `execute`,
// whoever asks: the renderer, the agent CLI, or reconciliation.
export interface WorkspaceGateway {
  listProjects(): Project[]
  getProject(projectId: string): Project | null
  getSettings(): AppSettings
  updateSettings(patch: Partial<AppSettings>): Promise<void>
  getCanvas(projectId: string): Promise<Canvas>
  // Runs the entity adapter for creation commands without a resourceRef, applies the pure reducer,
  // persists, then publishes. Rejects with CanvasCommandError.
  execute(projectId: string, command: CanvasCommand, actor: Actor): Promise<CanvasCommandOutcome>
  // Looks across every project's canvas.
  findNodeByResource(ref: ResourceRef): Promise<{ projectId: string; node: CanvasNode } | null>
  findNode(nodeId: string): Promise<{ projectId: string; node: CanvasNode } | null>
  registerEntityAdapter(adapter: MainEntityAdapter): void
  subscribe(listener: (event: WorkspaceGatewayEvent) => void): () => void
}

export type AgentServiceEvent =
  | { type: 'connection'; connection: PaseoConnection }
  | { type: 'runtime'; runtime: AgentRuntime }
  | { type: 'timeline'; nodeId: string }

// Owns every interaction with Paseo and keeps agent nodes reconciled with it.
export interface AgentService {
  readonly entityAdapter: MainEntityAdapter
  start(): Promise<void>
  stop(): Promise<void>
  connection(): PaseoConnection
  listProviders(): Promise<AgentProviderInfo[]>
  runtimes(projectId: string): AgentRuntime[]
  timeline(nodeId: string, query?: AgentTimelineQuery): Promise<AgentTimelinePage>
  // Resolves with the id the message was sent with; the conversation's user message carries it back.
  prompt(nodeId: string, input: PromptInput, actor: Actor): Promise<{ messageId: string }>
  // A draft agent's first message: starts its agent in Paseo with the draft's settings and points the node at it.
  startDraft(nodeId: string, input: PromptInput, actor: Actor): Promise<{ messageId: string }>
  interrupt(nodeId: string): Promise<void>
  respondToPermission(nodeId: string, requestId: string, behavior: PermissionBehavior): Promise<void>
  openProviderSubagent(nodeId: string, subagentId: string, actor: Actor): Promise<{ nodeId: string }>
  subscribe(listener: (event: AgentServiceEvent) => void): () => void

  // SPADE-38: Paseo manages agents; SPADE is a view on top.

  // Forwards an agent's request to Paseo with the caller as parent. Creates no node: the child appears,
  // collapsed, in its owner's list. Unset fields are not filled from the caller; Paseo applies its own rules.
  spawnChildAgent(
    callerAgentId: string,
    input: { prompt: string; provider: string; model?: string; mode?: string; title?: string }
  ): Promise<{ agentId: string }>
  // Where a Paseo agent shows on canvases: its own node when expanded, otherwise its nearest expanded
  // owner. Null when Paseo does not know the agent or no owner is shown on any canvas.
  locateAgent(agentId: string): Promise<AgentLocation | null>
  // Agent-keyed operations, usable on a collapsed child from its owner's list.
  respondToAgentPermission(agentId: string, requestId: string, behavior: PermissionBehavior): Promise<void>
  setAgentMode(agentId: string, modeId: string): Promise<void>
  setAgentModel(agentId: string, modelId: string): Promise<void>
  setAgentThinkingOption(agentId: string, thinkingOptionId: string): Promise<void>
  // Expands a Paseo child of the owner node's agent into a delegated child node; returns the existing
  // node when it is already expanded there. Collapsing back is removing that node.
  expandChildAgent(ownerNodeId: string, agentId: string, actor: Actor): Promise<{ nodeId: string }>
  // Does what closing the agent's tab does in Paseo: archives the agent (which stops it if it runs), then
  // removes its node. An agent Paseo no longer has, or has already archived, only loses its node. Fails, keeping
  // the node, when Paseo cannot archive it.
  closeAgent(nodeId: string, actor: Actor): Promise<void>
  // Re-resolves the daemon URL (setting, SPADE_PASEO_URL, paseo.pid, config.json, default), reconnects
  // when it changed or the connection is down, and reconciles.
  refreshConnection(): Promise<PaseoConnection>
}

export type AgentLocation = {
  agentId: string
  parentAgentId: string | null
  // One entry per canvas that shows the agent or an owner of it.
  placements: Array<{
    projectId: string
    // The agent's own node when expanded on that canvas, else null.
    nodeId: string | null
    // The node that stands for the agent on that canvas: its own node, or its nearest expanded owner's.
    anchorNodeId: string
  }>
}

// Read-only access to the filesystem and the Windows shell on behalf of the renderer.
// Nothing here writes into a project directory.
export interface FileService {
  readonly imageEntityAdapter: MainEntityAdapter
  readonly webPageEntityAdapter: MainEntityAdapter
  // Registers the read-only image protocol and guest-webview policy. Call once, before any window opens.
  start(): Promise<void>
  stop(): Promise<void>
  inspectPath(project: Project, path: string, options?: PathAccessOptions): Promise<PathInfo>
  reveal(project: Project, path: string): Promise<void>
  openExternal(url: string): Promise<void>
  copyText(text: string): void
  pickImage(project: Project): Promise<string | null>
  describeImage(project: Project, source: ImageSource, options?: PathAccessOptions): Promise<ImageInfo>
  importImage(input: { data: ArrayBuffer; mimeType: string }): Promise<{ assetId: string }>
  subscribe(listener: (event: { type: 'image-changed'; path: string }) => void): () => void
}
