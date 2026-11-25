import type { Rect, Size, Viewport } from '../../../shared/domain'

// readable: 100% unless the node does not fit (plan §8, viewport on spawn).
// fit: the whole node, as large as the screen allows.
// full-height: the node's height fills the screen even when its width overflows (plan §6).
export type FocusMode = 'readable' | 'fit' | 'full-height'

export type ZoomLimits = { minZoom: number; maxZoom: number }

// Screen pixels kept free around a focused node.
export const FOCUS_MARGIN = 16

// The screen rectangles an overlay in the bottom-right corner (the overview) leaves free, in screen pixels: the
// full width above it, then the full height beside it. Without an overlay, the whole screen.
export function freeAreas(screen: Size, corner: Size = { width: 0, height: 0 }): Rect[] {
  const whole = { x: 0, y: 0, width: Math.max(1, screen.width), height: Math.max(1, screen.height) }
  if (corner.width <= 0 || corner.height <= 0) return [whole]
  return [
    { ...whole, height: Math.max(1, screen.height - corner.height) },
    { ...whole, width: Math.max(1, screen.width - corner.width) }
  ]
}

function room(area: Rect): Size {
  return { width: Math.max(1, area.width - 2 * FOCUS_MARGIN), height: Math.max(1, area.height - 2 * FOCUS_MARGIN) }
}

function wantedZoom(rect: Rect, area: Rect, mode: FocusMode): number {
  const space = room(area)
  const fitZoom = Math.min(space.width / rect.width, space.height / rect.height)
  return mode === 'readable' ? Math.min(1, fitZoom) : mode === 'fit' ? fitZoom : space.height / rect.height
}

// Centers the node in the free area that shows it largest, so it is legible without rearranging anything. On a
// tie the full-width area wins.
export function focusViewport(rect: Rect, screen: Size, mode: FocusMode, limits: ZoomLimits, corner?: Size): Viewport {
  let best: { area: Rect; zoom: number } | null = null
  for (const area of freeAreas(screen, corner)) {
    const zoom = wantedZoom(rect, area, mode)
    if (best === null || zoom > best.zoom) best = { area, zoom }
  }
  const { area } = best!
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, best!.zoom))
  const centerX = rect.x + rect.width / 2
  const centerY = rect.y + rect.height / 2
  return { x: area.x + area.width / 2 - centerX * zoom, y: area.y + area.height / 2 - centerY * zoom, zoom }
}

// Readable focus: the node keeps its top-left corner and takes the size of the largest free area, less the
// margins, so it fills that area at 100% zoom. Never smaller than `minSize`.
export function readableRect(rect: Rect, screen: Size, minSize: Size, corner?: Size): Rect {
  const largest = freeAreas(screen, corner).reduce((best, area) =>
    area.width * area.height > best.width * best.height ? area : best
  )
  const space = room(largest)
  return {
    x: rect.x,
    y: rect.y,
    width: Math.max(minSize.width, Math.floor(space.width)),
    height: Math.max(minSize.height, Math.floor(space.height))
  }
}
