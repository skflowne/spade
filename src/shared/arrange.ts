import type { Rect } from './domain'

// Arranging the nodes the user selected (plan §8): one explicit request that moves, or for `same-size` resizes,
// exactly the nodes it names. Placement (layout.ts) never moves a node; this only runs when the user asks.

export const ARRANGEMENTS = [
  'align-left',
  'align-horizontal-centers',
  'align-right',
  'align-top',
  'align-vertical-centers',
  'align-bottom',
  'distribute-horizontal',
  'distribute-vertical',
  'tidy-grid',
  'tidy-column',
  'same-size'
] as const

export type Arrangement = (typeof ARRANGEMENTS)[number]

// The space tidying leaves between nodes, and the space distributing falls back to when the nodes do not fit
// between the two outer ones.
export const ARRANGE_GAP = 48

export type ArrangedRect = Rect & { id: string }

type Axis = { start: 'x' | 'y'; extent: 'width' | 'height'; across: 'x' | 'y' }
const HORIZONTAL: Axis = { start: 'x', extent: 'width', across: 'y' }
const VERTICAL: Axis = { start: 'y', extent: 'height', across: 'x' }

// The arranged rectangles, in the input's order, with whole-pixel positions. Positions change for every
// arrangement except `same-size`, which changes only sizes: every rectangle takes the largest width and the
// largest height among them.
export function arrangeRects(rects: readonly ArrangedRect[], arrangement: Arrangement): ArrangedRect[] {
  if (rects.length === 0) return []
  const bounds = boundingRect(rects)
  const right = bounds.x + bounds.width
  const bottom = bounds.y + bounds.height
  switch (arrangement) {
    case 'align-left':
      return rects.map((rect) => moved(rect, bounds.x, rect.y))
    case 'align-horizontal-centers':
      return rects.map((rect) => moved(rect, bounds.x + (bounds.width - rect.width) / 2, rect.y))
    case 'align-right':
      return rects.map((rect) => moved(rect, right - rect.width, rect.y))
    case 'align-top':
      return rects.map((rect) => moved(rect, rect.x, bounds.y))
    case 'align-vertical-centers':
      return rects.map((rect) => moved(rect, rect.x, bounds.y + (bounds.height - rect.height) / 2))
    case 'align-bottom':
      return rects.map((rect) => moved(rect, rect.x, bottom - rect.height))
    case 'distribute-horizontal':
      return distribute(rects, HORIZONTAL)
    case 'distribute-vertical':
      return distribute(rects, VERTICAL)
    case 'tidy-grid':
      return grid(rects, bounds, Math.ceil(Math.sqrt(rects.length)))
    case 'tidy-column':
      return grid(rects, bounds, 1)
    case 'same-size': {
      const width = Math.max(...rects.map((rect) => rect.width))
      const height = Math.max(...rects.map((rect) => rect.height))
      return rects.map((rect) => ({ ...rect, width, height }))
    }
  }
}

function moved(rect: ArrangedRect, x: number, y: number): ArrangedRect {
  return { ...rect, x: Math.round(x), y: Math.round(y) }
}

function boundingRect(rects: readonly Rect[]): Rect {
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// Indices of `rects` sorted by `compare`, ties kept in input order.
function sortedIndices(rects: readonly ArrangedRect[], compare: (a: ArrangedRect, b: ArrangedRect) => number): number[] {
  return rects.map((_, index) => index).sort((a, b) => compare(rects[a], rects[b]) || a - b)
}

// In order of their leading edge along the axis, the first and last nodes stay where they are and the others
// are spaced evenly between them; the cross axis is untouched. When the nodes do not fit between those two,
// they are laid out ARRANGE_GAP apart from the first one instead.
function distribute(rects: readonly ArrangedRect[], axis: Axis): ArrangedRect[] {
  const { start, extent, across } = axis
  const order = sortedIndices(rects, (a, b) => a[start] - b[start] || a[across] - b[across])
  const first = rects[order[0]]
  const last = rects[order[order.length - 1]]
  const total = rects.reduce((sum, rect) => sum + rect[extent], 0)
  const even = order.length < 2 ? 0 : (last[start] + last[extent] - first[start] - total) / (order.length - 1)
  const gap = even >= 0 ? even : ARRANGE_GAP
  const result = [...rects]
  let position = first[start]
  for (const index of order) {
    const rect = rects[index]
    result[index] = start === 'x' ? moved(rect, position, rect.y) : moved(rect, rect.x, position)
    position += rect[extent] + gap
  }
  return result
}

// Rows of `columns` nodes in reading order (top to bottom, then left to right), from the selection's top-left
// corner. Each column is as wide as its widest node and each row as tall as its tallest, ARRANGE_GAP apart.
function grid(rects: readonly ArrangedRect[], bounds: Rect, columns: number): ArrangedRect[] {
  const order = sortedIndices(rects, (a, b) => a.y - b.y || a.x - b.x)
  const widths: number[] = []
  const heights: number[] = []
  order.forEach((index, slot) => {
    const column = slot % columns
    const row = Math.floor(slot / columns)
    widths[column] = Math.max(widths[column] ?? 0, rects[index].width)
    heights[row] = Math.max(heights[row] ?? 0, rects[index].height)
  })
  const lefts = offsets(widths, bounds.x)
  const tops = offsets(heights, bounds.y)
  const result = [...rects]
  order.forEach((index, slot) => {
    result[index] = moved(rects[index], lefts[slot % columns], tops[Math.floor(slot / columns)])
  })
  return result
}

function offsets(extents: readonly number[], origin: number): number[] {
  const starts: number[] = []
  let position = origin
  for (const extent of extents) {
    starts.push(position)
    position += extent + ARRANGE_GAP
  }
  return starts
}
