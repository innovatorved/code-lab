import { type IDisposable } from '@code-lab/core';

export type TablistOrientation = 'horizontal' | 'vertical';

export interface TablistSyncOptions {
  /** Container that holds the `[role="tab"]` elements. */
  readonly container: HTMLElement;
  /** Optional explicit `role="tablist"` element when separate from `container` (e.g. `aria-owns`). */
  readonly tablistElement?: HTMLElement | null;
  /** Optional active tab element. When omitted, inferred from `aria-selected="true"`, `.active`, or first visible tab. */
  readonly activeTab?: HTMLElement | null;
  /** Selector matching tab elements inside `container` (defaults to `'[role="tab"]'`). */
  readonly tabSelector?: string;
  /** Controlled panel element or resolver returning the panel for a given tab. */
  readonly panel?: HTMLElement | null | ((tab: HTMLElement) => HTMLElement | null);
  /** Prefix used when generating missing tab or panel IDs. */
  readonly idPrefix?: string;
  /** When true and `tablistElement` is provided, updates `aria-owns` with the rendered tab IDs. */
  readonly syncAriaOwns?: boolean;
}

export interface TablistControllerOptions {
  /** Container that holds the `[role="tab"]` elements and receives delegated `keydown` events. */
  readonly container: HTMLElement;
  /** Optional explicit `role="tablist"` element when separate from `container`. */
  readonly tablistElement?: HTMLElement | null;
  /** Selector matching tab elements inside `container` (defaults to `'[role="tab"]'`). */
  readonly tabSelector?: string;
  /** Controlled panel element or resolver returning the panel for a given tab. */
  readonly panel?: HTMLElement | null | ((tab: HTMLElement) => HTMLElement | null);
  /** Prefix used when generating missing tab or panel IDs. */
  readonly idPrefix?: string;
  /** Keyboard navigation axis: `'horizontal'` (ArrowLeft/ArrowRight) or `'vertical'` (ArrowUp/ArrowDown). */
  readonly orientation?: TablistOrientation;
  /** Callback invoked when a tab is activated via keyboard navigation (Arrows, Home, End, Enter, Space). */
  readonly onActivate?: (tab: HTMLElement, index: number) => void;
  /** Optional callback invoked when Delete is pressed on a focused tab. */
  readonly onDelete?: (tab: HTMLElement, index: number) => void;
  /** Optional function returning the live container element after re-renders (defaults to `options.container`). */
  readonly getLiveContainer?: () => HTMLElement | null;
  /** Optional function returning the live `tablistElement` after re-renders. */
  readonly getLiveTablistElement?: () => HTMLElement | null;
  /** When true and `tablistElement` is provided, updates `aria-owns` with the rendered tab IDs. */
  readonly syncAriaOwns?: boolean;
}

const DEFAULT_TAB_SELECTOR = '[role="tab"]';

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return false;
  if (el.style && el.style.display === 'none') return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const computed = window.getComputedStyle(el);
      if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) {
        return false;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
  }
  return true;
}

/**
 * Returns all visible, enabled tab elements inside `container`.
 */
export function getVisibleTabElements(
  container: HTMLElement | null | undefined,
  tabSelector: string = DEFAULT_TAB_SELECTOR
): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== 'function') {
    return [];
  }
  const nodes = Array.from(container.querySelectorAll(tabSelector));
  const result: HTMLElement[] = [];
  for (const node of nodes) {
    const el = node as HTMLElement;
    if (isElementVisible(el)) {
      result.push(el);
    }
  }
  return result;
}

function resolvePanel(
  panelOption: TablistSyncOptions['panel'],
  tab: HTMLElement
): HTMLElement | null {
  if (!panelOption) return null;
  if (typeof panelOption === 'function') {
    return panelOption(tab);
  }
  return panelOption;
}

/**
 * Synchronizes WAI-ARIA tablist attributes (`id`, `aria-selected`, roving `tabindex`,
 * `aria-controls`, `aria-owns`, and matching `role="tabpanel"` + `aria-labelledby`).
 */
export function syncTablistAria(options: TablistSyncOptions): HTMLElement | null {
  const {
    container,
    tablistElement = null,
    tabSelector = DEFAULT_TAB_SELECTOR,
    panel = null,
    idPrefix = 'cl-tablist',
    syncAriaOwns = false
  } = options;

  if (!container || typeof container.querySelectorAll !== 'function') {
    return null;
  }

  const allTabs = Array.from(container.querySelectorAll(tabSelector)) as HTMLElement[];
  const visibleTabs = allTabs.filter((tab) => isElementVisible(tab));

  let activeTab: HTMLElement | null = options.activeTab ?? null;
  if (activeTab && !allTabs.includes(activeTab)) {
    activeTab = null;
  }
  if (!activeTab) {
    activeTab =
      visibleTabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ??
      visibleTabs.find((tab) => tab.classList && tab.classList.contains('active')) ??
      visibleTabs[0] ??
      allTabs[0] ??
      null;
  }

  const ownedIds: string[] = [];
  allTabs.forEach((tab, idx) => {
    let tabId = tab.getAttribute('id') || tab.id || '';
    if (!tabId) {
      tabId = `${idPrefix}-tab-${idx}`;
      tab.setAttribute('id', tabId);
    }
    ownedIds.push(tabId);

    const isSelected = tab === activeTab;
    tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    tab.setAttribute('tabindex', isSelected ? '0' : '-1');

    const targetPanel = resolvePanel(panel, tab);
    if (targetPanel) {
      let panelId = targetPanel.getAttribute('id') || targetPanel.id || '';
      if (!panelId) {
        panelId = `${idPrefix}-panel`;
        targetPanel.setAttribute('id', panelId);
      }
      if (targetPanel.getAttribute('role') !== 'tabpanel') {
        targetPanel.setAttribute('role', 'tabpanel');
      }
      tab.setAttribute('aria-controls', panelId);
      if (isSelected) {
        targetPanel.setAttribute('aria-labelledby', tabId);
      }
    }
  });

  if (syncAriaOwns && tablistElement) {
    if (ownedIds.length > 0) {
      tablistElement.setAttribute('aria-owns', ownedIds.join(' '));
    } else {
      tablistElement.removeAttribute('aria-owns');
    }
  }

  return activeTab;
}

/**
 * Reusable WAI-ARIA roving-tabindex tablist controller.
 *
 * Manages Arrow, Home, End, Enter, Space, and optional Delete keyboard navigation,
 * roving `tabindex`, `aria-selected`, `aria-controls`, and matching `role="tabpanel"`
 * + `aria-labelledby` wiring.
 */
export class TablistController implements IDisposable {
  private readonly options: TablistControllerOptions;
  private readonly onKeyDownBound: (event: KeyboardEvent) => void;
  private disposed = false;

  public constructor(options: TablistControllerOptions) {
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

  private getTablistElement(): HTMLElement | null {
    if (this.options.getLiveTablistElement) {
      return this.options.getLiveTablistElement();
    }
    return this.options.tablistElement ?? null;
  }

  public sync(activeTab?: HTMLElement | null): HTMLElement | null {
    if (this.disposed) return null;
    const container = this.getContainer();
    if (!container) return null;
    return syncTablistAria({
      container,
      tablistElement: this.getTablistElement(),
      activeTab,
      tabSelector: this.options.tabSelector,
      panel: this.options.panel,
      idPrefix: this.options.idPrefix,
      syncAriaOwns: this.options.syncAriaOwns
    });
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.disposed) return;
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;

    const tabSelector = this.options.tabSelector ?? DEFAULT_TAB_SELECTOR;
    const currentTab = target.closest(tabSelector) as HTMLElement | null;
    const container = this.getContainer();
    if (!currentTab || !container) return;
    if (typeof container.contains === 'function' && !container.contains(currentTab)) return;

    const tabs = getVisibleTabElements(container, tabSelector);
    if (tabs.length === 0) return;

    const currentIndex = tabs.indexOf(currentTab);
    if (currentIndex < 0) return;

    const orientation = this.options.orientation ?? 'horizontal';
    const nextKey = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    const prevKey = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';

    let targetIndex: number | null = null;
    if (event.key === nextKey) {
      targetIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === prevKey) {
      targetIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = tabs.length - 1;
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (this.options.onActivate) {
        event.preventDefault();
        this.activateTabAt(currentIndex, false);
      }
      return;
    } else if (event.key === 'Delete' && this.options.onDelete) {
      event.preventDefault();
      this.options.onDelete(currentTab, currentIndex);
      return;
    } else {
      return;
    }

    if (targetIndex === null) return;
    event.preventDefault();
    this.activateTabAt(targetIndex, true);
  }

  private activateTabAt(nextIndex: number, focusAfter: boolean): void {
    const tabSelector = this.options.tabSelector ?? DEFAULT_TAB_SELECTOR;
    const container = this.getContainer();
    if (!container) return;
    const tabs = getVisibleTabElements(container, tabSelector);
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;

    this.sync(nextTab);

    if (this.options.onActivate) {
      this.options.onActivate(nextTab, nextIndex);
    } else if (typeof nextTab.click === 'function') {
      nextTab.click();
    }

    if (focusAfter) {
      const liveContainer = this.getContainer();
      const liveTabs = getVisibleTabElements(liveContainer, tabSelector);
      const focusTarget = liveTabs[nextIndex] ?? liveTabs[0] ?? nextTab;
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus();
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
