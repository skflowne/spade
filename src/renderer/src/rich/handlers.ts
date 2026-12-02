import type { Artifact } from '../../../shared/artifacts'
import type { SpadeAnnotateInput, SpadeSubmitInput } from '../../../shared/richBlocks'

// Host callbacks for rich content. Components never reach the host bridge themselves; the
// conversation renderer supplies these and decides which actions each artifact offers.
// 'open': a click, which does the artifact's main thing. 'menu': a right click, which asks for everything that
// can be done with it.
export type ArtifactGesture = 'open' | 'menu'
export type ArtifactHandler = (artifact: Artifact, anchor: HTMLElement, gesture?: ArtifactGesture) => void
// 'network': an image on another machine, loaded only when the user asks for it.
export type ImageResolution = { kind: 'ready'; url: string } | { kind: 'unavailable' } | { kind: 'network' }
// Maps an image path or URL to a loadable URL (e.g. spade-image:). `explicit`: the user asked for this very
// image. Never rejects.
export type ImageResolver = (src: string, options?: { explicit?: boolean }) => Promise<ImageResolution>
// An image the user asked to see whole. `src` is what the content names (a path, or a data: URL); `artifact`
// is null for an image with no path or link behind it.
export type ShownImage = { src: string; label: string; artifact: Artifact | null }
export type ImageHandler = (image: ShownImage, anchor: HTMLElement, gesture: ArtifactGesture) => void
// The returned promise settles the agent script's `window.spade.submit/annotate` promise.
export type SubmitHandler = (input: SpadeSubmitInput) => Promise<void> | void
export type AnnotateHandler = (input: SpadeAnnotateInput) => Promise<void> | void

export type RichContentHandlers = {
  onArtifact: ArtifactHandler
  resolveImage: ImageResolver
  // A click on a thumbnail. Without it, a thumbnail with an artifact reports to `onArtifact` and one without
  // is not clickable.
  onImage?: ImageHandler
  onSubmit: SubmitHandler
  onAnnotate: AnnotateHandler
  // Escape pressed inside a live HTML answer that the answer did not handle.
  onEscape?: () => void
}
