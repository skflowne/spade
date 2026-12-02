import { useState } from 'react'
import { IMAGE_ENTITY, type ImageConfig } from '@shared/builtinEntities'
import { resolveProjectPath } from '@shared/paths'
import { TextField } from '../../ui/fields'
import { defineEntityRenderer } from '../registry'
import type { EntityCreateFormProps, EntityMenuAction } from '../types'
import { ImageBody } from './ImageBody'
import {
  copyImagePath,
  imageBodyOf,
  requestSizingOnMount,
  revealImage,
  takePendingSizing,
  type ImageBodyControls,
  type ImageNodeSizing
} from './imageRequests'
import { icons } from '../../ui/icons'

function ImageCreateForm({ project, formId, onSubmit }: EntityCreateFormProps): React.JSX.Element {
  const [path, setPath] = useState('')
  const [caption, setCaption] = useState('')
  const [pickFailure, setPickFailure] = useState<string | null>(null)

  const choose = async (): Promise<void> => {
    setPickFailure(null)
    try {
      const chosen = await window.spadeHost.files.pickImage(project.id)
      if (chosen !== null) setPath(chosen)
    } catch (error) {
      setPickFailure(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <form
      id={formId}
      className="entity-form"
      onSubmit={(event) => {
        event.preventDefault()
        const trimmedCaption = caption.trim()
        onSubmit({
          entityType: IMAGE_ENTITY,
          config: { source: { kind: 'path', path: path.trim() }, ...(trimmedCaption ? { caption: trimmedCaption } : {}) }
        })
      }}
    >
      <div className="image-form__pick">
        <button type="button" className="cr-button" onClick={() => void choose()}>
          Choose image…
        </button>
        {pickFailure ? (
          <span className="image-form__error" role="alert">
            {pickFailure}
          </span>
        ) : null}
      </div>
      <TextField
        label="Path"
        value={path}
        onChange={setPath}
        required
        autoFocus
        monospace
        hint="PNG, JPEG, GIF, WebP, or SVG. Absolute, or relative to the project root."
      />
      <TextField label="Caption" value={caption} onChange={setCaption} />
    </form>
  )
}

export const imageRenderer = defineEntityRenderer<ImageConfig>({
  type: IMAGE_ENTITY,
  icon: icons.image,
  Body: ImageBody,
  CreateForm: ImageCreateForm,
  menuActions: ({ node, config, project, host }) => {
    const notify = (message: string): void => host.notify(message)
    const path = config.source.kind === 'path' ? resolveProjectPath(project.rootPath, config.source.path) : null
    const fileActions: EntityMenuAction[] = path
      ? [
          { id: 'reveal', label: 'Reveal in Explorer', onSelect: () => void revealImage(project.id, path, notify) },
          { id: 'copy-path', label: 'Copy path', onSelect: () => void copyImagePath(path, notify) }
        ]
      : []
    const body = imageBodyOf(node.id)
    const noBody = node.collapsed ? 'node collapsed' : 'image not loaded'
    const fullSizeUnavailable = body ? body.fullSizeUnavailable : noBody
    // The body may have gone between opening the menu and choosing.
    const withBody = (act: (controls: ImageBodyControls) => void) => () => {
      const current = imageBodyOf(node.id)
      if (current) act(current)
      else host.notify('The image is not shown right now; expand the node and try again.')
    }
    // A collapsed node is expanded first; its body resizes it once the image is known.
    const sizeNode = (sizing: ImageNodeSizing) => () => {
      const current = imageBodyOf(node.id)
      if (current) {
        current.sizeNode(sizing)
        return
      }
      if (!node.collapsed) {
        host.notify('The image is not shown right now; try again.')
        return
      }
      requestSizingOnMount(node.id, sizing)
      void host.execute({ type: 'expandNode', nodeId: node.id }).then((response) => {
        if (!response.ok) takePendingSizing(node.id)
      })
    }
    // Collapsed: the image is not known yet, and the body reports a failure once it is.
    const sizingUnavailable = body ? body.fullSizeUnavailable : null
    return [
      ...fileActions,
      {
        id: 'size-to-image',
        label: sizingUnavailable ? `Resize to image (${sizingUnavailable})` : 'Resize to image (1:1)',
        disabled: sizingUnavailable !== null,
        onSelect: sizeNode('image')
      },
      {
        id: 'size-to-fit',
        label: sizingUnavailable ? `Resize to fit (${sizingUnavailable})` : 'Resize to fit',
        disabled: sizingUnavailable !== null,
        onSelect: sizeNode('fit')
      },
      {
        id: 'full-size',
        label: fullSizeUnavailable ? `Open full size (${fullSizeUnavailable})` : 'Open full size',
        disabled: fullSizeUnavailable !== null,
        onSelect: withBody((controls) => controls.openFullSize())
      },
      {
        id: 'reload',
        label: body ? 'Reload' : `Reload (${noBody})`,
        disabled: !body,
        onSelect: withBody((controls) => controls.reload())
      }
    ]
  },
  // An Image node is only a view of an image: ✕ removes it without asking. Nothing on disk is deleted, and any
  // children move up to its parent.
  closeAction: ({ node, host }) => ({
    id: 'close-image',
    label: 'Close image',
    onSelect: () => void host.execute({ type: 'removeNode', nodeId: node.id })
  })
})
