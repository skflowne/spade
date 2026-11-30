import { useCallback, useEffect, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import type { Point, Size } from '@shared/domain'
import { actualSizeView, fitView, panView, resizeFrame, wheelZoomFactor, zoomPercent, zoomViewAt, type ImageView } from './imageView'

const KEY_ZOOM = 1.25
const KEY_PAN = 48

export type ImageViewControls = {
  // The element whose box is the frame; wheel, drag, and keys on it zoom and pan the image.
  stageRef(element: HTMLElement | null): void
  // Absent until the frame and the image size are known: the image is then shown fitted by CSS alone.
  imageStyle: CSSProperties | undefined
  percent: number | null
  // The view follows the frame, showing the whole image.
  fitted: boolean
  panning: boolean
  fit(): void
  actualSize(): void
  onPointerDown(event: PointerEvent<HTMLElement>): void
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
}

// Zoom and pan of one image in a frame. `interactive` false: the view only follows the frame.
export function useImageView(image: Size | null, interactive: boolean): ImageViewControls {
  const [stage, setStage] = useState<HTMLElement | null>(null)
  const [frame, setFrame] = useState<Size | null>(null)
  // The view with the image and frame it was computed for, so a change of either refits or keeps its center.
  const [state, setState] = useState<{ view: ImageView; image: Size; frame: Size } | null>(null)
  const [panning, setPanning] = useState(false)

  useEffect(() => {
    if (!stage) return
    const observer = new ResizeObserver(() => {
      const next = { width: stage.clientWidth, height: stage.clientHeight }
      setFrame((current) => (current && current.width === next.width && current.height === next.height ? current : next))
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])

  const width = image?.width ?? 0
  const height = image?.height ?? 0
  useEffect(() => {
    if (width <= 0 || height <= 0 || !frame || frame.width <= 0 || frame.height <= 0) return
    const image = { width, height }
    setState((current) => {
      if (!current || current.image.width !== width || current.image.height !== height) return { view: fitView(image, frame), image, frame }
      return { view: resizeFrame(current.view, image, current.frame, frame), image, frame }
    })
  }, [width, height, frame])

  // Applies a change computed against the current image and frame; none before both are known.
  const change = useCallback((update: (view: ImageView, image: Size, frame: Size) => ImageView) => {
    setState((current) => (current ? { ...current, view: update(current.view, current.image, current.frame) } : current))
  }, [])

  // Pointer coordinates are on screen; the canvas may scale the frame. Converts them to frame units.
  const toFrame = useCallback(
    (clientX: number, clientY: number): Point | null => {
      if (!stage) return null
      const rect = stage.getBoundingClientRect()
      const ratio = rect.width > 0 ? stage.offsetWidth / rect.width : 1
      return { x: (clientX - rect.left) * ratio - stage.clientLeft, y: (clientY - rect.top) * ratio - stage.clientTop }
    },
    [stage]
  )

  // A native listener: React's wheel listeners are passive, and the page must not scroll or zoom.
  useEffect(() => {
    if (!stage || !interactive) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const point = toFrame(event.clientX, event.clientY)
      if (!point) return
      const factor = wheelZoomFactor(event)
      change((view, image, frame) => zoomViewAt(view, view.scale * factor, point, image, frame))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [stage, interactive, toFrame, change])

  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    if (!interactive || !event.isPrimary || event.button !== 0 || !stage) return
    const target = event.currentTarget
    const pointerId = event.pointerId
    let last = toFrame(event.clientX, event.clientY)
    if (!last) return
    target.setPointerCapture(pointerId)
    setPanning(true)
    const move = (moveEvent: globalThis.PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      const point = toFrame(moveEvent.clientX, moveEvent.clientY)
      if (!point || !last) return
      const dx = point.x - last.x
      const dy = point.y - last.y
      last = point
      change((view, image, frame) => panView(view, dx, dy, image, frame))
    }
    const end = (endEvent: globalThis.PointerEvent): void => {
      if (endEvent.pointerId !== pointerId) return
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', end)
      target.removeEventListener('pointercancel', end)
      setPanning(false)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', end)
    target.addEventListener('pointercancel', end)
  }

  const fit = useCallback(() => change((_view, image, frame) => fitView(image, frame)), [change])
  const actualSize = useCallback(() => change(actualSizeView), [change])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!interactive || event.altKey || event.ctrlKey || event.metaKey) return
    const center = (frame: Size): Point => ({ x: frame.width / 2, y: frame.height / 2 })
    const actions: Record<string, () => void> = {
      '+': () => change((view, image, frame) => zoomViewAt(view, view.scale * KEY_ZOOM, center(frame), image, frame)),
      '=': () => change((view, image, frame) => zoomViewAt(view, view.scale * KEY_ZOOM, center(frame), image, frame)),
      '-': () => change((view, image, frame) => zoomViewAt(view, view.scale / KEY_ZOOM, center(frame), image, frame)),
      '0': fit,
      '1': actualSize,
      ArrowLeft: () => change((view, image, frame) => panView(view, KEY_PAN, 0, image, frame)),
      ArrowRight: () => change((view, image, frame) => panView(view, -KEY_PAN, 0, image, frame)),
      ArrowUp: () => change((view, image, frame) => panView(view, 0, KEY_PAN, image, frame)),
      ArrowDown: () => change((view, image, frame) => panView(view, 0, -KEY_PAN, image, frame))
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  return {
    stageRef: setStage,
    imageStyle: state
      ? {
          width: state.image.width,
          height: state.image.height,
          transform: `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`
        }
      : undefined,
    percent: state ? zoomPercent(state.view) : null,
    fitted: state?.view.fitted ?? true,
    panning,
    fit,
    actualSize,
    onPointerDown,
    onKeyDown
  }
}
