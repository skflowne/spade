import type { Canvas, CanvasNode, Point, Rect, Size } from './domain'
import type { EntityDefinition, EntityRegistry } from './entities'
import { indexTree } from './tree'

// Default placement (plan §8). Automatic layout only chooses where new nodes start; it never moves a node.

export const SIBLING_SPACING = 96
export const PARENT_CHILD_SPACING = 160
export const TREE_SPACING = 240
// Footprint of a node whose entity type is not registered, so it still reserves space.
export const UNKNOWN_ENTITY_SIZE: Size = { width: 320, height: 200 }
// An open side drawer, as `.spade-node__drawer` (app.css) draws it: past the node's right edge, at the node's height.
export const DRAWER_GAP = 6
export const DRAWER_WIDTH = 360
export const DRAWER_MIN_HEIGHT = 320

type SizeSource = Pick<EntityDefinition, 'defaultSize'> | null
type PresentationSource = Pick<EntityDefinition, 'defaultSize' | 'collapsedSize'> | null

// The expanded footprint placement reserves, whatever the node's collapsed state.
export function reservedSize(node: Pick<CanvasNode, 'size'>, definition: SizeSource): Size {
  return node.size ?? definition?.defaultSize ?? UNKNOWN_ENTITY_SIZE
}

// The size the node is drawn at.
export function presentedSize(node: Pick<CanvasNode, 'size' | 'collapsed'>, definition: PresentationSource): Size {
  if (node.collapsed) return definition?.collapsedSize ?? reservedSize(node, definition)
  return reservedSize(node, definition)
}

export function reservedRect(node: Pick<CanvasNode, 'size' | 'position'>, definition: SizeSource): Rect {
  return { ...node.position, ...reservedSize(node, definition) }
}

// Beside the node's expanded footprint, so expanding a collapsed node never pushes its drawer onto a neighbour.
function drawerRect(nodeRect: Rect): Rect {
  return {
    x: nodeRect.x + nodeRect.width + DRAWER_GAP,
    y: nodeRect.y,
    width: DRAWER_WIDTH,
    height: Math.max(nodeRect.height, DRAWER_MIN_HEIGHT)
  }
}

// A rectangle a new node must keep at least `clearance` away from on both axes.
export type PlacementObstacle = { rect: Rect; clearance: number }

function collides(position: Point, size: Size, obstacle: PlacementObstacle): boolean {
  const { rect, clearance } = obstacle
  return (
    position.x < rect.x + rect.width + clearance &&
    position.x + size.width + clearance > rect.x &&
    position.y < rect.y + rect.height + clearance &&
    position.y + size.height + clearance > rect.y
  )
}

// The nearest position at or to the right of `start`, in the same row, that collides with no obstacle.
export function firstFreeSlotRight(start: Point, size: Size, obstacles: readonly PlacementObstacle[]): Point {
  let x = start.x
  for (;;) {
    const blocking = obstacles.filter((obstacle) => collides({ x, y: start.y }, size, obstacle))
    if (blocking.length === 0) return { x, y: start.y }
    // Every x between here and the rightmost blocking edge still collides with that obstacle.
    x = Math.max(...blocking.map(({ rect, clearance }) => rect.x + rect.width + clearance))
  }
}

// The nearest position at or below `start`, in the same column, that collides with no obstacle.
function firstFreeSlotDown(start: Point, size: Size, obstacles: readonly PlacementObstacle[]): Point {
  let y = start.y
  for (;;) {
    const blocking = obstacles.filter((obstacle) => collides({ x: start.x, y }, size, obstacle))
    if (blocking.length === 0) return { x: start.x, y }
    y = Math.max(...blocking.map(({ rect, clearance }) => rect.y + rect.height + clearance))
  }
}

// Trees sit side by side: a new root goes to the right of all existing content, top-aligned with it.
export function placeRoot(input: { occupied: readonly Rect[]; size: Size }): Point {
  if (input.occupied.length === 0) return { x: 0, y: 0 }
  const right = Math.max(...input.occupied.map((rect) => rect.x + rect.width))
  const top = Math.min(...input.occupied.map((rect) => rect.y))
  return { x: right + TREE_SPACING, y: top }
}

// Trees grow downward: a child goes below its parent, after the earlier siblings' subtrees in the same row. A
// taken slot slides right along the row or down its column, whichever free slot is nearer: sliding only right
// sends a child under a node with a neighbouring tree beside it far past that tree.
export function placeChild(input: {
  parent: Rect
  // Bounding rectangles of the parent's existing children's subtrees.
  earlierSubtrees: readonly Rect[]
  size: Size
  obstacles: readonly PlacementObstacle[]
}): Point {
  const y = input.parent.y + input.parent.height + PARENT_CHILD_SPACING
  const x =
    input.earlierSubtrees.length === 0
      ? input.parent.x
      : Math.max(...input.earlierSubtrees.map((rect) => rect.x + rect.width)) + SIBLING_SPACING
  const right = firstFreeSlotRight({ x, y }, input.size, input.obstacles)
  const down = firstFreeSlotDown({ x, y }, input.size, input.obstacles)
  return down.y - y < right.x - x ? down : right
}

function boundingRect(rects: readonly Rect[]): Rect {
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  const right = Math.max(...rects.map((rect) => rect.x + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// Where a new node of `size` starts: as the next child of `parentId`, or as a new root when it is null.
// `openDrawers`: nodes whose side drawer is open, a session-only renderer state the caller passes in.
export function placeNode(
  canvas: Canvas,
  entities: EntityRegistry,
  placement: { parentId: string | null; size: Size; openDrawers?: readonly string[] }
): Point {
  const definitionOf = (node: CanvasNode): SizeSource =>
    entities.has(node.entityType) ? entities.resolve(node.entityType) : null
  const rects = new Map(canvas.nodes.map((node) => [node.id, reservedRect(node, definitionOf(node))]))
  const archived = new Set(canvas.nodes.filter((node) => node.archived).map((node) => node.id))
  const drawers = new Set(placement.openDrawers)
  // Everything a node keeps new nodes out of: itself and its open drawer. Archived nodes reserve nothing.
  const occupiedBy = (id: string): Rect[] => {
    if (archived.has(id)) return []
    const rect = rects.get(id)!
    return drawers.has(id) ? [rect, drawerRect(rect)] : [rect]
  }

  if (placement.parentId === null) {
    return placeRoot({ occupied: canvas.nodes.flatMap((node) => occupiedBy(node.id)), size: placement.size })
  }

  const parentRect = rects.get(placement.parentId)
  if (!parentRect) throw new Error(`Unknown parent node: ${placement.parentId}`)

  const tree = indexTree(canvas)
  const earlierSubtrees = tree
    .childrenOf(placement.parentId)
    .map((childId) => tree.branchOf(childId).flatMap(occupiedBy))
    .filter((branch) => branch.length > 0)
    .map(boundingRect)

  const treeRoot = tree.rootOf(placement.parentId)
  const obstacles = canvas.nodes.flatMap((node) => {
    const clearance = tree.rootOf(node.id) === treeRoot ? SIBLING_SPACING : TREE_SPACING
    return occupiedBy(node.id).map((rect) => ({ rect, clearance }))
  })

  return placeChild({ parent: parentRect, earlierSubtrees, size: placement.size, obstacles })
}
