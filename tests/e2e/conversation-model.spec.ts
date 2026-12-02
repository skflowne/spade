import { expect, test } from '@playwright/test'
import type { ConversationItem } from '../../src/shared/agents'
import type { Artifact } from '../../src/shared/artifacts'
import { agentEntity } from '../../src/shared/builtinEntities'
import type { PathInfo } from '../../src/shared/ipc'
import { decodeImageDataUrl, presentArtifact } from '../../src/renderer/src/entities/agent/artifactActions'
import { paneKindOf } from '../../src/renderer/src/entities/agent/expansion'
import { splitMessage } from '../../src/renderer/src/entities/agent/messageSegments'
import { conversationRows } from '../../src/renderer/src/entities/agent/conversationRows'
import { formatBytes, toolCallFacts, turnFacts } from '../../src/renderer/src/entities/agent/costFacts'
import { NEGATIVE_RECHECK_MS, PathChecks, type PathCheck } from '../../src/renderer/src/entities/agent/pathChecks'
import { agentStatusOf, lastAssistantExcerpt } from '../../src/renderer/src/entities/agent/status'
import { AnnotationStore } from '../../src/renderer/src/entities/agent/annotations'
import {
  conversationState,
  forgetConversationState,
  noteTimelineChanged,
  remainingDraft
} from '../../src/renderer/src/entities/agent/conversationState'
import { createAnswerSubmitter, formatSubmission } from '../../src/renderer/src/entities/agent/submission'
import { TOO_MANY_IMAGES, admitImages, imageDataUrl, withSentImages } from '../../src/renderer/src/entities/agent/promptImages'
import { PROMPT_IMAGE_BYTE_LIMIT, PROMPT_IMAGE_COUNT_LIMIT } from '../../src/shared/agents'
import { mergeNewestPage, mergeOlderPage, type TimelineState } from '../../src/renderer/src/entities/agent/timeline'
import type { AgentProviderInfo, AgentRuntime, AgentTurn, ChildAgentInfo } from '../../src/shared/agents'
import { childAttention, collapsedDescendants, runTransitions } from '../../src/renderer/src/entities/agent/children'
import { agentWork, delegatedRunning, isWorking, runningAgentIds } from '../../src/renderer/src/entities/agent/work'
import { choiceLabel, choicesFor, currentModel, thinkingChoices } from '../../src/renderer/src/entities/agent/settingChoices'
import { ProviderCatalog } from '../../src/renderer/src/entities/agent/providerCatalog'
import { autoCompactThreshold, contextUsage, ringTone, usageDetails } from '../../src/renderer/src/entities/agent/contextUsage'
import { formatCost, formatCostExact, formatDuration, formatShare, formatTokens, formatTokensExact } from '../../src/shared/usageFormat'

const at = '2026-01-01T00:00:00.000Z'

function message(id: string, text: string): ConversationItem {
  return { id, timestamp: at, kind: 'assistant-message', text, images: [] }
}

function tool(id: string, toolKind: Extract<ConversationItem, { kind: 'tool-call' }>['toolKind'], diff: string | null = null): ConversationItem {
  return {
    id,
    timestamp: at,
    kind: 'tool-call',
    callId: `call-${id}`,
    toolKind,
    name: toolKind,
    status: 'completed',
    summary: id,
    input: null,
    output: null,
    error: null,
    diff,
    path: null,
    images: [],
    size: null,
    facts: {}
  }
}

function page(epoch: string | null, items: ConversationItem[], olderCursor: string | null = null, turns: AgentTurn[] = []) {
  return { epoch, items, olderCursor, turns }
}

const ids = (state: TimelineState | null): string[] => state?.items.map((item) => item.id) ?? []

test.describe('timeline merging', () => {
  test('the first newest page becomes the timeline', () => {
    const state = mergeNewestPage(null, page('e1', [message('a', 'A'), message('b', 'B')], 'cursor-a'))
    expect(ids(state)).toEqual(['a', 'b'])
    expect(state.olderCursor).toBe('cursor-a')
    expect(state.epoch).toBe('e1')
  })

  test('a newer page within the epoch updates items by id, appends new ones, and keeps loaded older items', () => {
    let state = mergeNewestPage(null, page('e1', [message('c', 'C'), message('d', 'D')], 'cursor-c'))
    state = mergeOlderPage(state, page('e1', [message('a', 'A'), message('b', 'B')], null))!
    expect(ids(state)).toEqual(['a', 'b', 'c', 'd'])
    expect(state.olderCursor).toBeNull()

    // The newest window slid forward by one: d streamed more text and e arrived.
    const next = mergeNewestPage(state, page('e1', [message('d', 'D more'), message('e', 'E')], 'cursor-d'))
    expect(ids(next)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(next.items[3]).toMatchObject({ text: 'D more' })
    // Older items were loaded explicitly; the newest page's cursor must not forget them.
    expect(next.olderCursor).toBeNull()
  })

  test('unchanged items keep their object identity so rendered items do not update', () => {
    const first = mergeNewestPage(null, page('e1', [message('a', 'A'), message('b', 'B')]))
    const next = mergeNewestPage(first, page('e1', [message('a', 'A'), message('b', 'B and more')]))
    expect(next.items[0]).toBe(first.items[0])
    expect(next.items[1]).not.toBe(first.items[1])
  })

  test('a new epoch replaces everything', () => {
    let state = mergeNewestPage(null, page('e1', [message('c', 'C')], 'cursor-c'))
    state = mergeOlderPage(state, page('e1', [message('a', 'A')], null))!
    const next = mergeNewestPage(state, page('e2', [message('x', 'X')], 'cursor-x'))
    expect(ids(next)).toEqual(['x'])
    expect(next.olderCursor).toBe('cursor-x')
    expect(next.epoch).toBe('e2')
  })

  test('a newest page that does not overlap the loaded items replaces them', () => {
    const state = mergeNewestPage(null, page('e1', [message('a', 'A')], null))
    const next = mergeNewestPage(state, page('e1', [message('y', 'Y'), message('z', 'Z')], 'cursor-y'))
    expect(ids(next)).toEqual(['y', 'z'])
    expect(next.olderCursor).toBe('cursor-y')
  })

  test('an older page from another epoch is rejected', () => {
    const state = mergeNewestPage(null, page('e1', [message('c', 'C')], 'cursor-c'))
    expect(mergeOlderPage(state, page('e2', [message('a', 'A')], null))).toBeNull()
  })

  test('an older page never duplicates items already loaded', () => {
    const state = mergeNewestPage(null, page('e1', [message('b', 'B'), message('c', 'C')], 'cursor-b'))
    const next = mergeOlderPage(state, page('e1', [message('a', 'A'), message('b', 'B')], null))!
    expect(ids(next)).toEqual(['a', 'b', 'c'])
  })
})

test.describe('conversation expansion', () => {
  test('each pane takes its type from the item', () => {
    expect(paneKindOf(tool('r', 'read'))).toBe('read')
    expect(paneKindOf(tool('e', 'edit', '@@ -1 +1 @@\n-a\n+b'))).toBe('diff')
    expect(paneKindOf(tool('e2', 'edit'))).toBe('toolCall')
    expect(paneKindOf(tool('s', 'shell'))).toBe('toolCall')
    expect(paneKindOf({ id: 't', timestamp: at, kind: 'thinking', text: 'hmm' })).toBe('thinking')
    expect(paneKindOf(message('m', 'hi'))).toBeNull()
  })

  test('an agent config carries no expansion of its own: the global preference decides', () => {
    const base = { provider: 'claude', model: null, mode: null, thinking: null, prompt: null }
    expect(agentEntity.parseConfig({ ...base, expansion: { read: true } })).toEqual(base)
  })
})

test.describe('HTML answer submissions', () => {
  test('a submission names its answer and carries the message, the data as JSON, and the annotations', () => {
    const text = formatSubmission({
      title: 'Plan review',
      message: 'Approved',
      data: { step: 2, notes: ['a'] },
      annotations: [
        { id: '1', target: 'step-1', text: 'Too vague' },
        { id: '2', text: 'Consider caching', data: { line: 3 } }
      ]
    })
    expect(text).toBe(
      [
        '[Submitted from the HTML answer “Plan review”]',
        'Approved',
        'Data: {"step":2,"notes":["a"]}',
        'Annotations:',
        '- [step-1] Too vague',
        '- Consider caching {"line":3}'
      ].join('\n')
    )
  })

  test('a submission with only data is still an explicit, non-empty message', () => {
    expect(formatSubmission({ title: null, data: 'yes', annotations: [] })).toBe(
      ['[Submitted from an HTML answer]', 'Data: "yes"'].join('\n')
    )
  })

  test('data that cannot be written as JSON is described rather than lost', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(formatSubmission({ title: null, message: 'm', data: cyclic, annotations: [] })).toContain('Data: [object Object]')
  })

  function scripted(): {
    annotations: AnnotationStore
    sent: string[]
    settle(problem: string | null): void
    submit: ReturnType<typeof createAnswerSubmitter>
  } {
    const annotations = new AnnotationStore()
    const sent: string[] = []
    const replies: Array<(problem: string | null) => void> = []
    const submit = createAnswerSubmitter({
      annotations,
      blocked: () => null,
      prompt: (text) => {
        sent.push(text)
        return new Promise((resolve) => replies.push(resolve))
      }
    })
    return { annotations, sent, settle: (problem) => replies.shift()!(problem), submit }
  }

  test('a second submission from the same answer while one is in flight is refused, so annotations go out once', async () => {
    const { annotations, sent, settle, submit } = scripted()
    annotations.add('a#0', { text: 'Too vague' })
    const first = submit('a#0', 'Plan', { message: 'Approved' })
    await expect(submit('a#0', 'Plan', { message: 'Approved' })).rejects.toThrow(/still being sent/)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('- Too vague')
    // The annotations left with the submission; one made meanwhile waits for the next one.
    expect(annotations.get('a#0')).toEqual([])
    annotations.add('a#0', { text: 'Later' })
    settle(null)
    await first
    expect(annotations.get('a#0').map((annotation) => annotation.text)).toEqual(['Later'])
    // Other answers are independent, and the answer can submit again once the first one settled.
    const other = submit('a#1', null, { message: 'x' })
    const again = submit('a#0', 'Plan', { message: 'Again' })
    expect(sent).toHaveLength(3)
    settle(null)
    settle(null)
    await Promise.all([other, again])
  })

  test('a failed submission puts its annotations back ahead of ones made meanwhile', async () => {
    const { annotations, settle, submit } = scripted()
    annotations.add('a#0', { text: 'First' })
    const attempt = submit('a#0', null, { message: 'Go' })
    annotations.add('a#0', { text: 'Second' })
    settle('The agent is busy')
    await expect(attempt).rejects.toThrow('The agent is busy')
    expect(annotations.get('a#0').map((annotation) => annotation.text)).toEqual(['First', 'Second'])
  })

  test('a blocked agent refuses the submission without taking the annotations', async () => {
    const annotations = new AnnotationStore()
    annotations.add('a#0', { text: 'Kept' })
    const submit = createAnswerSubmitter({ annotations, blocked: () => 'Paseo is unreachable.', prompt: async () => null })
    await expect(submit('a#0', null, { message: 'Go' })).rejects.toThrow('Paseo is unreachable.')
    expect(annotations.get('a#0')).toHaveLength(1)
  })
})

test.describe('artifact actions', () => {
  const pathArtifact = (value: string, isImage = false): Artifact => ({ kind: 'path', value, line: null, column: null, isImage })
  const info = (input: string, kind: PathInfo['kind'], isImage = false): PathInfo => ({
    input,
    absolutePath: kind === 'missing' ? '' : `/project/${input}`,
    kind,
    isImage,
    line: null
  })

  test('a file can be revealed and its path copied', () => {
    expect(presentArtifact(pathArtifact('src/a.ts'), info('src/a.ts', 'file'))).toEqual({
      state: 'file',
      quiet: false,
      actions: ['reveal', 'copy-path']
    })
  })

  test('an image file adds the thumbnail actions and spawning an Image node', () => {
    expect(presentArtifact(pathArtifact('shot.png', true), info('shot.png', 'file', true))).toEqual({
      state: 'image',
      quiet: false,
      actions: ['enlarge', 'spawn-image', 'reveal', 'copy-path']
    })
  })

  test('a folder opens in Explorer', () => {
    expect(presentArtifact(pathArtifact('src/'), info('src/', 'directory'))).toEqual({
      state: 'folder',
      quiet: false,
      actions: ['open-folder', 'copy-path']
    })
  })

  test('a missing absolute path is disabled with only copying left; a missing relative one is quiet', () => {
    expect(presentArtifact(pathArtifact('/gone/file.txt'), info('/gone/file.txt', 'missing'))).toEqual({
      state: 'missing',
      quiet: false,
      actions: ['copy-path']
    })
    expect(presentArtifact(pathArtifact('C:\\gone\\file.txt'), info('C:\\gone\\file.txt', 'missing')).quiet).toBe(false)
    expect(presentArtifact(pathArtifact('Deno/Node.js'), info('Deno/Node.js', 'missing'))).toEqual({
      state: 'missing',
      quiet: true,
      actions: ['copy-path']
    })
  })

  test('a path offers only copying until its existence is known', () => {
    expect(presentArtifact(pathArtifact('src/a.ts'), undefined)).toEqual({ state: 'checking', quiet: false, actions: ['copy-path'] })
  })

  test('a network path not checked yet can be checked on request, revealed, or copied', () => {
    expect(presentArtifact(pathArtifact('\\\\server\\share\\a.md'), info('\\\\server\\share\\a.md', 'unchecked'))).toEqual({
      state: 'unchecked',
      quiet: false,
      actions: ['check', 'reveal', 'copy-path']
    })
  })

  test('a path whose check failed is neither missing nor quiet', () => {
    expect(presentArtifact(pathArtifact('Deno/Node.js'), 'failed')).toEqual({ state: 'unknown', quiet: false, actions: ['copy-path'] })
  })

  test('a link opens as a Web page node, in the browser, or is copied', () => {
    const url: Artifact = { kind: 'url', value: 'https://example.com/a', line: null, column: null, isImage: false }
    expect(presentArtifact(url, undefined)).toEqual({
      state: 'url',
      quiet: false,
      actions: ['spawn-webpage', 'open-browser', 'copy-url']
    })
  })

  test('an inline image decodes from base64 and from percent-encoded UTF-8 text', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    expect(decodeImageDataUrl(`data:image/png;base64,${Buffer.from(png).toString('base64')}`)).toEqual({ mimeType: 'image/png', bytes: png })
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>✓ é</text></svg>'
    const utf8 = new Uint8Array(Buffer.from(svg, 'utf8'))
    expect(decodeImageDataUrl(`data:image/svg+xml,${encodeURIComponent(svg)}`)).toEqual({ mimeType: 'image/svg+xml', bytes: utf8 })
    expect(decodeImageDataUrl(`data:image/svg+xml;charset=utf-8,${svg}`)).toEqual({ mimeType: 'image/svg+xml', bytes: utf8 })
  })

  test('an inline image that cannot be decoded is reported, not thrown', () => {
    expect(decodeImageDataUrl('data:image/png;base64,@@not base64@@')).toBeNull()
    expect(decodeImageDataUrl('data:image/svg+xml,%E0%A4%A')).toBeNull()
    expect(decodeImageDataUrl('data:text/plain,hello')).toBeNull()
  })
})

test.describe('path checks', () => {
  type Answer = PathInfo['kind'] | 'reject'

  function scripted(projectRoot: string): {
    checks: PathChecks
    calls: Array<[string, boolean]>
    answer(path: string, value: Answer): void
    advance(ms: number): void
  } {
    const calls: Array<[string, boolean]> = []
    const answers = new Map<string, Answer>()
    let clock = 0
    const checks = new PathChecks({
      projectRoot,
      now: () => clock,
      inspect: async (path, explicit) => {
        calls.push([path, explicit])
        const answer = answers.get(path) ?? 'missing'
        if (answer === 'reject') throw new Error('bridge down')
        return { input: path, absolutePath: path, kind: answer, isImage: false, line: null }
      }
    })
    return { checks, calls, answer: (path, value) => answers.set(path, value), advance: (ms) => (clock += ms) }
  }

  const kindOf = (check: PathCheck | undefined): string | undefined =>
    check?.status === 'done' ? check.info.kind : check?.status

  test('a network path outside the project is never touched until an explicit check approves it', async () => {
    const { checks, calls, answer } = scripted('C:\\work\\project')
    const share = '\\\\server\\share\\spec.md'
    expect(kindOf(await checks.check(share))).toBe('unchecked')
    expect(kindOf(await checks.check('//server/share/spec.md'))).toBe('unchecked')
    expect(kindOf(await checks.check('\\\\?\\UNC\\server\\share\\spec.md'))).toBe('unchecked')
    expect(kindOf(await checks.check(share, { refresh: true }))).toBe('unchecked')
    expect(checks.mayTouch(share)).toBe(false)
    expect(calls).toEqual([])

    answer(share, 'file')
    expect(kindOf(await checks.check(share, { explicit: true }))).toBe('file')
    expect(calls).toEqual([[share, true]])
    expect(checks.mayTouch(share)).toBe(true)
    expect(checks.mayTouch('\\\\SERVER\\share\\spec.md')).toBe(true)
    expect(checks.mayTouch('\\\\server\\share\\other.md')).toBe(false)

    // Local and relative paths are checked passively.
    await checks.check('C:\\elsewhere\\a.txt')
    await checks.check('src/a.ts')
    expect(calls.slice(1)).toEqual([
      ['C:\\elsewhere\\a.txt', false],
      ['src/a.ts', false]
    ])
  })

  test('a network path inside a project rooted on a share is an ordinary path', async () => {
    const { checks, calls } = scripted('\\\\server\\share\\project')
    expect(kindOf(await checks.check('\\\\server\\share\\project\\a.md'))).toBe('missing')
    expect(calls).toEqual([['\\\\server\\share\\project\\a.md', false]])
  })

  test('the main process can also answer unchecked; only an explicit check asks again', async () => {
    const { checks, calls, answer } = scripted('C:\\project')
    answer('Z:\\mapped\\a.md', 'unchecked')
    await checks.check('Z:\\mapped\\a.md')
    await checks.check('Z:\\mapped\\a.md', { refresh: true })
    expect(calls).toEqual([['Z:\\mapped\\a.md', false]])
    answer('Z:\\mapped\\a.md', 'file')
    expect(kindOf(await checks.check('Z:\\mapped\\a.md', { explicit: true }))).toBe('file')
  })

  test('missing and failed results are checked again later or on request; existing paths are not', async () => {
    const { checks, calls, answer, advance } = scripted('/project')
    let notified = 0
    checks.subscribe(() => (notified += 1))

    expect(kindOf(await checks.check('out/report.txt'))).toBe('missing')
    expect(kindOf(await checks.check('out/report.txt'))).toBe('missing')
    expect(calls).toHaveLength(1)

    // Expiring right away would re-check on every streamed chunk; the caller learns when to expire again.
    answer('out/report.txt', 'file')
    advance(400)
    expect(checks.expireNegatives()).toBe(NEGATIVE_RECHECK_MS - 400)
    await checks.check('out/report.txt')
    expect(calls).toHaveLength(1)
    advance(NEGATIVE_RECHECK_MS - 400)
    expect(checks.expireNegatives()).toBeNull()
    expect(kindOf(await checks.check('out/report.txt'))).toBe('file')
    expect(calls).toHaveLength(2)
    advance(NEGATIVE_RECHECK_MS)
    checks.expireNegatives()
    await checks.check('out/report.txt', { refresh: true })
    expect(calls).toHaveLength(2)

    // A click re-checks a missing path at once.
    await checks.check('notes.md')
    answer('notes.md', 'file')
    expect(kindOf(await checks.check('notes.md', { refresh: true }))).toBe('file')

    // A failing bridge is not a missing path, and the next attempt asks again.
    answer('flaky.txt', 'reject')
    expect(kindOf(await checks.check('flaky.txt'))).toBe('failed')
    answer('flaky.txt', 'file')
    expect(kindOf(await checks.check('flaky.txt', { refresh: true }))).toBe('file')
    expect(notified).toBeGreaterThanOrEqual(5)
  })

  test('a check in flight is shared, and keeps the previous result visible meanwhile', async () => {
    const { checks, calls, answer, advance } = scripted('/project')
    await checks.check('a.txt')
    answer('a.txt', 'file')
    advance(NEGATIVE_RECHECK_MS)
    checks.expireNegatives()
    const first = checks.check('a.txt')
    const second = checks.check('a.txt')
    expect(kindOf(checks.get('a.txt'))).toBe('missing')
    await Promise.all([first, second])
    expect(calls).toHaveLength(2)
    expect(kindOf(checks.get('a.txt'))).toBe('file')
    expect(checks.get('never-checked.txt')).toBeUndefined()
  })
})

test.describe('assistant message segments', () => {
  test('top-level live HTML answers are split out with their titles; everything else stays Markdown', () => {
    const source = 'Intro text\n\n```spade-html Plan review\n<p>hi</p>\n```\n\nAfter **text**\n'
    const segments = splitMessage(source)
    expect(segments).toEqual([
      { type: 'markdown', source: 'Intro text\n\n' },
      { type: 'html', html: '<p>hi</p>', title: 'Plan review' },
      { type: 'markdown', source: '\n\nAfter **text**\n' }
    ])
  })

  test('a fence still being streamed is pending instead of rendering a partial answer or diagram', () => {
    expect(splitMessage('Look:\n\n```spade-html\n<p>partial')).toEqual([
      { type: 'markdown', source: 'Look:\n\n' },
      { type: 'pending', language: 'spade-html' }
    ])
    expect(splitMessage('```mermaid\ngraph TD\nA-->')).toEqual([{ type: 'pending', language: 'mermaid' }])
    // A closed diagram stays inside the Markdown.
    expect(splitMessage('```mermaid\ngraph TD\nA-->B\n```\n')).toEqual([
      { type: 'markdown', source: '```mermaid\ngraph TD\nA-->B\n```\n' }
    ])
  })

  test('a fence still being streamed inside a list or a quote is pending too', () => {
    expect(splitMessage('Steps:\n\n- First\n- Diagram:\n\n  ```mermaid\n  graph TD\n  A-->')).toEqual([
      { type: 'markdown', source: 'Steps:\n\n- First\n- Diagram:\n\n' },
      { type: 'pending', language: 'mermaid' }
    ])
    expect(splitMessage('Intro\n\n> Note\n>\n> ```spade-html\n> <p>partial')).toEqual([
      { type: 'markdown', source: 'Intro\n\n> Note\n>\n' },
      { type: 'pending', language: 'spade-html' }
    ])
    // Closed, or ordinary code, the nested fence stays inside the Markdown.
    const closed = '- Diagram:\n\n  ```mermaid\n  graph TD\n  A-->B\n  ```\n'
    expect(splitMessage(closed)).toEqual([{ type: 'markdown', source: closed }])
    const code = '- Code:\n\n  ```ts\n  const a ='
    expect(splitMessage(code)).toEqual([{ type: 'markdown', source: code }])
  })
})

test.describe('agent status', () => {
  const runtime = (overrides: Partial<AgentRuntime> = {}): AgentRuntime => ({
    projectId: 'p',
    nodeId: 'n',
    agentId: 'a',
    resourceState: 'live',
    parentAgentId: null,
    provider: 'claude',
    model: 'opus',
    mode: 'plan',
    thinkingOptionId: null,
    title: null,
    status: 'running',
    activity: 'running',
    cwd: '/project',
    pendingPermissions: [],
    providerSubagents: [],
    children: [],
    lastError: null,
    usage: null,
    updatedAt: at,
    ...overrides
  })

  test('the header shows the activity with provider, model, and mode as detail', () => {
    expect(agentStatusOf(runtime())).toEqual({ label: 'running', tone: 'info', running: true, description: 'claude · opus · plan · running' })
    expect(agentStatusOf(runtime({ activity: 'idle', status: 'idle' }))).toMatchObject({ label: 'idle', tone: 'success' })
    expect(agentStatusOf(runtime({ activity: 'error', lastError: 'boom' }))).toMatchObject({ label: 'error', tone: 'danger' })
    expect(agentStatusOf(runtime({ activity: 'closed' }))).toMatchObject({ label: 'closed', tone: 'neutral' })
  })

  test('pending permissions, a stale daemon, and a lost agent outrank the activity', () => {
    const request = { id: 'r', kind: 'tool', name: 'Bash', title: null, description: null, detail: null }
    expect(agentStatusOf(runtime({ pendingPermissions: [request] }))).toMatchObject({ label: 'needs attention', tone: 'warning' })
    expect(agentStatusOf(runtime({ activity: 'attention' }))).toMatchObject({ label: 'needs attention', tone: 'warning' })
    expect(agentStatusOf(runtime({ resourceState: 'stale' }))).toMatchObject({ label: 'stale', tone: 'neutral' })
    expect(agentStatusOf(runtime({ resourceState: 'missing' }))).toMatchObject({ label: 'missing', tone: 'danger' })
  })

  test('an idle agent whose sub-agents run reads as such; its own run and attention outrank them', () => {
    expect(agentStatusOf(runtime({ activity: 'idle', status: 'idle' }), 2)).toEqual({
      label: 'sub-agents running',
      tone: 'info',
      running: true,
      description: 'claude · opus · plan · idle · 2 sub-agents running'
    })
    expect(agentStatusOf(runtime(), 1)).toMatchObject({ label: 'running', running: true })
    const request = { id: 'r', kind: 'tool', name: 'Bash', title: null, description: null, detail: null }
    expect(agentStatusOf(runtime({ activity: 'idle', pendingPermissions: [request] }), 1)).toMatchObject({ label: 'needs attention' })
    expect(agentStatusOf(runtime({ activity: 'idle', status: 'idle' }), 0)).toMatchObject({ label: 'idle', tone: 'success' })
  })

  test('work in progress: the agent, its running sub-agents, and its running collapsed descendants', () => {
    const subagent = (id: string, status: string) => ({ id, parentSubagentId: null, title: null, description: null, status, updatedAt: at })
    const child = (agentId: string, activity: AgentRuntime['activity'], overrides: Partial<ChildAgentInfo> = {}): ChildAgentInfo => ({
      agentId,
      title: null,
      provider: 'claude',
      model: null,
      mode: null,
      status: activity,
      activity,
      resourceState: 'live',
      pendingPermissions: [],
      lastError: null,
      updatedAt: at,
      nodeId: null,
      children: [],
      ...overrides
    })
    const idle = runtime({
      activity: 'idle',
      status: 'idle',
      providerSubagents: [subagent('s1', 'running'), subagent('s2', 'completed')],
      children: [
        child('c1', 'idle', { children: [child('g1', 'starting')] }),
        child('c2', 'running', { nodeId: 'expanded' })
      ]
    })
    const work = agentWork(idle)
    // An expanded child is left out: its own node shows its work.
    expect(work).toEqual({ self: false, subagents: ['s1'], children: ['g1'] })
    expect(delegatedRunning(work)).toBe(2)
    expect(isWorking(work)).toBe(true)
    expect(runningAgentIds(runtime({ providerSubagents: [subagent('s1', 'running')] }))).toEqual(['a', 's1'])
    expect(isWorking(agentWork(runtime({ activity: 'idle', status: 'idle' })))).toBe(false)
    // Last known values of an unreachable agent do not say it still runs.
    expect(isWorking(agentWork(runtime({ resourceState: 'stale' })))).toBe(false)
    expect(isWorking(agentWork(null))).toBe(false)
  })

  test('the preview excerpt is the last assistant message, flattened and clipped', () => {
    const items = [message('a', 'First'), tool('t', 'shell'), message('b', 'Second\n\nline'), tool('u', 'read')]
    expect(lastAssistantExcerpt(items, 100)).toBe('Second line')
    expect(lastAssistantExcerpt([message('a', 'x'.repeat(20))], 10)).toBe(`${'x'.repeat(9)}…`)
    expect(lastAssistantExcerpt([tool('t', 'shell')], 10)).toBeNull()
  })
})

test.describe('agent settings', () => {
  const effort = [
    { id: 'low', label: 'Low' },
    { id: 'high', label: 'High', isDefault: true }
  ]
  const claude: AgentProviderInfo = {
    id: 'claude',
    label: 'Claude',
    available: true,
    status: 'ready',
    error: null,
    models: [
      { id: 'haiku', label: 'Haiku' },
      { id: 'opus', label: 'Opus', isDefault: true, thinkingOptions: effort, defaultThinkingOptionId: 'high' },
      { id: 'sonnet', label: 'Sonnet', thinkingOptions: [] }
    ],
    modes: [],
    defaultModeId: null
  }

  test('the agent runs the model Paseo reports, or the provider default when it reports none', () => {
    expect(currentModel(claude, 'haiku')?.label).toBe('Haiku')
    expect(currentModel(claude, null)?.label).toBe('Opus')
    expect(currentModel(claude, 'unlisted')).toBeNull()
    expect(currentModel(null, 'opus')).toBeNull()
    expect(currentModel({ ...claude, models: [{ id: 'haiku', label: 'Haiku' }] }, null)).toBeNull()
  })

  test('thinking is offered only by a model with thinking options', () => {
    expect(thinkingChoices(claude, 'opus')).toEqual(effort)
    expect(thinkingChoices(claude, null)).toEqual(effort)
    expect(thinkingChoices(claude, 'haiku')).toBeNull()
    expect(thinkingChoices(claude, 'sonnet')).toBeNull()
    expect(thinkingChoices(claude, 'unlisted')).toBeNull()
    expect(thinkingChoices(null, 'opus')).toBeNull()
  })
})

test.describe('agent usage', () => {
  test('tokens and cost read compact like Paseo’s meter, and exact for the details', () => {
    expect([999, 1_499, 48_213, 200_000, 1_000_000, 2_600_000].map(formatTokens)).toEqual(['999', '1k', '48k', '200k', '1m', '3m'])
    expect(formatTokensExact(1_048_213)).toBe('1,048,213')
    expect([0, 0.004213, 0.4213, 12.5].map(formatCost)).toEqual(['$0.00', '$0.0042', '$0.42', '$12.50'])
    expect(formatCostExact(0.421337)).toBe('$0.421337')
    expect(formatCostExact(3)).toBe('$3.00')
    expect(formatShare(0.2411)).toBe('24%')
  })

  test('the outer ring is the share of the context window used', () => {
    expect(contextUsage('claude', { contextWindowUsedTokens: 50_000, contextWindowMaxTokens: 200_000 })).toMatchObject({
      usedTokens: 50_000,
      windowTokens: 200_000,
      windowShare: 0.25
    })
    // Either count missing: no share.
    expect(contextUsage('claude', { contextWindowUsedTokens: 50_000 })).toMatchObject({ usedTokens: 50_000, windowTokens: null, windowShare: null })
    expect(contextUsage('claude', { outputTokens: 10 })).toMatchObject({ usedTokens: null, windowShare: null })
    expect(contextUsage('claude', null)).toEqual({ usedTokens: null, windowTokens: null, windowShare: null, compactTokens: null, compactShare: null })
  })

  test('the inner ring is the share of the auto-compact threshold, only for providers that document their default', () => {
    // Codex compacts at 90% of the model's window and reports 95% of it as the window: 272,000 → 258,400 → 244,800.
    expect(autoCompactThreshold('codex', 258_400)).toBe(244_800)
    // Pi keeps 16,384 tokens in reserve.
    expect(autoCompactThreshold('pi', 200_000)).toBe(183_616)
    for (const provider of ['claude', 'opencode', 'copilot', 'cursor', 'omp', 'antigravity', 'unknown']) {
      expect(autoCompactThreshold(provider, 200_000), provider).toBeNull()
    }
    expect(contextUsage('codex', { contextWindowUsedTokens: 122_400, contextWindowMaxTokens: 258_400 })).toMatchObject({
      compactTokens: 244_800,
      compactShare: 0.5
    })
    expect(contextUsage('claude', { contextWindowUsedTokens: 122_400, contextWindowMaxTokens: 258_400 })).toMatchObject({
      compactTokens: null,
      compactShare: null
    })
  })

  test('a ring warns from 70% and turns critical above 90%', () => {
    expect([0, 0.69, 0.7, 0.9, 0.91, 1.2].map(ringTone)).toEqual(['normal', 'normal', 'warning', 'warning', 'danger', 'danger'])
  })

  test('the details list every usage field exactly, and say which ones Paseo did not report', () => {
    expect(
      usageDetails('pi', {
        inputTokens: 1_204,
        cachedInputTokens: 46_100,
        outputTokens: 3_517,
        totalCostUsd: 0.421337,
        contextWindowMaxTokens: 200_000,
        contextWindowUsedTokens: 91_808
      })
    ).toEqual([
      'Context used: 91,808 tokens',
      'Context window: 200,000 tokens (46% used)',
      'Auto-compact threshold: 183,616 tokens by default (50% reached)',
      'Input tokens: 1,204',
      'Cached input tokens: 46,100',
      'Output tokens: 3,517',
      'Cost: $0.421337'
    ])
    expect(usageDetails('claude', { contextWindowUsedTokens: 5_000 })).toEqual([
      'Context used: 5,000 tokens',
      'Context window: not reported',
      'Auto-compact threshold: unknown for this provider',
      'Input tokens: not reported',
      'Cached input tokens: not reported',
      'Output tokens: not reported',
      'Cost: not reported'
    ])
  })
})

test.describe('Paseo children on their owner', () => {
  const child = (agentId: string, overrides: Partial<ChildAgentInfo> = {}): ChildAgentInfo => ({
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
    updatedAt: at,
    nodeId: null,
    children: [],
    ...overrides
  })
  const request = { id: 'r', kind: 'tool', name: 'Bash', title: null, description: null, detail: null }

  test('a child shows the same status as an agent node, permissions first', () => {
    expect(agentStatusOf(child('c', { activity: 'running', status: 'running' }))).toMatchObject({ label: 'running', tone: 'info' })
    expect(agentStatusOf(child('c', { pendingPermissions: [request] }))).toMatchObject({ label: 'needs attention', tone: 'warning' })
  })

  test('collapsed descendants are the children without a node, and their own children, depth first', () => {
    const tree = [
      child('a', { children: [child('a1', { children: [child('a1x')] }), child('a2')] }),
      child('b', { nodeId: 'node-b' }),
      child('c')
    ]
    expect(collapsedDescendants(tree).map((entry) => entry.agentId)).toEqual(['a', 'a1', 'a1x', 'a2', 'c'])
  })

  test('counts what waits on the user among collapsed descendants only', () => {
    const tree = [
      child('a', { pendingPermissions: [request, { ...request, id: 'r2' }], children: [child('a1', { activity: 'error', lastError: 'boom' })] }),
      // An expanded child's node shows its own state.
      child('b', { nodeId: 'node-b', pendingPermissions: [request], activity: 'error' }),
      child('c')
    ]
    expect(childAttention(tree, new Set(['c', 'b']))).toEqual({ permissions: 2, errors: 1, finished: 1 })
    expect(childAttention([], new Set())).toEqual({ permissions: 0, errors: 0, finished: 0 })
  })

  test('a collapsed child that stops running finished a run; one that starts again has not', () => {
    const before = [child('a', { activity: 'running' }), child('b', { activity: 'idle' }), child('c', { activity: 'starting', children: [child('c1', { activity: 'running' })] })]
    const after = [child('a', { activity: 'idle' }), child('b', { activity: 'running' }), child('c', { activity: 'closed', children: [child('c1', { activity: 'running' })] })]
    expect(runTransitions(before, after)).toEqual({ finished: ['a', 'c'], resumed: ['b'] })
    // Errors are their own signal, and an expanded child is followed on its own node.
    expect(runTransitions([child('a', { activity: 'running' })], [child('a', { activity: 'error' })]).finished).toEqual([])
    expect(runTransitions([child('a', { activity: 'running' })], [child('a', { activity: 'idle', nodeId: 'node-a' })]).finished).toEqual([])
  })

  test('a mode shows its provider label, or its id when the provider does not list it', () => {
    const modes = [{ id: 'default', label: 'Always ask' }, { id: 'plan', label: 'Plan' }]
    expect(choiceLabel('plan', modes)).toBe('Plan')
    expect(choiceLabel('bypass', modes)).toBe('bypass')
    expect(choiceLabel('plan', null)).toBe('plan')
    // A reported value the provider does not list is still offered, so the selector shows it.
    expect(choicesFor('bypass', modes)).toEqual([...modes, { id: 'bypass', label: 'bypass' }])
    expect(choicesFor('plan', modes)).toEqual(modes)
    expect(choicesFor(null, modes)).toEqual(modes)
  })

  test('provider modes are read once per connection and read again after a daemon switch or a reconnection', async () => {
    const answers: Array<(providers: string[]) => void> = []
    const catalog = new ProviderCatalog(
      () =>
        new Promise((resolve) =>
          answers.push((ids) =>
            resolve({
              ok: true,
              providers: ids.map((id) => ({ id, label: id, available: true, status: 'ready', error: null, models: [], modes: [], defaultModeId: null }))
            })
          )
        )
    )
    const settle = async (ids: string[]) => {
      answers.at(-1)!(ids)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    const listed = () => catalog.snapshot().providers.map((provider) => provider.id)

    catalog.observe({ state: 'connected', url: 'ws://a/ws' })
    catalog.load()
    catalog.load()
    await settle(['claude'])
    catalog.load()
    expect(answers).toHaveLength(1)
    expect(listed()).toEqual(['claude'])

    // The same daemon came back: read again.
    catalog.observe({ state: 'reconnecting', url: 'ws://a/ws' })
    catalog.observe({ state: 'connected', url: 'ws://a/ws' })
    catalog.load()
    expect(answers).toHaveLength(2)
    // A switch while that read is out makes its answer stale.
    catalog.observe({ state: 'connected', url: 'ws://b/ws' })
    catalog.load()
    expect(answers).toHaveLength(3)
    await settle(['codex'])
    answers[1](['claude'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listed()).toEqual(['codex'])
    expect(catalog.snapshot().status).toBe('ready')
  })
})

test.describe('remembered conversation state', () => {
  test('outlives the mounted view, keeps the last answer it saw, and is dropped with its node', () => {
    const state = conversationState('node-remembered')
    expect(state.stale).toBe(true)
    state.setTimeline({ epoch: 'e1', items: [message('a', 'The answer'), tool('t', 'shell')], olderCursor: null, turns: {} })
    expect(state.stale).toBe(false)
    // A newer window without assistant text keeps the last answer known.
    state.setTimeline({ epoch: 'e1', items: [tool('u', 'read')], olderCursor: 'c1', turns: {} })
    expect(lastAssistantExcerpt(state.lastAnswer ? [state.lastAnswer] : [], 100)).toBe('The answer')
    state.draft = 'unsent'
    expect(conversationState('node-remembered')).toBe(state)

    noteTimelineChanged('node-remembered')
    expect(state.stale).toBe(true)
    // Nodes never shown are not tracked.
    noteTimelineChanged('node-never-shown')

    forgetConversationState('node-remembered')
    const fresh = conversationState('node-remembered')
    expect(fresh).not.toBe(state)
    expect(fresh.draft).toBe('')
    expect(fresh.timeline).toBeNull()
  })

  test('sending clears only the text that was sent', () => {
    expect(remainingDraft('Hello', 'Hello')).toBe('')
    expect(remainingDraft('Hello\nand more typed meanwhile', 'Hello')).toBe('and more typed meanwhile')
    expect(remainingDraft('Replaced meanwhile', 'Hello')).toBe('Replaced meanwhile')
    expect(remainingDraft('', 'Hello')).toBe('')
  })
})

test.describe('conversation layers', () => {
  const thinking = (id: string): ConversationItem => ({ id, timestamp: at, kind: 'thinking', text: id })
  const todo = (id: string): ConversationItem => ({ id, timestamp: at, kind: 'todo', items: [] })
  const user = (id: string): ConversationItem => ({ id, timestamp: at, kind: 'user-message', text: id, images: [], sender: null, messageId: null })
  const error = (id: string): ConversationItem => ({ id, timestamp: at, kind: 'error', message: id })
  const shape = (items: ConversationItem[]) =>
    conversationRows(items).map((row) =>
      row.kind === 'item' ? row.item.id : row.kind === 'turn' ? { turn: row.turn.turnId } : { steps: row.id, items: row.items.map((item) => item.id) }
    )

  test('each uninterrupted run of tool calls, thinking, and task lists is one group keyed by its first step', () => {
    expect(
      shape([user('u1'), thinking('t1'), tool('r1', 'read'), todo('d1'), tool('s1', 'shell'), message('a1', 'Found it'), tool('e1', 'edit'), message('a2', 'Done')])
    ).toEqual(['u1', { steps: 't1', items: ['t1', 'r1', 'd1', 's1'] }, 'a1', { steps: 'e1', items: ['e1'] }, 'a2'])
  })

  test('messages, errors, and notices stay in the conversation layer and split the runs around them', () => {
    expect(shape([tool('r1', 'read'), error('x1'), tool('r2', 'read'), { id: 'n1', timestamp: at, kind: 'notice', text: 'n' }, tool('r3', 'read')])).toEqual([
      { steps: 'r1', items: ['r1'] },
      'x1',
      { steps: 'r2', items: ['r2'] },
      'n1',
      { steps: 'r3', items: ['r3'] }
    ])
    expect(shape([user('u1'), message('a1', 'A')])).toEqual(['u1', 'a1'])
    expect(shape([])).toEqual([])
  })

  test('a run that grows at the end keeps its key, so its rendered group is kept', () => {
    const before = conversationRows([user('u1'), tool('r1', 'read')])
    const after = conversationRows([user('u1'), tool('r1', 'read'), tool('s1', 'shell')])
    expect(before[1]).toMatchObject({ kind: 'steps', id: 'r1' })
    expect(after[1]).toMatchObject({ kind: 'steps', id: 'r1' })
  })
})

test.describe('turn footers', () => {
  const inTurn = (turnId: string, item: ConversationItem): ConversationItem => ({ ...item, turnId })
  const sized = (id: string, approxTokens: number): ConversationItem => ({
    ...(tool(id, 'shell') as Extract<ConversationItem, { kind: 'tool-call' }>),
    size: { lines: 10, approxTokens }
  })
  const recorded: AgentTurn = { turnId: 'T1', usage: { inputTokens: 1_204, outputTokens: 3_517, totalCostUsd: 0.42 }, durationMs: 72_000 }
  const turnRows = (items: ConversationItem[], context: Parameters<typeof conversationRows>[1]) =>
    conversationRows(items, context).flatMap((row) => (row.kind === 'turn' ? [row] : []))

  test('a finished turn ends with its usage and the sums of its tool calls, after its last item', () => {
    const items = [
      inTurn('T1', message('u1', 'Go')),
      inTurn('T1', sized('s1', 1_000)),
      inTurn('T1', sized('s2', 250)),
      inTurn('T1', message('a1', 'Done')),
      inTurn('T2', message('u2', 'Again'))
    ]
    const rows = conversationRows(items, { turns: { T1: recorded }, running: true, hasOlder: false })
    expect(rows.map((row) => (row.kind === 'turn' ? `turn:${row.turn.turnId}` : row.kind === 'item' ? row.item.id : row.id))).toEqual([
      'u1',
      's1',
      'a1',
      'turn:T1',
      'u2'
    ])
    expect(rows[3]).toEqual({
      kind: 'turn',
      id: 'turn:T1',
      turn: { turnId: 'T1', record: recorded, toolCalls: 2, toolOutputTokens: 1_250, partial: false }
    })
  })

  test('a turn is finished when Paseo reported it, when a newer turn follows, or when the agent is not working', () => {
    const items = [inTurn('T0', sized('s0', 8)), inTurn('T1', sized('s1', 4))]
    // T1 is the newest and unrecorded while the agent works: it may still be running.
    expect(turnRows(items, { turns: {}, running: true, hasOlder: false }).map((row) => row.turn.turnId)).toEqual(['T0'])
    expect(turnRows(items, { turns: { T1: recorded }, running: true, hasOlder: false }).map((row) => row.turn.turnId)).toEqual(['T0', 'T1'])
    expect(turnRows(items, { turns: {}, running: false, hasOlder: false }).map((row) => row.turn.turnId)).toEqual(['T0', 'T1'])
    // An unrecorded turn without tool calls has nothing to report; items without a turn have no footer.
    expect(turnRows([inTurn('T0', message('a', 'Hi')), message('b', 'Legacy')], { turns: {}, running: false, hasOlder: false })).toEqual([])
  })

  test('the oldest loaded turn may have begun earlier, so its sums are lower bounds', () => {
    const items = [inTurn('T1', sized('s1', 8)), inTurn('T2', sized('s2', 4))]
    const rows = turnRows(items, { turns: {}, running: false, hasOlder: true })
    expect(rows.map(({ turn }) => [turn.turnId, turn.partial])).toEqual([
      ['T1', true],
      ['T2', false]
    ])
  })

  test('footer and header facts read compactly and exactly', () => {
    expect(
      turnFacts({ turnId: 'T1', record: { ...recorded, usage: { ...recorded.usage, cachedInputTokens: 46_100 } }, toolCalls: 7, toolOutputTokens: 18_200, partial: false })
    ).toEqual([
      { text: '1k in', detail: '1,204 input tokens' },
      { text: '46k cached', detail: '46,100 cached input tokens' },
      { text: '4k out', detail: '3,517 output tokens' },
      { text: '$0.42', detail: 'Cost $0.42' },
      { text: '1m 12s', detail: 'Took 1m 12s' },
      { text: '7 tool calls', detail: '7 tool calls' },
      { text: '≈18k tok tool output', detail: 'About 18,200 tokens of tool output (characters ÷ 4)' }
    ])
    expect(turnFacts({ turnId: 'T1', record: null, toolCalls: 1, toolOutputTokens: 40, partial: true }).map(({ text }) => text)).toEqual([
      '1+ tool call',
      '≈40+ tok tool output'
    ])

    const facts = (call: Parameters<typeof toolCallFacts>[0]) => toolCallFacts(call).map(({ text, tone }) => (tone ? `${text} (${tone})` : text))
    expect(facts({ toolKind: 'shell', facts: { exitCode: 2 }, size: { lines: 312, approxTokens: 4_100 } })).toEqual([
      'exit 2 (danger)',
      '312 lines',
      '≈4k tok'
    ])
    expect(facts({ toolKind: 'edit', facts: { linesAdded: 12, linesRemoved: 3 }, size: { lines: 20, approxTokens: 300 } })).toEqual([
      '+12 (added)',
      '−3 (removed)',
      '≈300 tok'
    ])
    expect(facts({ toolKind: 'read', facts: { offset: 100, limit: 50 }, size: { lines: 1, approxTokens: 2 } })).toEqual([
      'offset 100',
      'limit 50',
      '1 line',
      '≈2 tok'
    ])
    expect(
      facts({ toolKind: 'search', facts: { files: 1, matches: 48, truncated: true, durationMs: 120 }, size: null })
    ).toEqual(['1 file', '48 matches', 'truncated', '120 ms'])
    expect(
      facts({ toolKind: 'fetch', facts: { httpStatus: 404, httpStatusText: 'Not Found', bytes: 14_200, durationMs: 4_250 }, size: null })
    ).toEqual(['404 Not Found (danger)', '14.2 kB', '4.2 s'])
    expect(facts({ toolKind: 'subagent', facts: { actions: 9 }, size: { lines: 3, approxTokens: 60 } })).toEqual(['9 tool calls', '3 lines', '≈60 tok'])
    expect(facts({ toolKind: 'other', facts: {}, size: null })).toEqual([])
  })

  test('durations and sizes', () => {
    expect([850, 4_250, 42_900, 72_000, 3_900_000].map(formatDuration)).toEqual(['850 ms', '4.2 s', '42 s', '1m 12s', '1h 5m'])
    expect([512, 14_200, 3_100_000].map(formatBytes)).toEqual(['512 B', '14.2 kB', '3.1 MB'])
  })

  test('the timeline keeps the recorded turns of every page it merged, and drops them with the epoch', () => {
    const first = mergeNewestPage(null, page('e1', [message('a', 'A')], null, [recorded]))
    expect(first.turns).toEqual({ T1: recorded })
    const unchanged = mergeNewestPage(first, page('e1', [message('a', 'A')], null, [recorded]))
    expect(unchanged.turns).toBe(first.turns)
    const later: AgentTurn = { turnId: 'T2', usage: null, durationMs: null }
    const grown = mergeNewestPage(first, page('e1', [message('a', 'A'), message('b', 'B')], null, [later]))
    expect(grown.turns).toEqual({ T1: recorded, T2: later })
    expect(mergeOlderPage(grown, page('e1', [message('z', 'Z')], null, [{ ...recorded, turnId: 'T0' }]))!.turns).toHaveProperty('T0')
    expect(mergeNewestPage(grown, page('e2', [message('c', 'C')])).turns).toEqual({})
  })
})

test.describe('images sent with a prompt', () => {
  const file = (name: string, type: string, size: number) => ({ name, type, size })

  test('pasted or dropped files are attached within the type, size, and count limits, saying why others are not', () => {
    const shot = file('shot.png', 'image/png', 1000)
    expect(admitImages([shot, file('a.webp', 'image/webp', PROMPT_IMAGE_BYTE_LIMIT)], 0)).toEqual({
      accepted: [shot, file('a.webp', 'image/webp', PROMPT_IMAGE_BYTE_LIMIT)],
      problems: []
    })
    const { accepted, problems } = admitImages(
      [file('icon.svg', 'image/svg+xml', 10), file('huge.jpg', 'image/jpeg', 6 * 1024 * 1024), shot, file('', 'image/bmp', 10)],
      0
    )
    expect(accepted).toEqual([shot])
    expect(problems).toEqual([
      'icon.svg is not a PNG, JPEG, GIF, or WebP image.',
      'huge.jpg is 6 MB; an image can be at most 3.75 MB.',
      'The image is not a PNG, JPEG, GIF, or WebP image.'
    ])
    const many = Array.from({ length: 4 }, (_, index) => file(`${index}.png`, 'image/png', 10))
    expect(admitImages(many, PROMPT_IMAGE_COUNT_LIMIT - 2)).toEqual({ accepted: many.slice(0, 2), problems: [TOO_MANY_IMAGES] })
  })

  test('the user’s own messages get back the images sent with them, matched by message id', () => {
    const sentItem = (id: string, messageId: string | null): ConversationItem =>
      ({ id, timestamp: at, kind: 'user-message', text: id, images: [], sender: null, messageId })
    const items = [sentItem('u1', 'm-1'), message('a1', 'Seen'), sentItem('u2', 'm-2'), sentItem('u3', null)]
    expect(withSentImages(items, new Map())).toBe(items)
    const image = { source: imageDataUrl({ data: 'iVBORw0KGgo=', mimeType: 'image/png' }), mimeType: 'image/png' }
    expect(image.source).toBe('data:image/png;base64,iVBORw0KGgo=')
    const sent = new Map([['m-1', [image]]])
    const shown = withSentImages(items, sent)
    expect(shown[0]).toMatchObject({ id: 'u1', images: [image] })
    expect(shown.slice(1)).toEqual(items.slice(1))
    expect(shown[1]).toBe(items[1])
    // The same timeline item keeps one rendered object, so it does not render again.
    expect(withSentImages([...items], sent)[0]).toBe(shown[0])
    expect(withSentImages(items, new Map([['m-9', [image]]]))).toBe(items)
  })
})
