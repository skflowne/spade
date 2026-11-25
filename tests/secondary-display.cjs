// Preloaded into the Electron main process with `-r` (see test-windows.ts), ahead of the app,
// so that windows opened by a test run appear on a secondary display and leave the primary
// screen to the person at the machine. With a single display, windows stay where they open.
const { app, screen } = require('electron')

app.on('browser-window-created', (_event, window) => {
  const primary = screen.getPrimaryDisplay()
  const secondary = screen.getAllDisplays().find((display) => display.id !== primary.id)
  if (!secondary) return
  const area = secondary.workArea
  const bounds = window.getBounds()
  const width = Math.min(bounds.width, area.width)
  const height = Math.min(bounds.height, area.height)
  window.setBounds({
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height
  })
})
