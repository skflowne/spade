// Preloaded into the Electron main process with `-r` (see test-windows.ts), ahead of the app,
// so that a test run never disturbs the person at the machine: every window opens outside all
// displays, without a taskbar entry, and is shown without taking focus. Playwright drives pages
// through the DevTools protocol, which needs neither OS focus nor a visible window.
const { app, screen } = require('electron')

// An off-screen window counts as occluded; keep Chromium rendering, animating, and running timers
// at full rate so tests behave as they would on screen.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

app.on('browser-window-created', (_event, window) => {
  window.setSkipTaskbar(true)
  window.show = () => window.showInactive()
  window.focus = () => {}
  const displays = screen.getAllDisplays().map((display) => display.bounds)
  const left = Math.min(...displays.map((bounds) => bounds.x))
  const top = Math.min(...displays.map((bounds) => bounds.y))
  const { width, height } = window.getBounds()
  window.setBounds({ x: left - width - 1000, y: top, width, height })
})
