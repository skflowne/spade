import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { AGENT_CONTEXT_REFERENCE_LIMIT } from '@shared/agents'
import type { Canvas, CanvasNode } from '@shared/domain'
import { indexTree } from '@shared/tree'
import { useCanvasActions, useCanvasData } from '../../canvas/CanvasContext'
import { entities } from '../registry'
import { conversationState, remainingDraft } from './conversationState'
import { Popover } from './Popover'
import { icons } from '../../ui/icons'

type ComposerProps = {
  nodeId: string
  // Why the agent cannot be prompted; null when it can.
  blocked: string | null
  running: boolean
  // Resolves with the failure message, or null when the prompt was accepted.
  send(text: string, contextNodeIds: string[]): Promise<string | null>
  interrupt(): Promise<void>
  // Shown under the message box, e.g. the agent's settings.
  footer?: React.ReactNode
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

// The prompt input with explicit context selection (plan §9): the nodes being shared are always shown. The
// message box grows upward with its text up to a share of the node (agent.css), or keeps the height the user
// dragged its top edge to.
export function Composer({ nodeId, blocked, running, send, interrupt, footer }: ComposerProps): React.JSX.Element {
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
  const canSend = blocked === null && !sending && text.trim().length > 0

  const submit = async (): Promise<void> => {
    if (!canSend) return
    setSending(true)
    setFailure(null)
    const problem = await send(text, shared)
    setSending(false)
    if (problem === null) {
      // Only what was sent: the user may have typed on, or shared more, while the prompt was in flight.
      setText(remainingDraft(remembered.draft, text))
      setContext(remembered.context.filter((id) => !shared.includes(id)))
    } else {
      setFailure(problem)
    }
  }

  return (
    <div className="agent-composer">
      <ResizeGrip input={input} onResize={setHeight} />
      <form
        className="agent-composer__form"
        aria-label="Message the agent"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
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
          placeholder={blocked ? '' : 'Message the agent. Enter sends, Shift+Enter adds a line.'}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <div className="agent-composer__actions">
          <ContextPicker
            nodeId={nodeId}
            connected={connected}
            selected={shared}
            disabled={blocked !== null}
            onChange={setContext}
          />
          {blocked ? (
            <span id={hintId} className="agent-composer__hint">
              {blocked}
            </span>
          ) : (
            <span className="agent-composer__hint">{sending ? 'Sending…' : ''}</span>
          )}
          {running ? (
            <button
              type="button"
              className="cr-button"
              disabled={blocked !== null || interrupting}
              onClick={() => {
                setInterrupting(true)
                void interrupt().finally(() => setInterrupting(false))
              }}
            >
              Interrupt
            </button>
          ) : null}
          <button type="submit" className="cr-button cr-button--primary" disabled={!canSend}>
            Send
          </button>
        </div>
        {failure ? (
          <p className="agent-composer__failure" role="alert">
            Could not send: {failure}
          </p>
        ) : null}
      </form>
      {footer}
    </div>
  )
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
  return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) && max > 0 ? max : element.offsetHeight }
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
        className="cr-button cr-button--ghost"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        Attach context{props.selected.length > 0 ? ` (${props.selected.length})` : ''}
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
