import { execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { TEST_WINDOW_ARGS } from '../test-windows'

function fixturePage(blocks: string[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>Fixture</title></head><body>${
    blocks.map((block) => `<p>${block}</p>`).join('')
  }</body></html>`
}

// The script resolves its repository root from its own location, so a copy inside the fixture
// repository compares that repository's history instead of SPADE's.
async function createFixtureRepository(): Promise<string> {
  const fixture = await mkdtemp(join(tmpdir(), 'spade-docs-compare-repo-'))
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=SPADE fixture',
    '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false',
    ...args
  ], { cwd: fixture })

  await mkdir(join(fixture, 'docs'))
  await mkdir(join(fixture, 'scripts'))
  await copyFile(resolve('scripts/docs-compare.mjs'), join(fixture, 'scripts/docs-compare.mjs'))
  git('init', '--quiet')
  await writeFile(join(fixture, 'docs/page.html'), fixturePage(['Unchanged block', 'Removed block']))
  git('add', 'docs/page.html')
  git('commit', '--quiet', '-m', 'Base revision')
  await writeFile(join(fixture, 'docs/page.html'), fixturePage(['Unchanged block', 'Added block']))
  git('commit', '--quiet', '--all', '-m', 'Current revision')
  return fixture
}

test('comparison highlights added and removed documentation blocks', async () => {
  const port = 4174
  const base = 'HEAD~1'
  const fixture = await createFixtureRepository()

  const docsServer = spawn(process.execPath, [
    join(fixture, 'scripts/docs-compare.mjs'),
    '--port', String(port),
    '--page', 'docs/page.html',
    '--base', base
  ])
  await new Promise<void>((resolveReady, reject) => {
    docsServer.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('Comparison:')) resolveReady()
    })
    docsServer.once('error', reject)
    docsServer.once('exit', (code) => reject(new Error(`Docs server exited with code ${code}`)))
  })
  const userData = await mkdtemp(join(tmpdir(), 'spade-docs-compare-'))
  const application = await electron.launch({
    args: [...TEST_WINDOW_ARGS, resolve('.'), `--user-data-dir=${userData}`],
    env: { ...process.env, SPADE_DISABLE_PASEO: '1' }
  })

  try {
    const window = await application.firstWindow()
    await window.goto(
      `http://127.0.0.1:${port}/__compare?base=${encodeURIComponent(base)}&page=docs%2Fpage.html`
    )
    const baseFrame = window.frameLocator('#base')
    const currentFrame = window.frameLocator('#current')

    await expect(baseFrame.locator('[data-docs-diff="removed"]')).toHaveText(['Removed block'])
    await expect(baseFrame.locator('[data-docs-diff="removed"]').first()).toBeVisible()
    await expect(currentFrame.locator('[data-docs-diff="added"]')).toHaveText(['Added block'])
    await expect(currentFrame.locator('[data-docs-diff="added"]').first()).toBeVisible()
    await expect(currentFrame.locator('html')).toHaveClass(/docs-diff-enabled/)

    await window.getByRole('checkbox', { name: 'Highlight changes' }).uncheck()
    await expect(currentFrame.locator('html')).not.toHaveClass(/docs-diff-enabled/)
  } finally {
    await application.close()
    docsServer.kill()
    await rm(userData, { recursive: true, force: true })
    await rm(fixture, { recursive: true, force: true })
  }
})
