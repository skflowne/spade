import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { PREVIEW_ZOOM_THRESHOLD } from '../../src/renderer/src/canvas/model/levelOfDetail'
import { IMAGE_NODE_NATIVE_MAX_FRAME } from '../../src/shared/imageSizing'
import type { ImageInfo } from '../../src/shared/ipc'
import {
  canvasNode,
  execute,
  launch,
  nodeBody,
  nodeHeader,
  nodeMenu,
  openProjectFromSidebar,
  pickNext,
  readCanvas,
  recordCanvasCommands,
  recordedCanvasCommands,
  renderedViewport,
  scratchDirectory,
  type Spade,
  openNewNodeDialog,
  viewControls
} from './ui-harness'
import { failInMain, menuEntry, noticeAlerts } from './entity-harness'

// A solid-color RGB PNG of the given size.
function png(width: number, height: number, [red, green, blue]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolor
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x += 1) row.set([red, green, blue], 1 + x * 3)
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

let scratch: string

test.beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'spade-image-'))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function launchWithProject(userData: string, project: string): Promise<Spade> {
  const spade = await launch(userData)
  await openProjectFromSidebar(spade, project)
  await expect(spade.page.getByTestId('canvas')).toBeVisible()
  return spade
}

async function openImageForm(page: Page): Promise<ReturnType<Page['getByRole']>> {
  return openNewNodeDialog(page, 'Image')
}

async function shownSize(page: Page, title: string): Promise<{ url: string; width: number; height: number } | null> {
  return canvasNode(page, title)
    .getByTestId('image-view')
    .evaluate((image: HTMLImageElement) =>
      image.complete && image.naturalWidth > 0 ? { url: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight } : null
    )
    .catch(() => null)
}

async function expectShown(page: Page, title: string, width: number, height: number): Promise<void> {
  await expect
    .poll(async () => {
      const shown = await shownSize(page, title)
      return shown && { scheme: new URL(shown.url).protocol, width: shown.width, height: shown.height }
    })
    .toEqual({ scheme: 'spade-image:', width, height })
  await expect(nodeHeader(page, title).getByText(`${width}×${height}`)).toBeVisible()
}

// Records showItemInFolder calls in the main process instead of opening Explorer.
async function recordReveals(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const calls: string[] = []
    ;(globalThis as Record<string, unknown>).__spadeReveals = calls
    shell.showItemInFolder = (path: string) => void calls.push(path)
  })
}

async function reveals(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__spadeReveals as string[])
}

test('an image node shows a picked file, follows it on disk, and keeps its tree when the file is missing', async () => {
  test.setTimeout(90_000)
  const userData = await scratchDirectory(scratch, 'user-data')
  const project = await scratchDirectory(scratch, 'project')
  const file = join(project, 'shot.png')
  await writeFile(file, png(400, 200, [200, 40, 40]))
  const { app, page } = await launchWithProject(userData, project)

  // Picked through the native dialog.
  const dialog = await openImageForm(page)
  await pickNext(app, file)
  await dialog.getByRole('button', { name: 'Choose image…' }).click()
  await expect(dialog.getByLabel('Path', { exact: true })).toHaveValue(file)
  await dialog.getByLabel('Caption', { exact: true }).fill('A red banner')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()

  await expectShown(page, 'shot.png', 400, 200)
  await expect(canvasNode(page, 'shot.png').getByText('A red banner')).toBeVisible()
  const record = (await readCanvas(page)).nodes.find((node) => node.title === 'shot.png')!
  // Plan §8: longest side 560, aspect ratio kept (the shortest side never below 240).
  expect(record.size).toEqual({ width: 560, height: 280 })
  expect(record.config).toEqual({ source: { kind: 'path', path: file }, caption: 'A red banner' })

  // The file changes on disk: the node shows the new image.
  await writeFile(file, png(300, 300, [40, 200, 40]))
  await expectShown(page, 'shot.png', 300, 300)

  // A child under the image survives the file going missing.
  const child = await execute(page, {
    type: 'spawnChild',
    sourceNodeId: record.id,
    node: { entityType: 'note', config: { body: 'about the image' }, title: 'Notes on shot' },
    origin: 'spawned'
  })
  expect(child.ok).toBe(true)
  await rm(file)
  const problem = canvasNode(page, 'shot.png').getByTestId('image-problem')
  await expect(problem).toContainText('File not found')
  await expect(problem).toContainText(file)
  await expect(problem.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(nodeHeader(page, 'shot.png').getByText('Missing')).toBeVisible()
  expect((await readCanvas(page)).nodes.map((node) => node.title).sort()).toEqual(['Notes on shot', 'shot.png'])
  await expect(canvasNode(page, 'Notes on shot')).toBeVisible()

  // The file comes back: the node recovers by itself.
  await writeFile(file, png(200, 100, [40, 40, 200]))
  await expectShown(page, 'shot.png', 200, 100)
  await expect(problem).toHaveCount(0)

  // Reveal selects the file in Explorer.
  await recordReveals(app)
  await nodeMenu(page, 'shot.png', 'Reveal in Explorer')
  await expect.poll(() => reveals(app)).toEqual([file])

  // Full size opens a lightbox that fits the image, shows it at 1:1, and zooms with the wheel; Escape closes it.
  await nodeMenu(page, 'shot.png', 'Open full size')
  const lightbox = page.getByRole('dialog', { name: 'shot.png' })
  await expect(lightbox).toBeVisible()
  const lightboxWidth = (): Promise<number> =>
    lightbox.getByRole('img').evaluate((image: HTMLImageElement) => image.getBoundingClientRect().width)
  await lightbox.getByRole('button', { name: '1:1', exact: true }).click()
  await expect.poll(lightboxWidth).toBe(200)
  await expect(lightbox.getByTestId('image-zoom')).toHaveText('100%')
  const stage = (await lightbox.getByRole('group', { name: 'Image view' }).boundingBox())!
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
  await page.mouse.wheel(0, -300)
  await expect.poll(lightboxWidth).toBeGreaterThan(200)
  await lightbox.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(lightbox.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(lightbox).toBeHidden()
  // Opened from the node menu, whose entry is gone: focus returns to the node.
  await expect(nodeHeader(page, 'shot.png')).toBeFocused()

  await app.close()
  const relaunched = await launch(userData)
  await expectShown(relaunched.page, 'shot.png', 200, 100)
  await expect(canvasNode(relaunched.page, 'Notes on shot')).toBeVisible()
  await relaunched.app.close()
})

test('an image node opens a typed path relative to the project root, even before the file exists', async () => {
  const project = await scratchDirectory(scratch, 'project')
  await mkdir(join(project, 'images'))
  const file = join(project, 'images', 'later.png')
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)

  const dialog = await openImageForm(page)
  await dialog.getByLabel('Path', { exact: true }).fill('images/later.png')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()

  const problem = canvasNode(page, 'later.png').getByTestId('image-problem')
  await expect(problem).toContainText('File not found')
  const record = (await readCanvas(page)).nodes.find((node) => node.title === 'later.png')!
  expect(record.config).toEqual({ source: { kind: 'path', path: file } })

  // There is nothing to open at full size, and the menu says why.
  const fullSize = await menuEntry(page, 'later.png', 'Open full size')
  await expect(fullSize).toBeDisabled()
  await expect(fullSize).toContainText('file not found')
  await page.keyboard.press('Escape')

  await writeFile(file, png(120, 360, [10, 10, 10]))
  await expectShown(page, 'later.png', 120, 360)

  // The body toolbar (once active) reloads and copies the path.
  await nodeBody(page, 'later.png').click()
  await canvasNode(page, 'later.png').getByRole('button', { name: 'Copy path' }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(file)
  // Closing the lightbox returns focus to the control that opened it.
  const fullSizeButton = canvasNode(page, 'later.png').getByRole('button', { name: 'Full size' })
  await fullSizeButton.click()
  await expect(page.getByRole('dialog', { name: 'later.png' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'later.png' })).toBeHidden()
  await expect(fullSizeButton).toBeFocused()

  // A collapsed node has no body: Reload waits for it, and a failed menu action is still reported.
  await nodeMenu(page, 'later.png', 'Collapse node')
  const reload = await menuEntry(page, 'later.png', 'Reload')
  await expect(reload).toBeDisabled()
  await expect(reload).toContainText('node collapsed')
  await page.keyboard.press('Escape')
  await failInMain(app, 'files.reveal', 'Explorer could not be started.')
  await nodeMenu(page, 'later.png', 'Reveal in Explorer')
  await expect(noticeAlerts(page)).toContainText('Explorer could not be started.')

  // ✕ closes the image at once, without a confirmation; the file stays.
  await nodeHeader(page, 'later.png').getByRole('button', { name: 'Close image' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect.poll(async () => (await readCanvas(page)).nodes.some((node) => node.title === 'later.png')).toBe(false)
  await app.close()
})

type DescribeCall = { explicit: boolean }

// Answers describeImage in the main process the way it treats a network path outside the project root:
// refused with `network-path` until a call marked explicit, which approves the path for the session.
async function scriptNetworkImage(app: ElectronApplication, image: ImageInfo): Promise<void> {
  await app.evaluate(({ ipcMain }, info) => {
    const calls: DescribeCall[] = []
    ;(globalThis as Record<string, unknown>).__spadeDescribeCalls = calls
    let approved = false
    ipcMain.removeHandler('spade:files.describeImage')
    ipcMain.handle('spade:files.describeImage', (_event, _projectId, _source, options?: { explicit?: boolean }) => {
      const explicit = options?.explicit === true
      calls.push({ explicit })
      if (explicit) approved = true
      return approved
        ? { ok: true, image: info }
        : { ok: false, error: { code: 'network-path', message: 'A network path outside the project is only opened on request.' } }
    })
  }, image)
}

async function describeCalls(app: ElectronApplication): Promise<DescribeCall[]> {
  return app.evaluate(() => (globalThis as Record<string, unknown>).__spadeDescribeCalls as DescribeCall[])
}

test('an image on a network path outside the project loads only when the user asks', async () => {
  const project = await scratchDirectory(scratch, 'project')
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)
  const image = { url: `data:image/png;base64,${png(64, 32, [200, 160, 0]).toString('base64')}`, width: 64, height: 32, revision: '1' }
  await scriptNetworkImage(app, image)
  const remote = '\\\\fileserver\\share\\renders\\remote.png'

  // Created by an agent through the CLI: nothing on another machine is touched.
  const created = await execute(page, {
    type: 'startTree',
    node: { entityType: 'image', config: { source: { kind: 'path', path: remote } }, title: 'remote.png', position: { x: 0, y: 0 } }
  })
  expect(created.ok).toBe(true)
  const network = canvasNode(page, 'remote.png').getByTestId('image-network')
  await expect(network).toContainText('Network image — not loaded')
  await expect(network).toContainText(remote)
  await expect(nodeHeader(page, 'remote.png').getByText('Not loaded')).toBeVisible()
  const fullSize = await menuEntry(page, 'remote.png', 'Open full size')
  await expect(fullSize).toBeDisabled()
  await expect(fullSize).toContainText('image not loaded')
  await page.keyboard.press('Escape')

  // Activating the node describes it again, still without touching the path.
  await nodeBody(page, 'remote.png').click()
  await expect.poll(async () => (await describeCalls(app)).length).toBeGreaterThan(1)
  expect((await describeCalls(app)).filter((call) => call.explicit)).toEqual([])
  await expect(network).toBeVisible()

  // Only the click on Load asks for it.
  await network.getByRole('button', { name: 'Load' }).click()
  await expect
    .poll(() => shownSize(page, 'remote.png'))
    .toEqual({ url: image.url, width: 64, height: 32 })
  await expect(network).toHaveCount(0)
  await expect(nodeHeader(page, 'remote.png').getByText('64×32')).toBeVisible()

  // Later descriptions stay passive; the approved path keeps loading.
  const before = (await describeCalls(app)).length
  await nodeMenu(page, 'remote.png', 'Reload')
  await expect.poll(async () => (await describeCalls(app)).length).toBe(before + 1)
  expect((await describeCalls(app)).filter((call) => call.explicit)).toHaveLength(1)
  expect(await shownSize(page, 'remote.png')).toEqual({ url: image.url, width: 64, height: 32 })
  await app.close()
})

test('at the preview level an image node keeps its image and offers no controls', async () => {
  const project = await scratchDirectory(scratch, 'project')
  await writeFile(join(project, 'wide.png'), png(320, 160, [30, 90, 200]))
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)
  for (const [title, x] of [['wide.png', 0], ['gone.png', 700]] as const) {
    const created = await execute(page, {
      type: 'startTree',
      node: { entityType: 'image', config: { source: { kind: 'path', path: title } }, title, position: { x, y: 0 } }
    })
    expect(created.ok).toBe(true)
  }
  await expectShown(page, 'wide.png', 320, 160)
  await expect(canvasNode(page, 'gone.png').getByTestId('image-problem')).toContainText('File not found')
  await nodeBody(page, 'wide.png').click()
  await expect(nodeBody(page, 'wide.png').getByRole('toolbar', { name: 'Image' })).toBeVisible()

  const toolbar = viewControls(page)
  while ((await renderedViewport(page)).zoom >= PREVIEW_ZOOM_THRESHOLD) {
    await toolbar.getByRole('button', { name: 'Zoom out' }).click()
  }
  for (const title of ['wide.png', 'gone.png']) {
    await expect(nodeBody(page, title)).toHaveAttribute('data-detail', 'preview')
    await expect(nodeBody(page, title).getByRole('button')).toHaveCount(0)
  }
  await expect(canvasNode(page, 'wide.png').getByTestId('image-view')).toBeVisible()
  expect(await shownSize(page, 'wide.png')).toMatchObject({ width: 320, height: 160 })
  await app.close()
})

// The image's on-screen box.
async function imageBox(page: Page, title: string): Promise<{ x: number; y: number; width: number; height: number }> {
  return canvasNode(page, title)
    .getByTestId('image-view')
    .evaluate((image: HTMLImageElement) => {
      const rect = image.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    })
}

// The image pixel under a screen point.
function imagePixelAt(box: { x: number; y: number; width: number }, naturalWidth: number, point: { x: number; y: number }): { x: number; y: number } {
  const scale = box.width / naturalWidth
  return { x: (point.x - box.x) / scale, y: (point.y - box.y) / scale }
}

test('the wheel zooms the canvas over an inactive image node, and the image around the cursor once it is active', async () => {
  const project = await scratchDirectory(scratch, 'project')
  await writeFile(join(project, 'map.png'), png(800, 400, [20, 120, 60]))
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)
  // A node arriving on a canvas opened empty never moves the view, so it stays where it is placed. Clear of the
  // canvas's top-left corner, the canvas zoom below keeps the whole node, and its zoom toolbar, on screen.
  const created = await execute(page, {
    type: 'startTree',
    node: { entityType: 'image', config: { source: { kind: 'path', path: 'map.png' } }, title: 'map.png', position: { x: 240, y: 160 } }
  })
  expect(created.ok).toBe(true)
  await expectShown(page, 'map.png', 800, 400)

  // Inactive: the wheel belongs to the canvas.
  const body = nodeBody(page, 'map.png')
  const bodyBox = (await body.boundingBox())!
  const before = await renderedViewport(page)
  await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height / 2)
  await page.mouse.wheel(0, -200)
  await expect.poll(async () => (await renderedViewport(page)).zoom).not.toBe(before.zoom)

  // Active: the wheel and a pinch zoom the image around the cursor, and the canvas stays where it is.
  await body.click()
  const zoom = canvasNode(page, 'map.png').getByRole('toolbar', { name: 'Zoom', exact: true })
  await expect(zoom).toBeVisible()
  await expect(zoom.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const fitted = (await zoom.getByTestId('image-zoom').textContent())!
  const canvasBefore = await renderedViewport(page)
  const stage = (await canvasNode(page, 'map.png').getByTestId('image-stage').boundingBox())!
  const cursor = { x: stage.x + stage.width * 0.3, y: stage.y + stage.height * 0.4 }
  const pixelBefore = imagePixelAt(await imageBox(page, 'map.png'), 800, cursor)
  await page.mouse.move(cursor.x, cursor.y)
  // Enough to make the image wider than the node, so no axis is centered.
  await page.mouse.wheel(0, -600)
  await expect(zoom.getByTestId('image-zoom')).not.toHaveText(fitted)
  const pixelAfter = imagePixelAt(await imageBox(page, 'map.png'), 800, cursor)
  // Within one image pixel: the screen rounds the transformed box.
  expect(Math.abs(pixelAfter.x - pixelBefore.x)).toBeLessThan(1)
  expect(Math.abs(pixelAfter.y - pixelBefore.y)).toBeLessThan(1)
  const wheeled = (await imageBox(page, 'map.png')).width
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -20)
  await page.keyboard.up('Control')
  await expect.poll(async () => (await imageBox(page, 'map.png')).width).toBeGreaterThan(wheeled)
  expect(await renderedViewport(page)).toEqual(canvasBefore)

  // Dragging pans the image, not the canvas or the node.
  const position = (await readCanvas(page)).nodes.find((node) => node.title === 'map.png')!.position
  const boxBefore = await imageBox(page, 'map.png')
  await page.mouse.move(cursor.x, cursor.y)
  await page.mouse.down()
  await page.mouse.move(cursor.x + 40, cursor.y + 20, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await imageBox(page, 'map.png')).x).toBeCloseTo(boxBefore.x + 40, 0)
  expect((await imageBox(page, 'map.png')).y).toBeCloseTo(boxBefore.y + 20, 0)
  expect(await renderedViewport(page)).toEqual(canvasBefore)
  expect((await readCanvas(page)).nodes.find((node) => node.title === 'map.png')!.position).toEqual(position)

  // 1:1 shows one image pixel per canvas unit; Fit shows the whole image again.
  await zoom.getByRole('button', { name: '1:1', exact: true }).click()
  await expect(zoom.getByTestId('image-zoom')).toHaveText('100%')
  expect((await imageBox(page, 'map.png')).width).toBeCloseTo(800 * canvasBefore.zoom, 0)
  await zoom.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(zoom.getByTestId('image-zoom')).toHaveText(fitted)
  await app.close()
})

test('a collapsed image node opens at native size in one action, pans there, and resizes back to fit', async () => {
  const project = await scratchDirectory(scratch, 'project')
  // Larger than the native-size limit on both axes, so the node shows part of it at 1:1.
  const natural = { width: IMAGE_NODE_NATIVE_MAX_FRAME.width + 200, height: IMAGE_NODE_NATIVE_MAX_FRAME.height + 100 }
  await writeFile(join(project, 'poster.png'), png(natural.width, natural.height, [90, 30, 160]))
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)
  const created = await execute(page, {
    type: 'startTree',
    node: { entityType: 'image', config: { source: { kind: 'path', path: 'poster.png' } }, title: 'poster.png', position: { x: 0, y: 0 } }
  })
  if (!created.ok) throw new Error(created.error.message)
  const nodeId = created.nodeId!
  expect((await execute(page, { type: 'collapseNode', nodeId })).ok).toBe(true)
  await expect(nodeBody(page, 'poster.png')).toHaveCount(0)
  await recordCanvasCommands(app)

  await nodeMenu(page, 'poster.png', 'Resize to image (1:1)')
  // The image area is exactly the limit, in canvas units.
  const frameSize = (): Promise<{ width: number; height: number }> =>
    canvasNode(page, 'poster.png')
      .getByTestId('image-stage')
      .evaluate((stage: HTMLElement) => ({ width: stage.offsetWidth, height: stage.offsetHeight }))
  await expect.poll(frameSize).toEqual(IMAGE_NODE_NATIVE_MAX_FRAME)
  const resizes = (await recordedCanvasCommands(app)).flatMap((command) => (command.type === 'resizeNode' ? [command] : []))
  expect(resizes).toHaveLength(1)
  const record = (await readCanvas(page)).nodes.find((node) => node.id === nodeId)!
  expect(record.collapsed).toBe(false)
  expect(record.size).toEqual(resizes[0].size)

  // At 1:1 and centered: 100 image pixels are hidden on the left and the right.
  // The node is larger than the window: input goes to its visible top-left part.
  const stage = canvasNode(page, 'poster.png').getByTestId('image-stage')
  const visible = (await stage.boundingBox())!
  await page.mouse.click(visible.x + 40, visible.y + 40)
  const zoom = canvasNode(page, 'poster.png').getByRole('toolbar', { name: 'Zoom', exact: true })
  await expect(zoom.getByTestId('image-zoom')).toHaveText('100%')
  const canvasZoom = (await renderedViewport(page)).zoom
  const frame = (await canvasNode(page, 'poster.png').getByTestId('image-stage').boundingBox())!
  const before = await imageBox(page, 'poster.png')
  expect(before.width).toBeCloseTo(natural.width * canvasZoom, 0)
  expect(frame.x - before.x).toBeCloseTo(100 * canvasZoom, 0)

  // Panning at native size moves the image under a still node, up to the image's edge.
  const position = (await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.position
  const start = { x: frame.x + 40, y: frame.y + 40 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 300, start.y + 300, { steps: 5 })
  await page.mouse.up()
  const offset = async (): Promise<{ x: number; y: number }> => {
    const image = await imageBox(page, 'poster.png')
    const current = (await stage.boundingBox())!
    return { x: Math.round(image.x - current.x), y: Math.round(image.y - current.y) }
  }
  await expect.poll(offset).toEqual({ x: 0, y: 0 })
  expect((await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.position).toEqual(position)

  // Back to the default size for the image's aspect ratio (plan §8: longest side 560).
  await nodeMenu(page, 'poster.png', 'Resize to fit')
  const expected = { width: 560, height: Math.round((560 * natural.height) / natural.width) }
  await expect.poll(async () => (await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.size).toEqual(expected)
  await nodeBody(page, 'poster.png').click()
  await expect(zoom.getByRole('button', { name: 'Fit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await app.close()
})

test('an unreadable image file shows an explicit state', async () => {
  const project = await scratchDirectory(scratch, 'project')
  await writeFile(join(project, 'broken.png'), 'not a png at all')
  const { app, page } = await launchWithProject(await scratchDirectory(scratch, 'user-data'), project)

  const dialog = await openImageForm(page)
  await dialog.getByLabel('Path', { exact: true }).fill('broken.png')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
  await expect(canvasNode(page, 'broken.png').getByTestId('image-problem')).toContainText('cannot be shown')
  await app.close()
})
