import { type IDisposable } from '@code-lab/core';
import { getFocusableElements } from './modal-dialog';

export interface PanelFocusToken {
  readonly selector: string | null;
  readonly id: string | null;
  readonly action: string | null;
  readonly mode: string | null;
  readonly tagName: string;
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  readonly selectionDirection: 'forward' | 'backward' | 'none' | null;
}

export interface PanelFocusGuardOptions {
  /** Optional explicit Document reference (defaults to global `document`). */
  readonly document?: Document | null;
  /** Fall back to the first visible focusable element when the exact control is gone. Defaults to `true`. */
  readonly fallbackToFirstFocusable?: boolean;
  /** Pass `{ preventScroll: true }` to `focus()` when supported. Defaults to `true`. */
  readonly preventScroll?: boolean;
}

export interface LiveLogControllerOptions {
  /** Optional accessible name applied via `aria-label` on the log container. */
  readonly ariaLabel?: string;
  /** Whether to auto-scroll the container to the bottom after appending entries. Defaults to `true`. */
  readonly autoScroll?: boolean;
  /** Optional explicit Document reference used when parsing HTML strings. */
  readonly document?: Document | null;
}

export interface LiveLogSyncOptions<T> {
  /** Returns a stable unique key for each entry so incremental appends can be detected. */
  readonly getKey: (entry: T, index: number) => string;
  /** Renders a single log entry into a DOM Node or HTML string. */
  readonly renderEntry: (entry: T, index: number) => Node | string;
  /** Optional empty-state Node or HTML string displayed when `entries` is empty. */
  readonly emptyState?: Node | string | null;
  /** Optional key identifying the active filter/search state; changing it triggers a clean reset. */
  readonly filterKey?: string;
}

export interface LiveLogSyncResult {
  readonly appended: number;
  readonly removed: number;
  readonly reset: boolean;
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeIdSelector(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(id);
  }
  return id.replace(/([^\w-])/g, '\\$1');
}

function isElementFocusableAndVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el || typeof el.focus !== 'function') return false;
  if (el.hasAttribute('disabled') || el.hasAttribute('hidden') || el.hasAttribute('inert')) {
    return false;
  }
  if (typeof el.closest === 'function' && el.closest('[hidden], [inert]')) {
    return false;
  }
  const tabIndexAttr = el.getAttribute('tabindex');
  if (tabIndexAttr !== null && Number(tabIndexAttr) < 0) {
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

function focusSafely(el: HTMLElement, preventScroll: boolean): boolean {
  if (typeof el.focus !== 'function') return false;
  if (preventScroll) {
    try {
      el.focus({ preventScroll: true });
      return true;
    } catch (err) {
      void err;
    }
  }
  try {
    el.focus();
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

function captureSelectionRange(el: HTMLElement): {
  selectionStart: number | null;
  selectionEnd: number | null;
  selectionDirection: 'forward' | 'backward' | 'none' | null;
} {
  const tag = el.tagName ? el.tagName.toUpperCase() : '';
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
    return { selectionStart: null, selectionEnd: null, selectionDirection: null };
  }
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  try {
    const start = typeof input.selectionStart === 'number' ? input.selectionStart : null;
    const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : null;
    const rawDir = input.selectionDirection;
    const dir: 'forward' | 'backward' | 'none' | null =
      rawDir === 'forward' || rawDir === 'backward' || rawDir === 'none' ? rawDir : null;
    return { selectionStart: start, selectionEnd: end, selectionDirection: dir };
  } catch (err) {
    void err;
    return { selectionStart: null, selectionEnd: null, selectionDirection: null };
  }
}

function restoreSelectionRange(el: HTMLElement, token: PanelFocusToken): void {
  if (token.selectionStart === null) return;
  const tag = el.tagName ? el.tagName.toUpperCase() : '';
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  if (typeof input.setSelectionRange !== 'function') return;
  const valueLen = typeof input.value === 'string' ? input.value.length : token.selectionStart;
  const start = Math.max(0, Math.min(token.selectionStart, valueLen));
  const end =
    token.selectionEnd !== null ? Math.max(start, Math.min(token.selectionEnd, valueLen)) : start;
  try {
    if (token.selectionDirection) {
      input.setSelectionRange(start, end, token.selectionDirection);
    } else {
      input.setSelectionRange(start, end);
    }
  } catch (err) {
    void err;
  }
}

function queryFirstVisible(root: ParentNode, selector: string): HTMLElement | null {
  if (typeof root.querySelectorAll !== 'function') {
    const single =
      typeof root.querySelector === 'function'
        ? (root.querySelector(selector) as HTMLElement | null)
        : null;
    return isElementFocusableAndVisible(single) ? single : null;
  }
  try {
    const matches = Array.from(root.querySelectorAll(selector)) as HTMLElement[];
    for (const candidate of matches) {
      if (isElementFocusableAndVisible(candidate)) {
        return candidate;
      }
    }
  } catch (err) {
    void err;
  }
  return null;
}

function findByActionAndMode(
  root: ParentNode,
  action: string,
  mode: string | null
): HTMLElement | null {
  const escapedAction = escapeAttrValue(action);
  if (mode) {
    const escapedMode = escapeAttrValue(mode);
    const compound = queryFirstVisible(
      root,
      `[data-cl-action="${escapedAction}"][data-mode="${escapedMode}"]`
    );
    if (compound) return compound;

    if (typeof root.querySelectorAll === 'function') {
      try {
        const candidates = Array.from(
          root.querySelectorAll(`[data-cl-action="${escapedAction}"]`)
        ) as HTMLElement[];
        for (const candidate of candidates) {
          if (
            candidate.getAttribute('data-mode') === mode &&
            isElementFocusableAndVisible(candidate)
          ) {
            return candidate;
          }
        }
      } catch (err) {
        void err;
      }
    }
  }
  return queryFirstVisible(root, `[data-cl-action="${escapedAction}"]`);
}

function clearContainerChildren(container: HTMLElement): void {
  if (container.childNodes && typeof container.removeChild === 'function') {
    while (container.childNodes.length > 0) {
      container.removeChild(container.childNodes[0]);
    }
    return;
  }
  container.innerHTML = '';
}

function parseContentToNodes(content: Node | string, doc: Document | null): Node[] {
  if (typeof content !== 'string') {
    return [content];
  }
  if (!doc || typeof doc.createElement !== 'function') {
    return [];
  }
  const wrapper = doc.createElement('div');
  wrapper.innerHTML = content;
  const nodes: Node[] = [];
  if (wrapper.childNodes) {
    while (wrapper.childNodes.length > 0) {
      const child = wrapper.childNodes[0];
      if (typeof wrapper.removeChild === 'function') {
        wrapper.removeChild(child);
      } else {
        break;
      }
      nodes.push(child);
    }
  }
  return nodes;
}

/**
 * Captures keyboard focus metadata before a destructive panel DOM re-render and
 * restores focus to the matching control afterward (WCAG 2.2 SC 2.4.3).
 *
 * Matching order:
 *  1. Stable `id`
 *  2. `[data-cl-action]` + `[data-mode]`
 *  3. `[data-cl-action]`
 *  4. First visible focusable element via `getFocusableElements`
 */
export class PanelFocusGuard {
  private readonly options: PanelFocusGuardOptions;
  private capturedToken: PanelFocusToken | null = null;

  public constructor(options: PanelFocusGuardOptions = {}) {
    this.options = options;
  }

  public get lastToken(): PanelFocusToken | null {
    return this.capturedToken;
  }

  private getDocument(scopeRoot?: ParentNode | null): Document | null {
    if (this.options.document) return this.options.document;
    const ownerDoc =
      scopeRoot && 'ownerDocument' in scopeRoot ? (scopeRoot as Node).ownerDocument : null;
    if (ownerDoc) return ownerDoc;
    return typeof document !== 'undefined' ? document : null;
  }

  public capture(
    scopeRoot: ParentNode | null | undefined,
    explicitElement?: HTMLElement | null
  ): PanelFocusToken | null {
    const doc = this.getDocument(scopeRoot);
    const active = (explicitElement ?? doc?.activeElement ?? null) as HTMLElement | null;
    if (!active || (doc && (active === doc.body || active === doc.documentElement))) {
      this.capturedToken = null;
      return null;
    }

    if (
      !explicitElement &&
      scopeRoot &&
      typeof (scopeRoot as Node).contains === 'function' &&
      !(scopeRoot as Node).contains(active)
    ) {
      this.capturedToken = null;
      return null;
    }

    const id = active.getAttribute('id') || active.id || null;
    const action = active.getAttribute('data-cl-action') || null;
    const mode = active.getAttribute('data-mode') || null;
    let selector: string | null = null;
    if (id) {
      selector = `#${escapeIdSelector(id)}`;
    } else if (action && mode) {
      selector = `[data-cl-action="${escapeAttrValue(action)}"][data-mode="${escapeAttrValue(mode)}"]`;
    } else if (action) {
      selector = `[data-cl-action="${escapeAttrValue(action)}"]`;
    }

    const selection = captureSelectionRange(active);
    const token: PanelFocusToken = {
      selector,
      id,
      action,
      mode,
      tagName: active.tagName ? active.tagName.toUpperCase() : '',
      selectionStart: selection.selectionStart,
      selectionEnd: selection.selectionEnd,
      selectionDirection: selection.selectionDirection
    };
    this.capturedToken = token;
    return token;
  }

  public restore(
    targetRoot: ParentNode | null | undefined,
    tokenOverride?: PanelFocusToken | null
  ): HTMLElement | null {
    const token = tokenOverride !== undefined ? tokenOverride : this.capturedToken;
    if (tokenOverride === undefined) {
      this.capturedToken = null;
    }
    if (!token || !targetRoot) {
      return null;
    }

    let match: HTMLElement | null = null;
    if (token.id) {
      match =
        queryFirstVisible(targetRoot, `#${escapeIdSelector(token.id)}`) ??
        queryFirstVisible(targetRoot, `[id="${escapeAttrValue(token.id)}"]`);
    }
    if (!match && token.action) {
      match = findByActionAndMode(targetRoot, token.action, token.mode);
    }
    if (!match && this.options.fallbackToFirstFocusable !== false) {
      const focusables = getFocusableElements(targetRoot);
      match = focusables[0] ?? null;
    }

    if (!match) return null;

    const focused = focusSafely(match, this.options.preventScroll !== false);
    if (!focused) return null;

    restoreSelectionRange(match, token);
    return match;
  }

  public run<T>(
    scopeRoot: ParentNode | null | undefined,
    renderFn: () => T,
    targetRoot?: ParentNode | null | (() => ParentNode | null)
  ): T {
    const token = this.capture(scopeRoot);
    const result = renderFn();
    if (token) {
      const resolvedTarget =
        typeof targetRoot === 'function'
          ? targetRoot()
          : targetRoot !== undefined
            ? targetRoot
            : scopeRoot;
      this.restore(resolvedTarget, token);
    }
    return result;
  }

  public clear(): void {
    this.capturedToken = null;
  }
}

/**
 * Manages a polite `role="log"` live region container (WCAG 2.2 SC 4.1.3).
 *
 * Appends only new entry nodes via `appendChild` instead of rewriting
 * `innerHTML` so assistive technologies announce each new message once, and
 * resets the container cleanly only when cleared, empty, or when the active
 * filter changes.
 */
export class LiveLogController implements IDisposable {
  private readonly options: LiveLogControllerOptions;
  private container: HTMLElement | null = null;
  private renderedKeys: string[] = [];
  private entryNodeCount: number[] = [];
  private showingEmpty = false;
  private lastEmptySignature: string | null = null;
  private lastFilterKey = '';
  private disposed = false;

  public constructor(container?: HTMLElement | null, options: LiveLogControllerOptions = {}) {
    this.options = options;
    if (container) {
      this.attach(container);
    }
  }

  public get element(): HTMLElement | null {
    return this.container;
  }

  public get count(): number {
    return this.renderedKeys.length;
  }

  private getDocument(): Document | null {
    if (this.options.document) return this.options.document;
    if (this.container && this.container.ownerDocument) return this.container.ownerDocument;
    return typeof document !== 'undefined' ? document : null;
  }

  public attach(container: HTMLElement | null): void {
    if (this.disposed) return;
    if (this.container === container && container !== null) {
      this.applyAriaAttributes(container);
      return;
    }
    this.container = container;
    this.renderedKeys = [];
    this.entryNodeCount = [];
    this.showingEmpty = false;
    this.lastEmptySignature = null;
    this.lastFilterKey = '';
    if (container) {
      this.applyAriaAttributes(container);
    }
  }

  private applyAriaAttributes(container: HTMLElement): void {
    if (typeof container.setAttribute !== 'function') return;
    container.setAttribute('role', 'log');
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-relevant', 'additions text');
    if (this.options.ariaLabel) {
      container.setAttribute('aria-label', this.options.ariaLabel);
    }
  }

  private scrollToBottom(): void {
    if (!this.container || this.options.autoScroll === false) return;
    try {
      this.container.scrollTop = this.container.scrollHeight;
    } catch (err) {
      void err;
    }
  }

  public append(content: Node | string, key?: string): number {
    if (this.disposed || !this.container) return 0;
    if (this.showingEmpty) {
      clearContainerChildren(this.container);
      this.showingEmpty = false;
      this.lastEmptySignature = null;
    }
    const nodes = parseContentToNodes(content, this.getDocument());
    let appendedNodes = 0;
    for (const node of nodes) {
      this.container.appendChild(node);
      appendedNodes += 1;
    }
    if (appendedNodes > 0) {
      this.renderedKeys.push(key ?? `entry-${this.renderedKeys.length}`);
      this.entryNodeCount.push(appendedNodes);
      this.scrollToBottom();
    }
    return appendedNodes;
  }

  public clear(emptyState?: Node | string | null): void {
    if (this.disposed || !this.container) return;
    const emptySig =
      emptyState === null || emptyState === undefined
        ? null
        : typeof emptyState === 'string'
          ? emptyState
          : '__node__';

    if (
      this.renderedKeys.length === 0 &&
      this.showingEmpty &&
      emptySig !== null &&
      emptySig !== '__node__' &&
      this.lastEmptySignature === emptySig &&
      this.container.childNodes &&
      this.container.childNodes.length > 0
    ) {
      return;
    }

    clearContainerChildren(this.container);
    this.renderedKeys = [];
    this.entryNodeCount = [];
    this.showingEmpty = false;
    this.lastEmptySignature = null;

    if (emptyState !== null && emptyState !== undefined) {
      const nodes = parseContentToNodes(emptyState, this.getDocument());
      for (const node of nodes) {
        this.container.appendChild(node);
      }
      this.showingEmpty = true;
      this.lastEmptySignature = emptySig;
    }
  }

  public sync<T>(entries: readonly T[], options: LiveLogSyncOptions<T>): LiveLogSyncResult {
    if (this.disposed || !this.container) {
      return { appended: 0, removed: 0, reset: false };
    }

    const filterKey = options.filterKey ?? '';
    if (entries.length === 0) {
      const hadEntries = this.renderedKeys.length > 0 || !this.showingEmpty;
      this.lastFilterKey = filterKey;
      this.clear(options.emptyState ?? null);
      return { appended: 0, removed: 0, reset: hadEntries };
    }

    const newKeys = entries.map((entry, idx) => options.getKey(entry, idx));

    // Check if the container was externally cleared or filter changed.
    const containerHasExpectedNodes =
      !this.showingEmpty &&
      this.renderedKeys.length > 0 &&
      Boolean(this.container.childNodes && this.container.childNodes.length > 0);

    if (containerHasExpectedNodes && filterKey === this.lastFilterKey) {
      // Detect pure incremental append or leading ring-buffer eviction + tail append.
      const prevLen = this.renderedKeys.length;
      const firstNewKey = newKeys[0];
      let shiftCount = -1;

      if (newKeys.length >= prevLen && this.renderedKeys[0] === firstNewKey) {
        shiftCount = 0;
      } else {
        const idxInPrev = this.renderedKeys.indexOf(firstNewKey);
        if (idxInPrev > 0) {
          shiftCount = idxInPrev;
        }
      }

      if (shiftCount >= 0) {
        const overlapLen = prevLen - shiftCount;
        let matchesOverlap = overlapLen > 0 && newKeys.length >= overlapLen;
        if (matchesOverlap) {
          for (let i = 0; i < overlapLen; i += 1) {
            if (this.renderedKeys[shiftCount + i] !== newKeys[i]) {
              matchesOverlap = false;
              break;
            }
          }
        }

        if (matchesOverlap) {
          let removedEntries = 0;
          if (shiftCount > 0) {
            let domNodesToRemove = 0;
            for (let i = 0; i < shiftCount; i += 1) {
              domNodesToRemove += this.entryNodeCount[i] || 1;
            }
            for (let n = 0; n < domNodesToRemove; n += 1) {
              if (this.container.childNodes && this.container.childNodes.length > 0) {
                this.container.removeChild(this.container.childNodes[0]);
              }
            }
            this.renderedKeys.splice(0, shiftCount);
            this.entryNodeCount.splice(0, shiftCount);
            removedEntries = shiftCount;
          }

          let appendedEntries = 0;
          const doc = this.getDocument();
          for (let i = overlapLen; i < entries.length; i += 1) {
            const nodes = parseContentToNodes(options.renderEntry(entries[i], i), doc);
            let nodeCount = 0;
            for (const node of nodes) {
              this.container.appendChild(node);
              nodeCount += 1;
            }
            this.renderedKeys.push(newKeys[i]);
            this.entryNodeCount.push(nodeCount);
            appendedEntries += 1;
          }

          if (appendedEntries > 0) {
            this.scrollToBottom();
          }
          return { appended: appendedEntries, removed: removedEntries, reset: false };
        }
      }
    }

    // Full clean reset (first population, filter/search change, or non-incremental mutation).
    clearContainerChildren(this.container);
    this.renderedKeys = [];
    this.entryNodeCount = [];
    this.showingEmpty = false;
    this.lastEmptySignature = null;
    this.lastFilterKey = filterKey;

    const doc = this.getDocument();
    for (let i = 0; i < entries.length; i += 1) {
      const nodes = parseContentToNodes(options.renderEntry(entries[i], i), doc);
      let nodeCount = 0;
      for (const node of nodes) {
        this.container.appendChild(node);
        nodeCount += 1;
      }
      this.renderedKeys.push(newKeys[i]);
      this.entryNodeCount.push(nodeCount);
    }

    this.scrollToBottom();
    return { appended: entries.length, removed: 0, reset: true };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.container = null;
    this.renderedKeys = [];
    this.entryNodeCount = [];
    this.showingEmpty = false;
    this.lastEmptySignature = null;
    this.lastFilterKey = '';
  }
}
