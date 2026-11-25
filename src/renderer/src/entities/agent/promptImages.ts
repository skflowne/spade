import {
  PROMPT_IMAGE_BYTE_LIMIT,
  PROMPT_IMAGE_COUNT_LIMIT,
  PROMPT_IMAGE_MIME_TYPES,
  formatImageBytes,
  type ConversationImage,
  type ConversationItem,
  type PromptImage
} from '../../../../shared/agents'

// Images pasted or dropped into the message box, waiting to be sent with the next prompt.
export type DraftImage = PromptImage & { id: string; name: string }

export const TOO_MANY_IMAGES = `A message can carry at most ${PROMPT_IMAGE_COUNT_LIMIT} images.`

// Splits candidate files into those that can be attached after `attached` images and the reasons the rest
// cannot. The main process checks the same limits again.
export function admitImages<File extends { name: string; type: string; size: number }>(
  files: readonly File[],
  attached: number
): { accepted: File[]; problems: string[] } {
  const accepted: File[] = []
  const problems: string[] = []
  let full = false
  for (const file of files) {
    const name = file.name || 'The image'
    if (!PROMPT_IMAGE_MIME_TYPES.includes(file.type)) {
      problems.push(`${name} is not a PNG, JPEG, GIF, or WebP image.`)
    } else if (file.size > PROMPT_IMAGE_BYTE_LIMIT) {
      problems.push(`${name} is ${formatImageBytes(file.size)}; an image can be at most ${formatImageBytes(PROMPT_IMAGE_BYTE_LIMIT)}.`)
    } else if (attached + accepted.length >= PROMPT_IMAGE_COUNT_LIMIT) {
      full = true
    } else {
      accepted.push(file)
    }
  }
  if (full) problems.push(TOO_MANY_IMAGES)
  return { accepted, problems }
}

export function imageDataUrl(image: PromptImage): string {
  return `data:${image.mimeType};base64,${image.data}`
}

const shown = new WeakMap<ConversationItem, ConversationItem>()

// Paseo keeps only a message's text, so the user's own messages get back the images this renderer sent with
// them, by message id. Items are replaced at most once each, keeping their identity across calls.
export function withSentImages(
  items: ConversationItem[],
  sent: ReadonlyMap<string, readonly ConversationImage[]>
): ConversationItem[] {
  if (sent.size === 0) return items
  let changed = false
  const result = items.map((item) => {
    if (item.kind !== 'user-message' || item.messageId === null || item.images.length > 0) return item
    const images = sent.get(item.messageId)
    if (!images) return item
    let replaced = shown.get(item)
    if (!replaced) {
      replaced = { ...item, images: [...images] }
      shown.set(item, replaced)
    }
    changed = true
    return replaced
  })
  return changed ? result : items
}
