import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentTurn, ConversationItem } from '@shared/agents'
import { ConversationItemView, TurnFooter } from './ConversationItems'
import { conversationRows } from './conversationRows'
import { conversationState } from './conversationState'
import { icons } from '../../ui/icons'
import { RunningMark } from '../../ui/StatusBadge'

type ConversationViewProps = {
  nodeId: string
  items: readonly ConversationItem[]
  // Recorded turns by turn id.
  turns: Readonly<Record<string, AgentTurn>>
  // The agent is working, so its newest turn may not be finished.
  running: boolean
  // The agent's sub-agents that still run; its task is not done even while it is idle.
  delegatedRunning: number
  hasOlder: boolean
  loadingOlder: boolean
  onLoadOlder(): Promise<'prepended' | 'unchanged'>
  // Shown in place of items when there are none.
  empty: ReactNode
}

// Distance from the bottom within which the view counts as "at the bottom" and follows new content.
const STICK_THRESHOLD = 32
// Rows within this many visible heights above or below the visible area render; the rest skip rendering.
const RENDERED_MARGIN = 1

// Moving anything on the canvas repaints every row a visible conversation renders, scrolled out of view or not,
// so rows far from the visible area skip rendering (`content-visibility: hidden`) at the size they last had:
// the scroll geometry stays put and the cost follows what is near the view, not the conversation's length.
// Runs from the scroll handler, before the frame paints, so a row is rendered by the time it scrolls into view.
function cullRows(scroller: HTMLElement, content: HTMLElement): void {
  const height = scroller.offsetHeight
  if (height === 0) return
  const view = scroller.getBoundingClientRect()
  // Screen pixels per layout pixel: the canvas zoom.
  const scale = view.height / height
  const margin = scroller.clientHeight * RENDERED_MARGIN
  const changes: Array<{ row: HTMLElement; size: string | null }> = []
  // Every read before any write: a write between reads would force a layout per row.
  for (const row of content.children) {
    if (!(row instanceof HTMLElement)) continue
    const box = row.getBoundingClientRect()
    const near = (box.bottom - view.top) / scale > -margin && (box.top - view.top) / scale < scroller.clientHeight + margin
    const culled = row.style.contentVisibility === 'hidden'
    if (near && culled) changes.push({ row, size: null })
    else if (!near && !culled) changes.push({ row, size: `${row.offsetWidth}px ${row.offsetHeight}px` })
  }
  for (const { row, size } of changes) {
    row.style.containIntrinsicSize = size ?? ''
    row.style.contentVisibility = size === null ? '' : 'hidden'
  }
}

// The scrolling item list. It follows new content while the user is at the bottom and never moves when
// they scrolled up, where a button leads back to the newest message; loading older items keeps the visible
// content in place. Remounting (after a zoom or a collapse) returns to the position the user left.
export function ConversationView({
  nodeId,
  items,
  turns,
  running,
  delegatedRunning,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  empty
}: ConversationViewProps): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const remembered = conversationState(nodeId)
  const rows = useMemo(() => conversationRows(items, { turns, running, hasOlder }), [items, turns, running, hasOlder])
  const restoreScroll = useRef(remembered.scroll)
  const stuck = useRef(remembered.scroll?.atBottom ?? true)
  // The newest item when the user scrolled away from the bottom; null while the view follows.
  const [leftAt, setLeftAt] = useState<{ lastId: string | undefined } | null>(() =>
    stuck.current ? null : { lastId: items.at(-1)?.id }
  )
  // Where following last put the view. Its scroll event may arrive after the content grew again, so an
  // event at or below this position is not the user scrolling away.
  const followedTo = useRef(0)
  const follow = (element: HTMLElement): void => {
    element.scrollTop = element.scrollHeight
    followedTo.current = element.scrollTop
  }
  // Distance from the bottom to restore once older items are prepended before `firstId`.
  const restore = useRef<{ fromBottom: number; firstId: string | undefined } | null>(null)

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const remembered = restoreScroll.current
    restoreScroll.current = null
    if (restore.current !== null && items[0]?.id !== restore.current.firstId) {
      element.scrollTop = element.scrollHeight - restore.current.fromBottom
      restore.current = null
    } else if (stuck.current) {
      follow(element)
    } else if (remembered) {
      element.scrollTop = remembered.top
    }
    if (content.current) cullRows(element, content.current)
  }, [items])

  // Read while the element is still in the document, before the body unmounts.
  useLayoutEffect(() => {
    const element = scroller.current
    return () => {
      if (element) conversationState(nodeId).scroll = { top: element.scrollTop, atBottom: stuck.current }
    }
  }, [nodeId])

  // Content also grows without new items: images load, diagrams render, HTML answers resize.
  useEffect(() => {
    const element = scroller.current
    const inner = content.current
    if (!element || !inner) return
    const observer = new ResizeObserver(() => {
      if (stuck.current) follow(element)
      // Content that shrank (a pane collapsed) can leave the view at the bottom without a scroll event.
      else if (element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_THRESHOLD) {
        stuck.current = true
        setLeftAt(null)
      }
      cullRows(element, inner)
    })
    observer.observe(inner)
    // The visible area shrinks too, e.g. when a permission request appears above the composer.
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const toLatest = (): void => {
    const element = scroller.current
    if (!element) return
    stuck.current = true
    follow(element)
    remembered.scroll = { top: element.scrollTop, atBottom: true }
    setLeftAt(null)
  }

  const loadOlder = async (): Promise<void> => {
    const element = scroller.current
    if (element) restore.current = { fromBottom: element.scrollHeight - element.scrollTop, firstId: items[0]?.id }
    // Nothing was prepended (the request failed, or another epoch replaced everything): no later update may
    // restore this position.
    if ((await onLoadOlder()) !== 'prepended') restore.current = null
  }

  return (
    <div className="agent-conversation-frame">
      <div
        ref={scroller}
        className="agent-conversation"
        role="log"
        aria-label="Conversation"
        data-testid="agent-conversation"
        onScroll={(event) => {
          const element = event.currentTarget
          if (content.current) cullRows(element, content.current)
          if (stuck.current && element.scrollTop >= followedTo.current - 1) return
          stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_THRESHOLD
          remembered.scroll = { top: element.scrollTop, atBottom: stuck.current }
          if (stuck.current) setLeftAt(null)
          else if (leftAt === null) setLeftAt({ lastId: items.at(-1)?.id })
        }}
      >
        <div ref={content} className="agent-conversation__content">
          {hasOlder ? (
            <button type="button" className="cr-button cr-button--ghost agent-conversation__older" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
            </button>
          ) : null}
          {items.length === 0
            ? empty
            : rows.map((row) =>
                row.kind === 'item' ? (
                  <ConversationItemView key={row.item.id} item={row.item} />
                ) : row.kind === 'turn' ? (
                  <TurnFooter key={row.id} turn={row.turn} />
                ) : (
                  <div key={row.id} className="agent-steps" role="group" aria-label="Agent steps">
                    {row.items.map((item) => (
                      <ConversationItemView key={item.id} item={item} />
                    ))}
                  </div>
                )
              )}
          {/* The node's status says the agent is working; this says it where the answer will appear. */}
          {running && items.length > 0 ? (
            <div className="agent-working" data-testid="agent-working" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          ) : delegatedRunning > 0 && items.length > 0 ? (
            <p className="agent-waiting" data-testid="agent-waiting">
              <RunningMark />
              {delegatedRunning} {delegatedRunning === 1 ? 'sub-agent' : 'sub-agents'} still running
            </p>
          ) : null}
        </div>
      </div>
      {leftAt ? (
        <button type="button" className="agent-conversation__latest" onClick={toLatest}>
          <icons.latest aria-hidden="true" />
          {items.at(-1)?.id === leftAt.lastId ? 'Latest' : 'New messages'}
        </button>
      ) : null}
    </div>
  )
}
