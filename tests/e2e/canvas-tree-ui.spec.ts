import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { indexTree } from '../../src/shared/tree'
import { installAgentScript, setProviders } from './agent-harness'
import {
  bodyRenders,
  canvasNode,
  canvasSidebar,
  countBodyRenders,
  createNoteFromCanvasMenu,
  emptyCanvasSpot,
  execute,
  expectCenteredInView,
  expectNoNotice,
  fitAll,
  heldCanvasCommands,
  holdCanvasCommands,
  launch,
  nodeBody,
  nodeHeader,
  nodeIdByTitle,
  nodeMenu,
  openCanvasMenu,
  openNewNodeDialog,
  openProjectFromSidebar,
  readCanvas,
  recordCanvasCommands,
  recordedCanvasCommands,
  releaseCanvasCommands,
  renderedViewport,
  scratchDirectory,
  type Spade
} from './ui-harness'

let scratch: string

test.beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'spade-canvas-ui-'))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function launchWithProject(userData?: string): Promise<Spade> {
  const spade = await launch(userData ?? (await scratchDirectory(scratch, 'user-data')))
  await openProjectFromSidebar(spade, await scratchDirectory(scratch, 'project'))
  await expect(spade.page.getByTestId('canvas')).toBeVisible()
  return spade
}

async function seedNote(page: Page, title: string, parentTitle?: string): Promise<string> {
  const node = { entityType: 'note', config: { body: `${title} text` }, title }
  const response = parentTitle
    ? await execute(page, { type: 'spawnChild', sourceNodeId: await nodeIdByTitle(page, parentTitle), node, origin: 'spawned' })
    : await execute(page, { type: 'startTree', node })
  if (!response.ok || !response.nodeId) throw new Error(JSON.stringify(response))
  await expect(canvasNode(page, title)).toBeVisible()
  return response.nodeId
}

async function parentTitleOf(page: Page, title: string): Promise<string | null> {
  const canvas = await readCanvas(page)
  const id = canvas.nodes.find((node) => node.title === title)!.id
  const parent = indexTree(canvas).parentOf(id)
  return parent === null ? null : canvas.nodes.find((node) => node.id === parent)!.title
}

async function spawnFrom(
  page: Page,
  sourceTitle: string,
  title: string,
  chooseTarget: (dialog: ReturnType<Page['getByRole']>) => Promise<void> = async () => {}
): Promise<void> {
  await fitAll(page)
  await nodeMenu(page, sourceTitle, 'Spawn connected…')
  const dialog = page.getByRole('dialog', { name: `Spawn from ${sourceTitle}` })
  await dialog.getByRole('radio', { name: 'Note' }).check()
  await dialog.getByLabel('Title', { exact: true }).fill(title)
  await chooseTarget(dialog)
  await page.getByRole('dialog', { name: `Spawn from ${sourceTitle}` }).getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
  await expect(canvasNode(page, title)).toBeVisible()
}

type Box = { x: number; y: number; width: number; height: number }

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

async function screenCenterOf(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('canvas').boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('spawns nodes with every target choice, readable and without overlap, and never moves a node the user placed', async () => {
  test.setTimeout(120_000)
  const spade = await launchWithProject()
  const { page } = spade
  try {
    await createNoteFromCanvasMenu(page, { title: 'Root A', body: 'The first tree' })

    // A user-initiated spawn centers the new node at 100%, in the area the minimap leaves free.
    await spawnFrom(page, 'Root A', 'Child 1')
    expect(await parentTitleOf(page, 'Child 1')).toBe('Root A')
    expect((await renderedViewport(page)).zoom).toBeCloseTo(1, 3)
    await expectCenteredInView(page, canvasNode(page, 'Child 1'))

    // Pick a node on the canvas.
    await spawnFrom(page, 'Child 1', 'Child 2', async (dialog) => {
      await dialog.getByRole('radio', { name: 'Pick a tree or node' }).check()
      await dialog.getByRole('button', { name: 'Pick on canvas' }).click()
      await expect(dialog).toBeHidden()
      await expect(page.getByTestId('picking-banner')).toBeVisible()
      await fitAll(page)
      await nodeHeader(page, 'Root A').click()
      await expect(page.getByTestId('picking-banner')).toBeHidden()
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('treeitem', { name: 'Root A', exact: true })).toHaveAttribute('aria-selected', 'true')
    })
    expect(await parentTitleOf(page, 'Child 2')).toBe('Root A')

    await spawnFrom(page, 'Child 2', 'Root B', async (dialog) => {
      await dialog.getByRole('radio', { name: 'Start a new tree' }).check()
    })
    expect(await parentTitleOf(page, 'Root B')).toBeNull()

    // Choose from the tree list and attach to that tree's root.
    await spawnFrom(page, 'Root B', 'Child 3', async (dialog) => {
      await dialog.getByRole('radio', { name: 'Pick a tree or node' }).check()
      await dialog.getByRole('treeitem', { name: 'Child 1', exact: true }).click()
      await dialog.getByRole('radio', { name: "Attach to its tree's root" }).check()
    })
    expect(await parentTitleOf(page, 'Child 3')).toBe('Root A')

    // Escape cancels picking and returns to the dialog.
    await fitAll(page)
    await nodeMenu(page, 'Root B', 'Spawn connected…')
    const dialog = page.getByRole('dialog', { name: 'Spawn from Root B' })
    await dialog.getByRole('radio', { name: 'Pick a tree or node' }).check()
    await dialog.getByRole('button', { name: 'Pick on canvas' }).click()
    await expect(page.getByTestId('picking-banner')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('picking-banner')).toBeHidden()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()

    await spawnFrom(page, 'Root B', 'Child B1')
    await spawnFrom(page, 'Child 1', 'Grandchild 1')
    for (const [source, title] of [
      ['Child 2', 'Extra 1'],
      ['Child 2', 'Extra 2'],
      ['Child 2', 'Extra 3'],
      ['Grandchild 1', 'Extra 4'],
      ['Grandchild 1', 'Extra 5'],
      ['Child 3', 'Extra 6'],
      ['Child B1', 'Extra 7']
    ]) {
      await spawnFrom(page, source, title)
    }
    await spawnFrom(page, 'Child 2', 'Root C', async (dialog) => {
      await dialog.getByRole('radio', { name: 'Start a new tree' }).check()
    })
    for (const title of ['Extra 8', 'Extra 9', 'Extra 10']) await spawnFrom(page, 'Root C', title)

    // Every node is readable at 100% and no two rendered nodes overlap.
    await page.getByRole('button', { name: 'Zoom to 100%' }).click()
    expect((await renderedViewport(page)).zoom).toBeCloseTo(1, 3)
    const titles = (await readCanvas(page)).nodes.map((node) => node.title)
    expect(titles).toHaveLength(18)
    const boxes: Box[] = []
    for (const title of titles) {
      const box = (await canvasNode(page, title).boundingBox())!
      expect(box.width).toBeGreaterThanOrEqual(319)
      expect(box.height).toBeGreaterThanOrEqual(199)
      boxes.push(box)
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(overlaps(boxes[i], boxes[j]), `${titles[i]} overlaps ${titles[j]}`).toBe(false)
      }
    }

    // Dragging by the header moves the node; dragging by the body does not.
    // Fit centers the node, far from the edges where a drag auto-pans the canvas.
    await fitAll(page)
    await nodeMenu(page, 'Child B1', 'Fit')
    const before = (await readCanvas(page)).nodes.find((node) => node.title === 'Child B1')!.position
    const zoom = (await renderedViewport(page)).zoom
    const header = (await nodeHeader(page, 'Child B1').boundingBox())!
    // Toward the middle of the canvas, away from the edges where a drag auto-pans.
    const offset = header.y > (await screenCenterOf(page)).y ? -120 : 120
    await page.mouse.move(header.x + 30, header.y + header.height / 2)
    await page.mouse.down()
    // Fine steps: React Flow starts the drag on the first move past its threshold, so the first step is not carried.
    await page.mouse.move(header.x + 30, header.y + header.height / 2 + offset / 2, { steps: 16 })
    await page.mouse.move(header.x + 30, header.y + header.height / 2 + offset, { steps: 16 })
    await page.mouse.up()
    // Within a few screen pixels of the pointer's travel.
    await expect
      .poll(async () => {
        const y = (await readCanvas(page)).nodes.find((node) => node.title === 'Child B1')!.position.y
        return Math.abs((y - before.y) * zoom - offset)
      })
      .toBeLessThan(8)
    const moved = (await readCanvas(page)).nodes.find((node) => node.title === 'Child B1')!.position

    await fitAll(page)
    const body = (await nodeBody(page, 'Child 2').boundingBox())!
    const child2Before = (await readCanvas(page)).nodes.find((node) => node.title === 'Child 2')!.position
    await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2)
    await page.mouse.down()
    await page.mouse.move(body.x + body.width / 2 + 60, body.y + body.height / 2 + 120, { steps: 8 })
    await page.mouse.up()
    expect((await readCanvas(page)).nodes.find((node) => node.title === 'Child 2')!.position).toEqual(child2Before)

    // Later spawns never reposition the moved node.
    await spawnFrom(page, 'Root B', 'Child B2')
    await spawnFrom(page, 'Root B', 'Child B3')
    expect((await readCanvas(page)).nodes.find((node) => node.title === 'Child B1')!.position).toEqual(moved)

    // Alt+drag on the header moves the whole branch; nodes outside it stay put.
    await fitAll(page)
    const positions = async (): Promise<Map<string, { x: number; y: number }>> =>
      new Map((await readCanvas(page)).nodes.map((node) => [node.title, node.position]))
    const start = await positions()
    const rootB = (await nodeHeader(page, 'Root B').boundingBox())!
    const step = rootB.x > (await screenCenterOf(page)).x ? -100 : 100
    await page.keyboard.down('Alt')
    await page.mouse.move(rootB.x + 30, rootB.y + rootB.height / 2)
    await page.mouse.down()
    await page.mouse.move(rootB.x + 30 + step / 2, rootB.y + rootB.height / 2, { steps: 6 })
    await page.mouse.move(rootB.x + 30 + step, rootB.y + rootB.height / 2, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect.poll(async () => (await positions()).get('Root B')!.x).not.toBe(start.get('Root B')!.x)
    const end = await positions()
    const dx = end.get('Root B')!.x - start.get('Root B')!.x
    for (const title of ['Child B1', 'Child B2', 'Child B3']) {
      expect(end.get(title)).toEqual({ x: start.get(title)!.x + dx, y: start.get(title)!.y })
    }
    for (const title of ['Root A', 'Child 1', 'Child 2', 'Child 3', 'Grandchild 1']) {
      expect(end.get(title)).toEqual(start.get(title))
    }
    await expectNoNotice(page)
  } finally {
    await spade.app.close()
  }
})

test('carries a whole branch through an Alt+drag even when a node in it changes mid-drag', async () => {
  const spade = await launchWithProject()
  const { page } = spade
  try {
    const trunkId = await seedNote(page, 'Trunk')
    await execute(page, {
      type: 'spawnChild',
      sourceNodeId: trunkId,
      node: { entityType: 'note', config: { body: '' }, title: 'Twig', position: { x: 0, y: 400 } },
      origin: 'spawned'
    })
    await expect(canvasNode(page, 'Twig')).toBeVisible()
    await execute(page, { type: 'moveNodes', moves: [{ nodeId: trunkId, position: { x: 0, y: 0 } }] })
    await fitAll(page)
    await expect(page.locator('.spade-edge--child path.react-flow__edge-path')).toHaveAttribute('marker-end', /url/)

    const twigBefore = (await canvasNode(page, 'Twig').boundingBox())!
    const trunk = (await nodeHeader(page, 'Trunk').boundingBox())!
    const start = { x: trunk.x + 30, y: trunk.y + trunk.height / 2 }
    await page.keyboard.down('Alt')
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 60, start.y, { steps: 6 })
    await page.mouse.move(start.x + 120, start.y, { steps: 6 })

    // Something else (an agent, another window) changes the carried node while the drag is in progress.
    await execute(page, { type: 'updateNode', nodeId: await nodeIdByTitle(page, 'Twig'), patch: { title: 'Twig renamed' } })
    await expect(canvasNode(page, 'Twig renamed')).toBeVisible()
    await page.waitForTimeout(100)
    const carried = (await canvasNode(page, 'Twig renamed').boundingBox())!
    expect(carried.x - twigBefore.x).toBeGreaterThan(100)

    await page.mouse.move(start.x + 130, start.y, { steps: 2 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await expect
      .poll(async () => (await readCanvas(page)).nodes.map((node) => node.position.x))
      .toEqual([expect.any(Number), expect.any(Number)])
    const [trunkRecord, twigRecord] = (await readCanvas(page)).nodes
    expect(trunkRecord.position.x).toBeGreaterThan(0)
    expect(twigRecord.position.x).toBe(trunkRecord.position.x)
    await expectNoNotice(page)
  } finally {
    await spade.app.close()
  }
})

async function seedNoteAt(page: Page, title: string, position: { x: number; y: number }): Promise<string> {
  const response = await execute(page, { type: 'startTree', node: { entityType: 'note', config: { body: `${title} text` }, title, position } })
  if (!response.ok || !response.nodeId) throw new Error(JSON.stringify(response))
  await expect(canvasNode(page, title)).toBeVisible()
  return response.nodeId
}

async function selectedTitles(page: Page): Promise<string[]> {
  return (await page.locator('.spade-node--selected').getByRole('heading').allInnerTexts()).sort()
}

function selectionBar(page: Page) {
  return page.getByRole('toolbar', { name: 'Selection' })
}

test('selects by Shift or Ctrl+click, a Shift+drag box, and Ctrl+A, moves a selection as one command, and clears it with Escape', async () => {
  test.setTimeout(90_000)
  const spade = await launchWithProject()
  const { app, page } = spade
  try {
    const northId = await seedNoteAt(page, 'North', { x: 0, y: 0 })
    const eastId = await seedNoteAt(page, 'East', { x: 600, y: 120 })
    await seedNoteAt(page, 'South', { x: 200, y: 520 })
    await fitAll(page)
    const header = { position: { x: 60, y: 10 } }

    await nodeHeader(page, 'North').click(header)
    expect(await selectedTitles(page)).toEqual(['North'])
    await expect(selectionBar(page)).toBeHidden()
    await nodeHeader(page, 'East').click({ ...header, modifiers: ['Shift'] })
    expect(await selectedTitles(page)).toEqual(['East', 'North'])
    await expect(selectionBar(page).getByRole('status')).toHaveText('2 selected')
    await nodeHeader(page, 'East').click({ ...header, modifiers: ['Control'] })
    expect(await selectedTitles(page)).toEqual(['North'])
    await expect(selectionBar(page)).toBeHidden()
    // A modified click on an inactive body selects the node without giving it input.
    await nodeBody(page, 'South').click({ modifiers: ['Control'] })
    expect(await selectedTitles(page)).toEqual(['North', 'South'])
    await expect(nodeBody(page, 'South')).toHaveAttribute('data-active', 'false')
    await page.keyboard.press('Escape')
    expect(await selectedTitles(page)).toEqual([])

    await page.keyboard.press('Control+a')
    expect(await selectedTitles(page)).toEqual(['East', 'North', 'South'])
    await expect(selectionBar(page).getByRole('status')).toHaveText('3 selected')
    await selectionBar(page).getByRole('button', { name: 'Clear selection' }).click()
    expect(await selectedTitles(page)).toEqual([])

    // A plain drag on empty canvas still pans; Shift+drag draws a box that selects every node it touches.
    const north = (await canvasNode(page, 'North').boundingBox())!
    const east = (await canvasNode(page, 'East').boundingBox())!
    const corner = { x: north.x - 20, y: north.y - 20 }
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('react-flow__pane'), corner)).toBe(true)
    const viewport = await renderedViewport(page)
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    await page.mouse.move(corner.x + 40, corner.y + 30, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => (await renderedViewport(page)).x).toBeCloseTo(viewport.x + 40, 0)
    expect(await selectedTitles(page)).toEqual([])
    await page.mouse.move(corner.x + 40, corner.y + 30)
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(east.x + 40 + 30, east.y + 30 + 30, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    expect(await selectedTitles(page)).toEqual(['East', 'North'])

    // Dragging one selected header carries the whole selection, saved as one move of both nodes.
    await recordCanvasCommands(app)
    const grip = (await nodeHeader(page, 'North').boundingBox())!
    await page.mouse.move(grip.x + 60, grip.y + 10)
    await page.mouse.down()
    await page.mouse.move(grip.x + 60 + 50, grip.y + 10 + 40, { steps: 5 })
    await page.mouse.move(grip.x + 60 + 100, grip.y + 10 + 80, { steps: 5 })
    await page.mouse.up()
    // Both moved by the same distance.
    await expect
      .poll(async () => {
        const [n, e] = (await readCanvas(page)).nodes
        return n.position.x > 50 && n.position.y > 40 && e.position.x - n.position.x === 600 && e.position.y - n.position.y === 120
      })
      .toBe(true)
    const moves = (await recordedCanvasCommands(app)).filter((command) => command.type === 'moveNodes')
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({ moves: [{ nodeId: northId }, { nodeId: eastId }] })
    expect(await selectedTitles(page)).toEqual(['East', 'North'])

    // An active body keeps its own modified clicks and Ctrl+A; the selection does not change.
    await page.keyboard.press('Escape')
    await nodeBody(page, 'North').click()
    await expect(nodeBody(page, 'North')).toHaveAttribute('data-active', 'true')
    expect(await selectedTitles(page)).toEqual(['North'])
    const text = nodeBody(page, 'North').getByRole('textbox', { name: 'Note text' })
    await text.click({ modifiers: ['Shift'] })
    await text.click({ modifiers: ['Control'] })
    await page.keyboard.press('Control+a')
    expect(await selectedTitles(page)).toEqual(['North'])
    await expect(nodeBody(page, 'North')).toHaveAttribute('data-active', 'true')
    // The first Escape gives input back to the canvas, the second clears the selection.
    await page.keyboard.press('Escape')
    await expect(nodeBody(page, 'North')).toHaveAttribute('data-active', 'false')
    expect(await selectedTitles(page)).toEqual(['North'])
    await page.keyboard.press('Escape')
    expect(await selectedTitles(page)).toEqual([])
    await expectNoNotice(page)
  } finally {
    await spade.app.close()
  }
})

test('arranges, collapses, and archives a selection from its bar and its menu, each as one recorded command', async () => {
  test.setTimeout(90_000)
  const spade = await launchWithProject()
  const { app, page } = spade
  try {
    const westId = await seedNoteAt(page, 'West', { x: 0, y: 0 })
    const farId = await seedNoteAt(page, 'Far', { x: 500, y: 80 })
    const midId = await seedNoteAt(page, 'Mid', { x: 150, y: 400 })
    await fitAll(page)
    await recordCanvasCommands(app)
    const recorded = async (type: string) => (await recordedCanvasCommands(app)).filter((command) => command.type === type)
    const positions = async () => (await readCanvas(page)).nodes.map((node) => node.position)

    // One node selected: its right-click menu is its own.
    await nodeHeader(page, 'West').click({ position: { x: 60, y: 10 } })
    const westHeader = (await nodeHeader(page, 'West').boundingBox())!
    await page.mouse.click(westHeader.x + 60, westHeader.y + 10, { button: 'right' })
    await expect(page.getByRole('menu', { name: 'Actions for West' })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.keyboard.press('Control+a')
    const bar = selectionBar(page)
    await bar.getByRole('button', { name: 'Align' }).click()
    await page.getByRole('menu', { name: 'Align' }).getByRole('menuitem', { name: 'Align top' }).click()
    await expect.poll(positions).toEqual([
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 150, y: 0 }
    ])
    expect(await recorded('arrangeNodes')).toEqual([
      { type: 'arrangeNodes', nodeIds: [westId, farId, midId], arrangement: 'align-top' }
    ])
    expect((await readCanvas(page)).activity.at(-1)).toMatchObject({ summary: 'Aligned 2 nodes to the top', nodeIds: [farId, midId] })

    // A right-click on any selected node opens the selection's menu, with the bar's actions.
    const farHeader = (await nodeHeader(page, 'Far').boundingBox())!
    await page.mouse.click(farHeader.x + 60, farHeader.y + 10, { button: 'right' })
    const menu = page.getByRole('menu', { name: '3 selected nodes' })
    await expect(menu).toBeVisible()
    expect(await menu.getByRole('menuitem').allInnerTexts()).toEqual([
      'Align',
      'Distribute',
      'Tidy',
      'Same size',
      'Collapse',
      'Archive',
      expect.stringMatching(/^Clear selection\s*Esc$/)
    ])
    await menu.getByRole('menuitem', { name: 'Tidy' }).click()
    await page.getByRole('menu', { name: 'Tidy' }).getByRole('menuitem', { name: 'Tidy as a column' }).click()
    // In reading order (top, then left): West, Mid, Far; notes are 200 tall, 48 apart.
    await expect.poll(positions).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 496 },
      { x: 0, y: 248 }
    ])
    expect(await recorded('arrangeNodes')).toHaveLength(2)
    expect(await recorded('moveNodes')).toEqual([])

    await bar.getByRole('button', { name: 'Collapse' }).click()
    await expect.poll(async () => (await readCanvas(page)).nodes.map((node) => node.collapsed)).toEqual([true, true, true])
    expect(await recorded('collapseNodes')).toHaveLength(1)
    await bar.getByRole('button', { name: 'Expand' }).click()
    await expect.poll(async () => (await readCanvas(page)).nodes.map((node) => node.collapsed)).toEqual([false, false, false])

    // Archiving the selection is one command, and its Undo one more that restores exactly those nodes.
    await bar.getByRole('button', { name: 'Archive' }).click()
    const notice = page.getByRole('region', { name: 'Notices' }).getByRole('status').filter({ hasText: 'Archived 3 nodes.' })
    await expect(notice).toBeVisible()
    await expect(page.getByTestId('canvas-node')).toHaveCount(0)
    await expect(bar).toBeHidden()
    expect(await recorded('archiveNodes')).toEqual([{ type: 'archiveNodes', nodeIds: [westId, farId, midId] }])
    await notice.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByTestId('canvas-node')).toHaveCount(3)
    expect(await recorded('restoreNodes')).toEqual([{ type: 'restoreNodes', nodeIds: [westId, farId, midId] }])
    expect(await recorded('archiveNode')).toEqual([])
    expect(await recorded('restoreNode')).toEqual([])
  } finally {
    await spade.app.close()
  }
})

test('creates a node at the right-clicked point as a new tree, and opens the menu of a right-clicked node at the cursor', async () => {
  const spade = await launchWithProject()
  const { page } = spade
  try {
    // Nothing sits between the top of the window and the canvas.
    expect((await page.getByTestId('canvas').boundingBox())!.y).toBe((await page.getByRole('main').boundingBox())!.y)

    await seedNote(page, 'Existing')
    await fitAll(page)
    const at = await emptyCanvasSpot(page)
    const viewport = await renderedViewport(page)
    const expected = { x: (at.x - viewport.x) / viewport.zoom, y: (at.y - viewport.y) / viewport.zoom }

    // The submenu opens and closes from the keyboard.
    const menu = await openCanvasMenu(page, at)
    await expect(menu.getByRole('menuitem', { name: 'New node' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    const types = page.getByRole('menu', { name: 'New node' })
    await expect(types.getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(types).toBeHidden()
    await expect(menu.getByRole('menuitem', { name: 'New node' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    // The node starts a new tree with its top-left at the clicked point: there is no target to choose.
    const dialog = await openNewNodeDialog(page, 'Note', at)
    await expect(dialog.getByRole('radio', { name: 'Start a new tree' })).toHaveCount(0)
    await dialog.getByLabel('Title', { exact: true }).fill('Clicked')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toBeHidden()
    await expect(canvasNode(page, 'Clicked')).toBeVisible()
    const created = (await readCanvas(page)).nodes.find((node) => node.title === 'Clicked')!
    expect(Math.abs(created.position.x - expected.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(created.position.y - expected.y)).toBeLessThanOrEqual(1)
    expect(await parentTitleOf(page, 'Clicked')).toBeNull()

    // A right-click on a node opens its ⋯ menu at the pointer.
    await canvasNode(page, 'Clicked').getByRole('button', { name: 'Node actions' }).click()
    const actions = page.getByRole('menu', { name: 'Actions for Clicked' })
    const items = await actions.getByRole('menuitem').allInnerTexts()
    await page.keyboard.press('Escape')
    await expect(actions).toBeHidden()
    const header = (await nodeHeader(page, 'Clicked').boundingBox())!
    const pointer = { x: header.x + 40, y: header.y + header.height / 2 }
    await page.mouse.click(pointer.x, pointer.y, { button: 'right' })
    await expect(actions).toBeVisible()
    expect(await actions.getByRole('menuitem').allInnerTexts()).toEqual(items)
    const shown = (await actions.boundingBox())!
    expect(Math.abs(shown.x - pointer.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(shown.y - pointer.y)).toBeLessThanOrEqual(1)
    await actions.getByRole('menuitem', { name: 'Collapse node' }).click()
    await expect.poll(async () => (await readCanvas(page)).nodes.find((node) => node.title === 'Clicked')!.collapsed).toBe(true)
  } finally {
    await spade.app.close()
  }
})

test('zooms the canvas over chrome and inactive bodies, and gives an activated body its own input', async () => {
  const spade = await launchWithProject()
  const { page } = spade
  try {
    await createNoteFromCanvasMenu(page, { title: 'Scratch', body: 'Draft' })
    const body = nodeBody(page, 'Scratch')

    const zoomBefore = (await renderedViewport(page)).zoom
    const header = (await nodeHeader(page, 'Scratch').boundingBox())!
    await page.mouse.move(header.x + 40, header.y + header.height / 2)
    await page.mouse.wheel(0, 200)
    await expect.poll(async () => (await renderedViewport(page)).zoom).toBeLessThan(zoomBefore)

    const zoomOverHeader = (await renderedViewport(page)).zoom
    let box = (await body.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -200)
    await expect.poll(async () => (await renderedViewport(page)).zoom).toBeGreaterThan(zoomOverHeader)
    await expect(body).toHaveAttribute('data-active', 'false')

    box = (await body.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(body).toHaveAttribute('data-active', 'true')
    await expect(body).toHaveClass(/nowheel/)
    const zoomActive = (await renderedViewport(page)).zoom
    await page.mouse.wheel(0, 200)
    await page.waitForTimeout(200)
    expect((await renderedViewport(page)).zoom).toBe(zoomActive)

    const text = body.getByRole('textbox', { name: 'Note text' })
    await expect(text).toBeFocused()
    await text.fill('Edited in place')
    await page.keyboard.press('Escape')
    await expect(body).toHaveAttribute('data-active', 'false')
    await expect
      .poll(async () => (await readCanvas(page)).nodes.find((node) => node.title === 'Scratch')!.config)
      .toEqual({ body: 'Edited in place' })

    await body.click()
    await expect(body).toHaveAttribute('data-active', 'true')

    // Escape that closes a dialog or a menu opened over the active node leaves the node active.
    await nodeMenu(page, 'Scratch', 'Move to…')
    const move = page.getByRole('dialog', { name: 'Move Scratch' })
    await expect(move).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(move).toBeHidden()
    await expect(body).toHaveAttribute('data-active', 'true')
    await canvasSidebar(page).getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden()
    await expect(body).toHaveAttribute('data-active', 'true')
    await canvasNode(page, 'Scratch').getByRole('button', { name: 'Node actions' }).click()
    await expect(page.getByRole('menu', { name: 'Actions for Scratch' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu', { name: 'Actions for Scratch' })).toBeHidden()
    await expect(body).toHaveAttribute('data-active', 'true')

    await nodeHeader(page, 'Scratch').click({ position: { x: 60, y: 10 } })
    await expect(body).toHaveAttribute('data-active', 'false')
  } finally {
    await spade.app.close()
  }
})

test('keeps a note in step with changes made elsewhere: never writes what was only read, and asks before replacing edits', async () => {
  test.setTimeout(60_000)
  const spade = await launchWithProject()
  const { page, app } = spade
  try {
    const nodeId = await seedNote(page, 'Shared')
    await page.getByRole('button', { name: 'Zoom to 100%' }).click()
    const body = nodeBody(page, 'Shared')
    const text = body.getByRole('textbox', { name: 'Note text' })
    const bodyOnRecord = async (): Promise<unknown> =>
      ((await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.config as { body: string }).body
    const change = (value: string): ReturnType<typeof execute> =>
      execute(page, { type: 'updateNode', nodeId, patch: { config: { body: value } } })

    // The user opens the note to read it; meanwhile an agent rewrites it. The open note follows.
    await body.click()
    await expect(body).toHaveAttribute('data-active', 'true')
    await change('Rewritten by an agent')
    await expect(text).toHaveValue('Rewritten by an agent')
    const writes = (await readCanvas(page)).activity.length
    await page.keyboard.press('Escape')
    await expect(body).toHaveAttribute('data-active', 'false')
    await page.waitForTimeout(900)
    expect(await bodyOnRecord()).toBe('Rewritten by an agent')
    expect((await readCanvas(page)).activity).toHaveLength(writes)

    // The user edits; another change arrives before the edit is stored. Neither side is silently lost.
    await holdCanvasCommands(app, { type: 'updateNode', nodeId, patch: { config: { body: 'Mine' } } })
    await body.click()
    await text.fill('Mine')
    await expect.poll(() => heldCanvasCommands(app)).toBe(1)
    await change('Theirs')
    const conflict = body.getByRole('alert')
    await expect(conflict).toContainText('This note changed elsewhere')
    await expect(conflict).toContainText('Theirs')
    await expect(text).toHaveValue('Mine')
    await page.keyboard.press('Escape')
    await expect(body).toHaveAttribute('data-active', 'false')
    await releaseCanvasCommands(app)
    // The held save was already on its way and lands; the choice stays open.
    await expect.poll(bodyOnRecord).toBe('Mine')
    await expect(conflict).toBeVisible()

    await body.click()
    await conflict.getByRole('button', { name: 'Take theirs' }).click()
    await expect(conflict).toHaveCount(0)
    await expect(text).toHaveValue('Theirs')
    await expect.poll(bodyOnRecord).toBe('Theirs')

    await holdCanvasCommands(app, { type: 'updateNode', nodeId, patch: { config: { body: 'Mine again' } } })
    await text.fill('Mine again')
    await expect.poll(() => heldCanvasCommands(app)).toBe(1)
    await change('Theirs again')
    await conflict.getByRole('button', { name: 'Keep mine' }).click()
    await releaseCanvasCommands(app)
    await expect.poll(bodyOnRecord).toBe('Mine again')
    await expect(text).toHaveValue('Mine again')
    await expectNoNotice(page)
  } finally {
    await spade.app.close()
  }
})

test('contains a failing body to its node and shows it again after the node changes or on Retry', async () => {
  const spade = await launchWithProject()
  const { page } = spade
  try {
    // The page cannot show one particular text, as a body that throws while rendering would behave. React
    // reads the text area's value setter when the text area mounts.
    const breakText = (): Promise<void> =>
      page.evaluate(() => {
        const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!
        ;(window as unknown as { restoreText(): void }).restoreText = () =>
          Object.defineProperty(HTMLTextAreaElement.prototype, 'value', value)
        Object.defineProperty(HTMLTextAreaElement.prototype, 'value', {
          ...value,
          set(next: string) {
            if (next === 'Unshowable') throw new Error('This text cannot be shown')
            value.set!.call(this, next)
          }
        })
      })
    const restoreText = (): Promise<void> => page.evaluate(() => (window as unknown as { restoreText(): void }).restoreText())

    await breakText()
    const nodeId = await seedNote(page, 'Fragile')
    await seedNote(page, 'Neighbor')
    const body = nodeBody(page, 'Fragile')
    const text = body.getByRole('textbox', { name: 'Note text' })
    const failure = body.getByRole('alert')
    const change = (value: string): ReturnType<typeof execute> =>
      execute(page, { type: 'updateNode', nodeId, patch: { config: { body: value } } })
    await change('Unshowable')
    await expect(failure).toContainText("This node's content could not be shown: This text cannot be shown")
    await expect(nodeBody(page, 'Neighbor').getByRole('textbox', { name: 'Note text' })).toBeVisible()

    // A later change to the node shows its body again.
    await restoreText()
    await change('Shown again')
    await expect(text).toHaveValue('Shown again')
    await expect(failure).toHaveCount(0)

    // So does Retry, once whatever failed works again.
    await breakText()
    await nodeMenu(page, 'Fragile', 'Collapse node')
    await nodeMenu(page, 'Fragile', 'Expand node')
    await expect(text).toHaveValue('Shown again')
    await change('Unshowable')
    await expect(failure).toBeVisible()
    await restoreText()
    await body.click()
    await failure.getByRole('button', { name: 'Retry' }).click()
    await expect(text).toHaveValue('Unshowable')
  } finally {
    await spade.app.close()
  }
})

test('reparents, collapses, renames and removes through node chrome, surfacing a rejected cycle', async () => {
  test.setTimeout(90_000)
  const spade = await launchWithProject()
  const { page } = spade
  try {
    await seedNote(page, 'Root')
    await seedNote(page, 'Middle', 'Root')
    await seedNote(page, 'Leaf', 'Middle')
    await seedNote(page, 'Loose')
    await fitAll(page)

    // Move to… a picked node.
    await nodeMenu(page, 'Loose', 'Move to…')
    let move = page.getByRole('dialog', { name: 'Move Loose' })
    await move.getByRole('treeitem', { name: 'Leaf', exact: true }).click()
    await move.getByRole('button', { name: 'Move' }).click()
    await expect(move).toBeHidden()
    await expect.poll(() => parentTitleOf(page, 'Loose')).toBe('Leaf')

    // A cycle is rejected by the main process and shown as a dismissible error.
    await nodeMenu(page, 'Root', 'Move to…')
    move = page.getByRole('dialog', { name: 'Move Root' })
    await move.getByRole('treeitem', { name: 'Leaf', exact: true }).click()
    await move.getByRole('button', { name: 'Move' }).click()
    const notice = page.getByRole('region', { name: 'Notices' }).getByRole('alert')
    await expect(notice).toContainText(/cycle|descendant/i)
    await notice.getByRole('button', { name: 'Dismiss' }).click()
    await expectNoNotice(page)
    expect(await parentTitleOf(page, 'Root')).toBeNull()

    // Make root.
    await nodeMenu(page, 'Loose', 'Move to…')
    move = page.getByRole('dialog', { name: 'Move Loose' })
    await move.getByRole('radio', { name: 'Make it a root' }).check()
    await move.getByRole('button', { name: 'Move' }).click()
    await expect.poll(() => parentTitleOf(page, 'Loose')).toBeNull()

    // Collapse and expand the branch; the header counts what it hides.
    await nodeMenu(page, 'Root', 'Collapse branch')
    await expect(canvasNode(page, 'Middle')).toHaveCount(0)
    await expect(canvasNode(page, 'Leaf')).toHaveCount(0)
    await expect(nodeHeader(page, 'Root')).toContainText('2 hidden')
    await nodeMenu(page, 'Root', 'Expand branch (2 hidden)')
    await expect(canvasNode(page, 'Leaf')).toBeVisible()
    await expect(nodeHeader(page, 'Root')).not.toContainText('hidden')

    // Collapse a single node to its header.
    await nodeMenu(page, 'Leaf', 'Collapse node')
    await expect(nodeBody(page, 'Leaf')).toHaveCount(0)
    const zoom = (await renderedViewport(page)).zoom
    const collapsed = (await canvasNode(page, 'Leaf').boundingBox())!
    expect(collapsed.height / zoom).toBeCloseTo(96, 0)
    await nodeMenu(page, 'Leaf', 'Expand node')
    await expect(nodeBody(page, 'Leaf')).toBeVisible()

    // Inline rename.
    await canvasNode(page, 'Leaf').getByRole('heading', { name: 'Leaf' }).dblclick()
    const titleInput = page.getByRole('textbox', { name: 'Node title' })
    await titleInput.fill('Renamed leaf')
    await titleInput.press('Enter')
    await expect(canvasNode(page, 'Renamed leaf')).toBeVisible()
    expect((await readCanvas(page)).nodes.map((node) => node.title)).toContain('Renamed leaf')

    // Removing a node promotes its children.
    await nodeMenu(page, 'Middle', 'Remove node…')
    let confirm = page.getByRole('alertdialog', { name: 'Remove Middle?' })
    await expect(confirm).toContainText('Its 1 child moves up to Root')
    await expect(confirm).toContainText('Nothing on disk or in Paseo is deleted')
    await confirm.getByRole('button', { name: 'Remove node' }).click()
    await expect(canvasNode(page, 'Middle')).toHaveCount(0)
    expect(await parentTitleOf(page, 'Renamed leaf')).toBe('Root')

    // Removing a branch removes the node and every descendant.
    await nodeMenu(page, 'Root', 'Remove branch…')
    confirm = page.getByRole('alertdialog', { name: 'Remove the branch Root?' })
    await expect(confirm).toContainText('2 nodes')
    await confirm.getByRole('button', { name: 'Remove branch' }).click()
    await expect(canvasNode(page, 'Root')).toHaveCount(0)
    await expect(canvasNode(page, 'Renamed leaf')).toHaveCount(0)
    expect((await readCanvas(page)).nodes.map((node) => node.title)).toEqual(['Loose'])
  } finally {
    await spade.app.close()
  }
})

test('keeps a resized node across a relaunch and shows external commands without moving the viewport', async () => {
  test.setTimeout(90_000)
  const userData = await scratchDirectory(scratch, 'user-data')
  const first = await launchWithProject(userData)
  try {
    const { page } = first
    await createNoteFromCanvasMenu(page, { title: 'Sized' })
    await page.getByRole('button', { name: 'Zoom to 100%' }).click()
    const node = canvasNode(page, 'Sized')
    await node.hover()
    const handle = page.locator('.react-flow__resize-control.bottom.right')
    const grip = (await handle.boundingBox())!
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2 + 100, grip.y + grip.height / 2 + 60, { steps: 10 })
    await page.mouse.up()
    await expect
      .poll(async () => (await readCanvas(page)).nodes[0].size)
      .toEqual({ width: expect.closeTo(420, -1), height: expect.closeTo(260, -1) })

    const viewport = await renderedViewport(page)
    const response = await execute(page, {
      type: 'startTree',
      node: { entityType: 'note', config: { body: 'from outside' }, title: 'External' }
    })
    expect(response.ok).toBe(true)
    await expect(canvasNode(page, 'External')).toHaveCount(1)
    await page.waitForTimeout(300)
    expect(await renderedViewport(page)).toEqual(viewport)
  } finally {
    await first.app.close()
  }

  const second = await launch(userData)
  try {
    const { page } = second
    const size = (await readCanvas(page)).nodes.find((node) => node.title === 'Sized')!.size!
    await expect(canvasNode(page, 'Sized')).toBeVisible()
    const zoom = (await renderedViewport(page)).zoom
    const box = (await canvasNode(page, 'Sized').boundingBox())!
    expect(box.width / zoom).toBeCloseTo(size.width, 0)
    expect(box.height / zoom).toBeCloseTo(size.height, 0)
  } finally {
    await second.app.close()
  }
})

test('re-renders only the body whose node changed: not on a saved viewport, not for another node', async () => {
  const spade = await launch(await scratchDirectory(scratch, 'user-data'))
  const { page } = spade
  try {
    await countBodyRenders(page)
    await openProjectFromSidebar(spade, await scratchDirectory(scratch, 'project'))
    // Opening a project finishes after the click; the canvas shows once it is selected.
    await expect(page.getByTestId('canvas')).toBeVisible()
    const stillId = await seedNote(page, 'Still')
    const changingId = await seedNote(page, 'Changing')
    await fitAll(page)
    // The fit is saved as the canvas's viewport a moment later.
    await expect.poll(async () => (await readCanvas(page)).viewport).toEqual(await renderedViewport(page))
    await page.waitForTimeout(200)
    const still = await bodyRenders(page, stillId)
    const changing = await bodyRenders(page, changingId)
    expect(still).toBeGreaterThan(0)

    // Panning saves the viewport, which comes back as a canvas push.
    const saved = (await readCanvas(page)).viewport
    const pane = (await page.getByTestId('canvas').boundingBox())!
    await page.mouse.move(pane.x + 20, pane.y + pane.height / 2)
    await page.mouse.down()
    await page.mouse.move(pane.x + 140, pane.y + pane.height / 2 + 30, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => (await readCanvas(page)).viewport).not.toEqual(saved)
    await page.waitForTimeout(200)
    expect(await bodyRenders(page, stillId)).toBe(still)
    expect(await bodyRenders(page, changingId)).toBe(changing)

    await execute(page, { type: 'updateNode', nodeId: changingId, patch: { config: { body: 'Changed text' } } })
    await expect(nodeBody(page, 'Changing').getByRole('textbox', { name: 'Note text' })).toHaveValue('Changed text')
    expect(await bodyRenders(page, changingId)).toBeGreaterThan(changing)
    expect(await bodyRenders(page, stillId)).toBe(still)
  } finally {
    await spade.app.close()
  }
})

test('lets a slow creation finish after its dialog is closed, without taking a later dialog or the view', async () => {
  const spade = await launchWithProject()
  const { page, app } = spade
  try {
    await createNoteFromCanvasMenu(page, { title: 'Anchor' })
    const newNote = (): Promise<ReturnType<Page['getByRole']>> => openNewNodeDialog(page, 'Note')

    await holdCanvasCommands(app, { type: 'startTree', node: { title: 'Slow' } })
    const slow = await newNote()
    await slow.getByLabel('Title', { exact: true }).fill('Slow')
    await slow.getByRole('button', { name: 'Create' }).click()
    await expect(slow.getByRole('status')).toContainText('Creating')
    await expect(slow.getByRole('status')).toContainText('without moving your view')
    await expect(slow.getByRole('button', { name: 'Create' })).toBeDisabled()
    await slow.getByRole('button', { name: 'Close' }).click()
    await expect(slow).toBeHidden()

    const viewport = await renderedViewport(page)
    const other = await newNote()
    await other.getByLabel('Title', { exact: true }).fill('Other')
    await releaseCanvasCommands(app)
    await expect(canvasNode(page, 'Slow')).toBeVisible()
    await page.waitForTimeout(300)
    await expect(other).toBeVisible()
    await expect(other.getByLabel('Title', { exact: true })).toHaveValue('Other')
    expect(await renderedViewport(page)).toEqual(viewport)

    await other.getByRole('button', { name: 'Create' }).click()
    await expect(other).toBeHidden()
    await expectCenteredInView(page, canvasNode(page, 'Other'))
    await expectNoNotice(page)
  } finally {
    await spade.app.close()
  }
})

test('shows a failed creation in the dialog and as a dismissible notice', async () => {
  const spade = await launchWithProject()
  const { page } = spade
  try {
    // Paseo lists a provider, then cannot spawn: UI specs run with Paseo disabled in the main process.
    await installAgentScript(spade.app)
    await setProviders(spade.app, {
      providers: [
        { id: 'claude', label: 'Claude', available: true, status: 'ready', error: null, models: [], modes: [], defaultModeId: null }
      ]
    })
    const dialog = await openNewNodeDialog(page, 'Agent')
    await expect(dialog.getByLabel('Provider', { exact: true })).toHaveValue('claude')
    await dialog.getByLabel('Prompt', { exact: true }).fill('Plan the work')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Could not create the agent')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()

    const notice = page.getByRole('region', { name: 'Notices' }).getByRole('alert')
    await expect(notice).toContainText('Could not create the agent')
    await notice.getByRole('button', { name: 'Dismiss' }).click()
    await expectNoNotice(page)
    expect((await readCanvas(page)).nodes).toEqual([])
  } finally {
    await spade.app.close()
  }
})
