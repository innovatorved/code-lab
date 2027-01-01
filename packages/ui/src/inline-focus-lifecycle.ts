import { type IDisposable } from '@code-lab/core';
import { getFocusableElements } from './modal-dialog';

export const DEFAULT_IGNORED_INLINE_FOCUS_SELECTORS: readonly string[] = [
  '#cl-inline-diff-container',
  '#cl-modal-slot',
  '#cl-context-menu-slot',
  '#cl-topbar-menu-slot'
];

export const DEFAULT_INLINE_TOOLBAR_SELECTOR = '.codelab-diff-toolbar, .codelab-scm-diff-header';

export interface InlineFocusLifecycleOptions {
  /**
   * Workbench or host container within which trigger elements are captured.
   * Defaults to `ownerDocument.body` when omitted.
   */
  scopeRoot?: ParentNode | null;
  /** Optional dynamic resolver for the scope root. */
  getScopeRoot?: () => ParentNode | null;
  /**
   * CSS selectors for transient or inline containers whose descendants should
   * not be captured as the invoking return-focus trigger.
   */
  ignoredContainerSelectors?: readonly string[];
  /**
   * CSS selector for the inline toolbar element scanned first for initial focus
   * when opening from outside the inline container.
   */
  toolbarSelector?: string;
  /** Optional predicate to further filter captured return-focus triggers. */
  shouldCaptureFocus?: (el: Element) => boolean;
  /**
   * Fallback focus restoration callback invoked on close when the captured
   * trigger is missing, detached, hidden, or unable to receive focus.
   */
  onFallbackRestore?: (previousFocus: HTMLElement | null) => boolean | void;
}

export interface InlineFocusSnapshot {
  hadFocusInside: boolean;
  id: string | null;
  action: string | null;
}

export interface InlineFocusRestoreAfterRenderOptions {
  /** Optional explicit selector to focus when opening from outside the container. */
  initialFocusSelector?: string | null;
  /** Optional toolbar selector override for initial focus lookup. */
  toolbarSelector?: string;
  /**
   * Whether to move initial focus into the container when focus was outside
   * prior to render. Defaults to `true`.
   */
  focusWhenOutside?: boolean;
}

export interface InlineFocusCloseOptions {
  /** Whether to restore focus on close. Defaults to `true`. */
  restoreFocus?: boolean;
}

function focusElementSafely(el: HTMLElement | null): boolean {
  if (!el || typeof el.focus !== 'function') return false;
  if (typeof el.isConnected === 'boolean' && !el.isConnected) return false;
  try {
    el.focus({ preventScroll: true });
    return true;
  } catch (err) {
    void err;
    try {
      el.focus();
      return true;
    } catch (fallbackErr) {
      void fallbackErr;
      return false;
    }
  }
}

function getOwnerDocumentFor(node: Node | ParentNode | null | undefined): Document | null {
  if (node && 'ownerDocument' in node && node.ownerDocument) {
    return node.ownerDocument;
  }
  return typeof document !== 'undefined' ? document : null;
}

function matchesAnyIgnoredSelector(el: Element, selectors: readonly string[]): boolean {
  if (typeof el.closest !== 'function' || selectors.length === 0) {
    return false;
  }
  const combined = selectors.join(', ');
  try {
    return Boolean(el.closest(combined));
  } catch (err) {
    void err;
    for (const sel of selectors) {
      try {
        if (el.closest(sel)) return true;
      } catch (innerErr) {
        void innerErr;
      }
    }
    return false;
  }
}

function isNodeContainedIn(root: ParentNode | null | undefined, target: Node | null): boolean {
  if (!root || !target) return false;
  if (root === target) return true;
  if (typeof root.contains === 'function') {
    try {
      return root.contains(target);
    } catch (err) {
      void err;
      return false;
    }
  }
  return false;
}

function isElementVisibleForReturnFocus(el: HTMLElement, scopeRoot: ParentNode | null): boolean {
  if (typeof el.isConnected === 'boolean' && !el.isConnected) {
    return false;
  }
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('disabled')) {
    return false;
  }
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) {
    return false;
  }
  const doc = getOwnerDocumentFor(el);
  const win = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);

  let current: HTMLElement | null = el;
  while (current) {
    if (current.hidden) return false;
    if (
      typeof current.hasAttribute === 'function' &&
      (current.hasAttribute('hidden') || current.hasAttribute('inert'))
    ) {
      return false;
    }
    if (
      current.style &&
      (current.style.display === 'none' || current.style.visibility === 'hidden')
    ) {
      return false;
    }
    if (win && typeof win.getComputedStyle === 'function') {
      try {
        const style = win.getComputedStyle(current);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) {
          return false;
        }
      } catch (err) {
        void err;
      }
    }
    if (scopeRoot && current === scopeRoot) break;
    current = current.parentElement;
  }
  return true;
}

/**
 * Shared focus lifecycle controller for non-modal inline workspace surfaces
 * (such as `CodeLabDiffEditorManager` comparison diffs and Source Control inline diffs).
 *
 * Guarantees WCAG 2.2 SC 2.4.3 (Focus Order, Level A) without modal focus trapping:
 *  - Captures the invoking trigger inside the workbench scope before opening,
 *    ignoring transient overlays and the inline surface itself.
 *  - Moves initial focus to the first focusable toolbar control on open using
 *    `getFocusableElements` and `focus({ preventScroll: true })` with fallback.
 *  - Preserves focus across `innerHTML` re-renders by matching `id` or
 *    `data-cl-action`, falling back to the first visible focusable control.
 *  - Restores focus on close to the captured trigger if connected and visible,
 *    or delegates to `onFallbackRestore` so focus never drops to `document.body`.
 */
export class InlineFocusLifecycleController implements IDisposable {
  private readonly options: InlineFocusLifecycleOptions;
  private readonly ignoredSelectors: readonly string[];
  private readonly toolbarSelector: string;
  private returnFocusEl: HTMLElement | null = null;
  private disposed = false;

  constructor(options: InlineFocusLifecycleOptions = {}) {
    this.options = options;
    this.ignoredSelectors =
      options.ignoredContainerSelectors ?? DEFAULT_IGNORED_INLINE_FOCUS_SELECTORS;
    this.toolbarSelector = options.toolbarSelector ?? DEFAULT_INLINE_TOOLBAR_SELECTOR;
  }

  public getReturnFocusElement(): HTMLElement | null {
    return this.returnFocusEl;
  }

  public clearReturnFocus(): void {
    this.returnFocusEl = null;
  }

  /**
   * Captures the invoking trigger element before opening an inline surface.
   * When focus is already inside `container` or an ignored overlay slot, the
   * previously captured trigger is preserved unchanged.
   */
  public captureTrigger(
    container?: HTMLElement | null,
    explicitTrigger?: HTMLElement | null
  ): HTMLElement | null {
    if (this.disposed) return null;

    const scopeRoot = this.resolveScopeRoot(container);
    const doc = getOwnerDocumentFor(container ?? scopeRoot);
    const candidate = (explicitTrigger ?? doc?.activeElement ?? null) as Element | null;

    if (!candidate) return this.returnFocusEl;
    if (doc && (candidate === doc.body || candidate === doc.documentElement)) {
      return this.returnFocusEl;
    }
    if (container && isNodeContainedIn(container, candidate)) {
      return this.returnFocusEl;
    }
    if (scopeRoot && !isNodeContainedIn(scopeRoot, candidate)) {
      return this.returnFocusEl;
    }
    if (matchesAnyIgnoredSelector(candidate, this.ignoredSelectors)) {
      return this.returnFocusEl;
    }
    if (this.options.shouldCaptureFocus && !this.options.shouldCaptureFocus(candidate)) {
      return this.returnFocusEl;
    }

    const htmlEl = candidate as HTMLElement;
    if (typeof htmlEl.focus === 'function') {
      this.returnFocusEl = htmlEl;
    }
    return this.returnFocusEl;
  }

  /**
   * Captures which control inside `container` currently holds focus before a
   * destructive DOM re-render (`innerHTML` replacement).
   */
  public captureRenderFocus(container: HTMLElement | null | undefined): InlineFocusSnapshot {
    if (this.disposed || !container) {
      return { hadFocusInside: false, id: null, action: null };
    }
    const doc = getOwnerDocumentFor(container);
    const active = doc?.activeElement as HTMLElement | null;
    if (!active || !isNodeContainedIn(container, active)) {
      return { hadFocusInside: false, id: null, action: null };
    }

    const id = typeof active.id === 'string' && active.id.length > 0 ? active.id : null;
    let action: string | null = null;
    if (typeof active.getAttribute === 'function') {
      const directAction = active.getAttribute('data-cl-action');
      if (directAction) {
        action = directAction;
      } else if (typeof active.closest === 'function') {
        const actionOwner = active.closest('[data-cl-action]');
        if (actionOwner && isNodeContainedIn(container, actionOwner)) {
          action = actionOwner.getAttribute('data-cl-action');
        }
      }
    }

    return {
      hadFocusInside: true,
      id,
      action
    };
  }

  /**
   * Restores focus after `container`'s DOM has been rendered or replaced.
   *
   * - If focus was previously inside `container`, matches the control by `id`
   *   then `data-cl-action`, falling back to the first visible focusable element.
   * - If focus was outside `container` (initial open) and `focusWhenOutside !== false`,
   *   moves focus to the first focusable toolbar control via `getFocusableElements`.
   */
  public restoreAfterRender(
    container: HTMLElement | null | undefined,
    snapshot?: InlineFocusSnapshot | null,
    opts?: InlineFocusRestoreAfterRenderOptions
  ): HTMLElement | null {
    if (this.disposed || !container) return null;

    const allFocusables = getFocusableElements(container);

    if (snapshot?.hadFocusInside) {
      if (snapshot.id) {
        const byId = allFocusables.find((el) => el.id === snapshot.id) ?? null;
        if (byId && focusElementSafely(byId)) {
          return byId;
        }
      }
      if (snapshot.action) {
        const byAction =
          allFocusables.find(
            (el) =>
              typeof el.getAttribute === 'function' &&
              el.getAttribute('data-cl-action') === snapshot.action
          ) ?? null;
        if (byAction && focusElementSafely(byAction)) {
          return byAction;
        }
      }
      if (allFocusables.length > 0 && focusElementSafely(allFocusables[0])) {
        return allFocusables[0];
      }
      return null;
    }

    if (opts?.focusWhenOutside === false) {
      return null;
    }

    if (opts?.initialFocusSelector && typeof container.querySelector === 'function') {
      try {
        const explicit = container.querySelector(opts.initialFocusSelector) as HTMLElement | null;
        if (explicit && allFocusables.includes(explicit) && focusElementSafely(explicit)) {
          return explicit;
        }
      } catch (err) {
        void err;
      }
    }

    const toolbarSel = opts?.toolbarSelector ?? this.toolbarSelector;
    if (toolbarSel && typeof container.querySelector === 'function') {
      try {
        const toolbar = container.querySelector(toolbarSel) as HTMLElement | null;
        if (toolbar) {
          const toolbarFocusables = getFocusableElements(toolbar);
          if (toolbarFocusables.length > 0 && focusElementSafely(toolbarFocusables[0])) {
            return toolbarFocusables[0];
          }
        }
      } catch (err) {
        void err;
      }
    }

    if (allFocusables.length > 0 && focusElementSafely(allFocusables[0])) {
      return allFocusables[0];
    }

    return null;
  }

  /**
   * Restores focus when closing an inline surface.
   * Returns `true` if focus was restored to the captured trigger or via `onFallbackRestore`.
   */
  public restoreOnClose(opts?: InlineFocusCloseOptions): boolean {
    if (this.disposed) return false;
    if (opts?.restoreFocus === false) {
      return false;
    }

    const prevFocus = this.returnFocusEl;
    this.returnFocusEl = null;

    const scopeRoot = this.resolveScopeRoot(prevFocus);
    const doc = getOwnerDocumentFor(prevFocus ?? scopeRoot);

    if (
      prevFocus &&
      (!scopeRoot || isNodeContainedIn(scopeRoot, prevFocus)) &&
      !matchesAnyIgnoredSelector(prevFocus, this.ignoredSelectors) &&
      isElementVisibleForReturnFocus(prevFocus, scopeRoot)
    ) {
      if (focusElementSafely(prevFocus)) {
        const active = doc?.activeElement ?? null;
        const focusLandedOnTrigger =
          !doc || !active || active === prevFocus || isNodeContainedIn(prevFocus, active);
        if (focusLandedOnTrigger && (!doc || active !== doc.body)) {
          return true;
        }
      }
    }

    if (this.options.onFallbackRestore) {
      return this.options.onFallbackRestore(prevFocus) !== false;
    }

    return false;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.returnFocusEl = null;
  }

  private resolveScopeRoot(fallbackNode?: Node | null): ParentNode | null {
    if (typeof this.options.getScopeRoot === 'function') {
      const resolved = this.options.getScopeRoot();
      if (resolved) return resolved;
    }
    if (this.options.scopeRoot) {
      return this.options.scopeRoot;
    }
    const doc = getOwnerDocumentFor(fallbackNode);
    return doc?.body ?? null;
  }
}
