import { useCallback, useMemo, useRef, useState } from 'react'
import { PASEO_PROVIDER_SUBAGENT_KIND, type AgentConfig } from '@shared/builtinEntities'
import type { PermissionBehavior } from '@shared/agents'
import { DEFAULT_CONVERSATION_EXPANSION } from '@shared/domain'
import { useCanvasActions } from '../../canvas/CanvasContext'
import { focusNodeHeader } from '../../canvas/nodeFocus'
import type { AnnotateHandler, SubmitHandler } from '../../rich'
import { useAgentRuntime, useAppState } from '../../store/hooks'
import type { EntityBodyProps } from '../types'
import { AgentSettings } from './AgentSettings'
import { ArtifactLayer } from './ArtifactLayer'
import { Composer } from './Composer'
import { ConversationContext, type ConversationServices } from './ConversationContext'
import { ConversationView } from './ConversationView'
import { conversationState } from './conversationState'
import { Permissions } from './Permissions'
import { agentStatusOf, lastAssistantExcerpt, promptBlockReason } from './status'
import { openSubagentNode } from './Subagents'
import { imageDataUrl, withSentImages, type DraftImage } from './promptImages'
import { createAnswerSubmitter } from './submission'
import { useTimeline } from './useTimeline'

const PREVIEW_PAGE_LIMIT = 12
const PREVIEW_EXCERPT_LIMIT = 280
const NO_TURNS = {}

export function AgentBody(props: EntityBodyProps<AgentConfig>): React.JSX.Element {
  return props.detail === 'preview' ? <AgentPreview {...props} /> : <AgentConversation {...props} />
}

// Level-of-detail rendering: status and the last answer known. Reads one small page only when nothing is
// remembered for the node or the conversation changed since.
function AgentPreview({ node }: EntityBodyProps<AgentConfig>): React.JSX.Element {
  const runtime = useAgentRuntime(node.id)
  // Re-renders whenever the remembered pages change.
  useTimeline(node.id, runtime?.resourceState ?? null, PREVIEW_PAGE_LIMIT)
  const answer = conversationState(node.id).lastAnswer
  const excerpt = answer ? lastAssistantExcerpt([answer], PREVIEW_EXCERPT_LIMIT) : null
  return (
    <div className="agent-preview" data-testid="agent-preview">
      <p className="agent-preview__status">{runtime ? agentStatusOf(runtime).description : (node.cachedPresentation?.summary ?? 'No status yet')}</p>
      <p className="agent-preview__excerpt">{excerpt ?? 'No answer yet.'}</p>
    </div>
  )
}

function AgentConversation({ node, config, project, host }: EntityBodyProps<AgentConfig>): React.JSX.Element {
  const runtime = useAgentRuntime(node.id)
  const app = useAppState()
  const timeline = useTimeline(node.id, runtime?.resourceState ?? null)
  const expansion = app?.settings.conversationExpansion ?? DEFAULT_CONVERSATION_EXPANSION
  const blocked = promptBlockReason(node, runtime)
  const annotations = conversationState(node.id).annotations
  const latest = useRef({ blocked, nodeId: node.id })
  latest.current = { blocked, nodeId: node.id }
  const notify = useCallback((message: string) => host.notify(message), [host])

  const [sentImages, setSentImages] = useState(() => conversationState(node.id).sentImages)
  const prompt = useCallback(async (text: string, contextNodeIds?: string[], images?: readonly DraftImage[]): Promise<string | null> => {
    const nodeId = latest.current.nodeId
    const result = await window.spadeHost.agents
      .prompt(nodeId, {
        text,
        ...(contextNodeIds && contextNodeIds.length > 0 ? { contextNodeIds } : {}),
        ...(images && images.length > 0 ? { images: images.map(({ data, mimeType }) => ({ data, mimeType })) } : {})
      })
      .catch((reason: unknown) => ({ ok: false as const, error: { code: 'failed', message: String(reason) } }))
    if (!result.ok) return result.error.message
    if (images && images.length > 0 && typeof result.messageId === 'string') {
      const state = conversationState(nodeId)
      state.sentImages = new Map(state.sentImages).set(
        result.messageId,
        images.map((image) => ({ source: imageDataUrl(image), mimeType: image.mimeType }))
      )
      if (latest.current.nodeId === nodeId) setSentImages(state.sentImages)
    }
    return null
  }, [])

  const [submitAnswer] = useState(() =>
    createAnswerSubmitter({ annotations, blocked: () => latest.current.blocked, prompt: (text) => prompt(text) })
  )
  const handlers = useRef(new Map<string, { onSubmit: SubmitHandler; onAnnotate: AnnotateHandler }>())
  const answerHandlers = useCallback(
    (answerKey: string, title: string | null) => {
      let entry = handlers.current.get(answerKey)
      if (!entry) {
        entry = {
          // Settles the answer script's promise: resolves once the agent accepted the prompt.
          onSubmit: (input) => submitAnswer(answerKey, title, input),
          onAnnotate(input) {
            annotations.add(answerKey, input)
          }
        }
        handlers.current.set(answerKey, entry)
      }
      return entry
    },
    [annotations, submitAnswer]
  )

  const openSubagent = useCallback(
    (subagentId: string): Promise<void> => openSubagentNode(latest.current.nodeId, subagentId, host),
    [host]
  )

  const canvasActions = useCanvasActions()
  const leaveAnswer = useCallback(() => {
    canvasActions.setActiveNode(null)
    focusNodeHeader(latest.current.nodeId)
  }, [canvasActions])

  const subagentList = runtime?.providerSubagents
  const subagentIds = useMemo(() => new Set((subagentList ?? []).map((subagent) => subagent.id)), [subagentList])

  const services = useMemo<ConversationServices>(
    () => ({ expansion, annotations, answerHandlers, submitBlocked: blocked, subagentIds, openSubagent, leaveAnswer }),
    [expansion, annotations, answerHandlers, blocked, subagentIds, openSubagent, leaveAnswer]
  )

  const interrupt = async (): Promise<void> => {
    const result = await window.spadeHost.agents
      .interrupt(node.id)
      .catch((reason: unknown) => ({ ok: false as const, error: { code: 'failed', message: String(reason) } }))
    if (!result.ok) notify(`Could not interrupt the agent: ${result.error.message}`)
  }

  const running = runtime?.activity === 'running' || runtime?.activity === 'starting'
  const timelineItems = timeline.state?.items
  const items = useMemo(() => withSentImages(timelineItems ?? [], sentImages), [timelineItems, sentImages])
  // Provider-native sub-agents have no model or mode to change in Paseo.
  const managed = runtime !== null && node.resourceRef?.kind !== PASEO_PROVIDER_SUBAGENT_KIND ? runtime : null
  const respondToPermission = useCallback(
    (requestId: string, behavior: PermissionBehavior) =>
      window.spadeHost.agents.respondToPermission(latest.current.nodeId, requestId, behavior),
    []
  )

  return (
    <ArtifactLayer projectId={project.id} projectRoot={project.rootPath} nodeId={node.id} host={host} revision={timeline.state}>
      <ConversationContext.Provider value={services}>
        <div className="agent-body">
          <StateBanner
            nodeHasAgent={node.resourceRef !== null}
            resourceState={runtime?.resourceState ?? null}
            hasRuntime={runtime !== null}
            error={timeline.error}
            onRetry={timeline.reload}
          />
          <ConversationView
            nodeId={node.id}
            items={items}
            turns={timeline.state?.turns ?? NO_TURNS}
            running={running}
            hasOlder={timeline.state?.olderCursor != null}
            loadingOlder={timeline.loadingOlder}
            onLoadOlder={timeline.loadOlder}
            empty={
              <p className="agent-empty">
                {timeline.state === null
                  ? timeline.error
                    ? (node.cachedPresentation?.summary ?? 'The conversation could not be loaded.')
                    : 'Loading the conversation…'
                  : 'No messages yet.'}
              </p>
            }
          />
          <Permissions requests={runtime?.pendingPermissions ?? []} respond={respondToPermission} blocked={blocked} />
          <Composer
            nodeId={node.id}
            blocked={blocked}
            running={running}
            send={prompt}
            interrupt={interrupt}
            footer={
              <AgentSettings
                provider={runtime?.provider ?? config.provider}
                model={runtime ? runtime.model : config.model}
                agent={managed}
                cwd={runtime?.cwd ?? project.rootPath}
                blocked={blocked}
                notify={notify}
              />
            }
          />
        </div>
      </ConversationContext.Provider>
    </ArtifactLayer>
  )
}

function StateBanner(props: {
  nodeHasAgent: boolean
  resourceState: 'live' | 'stale' | 'missing' | null
  hasRuntime: boolean
  error: string | null
  onRetry(): void
}): React.JSX.Element | null {
  if (props.resourceState === 'missing') {
    return (
      <p className="agent-banner agent-banner--danger" role="status" data-testid="agent-state">
        Paseo no longer has this agent. The node and its children stay on the canvas.
      </p>
    )
  }
  if (props.resourceState === 'stale') {
    return (
      <p className="agent-banner agent-banner--warning" role="status" data-testid="agent-state">
        Paseo unreachable. Showing the last loaded conversation.
      </p>
    )
  }
  if (props.nodeHasAgent && !props.hasRuntime) {
    return (
      <p className="agent-banner" role="status" data-testid="agent-state">
        Waiting for the agent’s state from Paseo…
      </p>
    )
  }
  if (props.error) {
    return (
      <p className="agent-banner agent-banner--warning" role="status" data-testid="agent-state">
        <span>Could not load the conversation: {props.error}</span>
        <button type="button" className="cr-button cr-button--ghost" onClick={props.onRetry}>
          Retry
        </button>
      </p>
    )
  }
  return null
}
