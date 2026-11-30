import { resolve } from 'node:path'

// Electron arguments that go before the app entry on every test launch: they keep the windows a
// test run opens off every display and out of the way of the person at the machine.
export const TEST_WINDOW_ARGS = ['-r', resolve(import.meta.dirname, 'background-windows.cjs')]
