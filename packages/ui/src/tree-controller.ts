import { type IDisposable } from '@code-lab/core';

export interface TreeSyncOptions {
  /** Container that holds the `[role="treeitem"]` elements (typically `role="tree"`). */
  readonly container: HTMLElement;
  /** Optional active treeitem element. When omitted, inferred from `tabindex="0"`, `.is-focused`, `aria-selected="true"`, or first visible item. */
  readonly activeItem?: HTMLElement | null;
  /** Selector matching treeitem elements inside `container` (defaults to `'[role="treeitem"]'`). */
  readonly itemSelector?: string;
  /** When true (default), computes and sets `aria-level`, `aria-setsize`, and `aria-posinset` from nested `role="group"` structure. */
  readonly syncHierarchy?: boolean;
}

export interface TreeControllerOptions {
  /** Container that holds the `[role="treeitem"]` elements and receives delegated `keydown` events. */
  readonly container: HTMLElement;
  /** Selector matching treeitem elements inside `container` (defaults to `'[role="treeitem"]'`). */
  readonly itemSelector?: string;
  /** Optional function returning the live container element after re-renders (defaults to `options.container`). */
  readonly getLiveContainer?: () => HTMLElement | null;
  /** When true (default), `sync()` updates `aria-level`, `aria-setsize`, and `aria-posinset` from nested `role="group"` containers. */
  readonly syncHierarchy?: boolean;
  /** Optional predicate to skip handling specific keyboard events (e.g., `Shift+Arrow` multi-select handled by caller). */
  readonly shouldHandleKeyDown?: (event: KeyboardEvent, item: HTMLElement) => boolean;
  /** Callback invoked when focus moves to a treeitem via keyboard navigation. */
  readonly onFocusChange?: (item: HTMLElement, index: number) => void;
  /** Callback invoked when `ArrowRight` is pressed on a collapsed treeitem (`aria-expanded="false"`). */
  readonly onExpand?: (item: HTMLElement, index: number) => void;
  /** Callback invoked when `ArrowLeft` is pressed on an expanded treeitem (`aria-expanded="true"`). */
  readonly onCollapse?: (item: HTMLElement, index: number) => void;
  /** Callback invoked when `Enter` or `Space` is pressed on a focused treeitem. */
  readonly onActivate?: (item: HTMLElement, index: number, event: KeyboardEvent) => void;
  /** Optional extractor returning the searchable text label for first-character typeahead (defaults to trimmed `textContent`). */
  readonly getItemLabel?: (item: HTMLElement) => string;
}

const DEFAULT_TREEITEM_SELECTOR = '[role="treeitem"]';

function isElementHiddenOrDisabled(el: HTMLElement): boolean {
  if (el.hidden) return true;
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return true;
  if (el.style && el.style.display === 'none') return true;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const computed = window.getComputedStyle(el);
      if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) {
        return true;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
  }
  return false;
}

function isTreeItemVisible(el: HTMLElement, container: HTMLElement): boolean {
  let cursor: HTMLElement | null = el;
  while (cursor && cursor !== container) {
    if (isElementHiddenOrDisabled(cursor)) {
      return false;
    }
    cursor = cursor.parentElement;
  }
  return true;
}

/**
 * Returns all visible, enabled treeitem elements inside `container` in DOM order.
 */
export function getVisibleTreeItems(
  container: HTMLElement | null | undefined,
  itemSelector: string = DEFAULT_TREEITEM_SELECTOR
): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== 'function') {
    return [];
  }
  const nodes = Array.from(container.querySelectorAll(itemSelector));
  const result: HTMLElement[] = [];
  for (const node of nodes) {
    const el = node as HTMLElement;
    if (isTreeItemVisible(el, container)) {
      result.push(el);
    }
  }
  return result;
}

function getElementChildren(parent: HTMLElement): HTMLElement[] {
  const raw =
    parent.children && parent.children.length > 0
      ? Array.from(parent.children)
      : Array.isArray((parent as unknown as { childNodes?: unknown[] }).childNodes)
        ? ((parent as unknown as { childNodes: unknown[] }).childNodes.filter((n) =>
            Boolean(n && typeof (n as HTMLElement).getAttribute === 'function')
          ) as HTMLElement[])
        : [];
  return raw as HTMLElement[];
}

function collectDirectTreeItemsInScope(scope: HTMLElement): HTMLElement[] {
  const items: HTMLElement[] = [];
  const visit = (parent: HTMLElement): void => {
    for (const child of getElementChildren(parent)) {
      const role = child.getAttribute('role');
      if (role === 'treeitem') {
        items.push(child);
      } else if (role === 'group') {
        // Nested group belongs to a child level; skip here.
        continue;
      } else {
        visit(child);
      }
    }
  };
  visit(scope);
  return items;
}

function collectDirectChildGroups(scope: HTMLElement): HTMLElement[] {
  const groups: HTMLElement[] = [];
  const visit = (parent: HTMLElement): void => {
    for (const child of getElementChildren(parent)) {
      const role = child.getAttribute('role');
      if (role === 'group') {
        groups.push(child);
      } else if (role === 'treeitem') {
        // In case a group is nested inside a treeitem container.
        visit(child);
      } else {
        visit(child);
      }
    }
  };
  visit(scope);
  return groups;
}

function syncScopeHierarchy(scope: HTMLElement, level: number): void {
  const directItems = collectDirectTreeItemsInScope(scope);
  const setSize = directItems.length;
  for (let i = 0; i < setSize; i++) {
    const item = directItems[i];
    item.setAttribute('aria-level', String(level));
    item.setAttribute('aria-setsize', String(setSize));
    item.setAttribute('aria-posinset', String(i + 1));
  }
  const childGroups = collectDirectChildGroups(scope);
  for (const group of childGroups) {
    syncScopeHierarchy(group, level + 1);
  }
}

function getTreeItemLevel(item: HTMLElement, container: HTMLElement): number {
  const raw = Number(item.getAttribute('aria-level'));
  if (Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  let level = 1;
  let cursor = item.parentElement;
  while (cursor && cursor !== container) {
    if (cursor.getAttribute('role') === 'group') {
      level++;
    }
    cursor = cursor.parentElement;
  }
  return level;
}

function isEditableEventTarget(target: HTMLElement): boolean {
  const tag = target.tagName ? String(target.tagName).toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return false;
}

/**
 * Synchronizes WAI-ARIA tree attributes (`aria-level`, `aria-setsize`, `aria-posinset`,
 * and roving `tabindex`) across `[role="treeitem"]` elements in `container`.
 */
export function syncTreeAria(options: TreeSyncOptions): HTMLElement | null {
  const { container, itemSelector = DEFAULT_TREEITEM_SELECTOR, syncHierarchy = true } = options;

  if (!container || typeof container.querySelectorAll !== 'function') {
    return null;
  }

  if (syncHierarchy) {
    const hasGroups = Boolean(container.querySelector('[role="group"]'));
    if (hasGroups) {
      syncScopeHierarchy(container, 1);
    } else {
      const topItems = Array.from(container.querySelectorAll(itemSelector)) as HTMLElement[];
      const hasExplicitLevels = topItems.some((item) => item.hasAttribute('aria-level'));
      if (!hasExplicitLevels && topItems.length > 0) {
        for (let i = 0; i < topItems.length; i++) {
          topItems[i].setAttribute('aria-level', '1');
          topItems[i].setAttribute('aria-setsize', String(topItems.length));
          topItems[i].setAttribute('aria-posinset', String(i + 1));
        }
      }
    }
  }

  const allItems = Array.from(container.querySelectorAll(itemSelector)) as HTMLElement[];
  const visibleItems = allItems.filter((item) => isTreeItemVisible(item, container));

  let activeItem: HTMLElement | null = options.activeItem ?? null;
  if (activeItem && !visibleItems.includes(activeItem)) {
    activeItem = null;
  }
  if (!activeItem) {
    activeItem =
      visibleItems.find((item) => item.getAttribute('tabindex') === '0') ??
      visibleItems.find((item) => item.classList && item.classList.contains('is-focused')) ??
      visibleItems.find((item) => item.getAttribute('aria-selected') === 'true') ??
      visibleItems[0] ??
      allItems[0] ??
      null;
  }

  for (const item of allItems) {
    item.setAttribute('tabindex', item === activeItem ? '0' : '-1');
  }

  return activeItem;
}

/**
 * Reusable WAI-ARIA roving-tabindex tree controller.
 *
 * Manages `ArrowDown`, `ArrowUp`, `ArrowRight`, `ArrowLeft`, `Home`, `End`,
 * `Enter`, `Space`, first-character typeahead, roving `tabindex`, and nested
 * `role="group"` ARIA hierarchy attributes.
 */
export class TreeController implements IDisposable {
  private readonly options: TreeControllerOptions;
  private readonly onKeyDownBound: (event: KeyboardEvent) => void;
  private disposed = false;

  public constructor(options: TreeControllerOptions) {
    this.options = options;
    this.onKeyDownBound = (event: KeyboardEvent): void => {
      this.handleKeyDown(event);
    };
    if (typeof this.options.container.addEventListener === 'function') {
      this.options.container.addEventListener('keydown', this.onKeyDownBound);
    }
    this.sync();
  }

  private getContainer(): HTMLElement | null {
    if (this.options.getLiveContainer) {
      return this.options.getLiveContainer() ?? this.options.container;
    }
    return this.options.container;
  }

  public getVisibleItems(): HTMLElement[] {
    const container = this.getContainer();
    if (!container) return [];
    return getVisibleTreeItems(container, this.options.itemSelector ?? DEFAULT_TREEITEM_SELECTOR);
  }

  public sync(activeItem?: HTMLElement | null): HTMLElement | null {
    if (this.disposed) return null;
    const container = this.getContainer();
    if (!container) return null;
    return syncTreeAria({
      container,
      activeItem,
      itemSelector: this.options.itemSelector,
      syncHierarchy: this.options.syncHierarchy
    });
  }

  public focusItem(item: HTMLElement | null): boolean {
    if (this.disposed || !item) return false;
    const items = this.getVisibleItems();
    const index = items.indexOf(item);
    if (index < 0) return false;
    this.sync(item);
    if (typeof item.focus === 'function') {
      item.focus();
    }
    if (this.options.onFocusChange) {
      this.options.onFocusChange(item, index);
    }
    return true;
  }

  private getItemLabel(item: HTMLElement): string {
    if (this.options.getItemLabel) {
      return this.options.getItemLabel(item).trim().toLowerCase();
    }
    return String(item.textContent || '')
      .trim()
      .toLowerCase();
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.disposed || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    if (isEditableEventTarget(target)) return;

    const itemSelector = this.options.itemSelector ?? DEFAULT_TREEITEM_SELECTOR;
    const currentItem = target.closest(itemSelector) as HTMLElement | null;
    const container = this.getContainer();
    if (!currentItem || !container) return;
    if (typeof container.contains === 'function' && !container.contains(currentItem)) return;

    if (this.options.shouldHandleKeyDown && !this.options.shouldHandleKeyDown(event, currentItem)) {
      return;
    }

    const items = getVisibleTreeItems(container, itemSelector);
    if (items.length === 0) return;

    const currentIndex = items.indexOf(currentItem);
    if (currentIndex < 0) return;

    const key = event.key;

    if (key === 'ArrowDown') {
      event.preventDefault();
      const nextIndex = Math.min(items.length - 1, currentIndex + 1);
      if (nextIndex !== currentIndex) {
        this.focusItem(items[nextIndex]);
      }
      return;
    }

    if (key === 'ArrowUp') {
      event.preventDefault();
      const prevIndex = Math.max(0, currentIndex - 1);
      if (prevIndex !== currentIndex) {
        this.focusItem(items[prevIndex]);
      }
      return;
    }

    if (key === 'Home') {
      event.preventDefault();
      this.focusItem(items[0]);
      return;
    }

    if (key === 'End') {
      event.preventDefault();
      this.focusItem(items[items.length - 1]);
      return;
    }

    if (key === 'ArrowRight') {
      const expanded = currentItem.getAttribute('aria-expanded');
      if (expanded === 'false') {
        event.preventDefault();
        if (this.options.onExpand) {
          this.options.onExpand(currentItem, currentIndex);
        } else if (typeof currentItem.click === 'function') {
          currentItem.click();
        }
        return;
      }
      if (expanded === 'true') {
        event.preventDefault();
        const currentLevel = getTreeItemLevel(currentItem, container);
        const nextItem = items[currentIndex + 1];
        if (nextItem && getTreeItemLevel(nextItem, container) > currentLevel) {
          this.focusItem(nextItem);
        }
        return;
      }
      return;
    }

    if (key === 'ArrowLeft') {
      const expanded = currentItem.getAttribute('aria-expanded');
      if (expanded === 'true') {
        event.preventDefault();
        if (this.options.onCollapse) {
          this.options.onCollapse(currentItem, currentIndex);
        } else if (typeof currentItem.click === 'function') {
          currentItem.click();
        }
        return;
      }
      const currentLevel = getTreeItemLevel(currentItem, container);
      if (currentLevel > 1) {
        for (let i = currentIndex - 1; i >= 0; i--) {
          if (getTreeItemLevel(items[i], container) < currentLevel) {
            event.preventDefault();
            this.focusItem(items[i]);
            return;
          }
        }
      }
      return;
    }

    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (this.options.onActivate) {
        this.options.onActivate(currentItem, currentIndex, event);
      } else if (typeof currentItem.click === 'function') {
        currentItem.click();
      }
      return;
    }

    // First-character typeahead for printable single characters
    if (key.length === 1 && key.trim().length === 1) {
      const needle = key.toLowerCase();
      for (let offset = 1; offset <= items.length; offset++) {
        const idx = (currentIndex + offset) % items.length;
        const label = this.getItemLabel(items[idx]);
        if (label.startsWith(needle)) {
          event.preventDefault();
          this.focusItem(items[idx]);
          return;
        }
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof this.options.container.removeEventListener === 'function') {
      this.options.container.removeEventListener('keydown', this.onKeyDownBound);
    }
  }
}
