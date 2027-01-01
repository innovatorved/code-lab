import { DisposableStore, type IDisposable } from '@code-lab/core';

export type ModalDialogCloseReason = 'escape' | 'backdrop';

export interface ModalDialogOptions {
  /**
   * Optional custom focus restoration handler invoked when the dialog closes
   * with `restoreFocus !== false`. Return `true` if focus was handled; otherwise
   * the controller falls back to focusing the previously captured element.
   */
  onRestoreFocus?: (previousFocus: HTMLElement | null) => boolean | void;
  /**
   * Optional guard/handler invoked when the user requests dismissal via Escape
   * (`cancel`) or backdrop click. Return `false` to prevent the controller from
   * closing the dialog (for example, when closing is blocked or already handled).
   */
  onRequestClose?: (reason: ModalDialogCloseReason) => boolean | void;
  /** Optional callback invoked after the dialog finishes closing and cleanup. */
  onAfterClose?: () => void;
  /** Whether clicking the backdrop outside the dialog dismisses it. Defaults to `true`. */
  closeOnBackdropClick?: boolean;
  /** Whether pressing Escape dismisses the dialog. Defaults to `true`. */
  closeOnEscape?: boolean;
  /**
   * Optional predicate determining whether the currently focused element should
   * be captured as the return-focus target before opening.
   */
  shouldCaptureFocus?: (el: Element) => boolean;
  /**
   * Optional custom backdrop click detector (useful for full-viewport dialogs
   * whose outer `<dialog>` fills the viewport around an inner card).
   */
  isBackdropClick?: (event: MouseEvent, dialog: HTMLDialogElement) => boolean;
  /**
   * Optional ancestor boundary when marking background sibling roots `inert`
   * in the non-`showModal()` fallback path. Defaults to `dialog.ownerDocument.body`.
   */
  inertScopeRoot?: HTMLElement | null;
}

export interface ModalDialogOpenOptions {
  /** Explicit return-focus element overriding `document.activeElement` capture. */
  returnFocusEl?: HTMLElement | null;
  /** Element or CSS selector inside the dialog to focus after opening. */
  initialFocus?: HTMLElement | string | null;
}

export interface ModalDialogCloseOptions {
  /** Whether to restore focus to the triggering element on close. Defaults to `true`. */
  restoreFocus?: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])'
].join(',');

export interface InertScopeHandle {
  restore(): void;
}

export interface ApplyInertOptions {
  /** Ancestor boundary when marking background sibling roots `inert`. Defaults to `ownerDocument.body`. */
  scopeRoot?: HTMLElement | null;
  /** Optional predicate returning `true` for sibling elements that should NOT be marked `inert`. */
  exclude?: (element: HTMLElement) => boolean;
}

export type OverlayFocusCloseReason = 'escape' | 'programmatic';

export interface OverlayFocusOptions {
  /** Whether to trap `Tab` and `Shift+Tab` inside the overlay while active. Defaults to `true`. */
  trapFocus?: boolean;
  /** Whether to mark background sibling roots `inert` while active. Defaults to `false`. */
  inertBackground?: boolean;
  /** Ancestor boundary when marking background sibling roots `inert`. Defaults to `ownerDocument.body`. */
  inertScopeRoot?: HTMLElement | null;
  /** Optional predicate returning `true` for sibling elements that should NOT be marked `inert`. */
  inertExclude?: (element: HTMLElement) => boolean;
  /** Whether pressing Escape requests closing the overlay. Defaults to `true`. */
  closeOnEscape?: boolean;
  /**
   * Optional guard/handler invoked when Escape is pressed. Return `false` to prevent
   * the controller from calling `deactivate({ restoreFocus: true })` directly.
   */
  onRequestClose?: (reason: OverlayFocusCloseReason) => boolean | void;
  /**
   * Optional custom focus restoration handler invoked when deactivating with `restoreFocus !== false`.
   * Return `true` if focus was handled.
   */
  onRestoreFocus?: (previousFocus: HTMLElement | null) => boolean | void;
  /** Optional callback invoked after deactivation finishes. */
  onAfterClose?: () => void;
  /**
   * Optional predicate determining whether `document.activeElement` should be
   * captured as the return-focus target before activating.
   */
  shouldCaptureFocus?: (el: Element) => boolean;
}

export interface OverlayFocusActivateOptions {
  /** Explicit return-focus element overriding `document.activeElement` capture. */
  returnFocusEl?: HTMLElement | null;
  /** Element or CSS selector inside the overlay to focus after activating. */
  initialFocus?: HTMLElement | string | null;
}

export interface OverlayFocusDeactivateOptions {
  /** Whether to restore focus to the captured element on deactivate. Defaults to `true`. */
  restoreFocus?: boolean;
}

interface InertSnapshot {
  element: HTMLElement;
  hadInertAttr: boolean;
  prevInertProp: boolean;
}

/**
 * Marks all sibling subtrees between `overlay` and `options.scopeRoot` (defaulting to
 * `overlay.ownerDocument.body`) as `inert` and returns a handle that restores prior state.
 */
export function applyInertToBackground(
  overlay: HTMLElement,
  options: ApplyInertOptions = {}
): InertScopeHandle {
  const snapshots: InertSnapshot[] = [];
  const doc = overlay.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const scopeRoot = options.scopeRoot ?? doc?.body ?? null;

  if (scopeRoot) {
    let current: HTMLElement | null = overlay;
    while (current && current !== scopeRoot) {
      const parent: HTMLElement | null = current.parentElement;
      if (!parent) break;
      const children = parent.children ? Array.from(parent.children) : [];
      for (const child of children) {
        if (child === current) continue;
        const sibling = child as HTMLElement;
        if (!sibling || typeof sibling.setAttribute !== 'function') continue;
        if (options.exclude && options.exclude(sibling)) continue;
        const hadInertAttr = sibling.hasAttribute('inert');
        const prevInertProp = Boolean((sibling as HTMLElement & { inert?: boolean }).inert);
        if (hadInertAttr && prevInertProp) continue;
        snapshots.push({ element: sibling, hadInertAttr, prevInertProp });
        try {
          (sibling as HTMLElement & { inert?: boolean }).inert = true;
        } catch (err) {
          void err;
        }
        sibling.setAttribute('inert', '');
      }
      if (parent === scopeRoot) break;
      current = parent;
    }
  }

  let restored = false;
  return {
    restore(): void {
      if (restored) return;
      restored = true;
      for (const snap of snapshots) {
        try {
          (snap.element as HTMLElement & { inert?: boolean }).inert = snap.prevInertProp;
        } catch (err) {
          void err;
        }
        if (!snap.hadInertAttr) {
          snap.element.removeAttribute('inert');
        }
      }
      snapshots.length = 0;
    }
  };
}

function handleTabFocusTrap(
  keyEv: KeyboardEvent,
  container: HTMLElement,
  doc: Document | null,
  onAddedTabIndex: () => void
): void {
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    keyEv.preventDefault();
    if (!container.hasAttribute('tabindex')) {
      container.setAttribute('tabindex', '-1');
      onAddedTabIndex();
    }
    focusElementSafely(container);
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const activeEl = doc?.activeElement as HTMLElement | null;
  const insideContainer = Boolean(
    activeEl && typeof container.contains === 'function' && container.contains(activeEl)
  );

  if (focusables.length === 1) {
    keyEv.preventDefault();
    focusElementSafely(first);
    return;
  }

  if (keyEv.shiftKey) {
    if (!insideContainer || activeEl === first || activeEl === container) {
      keyEv.preventDefault();
      focusElementSafely(last);
    }
  } else if (!insideContainer || activeEl === last) {
    keyEv.preventDefault();
    focusElementSafely(first);
  }
}

function isElementVisibleForFocus(el: HTMLElement): boolean {
  if (el.hasAttribute('hidden') || el.hasAttribute('inert')) {
    return false;
  }
  if (typeof el.closest === 'function' && el.closest('[hidden], [inert]')) {
    return false;
  }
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

const FOCUSABLE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY', 'IFRAME']);

function isPotentiallyFocusableElement(el: HTMLElement): boolean {
  const tag = el.tagName ? el.tagName.toUpperCase() : '';
  if (FOCUSABLE_TAGS.has(tag)) {
    if (tag === 'INPUT' && el.getAttribute('type') === 'hidden') return false;
    return true;
  }
  if ((tag === 'A' || tag === 'AREA') && el.hasAttribute('href')) return true;
  if (el.hasAttribute('tabindex')) return true;
  const ce = el.getAttribute('contenteditable');
  if (ce !== null && ce !== 'false') return true;
  return false;
}

function collectElementDescendants(root: ParentNode, out: HTMLElement[]): void {
  const children = (root as { children?: ArrayLike<Element> }).children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as HTMLElement;
    if (!child) continue;
    if (isPotentiallyFocusableElement(child)) {
      out.push(child);
    }
    collectElementDescendants(child, out);
  }
}

/**
 * Returns all currently focusable, visible descendant elements within `root`.
 */
export function getFocusableElements(root: ParentNode | null | undefined): HTMLElement[] {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return [];
  }
  let candidates: HTMLElement[] = [];
  try {
    candidates = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)) as HTMLElement[];
  } catch (err) {
    void err;
    candidates = [];
  }
  if (candidates.length === 0) {
    collectElementDescendants(root, candidates);
  }
  const result: HTMLElement[] = [];
  for (const el of candidates) {
    if (!el || typeof el.focus !== 'function') continue;
    if (el.hasAttribute('disabled')) continue;
    const tabIndexAttr = el.getAttribute('tabindex');
    if (tabIndexAttr !== null && Number(tabIndexAttr) < 0) continue;
    if (!isElementVisibleForFocus(el)) continue;
    result.push(el);
  }
  return result;
}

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

/**
 * Shared native `<dialog>.showModal()` controller used across the CodeLab
 * workbench, `SettingsDialogController`, and Cloud IDE landing overlay.
 *
 * Guarantees:
 *  - Native `<dialog>.showModal()` top-layer modality when supported.
 *  - Full WCAG 2.2 Level A fallback when `showModal()` is unavailable or throws:
 *    sets `role="dialog"` (preserving `role="alertdialog"`), `aria-modal="true"`,
 *    marks sibling background roots `inert`, traps `Tab`/`Shift+Tab`, and handles `Escape`.
 *  - Keyboard `Tab`/`Shift+Tab` wrapping inside the active dialog.
 *  - Bounding-rect backdrop click dismissal with pointerdown drag-out guard.
 *  - Deterministic focus capture before open and focus restoration on close.
 */
export class ModalDialogController implements IDisposable {
  private readonly dialog: HTMLDialogElement;
  private readonly options: ModalDialogOptions;
  private readonly activeDisposables = new DisposableStore();
  private returnFocusEl: HTMLElement | null = null;
  private openSessionActive = false;
  private usingFallback = false;
  private pendingRestoreFocus = true;
  private lastPointerDownTarget: EventTarget | null = null;
  private pointerDownWasBackdrop = false;
  private inertHandle: InertScopeHandle | null = null;
  private fallbackAddedRole = false;
  private fallbackHadAriaModal = false;
  private fallbackPrevAriaModal: string | null = null;
  private fallbackAddedTabIndex = false;
  private disposed = false;

  constructor(dialog: HTMLDialogElement, options: ModalDialogOptions = {}) {
    this.dialog = dialog;
    this.options = options;
  }

  public get isOpen(): boolean {
    return Boolean(this.dialog.open || this.dialog.hasAttribute('open'));
  }

  public get isUsingFallback(): boolean {
    return this.usingFallback;
  }

  public getReturnFocusElement(): HTMLElement | null {
    return this.returnFocusEl;
  }

  public open(options?: ModalDialogOpenOptions): void {
    if (this.disposed) return;

    const alreadyOpen = this.openSessionActive && this.isOpen;
    if (!alreadyOpen) {
      this.returnFocusEl = this.resolveReturnFocus(options?.returnFocusEl);
      this.pendingRestoreFocus = true;
      this.openSessionActive = true;
      this.usingFallback = false;
      this.lastPointerDownTarget = null;
      this.pointerDownWasBackdrop = false;

      let openedNatively = false;
      if (typeof this.dialog.showModal === 'function') {
        try {
          if (!this.dialog.open) {
            this.dialog.showModal();
          }
          openedNatively = true;
        } catch (err) {
          void err;
          openedNatively = false;
        }
      }

      if (!openedNatively) {
        this.enterFallbackMode();
      }

      this.attachActiveListeners();
    } else if (options && options.returnFocusEl !== undefined) {
      this.returnFocusEl = options.returnFocusEl;
    }

    this.applyInitialFocus(options?.initialFocus);
  }

  public close(options?: ModalDialogCloseOptions): void {
    if (this.disposed) return;
    const restoreFocus = options?.restoreFocus !== false;
    this.pendingRestoreFocus = restoreFocus;

    if (!this.openSessionActive && !this.isOpen) {
      return;
    }

    if (!this.usingFallback && typeof this.dialog.close === 'function' && this.dialog.open) {
      try {
        this.dialog.close();
      } catch (err) {
        void err;
        this.dialog.removeAttribute('open');
      }
      // Some minimal/mock DOMs implement `close()` without firing a synchronous `close` event.
      if (this.openSessionActive) {
        this.finalizeClose(restoreFocus);
      }
      return;
    }

    this.dialog.removeAttribute('open');
    this.finalizeClose(restoreFocus);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeDisposables.dispose();
    this.exitFallbackMode();
    this.openSessionActive = false;
    this.returnFocusEl = null;
    this.lastPointerDownTarget = null;
    this.pointerDownWasBackdrop = false;
  }

  private getOwnerDocument(): Document | null {
    return this.dialog.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  private resolveReturnFocus(explicit?: HTMLElement | null): HTMLElement | null {
    if (explicit !== undefined) {
      return explicit;
    }
    const doc = this.getOwnerDocument();
    const active = doc?.activeElement ?? null;
    if (!active) return null;
    if (active === doc?.body || active === doc?.documentElement) return null;
    if (typeof this.dialog.contains === 'function' && this.dialog.contains(active)) return null;
    if (this.options.shouldCaptureFocus && !this.options.shouldCaptureFocus(active)) return null;
    const htmlEl = active as HTMLElement;
    return typeof htmlEl.focus === 'function' ? htmlEl : null;
  }

  private enterFallbackMode(): void {
    this.usingFallback = true;

    const existingRole = this.dialog.getAttribute('role');
    if (existingRole !== 'alertdialog' && existingRole !== 'dialog') {
      this.dialog.setAttribute('role', 'dialog');
      this.fallbackAddedRole = true;
    } else {
      this.fallbackAddedRole = false;
    }

    this.fallbackHadAriaModal = this.dialog.hasAttribute('aria-modal');
    this.fallbackPrevAriaModal = this.dialog.getAttribute('aria-modal');
    this.dialog.setAttribute('aria-modal', 'true');
    this.dialog.setAttribute('open', '');

    this.applyBackgroundInert();
  }

  private exitFallbackMode(): void {
    if (!this.usingFallback) return;
    this.usingFallback = false;

    this.restoreBackgroundInert();

    if (this.fallbackAddedRole) {
      this.dialog.removeAttribute('role');
      this.fallbackAddedRole = false;
    }
    if (this.fallbackHadAriaModal && this.fallbackPrevAriaModal !== null) {
      this.dialog.setAttribute('aria-modal', this.fallbackPrevAriaModal);
    } else if (!this.fallbackHadAriaModal) {
      this.dialog.removeAttribute('aria-modal');
    }
    this.fallbackHadAriaModal = false;
    this.fallbackPrevAriaModal = null;

    if (this.fallbackAddedTabIndex) {
      this.dialog.removeAttribute('tabindex');
      this.fallbackAddedTabIndex = false;
    }
  }

  private applyBackgroundInert(): void {
    this.restoreBackgroundInert();
    this.inertHandle = applyInertToBackground(this.dialog, {
      scopeRoot: this.options.inertScopeRoot
    });
  }

  private restoreBackgroundInert(): void {
    if (this.inertHandle) {
      this.inertHandle.restore();
      this.inertHandle = null;
    }
  }

  private isEventOutsideDialogBox(event: MouseEvent): boolean {
    if (this.options.isBackdropClick) {
      return this.options.isBackdropClick(event, this.dialog);
    }
    if (event.target !== this.dialog) return false;
    if (typeof this.dialog.getBoundingClientRect !== 'function') return true;
    const rect = this.dialog.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return true;
    const hasCoords =
      typeof event.clientX === 'number' &&
      typeof event.clientY === 'number' &&
      (event.clientX !== 0 || event.clientY !== 0);
    if (!hasCoords) return true;
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  private requestClose(reason: ModalDialogCloseReason): void {
    if (reason === 'escape' && this.options.closeOnEscape === false) {
      return;
    }
    if (reason === 'backdrop' && this.options.closeOnBackdropClick === false) {
      return;
    }
    if (this.options.onRequestClose) {
      const allowed = this.options.onRequestClose(reason);
      if (allowed === false) return;
    }
    this.close({ restoreFocus: true });
  }

  private attachActiveListeners(): void {
    this.activeDisposables.clear();
    const doc = this.getOwnerDocument();

    const onCancel = (ev: Event): void => {
      ev.preventDefault();
      this.requestClose('escape');
    };
    this.dialog.addEventListener('cancel', onCancel);
    this.activeDisposables.addFn(() => this.dialog.removeEventListener('cancel', onCancel));

    const onClose = (): void => {
      if (this.openSessionActive) {
        this.finalizeClose(this.pendingRestoreFocus);
      }
    };
    this.dialog.addEventListener('close', onClose);
    this.activeDisposables.addFn(() => this.dialog.removeEventListener('close', onClose));

    const onPointerDown = (ev: Event): void => {
      const mouseEv = ev as MouseEvent;
      this.lastPointerDownTarget = mouseEv.target ?? null;
      this.pointerDownWasBackdrop = this.isEventOutsideDialogBox(mouseEv);
    };
    this.dialog.addEventListener('pointerdown', onPointerDown);
    this.activeDisposables.addFn(() =>
      this.dialog.removeEventListener('pointerdown', onPointerDown)
    );

    const onClick = (ev: Event): void => {
      const mouseEv = ev as MouseEvent;
      const prevTarget = this.lastPointerDownTarget;
      const startedOnBackdrop = this.pointerDownWasBackdrop;
      this.lastPointerDownTarget = null;
      this.pointerDownWasBackdrop = false;

      if (this.options.closeOnBackdropClick === false) return;
      if (!this.isEventOutsideDialogBox(mouseEv)) return;
      // Guard against dragging from inside the dialog and releasing on the backdrop.
      if (prevTarget !== null && !startedOnBackdrop) return;

      this.requestClose('backdrop');
    };
    this.dialog.addEventListener('click', onClick);
    this.activeDisposables.addFn(() => this.dialog.removeEventListener('click', onClick));

    const onKeyDown = (ev: Event): void => {
      if (!this.openSessionActive || !this.isOpen) return;
      const keyEv = ev as KeyboardEvent;

      if (keyEv.key === 'Escape') {
        if (this.usingFallback) {
          keyEv.preventDefault();
          keyEv.stopPropagation();
          this.requestClose('escape');
        }
        return;
      }

      if (keyEv.key !== 'Tab') return;

      handleTabFocusTrap(keyEv, this.dialog, doc, () => {
        this.fallbackAddedTabIndex = true;
      });
    };

    const keyTarget: EventTarget = doc ?? this.dialog;
    keyTarget.addEventListener('keydown', onKeyDown, true);
    this.activeDisposables.addFn(() => keyTarget.removeEventListener('keydown', onKeyDown, true));
  }

  private applyInitialFocus(initialFocus?: HTMLElement | string | null): void {
    let target: HTMLElement | null = null;
    if (typeof initialFocus === 'string') {
      target = this.dialog.querySelector(initialFocus) as HTMLElement | null;
    } else if (initialFocus) {
      target = initialFocus;
    }

    if (target && focusElementSafely(target)) {
      return;
    }

    const doc = this.getOwnerDocument();
    const active = doc?.activeElement ?? null;
    if (active && typeof this.dialog.contains === 'function' && this.dialog.contains(active)) {
      return;
    }

    const autoFocusEl = this.dialog.querySelector('[autofocus]') as HTMLElement | null;
    if (autoFocusEl && focusElementSafely(autoFocusEl)) {
      return;
    }

    const focusables = getFocusableElements(this.dialog);
    if (focusables.length > 0 && focusElementSafely(focusables[0])) {
      return;
    }

    if (!this.dialog.hasAttribute('tabindex')) {
      this.dialog.setAttribute('tabindex', '-1');
      this.fallbackAddedTabIndex = true;
    }
    focusElementSafely(this.dialog);
  }

  private finalizeClose(restoreFocus: boolean): void {
    if (!this.openSessionActive) return;
    this.openSessionActive = false;
    this.activeDisposables.clear();
    this.exitFallbackMode();
    this.lastPointerDownTarget = null;
    this.pointerDownWasBackdrop = false;

    const prevFocus = this.returnFocusEl;
    this.returnFocusEl = null;

    if (restoreFocus) {
      let handled = false;
      if (this.options.onRestoreFocus) {
        handled = this.options.onRestoreFocus(prevFocus) === true;
      }
      if (!handled) {
        focusElementSafely(prevFocus);
      }
    }

    if (this.options.onAfterClose) {
      this.options.onAfterClose();
    }
  }
}

/**
 * Shared overlay focus controller for non-`<dialog>` modal and non-modal surfaces
 * (such as mobile slide-over drawers and popover dialogs).
 *
 * Reuses the same `getFocusableElements`, `applyInertToBackground`, and `Tab`/`Shift+Tab`
 * trapping primitives as `ModalDialogController`.
 */
export class OverlayFocusController implements IDisposable {
  private readonly overlay: HTMLElement;
  private readonly options: OverlayFocusOptions;
  private readonly activeDisposables = new DisposableStore();
  private returnFocusEl: HTMLElement | null = null;
  private active = false;
  private inertHandle: InertScopeHandle | null = null;
  private addedTabIndex = false;
  private disposed = false;

  constructor(overlay: HTMLElement, options: OverlayFocusOptions = {}) {
    this.overlay = overlay;
    this.options = options;
  }

  public get isActive(): boolean {
    return this.active;
  }

  public getOverlayElement(): HTMLElement {
    return this.overlay;
  }

  public getReturnFocusElement(): HTMLElement | null {
    return this.returnFocusEl;
  }

  public activate(options?: OverlayFocusActivateOptions): void {
    if (this.disposed) return;

    if (!this.active) {
      this.returnFocusEl = this.resolveReturnFocus(options?.returnFocusEl);
      this.active = true;

      if (this.options.inertBackground) {
        this.inertHandle = applyInertToBackground(this.overlay, {
          scopeRoot: this.options.inertScopeRoot,
          exclude: this.options.inertExclude
        });
      }

      this.attachActiveListeners();
    } else if (options && options.returnFocusEl !== undefined) {
      this.returnFocusEl = options.returnFocusEl;
    }

    this.applyInitialFocus(options?.initialFocus);
  }

  public deactivate(options?: OverlayFocusDeactivateOptions): void {
    if (this.disposed || !this.active) return;
    const restoreFocus = options?.restoreFocus !== false;

    this.active = false;
    this.activeDisposables.clear();

    if (this.inertHandle) {
      this.inertHandle.restore();
      this.inertHandle = null;
    }

    if (this.addedTabIndex) {
      this.overlay.removeAttribute('tabindex');
      this.addedTabIndex = false;
    }

    const prevFocus = this.returnFocusEl;
    this.returnFocusEl = null;

    if (restoreFocus) {
      let handled = false;
      if (this.options.onRestoreFocus) {
        handled = this.options.onRestoreFocus(prevFocus) === true;
      }
      if (!handled) {
        focusElementSafely(prevFocus);
      }
    }

    if (this.options.onAfterClose) {
      this.options.onAfterClose();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.deactivate({ restoreFocus: false });
    this.disposed = true;
    this.activeDisposables.dispose();
  }

  private getOwnerDocument(): Document | null {
    return this.overlay.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  }

  private resolveReturnFocus(explicit?: HTMLElement | null): HTMLElement | null {
    if (explicit !== undefined) return explicit;
    const doc = this.getOwnerDocument();
    const active = doc?.activeElement ?? null;
    if (!active) return null;
    if (active === doc?.body || active === doc?.documentElement) return null;
    if (typeof this.overlay.contains === 'function' && this.overlay.contains(active)) return null;
    if (this.options.shouldCaptureFocus && !this.options.shouldCaptureFocus(active)) return null;
    const htmlEl = active as HTMLElement;
    return typeof htmlEl.focus === 'function' ? htmlEl : null;
  }

  private attachActiveListeners(): void {
    this.activeDisposables.clear();
    const trapFocus = this.options.trapFocus !== false;
    const closeOnEscape = this.options.closeOnEscape !== false;
    if (!trapFocus && !closeOnEscape) return;

    const doc = this.getOwnerDocument();
    const onKeyDown = (ev: Event): void => {
      if (!this.active) return;
      const keyEv = ev as KeyboardEvent;

      if (keyEv.key === 'Escape' && closeOnEscape) {
        keyEv.preventDefault();
        keyEv.stopPropagation();
        if (this.options.onRequestClose) {
          const allowed = this.options.onRequestClose('escape');
          if (allowed === false) return;
        }
        this.deactivate({ restoreFocus: true });
        return;
      }

      if (keyEv.key === 'Tab' && trapFocus) {
        handleTabFocusTrap(keyEv, this.overlay, doc, () => {
          this.addedTabIndex = true;
        });
      }
    };

    const keyTarget: EventTarget = doc ?? this.overlay;
    keyTarget.addEventListener('keydown', onKeyDown, true);
    this.activeDisposables.addFn(() => keyTarget.removeEventListener('keydown', onKeyDown, true));
  }

  private applyInitialFocus(initialFocus?: HTMLElement | string | null): void {
    let target: HTMLElement | null = null;
    if (typeof initialFocus === 'string') {
      target = this.overlay.querySelector(initialFocus) as HTMLElement | null;
    } else if (initialFocus) {
      target = initialFocus;
    }

    if (target && focusElementSafely(target)) {
      return;
    }

    const doc = this.getOwnerDocument();
    const active = doc?.activeElement ?? null;
    if (active && typeof this.overlay.contains === 'function' && this.overlay.contains(active)) {
      return;
    }

    const autoFocusEl = this.overlay.querySelector('[autofocus]') as HTMLElement | null;
    if (autoFocusEl && focusElementSafely(autoFocusEl)) {
      return;
    }

    const focusables = getFocusableElements(this.overlay);
    if (focusables.length > 0 && focusElementSafely(focusables[0])) {
      return;
    }

    if (!this.overlay.hasAttribute('tabindex')) {
      this.overlay.setAttribute('tabindex', '-1');
      this.addedTabIndex = true;
    }
    focusElementSafely(this.overlay);
  }
}
