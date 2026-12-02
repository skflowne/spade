import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { IMAGE_ENTITY, WEB_PAGE_ENTITY } from '@shared/builtinEntities'
import { decodeFileUrl, type Artifact } from '@shared/artifacts'
import type { NodeSeed } from '@shared/commands'
import type { SourceArtifact } from '@shared/domain'
import type { Result } from '@shared/ipc'
import {
  ArtifactStateContext,
  type ArtifactGesture,
  type ArtifactHandler,
  type ImageResolution,
  type ImageResolver,
  type ShownImage
} from '../../rich'
import { ImageLightbox } from '../../ui/imageViewer/ImageLightbox'
import type { EntityHost } from '../types'
import { ARTIFACT_ACTION_LABELS, decodeImageDataUrl, presentArtifact, type ArtifactActionId, type ArtifactState } from './artifactActions'
import { ConversationArtifacts } from './artifactStates'
import { PathChecks, type PathCheck } from './pathChecks'
import { Popover } from './Popover'

// Rich conversation artifacts (plan §7.1): one actions popover for every path and link in the conversation, the
// full-size view a thumbnail opens with the image's actions, and the conversation's path existence checks
// (pathChecks.ts), which the rich components show through ArtifactStateContext. Every action is a bridge
// command; the renderer never decides to launch anything, and nothing passive touches a network path outside
// the project.

export type ArtifactServices = {
  // A click on an image path spawns it as a child Image node; any other click, or a right click, opens the
  // artifact's actions.
  onArtifact: ArtifactHandler
  resolveImage: ImageResolver
  // `images[index]`, among a message's images. A click spawns it as a child Image node; a right click opens its
  // actions, whose full-size view has the others one step away.
  onImage(images: readonly ShownImage[], index: number, anchor: HTMLElement, gesture: ArtifactGesture): void
}

const ArtifactContext = createContext<ArtifactServices | null>(null)

export function useArtifacts(): ArtifactServices {
  const services = useContext(ArtifactContext)
  if (!services) throw new Error('Artifact actions are only available inside an agent conversation')
  return services
}

type Viewed = { images: readonly ShownImage[]; index: number; opener: HTMLElement }
// `gallery`: the images the artifact was shown among, for its full-size view.
type Open = { artifact: Artifact; anchor: HTMLElement; gallery?: Omit<Viewed, 'opener'> }
type Spawn = (seed: NodeSeed, sourceArtifact: SourceArtifact) => void

type ArtifactLayerProps = {
  projectId: string
  projectRoot: string
  nodeId: string
  host: EntityHost
  // Changes whenever the conversation does: paths found missing may exist now.
  revision: unknown
  children: ReactNode
}

export function ArtifactLayer({ projectId, projectRoot, nodeId, host, revision, children }: ArtifactLayerProps): React.JSX.Element {
  const checks = useMemo(
    () =>
      new PathChecks({
        projectRoot,
        now: () => Date.now(),
        inspect: (path, explicit) => window.spadeHost.files.inspectPath(projectId, path, explicit ? { explicit: true } : undefined)
      }),
    [projectId, projectRoot]
  )
  const states = useMemo(() => new ConversationArtifacts(checks), [checks])
  useEffect(() => () => states.dispose(), [states])
  useEffect(() => states.recheck(), [states, revision])

  const resolveImage = useImageResolver(projectId, checks)
  const [open, setOpen] = useState<Open | null>(null)
  const [viewed, setViewed] = useState<Viewed | null>(null)

  const services = useMemo<ArtifactServices>(() => {
    const showActions = (artifact: Artifact, anchor: HTMLElement, gallery?: Open['gallery']): void => {
      const show = (): void => setOpen({ artifact, anchor, gallery })
      const known = artifact.kind === 'path' ? checks.get(artifact.value) : undefined
      if (!known || !isNegative(known)) {
        show()
        return
      }
      // Found missing, or not checkable, earlier: it may exist now. Still missing, it offers nothing.
      void checks.check(artifact.value, { refresh: true }).then((result) => {
        if (result.status === 'done' && result.info.kind === 'missing') return
        if (anchor.isConnected) show()
      })
    }
    // The image becomes a child of this conversation's node at once, and is shown. A path that cannot be
    // spawned from as it is (on another machine, or not checkable) opens its actions instead, which say why.
    const spawnImagePath = async (artifact: Artifact, anchor: HTMLElement): Promise<void> => {
      const result = await checks.check(artifact.value, { refresh: true })
      if (result.status === 'done' && result.info.kind === 'file') {
        await spawnChild(
          { entityType: IMAGE_ENTITY, config: { source: { kind: 'path', path: result.info.absolutePath } } },
          { kind: 'image', value: artifact.value }
        )
      } else if (result.status === 'done' && result.info.kind === 'missing') {
        host.notify(`Image not found: ${artifact.value}`)
      } else if (anchor.isConnected) {
        setOpen({ artifact, anchor })
      }
    }
    const spawnChild = async (seed: NodeSeed, sourceArtifact: SourceArtifact): Promise<void> => {
      const response = await host.execute({ type: 'spawnChild', sourceNodeId: nodeId, node: seed, origin: 'artifact', sourceArtifact })
      if (response.ok && response.nodeId) host.focusNode(response.nodeId)
    }
    return {
      onArtifact(artifact, anchor, gesture = 'open') {
        if (gesture === 'open' && artifact.kind === 'path' && artifact.isImage) void spawnImagePath(artifact, anchor)
        else showActions(artifact, anchor)
      },
      resolveImage,
      onImage(images, index, anchor, gesture) {
        const image = images[index]
        if (gesture === 'open') {
          if (image.artifact?.kind === 'path') void spawnImagePath(image.artifact, anchor)
          else if (image.artifact === null) void spawnInlineImage(image.src, (seed, source) => void spawnChild(seed, source), host.notify)
          else showActions(image.artifact, anchor)
          return
        }
        // An inline image has no path to act on: its full-size view is its menu.
        if (image.artifact) showActions(image.artifact, anchor, { images, index })
        else setViewed({ images, index, opener: anchor })
      }
    }
  }, [checks, resolveImage, host, nodeId])

  const openImages = (images: readonly ShownImage[], index: number, anchor: HTMLElement): void => {
    setOpen(null)
    setViewed({ images, index, opener: anchor })
  }

  // From the actions menu and the full-size view: the user chooses where the node goes.
  const spawn: Spawn = (seed, sourceArtifact) => {
    void host.requestSpawn({ seed, origin: 'artifact', sourceNodeId: nodeId, sourceArtifact })
  }

  return (
    <ArtifactContext.Provider value={services}>
      <ArtifactStateContext.Provider value={states}>{children}</ArtifactStateContext.Provider>
      {open ? (
        <ArtifactPopover
          key={open.artifact.value}
          open={open}
          projectId={projectId}
          services={services}
          openImages={openImages}
          checks={checks}
          onClose={() => setOpen(null)}
          onSpawn={spawn}
        />
      ) : null}
      {viewed ? (
        <ImageViewer
          viewed={viewed}
          projectId={projectId}
          checks={checks}
          resolveImage={resolveImage}
          onStep={(delta) =>
            setViewed((current) =>
              current ? { ...current, index: (current.index + delta + current.images.length) % current.images.length } : current
            )
          }
          onClose={() => setViewed(null)}
          onSpawn={spawn}
          notify={host.notify}
        />
      ) : null}
    </ArtifactContext.Provider>
  )
}

function isNegative(check: PathCheck): boolean {
  return check.status === 'failed' || check.info.kind === 'missing'
}

// Images by source. Only loadable URLs are kept: an unavailable image may appear later, and a network image
// outside the project is described only once the user asked for it (which approves its path).
function useImageResolver(projectId: string, checks: PathChecks): ImageResolver {
  const cache = useMemo(() => ({ ready: new Map<string, string>(), pending: new Map<string, Promise<ImageResolution>>() }), [checks])
  return useCallback<ImageResolver>(
    (src, options) => {
      if (/^data:image\//i.test(src)) return Promise.resolve({ kind: 'ready', url: src })
      // Remote images are not loaded into the app (its content policy allows only local images).
      if (/^https?:/i.test(src)) return Promise.resolve({ kind: 'unavailable' })
      const ready = cache.ready.get(src)
      if (ready) return Promise.resolve({ kind: 'ready', url: ready })
      const path = /^file:/i.test(src) ? (decodeFileUrl(src) ?? src) : src
      const explicit = options?.explicit === true
      if (!explicit && !checks.mayTouch(path)) return Promise.resolve({ kind: 'network' })
      const pending = explicit ? undefined : cache.pending.get(src)
      if (pending) return pending
      const describe = window.spadeHost.files
        .describeImage(projectId, { kind: 'path', path }, explicit ? { explicit: true } : undefined)
        .then(
          (result): ImageResolution => {
            if (result.ok) {
              cache.ready.set(src, result.image.url)
              if (explicit) checks.approve(path)
              return { kind: 'ready', url: result.image.url }
            }
            return result.error.code === 'network-path' ? { kind: 'network' } : { kind: 'unavailable' }
          },
          (): ImageResolution => ({ kind: 'unavailable' })
        )
        .finally(() => {
          if (cache.pending.get(src) === describe) cache.pending.delete(src)
        })
      if (!explicit) cache.pending.set(src, describe)
      return describe
    },
    [projectId, checks, cache]
  )
}

type ArtifactPopoverProps = {
  open: Open
  projectId: string
  services: ArtifactServices
  // Shows `images[index]` at full size, with the others one step away.
  openImages(images: readonly ShownImage[], index: number, anchor: HTMLElement): void
  checks: PathChecks
  onClose(): void
  onSpawn: Spawn
}

const STATE_NOTES: Record<ArtifactState, string | null> = {
  checking: 'Checking…',
  file: 'File',
  image: 'File',
  folder: 'Folder',
  missing: 'Not found',
  unchecked: 'Network path — not checked',
  unknown: 'Could not check',
  url: null
}

const STATE_HINTS: Partial<Record<ArtifactState, string>> = {
  missing: 'This path does not exist in the project.',
  unchecked: 'SPADE does not contact other machines on its own. Check this path to look it up.',
  unknown: 'SPADE could not check this path.'
}

function ArtifactPopover({ open, projectId, services, openImages, checks, onClose, onSpawn }: ArtifactPopoverProps): React.JSX.Element {
  const { artifact, anchor, gallery } = open
  const path = artifact.kind === 'path' ? artifact.value : null
  const check = useSyncExternalStore(checks.subscribe, () => (path === null ? undefined : checks.get(path)))
  const info = check?.status === 'done' ? check.info : undefined
  const [thumbnail, setThumbnail] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (path !== null) void checks.check(path)
  }, [path, checks])

  const presentation = presentArtifact(artifact, check?.status === 'failed' ? 'failed' : info)

  useEffect(() => {
    if (presentation.state !== 'image' || !info) return
    let active = true
    void services.resolveImage(info.absolutePath).then((result) => active && setThumbnail(result.kind === 'ready' ? result.url : null))
    return () => {
      active = false
    }
  }, [presentation.state, info, services])

  const value = artifact.value
  const location = artifact.line ? `:${artifact.line}` : ''
  const label = artifact.kind === 'url' ? 'Link' : artifact.isImage ? 'Image' : 'Path'
  const bridge = window.spadeHost.files

  const finish = async (task: Promise<Result>): Promise<void> => {
    setBusy(true)
    setFailure(null)
    const result = await task.catch((error: unknown): Result => ({
      ok: false,
      error: { code: 'failed', message: error instanceof Error ? error.message : String(error) }
    }))
    setBusy(false)
    if (result.ok) onClose()
    else setFailure(result.error.message)
  }

  // The user asked for this very path: the one check allowed to reach a network path outside the project.
  const checkExplicitly = async (path: string): Promise<void> => {
    setBusy(true)
    setFailure(null)
    const result = await checks.check(path, { explicit: true })
    setBusy(false)
    if (result.status === 'failed') setFailure('Could not check this path.')
  }

  const run = (action: ArtifactActionId): void => {
    const resolvedPath = info && info.kind !== 'missing' ? info.absolutePath : value
    switch (action) {
      case 'check':
        if (path !== null) void checkExplicitly(path)
        return
      case 'reveal':
      case 'open-folder':
        void finish(bridge.reveal(projectId, resolvedPath))
        return
      case 'copy-path':
        void finish(bridge.copyText(resolvedPath))
        return
      case 'copy-url':
        void finish(bridge.copyText(value))
        return
      case 'open-browser':
        void finish(bridge.openExternal(value))
        return
      case 'enlarge':
        // The full-size view takes the popover's place.
        if (gallery) openImages(gallery.images, gallery.index, anchor)
        else openImages([{ src: resolvedPath, label: value, artifact }], 0, anchor)
        return
      case 'spawn-webpage':
        onClose()
        onSpawn({ entityType: WEB_PAGE_ENTITY, config: { url: value } }, { kind: 'url', value })
        return
      case 'spawn-image':
        onClose()
        onSpawn({ entityType: IMAGE_ENTITY, config: { source: { kind: 'path', path: resolvedPath } } }, { kind: 'image', value })
        return
    }
  }

  const disabledFor = (action: ArtifactActionId): boolean =>
    busy || (action === 'enlarge' && !thumbnail) || (action === 'spawn-image' && !info)
  const note = STATE_NOTES[presentation.state]
  const hint = STATE_HINTS[presentation.state]

  return (
    <Popover anchor={anchor} label={`${label} actions`} onClose={onClose} className="agent-artifact-popover">
      <header className="agent-artifact-popover__header">
        <span className="agent-artifact-popover__kind">{label}</span>
        {note ? <span className={`agent-artifact-popover__state agent-artifact-popover__state--${presentation.state}`}>{note}</span> : null}
      </header>
      <p className="agent-artifact-popover__value mono" title={value}>
        {value}
        {location}
      </p>
      {hint ? <p className="agent-artifact-popover__hint">{hint}</p> : null}
      {thumbnail && presentation.state === 'image' ? (
        <img className="agent-artifact-popover__thumbnail" src={thumbnail} alt={`Preview of ${value}`} draggable={false} />
      ) : null}
      <div className="agent-artifact-popover__actions">
        {presentation.actions.map((action) => (
          <button
            key={action}
            type="button"
            className="cr-menu__item"
            disabled={disabledFor(action)}
            onClick={() => run(action)}
          >
            {ARTIFACT_ACTION_LABELS[action]}
          </button>
        ))}
      </div>
      {failure ? (
        <p className="agent-artifact-popover__failure" role="alert">
          {failure}
        </p>
      ) : null}
    </Popover>
  )
}

type ImageViewerProps = {
  viewed: Viewed
  projectId: string
  checks: PathChecks
  resolveImage: ImageResolver
  onStep(delta: -1 | 1): void
  onClose(): void
  onSpawn: Spawn
  notify(message: string): void
}

// The image a thumbnail opened, at full size (fit, 1:1, zoom, pan), with what can be done with it: an image
// from a file is revealed, copied by path, or spawned as an Image node on that path; an inline one is stored
// in the asset store first.
function ImageViewer({ viewed, projectId, checks, resolveImage, onStep, onClose, onSpawn, notify }: ImageViewerProps): React.JSX.Element {
  const image = viewed.images[viewed.index]
  const [resolution, setResolution] = useState<{ src: string; result: ImageResolution } | null>(null)
  const [busy, setBusy] = useState(false)
  const path = image.artifact?.kind === 'path' ? image.artifact.value : null

  useEffect(() => {
    let active = true
    void resolveImage(image.src).then((result) => active && setResolution({ src: image.src, result }))
    return () => {
      active = false
    }
  }, [image.src, resolveImage])

  const result = resolution?.src === image.src ? resolution.result : undefined
  const url = result?.kind === 'ready' ? result.url : null

  // Where the file is, as the main process resolved it.
  const located = async (value: string): Promise<string> => {
    const check = await checks.check(value)
    return check.status === 'done' && check.info.kind !== 'missing' ? check.info.absolutePath : value
  }

  const run = async (task: (target: string) => Promise<Result>, failure: string): Promise<void> => {
    if (path === null) return
    setBusy(true)
    const outcome = await located(path)
      .then(task)
      .catch((error: unknown): Result => ({ ok: false, error: { code: 'failed', message: error instanceof Error ? error.message : String(error) } }))
    setBusy(false)
    if (!outcome.ok) notify(`${failure}: ${outcome.error.message}`)
  }

  const spawn = async (): Promise<void> => {
    onClose()
    if (path === null) {
      await spawnInlineImage(image.src, onSpawn, notify)
      return
    }
    onSpawn({ entityType: IMAGE_ENTITY, config: { source: { kind: 'path', path: await located(path) } } }, { kind: 'image', value: path })
  }

  const bridge = window.spadeHost.files
  return (
    <ImageLightbox
      title={path ?? image.label}
      alt={image.label}
      image={url ? { url, width: null, height: null } : null}
      placeholder={result === undefined ? 'Loading image…' : 'This image is unavailable.'}
      sequence={{ index: viewed.index, count: viewed.images.length, onStep }}
      onClose={onClose}
      returnFocusTo={() => viewed.opener}
      actions={
        <>
          {path !== null ? (
            <>
              <button
                type="button"
                className="cr-button cr-button--ghost"
                disabled={busy}
                onClick={() => void run((target) => bridge.reveal(projectId, target), 'Could not reveal the image')}
              >
                {ARTIFACT_ACTION_LABELS.reveal}
              </button>
              <button
                type="button"
                className="cr-button cr-button--ghost"
                disabled={busy}
                onClick={() => void run((target) => bridge.copyText(target), 'Could not copy the path')}
              >
                {ARTIFACT_ACTION_LABELS['copy-path']}
              </button>
            </>
          ) : null}
          <button type="button" className="cr-button" disabled={busy || url === null} onClick={() => void spawn()}>
            {ARTIFACT_ACTION_LABELS['spawn-image']}
          </button>
        </>
      }
    />
  )
}

// Inline images have no file: they are stored in SPADE's asset store before the Image node is created.
async function spawnInlineImage(url: string, onSpawn: Spawn, notify: (message: string) => void): Promise<void> {
  const image = decodeImageDataUrl(url)
  if (!image) {
    notify('This image cannot be opened as a node.')
    return
  }
  const { mimeType, bytes } = image
  const result = await window.spadeHost.files
    .importImage({ data: bytes.slice().buffer, mimeType })
    .catch((reason: unknown) => ({ ok: false as const, error: { code: 'failed', message: reason instanceof Error ? reason.message : String(reason) } }))
  if (!result.ok) {
    notify(`Could not store the image: ${result.error.message}`)
    return
  }
  onSpawn(
    { entityType: IMAGE_ENTITY, config: { source: { kind: 'asset', assetId: result.assetId } } },
    { kind: 'image', value: `asset:${result.assetId}` }
  )
}
