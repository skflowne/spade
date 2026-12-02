import type { AgentRuntime, ProviderSubagentInfo } from '../../../../shared/agents'
import { collapsedDescendants, isRunning } from './children'

// What an agent node's task is still doing. A running sub-agent means the task is not done, even while the
// agent itself is idle waiting for it. Kept free of renderer imports so it is testable alone.
export type AgentWork = {
  // The agent's own run.
  self: boolean
  // Ids of its provider sub-agents that run, nested ones included.
  subagents: string[]
  // Ids of its collapsed Paseo descendants that run; an expanded child's own node shows its work.
  children: string[]
}

type WorkSource = Pick<AgentRuntime, 'agentId' | 'resourceState' | 'activity' | 'providerSubagents' | 'children'>

const NO_WORK: AgentWork = { self: false, subagents: [], children: [] }

export function subagentRunning(subagent: Pick<ProviderSubagentInfo, 'status'>): boolean {
  return subagent.status === 'running'
}

// Null or unreachable: no work. Last known values do not say an agent still runs.
export function agentWork(runtime: WorkSource | null): AgentWork {
  if (runtime === null || runtime.resourceState !== 'live') return NO_WORK
  return {
    self: isRunning(runtime.activity),
    subagents: runtime.providerSubagents.filter(subagentRunning).map((subagent) => subagent.id),
    children: collapsedDescendants(runtime.children)
      .filter((child) => isRunning(child.activity))
      .map((child) => child.agentId)
  }
}

// The running agents the node lists, apart from itself.
export function delegatedRunning(work: AgentWork): number {
  return work.subagents.length + work.children.length
}

export function isWorking(work: AgentWork): boolean {
  return work.self || delegatedRunning(work) > 0
}

// The ids of the running agents a node stands for. A provider sub-agent opened as its own node is also listed
// by its parent, so counting across nodes goes by id.
export function runningAgentIds(runtime: WorkSource): string[] {
  const work = agentWork(runtime)
  return [...(work.self ? [runtime.agentId] : []), ...work.subagents, ...work.children]
}
