import { Panel } from '@xyflow/react'
import { icons } from '../../ui/icons'
import { MenuButton, type MenuItem } from '../../ui/Menu'
import { arrangeMenus, type Selection, type SelectionCommands } from './selectionMenu'

// Floats over the top of the canvas while several nodes are selected, with the selection's actions.
export function SelectionBar({ selection, commands }: { selection: Selection; commands: SelectionCommands }): React.JSX.Element {
  const menus = arrangeMenus(selection, commands)
  const count = selection.nodeIds.length
  const menu = (label: string, items: MenuItem[]): React.JSX.Element => (
    <MenuButton label={label} menuLabel={label} className="cr-button cr-button--ghost selection-bar__menu" items={() => items}>
      {label}
      <icons.expanded aria-hidden="true" />
    </MenuButton>
  )
  const button = (label: string, onClick: () => void): React.JSX.Element => (
    <button type="button" className="cr-button cr-button--ghost" onClick={onClick}>
      {label}
    </button>
  )

  return (
    <Panel position="top-center" className="selection-bar" role="toolbar" aria-label="Selection">
      <span className="selection-bar__count" role="status">
        {count} selected
      </span>
      {menu('Align', menus.align)}
      {menu('Distribute', menus.distribute)}
      {menu('Tidy', menus.tidy)}
      {button('Same size', () => commands.arrange('same-size'))}
      {selection.allCollapsed ? button('Expand', () => commands.setCollapsed(false)) : button('Collapse', () => commands.setCollapsed(true))}
      {button('Archive', commands.archive)}
      <button type="button" className="cr-icon-button" aria-label="Clear selection" title="Clear selection (Esc)" onClick={commands.clear}>
        <icons.close />
      </button>
    </Panel>
  )
}
