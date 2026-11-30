import { expect, test } from '@playwright/test'
import { ARRANGE_GAP, ARRANGEMENTS, arrangeRects, type ArrangedRect } from '../../src/shared/arrange'

// Expected coordinates are worked out by hand from these rectangles, not read from the code under test.
const rect = (id: string, x: number, y: number, width: number, height: number): ArrangedRect =>
  Object.freeze({ id, x, y, width, height })

// Bounds: x 0 to 260, y 0 to 190.
const a = rect('a', 0, 0, 100, 50)
const b = rect('b', 200, 30, 60, 80)
const c = rect('c', 90, 150, 120, 40)
const trio = Object.freeze([a, b, c])

const positions = (rects: ArrangedRect[]) => rects.map(({ id, x, y }) => ({ id, x, y }))

test('the arrangement gap matches the plan', () => {
  expect(ARRANGE_GAP).toBe(48)
})

test('aligning lines up one edge or center with the selection bounds, keeping the other axis', () => {
  expect(positions(arrangeRects(trio, 'align-left'))).toEqual([
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 0, y: 30 },
    { id: 'c', x: 0, y: 150 }
  ])
  expect(positions(arrangeRects(trio, 'align-right'))).toEqual([
    { id: 'a', x: 160, y: 0 },
    { id: 'b', x: 200, y: 30 },
    { id: 'c', x: 140, y: 150 }
  ])
  expect(positions(arrangeRects(trio, 'align-horizontal-centers'))).toEqual([
    { id: 'a', x: 80, y: 0 },
    { id: 'b', x: 100, y: 30 },
    { id: 'c', x: 70, y: 150 }
  ])
  expect(positions(arrangeRects(trio, 'align-top'))).toEqual([
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 200, y: 0 },
    { id: 'c', x: 90, y: 0 }
  ])
  expect(positions(arrangeRects(trio, 'align-bottom'))).toEqual([
    { id: 'a', x: 0, y: 140 },
    { id: 'b', x: 200, y: 110 },
    { id: 'c', x: 90, y: 150 }
  ])
  expect(positions(arrangeRects(trio, 'align-vertical-centers'))).toEqual([
    { id: 'a', x: 0, y: 70 },
    { id: 'b', x: 200, y: 55 },
    { id: 'c', x: 90, y: 75 }
  ])
})

test('distributing keeps the outer nodes and spaces the others evenly between them, in order along the axis', () => {
  // Listed out of order: the order along the axis decides who is first and last.
  const row = [rect('far', 500, 7, 100, 10), rect('near', 0, 3, 100, 10), rect('mid', 150, 5, 50, 10)]
  expect(positions(arrangeRects(row, 'distribute-horizontal'))).toEqual([
    { id: 'far', x: 500, y: 7 },
    { id: 'near', x: 0, y: 3 },
    { id: 'mid', x: 275, y: 5 }
  ])

  const column = [rect('top', 4, 0, 10, 100), rect('mid', 8, 40, 10, 50), rect('bottom', 2, 500, 10, 100)]
  expect(positions(arrangeRects(column, 'distribute-vertical'))).toEqual([
    { id: 'top', x: 4, y: 0 },
    { id: 'mid', x: 8, y: 275 },
    { id: 'bottom', x: 2, y: 500 }
  ])
})

test('distributing rounds to whole pixels and leaves the last node exactly in place', () => {
  // 501 of span, 250 of nodes: two gaps of 125.5.
  const row = [rect('d', 0, 0, 100, 10), rect('e', 120, 0, 50, 10), rect('f', 401, 0, 100, 10)]
  expect(positions(arrangeRects(row, 'distribute-horizontal')).map(({ x }) => x)).toEqual([0, 226, 401])
})

test('nodes that do not fit between the outer two are distributed one gap apart from the first', () => {
  // By left edge: a (0), c (90), b (200). Their widths (280) exceed the span from a to b's right edge (260).
  expect(positions(arrangeRects(trio, 'distribute-horizontal'))).toEqual([
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 316, y: 30 },
    { id: 'c', x: 148, y: 150 }
  ])
  // Two overlapping nodes are pulled apart; two apart already stay.
  expect(positions(arrangeRects([rect('l', 0, 0, 100, 10), rect('r', 60, 0, 100, 10)], 'distribute-horizontal'))).toEqual([
    { id: 'l', x: 0, y: 0 },
    { id: 'r', x: 148, y: 0 }
  ])
  expect(positions(arrangeRects([rect('l', 0, 0, 100, 10), rect('r', 300, 0, 100, 10)], 'distribute-horizontal'))).toEqual([
    { id: 'l', x: 0, y: 0 },
    { id: 'r', x: 300, y: 0 }
  ])
})

// Reading order (top, then left): t, p, q, s, r.
const scattered = Object.freeze([
  rect('p', 500, 0, 100, 50),
  rect('q', 0, 10, 200, 60),
  rect('r', 300, 400, 80, 100),
  rect('s', 100, 300, 150, 30),
  rect('t', 50, 0, 120, 90)
])

test('tidying as a grid lays the nodes out in reading order, as many columns as the square root rounds up to', () => {
  // Three columns, 150, 100, and 200 wide; two rows, 90 and 100 tall; 48 apart, from the top-left (0, 0).
  expect(positions(arrangeRects(scattered, 'tidy-grid'))).toEqual([
    { id: 'p', x: 198, y: 0 },
    { id: 'q', x: 346, y: 0 },
    { id: 'r', x: 198, y: 138 },
    { id: 's', x: 0, y: 138 },
    { id: 't', x: 0, y: 0 }
  ])
})

test('tidying as a column stacks the nodes top to bottom at the left edge, one gap apart', () => {
  expect(positions(arrangeRects(scattered, 'tidy-column'))).toEqual([
    { id: 'p', x: 0, y: 138 },
    { id: 'q', x: 0, y: 236 },
    { id: 'r', x: 0, y: 422 },
    { id: 's', x: 0, y: 344 },
    { id: 't', x: 0, y: 0 }
  ])
})

test('same size gives every node the largest width and the largest height, without moving any', () => {
  expect(arrangeRects(scattered, 'same-size')).toEqual(
    scattered.map(({ id, x, y }) => ({ id, x, y, width: 200, height: 100 }))
  )
})

test('only positions change for every other arrangement, and nothing at all for one node or none', () => {
  for (const arrangement of ARRANGEMENTS) {
    if (arrangement !== 'same-size') {
      expect(arrangeRects(scattered, arrangement).map(({ id, width, height }) => ({ id, width, height }))).toEqual(
        scattered.map(({ id, width, height }) => ({ id, width, height }))
      )
    }
    expect(arrangeRects([a], arrangement)).toEqual([a])
    expect(arrangeRects([], arrangement)).toEqual([])
  }
})
