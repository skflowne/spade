import type { ImageViewControls } from './useImageView'

// Fit, 1:1, and the current zoom, shared by the node and the full-size view. 100% is one image pixel per
// unit: a screen pixel in the full-size view, a canvas unit in the node.
export function ImageZoomControls({ viewer, buttonClassName }: { viewer: ImageViewControls; buttonClassName: string }): React.JSX.Element {
  return (
    <>
      <button type="button" className={buttonClassName} aria-pressed={viewer.fitted} title="Fit the whole image (0)" onClick={viewer.fit}>
        Fit
      </button>
      <button
        type="button"
        className={buttonClassName}
        aria-pressed={viewer.percent === 100 && !viewer.fitted}
        title="Actual size: one image pixel per pixel (1)"
        onClick={viewer.actualSize}
      >
        1:1
      </button>
      <output className="mono image-zoom__percent" aria-label="Zoom level" data-testid="image-zoom">
        {viewer.percent === null ? '–' : `${viewer.percent}%`}
      </output>
    </>
  )
}
