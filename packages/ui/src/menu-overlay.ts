import { DisposableStore, type IDisposable } from '@code-lab/core';

export interface MenuOverlayControllerOptions {
  /** Menu element (`role="menu"`). */
  menu: HTMLElement;
  /** Optional trigger button (`aria-haspopup="menu"`) that opens/closes the menu. */
  trigger?: HTMLElement | null;
  /** Optional CSS selector for menu items. Defaults to `[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]`. */
  itemSelector?: string;
  /** Whether clicking outside the menu and trigger dismisses the menu. Defaults to `true`. */
  closeOnOutsideClick?: boolean;
  /** Whether pressing Escape dismisses the menu and restores focus to the trigger. Defaults to `true`. */
  closeOnEscape?: boolean;
  /** Whether pressing Tab dismisses the menu. Defaults to `true`. */
  closeOnTab?: boolean;
  /** Whether pressing ArrowDown/ArrowUp on the trigger button opens the menu. Defaults to `true`. */
  openOnTriggerArrow?: boolean;
  /** Optional hook invoked right before revealing the menu (e.g. to sync dynamic menu items). */
  onBeforeOpen?: () => void;
  /** Optional hook invoked after the menu is revealed and positioned (before focusing an item). */
  onAfterOpen?: () => void;
  /** Optional hook invoked after the menu is closed. */
  onAfterClose?: () => void;
}

export interface MenuOverlayOpenOptions {
  /** Which item to focus when opening: `'first'` (default), `'last'`, or a specific element. */
  initialFocus?: 'first' | 'last' | HTMLElement;
  /** Explicit return-focus element overriding the configured trigger button. */
  returnFocusEl?: HTMLElement | null;
}

export interface MenuOverlayCloseOptions {
  /** Whether to restore focus to the trigger button on close. Defaults to `true`. */
  restoreFocus?: boolean;
}

const DEFAULT_MENU_ITEM_SELECTOR =
  '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';
const MENU_ITEM_ROLES = new Set(['menuitem', 'menuitemradio', 'menuitemcheckbox']);

function isConnectedElement(el: HTMLElement | null): el is HTMLElement {
  if (!el || typeof el.focus !== 'function') return false;
  if (typeof el.isConnected === 'boolean') return el.isConnected;
  return true;
}

function focusElementSafely(el: HTMLElement | null): boolean {
  if (!isConnectedElement(el)) return false;
  try {
    el.focus();
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

function isMenuItemEnabledAndVisible(el: HTMLElement): boolean {
  if (!el || typeof el.focus !== 'function') return false;
  if (el.hidden || el.hasAttribute('hidden') || el.hasAttribute('inert')) return false;
  if (el.hasAttribute('disabled') || Boolean((el as HTMLButtonElement).disabled)) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.style && el.style.display === 'none') return false;
  const win = el.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  if (win && typeof win.getComputedStyle === 'function') {
    try {
      const style = win.getComputedStyle(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        return false;
      }
    } catch (err) {
      void err;
    }
  }
  return true;
}

function collectMenuItemDescendants(root: ParentNode, out: HTMLElement[]): void {
  const children = (root as { children?: ArrayLike<Element> }).children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HTMLElement;
    if (!child) continue;
    const role = typeof child.getAttribute === 'function' ? child.getAttribute('role') : null;
    if (role && MENU_ITEM_ROLES.has(role)) {
      out.push(child);
    }
    collectMenuItemDescendants(child, out);
  }
}

/**
 * Returns all visible, enabled menu items within `menu`.
 */
export function getEnabledMenuItems(
  menu: ParentNode | null | undefined,
  itemSelector: string = DEFAULT_MENU_ITEM_SELECTOR
): HTMLElement[] {
  if (!menu) return [];
  let candidates: HTMLElement[] = [];
  if (typeof menu.querySelectorAll === 'function') {
    try {
      candidates = Array.from(menu.querySelectorAll(itemSelector)) as HTMLElement[];
    } catch (err) {
      void err;
      candidates = [];
    }
  }
  if (candidates.length === 0) {
    collectMenuItemDescendants(menu, candidates);
  }
  const result: HTMLElement[] = [];
  for (const el of candidates) {
    if (isMenuItemEnabledAndVisible(el)) {
      result.push(el);
    }
  }
  return result;
}

/**
 * Shared WAI-ARIA `role="menu"` overlay controller providing:
 *  - Initial focus transfer into the menu on open with roving `tabindex`.
 *  - `ArrowDown`, `ArrowUp`, `Home`, and `End` wrapping navigation across enabled items.
 *  - `Escape` and `Tab` dismissal without keyboard traps.
 *  - Outside-click (`pointerdown`) dismissal.
 *  - Trigger button `ArrowDown`/`ArrowUp` open support.
 *  - Deterministic focus restoration to the trigger button on close.
 */
export class MenuOverlayController implements IDisposable {
  private readonly menu: HTMLElement;
  private readonly trigger: HTMLElement | null;
  private readonly options: MenuOverlayControllerOptions;
  private readonly permanentDisposables = new DisposableStore();
  private readonly activeDisposables = new DisposableStore();
  private returnFocusEl: HTMLElement | null = null;
  private openState = false;
  private addedMenuTabIndex = false;
  private disposed = false;

  constructor(options: MenuOverlayControllerOptions) {
    this.options = options;
    this.menu = options.menu;
    this.trigger = options.trigger ?? null;
    this.attachTriggerListeners();
  }

  public get isOpen(): boolean {
    if (this.openState) return true;
    return Boolean(!this.menu.hidden && this.menu.classList?.contains('open'));
  }

  public getMenuElement(): HTMLElement {
    return this.menu;
  }

  public getTriggerElement(): HTMLElement | null {
    return this.trigger;
  }

  public open(options?: MenuOverlayOpenOptions): void {
    if (this.disposed) return;

    const alreadyOpen = this.openState;
    if (!alreadyOpen) {
      this.returnFocusEl = this.resolveReturnFocus(options?.returnFocusEl);
    } else if (options && options.returnFocusEl !== undefined) {
      this.returnFocusEl = options.returnFocusEl;
    }

    if (this.options.onBeforeOpen) {
      this.options.onBeforeOpen();
    }

    this.menu.hidden = false;
    this.menu.removeAttribute('hidden');
    this.menu.classList?.add('open');
    if (this.trigger) {
      this.trigger.setAttribute('aria-expanded', 'true');
    }
    this.openState = true;

    if (this.options.onAfterOpen) {
      this.options.onAfterOpen();
    }

    this.attachActiveListeners();
    this.focusInitialItem(options?.initialFocus ?? 'first');
  }

  public close(options?: MenuOverlayCloseOptions): void {
    if (this.disposed) return;
    const wasOpen = this.isOpen;
    const restoreFocus = options?.restoreFocus !== false;

    this.openState = false;
    this.activeDisposables.clear();

    this.menu.hidden = true;
    this.menu.setAttribute('hidden', '');
    this.menu.classList?.remove('open');
    if (this.trigger) {
      this.trigger.setAttribute('aria-expanded', 'false');
    }
    if (this.addedMenuTabIndex) {
      this.menu.removeAttribute('tabindex');
      this.addedMenuTabIndex = false;
    }

    const prevFocus = this.returnFocusEl ?? this.trigger;
    this.returnFocusEl = null;

    if (wasOpen && restoreFocus) {
      focusElementSafely(prevFocus ?? this.trigger);
    }

    if (wasOpen && this.options.onAfterClose) {
      this.options.onAfterClose();
    }
  }

  public toggle(options?: MenuOverlayOpenOptions): void {
    if (this.isOpen) {
      this.close({ restoreFocus: true });
    } else {
      this.open(options);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.close({ restoreFocus: false });
    this.disposed = true;
    this.permanentDisposables.dispose();
    this.activeDisposables.dispose();
  }

  private getOwnerDocument(): Document | null {
    return this.menu.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  private resolveReturnFocus(explicit?: HTMLElement | null): HTMLElement | null {
    if (explicit !== undefined) return explicit;
    if (this.trigger) return this.trigger;
    const doc = this.getOwnerDocument();
    const active = doc?.activeElement ?? null;
    if (!active || active === doc?.body || active === doc?.documentElement) return null;
    if (typeof this.menu.contains === 'function' && this.menu.contains(active)) return null;
    const htmlEl = active as HTMLElement;
    return typeof htmlEl.focus === 'function' ? htmlEl : null;
  }

  private getItems(): HTMLElement[] {
    return getEnabledMenuItems(this.menu, this.options.itemSelector ?? DEFAULT_MENU_ITEM_SELECTOR);
  }

  private setRovingFocus(items: HTMLElement[], targetIndex: number): void {
    if (items.length === 0) return;
    const clamped = ((targetIndex % items.length) + items.length) % items.length;
    for (let i = 0; i < items.length; i++) {
      items[i].setAttribute('tabindex', i === clamped ? '0' : '-1');
    }
    focusElementSafely(items[clamped]);
  }

  private focusInitialItem(initialFocus: 'first' | 'last' | HTMLElement): void {
    const items = this.getItems();
    if (items.length === 0) {
      if (!this.menu.hasAttribute('tabindex')) {
        this.menu.setAttribute('tabindex', '-1');
        this.addedMenuTabIndex = true;
      }
      focusElementSafely(this.menu);
      return;
    }

    if (initialFocus === 'last') {
      this.setRovingFocus(items, items.length - 1);
      return;
    }
    if (initialFocus !== 'first') {
      const idx = items.indexOf(initialFocus);
      if (idx !== -1) {
        this.setRovingFocus(items, idx);
        return;
      }
    }
    this.setRovingFocus(items, 0);
  }

  private attachTriggerListeners(): void {
    if (!this.trigger || this.options.openOnTriggerArrow === false) return;
    const onTriggerKeyDown = (ev: Event): void => {
      if (this.disposed) return;
      const keyEv = ev as KeyboardEvent;
      if (keyEv.altKey || keyEv.ctrlKey || keyEv.metaKey) return;
      if (keyEv.key === 'ArrowDown') {
        keyEv.preventDefault();
        if (!this.isOpen) {
          this.open({ initialFocus: 'first' });
        } else {
          this.focusInitialItem('first');
        }
      } else if (keyEv.key === 'ArrowUp') {
        keyEv.preventDefault();
        if (!this.isOpen) {
          this.open({ initialFocus: 'last' });
        } else {
          this.focusInitialItem('last');
        }
      }
    };
    this.trigger.addEventListener('keydown', onTriggerKeyDown);
    this.permanentDisposables.addFn(() => {
      this.trigger?.removeEventListener('keydown', onTriggerKeyDown);
    });
  }

  private attachActiveListeners(): void {
    this.activeDisposables.clear();
    const doc = this.getOwnerDocument();

    const onMenuKeyDown = (ev: Event): void => {
      if (!this.openState) return;
      const keyEv = ev as KeyboardEvent;

      if (keyEv.key === 'Escape') {
        if (this.options.closeOnEscape !== false) {
          keyEv.preventDefault();
          keyEv.stopPropagation();
          this.close({ restoreFocus: true });
        }
        return;
      }

      if (keyEv.key === 'Tab') {
        if (this.options.closeOnTab !== false) {
          this.close({ restoreFocus: true });
        }
        return;
      }

      if (
        keyEv.key !== 'ArrowDown' &&
        keyEv.key !== 'ArrowUp' &&
        keyEv.key !== 'Home' &&
        keyEv.key !== 'End'
      ) {
        return;
      }

      const items = this.getItems();
      if (items.length === 0) return;

      keyEv.preventDefault();
      keyEv.stopPropagation();

      const active = doc?.activeElement as HTMLElement | null;
      const currentIdx = active ? items.indexOf(active) : -1;

      if (keyEv.key === 'Home') {
        this.setRovingFocus(items, 0);
      } else if (keyEv.key === 'End') {
        this.setRovingFocus(items, items.length - 1);
      } else if (keyEv.key === 'ArrowDown') {
        const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % items.length;
        this.setRovingFocus(items, nextIdx);
      } else if (keyEv.key === 'ArrowUp') {
        const prevIdx =
          currentIdx === -1 ? items.length - 1 : (currentIdx - 1 + items.length) % items.length;
        this.setRovingFocus(items, prevIdx);
      }
    };

    const keyTarget: EventTarget = doc ?? this.menu;
    keyTarget.addEventListener('keydown', onMenuKeyDown, true);
    this.activeDisposables.addFn(() =>
      keyTarget.removeEventListener('keydown', onMenuKeyDown, true)
    );

    if (doc && this.options.closeOnOutsideClick !== false) {
      const onPointerDown = (ev: Event): void => {
        if (!this.openState) return;
        const target = ev.target as Node | null;
        if (!target) return;
        if (typeof this.menu.contains === 'function' && this.menu.contains(target)) {
          return;
        }
        if (this.trigger && typeof this.trigger.contains === 'function') {
          if (this.trigger.contains(target)) return;
        }
        this.close({ restoreFocus: false });
      };
      doc.addEventListener('pointerdown', onPointerDown, true);
      this.activeDisposables.addFn(() =>
        doc.removeEventListener('pointerdown', onPointerDown, true)
      );
    }
  }
}
