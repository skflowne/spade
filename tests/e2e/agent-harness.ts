import { crc32, deflateSync } from 'node:zlib'
import type { ElectronApplication } from '@playwright/test'
import type { AgentProviderInfo, AgentRuntime, AgentTimelinePage, ChildAgentInfo, ConversationItem } from '../../src/shared/agents'
import { SPADE_HOST_EVENTS, type PathKind } from '../../src/shared/ipc'

// Scripts the agent side of a real SPADE instance without Paseo: the main-process IPC handlers for agent
// requests are replaced from the test and agent events are pushed to the window, the same technique the
// UI specs use for the native folder picker. No production code knows about it.

type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: { code: string; message: string } }
// `turns` defaults to none.
type ScriptedPage = Omit<AgentTimelinePage, 'nodeId' | 'turns'> & Partial<Pick<AgentTimelinePage, 'turns'>>

export type AgentCall = { method: string; args: unknown[] }
export type ShellCall = { method: 'showItemInFolder' | 'openPath' | 'openExternal'; target: string }

type ScriptState = {
  calls: AgentCall[]
  shellCalls: ShellCall[]
  providers: Reply
  // By node id; "*" answers for any node without its own entry.
  newest: Record<string, ScriptedPage>
  // By node id, then by cursor.
  older: Record<string, Record<string, ScriptedPage>>
  replies: Record<string, Reply>
  send(channel: string, payload: unknown): void
}

type ScriptGlobal = { __agentScript: ScriptState }

const UNREACHABLE: Reply = { ok: false, error: { code: 'paseo-unavailable', message: 'Paseo is unreachable.' } }

export async function installAgentScript(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow, ipcMain, shell }, { events, unreachable }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const send = contents.send.bind(contents)
      const script: ScriptState = {
        calls: [],
        shellCalls: [],
        providers: unreachable,
        newest: {},
        older: {},
        replies: {},
        send
      }
      ;(globalThis as unknown as ScriptGlobal).__agentScript = script
      // The real agent service still runs (with Paseo disabled); only the test speaks for agents.
      contents.send = ((channel: string, ...args: unknown[]) => {
        if (channel === events.runtime || channel === events.timeline) return
        send(channel, ...args)
      }) as typeof contents.send

      const handle = (method: string, respond: (...args: unknown[]) => unknown): void => {
        ipcMain.removeHandler(`spade:${method}`)
        ipcMain.handle(`spade:${method}`, (_event, ...args: unknown[]) => {
          script.calls.push({ method, args })
          return respond(...args)
        })
      }
      handle('agents.listProviders', () => script.providers)
      handle('agents.getTimeline', (nodeId, query) => {
        const before = (query as { before?: string } | undefined)?.before
        const page = before ? script.older[nodeId as string]?.[before] : (script.newest[nodeId as string] ?? script.newest['*'])
        return page ? { ok: true, page: { nodeId, turns: [], ...page } } : unreachable
      })
      for (const method of [
        'agents.prompt',
        'agents.start',
        'agents.interrupt',
        'agents.respondToPermission',
        'agents.openProviderSubagent',
        'agents.respondToAgentPermission',
        'agents.setMode',
        'agents.setModel',
        'agents.setThinking',
        'agents.expandChild',
        'agents.close',
        'agents.refreshConnection'
      ]) {
        handle(method, () => script.replies[method] ?? { ok: true })
      }

      shell.showItemInFolder = (path: string) => {
        script.shellCalls.push({ method: 'showItemInFolder', target: path })
      }
      shell.openPath = async (path: string) => {
        script.shellCalls.push({ method: 'openPath', target: path })
        return ''
      }
      shell.openExternal = async (url: string) => {
        script.shellCalls.push({ method: 'openExternal', target: url })
      }
    },
    { events: { runtime: SPADE_HOST_EVENTS.agentRuntime, timeline: SPADE_HOST_EVENTS.agentTimelineChanged }, unreachable: UNREACHABLE }
  )
}

export async function setProviders(app: ElectronApplication, reply: { providers: AgentProviderInfo[] } | 'unreachable'): Promise<void> {
  await app.evaluate((_electron, value) => {
    ;(globalThis as unknown as ScriptGlobal).__agentScript.providers = value
  }, reply === 'unreachable' ? UNREACHABLE : { ok: true as const, ...reply })
}

// Sets the newest page (and, when given, the older pages by cursor) and tells the window the timeline changed.
export async function setTimeline(
  app: ElectronApplication,
  nodeId: string,
  newest: ScriptedPage,
  older?: Record<string, ScriptedPage>
): Promise<void> {
  await app.evaluate(
    (_electron, { nodeId, newest, older, channel }) => {
      const script = (globalThis as unknown as ScriptGlobal).__agentScript
      script.newest[nodeId] = newest
      if (older) script.older[nodeId] = older
      if (nodeId !== '*') script.send(channel, { nodeId })
    },
    { nodeId, newest, older, channel: SPADE_HOST_EVENTS.agentTimelineChanged }
  )
}

export async function setReply(app: ElectronApplication, method: string, reply: Reply): Promise<void> {
  await app.evaluate(
    (_electron, { method, reply }) => {
      ;(globalThis as unknown as ScriptGlobal).__agentScript.replies[method] = reply
    },
    { method, reply }
  )
}

export async function pushRuntime(app: ElectronApplication, runtime: AgentRuntime): Promise<void> {
  await app.evaluate(
    (_electron, { runtime, channel }) => (globalThis as unknown as ScriptGlobal).__agentScript.send(channel, runtime),
    { runtime, channel: SPADE_HOST_EVENTS.agentRuntime }
  )
}

export async function agentCalls(app: ElectronApplication, method: string): Promise<unknown[][]> {
  return app.evaluate(
    (_electron, method) =>
      (globalThis as unknown as ScriptGlobal).__agentScript.calls.filter((call) => call.method === method).map((call) => call.args),
    method
  )
}

// A scripted path for `files.inspectPath`: its kind (absolute path and image flag optional), or 'reject' for a
// failing bridge call. Unscripted paths are missing.
export type ScriptedPath = { kind: PathKind; absolutePath?: string; isImage?: boolean } | 'reject'
// A scripted `files.describeImage` reply. `explicitOnly`: calls not marked explicit fail as an unapproved
// network path, as the main process answers for a network path outside the project root.
export type ScriptedImage = { reply: Reply; explicitOnly?: boolean }

type FileScript = { paths: Record<string, ScriptedPath>; images: Record<string, ScriptedImage> }
type FileScriptGlobal = ScriptGlobal & { __fileScript?: FileScript }

// Replaces the path checks and image descriptions of the file bridge (other file methods stay real) and
// merges `files` into what is scripted so far. Calls are recorded like agent calls.
export async function scriptFiles(
  app: ElectronApplication,
  files: { paths?: Record<string, ScriptedPath>; images?: Record<string, ScriptedImage> }
): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, { paths, images }) => {
      const global = globalThis as unknown as FileScriptGlobal
      if (!global.__fileScript) {
        const files: FileScript = { paths: {}, images: {} }
        global.__fileScript = files
        const record = (method: string, args: unknown[]): void => void global.__agentScript.calls.push({ method, args })
        ipcMain.removeHandler('spade:files.inspectPath')
        ipcMain.handle('spade:files.inspectPath', (_event, ...args: unknown[]) => {
          record('files.inspectPath', args)
          const path = args[1] as string
          const entry = files.paths[path]
          if (entry === 'reject') return { ok: false, error: { code: 'failed', message: 'Scripted failure' } }
          const value = {
            input: path,
            absolutePath: entry?.absolutePath ?? path,
            kind: entry?.kind ?? 'missing',
            isImage: entry?.isImage ?? false,
            line: null
          }
          return { ok: true, value }
        })
        ipcMain.removeHandler('spade:files.describeImage')
        ipcMain.handle('spade:files.describeImage', (_event, ...args: unknown[]) => {
          record('files.describeImage', args)
          const source = args[1] as { kind: string; path?: string }
          const explicit = (args[2] as { explicit?: boolean } | undefined)?.explicit === true
          const entry = source.path === undefined ? undefined : files.images[source.path]
          if (!entry) return { ok: false, error: { code: 'not-found', message: 'No such image' } }
          if (entry.explicitOnly && !explicit) return { ok: false, error: { code: 'network-path', message: 'Network path not approved' } }
          return entry.reply
        })
      }
      Object.assign(global.__fileScript.paths, paths)
      Object.assign(global.__fileScript.images, images)
    },
    { paths: files.paths ?? {}, images: files.images ?? {} }
  )
}

export async function shellCalls(app: ElectronApplication): Promise<ShellCall[]> {
  return app.evaluate(() => (globalThis as unknown as ScriptGlobal).__agentScript.shellCalls)
}

export function runtimeFor(projectId: string, nodeId: string, overrides: Partial<AgentRuntime> = {}): AgentRuntime {
  return {
    projectId,
    nodeId,
    agentId: 'fake-1',
    resourceState: 'live',
    parentAgentId: null,
    provider: 'claude',
    model: 'opus',
    mode: 'default',
    thinkingOptionId: null,
    title: null,
    status: 'idle',
    activity: 'idle',
    cwd: null,
    pendingPermissions: [],
    providerSubagents: [],
    children: [],
    lastError: null,
    usage: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

// A collapsed Paseo child as its owner's runtime lists it.
export function childFor(agentId: string, overrides: Partial<ChildAgentInfo> = {}): ChildAgentInfo {
  return {
    agentId,
    title: null,
    provider: 'claude',
    model: 'opus',
    mode: 'default',
    status: 'idle',
    activity: 'idle',
    resourceState: 'live',
    pendingPermissions: [],
    lastError: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    nodeId: null,
    children: [],
    ...overrides
  }
}

const at = '2026-01-01T00:00:00.000Z'

export const items = {
  user: (
    id: string,
    text: string,
    sender: { agentId: string; title: string | null } | null = null,
    messageId: string | null = null
  ): ConversationItem => ({
    id,
    timestamp: at,
    kind: 'user-message',
    text,
    images: [],
    sender,
    messageId
  }),
  assistant: (id: string, text: string): ConversationItem => ({ id, timestamp: at, kind: 'assistant-message', text, images: [] }),
  thinking: (id: string, text: string): ConversationItem => ({ id, timestamp: at, kind: 'thinking', text }),
  tool: (id: string, fields: Partial<Extract<ConversationItem, { kind: 'tool-call' }>>): ConversationItem => ({
    id,
    timestamp: at,
    kind: 'tool-call',
    callId: `call-${id}`,
    toolKind: 'other',
    name: 'tool',
    status: 'completed',
    summary: '',
    input: null,
    output: null,
    error: null,
    diff: null,
    path: null,
    images: [],
    size: null,
    facts: {},
    ...fields
  }),
  todo: (id: string, entries: Array<{ text: string; done: boolean }>): ConversationItem => ({ id, timestamp: at, kind: 'todo', items: entries }),
  error: (id: string, message: string): ConversationItem => ({ id, timestamp: at, kind: 'error', message }),
  notice: (id: string, text: string): ConversationItem => ({ id, timestamp: at, kind: 'notice', text })
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

// A decodable RGBA PNG.
export function png(width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  const rows = Buffer.alloc(height * (1 + width * 4), 0x7f)
  for (let row = 0; row < height; row++) rows[row * (1 + width * 4)] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}
