import type { CanvasNode } from '@shared/domain'
import type { resolveEntity } from '../entities'
import type { EntityHost } from '../entities/types'
import { useSpadeStore } from '../store/hooks'
import type { MenuItem } from '../ui/Menu'
import { usePrompts } from '../ui/prompts'
import { useCanvasActions, useCanvasProject } from './CanvasContext'
import { newlyArchived } from './model/archivedNodes'
import { canvasIndex } from './model/canvasIndex'
import type { NodeView } from './viewModel'

// A node's actions: the node's ⋯ menu and a right-click on the node show the same items.
export function useNodeMenuItems(input: {
  record: CanvasNode
  view: NodeView
  host: EntityHost
  resolved: ReturnType<typeof resolveEntity>
}): () => MenuItem[] {
  const { record, view, host, resolved } = input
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
    const entityItems: MenuItem[] =
      resolved.kind === 'ready' && resolved.renderer.menuActions
        ? resolved.renderer
            .menuActions({ node: record, config: resolved.config, project, host })
            .map((action) => ({ label: action.label, onSelect: action.onSelect, disabled: action.disabled, danger: action.danger }))
        : []
    return [
      ...entityItems,
      ...(entityItems.length > 0 ? (['separator'] as const) : []),
      { label: 'Spawn connected…', onSelect: () => actions.openCreate({ sourceNodeId: nodeId }) },
      { label: 'Connect existing…', onSelect: () => void actions.connectExisting(nodeId) },
      { label: 'Move to…', onSelect: () => actions.openMove(nodeId) },
      'separator',
      { label: 'Fit', onSelect: () => actions.focusNode(nodeId, 'fit') },
      { label: 'Full height', onSelect: () => actions.focusNode(nodeId, 'full-height') },
      'separator',
      record.collapsed
        ? { label: 'Expand node', onSelect: () => run({ type: 'expandNode', nodeId }) }
        : { label: 'Collapse node', onSelect: () => run({ type: 'collapseNode', nodeId }) },
      ...(hasChildren
        ? [
            record.branchCollapsed
              ? { label: 'Expand branch', onSelect: () => run({ type: 'expandBranch', nodeId }) }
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
