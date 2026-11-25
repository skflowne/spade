import type { ComponentType } from 'react'
import type { PanelId } from './CanvasContext'
import { CanvasMiniMap } from './overview/CanvasMiniMap'
import { ViewControls } from './overview/ViewControls'
import { ActivityPanel } from './panels/ActivityPanel'
import { ArchivedCount, ArchivedPanel } from './panels/ArchivedPanel'

// Extension points of the project canvas, for features layered on top of the shell. Components render inside
// the canvas's React Flow provider, so they may use React Flow hooks, the canvas context hooks, and the store hooks.

export type CanvasSidePanel = {
  id: PanelId
  // The text of its entries in the sidebar and the canvas menu, and the toggle's accessible name.
  label: string
  Panel: ComponentType
  // A short count next to the sidebar entry's label.
  Badge?: ComponentType
}

// One side panel is open at a time, in the region at the right edge of the canvas. The canvas's section of the
// sidebar toggles them, and the empty-canvas menu opens them.
export const canvasSidePanels: CanvasSidePanel[] = [
  { id: 'activity', label: 'Activity', Panel: ActivityPanel },
  { id: 'archived', label: 'Archived', Panel: ArchivedPanel, Badge: ArchivedCount }
]

// Rendered inside the React Flow element itself (e.g. <MiniMap />, <Panel />), after the background.
export const canvasOverlays: ComponentType[] = [CanvasMiniMap, ViewControls]
