import { PaseoUnavailableError, type PaseoAdapter } from '../paseo'
import { AgentServiceError } from './errors'

// The part of the Paseo adapter the agent service uses. Removing or archiving a node in SPADE never
// touches the Paseo agent behind it. `archiveAgent` serves two cases only: the user closing an agent (as
// closing its tab in Paseo archives it), and rolling back an agent spawned by a creation command that then
// failed, in that same call.
export type PaseoPort = Pick<
  PaseoAdapter,
  | 'start'
  | 'stop'
  | 'connection'
  | 'reconnect'
  | 'subscribe'
  | 'watchTimelines'
  | 'listProviders'
  | 'spawnAgent'
  | 'archiveAgent'
  | 'getAgent'
  | 'listChildAgents'
  | 'listTopLevelAgents'
  | 'sendPrompt'
  | 'interrupt'
  | 'setAgentMode'
  | 'setAgentModel'
  | 'setAgentThinkingOption'
  | 'respondToPermission'
  | 'agentTimeline'
  | 'listProviderSubagents'
  | 'providerSubagentTimeline'
>

// Runs a Paseo request on behalf of a caller, turning adapter failures into stable service errors.
export async function callPaseo<Value>(what: string, request: () => Promise<Value>): Promise<Value> {
  try {
    return await request()
  } catch (error) {
    if (error instanceof AgentServiceError) throw error
    if (error instanceof PaseoUnavailableError) throw new AgentServiceError('paseo-unavailable', error.message)
    throw new AgentServiceError('paseo-failed', `Paseo could not ${what}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
