import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type CDPSession, type Page } from '@playwright/test'
import type { ConversationItem } from '../../src/shared/agents'
import { installAgentScript, items, pushRuntime, runtimeFor, setTimeline } from './agent-harness'
import { canvasNode, execute, launch, nodeHeader, openProjectFromSidebar, scratchDirectory, selectedProjectId } from './ui-harness'

// Interaction cost on a canvas the size of a real project. Timings differ between machines, so the test compares
// the same drag on the same canvas before and after its conversations grow long, instead of using a fixed budget.

let scratch: string

test.beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'spade-performance-'))
})

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

const NODE_COUNT = 25
const LONG_TURNS = 30
const DRAG_FRAMES = 90
// Measured on this canvas: about 1.5 with bodies rendering only near the screen and conversations only near
// their visible area; about 4.5 when every body and row renders.
const MAX_COST_RATIO = 3

function conversation(turns: number): ConversationItem[] {
  return Array.from({ length: turns }, (_, turn) => [
    items.user(`u${turn}`, `Please look at part ${turn} of the plan and fix what is wrong.`),
    items.thinking(`t${turn}`, `Thinking about part ${turn}. `.repeat(20)),
    items.tool(`r${turn}`, { toolKind: 'read', name: 'Read', summary: `src/module${turn}.ts`, output: 'line\n'.repeat(40) }),
    items.assistant(
      `a${turn}`,
      [
        `## Part ${turn}`,
        'What I found, with **emphasis**, `inline code`, and a [link](https://example.com).',
        '- first point\n- second point\n- third point',
        ['```ts', ...Array.from({ length: 12 }, (_, line) => `const value${line} = compute(${line}, "text") // ${line}`), '```'].join('\n'),
        '| Column | Value |\n| --- | --- |\n| a | 1 |\n| b | 2 |'
      ].join('\n\n')
    )
  ]).flat()
}

async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))))
}

// Main-thread time, in ms, spent while dragging the node's header across the canvas, one pointer move per frame
// as a real drag delivers them.
async function dragCost(page: Page, cdp: CDPSession, title: string): Promise<number> {
  const busy = async (): Promise<number> => {
    const { metrics } = (await cdp.send('Performance.getMetrics')) as { metrics: Array<{ name: string; value: number }> }
    return metrics.find((metric) => metric.name === 'TaskDuration')!.value * 1000
  }
  const box = (await nodeHeader(page, title).boundingBox())!
  const start = { x: box.x + 60, y: box.y + box.height / 2 }
  await page.mouse.move(start.x, start.y)
  await nextFrame(page)
  const before = await busy()
  await page.mouse.down()
  for (let frame = 1; frame <= DRAG_FRAMES; frame++) {
    const offset = frame <= DRAG_FRAMES / 2 ? frame : DRAG_FRAMES - frame
    await page.mouse.move(start.x + offset * 6, start.y + offset * 3)
    await nextFrame(page)
  }
  await page.mouse.up()
  return (await busy()) - before
}

test('dragging a node costs about the same however long the conversations on the canvas are', async () => {
  test.setTimeout(120_000)
  const spade = await launch(await scratchDirectory(scratch, 'user-data'))
  const { app, page } = spade
  await installAgentScript(app)
  await openProjectFromSidebar(spade, await scratchDirectory(scratch, 'project'))
  await expect(page.getByTestId('canvas')).toBeVisible()
  const projectId = await selectedProjectId(page)

  // A grid of agent nodes, viewed at a zoom that shows their conversations in full.
  const nodeIds: string[] = []
  for (let index = 0; index < NODE_COUNT; index++) {
    const response = await execute(page, {
      type: 'startTree',
      node: {
        entityType: 'agent',
        config: { provider: 'claude', model: 'opus', mode: 'default', prompt: 'Start' },
        title: `Agent ${index}`,
        resourceRef: { provider: 'paseo', kind: 'agent', id: `agent-${index}` },
        position: { x: (index % 5) * 700, y: Math.floor(index / 5) * 780 }
      }
    })
    if (!response.ok || !response.nodeId) throw new Error(JSON.stringify(response))
    nodeIds.push(response.nodeId)
  }
  await execute(page, { type: 'setViewport', viewport: { x: 20, y: 20, zoom: 0.6 } })
  await setTimeline(app, '*', { epoch: 'short', items: conversation(1), olderCursor: null })
  await page.reload()
  await expect(canvasNode(page, 'Agent 0')).toBeVisible()
  for (const [index, nodeId] of nodeIds.entries()) {
    await pushRuntime(app, runtimeFor(projectId, nodeId, { agentId: `agent-${index}` }))
  }
  const lastHeadings = (turns: number) => page.getByRole('heading', { name: `Part ${turns - 1}`, exact: true })
  await expect(lastHeadings(1)).toHaveCount(NODE_COUNT)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await page.waitForTimeout(1_000)
  const short = await dragCost(page, cdp, 'Agent 6')

  for (const nodeId of nodeIds) {
    await setTimeline(app, nodeId, { epoch: 'long', items: conversation(LONG_TURNS), olderCursor: null })
  }
  await expect(lastHeadings(LONG_TURNS)).toHaveCount(NODE_COUNT)
  await page.waitForTimeout(1_000)
  const long = await dragCost(page, cdp, 'Agent 6')

  test.info().annotations.push({ type: 'drag cost', description: `short ${Math.round(short)} ms, long ${Math.round(long)} ms` })
  expect(long, `drag cost: short ${Math.round(short)} ms, long ${Math.round(long)} ms`).toBeLessThan(short * MAX_COST_RATIO)
  await app.close()
})
