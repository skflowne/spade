import { AGENT_ENTITY, PASEO_AGENT_KIND, type AgentConfig } from '@shared/builtinEntities'
import type { NodeSeed } from '@shared/commands'
import type { Canvas, CanvasNode } from '@shared/domain'
import { defineEntityRenderer } from '../registry'
import type { EntityDraftContext, EntityHost, EntityMenuAction, EntityMenuContext } from '../types'
import { AgentBody } from './AgentBody'
import { draftAgentSeed } from './draftSettings'
import { AgentsPane } from './AgentsPane'
import { AgentStatus } from './AgentStatus'
import { agentNodeHandles } from './nodeHandles'
import { promptBlockReason } from './status'
import './agent.css'
import { icons } from '../../ui/icons'

// The agent conversation entity (plan §7.1): drafts, header status, conversation, composer, permissions,
// provider sub-agents, and rich conversation artifacts.

// A new agent is a draft node set up in its own composer; its first message starts it in Paseo.
async function createDraft({ settings }: EntityDraftContext): Promise<NodeSeed> {
  const result = await window.spadeHost.agents
    .listProviders()
    .catch((reason: unknown) => ({ ok: false as const, error: { code: 'failed', message: String(reason) } }))
  return draftAgentSeed(
    result.ok ? { ok: true, providers: result.providers } : { ok: false, message: result.error.message },
    settings?.agentDefaults ?? null
  )
}

// The agent node this node was expanded from (a Paseo child or a provider sub-agent), or null.
function ownerOf(canvas: Canvas, nodeId: string): CanvasNode | null {
  const edge = canvas.edges.find((candidate) => candidate.relation === 'child' && candidate.toNodeId === nodeId)
  if (!edge || edge.origin !== 'delegated') return null
  return canvas.nodes.find((candidate) => candidate.id === edge.fromNodeId && candidate.entityType === AGENT_ENTITY) ?? null
}

// A Paseo-managed agent, as opposed to a provider-native sub-agent, which Paseo cannot archive.
function isPaseoAgent(node: CanvasNode): boolean {
  return node.resourceRef?.provider === 'paseo' && node.resourceRef.kind === PASEO_AGENT_KIND
}

function notifier(nodeId: string): (message: string) => void {
  return agentNodeHandles.get(nodeId)?.notify ?? ((message: string) => console.error(message))
}

// Removing a delegated node returns the agent to its owner's list; the agent itself keeps running in Paseo.
function collapseIntoOwner(node: CanvasNode, host: EntityHost): void {
  void host.execute({ type: 'removeNode', nodeId: node.id })
}

// What closing the agent's tab does in Paseo: archive the agent, asking first while it runs, as Paseo does.
async function closeAgent(node: CanvasNode, host: EntityHost): Promise<void> {
  const runtime = agentNodeHandles.get(node.id)?.runtime ?? null
  if (runtime && (runtime.activity === 'running' || runtime.activity === 'starting')) {
    const confirmed = await host.confirm({
      title: `Close ${node.title}?`,
      message: <p>This agent is still running. Closing it archives it in Paseo, which stops it, and removes its node.</p>,
      confirmLabel: 'Close agent',
      danger: true
    })
    if (!confirmed) return
  }
  const result = await window.spadeHost.agents.close(node.id)
  if (!result.ok) notifier(node.id)(`Could not close the agent: ${result.error.message}`)
}

function menuActions({ node, canvas, host }: EntityMenuContext<AgentConfig>): EntityMenuAction[] {
  const runtime = agentNodeHandles.get(node.id)?.runtime ?? null
  const notify = notifier(node.id)
  const actions: EntityMenuAction[] = []
  if (runtime && (runtime.activity === 'running' || runtime.activity === 'starting')) {
    actions.push({
      id: 'interrupt',
      label: 'Interrupt',
      disabled: promptBlockReason(node, runtime) !== null,
      onSelect: () => {
        void window.spadeHost.agents.interrupt(node.id).then((result) => {
          if (!result.ok) notify(`Could not interrupt the agent: ${result.error.message}`)
        })
      }
    })
  }
  if (ownerOf(canvas, node.id) !== null) {
    actions.push({ id: 'collapse-into-owner', label: 'Collapse into owner', onSelect: () => collapseIntoOwner(node, host) })
  }
  if (isPaseoAgent(node)) {
    actions.push({ id: 'close-agent', label: 'Close agent', onSelect: () => void closeAgent(node, host) })
  }
  const agentId = runtime?.agentId ?? node.resourceRef?.id
  if (agentId) {
    actions.push({
      id: 'copy-agent-id',
      label: 'Copy agent id',
      onSelect: () => {
        void window.spadeHost.files.copyText(agentId).then((result) => {
          if (!result.ok) notify(`Could not copy the agent id: ${result.error.message}`)
        })
      }
    })
  }
  return actions
}

// ✕ on a delegated child sends it back to its owner's list, as closing a sub-agent's tab in Paseo only closes
// the tab. ✕ on any other agent closes it.
function closeAction({ node, canvas, host }: EntityMenuContext<AgentConfig>): EntityMenuAction | null {
  const owner = ownerOf(canvas, node.id)
  if (owner !== null) {
    return { id: 'collapse-into-owner', label: `Close into ${owner.title}'s list`, onSelect: () => collapseIntoOwner(node, host) }
  }
  return isPaseoAgent(node) ? { id: 'close-agent', label: 'Close agent', onSelect: () => void closeAgent(node, host) } : null
}

export const agentRenderer = defineEntityRenderer<AgentConfig>({
  type: AGENT_ENTITY,
  icon: icons.agent,
  Body: AgentBody,
  Status: AgentStatus,
  createDraft,
  Drawer: AgentsPane,
  menuActions,
  closeAction
})
