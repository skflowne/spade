import { Component, memo, useCallback, useEffect, useId, useMemo, useState, type ErrorInfo, type ReactNode } from 'react'
import { Handle, NodeResizer, Position, useReactFlow, useStore, type Node, type NodeProps } from '@xyflow/react'
import type { CanvasNode } from '@shared/domain'
import { entityRenderers, resolveEntity } from '../entities'
import type { EntityHost, EntityMenuAction, NodeStatus } from '../entities/types'
import { useDrawerOpen, useRestorable, useSpadeStore } from '../store/hooks'
import { DetailList } from '../ui/fields'
import { MenuButton, type MenuItem } from '../ui/Menu'
import { usePrompts } from '../ui/prompts'
import { StatusBadge } from '../ui/StatusBadge'
import { useAgentChange, useCanvasActions, useCanvasInteraction, useCanvasProject } from './CanvasContext'
import { archivedEntryOf } from './model/archivedNodes'
import { canvasIndex } from './model/canvasIndex'
import { detailForZoom } from './model/levelOfDetail'
import { NODE_VIEW_KEYS, type NodeViewAction } from './model/shortcuts'
import { useNodeMenuItems } from './nodeMenu'
import type { NodeView } from './viewModel'
import { icons, type Icon } from '../ui/icons'
import { EntityTypeIcon } from '../entities/EntityTypeIcon'

export type EntityNodeData = { record: CanvasNode; view: NodeView }
export type EntityFlowNode = Node<EntityNodeData, 'entity'>

// React Flow starts node drags only from elements matching this selector: the header (plan §6).
export const DRAG_HANDLE_CLASS = 'spade-node__drag'
// The smallest size the resize grips allow. A UI constraint on resizing by hand, not a rule on node records:
// commands from agents or the CLI may store any positive size.
export const MIN_RESIZE_SIZE = { width: 240, height: 140 }

// The generic node wrapper (plan §6, container-owned behavior) around every entity body. Memoized: React Flow
// re-renders its node wrappers whenever the canvas's handlers or other nodes change; this node and its body
// re-render only when the props it reads do (the store keeps an unchanged record identical across pushes).
// React Flow also passes the position, which changes on every frame of a drag and is not read here.
export const EntityNode = memo(
  EntityNodeView,
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected
)

function EntityNodeView({ id, data, selected }: NodeProps<EntityFlowNode>): React.JSX.Element {
  const { record, view } = data
  const project = useCanvasProject()
  const actions = useCanvasActions()
  const { activeNodeId, picking } = useCanvasInteraction()
  const resolved = useMemo(() => resolveEntity(entityRenderers, record), [record])
  const [status, setStatus] = useState<NodeStatus | null>(null)
  const [attention, setAttention] = useState(false)
  const [working, setWorking] = useState(false)
  const store = useSpadeStore()
  const prompts = usePrompts()
  const restorable = useRestorable(id)
  // A primitive selector: the node re-renders when the zoom crosses the threshold, not on every zoom frame.
  const detail = useStore((state) => detailForZoom(state.transform[2]))
  const agentChange = useAgentChange(id)
  const titleId = useId()
  const revealOnScreen = useRevealOnScreen()
  const typeName = resolved.definition?.displayName ?? record.entityType
  const active = activeNodeId === id && !record.collapsed
  const drawerOpen = useDrawerOpen(id)
  const setDrawerOpen = useCallback((open: boolean) => store.setDrawerOpen(id, open), [store, id])
  // A body's status describes the mounted body; collapsing unmounts it.
  useEffect(() => {
    if (record.collapsed) setStatus(null)
  }, [record.collapsed])

  const host = useMemo<EntityHost>(
    () => ({
      execute: actions.execute,
      requestSpawn: actions.requestSpawn,
      focusNode: (nodeId) => actions.focusNode(nodeId),
      setStatus,
      notify: (message) => store.notify(message),
      confirm: prompts.confirm
    }),
    [actions, store, prompts]
  )

  const menuItems = useNodeMenuItems({ record, view, host, resolved, restorable })
  const closeAction =
    resolved.kind === 'ready' && resolved.renderer.closeAction
      ? resolved.renderer.closeAction({ node: record, config: resolved.config, project, canvas: actions.getCanvas(), host })
      : null

  const Status = resolved.kind === 'ready' ? resolved.renderer.Status : undefined
  const className = [
    'spade-node',
    selected ? 'spade-node--selected' : '',
    attention ? 'spade-node--attention' : '',
    active ? 'spade-node--active' : '',
    record.collapsed ? 'spade-node--collapsed' : '',
    picking ? 'spade-node--pickable' : '',
    detail === 'preview' ? 'spade-node--preview' : '',
    agentChange ? 'spade-node--agent-changed' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const Drawer = resolved.kind === 'ready' ? resolved.renderer.Drawer : undefined

  return (
    <>
      {working ? (
        // Behind the node's opaque box, so only the ring outside its edge shows.
        <span className="spade-node__glow" data-testid="node-working-glow" aria-hidden="true">
          <span className="spade-node__glow-ring" />
          <span className="spade-node__glow-ring spade-node__glow-ring--halo" />
        </span>
      ) : null}
      <article
        className={className}
        data-testid="canvas-node"
        data-node-id={id}
        data-detail={detail}
        aria-labelledby={titleId}
        onContextMenu={(event) => {
          event.preventDefault()
          if (picking) return
          const at = { x: event.clientX, y: event.clientY }
          if (selected && actions.openSelectionMenu(id, at)) return
          actions.openContextMenu({ at, label: `Actions for ${record.title}`, items: menuItems() })
        }}
      >
        <NodeResizer
          isVisible={!record.collapsed && !picking}
          minWidth={MIN_RESIZE_SIZE.width}
          minHeight={MIN_RESIZE_SIZE.height}
          lineClassName="spade-node__resize-line"
          handleClassName="spade-node__resize-handle"
          onResizeEnd={(_event, params) => actions.finishResize(id, params)}
        />
        <Handle type="target" position={Position.Top} isConnectable={false} className="spade-node__handle" />
        <header
          className={`spade-node__header ${DRAG_HANDLE_CLASS}`}
          data-testid="node-header"
          role="group"
          aria-label={`${record.title}, ${typeName}`}
          aria-describedby={record.collapsed ? undefined : `${titleId}-hint`}
          tabIndex={0}
          onClick={() => {
            if (!picking) actions.setActiveNode(null)
          }}
          onFocus={(event) => {
            if (event.target !== event.currentTarget) return
            actions.setCurrentNode(id)
            if (event.currentTarget.matches(':focus-visible')) revealOnScreen(event.currentTarget)
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || event.key !== 'Enter' || record.collapsed || picking) return
            event.preventDefault()
            actions.setActiveNode(id)
          }}
        >
          <span className="spade-node__icon" aria-hidden="true">
            <EntityTypeIcon type={record.entityType} />
          </span>
          <div className="spade-node__titles">
            <NodeTitle id={titleId} record={record} />
            <p className="spade-node__meta">
              <span className="spade-node__type">{typeName}</span>
              {record.branchCollapsed && view.hiddenDescendantCount > 0 ? (
                <span className="spade-node__hidden"> · {view.hiddenDescendantCount} hidden</span>
              ) : null}
              {agentChange ? (
                <span
                  className="spade-node__agent-change"
                  data-testid="agent-change-marker"
                  title={`${agentChange.summary} (${new Date(agentChange.at).toLocaleTimeString()})`}
                >
                  Changed by {agentChange.agentLabel}
                </span>
              ) : null}
              {record.shortDescription ? <span className="spade-node__description"> · {record.shortDescription}</span> : null}
            </p>
            {record.collapsed ? null : (
              <span id={`${titleId}-hint`} hidden>
                Press Enter to use its content, Escape to return.
              </span>
            )}
          </div>
          <div className="spade-node__status">
            {Status && resolved.kind === 'ready' ? (
              <Status
                node={record}
                config={resolved.config}
                project={project}
                setAttention={setAttention}
                setWorking={setWorking}
                drawerOpen={drawerOpen}
                setDrawerOpen={setDrawerOpen}
              />
            ) : null}
            {status ? <StatusBadge status={status} /> : null}
          </div>
          <NodeControls record={record} restorable={restorable} closeAction={closeAction} menuItems={menuItems} />
        </header>
        {view.parentArchived ? <ParentArchived nodeId={id} /> : null}
        {record.collapsed ? null : (
          <div
            className={active ? 'spade-node__body nodrag nowheel nopan' : 'spade-node__body'}
            data-testid="node-body"
            data-active={active}
            data-detail={detail}
            onClick={(event) => {
              if (picking) return
              // An active body owns its clicks: a modified click inside it never changes the canvas selection.
              if (active) event.stopPropagation()
              // A modified click on an inactive body only adds the node to the selection or takes it out.
              else if (!event.shiftKey && !event.ctrlKey && !event.metaKey) actions.setActiveNode(id)
            }}
          >
            <div className="spade-node__content" inert={!active}>
              <BodyBoundary key={record.entityType} resetKey={record.updatedAt}>
                {resolved.kind === 'ready' ? (
                  <resolved.renderer.Body
                    node={record}
                    config={resolved.config}
                    project={project}
                    active={active}
                    detail={detail}
                    host={host}
                  />
                ) : (
                  <FallbackBody record={record} problem={resolved.problem} />
                )}
              </BodyBoundary>
            </div>
          </div>
        )}
        <Handle type="source" position={Position.Bottom} isConnectable={false} className="spade-node__handle" />
      </article>
      {Drawer && drawerOpen && detail === 'full' && resolved.kind === 'ready' ? (
        // Outside the node's box: the node keeps its size and its body its width.
        <aside className="spade-node__drawer nodrag nowheel nopan" data-testid="node-drawer">
          <BodyBoundary key={record.entityType} resetKey={record.updatedAt}>
            <Drawer node={record} config={resolved.config} project={project} host={host} close={() => setDrawerOpen(false)} />
          </BodyBoundary>
        </aside>
      ) : null}
    </>
  )
}

function NodeTitle({ id, record }: { id: string; record: CanvasNode }): React.JSX.Element {
  const actions = useCanvasActions()
  const [draft, setDraft] = useState<string | null>(null)

  const commit = (): void => {
    const title = draft?.trim()
    setDraft(null)
    if (title && title !== record.title) {
      void actions.execute({ type: 'updateNode', nodeId: record.id, patch: { title } })
    }
  }

  return (
    <h3 id={id} className="spade-node__title" onDoubleClick={() => setDraft(record.title)} title={record.title}>
      {draft === null ? (
        record.title
      ) : (
        <input
          className="spade-node__title-input nodrag"
          aria-label="Node title"
          value={draft}
          autoFocus
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter') commit()
            if (event.key === 'Escape') setDraft(null)
          }}
        />
      )}
    </h3>
  )
}

// The header's buttons: the node's view (readable focus, fit, full height, restore), its close button when its
// type has one, and its ⋯ menu. Everything else a node can do is in that menu.
function NodeControls({
  record,
  restorable,
  closeAction,
  menuItems
}: {
  record: CanvasNode
  restorable: boolean
  closeAction: EntityMenuAction | null
  menuItems: () => MenuItem[]
}): React.JSX.Element {
  const actions = useCanvasActions()
  const viewButton = (action: NodeViewAction, label: string, description: string, Glyph: Icon): React.JSX.Element => (
    <button
      type="button"
      className="cr-icon-button"
      aria-label={label}
      title={`${description} (${NODE_VIEW_KEYS[action]})`}
      onClick={(event) => {
        event.stopPropagation()
        actions.viewNode(record.id, action)
      }}
    >
      <Glyph />
    </button>
  )

  return (
    <div className="spade-node__controls nodrag">
      {record.collapsed ? null : viewButton('focus', 'Focus', 'Focus: fill the screen at 100%', icons.focus)}
      {viewButton('fit', 'Fit', 'Fit', icons.fit)}
      {viewButton('full-height', 'Full height', 'Full height', icons.fullHeight)}
      {restorable ? viewButton('restore', 'Restore size', 'Restore the size from before focus', icons.restoreSize) : null}
      {closeAction ? (
        <button
          type="button"
          className="cr-icon-button"
          aria-label={closeAction.label}
          title={closeAction.label}
          disabled={closeAction.disabled}
          onClick={(event) => {
            event.stopPropagation()
            closeAction.onSelect()
          }}
        >
          <icons.close />
        </button>
      ) : null}
      <MenuButton label="Node actions" menuLabel={`Actions for ${record.title}`} className="cr-icon-button" items={menuItems}>
        <icons.more />
      </MenuButton>
    </div>
  )
}

// A node whose parent is archived has no edge to it; this says why and leads to the archived parent.
function ParentArchived({ nodeId }: { nodeId: string }): React.JSX.Element {
  const actions = useCanvasActions()
  return (
    <button
      type="button"
      className="spade-node__orphan nodrag"
      data-testid="parent-archived"
      onClick={(event) => {
        event.stopPropagation()
        const index = canvasIndex(actions.getCanvas())
        const parent = index.tree.parentOf(nodeId)
        actions.openPanel('archived', (parent && archivedEntryOf(index, parent)) ?? undefined)
      }}
    >
      Parent archived · Show
    </button>
  )
}

// Keyboard focus on a node outside the screen pans the canvas to it, at the current zoom.
function useRevealOnScreen(): (element: HTMLElement) => void {
  const flow = useReactFlow()
  return (element) => {
    const pane = element.closest('.react-flow')?.getBoundingClientRect()
    const node = element.closest('.react-flow__node')?.getBoundingClientRect()
    if (!pane || !node) return
    const inside = node.left >= pane.left && node.top >= pane.top && node.left < pane.right && node.top < pane.bottom
    if (inside) return
    const { x, y, zoom } = flow.getViewport()
    void flow.setViewport({
      zoom,
      x: x + (pane.left + pane.width / 2) - (node.left + Math.min(node.width, pane.width) / 2),
      y: y + (pane.top + pane.height / 2) - (node.top + Math.min(node.height, pane.height) / 2)
    })
  }
}

function FallbackBody({ record, problem }: { record: CanvasNode; problem: string }): React.JSX.Element {
  return (
    <div className="entity-summary entity-summary--fallback">
      <p className="entity-summary__problem">{problem}</p>
      <DetailList
        rows={[
          ['Type', <span className="mono">{record.entityType}</span>],
          ['Settings', <pre className="mono entity-summary__json">{JSON.stringify(record.config, null, 2)}</pre>]
        ]}
      />
    </div>
  )
}

type BodyBoundaryProps = {
  // Changes whenever the record does: a failed body is tried again with the changed record.
  resetKey: string
  children: ReactNode
}

// One failing entity renderer must never take down the canvas. The failure stays until the record changes
// or the user retries.
class BodyBoundary extends Component<BodyBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('An entity renderer failed', error, info.componentStack)
  }

  componentDidUpdate(previous: BodyBoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="entity-summary entity-summary--fallback" role="alert">
          <p className="entity-summary__problem">This node's content could not be shown: {this.state.error.message}</p>
          <div>
            <button type="button" className="cr-button" onClick={() => this.setState({ error: null })}>
              Retry
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
