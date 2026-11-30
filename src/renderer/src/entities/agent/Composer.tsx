import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { AGENT_CONTEXT_REFERENCE_LIMIT, PROMPT_IMAGE_COUNT_LIMIT } from '@shared/agents'
import type { Canvas, CanvasNode } from '@shared/domain'
import { indexTree } from '@shared/tree'
import { useCanvasActions, useCanvasData } from '../../canvas/CanvasContext'
import { entities } from '../registry'
import { conversationState, remainingDraft } from './conversationState'
import { Popover } from './Popover'
import { TOO_MANY_IMAGES, admitImages, imageDataUrl, type DraftImage } from './promptImages'
import { icons } from '../../ui/icons'

type ComposerProps = {
  nodeId: string
  // Why the agent cannot be prompted; null when it can.
  blocked: string | null
  running: boolean
  // Resolves with the failure message, or null when the prompt was accepted.
  send(text: string, contextNodeIds: string[], images: readonly DraftImage[]): Promise<string | null>
  interrupt(): Promise<void>
  // Shown in the message box's toolbar, between attach and send: the agent's settings.
  footer?: React.ReactNode
  placeholder?: string
  // Moves the focus to the message box when it turns true.
  autoFocus?: boolean
}

type Relation = 'parent' | 'child' | 'references' | 'selected'

const RELATION_LABELS: Record<Relation, string> = {
  parent: 'parent',
  child: 'child',
  references: 'reference',
  selected: 'picked'
}

// How far one arrow key press moves the message box's top edge, in CSS pixels.
const RESIZE_STEP = 24

const DEFAULT_PLACEHOLDER = 'Message the agent. Enter sends, Shift+Enter adds a line. Paste or drop images.'

// The prompt input with explicit context selection (plan §9): the nodes being shared are always shown, and so
// are the images pasted or dropped into it. The message box grows upward with its text up to a share of the
// node (agent.css), or keeps the height the user dragged its top edge to. Its toolbar holds attach, the agent's
// settings, interrupt, and send.
export function Composer({
  nodeId,
  blocked,
  running,
  send,
  interrupt,
  footer,
  placeholder,
  autoFocus
}: ComposerProps): React.JSX.Element {
  const { canvas } = useCanvasData()
  // The draft and the shared nodes outlive the composer (conversationState.ts).
  const remembered = conversationState(nodeId)
  const [text, setTextState] = useState(remembered.draft)
  const [context, setContextState] = useState<readonly string[]>(remembered.context)
  const setText = (value: string): void => {
    remembered.draft = value
    setTextState(value)
  }
  const setContext = (value: readonly string[]): void => {
    remembered.context = value
    setContextState(value)
  }
  const [images, setImagesState] = useState<readonly DraftImage[]>(remembered.images)
  const setImages = (value: readonly DraftImage[]): void => {
    remembered.images = value
    setImagesState(value)
  }
  // Why the last pasted or dropped files were not all attached.
  const [imageProblem, setImageProblem] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const [height, setHeightState] = useState(remembered.composerHeight)
  const setHeight = (value: number | null): void => {
    remembered.composerHeight = value
    setHeightState(value)
  }
  const input = useRef<HTMLTextAreaElement>(null)
  const [sending, setSending] = useState(false)
  const [interrupting, setInterrupting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const inputId = useId()
  const hintId = useId()
  const connected = useMemo(() => connectedNodes(canvas, nodeId), [canvas, nodeId])
  const byId = useMemo(() => new Map(canvas.nodes.map((node) => [node.id, node])), [canvas])
  // A shared node that was removed from the canvas is no longer shared.
  const shared = context.filter((id) => byId.has(id))
  const canSend = blocked === null && !sending && (text.trim().length > 0 || images.length > 0)

  useEffect(() => {
    if (autoFocus) input.current?.focus()
  }, [autoFocus])

  const submit = async (): Promise<void> => {
    if (!canSend) return
    setSending(true)
    setFailure(null)
    const sentImages = images
    const problem = await send(text, shared, sentImages)
    setSending(false)
    if (problem === null) {
      // Only what was sent: the user may have typed on, shared, or attached more while the prompt was in flight.
      setText(remainingDraft(remembered.draft, text))
      setContext(remembered.context.filter((id) => !shared.includes(id)))
      setImages(remembered.images.filter((image) => !sentImages.includes(image)))
      setImageProblem(null)
    } else {
      setFailure(problem)
    }
  }

  const attach = async (files: readonly File[]): Promise<void> => {
    const { accepted, problems } = admitImages(files, remembered.images.length)
    const read = await Promise.all(accepted.map((file) => readImage(file).catch(() => null)))
    accepted.forEach((file, index) => {
      if (read[index] === null) problems.push(`${file.name || 'The image'} could not be read.`)
    })
    const added = read.filter((image): image is DraftImage => image !== null)
    // Another paste may have landed while these were read.
    const room = Math.max(0, PROMPT_IMAGE_COUNT_LIMIT - remembered.images.length)
    if (added.length > room && !problems.includes(TOO_MANY_IMAGES)) problems.push(TOO_MANY_IMAGES)
    if (added.length > 0 && room > 0) setImages([...remembered.images, ...added.slice(0, room)])
    setImageProblem(problems.length > 0 ? problems.join(' ') : null)
  }

  const acceptsFiles = (event: React.DragEvent): boolean => blocked === null && event.dataTransfer.types.includes('Files')

  return (
    <div
      className={dropping ? 'agent-composer agent-composer--dropping' : 'agent-composer'}
      onDragEnter={(event) => {
        if (!acceptsFiles(event)) return
        event.preventDefault()
        setDropping(true)
      }}
      onDragOver={(event) => {
        if (!acceptsFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(event) => {
        setDropping(false)
        if (!acceptsFiles(event)) return
        event.preventDefault()
        void attach([...event.dataTransfer.files])
      }}
    >
      <ResizeGrip input={input} onResize={setHeight} />
      <form
        className="agent-composer__form"
        aria-label="Message the agent"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="agent-composer__box">
          {images.length > 0 ? (
            <ul className="agent-attachments" aria-label="Images for the agent">
              {images.map((image, index) => (
                <li key={image.id} className="agent-attachments__item">
                  <img className="agent-attachments__thumbnail" src={imageDataUrl(image)} alt={image.name} title={image.name} draggable={false} />
                  <button
                    type="button"
                    className="agent-context__remove agent-attachments__remove"
                    aria-label={`Remove image ${index + 1}: ${image.name}`}
                    title="Remove"
                    onClick={() => setImages(remembered.images.filter((candidate) => candidate.id !== image.id))}
                  >
                    <icons.remove />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {shared.length > 0 ? (
            <ul className="agent-context" aria-label="Shared with the agent">
              {shared.map((id) => {
                const node = byId.get(id)!
                return (
                  <li key={id} className="agent-context__chip">
                    <span className="agent-context__relation">{RELATION_LABELS[relationOf(connected, id)]}</span>
                    <span className="agent-context__title">{node.title}</span>
                    <button
                      type="button"
                      className="agent-context__remove"
                      aria-label={`Stop sharing ${node.title}`}
                      title="Stop sharing"
                      onClick={() => setContext(context.filter((candidate) => candidate !== id))}
                    >
                      <icons.remove />
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}
          <label htmlFor={inputId} className="agent-composer__label">
            Message
          </label>
          <textarea
            ref={input}
            id={inputId}
            className="cr-input agent-composer__input"
            style={height === null ? undefined : { height }}
            value={text}
            disabled={blocked !== null}
            aria-describedby={blocked ? hintId : undefined}
            placeholder={blocked ?? placeholder ?? DEFAULT_PLACEHOLDER}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'))
              if (files.length === 0) return
              // Copied text that comes with an image, from a document say, is still pasted as text.
              if (!event.clipboardData.types.includes('text/plain')) event.preventDefault()
              void attach(files)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <div className="agent-composer__toolbar">
            <ContextPicker
              nodeId={nodeId}
              connected={connected}
              selected={shared}
              disabled={blocked !== null}
              onChange={setContext}
            />
            {footer}
            {running ? (
              <button
                type="button"
                className="agent-composer__action"
                aria-label="Interrupt"
                title="Interrupt the agent"
                disabled={blocked !== null || interrupting}
                onClick={() => {
                  setInterrupting(true)
                  void interrupt().finally(() => setInterrupting(false))
                }}
              >
                <icons.interrupt />
              </button>
            ) : null}
            <button
              type="submit"
              className="agent-composer__action agent-composer__action--send"
              aria-label="Send"
              title={sending ? 'Sending…' : 'Send (Enter)'}
              aria-busy={sending}
              disabled={!canSend}
            >
              <icons.send />
            </button>
          </div>
        </div>
        {blocked ? (
          <span id={hintId} className="agent-composer__label">
            {blocked}
          </span>
        ) : null}
        {imageProblem ? (
          <p className="agent-composer__failure" role="alert">
            Could not attach: {imageProblem}
          </p>
        ) : null}
        {failure ? (
          <p className="agent-composer__failure" role="alert">
            Could not send: {failure}
          </p>
        ) : null}
      </form>
    </div>
  )
}

function readImage(file: File): Promise<DraftImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      const comma = url.indexOf(',')
      if (comma < 0) reject(new Error('unreadable'))
      else resolve({ id: crypto.randomUUID(), name: file.name || 'Pasted image', mimeType: file.type, data: url.slice(comma + 1) })
    }
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'))
    reader.readAsDataURL(file)
  })
}

// The message box's top edge. Dragging it, or the arrow keys, set the box's height within its CSS bounds;
// a double click lets it follow its text again.
function ResizeGrip({ input, onResize }: { input: RefObject<HTMLTextAreaElement | null>; onResize(height: number | null): void }): React.JSX.Element {
  const drag = useRef<{ y: number; height: number; scale: number } | null>(null)
  const [share, setShare] = useState(0)

  useEffect(() => {
    const element = input.current
    if (!element) return
    const observer = new ResizeObserver(() => setShare(Math.round((element.offsetHeight / bounds(element).max) * 100)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [input])

  const resize = (height: number): void => {
    const element = input.current
    if (!element) return
    const { min, max } = bounds(element)
    onResize(Math.round(Math.min(max, Math.max(min, height))))
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the message box"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={share}
      title="Drag to resize the message box. Double-click to fit its text."
      tabIndex={0}
      className="agent-composer__grip"
      onPointerDown={(event) => {
        const element = input.current
        if (event.button !== 0 || !element) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        // The canvas zoom scales the node; pointer movement is in screen pixels.
        const scale = element.getBoundingClientRect().height / element.offsetHeight || 1
        drag.current = { y: event.clientY, height: element.offsetHeight, scale }
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (start) resize(start.height + (start.y - event.clientY) / start.scale)
      }}
      onPointerUp={() => {
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(event) => {
        const element = input.current
        if (!element) return
        const step = event.key === 'ArrowUp' ? RESIZE_STEP : event.key === 'ArrowDown' ? -RESIZE_STEP : null
        if (step !== null) resize(element.offsetHeight + step)
        else if (event.key === 'Home') resize(0)
        else if (event.key === 'End') resize(Number.MAX_SAFE_INTEGER)
        else return
        event.preventDefault()
      }}
    />
  )
}

// The message box's CSS height bounds, in CSS pixels.
function bounds(element: HTMLElement): { min: number; max: number } {
  const style = getComputedStyle(element)
  const min = Number.parseFloat(style.minHeight)
  const max = Number.parseFloat(style.maxHeight)
  return {
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) && max > 0 ? max : element.offsetHeight
  }
}

type Connected = Array<{ node: CanvasNode; relation: Relation }>

function connectedNodes(canvas: Canvas, nodeId: string): Connected {
  const tree = indexTree(canvas)
  const byId = new Map(canvas.nodes.map((node) => [node.id, node]))
  const result: Connected = []
  const add = (id: string | null, relation: Relation): void => {
    const node = id === null ? undefined : byId.get(id)
    if (node && !node.archived && node.id !== nodeId && !result.some((entry) => entry.node.id === node.id)) {
      result.push({ node, relation })
    }
  }
  add(tree.parentOf(nodeId), 'parent')
  for (const child of tree.childrenOf(nodeId)) add(child, 'child')
  for (const edge of canvas.edges) {
    if (edge.relation !== 'references') continue
    if (edge.fromNodeId === nodeId) add(edge.toNodeId, 'references')
    else if (edge.toNodeId === nodeId) add(edge.fromNodeId, 'references')
  }
  return result
}

function relationOf(connected: Connected, id: string): Relation {
  return connected.find((entry) => entry.node.id === id)?.relation ?? 'selected'
}

function ContextPicker(props: {
  nodeId: string
  connected: Connected
  selected: string[]
  disabled: boolean
  onChange(selected: readonly string[]): void
}): React.JSX.Element {
  const actions = useCanvasActions()
  const { canvas } = useCanvasData()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const full = props.selected.length >= AGENT_CONTEXT_REFERENCE_LIMIT
  const toggle = (id: string, on: boolean): void =>
    props.onChange(on ? [...props.selected, id] : props.selected.filter((candidate) => candidate !== id))
  const picked = props.selected.filter((id) => !props.connected.some((entry) => entry.node.id === id))

  const pick = async (): Promise<void> => {
    setOpen(false)
    const id = await actions.pickNode('Click a node to share it with the agent.')
    if (id !== null && id !== props.nodeId && !props.selected.includes(id) && !full) props.onChange([...props.selected, id])
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="agent-composer__action agent-composer__attach"
        aria-label={`Attach context${props.selected.length > 0 ? ` (${props.selected.length})` : ''}`}
        title="Share connected nodes with the agent"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        <icons.attach />
        {props.selected.length > 0 ? <span className="agent-composer__count">{props.selected.length}</span> : null}
      </button>
      {open && trigger.current ? (
        <Popover anchor={trigger.current} label="Attach context" onClose={() => setOpen(false)} className="agent-context-picker">
          <p className="agent-context-picker__title">Share with the agent</p>
          {props.connected.length === 0 && picked.length === 0 ? (
            <p className="agent-context-picker__empty">No connected nodes.</p>
          ) : null}
          {props.connected.map(({ node, relation }) => (
            <ContextOption
              key={node.id}
              node={node}
              relation={relation}
              checked={props.selected.includes(node.id)}
              disabled={full && !props.selected.includes(node.id)}
              onToggle={(on) => toggle(node.id, on)}
            />
          ))}
          {picked.map((id) => {
            const node = canvas.nodes.find((candidate) => candidate.id === id)
            return node ? (
              <ContextOption key={id} node={node} relation="selected" checked onToggle={(on) => toggle(id, on)} />
            ) : null
          })}
          <div className="agent-context-picker__footer">
            {full ? <span className="agent-context-picker__hint">At most {AGENT_CONTEXT_REFERENCE_LIMIT} nodes.</span> : null}
            <button type="button" className="cr-button" disabled={full} onClick={() => void pick()}>
              Pick a node…
            </button>
          </div>
        </Popover>
      ) : null}
    </>
  )
}

function ContextOption(props: {
  node: CanvasNode
  relation: Relation
  checked: boolean
  disabled?: boolean
  onToggle(on: boolean): void
}): React.JSX.Element {
  const type = entities.has(props.node.entityType) ? entities.resolve(props.node.entityType).displayName : props.node.entityType
  return (
    <label className="cr-choice agent-context-picker__option">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onToggle(event.target.checked)}
      />
      <span className="agent-context-picker__name">{props.node.title}</span>
      <span className="agent-context-picker__meta mono">
        {type} · {RELATION_LABELS[props.relation]}
      </span>
    </label>
  )
}
