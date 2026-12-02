import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { PREVIEW_ZOOM_THRESHOLD } from '../../src/renderer/src/canvas/model/levelOfDetail'
import type { AgentRuntime, ChildAgentInfo, ConversationItem } from '../../src/shared/agents'
import { indexTree } from '../../src/shared/tree'
import {
  agentCalls,
  childFor,
  installAgentScript,
  items,
  png,
  pushRuntime,
  runtimeFor,
  scriptFiles,
  setProviders,
  setReply,
  setTimeline,
  shellCalls
} from './agent-harness'
import {
  appState,
  canvasNode,
  execute,
  expectCenteredInView,
  fitAll,
  launch,
  nodeBody,
  nodeHeader,
  nodeMenu,
  openProjectFromSidebar,
  readCanvas,
  recordCanvasCommands,
  recordedCanvasCommands,
  renderedViewport,
  scratchDirectory,
  selectedProjectId,
  openCanvasMenu,
  unobstructedArea,
  updateSettings,
  viewControls,
  type Spade
} from './ui-harness'

let scratch: string

test.beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'spade-agent-ui-'))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

type Session = Spade & { projectId: string; projectRoot: string }

async function launchScripted(prepare?: (root: string) => Promise<void>): Promise<Session> {
  const projectRoot = await scratchDirectory(scratch, 'project')
  await prepare?.(projectRoot)
  const spade = await launch(await scratchDirectory(scratch, 'user-data'))
  await installAgentScript(spade.app)
  await openProjectFromSidebar(spade, projectRoot)
  await expect(spade.page.getByTestId('canvas')).toBeVisible()
  return { ...spade, projectId: await selectedProjectId(spade.page), projectRoot }
}

// An agent node whose Paseo agent already exists, so no adapter runs; its runtime and timeline are scripted.
async function seedAgent(session: Session, title = 'Agent', config: Record<string, unknown> = {}): Promise<string> {
  const response = await execute(session.page, {
    type: 'startTree',
    node: {
      entityType: 'agent',
      config: { provider: 'claude', model: 'opus', mode: 'default', prompt: 'Start', ...config },
      title,
      resourceRef: { provider: 'paseo', kind: 'agent', id: 'fake-1' }
    }
  })
  if (!response.ok || !response.nodeId) throw new Error(JSON.stringify(response))
  await expect(canvasNode(session.page, title)).toBeVisible()
  return response.nodeId
}

async function showAgent(session: Session, nodeId: string, conversation: ConversationItem[], runtime: Partial<AgentRuntime> = {}): Promise<void> {
  await pushRuntime(session.app, runtimeFor(session.projectId, nodeId, runtime))
  await setTimeline(session.app, nodeId, { epoch: 'e1', items: conversation, olderCursor: null })
}

function agentsPane(page: Page, title: string): Locator {
  return page.getByRole('region', { name: `Agents of ${title}` })
}

async function activate(page: Page, title: string): Promise<Locator> {
  const body = nodeBody(page, title)
  await nodeHeader(page, title).click({ position: { x: 60, y: 10 } })
  await body.click({ position: { x: 8, y: 8 } })
  await expect(body).toHaveAttribute('data-active', 'true')
  return body
}

function conversation(page: Page, title: string): Locator {
  return nodeBody(page, title).getByTestId('agent-conversation')
}

test('renders every conversation item kind', async () => {
  const session = await launchScripted()
  const { page } = session
  try {
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [
      items.user('u1', 'Please look at the parser'),
      items.user('u2', 'Child finished', { agentId: 'child-1', title: 'Reviewer' }),
      items.thinking('t1', 'Considering the grammar\nsecond line'),
      items.tool('s1', { toolKind: 'shell', name: 'Bash', summary: 'npm test', input: 'npm test', output: '12 passed' }),
      items.tool('r1', { toolKind: 'read', name: 'Read', summary: 'src/parser.ts', path: 'src/parser.ts', output: 'export const parse = 1' }),
      items.tool('e1', { toolKind: 'edit', name: 'Edit', summary: 'src/parser.ts', path: 'src/parser.ts', diff: '@@ -1 +1 @@\n-old line\n+new line' }),
      items.tool('q1', { toolKind: 'search', name: 'Grep', summary: 'parse(', input: 'parse(', output: 'src/parser.ts:1' }),
      items.tool('f1', { toolKind: 'fetch', name: 'WebFetch', summary: 'https://example.com', status: 'failed', error: 'timed out' }),
      items.tool('o1', { toolKind: 'other', name: 'Custom', summary: 'did a thing', status: 'running' }),
      items.todo('d1', [
        { text: 'Read the parser', done: true },
        { text: 'Fix the bug', done: false }
      ]),
      items.error('x1', 'The provider rejected the request'),
      items.notice('n1', 'Context compacted'),
      items.assistant('a1', '## Findings\n\nThe parser is **fine**.\n\n```ts\nconst a = 1\n```')
    ])
    const log = conversation(page, 'Agent')
    await expect(log.getByRole('article', { name: 'Your message' })).toContainText('Please look at the parser')
    await expect(log.getByRole('article', { name: 'Message from Reviewer' })).toContainText('From Reviewer')
    await expect(log.getByRole('article', { name: 'Agent message' }).getByRole('heading', { name: 'Findings' })).toBeVisible()
    await expect(log.locator('[data-item-kind="todo"]')).toContainText('Fix the bug')
    await expect(log.locator('[data-item-kind="error"]')).toContainText('The provider rejected the request')
    await expect(log.locator('[data-item-kind="notice"]')).toContainText('Context compacted')

    const panes = log.getByTestId('conversation-pane')
    await expect(panes).toHaveCount(7)
    // Thinking, the tool calls, and the task list between two messages form one indented secondary group.
    const steps = log.getByRole('group', { name: 'Agent steps' })
    await expect(steps).toHaveCount(1)
    await expect(steps.getByTestId('conversation-pane')).toHaveCount(7)
    await expect(steps.locator('[data-item-kind="todo"]')).toHaveCount(1)
    const answerBox = (await log.getByRole('article', { name: 'Agent message' }).boundingBox())!
    expect((await steps.boundingBox())!.x).toBeGreaterThan(answerBox.x)
    const shell = panes.and(page.locator('[data-tool-kind="shell"]'))
    await expect(shell).toContainText('$ npm test')
    await expect(shell).toContainText('12 passed')
    // A finished call is not flagged; one that failed or still runs is.
    await expect(shell).toHaveAttribute('data-status', 'completed')
    await expect(shell.locator('.cr-badge')).toHaveCount(0)
    const edit = panes.and(page.locator('[data-tool-kind="edit"]'))
    await expect(edit.locator('.hljs-addition')).toHaveText('+new line')
    await expect(edit.locator('.hljs-deletion')).toHaveText('-old line')
    await expect(edit.locator('button.rich-artifact', { hasText: 'src/parser.ts' }).first()).toBeVisible()
    await expect(panes.and(page.locator('[data-tool-kind="fetch"]'))).toContainText('timed out')
    await expect(panes.and(page.locator('[data-tool-kind="fetch"]')).getByText('failed')).toBeVisible()
    await expect(panes.and(page.locator('[data-tool-kind="other"]')).getByText('running', { exact: true })).toBeVisible()

    // Header status: activity with provider, model, and mode.
    await expect(canvasNode(page, 'Agent').getByTestId('agent-status')).toContainText('idle')
    await expect(canvasNode(page, 'Agent').getByTestId('agent-status').locator('.cr-badge').first()).toHaveAttribute(
      'title',
      /claude · opus · default/
    )
  } finally {
    await session.app.close()
  }
})

test('an active conversation lets the user select and copy its text, their own prompts included', async () => {
  const session = await launchScripted()
  const { page } = session
  try {
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [items.user('u1', 'Please look at the parser'), items.assistant('a1', 'The parser is fine.')])
    await activate(page, 'Agent')
    const log = conversation(page, 'Agent')
    const selection = (): Promise<string> => page.evaluate(() => window.getSelection()?.toString().trim() ?? '')

    await log.getByRole('article', { name: 'Your message' }).getByText('Please look at the parser').click({ clickCount: 3 })
    expect(await selection()).toBe('Please look at the parser')
    await log.getByRole('article', { name: 'Agent message' }).getByText('The parser is fine.').click({ clickCount: 3 })
    expect(await selection()).toBe('The parser is fine.')
    // The node's chrome stays out of a selection.
    await expect(nodeHeader(page, 'Agent')).toHaveCSS('user-select', 'none')
  } finally {
    await session.app.close()
  }
})

test('collapsed tool calls say what they did and how large their output is; a finished turn ends with its totals', async () => {
  const session = await launchScripted()
  const { page } = session
  try {
    const nodeId = await seedAgent(session)
    const longOutput = Array.from({ length: 400 }, (_, index) => `line ${index + 1}`).join('\n')
    const turn = <T extends ConversationItem>(item: T): T => ({ ...item, turnId: 'T1' })
    await pushRuntime(session.app, runtimeFor(session.projectId, nodeId))
    await setTimeline(session.app, nodeId, {
      epoch: 'e1',
      olderCursor: null,
      items: [
        turn(items.user('u1', 'Check the parser')),
        turn(items.tool('r1', { toolKind: 'read', name: 'Read', summary: 'src/parser.ts', path: 'src/parser.ts', output: 'export const parse = 1', size: { lines: 1, approxTokens: 6 }, facts: { offset: 100, limit: 50 } })),
        turn(items.tool('s1', { toolKind: 'shell', name: 'Bash', summary: 'npm test', input: 'npm test', output: longOutput, status: 'failed', size: { lines: 400, approxTokens: 1_220 }, facts: { exitCode: 1 } })),
        turn(items.tool('e1', { toolKind: 'edit', name: 'Edit', summary: 'src/parser.ts', path: 'src/parser.ts', diff: '@@ -1 +1 @@\n-old\n+new', size: { lines: 3, approxTokens: 6 }, facts: { linesAdded: 1, linesRemoved: 1 } })),
        turn(items.assistant('a1', 'Fixed.'))
      ],
      turns: [{ turnId: 'T1', usage: { inputTokens: 1_204, cachedInputTokens: 46_100, outputTokens: 3_517, totalCostUsd: 0.42 }, durationMs: 72_000 }]
    })
    const log = conversation(page, 'Agent')
    const pane = (kind: string): Locator => log.getByTestId('conversation-pane').and(page.locator(`[data-tool-kind="${kind}"]`))

    // A call with a path shows only the clickable path, without the summary repeating it.
    const read = pane('read')
    await expect(read.locator('.agent-pane__toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(read.locator('.agent-pane__summary')).toHaveCount(0)
    await expect(read.locator('.agent-pane__path button.rich-artifact')).toHaveText('src/parser.ts')
    await expect(read.locator('.agent-pane__facts')).toHaveText(/offset 100\s*limit 50\s*1 line\s*≈6 tok/)
    await expect(read.getByRole('group', { name: 'Tool call details' })).toHaveAttribute('title', 'Read from offset 100\nRead limit 50\n1 line of output\nAbout 6 tokens of output (characters ÷ 4)')
    await expect(pane('shell').locator('.agent-pane__facts')).toHaveText(/exit 1\s*400 lines\s*≈1k tok/)
    await expect(pane('shell').locator('.agent-fact--danger')).toHaveText('exit 1')
    await expect(pane('edit').locator('.agent-pane__facts')).toHaveText(/\+1\s*−1\s*≈6 tok/)
    // The header stays one row.
    for (const kind of ['read', 'shell', 'edit']) {
      const header = (await pane(kind).locator('.agent-pane__header').boundingBox())!
      expect(header.height).toBeLessThan(40)
    }

    // "Show more" says how many lines are hidden: the first one it counts starts below the clipped edge.
    await expect(pane('shell').locator('.agent-tool__command')).toHaveText('$ npm test')
    const output = pane('shell').locator('.agent-tool__output')
    const more = pane('shell').getByRole('button', { name: /^Show \d+ more lines$/ })
    await expect(more).toBeVisible()
    const hidden = Number(/\d+/.exec((await more.textContent())!)![0])
    const shown = 400 - hidden
    expect(shown).toBeGreaterThan(1)
    const tops = await output.evaluate((element, lines) => {
      const text = element.textContent!
      const top = (line: number): number => {
        const start = text.indexOf(`line ${line}\n`)
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        let offset = 0
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          if (start < offset + node.data.length) {
            const range = document.createRange()
            range.setStart(node, start - offset)
            range.setEnd(node, start - offset + 1)
            return range.getBoundingClientRect().top
          }
          offset += node.data.length
        }
        throw new Error(`no line ${line}`)
      }
      return { edge: element.getBoundingClientRect().bottom, lastShown: top(lines), firstHidden: top(lines + 1) }
    }, shown)
    expect(tops.lastShown).toBeLessThan(tops.edge)
    expect(tops.firstHidden).toBeGreaterThanOrEqual(tops.edge - 1)
    await activate(page, 'Agent')
    await more.click()
    await expect(pane('shell').getByRole('button', { name: 'Show less' })).toBeVisible()

    // The finished turn closes with Paseo's usage for it and the sums of its tool calls, after its last item.
    const footer = log.getByTestId('agent-turn')
    await expect(footer).toHaveCount(1)
    await expect(footer).toHaveText(/1k in\s*46k cached\s*4k out\s*\$0\.42\s*1m 12s\s*3 tool calls\s*≈1k tok tool output/)
    await expect(footer.getByRole('group', { name: 'Turn totals' })).toHaveAttribute('title', /^1,204 input tokens\n46,100 cached input tokens\n3,517 output tokens\nCost \$0\.42\n/)
    const answer = (await log.getByRole('article', { name: 'Agent message' }).boundingBox())!
    expect((await footer.boundingBox())!.y).toBeGreaterThan(answer.y + answer.height - 1)
  } finally {
    await session.app.close()
  }
})

test('the conversation text size setting resizes every open conversation at once and leaves the chrome alone', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const conversationOf = (agentId: string): ConversationItem[] => [
      items.user(`${agentId}-u`, 'Run the tests'),
      items.tool(`${agentId}-s`, { toolKind: 'shell', name: 'Bash', summary: 'npm test', input: 'npm test', output: '12 passed' }),
      items.assistant(`${agentId}-a`, 'All **12** tests pass.')
    ]
    const firstId = await seedAgent(session, 'First')
    await showAgent(session, firstId, conversationOf('fake-1'))
    const second = await execute(page, {
      type: 'startTree',
      node: {
        entityType: 'agent',
        config: { provider: 'claude', model: 'opus', mode: 'default', prompt: 'Start' },
        title: 'Second',
        resourceRef: { provider: 'paseo', kind: 'agent', id: 'fake-2' }
      }
    })
    if (!second.ok || !second.nodeId) throw new Error(JSON.stringify(second))
    await pushRuntime(app, runtimeFor(session.projectId, second.nodeId, { agentId: 'fake-2' }))
    await setTimeline(app, second.nodeId, { epoch: 'e1', items: conversationOf('fake-2'), olderCursor: null })

    const fontSize = (locator: Locator): Promise<string> => locator.evaluate((element) => getComputedStyle(element).fontSize)
    const sizes = async (title: string): Promise<Record<string, string>> => {
      const log = conversation(page, title)
      return {
        prose: await fontSize(log.locator('.rich-markdown')),
        user: await fontSize(log.locator('.agent-message__text')),
        output: await fontSize(log.locator('.agent-tool__output').first()),
        label: await fontSize(log.locator('.agent-pane__label')),
        chrome: await fontSize(nodeHeader(page, title))
      }
    }
    await expect(conversation(page, 'Second').getByText('tests pass')).toBeVisible()
    // Readable at 100% zoom by default: 15px prose, 13px code, 12px metadata; the chrome keeps its 13px.
    const medium = { prose: '15px', user: '15px', output: '13px', label: '12px', chrome: '13px' }
    expect(await sizes('First')).toEqual(medium)
    expect(await sizes('Second')).toEqual(medium)

    const settings = async (size: string): Promise<void> => {
      await page.getByRole('navigation', { name: 'Projects' }).getByRole('button', { name: 'Settings' }).click()
      const dialog = page.getByRole('dialog', { name: 'Settings' })
      await dialog.getByRole('group', { name: 'Conversation text size' }).getByRole('radio', { name: size, exact: true }).check()
      await dialog.getByRole('button', { name: 'Save' }).click()
      await expect(dialog).toBeHidden()
    }
    await settings('Extra large')
    const extraLarge = { prose: '18.75px', user: '18.75px', output: '16.25px', label: '15px', chrome: '13px' }
    await expect.poll(() => sizes('First')).toEqual(extraLarge)
    await expect.poll(() => sizes('Second')).toEqual(extraLarge)
    expect((await appState(page)).settings.conversationTextSize).toBe('x-large')

    // Metadata never drops below the 11px interface minimum.
    await settings('Small')
    await expect.poll(() => sizes('First')).toEqual({ prose: '13.125px', user: '13.125px', output: '11.375px', label: '11px', chrome: '13px' })
  } finally {
    await app.close()
  }
})

const PROVIDERS = [
  { id: 'codex', label: 'Codex', available: false, status: 'error' as const, error: 'not installed', models: [], modes: [], defaultModeId: null },
  {
    id: 'claude',
    label: 'Claude',
    available: true,
    status: 'ready' as const,
    error: null,
    models: [
      { id: 'sonnet', label: 'Sonnet' },
      { id: 'opus', label: 'Opus', isDefault: true }
    ],
    modes: [
      { id: 'default', label: 'Default' },
      { id: 'plan', label: 'Plan' }
    ],
    defaultModeId: 'plan'
  }
]

async function newAgentFromMenu(page: Page): Promise<void> {
  const menu = await openCanvasMenu(page)
  await menu.getByRole('menuitem', { name: 'New node' }).click()
  await page.getByRole('menu', { name: 'New node' }).getByRole('menuitem', { name: 'Agent', exact: true }).click()
}

test('New agent makes a draft set up in its own composer; its first message starts it with the chosen settings', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    // Paseo unreachable and no saved defaults: there is nothing to set a draft up with.
    await newAgentFromMenu(page)
    const notices = page.getByRole('region', { name: 'Notices' })
    await expect(notices.getByRole('alert')).toContainText('Paseo is not reachable')
    await notices.getByRole('button', { name: 'Dismiss' }).click()
    expect((await readCanvas(page)).nodes).toEqual([])

    const effort = [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High', isDefault: true }
    ]
    const claude = PROVIDERS[1]
    await setProviders(app, {
      providers: [
        PROVIDERS[0],
        { ...claude, models: [claude.models[0], { ...claude.models[1], thinkingOptions: effort, defaultThinkingOptionId: 'high' }] }
      ]
    })
    await newAgentFromMenu(page)
    // No dialog: the draft node opens active, its message box focused.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const body = nodeBody(page, 'Agent')
    await expect(body).toHaveAttribute('data-active', 'true')
    await expect(body.getByTestId('agent-draft')).toContainText(session.projectRoot)
    await expect(nodeHeader(page, 'Agent')).toContainText('Draft')
    const message = body.getByRole('textbox', { name: 'Message' })
    await expect(message).toBeFocused()

    // No saved defaults: the first available provider with its own default model, thinking, and mode.
    const row = body.getByRole('group', { name: 'Agent settings' })
    const select = (name: string): Locator => row.getByRole('combobox', { name, exact: true })
    await expect(select('Provider')).toHaveValue('claude')
    await expect(select('Provider').locator('option')).toHaveText(['Claude'])
    await expect(select('Model')).toHaveValue('opus')
    await expect(select('Thinking')).toHaveValue('high')
    await expect(select('Mode')).toHaveValue('plan')

    // Each choice is kept in the node; a model without thinking options has no thinking selector.
    const draftConfig = async (): Promise<unknown> => (await readCanvas(page)).nodes[0].config
    await select('Model').selectOption('sonnet')
    await expect(select('Thinking')).toHaveCount(0)
    await expect.poll(draftConfig).toEqual({ provider: 'claude', model: 'sonnet', mode: 'plan', thinking: null, prompt: null })
    await select('Model').selectOption('opus')
    await select('Thinking').selectOption('low')
    await select('Mode').selectOption('default')
    await expect.poll(draftConfig).toEqual({ provider: 'claude', model: 'opus', mode: 'default', thinking: 'low', prompt: null })

    // A refused start keeps the message for another try.
    await setReply(app, 'agents.start', { ok: false, error: { code: 'paseo-failed', message: 'Paseo could not start the agent: offline' } })
    await message.fill('Refactor the parser')
    await message.press('Enter')
    await expect(body.getByRole('alert')).toContainText('Could not send: Paseo could not start the agent: offline')
    await expect(message).toHaveValue('Refactor the parser')

    await setReply(app, 'agents.start', { ok: true, messageId: 'm1' })
    await body.getByRole('button', { name: 'Send' }).click()
    await expect(message).toHaveValue('')
    const nodeId = (await readCanvas(page)).nodes[0].id
    expect(await agentCalls(app, 'agents.start')).toEqual([
      [nodeId, { text: 'Refactor the parser' }],
      [nodeId, { text: 'Refactor the parser' }]
    ])
    // The next draft starts from these settings.
    await expect
      .poll(async () => (await appState(page)).settings.agentDefaults)
      .toEqual({ provider: 'claude', model: 'opus', mode: 'default', thinking: 'low' })
  } finally {
    await app.close()
  }
})

test('pane expansion follows the global preferences and per-pane toggles; a conversation has no expansion of its own', async () => {
  const session = await launchScripted()
  const { page } = session
  try {
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [
      items.thinking('t1', 'Thinking it over'),
      items.tool('r1', { toolKind: 'read', name: 'Read', summary: 'a.txt', output: 'file content' }),
      items.tool('s1', { toolKind: 'shell', name: 'Bash', summary: 'ls', output: 'listing' }),
      items.assistant('a1', '```spade-html Choice\n<!doctype html><p>Pick one</p>\n```')
    ])
    const log = conversation(page, 'Agent')
    const toggle = (kind: string): Locator => log.locator(`[data-pane-kind="${kind}"] .agent-pane__toggle`)
    // Defaults: everything expanded except file reads.
    await expect(toggle('read')).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle('toolCall')).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle('thinking')).toHaveAttribute('aria-expanded', 'true')
    await expect(log.getByTestId('html-answer')).toHaveAttribute('data-expanded', 'true')

    const body = await activate(page, 'Agent')
    // The node offers no expansion control of its own: the preferences are global (Settings).
    await expect(body.getByRole('button', { name: 'Panes' })).toHaveCount(0)
    // Toggling one pane changes neither the node nor the global default.
    await toggle('toolCall').click()
    await expect(toggle('toolCall')).toHaveAttribute('aria-expanded', 'false')
    await expect(log.getByText('listing')).toBeHidden()
    expect((await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.config).toEqual({
      provider: 'claude',
      model: 'opus',
      mode: 'default',
      thinking: null,
      prompt: 'Start'
    })
    expect((await appState(page)).settings.conversationExpansion).toEqual({ toolCall: true, diff: true, html: true, thinking: true, read: false })

    // Changing the global preferences changes every pane the user has not toggled.
    const updated = await updateSettings(page, { conversationExpansion: { toolCall: true, diff: true, html: false, thinking: true, read: true } })
    expect(updated.ok).toBe(true)
    await expect(toggle('read')).toHaveAttribute('aria-expanded', 'true')
    await expect(log.getByTestId('html-answer')).toHaveAttribute('data-expanded', 'false')
    await expect(log.locator('iframe')).toHaveCount(0)
    // The pane the user toggled keeps the user's choice.
    await expect(toggle('toolCall')).toHaveAttribute('aria-expanded', 'false')
  } finally {
    await session.app.close()
  }
})

test('the settings row under the composer switches model and thinking through Paseo and shows what Paseo reports', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const effort = [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High', isDefault: true }
    ]
    const claude = PROVIDERS[1]
    await setProviders(app, {
      providers: [
        PROVIDERS[0],
        { ...claude, models: [claude.models[0], { ...claude.models[1], thinkingOptions: effort, defaultThinkingOptionId: 'high' }] }
      ]
    })
    const nodeId = await seedAgent(session)
    const live = (runtime: Partial<AgentRuntime>): Promise<void> => pushRuntime(app, runtimeFor(session.projectId, nodeId, runtime))
    await showAgent(session, nodeId, [items.assistant('a1', 'Ready.')], { thinkingOptionId: 'high', cwd: session.projectRoot })
    const body = await activate(page, 'Agent')

    // No bar above the conversation: provider, model, thinking, and mode sit under the message box.
    const row = body.getByRole('group', { name: 'Agent settings' })
    const model = row.getByRole('combobox', { name: 'Model', exact: true })
    const thinking = row.getByRole('combobox', { name: 'Thinking', exact: true })
    await expect(row.getByText('Claude', { exact: true })).toHaveAttribute('title', session.projectRoot)
    await expect(model).toHaveValue('opus')
    await expect(model.locator('option')).toHaveText(['Sonnet', 'Opus'])
    await expect(thinking).toHaveValue('high')
    await expect(thinking.locator('option')).toHaveText(['Low', 'High'])
    await expect(row.getByRole('combobox', { name: 'Mode', exact: true })).toHaveValue('default')
    const conversationTop = (await conversation(page, 'Agent').boundingBox())!.y
    expect(conversationTop - (await body.boundingBox())!.y).toBeLessThan(4)
    expect((await row.boundingBox())!.y).toBeGreaterThan((await body.getByRole('textbox', { name: 'Message' }).boundingBox())!.y)

    // The switch goes to Paseo; until Paseo reports the new model, the row keeps the one it reported.
    await model.selectOption('sonnet')
    await expect.poll(() => agentCalls(app, 'agents.setModel')).toEqual([['fake-1', 'sonnet']])
    await expect(model).toBeEnabled()
    await expect(model).toHaveValue('opus')
    // Paseo reports the model it settled on; a model without thinking options shows no thinking selector.
    await live({ model: 'sonnet', thinkingOptionId: null })
    await expect(model).toHaveValue('sonnet')
    await expect(thinking).toHaveCount(0)
    // A model Paseo reports but does not list is shown as it is.
    await live({ model: 'claude-sonnet-4-5-20250929', thinkingOptionId: null })
    await expect(model).toHaveValue('claude-sonnet-4-5-20250929')
    await expect(model.locator('option')).toHaveText(['Sonnet', 'Opus', 'claude-sonnet-4-5-20250929'])

    await live({ model: 'opus', thinkingOptionId: 'high' })
    await thinking.selectOption('low')
    await expect.poll(() => agentCalls(app, 'agents.setThinking')).toEqual([['fake-1', 'low']])
    await expect(thinking).toBeEnabled()
    await expect(thinking).toHaveValue('high')
    await live({ model: 'opus', thinkingOptionId: 'low' })
    await expect(thinking).toHaveValue('low')

    // A refused switch says why and leaves what Paseo reported.
    await setReply(app, 'agents.setModel', { ok: false, error: { code: 'paseo-failed', message: 'Paseo could not change the model: unknown model' } })
    await model.selectOption('sonnet')
    await expect(page.getByRole('alert').filter({ hasText: 'Could not change the model to Sonnet' })).toContainText('unknown model')
    await expect(model).toHaveValue('opus')

    // Nothing can be switched while Paseo is unreachable.
    await live({ model: 'opus', thinkingOptionId: 'low', resourceState: 'stale' })
    await expect(model).toBeDisabled()
    await expect(thinking).toBeDisabled()
    expect(await agentCalls(app, 'agents.setModel')).toHaveLength(2)
  } finally {
    await app.close()
  }
})

test('the settings row shows the agent’s context, output tokens, and cost as Paseo reports them, with context rings and every field on hover', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const live = (runtime: Partial<AgentRuntime>): Promise<void> => pushRuntime(app, runtimeFor(session.projectId, nodeId, runtime))
    await showAgent(session, nodeId, [items.assistant('a1', 'Ready.')])
    const body = await activate(page, 'Agent')
    const usage = body.getByRole('group', { name: 'Agent settings' }).getByRole('group', { name: 'Usage' })
    const fill = (ring: 'window' | 'compact'): Locator => usage.locator(`.agent-usage__ring--${ring} .agent-usage__fill`)

    // Nothing reported yet: no values, and the window ring is an empty track.
    await expect(usage.locator('.agent-usage__values')).toHaveText('')
    await expect(fill('window')).toHaveCount(0)

    await live({
      usage: { inputTokens: 1_204, cachedInputTokens: 46_100, outputTokens: 3_517, totalCostUsd: 0.4213, contextWindowMaxTokens: 200_000, contextWindowUsedTokens: 150_000 }
    })
    await expect(usage).toHaveText(/^150k\/200k\s*4k out\s*\$0\.42/)
    await expect(usage).toHaveAttribute(
      'title',
      [
        'Context used: 150,000 tokens',
        'Context window: 200,000 tokens (75% used)',
        'Auto-compact threshold: unknown for this provider',
        'Input tokens: 1,204',
        'Cached input tokens: 46,100',
        'Output tokens: 3,517',
        'Cost: $0.4213'
      ].join('\n')
    )
    // Three quarters of the window warns; Claude's auto-compact threshold is not known, so there is no inner ring.
    await expect(fill('window')).toHaveClass(/agent-usage__fill--warning/)
    await expect(usage.locator('.agent-usage__ring--compact')).toHaveCount(0)

    // Codex compacts at 244,800 of the 258,400 tokens it reports: 95% of the way, 90% of the window.
    await live({ provider: 'codex', usage: { contextWindowMaxTokens: 258_400, contextWindowUsedTokens: 232_560 } })
    // Only what Paseo reported is shown.
    await expect(usage.locator('.agent-usage__values')).toHaveText('233k/258k')
    await expect(fill('compact')).toHaveClass(/agent-usage__fill--danger/)
    await expect(fill('window')).toHaveClass(/agent-usage__fill--warning/)
    await expect(usage).toHaveAttribute('title', /Auto-compact threshold: 244,800 tokens by default \(95% reached\)/)

    // While Paseo is unreachable the last known usage stays.
    await live({ provider: 'codex', usage: { contextWindowMaxTokens: 258_400, contextWindowUsedTokens: 232_560 }, resourceState: 'stale' })
    await expect(usage).toHaveText(/^233k\/258k/)
  } finally {
    await app.close()
  }
})

test('the message box grows upward with its text up to a share of the node, and its top edge resizes it', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [items.assistant('a1', 'Ready.')])
    const body = await activate(page, 'Agent')
    const input = body.getByRole('textbox', { name: 'Message' })
    const row = body.getByRole('group', { name: 'Agent settings' })
    const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => (await locator.boundingBox())!
    const empty = await box(input)
    const rowTop = (await box(row)).y

    await input.fill('one\ntwo\nthree\nfour')
    await expect.poll(async () => (await box(input)).height).toBeGreaterThan(empty.height + 10)
    // It grows upward: its bottom edge and the settings row under it stay where they were.
    const grown = await box(input)
    expect(Math.abs(grown.y + grown.height - (empty.y + empty.height))).toBeLessThan(2)
    expect(Math.abs((await box(row)).y - rowTop)).toBeLessThan(2)

    // Up to a large share of the node, then it scrolls.
    await input.fill(Array.from({ length: 200 }, (_, index) => `line ${index}`).join('\n'))
    const bodyHeight = (await box(body)).height
    await expect.poll(async () => (await box(input)).height).toBeGreaterThan(bodyHeight * 0.5)
    expect((await box(input)).height).toBeLessThanOrEqual(bodyHeight * 0.6 + 1)
    expect(await input.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
    await expect(conversation(page, 'Agent')).toBeVisible()

    // Dragging the top edge sets the height, also below what the text needs.
    const grip = body.getByRole('separator', { name: 'Resize the message box' })
    const capped = await box(input)
    const edge = await box(grip)
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
    await page.mouse.down()
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2 + 120, { steps: 4 })
    await page.mouse.up()
    const dragged = await box(input)
    expect(Math.abs(dragged.height - (capped.height - 120))).toBeLessThan(3)
    expect(Math.abs(dragged.y + dragged.height - (capped.y + capped.height))).toBeLessThan(2)

    // The keyboard moves the edge too.
    await grip.focus()
    await page.keyboard.press('ArrowDown')
    await expect.poll(async () => (await box(input)).height).toBeLessThan(dragged.height - 5)
    // The height the user chose survives the body unmounting, whatever the text needs.
    const chosen = (await box(input)).height
    await execute(page, { type: 'collapseNode', nodeId })
    await execute(page, { type: 'expandNode', nodeId })
    await activate(page, 'Agent')
    await expect.poll(async () => Math.round((await box(input)).height)).toBe(Math.round(chosen))
    await input.fill('short')
    expect(Math.abs((await box(input)).height - chosen)).toBeLessThan(2)
    // A double click fits the text again.
    await grip.dblclick()
    await expect.poll(async () => Math.round((await box(input)).height)).toBe(Math.round(empty.height))
  } finally {
    await app.close()
  }
})

test('a streaming update keeps earlier rich blocks mounted, older pages load on request, and scrolling is respected', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const filler = Array.from({ length: 40 }, (_, index) => items.notice(`n${index}`, `Filler notice ${index}`))
    const answer = '```spade-html Live\n<!doctype html><p>Live answer</p>\n```'
    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { activity: 'running', status: 'running' }))
    await setTimeline(
      app,
      nodeId,
      { epoch: 'e1', olderCursor: 'cursor-1', items: [...filler, items.assistant('a1', `${answer}\n\nStreaming`)] },
      { 'cursor-1': { epoch: 'e1', olderCursor: null, items: [items.user('old', 'The very first message')] } }
    )
    const log = conversation(page, 'Agent')
    const frame = log.locator('iframe.rich-html__frame')
    await expect(page.frameLocator('iframe.rich-html__frame').getByText('Live answer')).toBeVisible()
    const token = await frame.getAttribute('data-runtime-token')
    await frame.evaluate((element: HTMLIFrameElement) => {
      ;(element.contentWindow as unknown as { mark: number }).mark = 1
    })

    // Stuck to the bottom: the streamed text follows.
    await setTimeline(app, nodeId, {
      epoch: 'e1',
      olderCursor: 'cursor-1',
      items: [...filler, items.assistant('a1', `${answer}\n\nStreaming more text`)]
    })
    await expect(log.getByText('Streaming more text')).toBeVisible()
    await expect.poll(() => log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThan(4)
    // The agent is working: the conversation says so where the answer grows, and offers no way "back".
    await expect(log.getByTestId('agent-working')).toBeVisible()
    await expect(nodeBody(page, 'Agent').locator('.agent-conversation__latest')).toHaveCount(0)
    expect(await frame.getAttribute('data-runtime-token')).toBe(token)
    expect(await frame.evaluate((element: HTMLIFrameElement) => (element.contentWindow as unknown as { mark?: number }).mark)).toBe(1)

    // Scrolled up: new content never moves the view.
    await log.evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          element.addEventListener('scroll', () => resolve(), { once: true })
          element.scrollTop = 0
        })
    )
    await setTimeline(app, nodeId, {
      epoch: 'e1',
      olderCursor: 'cursor-1',
      items: [...filler, items.assistant('a1', `${answer}\n\nStreaming more text, done.`), items.notice('n-last', 'Turn finished')]
    })
    await expect(log.getByText('Turn finished')).toBeAttached()
    expect(await log.evaluate((element) => element.scrollTop)).toBe(0)

    await activate(page, 'Agent')
    // Away from the bottom, a button says there is something new and leads back to it; the view follows again.
    const latest = nodeBody(page, 'Agent').getByRole('button', { name: 'New messages' })
    await latest.click()
    await expect.poll(() => log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)).toBeLessThan(4)
    await expect(nodeBody(page, 'Agent').locator('.agent-conversation__latest')).toHaveCount(0)
    await log.getByRole('button', { name: 'Load older messages' }).click()
    await expect(log.getByRole('article', { name: 'Your message' })).toContainText('The very first message')
    await expect(log.getByRole('button', { name: 'Load older messages' })).toHaveCount(0)
    expect(await agentCalls(app, 'agents.getTimeline')).toContainEqual([nodeId, { before: 'cursor-1' }])

    // A new epoch replaces everything, including the older page.
    await setTimeline(app, nodeId, { epoch: 'e2', olderCursor: null, items: [items.assistant('b1', 'After a daemon restart')] })
    await expect(log.getByText('After a daemon restart')).toBeVisible()
    await expect(log.getByText('The very first message')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('a failed request for older messages leaves the scroll position alone', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const filler = Array.from({ length: 40 }, (_, index) => items.notice(`n${index}`, `Filler notice ${index}`))
    // No older page is scripted for cursor-1: the request fails.
    await setTimeline(app, nodeId, { epoch: 'e1', olderCursor: 'cursor-1', items: filler })
    await pushRuntime(app, runtimeFor(session.projectId, nodeId))
    const log = conversation(page, 'Agent')
    await expect(log.getByText('Filler notice 39')).toBeVisible()
    await activate(page, 'Agent')
    const scrollToTop = (): Promise<void> =>
      log.evaluate(
        (element) =>
          new Promise<void>((resolve) => {
            if (element.scrollTop === 0) return resolve()
            element.addEventListener('scroll', () => resolve(), { once: true })
            element.scrollTop = 0
          })
      )
    await scrollToTop()
    await log.getByRole('button', { name: 'Load older messages' }).click()
    await expect(nodeBody(page, 'Agent').getByTestId('agent-state')).toContainText('Could not load the conversation')
    await setTimeline(app, nodeId, { epoch: 'e1', olderCursor: 'cursor-1', items: [...filler, items.notice('late', 'Late notice')] })
    await expect(log.getByText('Late notice')).toBeAttached()
    expect(await log.evaluate((element) => element.scrollTop)).toBe(0)
  } finally {
    await app.close()
  }
})

test('collapsing or zooming out keeps the draft, shared context, annotations, history, and scroll position', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    await execute(page, { type: 'spawnChild', sourceNodeId: nodeId, origin: 'spawned', node: { entityType: 'note', config: { body: '' }, title: 'Spec' } })
    const filler = Array.from({ length: 30 }, (_, index) => items.notice(`n${index}`, `Filler notice ${index}`))
    const answer = '```spade-html Review\n<!doctype html><button onclick="window.spade.annotate({ text: \'Check this\' })">Note</button>\n```'
    await pushRuntime(app, runtimeFor(session.projectId, nodeId))
    await setTimeline(
      app,
      nodeId,
      { epoch: 'e1', olderCursor: 'cursor-1', items: [...filler, items.assistant('a0', answer), items.assistant('a1', 'Final answer text')] },
      { 'cursor-1': { epoch: 'e1', olderCursor: null, items: [items.user('old', 'The very first message')] } }
    )
    const log = conversation(page, 'Agent')
    const body = await activate(page, 'Agent')
    const input = body.getByRole('textbox', { name: 'Message' })
    await input.fill('Half-written thought')
    await body.getByRole('button', { name: 'Attach context' }).click()
    await page.getByRole('dialog', { name: 'Attach context' }).getByRole('checkbox', { name: /Spec/ }).check()
    await page.keyboard.press('Escape')
    await page.frameLocator('iframe.rich-html__frame').getByRole('button', { name: 'Note' }).click()
    await expect(log.getByRole('region', { name: 'Pending annotations' })).toContainText('Check this')
    await log.getByRole('button', { name: 'Load older messages' }).click()
    await expect(log.getByText('The very first message')).toBeAttached()
    await log.evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          element.addEventListener('scroll', () => resolve(), { once: true })
          element.scrollTop = 150
        })
    )
    // Under a fractional canvas zoom the browser snaps the offset to a device pixel, so it may not be exactly 150.
    const scrolledTo = await log.evaluate((element) => element.scrollTop)
    expect(scrolledTo).toBeCloseTo(150, 0)

    const remembered = async (): Promise<void> => {
      await expect(input).toHaveValue('Half-written thought')
      await expect(body.getByRole('list', { name: 'Shared with the agent' }).getByRole('listitem')).toHaveText([/child\s*Spec/])
      await expect(log.getByRole('region', { name: 'Pending annotations' })).toContainText('Check this')
      await expect(log.getByText('The very first message')).toBeAttached()
      await expect(log.getByRole('button', { name: 'Load older messages' })).toHaveCount(0)
      await expect.poll(() => log.evaluate((element) => element.scrollTop)).toBe(scrolledTo)
    }
    await execute(page, { type: 'collapseNode', nodeId })
    await expect(log).toHaveCount(0)
    await execute(page, { type: 'expandNode', nodeId })
    await remembered()

    const toolbar = viewControls(page)
    const zoom = async (direction: 'out' | 'in'): Promise<void> => {
      while (direction === 'out' ? (await renderedViewport(page)).zoom >= PREVIEW_ZOOM_THRESHOLD : (await renderedViewport(page)).zoom < PREVIEW_ZOOM_THRESHOLD) {
        await toolbar.getByRole('button', { name: direction === 'out' ? 'Zoom out' : 'Zoom in' }).click()
      }
    }
    const preview = canvasNode(page, 'Agent').getByTestId('agent-preview')
    await zoom('out')
    await expect(preview).toContainText('Final answer text')
    await zoom('in')
    await remembered()

    // The newest page now holds only tool calls. The preview keeps the last answer it knows, and crossing the
    // zoom threshold reads nothing again.
    await setTimeline(app, nodeId, {
      epoch: 'e1',
      olderCursor: 'cursor-3',
      items: [items.tool('r1', { toolKind: 'read', name: 'Read', summary: 'a.txt' }), items.tool('r2', { toolKind: 'read', name: 'Read', summary: 'b.txt' })]
    })
    await expect(log.locator('[data-tool-kind="read"]')).toHaveCount(2)
    const reads = (await agentCalls(app, 'agents.getTimeline')).length
    await zoom('out')
    await expect(preview).toContainText('Final answer text')
    await zoom('in')
    await expect(log.locator('[data-tool-kind="read"]')).toHaveCount(2)
    expect(await agentCalls(app, 'agents.getTimeline')).toHaveLength(reads)
  } finally {
    await app.close()
  }
})

test('without a reachable agent the conversation explains why and keeps what it has', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const body = nodeBody(page, 'Agent')
    await expect(body.getByTestId('agent-state')).toContainText('Waiting for the agent’s state from Paseo')
    await expect(body.getByRole('textbox', { name: 'Message' })).toBeDisabled()

    await showAgent(session, nodeId, [])
    await expect(body.getByText('No messages yet.')).toBeVisible()
    await expect(body.getByTestId('agent-state')).toHaveCount(0)

    await showAgent(session, nodeId, [items.assistant('a1', 'Cached answer')])
    await expect(body.getByText('Cached answer')).toBeVisible()
    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { resourceState: 'stale' }))
    await expect(body.getByTestId('agent-state')).toContainText('Paseo unreachable')
    await expect(body.getByText('Cached answer')).toBeVisible()
    await expect(body.getByRole('textbox', { name: 'Message' })).toBeDisabled()
    await expect(body.getByText('Paseo is unreachable.')).toBeVisible()
    await expect(canvasNode(page, 'Agent').getByTestId('agent-status')).toContainText('stale')

    await execute(page, { type: 'spawnChild', sourceNodeId: nodeId, origin: 'spawned', node: { entityType: 'note', config: { body: '' }, title: 'Kept child' } })
    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { resourceState: 'missing', activity: 'closed' }))
    await expect(body.getByTestId('agent-state')).toContainText('Paseo no longer has this agent')
    await expect(canvasNode(page, 'Agent').getByTestId('agent-status')).toContainText('missing')
    await expect(canvasNode(page, 'Kept child')).toBeVisible()
    expect((await readCanvas(page)).nodes.map((node) => node.title).sort()).toEqual(['Agent', 'Kept child'])
  } finally {
    await app.close()
  }
})

test('a running sub-agent keeps the task running: header, agents toggle, conversation, glow, and sidebar say so', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const subagent = (status: string) => ({
      id: 'sub-1',
      parentSubagentId: null,
      title: 'Explore',
      description: 'Explore the parser',
      status,
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
    const node = canvasNode(page, 'Agent')
    const project = page.getByTestId('project-item')
    const glow = page.getByTestId('node-working-glow')
    await showAgent(session, nodeId, [items.assistant('a1', 'Started a background explorer.')], {
      providerSubagents: [subagent('running')]
    })

    const status = node.getByTestId('agent-status')
    await expect(status).toContainText('sub-agents running')
    await expect(status.getByRole('button', { name: /Agents/ })).toContainText('1 running')
    await expect(nodeBody(page, 'Agent').getByTestId('agent-waiting')).toHaveText('1 sub-agent still running')
    await expect(glow).toBeVisible()
    await expect(project.getByRole('status')).toHaveAccessibleName('1 running agent')
    // The glow rings the node from outside its box, collapsed or not.
    const [ring, box] = await Promise.all([glow.boundingBox(), node.boundingBox()])
    expect(ring!.width).toBeGreaterThan(box!.width)
    await execute(page, { type: 'collapseNode', nodeId })
    await expect(glow).toBeVisible()
    await execute(page, { type: 'expandNode', nodeId })

    // The agent and its sub-agent run: two running agents, one task.
    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { activity: 'running', status: 'running', providerSubagents: [subagent('running')] }))
    await expect(status).toContainText('running')
    await expect(status).not.toContainText('sub-agents running')
    await expect(project.getByRole('status')).toHaveAccessibleName('2 running agents')
    await expect(glow).toBeVisible()

    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { providerSubagents: [subagent('completed')] }))
    await expect(status).toContainText('idle')
    await expect(glow).toHaveCount(0)
    await expect(nodeBody(page, 'Agent').getByTestId('agent-waiting')).toHaveCount(0)
    await expect(project.getByRole('status')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('permissions, prompts with shared context, interrupting, and provider sub-agents go through the bridge', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const spec = await execute(page, { type: 'spawnChild', sourceNodeId: nodeId, origin: 'spawned', node: { entityType: 'note', config: { body: 'Spec text' }, title: 'Spec' } })
    const elsewhere = await execute(page, { type: 'startTree', node: { entityType: 'note', config: { body: '' }, title: 'Elsewhere' } })
    if (!spec.ok || !elsewhere.ok) throw new Error('seeding failed')
    // The opened node is centered; answering with the agent's own node keeps it, and its pane, in view.
    await setReply(app, 'agents.openProviderSubagent', { ok: true, nodeId })
    await showAgent(
      session,
      nodeId,
      [items.tool('sa', { toolKind: 'subagent', name: 'Task', summary: 'Explore the parser', callId: 'sub-1' })],
      {
        activity: 'running',
        status: 'running',
        pendingPermissions: [{ id: 'perm-1', kind: 'tool', name: 'Bash', title: 'Run npm install', description: 'Installs packages', detail: 'npm install' }],
        providerSubagents: [
          { id: 'sub-1', parentSubagentId: null, title: 'Explore', description: 'Explore the parser', status: 'running', updatedAt: '2026-01-01T00:00:00.000Z' }
        ]
      }
    )
    const status = canvasNode(page, 'Agent').getByTestId('agent-status')
    await expect(status).toContainText('needs attention')
    // The wrapper marks the node as waiting for the user, collapsed or not.
    await expect(canvasNode(page, 'Agent')).toHaveClass(/spade-node--attention/)
    await execute(page, { type: 'collapseNode', nodeId })
    await expect(status).toContainText('1 request')
    await expect(canvasNode(page, 'Agent')).toHaveClass(/spade-node--attention/)
    await execute(page, { type: 'expandNode', nodeId })

    const body = await activate(page, 'Agent')
    // Waiting for attention never hides that the node is the active one.
    const borderOf = (locator: Locator): Promise<string> => locator.evaluate((element) => getComputedStyle(element).borderTopColor)
    const accent = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.borderTopColor = 'var(--accent)'
      document.body.append(probe)
      const color = getComputedStyle(probe).borderTopColor
      probe.remove()
      return color
    })
    await expect.poll(() => borderOf(canvasNode(page, 'Agent'))).toBe(accent)
    const request = body.getByRole('article', { name: 'Permission request: Run npm install' })
    await expect(request).toContainText('npm install')
    await request.getByRole('button', { name: 'Allow' }).click()
    await expect(request.getByRole('button', { name: 'Deny' })).toBeDisabled()
    expect(await agentCalls(app, 'agents.respondToPermission')).toEqual([[nodeId, 'perm-1', 'allow']])

    // Context: a connected child from the list, and a node picked on the canvas.
    await body.getByRole('button', { name: 'Attach context' }).click()
    const picker = page.getByRole('dialog', { name: 'Attach context' })
    await picker.getByRole('checkbox', { name: /Spec/ }).check()
    await picker.getByRole('button', { name: 'Pick a node…' }).click()
    await expect(page.getByTestId('picking-banner')).toBeVisible()
    await nodeHeader(page, 'Elsewhere').click()
    await expect(page.getByTestId('picking-banner')).toBeHidden()
    const shared = body.getByRole('list', { name: 'Shared with the agent' })
    await expect(shared.getByRole('listitem')).toHaveText([/child\s*Spec/, /picked\s*Elsewhere/])

    await activate(page, 'Agent')
    const input = body.getByRole('textbox', { name: 'Message' })
    await input.fill('Use these')
    await input.press('Shift+Enter')
    await input.pressSequentially('please')
    await input.press('Enter')
    await expect.poll(() => agentCalls(app, 'agents.prompt')).toEqual([
      [nodeId, { text: 'Use these\nplease', contextNodeIds: [spec.nodeId, elsewhere.nodeId] }]
    ])
    await expect(input).toHaveValue('')
    await expect(shared).toHaveCount(0)

    await setReply(app, 'agents.prompt', { ok: false, error: { code: 'paseo-failed', message: 'The agent is busy' } })
    await input.fill('Again')
    await body.getByRole('button', { name: 'Send' }).click()
    await expect(body.getByRole('alert')).toContainText('Could not send: The agent is busy')
    await expect(input).toHaveValue('Again')

    await body.getByRole('button', { name: 'Interrupt' }).click()
    await expect.poll(() => agentCalls(app, 'agents.interrupt')).toEqual([[nodeId]])
    await nodeMenu(page, 'Agent', 'Interrupt')
    await expect.poll(async () => (await agentCalls(app, 'agents.interrupt')).length).toBe(2)

    await activate(page, 'Agent')
    // Sub-agents are listed in the node's agents pane, not in its conversation.
    // The toggle says how many of the agents it lists run.
    await canvasNode(page, 'Agent').getByRole('button', { name: /^Agents\s*1\s*· 1 running$/ }).click()
    const entry = agentsPane(page, 'Agent').getByRole('region', { name: 'Provider sub-agents' }).getByRole('listitem', { name: 'Sub-agent Explore' })
    await expect(entry).toContainText('Explore the parser')
    await entry.getByRole('button', { name: 'Open as node' }).click()
    await expect.poll(() => agentCalls(app, 'agents.openProviderSubagent')).toEqual([[nodeId, 'sub-1']])
    // The sub-agent's tool call links to the same action.
    await activate(page, 'Agent')
    await body.locator('[data-tool-kind="subagent"]').getByRole('button', { name: 'Open as node' }).click()
    await expect.poll(async () => (await agentCalls(app, 'agents.openProviderSubagent')).length).toBe(2)

    await nodeMenu(page, 'Agent', 'Copy agent id')
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('fake-1')
  } finally {
    await app.close()
  }
})

test('a screenshot pasted or an image dropped into the message box is sent with the prompt and shown in the sent message', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [items.user('u0', 'Start')])
    const body = await activate(page, 'Agent')
    const input = body.getByRole('textbox', { name: 'Message' })
    const attached = body.getByRole('list', { name: 'Images for the agent' })

    // A screenshot on the system clipboard, pasted with Ctrl+V.
    const screenshot = png(48, 32)
    await app.evaluate(({ clipboard, nativeImage }, data) => clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(data, 'base64'))), screenshot.toString('base64'))
    await input.focus()
    await page.keyboard.press('Control+V')
    await expect(attached.getByRole('listitem')).toHaveCount(1)
    await expect(attached.getByRole('img', { name: 'image.png' })).toHaveJSProperty('naturalWidth', 48)
    await expect(input).toHaveValue('')

    // Dropped files: an image is attached; one too large and one of another type are refused, saying why.
    const drop = (files: Array<{ name: string; type: string; base64?: string; size?: number }>): Promise<void> =>
      body.locator('.agent-composer').evaluate((composer, files) => {
        const transfer = new DataTransfer()
        for (const file of files) {
          const bytes = file.base64 ? Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0)) : new Uint8Array(file.size ?? 0)
          transfer.items.add(new File([bytes], file.name, { type: file.type }))
        }
        for (const type of ['dragenter', 'dragover', 'drop']) {
          composer.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }))
        }
      }, files)
    await drop([
      { name: 'diagram.png', type: 'image/png', base64: png(20, 20).toString('base64') },
      { name: 'huge.png', type: 'image/png', size: 4 * 1024 * 1024 },
      { name: 'notes.txt', type: 'text/plain', size: 10 }
    ])
    await expect(attached.getByRole('listitem')).toHaveCount(2)
    await expect(body.getByRole('alert')).toHaveText(
      'Could not attach: huge.png is 4 MB; an image can be at most 3.75 MB. notes.txt is not a PNG, JPEG, GIF, or WebP image.'
    )
    await expect(attached.getByRole('img', { name: 'diagram.png' })).toBeVisible()

    // Each thumbnail can be removed before sending.
    await attached.getByRole('button', { name: 'Remove image 2: diagram.png' }).click()
    await expect(attached.getByRole('listitem')).toHaveCount(1)

    await setReply(app, 'agents.prompt', { ok: true, messageId: 'message-1' })
    await input.fill('What is wrong here?')
    await input.press('Enter')
    await expect.poll(async () => (await agentCalls(app, 'agents.prompt')).length).toBe(1)
    const [[sentTo, sent]] = (await agentCalls(app, 'agents.prompt')) as Array<[string, { text: string; images: Array<{ data: string; mimeType: string }> }]>
    expect(sentTo).toBe(nodeId)
    expect(sent.text).toBe('What is wrong here?')
    expect(sent.images).toHaveLength(1)
    expect(sent.images[0].mimeType).toBe('image/png')
    expect(Buffer.from(sent.images[0].data, 'base64').subarray(0, 8)).toEqual(screenshot.subarray(0, 8))
    await expect(attached).toHaveCount(0)
    await expect(input).toHaveValue('')

    // Paseo echoes only the text; the message the user sent shows the image again by its message id.
    await setTimeline(app, nodeId, {
      epoch: 'e1',
      items: [items.user('u0', 'Start'), items.user('u1', 'What is wrong here?', null, 'message-1')],
      olderCursor: null
    })
    const message = conversation(page, 'Agent').getByRole('article', { name: 'Your message' }).filter({ hasText: 'What is wrong here?' })
    const sentImage = message.getByRole('button', { name: 'Image you sent' })
    await expect(sentImage.locator('img')).toHaveJSProperty('naturalWidth', 48)
    // A right click opens it at full size. It has no file behind it, so it can only become an Image node.
    await sentImage.click({ button: 'right' })
    const viewer = page.getByRole('dialog', { name: 'Image you sent' })
    await expect(viewer).toContainText('48×32')
    await expect(viewer.getByRole('button', { name: 'Spawn as Image node…' })).toBeEnabled()
    await expect(viewer.getByRole('button', { name: 'Reveal in Explorer' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expect(sentImage).toBeFocused()
  } finally {
    await app.close()
  }
})

test('an owner lists its Paseo children: what waits on the user surfaces, and each can be answered, switched, expanded and collapsed back', async () => {
  test.setTimeout(60_000)
  const session = await launchScripted()
  const { page, app } = session
  try {
    await setProviders(app, { providers: PROVIDERS })
    const nodeId = await seedAgent(session, 'Lead')
    const permission = { id: 'perm-w', kind: 'tool', name: 'Edit', title: 'Edit src/parser.ts', description: null, detail: 'src/parser.ts' }
    const worker = childFor('worker', { title: 'Worker', activity: 'attention', status: 'running', mode: 'plan', pendingPermissions: [permission] })
    const helper = childFor('helper', { title: 'Helper', activity: 'error', status: 'error', lastError: 'Rate limited' })
    const reviewer = childFor('reviewer', { title: 'Reviewer', activity: 'running', status: 'running' })
    const lead = (children: ChildAgentInfo[]): Partial<AgentRuntime> => ({ mode: 'default', children })
    await showAgent(session, nodeId, [], lead([{ ...worker, children: [helper] }, reviewer]))

    // What waits on the user among collapsed children shows on the owner's header, collapsed or not. The
    // owner is idle, but a collapsed child still runs: its task is not done.
    const status = canvasNode(page, 'Lead').getByTestId('agent-status')
    await expect(status).toContainText('sub-agents running')
    await expect(status).toContainText('1 child request')
    await expect(status).toContainText('1 child error')
    await expect(canvasNode(page, 'Lead')).toHaveClass(/spade-node--attention/)
    await execute(page, { type: 'collapseNode', nodeId })
    await expect(status).toContainText('1 child request')
    await expect(canvasNode(page, 'Lead')).toHaveClass(/spade-node--attention/)
    await execute(page, { type: 'expandNode', nodeId })

    const body = await activate(page, 'Lead')
    // The node is its conversation: the agents pane is closed until asked for, and opening it beside the node
    // resizes neither the node nor its conversation.
    const pane = agentsPane(page, 'Lead')
    await expect(pane).toHaveCount(0)
    await expect(body.getByRole('region', { name: 'Child agents' })).toHaveCount(0)
    const nodeBox = (await canvasNode(page, 'Lead').boundingBox())!
    const bodyBox = (await body.boundingBox())!
    expect(bodyBox.width).toBeGreaterThan(nodeBox.width - 4)
    // The reviewer still runs, so the toggle also says so.
    const toggle = canvasNode(page, 'Lead').getByRole('button', { name: /^Agents\s*2(\s|$)/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).toHaveClass(/agents-toggle--running/)
    // Something waits on the user: the closed pane's toggle says so.
    await expect(toggle).toHaveClass(/agents-toggle--attention/)
    const sizeBefore = (await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.size
    await status.getByRole('button', { name: '1 child request' }).click()
    await expect(pane).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await canvasNode(page, 'Lead').boundingBox()).toEqual(nodeBox)
    expect((await body.boundingBox())!.width).toBe(bodyBox.width)
    const paneBox = (await pane.boundingBox())!
    expect(paneBox.x).toBeGreaterThanOrEqual(nodeBox.x + nodeBox.width)
    expect(Math.abs(paneBox.height - nodeBox.height)).toBeLessThan(4)
    expect((await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.size).toEqual(sizeBefore)

    const list = pane.getByRole('region', { name: 'Child agents' })
    const workerRow = list.getByRole('listitem', { name: 'Agent Worker' })
    await expect(workerRow).toContainText('needs attention')
    // A collapsed child's own children are listed under it.
    const helperRow = workerRow.getByRole('listitem', { name: 'Agent Helper' })
    await expect(helperRow).toContainText('error')
    await expect(helperRow).toContainText('Rate limited')
    await expect(helperRow.getByRole('button', { name: 'Expand' })).toHaveCount(0)

    // A permission is answered from the list, by agent.
    const request = workerRow.getByRole('article', { name: 'Permission request: Edit src/parser.ts' })
    await request.getByRole('button', { name: 'Allow' }).click()
    await expect.poll(() => agentCalls(app, 'agents.respondToAgentPermission')).toEqual([['worker', 'perm-w', 'allow']])

    // Modes are the provider's, by label.
    const workerMode = workerRow.getByRole('combobox', { name: 'Mode of Worker' })
    await expect(workerMode).toHaveValue('plan')
    await expect(workerMode.locator('option')).toHaveText(['Default', 'Plan'])
    await workerMode.selectOption('default')
    await expect.poll(() => agentCalls(app, 'agents.setMode')).toEqual([['worker', 'default']])
    // The owner's own mode is in its settings row.
    const ownMode = body.getByRole('group', { name: 'Agent settings' }).getByRole('combobox', { name: 'Mode', exact: true })
    await expect(ownMode).toHaveValue('default')
    await ownMode.selectOption('plan')
    await expect.poll(() => agentCalls(app, 'agents.setMode')).toEqual([['worker', 'default'], ['fake-1', 'plan']])

    // Expanding asks for the child's node; once expanded the row leads to it.
    const expanded = await execute(page, {
      type: 'spawnChild',
      sourceNodeId: nodeId,
      origin: 'delegated',
      node: {
        entityType: 'agent',
        config: { provider: 'claude', model: 'opus', mode: 'default', prompt: null },
        title: 'Reviewer',
        resourceRef: { provider: 'paseo', kind: 'agent', id: 'reviewer' }
      }
    })
    if (!expanded.ok || !expanded.nodeId) throw new Error(JSON.stringify(expanded))
    await setReply(app, 'agents.expandChild', { ok: true, nodeId: expanded.nodeId })
    const reviewerRow = list.getByRole('listitem', { name: 'Agent Reviewer' })
    await reviewerRow.getByRole('button', { name: 'Expand' }).click()
    await expect.poll(() => agentCalls(app, 'agents.expandChild')).toEqual([[nodeId, 'reviewer']])
    await pushRuntime(app, runtimeFor(session.projectId, expanded.nodeId, { agentId: 'reviewer', parentAgentId: 'fake-1', title: 'Reviewer', mode: 'default' }))
    await showAgent(session, nodeId, [], lead([{ ...worker, children: [helper] }, { ...reviewer, nodeId: expanded.nodeId }]))
    await expect(reviewerRow).toContainText('expanded')
    // The expanded child sits below its owner, so the owner's pane leaves the view once the child is centered.
    const goToOwner = async (): Promise<void> => {
      await page.getByRole('combobox', { name: 'Search nodes' }).fill('Lead')
      await page.keyboard.press('Enter')
      await expectCenteredInView(page, canvasNode(page, 'Lead'))
    }
    await goToOwner()
    await reviewerRow.getByRole('button', { name: 'Go to node' }).click()
    await expectCenteredInView(page, canvasNode(page, 'Reviewer'))

    // Closing the pane leaves the owner exactly as it was.
    await goToOwner()
    await pane.getByRole('button', { name: 'Close the agents pane' }).click()
    await expect(pane).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect((await readCanvas(page)).nodes.find((node) => node.id === nodeId)!.size).toEqual(sizeBefore)

    // One click on its ✕ removes its node, asking nothing; its owner lists it again.
    await canvasNode(page, 'Reviewer').getByRole('button', { name: "Close into Lead's list" }).click()
    await expect.poll(async () => (await readCanvas(page)).nodes.map((node) => node.title)).toEqual(['Lead'])
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(await agentCalls(app, 'agents.close')).toEqual([])
    await showAgent(session, nodeId, [], lead([{ ...worker, children: [helper] }, reviewer]))
    await fitAll(page)
    await toggle.click()
    await expect(reviewerRow.getByRole('button', { name: 'Expand' })).toBeVisible()

    // A collapsed child that finishes a run waits on the user until it is seen.
    await showAgent(session, nodeId, [], lead([{ ...worker, children: [helper] }, { ...reviewer, activity: 'idle', status: 'idle' }]))
    await expect(status).toContainText('1 child finished')
    await expect(reviewerRow).toContainText('finished')
    await reviewerRow.getByRole('button', { name: 'Mark seen' }).click()
    await expect(status).not.toContainText('finished')
    await expect(reviewerRow.getByRole('button', { name: 'Mark seen' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('an agent started from an agent node is placed next to it without an edge; a note keeps its tree target', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    await setProviders(app, { providers: PROVIDERS })
    const leadId = await seedAgent(session, 'Lead')
    await recordCanvasCommands(app)
    await nodeMenu(page, 'Lead', 'Spawn connected…')
    const dialog = page.getByRole('dialog', { name: 'Spawn from Lead' })
    await dialog.getByRole('radio', { name: 'Note' }).check()
    await expect(dialog.getByRole('radio', { name: 'Child of Lead' })).toBeChecked()

    // An agent has no form: Create makes a draft, set up in its node.
    await dialog.getByRole('radio', { name: 'Agent' }).check()
    await expect(dialog.getByRole('radio', { name: 'Next to Lead, not connected' })).toBeChecked()
    await expect(dialog).toContainText('Creates a draft agent you set up in its node.')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toBeHidden()
    const [command] = await recordedCanvasCommands(app)
    expect(command).toMatchObject({ type: 'startTree', node: { entityType: 'agent', config: { provider: 'claude', prompt: null } } })
    const canvas = await readCanvas(page)
    const lead = canvas.nodes.find((node) => node.id === leadId)!
    const position = command.type === 'startTree' ? command.node.position : undefined
    expect(position?.x).toBeGreaterThan(lead.position.x + 640)
    expect(position?.y).toBe(lead.position.y)
    expect(canvas.nodes.find((node) => node.id !== leadId)).toMatchObject({ title: 'Agent', resourceRef: null })
    expect(canvas.edges).toEqual([])
  } finally {
    await app.close()
  }
})

test('closing an agent without an owner archives it through the agent service, asking first while it runs', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session, 'Solo')
    await showAgent(session, nodeId, [], { activity: 'running', status: 'running' })
    const header = nodeHeader(page, 'Solo')
    // The header holds only the view buttons, the close button, and the menu.
    await expect(header.getByRole('button', { name: 'Close agent' })).toBeVisible()
    expect(await header.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))).toEqual([
      'Focus',
      'Fit',
      'Full height',
      'Close agent',
      'Node actions'
    ])

    const close = header.getByRole('button', { name: 'Close agent' })
    await close.click()
    const confirm = page.getByRole('alertdialog', { name: 'Close Solo?' })
    await expect(confirm).toContainText('still running')
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    expect(await agentCalls(app, 'agents.close')).toEqual([])
    await close.click()
    await confirm.getByRole('button', { name: 'Close agent' }).click()
    await expect.poll(() => agentCalls(app, 'agents.close')).toEqual([[nodeId]])

    // An idle agent closes from its menu without a question; a failure is shown.
    await showAgent(session, nodeId, [], { activity: 'idle', status: 'idle' })
    await setReply(app, 'agents.close', { ok: false, error: { code: 'paseo-unavailable', message: 'Paseo is unreachable.' } })
    await nodeMenu(page, 'Solo', 'Close agent')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect.poll(() => agentCalls(app, 'agents.close')).toEqual([[nodeId], [nodeId]])
    await expect(page.getByRole('region', { name: 'Notices' })).toContainText('Could not close the agent: Paseo is unreachable.')
  } finally {
    await session.app.close()
  }
})

test('an agent message with a path, an image, and a URL offers every action', async () => {
  const session = await launchScripted(async (root) => {
    await writeFile(join(root, 'shot.png'), png(64, 48))
    await mkdir(join(root, 'docs'))
    await writeFile(join(root, 'docs', 'notes.txt'), 'notes')
  })
  const { page, app, projectRoot } = session
  try {
    const nodeId = await seedAgent(session)
    const otherRoot = await execute(page, { type: 'startTree', node: { entityType: 'note', config: { body: '' }, title: 'Other root' } })
    if (!otherRoot.ok) throw new Error('seeding failed')
    await execute(page, { type: 'spawnChild', sourceNodeId: otherRoot.nodeId!, origin: 'spawned', node: { entityType: 'note', config: { body: '' }, title: 'Other leaf' } })
    await showAgent(session, nodeId, [
      items.assistant(
        'a1',
        'Read `docs/notes.txt` and the `docs/` folder. Screenshot: ![shot](shot.png) from `./shot.png`\n\n' +
          'Also `/nope/gone.txt` is gone, Deno/Node.js is prose, and see https://example.com/page.'
      )
    ])
    const log = conversation(page, 'Agent')
    const chip = (text: string): Locator => log.locator('button.rich-artifact').filter({ hasText: new RegExp(`^${escape(text)}$`) })

    // Lazy existence checks: a missing absolute path is disabled, a missing relative one is plain text.
    await expect(chip('/nope/gone.txt')).toHaveAttribute('aria-disabled', 'true')
    await expect(chip('Deno/Node.js')).toHaveAttribute('data-quiet', 'true')
    await expect(chip('docs/notes.txt')).toHaveAttribute('data-path-state', 'file')
    // The inline thumbnail is served by the main process.
    const thumbnail = log.locator('.rich-image img')
    await expect(thumbnail).toHaveAttribute('src', /^spade-image:/)
    await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(64)

    await activate(page, 'Agent')
    await chip('docs/notes.txt').click()
    let popover = page.getByRole('dialog', { name: 'Path actions' })
    await expect(popover.getByRole('button')).toHaveText(['Reveal in Explorer', 'Copy path'])
    await popover.getByRole('button', { name: 'Reveal in Explorer' }).click()
    await expect(popover).toBeHidden()

    await chip('docs/').click()
    popover = page.getByRole('dialog', { name: 'Path actions' })
    await expect(popover.getByRole('button')).toHaveText(['Open in Explorer', 'Copy path'])
    await popover.getByRole('button', { name: 'Open in Explorer' }).click()
    await expect(popover).toBeHidden()
    // A file is only ever revealed; only the folder is opened.
    await expect.poll(() => shellCalls(app)).toEqual([
      { method: 'showItemInFolder', target: join(projectRoot, 'docs', 'notes.txt') },
      { method: 'openPath', target: expect.stringMatching(new RegExp(`^${escape(join(projectRoot, 'docs'))}[\\\\/]?$`)) }
    ])

    // Missing paths offer nothing; the user can still click them.
    await chip('/nope/gone.txt').click({ force: true })
    await chip('Deno/Node.js').click({ force: true })
    await expect(page.getByRole('dialog', { name: 'Path actions' })).toHaveCount(0)
    // Escape closes a popover without leaving the conversation.
    await chip('docs/').click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Path actions' })).toBeHidden()
    await expect(nodeBody(page, 'Agent')).toHaveAttribute('data-active', 'true')
    await expect(chip('docs/')).toBeFocused()

    // A right click on a thumbnail opens its actions (not the node's menu); Enlarge shows it at full size.
    const image = log.getByRole('button', { name: 'Image: shot' })
    await image.click({ button: 'right' })
    await expect(page.getByRole('menu', { name: 'Actions for Agent' })).toHaveCount(0)
    popover = page.getByRole('dialog', { name: 'Image actions' })
    await expect(popover.getByRole('button')).toHaveText(['Enlarge', 'Spawn as Image node…', 'Reveal in Explorer', 'Copy path'])
    await popover.getByRole('button', { name: 'Enlarge' }).click()
    const lightbox = page.getByRole('dialog', { name: 'shot.png' })
    await expect(lightbox.getByRole('img')).toHaveAttribute('src', /^spade-image:/)
    await expect(lightbox).toContainText('64×48')
    // A click inside the lightbox stays there: it never activates the node behind it. Escape belongs to the
    // open dialog, so the node is deactivated the other way the canvas offers: a click on the empty pane.
    await page.evaluate(() =>
      document.querySelector('.react-flow__pane')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    )
    await expect(nodeBody(page, 'Agent')).toHaveAttribute('data-active', 'false')
    await lightbox.getByRole('img').click()
    await expect(lightbox).toBeVisible()
    await expect(nodeBody(page, 'Agent')).toHaveAttribute('data-active', 'false')
    await lightbox.getByRole('button', { name: 'Reveal in Explorer' }).click()
    await expect.poll(async () => (await shellCalls(app)).at(-1)).toEqual({ method: 'showItemInFolder', target: join(projectRoot, 'shot.png') })
    await lightbox.getByRole('button', { name: 'Close' }).click()
    await expect(lightbox).toBeHidden()

    // The image's path written as text offers the same on a right click.
    await activate(page, 'Agent')
    await chip('./shot.png').click({ button: 'right' })
    popover = page.getByRole('dialog', { name: 'Image actions' })
    await expect(popover.getByRole('button')).toHaveText(['Enlarge', 'Spawn as Image node…', 'Reveal in Explorer', 'Copy path'])
    await popover.getByRole('button', { name: 'Enlarge' }).click()
    await expect(popover).toBeHidden()
    await expect(lightbox.getByRole('img')).toHaveAttribute('src', /^spade-image:/)
    await page.keyboard.press('Escape')
    await expect(lightbox).toBeHidden()
    await expect(chip('./shot.png')).toBeFocused()

    // Spawn as Image node: attached to a chosen tree's root, then as a new tree.
    await image.click({ button: 'right' })
    await page.getByRole('dialog', { name: 'Image actions' }).getByRole('button', { name: 'Enlarge' }).click()
    await lightbox.getByRole('button', { name: 'Spawn as Image node…' }).click()
    await expect(lightbox).toBeHidden()
    let spawn = page.getByRole('dialog', { name: 'Spawn image from Agent' })
    await spawn.getByRole('radio', { name: 'Pick a tree or node' }).check()
    await spawn.getByRole('treeitem', { name: 'Other leaf', exact: true }).click()
    await spawn.getByRole('radio', { name: 'Attach to its tree\'s root' }).check()
    await spawn.getByRole('button', { name: 'Create' }).click()
    await expect(spawn).toBeHidden()

    // Spawning centers the new node; bring the conversation back at a zoom that shows its full body.
    await fitAll(page)
    await nodeMenu(page, 'Agent', 'Fit')
    await activate(page, 'Agent')
    await chip('./shot.png').click({ button: 'right' })
    await page.getByRole('dialog', { name: 'Image actions' }).getByRole('button', { name: 'Spawn as Image node…' }).click()
    spawn = page.getByRole('dialog', { name: 'Spawn image from Agent' })
    await spawn.getByRole('radio', { name: 'Start a new tree' }).check()
    await spawn.getByRole('button', { name: 'Create' }).click()
    await expect(spawn).toBeHidden()

    // A plain click on the thumbnail, then on the path, spawns a child of the conversation at once: no menu, no
    // target to choose.
    for (const target of [image, chip('./shot.png')]) {
      await fitAll(page)
      await nodeMenu(page, 'Agent', 'Fit')
      await activate(page, 'Agent')
      await target.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await expect.poll(async () => (await readCanvas(page)).nodes.filter((node) => node.entityType === 'image').length).toBe(4)

    let canvas = await readCanvas(page)
    const images = canvas.nodes.filter((node) => node.entityType === 'image')
    for (const node of images) expect(node.config).toEqual({ source: { kind: 'path', path: join(projectRoot, 'shot.png') } })
    const tree = indexTree(canvas)
    const [attached, rooted, ...clicked] = images
    expect(tree.parentOf(attached.id)).toBe(otherRoot.nodeId)
    expect(tree.parentEdgeOf(attached.id)).toMatchObject({ origin: 'artifact', sourceArtifact: { kind: 'image', value: 'shot.png' } })
    expect(tree.parentOf(rooted.id)).toBeNull()
    for (const node of clicked) {
      expect(tree.parentOf(node.id)).toBe(nodeId)
      expect(tree.parentEdgeOf(node.id)).toMatchObject({ origin: 'artifact', sourceArtifact: { kind: 'image' } })
    }

    // The link: browser, copy, and a Web page node (child of the conversation by default).
    await fitAll(page)
    await nodeMenu(page, 'Agent', 'Fit')
    await activate(page, 'Agent')
    const link = log.locator('button[data-artifact-kind="url"]', { hasText: 'https://example.com/page' })
    await link.click()
    popover = page.getByRole('dialog', { name: 'Link actions' })
    await expect(popover.getByRole('button')).toHaveText(['Spawn as Web page node…', 'Open in browser', 'Copy link'])
    await popover.getByRole('button', { name: 'Open in browser' }).click()
    await expect.poll(async () => (await shellCalls(app)).at(-1)).toEqual({ method: 'openExternal', target: 'https://example.com/page' })
    await link.click()
    await page.getByRole('dialog', { name: 'Link actions' }).getByRole('button', { name: 'Copy link' }).click()
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('https://example.com/page')
    await link.click()
    await page.getByRole('dialog', { name: 'Link actions' }).getByRole('button', { name: 'Spawn as Web page node…' }).click()
    spawn = page.getByRole('dialog', { name: 'Spawn web page from Agent' })
    await spawn.getByRole('button', { name: 'Create' }).click()
    await expect(spawn).toBeHidden()

    canvas = await readCanvas(page)
    const pageNode = canvas.nodes.find((node) => node.entityType === 'webpage')!
    expect(pageNode.config).toEqual({ url: 'https://example.com/page' })
    expect(indexTree(canvas).parentEdgeOf(pageNode.id)).toMatchObject({
      fromNodeId: nodeId,
      origin: 'artifact',
      sourceArtifact: { kind: 'url', value: 'https://example.com/page' }
    })
  } finally {
    await app.close()
  }
})

test('the images of a message or a tool call are tiles that open in a viewer stepping through them; a remote image is its link', async () => {
  const session = await launchScripted()
  const { page } = session
  try {
    const nodeId = await seedAgent(session)
    const picture = (width: number, height: number): { source: string; mimeType: string } => ({
      source: `data:image/png;base64,${png(width, height).toString('base64')}`,
      mimeType: 'image/png'
    })
    await showAgent(session, nodeId, [
      { ...items.tool('o1', { toolKind: 'other', name: 'Screenshot', summary: 'Screenshot' }), images: [picture(640, 360), picture(200, 1600)] } as ConversationItem,
      items.assistant('a1', 'The logo: ![logo](https://example.com/logo.png)')
    ])
    const log = conversation(page, 'Agent')
    const pane = log.getByTestId('conversation-pane')
    // The call says it returned images even when collapsed.
    await expect(pane.locator('.agent-facts__values')).toHaveText('2 images')
    const tiles = pane.getByRole('group', { name: '2 images' }).getByRole('button')
    await expect(tiles).toHaveCount(2)
    await expect(tiles.nth(1).locator('img')).toHaveJSProperty('naturalHeight', 1600)
    // One row of thumbnails: a full-page screenshot is cropped to the row's height, not shown as a sliver.
    const [wide, tall] = [(await tiles.nth(0).boundingBox())!, (await tiles.nth(1).boundingBox())!]
    expect(Math.abs(wide.height - tall.height)).toBeLessThan(2)
    expect(tall.width / tall.height).toBeGreaterThan(0.5)

    await activate(page, 'Agent')
    await tiles.nth(0).click({ button: 'right' })
    const viewer = page.getByRole('dialog', { name: 'Image from the agent (1 of 2)' })
    await expect(viewer).toContainText('640×360')
    await expect(viewer.getByTestId('image-position')).toHaveText('1 / 2')
    await viewer.getByRole('button', { name: 'Next image' }).click()
    const second = page.getByRole('dialog', { name: 'Image from the agent (2 of 2)' })
    await expect(second).toContainText('200×1600')
    await expect(second.getByTestId('image-position')).toHaveText('2 / 2')
    // The arrow keys step too, and wrap around.
    await second.getByRole('group', { name: 'Image view' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(viewer.getByTestId('image-position')).toHaveText('1 / 2')
    await page.keyboard.press('Escape')
    await expect(viewer).toBeHidden()
    await expect(tiles.nth(0)).toBeFocused()

    // A remote image is never loaded: it is offered as the link it is.
    await expect(log.locator('img[src^="http"]')).toHaveCount(0)
    await log.getByRole('button', { name: 'Remote image: logo' }).click()
    await expect(page.getByRole('dialog', { name: 'Link actions' })).toContainText('https://example.com/logo.png')
  } finally {
    await session.app.close()
  }
})

test('path chips follow the file system and leave network paths alone until the user asks', async () => {
  const session = await launchScripted()
  const { page, app, projectId } = session
  const unc = '\\\\fileserver\\share\\spec.md'
  try {
    await scriptFiles(app, {
      paths: {
        'src/App.t': { kind: 'missing' },
        'src/App.tsx': { kind: 'file' },
        'out/report.txt': { kind: 'missing' },
        'notes/todo.md': { kind: 'missing' },
        'flaky/a.txt': 'reject'
      }
    })
    const nodeId = await seedAgent(session)
    const report = (status: 'running' | 'completed'): ConversationItem =>
      items.tool('w1', { toolKind: 'edit', name: 'Write', summary: 'out/report.txt', path: 'out/report.txt', status })
    const conversationWith = (streamed: string, status: 'running' | 'completed'): ConversationItem[] => [
      items.assistant('a1', `Shared spec: \`${unc}\`. Notes: \`notes/todo.md\`. Flaky: \`flaky/a.txt\`. See [the plan](docs/plan.md).`),
      report(status),
      items.assistant('a2', streamed)
    ]
    await showAgent(session, nodeId, conversationWith('Open `src/App.t', 'running'))
    const log = conversation(page, 'Agent')
    const chip = (text: string): Locator => log.locator('button.rich-artifact').filter({ hasText: new RegExp(`^${escape(text)}$`) })
    const reportChip = log.locator('[data-tool-kind="edit"] .agent-pane__path button')

    // Visible chips are checked lazily; a network path outside the project is never touched on its own.
    await expect(chip('src/App.t')).toHaveAttribute('data-path-state', 'missing')
    await expect(reportChip).toHaveAttribute('data-path-state', 'missing')
    await expect(chip(unc)).toHaveAttribute('data-path-state', 'unchecked')
    await expect(chip(unc)).not.toHaveAttribute('aria-disabled', 'true')
    // Markdown links to paths are checked too.
    await expect(log.getByRole('button', { name: 'the plan' })).toHaveAttribute('data-path-state', 'missing')
    // A failed check is not a missing file.
    await expect(chip('flaky/a.txt')).toHaveAttribute('data-path-state', 'unknown')
    await expect(chip('flaky/a.txt')).not.toHaveAttribute('aria-disabled', 'true')

    // The streamed message completes the path: the same chip now shows the existing file.
    await setTimeline(app, nodeId, { epoch: 'e1', olderCursor: null, items: conversationWith('Open `src/App.tsx`', 'running') })
    await expect(chip('src/App.tsx')).toHaveAttribute('data-path-state', 'file')
    await expect(chip('src/App.tsx')).not.toHaveAttribute('aria-disabled', 'true')

    // The edit tool created its file: the next timeline change checks the missing path again.
    await scriptFiles(app, { paths: { 'out/report.txt': { kind: 'file' } } })
    await setTimeline(app, nodeId, { epoch: 'e1', olderCursor: null, items: conversationWith('Open `src/App.tsx`', 'completed') })
    await expect(reportChip).toHaveAttribute('data-path-state', 'file')

    // Clicking a path known to be missing checks it again.
    await scriptFiles(app, { paths: { 'notes/todo.md': { kind: 'file' }, 'flaky/a.txt': { kind: 'file' } } })
    await activate(page, 'Agent')
    await chip('notes/todo.md').click({ force: true })
    let popover = page.getByRole('dialog', { name: 'Path actions' })
    await expect(popover.getByRole('button')).toHaveText(['Reveal in Explorer', 'Copy path'])
    await page.keyboard.press('Escape')
    await chip('flaky/a.txt').click()
    await expect(popover.getByRole('button')).toHaveText(['Reveal in Explorer', 'Copy path'])
    await page.keyboard.press('Escape')

    // The network path: not checked until the user asks, from its own popover.
    await chip(unc).click()
    popover = page.getByRole('dialog', { name: 'Path actions' })
    await expect(popover).toContainText('Network path — not checked')
    await expect(popover.getByRole('button')).toHaveText(['Check this path', 'Reveal in Explorer', 'Copy path'])
    expect((await agentCalls(app, 'files.inspectPath')).filter(([, path]) => path === unc)).toEqual([])
    await scriptFiles(app, { paths: { [unc]: { kind: 'file' } } })
    await popover.getByRole('button', { name: 'Check this path' }).click()
    await expect(popover.getByRole('button')).toHaveText(['Reveal in Explorer', 'Copy path'])
    await expect(chip(unc)).toHaveAttribute('data-path-state', 'file')
    expect((await agentCalls(app, 'files.inspectPath')).filter(([, path]) => path === unc)).toEqual([[projectId, unc, { explicit: true }]])
    // Passive checks never claim to be explicit.
    for (const [, path, options] of await agentCalls(app, 'files.inspectPath')) {
      if (path !== unc) expect(options ?? {}).not.toHaveProperty('explicit', true)
    }
  } finally {
    await app.close()
  }
})

test('a network image in an answer loads only when the user asks', async () => {
  const session = await launchScripted()
  const { page, app, projectId } = session
  const pixel = `data:image/png;base64,${png(4, 4).toString('base64')}`
  const ready = { ok: true as const, image: { url: pixel, width: 4, height: 4, revision: '1' } }
  try {
    // A UNC path is recognised in the renderer; a mapped path only by the main process's answer.
    await scriptFiles(app, {
      images: { '//fileserver/share/diagram.png': { reply: ready }, 'mapped/diagram.png': { reply: ready, explicitOnly: true } }
    })
    const nodeId = await seedAgent(session)
    await showAgent(session, nodeId, [items.assistant('a1', 'UNC: ![unc diagram](//fileserver/share/diagram.png)\n\nMapped: ![mapped diagram](mapped/diagram.png)')])
    const log = conversation(page, 'Agent')
    const placeholders = log.locator('.rich-image--network')
    await expect(placeholders).toHaveCount(2)
    await expect(placeholders.first()).toContainText('Network image')
    expect((await agentCalls(app, 'files.describeImage')).filter(([, source]) => (source as { path: string }).path.startsWith('//'))).toEqual([])

    await activate(page, 'Agent')
    await placeholders.first().getByRole('button', { name: 'Load' }).click()
    await expect(log.getByRole('button', { name: 'Image: unc diagram' }).locator('img')).toHaveAttribute('src', pixel)
    await expect(placeholders).toHaveCount(1)
    await placeholders.getByRole('button', { name: 'Load' }).click()
    await expect(log.getByRole('button', { name: 'Image: mapped diagram' }).locator('img')).toHaveAttribute('src', pixel)
    const calls = await agentCalls(app, 'files.describeImage')
    expect(calls.filter(([, source]) => (source as { path: string }).path === '//fileserver/share/diagram.png')).toEqual([
      [projectId, { kind: 'path', path: '//fileserver/share/diagram.png' }, { explicit: true }]
    ])
    expect(calls.filter(([, source]) => (source as { path: string }).path === 'mapped/diagram.png').map(([, , options]) => options ?? null)).toEqual([
      null,
      { explicit: true }
    ])
  } finally {
    await app.close()
  }
})

test('a live HTML answer submits its message, data, and annotations as the next prompt; diagrams render', async () => {
  const session = await launchScripted()
  const { page, app } = session
  try {
    const nodeId = await seedAgent(session)
    const html = [
      '```spade-html Plan review',
      '<!doctype html>',
      '<button id="note" onclick="window.spade.annotate({ target: \'step-1\', text: \'Too vague\' })">Note</button>',
      '<button id="approve" onclick="window.spade.submit({ message: \'Approved\', data: { step: 2 } }).then(() => document.body.dataset.result = \'ok\', (error) => document.body.dataset.result = \'error: \' + error.message)">Approve</button>',
      '<input aria-label="Draft" onkeydown="if (event.key === \'Escape\' && this.value) { event.preventDefault(); this.value = \'\' }">',
      '```'
    ].join('\n')
    await showAgent(session, nodeId, [items.assistant('a1', `${html}\n\n\`\`\`mermaid\ngraph TD\nA-->B\n\`\`\``)])
    const log = conversation(page, 'Agent')
    await expect(log.locator('.rich-mermaid__canvas svg')).toBeVisible()

    await activate(page, 'Agent')
    const answer = page.frameLocator('iframe.rich-html__frame')
    await answer.getByRole('button', { name: 'Note' }).click()
    const pending = log.getByRole('region', { name: 'Pending annotations' })
    await expect(pending).toContainText('[step-1] Too vague')

    await answer.getByRole('button', { name: 'Approve' }).click()
    await expect(answer.locator('body')).toHaveAttribute('data-result', 'ok')
    expect(await agentCalls(app, 'agents.prompt')).toEqual([
      [
        nodeId,
        {
          text: ['[Submitted from the HTML answer “Plan review”]', 'Approved', 'Data: {"step":2}', 'Annotations:', '- [step-1] Too vague'].join('\n')
        }
      ]
    ])
    await expect(pending).toHaveCount(0)

    // A rejected prompt rejects the script's promise with the reason.
    await setReply(app, 'agents.prompt', { ok: false, error: { code: 'paseo-failed', message: 'The agent is busy' } })
    await answer.getByRole('button', { name: 'Approve' }).click()
    await expect(answer.locator('body')).toHaveAttribute('data-result', 'error: The agent is busy')

    await pushRuntime(app, runtimeFor(session.projectId, nodeId, { resourceState: 'missing' }))
    await expect(log.getByText('Submitting is unavailable: Paseo no longer has this agent.')).toBeVisible()
    await answer.getByRole('button', { name: 'Approve' }).click()
    await expect(answer.locator('body')).toHaveAttribute('data-result', 'error: Paseo no longer has this agent.')
    expect(await agentCalls(app, 'agents.prompt')).toHaveLength(2)

    // Escape inside the answer leaves the conversation (plan §6), unless the answer handled the key itself.
    await activate(page, 'Agent')
    const draft = answer.getByRole('textbox', { name: 'Draft' })
    await draft.fill('x')
    await draft.press('Escape')
    await expect(draft).toHaveValue('')
    await expect(nodeBody(page, 'Agent')).toHaveAttribute('data-active', 'true')
    await draft.press('Escape')
    await expect(nodeBody(page, 'Agent')).toHaveAttribute('data-active', 'false')
    await expect(nodeHeader(page, 'Agent')).toBeFocused()
  } finally {
    await app.close()
  }
})

test('an agent expanded from the agents pane lands clear of every open drawer and is focused whole', async () => {
  test.setTimeout(60_000)
  const session = await launchScripted()
  const { page, app } = session
  try {
    await setProviders(app, { providers: PROVIDERS })
    const leadId = await seedAgent(session, 'Lead')
    const first = childFor('first', { title: 'First' })
    const second = childFor('second', { title: 'Second' })
    const delegated = async (child: ChildAgentInfo): Promise<string> => {
      // What the agent service runs for Expand; placement happens in the main process.
      const response = await execute(page, {
        type: 'spawnChild',
        sourceNodeId: leadId,
        origin: 'delegated',
        node: {
          entityType: 'agent',
          config: { provider: 'claude', model: 'opus', mode: 'default', prompt: null },
          title: child.title!,
          resourceRef: { provider: 'paseo', kind: 'agent', id: child.agentId }
        }
      })
      if (!response.ok || !response.nodeId) throw new Error(JSON.stringify(response))
      return response.nodeId
    }
    const goTo = async (title: string): Promise<void> => {
      await page.getByRole('combobox', { name: 'Search nodes' }).fill(title)
      await page.keyboard.press('Enter')
      await expectCenteredInView(page, canvasNode(page, title))
    }

    // First is already expanded below Lead, with its own agents pane open.
    const firstId = await delegated(first)
    await pushRuntime(app, runtimeFor(session.projectId, firstId, { agentId: 'first', parentAgentId: 'fake-1', title: 'First', children: [childFor('helper')] }))
    await showAgent(session, leadId, [], { mode: 'default', children: [{ ...first, nodeId: firstId }, second] })
    await goTo('First')
    await canvasNode(page, 'First').getByRole('button', { name: /^Agents\s*1$/ }).click()
    await expect(agentsPane(page, 'First')).toBeVisible()

    await goTo('Lead')
    await canvasNode(page, 'Lead').getByRole('button', { name: /^Agents\s*2$/ }).click()
    const secondId = await delegated(second)
    await setReply(app, 'agents.expandChild', { ok: true, nodeId: secondId })
    await agentsPane(page, 'Lead').getByRole('listitem', { name: 'Agent Second' }).getByRole('button', { name: 'Expand' }).click()

    // Second's natural slot, beside First, is under First's drawer: it starts past the drawer instead.
    const positions = new Map((await readCanvas(page)).nodes.map((node) => [node.id, node.position]))
    expect(positions.get(secondId)).toEqual({ x: positions.get(firstId)!.x + 640 + 6 + 360 + 96, y: positions.get(firstId)!.y })
    const node = canvasNode(page, 'Second')
    // Taller than the area above the overview at 100%, it is shown whole in the full height beside it.
    await expectCenteredInView(page, node, 'beside')
    const box = (await node.boundingBox())!
    const area = await unobstructedArea(page, 'beside')
    expect(box.x).toBeGreaterThanOrEqual(area.x)
    expect(box.y).toBeGreaterThanOrEqual(area.y)
    expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width)
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height)
    const drawer = (await agentsPane(page, 'First').boundingBox())!
    expect(drawer.x + drawer.width).toBeLessThan(box.x)
  } finally {
    await app.close()
  }
})

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
