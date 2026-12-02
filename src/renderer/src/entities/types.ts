import type { ComponentType } from 'react'
import type { CanvasCommand, CanvasCommandResponse, NodeSeed } from '@shared/commands'
import type { AppSettings, Canvas, CanvasNode, ChildOrigin, Project, SourceArtifact } from '@shared/domain'
import type { Icon } from '../ui/icons'
import type { ConfirmOptions } from '../ui/prompts'

// The contract between SPADE's generic node wrapper and an entity's renderer (plan §5.5, §6).
// The wrapper owns chrome, dragging, sizing, menus, and activation; the renderer owns only the body.

// Level of detail (plan §12). 'preview' below the canvas's readable zoom, where body text cannot be read: the
// body should show a cheap overview of itself (no heavy content, no live resources). The wrapper shows the
// title, type and status at a legible size meanwhile. The level changes only when the zoom crosses the threshold.
export type EntityDetail = 'full' | 'preview'

export type NodeStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

// A short badge in the node header. The label is always visible text; tone only reinforces it. `running`
// adds the running mark.
export type NodeStatus = { label: string; tone: NodeStatusTone; description?: string; running?: boolean }

export type SpawnRequest = {
  seed: NodeSeed
  origin: ChildOrigin
  // The node the gesture started from: the default parent, and the source of the spawn.
  sourceNodeId: string
  sourceArtifact?: SourceArtifact
}

export type EntityHost = {
  // Runs a canvas command on this node's project. A failure is already shown to the user as a notice.
  execute(command: CanvasCommand): Promise<CanvasCommandResponse>
  // Asks the user for the target (plan §4.6), creates the node, and centers it.
  // Resolves with the new node's id, or null when the user cancels or the command fails.
  // A user who closes the dialog while the node is being created does not cancel it: the promise then resolves
  // when the creation ends, and the node appears without taking focus.
  requestSpawn(request: SpawnRequest): Promise<string | null>
  // Centers the node at a readable zoom.
  focusNode(nodeId: string): void
  // Fills the header status slot while the body is mounted; null clears it.
  setStatus(status: NodeStatus | null): void
  // Shows the user a dismissible error notice, for failures of entity actions.
  notify(message: string): void
  // Asks the user to confirm an action; resolves false when they cancel.
  confirm(options: ConfirmOptions): Promise<boolean>
}

export type EntityBodyProps<Config = unknown> = {
  node: CanvasNode
  config: Config
  project: Project
  // False: the body shows its content but receives no pointer, wheel, or keyboard input.
  // True: the user clicked the body; its content is interactive until Escape or a click elsewhere.
  active: boolean
  detail: EntityDetail
  host: EntityHost
}

// Rendered in the header even while the node is collapsed, for status derived from records or runtimes.
export type EntityStatusProps<Config = unknown> = {
  node: CanvasNode
  config: Config
  project: Project
  // Marks the whole node as waiting for the user, visibly even while collapsed.
  setAttention(attention: boolean): void
  // Marks the whole node as working (the running glow), visibly even while collapsed.
  setWorking(working: boolean): void
  // The entity's side drawer (EntityRendererDefinition.Drawer), opened and closed from the header.
  drawerOpen: boolean
  setDrawerOpen(open: boolean): void
}

// A pane attached outside the node's right edge, at the node's height, collapsed by default. It never resizes the
// node or its body; whether it is open is session state per node.
export type EntityDrawerProps<Config = unknown> = {
  node: CanvasNode
  config: Config
  project: Project
  host: EntityHost
  close(): void
}

export type EntityCreateFormProps = {
  project: Project
  // The form element must carry this id: the dialog's confirm button submits it.
  formId: string
  onSubmit(seed: NodeSeed): void
}

export type EntityDraftContext = {
  project: Project
  settings: AppSettings | null
}

export type EntityMenuAction = {
  id: string
  label: string
  onSelect(): void
  disabled?: boolean
  danger?: boolean
}

export type EntityMenuContext<Config = unknown> = {
  node: CanvasNode
  config: Config
  project: Project
  // The node's canvas, as last pushed.
  canvas: Canvas
  host: EntityHost
}

export type EntityRendererDefinition<Config = unknown> = {
  // Matches the shared EntityDefinition.type; display name and sizes come from the shared definition.
  type: string
  // The type's icon from the SPADE icon set, shown in the header and wherever the type is listed.
  icon: Icon
  Body: ComponentType<EntityBodyProps<Config>>
  // Omitted, with createDraft also omitted: the entity cannot be created from the New node menu or Spawn connected….
  CreateForm?: ComponentType<EntityCreateFormProps>
  // Instead of a form: the node is created at once as a draft the user finishes in its body. Resolves with the
  // draft's seed; rejects with a message for the user when no draft can be made.
  createDraft?(context: EntityDraftContext): Promise<NodeSeed>
  Status?: ComponentType<EntityStatusProps<Config>>
  // Omitted: the node has no side drawer.
  Drawer?: ComponentType<EntityDrawerProps<Config>>
  // Entity-specific entries shown above the generic entries in the node menu.
  menuActions?(context: EntityMenuContext<Config>): EntityMenuAction[]
  // The header's close button (✕) for this node, or null for none. Omitted: the type's nodes have none.
  closeAction?(context: EntityMenuContext<Config>): EntityMenuAction | null
}
