import type { Point, Size } from '../../../../shared/domain'

// Zoom and pan of an image inside a frame, in the frame's layout units (CSS pixels before any canvas
// transform). The image is drawn at `scale` with its top-left corner at (x, y). `fitted`: the view follows the
// frame, refitting when it changes size.
export type ImageView = { scale: number; x: number; y: number; fitted: boolean }

export const MAX_IMAGE_SCALE = 16

function fitScale(image: Size, frame: Size): number {
  return Math.min(frame.width / image.width, frame.height / image.height)
}

// Zooming out stops at the whole image, or at 1:1 for an image that fit enlarges.
function minScale(image: Size, frame: Size): number {
  return Math.min(fitScale(image, frame), 1)
}

// An axis the image fills cannot show past the image's edges; an axis it does not fill is centered.
function clampAxis(offset: number, extent: number, room: number): number {
  if (extent <= room) return (room - extent) / 2
  return Math.min(0, Math.max(room - extent, offset))
}

function clampView(view: ImageView, image: Size, frame: Size): ImageView {
  const scale = Math.min(MAX_IMAGE_SCALE, Math.max(minScale(image, frame), view.scale))
  return {
    scale,
    x: clampAxis(view.x, image.width * scale, frame.width),
    y: clampAxis(view.y, image.height * scale, frame.height),
    fitted: view.fitted
  }
}

export function fitView(image: Size, frame: Size): ImageView {
  const scale = fitScale(image, frame)
  return { scale, x: (frame.width - image.width * scale) / 2, y: (frame.height - image.height * scale) / 2, fitted: true }
}

// Sets the scale, keeping the image point at `point` (frame units) where it is.
export function zoomViewAt(view: ImageView, scale: number, point: Point, image: Size, frame: Size): ImageView {
  const next = Math.min(MAX_IMAGE_SCALE, Math.max(minScale(image, frame), scale))
  const ratio = next / view.scale
  return clampView(
    { scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio, fitted: false },
    image,
    frame
  )
}

export function actualSizeView(view: ImageView, image: Size, frame: Size): ImageView {
  return zoomViewAt(view, 1, { x: frame.width / 2, y: frame.height / 2 }, image, frame)
}

export function panView(view: ImageView, dx: number, dy: number, image: Size, frame: Size): ImageView {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy, fitted: false }, image, frame)
}

export function resizeFrame(view: ImageView, image: Size, before: Size, after: Size): ImageView {
  if (view.fitted) return fitView(image, after)
  const dx = (after.width - before.width) / 2
  const dy = (after.height - before.height) / 2
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, image, after)
}

export function zoomPercent(view: ImageView): number {
  return Math.round(view.scale * 100)
}

const LINE_HEIGHT = 16
const PAGE_HEIGHT = 400

// The scale factor one wheel event asks for. A touchpad pinch arrives as a ctrl-wheel with small deltas.
export function wheelZoomFactor(event: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const pixels = event.deltaY * (event.deltaMode === 1 ? LINE_HEIGHT : event.deltaMode === 2 ? PAGE_HEIGHT : 1)
  return 2 ** (-pixels * (event.ctrlKey ? 0.01 : 0.002))
}
