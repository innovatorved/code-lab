/**
 * @innovatorved/code-lab — Browser-Native xterm.js PTY Adapter
 *
 * Mounts a real `@xterm/xterm` terminal instance (with `@xterm/addon-fit`,
 * `@xterm/addon-web-links`, and clickable `file:line:col` diagnostic navigation)
 * inside `#cl-terminal-surface`, while maintaining a synchronized hidden mirror
 * (`#cl-terminal-log`, `#cl-pty-active-line`, `#cl-repl-input`) so programmatic
 * consumers and E2E harnesses work seamlessly alongside interactive VT100 I/O.
 */

import type { Terminal, ITheme, IDisposable } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon, ISearchOptions, ISearchResultChangeEvent } from '@xterm/addon-search';
import type { WebLinksAddon } from '@xterm/addon-web-links';
import { escapeHtml } from '../../packages/core/src/html';
import { TerminalLineController, sanitizeLogType } from '../terminal-line-controller';
import {
  createTabEscapeController,
  updateAriaDescribedByTokens,
  type TabEscapeChangeReason,
  type TabEscapeController
} from '@code-lab/core';

let _xtermHintSeq = 0;

export interface XtermRuntimeClasses {
  Terminal: typeof Terminal;
  FitAddon: typeof FitAddon;
  SearchAddon?: typeof SearchAddon;
  WebLinksAddon: typeof WebLinksAddon;
}

let _cachedXtermClasses: XtermRuntimeClasses | null = null;
let _xtermRuntimeUrl: string | null = null;
let _xtermLoadPromise: Promise<XtermRuntimeClasses | null> | null = null;
let _xtermLoadFailed = false;

const _capturedXtermScriptSrc: string | null = (() => {
  try {
    if (typeof document !== 'undefined') {
      const cs = document.currentScript as HTMLScriptElement | null;
      if (cs && typeof cs.src === 'string' && cs.src.length > 0) {
        return cs.src;
      }
    }
  } catch (_err) {
    void _err;
  }
  return null;
})();

function isValidXtermRuntime(candidate: unknown): candidate is XtermRuntimeClasses {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<XtermRuntimeClasses>;
  return (
    typeof obj.Terminal === 'function' &&
    typeof obj.FitAddon === 'function' &&
    typeof obj.WebLinksAddon === 'function' &&
    (obj.SearchAddon === undefined || typeof obj.SearchAddon === 'function')
  );
}

function readGlobalXtermRuntime(): XtermRuntimeClasses | null {
  const g = globalThis as unknown as { CodeLabXtermRuntime?: unknown };
  if (isValidXtermRuntime(g.CodeLabXtermRuntime)) {
    _cachedXtermClasses = g.CodeLabXtermRuntime;
    _xtermLoadFailed = false;
    return _cachedXtermClasses;
  }
  return null;
}

export function registerXtermRuntime(classes: XtermRuntimeClasses | null): void {
  _cachedXtermClasses = classes;
  _xtermLoadFailed = false;
  _xtermLoadPromise = null;
}

export function configureXtermRuntimeUrl(url: string | null): void {
  _xtermRuntimeUrl = url;
  _xtermLoadFailed = false;
  _xtermLoadPromise = null;
}

export function getLoadedXtermRuntimeClasses(): XtermRuntimeClasses | null {
  return _cachedXtermClasses || readGlobalXtermRuntime();
}

export function isXtermRuntimeLoaded(): boolean {
  return getLoadedXtermRuntimeClasses() !== null;
}

export function hasXtermRuntimeLoadFailed(): boolean {
  return _xtermLoadFailed;
}

function resolveXtermRuntimeUrl(explicitUrl?: string): string {
  if (typeof explicitUrl === 'string' && explicitUrl.trim().length > 0) {
    return explicitUrl.trim();
  }
  if (typeof _xtermRuntimeUrl === 'string' && _xtermRuntimeUrl.trim().length > 0) {
    return _xtermRuntimeUrl.trim();
  }
  const g = globalThis as unknown as { __CODELAB_XTERM_RUNTIME_URL__?: unknown };
  if (
    typeof g.__CODELAB_XTERM_RUNTIME_URL__ === 'string' &&
    g.__CODELAB_XTERM_RUNTIME_URL__.trim().length > 0
  ) {
    return g.__CODELAB_XTERM_RUNTIME_URL__.trim();
  }
  if (_capturedXtermScriptSrc) {
    try {
      return new URL('./chunks/xterm-runtime.js', _capturedXtermScriptSrc).href;
    } catch (_err) {
      void _err;
    }
  }
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const scripts = document.querySelectorAll('script[src]');
    for (let i = scripts.length - 1; i >= 0; i--) {
      const src = (scripts[i] as HTMLScriptElement).src;
      if (src && /\/code-lab(?:\.esm)?\.js(?:[?#]|$)/.test(src)) {
        try {
          return new URL('./chunks/xterm-runtime.js', src).href;
        } catch (_err) {
          void _err;
        }
      }
    }
  }
  return '/dist/chunks/xterm-runtime.js';
}

export function loadXtermRuntimeClasses(explicitUrl?: string): Promise<XtermRuntimeClasses | null> {
  const existing = getLoadedXtermRuntimeClasses();
  if (existing) return Promise.resolve(existing);
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return Promise.resolve(null);
  }
  if (_xtermLoadPromise && !explicitUrl) {
    return _xtermLoadPromise;
  }

  const url = resolveXtermRuntimeUrl(explicitUrl);
  const promise = new Promise<XtermRuntimeClasses | null>((resolve) => {
    const alreadyLoaded = getLoadedXtermRuntimeClasses();
    if (alreadyLoaded) {
      resolve(alreadyLoaded);
      return;
    }

    try {
      const existingScript =
        typeof document.querySelector === 'function'
          ? (document.querySelector(
              `script[data-codelab-xterm-runtime="${url}"]`
            ) as HTMLScriptElement | null)
          : null;
      if (existingScript) {
        if (existingScript.dataset.codelabLoaded === 'true') {
          const rt = getLoadedXtermRuntimeClasses();
          if (!rt) _xtermLoadFailed = true;
          resolve(rt);
          return;
        }
        if (existingScript.dataset.codelabLoaded === 'error') {
          _xtermLoadFailed = true;
          resolve(null);
          return;
        }
        existingScript.addEventListener(
          'load',
          () => {
            const rt = getLoadedXtermRuntimeClasses();
            if (!rt) _xtermLoadFailed = true;
            resolve(rt);
          },
          { once: true }
        );
        existingScript.addEventListener(
          'error',
          () => {
            _xtermLoadFailed = true;
            _xtermLoadPromise = null;
            resolve(null);
          },
          { once: true }
        );
        return;
      }

      const script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.dataset.codelabXtermRuntime = url;
      script.addEventListener(
        'load',
        () => {
          script.dataset.codelabLoaded = 'true';
          const rt = getLoadedXtermRuntimeClasses();
          if (!rt) {
            _xtermLoadFailed = true;
            _xtermLoadPromise = null;
          }
          resolve(rt);
        },
        { once: true }
      );
      script.addEventListener(
        'error',
        () => {
          script.dataset.codelabLoaded = 'error';
          _xtermLoadFailed = true;
          _xtermLoadPromise = null;
          resolve(null);
        },
        { once: true }
      );
      const parent = document.head || document.documentElement || document.body;
      if (!parent) {
        _xtermLoadFailed = true;
        _xtermLoadPromise = null;
        resolve(null);
        return;
      }
      parent.appendChild(script);
    } catch (_err) {
      void _err;
      _xtermLoadFailed = true;
      _xtermLoadPromise = null;
      resolve(null);
    }
  });

  if (!explicitUrl) {
    _xtermLoadPromise = promise;
  }
  return promise;
}

interface SharedTerminalHelpers {
  ansiToHtml?: (text: string) => string;
  resolveAnsiControlCodes?: (text: string) => string;
}

function getTerminalHelpers(): SharedTerminalHelpers {
  const g = globalThis as unknown as { CodeLabTerminal?: SharedTerminalHelpers };
  return g.CodeLabTerminal || {};
}

function ansiToHtml(text: string): string {
  const fn = getTerminalHelpers().ansiToHtml;
  if (typeof fn === 'function') return fn(text);
  return escapeHtml(String(text == null ? '' : text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''));
}

function resolveAnsiControlCodes(text: string): string {
  const fn = getTerminalHelpers().resolveAnsiControlCodes;
  if (typeof fn === 'function') return fn(text);
  return String(text == null ? '' : text);
}

function coalescePendingLine(line: string): string {
  if (!line) return '';
  let s = line;
  const eraseIdx = s.lastIndexOf('\x1b[2K');
  if (eraseIdx !== -1) {
    s = s.slice(eraseIdx + 4);
  }
  const lastCr = s.lastIndexOf('\r');
  if (lastCr !== -1) {
    if (lastCr < s.length - 1) {
      s = s.slice(lastCr + 1);
    } else {
      const prevCr = s.lastIndexOf('\r', lastCr - 1);
      if (prevCr !== -1) {
        s = s.slice(prevCr + 1);
      }
    }
  }
  return s;
}

export interface XtermAdapterOptions {
  cwd?: string;
  logs?: Array<{ type: string; text: string }>;
  history?: string[];
  theme?: 'dark' | 'light' | 'hc' | 'high-contrast';
  fontSize?: number;
  fontFamily?: string;
  onCommand?: (line: string) => Promise<unknown> | unknown;
  /**
   * `'line'` (default): the engine owns prompt, line editing, history and completion and
   * calls `onCommand(line)`. `'raw'`: every keystroke goes to `onData` untouched and output
   * is written with `writeRaw`, so a real pty (bash, vim, top) does the terminal work.
   */
  mode?: 'line' | 'raw';
  onData?: (data: string) => void;
  getCompletions?: (
    buffer: string,
    cursor: number
  ) => { matches: string[]; token: string; tokenStart: number } | null;
  onInterrupt?: () => void;
  onResize?: (cols: number, rows: number) => void;
  onOpenFileLink?: (filePath: string, line: number, column: number) => void;
  onOpenUrl?: (url: string) => boolean | void;
  onTabEscapeChange?: (
    tabMovesFocus: boolean,
    message: string,
    reason: TabEscapeChangeReason
  ) => void;
  maxScrollback?: number;
  initialLogs?: Array<{ type: string; text: string }>;
  xtermRuntimeUrl?: string;
  onXtermUnavailable?: () => void;
  /** Enable xterm.js screen reader accessibility tree (defaults to true). */
  screenReaderMode?: boolean;
}

export function getXtermTheme(mode: string = 'dark'): ITheme {
  if (mode === 'light') {
    return {
      background: '#ffffff',
      foreground: '#171717',
      cursor: '#171717',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(23, 23, 23, 0.14)',
      black: '#171717',
      red: '#b42318',
      green: '#067647',
      yellow: '#9a3b04',
      blue: '#1d4ed8',
      magenta: '#7e22ce',
      cyan: '#0f766e',
      white: '#5c5c5c',
      brightBlack: '#5e5e5e',
      brightRed: '#c2410c',
      brightGreen: '#0f6b32',
      brightYellow: '#854d0e',
      brightBlue: '#2563eb',
      brightMagenta: '#6b21a8',
      brightCyan: '#115e59',
      brightWhite: '#171717'
    };
  }
  if (mode === 'hc' || mode === 'high-contrast') {
    return {
      background: '#000000',
      foreground: '#ffffff',
      cursor: '#ffffff',
      cursorAccent: '#000000',
      selectionBackground: 'rgba(255, 255, 255, 0.35)',
      black: '#82828b',
      red: '#f87171',
      green: '#34d399',
      yellow: '#fbbf24',
      blue: '#e4e4e7',
      magenta: '#c084fc',
      cyan: '#2dd4bf',
      white: '#ffffff',
      brightBlack: '#a1a1aa',
      brightRed: '#f87171',
      brightGreen: '#34d399',
      brightYellow: '#fbbf24',
      brightBlue: '#ffffff',
      brightMagenta: '#c084fc',
      brightCyan: '#2dd4bf',
      brightWhite: '#ffffff'
    };
  }
  return {
    background: '#0f0f10',
    foreground: '#f4f4f5',
    cursor: '#f4f4f5',
    cursorAccent: '#0f0f10',
    selectionBackground: 'rgba(244, 244, 245, 0.22)',
    black: '#82828b',
    red: '#f87171',
    green: '#34d399',
    yellow: '#fbbf24',
    blue: '#a1a1aa',
    magenta: '#c084fc',
    cyan: '#2dd4bf',
    white: '#d4d4d8',
    brightBlack: '#8e8e97',
    brightRed: '#fb923c',
    brightGreen: '#86efac',
    brightYellow: '#fcd34d',
    brightBlue: '#e4e4e7',
    brightMagenta: '#d8b4fe',
    brightCyan: '#5eead4',
    brightWhite: '#ffffff'
  };
}

export function canUseXtermInEnvironment(container?: unknown): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof HTMLCanvasElement === 'undefined') return false;
  if (
    container !== undefined &&
    (!container || typeof (container as Element).appendChild !== 'function')
  ) {
    return false;
  }
  // Detect lightweight Node mock-DOMs that do not implement real Element layout APIs
  const probe = document.createElement('div');
  if (
    typeof probe.getBoundingClientRect !== 'function' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return false;
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) {
    return false;
  }
  return true;
}

const FILE_LINK_RE =
  /(?:\/workspace\/|\.\/)?([A-Za-z0-9_./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|cpp|cc|cxx|h|hpp|sql|json|css|html|md))(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))/g;

export class XtermTerminalEngine {
  public container: HTMLElement | null;
  public options: XtermAdapterOptions;
  public cwd: string;
  public replMode: boolean;
  public promptOverride: string | null;
  public history: string[];
  public historyIdx: number;
  public savedBuffer: string;
  public buffer: string;
  public cursor: number;
  public searchMode: boolean;
  public searchQuery: string;
  public searchMatchIdx: number;
  public isBusy: boolean;
  public maxScrollback: number;
  public maxHistory: number;
  public onCommand: ((line: string) => Promise<unknown> | unknown) | null;
  public getCompletions: XtermAdapterOptions['getCompletions'] | null;
  public onInterrupt: (() => void) | null;
  public mode: 'line' | 'raw';
  public onData: ((data: string) => void) | null;

  public xterm: Terminal | null = null;
  public fitAddon: FitAddon | null = null;
  public searchAddon: SearchAddon | null = null;

  public static readonly RAW_REPLAY_MAX = 256 * 1024;

  private readonly _lineController: TerminalLineController;
  private _logBuffer: Array<{ type: string; text: string }>;
  private _logHead = 0;
  private _themeMode: string;
  private _resizeObserver: ResizeObserver | null = null;
  private _searchResultsDisposable: IDisposable | null = null;
  private _searchResultListeners: Set<(ev: ISearchResultChangeEvent) => void> = new Set();
  private _fitRaf = 0;
  private _disposed = false;
  private _promptVisibleInXterm = false;
  private _promptRowCount = 1;
  private _promptCursorRow = 0;
  private _searchFailed = false;
  private _pasteGeneration = 0;
  private _pendingMirrorLine = '';
  private _activeMirrorLine: { type: string; text: string } | null = null;
  private _activeMirrorNeedsResolve = false;
  private _logEl: HTMLElement | null = null;
  private _lineDomMap: WeakMap<{ type: string; text: string }, HTMLElement> = new WeakMap();
  private _pendingAppendLines: Array<{ type: string; text: string }> = [];
  private _pendingAppendSet: Set<{ type: string; text: string }> = new Set();
  private _dirtyLines: Set<{ type: string; text: string }> = new Set();
  private _mirrorRafId: number | null = null;
  private _domListeners: Array<{ target: EventTarget; type: string; fn: EventListener }> = [];
  private _rawReplayChunks: string[] = [];
  private _rawReplayHead = 0;
  private _rawReplayLen = 0;
  private _rawDecoder: TextDecoder | null = null;
  private readonly _hintId: string;
  private readonly _statusId: string;
  private readonly _tabEscape: TabEscapeController;

  constructor(container: HTMLElement | null, options: XtermAdapterOptions = {}) {
    this.container = container || null;
    this.options = options || {};
    this.maxScrollback =
      typeof options.maxScrollback === 'number' &&
      Number.isFinite(options.maxScrollback) &&
      options.maxScrollback > 0
        ? Math.floor(options.maxScrollback)
        : 3000;
    this.maxHistory = 1000;
    const seedLogs = Array.isArray(options.initialLogs)
      ? options.initialLogs
      : Array.isArray(options.logs)
        ? options.logs
        : [];
    this._logBuffer = [...seedLogs];
    this._logHead = 0;
    if (this._logBuffer.length > this.maxScrollback) {
      this._logBuffer.splice(0, this._logBuffer.length - this.maxScrollback);
    }
    this.cwd = options.cwd || '/workspace';
    this.replMode = false;
    this.promptOverride = null;
    this.history = Array.isArray(options.history) ? options.history : [];
    this.historyIdx = -1;
    this.savedBuffer = '';
    this.buffer = '';
    this.cursor = 0;
    this.searchMode = false;
    this.searchQuery = '';
    this.searchMatchIdx = -1;
    this.isBusy = false;
    this._themeMode = options.theme || 'dark';
    this.onCommand = typeof options.onCommand === 'function' ? options.onCommand : null;
    this.getCompletions =
      typeof options.getCompletions === 'function' ? options.getCompletions : null;
    this.onInterrupt = typeof options.onInterrupt === 'function' ? options.onInterrupt : null;
    this.mode = options.mode === 'raw' ? 'raw' : 'line';
    this.onData = typeof options.onData === 'function' ? options.onData : null;
    this._lineController = new TerminalLineController(this);
    const seq = ++_xtermHintSeq;
    this._hintId = `cl-xterm-exit-hint-${seq}`;
    this._statusId = `cl-xterm-a11y-status-${seq}`;
    this._tabEscape = createTabEscapeController({
      trigger: this.mode === 'raw' ? 'shift-escape' : 'escape',
      onModeChange: (enabled, reason) => {
        this._onTabEscapeModeChange(enabled, reason);
      }
    });

    if (this.container) {
      this.mount(this.container);
    }
  }

  private _onTabEscapeModeChange(enabled: boolean, reason: TabEscapeChangeReason): void {
    const surface = this.container?.querySelector('#cl-terminal-surface') as HTMLElement | null;
    if (surface) {
      surface.setAttribute('data-tab-moves-focus', enabled ? 'true' : 'false');
    }
    const message = enabled
      ? 'Tab moves focus. Press Tab or Shift+Tab to leave the terminal.'
      : 'Tab sent to terminal.';
    if (typeof this.options.onTabEscapeChange === 'function') {
      this.options.onTabEscapeChange(enabled, message, reason);
    } else if (reason === 'toggle' || reason === 'input') {
      const statusEl = this.container?.querySelector(`#${this._statusId}`) as HTMLElement | null;
      if (statusEl) {
        statusEl.textContent = message;
      }
    }
  }

  private _syncExitHintText(): void {
    const hintEl = this.container?.querySelector(`#${this._hintId}`) as HTMLElement | null;
    if (hintEl) {
      hintEl.textContent = this._tabEscape.instructionText;
    }
  }

  public isRaw(): boolean {
    return this.mode === 'raw';
  }

  public setMode(mode: 'line' | 'raw'): void {
    const next = mode === 'raw' ? 'raw' : 'line';
    if (next === this.mode) return;
    if (next === 'raw') {
      this._pasteGeneration++;
      this._eraseXtermPromptIfVisible();
      this.buffer = '';
      this.cursor = 0;
      this.searchMode = false;
      this._searchFailed = false;
      this.isBusy = false;
      this._lineController.drainReadLineQueue(null);
    }
    this.mode = next;
    this._tabEscape.setTrigger(next === 'raw' ? 'shift-escape' : 'escape');
    this._syncExitHintText();
    if (this.xterm) {
      this.xterm.options.convertEol = next !== 'raw';
    }
    this.updateActiveLine();
  }

  public get logs(): Array<{ type: string; text: string }> {
    if (this._activeMirrorLine && this._activeMirrorNeedsResolve) {
      this._activeMirrorLine.text = resolveAnsiControlCodes(this._pendingMirrorLine);
      this._activeMirrorNeedsResolve = false;
    }
    if (this._logHead > 0) {
      this._compactLogBuffer();
    }
    return this._logBuffer;
  }

  public set logs(value: Array<{ type: string; text: string }>) {
    if (Array.isArray(value)) {
      if (value.length > this.maxScrollback) {
        value.splice(0, value.length - this.maxScrollback);
      }
      this._logBuffer = value;
    } else {
      this._logBuffer = [];
    }
    this._logHead = 0;
    this._activeMirrorLine = null;
    this._activeMirrorNeedsResolve = false;
    this._pendingMirrorLine = '';
  }

  private _logCount(): number {
    return this._logBuffer.length - this._logHead;
  }

  private _indexOfLog(entry: { type: string; text: string } | null): number {
    if (!entry) return -1;
    for (let i = this._logHead; i < this._logBuffer.length; i++) {
      if (this._logBuffer[i] === entry) return i - this._logHead;
    }
    return -1;
  }

  private _compactLogBuffer(): void {
    if (this._logHead <= 0) return;
    const remaining = this._logBuffer.length - this._logHead;
    if (remaining <= 0) {
      this._logBuffer.length = 0;
    } else {
      this._logBuffer.copyWithin(0, this._logHead);
      this._logBuffer.length = remaining;
    }
    this._logHead = 0;
  }

  private _isElementAttached(el: HTMLElement | null): boolean {
    if (!el) return false;
    if (el.isConnected === false) return false;
    if (this.container && typeof this.container.contains === 'function' && el !== this.container) {
      try {
        if (!this.container.contains(el)) return false;
      } catch (_err) {
        void _err;
      }
    }
    return true;
  }

  private _getLogEl(): HTMLElement | null {
    if (!this.container || typeof this.container.querySelector !== 'function') return null;
    if (!this._isElementAttached(this._logEl)) {
      this._logEl =
        (this.container.querySelector('#cl-terminal-log') as HTMLElement | null) ||
        (this.container.querySelector('[data-cl-base-id="cl-terminal-log"]') as HTMLElement | null);
    }
    return this._logEl;
  }

  private _appendRawReplay(text: string): void {
    if (!text) return;
    const max = XtermTerminalEngine.RAW_REPLAY_MAX;
    if (text.length >= max) {
      this._rawReplayChunks = [text.slice(text.length - max)];
      this._rawReplayHead = 0;
      this._rawReplayLen = max;
      return;
    }
    this._rawReplayChunks.push(text);
    this._rawReplayLen += text.length;
    while (
      this._rawReplayHead < this._rawReplayChunks.length &&
      this._rawReplayLen - this._rawReplayChunks[this._rawReplayHead].length >= max
    ) {
      this._rawReplayLen -= this._rawReplayChunks[this._rawReplayHead].length;
      this._rawReplayChunks[this._rawReplayHead] = '';
      this._rawReplayHead++;
    }
    if (this._rawReplayHead >= 256 && this._rawReplayHead * 2 >= this._rawReplayChunks.length) {
      this._rawReplayChunks = this._rawReplayChunks.slice(this._rawReplayHead);
      this._rawReplayHead = 0;
    }
  }

  /** Write guest pty output verbatim (raw mode). Bytes are decoded as a UTF-8 stream. */
  public writeRaw(data: string | Uint8Array): void {
    if (data === null || data === undefined) return;
    let text: string;
    if (typeof data === 'string') {
      text = data;
    } else {
      if (!this._rawDecoder) this._rawDecoder = new TextDecoder('utf-8');
      text = this._rawDecoder.decode(data, { stream: true });
    }
    if (!text) return;
    if (this.xterm) this.xterm.write(text);
    this._appendRawReplay(text);
    this._appendMirrorStream(text, 'stdout');
  }

  public getRawReplay(): string {
    if (this._rawReplayLen === 0) return '';
    const activeCount = this._rawReplayChunks.length - this._rawReplayHead;
    if (activeCount <= 0) {
      this._rawReplayChunks = [];
      this._rawReplayHead = 0;
      this._rawReplayLen = 0;
      return '';
    }
    let joined =
      activeCount === 1
        ? this._rawReplayChunks[this._rawReplayHead]
        : (this._rawReplayHead === 0
            ? this._rawReplayChunks
            : this._rawReplayChunks.slice(this._rawReplayHead)
          ).join('');
    const max = XtermTerminalEngine.RAW_REPLAY_MAX;
    if (joined.length > max) {
      joined = joined.slice(joined.length - max);
    }
    this._rawReplayChunks = joined ? [joined] : [];
    this._rawReplayHead = 0;
    this._rawReplayLen = joined.length;
    return joined;
  }

  public getPrompt(): string {
    if (this.promptOverride !== null) return this.promptOverride;
    if (this.replMode) return '> ';
    const cwd = this.cwd || '/workspace';
    return `codelab:${cwd}$ `;
  }

  private _getColoredPrompt(): string {
    if (this.searchMode) {
      const failed =
        this._searchFailed || (this.searchQuery.length > 0 && this.searchMatchIdx === -1);
      const label = failed ? '(failed reverse-i-search)' : '(reverse-i-search)';
      return `\x1b[36m${label}\x1b[0m\`${this.searchQuery}': `;
    }
    if (this.promptOverride !== null) {
      return this.promptOverride;
    }
    if (this.replMode) {
      return '\x1b[1;32m>\x1b[0m ';
    }
    const rawCwd = this.cwd || '/workspace';
    const displayCwd =
      rawCwd === '/home/codelab'
        ? '~'
        : rawCwd.startsWith('/home/codelab/')
          ? '~' + rawCwd.slice('/home/codelab'.length)
          : rawCwd;
    return `\x1b[1;32mcodelab\x1b[0m:\x1b[1m${displayCwd}\x1b[0m$ `;
  }

  public setPrompt(p: string | null): void {
    this.promptOverride = p;
    this.updateActiveLine();
  }

  public setCwd(cwd: string): void {
    this.cwd = cwd || '/workspace';
    this.updateActiveLine();
  }

  public setReplMode(enabled: boolean): void {
    this.replMode = Boolean(enabled);
    this.updateActiveLine();
  }

  public setTheme(mode: 'dark' | 'light' | 'hc' | 'high-contrast'): void {
    this._themeMode = mode;
    if (this.xterm) {
      this.xterm.options.theme = getXtermTheme(mode);
    }
  }

  public setFontSize(fontSize: number): void {
    if (Number.isFinite(fontSize) && fontSize >= 10 && fontSize <= 28) {
      this.options.fontSize = fontSize;
      const surface = this.container?.querySelector('#cl-terminal-surface') as HTMLElement | null;
      if (surface) surface.style.fontSize = `${fontSize}px`;
      if (this.xterm) {
        this.xterm.options.fontSize = fontSize;
        this.fit();
      }
    }
  }

  public setMaxScrollback(max: number): void {
    const clamped = Number.isFinite(max) && max > 0 ? Math.floor(max) : 3000;
    this.maxScrollback = clamped;
    this.options.maxScrollback = clamped;
    if (this.xterm) {
      this.xterm.options.scrollback = clamped;
    }
    this._flushMirrorDom();
    const count = this._logCount();
    if (count > clamped) {
      const excess = count - clamped;
      for (let i = 0; i < excess; i++) {
        const evicted = this._logBuffer[this._logHead + i];
        this._logBuffer[this._logHead + i] = undefined as unknown as {
          type: string;
          text: string;
        };
        if (evicted && this._activeMirrorLine === evicted) {
          this._activeMirrorLine = null;
          this._activeMirrorNeedsResolve = false;
        }
      }
      this._logHead += excess;
      this._compactLogBuffer();
    }
    const logEl = this._getLogEl();
    if (logEl) {
      this._pruneLogElChildren(logEl, clamped);
    }
  }

  public syncDomMirrorWithLogs(externalLogs?: Array<{ type: string; text: string }>): void {
    this._flushMirrorDom();
    const logs = this.logs;
    if (Array.isArray(externalLogs) && externalLogs !== logs) {
      logs.splice(0, logs.length, ...externalLogs);
      this._activeMirrorLine = null;
      this._activeMirrorNeedsResolve = false;
      this._pendingMirrorLine = '';
    }
    if (logs.length > this.maxScrollback) {
      logs.splice(0, logs.length - this.maxScrollback);
    }
    const logEl = this._getLogEl();
    if (!logEl) return;
    if (logEl.children.length !== logs.length) {
      const prevCount = logEl.children.length;
      logEl.innerHTML = logs
        .map(
          (item) =>
            `<div class="codelab-log-line ${sanitizeLogType(item.type)}">${ansiToHtml(item.text)}</div>`
        )
        .join('');
      this._lineDomMap = new WeakMap();
      if (logEl.children && logEl.children.length === logs.length) {
        for (let i = 0; i < logs.length; i++) {
          this._lineDomMap.set(logs[i], logEl.children[i] as HTMLElement);
        }
      }
      if (this.xterm) {
        if (logs.length === 0) {
          this.xterm.reset();
          this._resetPromptTracking();
          this.updateActiveLine();
        } else if (logs.length > prevCount) {
          this._eraseXtermPromptIfVisible();
          for (let i = prevCount; i < logs.length; i++) {
            const txt = String(logs[i]?.text || '');
            if (!txt) continue;
            const withNl = txt.endsWith('\n') ? txt : txt + '\n';
            this.xterm.write(this._toCrLf(withNl));
          }
          this._redrawXtermPromptLine();
        }
      }
    }
  }

  public isCommandRunning(): boolean {
    if (this.mode === 'raw') return false;
    return Boolean(this.isBusy && !this._lineController.hasPendingReadLine());
  }

  public fit(): void {
    if (this._disposed || !this.fitAddon || !this.xterm || !this.container) return;
    const rect = this.container.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 24) return;
    try {
      this.fitAddon.fit();
      if (typeof this.options.onResize === 'function') {
        this.options.onResize(this.xterm.cols, this.xterm.rows);
      }
    } catch (_err) {
      void _err;
    }
  }

  private _scheduleFit(): void {
    if (this._disposed || typeof requestAnimationFrame !== 'function') return;
    if (this._fitRaf) cancelAnimationFrame(this._fitRaf);
    this._fitRaf = requestAnimationFrame(() => {
      this._fitRaf = 0;
      this.fit();
    });
  }

  private _toCrLf(raw: string): string {
    return raw.replace(/\r?\n/g, '\r\n');
  }

  private _resetPromptTracking(): void {
    this._promptVisibleInXterm = false;
    this._promptRowCount = 1;
    this._promptCursorRow = 0;
  }

  private _eraseXtermPromptIfVisible(): void {
    if (this.xterm && this._promptVisibleInXterm) {
      const moveUp = this._promptCursorRow > 0 ? `\x1b[${this._promptCursorRow}A` : '';
      const clearCode = this._promptRowCount > 1 ? '\x1b[J' : '\x1b[2K';
      this.xterm.write(`${moveUp}\r${clearCode}`);
      this._resetPromptTracking();
    }
  }

  private _redrawXtermPromptLine(): void {
    if (!this.xterm || this.mode === 'raw') return;
    if (this.isCommandRunning()) {
      this._resetPromptTracking();
      return;
    }
    const coloredPrompt = this._getColoredPrompt();
    const cols =
      typeof this.xterm.cols === 'number' && Number.isFinite(this.xterm.cols) ? this.xterm.cols : 0;

    if (cols <= 0) {
      const afterLen = Math.max(0, this.buffer.length - this.cursor);
      const moveBack = afterLen > 0 ? `\x1b[${afterLen}D` : '';
      this.xterm.write(`\r\x1b[2K${coloredPrompt}${this.buffer}${moveBack}`);
      this._promptVisibleInXterm = true;
      this._promptRowCount = 1;
      this._promptCursorRow = 0;
      return;
    }

    const visiblePromptLen = coloredPrompt.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').length;
    const clampedCursor = Math.max(0, Math.min(this.cursor, this.buffer.length));
    const totalLen = visiblePromptLen + this.buffer.length;
    const cursorOffset = visiblePromptLen + clampedCursor;
    const endRow = totalLen > 0 ? Math.floor((totalLen - 1) / cols) : 0;
    const clearCode = this._promptRowCount > 1 || endRow > 0 ? '\x1b[J' : '\x1b[2K';
    const erasePrefix = this._promptVisibleInXterm
      ? `${this._promptCursorRow > 0 ? `\x1b[${this._promptCursorRow}A` : ''}\r${clearCode}`
      : `\r${clearCode}`;

    let moveSeq = '';
    let targetRow = endRow;
    if (cursorOffset < totalLen) {
      targetRow = Math.floor(cursorOffset / cols);
      const targetCol = cursorOffset % cols;
      const rowsUp = endRow - targetRow;
      moveSeq = '\r';
      if (rowsUp > 0) moveSeq += `\x1b[${rowsUp}A`;
      if (targetCol > 0) moveSeq += `\x1b[${targetCol + 1}G`;
    }

    this.xterm.write(`${erasePrefix}${coloredPrompt}${this.buffer}${moveSeq}`);
    this._promptVisibleInXterm = true;
    this._promptRowCount = endRow + 1;
    this._promptCursorRow = targetRow;
  }

  private _cancelScheduledMirrorFlush(): void {
    if (this._mirrorRafId !== null) {
      const cancelRaf =
        typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function'
          ? globalThis.cancelAnimationFrame
          : typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
            ? window.cancelAnimationFrame
            : null;
      if (cancelRaf) {
        try {
          cancelRaf(this._mirrorRafId);
        } catch (_err) {
          void _err;
        }
      }
      this._mirrorRafId = null;
    }
  }

  private _clearPendingMirrorDomUpdates(): void {
    this._cancelScheduledMirrorFlush();
    this._pendingAppendLines.length = 0;
    this._pendingAppendSet.clear();
    this._dirtyLines.clear();
  }

  private _queueMirrorDomLine(line: { type: string; text: string }): void {
    if (!this._pendingAppendSet.has(line)) {
      this._pendingAppendLines.push(line);
      this._pendingAppendSet.add(line);
    }
    this._dirtyLines.add(line);
  }

  private _pruneLogElChildren(logEl: HTMLElement, max: number): void {
    if (!logEl.children || typeof logEl.removeChild !== 'function') {
      return;
    }
    let toRemove = logEl.children.length - max;
    while (toRemove > 0) {
      const first = logEl.firstChild || logEl.children[0];
      if (!first) break;
      logEl.removeChild(first);
      toRemove--;
    }
  }

  private _scheduleMirrorDomFlush(): void {
    const raf =
      typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame
        : typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? window.requestAnimationFrame
          : null;
    if (!this.container) {
      this._pendingAppendLines.length = 0;
      this._pendingAppendSet.clear();
      this._dirtyLines.clear();
      if (!raf && this._activeMirrorLine && this._activeMirrorNeedsResolve) {
        this._activeMirrorLine.text = resolveAnsiControlCodes(this._pendingMirrorLine);
        this._activeMirrorNeedsResolve = false;
      }
      return;
    }
    if (!raf) {
      this._flushMirrorDom();
      return;
    }
    if (this._mirrorRafId !== null) return;
    this._mirrorRafId = raf(() => {
      this._mirrorRafId = null;
      this._flushMirrorDom();
    });
  }

  private _flushMirrorDom(): void {
    this._cancelScheduledMirrorFlush();

    if (this._activeMirrorLine && this._activeMirrorNeedsResolve) {
      this._activeMirrorLine.text = resolveAnsiControlCodes(this._pendingMirrorLine);
      this._activeMirrorNeedsResolve = false;
    }

    const pendingAppend = this._pendingAppendLines;
    const pendingAppendSet = this._pendingAppendSet;
    const dirtyLines = this._dirtyLines;

    this._pendingAppendLines = [];
    this._pendingAppendSet = new Set();
    this._dirtyLines = new Set();

    if (!this.container || typeof document === 'undefined') return;
    if (pendingAppend.length === 0 && dirtyLines.size === 0) return;

    const logEl = this._getLogEl();
    if (!logEl) return;

    if (pendingAppend.length > 0) {
      const useFragment = typeof document.createDocumentFragment === 'function';
      const fragment = useFragment ? document.createDocumentFragment() : null;
      let appendedCount = 0;

      for (let i = 0; i < pendingAppend.length; i++) {
        const line = pendingAppend[i];
        if (!pendingAppendSet.has(line)) continue;
        const lineEl = document.createElement('div');
        lineEl.className = 'codelab-log-line ' + sanitizeLogType(line.type);
        lineEl.innerHTML = ansiToHtml(line.text);
        this._lineDomMap.set(line, lineEl);
        dirtyLines.delete(line);
        if (fragment) {
          fragment.appendChild(lineEl);
        } else {
          logEl.appendChild(lineEl);
        }
        appendedCount++;
      }

      if (fragment && appendedCount > 0) {
        logEl.appendChild(fragment);
      }
    }

    if (dirtyLines.size > 0) {
      for (const line of dirtyLines) {
        let lineEl = this._lineDomMap.get(line) || null;
        if (!lineEl || lineEl.isConnected === false) {
          const idx = this._indexOfLog(line);
          if (idx >= 0 && logEl.children && idx < logEl.children.length) {
            lineEl = logEl.children[idx] as HTMLElement;
            if (lineEl) this._lineDomMap.set(line, lineEl);
          }
        }
        if (lineEl) {
          lineEl.className = 'codelab-log-line ' + sanitizeLogType(line.type);
          lineEl.innerHTML = ansiToHtml(line.text);
        }
      }
    }

    this._pruneLogElChildren(logEl, this.maxScrollback);
  }

  private _finalizeActiveMirrorLine(): void {
    if (this._activeMirrorLine && this._activeMirrorNeedsResolve) {
      this._activeMirrorLine.text = resolveAnsiControlCodes(this._pendingMirrorLine);
      this._activeMirrorNeedsResolve = false;
      this._dirtyLines.add(this._activeMirrorLine);
      this._scheduleMirrorDomFlush();
    }
    this._pendingMirrorLine = '';
    this._activeMirrorLine = null;
  }

  private _pushMirrorLogEntry(type: string, text: string): { type: string; text: string } {
    const entry = { type: sanitizeLogType(type), text };
    this._logBuffer.push(entry);
    const count = this._logBuffer.length - this._logHead;
    if (count > this.maxScrollback) {
      const excess = count - this.maxScrollback;
      for (let i = 0; i < excess; i++) {
        const evicted = this._logBuffer[this._logHead + i];
        this._logBuffer[this._logHead + i] = undefined as unknown as {
          type: string;
          text: string;
        };
        if (evicted) {
          this._pendingAppendSet.delete(evicted);
          this._dirtyLines.delete(evicted);
          if (this._activeMirrorLine === evicted) {
            this._activeMirrorLine = null;
            this._activeMirrorNeedsResolve = false;
          }
        }
      }
      this._logHead += excess;
      if (this._logHead >= this.maxScrollback) {
        this._compactLogBuffer();
      }
    }
    if (this.container) {
      this._queueMirrorDomLine(entry);
    }
    return entry;
  }

  private _pushMirrorLog(type: string, text: string): { type: string; text: string } {
    const entry = this._pushMirrorLogEntry(type, text);
    this._scheduleMirrorDomFlush();
    return entry;
  }

  private _appendMirrorStream(chunk: string, type: string): void {
    const combined = this._pendingMirrorLine + chunk;
    const clearIdx2 = combined.lastIndexOf('\x1b[2J');
    const clearIdx3 = combined.lastIndexOf('\x1b[3J');
    const clearRis = combined.lastIndexOf('\x1bc');
    const lastClear = Math.max(clearIdx2, clearIdx3, clearRis);
    let working = combined;
    if (lastClear !== -1) {
      const skipLen = lastClear === clearRis ? 2 : 4;
      working = combined
        .slice(lastClear + skipLen)
        .replace(/^(?:\x1b\[[23]J|\x1b\[(?:\d+;\d+)?H)+/, '');
      this._clearMirrorDomOnly();
    }

    const normalized = working.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n');
    for (let i = 0; i < parts.length - 1; i++) {
      const resolved = resolveAnsiControlCodes(coalescePendingLine(parts[i]));
      if (this._activeMirrorLine) {
        this._activeMirrorLine.text = resolved + '\n';
        this._activeMirrorNeedsResolve = false;
        if (this.container) {
          this._dirtyLines.add(this._activeMirrorLine);
        }
        this._activeMirrorLine = null;
      } else {
        this._pushMirrorLogEntry(type, resolved + '\n');
      }
    }
    const tail = coalescePendingLine(parts[parts.length - 1]);
    this._pendingMirrorLine = tail;
    if (tail.length > 0) {
      if (this._activeMirrorLine) {
        this._activeMirrorLine.text = tail;
        this._activeMirrorNeedsResolve = true;
        if (this.container) {
          this._dirtyLines.add(this._activeMirrorLine);
        }
      } else {
        const entry = this._pushMirrorLogEntry(type, tail);
        this._activeMirrorLine = entry;
        this._activeMirrorNeedsResolve = true;
      }
    }
    this._scheduleMirrorDomFlush();
  }

  private _clearMirrorDomOnly(): void {
    this._clearPendingMirrorDomUpdates();
    this._logBuffer.length = 0;
    this._logHead = 0;
    this._pendingMirrorLine = '';
    this._activeMirrorLine = null;
    this._activeMirrorNeedsResolve = false;
    this._lineDomMap = new WeakMap();
    const logEl = this._getLogEl();
    if (logEl) logEl.innerHTML = '';
  }

  public writeStreamChunk(data: string, type: string = 'stdout'): void {
    const str = String(data ?? '');
    if (!str) return;

    if (this.mode === 'raw') {
      const crlf = this._toCrLf(str);
      this.writeRaw(type === 'stderr' && !str.includes('\x1b[') ? `\x1b[31m${crlf}\x1b[0m` : crlf);
      return;
    }

    this._eraseXtermPromptIfVisible();

    // Check if chunk contains screen-clear control codes (\x1b[2J, \x1b[3J, \x1bc)
    const clearIdx2 = str.lastIndexOf('\x1b[2J');
    const clearIdx3 = str.lastIndexOf('\x1b[3J');
    const clearRis = str.lastIndexOf('\x1bc');
    const lastClear = Math.max(clearIdx2, clearIdx3, clearRis);

    if (lastClear !== -1 && this.xterm) {
      const skipLen = lastClear === clearRis ? 2 : 4;
      const afterClear = str
        .slice(lastClear + skipLen)
        .replace(/^(?:\x1b\[[23]J|\x1b\[(?:\d+;\d+)?H)+/, '');
      this.xterm.reset();
      this._resetPromptTracking();
      this._clearMirrorDomOnly();
      if (afterClear) {
        const colored =
          type === 'stderr' && !afterClear.includes('\x1b[')
            ? `\x1b[31m${this._toCrLf(afterClear)}\x1b[0m`
            : this._toCrLf(afterClear);
        this.xterm.write(colored);
        this._appendMirrorStream(afterClear, type);
      }
    } else {
      if (this.xterm) {
        const formatted =
          type === 'stderr' && !str.includes('\x1b[')
            ? `\x1b[31m${this._toCrLf(str)}\x1b[0m`
            : this._toCrLf(str);
        this.xterm.write(formatted);
      }
      this._appendMirrorStream(str, type);
    }

    if (!this.isCommandRunning()) {
      // Ensure prompt appears on a fresh line if streamed output did not end with \n
      if (this.xterm && this._pendingMirrorLine.length > 0) {
        this.xterm.write('\r\n');
        this._finalizeActiveMirrorLine();
      }
      this._redrawXtermPromptLine();
    }
  }

  public write(data: string, type: string = 'stdout'): void {
    this.writeStreamChunk(data, type);
  }

  public writeln(data: string, type: string = 'stdout'): void {
    this.writeStreamChunk(String(data ?? '') + '\n', type);
  }

  public clear(): void {
    this.clearDecorations();
    this._clearMirrorDomOnly();
    this._resetPromptTracking();
    if (this.mode === 'raw') {
      this._rawReplayChunks = [];
      this._rawReplayHead = 0;
      this._rawReplayLen = 0;
      if (this.xterm) this.xterm.clear();
      return;
    }
    if (this.xterm) {
      this.xterm.reset();
    }
    this.updateActiveLine();
  }

  private _getSearchDecorations(): NonNullable<ISearchOptions['decorations']> {
    if (this._themeMode === 'light') {
      return {
        matchBackground: '#F6E199',
        matchBorder: '#D4A72C',
        matchOverviewRuler: '#D4A72C',
        activeMatchBackground: '#F59E0B',
        activeMatchBorder: '#B45309',
        activeMatchColorOverviewRuler: '#B45309'
      };
    }
    return {
      matchBackground: '#515C6A',
      matchBorder: '#74879F',
      matchOverviewRuler: '#888888',
      activeMatchBackground: '#A3661A',
      activeMatchBorder: '#F59E0B',
      activeMatchColorOverviewRuler: '#F59E0B'
    };
  }

  public onDidChangeSearchResults(listener: (ev: ISearchResultChangeEvent) => void): () => void {
    this._searchResultListeners.add(listener);
    return () => {
      this._searchResultListeners.delete(listener);
    };
  }

  public findNext(query: string, options?: ISearchOptions): boolean {
    if (!this.searchAddon || !query) {
      if (!query) this.clearDecorations();
      return false;
    }
    try {
      return this.searchAddon.findNext(query, {
        ...options,
        decorations: options?.decorations ?? this._getSearchDecorations()
      });
    } catch (_err) {
      void _err;
      return false;
    }
  }

  public findPrevious(query: string, options?: ISearchOptions): boolean {
    if (!this.searchAddon || !query) {
      if (!query) this.clearDecorations();
      return false;
    }
    try {
      return this.searchAddon.findPrevious(query, {
        ...options,
        decorations: options?.decorations ?? this._getSearchDecorations()
      });
    } catch (_err) {
      void _err;
      return false;
    }
  }

  public clearDecorations(): void {
    if (!this.searchAddon) return;
    try {
      this.searchAddon.clearDecorations();
    } catch (_err) {
      void _err;
    }
  }

  public getHistory(): string[] {
    return [...this.history];
  }

  public readLine(
    promptText: string = '',
    options: { signal?: AbortSignal } = {}
  ): Promise<string | null> {
    return this._lineController.readLine(promptText, options);
  }

  public focus(): void {
    if (this.xterm) {
      try {
        this.xterm.focus();
        return;
      } catch (_err) {
        void _err;
      }
    }
    const input = this.container?.querySelector('#cl-repl-input') as HTMLInputElement | null;
    input?.focus();
  }

  private _addDomListener(target: EventTarget, type: string, fn: EventListener): void {
    target.addEventListener(type, fn);
    this._domListeners.push({ target, type, fn });
  }

  private _cleanupDomListeners(): void {
    for (const l of this._domListeners) {
      try {
        l.target.removeEventListener(l.type, l.fn);
      } catch (_err) {
        void _err;
      }
    }
    this._domListeners = [];
  }

  public mount(container: HTMLElement): void {
    this.destroy();
    this._disposed = false;
    this.container = container;

    const initialLogsHtml = this.logs
      .map(
        (item) =>
          `<div class="codelab-log-line ${sanitizeLogType(item.type)}">${ansiToHtml(item.text)}</div>`
      )
      .join('');

    const fontPx = this.options.fontSize || 13;
    const hintText = escapeHtml(this._tabEscape.instructionText);
    this.container.innerHTML = `
      <div class="codelab-terminal codelab-terminal--xterm" id="cl-terminal-surface" tabindex="-1" data-tab-moves-focus="false" style="font-size:${fontPx}px;">
        <span class="codelab-sr-only" id="${this._hintId}" data-cl-preserve-id="true" data-role="terminal-exit-hint">${hintText}</span>
        <span class="codelab-sr-only" id="${this._statusId}" data-cl-preserve-id="true" role="status" aria-live="polite"></span>
        <div class="codelab-xterm-mount" id="cl-xterm-mount"></div>
        <div class="codelab-terminal__mirror" aria-hidden="true">
          <div class="codelab-terminal__log" id="cl-terminal-log">${initialLogsHtml}</div>
          <div class="codelab-pty__active-line" id="cl-pty-active-line">
            <span class="codelab-pty__prompt">${escapeHtml(this.getPrompt())}</span><span class="codelab-pty__before"></span><span class="codelab-pty__cursor blink"> </span><span class="codelab-pty__after"></span>
          </div>
        </div>
        <form class="codelab-repl" id="cl-repl-form" style="position:absolute;opacity:0;width:1px;height:1px;overflow:hidden;">
          <input type="text" class="codelab-repl__input" id="cl-repl-input" autocomplete="off" spellcheck="false" aria-label="Terminal command input" aria-describedby="${this._hintId}" value="${escapeHtml(this.buffer)}">
        </form>
      </div>
    `;

    const xtermMount = this.container.querySelector('#cl-xterm-mount') as HTMLElement | null;
    const replInput = this.container.querySelector('#cl-repl-input') as HTMLInputElement | null;
    const replForm = this.container.querySelector('#cl-repl-form') as HTMLFormElement | null;
    const surface = this.container.querySelector('#cl-terminal-surface') as HTMLElement | null;
    this._logEl = this.container.querySelector('#cl-terminal-log') as HTMLElement | null;
    this._lineDomMap = new WeakMap();
    if (this._logEl && this._logEl.children && this._logEl.children.length === this._logCount()) {
      for (let i = 0; i < this._logEl.children.length; i++) {
        const entry = this._logBuffer[this._logHead + i];
        if (entry) {
          this._lineDomMap.set(entry, this._logEl.children[i] as HTMLElement);
        }
      }
    }

    if (xtermMount && canUseXtermInEnvironment(xtermMount)) {
      const loaded = getLoadedXtermRuntimeClasses();
      if (loaded) {
        this._attachXtermInstance(xtermMount, loaded);
      } else {
        this.updateActiveLine();
        void loadXtermRuntimeClasses(this.options.xtermRuntimeUrl).then((classes) => {
          if (this._disposed || this.container !== container || this.xterm) return;
          if (classes) {
            this._attachXtermInstance(xtermMount, classes);
          } else if (typeof this.options.onXtermUnavailable === 'function') {
            this.options.onXtermUnavailable();
          }
        });
      }
    }

    if (surface) {
      this._addDomListener(surface, 'click', (e) => {
        if (e.target === replInput) return;
        if (this.xterm && this.xterm.hasSelection()) return;
        this.focus();
      });
    }

    if (replInput) {
      const syncFromReplInput = () => {
        if (this.isCommandRunning()) {
          replInput.value = '';
          return;
        }
        const nextVal = replInput.value || '';
        const nextPos =
          typeof replInput.selectionStart === 'number' ? replInput.selectionStart : nextVal.length;
        if (nextVal !== this.buffer || nextPos !== this.cursor) {
          this.buffer = nextVal;
          this.cursor = nextPos;
          this.updateActiveLine();
        }
      };
      this._addDomListener(replInput, 'keydown', (e) => {
        this.handleKeyDown(e as KeyboardEvent);
      });
      this._addDomListener(replInput, 'paste', (e) => {
        const ce = e as ClipboardEvent;
        const text = ce.clipboardData?.getData('text/plain') || '';
        if (text && text.includes('\n')) {
          ce.preventDefault();
          void this.pasteText(text);
        }
      });
      this._addDomListener(replInput, 'input', () => {
        this._tabEscape.handleInput();
        syncFromReplInput();
      });
      this._addDomListener(replInput, 'blur', () => {
        this._tabEscape.handleBlur();
      });
      this._addDomListener(replInput, 'change', syncFromReplInput);
      this._addDomListener(replInput, 'click', syncFromReplInput);
      this._addDomListener(replInput, 'keyup', (e) => {
        const ke = e as KeyboardEvent;
        if (
          ke.key === 'ArrowLeft' ||
          ke.key === 'ArrowRight' ||
          ke.key === 'Home' ||
          ke.key === 'End'
        ) {
          syncFromReplInput();
        }
      });
    }

    if (replForm) {
      this._addDomListener(replForm, 'submit', (e) => {
        e.preventDefault();
        this.submitLine();
      });
    }
  }

  private _handleInterrupt(): void {
    const wasBusy = this.isBusy || this._lineController.hasPendingReadLine();
    this._pasteGeneration++;
    this.isBusy = false;
    if (this.xterm) {
      this.xterm.write('^C\r\n');
      this._resetPromptTracking();
    }
    this._pushMirrorLog('system', wasBusy ? '^C' : `${this.getPrompt()}${this.buffer}^C`);
    this.buffer = '';
    this.cursor = 0;
    this.historyIdx = -1;
    this.searchMode = false;
    this._searchFailed = false;
    this.searchQuery = '';
    this.searchMatchIdx = -1;
    this._lineController.drainReadLineQueue(null);
    if (this.replMode) this.replMode = false;
    if (this.onInterrupt) {
      try {
        this.onInterrupt();
      } catch (_err) {
        void _err;
      }
    }
    this.updateActiveLine();
  }

  private _handleXtermData(data: string): void {
    if (!data) return;

    // Multi-char paste without ESC prefix
    if (data.length > 1 && !data.startsWith('\x1b')) {
      if (data.includes('\x03')) {
        this._handleInterrupt();
        return;
      }
      void this.pasteText(data);
      return;
    }

    // Ctrl+C
    if (data === '\x03') {
      this._handleInterrupt();
      return;
    }

    // Ctrl+L
    if (data === '\x0c') {
      this.clear();
      return;
    }

    if (this.isCommandRunning()) {
      return;
    }

    // Ctrl+R (reverse history search)
    if (data === '\x12') {
      if (!this.searchMode) {
        this.searchMode = true;
        this._searchFailed = false;
        this.searchQuery = '';
        this.searchMatchIdx = -1;
      } else if (this.searchQuery) {
        const nextStart =
          this.searchMatchIdx > 0 ? this.searchMatchIdx - 1 : this.history.length - 1;
        const mIdx = this._lineController.findReverseSearchMatch(this.searchQuery, nextStart);
        this.searchMatchIdx = mIdx;
        this._searchFailed = mIdx === -1;
        if (mIdx !== -1) {
          this.buffer = this.history[mIdx];
          this.cursor = this.buffer.length;
        }
      }
      this.updateActiveLine();
      return;
    }

    if (this.searchMode) {
      if (data === '\x1b' || data === '\x07') {
        this.searchMode = false;
        this._searchFailed = false;
        this.searchQuery = '';
        this.searchMatchIdx = -1;
        this.updateActiveLine();
        return;
      }
      if (data === '\x7f' || data === '\b') {
        this.searchQuery = this.searchQuery.slice(0, -1);
        const mIdx = this._lineController.findReverseSearchMatch(
          this.searchQuery,
          this.history.length - 1
        );
        this.searchMatchIdx = mIdx;
        this._searchFailed = this.searchQuery.length > 0 && mIdx === -1;
        if (mIdx !== -1) {
          this.buffer = this.history[mIdx];
          this.cursor = this.buffer.length;
        }
        this.updateActiveLine();
        return;
      }
      if (data === '\r' || data === '\n') {
        this.searchMode = false;
        this._searchFailed = false;
        this.searchQuery = '';
        this.searchMatchIdx = -1;
        this.submitLine();
        return;
      }
      if (data >= ' ' && !data.startsWith('\x1b')) {
        this.searchQuery += data;
        const mIdx = this._lineController.findReverseSearchMatch(
          this.searchQuery,
          this.history.length - 1
        );
        this.searchMatchIdx = mIdx;
        this._searchFailed = this.searchQuery.length > 0 && mIdx === -1;
        if (mIdx !== -1) {
          this.buffer = this.history[mIdx];
          this.cursor = this.buffer.length;
        }
        this.updateActiveLine();
        return;
      }
      this.searchMode = false;
      this._searchFailed = false;
      this.searchQuery = '';
      this.searchMatchIdx = -1;
    }

    // Enter
    if (data === '\r' || data === '\n') {
      this.submitLine();
      return;
    }

    // Ctrl+D (EOF on empty buffer)
    if (data === '\x04') {
      if (this.buffer === '') {
        if (this._lineController.hasPendingReadLine()) {
          if (this.xterm) {
            this.xterm.write('\r\n');
            this._resetPromptTracking();
          }
          this._lineController.drainReadLineQueue(null);
          this.updateActiveLine();
          return;
        }
        if (this.replMode) {
          this.replMode = false;
          if (this.xterm) {
            this.xterm.write('\r\n');
            this._resetPromptTracking();
          }
          this.updateActiveLine();
          return;
        }
      }
      return;
    }

    // Backspace
    if (data === '\x7f' || data === '\b') {
      if (this.cursor > 0) {
        this.buffer = this.buffer.slice(0, this.cursor - 1) + this.buffer.slice(this.cursor);
        this.cursor--;
        this.updateActiveLine();
      }
      return;
    }

    // Delete
    if (data === '\x1b[3~') {
      if (this.cursor < this.buffer.length) {
        this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(this.cursor + 1);
        this.updateActiveLine();
      }
      return;
    }

    // Tab
    if (data === '\t') {
      this.autoComplete();
      return;
    }

    // ArrowUp / ArrowDown
    if (data === '\x1b[A') {
      if (!this.history.length) return;
      if (this.historyIdx === -1) {
        this.savedBuffer = this.buffer;
        this.historyIdx = this.history.length - 1;
      } else if (this.historyIdx > 0) {
        this.historyIdx--;
      }
      this.buffer = this.history[this.historyIdx] || '';
      this.cursor = this.buffer.length;
      this.updateActiveLine();
      return;
    }
    if (data === '\x1b[B') {
      if (this.historyIdx !== -1) {
        if (this.historyIdx < this.history.length - 1) {
          this.historyIdx++;
          this.buffer = this.history[this.historyIdx] || '';
        } else {
          this.historyIdx = -1;
          this.buffer = this.savedBuffer || '';
        }
        this.cursor = this.buffer.length;
        this.updateActiveLine();
      }
      return;
    }

    // ArrowLeft / ArrowRight
    if (data === '\x1b[D') {
      if (this.cursor > 0) {
        this.cursor--;
        this.updateActiveLine();
      }
      return;
    }
    if (data === '\x1b[C') {
      if (this.cursor < this.buffer.length) {
        this.cursor++;
        this.updateActiveLine();
      }
      return;
    }

    // Word backward / forward (Alt+B / Alt+Left / Ctrl+Left, Alt+F / Alt+Right / Ctrl+Right)
    if (data === '\x1bb' || data === '\x1b[1;3D' || data === '\x1b[1;5D') {
      let pos = this.cursor;
      while (pos > 0 && /\s/.test(this.buffer[pos - 1])) pos--;
      while (pos > 0 && !/\s/.test(this.buffer[pos - 1])) pos--;
      this.cursor = pos;
      this.updateActiveLine();
      return;
    }
    if (data === '\x1bf' || data === '\x1b[1;3C' || data === '\x1b[1;5C') {
      let pos = this.cursor;
      while (pos < this.buffer.length && /\s/.test(this.buffer[pos])) pos++;
      while (pos < this.buffer.length && !/\s/.test(this.buffer[pos])) pos++;
      this.cursor = pos;
      this.updateActiveLine();
      return;
    }

    // Home / Ctrl+A
    if (data === '\x01' || data === '\x1b[H' || data === '\x1bOH' || data === '\x1b[1~') {
      this.cursor = 0;
      this.updateActiveLine();
      return;
    }

    // End / Ctrl+E
    if (data === '\x05' || data === '\x1b[F' || data === '\x1bOF' || data === '\x1b[4~') {
      this.cursor = this.buffer.length;
      this.updateActiveLine();
      return;
    }

    // Ctrl+U (kill before cursor)
    if (data === '\x15') {
      this.buffer = this.buffer.slice(this.cursor);
      this.cursor = 0;
      this.updateActiveLine();
      return;
    }

    // Ctrl+K (kill after cursor)
    if (data === '\x0b') {
      this.buffer = this.buffer.slice(0, this.cursor);
      this.updateActiveLine();
      return;
    }

    // Ctrl+W / Alt+Backspace (delete word backward)
    if (data === '\x17' || data === '\x1b\x7f') {
      let pos = this.cursor;
      while (pos > 0 && /\s/.test(this.buffer[pos - 1])) pos--;
      while (pos > 0 && !/\s/.test(this.buffer[pos - 1])) pos--;
      this.buffer = this.buffer.slice(0, pos) + this.buffer.slice(this.cursor);
      this.cursor = pos;
      this.updateActiveLine();
      return;
    }

    // Printable character
    if (data >= ' ' && !data.startsWith('\x1b')) {
      this.buffer = this.buffer.slice(0, this.cursor) + data + this.buffer.slice(this.cursor);
      this.cursor += data.length;
      this.updateActiveLine();
    }
  }

  public handleKeyDown(e: KeyboardEvent): void {
    if (!e) return;
    const tabAction = this._tabEscape.handleKeyDown(e);
    if (tabAction === 'toggle') {
      e.preventDefault?.();
      return;
    }
    if (tabAction === 'allow-tab') {
      return;
    }
    if (this.mode === 'raw') {
      if (tabAction === 'intercept-tab') {
        e.preventDefault?.();
        this.onData?.(e.shiftKey ? '\x1b[Z' : '\t');
        return;
      }
      if (e.key === 'Escape' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.onData?.('\x1b');
      }
      return;
    }
    const key = e.key;
    const isCtrlOnly = Boolean(e.ctrlKey && !e.metaKey);
    const isMetaOnly = Boolean(e.metaKey && !e.ctrlKey);
    const isCtrl = Boolean(e.ctrlKey || e.metaKey);
    const isFromReplInput = Boolean(e.target && (e.target as HTMLElement).id === 'cl-repl-input');

    if ((isCtrl && (key === 'l' || key === 'L')) || (isMetaOnly && (key === 'k' || key === 'K'))) {
      e.preventDefault?.();
      this.clear();
      return;
    }
    if (
      isMetaOnly &&
      (key === 'c' ||
        key === 'C' ||
        key === 'v' ||
        key === 'V' ||
        key === 'a' ||
        key === 'A' ||
        key === 'x' ||
        key === 'X')
    ) {
      return;
    }
    if (isCtrlOnly && (key === 'c' || key === 'C')) {
      if (e.shiftKey) return;
      e.preventDefault?.();
      this._handleInterrupt();
      return;
    }
    if (this.isCommandRunning()) {
      e.preventDefault?.();
      return;
    }
    if (isCtrl && (key === 'r' || key === 'R')) {
      e.preventDefault?.();
      this._handleXtermData('\x12');
      return;
    }
    if (key === 'Enter') {
      e.preventDefault?.();
      this._handleXtermData('\r');
      return;
    }
    if (tabAction === 'intercept-tab') {
      e.preventDefault?.();
      this._handleXtermData('\t');
      return;
    }
    if (key === 'ArrowUp') {
      e.preventDefault?.();
      this._handleXtermData('\x1b[A');
      return;
    }
    if (key === 'ArrowDown') {
      e.preventDefault?.();
      this._handleXtermData('\x1b[B');
      return;
    }
    if (isCtrlOnly && (key === 'u' || key === 'U')) {
      e.preventDefault?.();
      this._handleXtermData('\x15');
      return;
    }
    if (isCtrlOnly && (key === 'k' || key === 'K')) {
      e.preventDefault?.();
      this._handleXtermData('\x0b');
      return;
    }
    if (isCtrlOnly && (key === 'w' || key === 'W')) {
      e.preventDefault?.();
      this._handleXtermData('\x17');
      return;
    }
    if (isCtrlOnly && (key === 'd' || key === 'D')) {
      e.preventDefault?.();
      this._handleXtermData('\x04');
      return;
    }
    if (key === 'Escape') {
      e.preventDefault?.();
      this._handleXtermData('\x1b');
      return;
    }
    if (isFromReplInput) {
      // Allow native HTMLInputElement editing (typing, Backspace, Delete, SelectAll + fill(''), caret arrows)
      return;
    }
    if (key === 'Backspace') {
      e.preventDefault?.();
      this._handleXtermData(e.altKey ? '\x1b\x7f' : '\x7f');
      return;
    }
    if (key === 'Delete') {
      e.preventDefault?.();
      this._handleXtermData('\x1b[3~');
      return;
    }
    if (key === 'ArrowLeft') {
      e.preventDefault?.();
      this._handleXtermData(e.altKey || isCtrlOnly ? '\x1b[1;5D' : '\x1b[D');
      return;
    }
    if (key === 'ArrowRight') {
      e.preventDefault?.();
      this._handleXtermData(e.altKey || isCtrlOnly ? '\x1b[1;5C' : '\x1b[C');
      return;
    }
    if (key === 'Home' || (isCtrlOnly && (key === 'a' || key === 'A'))) {
      e.preventDefault?.();
      this._handleXtermData('\x01');
      return;
    }
    if (key === 'End' || (isCtrlOnly && (key === 'e' || key === 'E'))) {
      e.preventDefault?.();
      this._handleXtermData('\x05');
      return;
    }
    if (e.altKey && (key === 'b' || key === 'B')) {
      e.preventDefault?.();
      this._handleXtermData('\x1bb');
      return;
    }
    if (e.altKey && (key === 'f' || key === 'F')) {
      e.preventDefault?.();
      this._handleXtermData('\x1bf');
      return;
    }
    if (key && key.length === 1 && !isCtrl && !e.altKey) {
      e.preventDefault?.();
      this._handleXtermData(key);
    }
  }

  public autoComplete(): void {
    this._lineController.autoComplete((outcome) => {
      const candidatesLine = outcome.candidatesLine ?? '';
      if (this.xterm) {
        this.xterm.write(`\r\n${candidatesLine}\r\n`);
        this._resetPromptTracking();
      }
      this._pushMirrorLog('system', `${this.getPrompt()}${this.buffer}`);
      this._pushMirrorLog('stdout', candidatesLine);
      this.updateActiveLine();
    });
  }

  public async pasteText(rawText: string): Promise<void> {
    if (rawText && this.mode === 'raw') {
      if (this.onData) this.onData(String(rawText).replace(/\r?\n/g, '\r'));
      return;
    }
    const pasteGen = ++this._pasteGeneration;
    return this._lineController.pasteText(rawText, {
      isAlive: () => !this._disposed && this._pasteGeneration === pasteGen,
      beforeSubmit: () => this.updateActiveLine()
    });
  }

  public submitLine(): void {
    this._lineController.submitLine({
      onReadLineEcho: (promptSnap, line) => {
        this._searchFailed = false;
        if (this.xterm) {
          this.cursor = this.buffer.length;
          this._redrawXtermPromptLine();
          this.xterm.write('\r\n');
          this._resetPromptTracking();
        }
        this._pushMirrorLog('system', `${promptSnap}${line}`);
      },
      onBeforeCommandEcho: () => {
        this._searchFailed = false;
        if (this.xterm) {
          this.cursor = this.buffer.length;
          this._redrawXtermPromptLine();
          this.xterm.write('\r\n');
          this._resetPromptTracking();
        }
      },
      onCommandEcho: (promptSnap, line) => {
        this._finalizeActiveMirrorLine();
        this._pushMirrorLog('system', `${promptSnap}${line}`);
      },
      onCommandError: (err) => {
        if (typeof console !== 'undefined' && console.debug) {
          console.debug('[xterm] command execution rejected:', err);
        }
        if (!this._disposed) {
          const message = err instanceof Error ? err.message : String(err || 'Command failed');
          if (this._pendingMirrorLine.length > 0) {
            if (this.xterm) this.xterm.write('\r\n');
            this._finalizeActiveMirrorLine();
          }
          this.writeln(message, 'stderr');
        }
      },
      shouldFinalizeAsync: () => !this._disposed,
      onCommandFinally: () => {
        if (this.xterm && this._pendingMirrorLine.length > 0) {
          this.xterm.write('\r\n');
          this._finalizeActiveMirrorLine();
        }
      }
    });
  }

  public updateActiveLine(): void {
    this._redrawXtermPromptLine();

    if (!this.container) return;
    const input = this.container.querySelector('#cl-repl-input') as HTMLInputElement | null;
    if (input) {
      if (input.value !== this.buffer) {
        input.value = this.buffer;
      }
      if (
        typeof document !== 'undefined' &&
        document.activeElement === input &&
        typeof input.setSelectionRange === 'function'
      ) {
        try {
          input.setSelectionRange(this.cursor, this.cursor);
        } catch (_err) {
          void _err;
        }
      }
    }
    const lineEl = this.container.querySelector('#cl-pty-active-line') as HTMLElement | null;
    if (!lineEl) return;

    if (this.mode === 'raw') {
      lineEl.setAttribute('data-raw', 'true');
      lineEl.style.display = 'none';
      return;
    }
    lineEl.removeAttribute('data-raw');

    if (this.isCommandRunning()) {
      lineEl.setAttribute('data-busy', 'true');
      lineEl.style.display = 'none';
      lineEl.innerHTML =
        '<span class="codelab-pty__prompt"></span><span class="codelab-pty__before"></span><span class="codelab-pty__cursor"></span><span class="codelab-pty__after"></span>';
      return;
    }

    lineEl.removeAttribute('data-busy');
    lineEl.style.display = '';
    const failedSearch =
      this.searchMode &&
      (this._searchFailed || (this.searchQuery.length > 0 && this.searchMatchIdx === -1));
    const prompt = this.searchMode
      ? `${failedSearch ? '(failed reverse-i-search)' : '(reverse-i-search)'}\`${this.searchQuery}\`: `
      : this.getPrompt();
    const before = this.buffer.slice(0, this.cursor);
    const cursorChar = this.cursor < this.buffer.length ? this.buffer[this.cursor] : ' ';
    const after = this.cursor < this.buffer.length ? this.buffer.slice(this.cursor + 1) : '';
    lineEl.innerHTML = `<span class="codelab-pty__prompt">${escapeHtml(prompt)}</span><span class="codelab-pty__before">${escapeHtml(before)}</span><span class="codelab-pty__cursor blink">${escapeHtml(cursorChar)}</span><span class="codelab-pty__after">${escapeHtml(after)}</span>`;
  }

  public render(): void {
    if (this.container && !this.xterm) {
      this.mount(this.container);
      return;
    }
    this.updateActiveLine();
    this._scheduleFit();
  }

  private _attachXtermInstance(xtermMount: HTMLElement, classes: XtermRuntimeClasses): void {
    if (this._disposed || this.xterm) return;
    const {
      Terminal: XtermTerminal,
      FitAddon: XtermFitAddon,
      SearchAddon: XtermSearchAddon,
      WebLinksAddon: XtermWebLinksAddon
    } = classes;
    const computedMono =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(xtermMount).getPropertyValue('--cl-font-mono').trim()
        : '';
    const term = new XtermTerminal({
      fontFamily:
        this.options.fontFamily ||
        computedMono ||
        '"Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
      fontSize: this.options.fontSize || 13,
      lineHeight: 1.35,
      cursorBlink: true,
      cursorStyle: 'block',
      convertEol: this.mode !== 'raw',
      scrollback: this.maxScrollback,
      allowProposedApi: true,
      screenReaderMode: this.options.screenReaderMode !== false,
      theme: getXtermTheme(this._themeMode)
    });

    const fitAddon = new XtermFitAddon();
    term.loadAddon(fitAddon);

    let searchAddon: SearchAddon | null = null;
    if (typeof XtermSearchAddon === 'function') {
      searchAddon = new XtermSearchAddon();
      term.loadAddon(searchAddon);
      if (typeof searchAddon.onDidChangeResults === 'function') {
        this._searchResultsDisposable = searchAddon.onDidChangeResults((ev) => {
          for (const listener of this._searchResultListeners) {
            try {
              listener(ev);
            } catch (_err) {
              void _err;
            }
          }
        });
      }
    }

    const webLinksAddon = new XtermWebLinksAddon((_event, uri) => {
      if (this.options.onOpenUrl) {
        const handled = this.options.onOpenUrl(uri);
        if (handled === true) return;
      }
      if (typeof window !== 'undefined') {
        window.open(uri, '_blank', 'noopener,noreferrer');
      }
    });
    term.loadAddon(webLinksAddon);

    // Register file:line:col clickable diagnostic links
    term.registerLinkProvider({
      provideLinks: (bufferLineNumber, callback) => {
        const line = term.buffer.active.getLine(bufferLineNumber - 1);
        if (!line) {
          callback(undefined);
          return;
        }
        const lineText = line.translateToString(true);
        const links: Array<{
          range: { start: { x: number; y: number }; end: { x: number; y: number } };
          text: string;
          activate: () => void;
        }> = [];
        FILE_LINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = FILE_LINK_RE.exec(lineText)) !== null) {
          const fullMatch = m[0];
          const relFile = m[1];
          const lineNum = Number(m[2] || m[4] || 1);
          const colNum = Number(m[3] || m[5] || 1);
          const startX = m.index + 1;
          const endX = m.index + fullMatch.length;
          links.push({
            range: {
              start: { x: startX, y: bufferLineNumber },
              end: { x: endX, y: bufferLineNumber }
            },
            text: fullMatch,
            activate: () => {
              if (this.options.onOpenFileLink) {
                this.options.onOpenFileLink(relFile, lineNum, colNum);
              }
            }
          });
        }
        callback(links.length > 0 ? links : undefined);
      }
    });

    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown') return true;
      const tabAction = this._tabEscape.handleKeyDown(ev);
      if (tabAction === 'toggle') {
        ev.preventDefault();
        return false;
      }
      if (tabAction === 'allow-tab') {
        return false;
      }
      const isMetaOnly = ev.metaKey && !ev.ctrlKey;
      const isCtrlOnly = ev.ctrlKey && !ev.metaKey;
      // Cmd+C (macOS) or Ctrl+Shift+C copies selection when present
      if (
        (isMetaOnly && (ev.key === 'c' || ev.key === 'C')) ||
        (isCtrlOnly && ev.shiftKey && (ev.key === 'c' || ev.key === 'C'))
      ) {
        if (
          term.hasSelection() &&
          typeof navigator !== 'undefined' &&
          navigator.clipboard?.writeText
        ) {
          navigator.clipboard.writeText(term.getSelection()).catch((err) => {
            if (typeof console !== 'undefined' && console.debug) {
              console.debug('[xterm] clipboard write failed:', err);
            }
          });
        }
        return false;
      }
      // Cmd+K clears terminal on macOS
      if (isMetaOnly && (ev.key === 'k' || ev.key === 'K')) {
        ev.preventDefault();
        this.clear();
        return false;
      }
      // Ctrl+F / Cmd+F opens terminal Find bar via workbench handler
      if (
        (isMetaOnly || isCtrlOnly) &&
        !ev.shiftKey &&
        !ev.altKey &&
        (ev.key === 'f' || ev.key === 'F')
      ) {
        return false;
      }
      // Raw mode: Ctrl+C/L/R and friends belong to the guest pty, not the line editor.
      if (this.mode === 'raw') {
        if (ev.ctrlKey && ev.key === '`') return false;
        if (isMetaOnly && (ev.key === 'p' || ev.key === 'P' || ev.key === 'j' || ev.key === 'J'))
          return false;
        return true;
      }
      // Allow workbench toggle shortcuts (Ctrl+`, Cmd+J, Cmd+P, Cmd+Shift+P) to bubble to workbench
      if (ev.ctrlKey && ev.key === '`') {
        return false;
      }
      if (isMetaOnly && (ev.key === 'p' || ev.key === 'P' || ev.key === 'j' || ev.key === 'J')) {
        return false;
      }
      return true;
    });

    term.open(xtermMount);
    this.xterm = term;
    this.fitAddon = fitAddon;
    this.searchAddon = searchAddon;

    const helperTextarea = xtermMount.querySelector(
      '.xterm-helper-textarea'
    ) as HTMLTextAreaElement | null;
    if (helperTextarea) {
      helperTextarea.setAttribute(
        'aria-describedby',
        updateAriaDescribedByTokens(helperTextarea.getAttribute('aria-describedby'), [this._hintId])
      );
      this._addDomListener(helperTextarea, 'blur', () => {
        this._tabEscape.handleBlur();
      });
    }
    const replInput = this.container?.querySelector('#cl-repl-input') as HTMLInputElement | null;
    if (replInput) {
      // Keep hidden mirror input out of the Tab order when xterm owns focus so Escape->Tab exits the terminal pane
      replInput.setAttribute('tabindex', '-1');
    }

    if (this.mode === 'raw') {
      const replay = this.getRawReplay();
      if (replay) term.write(replay);
    } else {
      // Replay initial logs if session already had history before remount
      for (const entry of this.logs) {
        const txt = String(entry.text || '');
        if (!txt) continue;
        const withNewline = txt.endsWith('\n') ? txt : txt + '\n';
        term.write(this._toCrLf(withNewline));
      }
    }

    term.onData((data) => {
      if (this.mode === 'raw') {
        if (this.onData) this.onData(data);
        return;
      }
      this._handleXtermData(data);
    });

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => {
        this._scheduleFit();
      });
      this._resizeObserver.observe(xtermMount);
    }

    this._scheduleFit();
    this.updateActiveLine();
  }

  public destroy(): void {
    this._disposed = true;
    this._tabEscape.reset();
    this._pasteGeneration++;
    this._lineController.drainReadLineQueue(null);
    this._clearPendingMirrorDomUpdates();
    this._logEl = null;
    this._lineDomMap = new WeakMap();
    this._cleanupDomListeners();
    if (this._fitRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._fitRaf);
      this._fitRaf = 0;
    }
    if (this._resizeObserver) {
      try {
        this._resizeObserver.disconnect();
      } catch (_err) {
        void _err;
      }
      this._resizeObserver = null;
    }
    if (this._searchResultsDisposable) {
      try {
        this._searchResultsDisposable.dispose();
      } catch (_err) {
        void _err;
      }
      this._searchResultsDisposable = null;
    }
    this._searchResultListeners.clear();
    if (this.searchAddon) {
      try {
        this.searchAddon.clearDecorations();
      } catch (_err) {
        void _err;
      }
      this.searchAddon = null;
    }
    if (this.xterm) {
      try {
        this.xterm.dispose();
      } catch (_err) {
        void _err;
      }
      this.xterm = null;
    }
    this.fitAddon = null;
    this._resetPromptTracking();
  }
}
