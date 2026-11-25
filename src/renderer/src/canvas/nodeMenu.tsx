import type { CanvasNode } from '@shared/domain'
import { entities, type resolveEntity } from '../entities'
import type { EntityHost } from '../entities/types'
import { useSpadeStore } from '../store/hooks'
import { icons, type Icon } from '../ui/icons'
import type { MenuItem } from '../ui/Menu'
import { usePrompts } from '../ui/prompts'
import { useCanvasActions, useCanvasProject, type CanvasActions } from './CanvasContext'
import { archivedEntryOf, newlyArchived } from './model/archivedNodes'
import { canvasIndex } from './model/canvasIndex'
import { NODE_VIEW_KEYS } from './model/shortcuts'
import type { NodeView } from './viewModel'

// A node's actions: the node's ⋯ menu and a right-click on the node show the same items.
export function useNodeMenuItems(input: {
  record: CanvasNode
  view: NodeView
  host: EntityHost
  resolved: ReturnType<typeof resolveEntity>
  // Whether readable focus resized the node, so Restore applies.
  restorable: boolean
}): () => MenuItem[] {
  const { record, view, host, resolved, restorable } = input
  const project = useCanvasProject()
  const actions = useCanvasActions()
  const store = useSpadeStore()
  const prompts = usePrompts()
  const nodeId = record.id
  const hasChildren = view.childCount > 0
  const run = (command: Parameters<typeof actions.execute>[0]): void => void actions.execute(command)

  // Archiving is undoable from the confirmation it shows. Undo restores exactly what this archive archived:
  // nodes in the branch that were archived before stay archived.
  const archive = async (branch: boolean): Promise<void> => {
    const archived = newlyArchived(canvasIndex(actions.getCanvas()), nodeId, branch)
    const response = await actions.execute({ type: branch ? 'archiveBranch' : 'archiveNode', nodeId })
    if (!response.ok) return
    const count = archived.length
    const what = branch ? `the branch “${record.title}” (${count} ${count === 1 ? 'node' : 'nodes'})` : `“${record.title}”`
    store.inform(`Archived ${what}.`, {
      label: 'Undo',
      run: () => {
        for (const id of archived) void actions.execute({ type: 'restoreNode', nodeId: id })
      }
    })
  }

  const removeNode = async (): Promise<void> => {
    const canvas = actions.getCanvas()
    const tree = canvasIndex(canvas).tree
    const children = tree.childrenOf(nodeId).length
    const parentId = tree.parentOf(nodeId)
    const parentTitle = canvas.nodes.find((node) => node.id === parentId)?.title
    const consequence =
      children === 0
        ? 'It has no children.'
        : `Its ${children} ${children === 1 ? 'child moves' : 'children move'} up to ${parentTitle ?? 'the top level as new roots'}.`
    const confirmed = await prompts.confirm({
      title: `Remove ${record.title}?`,
      message: (
        <>
          <p>{consequence}</p>
          <p>Only SPADE's record of the node is removed. Nothing on disk or in Paseo is deleted.</p>
        </>
      ),
      confirmLabel: 'Remove node',
      danger: true
    })
    if (confirmed) run({ type: 'removeNode', nodeId })
  }

  const removeBranch = async (): Promise<void> => {
    const count = canvasIndex(actions.getCanvas()).tree.branchOf(nodeId).length
    const confirmed = await prompts.confirm({
      title: `Remove the branch ${record.title}?`,
      message: (
        <>
          <p>
            {record.title} and everything below it are removed from the canvas: {count} {count === 1 ? 'node' : 'nodes'}.
          </p>
          <p>Only SPADE's records are removed. Nothing on disk or in Paseo is deleted.</p>
        </>
      ),
      confirmLabel: 'Remove branch',
      danger: true
    })
    if (confirmed) run({ type: 'removeBranch', nodeId })
  }

  return () => {
    const canvas = actions.getCanvas()
    const entityItems: MenuItem[] =
      resolved.kind === 'ready' && resolved.renderer.menuActions
        ? resolved.renderer
            .menuActions({ node: record, config: resolved.config, project, canvas, host })
            .map((action) => ({ label: action.label, onSelect: action.onSelect, disabled: action.disabled, danger: action.danger }))
        : []
    const references = view.referenceCount
    return [
      ...entityItems,
      ...(entityItems.length > 0 ? (['separator'] as const) : []),
      { label: 'Spawn connected…', onSelect: () => actions.openCreate({ sourceNodeId: nodeId }) },
      { label: 'Connect existing…', onSelect: () => void actions.connectExisting(nodeId) },
      { label: 'Move to…', onSelect: () => actions.openMove(nodeId) },
      {
        label: references > 0 ? `Related nodes (${references} ${references === 1 ? 'reference' : 'references'})` : 'Related nodes',
        icon: <icons.related />,
        submenu: relatedItems(actions, record)
      },
      'separator',
      ...(record.collapsed ? [] : [{ label: 'Focus', detail: NODE_VIEW_KEYS.focus, onSelect: () => actions.viewNode(nodeId, 'focus') }]),
      { label: 'Fit', detail: NODE_VIEW_KEYS.fit, onSelect: () => actions.viewNode(nodeId, 'fit') },
      { label: 'Full height', detail: NODE_VIEW_KEYS['full-height'], onSelect: () => actions.viewNode(nodeId, 'full-height') },
      ...(restorable
        ? [{ label: 'Restore size', detail: NODE_VIEW_KEYS.restore, onSelect: () => actions.viewNode(nodeId, 'restore') }]
        : []),
      'separator',
      record.collapsed
        ? { label: 'Expand node', onSelect: () => run({ type: 'expandNode', nodeId }) }
        : { label: 'Collapse node', onSelect: () => run({ type: 'collapseNode', nodeId }) },
      ...(hasChildren
        ? [
            record.branchCollapsed
              ? { label: `Expand branch (${view.hiddenDescendantCount} hidden)`, onSelect: () => run({ type: 'expandBranch', nodeId }) }
              : { label: 'Collapse branch', onSelect: () => run({ type: 'collapseBranch', nodeId }) }
          ]
        : []),
      'separator',
      { label: 'Archive node', onSelect: () => void archive(false) },
      ...(hasChildren ? [{ label: 'Archive branch', onSelect: () => void archive(true) }] : []),
      { label: 'Remove node…', onSelect: () => void removeNode(), danger: true },
      ...(hasChildren ? [{ label: 'Remove branch…', onSelect: () => void removeBranch(), danger: true }] : [])
    ]
  }
}

// Incoming and outgoing provenance (plan §6): the parent, the children, and the references of a node, each one a jump.
function relatedItems(actions: CanvasActions, record: CanvasNode): MenuItem[] {
  const index = canvasIndex(actions.getCanvas())
  const node = (id: string): CanvasNode | undefined => index.byId.get(id)
  const typeOf = (entry: CanvasNode): string =>
    entities.has(entry.entityType) ? entities.resolve(entry.entityType).displayName : entry.entityType
  const jump = (entry: CanvasNode, Direction: Icon, detail?: string): MenuItem =>
    entry.archived
      ? {
          label: entry.title,
          icon: <Direction />,
          detail: 'Archived',
          onSelect: () => actions.openPanel('archived', archivedEntryOf(index, entry.id) ?? undefined)
        }
      : { label: entry.title, icon: <Direction />, detail: detail ?? typeOf(entry), onSelect: () => actions.focusNode(entry.id) }

  const parentId = index.tree.parentOf(record.id)
  const parent = parentId === null ? undefined : node(parentId)
  const children = index.tree.childrenOf(record.id).flatMap((id) => node(id) ?? [])
  const references = index.referencesOf(record.id)

  return [
    { heading: 'Parent' },
    parent ? jump(parent, icons.parent) : { label: 'None: this node is a root', onSelect: () => {}, disabled: true },
    { heading: `Children (${children.length})` },
    ...(children.length > 0 ? children.map((child) => jump(child, icons.child)) : [{ label: 'None', onSelect: () => {}, disabled: true }]),
    { heading: `References (${references.length})` },
    ...(references.length > 0
      ? references.flatMap((reference) => {
          const other = node(reference.otherNodeId)
          if (!other) return []
          const direction = reference.direction === 'out' ? 'references' : 'referenced by'
          return [jump(other, reference.direction === 'out' ? icons.referenceOut : icons.referenceIn, reference.edge.label ?? direction)]
        })
      : [{ label: 'None', onSelect: () => {}, disabled: true }])
  ]
}
