import { useId } from 'react'
import { useCanvasActions, useCanvasNavigation } from './CanvasContext'
import { canvasSidePanels } from './extensions'
import { SearchBox } from './navigation/SearchBox'
import { ShortcutsHelp } from './navigation/ShortcutsHelp'

// The open canvas's section of the sidebar: search, the side panel toggles, and the keyboard shortcuts.
// The canvas renders it into a slot the sidebar provides, so it shares the canvas's context and state.
export function CanvasSidebar(): React.JSX.Element {
  const actions = useCanvasActions()
  const navigation = useCanvasNavigation()
  const headingId = useId()
  return (
    <section className="canvas-sidebar" aria-labelledby={headingId}>
      <h2 id={headingId} className="sidebar__heading">
        Canvas
      </h2>
      <SearchBox />
      {canvasSidePanels.map(({ id, label, Badge }) => (
        <button
          key={id}
          type="button"
          className="cr-button cr-button--ghost canvas-sidebar__entry"
          aria-pressed={navigation.panel === id}
          onClick={() => actions.togglePanel(id)}
        >
          <span className="canvas-sidebar__label">{label}</span>
          {Badge ? (
            <>
              {' '}
              <Badge />
            </>
          ) : null}
        </button>
      ))}
      <ShortcutsHelp />
    </section>
  )
}
