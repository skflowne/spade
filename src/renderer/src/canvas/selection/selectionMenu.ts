import type { Arrangement } from '@shared/arrange'
import type { MenuItem } from '../../ui/Menu'

// What a selection of several nodes can do. The selection bar and a right-click on a selected node offer the
// same actions; each one is a single canvas command over every selected node.

export type Selection = {
  nodeIds: readonly string[]
  // Every selected node is collapsed, so the selection offers Expand instead of Collapse.
  allCollapsed: boolean
}

export type SelectionCommands = {
  arrange(arrangement: Arrangement): void
  setCollapsed(collapsed: boolean): void
  archive(): void
  clear(): void
}

// Distributing needs a node between the two that stay in place.
export const DISTRIBUTE_MINIMUM = 3

export function arrangeMenus(
  selection: Selection,
  commands: SelectionCommands
): { align: MenuItem[]; distribute: MenuItem[]; tidy: MenuItem[] } {
  const item = (label: string, arrangement: Arrangement): { label: string; onSelect(): void } => ({
    label,
    onSelect: () => commands.arrange(arrangement)
  })
  const distributable = selection.nodeIds.length >= DISTRIBUTE_MINIMUM
  return {
    align: [
      item('Align left', 'align-left'),
      item('Align horizontal centers', 'align-horizontal-centers'),
      item('Align right', 'align-right'),
      'separator',
      item('Align top', 'align-top'),
      item('Align vertical centers', 'align-vertical-centers'),
      item('Align bottom', 'align-bottom')
    ],
    distribute: [
      { ...item('Distribute horizontally', 'distribute-horizontal'), disabled: !distributable },
      { ...item('Distribute vertically', 'distribute-vertical'), disabled: !distributable }
    ],
    tidy: [item('Tidy as a grid', 'tidy-grid'), item('Tidy as a column', 'tidy-column')]
  }
}

export function selectionMenuItems(selection: Selection, commands: SelectionCommands): MenuItem[] {
  const menus = arrangeMenus(selection, commands)
  return [
    { label: 'Align', submenu: menus.align },
    { label: 'Distribute', submenu: menus.distribute, disabled: selection.nodeIds.length < DISTRIBUTE_MINIMUM },
    { label: 'Tidy', submenu: menus.tidy },
    { label: 'Same size', onSelect: () => commands.arrange('same-size') },
    'separator',
    selection.allCollapsed
      ? { label: 'Expand', onSelect: () => commands.setCollapsed(false) }
      : { label: 'Collapse', onSelect: () => commands.setCollapsed(true) },
    { label: 'Archive', onSelect: commands.archive },
    'separator',
    { label: 'Clear selection', detail: 'Esc', onSelect: commands.clear }
  ]
}
