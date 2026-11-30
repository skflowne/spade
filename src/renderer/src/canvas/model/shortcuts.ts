import type { RelatedDirection } from './relatedNodes'

// Canvas keyboard shortcuts. Navigation chords all use Alt so they never collide with text editing; the
// sibling and digit keys match the physical keys whatever the keyboard layout prints on them.

// What the current node's view buttons do: readable focus (resizes the node), fit, full height, and restore.
export type NodeViewAction = 'focus' | 'fit' | 'full-height' | 'restore'

export type CanvasShortcut =
  | { kind: 'search' }
  | { kind: 'select-all' }
  | { kind: 'history'; step: -1 | 1 }
  | { kind: 'related'; direction: RelatedDirection }
  | { kind: 'node-view'; action: NodeViewAction }

// The chord each node view action answers to, as the buttons' tooltips and the menu show it.
export const NODE_VIEW_KEYS: Readonly<Record<NodeViewAction, string>> = {
  focus: 'Alt+1',
  fit: 'Alt+2',
  'full-height': 'Alt+3',
  restore: 'Alt+0'
}

export type KeyChord = {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export function canvasShortcut(chord: KeyChord): CanvasShortcut | null {
  const { altKey, ctrlKey, metaKey, shiftKey } = chord
  if ((ctrlKey || metaKey) && !altKey && !shiftKey) {
    const key = chord.key.toLowerCase()
    if (key === 'k' || key === 'f') return { kind: 'search' }
    return key === 'a' ? { kind: 'select-all' } : null
  }
  if (!altKey || ctrlKey || metaKey || shiftKey) return null
  switch (chord.code) {
    case 'ArrowLeft':
      return { kind: 'history', step: -1 }
    case 'ArrowRight':
      return { kind: 'history', step: 1 }
    case 'ArrowUp':
      return { kind: 'related', direction: 'parent' }
    case 'ArrowDown':
      return { kind: 'related', direction: 'first-child' }
    case 'BracketLeft':
      return { kind: 'related', direction: 'previous-sibling' }
    case 'BracketRight':
      return { kind: 'related', direction: 'next-sibling' }
    case 'Digit1':
      return { kind: 'node-view', action: 'focus' }
    case 'Digit2':
      return { kind: 'node-view', action: 'fit' }
    case 'Digit3':
      return { kind: 'node-view', action: 'full-height' }
    case 'Digit0':
      return { kind: 'node-view', action: 'restore' }
    default:
      return null
  }
}

// What the Keyboard shortcuts popover lists, in order.
export const SHORTCUT_HELP: ReadonlyArray<{ keys: string[]; action: string }> = [
  { keys: ['Ctrl', 'K'], action: 'Search nodes (also Ctrl+F)' },
  { keys: ['Alt', '←'], action: 'Back to the previous focus' },
  { keys: ['Alt', '→'], action: 'Forward' },
  { keys: ['Alt', '↑'], action: 'Go to the parent' },
  { keys: ['Alt', '↓'], action: 'Go to the first child' },
  { keys: ['Alt', '['], action: 'Previous sibling' },
  { keys: ['Alt', ']'], action: 'Next sibling' },
  { keys: ['Alt', '1'], action: 'Focus the current node: it fills the screen at 100%' },
  { keys: ['Alt', '2'], action: 'Fit the current node' },
  { keys: ['Alt', '3'], action: 'Current node at full height' },
  { keys: ['Alt', '0'], action: "Restore the current node's size from before focus" },
  { keys: ['Tab'], action: "Move between nodes' headers" },
  { keys: ['Enter'], action: "Use the focused node's content" },
  { keys: ['Esc'], action: 'Give input back to the canvas; then, clear the selection' },
  { keys: ['Ctrl', 'A'], action: 'Select every node' },
  { keys: ['Shift', 'Click'], action: 'Add a node to the selection or take it out (also Ctrl+Click)' },
  { keys: ['Shift', 'Drag'], action: 'From empty canvas: select the nodes the box touches' }
]
