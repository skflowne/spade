import type { Point } from '@shared/domain'
import { entityRenderers } from '../entities'
import type { MenuItem } from '../ui/Menu'
import type { CanvasActions, CanvasNavigation } from './CanvasContext'
import { canvasSidePanels } from './extensions'

// The menu a right-click on empty canvas opens. `position` is the clicked point in flow coordinates.
export function paneMenuItems(input: {
  actions: CanvasActions
  navigation: CanvasNavigation
  position: Point
  zoomToActualSize(): void
}): MenuItem[] {
  const { actions, navigation } = input
  const position = { x: Math.round(input.position.x), y: Math.round(input.position.y) }
  return [
    {
      label: 'New node',
      submenu: entityRenderers.creatable().map(({ definition, renderer }) => ({
        label: definition.displayName,
        icon: <renderer.icon />,
        onSelect: () => actions.openCreate({ entityType: definition.type, position })
      }))
    },
    'separator',
    { label: 'Back', detail: 'Alt+←', disabled: !navigation.canGoBack, onSelect: actions.goBack },
    { label: 'Forward', detail: 'Alt+→', disabled: !navigation.canGoForward, onSelect: actions.goForward },
    'separator',
    { label: 'Fit all', onSelect: actions.fitAll },
    { label: 'Zoom to 100%', onSelect: input.zoomToActualSize },
    'separator',
    ...canvasSidePanels.map(({ id, label }) => ({ label, onSelect: () => actions.openPanel(id) }))
  ]
}
