import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { TEST_WINDOW_ARGS } from '../test-windows'

test('starts the desktop shell with the project switcher and, without projects, the open-project overlay', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'spade-startup-'))
  const application = await electron.launch({
    args: [...TEST_WINDOW_ARGS, resolve('.'), `--user-data-dir=${userData}`],
    env: { ...process.env, SPADE_DISABLE_PASEO: '1' }
  })

  try {
    const window = await application.firstWindow()

    await expect(window).toHaveTitle('SPADE')
    await expect(window.getByRole('navigation', { name: 'Projects' })).toBeVisible()

    const overlay = window.getByTestId('empty-state')
    await expect(overlay.getByRole('heading', { name: 'Open a project' })).toBeVisible()
    await expect(overlay.getByRole('button', { name: 'Open project…' })).toBeVisible()
  } finally {
    await application.close()
    await rm(userData, { recursive: true, force: true })
  }
})

// Keys go through webContents.sendInputEvent, which reaches native menu accelerators the way a real key press does;
// Playwright's keyboard does not.
test('opens without a menu bar, keeping editing shortcuts in inputs and, unpackaged, reload and devtools', async () => {
  test.skip(process.platform === 'darwin', 'macOS keeps its application menu in the system menu bar')
  const userData = await mkdtemp(join(tmpdir(), 'spade-startup-'))
  const application = await electron.launch({
    args: [...TEST_WINDOW_ARGS, resolve('.'), `--user-data-dir=${userData}`],
    env: { ...process.env, SPADE_DISABLE_PASEO: '1' }
  })
  const press = async (keyCode: string, ...modifiers: ('control' | 'shift')[]): Promise<void> => {
    await application.evaluate(
      ({ BrowserWindow }, chord) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents
        for (const type of ['keyDown', 'char', 'keyUp'] as const) contents.sendInputEvent({ type, ...chord })
      },
      { keyCode, modifiers }
    )
  }
  const devToolsOpened = (): Promise<boolean> =>
    application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened())

  try {
    const window = await application.firstWindow()
    await expect(window.getByRole('navigation', { name: 'Projects' })).toBeVisible()
    expect(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible())).toBe(false)

    await window.evaluate(() => {
      const input = document.createElement('textarea')
      input.setAttribute('aria-label', 'Scratch input')
      document.body.prepend(input)
    })
    const input = window.getByRole('textbox', { name: 'Scratch input' })
    await input.fill('abc')
    await press('a', 'control')
    await press('c', 'control')
    await input.press('End')
    await press('v', 'control')
    await expect(input).toHaveValue('abcabc')
    await press('z', 'control')
    await expect(input).toHaveValue('abc')
    await press('y', 'control')
    await expect(input).toHaveValue('abcabc')
    await press('a', 'control')
    await press('x', 'control')
    await expect(input).toHaveValue('')
    await press('v', 'control')
    await expect(input).toHaveValue('abcabc')

    await input.blur()
    await press('i', 'control', 'shift')
    await expect.poll(devToolsOpened).toBe(true)
    await press('i', 'control', 'shift')
    await expect.poll(devToolsOpened).toBe(false)

    await press('r', 'control')
    await expect(input).toHaveCount(0)
    await expect(window.getByRole('navigation', { name: 'Projects' })).toBeVisible()
  } finally {
    await application.close()
    await rm(userData, { recursive: true, force: true })
  }
})
