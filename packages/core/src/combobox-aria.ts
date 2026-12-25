/**
 * @code-lab/core — DOM-agnostic ARIA 1.2 Combobox Controller.
 *
 * Implements the ARIA 1.2 combobox + listbox + polite status live region
 * pattern (WCAG 2.2 SC 4.1.2 Name, Role, Value & SC 4.1.3 Status Messages)
 * through an abstract element adapter so Layer 0 (`@code-lab/core`) remains
 * 100% free of browser DOM globals.
 */

export interface IAriaElementAdapter {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  setText(text: string): void;
}

export interface ComboboxAriaOptions {
  readonly input: IAriaElementAdapter;
  readonly listbox: IAriaElementAdapter;
  readonly status?: IAriaElementAdapter | null;
  readonly listboxId: string;
  readonly listboxLabel: string;
  readonly idPrefix: string;
  readonly autocomplete?: 'list' | 'inline' | 'both' | 'none';
  readonly itemLabel?: string;
  readonly formatStatus?: (count: number, activeIndex: number, emptyMessage?: string) => string;
}

export interface ComboboxSyncOptions {
  readonly emptyMessage?: string;
  readonly itemLabel?: string;
  readonly announce?: boolean;
  readonly forceAnnounce?: boolean;
}

export interface ComboboxCollapseOptions {
  readonly clearStatus?: boolean;
}

function defaultFormatStatus(count: number, itemLabel: string, emptyMessage?: string): string {
  if (count <= 0) {
    return emptyMessage ?? `No matching ${itemLabel}s found`;
  }
  const noun = count === 1 ? itemLabel : `${itemLabel}s`;
  return `${count} ${noun} available`;
}

export class ComboboxAriaController {
  private readonly _input: IAriaElementAdapter;
  private readonly _listbox: IAriaElementAdapter;
  private readonly _status: IAriaElementAdapter | null;
  private readonly _listboxId: string;
  private readonly _listboxLabel: string;
  private readonly _idPrefix: string;
  private readonly _autocomplete: 'list' | 'inline' | 'both' | 'none';
  private readonly _itemLabel: string;
  private readonly _formatStatus?: (
    count: number,
    activeIndex: number,
    emptyMessage?: string
  ) => string;

  private _isOpen = false;
  private _activeIndex = -1;
  private _activeDescendantId: string | null = null;
  private _lastAnnouncedStatus = '';

  constructor(options: ComboboxAriaOptions) {
    this._input = options.input;
    this._listbox = options.listbox;
    this._status = options.status ?? null;
    this._listboxId = options.listboxId;
    this._listboxLabel = options.listboxLabel;
    this._idPrefix = options.idPrefix;
    this._autocomplete = options.autocomplete ?? 'list';
    this._itemLabel = options.itemLabel ?? 'result';
    this._formatStatus = options.formatStatus;
    this.init();
  }

  get isOpen(): boolean {
    return this._isOpen;
  }

  get activeIndex(): number {
    return this._activeIndex;
  }

  get activeDescendantId(): string | null {
    return this._activeDescendantId;
  }

  get listboxId(): string {
    return this._listboxId;
  }

  /**
   * Initializes ARIA 1.2 combobox, listbox, and polite status attributes.
   * Removes `aria-multiline` from the input so `role="combobox"` satisfies
   * axe-core `aria-allowed-attr` cleanly (e.g. on `<textarea>` editors).
   */
  init(): void {
    this._input.setAttribute('role', 'combobox');
    this._input.setAttribute('aria-haspopup', 'listbox');
    this._input.setAttribute('aria-autocomplete', this._autocomplete);
    this._input.setAttribute('aria-controls', this._listboxId);
    this._input.setAttribute('aria-expanded', 'false');
    this._input.removeAttribute('aria-activedescendant');
    this._input.removeAttribute('aria-multiline');

    this._listbox.setAttribute('role', 'listbox');
    this._listbox.setAttribute('aria-label', this._listboxLabel);

    if (this._status) {
      this._status.setAttribute('role', 'status');
      this._status.setAttribute('aria-live', 'polite');
      this._status.setAttribute('aria-atomic', 'true');
    }

    this._isOpen = false;
    this._activeIndex = -1;
    this._activeDescendantId = null;
    this._lastAnnouncedStatus = '';
  }

  /**
   * Returns a deterministic, unique option ID (`${idPrefix}-opt-${index}`).
   */
  getOptionId(index: number): string {
    return `${this._idPrefix}-opt-${index}`;
  }

  /**
   * Synchronizes the combobox into an expanded state, updating
   * `aria-expanded="true"`, `aria-activedescendant`, and the polite status
   * live region when the result count or empty state changes.
   */
  syncOpen(count: number, activeIndex: number, opts?: ComboboxSyncOptions): string | null {
    const safeCount = Math.max(0, Math.floor(count));
    this._isOpen = true;
    this._input.setAttribute('aria-expanded', 'true');

    let nextActiveId: string | null = null;
    if (safeCount === 0) {
      this._activeIndex = -1;
      this._activeDescendantId = null;
      this._input.removeAttribute('aria-activedescendant');
    } else {
      const clamped = Math.max(0, Math.min(safeCount - 1, Math.floor(activeIndex)));
      nextActiveId = this.getOptionId(clamped);
      this._activeIndex = clamped;
      this._activeDescendantId = nextActiveId;
      this._input.setAttribute('aria-activedescendant', nextActiveId);
    }

    if (this._status && opts?.announce !== false) {
      const label = opts?.itemLabel ?? this._itemLabel;
      const message = this._formatStatus
        ? this._formatStatus(safeCount, this._activeIndex, opts?.emptyMessage)
        : defaultFormatStatus(safeCount, label, opts?.emptyMessage);
      if (opts?.forceAnnounce || message !== this._lastAnnouncedStatus) {
        this._lastAnnouncedStatus = message;
        this._status.setText(message);
      }
    }

    return nextActiveId;
  }

  /**
   * Updates only `aria-activedescendant` for the currently highlighted option
   * while the popup is open.
   */
  setActiveIndex(activeIndex: number, count?: number): string | null {
    if (!this._isOpen || activeIndex < 0 || (count !== undefined && activeIndex >= count)) {
      this._activeIndex = -1;
      this._activeDescendantId = null;
      this._input.removeAttribute('aria-activedescendant');
      return null;
    }
    const idx = Math.floor(activeIndex);
    const id = this.getOptionId(idx);
    this._activeIndex = idx;
    this._activeDescendantId = id;
    this._input.setAttribute('aria-activedescendant', id);
    return id;
  }

  /**
   * Collapses the combobox popup, sets `aria-expanded="false"`, removes
   * `aria-activedescendant`, and optionally clears the status live region if
   * the popup was previously open.
   */
  collapse(opts?: ComboboxCollapseOptions): void {
    const wasOpen = this._isOpen;
    this._isOpen = false;
    this._activeIndex = -1;
    this._activeDescendantId = null;
    this._input.setAttribute('aria-expanded', 'false');
    this._input.removeAttribute('aria-activedescendant');

    if (wasOpen && this._status && opts?.clearStatus !== false) {
      this._lastAnnouncedStatus = '';
      this._status.setText('');
    }
  }

  /**
   * Writes an explicit polite status announcement to the live region.
   */
  announce(message: string): void {
    if (!this._status) return;
    this._lastAnnouncedStatus = message;
    this._status.setText(message);
  }
}

export function createComboboxAriaController(options: ComboboxAriaOptions): ComboboxAriaController {
  return new ComboboxAriaController(options);
}
