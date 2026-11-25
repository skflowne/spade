import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { icons } from './icons'

export type MenuItem =
  | {
      label: string
      onSelect(): void
      disabled?: boolean
      danger?: boolean
      // Secondary text after the label, e.g. a node's type or a shortcut.
      detail?: string
      // An icon from the SPADE icon set before the label.
      icon?: ReactNode
    }
  // Opens a nested menu of its own items.
  | { label: string; submenu: MenuItem[]; icon?: ReactNode; disabled?: boolean }
  // A non-interactive label for the items that follow it.
  | { heading: string }
  | 'separator'

type MenuButtonProps = {
  // Accessible name of the trigger button.
  label: string
  // Accessible name of the opened menu.
  menuLabel: string
  items: () => MenuItem[]
  children: ReactNode
  className?: string
  title?: string
  // Extra attributes for the trigger button.
  testId?: string
}

// Where a menu opens: below a trigger, at a pointer position (screen pixels), or beside the item that opened it.
type Anchor = { kind: 'below'; element: HTMLElement } | { kind: 'point'; x: number; y: number } | { kind: 'beside'; element: HTMLElement }

const MENU_GAP = 4

// A button that opens a menu of actions. The menu renders in a portal at screen coordinates so it is never
// scaled by the canvas zoom or clipped by a node.
export function MenuButton(props: MenuButtonProps): React.JSX.Element {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={props.className}
        aria-label={props.label}
        title={props.title ?? props.label}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-testid={props.testId}
        onClick={(event) => {
          event.stopPropagation()
          setAnchor((current) => (current === null && trigger.current ? { kind: 'below', element: trigger.current } : null))
        }}
      >
        {props.children}
      </button>
      {anchor ? (
        <MenuTree
          anchor={anchor}
          label={props.menuLabel}
          items={props.items()}
          onClose={(restoreFocus) => {
            setAnchor(null)
            if (restoreFocus) trigger.current?.focus()
          }}
        />
      ) : null}
    </>
  )
}

// A menu opened at a pointer position, as a right-click opens it. Escape returns focus where it was.
export function ContextMenu(props: {
  at: { x: number; y: number }
  label: string
  items: MenuItem[]
  onClose(): void
}): React.JSX.Element {
  const [returnFocus] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  const [anchor] = useState<Anchor>(() => ({ kind: 'point', ...props.at }))
  return (
    <MenuTree
      anchor={anchor}
      label={props.label}
      items={props.items}
      onClose={(restoreFocus) => {
        props.onClose()
        if (restoreFocus) returnFocus?.focus()
      }}
    />
  )
}

// A menu and the submenus opened from it. A press outside all of them, or leaving the window, closes them all.
function MenuTree(props: { anchor: Anchor; label: string; items: MenuItem[]; onClose(restoreFocus: boolean): void }): React.JSX.Element {
  const tree = useId()
  const { onClose, anchor } = props
  useEffect(() => {
    const dismiss = (event: PointerEvent): void => {
      const target = event.target as Element
      if (target.closest?.(`[data-menu-tree="${CSS.escape(tree)}"]`)) return
      if (anchor.kind === 'below' && anchor.element.contains(target)) return
      onClose(false)
    }
    const blur = (): void => onClose(false)
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('blur', blur)
    }
  }, [onClose, anchor, tree])
  return (
    <MenuPopup
      tree={tree}
      anchor={props.anchor}
      label={props.label}
      items={props.items}
      autoFocus
      onClose={props.onClose}
      onChoose={() => props.onClose(false)}
    />
  )
}

function placement(anchor: Anchor, own: DOMRect): { left: number; top: number } {
  const fitLeft = (left: number): number => Math.max(MENU_GAP, Math.min(left, window.innerWidth - own.width - MENU_GAP))
  const fitTop = (top: number): number => Math.max(MENU_GAP, Math.min(top, window.innerHeight - own.height - MENU_GAP))
  if (anchor.kind === 'point') {
    const left = anchor.x + own.width > window.innerWidth ? anchor.x - own.width : anchor.x
    const top = anchor.y + own.height > window.innerHeight ? anchor.y - own.height : anchor.y
    return { left: fitLeft(left), top: fitTop(top) }
  }
  const rect = anchor.element.getBoundingClientRect()
  if (anchor.kind === 'beside') {
    const left = rect.right + own.width > window.innerWidth ? rect.left - own.width : rect.right
    return { left: fitLeft(left), top: fitTop(rect.top - MENU_GAP) }
  }
  const below = rect.bottom + MENU_GAP
  const top = below + own.height > window.innerHeight ? Math.max(MENU_GAP, rect.top - own.height - MENU_GAP) : below
  return { left: fitLeft(rect.left), top }
}

type OpenSubmenu = { index: number; anchor: Anchor; autoFocus: boolean }

function MenuPopup(props: {
  tree: string
  anchor: Anchor
  label: string
  items: MenuItem[]
  autoFocus: boolean
  // Closes this menu only; restoreFocus returns focus to what opened it.
  onClose(restoreFocus: boolean): void
  // Closes the whole tree once an item is chosen.
  onChoose(): void
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const [submenu, setSubmenu] = useState<OpenSubmenu | null>(null)

  useLayoutEffect(() => {
    setPosition(placement(props.anchor, menu.current!.getBoundingClientRect()))
  }, [props.anchor])

  // Only once positioned: a hidden element cannot take focus.
  const positioned = position !== null
  const { autoFocus } = props
  useEffect(() => {
    if (positioned && autoFocus) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus()
  }, [positioned, autoFocus])

  const moveFocus = (step: number): void => {
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + step + items.length) % items.length]?.focus()
  }

  const openSubmenu = (index: number, element: HTMLElement, focus: boolean): void => {
    setSubmenu((current) =>
      current?.index === index && !focus ? current : { index, anchor: { kind: 'beside', element }, autoFocus: focus }
    )
  }

  const nested = submenu ? props.items[submenu.index] : undefined

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={props.label}
      className="cr-menu"
      data-menu-tree={props.tree}
      style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        const target = event.target as HTMLElement
        if (event.key === 'Escape') props.onClose(true)
        else if (event.key === 'ArrowDown') moveFocus(1)
        else if (event.key === 'ArrowUp') moveFocus(-1)
        else if (event.key === 'ArrowRight' && target.dataset.submenuIndex !== undefined) {
          openSubmenu(Number(target.dataset.submenuIndex), target, true)
        } else if (event.key === 'ArrowLeft' && props.anchor.kind === 'beside') props.onClose(true)
        else if (event.key === 'Tab') props.onChoose()
        else return
        event.preventDefault()
      }}
    >
      {props.items.map((item, index) => {
        if (item === 'separator') return <div key={`separator-${index}`} role="separator" className="cr-menu__separator" />
        if ('heading' in item) {
          return (
            <div key={`heading-${index}`} role="presentation" className="cr-menu__heading">
              {item.heading}
            </div>
          )
        }
        const icon =
          item.icon !== undefined ? (
            <span className="cr-menu__icon" aria-hidden="true">
              {item.icon}
            </span>
          ) : null
        if ('submenu' in item) {
          const open = submenu?.index === index
          return (
            <button
              key={`${index}-${item.label}`}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open}
              data-submenu-index={index}
              disabled={item.disabled}
              className={open ? 'cr-menu__item cr-menu__item--open' : 'cr-menu__item'}
              onClick={(event) => openSubmenu(index, event.currentTarget, true)}
              onMouseEnter={(event) => openSubmenu(index, event.currentTarget, false)}
            >
              {icon}
              <span className="cr-menu__label">{item.label}</span>
              <span className="cr-menu__submenu-mark" aria-hidden="true">
                <icons.collapsed />
              </span>
            </button>
          )
        }
        return (
          <button
            key={`${index}-${item.label}`}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={item.danger ? 'cr-menu__item cr-menu__item--danger' : 'cr-menu__item'}
            onMouseEnter={() => setSubmenu(null)}
            onClick={() => {
              props.onChoose()
              item.onSelect()
            }}
          >
            {icon}
            <span className="cr-menu__label">{item.label}</span>
            {item.detail ? <span className="cr-menu__detail">{item.detail}</span> : null}
          </button>
        )
      })}
      {submenu && nested && nested !== 'separator' && 'submenu' in nested ? (
        <MenuPopup
          key={submenu.index}
          tree={props.tree}
          anchor={submenu.anchor}
          label={nested.label}
          items={nested.submenu}
          autoFocus={submenu.autoFocus}
          onClose={(restoreFocus) => {
            setSubmenu(null)
            if (restoreFocus && submenu.anchor.kind === 'beside') submenu.anchor.element.focus()
          }}
          onChoose={props.onChoose}
        />
      ) : null}
    </div>,
    document.body
  )
}
