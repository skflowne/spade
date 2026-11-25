import { useId, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Size } from '@shared/domain'
import type { ImageInfo } from '@shared/ipc'
import { ImageZoomControls } from './ImageZoomControls'
import { useImageView } from './useImageView'

type ImageLightboxProps = {
  title: string
  alt: string
  image: ImageInfo
  // The image's size in pixels, null while unknown.
  size: Size | null
  onClose(): void
  // Where keyboard focus goes once the lightbox is gone, resolved then.
  returnFocusTo(): HTMLElement | null
}

// The image fitted to the window, at 1:1, or zoomed and panned. A modal <dialog> portalled out of the node: inside
// it, the canvas transform would not matter (top layer), but the inactive body's `inert` would.
export function ImageLightbox({ title, alt, image, size, onClose, returnFocusTo }: ImageLightboxProps): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const viewer = useImageView(size, true)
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
      <header className="cr-dialog__header image-lightbox__header">
        <h2 id={titleId}>{title}</h2>
        {image.width !== null && image.height !== null ? (
          <span className="mono image-lightbox__size">
            {image.width}×{image.height}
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
        onKeyDown={viewer.onKeyDown}
      >
        <img
          className={viewer.imageStyle ? 'image-stage__image image-stage__image--placed' : 'image-stage__image'}
          style={viewer.imageStyle}
          src={image.url}
          alt={alt}
          width={image.width ?? undefined}
          height={image.height ?? undefined}
          decoding="async"
          draggable={false}
        />
      </div>
      <footer className="cr-dialog__footer">
        <ImageZoomControls viewer={viewer} buttonClassName="cr-button cr-button--ghost" />
        <span className="image-lightbox__spacer" />
        <button type="button" className="cr-button cr-button--primary" onClick={onClose} autoFocus>
          Close
        </button>
      </footer>
    </dialog>,
    document.body
  )
}
