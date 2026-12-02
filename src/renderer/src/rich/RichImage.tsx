import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Artifact } from '../../../shared/artifacts'
import { useArtifactObserver, useArtifactView } from './artifactState'
import type { ArtifactGesture, ArtifactHandler, ImageHandler, ImageResolution, ImageResolver } from './handlers'
import './rich.css'

type RichImageProps = {
  // An image path, an http(s) URL, or a data: URL (used as is, without asking the resolver).
  src: string
  alt: string
  title?: string | null
  // null for images with no path or link behind them (e.g. data: URLs).
  artifact: Artifact | null
  resolveImage: ImageResolver
  onArtifact: ArtifactHandler
  // A click or right click on the thumbnail. Without it they report the artifact, and an image without one is
  // not clickable.
  onImage?: ImageHandler
  // The thumbnail's accessible name, when the alternative text is not one.
  name?: string
  // A gallery tile: a fixed height, cropped to a bounded shape, instead of the whole image at a bounded height.
  tile?: boolean
}

type Resolution = { src: string; result: ImageResolution }

// The shapes a tile takes: a panorama or a full-page screenshot is cropped (from its top) to stay a thumbnail.
// Outside a gallery only the tall ones are: whole at a bounded height, they would be slivers.
const TILE_MIN_ASPECT = 0.6
const TILE_MAX_ASPECT = 2.4

// An inline thumbnail with bounded height. Unresolvable or broken images render disabled; an image on another
// machine waits for the user to load it, and a remote one is offered as its link. An unavailable image is
// resolved again when the host's view of its path changes (ArtifactStateContext), e.g. once the file it names
// was created.
export function RichImage({ src, alt, title, artifact, resolveImage, onArtifact, onImage, name, tile = false }: RichImageProps): React.JSX.Element {
  const isData = /^data:image\//i.test(src)
  const [resolution, setResolution] = useState<Resolution | null>(null)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  // The loaded image's own size, by the URL it loaded from.
  const [natural, setNatural] = useState<{ url: string; width: number; height: number } | null>(null)
  // The source the user asked to load although it is on another machine.
  const [requested, setRequested] = useState<string | null>(null)
  const explicit = requested === src
  const pathState = useArtifactView(artifact)?.state ?? null
  const placeholder = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (isData) return
    let active = true
    resolveImage(src, explicit ? { explicit: true } : undefined).then(
      (result) => active && setResolution({ src, result }),
      () => active && setResolution({ src, result: { kind: 'unavailable' } })
    )
    return () => {
      active = false
    }
  }, [isData, resolveImage, src, explicit, pathState])

  const result: ImageResolution | undefined = isData
    ? { kind: 'ready', url: src }
    : resolution?.src === src
      ? resolution.result
      : undefined
  const unavailable = result?.kind === 'unavailable' || (result?.kind === 'ready' && failedUrl === result.url)
  useArtifactObserver(placeholder, artifact, unavailable)
  const label = name || alt || title || (isData ? 'image' : src)
  const variant = tile ? ' rich-image--tile' : ''

  if (result === undefined) {
    return <span className={`rich-image rich-image--pending${variant}`} role="img" aria-label={`Loading ${label}`} />
  }

  if (result.kind === 'network') {
    return (
      <span className="rich-image rich-image--network" title={src}>
        <span className="rich-image__note">Network image: {label}</span>
        <button type="button" className="rich-block__action" onClick={() => setRequested(src)}>
          Load
        </button>
      </span>
    )
  }

  if (result.kind === 'unavailable' || unavailable) {
    // Remote images are never loaded into the app; the link behind one still opens.
    if (artifact?.kind === 'url') {
      return (
        <button
          type="button"
          className="rich-image rich-image--remote"
          data-artifact-kind="url"
          title={src}
          onClick={(event) => onArtifact(artifact, event.currentTarget)}
        >
          Remote image: {label}
        </button>
      )
    }
    return (
      <span ref={placeholder} className="rich-image rich-image--missing" title={isData ? undefined : src}>
        Image unavailable: {label}
      </span>
    )
  }

  const url = result.url
  const size = natural?.url === url ? natural : null
  const image = (
    <img
      src={url}
      alt={alt}
      title={title ?? undefined}
      loading="lazy"
      draggable={false}
      onError={() => setFailedUrl(url)}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget
        if (naturalWidth > 0 && naturalHeight > 0) setNatural({ url, width: naturalWidth, height: naturalHeight })
      }}
    />
  )
  const tall = !tile && size !== null && size.width / size.height < TILE_MIN_ASPECT
  const style =
    size && (tile || tall)
      ? ({
          '--image-aspect': Math.min(TILE_MAX_ASPECT, Math.max(TILE_MIN_ASPECT, size.width / size.height)),
          '--image-height': `${size.height}px`
        } as CSSProperties)
      : undefined
  const shape = tall ? ' rich-image--tall' : variant

  if (!onImage && !artifact) {
    return (
      <span className={`rich-image${shape}`} style={style}>
        {image}
      </span>
    )
  }

  const report = (anchor: HTMLElement, gesture: ArtifactGesture): void => {
    if (onImage) onImage({ src, label, artifact }, anchor, gesture)
    else if (artifact) onArtifact(artifact, anchor, gesture)
  }

  return (
    <button
      type="button"
      className={`rich-image rich-image--interactive${shape}`}
      style={style}
      data-artifact-kind="image"
      aria-label={name ?? `Image: ${label}`}
      onClick={(event) => report(event.currentTarget, 'open')}
      onContextMenu={(event) => {
        // The image's menu, not the node's.
        event.preventDefault()
        event.stopPropagation()
        report(event.currentTarget, 'menu')
      }}
    >
      {image}
    </button>
  )
}
