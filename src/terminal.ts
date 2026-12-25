// @ts-nocheck
/**
 * @innovatorved/code-lab - Pure-JS PTY Terminal Emulator Component
 *
 * High-fidelity, self-contained terminal emulator engine providing:
 * - Inline prompt with cwd awareness (codelab:${cwd}$ )
 * - Interactive REPL sub-mode (> ) with .exit and Ctrl+D/Ctrl+C
 * - Character-by-character editing with cursor navigation:
 *   ArrowLeft, ArrowRight, Home, End, Ctrl+A, Ctrl+E, Ctrl+U, Ctrl+K, Backspace, Delete
 * - Tab auto-completion for built-in commands and VFS filesystem paths
 * - History navigation (ArrowUp, ArrowDown)
 * - ANSI 16/256 SGR escape sequence translation to styled Geist HTML spans
 * - Headless DOM safety (defensive guards for Node.js test environments)
 *
 * (C) 2026 InnovatorVed / CodeLab. MIT License.
 */

(function (root, factory) {
  const exports = factory();
  if (root) {
    root.CodeLabTerminal = exports;
    root.PTYTerminalEngine = exports.PTYTerminalEngine;
    root.createPTYTerminalEngine = exports.createPTYTerminalEngine;
    root.createTerminal = exports.createTerminal;
    root.ansiToHtml = exports.ansiToHtml;
    root.parseAnsiToHtml = exports.parseAnsiToHtml;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exports;
  } else if (typeof define === 'function' && define.amd) {
    define([], function () { return exports; });
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const _termRoot = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  const _terminalLogger = (_termRoot && _termRoot.CodeLabLogger && typeof _termRoot.CodeLabLogger.createLogger === 'function')
    ? _termRoot.CodeLabLogger.createLogger()
    : {
        debug() {},
        info(...args) { if (typeof console !== 'undefined' && console.info) console.info('[code-lab]', ...args); },
        warn(...args) { if (typeof console !== 'undefined' && console.warn) console.warn('[code-lab]', ...args); },
        error(...args) { if (typeof console !== 'undefined' && console.error) console.error('[code-lab]', ...args); }
      };

  const ANSI_CODE_MAP = {
    1: 'cl-ansi-bold',
    2: 'cl-ansi-dim',
    3: 'cl-ansi-italic',
    4: 'cl-ansi-underline',
    7: 'cl-ansi-inverse',
    9: 'cl-ansi-strike',
    30: 'cl-ansi-black',
    31: 'cl-ansi-red',
    32: 'cl-ansi-green',
    33: 'cl-ansi-yellow',
    34: 'cl-ansi-blue',
    35: 'cl-ansi-magenta',
    36: 'cl-ansi-cyan',
    37: 'cl-ansi-white',
    90: 'cl-ansi-gray',
    91: 'cl-ansi-bright-red',
    92: 'cl-ansi-bright-green',
    93: 'cl-ansi-bright-yellow',
    94: 'cl-ansi-bright-blue',
    95: 'cl-ansi-bright-magenta',
    96: 'cl-ansi-bright-cyan',
    97: 'cl-ansi-bright-white',
    40: 'cl-ansi-bg-black',
    41: 'cl-ansi-bg-red',
    42: 'cl-ansi-bg-green',
    43: 'cl-ansi-bg-yellow',
    44: 'cl-ansi-bg-blue',
    45: 'cl-ansi-bg-magenta',
    46: 'cl-ansi-bg-cyan',
    47: 'cl-ansi-bg-white',
    100: 'cl-ansi-bg-bright-black',
    101: 'cl-ansi-bg-bright-red',
    102: 'cl-ansi-bg-bright-green',
    103: 'cl-ansi-bg-bright-yellow',
    104: 'cl-ansi-bg-bright-blue',
    105: 'cl-ansi-bg-bright-magenta',
    106: 'cl-ansi-bg-bright-cyan',
    107: 'cl-ansi-bg-bright-white'
  };

  const ANSI_256_PALETTE = [
    '#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
    '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff'
  ];

  function ansi256ToColor(n) {
    const idx = Number(n);
    if (!Number.isFinite(idx) || idx < 0 || idx > 255) return null;
    if (idx < 16) return ANSI_256_PALETTE[idx];
    if (idx < 232) {
      const c = idx - 16;
      const r = Math.floor(c / 36);
      const g = Math.floor((c % 36) / 6);
      const b = c % 6;
      const toChannel = v => (v === 0 ? 0 : 55 + v * 40);
      return `rgb(${toChannel(r)}, ${toChannel(g)}, ${toChannel(b)})`;
    }
    const gray = 8 + (idx - 232) * 10;
    return `rgb(${gray}, ${gray}, ${gray})`;
  }

  function escapeHtml(str) {
    const htmlHelper = _termRoot && _termRoot.CodeLabHtml;
    if (htmlHelper && typeof htmlHelper.escapeHtml === 'function') {
      return htmlHelper.escapeHtml(str);
    }
    throw new Error('CodeLabHtml.escapeHtml is not available on global root');
  }

  function resolveAnsiControlCodes(raw) {
    if (!raw) return '';
    const s = String(raw);
    if (!s.includes('\x1b') && !s.includes('\r')) return s;

    let text = s;
    // Strip OSC sequences (e.g. window title \x1b]0;...\x07) while preserving OSC-8 link visible labels
    text = text.replace(/\x1b\]8;[^;]*;[^\x07\x1b]*(?:\x07|\x1b\\)([\s\S]*?)\x1b\]8;;(?:\x07|\x1b\\)/g, '$1');
    text = text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');

    const clearIdx2 = text.lastIndexOf('\x1b[2J');
    const clearIdx3 = text.lastIndexOf('\x1b[3J');
    const clearRis = text.lastIndexOf('\x1bc');
    const lastClear = Math.max(clearIdx2, clearIdx3, clearRis);
    if (lastClear !== -1) {
      const skipLen = lastClear === clearRis ? 2 : 4;
      text = text.slice(lastClear + skipLen);
      text = text.replace(/^(?:\x1b\[[23]J|\x1b\[(?:\d+;\d+)?H)+/, '');
    }

    text = text.replace(/\r\n/g, '\n');
    const rawLines = text.split('\n');
    const resolvedLines = [];

    for (let l = 0; l < rawLines.length; l++) {
      let line = rawLines[l];

      while (/\x1b\[(?:1)?A/.test(line)) {
        const upMatch = /\x1b\[(?:1)?A/.exec(line);
        const beforeUp = line.slice(0, upMatch.index);
        let afterUp = line.slice(upMatch.index + upMatch[0].length);
        if (resolvedLines.length > 0) {
          if (afterUp.includes('\x1b[2K')) {
            afterUp = afterUp.slice(afterUp.lastIndexOf('\x1b[2K') + 4);
            resolvedLines[resolvedLines.length - 1] = afterUp;
          } else if (afterUp.includes('\r')) {
            const parts = afterUp.split('\r');
            resolvedLines[resolvedLines.length - 1] = parts[parts.length - 1];
          } else {
            resolvedLines[resolvedLines.length - 1] = afterUp;
          }
          line = beforeUp;
        } else {
          line = beforeUp + afterUp;
        }
      }

      if (line.includes('\x1b[2K')) {
        const idx = line.lastIndexOf('\x1b[2K');
        line = line.slice(idx + 4);
      }

      if (line.includes('\r')) {
        const parts = line.split('\r');
        line = parts[parts.length - 1];
      }

      line = line.replace(/\x1b\[[0]?K/g, '');
      line = line.replace(/\x1b\[(?:1)?G/g, '');
      resolvedLines.push(line);
    }

    return resolvedLines.join('\n');
  }

  function ansiToHtml(str) {
    if (!str) return '';
    const resolved = resolveAnsiControlCodes(String(str));
    if (!resolved.includes('\x1b[')) {
      return escapeHtml(resolved);
    }

    // Strip non-color cursor control sequences without stripping lowercase 'm' SGR codes
    const cleaned = resolved.replace(/\x1b\[[0-9;?]*(?!m)[A-Za-z]/g, '');

    const tokenRegex = /\x1b\[([0-9;]*)m/g;
    let result = '';
    let lastIdx = 0;
    let match;

    const state = {
      bold: false,
      dim: false,
      italic: false,
      underline: false,
      inverse: false,
      strike: false,
      fgClass: null,
      bgClass: null,
      fgColor: null,
      bgColor: null
    };

    const resetState = () => {
      state.bold = false;
      state.dim = false;
      state.italic = false;
      state.underline = false;
      state.inverse = false;
      state.strike = false;
      state.fgClass = null;
      state.bgClass = null;
      state.fgColor = null;
      state.bgColor = null;
    };

    const renderChunk = (rawText) => {
      if (!rawText) return '';
      const escaped = escapeHtml(rawText);
      const classes = [];
      if (state.bold) classes.push('cl-ansi-bold');
      if (state.dim) classes.push('cl-ansi-dim');
      if (state.italic) classes.push('cl-ansi-italic');
      if (state.underline) classes.push('cl-ansi-underline');
      if (state.inverse) classes.push('cl-ansi-inverse');
      if (state.strike) classes.push('cl-ansi-strike');
      if (state.fgClass) classes.push(state.fgClass);
      if (state.bgClass) classes.push(state.bgClass);

      const styles = [];
      if (state.fgColor) styles.push(`color:${state.fgColor}`);
      if (state.bgColor) styles.push(`background-color:${state.bgColor}`);
      if (state.inverse && !state.fgClass && !state.bgClass) {
        styles.push('filter:invert(1)');
      }
      if (state.strike) {
        styles.push('text-decoration:line-through');
      }

      if (classes.length === 0 && styles.length === 0) {
        return escaped;
      }
      const classAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
      const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
      return `<span${classAttr}${styleAttr}>${escaped}</span>`;
    };

    while ((match = tokenRegex.exec(cleaned)) !== null) {
      const rawText = cleaned.slice(lastIdx, match.index);
      if (rawText) result += renderChunk(rawText);
      lastIdx = tokenRegex.lastIndex;

      const codes = match[1] ? match[1].split(';').map(Number) : [0];
      for (let i = 0; i < codes.length; i++) {
        const code = codes[i];
        if (code === 0 || Number.isNaN(code)) {
          resetState();
        } else if (code === 1) {
          state.bold = true;
        } else if (code === 2) {
          state.dim = true;
        } else if (code === 3) {
          state.italic = true;
        } else if (code === 4) {
          state.underline = true;
        } else if (code === 7) {
          state.inverse = true;
        } else if (code === 9) {
          state.strike = true;
        } else if (code === 22) {
          state.bold = false;
          state.dim = false;
        } else if (code === 23) {
          state.italic = false;
        } else if (code === 24) {
          state.underline = false;
        } else if (code === 27) {
          state.inverse = false;
        } else if (code === 29) {
          state.strike = false;
        } else if (code === 39) {
          state.fgClass = null;
          state.fgColor = null;
        } else if (code === 49) {
          state.bgClass = null;
          state.bgColor = null;
        } else if ((code === 38 || code === 48) && codes[i + 1] === 5 && i + 2 < codes.length) {
          const color = ansi256ToColor(codes[i + 2]);
          if (color) {
            if (code === 38) {
              state.fgClass = null;
              state.fgColor = color;
            } else {
              state.bgClass = null;
              state.bgColor = color;
            }
          }
          i += 2;
        } else if ((code === 38 || code === 48) && codes[i + 1] === 2 && i + 4 < codes.length) {
          const r = Math.max(0, Math.min(255, Number(codes[i + 2]) || 0));
          const g = Math.max(0, Math.min(255, Number(codes[i + 3]) || 0));
          const b = Math.max(0, Math.min(255, Number(codes[i + 4]) || 0));
          const color = `rgb(${r}, ${g}, ${b})`;
          if (code === 38) {
            state.fgClass = null;
            state.fgColor = color;
          } else {
            state.bgClass = null;
            state.bgColor = color;
          }
          i += 4;
        } else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) {
          state.fgClass = ANSI_CODE_MAP[code] || null;
          state.fgColor = null;
        } else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) {
          state.bgClass = ANSI_CODE_MAP[code] || null;
          state.bgColor = null;
        }
      }
    }

    const remaining = cleaned.slice(lastIdx);
    if (remaining) result += renderChunk(remaining);
    return result;
  }

  const parseAnsiToHtml = ansiToHtml;

  const MAX_SCROLLBACK = 2000;
  const VALID_LOG_TYPES = new Set(['stdout', 'stderr', 'system', 'info', 'warn', 'error', 'success']);

  function sanitizeLogType(type) {
    const t = String(type || 'stdout').trim();
    return VALID_LOG_TYPES.has(t) ? t : 'stdout';
  }

  class PTYTerminalEngine {
    constructor(container, options = {}) {
      if (
        container &&
        typeof container === 'object' &&
        typeof container.querySelector !== 'function' &&
        typeof container.appendChild !== 'function' &&
        arguments.length === 1
      ) {
        options = container;
        container = options.container || null;
      }
      this.container = container || null;
      this.options = options || {};
      this.maxScrollback = typeof this.options.maxScrollback === 'number' && this.options.maxScrollback > 0
        ? this.options.maxScrollback
        : MAX_SCROLLBACK;
      this.maxHistory = typeof this.options.maxHistory === 'number' && this.options.maxHistory > 0
        ? this.options.maxHistory
        : 1000;
      const initialLogs = Array.isArray(this.options.logs) ? this.options.logs : [];
      this._logBuffer = initialLogs.length > this.maxScrollback
        ? initialLogs.slice(initialLogs.length - this.maxScrollback)
        : initialLogs;
      this._logHead = 0;
      this.cwd = this.options.cwd || '/workspace';
      this.replMode = Boolean(this.options.replMode);
      this.promptOverride = this.options.prompt || null;
      this.history = Array.isArray(this.options.history) ? this.options.history : [];
      this.historyIdx = -1;
      this.savedBuffer = '';
      this.buffer = '';
      this.cursor = 0;
      this.searchMode = false;
      this.searchQuery = '';
      this.searchMatchIdx = -1;
      this._readLineQueue = [];
      this.isBusy = false;
      this.onCommand = typeof this.options.onCommand === 'function' ? this.options.onCommand : null;
      this.getCompletions = typeof this.options.getCompletions === 'function' ? this.options.getCompletions : null;
      this.onKey = typeof this.options.onKey === 'function' ? this.options.onKey : null;
      this.onInterrupt = typeof this.options.onInterrupt === 'function' ? this.options.onInterrupt : null;

      // Stream & active line buffering state
      this._activeLineCommitted = true;
      this._cursorCol = 0;
      this._pendingEscape = '';
      this._targetLineIdx = -1;
      this._needsRewrite = false;
      this._activeLineEl = null;

      // Cached DOM references & per-line DOM mapping
      this._logEl = null;
      this._surfaceEl = null;
      this._promptActiveLineEl = null;
      this._inputEl = null;
      this._lineDomMap = new WeakMap();

      // Batched DOM flush state
      this._pendingAppendLines = [];
      this._pendingAppendSet = new Set();
      this._dirtyLines = new Set();
      this._pendingScroll = false;
      this._rafId = null;

      this._mounted = false;
      this._listeners = [];

      if (this.container) {
        this.mount(this.container);
      }
    }

    get logs() {
      if (this._logHead === 0) return this._logBuffer;
      return this._logBuffer.slice(this._logHead);
    }

    set logs(value) {
      if (Array.isArray(value)) {
        const start = value.length > this.maxScrollback ? value.length - this.maxScrollback : 0;
        this._logBuffer = start > 0 ? value.slice(start) : value;
      } else {
        this._logBuffer = [];
      }
      this._logHead = 0;
      this._targetLineIdx = -1;
      this._activeLineCommitted = true;
      this._activeLineEl = null;
    }

    _logCount() {
      return this._logBuffer.length - this._logHead;
    }

    _getLogAt(idx) {
      if (idx < 0 || idx >= this._logCount()) return undefined;
      return this._logBuffer[this._logHead + idx];
    }

    _indexOfLog(entry) {
      if (!entry) return -1;
      for (let i = this._logHead; i < this._logBuffer.length; i++) {
        if (this._logBuffer[i] === entry) return i - this._logHead;
      }
      return -1;
    }

    getPrompt() {
      if (this.promptOverride) return this.promptOverride;
      if (this.replMode) return '> ';
      const cwd = this.cwd || '/workspace';
      return `codelab:${cwd}$ `;
    }

    setPrompt(p) {
      this.promptOverride = p;
      this.updateActiveLine();
    }

    setCwd(cwd) {
      this.cwd = cwd;
      this.updateActiveLine();
    }

    setReplMode(enabled) {
      this.replMode = Boolean(enabled);
      this.updateActiveLine();
    }

    writeStreamChunk(data, type = 'stdout') {
      let str = String(data != null ? data : '');
      if (!str) return;

      if (this._pendingEscape) {
        str = this._pendingEscape + str;
        this._pendingEscape = '';
      }

      let lastDirtyLine = null;
      const markDirty = (line) => {
        if (line && line !== lastDirtyLine) {
          this._dirtyLines.add(line);
          lastDirtyLine = line;
        }
      };

      let i = 0;

      while (i < str.length) {
        if (str[i] === '\x1b') {
          const rest = str.slice(i);
          if (rest === '\x1b' || /^\x1b\[[0-9;?]*$/.test(rest) || /^\x1b\][^\x07]*(?:\x1b)?$/.test(rest)) {
            this._pendingEscape = rest;
            break;
          }
          if (rest.startsWith('\x1bc')) {
            i += 2;
            this.clear();
            lastDirtyLine = null;
            continue;
          }
          const oscMatch = /^\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)/.exec(rest);
          if (oscMatch) {
            i += oscMatch[0].length;
            continue;
          }

          const csiMatch = /^\x1b\[([0-9;?]*)([A-Za-z])/.exec(rest);
          if (csiMatch) {
            const params = csiMatch[1];
            const cmd = csiMatch[2];
            const seq = csiMatch[0];
            i += seq.length;

            if (cmd === 'K') {
              const cur = this._getActiveLine(type);
              if (params === '2') {
                cur.text = '';
                this._cursorCol = 0;
                this._needsRewrite = false;
              } else {
                cur.text = cur.text.slice(0, this._cursorCol);
                this._needsRewrite = false;
              }
              markDirty(cur);
            } else if (cmd === 'A') {
              const count = parseInt(params, 10) || 1;
              const logLen = this._logCount();
              if (logLen > 0) {
                const baseIdx = this._activeLineCommitted ? logLen : logLen - 1;
                this._targetLineIdx = Math.max(0, baseIdx - count);
                this._activeLineCommitted = false;
                this._cursorCol = 0;
                this._needsRewrite = false;
                const targetLine = this._getLogAt(this._targetLineIdx);
                if (targetLine) {
                  targetLine.text = '';
                  markDirty(targetLine);
                  this._activeLineEl = this._lineDomMap.get(targetLine) || null;
                } else {
                  this._activeLineEl = null;
                }
              }
            } else if (cmd === 'G' || cmd === 'H' || cmd === 'f') {
              this._cursorCol = 0;
              if (cmd === 'G') this._needsRewrite = true;
            } else if (cmd === 'J' && (params === '2' || params === '3')) {
              this.clear();
              lastDirtyLine = null;
            } else if (cmd === 'm') {
              const cur = this._getActiveLine(type);
              cur.text += seq;
              markDirty(cur);
            }
            continue;
          }
        }

        const ch = str[i];
        if (ch === '\r') {
          this._cursorCol = 0;
          this._needsRewrite = true;
          i++;
        } else if (ch === '\n') {
          const cur = this._getActiveLine(type);
          cur.text += '\n';
          markDirty(cur);
          this._activeLineCommitted = true;
          this._cursorCol = 0;
          this._targetLineIdx = -1;
          this._needsRewrite = false;
          this._activeLineEl = null;
          i++;
        } else {
          const cur = this._getActiveLine(type);
          if (this._needsRewrite && this._cursorCol === 0 && cur.text.length > 0 && !cur.text.endsWith('\n')) {
            cur.text = ch;
            this._needsRewrite = false;
          } else {
            cur.text += ch;
          }
          this._cursorCol++;
          markDirty(cur);
          i++;
        }
      }

      this._pendingScroll = true;
      this._scheduleDomFlush();
    }

    write(data, type = 'stdout') {
      this.writeStreamChunk(data, type);
    }

    writeln(data, type = 'stdout') {
      this.writeStreamChunk(String(data) + '\n', type);
    }

    isCommandRunning() {
      return Boolean(this.isBusy && (!this._readLineQueue || this._readLineQueue.length === 0));
    }

    _pushLog(entry) {
      const normalized = {
        type: sanitizeLogType(entry && entry.type),
        text: String(entry && entry.text != null ? entry.text : '')
      };
      this._logBuffer.push(normalized);
      const count = this._logBuffer.length - this._logHead;
      if (count > this.maxScrollback) {
        const excess = count - this.maxScrollback;
        for (let i = 0; i < excess; i++) {
          const evicted = this._logBuffer[this._logHead + i];
          this._logBuffer[this._logHead + i] = undefined;
          if (evicted) {
            this._pendingAppendSet.delete(evicted);
            this._dirtyLines.delete(evicted);
          }
        }
        this._logHead += excess;
        if (this._targetLineIdx >= 0) {
          this._targetLineIdx = Math.max(0, this._targetLineIdx - excess);
        }
        if (this._logHead >= this.maxScrollback) {
          this._logBuffer = this._logBuffer.slice(this._logHead);
          this._logHead = 0;
        }
      }
      return normalized;
    }

    _getActiveLine(type) {
      const count = this._logCount();
      if (this._targetLineIdx >= 0 && this._targetLineIdx < count) {
        return this._getLogAt(this._targetLineIdx);
      }
      if (this._activeLineCommitted || count === 0) {
        const newLine = this._pushLog({ text: '', type });
        this._activeLineCommitted = false;
        this._cursorCol = 0;
        this._targetLineIdx = this._logCount() - 1;
        this._needsRewrite = false;
        this._queueDomLine(newLine);
        return newLine;
      }
      this._targetLineIdx = count - 1;
      return this._getLogAt(count - 1);
    }

    _isElementAttached(el) {
      if (!el) return false;
      if (el.isConnected === false) return false;
      if (this.container && typeof this.container.contains === 'function' && el !== this.container) {
        try {
          if (!this.container.contains(el)) return false;
        } catch (err) {
          _terminalLogger.debug('container.contains check skipped for mock element.', err);
        }
      }
      return true;
    }

    _getLogEl() {
      if (!this.container || typeof this.container.querySelector !== 'function') return null;
      if (!this._isElementAttached(this._logEl)) {
        this._logEl = this.container.querySelector('#cl-terminal-log');
      }
      return this._logEl;
    }

    _getSurfaceEl() {
      if (!this.container || typeof this.container.querySelector !== 'function') return null;
      if (!this._isElementAttached(this._surfaceEl)) {
        this._surfaceEl = this.container.querySelector('#cl-terminal-surface') || this.container;
      }
      return this._surfaceEl;
    }

    _getPromptActiveLineEl() {
      if (!this.container || typeof this.container.querySelector !== 'function') return null;
      if (!this._isElementAttached(this._promptActiveLineEl)) {
        this._promptActiveLineEl = this.container.querySelector('#cl-pty-active-line');
      }
      return this._promptActiveLineEl;
    }

    _getInputEl() {
      if (!this.container || typeof this.container.querySelector !== 'function') return null;
      if (!this._isElementAttached(this._inputEl)) {
        this._inputEl = this.container.querySelector('#cl-repl-input');
      }
      return this._inputEl;
    }

    _cacheDomRefs() {
      if (!this.container || typeof this.container.querySelector !== 'function') {
        this._clearDomCache();
        return;
      }
      this._logEl = this.container.querySelector('#cl-terminal-log');
      this._surfaceEl = this.container.querySelector('#cl-terminal-surface') || this.container;
      this._promptActiveLineEl = this.container.querySelector('#cl-pty-active-line');
      this._inputEl = this.container.querySelector('#cl-repl-input');
      this._activeLineEl = null;
      this._lineDomMap = new WeakMap();
      const count = this._logCount();
      if (this._logEl && this._logEl.children && this._logEl.children.length === count) {
        for (let i = 0; i < count; i++) {
          const entry = this._logBuffer[this._logHead + i];
          if (entry) {
            this._lineDomMap.set(entry, this._logEl.children[i]);
          }
        }
      }
    }

    _clearDomCache() {
      this._logEl = null;
      this._surfaceEl = null;
      this._promptActiveLineEl = null;
      this._inputEl = null;
      this._activeLineEl = null;
      this._lineDomMap = new WeakMap();
    }

    _cancelScheduledFlush() {
      if (this._rafId !== null) {
        const cancelRaf = typeof globalThis !== 'undefined' && typeof globalThis.cancelAnimationFrame === 'function'
          ? globalThis.cancelAnimationFrame
          : (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
              ? window.cancelAnimationFrame
              : null);
        if (cancelRaf) {
          try {
            cancelRaf(this._rafId);
          } catch (err) {
            _terminalLogger.debug('cancelAnimationFrame failed.', err);
          }
        }
        this._rafId = null;
      }
    }

    _clearPendingDomUpdates() {
      this._cancelScheduledFlush();
      this._pendingAppendLines.length = 0;
      this._pendingAppendSet.clear();
      this._dirtyLines.clear();
      this._pendingScroll = false;
    }

    _queueDomLine(line) {
      if (!line) return;
      if (!this._pendingAppendSet.has(line)) {
        this._pendingAppendLines.push(line);
        this._pendingAppendSet.add(line);
      }
      this._dirtyLines.add(line);
    }

    _scheduleDomFlush() {
      if (!this.container) {
        this._pendingAppendLines.length = 0;
        this._pendingAppendSet.clear();
        this._dirtyLines.clear();
        this._pendingScroll = false;
        return;
      }
      const raf = typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame
        : (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
            ? window.requestAnimationFrame
            : null);
      if (!raf) {
        this._flushDomUpdates();
        return;
      }
      if (this._rafId !== null) return;
      this._rafId = raf(() => {
        this._rafId = null;
        this._flushDomUpdates();
      });
    }

    _flushDomUpdates() {
      this._cancelScheduledFlush();

      const pendingAppend = this._pendingAppendLines;
      const pendingAppendSet = this._pendingAppendSet;
      const dirtyLines = this._dirtyLines;
      const shouldScroll = this._pendingScroll;

      this._pendingAppendLines = [];
      this._pendingAppendSet = new Set();
      this._dirtyLines = new Set();
      this._pendingScroll = false;

      if (!this.container) return;

      if (typeof document !== 'undefined' && (pendingAppend.length > 0 || dirtyLines.size > 0)) {
        const logEl = this._getLogEl();
        if (logEl) {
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
              let lineEl = this._lineDomMap.get(line);
              if (!lineEl || lineEl.isConnected === false) {
                const idx = this._indexOfLog(line);
                if (idx >= 0 && logEl.children && idx < logEl.children.length) {
                  lineEl = logEl.children[idx];
                  if (lineEl) this._lineDomMap.set(line, lineEl);
                }
              }
              if (lineEl) {
                lineEl.className = 'codelab-log-line ' + sanitizeLogType(line.type);
                lineEl.innerHTML = ansiToHtml(line.text);
              }
            }
          }

          if (logEl.children && logEl.children.length > this.maxScrollback && typeof logEl.removeChild === 'function') {
            while (logEl.children.length > this.maxScrollback) {
              const prevLen = logEl.children.length;
              const first = logEl.firstChild || logEl.children[0];
              if (!first) break;
              logEl.removeChild(first);
              if (logEl.children.length >= prevLen) break;
            }
          }

          const activeLine = this._getActiveLineSync();
          this._activeLineEl = activeLine ? (this._lineDomMap.get(activeLine) || null) : null;
        }
      }

      if (shouldScroll) {
        this._scrollToBottom();
      }
    }

    _appendDomLine(line) {
      if (!this.container || typeof document === 'undefined') return;
      const logEl = this._getLogEl();
      if (!logEl) return;
      const lineEl = document.createElement('div');
      lineEl.className = 'codelab-log-line ' + sanitizeLogType(line.type);
      lineEl.innerHTML = ansiToHtml(line.text);
      logEl.appendChild(lineEl);
      this._lineDomMap.set(line, lineEl);
      this._activeLineEl = lineEl;
    }

    _updateActiveDomLine() {
      if (!this.container || typeof document === 'undefined') return;
      const line = this._getActiveLineSync();
      if (!line) return;
      let lineEl = this._lineDomMap.get(line) || this._activeLineEl;
      if (!lineEl || lineEl.isConnected === false) {
        const logEl = this._getLogEl();
        if (logEl && logEl.children) {
          if (this._targetLineIdx >= 0 && this._targetLineIdx < logEl.children.length) {
            lineEl = logEl.children[this._targetLineIdx];
          } else {
            lineEl = logEl.children[logEl.children.length - 1];
          }
          if (lineEl) {
            this._lineDomMap.set(line, lineEl);
            this._activeLineEl = lineEl;
          }
        }
      }
      if (lineEl) {
        lineEl.className = 'codelab-log-line ' + sanitizeLogType(line.type);
        lineEl.innerHTML = ansiToHtml(line.text);
      }
    }

    _getActiveLineSync() {
      const count = this._logCount();
      if (this._targetLineIdx >= 0 && this._targetLineIdx < count) {
        return this._getLogAt(this._targetLineIdx);
      }
      return count > 0 ? this._getLogAt(count - 1) : null;
    }

    _scrollToBottom() {
      if (!this.container) return;
      const surface = this._getSurfaceEl();
      if (surface && typeof surface.scrollTop === 'number') {
        const scrollHeight = surface.scrollHeight;
        if (typeof scrollHeight === 'number') {
          surface.scrollTop = scrollHeight;
        }
      }
    }

    clear() {
      this._clearPendingDomUpdates();
      this._logBuffer = [];
      this._logHead = 0;
      this._activeLineCommitted = true;
      this._cursorCol = 0;
      this._targetLineIdx = -1;
      this._needsRewrite = false;
      this._activeLineEl = null;
      this._lineDomMap = new WeakMap();
      const logEl = this._getLogEl();
      if (logEl) {
        logEl.innerHTML = '';
      }
    }

    getHistory() {
      return [...this.history];
    }

    _activateNextReadLine() {
      if (!this._readLineQueue || this._readLineQueue.length === 0) return;
      const head = this._readLineQueue[0];
      if (head && typeof head === 'object' && !head._activated) {
        head._activated = true;
        head.prevPrompt = this.promptOverride;
        if (head.promptText) {
          this.promptOverride = head.promptText;
        }
      }
    }

    _drainReadLineQueue(result = null) {
      if (!Array.isArray(this._readLineQueue) || this._readLineQueue.length === 0) return;
      const queued = this._readLineQueue.splice(0, this._readLineQueue.length);
      let restoredPrompt = undefined;
      for (const entry of queued) {
        if (entry && typeof entry === 'object' && entry._activated && restoredPrompt === undefined) {
          restoredPrompt = entry.prevPrompt;
        }
        if (entry && typeof entry.cleanup === 'function') {
          entry.cleanup();
        }
      }
      if (restoredPrompt !== undefined) {
        this.promptOverride = restoredPrompt;
      }
      for (const entry of queued) {
        if (typeof entry === 'function') {
          try { entry(result); } catch (err) { _terminalLogger.debug('readLine callback threw during drain.', err); }
        } else if (entry && typeof entry.resolve === 'function') {
          try { entry.resolve(result); } catch (err) { _terminalLogger.debug('readLine resolve threw during drain.', err); }
        }
      }
    }

    readLine(promptText = '', options = {}) {
      if (options && options.signal && options.signal.aborted) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const item = {
          promptText: String(promptText || ''),
          prevPrompt: null,
          _activated: false,
          cleanup: null,
          resolve
        };
        if (options && options.signal && typeof options.signal.addEventListener === 'function') {
          const onAbort = () => {
            const idx = this._readLineQueue.indexOf(item);
            if (idx !== -1) {
              this._readLineQueue.splice(idx, 1);
              if (item._activated) {
                this.promptOverride = item.prevPrompt;
                this._activateNextReadLine();
              }
              this.updateActiveLine();
              resolve(null);
            }
          };
          options.signal.addEventListener('abort', onAbort, { once: true });
          item.cleanup = () => {
            try { options.signal.removeEventListener('abort', onAbort); } catch (err) { _terminalLogger.debug('readLine abort listener cleanup failed.', err); }
          };
        }
        this._readLineQueue.push(item);
        this._activateNextReadLine();
        this.updateActiveLine();
      });
    }

    focus() {
      const input = this._getInputEl();
      if (input && typeof input.focus === 'function') {
        try { input.focus(); } catch (err) { _terminalLogger.debug('Terminal input focus skipped.', err); }
      }
    }

    mount(container) {
      if (typeof container === 'string' && typeof document !== 'undefined') {
        container = document.querySelector(container);
      }
      this._clearDomCache();
      this.container = container || null;
      if (!this.container || typeof this.container.querySelector !== 'function') {
        this._mounted = false;
        return;
      }
      this._mounted = true;
      this.render();
    }

    _cleanupListeners() {
      if (!Array.isArray(this._listeners)) {
        this._listeners = [];
        return;
      }
      for (const entry of this._listeners) {
        if (typeof entry === 'function') {
          try { entry(); } catch (err) { _terminalLogger.debug('Terminal listener cleanup callback failed.', err); }
        } else if (entry && entry.target && typeof entry.target.removeEventListener === 'function') {
          try { entry.target.removeEventListener(entry.type, entry.handler); } catch (err) { _terminalLogger.debug('Terminal removeEventListener failed.', err); }
        }
      }
      this._listeners = [];
    }

    destroy() {
      this._clearPendingDomUpdates();
      this._drainReadLineQueue(null);
      this._cleanupListeners();
      this._clearDomCache();
      this._mounted = false;
    }

    _addListener(target, type, handler) {
      if (target && typeof target.addEventListener === 'function') {
        target.addEventListener(type, handler);
        this._listeners.push({ target, type, handler });
      }
    }

    _bindEvents() {
      this._cleanupListeners();
      if (!this.container || typeof this.container.querySelector !== 'function') return;
      const termSurface = this.container.querySelector('#cl-terminal-surface') || this.container;
      const input = this.container.querySelector('#cl-repl-input');
      const form = this.container.querySelector('#cl-repl-form');

      if (termSurface) {
        this._addListener(termSurface, 'click', (e) => {
          if (e && e.target === input) return;
          const hasSelection = typeof window !== 'undefined' && window.getSelection && String(window.getSelection());
          if (!hasSelection) this.focus();
        });
      }

      if (input) {
        this._addListener(input, 'keydown', (e) => this.handleKeyDown(e));
        this._addListener(input, 'paste', (e) => {
          const clip = e && e.clipboardData && typeof e.clipboardData.getData === 'function'
            ? e.clipboardData.getData('text/plain')
            : '';
          if (!clip) return;
          if (e.preventDefault) e.preventDefault();
          this.pasteText(clip);
        });
        this._addListener(input, 'input', () => {
          if (this.isCommandRunning()) {
            input.value = '';
            return;
          }
          if (input.value !== this.buffer) {
            this.buffer = input.value;
            this.cursor = typeof input.selectionStart === 'number' ? input.selectionStart : this.buffer.length;
            this.updateActiveLine();
          }
        });
      }

      if (form) {
        this._addListener(form, 'submit', (e) => {
          if (e && typeof e.preventDefault === 'function') e.preventDefault();
          this.submitLine();
        });
      }
    }

    _findReverseSearchMatch(query, startIdx) {
      if (!query || !this.history.length) return -1;
      const from = typeof startIdx === 'number' ? Math.min(startIdx, this.history.length - 1) : this.history.length - 1;
      for (let i = from; i >= 0; i--) {
        if (this.history[i] && this.history[i].includes(query)) {
          return i;
        }
      }
      return -1;
    }

    handleKeyDown(e) {
      if (!e) return;
      if (this.onKey) {
        try {
          const res = this.onKey(e);
          if (res === false) return;
        } catch (err) {
          _terminalLogger.warn('Terminal onKey callback threw.', err);
        }
      }

      const key = e.key;
      const isCtrlOnly = Boolean(e.ctrlKey && !e.metaKey);
      const isMetaOnly = Boolean(e.metaKey && !e.ctrlKey);
      const isCtrl = Boolean(e.ctrlKey || e.metaKey);

      // macOS Cmd+K or Ctrl+L clears terminal
      if ((isCtrl && (key === 'l' || key === 'L')) || (isMetaOnly && (key === 'k' || key === 'K'))) {
        if (e.preventDefault) e.preventDefault();
        this.clear();
        return;
      }

      // Allow native clipboard copy on Cmd+C (macOS) or Ctrl+Shift+C, or Ctrl+C when idle with text selected
      if (isMetaOnly && (key === 'c' || key === 'C')) {
        return;
      }
      if (isMetaOnly && (key === 'v' || key === 'V')) {
        return;
      }
      if (isCtrlOnly && (key === 'c' || key === 'C')) {
        if (e.shiftKey) return;
        const hasSelection =
          !this.isBusy &&
          typeof window !== 'undefined' &&
          typeof window.getSelection === 'function' &&
          String(window.getSelection()).length > 0;
        if (hasSelection) return;
        if (e.preventDefault) e.preventDefault();
        const wasBusy = this.isBusy || (this._readLineQueue && this._readLineQueue.length > 0);
        this.isBusy = false;
        this._flushDomUpdates();
        const sigLog = this._pushLog({ type: 'system', text: wasBusy ? '^C' : `${this.getPrompt()}${this.buffer}^C` });
        this._activeLineCommitted = true;
        this._targetLineIdx = -1;
        this._activeLineEl = null;
        this._queueDomLine(sigLog);
        this._pendingScroll = true;
        this._flushDomUpdates();
        this.buffer = '';
        this.cursor = 0;
        this.historyIdx = -1;
        this._drainReadLineQueue(null);
        if (this.replMode) {
          this.replMode = false;
        }
        if (this.onInterrupt) {
          try { this.onInterrupt(); } catch (err) { _terminalLogger.warn('Terminal onInterrupt callback threw.', err); }
        }
        this.updateActiveLine();
        return;
      }

      if (this.isCommandRunning()) {
        if (e.preventDefault) e.preventDefault();
        return;
      }

      if (isCtrl && (key === 'r' || key === 'R')) {
        if (e.preventDefault) e.preventDefault();
        if (!this.searchMode) {
          this.searchMode = true;
          this.searchQuery = '';
          this.searchMatchIdx = -1;
        } else if (this.searchQuery) {
          const nextStart = this.searchMatchIdx > 0 ? this.searchMatchIdx - 1 : this.history.length - 1;
          const matchIdx = this._findReverseSearchMatch(this.searchQuery, nextStart);
          if (matchIdx !== -1) {
            this.searchMatchIdx = matchIdx;
            this.buffer = this.history[matchIdx];
            this.cursor = this.buffer.length;
          }
        }
        this.updateActiveLine();
        return;
      }

      if (this.searchMode) {
        if (key === 'Escape' || (isCtrl && (key === 'g' || key === 'G'))) {
          if (e.preventDefault) e.preventDefault();
          this.searchMode = false;
          this.searchQuery = '';
          this.searchMatchIdx = -1;
          this.updateActiveLine();
          return;
        }
        if (key === 'Backspace') {
          if (e.preventDefault) e.preventDefault();
          this.searchQuery = this.searchQuery.slice(0, -1);
          const matchIdx = this._findReverseSearchMatch(this.searchQuery, this.history.length - 1);
          this.searchMatchIdx = matchIdx;
          if (matchIdx !== -1) {
            this.buffer = this.history[matchIdx];
            this.cursor = this.buffer.length;
          }
          this.updateActiveLine();
          return;
        }
        if (key === 'Enter') {
          if (e.preventDefault) e.preventDefault();
          this.searchMode = false;
          this.searchQuery = '';
          this.searchMatchIdx = -1;
          this.submitLine();
          return;
        }
        if (key && key.length === 1 && !isCtrl && !e.altKey) {
          if (e.preventDefault) e.preventDefault();
          this.searchQuery += key;
          const matchIdx = this._findReverseSearchMatch(this.searchQuery, this.history.length - 1);
          this.searchMatchIdx = matchIdx;
          if (matchIdx !== -1) {
            this.buffer = this.history[matchIdx];
            this.cursor = this.buffer.length;
          }
          this.updateActiveLine();
          return;
        }
        this.searchMode = false;
        this.searchQuery = '';
        this.searchMatchIdx = -1;
      }

      // Word navigation: Alt+B / Alt+ArrowLeft / Ctrl+ArrowLeft & Alt+F / Alt+ArrowRight / Ctrl+ArrowRight
      if ((e.altKey && (key === 'b' || key === 'B' || key === 'ArrowLeft')) || (isCtrlOnly && key === 'ArrowLeft')) {
        if (e.preventDefault) e.preventDefault();
        let pos = this.cursor;
        while (pos > 0 && /\s/.test(this.buffer[pos - 1])) pos--;
        while (pos > 0 && !/\s/.test(this.buffer[pos - 1])) pos--;
        this.cursor = pos;
        this.updateActiveLine();
        return;
      }

      if ((e.altKey && (key === 'f' || key === 'F' || key === 'ArrowRight')) || (isCtrlOnly && key === 'ArrowRight')) {
        if (e.preventDefault) e.preventDefault();
        let pos = this.cursor;
        while (pos < this.buffer.length && /\s/.test(this.buffer[pos])) pos++;
        while (pos < this.buffer.length && !/\s/.test(this.buffer[pos])) pos++;
        this.cursor = pos;
        this.updateActiveLine();
        return;
      }

      // Word delete backward: Ctrl+W or Alt+Backspace
      if ((isCtrlOnly && (key === 'w' || key === 'W')) || (e.altKey && key === 'Backspace')) {
        if (e.preventDefault) e.preventDefault();
        let pos = this.cursor;
        while (pos > 0 && /\s/.test(this.buffer[pos - 1])) pos--;
        while (pos > 0 && !/\s/.test(this.buffer[pos - 1])) pos--;
        this.buffer = this.buffer.slice(0, pos) + this.buffer.slice(this.cursor);
        this.cursor = pos;
        this.updateActiveLine();
        return;
      }

      if (key === 'ArrowLeft') {
        if (e.preventDefault) e.preventDefault();
        if (this.cursor > 0) {
          this.cursor--;
          this.updateActiveLine();
        }
        return;
      }

      if (key === 'ArrowRight') {
        if (e.preventDefault) e.preventDefault();
        if (this.cursor < this.buffer.length) {
          this.cursor++;
          this.updateActiveLine();
        }
        return;
      }

      if (key === 'Home' || (e.ctrlKey && !e.metaKey && (key === 'a' || key === 'A'))) {
        if (e.preventDefault) e.preventDefault();
        this.cursor = 0;
        this.updateActiveLine();
        return;
      }

      if (key === 'End' || (isCtrl && (key === 'e' || key === 'E'))) {
        if (e.preventDefault) e.preventDefault();
        this.cursor = this.buffer.length;
        this.updateActiveLine();
        return;
      }

      if (isCtrl && (key === 'u' || key === 'U')) {
        if (e.preventDefault) e.preventDefault();
        this.buffer = this.buffer.slice(this.cursor);
        this.cursor = 0;
        this.updateActiveLine();
        return;
      }

      if (isCtrl && (key === 'k' || key === 'K')) {
        if (e.preventDefault) e.preventDefault();
        this.buffer = this.buffer.slice(0, this.cursor);
        this.updateActiveLine();
        return;
      }

      if (key === 'Backspace') {
        if (e.preventDefault) e.preventDefault();
        if (this.cursor > 0) {
          this.buffer = this.buffer.slice(0, this.cursor - 1) + this.buffer.slice(this.cursor);
          this.cursor--;
          this.updateActiveLine();
        }
        return;
      }

      if (key === 'Delete') {
        if (e.preventDefault) e.preventDefault();
        if (this.cursor < this.buffer.length) {
          this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(this.cursor + 1);
          this.updateActiveLine();
        }
        return;
      }

      if (isCtrl && (key === 'd' || key === 'D')) {
        if (this.buffer === '') {
          if (e.preventDefault) e.preventDefault();
          if (this._readLineQueue && this._readLineQueue.length > 0) {
            this._drainReadLineQueue(null);
            this.updateActiveLine();
            return;
          }
          if (this.replMode) {
            this._pushLog({ type: 'system', text: `${this.getPrompt()}.exit` });
            this.replMode = false;
            this.render();
            return;
          }
        }
      }

      if (key === 'ArrowUp') {
        if (e.preventDefault) e.preventDefault();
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

      if (key === 'ArrowDown') {
        if (e.preventDefault) e.preventDefault();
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

      if (key === 'Tab') {
        if (e.preventDefault) e.preventDefault();
        this.autoComplete();
        return;
      }

      if (key === 'Enter') {
        if (e.preventDefault) e.preventDefault();
        this.submitLine();
        return;
      }

      // Printable character
      if (key && key.length === 1 && !isCtrl && !e.altKey) {
        if (e.preventDefault) e.preventDefault();
        this.buffer = this.buffer.slice(0, this.cursor) + key + this.buffer.slice(this.cursor);
        this.cursor++;
        this.updateActiveLine();
      }
    }

    async pasteText(rawText) {
      if (!rawText || this.isCommandRunning()) return;
      const normalized = String(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      if (!normalized.includes('\n')) {
        this.buffer = this.buffer.slice(0, this.cursor) + normalized + this.buffer.slice(this.cursor);
        this.cursor += normalized.length;
        this.updateActiveLine();
        return;
      }
      const parts = normalized.split('\n');
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i];
        if (i < parts.length - 1) {
          this.buffer = this.buffer.slice(0, this.cursor) + seg + this.buffer.slice(this.cursor);
          this.cursor = this.buffer.length;
          this.submitLine();
          while (this._mounted && this.isCommandRunning()) {
            await new Promise((r) => setTimeout(r, 10));
          }
          if (!this._mounted) return;
        } else if (seg.length > 0) {
          this.buffer = seg;
          this.cursor = seg.length;
          this.updateActiveLine();
        }
      }
    }

    autoComplete() {
      if (!this.getCompletions) return;
      const res = this.getCompletions(this.buffer, this.cursor);
      if (!res || !Array.isArray(res.matches) || res.matches.length === 0) return;

      const matches = res.matches;
      if (matches.length === 1) {
        const match = matches[0];
        const isDir = match.endsWith('/');
        const appendChar = isDir ? '' : ' ';
        const before = this.buffer.slice(0, res.tokenStart);
        const after = this.buffer.slice(this.cursor);
        this.buffer = before + match + appendChar + after;
        this.cursor = before.length + match.length + appendChar.length;
        this.updateActiveLine();
      } else {
        // Find longest common prefix
        let lcp = matches[0];
        for (let i = 1; i < matches.length; i++) {
          let j = 0;
          while (j < lcp.length && j < matches[i].length && lcp[j] === matches[i][j]) {
            j++;
          }
          lcp = lcp.slice(0, j);
        }

        if (lcp.length > res.token.length) {
          const before = this.buffer.slice(0, res.tokenStart);
          const after = this.buffer.slice(this.cursor);
          this.buffer = before + lcp + after;
          this.cursor = before.length + lcp.length;
        }

        // Print candidate matches
        const promptEntry = this._pushLog({ type: 'system', text: `${this.getPrompt()}${this.buffer}` });
        const matchesEntry = this._pushLog({ type: 'stdout', text: matches.join('  ') });
        this._activeLineCommitted = true;
        this._cursorCol = 0;
        this._targetLineIdx = -1;
        this._needsRewrite = false;
        this._activeLineEl = null;
        this._queueDomLine(promptEntry);
        this._queueDomLine(matchesEntry);
        this._pendingScroll = true;
        this._scheduleDomFlush();
        this.updateActiveLine();
      }
    }

    submitLine() {
      if (this._readLineQueue && this._readLineQueue.length > 0) {
        const line = this.buffer;
        this.buffer = '';
        this.cursor = 0;
        this.historyIdx = -1;
        this.searchMode = false;
        this.searchQuery = '';
        this.searchMatchIdx = -1;

        const entry = this._readLineQueue.shift();
        if (entry && typeof entry.cleanup === 'function') {
          entry.cleanup();
        }
        if (typeof entry === 'function') {
          this.updateActiveLine();
          entry(line);
        } else if (entry && typeof entry.resolve === 'function') {
          this.promptOverride = entry.prevPrompt;
          this._activateNextReadLine();
          this.updateActiveLine();
          entry.resolve(line);
        }
        return;
      }

      if (this.isBusy) {
        return;
      }

      const line = this.buffer;
      const promptSnap = this.getPrompt();
      this.buffer = '';
      this.cursor = 0;
      this.historyIdx = -1;
      this.searchMode = false;
      this.searchQuery = '';
      this.searchMatchIdx = -1;

      this._flushDomUpdates();

      const echoed = this._pushLog({ type: 'system', text: `${promptSnap}${line}` });
      this._activeLineCommitted = true;
      this._cursorCol = 0;
      this._targetLineIdx = -1;
      this._needsRewrite = false;
      this._activeLineEl = null;
      this._queueDomLine(echoed);
      this._pendingScroll = true;
      this._flushDomUpdates();

      if (line.trim()) {
        if (this.history[this.history.length - 1] !== line.trim()) {
          this.history.push(line.trim());
          const maxHist = typeof this.maxHistory === 'number' && this.maxHistory > 0 ? this.maxHistory : 1000;
          if (this.history.length > maxHist) {
            this.history.splice(0, this.history.length - maxHist);
          }
        }
      }

      if (!this.onCommand) {
        this.updateActiveLine();
        return;
      }

      this.isBusy = true;
      this.updateActiveLine();

      let cmdResult;
      try {
        cmdResult = this.onCommand(line);
      } catch (err) {
        this.isBusy = false;
        this.updateActiveLine();
        throw err;
      }

      if (cmdResult && typeof cmdResult.then === 'function') {
        Promise.resolve(cmdResult)
          .catch((err) => {
            _terminalLogger.debug('Terminal onCommand promise rejected.', err);
          })
          .finally(() => {
            this.isBusy = false;
            this.updateActiveLine();
          });
      } else {
        this.isBusy = false;
        this.updateActiveLine();
      }
    }

    updateActiveLine() {
      if (!this.container || typeof this.container.querySelector !== 'function') return;
      const input = this._getInputEl();
      if (input && input.value !== this.buffer) {
        input.value = this.buffer;
      }
      const lineEl = this._getPromptActiveLineEl();
      if (!lineEl) return;

      if (this.isCommandRunning()) {
        if (typeof lineEl.setAttribute === 'function') lineEl.setAttribute('data-busy', 'true');
        if (lineEl.style) lineEl.style.display = 'none';
        lineEl.innerHTML = `<span class="codelab-pty__prompt"></span><span class="codelab-pty__before"></span><span class="codelab-pty__cursor"></span><span class="codelab-pty__after"></span>`;
        return;
      }

      if (typeof lineEl.removeAttribute === 'function') lineEl.removeAttribute('data-busy');
      if (lineEl.style) lineEl.style.display = '';

      const prompt = this.searchMode
        ? `(reverse-i-search)\`${this.searchQuery}\`: `
        : this.getPrompt();
      const before = this.buffer.slice(0, this.cursor);
      const cursorChar = this.cursor < this.buffer.length ? this.buffer[this.cursor] : ' ';
      const after = this.cursor < this.buffer.length ? this.buffer.slice(this.cursor + 1) : '';

      lineEl.innerHTML = `<span class="codelab-pty__prompt">${escapeHtml(prompt)}</span><span class="codelab-pty__before">${escapeHtml(before)}</span><span class="codelab-pty__cursor blink">${escapeHtml(cursorChar)}</span><span class="codelab-pty__after">${escapeHtml(after)}</span>`;
    }

    render() {
      this._clearPendingDomUpdates();
      if (!this.container || typeof this.container.querySelector !== 'function') return;
      const prevInput = this._getInputEl();
      const hadFocus = Boolean(
        prevInput &&
        typeof document !== 'undefined' &&
        document.activeElement === prevInput
      );

      let logsHtml = '';
      for (let i = this._logHead; i < this._logBuffer.length; i++) {
        const item = this._logBuffer[i];
        if (!item) continue;
        logsHtml += `<div class="codelab-log-line ${sanitizeLogType(item.type)}">${ansiToHtml(item.text)}</div>`;
      }

      const busy = this.isCommandRunning();
      const prompt = busy
        ? ''
        : (this.searchMode ? `(reverse-i-search)\`${this.searchQuery}\`: ` : this.getPrompt());
      const before = busy ? '' : this.buffer.slice(0, this.cursor);
      const cursorChar = busy ? '' : (this.cursor < this.buffer.length ? this.buffer[this.cursor] : ' ');
      const after = busy ? '' : (this.cursor < this.buffer.length ? this.buffer.slice(this.cursor + 1) : '');
      const busyAttr = busy ? ' data-busy="true" style="display:none;"' : '';
      const cursorClass = busy ? 'codelab-pty__cursor' : 'codelab-pty__cursor blink';

      this.container.innerHTML = `
        <div class="codelab-terminal" id="cl-terminal-surface" tabindex="0">
          <div class="codelab-terminal__log" id="cl-terminal-log">${logsHtml}</div>
          <div class="codelab-pty__active-line" id="cl-pty-active-line"${busyAttr}>
            <span class="codelab-pty__prompt">${escapeHtml(prompt)}</span><span class="codelab-pty__before">${escapeHtml(before)}</span><span class="${cursorClass}">${escapeHtml(cursorChar)}</span><span class="codelab-pty__after">${escapeHtml(after)}</span>
          </div>
          <form class="codelab-repl" id="cl-repl-form" style="position:absolute;opacity:0;pointer-events:none;height:0;overflow:hidden;">
            <input type="text" class="codelab-repl__input" id="cl-repl-input" autocomplete="off" spellcheck="false" aria-label="Terminal command input" value="${escapeHtml(this.buffer)}">
          </form>
        </div>
      `;

      this._cacheDomRefs();
      this._scrollToBottom();

      this._bindEvents();

      if (hadFocus) {
        const nextInput = this._getInputEl();
        if (nextInput && typeof nextInput.focus === 'function') {
          try {
            nextInput.focus();
            if (typeof nextInput.setSelectionRange === 'function') {
              nextInput.setSelectionRange(this.cursor, this.cursor);
            }
          } catch (err) {
            _terminalLogger.debug('Terminal focus/selection restore skipped.', err);
          }
        }
      }
    }
  }

  function createTerminal(container, options = {}) {
    return new PTYTerminalEngine(container, options);
  }

  const createPTYTerminalEngine = createTerminal;

  return {
    PTYTerminalEngine,
    createPTYTerminalEngine,
    createTerminal,
    ansiToHtml,
    parseAnsiToHtml,
    escapeHtml,
    ANSI_CODE_MAP,
    ansi256ToColor,
    resolveAnsiControlCodes
  };
});

// ── TypeScript module surface (stripped from browser bundles) ──────────────
const _hostTerminal: any = (typeof globalThis !== 'undefined' ? (globalThis as any).CodeLabTerminal : undefined)
  || (typeof module !== 'undefined' && module.exports ? module.exports : {});

export const ANSI_CODE_MAP: Record<number, string> = _hostTerminal.ANSI_CODE_MAP;
export const ansi256ToColor: (n: number | string) => string | null = _hostTerminal.ansi256ToColor;
export const escapeHtml: (str: any) => string = _hostTerminal.escapeHtml;
export const resolveAnsiControlCodes: (raw: any) => string = _hostTerminal.resolveAnsiControlCodes;
export const ansiToHtml: (str: any) => string = _hostTerminal.ansiToHtml;
export const parseAnsiToHtml: (str: any) => string = _hostTerminal.parseAnsiToHtml;
export const PTYTerminalEngine: any = _hostTerminal.PTYTerminalEngine;
export const createTerminal: (container?: any, options?: any) => any = _hostTerminal.createTerminal;
export const createPTYTerminalEngine: (container?: any, options?: any) => any = _hostTerminal.createPTYTerminalEngine;

export default _hostTerminal;
