import { resolve } from 'node:path'

// Electron arguments that go before the app entry on every test launch: they move the
// windows a test run opens onto a secondary display when the machine has one.
export const TEST_WINDOW_ARGS = ['-r', resolve(import.meta.dirname, 'secondary-display.cjs')]
