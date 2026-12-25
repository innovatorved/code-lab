/**
 * @innovatorved/code-lab — Shared Headless Terminal Line Controller
 * ============================================================================
 * Pure, DOM-free interactive line-editor controller shared by both
 * `PTYTerminalEngine` (`src/terminal.ts`) and `XtermTerminalEngine`
 * (`src/workbench/xterm-adapter.ts`).
 *
 * Centralizes:
 * - Log type sanitization (`VALID_LOG_TYPES`, `sanitizeLogType`)
 * - Reverse incremental history search (`findReverseSearchMatch`)
 * - Abortable `readLine` queue management with prompt-preservation guard
 * - Tab completion & longest-common-prefix (LCP) calculation
 * - Multi-line `pasteText` sequencing with lifecycle `isAlive` guard
 * - `submitLine` readline resolution, input reset, bounded deduplicated history,
 *   empty-line handling, and sync/async `isBusy` lifecycle
 */

export const VALID_LOG_TYPES: ReadonlySet<string> = new Set([
  'stdout',
  'stderr',
  'system',
  'info',
  'warn',
  'error',
  'success'
]);

export function sanitizeLogType(type?: unknown): string {
  const t = String(type || 'stdout').trim();
  return VALID_LOG_TYPES.has(t) ? t : 'stdout';
}

export function findReverseSearchMatch(
  history: readonly string[],
  query: string,
  startIdx?: number
): number {
  if (!query || !history.length) return -1;
  const from =
    typeof startIdx === 'number'
      ? Math.min(startIdx, history.length - 1)
      : history.length - 1;
  for (let i = from; i >= 0; i--) {
    if (history[i] && history[i].includes(query)) {
      return i;
    }
  }
  return -1;
}

export interface CompletionResult {
  matches: string[];
  token: string;
  tokenStart: number;
}

export type CompletionProvider = (
  buffer: string,
  cursor: number
) => CompletionResult | null | undefined;

export interface AutoCompleteOutcome {
  matched: boolean;
  buffer: string;
  cursor: number;
  matches: string[];
  /** Non-null when multiple matches exist and should be rendered by the engine. */
  candidatesLine: string | null;
}

export function computeLongestCommonPrefix(values: readonly string[]): string {
  if (values.length === 0) return '';
  let lcp = values[0];
  for (let i = 1; i < values.length; i++) {
    const candidate = values[i];
    let j = 0;
    while (j < lcp.length && j < candidate.length && lcp[j] === candidate[j]) {
      j++;
    }
    lcp = lcp.slice(0, j);
    if (lcp.length === 0) break;
  }
  return lcp;
}

export function computeAutoComplete(
  buffer: string,
  cursor: number,
  getCompletions: CompletionProvider | null | undefined
): AutoCompleteOutcome | null {
  if (typeof getCompletions !== 'function') return null;
  const res = getCompletions(buffer, cursor);
  if (!res || !Array.isArray(res.matches) || res.matches.length === 0) return null;

  const matches = res.matches;
  if (matches.length === 1) {
    const match = matches[0];
    const appendChar = match.endsWith('/') ? '' : ' ';
    const before = buffer.slice(0, res.tokenStart);
    const after = buffer.slice(cursor);
    const nextBuffer = before + match + appendChar + after;
    const nextCursor = before.length + match.length + appendChar.length;
    return {
      matched: true,
      buffer: nextBuffer,
      cursor: nextCursor,
      matches,
      candidatesLine: null
    };
  }

  const lcp = computeLongestCommonPrefix(matches);
  let nextBuffer = buffer;
  let nextCursor = cursor;
  if (lcp.length > res.token.length) {
    const before = buffer.slice(0, res.tokenStart);
    const after = buffer.slice(cursor);
    nextBuffer = before + lcp + after;
    nextCursor = before.length + lcp.length;
  }

  return {
    matched: true,
    buffer: nextBuffer,
    cursor: nextCursor,
    matches,
    candidatesLine: matches.join('  ')
  };
}

export interface ReadLineOptions {
  signal?: AbortSignal;
}

export interface ReadLineQueueItem {
  promptText: string;
  prevPrompt: string | null;
  _activated: boolean;
  cleanup: (() => void) | null;
  resolve: (value: string | null) => void;
}

export type ReadLineQueueEntry = ReadLineQueueItem | ((value: string | null) => void);

export interface TerminalLineHost {
  buffer: string;
  cursor: number;
  history: string[];
  historyIdx: number;
  maxHistory: number;
  promptOverride: string | null;
  searchMode: boolean;
  searchQuery: string;
  searchMatchIdx: number;
  isBusy: boolean;
  onCommand: ((line: string) => Promise<unknown> | unknown) | null;
  getCompletions: CompletionProvider | null | undefined;
  getPrompt(): string;
  isCommandRunning(): boolean;
  updateActiveLine(): void;
  submitLine(): void;
}

export interface TerminalLineControllerOptions {
  onDebugError?: (message: string, err: unknown) => void;
}

export interface PasteTextOptions {
  isAlive: () => boolean;
  beforeSubmit?: () => void;
  pollIntervalMs?: number;
}

export interface SubmitLineHooks {
  /** Called before input reset when resolving a pending `readLine` request. */
  onReadLineEcho?: (promptSnap: string, line: string) => void;
  /** Called before input reset when submitting a command line. */
  onBeforeCommandEcho?: (promptSnap: string, line: string) => void;
  /** Called after input reset to record/render the echoed command line. */
  onCommandEcho?: (promptSnap: string, line: string) => void;
  /** Called before clearing `isBusy` and refreshing the active line when a command completes. */
  onCommandFinally?: () => void;
  /** Guard evaluated when an async `onCommand` promise settles; returning `false` skips finalization. */
  shouldFinalizeAsync?: () => boolean;
  /** Called if an async `onCommand` promise rejects. */
  onCommandError?: (err: unknown) => void;
  /**
   * When `true` (default), empty or whitespace-only lines echo the prompt and
   * refresh the active line without invoking `onCommand` or toggling `isBusy`.
   */
  skipEmptyCommand?: boolean;
}

export class TerminalLineController {
  private readonly _host: TerminalLineHost;
  private readonly _onDebugError: ((message: string, err: unknown) => void) | null;
  private readonly _readLineQueue: ReadLineQueueEntry[] = [];

  constructor(host: TerminalLineHost, options: TerminalLineControllerOptions = {}) {
    this._host = host;
    this._onDebugError = typeof options.onDebugError === 'function' ? options.onDebugError : null;
  }

  public get queue(): ReadLineQueueEntry[] {
    return this._readLineQueue;
  }

  public hasPendingReadLine(): boolean {
    return this._readLineQueue.length > 0;
  }

  private _reportDebugError(message: string, err: unknown): void {
    if (this._onDebugError) {
      this._onDebugError(message, err);
    }
  }

  private _resetInputState(): void {
    this._host.buffer = '';
    this._host.cursor = 0;
    this._host.historyIdx = -1;
    this._host.searchMode = false;
    this._host.searchQuery = '';
    this._host.searchMatchIdx = -1;
  }

  public findReverseSearchMatch(query: string, startIdx?: number): number {
    return findReverseSearchMatch(this._host.history, query, startIdx);
  }

  public activateNextReadLine(): void {
    if (this._readLineQueue.length === 0) return;
    const head = this._readLineQueue[0];
    if (head && typeof head === 'object' && !head._activated) {
      head._activated = true;
      head.prevPrompt = this._host.promptOverride;
      if (head.promptText) {
        this._host.promptOverride = head.promptText;
      }
    }
  }

  public drainReadLineQueue(result: string | null = null): void {
    if (this._readLineQueue.length === 0) return;
    const queued = this._readLineQueue.splice(0, this._readLineQueue.length);
    let restoredPrompt: string | null | undefined = undefined;
    for (const entry of queued) {
      if (entry && typeof entry === 'object' && entry._activated && restoredPrompt === undefined) {
        restoredPrompt = entry.prevPrompt;
      }
      if (entry && typeof entry === 'object' && typeof entry.cleanup === 'function') {
        entry.cleanup();
      }
    }
    if (restoredPrompt !== undefined) {
      this._host.promptOverride = restoredPrompt;
    }
    for (const entry of queued) {
      if (typeof entry === 'function') {
        try {
          entry(result);
        } catch (err) {
          this._reportDebugError('readLine callback threw during drain.', err);
        }
      } else if (entry && typeof entry.resolve === 'function') {
        try {
          entry.resolve(result);
        } catch (err) {
          this._reportDebugError('readLine resolve threw during drain.', err);
        }
      }
    }
  }

  public readLine(promptText: string = '', options: ReadLineOptions = {}): Promise<string | null> {
    if (options && options.signal && options.signal.aborted) {
      return Promise.resolve(null);
    }
    return new Promise<string | null>((resolve) => {
      const item: ReadLineQueueItem = {
        promptText: String(promptText ?? ''),
        prevPrompt: null,
        _activated: false,
        cleanup: null,
        resolve
      };
      if (options && options.signal && typeof options.signal.addEventListener === 'function') {
        const signal = options.signal;
        const onAbort = (): void => {
          const idx = this._readLineQueue.indexOf(item);
          if (idx !== -1) {
            this._readLineQueue.splice(idx, 1);
            if (item._activated) {
              this._host.promptOverride = item.prevPrompt;
              this.activateNextReadLine();
            }
            this._host.updateActiveLine();
            resolve(null);
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        item.cleanup = () => {
          try {
            signal.removeEventListener('abort', onAbort);
          } catch (err) {
            this._reportDebugError('readLine abort listener cleanup failed.', err);
          }
        };
      }
      this._readLineQueue.push(item);
      this.activateNextReadLine();
      this._host.updateActiveLine();
    });
  }

  public autoComplete(
    onCandidates?: (outcome: AutoCompleteOutcome) => void
  ): AutoCompleteOutcome | null {
    const outcome = computeAutoComplete(
      this._host.buffer,
      this._host.cursor,
      this._host.getCompletions
    );
    if (!outcome) return null;

    this._host.buffer = outcome.buffer;
    this._host.cursor = outcome.cursor;

    if (outcome.candidatesLine === null) {
      this._host.updateActiveLine();
    } else if (typeof onCandidates === 'function') {
      onCandidates(outcome);
    } else {
      this._host.updateActiveLine();
    }
    return outcome;
  }

  public async pasteText(rawText: string, options: PasteTextOptions): Promise<void> {
    if (!rawText || this._host.isCommandRunning()) return;
    const normalized = String(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!normalized.includes('\n')) {
      this._host.buffer =
        this._host.buffer.slice(0, this._host.cursor) +
        normalized +
        this._host.buffer.slice(this._host.cursor);
      this._host.cursor += normalized.length;
      this._host.updateActiveLine();
      return;
    }

    const pollIntervalMs =
      typeof options.pollIntervalMs === 'number' && options.pollIntervalMs > 0
        ? options.pollIntervalMs
        : 10;
    const parts = normalized.split('\n');
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (i < parts.length - 1) {
        this._host.buffer =
          this._host.buffer.slice(0, this._host.cursor) +
          seg +
          this._host.buffer.slice(this._host.cursor);
        this._host.cursor = this._host.buffer.length;
        if (typeof options.beforeSubmit === 'function') {
          options.beforeSubmit();
        }
        this._host.submitLine();
        while (options.isAlive() && this._host.isCommandRunning()) {
          await new Promise<void>((resolve) => setTimeout(resolve, pollIntervalMs));
        }
        if (!options.isAlive()) return;
      } else if (seg.length > 0) {
        this._host.buffer = seg;
        this._host.cursor = seg.length;
        this._host.updateActiveLine();
      }
    }
  }

  public submitLine(hooks: SubmitLineHooks = {}): void {
    if (this._readLineQueue.length > 0) {
      const line = this._host.buffer;
      const promptSnap = this._host.getPrompt();
      if (typeof hooks.onReadLineEcho === 'function') {
        hooks.onReadLineEcho(promptSnap, line);
      }
      this._resetInputState();

      const entry = this._readLineQueue.shift();
      if (entry && typeof entry === 'object' && typeof entry.cleanup === 'function') {
        entry.cleanup();
      }
      if (typeof entry === 'function') {
        this._host.updateActiveLine();
        entry(line);
      } else if (entry && typeof entry.resolve === 'function') {
        this._host.promptOverride = entry.prevPrompt;
        this.activateNextReadLine();
        this._host.updateActiveLine();
        entry.resolve(line);
      }
      return;
    }

    if (this._host.isBusy) {
      return;
    }

    const line = this._host.buffer;
    const promptSnap = this._host.getPrompt();
    if (typeof hooks.onBeforeCommandEcho === 'function') {
      hooks.onBeforeCommandEcho(promptSnap, line);
    }

    this._resetInputState();

    if (typeof hooks.onCommandEcho === 'function') {
      hooks.onCommandEcho(promptSnap, line);
    }

    const trimmed = line.trim();
    if (trimmed && this._host.history[this._host.history.length - 1] !== trimmed) {
      this._host.history.push(trimmed);
      const maxHist =
        typeof this._host.maxHistory === 'number' && this._host.maxHistory > 0
          ? this._host.maxHistory
          : 1000;
      if (this._host.history.length > maxHist) {
        this._host.history.splice(0, this._host.history.length - maxHist);
      }
    }

    const skipEmptyCommand = hooks.skipEmptyCommand !== false;
    if (!this._host.onCommand || (skipEmptyCommand && !trimmed)) {
      this._host.updateActiveLine();
      return;
    }

    this._host.isBusy = true;
    this._host.updateActiveLine();

    let cmdResult: unknown;
    try {
      cmdResult = this._host.onCommand(line);
    } catch (err) {
      this._host.isBusy = false;
      this._host.updateActiveLine();
      throw err;
    }

    const isThenable =
      cmdResult !== null &&
      (typeof cmdResult === 'object' || typeof cmdResult === 'function') &&
      typeof (cmdResult as PromiseLike<unknown>).then === 'function';

    if (isThenable) {
      Promise.resolve(cmdResult)
        .catch((err: unknown) => {
          if (typeof hooks.onCommandError === 'function') {
            hooks.onCommandError(err);
          } else {
            this._reportDebugError('Terminal onCommand promise rejected.', err);
          }
        })
        .finally(() => {
          if (typeof hooks.shouldFinalizeAsync === 'function' && !hooks.shouldFinalizeAsync()) {
            return;
          }
          if (typeof hooks.onCommandFinally === 'function') {
            hooks.onCommandFinally();
          }
          this._host.isBusy = false;
          this._host.updateActiveLine();
        });
    } else {
      if (typeof hooks.onCommandFinally === 'function') {
        hooks.onCommandFinally();
      }
      this._host.isBusy = false;
      this._host.updateActiveLine();
    }
  }
}

const _terminalLineControllerNamespace = {
  VALID_LOG_TYPES,
  sanitizeLogType,
  findReverseSearchMatch,
  computeLongestCommonPrefix,
  computeAutoComplete,
  TerminalLineController
};

const _globalRoot =
  typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : null;
if (_globalRoot && !_globalRoot.CodeLabTerminalLineController) {
  _globalRoot.CodeLabTerminalLineController = _terminalLineControllerNamespace;
}

export default _terminalLineControllerNamespace;
