import { useCallback } from 'react'
import { MiniMap, useReactFlow } from '@xyflow/react'
import type { Size } from '@shared/domain'
import { useSession, useStoreState } from '../../store/hooks'
import type { EntityFlowNode } from '../EntityNode'

export const MINIMAP_SIZE = { width: 220, height: 150 }
export const MINIMAP_MARGIN = 15
// The view controls sit on top of the minimap, as wide as it, and stay in the corner when it is hidden.
export const VIEW_CONTROLS_HEIGHT = 32
export const VIEW_CONTROLS_GAP = 6

// The rectangle in the canvas's bottom-right corner that the overview (the view controls, and the minimap when
// shown) covers, with its margins to the canvas edges, in screen pixels. Fitting and focusing keep nodes clear
// of it, or the overview would take the pointer from their edges and resize grips.
export function overviewSize(minimap: boolean): Size {
  return {
    width: MINIMAP_MARGIN + MINIMAP_SIZE.width,
    height: MINIMAP_MARGIN + VIEW_CONTROLS_HEIGHT + (minimap ? VIEW_CONTROLS_GAP + MINIMAP_SIZE.height : 0)
  }
}

// The overview (plan §12): simplified node rectangles colored by entity type, agents tinted by their activity.
// Clicking or dragging moves the viewport there without recording a focus move.
export function CanvasMiniMap(): React.JSX.Element | null {
  const { minimap } = useSession()
  const runtimes = useStoreState((state) => state.runtimes)
  const flow = useReactFlow()

  const nodeClassName = useCallback(
    (node: EntityFlowNode): string => {
      const type = node.data.record.entityType
      const activity = runtimes.get(node.id)?.activity
      return ['minimap-node', `minimap-node--${type}`, activity ? `minimap-node--activity-${activity}` : ''].filter(Boolean).join(' ')
    },
    [runtimes]
  )

  if (!minimap) return null
  return (
    <MiniMap<EntityFlowNode>
      className="canvas-minimap"
      style={{ ...MINIMAP_SIZE, margin: MINIMAP_MARGIN }}
      position="bottom-right"
      ariaLabel="Minimap"
      pannable
      nodeClassName={nodeClassName}
      nodeBorderRadius={6}
      onClick={(_event, position) => {
        void flow.setCenter(position.x, position.y, { zoom: flow.getZoom() })
      }}
    />
  )
}
