import { expect, test } from '@playwright/test'
import { createBuiltinEntityRegistry, noteEntity } from '../../src/shared/builtinEntities'
import {
  DOMAIN_RECORD_VERSION,
  createEmptyCanvas,
  type Canvas,
  type CanvasEdge,
  type CanvasNode,
  type Point
} from '../../src/shared/domain'
import {
  DRAWER_GAP,
  DRAWER_MIN_HEIGHT,
  DRAWER_WIDTH,
  PARENT_CHILD_SPACING,
  SIBLING_SPACING,
  TREE_SPACING,
  UNKNOWN_ENTITY_SIZE,
  placeNode,
  presentedSize,
  reservedSize
} from '../../src/shared/layout'

const at = '2026-01-01T00:00:00.000Z'
const entities = createBuiltinEntityRegistry()
// Built-in sizes, restated so expected coordinates are computed by hand rather than read from the code.
const NOTE = { width: 320, height: 200 }
const AGENT = { width: 640, height: 720 }

type Spec = { id: string; at: Point; type?: string; parent?: string } & Pick<
  Partial<CanvasNode>,
  'collapsed' | 'branchCollapsed' | 'archived' | 'size'
>

function canvasOf(...specs: Spec[]): Canvas {
  const nodes: CanvasNode[] = specs.map(({ id, at: position, type, collapsed, branchCollapsed, archived, size }) => ({
    version: DOMAIN_RECORD_VERSION,
    id,
    entityType: type ?? 'note',
    entityVersion: 1,
    title: id,
    position,
    ...(size ? { size } : {}),
    collapsed: collapsed ?? false,
    branchCollapsed: branchCollapsed ?? false,
    archived: archived ?? false,
    projectId: 'project',
    groupId: null,
    workspaceId: null,
    config: {},
    resourceRef: null,
    createdAt: at,
    updatedAt: at
  }))
  const edges: CanvasEdge[] = specs
    .filter((spec) => spec.parent)
    .map((spec) => ({
      version: DOMAIN_RECORD_VERSION,
      id: `edge-${spec.id}`,
      fromNodeId: spec.parent!,
      toNodeId: spec.id,
      relation: 'child',
      origin: 'spawned',
      createdAt: at
    }))
  return { ...createEmptyCanvas('project'), nodes, edges }
}

test('spacing constants match the plan', () => {
  expect(SIBLING_SPACING).toBe(96)
  expect(PARENT_CHILD_SPACING).toBe(160)
  expect(TREE_SPACING).toBe(240)
})

test('reserved size is the expanded footprint; presented size follows the collapsed state', () => {
  const collapsed = { collapsed: true, size: undefined }
  expect(reservedSize(collapsed, noteEntity)).toEqual({ width: 320, height: 200 })
  expect(presentedSize(collapsed, noteEntity)).toEqual({ width: 320, height: 96 })

  const resized = { collapsed: false, size: { width: 500, height: 300 } }
  expect(reservedSize(resized, noteEntity)).toEqual({ width: 500, height: 300 })
  expect(presentedSize(resized, noteEntity)).toEqual({ width: 500, height: 300 })
  expect(presentedSize({ ...resized, collapsed: true }, noteEntity)).toEqual({ width: 320, height: 96 })

  expect(reservedSize({ size: undefined }, null)).toEqual(UNKNOWN_ENTITY_SIZE)
})

test('the first root of an empty canvas goes to the origin', () => {
  expect(placeNode(createEmptyCanvas('project'), entities, { parentId: null, size: NOTE })).toEqual({ x: 0, y: 0 })
})

test('a new root goes beside all existing content, top-aligned, one tree spacing to the right', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 100, y: 50 } },
    { id: 'b', at: { x: 100, y: 410 }, parent: 'a', type: 'agent' },
    { id: 'c', at: { x: 300, y: -20 } },
    { id: 'z', at: { x: 4000, y: -900 }, archived: true }
  )
  // Rightmost edge: agent b at 100 + 640 = 740. Topmost: c at -20. Archived z reserves nothing.
  expect(placeNode(canvas, entities, { parentId: null, size: NOTE })).toEqual({ x: 740 + 240, y: -20 })
})

test('a first child goes below its parent, left-aligned', () => {
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 } })
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 0, y: 200 + 160 })
})

test('siblings line up left to right in creation order', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 }, type: 'agent' },
    { id: 'b', at: { x: 0, y: 880 }, parent: 'a' },
    { id: 'c', at: { x: 416, y: 880 }, parent: 'a' }
  )
  // Agent parent is 720 tall; the row starts at 720 + 160. c ends at 416 + 320.
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 416 + 320 + 96, y: 880 })
})

test('three children spawned in turn form one row below the parent, clear of earlier subtrees', () => {
  let canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 } })
  const spawn = (id: string, parent: string, type = 'note'): Point => {
    const size = type === 'agent' ? AGENT : NOTE
    const position = placeNode(canvas, entities, { parentId: parent, size })
    const node = canvasOf({ id, at: position, type, parent })
    canvas = { ...canvas, nodes: [...canvas.nodes, ...node.nodes], edges: [...canvas.edges, ...node.edges] }
    return position
  }
  const first = spawn('b1', 'a')
  // The first child grows its own subtree before its siblings arrive: an agent below it, then a note beside that.
  spawn('b1-x', 'b1', 'agent')
  spawn('b1-y', 'b1')
  const second = spawn('b2', 'a')
  const third = spawn('b3', 'a')

  expect(first).toEqual({ x: 0, y: 360 })
  // b1's subtree reaches b1-y at x 640 + 96, 320 wide: the second sibling starts past it.
  expect(second).toEqual({ x: 640 + 96 + 320 + 96, y: 360 })
  expect(third).toEqual({ x: second.x + 320 + 96, y: 360 })
})

test('placement reserves the extent of earlier siblings subtrees', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 } },
    { id: 'b', at: { x: 0, y: 360 }, parent: 'a' },
    { id: 'c', at: { x: 0, y: 720 }, parent: 'b', type: 'agent' }
  )
  // b's subtree ends at the right edge of agent c (640), not at b's own right edge (320).
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 640 + 96, y: 360 })
})

test('collapsed and branch-hidden nodes reserve their expanded footprint', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 } },
    { id: 'b', at: { x: 0, y: 360 }, parent: 'a', collapsed: true, branchCollapsed: true },
    { id: 'c', at: { x: 0, y: 720 }, parent: 'b', size: { width: 500, height: 200 } }
  )
  // b presents collapsed and hides c, yet the next sibling still clears c's 500-wide footprint.
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 500 + 96, y: 360 })
})

test('archived nodes reserve nothing', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 } },
    { id: 'b', at: { x: 0, y: 360 }, parent: 'a', archived: true }
  )
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 0, y: 360 })
})

test('a taken slot moves right past a node of the same tree, keeping sibling spacing', () => {
  // The user moved t (a cousin in the same tree) to sit just right of the natural slot of a's first child.
  const canvas = canvasOf(
    { id: 'r', at: { x: 0, y: 0 } },
    { id: 'a', at: { x: 0, y: 360 }, parent: 'r' },
    { id: 's', at: { x: 1000, y: 360 }, parent: 'r' },
    { id: 't', at: { x: 250, y: 720 }, parent: 's', size: { width: 320, height: 1000 } }
  )
  // Natural slot: (0, 360 + 200 + 160). t sits at x 250 < 0 + 320 + 96. Past it: 666 right, or 1096 down.
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 250 + 320 + 96, y: 720 })
})

test('a taken slot moves right past another tree, keeping tree spacing', () => {
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 } }, { id: 'other', at: { x: 400, y: 360 }, size: { width: 320, height: 1000 } })
  // Natural slot (0, 360) is 80 left of another tree's root; it needs 240 of clearance. Past it: 960 right, or
  // 1240 down.
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 400 + 320 + 240, y: 360 })
})

test('a taken slot moves down instead when that is nearer', () => {
  // Another tree's agent sits beside the parent, top-aligned: its tree spacing reaches over the first row of
  // children. Sliding right would cross that whole tree; just below its spacing the column is free.
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 }, type: 'agent' }, { id: 'other', at: { x: 700, y: 0 }, type: 'agent' })
  const image = { width: 560, height: 240 }
  expect(placeNode(canvas, entities, { parentId: 'a', size: image })).toEqual({ x: 0, y: 720 + 240 })
})

test('another tree beyond tree spacing does not displace the natural slot', () => {
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 } }, { id: 'other', at: { x: 320 + 240, y: 360 } })
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({ x: 0, y: 360 })
})

test('skips several obstacles in a row to the nearest free slot on the right', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 } },
    { id: 'o1', at: { x: 100, y: 360 }, size: { width: 320, height: 2000 } },
    { id: 'o2', at: { x: 500, y: 700 }, type: 'agent' },
    { id: 'far', at: { x: 5000, y: 360 } }
  )
  // o1 pushes to 100+320+240 = 660, where o2 (spans x 500..1140, y 700..1420) collides; next is 1140+240.
  // Down, o1 alone is 2000 + 240 away.
  expect(placeNode(canvas, entities, { parentId: 'a', size: { width: 320, height: 500 } })).toEqual({
    x: 1140 + 240,
    y: 360
  })
})

test('nodes of unregistered entity types still reserve space', () => {
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 }, type: 'legacy' })
  expect(placeNode(canvas, entities, { parentId: 'a', size: NOTE })).toEqual({
    x: 0,
    y: UNKNOWN_ENTITY_SIZE.height + 160
  })
  expect(placeNode(canvas, entities, { parentId: null, size: AGENT })).toEqual({
    x: UNKNOWN_ENTITY_SIZE.width + 240,
    y: 0
  })
})

test('drawer constants match the drawer the canvas draws', () => {
  expect(DRAWER_GAP).toBe(6)
  expect(DRAWER_WIDTH).toBe(360)
  expect(DRAWER_MIN_HEIGHT).toBe(320)
})

// An open side drawer hangs right of its node: 6 past the node's right edge, 360 wide, at least 320 tall.
const DRAWER_EXTENT = 6 + 360

test('a later sibling starts past an earlier sibling open drawer', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 }, type: 'agent' },
    { id: 'b', at: { x: 0, y: 880 }, parent: 'a', type: 'agent' }
  )
  expect(placeNode(canvas, entities, { parentId: 'a', size: AGENT })).toEqual({ x: 640 + 96, y: 880 })
  expect(placeNode(canvas, entities, { parentId: 'a', size: AGENT, openDrawers: ['b'] })).toEqual({
    x: 640 + DRAWER_EXTENT + 96,
    y: 880
  })
})

test('a new root starts past the open drawer of the rightmost node', () => {
  const canvas = canvasOf({ id: 'a', at: { x: 0, y: 0 }, type: 'agent' })
  expect(placeNode(canvas, entities, { parentId: null, size: AGENT, openDrawers: ['a'] })).toEqual({
    x: 640 + DRAWER_EXTENT + 240,
    y: 0
  })
})

test('a slot under an open drawer of another branch slides right past it', () => {
  // A cousin's drawer reaches over the natural slot of b's first child; the cousin itself does not.
  const canvas = canvasOf(
    { id: 'r', at: { x: 0, y: 0 }, type: 'agent' },
    { id: 'b', at: { x: 0, y: 880 }, parent: 'r' },
    { id: 'c', at: { x: -1100, y: 1400 }, parent: 'r', type: 'agent' }
  )
  // Natural slot: (0, 880 + 200 + 160). c's drawer spans x -454..-94, y 1400..2120: within sibling spacing.
  expect(placeNode(canvas, entities, { parentId: 'b', size: NOTE })).toEqual({ x: 0, y: 1240 })
  expect(placeNode(canvas, entities, { parentId: 'b', size: NOTE, openDrawers: ['c'] })).toEqual({
    x: -1100 + 640 + DRAWER_EXTENT + 96,
    y: 1240
  })
})

test('an open drawer is as tall as its node expanded footprint, and at least its minimum height', () => {
  // Another tree's collapsed agent presents 96 tall; its drawer grows with it to 720 once expanded.
  const collapsed = canvasOf(
    { id: 'r', at: { x: 0, y: 0 }, type: 'agent' },
    { id: 'a', at: { x: -1100, y: 200 }, type: 'agent', collapsed: true }
  )
  // Natural slot (0, 880) is clear of the drawer's minimum height (200 + 320 + 240) but not of its expanded one.
  expect(placeNode(collapsed, entities, { parentId: 'r', size: NOTE, openDrawers: ['a'] })).toEqual({
    x: -1100 + 640 + DRAWER_EXTENT + 240,
    y: 880
  })

  // A 100-tall node's drawer is still 320 tall: a wide first child clears it, below it rather than 1102 right.
  const short = canvasOf({ id: 'r', at: { x: 0, y: 0 }, type: 'agent', size: { width: 640, height: 100 } })
  const wide = { width: 700, height: 200 }
  expect(placeNode(short, entities, { parentId: 'r', size: wide })).toEqual({ x: 0, y: 260 })
  expect(placeNode(short, entities, { parentId: 'r', size: wide, openDrawers: ['r'] })).toEqual({ x: 0, y: 320 + 96 })
})

test('closed drawers, unknown ids, and drawers of archived nodes reserve nothing', () => {
  const canvas = canvasOf(
    { id: 'a', at: { x: 0, y: 0 }, type: 'agent' },
    { id: 'b', at: { x: 0, y: 880 }, parent: 'a', type: 'agent', archived: true }
  )
  expect(placeNode(canvas, entities, { parentId: null, size: NOTE, openDrawers: ['gone', 'b'] })).toEqual({ x: 640 + 240, y: 0 })
})
