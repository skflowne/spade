import { Panel, useReactFlow, useStore } from '@xyflow/react'
import { useSession, useSpadeStore } from '../../store/hooks'
import { icons } from '../../ui/icons'
import { useCanvasActions } from '../CanvasContext'
import { MINIMAP_MARGIN, MINIMAP_SIZE, VIEW_CONTROLS_GAP, VIEW_CONTROLS_HEIGHT } from './CanvasMiniMap'

// Zoom, fit all, and the minimap toggle, in a strip on top of the minimap. It stays when the minimap is hidden,
// so the toggle can bring it back.
export function ViewControls(): React.JSX.Element {
  const actions = useCanvasActions()
  const store = useSpadeStore()
  const { minimap } = useSession()
  const flow = useReactFlow()
  // A primitive selector at the readout's precision: zoom frames that round the same re-render nothing.
  const zoomPercent = useStore((state) => Math.round(state.transform[2] * 100))
  const percent = `${zoomPercent}%`

  return (
    <Panel
      position="bottom-right"
      className="view-controls"
      role="toolbar"
      aria-label="View"
      style={{
        width: MINIMAP_SIZE.width,
        height: VIEW_CONTROLS_HEIGHT,
        margin: MINIMAP_MARGIN,
        marginBottom: MINIMAP_MARGIN + (minimap ? MINIMAP_SIZE.height + VIEW_CONTROLS_GAP : 0)
      }}
    >
      <button type="button" className="cr-icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => void flow.zoomOut()}>
        <icons.zoomOut />
      </button>
      <button
        type="button"
        className="cr-button cr-button--ghost view-controls__zoom"
        aria-label="Zoom to 100%"
        title={`Zoom to 100% (now ${percent})`}
        onClick={() => void flow.zoomTo(1)}
      >
        {percent}
      </button>
      <button type="button" className="cr-icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => void flow.zoomIn()}>
        <icons.zoomIn />
      </button>
      <button type="button" className="cr-button cr-button--ghost view-controls__fit" onClick={actions.fitAll}>
        Fit all
      </button>
      <button
        type="button"
        className="cr-icon-button view-controls__toggle"
        aria-label="Minimap"
        title={minimap ? 'Hide the minimap' : 'Show the minimap'}
        aria-pressed={minimap}
        onClick={() => store.setSession({ minimap: !minimap })}
      >
        <icons.minimap weight={minimap ? 'fill' : 'regular'} aria-hidden="true" />
      </button>
    </Panel>
  )
}
