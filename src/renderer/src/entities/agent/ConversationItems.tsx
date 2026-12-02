import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ConversationImage, ConversationItem, ToolCallKind, ToolCallStatus } from '@shared/agents'
import { pathArtifact } from '@shared/artifacts'
import { ArtifactChip, ArtifactText, CodeBlock, RichImage, type ShownImage } from '../../rich'
import { StatusBadge } from '../../ui/StatusBadge'
import type { NodeStatusTone } from '../types'
import { useArtifacts } from './ArtifactLayer'
import { AssistantMessage } from './AssistantMessage'
import { useConversation } from './ConversationContext'
import type { TurnSummary } from './conversationRows'
import { toolCallFacts, turnFacts, type CostFact } from './costFacts'
import { paneKindOf, type PaneKind } from './expansion'
import { icons } from '../../ui/icons'

type ToolCall = Extract<ConversationItem, { kind: 'tool-call' }>

// One conversation item. Memoized on the item object: the timeline keeps unchanged items identical, so a
// streaming message re-renders alone.
export const ConversationItemView = memo(function ConversationItemView({ item }: { item: ConversationItem }): React.JSX.Element {
  switch (item.kind) {
    case 'user-message':
      return (
        <article
          className={item.sender ? 'agent-item agent-message agent-message--agent' : 'agent-item agent-message agent-message--user'}
          data-item-kind={item.kind}
          aria-label={item.sender ? `Message from ${item.sender.title ?? item.sender.agentId}` : 'Your message'}
        >
          {item.sender ? <p className="agent-message__author">From {item.sender.title ?? item.sender.agentId}</p> : null}
          {item.text.trim() ? (
            <BoundedText className="agent-message__text">
              <LinkedText text={item.text} />
            </BoundedText>
          ) : null}
          <ItemImages images={item.images} label={item.sender ? 'Image from the agent' : 'Image you sent'} />
        </article>
      )
    case 'assistant-message':
      return (
        <article className="agent-item agent-message agent-message--assistant" data-item-kind={item.kind} aria-label="Agent message">
          <AssistantMessage itemId={item.id} text={item.text} />
          <ItemImages images={item.images} />
        </article>
      )
    case 'thinking':
      return (
        <Pane kind="thinking" label="Thinking" summary={firstLine(item.text)} itemKind={item.kind}>
          <BoundedText className="agent-thinking">{item.text}</BoundedText>
        </Pane>
      )
    case 'tool-call':
      return <ToolCallPane call={item} />
    case 'todo':
      return (
        <section className="agent-item agent-todo" data-item-kind={item.kind} aria-label="Task list">
          <p className="agent-item__label">Tasks</p>
          <ul>
            {item.items.map((entry, index) => (
              <li key={index} className={entry.done ? 'agent-todo__done' : undefined}>
                <input type="checkbox" checked={entry.done} disabled aria-label={entry.done ? 'Done' : 'Not done'} />
                <span>{entry.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )
    case 'error':
      return (
        <p className="agent-item agent-error" data-item-kind={item.kind} role="note">
          <span className="agent-item__label">Error</span> <LinkedText text={item.message} />
        </p>
      )
    case 'notice':
      return (
        <p className="agent-item agent-notice" data-item-kind={item.kind}>
          <LinkedText text={item.text} />
        </p>
      )
  }
})

function LinkedText({ text }: { text: string }): React.JSX.Element {
  const { onArtifact } = useArtifacts()
  return <ArtifactText text={text} onArtifact={onArtifact} />
}

function firstLine(text: string): string {
  return text.trim().split(/\r?\n/, 1)[0] ?? ''
}

// An expandable pane. Its initial state follows the expansion preference for its kind; toggling it never
// changes the preference. Without a summary, `extra` takes the header's width.
function Pane({
  kind,
  label,
  summary,
  status,
  extra,
  itemKind,
  toolKind,
  children
}: {
  kind: PaneKind
  label: string
  summary: ReactNode | null
  status?: ToolCallStatus
  extra?: ReactNode
  itemKind: ConversationItem['kind']
  toolKind?: ToolCallKind
  children: ReactNode
}): React.JSX.Element {
  const { expansion } = useConversation()
  const [toggled, setToggled] = useState<boolean | null>(null)
  const expanded = toggled ?? expansion[kind]
  const bodyId = useId()
  return (
    <section
      className={expanded ? 'agent-item agent-pane agent-pane--expanded' : 'agent-item agent-pane'}
      data-item-kind={itemKind}
      data-pane-kind={kind}
      data-tool-kind={toolKind}
      data-status={status}
      data-testid="conversation-pane"
    >
      <div className="agent-pane__header">
        <button
          type="button"
          className={summary === null ? 'agent-pane__toggle agent-pane__toggle--label' : 'agent-pane__toggle'}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setToggled(!expanded)}
        >
          <span className="agent-pane__chevron" aria-hidden="true">
            {expanded ? <icons.expanded /> : <icons.collapsed />}
          </span>
          <span className="agent-pane__label">{label}</span>
          {summary === null ? null : <span className="agent-pane__summary">{summary}</span>}
        </button>
        {extra}
        {/* A finished call says nothing: only what still runs, failed, or was canceled is flagged. */}
        {status && status !== 'completed' ? <StatusBadge status={{ label: status, tone: TOOL_STATUS_TONE[status], running: status === 'running' }} /> : null}
      </div>
      {expanded ? (
        <div id={bodyId} className="agent-pane__body">
          {children}
        </div>
      ) : null}
    </section>
  )
}

const TOOL_STATUS_TONE: Record<ToolCallStatus, NodeStatusTone> = {
  running: 'info',
  completed: 'success',
  failed: 'danger',
  canceled: 'neutral'
}

const TOOL_LABELS: Record<ToolCallKind, string> = {
  read: 'Read',
  edit: 'Edit',
  shell: 'Shell',
  search: 'Search',
  fetch: 'Fetch',
  subagent: 'Sub-agent',
  other: 'Tool'
}

function ToolCallPane({ call }: { call: ToolCall }): React.JSX.Element {
  const { onArtifact } = useArtifacts()
  const { subagentIds, openSubagent } = useConversation()
  const kind = paneKindOf(call) ?? 'toolCall'
  const linkedSubagent = call.toolKind === 'subagent' && subagentIds.has(call.callId)
  const [opening, setOpening] = useState(false)
  const extra = (
    <>
      {call.path ? (
        <span className="agent-pane__path">
          <ArtifactChip
            artifact={pathArtifact(call.path)}
            // Clipped at its start when the row is too narrow (agent.css): <bdi> keeps the path in its own order.
            text={
              <span className="agent-pane__clip">
                <bdi>{call.path}</bdi>
              </span>
            }
            onArtifact={onArtifact}
          />
        </span>
      ) : null}
      <FactList className="agent-pane__facts" label="Tool call details" facts={toolCallFacts(call)} />
      {linkedSubagent ? (
        <button
          type="button"
          className="cr-button cr-button--ghost agent-pane__action"
          disabled={opening}
          onClick={() => {
            setOpening(true)
            void openSubagent(call.callId).finally(() => setOpening(false))
          }}
        >
          Open as node
        </button>
      ) : null}
    </>
  )
  return (
    <Pane
      kind={kind}
      label={TOOL_LABELS[call.toolKind]}
      // The path chip says what the summary would.
      summary={call.path ? null : <span className="mono">{call.summary || call.name}</span>}
      status={call.status}
      extra={extra}
      itemKind="tool-call"
      toolKind={call.toolKind}
    >
      <ToolCallDetails call={call} />
    </Pane>
  )
}

function ToolCallDetails({ call }: { call: ToolCall }): React.JSX.Element {
  const sections: ReactNode[] = []
  switch (call.toolKind) {
    case 'shell':
      // One terminal: the command, then what it printed.
      sections.push(
        <div key="terminal" className="agent-tool__terminal">
          <pre className="agent-tool__command" aria-label="Command">
            <span className="agent-tool__prompt" aria-hidden="true">
              ${' '}
            </span>
            <LinkedText text={call.input ?? call.summary} />
          </pre>
          {call.output ? <Output label="Output" text={call.output} lines={call.size?.lines} /> : null}
        </div>
      )
      break
    case 'read':
      sections.push(call.output ? <Output key="content" label="Content" text={call.output} lines={call.size?.lines} /> : null)
      break
    case 'edit':
      sections.push(
        call.diff ? (
          <BoundedText key="diff" className="agent-diff" lines={call.size?.lines}>
            <CodeBlock text={call.diff} language="diff" title={call.path} />
          </BoundedText>
        ) : (
          <InputOutput key="io" call={call} />
        )
      )
      break
    default:
      sections.push(call.input || call.output ? <InputOutput key="io" call={call} /> : null)
  }
  return (
    <>
      {sections}
      {call.error ? (
        <p className="agent-tool__error" role="note">
          <LinkedText text={call.error} />
        </p>
      ) : null}
      <ItemImages images={call.images} />
      {sections.every((section) => section === null) && !call.error && call.images.length === 0 ? (
        <p className="agent-tool__empty">{call.status === 'running' ? 'Running…' : 'No output.'}</p>
      ) : null}
    </>
  )
}

// What went in and what came out; told apart by a caption only when both are there.
function InputOutput({ call }: { call: ToolCall }): React.JSX.Element {
  const both = Boolean(call.input && call.output)
  return (
    <>
      {call.input ? <Output label="Input" text={call.input} captioned={both} /> : null}
      {call.output ? <Output label="Output" text={call.output} lines={call.size?.lines} captioned={both} /> : null}
    </>
  )
}

function Output({ label, text, lines, captioned = false }: { label: string; text: string; lines?: number; captioned?: boolean }): React.JSX.Element {
  return (
    <div className="agent-tool__section" role="group" aria-label={label}>
      {captioned ? (
        <p className="agent-tool__caption" aria-hidden="true">
          {label}
        </p>
      ) : null}
      <BoundedText className="agent-tool__output" lines={lines}>
        <LinkedText text={text} />
      </BoundedText>
    </div>
  )
}

// The finished turn's totals, under its last item.
export function TurnFooter({ turn }: { turn: TurnSummary }): React.JSX.Element {
  return (
    <div className="agent-turn" data-testid="agent-turn" data-turn-id={turn.turnId}>
      <FactList className="agent-turn__facts" label="Turn totals" facts={turnFacts(turn)} />
    </div>
  )
}

// Compact facts for sight, exact on hover; assistive technology reads the exact details instead.
function FactList({ className, label, facts }: { className: string; label: string; facts: CostFact[] }): React.JSX.Element | null {
  if (facts.length === 0) return null
  const details = facts.map(({ detail }) => detail)
  return (
    <span className={`${className} mono`} role="group" aria-label={label} title={details.join('\n')}>
      <span className="agent-facts__values" aria-hidden="true">
        {facts.map((fact, index) => (
          <span key={index} className={fact.tone ? `agent-fact agent-fact--${fact.tone}` : 'agent-fact'}>
            {fact.text}
          </span>
        ))}
      </span>
      <span className="agent-facts__details">{details.join('. ')}</span>
    </span>
  )
}

const BOUNDED_HEIGHT = 240

// Long content is clipped to a sensible height until the user asks for more; then it scrolls. `lines` is
// the whole text's line count when the shown text may be truncated.
function BoundedText({ className, lines, children }: { className: string; lines?: number; children: ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [hiddenLines, setHiddenLines] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = (): void => {
      const over = element.scrollHeight > BOUNDED_HEIGHT + 8
      setOverflowing(over)
      if (over && !expanded) setHiddenLines(linesBelowEdge(element, lines))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of Array.from(element.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [children, expanded, lines])
  const clipped = overflowing && !expanded
  return (
    <div className={`agent-bounded ${expanded ? 'agent-bounded--expanded' : ''} ${clipped ? 'agent-bounded--clipped' : ''}`}>
      <div ref={ref} className={className} style={expanded ? undefined : { maxHeight: BOUNDED_HEIGHT }}>
        {children}
      </div>
      {overflowing ? (
        <button type="button" className="agent-bounded__toggle" onClick={() => setExpanded(!expanded)}>
          {expanded
            ? 'Show less'
            : hiddenLines === null
              ? 'Show more'
              : `Show ${hiddenLines.toLocaleString('en-US')} more ${hiddenLines === 1 ? 'line' : 'lines'}`}
        </button>
      ) : null}
    </div>
  )
}

// How many of the text's lines start below the clipped element's bottom edge; null when that cannot be told
// (the text wraps one long line, or is not split into lines by newlines). Line ends are found by binary
// search, since every line ends lower than the one before it.
function linesBelowEdge(element: HTMLElement, total: number | undefined): number | null {
  const edge = element.getBoundingClientRect().bottom
  const breaks: Array<[Text, number]> = []
  let endsWithBreak = false
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const text = node.data
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) breaks.push([node, index])
    if (text.length > 0) endsWithBreak = text.endsWith('\n')
  }
  const range = document.createRange()
  const endsBelow = (index: number): boolean => {
    const [node, offset] = breaks[index]
    range.setStart(node, offset)
    range.setEnd(node, offset + 1)
    return range.getBoundingClientRect().bottom > edge
  }
  let low = 0
  let high = breaks.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (endsBelow(middle)) high = middle
    else low = middle + 1
  }
  // Line `low` (from 0) is the first to reach past the edge: it shows in part, and every later line is hidden.
  const shown = low + 1
  const hidden = (total ?? breaks.length + (endsWithBreak ? 0 : 1)) - shown
  return hidden > 0 ? hidden : null
}

// The images of one item, as a row of tiles. A tile spawns its image as a child Image node; its right-click
// menu opens it at full size, with the item's other images one step away.
export function ItemImages({
  images,
  label = 'Image from the agent'
}: {
  images: readonly ConversationImage[]
  label?: string
}): React.JSX.Element | null {
  const { onArtifact, resolveImage, onImage } = useArtifacts()
  const shown = useMemo<ShownImage[]>(
    () =>
      images.map((image, index) => {
        const inline = /^data:/i.test(image.source)
        return {
          src: image.source,
          // An inline image has no name of its own; one from a file is named by its path.
          label: inline ? (images.length > 1 ? `${label} (${index + 1} of ${images.length})` : label) : image.source,
          artifact: inline ? null : pathArtifact(image.source)
        }
      }),
    [images, label]
  )
  if (shown.length === 0) return null
  return (
    <div className={shown.length === 1 ? 'agent-images agent-images--single' : 'agent-images'} role="group" aria-label={shown.length === 1 ? 'Image' : `${shown.length} images`}>
      {shown.map((image, index) => (
        <RichImage
          key={index}
          tile
          src={image.src}
          alt=""
          title={image.artifact ? image.src : null}
          name={image.artifact ? undefined : image.label}
          artifact={image.artifact}
          resolveImage={resolveImage}
          onArtifact={onArtifact}
          onImage={(_, anchor, gesture) => onImage(shown, index, anchor, gesture)}
        />
      ))}
    </div>
  )
}
