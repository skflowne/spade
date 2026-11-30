// SPADE's icon set: every icon the renderer shows, by what it means. Components use these names and never
// import Phosphor directly, so the set is chosen and swapped here. Icons are 1em and use currentColor:
// the slot's font-size and color size and tint them (see the Icons section of the style guide).
import {
  ArrowClockwiseIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowSquareOutIcon,
  ArrowUpIcon,
  ArrowsOutLineVerticalIcon,
  CaretDownIcon,
  CaretRightIcon,
  CornersInIcon,
  CornersOutIcon,
  CpuIcon,
  DotsThreeIcon,
  FrameCornersIcon,
  GearIcon,
  GlobeIcon,
  ImageIcon,
  InfoIcon,
  KeyboardIcon,
  MagnifyingGlassIcon,
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  MapTrifoldIcon,
  NoteIcon,
  PaperclipIcon,
  PlusIcon,
  QuestionIcon,
  RobotIcon,
  ShareNetworkIcon,
  StopIcon,
  WarningIcon,
  XIcon,
  type Icon
} from '@phosphor-icons/react'

export type { Icon }

export const icons = {
  // Entity types and actors
  agent: RobotIcon,
  note: NoteIcon,
  image: ImageIcon,
  webpage: GlobeIcon,
  system: CpuIcon,
  unknownType: QuestionIcon,

  // Navigation
  back: ArrowLeftIcon,
  forward: ArrowRightIcon,
  parent: ArrowUpIcon,
  child: ArrowDownIcon,
  referenceOut: ArrowRightIcon,
  referenceIn: ArrowLeftIcon,
  search: MagnifyingGlassIcon,

  // Disclosure: a node, a conversation section
  expanded: CaretDownIcon,
  collapsed: CaretRightIcon,

  // A node's view: readable focus, fit, full height, and restoring the size from before focus
  focus: CornersOutIcon,
  fit: FrameCornersIcon,
  fullHeight: ArrowsOutLineVerticalIcon,
  restoreSize: CornersInIcon,

  // Actions
  add: PlusIcon,
  more: DotsThreeIcon,
  close: XIcon,
  remove: XIcon,
  stop: XIcon,
  reload: ArrowClockwiseIcon,
  // The conversation: back to its newest message
  latest: ArrowDownIcon,
  // The message box: attach context, send, and interrupt the running agent
  attach: PaperclipIcon,
  send: ArrowUpIcon,
  interrupt: StopIcon,
  openExternal: ArrowSquareOutIcon,
  zoomIn: MagnifyingGlassPlusIcon,
  zoomOut: MagnifyingGlassMinusIcon,
  related: ShareNetworkIcon,
  minimap: MapTrifoldIcon,
  shortcuts: KeyboardIcon,
  settings: GearIcon,

  // Notices
  info: InfoIcon,
  problem: WarningIcon
} as const satisfies Record<string, Icon>
