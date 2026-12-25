/**
 * @innovatorved/code-lab — Shared Leveled Logger & Typed Error Hierarchy
 * ============================================================================
 * Bundled as `CodeLabLogger` into the runtime, shell, terminal, and workbench
 * bundles so no subsystem needs empty `catch` blocks or ad-hoc console calls.
 * Re-exports the single unified `CodeLabError` and `isCodeLabError` from
 * `@code-lab/core`.
 */

import {
  CodeLabError,
  isCodeLabError,
  type CodeLabErrorCode,
  type CodeLabErrorOptions
} from '../packages/core/src/errors';

export { CodeLabError, isCodeLabError, type CodeLabErrorCode, type CodeLabErrorOptions };

export const LOG_PREFIX = '[code-lab]';

export type CodeLabLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface CodeLabLogSink {
  debug?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

export interface CodeLabLoggerOptions {
  logger?: CodeLabLogSink | null;
  debug?: boolean;
  prefix?: string;
}

export interface CodeLabLogger {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

/**
 * Small leveled logger. Hosts can pass `options.logger` to route diagnostics
 * into their own telemetry; `options.debug` enables verbose output. Errors and
 * warnings are never silently discarded.
 */
export function createLogger(options: CodeLabLoggerOptions = {}): CodeLabLogger {
  const sink = options.logger ?? null;
  const debugEnabled = options.debug === true;
  const prefix = options.prefix || LOG_PREFIX;

  const write = (level: CodeLabLogLevel, args: unknown[]): void => {
    if (level === 'debug' && !debugEnabled) return;
    if (sink && typeof sink[level] === 'function') {
      let sinkError: unknown = null;
      try {
        (sink[level] as (...a: unknown[]) => void)(...args);
        return;
      } catch (err) {
        // A broken host logger must not break the IDE; fall through to console.
        sinkError = err;
      }
      void sinkError;
    }
    const consoleObj = typeof console !== 'undefined' ? console : null;
    const fn = consoleObj ? consoleObj[level] : null;
    if (typeof fn === 'function') {
      fn.call(consoleObj, prefix, ...args);
    }
  };

  return {
    debug: (...args: unknown[]) => write('debug', args),
    info: (...args: unknown[]) => write('info', args),
    warn: (...args: unknown[]) => write('warn', args),
    error: (...args: unknown[]) => write('error', args)
  };
}

export const DEFAULT_LOGGER: CodeLabLogger = createLogger();

const _loggerNamespace = {
  LOG_PREFIX,
  CodeLabError,
  isCodeLabError,
  createLogger,
  DEFAULT_LOGGER
};

const _globalRoot =
  typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : null;
if (_globalRoot && !_globalRoot.CodeLabLogger) {
  _globalRoot.CodeLabLogger = _loggerNamespace;
}

export default _loggerNamespace;
