/**
 * @innovatorved/code-lab — Web Preview Content-Security-Policy builder
 * ============================================================================
 * One place that knows how a preview policy is assembled. Before this module
 * existed the policy was copy-pasted into `preview-sw.js` and `workbench.ts`
 * under a "keep both copies in sync" comment — the classic drift bug.
 *
 * Why the host origin appears literally instead of `'self'`:
 * previews are served in a sandboxed iframe (`allow-scripts`, deliberately
 * *without* `allow-same-origin`). A sandboxed document has an opaque origin, so
 * `'self'` matches no URL at all and the app's own `/__preview/<port>/app.js`
 * would be blocked. Naming the host origin keeps the app's assets loadable
 * while the sandbox keeps it away from host DOM and storage.
 *
 * Bundled as a classic script (`globalName: CodeLabCsp`) so the Service Worker
 * and the workbench can both consume it without a module loader.
 */

export type PreviewCspMode = 'strict' | 'balanced' | 'custom';

/** Per-directive network allowlist. Values are origins or CSP source keywords. */
export interface PreviewCspSources {
  scriptSrc?: string[];
  styleSrc?: string[];
  imgSrc?: string[];
  fontSrc?: string[];
  connectSrc?: string[];
  mediaSrc?: string[];
  workerSrc?: string[];
  frameSrc?: string[];
}

export interface PreviewCspConfig extends PreviewCspSources {
  mode?: PreviewCspMode | string;
}

export interface PreviewCspOptions extends PreviewCspConfig {
  /** Origin that serves `/__preview/*` (the host page). Falls back to `'self'`. */
  hostOrigin?: string;
  /** Value for `frame-ancestors`; defaults to `'self'`. */
  frameAncestors?: string;
}

export interface NormalizedPreviewCsp {
  mode: PreviewCspMode;
  allow: PreviewCspSources;
}

/** CDNs the built-in preview server itself resolves bare imports to. */
const IMPORT_MAP_CDNS = ['https://cdn.jsdelivr.net', 'https://esm.sh'];

/** Fonts commonly referenced by CDN-hosted CSS. */
const FONT_CDNS = ['https://cdn.jsdelivr.net', 'https://fonts.gstatic.com'];

const PRESETS: Record<'strict' | 'balanced', PreviewCspSources> = {
  strict: {},
  balanced: {
    scriptSrc: [...IMPORT_MAP_CDNS],
    styleSrc: ['https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
    fontSrc: [...FONT_CDNS],
    connectSrc: [...IMPORT_MAP_CDNS],
    imgSrc: ['https://cdn.jsdelivr.net']
  }
};

const SOURCE_KEYS: Array<keyof PreviewCspSources> = [
  'scriptSrc',
  'styleSrc',
  'imgSrc',
  'fontSrc',
  'connectSrc',
  'mediaSrc',
  'workerSrc',
  'frameSrc'
];

const MAX_SOURCES = 64;
const MAX_SOURCE_LENGTH = 512;

/** HTML marker so the shim block is injected exactly once. */
export const PREVIEW_SHIM_MARKER = 'data-codelab-preview-shims';

/** Accepts `"https://a.example"` and returns its origin; `null` otherwise. */
export function normalizeOrigin(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    const parsed = new URL(String(raw));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch (_) {
    // Not an absolute URL (e.g. "preview.example.com" or a relative path).
    return null;
  }
}

function normalizeMode(raw: unknown): PreviewCspMode {
  if (raw === 'strict' || raw === 'custom') return raw;
  return 'balanced';
}

/**
 * CSP source keywords an author may name explicitly. Everything else has to be
 * a concrete http(s) URL, `data:` or `blob:`.
 */
const ALLOWED_KEYWORDS: ReadonlyArray<string> = [
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'wasm-unsafe-eval'",
  "'strict-dynamic'",
  "'unsafe-hashes'"
];

/**
 * `*`, `https:` and friends would silently disable the allowlist, and a `;`
 * would inject an extra directive. Only concrete sources survive.
 */
const SOURCE_PATTERN =
  /^(?:https?:\/\/[A-Za-z0-9._~%-]+(?::\d{1,5})?(?:\/[^\s;,'"]*)?|data:|blob:|filesystem:)$/;

function isSafeSource(source: string): boolean {
  return ALLOWED_KEYWORDS.includes(source) || SOURCE_PATTERN.test(source);
}

function cleanSources(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const value of raw.slice(0, MAX_SOURCES)) {
    if (typeof value !== 'string') continue;
    const source = value.trim();
    if (!source || source.length > MAX_SOURCE_LENGTH) continue;
    if (!isSafeSource(source)) continue;
    if (!out.includes(source)) out.push(source);
  }
  return out;
}

function unique(...lists: Array<string[] | undefined>): string[] {
  const out: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const value of list) {
      if (value && !out.includes(value)) out.push(value);
    }
  }
  return out;
}

/**
 * Validate an author-supplied `previewCsp` option. Unknown modes fall back to
 * `balanced`; invalid source entries are dropped rather than shipped.
 */
export function normalizePreviewCspConfig(raw: unknown): NormalizedPreviewCsp {
  if (typeof raw === 'string') return { mode: normalizeMode(raw), allow: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { mode: 'balanced', allow: {} };
  }
  const input = raw as PreviewCspConfig;
  // Accept both the author-facing shape (`{ mode, scriptSrc }`) and the
  // normalized shape (`{ mode, allow: { scriptSrc } }`) so callers can pass a
  // stored `previewCsp` value straight back in.
  const nested = (input as { allow?: unknown }).allow;
  const sources =
    nested && typeof nested === 'object' && !Array.isArray(nested)
      ? (nested as PreviewCspSources)
      : input;
  const allow: PreviewCspSources = {};
  for (const key of SOURCE_KEYS) {
    const list = cleanSources(sources[key]);
    if (list.length) allow[key] = list;
  }
  return { mode: normalizeMode(input.mode), allow };
}

function sourcesFor(
  mode: PreviewCspMode,
  allow: PreviewCspSources,
  key: keyof PreviewCspSources
): string[] {
  const preset = mode === 'custom' ? {} : PRESETS[mode];
  // Clean here too: buildPreviewPolicy is public and must not splice unvalidated
  // strings into the policy even when the caller skipped normalization.
  return unique(preset[key], cleanSources(allow[key]));
}

/**
 * Build the policy string for one preview document.
 *
 * `unsafe-inline`/`unsafe-eval` stay enabled on purpose: previews are arbitrary
 * user code and inline import maps are part of how they run. Isolation comes
 * from the iframe sandbox (opaque origin), not from the CSP.
 */
export function buildPreviewPolicy(options: PreviewCspOptions = {}): string {
  const mode = normalizeMode(options.mode);
  const allow = options as PreviewCspSources;
  const host = normalizeOrigin(options.hostOrigin);
  // A `file://` preview has no usable origin; `'self'` is the least surprising
  // fallback and simply blocks remote assets.
  const self = host || "'self'";

  const directive = (name: string, parts: string[]): string => `${name} ${unique(parts).join(' ')}`;

  // `data:` is required for scripts: the preview import map serves every local
  // module as `data:text/javascript;...` so it works in a sandboxed frame (see
  // buildHtmlPreviewResponse in src/shell.ts). Without it, any project with
  // local ES modules fails to boot. `'unsafe-inline'` already allows inline
  // script, so this does not widen the practical attack surface.
  const script = (): string[] => [
    self,
    'data:',
    'blob:',
    "'unsafe-inline'",
    "'unsafe-eval'",
    ...sourcesFor(mode, allow, 'scriptSrc')
  ];
  const style = (): string[] => [self, "'unsafe-inline'", ...sourcesFor(mode, allow, 'styleSrc')];
  const withData = (key: keyof PreviewCspSources): string[] => [
    self,
    'data:',
    'blob:',
    ...sourcesFor(mode, allow, key)
  ];

  return [
    directive('default-src', [self, 'data:', 'blob:']),
    directive('base-uri', [self]),
    "object-src 'none'",
    directive('script-src', script()),
    directive('style-src', style()),
    directive('img-src', withData('imgSrc')),
    directive('font-src', [self, 'data:', ...sourcesFor(mode, allow, 'fontSrc')]),
    directive('connect-src', withData('connectSrc')),
    directive('media-src', withData('mediaSrc')),
    directive('worker-src', [self, 'blob:', ...sourcesFor(mode, allow, 'workerSrc')]),
    directive('frame-src', withData('frameSrc')),
    directive('form-action', [self]),
    directive(
      'frame-ancestors',
      (() => {
        const rawFa =
          typeof options.frameAncestors === 'string' ? options.frameAncestors.trim() : '';
        if (!rawFa) return ["'self'"];
        const tokens = cleanSources(rawFa.split(/\s+/));
        return tokens.length > 0 ? tokens : ["'self'"];
      })()
    )
  ].join('; ');
}

/**
 * Network hosts a preview may reach, for display in the Web Preview toolbar.
 * Returns remote origins only — the host origin and CSP keywords are omitted.
 */
export function describePreviewNetwork(config: unknown): string[] {
  const normalized = normalizePreviewCspConfig(config);
  if (normalized.mode === 'strict') return [];
  const preset = normalized.mode === 'custom' ? {} : PRESETS[normalized.mode];
  const hosts: string[] = [];
  for (const key of ['scriptSrc', 'connectSrc', 'imgSrc', 'styleSrc', 'fontSrc'] as Array<
    keyof PreviewCspSources
  >) {
    for (const source of unique(preset[key], normalized.allow[key])) {
      if (!/^https?:\/\//i.test(source)) continue;
      let host: string;
      try {
        host = new URL(source).host;
      } catch (_) {
        continue;
      }
      if (!hosts.includes(host)) hosts.push(host);
    }
  }
  return hosts;
}

/**
 * Scripts injected into every preview document:
 *
 * 1. In-memory `localStorage`/`sessionStorage` — a sandboxed (opaque origin)
 *    document throws `SecurityError` on access, which breaks any preview that
 *    touches storage at module top level. In-memory equivalents keep the app
 *    running; sub-resource loading is unaffected.
 * 2. A `securitypolicyviolation` reporter that forwards to the host via
 *    `postMessage`. The host validates `event.source` (the document origin is
 *    opaque, so `event.origin` is the string `"null"` and is not usable).
 */
export function buildPreviewShims(): string {
  return `<script ${PREVIEW_SHIM_MARKER}>
(function () {
  'use strict';
  function memoryStorage() {
    const data = new Map();
    return {
      getItem: function (k) { k = String(k); return data.has(k) ? data.get(k) : null; },
      setItem: function (k, v) { data.set(String(k), String(v)); },
      removeItem: function (k) { data.delete(String(k)); },
      clear: function () { data.clear(); },
      key: function (i) { return Array.from(data.keys())[i] || null; },
      get length() { return data.size; }
    };
  }
  function shim(name) {
    try {
      Object.defineProperty(window, name, { configurable: true, value: memoryStorage() });
    } catch (err) {
      console.warn('[code-lab] preview: unable to shim ' + name, err);
    }
  }
  shim('localStorage');
  shim('sessionStorage');
  document.addEventListener('securitypolicyviolation', function (event) {
    try {
      parent.postMessage({
        type: 'codelab:preview-violation',
        directive: event.effectiveDirective || event.violatedDirective || '',
        blockedURI: event.blockedURI || '',
        sourceFile: event.sourceFile || '',
        line: event.lineNumber || 0
      }, '*');
    } catch (err) {
      console.warn('[code-lab] preview: could not report CSP violation', err);
    }
  });
  function describeElement(el) {
    const tag = el.tagName ? String(el.tagName).toLowerCase() : 'element';
    const id = el.id ? '#' + String(el.id) : '';
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
      : '';
    return '<' + tag + id + cls + '>';
  }
  function serializeValue(arg, replMode) {
    if (arg === undefined) return 'undefined';
    if (arg === null) return 'null';
    const t = typeof arg;
    if (t === 'string') return replMode ? JSON.stringify(arg) : arg;
    if (t === 'number' || t === 'boolean' || t === 'symbol') return String(arg);
    if (t === 'bigint') return String(arg) + 'n';
    if (t === 'function') return '[Function' + (arg.name ? ': ' + arg.name : '') + ']';
    if (arg instanceof Error) {
      return arg.stack ? String(arg.stack) : String(arg.name || 'Error') + ': ' + String(arg.message || '');
    }
    if (arg && typeof arg.nodeType === 'number' && arg.nodeType === 1) {
      return describeElement(arg);
    }
    const seen = new WeakSet();
    try {
      const out = JSON.stringify(arg, function (_key, val) {
        if (typeof val === 'bigint') return String(val) + 'n';
        if (typeof val === 'function') return '[Function' + (val.name ? ': ' + val.name : '') + ']';
        if (typeof val === 'symbol') return String(val);
        if (val instanceof Error) return String(val.name || 'Error') + ': ' + String(val.message || '');
        if (val && typeof val.nodeType === 'number' && val.nodeType === 1) return describeElement(val);
        if (typeof val === 'object' && val !== null) {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
        }
        return val;
      });
      if (typeof out !== 'string') return String(arg);
      return out.length > 4000 ? out.slice(0, 4000) + '…' : out;
    } catch (err) {
      void err;
      return '[Circular/Unserializable]';
    }
  }
  function serializeArg(arg) {
    return serializeValue(arg, false);
  }
  ['log', 'warn', 'error', 'info'].forEach(function (level) {
    const orig = console[level];
    if (typeof orig !== 'function') return;
    console[level] = function (...args) {
      try {
        parent.postMessage({
          type: 'codelab:preview-console',
          level: level,
          args: args.map(serializeArg)
        }, '*');
      } catch (err) {
        void err;
      }
      return orig.call(console, ...args);
    };
  });
  var _sourceMapCache = null;
  function getPreviewSourceMaps() {
    if (_sourceMapCache) return _sourceMapCache;
    try {
      var el = document && document.getElementById ? document.getElementById('codelab-preview-sourcemaps') : null;
      if (!el || !el.textContent) return {};
      var parsed = JSON.parse(el.textContent);
      if (parsed && typeof parsed === 'object') {
        _sourceMapCache = parsed;
        return _sourceMapCache;
      }
    } catch (err) {
      void err;
    }
    return {};
  }
  var _importMapCache = null;
  function getPreviewImportMap() {
    if (_importMapCache) return _importMapCache;
    try {
      var el = document && document.querySelector ? document.querySelector('script[type="importmap"]') : null;
      if (!el || !el.textContent) return {};
      var parsed = JSON.parse(el.textContent);
      if (parsed && parsed.imports && typeof parsed.imports === 'object') {
        _importMapCache = parsed.imports;
        return _importMapCache;
      }
    } catch (err) {
      void err;
    }
    return {};
  }
  function lookupSourceMapEntry(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    var maps = getPreviewSourceMaps();
    if (Object.hasOwn(maps, rawUrl)) return maps[rawUrl];
    var clean = rawUrl.split('?')[0].split('#')[0];
    if (Object.hasOwn(maps, clean)) return maps[clean];
    var rel = '';
    if (clean.indexOf('codelab://workspace/') === 0) {
      rel = clean.slice('codelab://workspace/'.length);
    } else if (clean.indexOf('/__preview/') !== -1) {
      var idx = clean.indexOf('/__preview/');
      var rest = clean.slice(idx + '/__preview/'.length);
      var slash = rest.indexOf('/');
      if (slash !== -1) rel = rest.slice(slash + 1);
    } else if (rawUrl.indexOf('data:') === 0) {
      var sm = /sourceURL(?:%3D|=)codelab(?:%3A%2F%2F|:\\/\\/)workspace(?:%2F|\\/)((?:(?!%0[aAdD]|[\\r\\n]).)+)/.exec(rawUrl);
      if (sm && sm[1]) {
        try {
          rel = decodeURIComponent(sm[1]);
        } catch (err) {
          void err;
          rel = sm[1];
        }
      }
      if (!rel) {
        var imp = getPreviewImportMap();
        var keys = Object.keys(imp);
        for (var ki = 0; ki < keys.length; ki++) {
          var k = keys[ki];
          var v = imp[k];
          if (k.indexOf('@codelab-local/') === 0 && typeof v === 'string' && v.indexOf(rawUrl) === 0) {
            rel = k.slice('@codelab-local/'.length);
            break;
          }
        }
      }
    }
    if (rel) {
      var canon = 'codelab://workspace/' + rel.replace(/^\\/+/, '');
      if (Object.hasOwn(maps, canon)) return maps[canon];
    }
    return null;
  }
  var _VLQ_MAP = {};
  (function () {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (var i = 0; i < chars.length; i++) _VLQ_MAP[chars.charAt(i)] = i;
  })();
  function decodeOriginalPosition(map, genLine1, genCol1) {
    try {
      if (!map || typeof map.mappings !== 'string' || !genLine1 || genLine1 < 1) return null;
      var lines = map.mappings.split(';');
      var targetLine = genLine1 - 1;
      if (targetLine >= lines.length) return null;
      var targetCol = Math.max(0, (genCol1 || 1) - 1);
      var origLine = 0;
      var origCol = 0;
      for (var ln = 0; ln <= targetLine; ln++) {
        var segStr = lines[ln];
        if (!segStr) continue;
        var genCol = 0;
        var best = null;
        var first = null;
        var pos = 0;
        while (pos < segStr.length) {
          if (segStr.charAt(pos) === ',') { pos++; continue; }
          var fields = [];
          while (pos < segStr.length && segStr.charAt(pos) !== ',') {
            var res = 0;
            var shift = 0;
            var cont = true;
            while (cont && pos < segStr.length) {
              var ch = segStr.charAt(pos++);
              if (!Object.hasOwn(_VLQ_MAP, ch)) return null;
              var digit = _VLQ_MAP[ch];
              cont = (digit & 32) !== 0;
              res += (digit & 31) << shift;
              shift += 5;
            }
            var neg = (res & 1) === 1;
            var val = res >> 1;
            fields.push(neg ? -val : val);
          }
          if (fields.length >= 4) {
            genCol += fields[0];
            origLine += fields[2];
            origCol += fields[3];
            if (ln === targetLine) {
              var cand = { line: origLine + 1, origCol: origCol, genCol: genCol };
              if (!first) first = cand;
              if (genCol <= targetCol) best = cand;
            }
          }
        }
        if (ln === targetLine) {
          var chosen = best || first;
          if (!chosen) return null;
          var colShift = best ? Math.max(0, targetCol - best.genCol) : 0;
          return { line: chosen.line, col: Math.max(1, chosen.origCol + colShift + 1) };
        }
      }
    } catch (err) {
      void err;
    }
    return null;
  }
  function parsePreviewStackFrames(stack, fallbackFile, fallbackLine, fallbackCol) {
    var rawFrames = [];
    if (typeof stack === 'string' && stack) {
      var lines = stack.split('\\n');
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var m = /^\\s*at\\s+(.+?)\\s+\\((.+?):(\\d+):(\\d+)\\)\\s*$/.exec(line);
        if (m) {
          rawFrames.push({ fn: m[1], rawUrl: m[2], genLine: Number(m[3]) || 1, genCol: Number(m[4]) || 1 });
          continue;
        }
        m = /^\\s*at\\s+(.+?):(\\d+):(\\d+)\\s*$/.exec(line);
        if (m) {
          rawFrames.push({ fn: '', rawUrl: m[1], genLine: Number(m[2]) || 1, genCol: Number(m[3]) || 1 });
          continue;
        }
        m = /^\\s*([^@]*)@(.+?):(\\d+):(\\d+)\\s*$/.exec(line);
        if (m) {
          rawFrames.push({ fn: m[1].trim(), rawUrl: m[2], genLine: Number(m[3]) || 1, genCol: Number(m[4]) || 1 });
        }
      }
    }
    if (rawFrames.length === 0 && fallbackFile) {
      rawFrames.push({
        fn: '',
        rawUrl: String(fallbackFile),
        genLine: Number(fallbackLine) || 1,
        genCol: Number(fallbackCol) || 1
      });
    }
    var workspaceFrames = [];
    var externalFrames = [];
    for (var fi = 0; fi < rawFrames.length; fi++) {
      var rf = rawFrames[fi];
      var entry = lookupSourceMapEntry(rf.rawUrl);
      var isCanonical = rf.rawUrl.indexOf('codelab://workspace/') === 0;
      if (entry || isCanonical) {
        var filePath = (entry && entry.file) ? String(entry.file) : rf.rawUrl.slice('codelab://workspace/'.length);
        var mapped = entry && entry.map ? decodeOriginalPosition(entry.map, rf.genLine, rf.genCol) : null;
        var origLine = mapped ? mapped.line : rf.genLine;
        var origCol = mapped ? mapped.col : rf.genCol;
        var srcText = entry && typeof entry.source === 'string'
          ? entry.source
          : (entry && entry.map && Array.isArray(entry.map.sourcesContent) && typeof entry.map.sourcesContent[0] === 'string'
              ? entry.map.sourcesContent[0]
              : null);
        workspaceFrames.push({
          fn: rf.fn || '',
          file: filePath,
          line: origLine,
          col: origCol,
          mapped: Boolean(mapped),
          source: srcText
        });
      } else {
        externalFrames.push({
          fn: rf.fn || '',
          rawUrl: rf.rawUrl,
          line: rf.genLine,
          col: rf.genCol
        });
      }
    }
    return { workspace: workspaceFrames, external: externalFrames };
  }
  function openPreviewSourceInEditor(file, line, col) {
    try {
      parent.postMessage({
        type: 'codelab:preview-open-source',
        file: String(file || ''),
        line: Math.max(1, Math.floor(Number(line) || 1)),
        col: Math.max(1, Math.floor(Number(col) || 1))
      }, '*');
    } catch (err) {
      void err;
    }
  }
  function buildCodeSnippetEl(frame) {
    if (!frame || typeof frame.source !== 'string') return null;
    var allLines = frame.source.split('\\n');
    if (allLines.length === 0) return null;
    var target = Math.max(1, Math.min(allLines.length, frame.line || 1));
    var start = Math.max(1, target - 3);
    var end = Math.min(allLines.length, target + 3);
    var wrap = document.createElement('div');
    wrap.setAttribute('data-codelab-code-snippet', 'true');
    wrap.setAttribute('data-codelab-open-source', 'true');
    wrap.setAttribute('data-file', frame.file);
    wrap.setAttribute('data-line', String(target));
    wrap.setAttribute('data-col', String(frame.col || 1));
    wrap.setAttribute('role', 'button');
    wrap.setAttribute('tabindex', '0');
    wrap.title = 'Click to open ' + frame.file + ':' + target + ':' + (frame.col || 1) + ' in editor';
    wrap.style.cssText = 'background:#0b1220;border:1px solid rgba(148,163,184,0.22);border-radius:8px;overflow:auto;padding:8px 0;margin-top:8px;cursor:pointer;font-size:12px;line-height:1.55;';
    var onOpen = function () { openPreviewSourceInEditor(frame.file, target, frame.col || 1); };
    wrap.onclick = onOpen;
    wrap.onkeydown = function (ev) { if (ev && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); onOpen(); } };
    for (var ln = start; ln <= end; ln++) {
      var isFail = ln === target;
      var row = document.createElement('div');
      if (isFail) row.setAttribute('data-codelab-failing-line', 'true');
      row.style.cssText = 'display:flex;align-items:baseline;padding:1px 12px;white-space:pre;' + (isFail ? 'background:rgba(248,113,113,0.18);border-left:3px solid #f87171;padding-left:9px;color:#fff;' : 'color:#cbd5e1;');
      var marker = document.createElement('span');
      marker.style.cssText = 'display:inline-block;width:14px;flex:0 0 14px;color:#f87171;font-weight:700;user-select:none;';
      marker.textContent = isFail ? '>' : ' ';
      var num = document.createElement('span');
      num.style.cssText = 'display:inline-block;min-width:34px;padding-right:12px;text-align:right;color:' + (isFail ? '#fca5a5' : '#64748b') + ';user-select:none;';
      num.textContent = String(ln);
      var codeSpan = document.createElement('span');
      codeSpan.textContent = allLines[ln - 1] || '';
      row.appendChild(marker);
      row.appendChild(num);
      row.appendChild(codeSpan);
      wrap.appendChild(row);
    }
    return wrap;
  }
  function formatMappedPreviewStack(msg, parsed, rawStack) {
    if (!parsed || (parsed.workspace.length === 0 && parsed.external.length === 0)) {
      return rawStack || null;
    }
    var out = [String(msg || 'Error')];
    for (var i = 0; i < parsed.workspace.length; i++) {
      var wf = parsed.workspace[i];
      out.push('    at ' + (wf.fn ? wf.fn + ' (' : '') + wf.file + ':' + wf.line + ':' + wf.col + (wf.fn ? ')' : ''));
    }
    for (var j = 0; j < parsed.external.length; j++) {
      var ef = parsed.external[j];
      out.push('    at ' + (ef.fn ? ef.fn + ' (' : '') + ef.rawUrl + ':' + ef.line + ':' + ef.col + (ef.fn ? ')' : ''));
    }
    return out.join('\\n');
  }
  function showPreviewErrorOverlay(msg, stack, fallbackFile, fallbackLine, fallbackCol) {
    var parsed = parsePreviewStackFrames(stack, fallbackFile, fallbackLine, fallbackCol);
    var topWorkspace = parsed.workspace.length > 0 ? parsed.workspace[0] : null;
    var mappedStack = formatMappedPreviewStack(msg, parsed, stack);
    try {
      if (!document || !document.body) return { top: topWorkspace, stack: mappedStack };
      var existing = document.getElementById('codelab-preview-error-overlay');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'codelab-preview-error-overlay';
        existing.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.96);color:#f8fafc;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:20px 24px;overflow:auto;box-sizing:border-box;';
        document.body.appendChild(existing);
      }
      existing.textContent = '';
      var topBar = document.createElement('div');
      topBar.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid rgba(248,113,113,0.32);';
      var titleWrap = document.createElement('div');
      titleWrap.style.cssText = 'min-width:0;flex:1;';
      var badge = document.createElement('div');
      badge.style.cssText = 'display:inline-block;background:rgba(248,113,113,0.18);color:#fca5a5;border:1px solid rgba(248,113,113,0.38);border-radius:4px;padding:2px 7px;font-size:11px;font-weight:700;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.04em;';
      badge.textContent = 'Runtime Error';
      var header = document.createElement('div');
      header.style.cssText = 'color:#f87171;font-weight:700;font-size:15px;word-break:break-word;';
      header.textContent = String(msg || 'Uncaught Error');
      titleWrap.appendChild(badge);
      titleWrap.appendChild(header);
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = 'Dismiss \u00d7';
      closeBtn.style.cssText = 'background:rgba(255,255,255,0.08);color:#e2e8f0;border:1px solid rgba(255,255,255,0.16);border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;font-family:inherit;flex:0 0 auto;';
      closeBtn.onclick = function () { if (existing && existing.parentNode) existing.parentNode.removeChild(existing); };
      topBar.appendChild(titleWrap);
      topBar.appendChild(closeBtn);
      existing.appendChild(topBar);

      if (parsed.workspace.length > 0) {
        for (var wi = 0; wi < parsed.workspace.length; wi++) {
          (function (frame, isPrimary) {
            var card = document.createElement('div');
            card.setAttribute('data-codelab-workspace-frame', 'true');
            card.style.cssText = isPrimary
              ? 'background:rgba(30,41,59,0.85);border:1px solid rgba(148,163,184,0.22);border-radius:10px;padding:12px 14px;margin-bottom:12px;'
              : 'margin-bottom:6px;';
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-codelab-open-source', 'true');
            btn.setAttribute('data-file', frame.file);
            btn.setAttribute('data-line', String(frame.line));
            btn.setAttribute('data-col', String(frame.col));
            btn.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;text-align:left;background:' + (isPrimary ? 'transparent' : 'rgba(30,41,59,0.55)') + ';color:#f8fafc;border:' + (isPrimary ? 'none' : '1px solid rgba(148,163,184,0.16)') + ';border-radius:6px;padding:' + (isPrimary ? '0' : '7px 10px') + ';cursor:pointer;font-family:inherit;font-size:12px;';
            var left = document.createElement('span');
            left.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            if (frame.fn) {
              var fnSpan = document.createElement('span');
              fnSpan.style.cssText = 'color:#93c5fd;font-weight:600;margin-right:8px;';
              fnSpan.textContent = frame.fn;
              left.appendChild(fnSpan);
            }
            var locSpan = document.createElement('span');
            locSpan.style.cssText = 'color:#fde68a;text-decoration:underline;';
            locSpan.textContent = frame.file + ':' + frame.line + ':' + frame.col;
            left.appendChild(locSpan);
            var openHint = document.createElement('span');
            openHint.style.cssText = 'color:#94a3b8;font-size:11px;flex:0 0 auto;';
            openHint.textContent = 'Open in editor \u2197';
            btn.appendChild(left);
            btn.appendChild(openHint);
            btn.onclick = function () { openPreviewSourceInEditor(frame.file, frame.line, frame.col); };
            card.appendChild(btn);
            if (isPrimary) {
              var snippetEl = buildCodeSnippetEl(frame);
              if (snippetEl) card.appendChild(snippetEl);
            }
            existing.appendChild(card);
          })(parsed.workspace[wi], wi === 0);
        }
      }

      if (parsed.external.length > 0) {
        var extSection = document.createElement('div');
        extSection.style.cssText = 'margin-top:12px;';
        var collapsedByDefault = parsed.workspace.length > 0;
        var toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('data-codelab-toggle-external', 'true');
        toggleBtn.setAttribute('aria-expanded', collapsedByDefault ? 'false' : 'true');
        toggleBtn.style.cssText = 'background:rgba(255,255,255,0.06);color:#94a3b8;border:1px solid rgba(148,163,184,0.18);border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;font-family:inherit;';
        var extLabel = function (isOpen) {
          return (isOpen ? 'Hide ' : 'Show ') + parsed.external.length + ' external ' + (parsed.external.length === 1 ? 'frame' : 'frames') + (isOpen ? ' \u25be' : ' \u25b8');
        };
        toggleBtn.textContent = extLabel(!collapsedByDefault);
        var extList = document.createElement('div');
        extList.setAttribute('data-codelab-external-frames', 'true');
        extList.style.cssText = 'margin-top:8px;padding:8px 10px;background:rgba(15,23,42,0.7);border:1px solid rgba(148,163,184,0.14);border-radius:8px;font-size:11px;color:#94a3b8;display:' + (collapsedByDefault ? 'none' : 'block') + ';';
        for (var ei = 0; ei < parsed.external.length; ei++) {
          var ef = parsed.external[ei];
          var eRow = document.createElement('div');
          eRow.style.cssText = 'padding:2px 0;word-break:break-all;';
          eRow.textContent = (ef.fn ? ef.fn + ' (' : '') + ef.rawUrl + ':' + ef.line + ':' + ef.col + (ef.fn ? ')' : '');
          extList.appendChild(eRow);
        }
        toggleBtn.onclick = function () {
          var isOpen = extList.style.display !== 'none';
          extList.style.display = isOpen ? 'none' : 'block';
          toggleBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
          toggleBtn.textContent = extLabel(!isOpen);
        };
        extSection.appendChild(toggleBtn);
        extSection.appendChild(extList);
        existing.appendChild(extSection);
      }

      if (parsed.workspace.length === 0 && parsed.external.length === 0) {
        var pre = document.createElement('pre');
        pre.style.cssText = 'white-space:pre-wrap;font-size:12px;color:#cbd5e1;margin:0;line-height:1.55;';
        pre.textContent = String(stack || msg || '');
        existing.appendChild(pre);
      }
    } catch (err) {
      void err;
    }
    return { top: topWorkspace, stack: mappedStack };
  }
  window.addEventListener('error', function (event) {
    var msg = (event && event.message) ? event.message : 'Uncaught runtime error';
    var stack = (event && event.error && event.error.stack) ? String(event.error.stack) : '';
    var rawFile = (event && event.filename) || null;
    var rawLine = (event && event.lineno) || null;
    var rawCol = (event && event.colno) || null;
    var overlayRes = showPreviewErrorOverlay(msg, stack, rawFile, rawLine, rawCol) || {};
    var topFrame = overlayRes.top || null;
    try {
      parent.postMessage({
        type: 'codelab:preview-error',
        message: msg,
        file: topFrame ? topFrame.file : rawFile,
        line: topFrame ? topFrame.line : rawLine,
        col: topFrame ? topFrame.col : rawCol,
        mapped: Boolean(topFrame && topFrame.mapped),
        stack: overlayRes.stack || stack || null
      }, '*');
    } catch (err) {
      void err;
    }
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event ? event.reason : null;
    var msg = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled Promise Rejection');
    var stack = reason && reason.stack ? String(reason.stack) : '';
    var overlayRes = showPreviewErrorOverlay(msg, stack, null, null, null) || {};
    var topFrame = overlayRes.top || null;
    try {
      parent.postMessage({
        type: 'codelab:preview-error',
        message: msg,
        file: topFrame ? topFrame.file : null,
        line: topFrame ? topFrame.line : null,
        col: topFrame ? topFrame.col : null,
        mapped: Boolean(topFrame && topFrame.mapped),
        stack: overlayRes.stack || stack || null
      }, '*');
    } catch (err) {
      void err;
    }
  });

  // Virtual loopback bridge for fetch/XHR, link navigation, and SPA history in srcdoc/sandbox mode
  const pendingFetches = new Map();
  let fetchSeq = 0;
  function parseLoopbackTarget(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('data:') || lower.startsWith('blob:') || lower.startsWith('mailto:') || lower.startsWith('tel:') || lower.startsWith('javascript:') || trimmed.startsWith('#')) return null;
    if (lower.startsWith('http://') || lower.startsWith('https://')) {
      try {
        const u = new URL(trimmed);
        if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '0.0.0.0') {
          return { port: u.port ? Number(u.port) : null, path: (u.pathname || '/') + (u.search || '') + (u.hash || '') };
        }
        if (u.pathname && u.pathname.startsWith('/__preview/')) {
          const rest = u.pathname.slice('/__preview/'.length);
          const slashIdx = rest.indexOf('/');
          const portStr = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
          const subPath = slashIdx === -1 ? '/' : rest.slice(slashIdx);
          const portNum = Number(portStr);
          if (portNum > 0) {
            return { port: portNum, path: (subPath || '/') + (u.search || '') + (u.hash || '') };
          }
        }
      } catch (e) { void e; }
      return null;
    }
    if (trimmed.startsWith('/__preview/')) {
      const restRel = trimmed.slice('/__preview/'.length);
      const sIdx = restRel.indexOf('/');
      const pStr = sIdx === -1 ? restRel : restRel.slice(0, sIdx);
      const sPath = sIdx === -1 ? '/' : restRel.slice(sIdx);
      const pNum = Number(pStr);
      if (pNum > 0) {
        return { port: pNum, path: sPath || '/' };
      }
    }
    const cleaned = trimmed.startsWith('./') ? trimmed.slice(2) : trimmed;
    const pathPart = cleaned.startsWith('/') ? cleaned : '/' + cleaned;
    return { port: null, path: pathPart };
  }

  function formatEvalError(err) {
    if (err instanceof Error) {
      const name = err.name ? String(err.name) : 'Error';
      const message = err.message ? String(err.message) : '';
      return {
        error: message ? name + ': ' + message : name,
        stack: err.stack ? String(err.stack) : null
      };
    }
    return {
      error: serializeValue(err, false),
      stack: null
    };
  }
  function postEvalResult(reqId, ok, payload) {
    try {
      parent.postMessage({
        type: 'codelab:preview-eval-result',
        reqId: reqId,
        ok: ok,
        value: ok ? payload.value : undefined,
        error: ok ? undefined : payload.error,
        stack: ok ? null : (payload.stack || null)
      }, '*');
    } catch (err) {
      void err;
    }
  }

  function normalizeCssPath(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .trim()
      .replace(/\\\\/g, '/')
      .split(/[?#]/)[0]
      .replace(/^(?:\\.\\/)+/, '')
      .replace(/^\\/+/, '');
  }
  function postCssUpdateAck(reqId, path, matched, count) {
    try {
      parent.postMessage({
        type: 'codelab:preview-css-update-ack',
        reqId: reqId,
        path: path,
        matched: Boolean(matched),
        count: count
      }, '*');
    } catch (err) {
      void err;
    }
  }

  window.addEventListener('message', function (event) {
    if (event && event.source && event.source !== window.parent) return;
    const data = event && event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'codelab:preview-fetch-res' && data.reqId) {
      const entry = pendingFetches.get(data.reqId);
      if (!entry) return;
      pendingFetches.delete(data.reqId);
      entry.resolve(data);
    } else if (data.type === 'codelab:preview-css-update' && data.reqId && typeof data.path === 'string' && typeof data.css === 'string') {
      var cssReqId = String(data.reqId);
      var targetPath = normalizeCssPath(data.path);
      var matchedCount = 0;
      try {
        if (targetPath && typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
          var styleNodes = document.querySelectorAll('style[data-codelab-css-path], style[data-codelab-css], style[data-codelab-href]');
          for (var si = 0; si < styleNodes.length; si++) {
            var styleEl = styleNodes[si];
            if (!styleEl || typeof styleEl.getAttribute !== 'function') continue;
            var attrPath = styleEl.getAttribute('data-codelab-css-path');
            var candidatePath = attrPath
              ? normalizeCssPath(attrPath)
              : normalizeCssPath(styleEl.getAttribute('data-codelab-css') || styleEl.getAttribute('data-codelab-href') || '');
            if (candidatePath && candidatePath === targetPath) {
              styleEl.textContent = data.css;
              matchedCount++;
            }
          }
        }
      } catch (cssErr) {
        void cssErr;
      }
      postCssUpdateAck(cssReqId, targetPath, matchedCount > 0, matchedCount);
    } else if (data.type === 'codelab:preview-eval' && data.reqId && typeof data.code === 'string') {
      const reqId = String(data.reqId);
      const code = data.code;
      let settled = false;
      const finish = function (ok, payload) {
        if (settled) return;
        settled = true;
        postEvalResult(reqId, ok, payload);
      };
      try {
        let result;
        try {
          result = (0, eval)(code);
        } catch (syntaxErr) {
          const trimmed = code.trim();
          if (syntaxErr instanceof SyntaxError && trimmed.startsWith('{') && trimmed.endsWith('}')) {
            result = (0, eval)('(' + code + ')');
          } else {
            throw syntaxErr;
          }
        }
        if (result && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
          result.then(
            function (resolved) {
              finish(true, { value: serializeValue(resolved, true) });
            },
            function (rejected) {
              finish(false, formatEvalError(rejected));
            }
          );
        } else {
          finish(true, { value: serializeValue(result, true) });
        }
      } catch (evalErr) {
        finish(false, formatEvalError(evalErr));
      }
    }
  });

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const urlStr = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : String(input || ''));
      const target = parseLoopbackTarget(urlStr);
      // Only bridge via postMessage when running inside a sandboxed/srcdoc document or targeting localhost
      let isOpaque = false;
      try {
        const lowerUrl = urlStr.toLowerCase();
        const isLocalTarget = lowerUrl.startsWith('http://localhost') || lowerUrl.startsWith('http://127.0.0.1') || lowerUrl.startsWith('http://0.0.0.0');
        isOpaque = (window.location.origin === 'null' || window.location.protocol === 'about:' || isLocalTarget);
      } catch (e) { isOpaque = true; void e; }
      if (!target || !isOpaque || window.parent === window) {
        return origFetch(input, init);
      }
      return new Promise(function (resolve, reject) {
        const reqId = 'clf_' + (++fetchSeq) + '_' + Date.now();
        const method = (init && init.method) || (input && input.method) || 'GET';
        const headersObj = {};
        try {
          const rawH = (init && init.headers) || (input && input.headers);
          if (rawH) {
            if (typeof rawH.forEach === 'function') {
              rawH.forEach(function (v, k) { headersObj[k] = v; });
            } else if (Array.isArray(rawH)) {
              rawH.forEach(function (pair) { if (pair && pair.length >= 2) headersObj[pair[0]] = pair[1]; });
            } else if (typeof rawH === 'object') {
              Object.keys(rawH).forEach(function (k) { headersObj[k] = String(rawH[k]); });
            }
          }
        } catch (e) { void e; }
        const bodyStr = (init && init.body !== undefined && init.body !== null) ? String(init.body) : undefined;
        const timer = setTimeout(function () {
          if (pendingFetches.has(reqId)) {
            pendingFetches.delete(reqId);
            origFetch(input, init).then(resolve, reject);
          }
        }, 5000);
        pendingFetches.set(reqId, {
          resolve: function (payload) {
            clearTimeout(timer);
            if (payload && payload.error) {
              reject(new TypeError(String(payload.error)));
              return;
            }
            const status = Number(payload && payload.status) || 200;
            const resHeaders = (payload && payload.headers) || { 'content-type': 'text/plain; charset=utf-8' };
            const isNullBodyStatus = status === 101 || status === 204 || status === 205 || status === 304;
            const rawBody = payload ? payload.body : undefined;
            const isBinaryBody = rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody) || Object.prototype.toString.call(rawBody) === '[object ArrayBuffer]';
            const body = (isNullBodyStatus || rawBody === null) ? null : (isBinaryBody ? rawBody : (rawBody !== undefined ? String(rawBody) : ''));
            try {
              resolve(new Response(body, { status: status, statusText: String((payload && payload.statusText) || 'OK'), headers: resHeaders }));
            } catch (err) {
              void err;
              const decodeText = function () {
                if (body === null || body === undefined) return '';
                if (typeof body === 'string') return body;
                if (body instanceof ArrayBuffer || ArrayBuffer.isView(body) || Object.prototype.toString.call(body) === '[object ArrayBuffer]') {
                  return new TextDecoder('utf-8').decode(body);
                }
                return String(body);
              };
              const toArrayBuffer = function () {
                if (body instanceof ArrayBuffer || Object.prototype.toString.call(body) === '[object ArrayBuffer]') {
                  return body.slice(0);
                }
                if (ArrayBuffer.isView(body)) {
                  return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
                }
                if (body === null || body === undefined) return new ArrayBuffer(0);
                return new TextEncoder().encode(String(body)).buffer;
              };
              resolve({
                ok: status >= 200 && status < 300,
                status: status,
                headers: { get: function (k) { return resHeaders[String(k).toLowerCase()] || resHeaders[k] || null; } },
                text: function () { return Promise.resolve(decodeText()); },
                json: function () { return Promise.resolve().then(function () { return JSON.parse(decodeText()); }); },
                arrayBuffer: function () { return Promise.resolve(toArrayBuffer()); }
              });
            }
          }
        });
        try {
          parent.postMessage({
            type: 'codelab:preview-fetch',
            reqId: reqId,
            port: target.port,
            path: target.path,
            method: String(method).toUpperCase(),
            headers: headersObj,
            body: bodyStr
          }, '*');
        } catch (err) {
          clearTimeout(timer);
          pendingFetches.delete(reqId);
          origFetch(input, init).then(resolve, reject);
        }
      });
    };
  }

  // Intercept relative <a href> clicks so multi-page navigation works inside srcdoc/preview
  document.addEventListener('click', function (event) {
    if (!event || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    let el = event.target;
    while (el && el.tagName !== 'A') el = el.parentElement;
    if (!el || !el.getAttribute) return;
    const href = el.getAttribute('href');
    const targetAttr = el.getAttribute('target');
    if (!href || targetAttr === '_blank' || el.hasAttribute('download')) return;
    const lowerHref = href.toLowerCase();
    if (href.startsWith('#') || lowerHref.startsWith('mailto:') || lowerHref.startsWith('tel:') || lowerHref.startsWith('javascript:') || lowerHref.startsWith('data:') || lowerHref.startsWith('blob:')) return;
    const parsed = parseLoopbackTarget(href);
    if (!parsed) return;
    event.preventDefault();
    try {
      parent.postMessage({
        type: 'codelab:preview-navigate',
        port: parsed.port,
        path: parsed.path
      }, '*');
    } catch (e) { void e; }
  });

  // Sync SPA history.pushState / replaceState with the preview omni-address bar
  try {
    ['pushState', 'replaceState'].forEach(function (method) {
      const orig = history[method];
      if (typeof orig !== 'function') return;
      history[method] = function (...args) {
        let ret;
        try { ret = orig.call(history, ...args); } catch (e) { void e; }
        const url = args[2];
        if (url !== undefined && url !== null) {
          const parsed = parseLoopbackTarget(String(url));
          if (parsed) {
            try {
              parent.postMessage({
                type: 'codelab:preview-url-change',
                path: parsed.path,
                replace: method === 'replaceState'
              }, '*');
            } catch (e) { void e; }
          }
        }
        return ret;
      };
    });
  } catch (e) { void e; }
})();
</script>`;
}

/**
 * Remove HTML comments (both closed `<!-- ... -->` / `<!-- ... --!>` and
 * unclosed `<!-- ...`) so marker checks cannot be fooled by commented-out tags.
 */
export function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
}

/** Find the index immediately after the closing `>` of a tag, respecting quotes. */
function findTagEnd(html: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i + 1;
    }
  }
  return -1;
}

/** Skip whitespace and HTML comments starting at `pos`. */
function skipWhitespaceAndComments(html: string, pos: number): number {
  let i = pos;
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i++;
    if (html.startsWith('<!--', i)) {
      const closeMatch = /--!?>/g;
      closeMatch.lastIndex = i + 4;
      const found = closeMatch.exec(html);
      if (!found) return html.length;
      i = found.index + found[0].length;
      continue;
    }
    break;
  }
  return i;
}

/** Match an opening tag name (case-insensitive) at `pos`, returning end index or -1. */
function matchOpeningTag(html: string, pos: number, tagName: string): number {
  const prefix = '<' + tagName;
  if (html.slice(pos, pos + prefix.length).toLowerCase() !== prefix) return -1;
  const nextChar = html[pos + prefix.length];
  if (nextChar && !/[\s/>]/.test(nextChar)) return -1;
  return findTagEnd(html, pos);
}

/**
 * Insert security tags (`<meta>`, `<base>`, shims) into an HTML/XHTML document
 * outside any HTML comment while preserving leading BOM, XML declarations, and
 * `<!doctype ...>` declarations so browsers remain in standards mode.
 */
export function insertIntoHtmlHead(html: string, injection: string): string {
  if (!injection) return html;

  let i = 0;
  let prologueEnd = 0;

  // Preserve leading UTF-8 BOM.
  if (html.charCodeAt(0) === 0xfeff) {
    i = 1;
    prologueEnd = 1;
  }

  // Walk past leading whitespace, comments, XML declarations, and <!doctype ...>.
  // Only advance `prologueEnd` past BOM / XML declarations / doctypes so an
  // unclosed leading comment can never trap the injected tags.
  while (i < html.length) {
    while (i < html.length && /\s/.test(html[i])) i++;
    if (html.startsWith('<!--', i)) {
      const closeMatch = /--!?>/g;
      closeMatch.lastIndex = i + 4;
      const found = closeMatch.exec(html);
      if (!found) {
        return html.slice(0, prologueEnd) + `<head>${injection}</head>` + html.slice(prologueEnd);
      }
      i = found.index + found[0].length;
      continue;
    }
    if (html.startsWith('<?', i)) {
      const piEnd = html.indexOf('?>', i + 2);
      if (piEnd === -1) break;
      i = piEnd + 2;
      prologueEnd = i;
      continue;
    }
    if (/^<!doctype\b/i.test(html.slice(i, i + 10))) {
      const dtEnd = findTagEnd(html, i);
      if (dtEnd === -1) break;
      i = dtEnd;
      prologueEnd = i;
      continue;
    }
    break;
  }

  const htmlTagEnd = matchOpeningTag(html, i, 'html');
  if (htmlTagEnd !== -1) {
    const afterHtml = skipWhitespaceAndComments(html, htmlTagEnd);
    const headTagEnd = matchOpeningTag(html, afterHtml, 'head');
    if (headTagEnd !== -1) {
      return html.slice(0, headTagEnd) + injection + html.slice(headTagEnd);
    }
    return html.slice(0, htmlTagEnd) + `<head>${injection}</head>` + html.slice(htmlTagEnd);
  }

  const headTagEnd = matchOpeningTag(html, i, 'head');
  if (headTagEnd !== -1) {
    return html.slice(0, headTagEnd) + injection + html.slice(headTagEnd);
  }

  return html.slice(0, prologueEnd) + `<head>${injection}</head>` + html.slice(prologueEnd);
}

/** Default export keeps the IIFE global (`CodeLabCsp`) shaped like the sources. */
export default {
  buildPreviewPolicy,
  buildPreviewShims,
  describePreviewNetwork,
  insertIntoHtmlHead,
  normalizePreviewCspConfig,
  normalizeOrigin,
  PREVIEW_SHIM_MARKER,
  stripHtmlComments
};
