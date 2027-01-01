/**
 * @innovatorved/code-lab — Shared Headless Ring Scrollback Buffer
 * ============================================================================
 * Pure, DOM-free ring-buffered scrollback storage shared by both
 * `PTYTerminalEngine` (`src/terminal.ts`) and `XtermTerminalEngine`
 * (`src/workbench/xterm-adapter.ts`).
 *
 * Centralizes:
 * - Head-pointer O(1) amortized append and eviction (`_buffer`, `_head`)
 * - Logical indexing (`count`, `getAt`, `indexOf`)
 * - Configurable array-identity preservation (`compactInPlace` via `copyWithin`
 *   vs slice-based compaction)
 * - Configurable setter replacement (`replaceAll` with non-mutating slice vs
 *   in-place caller-array splice semantics)
 * - Dynamic scrollback resizing (`trimToMax`) and reset (`clear`)
 */

export const DEFAULT_MAX_SCROLLBACK = 3000;

export interface RingScrollbackBufferOptions {
  /** Maximum number of retained scrollback entries (default: 3000). */
  maxSize?: number;
  /**
   * When true, compaction (`compactInPlace`) and `clear()` mutate the backing
   * array in place so references obtained from `toArray()` preserve exact array
   * identity (`===`). Default: false.
   */
  preserveIdentity?: boolean;
  /**
   * When true, the constructor copies `initialEntries` into a fresh backing
   * array instead of adopting the caller's array reference. Default: false.
   */
  copyInitial?: boolean;
}

export interface ReplaceAllOptions {
  /**
   * When true, oversized caller arrays are truncated in place via `splice` and
   * adopted directly as the backing array (matching `XtermTerminalEngine.logs`).
   * When false (default), oversized caller arrays are trimmed non-destructively
   * via `slice` and in-bounds arrays are adopted directly (matching
   * `PTYTerminalEngine.logs`).
   */
  mutateCallerArray?: boolean;
  /**
   * When true, copies entries into a fresh array instead of adopting the
   * caller's array reference. Default: false.
   */
  copy?: boolean;
}

function normalizeMaxSize(max: number | undefined, fallback: number): number {
  return typeof max === 'number' && Number.isFinite(max) && max > 0 ? Math.floor(max) : fallback;
}

export class RingScrollbackBuffer<T> {
  private _buffer: T[];
  private _head: number;
  private _maxSize: number;
  private readonly _preserveIdentity: boolean;

  constructor(
    initialEntries?: T[] | readonly T[] | null,
    options: RingScrollbackBufferOptions = {}
  ) {
    this._maxSize = normalizeMaxSize(options.maxSize, DEFAULT_MAX_SCROLLBACK);
    this._preserveIdentity = Boolean(options.preserveIdentity);
    this._buffer = [];
    this._head = 0;

    if (Array.isArray(initialEntries)) {
      this.replaceAll(initialEntries, {
        copy: Boolean(options.copyInitial),
        mutateCallerArray: false
      });
    }
  }

  public get maxSize(): number {
    return this._maxSize;
  }

  public setMaxSize(max: number): number {
    this._maxSize = normalizeMaxSize(max, DEFAULT_MAX_SCROLLBACK);
    return this._maxSize;
  }

  public count(): number {
    return this._buffer.length - this._head;
  }

  public getAt(index: number): T | undefined {
    if (index < 0 || index >= this._buffer.length - this._head) {
      return undefined;
    }
    return this._buffer[this._head + index];
  }

  public indexOf(entry: T | null | undefined): number {
    if (entry == null) return -1;
    for (let i = this._head; i < this._buffer.length; i++) {
      if (this._buffer[i] === entry) {
        return i - this._head;
      }
    }
    return -1;
  }

  public push(entry: T, onEvict?: (evicted: T) => void): number {
    this._buffer.push(entry);
    const currentCount = this._buffer.length - this._head;
    if (currentCount <= this._maxSize) {
      return 0;
    }

    const excess = currentCount - this._maxSize;
    for (let i = 0; i < excess; i++) {
      const evicted = this._buffer[this._head + i];
      this._buffer[this._head + i] = undefined as unknown as T;
      if (evicted !== undefined && onEvict) {
        onEvict(evicted);
      }
    }

    this._head += excess;
    if (this._head >= this._maxSize) {
      if (this._preserveIdentity) {
        this.compactInPlace();
      } else {
        this._buffer = this._buffer.slice(this._head);
        this._head = 0;
      }
    }

    return excess;
  }

  public trimToMax(max: number, onEvict?: (evicted: T) => void): number {
    const clamped = normalizeMaxSize(max, DEFAULT_MAX_SCROLLBACK);
    this._maxSize = clamped;
    const currentCount = this._buffer.length - this._head;
    if (currentCount <= clamped) {
      return 0;
    }

    const excess = currentCount - clamped;
    for (let i = 0; i < excess; i++) {
      const evicted = this._buffer[this._head + i];
      this._buffer[this._head + i] = undefined as unknown as T;
      if (evicted !== undefined && onEvict) {
        onEvict(evicted);
      }
    }

    this._head += excess;
    if (this._preserveIdentity) {
      this.compactInPlace();
    } else {
      this._buffer = this._buffer.slice(this._head);
      this._head = 0;
    }

    return excess;
  }

  public compactInPlace(): void {
    if (this._head <= 0) return;
    const remaining = this._buffer.length - this._head;
    if (remaining <= 0) {
      this._buffer.length = 0;
    } else {
      this._buffer.copyWithin(0, this._head);
      this._buffer.length = remaining;
    }
    this._head = 0;
  }

  public clear(): void {
    if (this._preserveIdentity) {
      this._buffer.length = 0;
    } else {
      this._buffer = [];
    }
    this._head = 0;
  }

  public replaceAll(
    entries: T[] | readonly T[] | null | undefined,
    options: ReplaceAllOptions = {}
  ): void {
    if (Array.isArray(entries)) {
      if (options.copy) {
        const start = entries.length > this._maxSize ? entries.length - this._maxSize : 0;
        this._buffer = entries.slice(start);
      } else if (options.mutateCallerArray) {
        const mutable = entries as T[];
        if (mutable.length > this._maxSize) {
          mutable.splice(0, mutable.length - this._maxSize);
        }
        this._buffer = mutable;
      } else {
        const start = entries.length > this._maxSize ? entries.length - this._maxSize : 0;
        this._buffer = start > 0 ? entries.slice(start) : (entries as T[]);
      }
    } else {
      this._buffer = [];
    }
    this._head = 0;
  }

  public toArray(): T[] {
    if (this._preserveIdentity) {
      if (this._head > 0) {
        this.compactInPlace();
      }
      return this._buffer;
    }
    if (this._head === 0) {
      return this._buffer;
    }
    return this._buffer.slice(this._head);
  }
}

const _terminalScrollbackBufferNamespace = {
  DEFAULT_MAX_SCROLLBACK,
  RingScrollbackBuffer
};

const _globalRoot = globalThis as Record<string, unknown>;
if (!_globalRoot.CodeLabTerminalScrollbackBuffer) {
  _globalRoot.CodeLabTerminalScrollbackBuffer = _terminalScrollbackBufferNamespace;
}

export default _terminalScrollbackBufferNamespace;
