import { expect, test } from '@playwright/test'
import {
  actualSizeView,
  fitView,
  MAX_IMAGE_SCALE,
  panView,
  resizeFrame,
  wheelZoomFactor,
  zoomPercent,
  zoomViewAt
} from '../../src/renderer/src/entities/image/imageView'
import { IMAGE_NODE_NATIVE_MAX_FRAME, nativeImageNodeSize } from '../../src/shared/imageSizing'

const image = { width: 800, height: 400 }
const frame = { width: 400, height: 400 }

test.describe('image view', () => {
  test('fit shows the whole image centered, enlarging a small one', () => {
    expect(fitView(image, frame)).toEqual({ scale: 0.5, x: 0, y: 100, fitted: true })
    expect(fitView({ width: 100, height: 50 }, frame)).toEqual({ scale: 4, x: 0, y: 100, fitted: true })
  })

  test('1:1 shows one image pixel per unit around the frame center', () => {
    // The image center stays at the frame center: 400 - 800 / 2 = -200 on x, 200 - 400 / 2 = 0 on y.
    expect(actualSizeView(fitView(image, frame), image, frame)).toEqual({ scale: 1, x: -200, y: 0, fitted: false })
  })

  test('zooming keeps the image point under the cursor in place', () => {
    const fitted = fitView(image, frame)
    const zoomed = zoomViewAt(fitted, 1, { x: 100, y: 200 }, image, frame)
    expect(zoomed.scale).toBe(1)
    expect(zoomed.fitted).toBe(false)
    // Image point under the cursor before: ((100 - 0) / 0.5, (200 - 100) / 0.5) = (200, 200); after, the same.
    expect((100 - zoomed.x) / zoomed.scale).toBeCloseTo(200)
    expect((200 - zoomed.y) / zoomed.scale).toBeCloseTo(200)
  })

  test('zoom stops at the smaller of fit and 1:1, and at the maximum', () => {
    const fitted = fitView(image, frame)
    expect(zoomViewAt(fitted, 0.1, { x: 200, y: 200 }, image, frame).scale).toBe(0.5)
    expect(zoomViewAt(fitted, 1000, { x: 200, y: 200 }, image, frame).scale).toBe(MAX_IMAGE_SCALE)
    const small = { width: 100, height: 50 }
    // Fit enlarges this one 4×; zooming out goes down to 1:1, not further.
    expect(zoomViewAt(fitView(small, frame), 0.01, { x: 200, y: 200 }, small, frame).scale).toBe(1)
  })

  test('panning moves the image but never past its edges, and centers an axis that fits', () => {
    const actual = actualSizeView(fitView(image, frame), image, frame)
    expect(panView(actual, 50, 30, image, frame)).toEqual({ scale: 1, x: -150, y: 0, fitted: false })
    expect(panView(actual, 1000, 0, image, frame).x).toBe(0)
    expect(panView(actual, -1000, 0, image, frame).x).toBe(400 - 800)
    // 400 tall in a 400 frame: y cannot move.
    expect(panView(actual, 0, 500, image, frame).y).toBe(0)
  })

  test('a fitted view refits when the frame changes; a zoomed view keeps its center', () => {
    const bigger = { width: 800, height: 600 }
    expect(resizeFrame(fitView(image, frame), image, frame, bigger)).toEqual(fitView(image, bigger))
    const actual = actualSizeView(fitView(image, frame), image, frame)
    const resized = resizeFrame(actual, image, frame, { width: 600, height: 400 })
    // The image point at the old frame center (400, 200) is at the new frame center (300, 200).
    expect(resized).toEqual({ scale: 1, x: -100, y: 0, fitted: false })
  })

  test('the zoom percentage is the image scale', () => {
    expect(zoomPercent(fitView(image, frame))).toBe(50)
    expect(zoomPercent({ scale: 1 / 3, x: 0, y: 0, fitted: false })).toBe(33)
  })

  test('the wheel zooms in when scrolled up, more per notch than per pinch delta', () => {
    expect(wheelZoomFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1)
    expect(wheelZoomFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(1)
    // Lines count as 16 pixels.
    expect(wheelZoomFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false })).toBeCloseTo(wheelZoomFactor({ deltaY: 48, deltaMode: 0, ctrlKey: false }))
    // A touchpad pinch arrives as a ctrl-wheel with small deltas.
    expect(wheelZoomFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(wheelZoomFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false }))
  })
})

test.describe('image node sizing', () => {
  const chrome = { width: 2, height: 90 }

  test('native size adds the node chrome around the image', () => {
    expect(nativeImageNodeSize({ width: 640, height: 480 }, chrome)).toEqual({ width: 642, height: 570 })
  })

  test('native size is limited to a maximum frame per axis', () => {
    expect(nativeImageNodeSize({ width: 6000, height: 300 }, chrome)).toEqual({
      width: IMAGE_NODE_NATIVE_MAX_FRAME.width + 2,
      height: 390
    })
    expect(nativeImageNodeSize({ width: 300, height: 6000 }, chrome)).toEqual({
      width: 302,
      height: IMAGE_NODE_NATIVE_MAX_FRAME.height + 90
    })
  })

  test('a tiny image still gets a node of the default minimum side', () => {
    expect(nativeImageNodeSize({ width: 16, height: 16 }, chrome)).toEqual({ width: 240, height: 240 })
  })

  test('an image without a usable size has no native size', () => {
    expect(nativeImageNodeSize({ width: 0, height: 10 }, chrome)).toBeNull()
    expect(nativeImageNodeSize({ width: Number.NaN, height: 10 }, chrome)).toBeNull()
  })
})
