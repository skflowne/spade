import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Size } from '@shared/domain'
import { icons } from '../icons'
import { ImageZoomControls } from './ImageZoomControls'
import { useImageView } from './useImageView'
import './imageViewer.css'

export type LightboxImage = {
  url: string
  // The image's size in pixels; null when only the loaded image can tell.
  width: number | null
  height: number | null
}

type ImageLightboxProps = {
  title: string
  alt: string
  // null while the image is not available: `placeholder` says why.
  image: LightboxImage | null
  placeholder?: string
  // Actions on the shown image, in the footer after the zoom controls.
  actions?: ReactNode
  // The image is one of several: its position among them, and the way to the others (the arrow keys too,
  // while the whole image is shown).
  sequence?: { index: number; count: number; onStep(delta: -1 | 1): void }
  onClose(): void
  // Where keyboard focus goes once the lightbox is gone, resolved then.
  returnFocusTo(): HTMLElement | null
}

// The image fitted to the window, at 1:1, or zoomed and panned. A modal <dialog> portalled out of the node: inside
// it, the canvas transform would not matter (top layer), but the inactive body's `inert` would.
export function ImageLightbox({ title, alt, image, placeholder, actions, sequence, onClose, returnFocusTo }: ImageLightboxProps): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const returnFocus = useRef(returnFocusTo)
  returnFocus.current = returnFocusTo

  useLayoutEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => {
      // The dialog is unmounted rather than closed, which would skip the browser's own focus restore; and
      // the rest of the window stays inert, refusing focus, until it is closed.
      if (dialog?.open) dialog.close()
      const target = returnFocus.current()
      if (target?.isConnected) target.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <dialog
      ref={ref}
      className="cr-dialog image-lightbox"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // Handled here, so the canvas's own Escape (leave the active node) does not also run.
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose()
      }}
      // React events bubble through portals; this click must not activate the node behind the dialog.
      onClick={(event) => event.stopPropagation()}
    >
      {/* Keyed by image: each one opens fitted, with its own size. */}
      <LightboxView
        key={image?.url ?? ''}
        titleId={titleId}
        title={title}
        alt={alt}
        image={image}
        placeholder={placeholder}
        actions={actions}
        sequence={sequence}
        onClose={onClose}
      />
    </dialog>,
    document.body
  )
}

type LightboxViewProps = Pick<ImageLightboxProps, 'title' | 'alt' | 'image' | 'placeholder' | 'actions' | 'sequence' | 'onClose'> & {
  titleId: string
}

function LightboxView({ titleId, title, alt, image, placeholder, actions, sequence, onClose }: LightboxViewProps): React.JSX.Element {
  // The size the loaded image reports, for an image that came without one.
  const [measured, setMeasured] = useState<Size | null>(null)
  const size: Size | null =
    image && image.width !== null && image.height !== null ? { width: image.width, height: image.height } : measured
  const viewer = useImageView(size, true)
  const several = sequence !== undefined && sequence.count > 1

  return (
    <>
      <header className="cr-dialog__header image-lightbox__header">
        <h2 id={titleId}>{title}</h2>
        {size ? (
          <span className="mono image-lightbox__size">
            {size.width}×{size.height}
          </span>
        ) : null}
        {several ? (
          <span className="mono image-lightbox__size" data-testid="image-position">
            {sequence.index + 1} / {sequence.count}
          </span>
        ) : null}
      </header>
      <div
        ref={viewer.stageRef}
        className={['image-stage', 'image-stage--interactive', 'image-lightbox__stage', viewer.panning ? 'image-stage--panning' : '']
          .filter(Boolean)
          .join(' ')}
        role="group"
        aria-label="Image view"
        tabIndex={0}
        onPointerDown={viewer.onPointerDown}
        onKeyDown={(event) => {
          // With the whole image shown there is nothing to pan: the arrows go to the neighbouring images.
          if (several && viewer.fitted && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault()
            sequence.onStep(event.key === 'ArrowLeft' ? -1 : 1)
            return
          }
          viewer.onKeyDown(event)
        }}
      >
        {image ? (
          <img
            className={viewer.imageStyle ? 'image-stage__image image-stage__image--placed' : 'image-stage__image'}
            style={viewer.imageStyle}
            src={image.url}
            alt={alt}
            width={size?.width}
            height={size?.height}
            decoding="async"
            draggable={false}
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget
              if (naturalWidth > 0 && naturalHeight > 0) setMeasured({ width: naturalWidth, height: naturalHeight })
            }}
          />
        ) : (
          <p className="image-lightbox__placeholder" role="status">
            {placeholder ?? 'Loading image…'}
          </p>
        )}
      </div>
      <footer className="cr-dialog__footer image-lightbox__footer">
        {several ? (
          <>
            <button type="button" className="cr-button cr-button--ghost image-lightbox__step" aria-label="Previous image" title="Previous image (←)" onClick={() => sequence.onStep(-1)}>
              <icons.back />
            </button>
            <button type="button" className="cr-button cr-button--ghost image-lightbox__step" aria-label="Next image" title="Next image (→)" onClick={() => sequence.onStep(1)}>
              <icons.forward />
            </button>
          </>
        ) : null}
        <ImageZoomControls viewer={viewer} buttonClassName="cr-button cr-button--ghost" />
        <span className="image-lightbox__spacer" />
        {actions}
        <button type="button" className="cr-button cr-button--primary" onClick={onClose} autoFocus>
          Close
        </button>
      </footer>
    </>
  )
}
