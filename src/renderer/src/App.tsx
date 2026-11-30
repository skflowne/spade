import { useEffect, useState } from 'react'
import '@xyflow/react/dist/style.css'
import { DEFAULT_APP_SETTINGS } from '@shared/domain'
import './app.css'
import { ProjectCanvas } from './canvas/ProjectCanvas'
import { EmptyState } from './shell/EmptyState'
import { Notices } from './shell/Notices'
import { Sidebar } from './shell/Sidebar'
import { StoreContext, useAppState, useSelectedProject, useStoreState } from './store/hooks'
import { SpadeStore } from './store/store'
import { PromptsProvider } from './ui/prompts'

export function App(): React.JSX.Element {
  const [store] = useState(() => new SpadeStore(window.spadeHost))
  useEffect(() => store.start(), [store])
  return (
    <StoreContext.Provider value={store}>
      <PromptsProvider>
        <Shell />
      </PromptsProvider>
    </StoreContext.Provider>
  )
}

function Shell(): React.JSX.Element {
  const app = useAppState()
  const project = useSelectedProject()
  const startupError = useStoreState((state) => state.startupError)
  const textSize = app?.settings.conversationTextSize ?? DEFAULT_APP_SETTINGS.conversationTextSize
  // The conversation type tokens scale from the root element, so every open conversation follows at once.
  useEffect(() => {
    document.documentElement.dataset.conversationText = textSize
  }, [textSize])
  // The sidebar element that shows the open canvas's own section.
  const [canvasSlot, setCanvasSlot] = useState<HTMLElement | null>(null)
  return (
    <div className="app-shell" data-testid="app-shell">
      <Sidebar canvasSlot={setCanvasSlot} />
      <main className="workspace">
        {project ? <ProjectCanvas key={project.id} project={project} sidebarSlot={canvasSlot} /> : null}
        {app && app.projects.length === 0 ? <EmptyState /> : null}
        {startupError ? (
          <div className="canvas-loading" role="alert">
            SPADE could not read its state: {startupError}
          </div>
        ) : null}
        <Notices />
      </main>
    </div>
  )
}
