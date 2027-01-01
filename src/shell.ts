/**
 * @innovatorved/code-lab - POSIX Shell Engine & UNIX Coreutils
 *
 * Full-fidelity, CSP-safe POSIX shell AST interpreter and 35+ standard UNIX
 * coreutils operating directly on the in-memory virtual filesystem (VFS).
 *
 * Capabilities:
 * - Deterministic lexer and AST parser (zero dynamic eval, zero new Function)
 * - Pipelines (cmd1 | cmd2 | cmd3) with streaming stdin/stdout chaining
 * - Output redirection (>, >>, 1>, 2>, 2>&1, 1>&2, &>)
 * - Input redirection (<, 0<)
 * - Logical operators (&&, ||, ;)
 * - Background job execution (cmd &) with job table & PID tracking
 * - Variable expansion ($VAR, ${VAR}, ${VAR:-def}, $?, $PWD, $HOME, $USER)
 * - Command substitution ($(cmd), `cmd`)
 * - Glob expansion (*.js, src/**\/*.ts, [0-9]*.txt) against VFS
 * - 40+ UNIX coreutils (ls, cd, pwd, cat, head, tail, grep, find, wc, sort, uniq,
 *   sed, awk, cut, tr, diff, tree, cp, mv, rm, mkdir, touch, chmod, stat, echo,
 *   printf, env, export, unset, which, whoami, uname, date, sleep, true, false,
 *   clear, history, ps, jobs, kill, git, help, dirname, basename, seq, tee)
 * - Bidirectional VFS mutation bridge (touch, mkdir, rm, mv, cp, echo >, sed -i)
 *
 * (C) 2026 InnovatorVed / CodeLab. MIT License.
 */

import { createLogger } from './logger';
import {
  BUN_PACKAGE_MANAGER_CONFIG,
  BUN_TEST_FILE_FILTER,
  dispatchPackageManagerCommand,
  NODE_TEST_FILE_FILTER,
  NPM_PACKAGE_MANAGER_CONFIG,
  PNPM_PACKAGE_MANAGER_CONFIG,
  runJsInShellContext,
  runJsTestSuite,
  type ShellCommandResult
} from './shell/js-runtime-dispatch';
import type * as ScmExports from './scm';

type ScmModule = typeof ScmExports;

const _shellRoot: any = globalThis;
const _shellLogger = createLogger();
const _shellTextEncoder = new TextEncoder();
const _shellTextDecoder = new TextDecoder('utf-8', { fatal: false });
function getNpmSpec() {
  return (_shellRoot && _shellRoot.CodeLabNpmSpec) || (globalThis as any).CodeLabNpmSpec || null;
}
const isValidNpmPackageName = (name: unknown) => getNpmSpec().isValidNpmPackageName(name);
const isValidResolvedNpmVersion = (v: unknown) => getNpmSpec().isValidResolvedNpmVersion(v);
const isValidNpmVersionRange = (r: unknown) => getNpmSpec().isValidNpmVersionRange(r);
const normalizeNpmVersionRange = (r: unknown, opts?: any) =>
  getNpmSpec().normalizeNpmVersionRange(r, opts);
const normalizeNpmSubpath = (s: unknown, opts?: any) => getNpmSpec().normalizeNpmSubpath(s, opts);
const buildCdnPackageUrl = (opts: any) => getNpmSpec().buildCdnPackageUrl(opts);

function getRuntimeModule() {
  if (_shellRoot.CodeLabRuntime) return _shellRoot.CodeLabRuntime;
  try {
    const runtimeSpec = './runtime.js';
    if (typeof require !== 'undefined') return require(runtimeSpec);
  } catch (err) {
    _shellLogger.debug('Optional ./runtime.js require skipped in shell.', err);
  }
  return null;
}

function getScmModule(): ScmModule | null {
  if (
    _shellRoot.CodeLabScm &&
    typeof (_shellRoot.CodeLabScm as Record<string, unknown>).createGitState === 'function'
  ) {
    return _shellRoot.CodeLabScm as ScmModule;
  }
  try {
    const scmSpec = './scm.js';
    if (typeof require !== 'undefined') return require(scmSpec) as ScmModule;
  } catch (err) {
    _shellLogger.debug('Optional ./scm.js require skipped in shell.', err);
  }
  return null;
}

function hasVirtualRuntime() {
  const rm = getRuntimeModule();
  return Boolean(rm && typeof rm.executeInVirtualRuntime === 'function');
}

function executeInVirtualRuntime(...args) {
  const rm = getRuntimeModule();
  if (rm && typeof rm.executeInVirtualRuntime === 'function') {
    return rm.executeInVirtualRuntime(...args);
  }
  throw new Error('Virtual runtime engine is not available');
}

async function executeJsInShellRuntime(runOpts, ctx) {
  const rm = getRuntimeModule();
  if (!rm || typeof rm.executeInVirtualRuntime !== 'function') {
    throw new Error('Virtual runtime engine is not available');
  }

  let sourceCode = typeof runOpts.replCode === 'string' ? runOpts.replCode : '';
  if (
    !sourceCode &&
    typeof runOpts.entry === 'string' &&
    ctx &&
    ctx.vfs &&
    typeof ctx.vfs.existsSync === 'function'
  ) {
    try {
      const absEntry =
        typeof ctx.resolvePath === 'function' ? ctx.resolvePath(runOpts.entry) : runOpts.entry;
      const candidate = ctx.vfs.existsSync(absEntry)
        ? absEntry
        : ctx.vfs.existsSync(runOpts.entry)
          ? runOpts.entry
          : '';
      if (candidate) {
        sourceCode = String(ctx.vfs.readFileSync(candidate, 'utf8') || '');
      }
    } catch (_err) {
      void _err;
    }
  }

  // Best-effort preload external npm packages if imported and not already in VFS node_modules
  let preloadedNpmModules = runOpts.npmModules;
  const BUILTIN_SPECS = new Set([
    'assert',
    'buffer',
    'child_process',
    'cluster',
    'console',
    'constants',
    'crypto',
    'dgram',
    'diagnostics_channel',
    'dns',
    'domain',
    'events',
    'fs',
    'http',
    'http2',
    'https',
    'inspector',
    'module',
    'net',
    'os',
    'path',
    'perf_hooks',
    'process',
    'punycode',
    'querystring',
    'readline',
    'repl',
    'sqlite',
    'stream',
    'string_decoder',
    'sys',
    'test',
    'timers',
    'tls',
    'tty',
    'url',
    'util',
    'v8',
    'vm',
    'wasi',
    'worker_threads',
    'zlib'
  ]);
  let hasExternalPkg = false;
  if (sourceCode && !(runOpts.isBackground || (ctx && ctx.isBackground))) {
    const specRe = /(?:from\s+|require\s*\(\s*)['"]([^./'"]+)['"]/g;
    let sm;
    while ((sm = specRe.exec(sourceCode)) !== null) {
      const spec = sm[1];
      if (spec.startsWith('node:') || spec.startsWith('bun:')) continue;
      const rootPkg = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0];
      if (!BUILTIN_SPECS.has(rootPkg)) {
        hasExternalPkg = true;
        break;
      }
    }
  }
  if (hasExternalPkg && typeof rm.preloadNpmPackages === 'function') {
    try {
      const loaded = await rm.preloadNpmPackages({ [runOpts.entry || 'eval.js']: sourceCode });
      if (loaded && typeof loaded === 'object') {
        preloadedNpmModules = Object.assign({}, loaded, preloadedNpmModules || {});
      }
    } catch (err) {
      _shellLogger.debug('preloadNpmPackages skipped in shell:', err);
    }
  }

  const onRequestStdin =
    (ctx && typeof ctx.onRequestStdin === 'function' ? ctx.onRequestStdin : null) ||
    (ctx && ctx.shell && ctx.shell.options && typeof ctx.shell.options.onRequestStdin === 'function'
      ? ctx.shell.options.onRequestStdin
      : undefined);

  const portTable = ctx && ctx.shell ? ctx.shell.portTable : null;
  const resolvedInstanceId =
    runOpts.instanceId ||
    (ctx && ctx.shell && ctx.shell.options && ctx.shell.options.instanceId
      ? ctx.shell.options.instanceId
      : undefined);

  const mergedOpts: any = {
    ...runOpts,
    ...(resolvedInstanceId ? { instanceId: resolvedInstanceId } : {}),
    ...(portTable && !runOpts.activePortTable && !runOpts.portTable
      ? { activePortTable: portTable }
      : {}),
    concurrent: true,
    includeFsSnapshot: false,
    npmModules: preloadedNpmModules,
    onRequestStdin
  };

  if (typeof rm.executeInWorker === 'function') {
    const isHeadlessNode =
      typeof Worker === 'undefined' &&
      typeof process !== 'undefined' &&
      Boolean(process.versions && process.versions.node);
    return rm.executeInWorker(
      isHeadlessNode && mergedOpts.allowMainThreadFallback === undefined
        ? { ...mergedOpts, allowMainThreadFallback: true }
        : mergedOpts
    );
  }

  throw new Error('Isolated Web Worker runtime is not available');
}

function createVirtualPortTable(...args) {
  const rm = getRuntimeModule();
  if (rm && typeof rm.createVirtualPortTable === 'function') {
    return rm.createVirtualPortTable(...args);
  }
  return null;
}

function transpileTS(code, filename) {
  const rm = getRuntimeModule();
  if (rm && typeof rm.transpileTS === 'function') {
    return rm.transpileTS(code, filename);
  }
  return String(code)
    .replace(/^\s*import\s+type\s+[^\n;]+;?\s*$/gm, '')
    .replace(/^\s*export\s+(?:interface|type)\s+[A-Za-z0-9_$]+[\s\S]*?(?:^\}|\n)/gm, '')
    .replace(/^\s*(?:interface|type)\s+[A-Za-z0-9_$]+[^;{]*\{[^}]*\}/gm, '')
    .replace(/:\s*[A-Za-z0-9_$<>\[\]|&\s]+(?=[,=)\n;{])/g, '');
}

// =========================================================================
// 1. POSIX PATH UTILITIES (Thin adapter over @code-lab/core PosixPath)
// =========================================================================
const _corePathMod = _shellRoot.CodeLabPath || null;
const _corePosixPath = _corePathMod && _corePathMod.PosixPath;
const _coreGlobToRegExp = _corePathMod && _corePathMod.globToRegExp;
const _coreMatchGlobLinear = _corePathMod && _corePathMod.matchGlobLinear;

const PosixPath: any = {
  isAbsolute(p) {
    return typeof p === 'string' ? _corePosixPath.isAbsolute(p) : false;
  },
  normalize(p) {
    if (typeof p !== 'string' || !p) return '/';
    return _corePosixPath.normalize(p);
  },

  resolve(cwd, ...paths) {
    let resolved = cwd.startsWith('/') ? cwd : '/' + cwd;
    const homeDir = PosixPath._homeDir || '/home/codelab';
    for (const p of paths) {
      if (!p) continue;
      if (p.startsWith('/')) {
        resolved = p;
      } else if (p === '~' || p.startsWith('~/')) {
        resolved = homeDir + p.slice(1);
      } else {
        resolved = resolved.endsWith('/') ? resolved + p : resolved + '/' + p;
      }
    }
    return PosixPath.normalize(resolved);
  },

  dirname(p) {
    if (typeof p !== 'string' || !p) return '/';
    return _corePosixPath.dirname(p);
  },

  basename(p, ext?) {
    if (typeof p !== 'string' || !p) return '/';
    const base = _corePosixPath.basename(p);
    if (ext && base.endsWith(ext) && base !== ext) {
      return _corePosixPath.basename(p, ext);
    }
    return base;
  },

  extname(p) {
    if (typeof p !== 'string' || !p) return '';
    return _corePosixPath.extname(p);
  },

  join(...parts) {
    const filtered = parts.filter((s) => typeof s === 'string' && s.length > 0);
    if (filtered.length === 0) return '/';
    return _corePosixPath.join(...filtered);
  },

  relative(from, to) {
    return _corePosixPath.relative(from, to);
  }
};

// =========================================================================
// 2. GLOB, BRACE & ARITHMETIC EXPANSION UTILITIES (Zero-eval Pure JS)
// =========================================================================
function globToRegExp(glob, isPathOrOptions: any = true) {
  if (isPathOrOptions && typeof isPathOrOptions === 'object') {
    return _coreGlobToRegExp(glob, isPathOrOptions);
  }
  return _coreGlobToRegExp(glob, { isPath: isPathOrOptions, characterClasses: true });
}

const MAX_SHELL_REGEX_LENGTH = 1024;

interface SafeShellRegExpResult {
  ok: boolean;
  regex?: RegExp;
  error?: string;
}

interface RegexCharSet {
  wildcard: boolean;
  chars: Set<number>;
}

interface RegexBranchState {
  nullable: boolean;
  firstChars: RegexCharSet;
}

interface RegexGroupFrame {
  isLookaround: boolean;
  hasRepeatingQuantifier: boolean;
  branches: RegexBranchState[];
  currentBranch: RegexBranchState;
}

function createRegexCharSet(wildcard = false): RegexCharSet {
  return { wildcard, chars: new Set<number>() };
}

function createRegexBranch(): RegexBranchState {
  return { nullable: true, firstChars: createRegexCharSet(false) };
}

function createRegexGroupFrame(isLookaround = false): RegexGroupFrame {
  return {
    isLookaround,
    hasRepeatingQuantifier: false,
    branches: [],
    currentBranch: createRegexBranch()
  };
}

function addRegexChar(set: RegexCharSet, code: number, ignoreCase: boolean) {
  set.chars.add(code);
  if (ignoreCase) {
    if (code >= 65 && code <= 90) set.chars.add(code + 32);
    else if (code >= 97 && code <= 122) set.chars.add(code - 32);
  }
}

function addRegexRange(set: RegexCharSet, start: number, end: number, ignoreCase: boolean) {
  if (start <= end && end <= 127 && end - start <= 128) {
    for (let c = start; c <= end; c++) {
      addRegexChar(set, c, ignoreCase);
    }
  } else {
    set.wildcard = true;
  }
}

function addRegexEscapeChar(set: RegexCharSet, ch: string, ignoreCase: boolean) {
  if (ch === 'd') {
    addRegexRange(set, 48, 57, false);
  } else if (ch === 'w') {
    addRegexRange(set, 48, 57, false);
    addRegexRange(set, 65, 90, false);
    set.chars.add(95);
    addRegexRange(set, 97, 122, false);
  } else if (ch === 's') {
    set.chars.add(32);
    set.chars.add(9);
    set.chars.add(10);
    set.chars.add(13);
    set.chars.add(12);
    set.chars.add(11);
  } else if (ch === 'D' || ch === 'W' || ch === 'S') {
    set.wildcard = true;
  } else if (ch === 't') {
    set.chars.add(9);
  } else if (ch === 'n') {
    set.chars.add(10);
  } else if (ch === 'r') {
    set.chars.add(13);
  } else if (ch === 'f') {
    set.chars.add(12);
  } else if (ch === 'v') {
    set.chars.add(11);
  } else if (ch === '0') {
    set.chars.add(0);
  } else {
    addRegexChar(set, ch.charCodeAt(0), ignoreCase);
  }
}

function mergeRegexCharSets(target: RegexCharSet, source: RegexCharSet) {
  if (source.wildcard) {
    target.wildcard = true;
    return;
  }
  for (const c of source.chars) {
    target.chars.add(c);
  }
}

function regexCharSetsOverlap(a: RegexCharSet, b: RegexCharSet): boolean {
  if (a.wildcard || b.wildcard) return true;
  for (const c of a.chars) {
    if (b.chars.has(c)) return true;
  }
  return false;
}

function readRegexQuantifier(
  pattern: string,
  pos: number
): { nextPos: number; repeating: boolean; optional: boolean } | null {
  if (pos >= pattern.length) return null;
  const ch = pattern[pos];
  let nextPos = pos;
  let repeating = false;
  let optional = false;

  if (ch === '*') {
    nextPos = pos + 1;
    repeating = true;
    optional = true;
  } else if (ch === '+') {
    nextPos = pos + 1;
    repeating = true;
    optional = false;
  } else if (ch === '?') {
    nextPos = pos + 1;
    repeating = false;
    optional = true;
  } else if (ch === '{') {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(pos));
    if (!m) return null;
    const min = parseInt(m[1], 10);
    const hasComma = Boolean(m[2]);
    const max = hasComma ? (m[3] === '' ? Infinity : parseInt(m[3], 10)) : min;
    nextPos = pos + m[0].length;
    repeating = max > 1;
    optional = min === 0;
  } else {
    return null;
  }

  if (nextPos < pattern.length && pattern[nextPos] === '?') {
    nextPos++;
  }
  return { nextPos, repeating, optional };
}

function applyRegexAtom(
  frame: RegexGroupFrame,
  atomFirstChars: RegexCharSet | null,
  isAssertion: boolean,
  quant: { repeating: boolean; optional: boolean } | null
) {
  if (quant && quant.repeating) {
    frame.hasRepeatingQuantifier = true;
  }
  if (isAssertion) return;
  if (frame.currentBranch.nullable) {
    if (atomFirstChars) {
      mergeRegexCharSets(frame.currentBranch.firstChars, atomFirstChars);
    } else {
      frame.currentBranch.firstChars.wildcard = true;
    }
  }
  if (!quant || !quant.optional) {
    frame.currentBranch.nullable = false;
  }
}

function validateSafeShellRegExpPattern(pattern: string, flags = ''): string | null {
  if (pattern.length > MAX_SHELL_REGEX_LENGTH) {
    return `pattern exceeds maximum length of ${MAX_SHELL_REGEX_LENGTH} characters`;
  }

  const ignoreCase = flags.includes('i');
  const len = pattern.length;
  const stack: RegexGroupFrame[] = [createRegexGroupFrame(false)];
  let i = 0;

  while (i < len) {
    const ch = pattern[i];
    const top = stack[stack.length - 1];

    if (ch === '\\') {
      if (i + 1 >= len) break;
      const next = pattern[i + 1];
      if (next >= '1' && next <= '9') {
        return 'backreferences are not allowed in shell regex patterns';
      }
      if (next === 'k' && pattern[i + 2] === '<') {
        return 'backreferences are not allowed in shell regex patterns';
      }

      let atomEnd = i + 2;
      const cs = createRegexCharSet(false);
      let isAssertion = false;

      if (next === 'b' || next === 'B') {
        isAssertion = true;
      } else if (
        next === 'x' &&
        i + 4 <= len &&
        /^[0-9a-fA-F]{2}$/.test(pattern.slice(i + 2, i + 4))
      ) {
        addRegexChar(cs, parseInt(pattern.slice(i + 2, i + 4), 16), ignoreCase);
        atomEnd = i + 4;
      } else if (next === 'u') {
        if (pattern[i + 2] === '{') {
          const closeBrace = pattern.indexOf('}', i + 3);
          if (closeBrace !== -1) {
            cs.wildcard = true;
            atomEnd = closeBrace + 1;
          } else {
            addRegexChar(cs, next.charCodeAt(0), ignoreCase);
          }
        } else if (i + 6 <= len && /^[0-9a-fA-F]{4}$/.test(pattern.slice(i + 2, i + 6))) {
          addRegexChar(cs, parseInt(pattern.slice(i + 2, i + 6), 16), ignoreCase);
          atomEnd = i + 6;
        } else {
          addRegexChar(cs, next.charCodeAt(0), ignoreCase);
        }
      } else if ((next === 'p' || next === 'P') && pattern[i + 2] === '{') {
        const closeBrace = pattern.indexOf('}', i + 3);
        if (closeBrace !== -1) {
          cs.wildcard = true;
          atomEnd = closeBrace + 1;
        } else {
          addRegexChar(cs, next.charCodeAt(0), ignoreCase);
        }
      } else if (next === 'c' && i + 2 < len) {
        cs.wildcard = true;
        atomEnd = i + 3;
      } else {
        addRegexEscapeChar(cs, next, ignoreCase);
      }

      const quant = isAssertion ? null : readRegexQuantifier(pattern, atomEnd);
      applyRegexAtom(top, cs, isAssertion, quant);
      i = quant ? quant.nextPos : atomEnd;
      continue;
    }

    if (ch === '[') {
      let j = i + 1;
      const negated = j < len && pattern[j] === '^';
      if (negated) j++;
      const cs = createRegexCharSet(negated);
      let prevCharCode: number | null = null;

      while (j < len && pattern[j] !== ']') {
        if (pattern[j] === '\\' && j + 1 < len) {
          const esc = pattern[j + 1];
          if (!negated) addRegexEscapeChar(cs, esc, ignoreCase);
          prevCharCode = null;
          j += 2;
        } else if (
          pattern[j] === '-' &&
          prevCharCode !== null &&
          j + 1 < len &&
          pattern[j + 1] !== ']'
        ) {
          let endCode: number;
          if (pattern[j + 1] === '\\' && j + 2 < len) {
            endCode = pattern.charCodeAt(j + 2);
            j += 3;
          } else {
            endCode = pattern.charCodeAt(j + 1);
            j += 2;
          }
          if (!negated) addRegexRange(cs, prevCharCode, endCode, ignoreCase);
          prevCharCode = null;
        } else {
          const code = pattern.charCodeAt(j);
          if (!negated) addRegexChar(cs, code, ignoreCase);
          prevCharCode = code;
          j++;
        }
      }
      if (j < len && pattern[j] === ']') j++;

      const quant = readRegexQuantifier(pattern, j);
      applyRegexAtom(top, cs, false, quant);
      i = quant ? quant.nextPos : j;
      continue;
    }

    if (ch === '(') {
      let j = i + 1;
      let isLookaround = false;
      if (j < len && pattern[j] === '?') {
        j++;
        if (pattern[j] === ':') {
          j++;
        } else if (pattern[j] === '=' || pattern[j] === '!') {
          isLookaround = true;
          j++;
        } else if (pattern[j] === '<') {
          if (pattern[j + 1] === '=' || pattern[j + 1] === '!') {
            isLookaround = true;
            j += 2;
          } else {
            const closeAngle = pattern.indexOf('>', j + 1);
            if (closeAngle !== -1) j = closeAngle + 1;
          }
        } else {
          const colon = pattern.indexOf(':', j);
          if (colon !== -1 && /^[ims-]+$/.test(pattern.slice(j, colon))) {
            j = colon + 1;
          }
        }
      }
      stack.push(createRegexGroupFrame(isLookaround));
      i = j;
      continue;
    }

    if (ch === '|') {
      top.branches.push(top.currentBranch);
      top.currentBranch = createRegexBranch();
      i++;
      continue;
    }

    if (ch === ')') {
      if (stack.length === 1) {
        i++;
        continue;
      }
      const closed = stack.pop() as RegexGroupFrame;
      closed.branches.push(closed.currentBranch);
      const quant = readRegexQuantifier(pattern, i + 1);
      i = quant ? quant.nextPos : i + 1;

      if (quant && quant.repeating) {
        if (closed.hasRepeatingQuantifier) {
          return 'nested quantifiers are not allowed in shell regex patterns';
        }
        if (closed.branches.some((b) => b.nullable)) {
          return 'quantified nullable group is not allowed in shell regex patterns';
        }
        if (closed.branches.length > 1) {
          for (let a = 0; a < closed.branches.length; a++) {
            for (let b = a + 1; b < closed.branches.length; b++) {
              if (
                regexCharSetsOverlap(closed.branches[a].firstChars, closed.branches[b].firstChars)
              ) {
                return 'quantified overlapping alternation is not allowed in shell regex patterns';
              }
            }
          }
        }
      }

      const parent = stack[stack.length - 1];
      if (closed.hasRepeatingQuantifier || (quant && quant.repeating)) {
        parent.hasRepeatingQuantifier = true;
      }
      if (!closed.isLookaround) {
        const groupFirstChars = createRegexCharSet(false);
        for (const branch of closed.branches) {
          mergeRegexCharSets(groupFirstChars, branch.firstChars);
        }
        const groupNullable =
          closed.branches.some((b) => b.nullable) || Boolean(quant && quant.optional);
        if (parent.currentBranch.nullable) {
          mergeRegexCharSets(parent.currentBranch.firstChars, groupFirstChars);
        }
        if (!groupNullable) {
          parent.currentBranch.nullable = false;
        }
      }
      continue;
    }

    if (ch === '^' || ch === '$') {
      i++;
      continue;
    }

    const cs = createRegexCharSet(ch === '.');
    if (ch !== '.') {
      addRegexChar(cs, ch.charCodeAt(0), ignoreCase);
    }
    const quant = readRegexQuantifier(pattern, i + 1);
    applyRegexAtom(top, cs, false, quant);
    i = quant ? quant.nextPos : i + 1;
  }

  return null;
}

function compileSafeShellRegExp(pattern: string, flags = ''): SafeShellRegExpResult {
  const src = String(pattern);
  const validationError = validateSafeShellRegExpPattern(src, flags);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  try {
    return { ok: true, regex: new RegExp(src, flags) };
  } catch (err: any) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function matchGlobLinear(target, pattern, options?) {
  return _coreMatchGlobLinear(target, pattern, options);
}

/**
 * Pure-JS CSP-safe arithmetic evaluator for $(( ... ))
 */
function evaluateArithmetic(exprStr, env: any = {}, shellEnv = null) {
  const src = String(exprStr || '').trim();
  if (!src) return 0;

  // Tokenize arithmetic expression
  const tokens = [];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Multi-char operators
    const three = src.slice(i, i + 3);
    if (three === '<<=' || three === '>>=') {
      tokens.push({ type: 'OP', value: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (
      [
        '**',
        '++',
        '--',
        '<<',
        '>>',
        '<=',
        '>=',
        '==',
        '!=',
        '&&',
        '||',
        '+=',
        '-=',
        '*=',
        '/=',
        '%=',
        '&=',
        '^=',
        '|='
      ].includes(two)
    ) {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>&|^!~?:=,()'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    // Variable with leading $: ${VAR} or $VAR
    if (ch === '$') {
      i++;
      let vName = '';
      if (src[i] === '{') {
        i++;
        while (i < len && src[i] !== '}') vName += src[i++];
        if (src[i] === '}') i++;
      } else {
        while (i < len && /[a-zA-Z0-9_?#]/.test(src[i])) vName += src[i++];
      }
      const rawVal =
        env[vName] !== undefined
          ? env[vName]
          : shellEnv && shellEnv[vName] !== undefined
            ? shellEnv[vName]
            : '0';
      const parsed = Number(rawVal);
      tokens.push({
        type: 'NUM',
        value: Number.isFinite(parsed) ? Math.trunc(parsed) : 0,
        name: vName
      });
      continue;
    }

    // Number literal (hex, octal, binary, decimal)
    if (/[0-9]/.test(ch)) {
      let numStr = '';
      while (i < len && /[0-9a-fA-FxXbBoO_]/.test(src[i])) {
        if (src[i] !== '_') numStr += src[i];
        i++;
      }
      let val = 0;
      if (/^0[xX]/.test(numStr)) val = parseInt(numStr.slice(2), 16) || 0;
      else if (/^0[bB]/.test(numStr)) val = parseInt(numStr.slice(2), 2) || 0;
      else if (/^0[oO]/.test(numStr)) val = parseInt(numStr.slice(2), 8) || 0;
      else if (numStr.length > 1 && numStr.startsWith('0') && /^[0-7]+$/.test(numStr))
        val = parseInt(numStr, 8) || 0;
      else val = parseInt(numStr, 10) || 0;
      tokens.push({ type: 'NUM', value: val });
      continue;
    }

    // Identifier (variable name)
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < len && /[a-zA-Z0-9_]/.test(src[i])) ident += src[i++];
      tokens.push({ type: 'IDENT', name: ident });
      continue;
    }

    i++;
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const next = () => tokens[pos++] || null;

  function getVar(name) {
    const v =
      env[name] !== undefined
        ? env[name]
        : shellEnv && shellEnv[name] !== undefined
          ? shellEnv[name]
          : 0;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }

  function setVar(name, val) {
    const iv = Math.trunc(Number(val) || 0);
    env[name] = String(iv);
    if (shellEnv) shellEnv[name] = String(iv);
    return iv;
  }

  function parseComma() {
    let v = parseAssign();
    while (peek() && peek().type === 'OP' && peek().value === ',') {
      next();
      v = parseAssign();
    }
    return v;
  }

  function parseAssign() {
    if (peek() && (peek().type === 'IDENT' || (peek().type === 'NUM' && peek().name))) {
      const nextTok = tokens[pos + 1];
      if (
        nextTok &&
        nextTok.type === 'OP' &&
        ['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|='].includes(nextTok.value)
      ) {
        const ident = next().name;
        const op = next().value;
        const rhs = parseAssign();
        const cur = getVar(ident);
        if (op === '=') return setVar(ident, rhs);
        if (op === '+=') return setVar(ident, cur + rhs);
        if (op === '-=') return setVar(ident, cur - rhs);
        if (op === '*=') return setVar(ident, cur * rhs);
        if (op === '/=') return setVar(ident, rhs === 0 ? 0 : Math.trunc(cur / rhs));
        if (op === '%=') return setVar(ident, rhs === 0 ? 0 : cur % rhs);
        if (op === '<<=') return setVar(ident, cur << rhs);
        if (op === '>>=') return setVar(ident, cur >> rhs);
        if (op === '&=') return setVar(ident, cur & rhs);
        if (op === '^=') return setVar(ident, cur ^ rhs);
        if (op === '|=') return setVar(ident, cur | rhs);
      }
    }
    return parseTernary();
  }

  function parseTernary() {
    const cond = parseLogicalOr();
    if (peek() && peek().type === 'OP' && peek().value === '?') {
      next();
      const yes = parseAssign();
      if (peek() && peek().type === 'OP' && peek().value === ':') next();
      const no = parseAssign();
      return cond !== 0 ? yes : no;
    }
    return cond;
  }

  function parseLogicalOr() {
    let left = parseLogicalAnd();
    while (peek() && peek().type === 'OP' && peek().value === '||') {
      next();
      const right = parseLogicalAnd();
      left = left !== 0 || right !== 0 ? 1 : 0;
    }
    return left;
  }

  function parseLogicalAnd() {
    let left = parseBitOr();
    while (peek() && peek().type === 'OP' && peek().value === '&&') {
      next();
      const right = parseBitOr();
      left = left !== 0 && right !== 0 ? 1 : 0;
    }
    return left;
  }

  function parseBitOr() {
    let left = parseBitXor();
    while (peek() && peek().type === 'OP' && peek().value === '|') {
      next();
      left = left | parseBitXor();
    }
    return left;
  }

  function parseBitXor() {
    let left = parseBitAnd();
    while (peek() && peek().type === 'OP' && peek().value === '^') {
      next();
      left = left ^ parseBitAnd();
    }
    return left;
  }

  function parseBitAnd() {
    let left = parseEquality();
    while (peek() && peek().type === 'OP' && peek().value === '&') {
      next();
      left = left & parseEquality();
    }
    return left;
  }

  function parseEquality() {
    let left = parseRelational();
    while (peek() && peek().type === 'OP' && (peek().value === '==' || peek().value === '!=')) {
      const op = next().value;
      const right = parseRelational();
      left = op === '==' ? (left === right ? 1 : 0) : left !== right ? 1 : 0;
    }
    return left;
  }

  function parseRelational() {
    let left = parseShift();
    while (peek() && peek().type === 'OP' && ['<', '<=', '>', '>='].includes(peek().value)) {
      const op = next().value;
      const right = parseShift();
      if (op === '<') left = left < right ? 1 : 0;
      else if (op === '<=') left = left <= right ? 1 : 0;
      else if (op === '>') left = left > right ? 1 : 0;
      else if (op === '>=') left = left >= right ? 1 : 0;
    }
    return left;
  }

  function parseShift() {
    let left = parseAdd();
    while (peek() && peek().type === 'OP' && (peek().value === '<<' || peek().value === '>>')) {
      const op = next().value;
      const right = parseAdd();
      left = op === '<<' ? left << right : left >> right;
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek() && peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMul() {
    let left = parsePow();
    while (peek() && peek().type === 'OP' && ['*', '/', '%'].includes(peek().value)) {
      const op = next().value;
      const right = parsePow();
      if (op === '*') left = left * right;
      else if (op === '/') left = right === 0 ? 0 : Math.trunc(left / right);
      else if (op === '%') left = right === 0 ? 0 : left % right;
    }
    return left;
  }

  function parsePow() {
    const base = parseUnary();
    if (peek() && peek().type === 'OP' && peek().value === '**') {
      next();
      const exp = parsePow();
      return Math.trunc(Math.pow(base, exp));
    }
    return base;
  }

  function parseUnary() {
    const t = peek();
    if (t && t.type === 'OP') {
      if (t.value === '+') {
        next();
        return +parseUnary();
      }
      if (t.value === '-') {
        next();
        return -parseUnary();
      }
      if (t.value === '!') {
        next();
        return parseUnary() === 0 ? 1 : 0;
      }
      if (t.value === '~') {
        next();
        return ~parseUnary();
      }
      if (t.value === '++' || t.value === '--') {
        const op = next().value;
        const target = peek();
        if (target && (target.type === 'IDENT' || target.name)) {
          next();
          const cur = getVar(target.name);
          return setVar(target.name, op === '++' ? cur + 1 : cur - 1);
        }
        return parseUnary();
      }
    }
    return parsePostfix();
  }

  function parsePostfix() {
    const t = peek();
    if (!t) return 0;
    if (t.type === 'OP' && t.value === '(') {
      next();
      const val = parseComma();
      if (peek() && peek().type === 'OP' && peek().value === ')') next();
      return val;
    }
    if (t.type === 'IDENT') {
      next();
      const cur = getVar(t.name);
      if (peek() && peek().type === 'OP' && (peek().value === '++' || peek().value === '--')) {
        const op = next().value;
        setVar(t.name, op === '++' ? cur + 1 : cur - 1);
      }
      return cur;
    }
    if (t.type === 'NUM') {
      next();
      if (
        t.name &&
        peek() &&
        peek().type === 'OP' &&
        (peek().value === '++' || peek().value === '--')
      ) {
        const op = next().value;
        setVar(t.name, op === '++' ? t.value + 1 : t.value - 1);
      }
      return t.value;
    }
    next();
    return 0;
  }

  return Math.trunc(parseComma() || 0);
}

function expandGlob(pattern, cwd, vfs) {
  if (!vfs) return [pattern];
  // Check if pattern contains wildcard characters outside quotes
  if (!/[*?\[]/.test(pattern)) {
    return [pattern];
  }
  if (typeof vfs.readdirSync !== 'function') {
    return [pattern];
  }

  const isAbs = pattern.startsWith('/');
  const hasDotSlash = !isAbs && pattern.startsWith('./');
  const targetGlob = isAbs ? pattern : hasDotSlash ? pattern.slice(2) : pattern;

  // Preserve MAX_GLOB_PATTERN_LENGTH and MAX_REGEX_WILDCARDS guards on the full pattern
  const fullRegex = globToRegExp(targetGlob, true);
  if (fullRegex.source === '(?!)') {
    return [pattern];
  }

  // Trailing slash, empty segments ('//'), or '.'/'..' segments can never match VFS entry paths
  const body = isAbs ? targetGlob.slice(1) : targetGlob;
  const rawSegments = body.split('/');
  if (rawSegments.length === 0 || rawSegments.some((s) => s === '' || s === '.' || s === '..')) {
    return [pattern];
  }

  // Normalize redundant consecutive stars (*** -> **) and consecutive ** segments
  const segments = [];
  for (const rawSeg of rawSegments) {
    const normSeg = rawSeg.replace(/\*{3,}/g, '**');
    if (normSeg === '**' && segments[segments.length - 1] === '**') {
      continue;
    }
    segments.push(normSeg);
  }

  // Separate leading literal directory segments from the first wildcard segment
  let firstWildcardIdx = 0;
  while (firstWildcardIdx < segments.length && !/[*?\[]/.test(segments[firstWildcardIdx])) {
    firstWildcardIdx++;
  }

  const rawRoot = isAbs ? '/' : cwd || '/';
  const baseRoot = rawRoot.length > 1 && rawRoot.endsWith('/') ? rawRoot.slice(0, -1) : rawRoot;
  const literalPrefix = segments.slice(0, firstWildcardIdx);
  const prefixStr = literalPrefix.join('/');
  const startDir =
    literalPrefix.length > 0
      ? baseRoot === '/'
        ? '/' + prefixStr
        : baseRoot + '/' + prefixStr
      : baseRoot;
  const startRel = prefixStr;

  const dirCache = new Map();
  const statCache = new Map();

  function readDirCached(dirPath) {
    if (dirCache.has(dirPath)) return dirCache.get(dirPath);
    let entries = null;
    try {
      const result = vfs.readdirSync(dirPath);
      entries = Array.isArray(result) ? result : null;
    } catch (err) {
      _shellLogger.debug('Glob readdirSync failed.', dirPath, err);
      entries = null;
    }
    dirCache.set(dirPath, entries);
    return entries;
  }

  function isDirCached(fullPath) {
    const cached = statCache.get(fullPath);
    if (cached !== undefined) return cached;
    let isDir = false;
    try {
      if (typeof vfs.statSync === 'function') {
        const st = vfs.statSync(fullPath);
        isDir = Boolean(st && typeof st.isDirectory === 'function' && st.isDirectory());
      }
    } catch (err) {
      _shellLogger.debug('Glob statSync failed.', fullPath, err);
    }
    statCache.set(fullPath, isDir);
    return isDir;
  }

  const remainingSegments = segments.slice(firstWildcardIdx);
  const hasEmbeddedGlobstar = remainingSegments.some((s) => s !== '**' && s.includes('**'));

  const seenMatches = new Set();
  const matches = [];

  function recordMatch(fullPath, relPath) {
    const formatted = isAbs ? fullPath : hasDotSlash ? './' + relPath : relPath;
    if (!seenMatches.has(formatted)) {
      seenMatches.add(formatted);
      matches.push(formatted);
    }
  }

  if (hasEmbeddedGlobstar) {
    // Rare case: '**' embedded inside a segment (e.g. 'src/**.ts').
    // Still prune to the resolved literal prefix directory before recursive matching.
    const patParts = targetGlob.split('/').filter(Boolean);
    const walkEmbedded = (currentDir, relPrefix) => {
      const entries = readDirCached(currentDir);
      if (!entries) return;
      for (const entry of entries) {
        const full = currentDir === '/' ? '/' + entry : currentDir + '/' + entry;
        const rel = relPrefix ? relPrefix + '/' + entry : entry;
        const candidate = isAbs ? full : rel;
        if (fullRegex.test(candidate)) {
          const candParts = candidate.split('/').filter(Boolean);
          let dotMismatch = false;
          for (let idx = 0; idx < candParts.length; idx++) {
            const cp = candParts[idx];
            const pp = patParts[idx] !== undefined ? patParts[idx] : patParts[patParts.length - 1];
            if (cp && cp.startsWith('.') && pp && !pp.startsWith('.')) {
              dotMismatch = true;
              break;
            }
          }
          if (!dotMismatch) {
            recordMatch(full, rel);
          }
        }
        if (isDirCached(full)) {
          walkEmbedded(full, rel);
        }
      }
    };
    walkEmbedded(startDir, startRel);
  } else {
    const compiledSegments = remainingSegments.map((seg) => {
      if (seg === '**') {
        return { type: 'globstar' };
      }
      if (!/[*?\[]/.test(seg)) {
        return { type: 'literal', value: seg };
      }
      return {
        type: 'pattern',
        regex: globToRegExp(seg, true),
        allowDot: seg.startsWith('.')
      };
    });

    const visited = new Set();

    const walk = (currentDir, currentRel, segIdx) => {
      const visitKey = `${segIdx}\0${currentDir}`;
      if (visited.has(visitKey)) return;
      visited.add(visitKey);

      const seg = compiledSegments[segIdx];
      const isLast = segIdx === compiledSegments.length - 1;

      if (seg.type === 'literal') {
        const nextFull = currentDir === '/' ? '/' + seg.value : currentDir + '/' + seg.value;
        const nextRel = currentRel ? currentRel + '/' + seg.value : seg.value;
        if (isLast) {
          const entries = readDirCached(currentDir);
          if (entries && entries.includes(seg.value)) {
            recordMatch(nextFull, nextRel);
          }
        } else {
          // Jump directly to literal child; subsequent readdirSync handles ENOENT/ENOTDIR
          walk(nextFull, nextRel, segIdx + 1);
        }
        return;
      }

      if (seg.type === 'globstar') {
        if (isLast) {
          // Trailing '**': match all non-dotfile entries at this level and recursively below
          const entries = readDirCached(currentDir);
          if (!entries) return;
          for (const entry of entries) {
            if (entry.startsWith('.')) continue;
            const nextFull = currentDir === '/' ? '/' + entry : currentDir + '/' + entry;
            const nextRel = currentRel ? currentRel + '/' + entry : entry;
            recordMatch(nextFull, nextRel);
            if (isDirCached(nextFull)) {
              walk(nextFull, nextRel, segIdx);
            }
          }
          return;
        }

        // Non-trailing '**': match zero directory levels first
        walk(currentDir, currentRel, segIdx + 1);

        // Then match one or more non-dotfile directory levels
        const entries = readDirCached(currentDir);
        if (!entries) return;
        for (const entry of entries) {
          if (entry.startsWith('.')) continue;
          const nextFull = currentDir === '/' ? '/' + entry : currentDir + '/' + entry;
          const nextRel = currentRel ? currentRel + '/' + entry : entry;
          if (isDirCached(nextFull)) {
            walk(nextFull, nextRel, segIdx);
          }
        }
        return;
      }

      // Pattern segment (wildcards *, ?, [...])
      const entries = readDirCached(currentDir);
      if (!entries) return;
      for (const entry of entries) {
        if (entry.startsWith('.') && !seg.allowDot) continue;
        if (!seg.regex.test(entry)) continue;
        const nextFull = currentDir === '/' ? '/' + entry : currentDir + '/' + entry;
        const nextRel = currentRel ? currentRel + '/' + entry : entry;
        if (isLast) {
          // Leaf match: avoid statSync
          recordMatch(nextFull, nextRel);
        } else if (isDirCached(nextFull)) {
          walk(nextFull, nextRel, segIdx + 1);
        }
      }
    };

    walk(startDir, startRel, 0);
  }

  matches.sort();
  return matches.length > 0 ? matches : [pattern];
}

// =========================================================================
// 3. POSIX SHELL LEXER & TOKENIZER
// =========================================================================
function scanShellExpansion(commandLine, startIndex) {
  const len = commandLine.length;
  let i = startIndex;
  const c = commandLine[i];

  // Arithmetic expansion: $((...))
  if (c === '$' && commandLine[i + 1] === '(' && commandLine[i + 2] === '(') {
    i += 3;
    let depth = 2;
    let expr = '';
    while (i < len && depth > 0) {
      if (commandLine[i] === '(') {
        depth++;
        expr += '(';
        i++;
      } else if (commandLine[i] === ')') {
        if (depth === 2 && commandLine[i + 1] === ')') {
          depth = 0;
          i += 2;
          break;
        }
        depth--;
        if (depth > 0) expr += ')';
        i++;
      } else {
        expr += commandLine[i++];
      }
    }
    return { segment: { type: 'arith', expr }, raw: `$((${expr}))`, nextIndex: i };
  }

  // Command substitution: $(...)
  if (c === '$' && commandLine[i + 1] === '(') {
    i += 2;
    let depth = 1;
    let subCmd = '';
    while (i < len && depth > 0) {
      if (commandLine[i] === '(') depth++;
      else if (commandLine[i] === ')') depth--;
      if (depth > 0) subCmd += commandLine[i];
      i++;
    }
    return { segment: { type: 'subshell', command: subCmd }, raw: `$(${subCmd})`, nextIndex: i };
  }

  // Backtick command substitution: `...`
  if (c === '`') {
    i++;
    let subCmd = '';
    while (i < len && commandLine[i] !== '`') {
      subCmd += commandLine[i++];
    }
    if (i < len && commandLine[i] === '`') i++;
    return { segment: { type: 'subshell', command: subCmd }, raw: `\`${subCmd}\``, nextIndex: i };
  }

  // Variable: ${VAR} or $VAR (or bare $)
  if (c === '$') {
    i++;
    if (commandLine[i] === '{') {
      i++;
      let varName = '';
      let bDepth = 1;
      while (i < len && bDepth > 0) {
        if (commandLine[i] === '{') bDepth++;
        else if (commandLine[i] === '}') bDepth--;
        if (bDepth > 0) varName += commandLine[i];
        i++;
      }
      return { segment: { type: 'variable', name: varName }, raw: `\${${varName}}`, nextIndex: i };
    }
    if (/[0-9?!$#@*]/.test(commandLine[i])) {
      const varName = commandLine[i++];
      return { segment: { type: 'variable', name: varName }, raw: `$${varName}`, nextIndex: i };
    }
    if (/[a-zA-Z_]/.test(commandLine[i])) {
      let varName = '';
      while (i < len && /[a-zA-Z0-9_]/.test(commandLine[i])) {
        varName += commandLine[i++];
      }
      return { segment: { type: 'variable', name: varName }, raw: `$${varName}`, nextIndex: i };
    }
    return { segment: { type: 'literal', value: '$' }, raw: '$', nextIndex: i };
  }

  return null;
}

/**
 * Tokenizes a POSIX shell command string into structured tokens:
 * Words with segment types (literal, single_quoted, double_quoted, variable, subshell, arith)
 * Operators: &&, ||, |, ;, ;;, &, >, >>, <, <<, <<-, <<<, 2>, 2>>, 2>&1, 1>&2, &>, (, )
 */
function tokenizeShell(commandLine) {
  if (typeof commandLine !== 'string') return [];
  const tokens = [];
  const len = commandLine.length;
  let i = 0;
  let pendingHeredocEnd = -1;

  while (i < len) {
    const ch = commandLine[i];

    // Newline: treated as command separator (equivalent to semicolon), jumping over consumed heredocs
    if (ch === '\n') {
      if (pendingHeredocEnd > i) {
        i = pendingHeredocEnd;
        pendingHeredocEnd = -1;
      } else {
        i++;
      }
      if (tokens.length > 0) {
        const lastType = tokens[tokens.length - 1].type;
        if (
          lastType !== 'SEMICOLON' &&
          lastType !== 'DSEMI' &&
          lastType !== 'AND' &&
          lastType !== 'OR' &&
          lastType !== 'PIPE' &&
          lastType !== 'LPAREN'
        ) {
          tokens.push({ type: 'SEMICOLON', raw: ';' });
        }
      }
      continue;
    }

    // Whitespace (excluding newline)
    if (/[ \t\r\f\v]/.test(ch)) {
      i++;
      continue;
    }

    // Comments: # until end of line
    if (ch === '#') {
      while (i < len && commandLine[i] !== '\n') i++;
      continue;
    }

    // Double semicolon ';;' (for case clauses)
    if (ch === ';' && commandLine[i + 1] === ';') {
      tokens.push({ type: 'DSEMI', raw: ';;' });
      i += 2;
      continue;
    }

    // Semicolon ';'
    if (ch === ';') {
      tokens.push({ type: 'SEMICOLON', raw: ';' });
      i++;
      continue;
    }

    // Subshell / grouping / function parens '(' and ')'
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', raw: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', raw: ')' });
      i++;
      continue;
    }

    // Logical AND '&&'
    if (ch === '&' && commandLine[i + 1] === '&') {
      tokens.push({ type: 'AND', raw: '&&' });
      i += 2;
      continue;
    }

    // Logical OR '||'
    if (ch === '|' && commandLine[i + 1] === '|') {
      tokens.push({ type: 'OR', raw: '||' });
      i += 2;
      continue;
    }

    // Pipeline '|'
    if (ch === '|') {
      tokens.push({ type: 'PIPE', raw: '|' });
      i++;
      continue;
    }

    // Both stdout & stderr redirect '&>'
    if (ch === '&' && commandLine[i + 1] === '>') {
      tokens.push({ type: 'REDIRECT', op: '&>', sourceFd: 'all', raw: '&>' });
      i += 2;
      continue;
    }

    // Background job '&'
    if (ch === '&') {
      tokens.push({ type: 'BACKGROUND', raw: '&' });
      i++;
      continue;
    }

    // Redirection: 2>&1 or 1>&2 or 2>> or 2> or 1>> or 1> or 0<
    if (
      (ch === '1' || ch === '2' || ch === '0') &&
      (commandLine[i + 1] === '>' || commandLine[i + 1] === '<')
    ) {
      const fd = parseInt(ch, 10);
      const opChar = commandLine[i + 1];

      if (
        opChar === '>' &&
        commandLine[i + 2] === '&' &&
        (commandLine[i + 3] === '1' || commandLine[i + 3] === '2')
      ) {
        const targetFd = parseInt(commandLine[i + 3], 10);
        tokens.push({ type: 'REDIRECT_FD', sourceFd: fd, targetFd, raw: `${fd}>&${targetFd}` });
        i += 4;
        continue;
      }

      if (opChar === '>' && commandLine[i + 2] === '>') {
        tokens.push({ type: 'REDIRECT', op: '>>', sourceFd: fd, raw: `${fd}>>` });
        i += 3;
        continue;
      }

      tokens.push({ type: 'REDIRECT', op: opChar, sourceFd: fd, raw: `${fd}${opChar}` });
      i += 2;
      continue;
    }

    // Redirection: >> or >&1 or >&2 or >
    if (ch === '>') {
      if (
        commandLine[i + 1] === '&' &&
        (commandLine[i + 2] === '1' || commandLine[i + 2] === '2')
      ) {
        const targetFd = parseInt(commandLine[i + 2], 10);
        tokens.push({ type: 'REDIRECT_FD', sourceFd: 1, targetFd, raw: `>&${targetFd}` });
        i += 3;
        continue;
      }
      if (commandLine[i + 1] === '>') {
        tokens.push({ type: 'REDIRECT', op: '>>', sourceFd: 1, raw: '>>' });
        i += 2;
        continue;
      }
      tokens.push({ type: 'REDIRECT', op: '>', sourceFd: 1, raw: '>' });
      i++;
      continue;
    }

    // Input redirection: <<< (here-string), <<- / << (here-document), or <
    if (ch === '<') {
      if (commandLine[i + 1] === '<' && commandLine[i + 2] === '<') {
        tokens.push({ type: 'REDIRECT', op: '<<<', sourceFd: 0, raw: '<<<' });
        i += 3;
        continue;
      }
      if (commandLine[i + 1] === '<') {
        const stripTabs = commandLine[i + 2] === '-';
        i += stripTabs ? 3 : 2;
        while (i < len && (commandLine[i] === ' ' || commandLine[i] === '\t')) i++;

        let delim = '';
        let quoted = false;
        while (i < len && !/[\s;|&<>()]/.test(commandLine[i])) {
          if (commandLine[i] === "'" || commandLine[i] === '"') {
            const q = commandLine[i++];
            quoted = true;
            while (i < len && commandLine[i] !== q) delim += commandLine[i++];
            if (i < len && commandLine[i] === q) i++;
          } else if (commandLine[i] === '\\' && i + 1 < len) {
            quoted = true;
            i++;
            delim += commandLine[i++];
          } else {
            delim += commandLine[i++];
          }
        }

        const searchStart =
          pendingHeredocEnd > i ? pendingHeredocEnd : commandLine.indexOf('\n', i);
        let body = '';
        if (searchStart !== -1 && searchStart < len) {
          let lineStart = searchStart + 1;
          while (lineStart <= len) {
            let lineEnd = commandLine.indexOf('\n', lineStart);
            if (lineEnd === -1) lineEnd = len;
            const rawLine = commandLine.slice(lineStart, lineEnd).replace(/\r$/, '');
            const checkLine = stripTabs ? rawLine.replace(/^\t+/, '') : rawLine;
            if (checkLine === delim) {
              pendingHeredocEnd = lineEnd < len ? lineEnd + 1 : len;
              break;
            }
            body += (stripTabs ? rawLine.replace(/^\t+/, '') : rawLine) + '\n';
            if (lineEnd === len) {
              pendingHeredocEnd = len;
              break;
            }
            lineStart = lineEnd + 1;
          }
        }

        tokens.push({
          type: 'REDIRECT',
          op: '<<',
          sourceFd: 0,
          stripTabs,
          quoted,
          body,
          delim,
          raw: stripTabs ? '<<-' : '<<'
        });
        continue;
      }
      tokens.push({ type: 'REDIRECT', op: '<', sourceFd: 0, raw: '<' });
      i++;
      continue;
    }

    // Otherwise, parse a WORD token (may contain quotes, variables, escapes, subshells, arith)
    const segments = [];
    let rawWord = '';
    let hasWildcard = false;

    while (i < len) {
      const c = commandLine[i];
      if (
        /\s/.test(c) ||
        c === '|' ||
        c === '&' ||
        c === ';' ||
        c === '<' ||
        c === '>' ||
        c === '(' ||
        c === ')'
      ) {
        break;
      }

      // Single quotes '...'
      if (c === "'") {
        i++;
        let literal = '';
        while (i < len && commandLine[i] !== "'") {
          literal += commandLine[i];
          i++;
        }
        if (i < len && commandLine[i] === "'") i++; // skip closing quote
        segments.push({ type: 'single_quoted', value: literal });
        rawWord += `'${literal}'`;
        continue;
      }

      // Double quotes "..."
      if (c === '"') {
        const dqStart = i;
        i++;
        const dqParts = [];
        let currentLit = '';
        while (i < len && commandLine[i] !== '"') {
          const dc = commandLine[i];
          if (dc === '\\' && i + 1 < len) {
            const nextC = commandLine[i + 1];
            if (nextC === '"' || nextC === '\\' || nextC === '$' || nextC === '`') {
              currentLit += nextC;
              i += 2;
              continue;
            }
            if (nextC === 'n') {
              currentLit += '\n';
              i += 2;
              continue;
            }
            if (nextC === 't') {
              currentLit += '\t';
              i += 2;
              continue;
            }
            currentLit += '\\' + nextC;
            i += 2;
            continue;
          }

          // Expansions inside double quotes: $((...)), $(...), `...`, ${VAR}, $VAR
          if (dc === '$' || dc === '`') {
            const expansion = scanShellExpansion(commandLine, i);
            if (expansion) {
              if (currentLit) {
                dqParts.push({ type: 'literal', value: currentLit });
                currentLit = '';
              }
              if (expansion.segment.type === 'literal') {
                currentLit += expansion.segment.value;
              } else {
                dqParts.push(expansion.segment);
              }
              i = expansion.nextIndex;
              continue;
            }
          }

          currentLit += dc;
          i++;
        }
        if (i < len && commandLine[i] === '"') i++;
        if (currentLit) dqParts.push({ type: 'literal', value: currentLit });
        segments.push({ type: 'double_quoted', parts: dqParts });
        rawWord += commandLine.slice(dqStart, i);
        continue;
      }

      // Backslash outside quotes
      if (c === '\\' && i + 1 < len) {
        segments.push({ type: 'literal', value: commandLine[i + 1], escaped: true });
        rawWord += '\\' + commandLine[i + 1];
        i += 2;
        continue;
      }

      // Expansions outside quotes: $((...)), $(...), `...`, ${VAR}, $VAR
      if (c === '$' || c === '`') {
        const expansion = scanShellExpansion(commandLine, i);
        if (expansion) {
          segments.push(expansion.segment);
          rawWord += expansion.raw;
          i = expansion.nextIndex;
          continue;
        }
      }

      // Wildcard detection
      if (c === '*' || c === '?' || c === '[') {
        hasWildcard = true;
      }

      // Normal character outside quotes
      segments.push({ type: 'literal', value: c });
      rawWord += c;
      i++;
    }

    tokens.push({
      type: 'WORD',
      segments,
      raw: rawWord,
      hasWildcard
    });
  }

  return tokens;
}

// =========================================================================
// 4. POSIX SHELL AST PARSER
// =========================================================================
/**
 * Parses token stream into an executable AST:
 * Sequence -> Logical (&&, ||) -> Pipeline (|) -> Compound / SimpleCommand
 */
function parseShellCommand(input) {
  const tokens = typeof input === 'string' ? tokenizeShell(input) : input;
  let pos = 0;

  function peek() {
    return tokens[pos] || null;
  }

  function next() {
    return tokens[pos++] || null;
  }

  function isWord(tok, ...vals) {
    return Boolean(tok && tok.type === 'WORD' && vals.includes(tok.raw));
  }

  function skipSeps() {
    while (peek() && peek().type === 'SEMICOLON') next();
  }

  function parseSequence(stopWords = []) {
    const items = [];
    while (pos < tokens.length) {
      skipSeps();
      const t = peek();
      if (!t) break;
      if (t.type === 'RPAREN' || t.type === 'DSEMI') break;
      if (stopWords.length > 0 && isWord(t, ...stopWords)) break;

      const logicalNode = parseLogical(stopWords);
      if (!logicalNode) break;

      let background = false;
      if (peek() && peek().type === 'BACKGROUND') {
        next();
        background = true;
      } else if (peek() && peek().type === 'SEMICOLON') {
        next();
      }

      items.push({ node: logicalNode, background });
    }

    return {
      type: 'Sequence',
      items
    };
  }

  function parseLogical(stopWords = []) {
    let left = parsePipeline(stopWords);
    if (!left) return null;

    while (peek() && (peek().type === 'AND' || peek().type === 'OR')) {
      const opToken = next();
      skipSeps();
      const right = parsePipeline(stopWords);
      if (!right) break;
      left = {
        type: 'Logical',
        op: opToken.type === 'AND' ? '&&' : '||',
        left,
        right
      };
    }

    return left;
  }

  function parsePipeline(stopWords = []) {
    let negated = false;
    if (isWord(peek(), '!')) {
      next();
      negated = true;
    }

    const commands = [];
    const first = parseCommand(stopWords);
    if (!first) return null;
    commands.push(first);

    while (peek() && peek().type === 'PIPE') {
      next();
      skipSeps();
      const nextCmd = parseCommand(stopWords);
      if (nextCmd) commands.push(nextCmd);
    }

    if (commands.length === 1 && !negated) return commands[0];
    return {
      type: 'Pipeline',
      negated,
      commands
    };
  }

  function parseTrailingRedirects() {
    const redirects = [];
    while (peek() && (peek().type === 'REDIRECT' || peek().type === 'REDIRECT_FD')) {
      const token = next();
      if (token.type === 'REDIRECT') {
        if (token.op === '<<') {
          redirects.push({
            type: '<<',
            sourceFd: token.sourceFd,
            body: token.body,
            quoted: token.quoted,
            stripTabs: token.stripTabs
          });
        } else {
          let target = null;
          if (peek() && peek().type === 'WORD') target = next();
          redirects.push({
            type: token.op,
            sourceFd: token.sourceFd,
            target
          });
        }
      } else {
        redirects.push({
          type: '>&',
          sourceFd: token.sourceFd,
          targetFd: token.targetFd
        });
      }
    }
    return redirects;
  }

  function parseCommand(stopWords = []) {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'RPAREN' || tok.type === 'DSEMI') return null;
    if (stopWords.length > 0 && isWord(tok, ...stopWords)) return null;

    // 1. Subshell: ( list )
    if (tok.type === 'LPAREN') {
      next();
      const body = parseSequence([]);
      if (peek() && peek().type === 'RPAREN') next();
      return {
        type: 'Subshell',
        body,
        redirects: parseTrailingRedirects()
      };
    }

    // 2. Brace group: { list; }
    if (isWord(tok, '{')) {
      next();
      const body = parseSequence(['}']);
      if (isWord(peek(), '}')) next();
      return {
        type: 'BraceGroup',
        body,
        redirects: parseTrailingRedirects()
      };
    }

    // 3. If / elif / else / fi
    if (isWord(tok, 'if')) {
      next();
      const branches = [];
      const cond = parseSequence(['then']);
      if (isWord(peek(), 'then')) next();
      const body = parseSequence(['elif', 'else', 'fi']);
      branches.push({ cond, body });

      while (isWord(peek(), 'elif')) {
        next();
        const elifCond = parseSequence(['then']);
        if (isWord(peek(), 'then')) next();
        const elifBody = parseSequence(['elif', 'else', 'fi']);
        branches.push({ cond: elifCond, body: elifBody });
      }

      let elseBody = null;
      if (isWord(peek(), 'else')) {
        next();
        elseBody = parseSequence(['fi']);
      }
      if (isWord(peek(), 'fi')) next();
      return {
        type: 'If',
        branches,
        elseBody,
        redirects: parseTrailingRedirects()
      };
    }

    // 4. For loop: for var [in words...]; do list; done
    if (isWord(tok, 'for')) {
      next();
      const varTok = next();
      const varName = varTok ? varTok.raw : 'i';
      let items = null;
      if (isWord(peek(), 'in')) {
        next();
        items = [];
        while (peek() && peek().type === 'WORD' && !isWord(peek(), 'do')) {
          items.push(next());
        }
      }
      skipSeps();
      if (isWord(peek(), 'do')) next();
      const body = parseSequence(['done']);
      if (isWord(peek(), 'done')) next();
      return {
        type: 'For',
        varName,
        items,
        body,
        redirects: parseTrailingRedirects()
      };
    }

    // 5. While / Until loop: while cond; do list; done
    if (isWord(tok, 'while', 'until')) {
      const kw = next().raw;
      const cond = parseSequence(['do']);
      if (isWord(peek(), 'do')) next();
      const body = parseSequence(['done']);
      if (isWord(peek(), 'done')) next();
      return {
        type: kw === 'while' ? 'While' : 'Until',
        cond,
        body,
        redirects: parseTrailingRedirects()
      };
    }

    // 6. Case statement: case word in [ ( ] pat [ | pat ] ) list ;; ... esac
    if (isWord(tok, 'case')) {
      next();
      const word = next();
      skipSeps();
      if (isWord(peek(), 'in')) next();
      skipSeps();
      const clauses = [];
      while (pos < tokens.length && !isWord(peek(), 'esac')) {
        skipSeps();
        if (isWord(peek(), 'esac')) break;
        if (peek() && peek().type === 'LPAREN') next();
        const patterns = [];
        while (pos < tokens.length && peek().type !== 'RPAREN' && !isWord(peek(), 'esac')) {
          if (peek().type === 'PIPE') {
            next();
            continue;
          }
          patterns.push(next());
        }
        if (peek() && peek().type === 'RPAREN') next();
        const body = parseSequence(['esac']);
        if (peek() && peek().type === 'DSEMI') next();
        skipSeps();
        clauses.push({ patterns, body });
      }
      if (isWord(peek(), 'esac')) next();
      return {
        type: 'Case',
        word,
        clauses,
        redirects: parseTrailingRedirects()
      };
    }

    // 7. Function definition: function name[()] { ... } or name() { ... }
    if (isWord(tok, 'function')) {
      next();
      const nameTok = next();
      const fnName = nameTok ? nameTok.raw : '';
      if (peek() && peek().type === 'LPAREN') {
        next();
        if (peek() && peek().type === 'RPAREN') next();
      }
      skipSeps();
      const body = parseCommand(stopWords);
      return {
        type: 'FunctionDef',
        name: fnName,
        body
      };
    }
    if (
      tok.type === 'WORD' &&
      tokens[pos + 1] &&
      tokens[pos + 1].type === 'LPAREN' &&
      tokens[pos + 2] &&
      tokens[pos + 2].type === 'RPAREN'
    ) {
      const fnName = next().raw;
      next(); // (
      next(); // )
      skipSeps();
      const body = parseCommand(stopWords);
      return {
        type: 'FunctionDef',
        name: fnName,
        body
      };
    }

    // 8. Simple Command: leading ENV=val, name, args, redirections
    const envVars = [];
    const words = [];
    const redirects = [];

    while (pos < tokens.length) {
      const token = peek();
      if (!token) break;

      // Special handling inside [[ ... ]]: consume operators as literal word tokens until ]]
      if (words.length >= 1 && words[0].raw === '[[') {
        if (token.type === 'WORD' && token.raw === ']]') {
          words.push(next());
          break;
        }
        if (token.type === 'SEMICOLON') break;
        const t = next();
        if (t.type === 'WORD') {
          words.push(t);
        } else {
          const rawOp = t.raw || t.op || '';
          words.push({
            type: 'WORD',
            segments: [{ type: 'literal', value: rawOp }],
            raw: rawOp,
            hasWildcard: false
          });
        }
        continue;
      }

      if (
        token.type === 'PIPE' ||
        token.type === 'AND' ||
        token.type === 'OR' ||
        token.type === 'SEMICOLON' ||
        token.type === 'DSEMI' ||
        token.type === 'BACKGROUND' ||
        token.type === 'LPAREN' ||
        token.type === 'RPAREN'
      ) {
        break;
      }

      // Redirection: >, >>, <, <<, <<<, 2>, 2>>
      if (token.type === 'REDIRECT') {
        next();
        if (token.op === '<<') {
          redirects.push({
            type: '<<',
            sourceFd: token.sourceFd,
            body: token.body,
            quoted: token.quoted,
            stripTabs: token.stripTabs
          });
          continue;
        }
        const targetToken = peek();
        let target = null;
        if (targetToken && targetToken.type === 'WORD') {
          target = next();
        }
        redirects.push({
          type: token.op,
          sourceFd: token.sourceFd,
          target
        });
        continue;
      }

      // Redirection FD duplicate: 2>&1, 1>&2
      if (token.type === 'REDIRECT_FD') {
        next();
        redirects.push({
          type: '>&',
          sourceFd: token.sourceFd,
          targetFd: token.targetFd
        });
        continue;
      }

      // Word token
      if (token.type === 'WORD') {
        // If no command name yet, check if this is an environment assignment: KEY=value
        if (words.length === 0 && token.raw.includes('=')) {
          const eqIdx = token.raw.indexOf('=');
          const key = token.raw.slice(0, eqIdx);
          if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) {
            envVars.push({ key, rawVal: token.raw.slice(eqIdx + 1), token });
            next();
            continue;
          }
        }

        words.push(next());
        continue;
      }

      next();
    }

    if (words.length === 0 && envVars.length === 0 && redirects.length === 0) {
      return null;
    }

    return {
      type: 'Command',
      name: words[0] || null,
      args: words.slice(1),
      envVars,
      redirects
    };
  }

  return parseSequence([]);
}

// =========================================================================
// 5. IN-MEMORY VFS FALLBACK SHIM (For Standalone Zero-Config Usability)
// =========================================================================
function createFallbackVfs() {
  const files = new Map();
  const dirs = new Set();
  const childrenByDir = new Map(); // normalizedDirPath -> Set<directChildName>
  let _activeStdin = '';
  let _currentCwd = '/workspace';

  function isProtectedDir(dirPath) {
    return dirPath === '/' || dirPath === '/workspace' || dirPath === '/tmp';
  }

  function indexChild(np) {
    if (np === '/') return;
    const idx = np.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : np.slice(0, idx);
    const name = np.slice(idx + 1);
    if (!name) return;
    let set = childrenByDir.get(parent);
    if (!set) {
      set = new Set();
      childrenByDir.set(parent, set);
    }
    set.add(name);
  }

  function unindexChild(np) {
    if (np === '/') return;
    const idx = np.lastIndexOf('/');
    const parent = idx <= 0 ? '/' : np.slice(0, idx);
    const name = np.slice(idx + 1);
    const set = childrenByDir.get(parent);
    if (set) set.delete(name);
  }

  function addDir(dirPath) {
    dirs.add(dirPath);
    if (!childrenByDir.has(dirPath)) {
      childrenByDir.set(dirPath, new Set());
    }
    indexChild(dirPath);
  }

  function deleteDir(dirPath) {
    dirs.delete(dirPath);
    childrenByDir.delete(dirPath);
    if (!files.has(dirPath)) unindexChild(dirPath);
  }

  function setFile(filePath, entry) {
    files.set(filePath, entry);
    indexChild(filePath);
  }

  function deleteFile(filePath) {
    files.delete(filePath);
    if (!dirs.has(filePath)) unindexChild(filePath);
  }

  for (const defaultDir of [
    '/',
    '/tmp',
    '/workspace',
    '/etc',
    '/home',
    '/home/user',
    '/home/codelab'
  ]) {
    addDir(defaultDir);
  }

  function norm(p) {
    const s = String(p);
    if (s.startsWith('/')) return PosixPath.normalize(s);
    const base = _currentCwd && _currentCwd.startsWith('/') ? _currentCwd : '/workspace';
    return PosixPath.normalize(base.endsWith('/') ? base + s : base + '/' + s);
  }

  const emitter = {
    _listeners: new Map(),
    on(evt, fn) {
      if (!this._listeners.has(evt)) this._listeners.set(evt, []);
      this._listeners.get(evt).push(fn);
    },
    emit(evt, ...args) {
      const fns = this._listeners.get(evt) || [];
      for (const fn of fns) fn(...args);
    }
  };

  return {
    ...emitter,
    existsSync(p) {
      const np = norm(p);
      return dirs.has(np) || files.has(np);
    },
    statSync(p) {
      const np = norm(p);
      if (dirs.has(np)) {
        return {
          size: 0,
          mtimeMs: Date.now(),
          isDirectory: () => true,
          isFile: () => false,
          isSymbolicLink: () => false,
          mode: 0o40755
        };
      }
      const f = files.get(np);
      if (f) {
        return {
          size: f.data.length,
          mtimeMs: f.mtimeMs,
          isDirectory: () => false,
          isFile: () => true,
          isSymbolicLink: () => Boolean(f.symlinkTarget),
          symlinkTarget: f.symlinkTarget || null,
          mode: f.mode !== undefined ? f.mode : 0o100644
        };
      }
      const err: any = new Error(`ENOENT: no such file or directory, stat '${p}'`);
      err.code = 'ENOENT';
      throw err;
    },
    lstatSync(p) {
      return this.statSync(p);
    },
    symlinkSync(target, p) {
      const np = norm(p);
      const targetAbs = norm(target);
      const content = files.has(targetAbs) ? files.get(targetAbs).data : '';
      setFile(np, { data: content, mtimeMs: Date.now(), mode: 0o120777, symlinkTarget: target });
    },
    chmodSync(p, mode) {
      const np = norm(p);
      if (dirs.has(np)) return;
      const f = files.get(np);
      if (!f) {
        const err: any = new Error(`ENOENT: no such file or directory, chmod '${p}'`);
        err.code = 'ENOENT';
        throw err;
      }
      const parsedMode = typeof mode === 'string' ? parseInt(mode, 8) : Number(mode);
      const currentType = (f.mode !== undefined ? f.mode : 0o100644) & ~0o777;
      f.mode = currentType | (parsedMode & 0o777);
    },
    readdirSync(p) {
      const np = norm(p);
      if (!dirs.has(np)) {
        const err: any = new Error(`ENOTDIR: not a directory, scandir '${p}'`);
        err.code = 'ENOTDIR';
        throw err;
      }
      const childSet = childrenByDir.get(np);
      return childSet ? Array.from(childSet).sort() : [];
    },
    readFileSync(p, encoding) {
      if (p === 0 || p === '/dev/stdin') {
        if (!encoding || encoding === 'buffer') {
          return new TextEncoder().encode(_activeStdin);
        }
        return _activeStdin;
      }
      const np = norm(p);
      const f = files.get(np);
      if (!f) {
        const err: any = new Error(`ENOENT: no such file or directory, open '${p}'`);
        err.code = 'ENOENT';
        throw err;
      }
      if (!encoding && f.rawBytes instanceof Uint8Array) {
        return f.rawBytes;
      }
      return f.data;
    },
    _setActiveStdin(text) {
      _activeStdin = text === null || text === undefined ? '' : String(text);
    },
    _setCwd(dir) {
      if (dir && typeof dir === 'string') {
        _currentCwd = PosixPath.normalize(dir);
      }
    },
    _getRawFileBytes(p) {
      const np = norm(p);
      const f = files.get(np);
      return f && f.rawBytes instanceof Uint8Array ? f.rawBytes : null;
    },
    writeFileSync(p, data) {
      const np = norm(p);
      const parent = PosixPath.dirname(np);
      if (!dirs.has(parent)) {
        const parts = parent.split('/').filter(Boolean);
        let cur = '';
        for (const pt of parts) {
          cur += '/' + pt;
          addDir(cur);
        }
      }
      const isBinary = data instanceof Uint8Array;
      const rawBytes = isBinary
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : null;
      const str = isBinary
        ? new TextDecoder('utf-8').decode(rawBytes)
        : typeof data === 'string'
          ? data
          : data && data.toString
            ? data.toString('utf8')
            : String(data);
      const prevMode = files.has(np) ? files.get(np).mode : 0o100644;
      setFile(np, { data: str, rawBytes, mtimeMs: Date.now(), mode: prevMode });
    },
    appendFileSync(p, data) {
      const np = norm(p);
      const prev = files.has(np) ? files.get(np).data : '';
      const str =
        typeof data === 'string' ? data : data.toString ? data.toString('utf8') : String(data);
      this.writeFileSync(np, prev + str);
    },
    mkdirSync(p, opts: any = {}) {
      const np = norm(p);
      const recursive = Boolean(opts && opts.recursive);
      if (files.has(np)) throw new Error(`EEXIST: file already exists, mkdir '${p}'`);
      if (dirs.has(np)) return;
      const parent = PosixPath.dirname(np);
      if (!dirs.has(parent)) {
        if (!recursive) throw new Error(`ENOENT: no such file or directory, mkdir '${p}'`);
        const parts = np.split('/').filter(Boolean);
        let cur = '';
        for (const pt of parts) {
          cur += '/' + pt;
          addDir(cur);
        }
        return;
      }
      addDir(np);
    },
    rmdirSync(p, opts: any = {}) {
      const np = norm(p);
      const recursive = Boolean(opts && opts.recursive);
      if (!dirs.has(np)) {
        const err: any = new Error(`ENOENT: no such file or directory, rmdir '${p}'`);
        err.code = 'ENOENT';
        throw err;
      }
      if (!recursive) {
        const children = childrenByDir.get(np);
        if (children && children.size > 0) {
          const err: any = new Error(`ENOTEMPTY: directory not empty, rmdir '${p}'`);
          err.code = 'ENOTEMPTY';
          throw err;
        }
        if (!isProtectedDir(np)) deleteDir(np);
        return;
      }
      this.rmSync(p, { ...opts, recursive: true });
    },
    unlinkSync(p) {
      const np = norm(p);
      if (!files.has(np)) throw new Error(`ENOENT: no such file or directory, unlink '${p}'`);
      deleteFile(np);
    },
    rmSync(p, opts: any = {}) {
      const np = norm(p);
      const recursive = Boolean(opts && opts.recursive);
      const force = Boolean(opts && opts.force);
      if (files.has(np)) {
        deleteFile(np);
        return;
      }
      if (dirs.has(np)) {
        if (!recursive) {
          const err: any = new Error(`EISDIR: illegal operation on a directory, rm '${p}'`);
          err.code = 'EISDIR';
          throw err;
        }
        const prefix = np === '/' ? '/' : np + '/';
        for (const f of Array.from(files.keys())) {
          if (f.startsWith(prefix)) deleteFile(f);
        }
        for (const d of Array.from(dirs) as string[]) {
          if (d.startsWith(prefix) && !isProtectedDir(d)) deleteDir(d);
        }
        if (!isProtectedDir(np)) deleteDir(np);
        return;
      }
      if (!force) throw new Error(`ENOENT: no such file or directory, rm '${p}'`);
    },
    renameSync(oldP, newP) {
      const src = norm(oldP);
      const dst = norm(newP);
      if (files.has(src)) {
        if (src === dst) return;
        const entry = files.get(src);
        deleteFile(src);
        setFile(dst, entry);
      } else if (dirs.has(src)) {
        if (src === dst) return;
        const prefix = src === '/' ? '/' : src + '/';
        const dstPrefix = dst === '/' ? '/' : dst + '/';
        const dirsToRename = [];
        for (const d of dirs as Set<string>) {
          if (d !== src && d.startsWith(prefix)) dirsToRename.push(d);
        }
        const filesToRename = [];
        for (const [f, val] of files.entries()) {
          if (f.startsWith(prefix)) filesToRename.push([f, val]);
        }
        for (const [f] of filesToRename) {
          deleteFile(f);
        }
        for (const d of dirsToRename) {
          if (!isProtectedDir(d)) deleteDir(d);
        }
        if (!isProtectedDir(src)) deleteDir(src);
        addDir(dst);
        for (const d of dirsToRename) {
          addDir(dstPrefix + d.slice(prefix.length));
        }
        for (const [f, val] of filesToRename) {
          setFile(dstPrefix + f.slice(prefix.length), val);
        }
      } else {
        throw new Error(`ENOENT: no such file or directory, rename '${oldP}' -> '${newP}'`);
      }
    },
    copyFileSync(src, dst) {
      const s = norm(src);
      const d = norm(dst);
      if (!files.has(s)) throw new Error(`ENOENT: no such file or directory, copy '${src}'`);
      const srcEntry = files.get(s);
      const rawCopy =
        srcEntry.rawBytes instanceof Uint8Array ? new Uint8Array(srcEntry.rawBytes) : null;
      setFile(d, {
        data: srcEntry.data,
        rawBytes: rawCopy,
        mtimeMs: Date.now(),
        mode: srcEntry.mode !== undefined ? srcEntry.mode : 0o100644
      });
    },
    _getFileCount() {
      return files.size;
    },
    getSnapshot() {
      const items = [];
      for (const [fPath, entry] of files.entries()) {
        const bytes =
          entry.rawBytes instanceof Uint8Array
            ? entry.rawBytes
            : _shellTextEncoder.encode(String(entry.data || ''));
        const slice = bytes.subarray(0, 256);
        let printable = 0;
        for (let i = 0; i < slice.length; i++) {
          const b = slice[i];
          if ((b >= 32 && b <= 126) || b === 9 || b === 10 || b === 13) printable++;
        }
        const isMostlyText = slice.length === 0 || printable / slice.length >= 0.75;
        const preview = isMostlyText
          ? entry.rawBytes instanceof Uint8Array
            ? _shellTextDecoder.decode(bytes.subarray(0, 512))
            : String(entry.data || '').slice(0, 512)
          : null;
        const hexParts = [];
        const hexLen = Math.min(bytes.length, 64);
        for (let i = 0; i < hexLen; i++) {
          hexParts.push(bytes[i].toString(16).padStart(2, '0'));
        }
        items.push({
          path: fPath,
          size: bytes.byteLength,
          mtimeMs: entry.mtimeMs || Date.now(),
          isDirectory: false,
          deleted: false,
          isInitialProjectFile: false,
          isBinary: !isMostlyText,
          preview,
          hexPreview: hexParts.join(' ') + (bytes.length > 64 ? ' …' : '')
        });
      }
      items.sort((a, b) => a.path.localeCompare(b.path));
      return items;
    }
  };
}

// =========================================================================
// 6. DIFF UTILITIES (For `diff -u` and `git diff`, backed by CodeLabScm)
// =========================================================================
function computeUnifiedDiff(file1Name, file2Name, text1, text2) {
  const scm = getScmModule();
  if (scm && typeof scm.computeUnifiedHunkDiff === 'function') {
    const hunkDiff = scm.computeUnifiedHunkDiff(file1Name, file2Name, text1, text2, 3);
    return hunkDiff ? (hunkDiff.endsWith('\n') ? hunkDiff : hunkDiff + '\n') : '';
  }
  return '';
}

// =========================================================================
// 6b. GIT & PUBLIC GITHUB CLONE ENGINE (Zero-Auth CORS-Friendly API + CDN)
// =========================================================================
const GITHUB_CLONE_ERROR_HINTS = {
  INVALID_URL:
    'Enter a valid GitHub repository URL or owner/repo shorthand (e.g. mdn/todo-react or https://github.com/owner/repo).',
  RATE_LIMITED:
    'GitHub unauthenticated API rate limit reached. Wait for reset or provide an in-memory GitHub personal access token to retry immediately.',
  PRIVATE_OR_UNAUTHORIZED:
    'This repository appears to be private or requires authentication. Provide an in-memory GitHub personal access token with repository read access.',
  NOT_FOUND:
    'Verify that the repository owner, name, and URL are spelled correctly. If the repository is private, provide a GitHub token.',
  BRANCH_NOT_FOUND:
    'The requested branch, tag, or commit was not found in this repository. Check the ref name or clone the default branch.',
  NETWORK_OFFLINE:
    'Unable to reach GitHub. Check your internet connection or network firewall and retry.',
  ABORTED: 'Clone cancelled by user.',
  NON_GITHUB_REMOTE:
    'Browser-native remote sync, push, and pull requests only support GitHub repositories (github.com). Non-GitHub remotes (GitLab, Bitbucket, or custom SSH servers) are not supported.',
  TOKEN_REQUIRED:
    'Connect an in-memory GitHub Personal Access Token (PAT) in the Source Control sidebar or Clone modal to push commits or open pull requests.',
  PERMISSION_DENIED:
    'Check that your GitHub token has the required permissions (contents:write for push, pull_requests:write for PRs) and that the target branch is not protected.',
  NON_FAST_FORWARD:
    'Remote branch has newer commits. Run git pull (or click Pull / Sync in Source Control) to integrate upstream changes before pushing.',
  DUPLICATE_PR:
    'A pull request already exists for this branch pair on GitHub. Push new commits to update the existing pull request.',
  VALIDATION_FAILED:
    'GitHub rejected the request parameters. Verify the branch names, commit state, and repository permissions.',
  DIRTY_WORKTREE:
    'Commit, stash, or discard your local changes to conflicting files before pulling remote updates.'
};

// In-memory-only GitHub PAT session store (NEVER persisted to localStorage, .git/config, or logs)
let _sessionGitHubToken = '';

function setGitHubToken(token: any): void {
  _sessionGitHubToken = typeof token === 'string' ? token.trim() : '';
}

function getGitHubToken(): string {
  return _sessionGitHubToken;
}

function clearGitHubToken(): void {
  _sessionGitHubToken = '';
}

function hasGitHubToken(): boolean {
  return _sessionGitHubToken.length > 0;
}

function encodeGitRefPath(refName: string): string {
  return String(refName || '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

function decodeBase64Utf8(b64: string): string {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return '';
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(clean, 'base64').toString('utf8');
  }
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return _shellTextDecoder.decode(bytes);
  }
  return '';
}

async function readGitHubErrorBody(res: any): Promise<{ message: string; errors: string[] }> {
  let message = '';
  const errors: string[] = [];
  if (!res) return { message, errors };
  try {
    let rawText = '';
    if (typeof res.text === 'function') {
      rawText = await res.text();
    } else if (typeof res.json === 'function') {
      const j = await res.json();
      if (j && typeof j.message === 'string') message = j.message;
      if (j && Array.isArray(j.errors)) {
        for (const e of j.errors) {
          if (e && typeof e.message === 'string') errors.push(e.message);
        }
      }
      return { message, errors };
    }
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed.message === 'string') message = parsed.message;
        if (parsed && Array.isArray(parsed.errors)) {
          for (const e of parsed.errors) {
            if (e && typeof e.message === 'string') errors.push(e.message);
          }
        }
      } catch (_parseErr) {
        void _parseErr;
        message = rawText;
      }
    }
  } catch (err) {
    _shellLogger.debug('Could not read GitHub API error response body.', err);
  }
  return { message, errors };
}

async function classifyGitHubApiResponse(
  res: any,
  opts: {
    owner: string;
    repo: string;
    action?: 'clone' | 'fetch' | 'pull' | 'push' | 'pr';
    refName?: string | null;
    hasToken?: boolean;
  }
): Promise<GitHubCloneError | null> {
  if (!res) return null;
  const status = res.status;
  const repoSlug = `${opts.owner}/${opts.repo}`;
  const action = opts.action || 'fetch';
  const remainingHeader = readResponseHeader(res, 'x-ratelimit-remaining');
  const resetHeader = readResponseHeader(res, 'x-ratelimit-reset');
  const remainingNum =
    remainingHeader !== null && remainingHeader !== '' && !Number.isNaN(Number(remainingHeader))
      ? Number(remainingHeader)
      : null;
  const resetSec =
    resetHeader !== null && resetHeader !== '' && !Number.isNaN(Number(resetHeader))
      ? Number(resetHeader)
      : null;
  const resetAt = resetSec !== null ? resetSec * 1000 : null;
  const statusText = res.statusText ? String(res.statusText) : '';
  const { message: bodyMessage, errors: bodyErrors } =
    status === 403 || status === 404 || status === 422 || status === 401
      ? await readGitHubErrorBody(res)
      : { message: '', errors: [] };
  const combinedDetail = [bodyMessage, ...bodyErrors].filter(Boolean).join(' — ');

  if (status === 401) {
    return new GitHubCloneError(
      'PRIVATE_OR_UNAUTHORIZED',
      opts.hasToken
        ? `GitHub authentication failed (HTTP 401) for '${repoSlug}'. Your token may be invalid or expired; reconnect with a valid Personal Access Token.`
        : `Authentication required (HTTP 401) for '${repoSlug}'. Connect a GitHub Personal Access Token to continue.`,
      { status: 401, repo: repoSlug }
    );
  }

  if (
    status === 429 ||
    (status === 403 &&
      (remainingNum === 0 || /rate limit/i.test(statusText) || /rate limit/i.test(bodyMessage)))
  ) {
    const resetMsg = resetAt
      ? ` Resets at ${new Date(resetAt).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}.`
      : '';
    return new GitHubCloneError(
      'RATE_LIMITED',
      `GitHub API rate limit exceeded (HTTP ${status}) for '${repoSlug}'.${resetMsg}`,
      {
        status,
        resetAt,
        rateLimitRemaining: remainingNum !== null ? remainingNum : 0,
        repo: repoSlug
      }
    );
  }

  if (status === 403) {
    if (action === 'clone') {
      return new GitHubCloneError(
        'PRIVATE_OR_UNAUTHORIZED',
        `Access to '${repoSlug}' was denied (HTTP 403). The repository may be private or require an authorized GitHub token.`,
        { status: 403, rateLimitRemaining: remainingNum, resetAt, repo: repoSlug }
      );
    }
    const scopeHint =
      action === 'pr'
        ? "Ensure your GitHub PAT includes 'pull_requests:write' (or classic 'repo') scope."
        : action === 'push'
          ? "Ensure your GitHub PAT includes 'contents:write' (or classic 'repo') scope and the branch is not protected."
          : 'Check that your GitHub token has repository access.';
    const detailSuffix = combinedDetail ? ` (${combinedDetail})` : '';
    return new GitHubCloneError(
      'PERMISSION_DENIED',
      `GitHub denied permission for '${repoSlug}' (HTTP 403)${detailSuffix}. ${scopeHint}`,
      { status: 403, rateLimitRemaining: remainingNum, resetAt, repo: repoSlug, hint: scopeHint }
    );
  }

  if (status === 404) {
    if (opts.refName) {
      return new GitHubCloneError(
        'BRANCH_NOT_FOUND',
        `Branch or ref '${opts.refName}' was not found in '${repoSlug}' (HTTP 404). Verify the branch exists, or check repository access and branch protection rules.`,
        { status: 404, repo: repoSlug }
      );
    }
    return new GitHubCloneError(
      'NOT_FOUND',
      `Repository or resource in '${repoSlug}' was not found (HTTP 404). Check the URL, branch protection, or token permissions.`,
      { status: 404, repo: repoSlug }
    );
  }

  if (status === 422) {
    if (/not a fast forward|fast-forward|reference already exists/i.test(combinedDetail)) {
      return new GitHubCloneError(
        'NON_FAST_FORWARD',
        `Push rejected (HTTP 422): remote branch '${opts.refName || ''}' has diverged (non-fast-forward). Run 'git pull' to sync remote changes first.`,
        { status: 422, repo: repoSlug }
      );
    }
    if (action === 'pr' && /pull request already exists/i.test(combinedDetail)) {
      return new GitHubCloneError(
        'DUPLICATE_PR',
        `A pull request already exists for this branch in '${repoSlug}' (HTTP 422).`,
        { status: 422, repo: repoSlug }
      );
    }
    return new GitHubCloneError(
      'VALIDATION_FAILED',
      `GitHub rejected the request for '${repoSlug}' (HTTP 422)${combinedDetail ? `: ${combinedDetail}` : '.'}`,
      { status: 422, repo: repoSlug }
    );
  }

  return new GitHubCloneError(
    'NOT_FOUND',
    `GitHub API request failed for '${repoSlug}' (HTTP ${status || 'unknown'})${combinedDetail ? `: ${combinedDetail}` : '.'}`,
    { status, repo: repoSlug }
  );
}

class GitHubCloneError extends Error {
  code: string;
  status: any;
  resetAt: any;
  rateLimitRemaining: any;
  hint: string;
  repo: any;
  override cause?: any;
  constructor(code: any, message: any, details: any = {}) {
    super(message);
    this.code = code || 'NOT_FOUND';
    this.name = this.code === 'ABORTED' ? 'AbortError' : 'GitHubCloneError';
    this.status = details.status !== undefined ? details.status : null;
    this.resetAt = details.resetAt !== undefined ? details.resetAt : null;
    this.rateLimitRemaining =
      details.rateLimitRemaining !== undefined ? details.rateLimitRemaining : null;
    this.hint = details.hint || GITHUB_CLONE_ERROR_HINTS[this.code] || '';
    this.repo = details.repo || null;
    if (details.cause !== undefined) {
      this.cause = details.cause;
    }
  }
}

function readResponseHeader(res, name) {
  if (!res || !res.headers) return null;
  if (typeof res.headers.get === 'function') {
    return res.headers.get(name);
  }
  const target = String(name).toLowerCase();
  for (const key of Object.keys(res.headers)) {
    if (String(key).toLowerCase() === target) {
      const val = res.headers[key];
      return val === undefined || val === null ? null : String(val);
    }
  }
  return null;
}

function parseGitHubRepoUrl(input) {
  if (!input || typeof input !== 'string') return null;
  let raw = input.trim();
  if (!raw) return null;

  let owner = null;
  let repo = null;
  let branch = null;
  let commitSha = null;
  let pullNumber = null;
  let subpath = null;

  // 1. SSH format: git@github.com:owner/repo(.git)(#branch)
  const sshBase = raw.split('#')[0].trim();
  const sshHashIdx = raw.indexOf('#');
  const sshHashBranch = sshHashIdx !== -1 ? raw.slice(sshHashIdx + 1).trim() || null : null;
  const sshMatch = sshBase.match(
    /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/
  );
  if (sshMatch) {
    owner = sshMatch[1];
    repo = sshMatch[2];
    return {
      owner,
      repo,
      branch: sshHashBranch,
      commitSha: null,
      pullNumber: null,
      subpath: null,
      fullName: `${owner}/${repo}`,
      httpsUrl: `https://github.com/${owner}/${repo}`,
      gitUrl: `https://github.com/${owner}/${repo}.git`,
      url: `https://github.com/${owner}/${repo}.git`
    };
  }

  // 2. HTTPS / HTTP / www.github.com / github.com format using standard URL parser
  const looksLikeUrl = /^(?:https?:\/\/|(?:www\.)?github\.com\/)/i.test(raw);
  if (looksLikeUrl) {
    let urlObj;
    try {
      const normalizedInput = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      urlObj = new URL(normalizedInput);
    } catch (_urlErr) {
      return null;
    }

    const host = urlObj.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return null;
    }

    // Preserve #branch fragment only when there is no query string (e.g. github.com/owner/repo#master)
    const hashFragment = !urlObj.search && urlObj.hash ? urlObj.hash.slice(1).trim() : '';
    const segments = urlObj.pathname
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean);
    if (segments.length < 2) return null;

    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !repo || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      return null;
    }

    let rawTail = null;
    if (segments.length === 2) {
      branch = hashFragment || null;
    } else {
      const kind = segments[2];
      if (kind === 'tree' || kind === 'blob') {
        if (segments.length < 4 || !segments[3]) return null;
        const tailParts = segments.slice(3);
        rawTail = tailParts.join('/');
        const slashBranchPrefix =
          rawTail &&
          /^(?:feature|feat|fix|bugfix|hotfix|release|chore|refactor|docs|test|ci|depend|dependabot)\/[^/]+$/.test(
            rawTail
          );
        if (slashBranchPrefix && !hashFragment) {
          branch = rawTail;
          subpath = null;
        } else {
          branch = segments[3] || hashFragment || null;
          subpath = segments.length > 4 ? segments.slice(4).join('/') : null;
        }
      } else if (kind === 'commit') {
        if (segments.length !== 4 || !/^[0-9a-fA-F]{4,40}$/.test(segments[3])) {
          return null;
        }
        commitSha = segments[3];
        branch = null;
        subpath = null;
      } else if (kind === 'pull') {
        if (segments.length < 4 || !/^\d+$/.test(segments[3])) {
          return null;
        }
        const prNum = Number(segments[3]);
        if (!Number.isSafeInteger(prNum) || prNum <= 0) return null;
        // Allow /pull/<num> and standard PR tabs like /pull/<num>/files, /commits, /checks
        if (
          segments.length > 5 ||
          (segments.length === 5 && !/^(?:files|commits|checks)$/.test(segments[4]))
        ) {
          return null;
        }
        pullNumber = prNum;
        branch = null;
        subpath = null;
      } else {
        return null;
      }
    }

    return {
      owner,
      repo,
      branch,
      commitSha,
      pullNumber,
      subpath,
      rawTreeTail: rawTail,
      fullName: `${owner}/${repo}`,
      httpsUrl: `https://github.com/${owner}/${repo}`,
      gitUrl: `https://github.com/${owner}/${repo}.git`,
      url: `https://github.com/${owner}/${repo}.git`
    };
  }

  // Reject other URL schemes (e.g. invalid://, ftp://)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    return null;
  }

  // 3. Shorthand format: owner/repo or owner/repo@branch (with optional #branch)
  const hashIdx = raw.indexOf('#');
  if (hashIdx !== -1) {
    const hashBranch = raw.slice(hashIdx + 1).trim();
    raw = raw.slice(0, hashIdx).trim();
    if (hashBranch) branch = hashBranch;
  }

  const shortMatch = raw.match(
    /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:@([A-Za-z0-9_./-]+))?$/
  );
  if (shortMatch && !shortMatch[1].startsWith('-')) {
    owner = shortMatch[1];
    repo = shortMatch[2];
    branch = shortMatch[3] || branch || null;
    return {
      owner,
      repo,
      branch,
      commitSha: null,
      pullNumber: null,
      subpath: null,
      fullName: `${owner}/${repo}`,
      httpsUrl: `https://github.com/${owner}/${repo}`,
      gitUrl: `https://github.com/${owner}/${repo}.git`,
      url: `https://github.com/${owner}/${repo}.git`
    };
  }

  return null;
}

function snapshotWorktree(vfs, rootDir) {
  const snap = {};
  if (!vfs || !rootDir || !vfs.existsSync(rootDir)) return snap;
  const base = PosixPath.normalize(rootDir);

  function walk(currDir) {
    let entries = [];
    try {
      entries = vfs.readdirSync(currDir);
    } catch (_) {
      return;
    }
    for (const name of entries) {
      if (name === '.git' || name === 'node_modules') continue;
      const full = PosixPath.join(currDir, name);
      let st;
      try {
        st = vfs.statSync(full);
      } catch (_) {
        continue;
      }
      if (st.isDirectory()) {
        walk(full);
      } else {
        const rel = full.startsWith(base === '/' ? '/' : base + '/')
          ? full.slice(base === '/' ? 1 : base.length + 1)
          : name;
        try {
          snap[rel] = String(vfs.readFileSync(full, 'utf8'));
        } catch (err) {
          _shellLogger.debug('Skipped unreadable VFS file in snapshot.', full, err);
        }
      }
    }
  }

  walk(base);
  return snap;
}

function computeGitShortHash(input) {
  const str = String(input || '');
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(16).padStart(7, '0').slice(0, 7);
}

function normalizeGitRelPath(rawPath, repoRoot) {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let p = rawPath.trim().replace(/\\/g, '/');
  if (!p) return '';
  const cleanRoot = PosixPath.normalize(repoRoot || '/workspace');
  const prefix = cleanRoot === '/' ? '/' : cleanRoot + '/';
  if (p === cleanRoot) return '';
  if (p.startsWith(prefix)) {
    p = p.slice(prefix.length);
  } else if (p.startsWith('/workspace/')) {
    p = p.slice('/workspace/'.length);
  }
  while (p.startsWith('./')) p = p.slice(2);
  if (p.startsWith('/')) p = p.replace(/^\/+/, '');

  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return '';
      out.pop();
      continue;
    }
    out.push(seg);
  }
  const normalized = out.join('/');
  if (
    !normalized ||
    normalized === '.git' ||
    normalized.startsWith('.git/') ||
    normalized.includes('/.git/') ||
    normalized.endsWith('/.git') ||
    normalized === 'node_modules' ||
    normalized.startsWith('node_modules/') ||
    normalized.includes('/node_modules/') ||
    normalized.endsWith('/node_modules')
  ) {
    return '';
  }
  return normalized;
}

function isUnbornShellHead(gitState) {
  return (
    (!Array.isArray(gitState && gitState.commits) || gitState.commits.length === 0) &&
    !(gitState && gitState.headCommit)
  );
}

function isEffectiveShellStagedChange(gitState, relPath, stagedVal, resolvedHeadFiles) {
  if (!relPath) return false;
  const headFiles =
    resolvedHeadFiles || (gitState && (gitState.headSnapshot || gitState.headFiles)) || {};
  const inHead = Object.hasOwn(headFiles, relPath);
  const normalizedVal = stagedVal === undefined || stagedVal === null ? null : String(stagedVal);

  if (normalizedVal === null) {
    return inHead;
  }
  if (!inHead || isUnbornShellHead(gitState)) {
    return true;
  }
  return normalizedVal !== headFiles[relPath];
}

function applyShellStagedEntry(gitState, map, rawPath, rawVal, resolvedHeadFiles?) {
  const root = (gitState && gitState.repoRoot) || '/workspace';
  const rel = normalizeGitRelPath(rawPath, root);
  if (!rel) return;
  const normalizedVal = rawVal === undefined || rawVal === null ? null : String(rawVal);
  if (isEffectiveShellStagedChange(gitState, rel, normalizedVal, resolvedHeadFiles)) {
    map.set(rel, normalizedVal);
  } else {
    map.delete(rel);
  }
}

function pruneShellStagedMap(gitState, map, resolvedHeadFiles?) {
  if (!(map instanceof Map)) return;
  const root = (gitState && gitState.repoRoot) || '/workspace';
  const headFiles =
    resolvedHeadFiles || (gitState && (gitState.headSnapshot || gitState.headFiles)) || {};
  for (const [rawK, rawV] of Array.from(map.entries())) {
    const rel = normalizeGitRelPath(rawK, root);
    if (rel !== rawK) {
      map.delete(rawK);
    }
    if (!rel) {
      map.delete(rawK);
      continue;
    }
    const normalizedVal = rawV === undefined || rawV === null ? null : String(rawV);
    if (isEffectiveShellStagedChange(gitState, rel, normalizedVal, headFiles)) {
      map.set(rel, normalizedVal);
    } else {
      map.delete(rel);
    }
  }
}

function getBootSnapshotForDir(shell, initDir) {
  if (!shell || !shell._initialBootSnapshot || !shell._initialBootRoot) return {};
  const normInit = PosixPath.normalize(initDir);
  const normBoot = shell._initialBootRoot;
  if (normInit === normBoot) {
    return shell._initialBootSnapshot;
  }
  const prefix = normBoot === '/' ? '/' : normBoot + '/';
  if (normInit.startsWith(prefix)) {
    const subRel = normInit.slice(prefix.length) + '/';
    const subSnap = {};
    for (const [k, v] of Object.entries(shell._initialBootSnapshot)) {
      if (k.startsWith(subRel)) {
        subSnap[k.slice(subRel.length)] = v;
      }
    }
    return subSnap;
  }
  return {};
}

function createShellVfsContentResolver(vfsRef, fallbackRoot) {
  return (relPath, repoRoot) => {
    const root = repoRoot || fallbackRoot || '/workspace';
    if (!vfsRef || typeof vfsRef.existsSync !== 'function') return null;
    const abs = PosixPath.join(root, relPath);
    if (!vfsRef.existsSync(abs)) return null;
    if (typeof vfsRef.statSync === 'function') {
      try {
        if (vfsRef.statSync(abs).isDirectory()) return undefined;
      } catch (err) {
        _shellLogger.debug('Failed statting staged path in VFS.', abs, err);
      }
    }
    if (typeof vfsRef.readFileSync === 'function') {
      try {
        return String(vfsRef.readFileSync(abs, 'utf8'));
      } catch (err) {
        _shellLogger.debug('Failed reading staged file from VFS.', abs, err);
        return undefined;
      }
    }
    return null;
  };
}

function ensureShellStagedMap(gitState, vfsRef, repoRoot) {
  const fallbackRoot = (gitState && gitState.repoRoot) || repoRoot || '/workspace';
  const resolveContent = createShellVfsContentResolver(vfsRef, fallbackRoot);
  const scmMod = getScmModule();
  const attachShim = (map) =>
    scmMod && typeof scmMod.attachSetCompatShim === 'function'
      ? scmMod.attachSetCompatShim(map, gitState, resolveContent, true)
      : map;

  if (gitState.staged instanceof Map) {
    const shimmed = attachShim(gitState.staged);
    pruneShellStagedMap(gitState, shimmed);
    gitState.stagedFiles = shimmed;
    return shimmed;
  }
  const nextMap = attachShim(new Map());
  if (gitState.staged && typeof gitState.staged[Symbol.iterator] === 'function') {
    const activeRoot = (gitState && gitState.repoRoot) || fallbackRoot;
    for (const item of gitState.staged) {
      if (Array.isArray(item) && item.length >= 2) {
        applyShellStagedEntry(
          gitState,
          nextMap,
          item[0],
          item[1] === null ? null : String(item[1])
        );
      } else if (typeof item === 'string') {
        const rel = normalizeGitRelPath(item, activeRoot);
        if (!rel) continue;
        const content = resolveContent(rel, activeRoot);
        if (content === undefined) continue;
        applyShellStagedEntry(gitState, nextMap, rel, content);
      }
    }
  }
  gitState.staged = nextMap;
  gitState.stagedFiles = nextMap;
  return nextMap;
}

function parseGitHeadBranch(vfs, repoRoot) {
  if (!vfs || typeof vfs.existsSync !== 'function' || typeof vfs.readFileSync !== 'function') {
    return null;
  }
  const candidates = [PosixPath.join(repoRoot, '.git/HEAD'), '/workspace/.git/HEAD'];
  for (const headFile of candidates) {
    if (vfs.existsSync(headFile)) {
      try {
        const raw = String(vfs.readFileSync(headFile, 'utf8')).trim();
        const m = /^ref:\s*refs\/heads\/([^\s]+)$/.exec(raw);
        if (m && m[1]) return m[1];
      } catch (err) {
        _shellLogger.debug('Could not parse .git/HEAD branch.', headFile, err);
      }
    }
  }
  return null;
}

function createUnifiedShellGitState(vfs, cwd, options: any = {}) {
  const cleanCwd = PosixPath.normalize(cwd || '/workspace');
  const hasDotGit = Boolean(
    vfs &&
    typeof vfs.existsSync === 'function' &&
    (vfs.existsSync(PosixPath.join(cleanCwd, '.git')) ||
      vfs.existsSync(PosixPath.join(cleanCwd, '.git/HEAD')) ||
      vfs.existsSync('/workspace/.git') ||
      vfs.existsSync('/workspace/.git/HEAD'))
  );

  const isInitialized = Boolean(options.gitInitialized === true || hasDotGit);
  const detectedBranch = hasDotGit ? parseGitHeadBranch(vfs, cleanCwd) : null;
  const initialBranch = detectedBranch || 'main';
  const initialFiles = isInitialized ? snapshotWorktree(vfs, cleanCwd) : {};
  const resolveContent = createShellVfsContentResolver(vfs, cleanCwd);
  const checkInitialized = (root) => {
    const targetRoot = root || cleanCwd;
    return Boolean(
      vfs &&
      typeof vfs.existsSync === 'function' &&
      (vfs.existsSync(PosixPath.join(targetRoot, '.git')) ||
        vfs.existsSync(PosixPath.join(targetRoot, '.git/HEAD')))
    );
  };

  const scmMod = getScmModule();
  if (scmMod && typeof scmMod.createGitState === 'function') {
    const gs = scmMod.createGitState(initialFiles, initialBranch, {
      initialized: isInitialized,
      repoRoot: cleanCwd,
      resolveContent,
      checkInitialized
    });
    gs.branches = new Set([initialBranch]);
    return gs;
  }

  const headFiles = isInitialized ? initialFiles : {};
  const headCommit = isInitialized ? computeGitShortHash(JSON.stringify(headFiles) + ':init') : '';
  const initTs = Date.now();
  const commits = isInitialized
    ? [
        {
          hash: headCommit,
          author: 'CodeLab Developer <dev@codelab.internal>',
          date: new Date(initTs).toUTCString(),
          timestamp: initTs,
          message: 'Initial commit',
          files: Object.assign({}, headFiles)
        }
      ]
    : [];
  const stagedMap = new Map();
  return {
    initialized: isInitialized,
    repoRoot: cleanCwd,
    branch: initialBranch,
    branches: new Set([initialBranch]),
    headCommit,
    headFiles,
    headSnapshot: headFiles,
    staged: stagedMap,
    stagedFiles: stagedMap,
    commits,
    remoteUrl: null,
    remotes: {}
  };
}

const BINARY_OR_HEAVY_EXT_RE =
  /\.(png|jpg|jpeg|gif|webp|ico|bmp|tiff|woff|woff2|ttf|eot|otf|mp3|mp4|wav|ogg|webm|avi|mov|pdf|zip|tar|gz|tgz|bz2|7z|rar|exe|dll|so|dylib|wasm|pyc|pyo|class|jar|war|ear|bin|dat|iso|dmg|pkg|deb|rpm|o|a|lib|DS_Store)$/i;

function scoreRepoFilePriority(relPath) {
  const lower = relPath.toLowerCase();
  const base = PosixPath.basename(lower);
  const depth = relPath.split('/').length;
  if (
    base === 'readme.md' ||
    base === 'package.json' ||
    base === 'cargo.toml' ||
    base === 'go.mod' ||
    base === 'pyproject.toml'
  )
    return 0;
  if (depth === 1 && /\.(js|ts|jsx|tsx|mjs|cjs|py|go|rs|json|md|yml|yaml|toml|sh)$/.test(lower))
    return 1;
  if (lower.startsWith('src/') || lower.startsWith('lib/') || lower.startsWith('app/'))
    return 2 + depth * 0.1;
  if (lower.startsWith('test/') || lower.startsWith('tests/') || lower.startsWith('examples/'))
    return 5 + depth * 0.1;
  return 10 + depth * 0.1;
}

async function _cloneGitHubRepository(repoInput, vfs, options: any = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  if (onProgress) {
    onProgress({ phase: 'connecting', message: `Connecting to repository '${repoInput}'...` });
  }
  const parsed = parseGitHubRepoUrl(repoInput);
  if (!parsed) {
    throw new GitHubCloneError(
      'INVALID_URL',
      `fatal: repository '${repoInput}' does not exist or is not a valid GitHub repository URL`,
      { repo: String(repoInput || '') }
    );
  }
  if (!vfs) {
    throw new Error('fatal: virtual filesystem (vfs) is required to clone repository');
  }

  const fetchFn =
    options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!fetchFn) {
    throw new Error('fatal: global fetch API is unavailable in this environment');
  }

  const targetDir = PosixPath.normalize(options.targetDir || '/workspace');
  const maxFiles = options.maxFiles || 250;
  const maxFileSize = options.maxFileSize || 512 * 1024;
  const DEFAULT_CLONE_CONCURRENCY = 12;
  const MAX_CLONE_CONCURRENCY = 64;
  const rawConcurrency = options.concurrency;
  const concurrency =
    typeof rawConcurrency === 'number' && Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.min(MAX_CLONE_CONCURRENCY, Math.floor(rawConcurrency))
      : DEFAULT_CLONE_CONCURRENCY;
  const authToken = typeof options.token === 'string' ? options.token.trim() : '';
  const requestedBranch = options.branch || parsed.commitSha || parsed.branch || null;
  const { owner, repo } = parsed;
  let cloneOwner = owner;
  let cloneRepo = repo;

  const apiHeaders: Record<string, string> = { Accept: 'application/vnd.github.v3+json' };
  if (authToken) {
    apiHeaders.Authorization = `Bearer ${authToken}`;
  }

  const signal = options.signal || null;
  const isAbortErr = (err) =>
    Boolean(
      (signal && signal.aborted) || (err && (err.name === 'AbortError' || err.code === 'ABORTED'))
    );
  const throwIfAborted = () => {
    if (signal && signal.aborted) {
      throw new GitHubCloneError('ABORTED', 'fatal: clone cancelled (SIGINT)', {
        repo: `${owner}/${repo}`
      });
    }
  };
  throwIfAborted();

  const classifyGitHubResponse = async (res, contextKind, refName) => {
    const status = res ? res.status : null;
    if (status === 404) {
      if (contextKind === 'branch') {
        return new GitHubCloneError(
          'BRANCH_NOT_FOUND',
          `Branch or ref '${refName}' was not found in repository '${cloneOwner}/${cloneRepo}' (HTTP 404).`,
          { status: 404, repo: `${cloneOwner}/${cloneRepo}` }
        );
      }
      if (contextKind === 'pull') {
        return new GitHubCloneError(
          'NOT_FOUND',
          `Pull request #${parsed.pullNumber} in '${owner}/${repo}' was not found (HTTP 404).`,
          { status: 404, repo: `${owner}/${repo}` }
        );
      }
      return new GitHubCloneError(
        'NOT_FOUND',
        `fatal: repository '${parsed.url}' not found (HTTP 404). Check the URL or provide a GitHub token if it is private.`,
        { status: 404, repo: `${cloneOwner}/${cloneRepo}` }
      );
    }
    if (status === 401 || status === 403 || status === 429) {
      return classifyGitHubApiResponse(res, {
        owner: cloneOwner,
        repo: cloneRepo,
        action: 'clone',
        refName,
        hasToken: Boolean(authToken)
      });
    }
    return null;
  };

  let resolvedBranch = requestedBranch;
  let defaultBranch = null;
  let remoteCommitSha = parsed.commitSha || null;
  let remoteTreeSha = null;
  let rawTreeEntries = null;
  let repoNotFound = false;
  let repoConfirmedExists = false;
  let apiError = null;
  let networkError = null;

  if (onProgress) {
    const targetDesc = parsed.pullNumber
      ? `${owner}/${repo}#${parsed.pullNumber}`
      : parsed.commitSha
        ? `${owner}/${repo}@${parsed.commitSha.slice(0, 7)}`
        : `${owner}/${repo}`;
    onProgress({ phase: 'metadata', message: `Fetching repository metadata for ${targetDesc}...` });
  }

  // Strategy A: GitHub REST API (inspect status & rate-limit headers before falling back to jsDelivr)
  try {
    // Resolve Pull Request head repository and ref if a /pull/<num> URL was given
    if (parsed.pullNumber) {
      throwIfAborted();
      const prRes = await fetchFn(
        `https://api.github.com/repos/${owner}/${repo}/pulls/${parsed.pullNumber}`,
        { headers: apiHeaders, signal }
      );
      if (prRes && prRes.ok) {
        const prJson = await prRes.json();
        const headRef = prJson && prJson.head && (prJson.head.ref || prJson.head.sha);
        const headSha = prJson && prJson.head && prJson.head.sha;
        const headRepoObj = prJson && prJson.head && prJson.head.repo;
        if (headRepoObj) {
          if (headRepoObj.owner && headRepoObj.owner.login) {
            cloneOwner = headRepoObj.owner.login;
          }
          if (headRepoObj.name) {
            cloneRepo = headRepoObj.name;
          }
        }
        resolvedBranch = options.branch || headRef || headSha || resolvedBranch;
        if (headSha) remoteCommitSha = String(headSha);
        repoConfirmedExists = true;
      } else if (prRes) {
        const classified = await classifyGitHubResponse(prRes, 'pull', `#${parsed.pullNumber}`);
        if (classified) {
          apiError = classified;
          if (classified.code === 'NOT_FOUND' || classified.code === 'PRIVATE_OR_UNAUTHORIZED') {
            repoNotFound = true;
          }
        }
      }
    }

    if (!repoNotFound && !apiError && !resolvedBranch) {
      const metaRes = await fetchFn(`https://api.github.com/repos/${cloneOwner}/${cloneRepo}`, {
        headers: apiHeaders,
        signal
      });
      if (metaRes && metaRes.ok) {
        repoConfirmedExists = true;
        const metaJson = await metaRes.json();
        if (metaJson && metaJson.default_branch) {
          defaultBranch = metaJson.default_branch;
          resolvedBranch = metaJson.default_branch;
        }
      } else if (metaRes) {
        const classified = await classifyGitHubResponse(metaRes, 'repo', null);
        if (classified) {
          apiError = classified;
          if (classified.code === 'NOT_FOUND' || classified.code === 'PRIVATE_OR_UNAUTHORIZED') {
            repoNotFound = true;
          }
        }
      }
    }

    if (!repoNotFound && !(apiError && apiError.code !== 'RATE_LIMITED')) {
      const activeRef = resolvedBranch || requestedBranch;
      const branchCandidates = activeRef
        ? Array.from(
            new Set(
              [
                activeRef,
                !options.branch && parsed.rawTreeTail && parsed.rawTreeTail !== activeRef
                  ? parsed.rawTreeTail
                  : null
              ].filter(Boolean)
            )
          )
        : Array.from(new Set([resolvedBranch, 'main', 'master'].filter(Boolean)));

      let lastTree404Ref = null;
      for (const cand of branchCandidates) {
        throwIfAborted();
        const treeRes = await fetchFn(
          `https://api.github.com/repos/${cloneOwner}/${cloneRepo}/git/trees/${encodeURIComponent(cand)}?recursive=1`,
          { headers: apiHeaders, signal }
        );
        if (treeRes && treeRes.ok) {
          const treeJson = await treeRes.json();
          if (treeJson && Array.isArray(treeJson.tree)) {
            resolvedBranch = cand;
            if (treeJson.sha) remoteTreeSha = String(treeJson.sha);
            apiError = null;
            if (parsed.rawTreeTail && cand === parsed.rawTreeTail) {
              parsed.subpath = null;
            }
            rawTreeEntries = treeJson.tree
              .filter((item) => item && item.type === 'blob' && item.path)
              .map((item) => ({ path: item.path.replace(/^\/+/, ''), size: item.size || 0 }));
            break;
          }
        } else if (treeRes) {
          if (treeRes.status === 404) {
            lastTree404Ref = cand;
          } else {
            const classified = await classifyGitHubResponse(treeRes, 'branch', cand);
            if (classified) {
              apiError = classified;
              if (classified.code === 'PRIVATE_OR_UNAUTHORIZED') {
                repoNotFound = true;
                break;
              }
              if (classified.code === 'RATE_LIMITED') {
                break;
              }
            }
          }
        }
      }

      // If tree returned 404 for an explicit branch/commit, distinguish missing repo vs missing branch
      if (!rawTreeEntries && !apiError && lastTree404Ref) {
        if (repoConfirmedExists) {
          apiError = await classifyGitHubResponse({ status: 404 }, 'branch', lastTree404Ref);
          repoNotFound = true;
        } else {
          const checkRepoRes = await fetchFn(
            `https://api.github.com/repos/${cloneOwner}/${cloneRepo}`,
            {
              headers: apiHeaders,
              signal
            }
          );
          if (checkRepoRes && checkRepoRes.ok) {
            repoConfirmedExists = true;
            apiError = await classifyGitHubResponse({ status: 404 }, 'branch', lastTree404Ref);
            repoNotFound = true;
          } else if (checkRepoRes) {
            const classified = await classifyGitHubResponse(checkRepoRes, 'repo', null);
            if (classified) {
              apiError = classified;
              if (
                classified.code === 'NOT_FOUND' ||
                classified.code === 'PRIVATE_OR_UNAUTHORIZED'
              ) {
                repoNotFound = true;
              }
            }
          }
        }
      }
    }
  } catch (err) {
    if (isAbortErr(err)) {
      throw new GitHubCloneError('ABORTED', 'fatal: clone cancelled (SIGINT)', {
        repo: `${cloneOwner}/${cloneRepo}`,
        cause: err
      });
    }
    networkError = err;
    // Network error on api.github.com; proceed to Strategy B
    _shellLogger.debug('GitHub REST API tree fetch failed; falling back to jsDelivr.', err);
  }

  // Strategy B: jsDelivr Data API (Zero rate limits, fast global edge cache)
  // Skip jsDelivr when repo/branch is definitively not found, unauthorized/private, or PR metadata failed to resolve.
  const canTryJsDelivr =
    !rawTreeEntries && !repoNotFound && (!parsed.pullNumber || repoConfirmedExists);
  if (canTryJsDelivr) {
    try {
      const activeRef = resolvedBranch || requestedBranch;
      const branchCandidates = activeRef
        ? [activeRef]
        : Array.from(new Set([resolvedBranch, 'main', 'master'].filter(Boolean)));

      for (const cand of branchCandidates) {
        throwIfAborted();
        const flatRes = await fetchFn(
          `https://data.jsdelivr.com/v1/package/gh/${cloneOwner}/${cloneRepo}@${encodeURIComponent(cand)}/flat`,
          { signal }
        );
        if (flatRes && flatRes.ok) {
          const flatJson = await flatRes.json();
          if (flatJson && Array.isArray(flatJson.files) && flatJson.files.length > 0) {
            resolvedBranch = cand;
            apiError = null;
            networkError = null;
            rawTreeEntries = flatJson.files
              .filter((f) => f && f.name)
              .map((f) => ({ path: f.name.replace(/^\/+/, ''), size: f.size || 0 }));
            break;
          }
        }
      }
    } catch (err) {
      if (isAbortErr(err)) {
        throw new GitHubCloneError('ABORTED', 'fatal: clone cancelled (SIGINT)', {
          repo: `${cloneOwner}/${cloneRepo}`,
          cause: err
        });
      }
      if (!networkError) networkError = err;
      _shellLogger.debug('jsDelivr flat tree fetch failed.', err);
    }
  }

  if (repoNotFound || !rawTreeEntries) {
    if (apiError) {
      throw apiError;
    }
    if (
      networkError ||
      (typeof navigator !== 'undefined' && navigator && navigator.onLine === false)
    ) {
      const detailMsg = networkError && networkError.message ? ` (${networkError.message})` : '';
      throw new GitHubCloneError(
        'NETWORK_OFFLINE',
        `Repository '${cloneOwner}/${cloneRepo}' not found or could not be fetched due to a network error${detailMsg}. Check your internet connection and retry.`,
        { repo: `${cloneOwner}/${cloneRepo}`, cause: networkError }
      );
    }
    throw new GitHubCloneError(
      'NOT_FOUND',
      `fatal: repository '${parsed.url}' not found or could not be fetched`,
      { status: 404, repo: `${cloneOwner}/${cloneRepo}` }
    );
  }

  throwIfAborted();

  // Start best-effort recent commits fetch immediately once resolvedBranch is known,
  // overlapping it with file downloads instead of waiting for a serial round-trip.
  const commitsPromise = (async () => {
    try {
      const commitsRes = await fetchFn(
        `https://api.github.com/repos/${cloneOwner}/${cloneRepo}/commits?sha=${encodeURIComponent(resolvedBranch)}&per_page=10`,
        { headers: apiHeaders, signal }
      );
      if (commitsRes && commitsRes.ok) {
        const commitsJson = await commitsRes.json();
        if (Array.isArray(commitsJson) && commitsJson.length > 0) {
          if (!remoteCommitSha && commitsJson[0] && commitsJson[0].sha) {
            remoteCommitSha = String(commitsJson[0].sha);
          }
          return commitsJson.map((c, idx) => {
            const msgText =
              c.commit && c.commit.message ? String(c.commit.message).split('\n')[0] : 'Commit';
            const fallbackHash = computeGitShortHash(
              `${cloneOwner}/${cloneRepo}:${resolvedBranch}:${idx}:${msgText}`
            );
            const ts =
              c.commit && c.commit.author && c.commit.author.date
                ? Date.parse(c.commit.author.date) || Date.now()
                : Date.now();
            return {
              hash: String(c.sha || fallbackHash).slice(0, 7),
              ...(c.sha ? { remoteSha: String(c.sha) } : {}),
              author:
                c.commit && c.commit.author
                  ? `${c.commit.author.name || cloneOwner} <${c.commit.author.email || `${cloneOwner}@users.noreply.github.com`}>`
                  : `${cloneOwner} <${cloneOwner}@users.noreply.github.com>`,
              date: new Date(ts).toUTCString(),
              timestamp: ts,
              message: msgText
            };
          });
        }
      }
    } catch (err) {
      _shellLogger.debug('Optional commit history fetch skipped.', err);
    }
    return [];
  })();
  // Attach rejection handler immediately so an early abort never triggers unhandledRejection.
  commitsPromise.catch((err) => {
    _shellLogger.debug('Overlapped commit history fetch failed.', err);
  });

  // Filter subpath if specified (e.g. /tree/main/examples)
  const subPrefix = parsed.subpath ? parsed.subpath.replace(/^\/+|\/+$/g, '') + '/' : null;
  const filtered = [];
  let skippedBinary = 0;
  let skippedTooLarge = 0;
  const sampleBinary = [];
  const sampleTooLarge = [];
  const MAX_SAMPLE_PATHS = 5;

  for (const item of rawTreeEntries) {
    let destPath = item.path;
    if (subPrefix) {
      if (item.path === parsed.subpath) {
        destPath = PosixPath.basename(item.path);
      } else if (item.path.startsWith(subPrefix)) {
        destPath = item.path.slice(subPrefix.length);
      } else {
        continue;
      }
    }
    if (
      !destPath ||
      destPath.startsWith('.git/') ||
      destPath.includes('/node_modules/') ||
      destPath.startsWith('node_modules/')
    ) {
      continue;
    }
    if (BINARY_OR_HEAVY_EXT_RE.test(destPath)) {
      skippedBinary++;
      if (sampleBinary.length < MAX_SAMPLE_PATHS) sampleBinary.push(destPath);
      continue;
    }
    if (item.size && item.size > maxFileSize) {
      skippedTooLarge++;
      if (sampleTooLarge.length < MAX_SAMPLE_PATHS) sampleTooLarge.push(destPath);
      continue;
    }
    filtered.push({
      repoPath: item.path,
      destPath,
      size: item.size || 0,
      priority: scoreRepoFilePriority(destPath)
    });
  }

  filtered.sort((a, b) => a.priority - b.priority || a.destPath.localeCompare(b.destPath));
  const selectedFiles = filtered.slice(0, maxFiles);
  const overLimitFiles = filtered.slice(maxFiles);
  const skippedOverLimit = overLimitFiles.length;
  const sampleOverLimit = overLimitFiles.slice(0, MAX_SAMPLE_PATHS).map((f) => f.destPath);
  const totalToDownload = selectedFiles.length;

  if (onProgress) {
    onProgress({
      phase: 'downloading',
      message: `Downloading files (0/${totalToDownload})...`,
      loaded: 0,
      total: totalToDownload
    });
  }

  if (!vfs.existsSync(targetDir)) {
    vfs.mkdirSync(targetDir, { recursive: true });
  }

  const downloadedTexts: Array<string | null> = new Array(selectedFiles.length).fill(null);
  const postDownloadTooLarge: boolean[] = new Array(selectedFiles.length).fill(false);
  let filesWritten = 0;
  let totalBytes = 0;
  const rawFetchInit = authToken
    ? { headers: { Authorization: `Bearer ${authToken}` }, signal }
    : { signal };

  const downloadQueue = selectedFiles.map((entry, index) => ({ entry, index }));
  try {
    await drainDynamicQueue(downloadQueue, concurrency, async ({ entry, index }) => {
      throwIfAborted();
      const encodedPath = entry.repoPath.split('/').map(encodeURIComponent).join('/');
      const rawUrl = `https://raw.githubusercontent.com/${cloneOwner}/${cloneRepo}/${encodeURIComponent(resolvedBranch)}/${encodedPath}`;
      const cdnUrl = `https://cdn.jsdelivr.net/gh/${cloneOwner}/${cloneRepo}@${encodeURIComponent(resolvedBranch)}/${encodedPath}`;

      let text = null;
      try {
        const r1 = await fetchFn(rawUrl, rawFetchInit);
        if (r1 && r1.ok) {
          text = await r1.text();
        }
      } catch (err) {
        if (isAbortErr(err)) throw err;
      }

      if (text === null && !authToken) {
        throwIfAborted();
        try {
          const r2 = await fetchFn(cdnUrl, { signal });
          if (r2 && r2.ok) {
            text = await r2.text();
          }
        } catch (err) {
          if (isAbortErr(err)) throw err;
        }
      }

      throwIfAborted();

      if (text !== null && text.length > maxFileSize) {
        skippedTooLarge++;
        postDownloadTooLarge[index] = true;
        return;
      }

      if (text !== null) {
        const absPath = PosixPath.join(targetDir, entry.destPath);
        const parentDir = PosixPath.dirname(absPath);
        if (!vfs.existsSync(parentDir)) {
          vfs.mkdirSync(parentDir, { recursive: true });
        }
        vfs.writeFileSync(absPath, text);
        downloadedTexts[index] = text;
        filesWritten++;
        totalBytes += text.length;
        if (onProgress) {
          onProgress({
            phase: 'downloading',
            message: `Downloading files (${filesWritten}/${totalToDownload}): ${entry.destPath}`,
            loaded: filesWritten,
            total: totalToDownload
          });
        }
        if (typeof options.onFile === 'function') {
          options.onFile(absPath, text, entry.destPath);
        }
      }
    });
  } catch (err) {
    if (isAbortErr(err)) {
      throw err instanceof GitHubCloneError
        ? err
        : new GitHubCloneError('ABORTED', 'fatal: clone cancelled (SIGINT)', {
            repo: `${cloneOwner}/${cloneRepo}`,
            cause: err
          });
    }
    throw err;
  }

  throwIfAborted();

  // Reconstruct headSnapshot and post-download too-large samples in deterministic
  // priority-sorted selectedFiles order regardless of worker completion order.
  const headSnapshot: Record<string, string> = {};
  for (let i = 0; i < selectedFiles.length; i++) {
    const content = downloadedTexts[i];
    if (content !== null) {
      headSnapshot[selectedFiles[i].destPath] = content;
    } else if (postDownloadTooLarge[i] && sampleTooLarge.length < MAX_SAMPLE_PATHS) {
      sampleTooLarge.push(selectedFiles[i].destPath);
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'mounting',
      message: `Mounting files and writing Git metadata into ${targetDir}...`,
      loaded: filesWritten,
      total: totalToDownload
    });
  }

  // Write .git metadata inside targetDir (NEVER write auth tokens into .git/config)
  const gitDir = PosixPath.join(targetDir, '.git');
  if (!vfs.existsSync(gitDir)) {
    vfs.mkdirSync(gitDir, { recursive: true });
  }
  vfs.writeFileSync(PosixPath.join(gitDir, 'HEAD'), `ref: refs/heads/${resolvedBranch}\n`);
  vfs.writeFileSync(
    PosixPath.join(gitDir, 'config'),
    `[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n[remote "origin"]\n\turl = ${parsed.url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "${resolvedBranch}"]\n\tremote = origin\n\tmerge = refs/heads/${resolvedBranch}\n`
  );

  // Await overlapped best-effort recent commits fetch
  let commits = await commitsPromise;
  throwIfAborted();

  if (commits.length === 0) {
    const cloneTs = Date.now();
    const cloneHash = computeGitShortHash(
      `${cloneOwner}/${cloneRepo}:${resolvedBranch}:${filesWritten}`
    );
    commits = [
      {
        hash: cloneHash,
        author: `${cloneOwner} <${cloneOwner}@users.noreply.github.com>`,
        date: new Date(cloneTs).toUTCString(),
        timestamp: cloneTs,
        message: `Clone ${cloneOwner}/${cloneRepo} (${resolvedBranch})`
      }
    ];
  }

  const totalSkipped = skippedBinary + skippedTooLarge + skippedOverLimit;
  const truncation = {
    truncated: totalSkipped > 0,
    totalSkipped,
    skippedBinary,
    skippedTooLarge,
    skippedOverLimit,
    maxFiles,
    maxFileSize,
    samplePaths: {
      binary: sampleBinary,
      tooLarge: sampleTooLarge,
      overLimit: sampleOverLimit
    }
  };

  if (onProgress) {
    onProgress({
      phase: 'ready',
      message: `Repository cloned successfully (${filesWritten} files).`,
      loaded: filesWritten,
      total: totalToDownload,
      truncation
    });
  }

  return {
    owner: cloneOwner,
    repo: cloneRepo,
    branch: resolvedBranch,
    defaultBranch: defaultBranch || resolvedBranch,
    remoteCommitSha,
    remoteTreeSha,
    url: parsed.url,
    targetDir,
    count: filesWritten,
    fileCount: filesWritten,
    filesWritten,
    totalBytes,
    commits,
    headSnapshot,
    truncation
  };
}

// Public wrapper: guarantee an `error` progress event when the clone fails
// for any reason (invalid URL, missing vfs, fetch rejection, abort, ...).
async function cloneGitHubRepository(repoInput, vfs, options: any = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  try {
    return await _cloneGitHubRepository(repoInput, vfs, options);
  } catch (err) {
    if (onProgress) {
      onProgress({
        phase: 'error',
        message: err && err.message ? err.message : String(err),
        ...(err && err.code ? { code: err.code } : {})
      });
    }
    throw err;
  }
}

function resolveGitHubRemoteFromState(gitState: any, explicitRemote?: string | null) {
  let remoteUrl = '';
  if (explicitRemote && typeof explicitRemote === 'string') {
    const trimmed = explicitRemote.trim();
    if (gitState && gitState.remotes && gitState.remotes[trimmed]) {
      remoteUrl = gitState.remotes[trimmed];
    } else {
      remoteUrl = trimmed;
    }
  } else if (gitState) {
    remoteUrl = gitState.remoteUrl || (gitState.remotes && gitState.remotes.origin) || '';
  }
  if (!remoteUrl) {
    throw new GitHubCloneError('NOT_FOUND', 'fatal: No remote repository specified.');
  }
  const parsed = parseGitHubRepoUrl(remoteUrl);
  if (!parsed) {
    throw new GitHubCloneError(
      'NON_GITHUB_REMOTE',
      `fatal: remote '${remoteUrl}' is not a GitHub repository. Browser-native fetch, pull, push, and pull requests only support GitHub (github.com) remotes.`,
      { repo: remoteUrl }
    );
  }
  return { owner: parsed.owner, repo: parsed.repo, remoteUrl: parsed.url, parsed };
}

function countLocalCommitsAhead(gitState: any, baseSha: string | null | undefined): number {
  const commits = gitState && Array.isArray(gitState.commits) ? gitState.commits : [];
  if (commits.length === 0) return 0;
  if (!baseSha) return commits.length;
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    if (!c) continue;
    if (c.remoteSha && c.remoteSha === baseSha) return i;
    if (c.hash && baseSha.startsWith(String(c.hash))) return i;
  }
  return commits.length;
}

function initGitHubRemoteCtx(
  gitState: any,
  options: any,
  action: 'fetch' | 'pull' | 'push' | 'pr',
  requireToken: boolean
) {
  const { owner, repo, remoteUrl } = resolveGitHubRemoteFromState(gitState, options.remote);
  const token =
    typeof options.token === 'string' && options.token.trim()
      ? options.token.trim()
      : getGitHubToken();
  if (requireToken && !token) {
    throw new GitHubCloneError(
      'TOKEN_REQUIRED',
      `fatal: GitHub Personal Access Token required for '${owner}/${repo}'. Connect a GitHub PAT in the Source Control sidebar.`,
      { status: 401, repo: `${owner}/${repo}` }
    );
  }
  const fetchFn =
    options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  if (!fetchFn) {
    throw new Error('fatal: global fetch API is unavailable in this environment');
  }
  const branch = String(options.branch || (gitState && gitState.branch) || 'main').trim();
  const signal = options.signal || null;
  const apiBase = `https://api.github.com/repos/${owner}/${repo}`;
  const apiHeaders: Record<string, string> = { Accept: 'application/vnd.github.v3+json' };
  if (token) apiHeaders.Authorization = `Bearer ${token}`;
  if (action === 'push' || action === 'pr') apiHeaders['Content-Type'] = 'application/json';
  const errCtx = { owner, repo, action, refName: branch, hasToken: Boolean(token) };
  return { owner, repo, remoteUrl, token, fetchFn, branch, signal, apiBase, apiHeaders, errCtx };
}

const DEFAULT_PULL_BLOB_CONCURRENCY = 8;
const DEFAULT_PUSH_BLOB_CONCURRENCY = 6;
const MAX_GITHUB_BLOB_CONCURRENCY = 16;

function resolveGitHubBlobConcurrency(rawConcurrency: unknown, defaultLimit: number): number {
  return typeof rawConcurrency === 'number' &&
    Number.isFinite(rawConcurrency) &&
    rawConcurrency >= 1
    ? Math.min(MAX_GITHUB_BLOB_CONCURRENCY, Math.floor(rawConcurrency))
    : defaultLimit;
}

function createLinkedAbortController(parentSignal: AbortSignal | null | undefined) {
  const controller = new AbortController();
  let onParentAbort: (() => void) | null = null;
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      onParentAbort = () => controller.abort(parentSignal.reason);
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const cleanup = () => {
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener('abort', onParentAbort);
      onParentAbort = null;
    }
  };
  return { controller, signal: controller.signal, cleanup };
}

async function fetchGitHubRemote(gitState: any, options: any = {}) {
  const { owner, repo, remoteUrl, fetchFn, branch, signal, apiBase, apiHeaders, errCtx } =
    initGitHubRemoteCtx(gitState, options, 'fetch', false);

  let refRes;
  try {
    refRes = await fetchFn(`${apiBase}/git/ref/heads/${encodeGitRefPath(branch)}`, {
      headers: apiHeaders,
      signal
    });
  } catch (err) {
    if (signal && signal.aborted) {
      throw new GitHubCloneError('ABORTED', 'fatal: fetch cancelled (SIGINT)', {
        repo: `${owner}/${repo}`,
        cause: err
      });
    }
    throw new GitHubCloneError(
      'NETWORK_OFFLINE',
      `Unable to reach GitHub while fetching '${owner}/${repo}': ${err && err.message ? err.message : String(err)}`,
      { repo: `${owner}/${repo}`, cause: err }
    );
  }

  const baseSha =
    gitState && gitState.remoteBaseCommitSha ? String(gitState.remoteBaseCommitSha) : null;
  const ahead = countLocalCommitsAhead(gitState, baseSha);

  if (refRes && refRes.status === 404) {
    const tracking = {
      branch,
      ahead,
      behind: 0,
      remoteSha: null,
      unpublished: true,
      status: 'unpublished',
      fetchedAt: Date.now()
    };
    if (gitState) gitState.remoteTracking = tracking;
    return {
      owner,
      repo,
      remoteUrl,
      branch,
      remoteSha: null,
      ahead,
      behind: 0,
      unpublished: true,
      status: 'unpublished',
      compareFiles: [],
      compareCommits: []
    };
  }

  if (!refRes || !refRes.ok) {
    throw await classifyGitHubApiResponse(refRes, errCtx);
  }

  const refJson = await refRes.json();
  const remoteSha = refJson?.object?.sha ? String(refJson.object.sha) : null;
  if (gitState && remoteSha) {
    gitState.remoteBranchTips = gitState.remoteBranchTips || {};
    gitState.remoteBranchTips[branch] = remoteSha;
  }

  let behind = 0;
  let compareFiles: any[] = [];
  let compareCommits: any[] = [];

  if (remoteSha && baseSha && remoteSha !== baseSha) {
    const cmpRes = await fetchFn(
      `${apiBase}/compare/${encodeURIComponent(baseSha)}...${encodeURIComponent(remoteSha)}`,
      { headers: apiHeaders, signal }
    );
    if (cmpRes && cmpRes.ok) {
      const cmpJson = await cmpRes.json();
      behind = Number((cmpJson && cmpJson.ahead_by) || 0);
      if (Array.isArray(cmpJson && cmpJson.files)) compareFiles = cmpJson.files;
      if (Array.isArray(cmpJson && cmpJson.commits)) compareCommits = cmpJson.commits;
    } else if (cmpRes && cmpRes.status !== 404) {
      throw await classifyGitHubApiResponse(cmpRes, errCtx);
    } else {
      behind = 1;
    }
  }

  const status =
    ahead > 0 && behind > 0
      ? 'diverged'
      : behind > 0
        ? 'behind'
        : ahead > 0
          ? 'ahead'
          : 'identical';
  if (gitState) {
    gitState.remoteTracking = {
      branch,
      ahead,
      behind,
      remoteSha,
      unpublished: false,
      status,
      fetchedAt: Date.now()
    };
  }

  return {
    owner,
    repo,
    remoteUrl,
    branch,
    remoteSha,
    ahead,
    behind,
    unpublished: false,
    status,
    compareFiles,
    compareCommits
  };
}

async function pullGitHubRemote(gitState: any, vfs: any, options: any = {}) {
  if (!vfs) throw new Error('fatal: virtual filesystem (vfs) is required to pull');
  const fetchRes = await fetchGitHubRemote(gitState, options);
  const { owner, repo, remoteUrl, branch, remoteSha } = fetchRes;
  if (fetchRes.unpublished || !remoteSha) {
    throw new GitHubCloneError(
      'BRANCH_NOT_FOUND',
      `Remote branch '${branch}' does not exist on '${owner}/${repo}'. Push or publish the branch first.`,
      { status: 404, repo: `${owner}/${repo}` }
    );
  }
  const baseSha = gitState?.remoteBaseCommitSha ? String(gitState.remoteBaseCommitSha) : null;
  if (baseSha && remoteSha === baseSha && fetchRes.behind === 0) {
    return {
      status: 'up-to-date',
      owner,
      repo,
      remoteUrl,
      branch,
      remoteSha,
      updatedFiles: [],
      removedFiles: [],
      skippedFiles: [],
      ahead: fetchRes.ahead,
      behind: 0
    };
  }

  const { token, fetchFn, signal, apiBase, apiHeaders, errCtx } = initGitHubRemoteCtx(
    gitState,
    options,
    'pull',
    false
  );
  const maxFileSize = options.maxFileSize || 512 * 1024;
  const concurrency = resolveGitHubBlobConcurrency(
    options.concurrency,
    DEFAULT_PULL_BLOB_CONCURRENCY
  );

  let remoteTreeSha = null;
  let remoteCommitMeta: any = null;
  try {
    const cRes = await fetchFn(`${apiBase}/git/commits/${encodeURIComponent(remoteSha)}`, {
      headers: apiHeaders,
      signal
    });
    if (cRes && cRes.ok) {
      remoteCommitMeta = await cRes.json();
      if (remoteCommitMeta?.tree?.sha) remoteTreeSha = String(remoteCommitMeta.tree.sha);
    }
  } catch (err) {
    _shellLogger.debug('Optional remote commit metadata fetch skipped during pull.', err);
  }

  const repoRoot = PosixPath.normalize(options.targetDir || gitState?.repoRoot || '/workspace');
  const headFiles = Object.assign({}, gitState?.headFiles || gitState?.headSnapshot || {});
  let changeEntries: Array<{
    filename: string;
    status: string;
    sha?: string;
    previous_filename?: string;
  }> = [];

  if (Array.isArray(fetchRes.compareFiles) && fetchRes.compareFiles.length > 0) {
    changeEntries = fetchRes.compareFiles
      .filter((f: any) => f && f.filename)
      .map((f: any) => ({
        filename: String(f.filename).replace(/^\/+/, ''),
        status: String(f.status || 'modified'),
        sha: f.sha ? String(f.sha) : undefined,
        previous_filename: f.previous_filename
          ? String(f.previous_filename).replace(/^\/+/, '')
          : undefined
      }));
  } else if (!baseSha) {
    const treeJson = await ghApiJson(
      fetchFn,
      `${apiBase}/git/trees/${encodeURIComponent(remoteTreeSha || remoteSha)}?recursive=1`,
      { headers: apiHeaders, signal },
      errCtx
    );
    if (treeJson?.sha && !remoteTreeSha) remoteTreeSha = String(treeJson.sha);
    const remoteBlobPaths = new Set<string>();
    for (const item of Array.isArray(treeJson?.tree) ? treeJson.tree : []) {
      if (!item || item.type !== 'blob' || !item.path) continue;
      const rel = String(item.path).replace(/^\/+/, '');
      if (
        !rel ||
        rel.startsWith('.git/') ||
        rel.startsWith('node_modules/') ||
        rel.includes('/node_modules/')
      ) {
        continue;
      }
      remoteBlobPaths.add(rel);
      changeEntries.push({
        filename: rel,
        status: Object.hasOwn(headFiles, rel) ? 'modified' : 'added',
        sha: item.sha ? String(item.sha) : undefined
      });
    }
    for (const existingPath of Object.keys(headFiles)) {
      if (!remoteBlobPaths.has(existingPath)) {
        changeEntries.push({ filename: existingPath, status: 'removed' });
      }
    }
  }

  // Abort safely if any incoming remote change conflicts with dirty local or staged files
  const liveFiles = snapshotWorktree(vfs, repoRoot);
  const stagedMap = gitState?.staged instanceof Map ? gitState.staged : new Map<string, any>();
  const touchedPaths = new Set<string>();
  for (const entry of changeEntries) {
    touchedPaths.add(entry.filename);
    if (entry.previous_filename) touchedPaths.add(entry.previous_filename);
  }
  const conflicts: string[] = [];
  for (const rel of touchedPaths) {
    const inHead = Object.hasOwn(headFiles, rel);
    const inLive = Object.hasOwn(liveFiles, rel);
    if (
      stagedMap.has(rel) ||
      (inHead && (!inLive || liveFiles[rel] !== headFiles[rel])) ||
      (!inHead && inLive)
    ) {
      conflicts.push(rel);
    }
  }
  if (conflicts.length > 0) {
    conflicts.sort();
    throw new GitHubCloneError(
      'DIRTY_WORKTREE',
      `error: Your local changes to the following files would be overwritten by pull:\n\t${conflicts.join('\n\t')}\nPlease commit your changes or stash them before you pull.`,
      { repo: `${owner}/${repo}` }
    );
  }

  const updatedFiles: string[] = [];
  const removedFiles: string[] = [];
  const skippedFiles: string[] = [];
  const downloadedMap: Record<string, string> = {};
  const toDelete = new Set<string>();

  type PullBlobOutcome = { kind: 'skipped' | 'downloaded'; rel: string; content?: string };
  const entryOutcomes: Array<PullBlobOutcome | null> = new Array(changeEntries.length).fill(null);
  const fetchQueue: Array<{
    entry: {
      filename: string;
      status: string;
      sha?: string;
      previous_filename?: string;
    };
    rel: string;
    index: number;
  }> = [];

  for (let i = 0; i < changeEntries.length; i++) {
    const entry = changeEntries[i];
    if (entry.status === 'removed') {
      toDelete.add(entry.filename);
      continue;
    }
    if (entry.status === 'renamed' && entry.previous_filename) {
      toDelete.add(entry.previous_filename);
    }
    const rel = entry.filename;
    if (
      !rel ||
      rel.startsWith('.git/') ||
      rel.startsWith('node_modules/') ||
      rel.includes('/node_modules/')
    ) {
      continue;
    }
    if (BINARY_OR_HEAVY_EXT_RE.test(rel)) {
      entryOutcomes[i] = { kind: 'skipped', rel };
      continue;
    }
    fetchQueue.push({ entry, rel, index: i });
  }

  const throwIfPullAborted = (cause?: unknown) => {
    if (signal && signal.aborted) {
      throw new GitHubCloneError('ABORTED', 'fatal: pull cancelled (SIGINT)', {
        repo: `${owner}/${repo}`,
        cause
      });
    }
  };
  throwIfPullAborted();

  if (fetchQueue.length > 0) {
    const blobAbort = createLinkedAbortController(signal);
    const blobSignal = blobAbort.signal;
    let firstError: any = null;
    try {
      await drainDynamicQueue(fetchQueue, concurrency, async ({ entry, rel, index }) => {
        throwIfPullAborted();
        if (blobSignal.aborted) return;
        try {
          let content: string | null = null;
          if (entry.sha) {
            const blobRes = await fetchFn(`${apiBase}/git/blobs/${encodeURIComponent(entry.sha)}`, {
              headers: apiHeaders,
              signal: blobSignal
            });
            throwIfPullAborted();
            if (blobSignal.aborted) return;
            if (blobRes && blobRes.ok) {
              const blobJson = await blobRes.json();
              if (typeof blobJson?.size === 'number' && blobJson.size > maxFileSize) {
                entryOutcomes[index] = { kind: 'skipped', rel };
                return;
              }
              if (typeof blobJson?.content === 'string') {
                content =
                  blobJson.encoding === 'base64'
                    ? decodeBase64Utf8(blobJson.content)
                    : String(blobJson.content);
              }
            } else if (blobRes && blobRes.status !== 404) {
              throw await classifyGitHubApiResponse(blobRes, errCtx);
            }
          }
          if (content === null) {
            throwIfPullAborted();
            if (blobSignal.aborted) return;
            const encodedPath = rel.split('/').map(encodeURIComponent).join('/');
            const rawRes = await fetchFn(
              `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(remoteSha)}/${encodedPath}`,
              token
                ? { headers: { Authorization: `Bearer ${token}` }, signal: blobSignal }
                : { signal: blobSignal }
            );
            throwIfPullAborted();
            if (blobSignal.aborted) return;
            if (rawRes && rawRes.ok) {
              content = await rawRes.text();
            } else if (rawRes && rawRes.status !== 404) {
              throw await classifyGitHubApiResponse(rawRes, errCtx);
            }
          }
          if (content !== null) {
            if (content.length > maxFileSize) {
              entryOutcomes[index] = { kind: 'skipped', rel };
              return;
            }
            entryOutcomes[index] = { kind: 'downloaded', rel, content };
          }
        } catch (err) {
          if (!firstError) firstError = err;
          if (!blobSignal.aborted) blobAbort.controller.abort(err);
          throw err;
        }
      });
    } catch (err) {
      const rootErr = firstError || err;
      if (rootErr instanceof GitHubCloneError) {
        throw rootErr;
      }
      if (
        (signal && signal.aborted) ||
        (rootErr && (rootErr.name === 'AbortError' || rootErr.code === 'ABORTED'))
      ) {
        throw new GitHubCloneError('ABORTED', 'fatal: pull cancelled (SIGINT)', {
          repo: `${owner}/${repo}`,
          cause: rootErr
        });
      }
      throw rootErr;
    } finally {
      blobAbort.cleanup();
    }
  }

  throwIfPullAborted();

  for (let i = 0; i < entryOutcomes.length; i++) {
    const outcome = entryOutcomes[i];
    if (!outcome) continue;
    if (outcome.kind === 'skipped') {
      skippedFiles.push(outcome.rel);
    } else if (outcome.kind === 'downloaded' && typeof outcome.content === 'string') {
      downloadedMap[outcome.rel] = outcome.content;
    }
  }

  const isDiverged = fetchRes.ahead > 0 && fetchRes.behind > 0;
  if (isDiverged) {
    const scmMod = getScmModule();
    if (!scmMod || typeof scmMod.merge3WayFileSnapshots !== 'function') {
      throw new Error('fatal: SCM 3-way merge engine is unavailable for diverged pull');
    }

    const baseFiles: Record<string, string> = Object.assign({}, gitState?.remoteBaseFiles || {});
    const remoteFiles: Record<string, string> = Object.assign({}, baseFiles);
    for (const rel of toDelete) {
      if (
        !rel ||
        rel.startsWith('.git/') ||
        rel.startsWith('node_modules/') ||
        rel.includes('/node_modules/') ||
        BINARY_OR_HEAVY_EXT_RE.test(rel)
      ) {
        continue;
      }
      delete remoteFiles[rel];
    }
    for (const [rel, text] of Object.entries(downloadedMap)) {
      remoteFiles[rel] = text;
    }

    const theirsLabel = `origin/${branch}`;
    const { mergedFiles, conflicts: mergeConflicts } = scmMod.merge3WayFileSnapshots(
      baseFiles,
      headFiles,
      remoteFiles,
      theirsLabel
    );

    for (const rel of Object.keys(headFiles)) {
      if (!Object.hasOwn(mergedFiles, rel)) {
        const absPath = PosixPath.join(repoRoot, rel);
        if (typeof vfs.rmSync === 'function') vfs.rmSync(absPath, { force: true });
        else if (typeof vfs.unlinkSync === 'function' && vfs.existsSync?.(absPath))
          vfs.unlinkSync(absPath);
        removedFiles.push(rel);
        if (typeof options.onDelete === 'function') options.onDelete(absPath, rel);
      }
    }

    for (const [rel, text] of Object.entries(mergedFiles)) {
      if (Object.hasOwn(headFiles, rel) && headFiles[rel] === text) {
        continue;
      }
      const absPath = PosixPath.join(repoRoot, rel);
      const parentDir = PosixPath.dirname(absPath);
      if (parentDir && vfs.existsSync && !vfs.existsSync(parentDir)) {
        vfs.mkdirSync(parentDir, { recursive: true });
      }
      vfs.writeFileSync(absPath, text);
      updatedFiles.push(rel);
      if (typeof options.onFile === 'function') options.onFile(absPath, text, rel);
    }

    if (gitState) {
      gitState.remoteBaseFiles = remoteFiles;
      gitState.remoteBaseCommitSha = remoteSha;
      gitState.remoteBranchTips = gitState.remoteBranchTips || {};
      gitState.remoteBranchTips[branch] = remoteSha;
      if (remoteTreeSha) {
        gitState.remoteBaseTreeSha = remoteTreeSha;
        gitState.remoteBranchTrees = gitState.remoteBranchTrees || {};
        gitState.remoteBranchTrees[branch] = remoteTreeSha;
      }
    }

    if (mergeConflicts.length > 0) {
      const aheadAfterConflict = Math.max(1, fetchRes.ahead);
      if (gitState) {
        gitState.remoteTracking = {
          branch,
          ahead: aheadAfterConflict,
          behind: 0,
          remoteSha,
          unpublished: false,
          status: 'ahead',
          fetchedAt: Date.now()
        };
        if (typeof scmMod.saveBranchTip === 'function') {
          scmMod.saveBranchTip(gitState, branch);
        }
      }
      return {
        status: 'conflict',
        fastForward: false,
        owner,
        repo,
        remoteUrl,
        branch,
        remoteSha,
        remoteTreeSha,
        updatedFiles,
        removedFiles,
        skippedFiles,
        conflicts: mergeConflicts,
        ahead: aheadAfterConflict,
        behind: 0
      };
    }

    const prevHeadCommit = gitState?.headCommit || '';
    const remoteShortHash = remoteSha.slice(0, 7);
    const ts = Date.now();
    const mergeHash =
      typeof scmMod.computeShortCommitHash === 'function'
        ? scmMod.computeShortCommitHash(`${prevHeadCommit}:${remoteSha}:${ts}`)
        : remoteShortHash;
    const mergeMessage = `Merge remote-tracking branch '${theirsLabel}' into ${branch}`;
    const aheadAfterMerge = Math.max(1, fetchRes.ahead + 1);

    if (gitState) {
      const syncedHead =
        typeof scmMod.syncGitHead === 'function'
          ? scmMod.syncGitHead(gitState, mergedFiles)
          : Object.assign({}, mergedFiles);
      if (typeof scmMod.syncGitHead !== 'function') {
        gitState.headFiles = syncedHead;
        gitState.headSnapshot = syncedHead;
      }
      if (!Array.isArray(gitState.commits)) gitState.commits = [];
      gitState.commits.unshift({
        hash: mergeHash,
        author: 'CodeLab Developer <dev@codelab.internal>',
        date: new Date(ts).toUTCString(),
        timestamp: ts,
        message: mergeMessage,
        files: { ...syncedHead },
        parents: [prevHeadCommit, remoteShortHash].filter(Boolean)
      });
      gitState.headCommit = mergeHash;
      gitState.remoteTracking = {
        branch,
        ahead: aheadAfterMerge,
        behind: 0,
        remoteSha,
        unpublished: false,
        status: 'ahead',
        fetchedAt: Date.now()
      };
      if (typeof scmMod.saveBranchTip === 'function') {
        scmMod.saveBranchTip(gitState, branch);
      }
    }

    return {
      status: 'merged',
      fastForward: false,
      owner,
      repo,
      remoteUrl,
      branch,
      remoteSha,
      remoteTreeSha,
      commitHash: mergeHash,
      updatedFiles,
      removedFiles,
      skippedFiles,
      conflicts: [],
      ahead: aheadAfterMerge,
      behind: 0
    };
  }

  const nextHeadFiles = Object.assign({}, headFiles);
  const nextBaseFiles = Object.assign({}, gitState?.remoteBaseFiles || headFiles);

  for (const rel of toDelete) {
    const absPath = PosixPath.join(repoRoot, rel);
    if (typeof vfs.rmSync === 'function') vfs.rmSync(absPath, { force: true });
    else if (typeof vfs.unlinkSync === 'function' && vfs.existsSync?.(absPath))
      vfs.unlinkSync(absPath);
    delete nextHeadFiles[rel];
    delete nextBaseFiles[rel];
    removedFiles.push(rel);
    if (typeof options.onDelete === 'function') options.onDelete(absPath, rel);
  }

  for (const [rel, text] of Object.entries(downloadedMap)) {
    const absPath = PosixPath.join(repoRoot, rel);
    const parentDir = PosixPath.dirname(absPath);
    if (parentDir && vfs.existsSync && !vfs.existsSync(parentDir)) {
      vfs.mkdirSync(parentDir, { recursive: true });
    }
    vfs.writeFileSync(absPath, text);
    nextHeadFiles[rel] = text;
    nextBaseFiles[rel] = text;
    updatedFiles.push(rel);
    if (typeof options.onFile === 'function') options.onFile(absPath, text, rel);
  }

  if (gitState) {
    gitState.headFiles = nextHeadFiles;
    gitState.headSnapshot = nextHeadFiles;
    gitState.remoteBaseFiles = nextBaseFiles;
    gitState.remoteBaseCommitSha = remoteSha;
    gitState.remoteBranchTips = gitState.remoteBranchTips || {};
    gitState.remoteBranchTips[branch] = remoteSha;
    if (remoteTreeSha) {
      gitState.remoteBaseTreeSha = remoteTreeSha;
      gitState.remoteBranchTrees = gitState.remoteBranchTrees || {};
      gitState.remoteBranchTrees[branch] = remoteTreeSha;
    }
    const shortHash = remoteSha.slice(0, 7);
    if (!Array.isArray(gitState.commits)) gitState.commits = [];
    if (
      !gitState.commits.some((c: any) => c && (c.remoteSha === remoteSha || c.hash === shortHash))
    ) {
      const msgText =
        (remoteCommitMeta?.message ? String(remoteCommitMeta.message).split('\n')[0] : null) ||
        (fetchRes.compareCommits?.[fetchRes.compareCommits.length - 1]?.commit?.message
          ? String(
              fetchRes.compareCommits[fetchRes.compareCommits.length - 1].commit.message
            ).split('\n')[0]
          : `Pull ${owner}/${repo} (${branch})`);
      const ts = remoteCommitMeta?.author?.date
        ? Date.parse(remoteCommitMeta.author.date) || Date.now()
        : Date.now();
      const authorStr = remoteCommitMeta?.author
        ? `${remoteCommitMeta.author.name || owner} <${remoteCommitMeta.author.email || `${owner}@users.noreply.github.com`}>`
        : `${owner} <${owner}@users.noreply.github.com>`;
      gitState.commits.unshift({
        hash: shortHash,
        remoteSha,
        author: authorStr,
        date: new Date(ts).toUTCString(),
        timestamp: ts,
        message: msgText,
        files: Object.freeze({ ...nextHeadFiles })
      });
    }
    gitState.headCommit = shortHash;
    gitState.remoteTracking = {
      branch,
      ahead: 0,
      behind: 0,
      remoteSha,
      unpublished: false,
      status: 'identical',
      fetchedAt: Date.now()
    };
    const scmMod = getScmModule();
    if (scmMod && typeof scmMod.saveBranchTip === 'function')
      scmMod.saveBranchTip(gitState, branch);
  }

  return {
    status: 'updated',
    fastForward: true,
    owner,
    repo,
    remoteUrl,
    branch,
    remoteSha,
    remoteTreeSha,
    updatedFiles,
    removedFiles,
    skippedFiles,
    conflicts: [],
    ahead: 0,
    behind: 0
  };
}

async function ghApiJson(
  fetchFn: any,
  url: string,
  init: any,
  errCtx: {
    owner: string;
    repo: string;
    action: 'fetch' | 'pull' | 'push' | 'pr';
    refName?: string;
    hasToken?: boolean;
  }
) {
  const res = await fetchFn(url, init);
  if (!res || !res.ok) {
    throw await classifyGitHubApiResponse(res, errCtx);
  }
  return res.json();
}

async function pushGitHubRemote(gitState: any, options: any = {}) {
  const { owner, repo, remoteUrl, fetchFn, branch, signal, apiBase, apiHeaders, errCtx } =
    initGitHubRemoteCtx(gitState, options, 'push', true);
  const concurrency = resolveGitHubBlobConcurrency(
    options.concurrency,
    DEFAULT_PUSH_BLOB_CONCURRENCY
  );

  // 1. Check live remote branch ref
  let refRes;
  try {
    refRes = await fetchFn(`${apiBase}/git/ref/heads/${encodeGitRefPath(branch)}`, {
      headers: apiHeaders,
      signal
    });
  } catch (err) {
    if (signal && signal.aborted) {
      throw new GitHubCloneError('ABORTED', 'fatal: push cancelled (SIGINT)', {
        repo: `${owner}/${repo}`,
        cause: err
      });
    }
    throw new GitHubCloneError(
      'NETWORK_OFFLINE',
      `Unable to reach GitHub while pushing to '${owner}/${repo}': ${err && err.message ? err.message : String(err)}`,
      { repo: `${owner}/${repo}`, cause: err }
    );
  }

  let remoteExists = false;
  let parentSha: string | null =
    gitState && gitState.remoteBaseCommitSha ? String(gitState.remoteBaseCommitSha) : null;
  let baseTreeSha: string | null =
    gitState && gitState.remoteBaseTreeSha ? String(gitState.remoteBaseTreeSha) : null;
  let remoteTipSha: string | null = null;

  const fetchCommitTree = async (sha: string) => {
    const cRes = await fetchFn(`${apiBase}/git/commits/${encodeURIComponent(sha)}`, {
      headers: apiHeaders,
      signal
    });
    if (cRes && cRes.ok) {
      const cj = await cRes.json();
      if (cj && cj.tree && cj.tree.sha) return String(cj.tree.sha);
    }
    return null;
  };

  if (refRes && refRes.ok) {
    const refJson = await refRes.json();
    remoteExists = true;
    remoteTipSha =
      refJson && refJson.object && refJson.object.sha ? String(refJson.object.sha) : null;
    const expectedBase =
      parentSha ||
      (gitState && gitState.remoteBranchTips && gitState.remoteBranchTips[branch]) ||
      null;
    if (expectedBase && remoteTipSha && remoteTipSha !== expectedBase) {
      throw new GitHubCloneError(
        'NON_FAST_FORWARD',
        `! [rejected] ${branch} -> ${branch} (non-fast-forward)\nerror: failed to push some refs to '${remoteUrl}'\nhint: Updates were rejected because the remote contains work that you do not have locally. Run 'git pull' to integrate remote changes before pushing again.`,
        { status: 422, repo: `${owner}/${repo}` }
      );
    }
    parentSha = remoteTipSha || parentSha;
    if (parentSha) baseTreeSha = (await fetchCommitTree(parentSha)) || baseTreeSha;
  } else if (refRes && refRes.status === 404) {
    remoteExists = false;
    const fallbackBranch = (gitState && gitState.remoteDefaultBranch) || 'main';
    if ((!parentSha || !baseTreeSha) && fallbackBranch !== branch) {
      const defRefRes = await fetchFn(
        `${apiBase}/git/ref/heads/${encodeGitRefPath(fallbackBranch)}`,
        { headers: apiHeaders, signal }
      );
      if (defRefRes && defRefRes.ok) {
        const defSha = (await defRefRes.json())?.object?.sha || null;
        if (defSha && !parentSha) parentSha = String(defSha);
        if (defSha && !baseTreeSha)
          baseTreeSha = (await fetchCommitTree(String(defSha))) || baseTreeSha;
      }
    }
  } else {
    throw await classifyGitHubApiResponse(refRes, errCtx);
  }

  // 2. Compute minimal delta against remoteBaseFiles (partial-clone safe: never deletes skipped files)
  const headFiles: Record<string, string> = Object.assign(
    {},
    (gitState && (gitState.headFiles || gitState.headSnapshot)) || {}
  );
  const baseFiles: Record<string, string> = Object.assign(
    {},
    (gitState && gitState.remoteBaseFiles) || {}
  );
  const addedOrModified: string[] = [];
  const deletedPaths: string[] = [];

  for (const [rel, content] of Object.entries(headFiles)) {
    if (!rel || rel.startsWith('.git/') || rel.startsWith('node_modules/')) continue;
    if (!Object.hasOwn(baseFiles, rel) || baseFiles[rel] !== content) {
      addedOrModified.push(rel);
    }
  }
  for (const rel of Object.keys(baseFiles)) {
    if (!rel || rel.startsWith('.git/') || rel.startsWith('node_modules/')) continue;
    if (!Object.hasOwn(headFiles, rel)) {
      deletedPaths.push(rel);
    }
  }

  const localAhead = countLocalCommitsAhead(gitState, parentSha);
  if (
    remoteExists &&
    addedOrModified.length === 0 &&
    deletedPaths.length === 0 &&
    localAhead === 0
  ) {
    return {
      status: 'up-to-date',
      owner,
      repo,
      remoteUrl,
      branch,
      previousSha: parentSha,
      remoteSha: remoteTipSha || parentSha,
      remoteTreeSha: baseTreeSha,
      createdBranch: false,
      filesPushed: 0,
      filesDeleted: 0
    };
  }

  let newCommitSha = parentSha;
  let newTreeSha = baseTreeSha;

  if (addedOrModified.length > 0 || deletedPaths.length > 0 || !parentSha) {
    const throwIfPushAborted = (cause?: unknown) => {
      if (signal && signal.aborted) {
        throw new GitHubCloneError('ABORTED', 'fatal: push cancelled (SIGINT)', {
          repo: `${owner}/${repo}`,
          cause
        });
      }
    };
    throwIfPushAborted();

    const uploadedEntries: Array<{
      path: string;
      mode: string;
      type: string;
      sha: string;
    } | null> = new Array(addedOrModified.length).fill(null);

    if (addedOrModified.length > 0) {
      const uploadQueue = addedOrModified.map((rel, index) => ({ rel, index }));
      const blobAbort = createLinkedAbortController(signal);
      const blobSignal = blobAbort.signal;
      let firstError: any = null;
      try {
        await drainDynamicQueue(uploadQueue, concurrency, async ({ rel, index }) => {
          throwIfPushAborted();
          if (blobSignal.aborted) return;
          try {
            const blobJson = await ghApiJson(
              fetchFn,
              `${apiBase}/git/blobs`,
              {
                method: 'POST',
                headers: apiHeaders,
                body: JSON.stringify({ content: headFiles[rel], encoding: 'utf-8' }),
                signal: blobSignal
              },
              errCtx
            );
            throwIfPushAborted();
            if (blobSignal.aborted) return;
            uploadedEntries[index] = {
              path: rel,
              mode: '100644',
              type: 'blob',
              sha: String(blobJson.sha)
            };
          } catch (err) {
            if (!firstError) firstError = err;
            if (!blobSignal.aborted) blobAbort.controller.abort(err);
            throw err;
          }
        });
      } catch (err) {
        const rootErr = firstError || err;
        if (rootErr instanceof GitHubCloneError) {
          throw rootErr;
        }
        if (
          (signal && signal.aborted) ||
          (rootErr && (rootErr.name === 'AbortError' || rootErr.code === 'ABORTED'))
        ) {
          throw new GitHubCloneError('ABORTED', 'fatal: push cancelled (SIGINT)', {
            repo: `${owner}/${repo}`,
            cause: rootErr
          });
        }
        throw rootErr;
      } finally {
        blobAbort.cleanup();
      }
    }

    throwIfPushAborted();

    const treeEntries: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
    for (let i = 0; i < uploadedEntries.length; i++) {
      const item = uploadedEntries[i];
      if (item) treeEntries.push(item);
    }
    for (const rel of deletedPaths) {
      treeEntries.push({ path: rel, mode: '100644', type: 'blob', sha: null });
    }

    const treePayload: Record<string, any> = { tree: treeEntries };
    if (baseTreeSha) treePayload.base_tree = baseTreeSha;
    const treeJson = await ghApiJson(
      fetchFn,
      `${apiBase}/git/trees`,
      { method: 'POST', headers: apiHeaders, body: JSON.stringify(treePayload), signal },
      errCtx
    );
    newTreeSha = String(treeJson.sha);

    const commitMsg =
      (typeof options.message === 'string' && options.message.trim()) ||
      (gitState && Array.isArray(gitState.commits) && gitState.commits[0]?.message) ||
      `Update ${branch} from CodeLab`;
    const commitJson = await ghApiJson(
      fetchFn,
      `${apiBase}/git/commits`,
      {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({
          message: commitMsg,
          tree: newTreeSha,
          parents: parentSha ? [parentSha] : []
        }),
        signal
      },
      errCtx
    );
    newCommitSha = String(commitJson.sha);
  }

  // 6. Update existing ref (force: false) or create new branch ref
  if (remoteExists) {
    await ghApiJson(
      fetchFn,
      `${apiBase}/git/refs/heads/${encodeGitRefPath(branch)}`,
      {
        method: 'PATCH',
        headers: apiHeaders,
        body: JSON.stringify({ sha: newCommitSha, force: false }),
        signal
      },
      errCtx
    );
  } else {
    await ghApiJson(
      fetchFn,
      `${apiBase}/git/refs`,
      {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: newCommitSha }),
        signal
      },
      errCtx
    );
  }

  // 7. Update local remote tracking metadata
  if (gitState) {
    gitState.remoteBaseCommitSha = newCommitSha;
    if (newTreeSha) gitState.remoteBaseTreeSha = newTreeSha;
    gitState.remoteBranchTips = gitState.remoteBranchTips || {};
    if (newCommitSha) gitState.remoteBranchTips[branch] = newCommitSha;
    if (newTreeSha) {
      gitState.remoteBranchTrees = gitState.remoteBranchTrees || {};
      gitState.remoteBranchTrees[branch] = newTreeSha;
    }
    gitState.remoteBaseFiles = { ...headFiles };
    if (Array.isArray(gitState.commits) && gitState.commits[0] && newCommitSha) {
      gitState.commits[0] = { ...gitState.commits[0], remoteSha: newCommitSha };
    }
    gitState.remoteTracking = {
      branch,
      ahead: 0,
      behind: 0,
      remoteSha: newCommitSha,
      unpublished: false,
      status: 'identical',
      fetchedAt: Date.now()
    };
    const scmMod = getScmModule();
    if (scmMod && typeof scmMod.saveBranchTip === 'function') {
      scmMod.saveBranchTip(gitState, branch);
    }
  }

  return {
    status: remoteExists ? 'pushed' : 'published',
    owner,
    repo,
    remoteUrl,
    branch,
    previousSha: parentSha,
    remoteSha: newCommitSha,
    remoteTreeSha: newTreeSha,
    createdBranch: !remoteExists,
    filesPushed: addedOrModified.length,
    filesDeleted: deletedPaths.length
  };
}

async function createGitHubPullRequest(gitState: any, options: any = {}) {
  const { owner, repo, remoteUrl, fetchFn, signal, apiBase, apiHeaders } = initGitHubRemoteCtx(
    gitState,
    options,
    'pr',
    true
  );
  const head = String(options.head || (gitState && gitState.branch) || '').trim();
  const base = String(options.base || (gitState && gitState.remoteDefaultBranch) || 'main').trim();
  const title = String(options.title || '').trim();
  const body = typeof options.body === 'string' ? options.body : '';
  if (!title || !head || !base || head === base) {
    const msg = !title
      ? 'Pull request title is required.'
      : head === base
        ? `Head branch '${head}' must differ from base branch '${base}'. Create and push a feature branch first.`
        : 'Both head and base branch names are required to open a pull request.';
    throw new GitHubCloneError('VALIDATION_FAILED', msg, { status: 422, repo: `${owner}/${repo}` });
  }
  const prJson = await ghApiJson(
    fetchFn,
    `${apiBase}/pulls`,
    {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ title, head, base, body }),
      signal
    },
    { owner, repo, action: 'pr', refName: head, hasToken: true }
  );
  return {
    number: prJson.number,
    url: prJson.html_url || `${remoteUrl.replace(/\.git$/, '')}/pull/${prJson.number}`,
    title: prJson.title || title,
    state: prJson.state || 'open',
    head,
    base,
    owner,
    repo
  };
}

// =========================================================================
// Package Management Helpers (npm / bun virtual modules & scripts)
// =========================================================================
function findPackageJsonPath(vfs, cwd) {
  const cwdPkg = PosixPath.join(cwd || '/workspace', 'package.json');
  if (vfs.existsSync(cwdPkg)) return cwdPkg;
  const wsPkg = '/workspace/package.json';
  if (vfs.existsSync(wsPkg)) return wsPkg;
  return cwdPkg;
}

function readPackageJson(vfs, cwd) {
  const p = findPackageJsonPath(vfs, cwd);
  if (vfs.existsSync(p)) {
    try {
      const parsed = JSON.parse(vfs.readFileSync(p, 'utf8'));
      return { path: p, data: parsed };
    } catch (err) {
      _shellLogger.warn(`Invalid JSON in ${p}; falling back to default package metadata.`, err);
    }
  }
  return { path: p, data: { name: 'app', dependencies: {}, devDependencies: {}, scripts: {} } };
}

function writePackageJson(vfs, pkgPath, data, emitMutation) {
  const dir = PosixPath.dirname(pkgPath);
  if (!vfs.existsSync(dir)) {
    vfs.mkdirSync(dir, { recursive: true });
  }
  const jsonStr = JSON.stringify(data, null, 2) + '\n';
  vfs.writeFileSync(pkgPath, jsonStr);
  if (typeof emitMutation === 'function') emitMutation('change', pkgPath);
}

function ensureDirSync(vfs, dir, emitMutation) {
  if (!vfs.existsSync(dir)) {
    vfs.mkdirSync(dir, { recursive: true });
    if (typeof emitMutation === 'function') emitMutation('create', dir);
  }
}

function removeDirRecursive(vfs, dirPath, emitMutation) {
  if (!vfs.existsSync(dirPath)) return;
  try {
    if (typeof vfs.rmSync === 'function') {
      vfs.rmSync(dirPath, { recursive: true, force: true });
    } else {
      const entries = vfs.readdirSync(dirPath);
      for (const entry of entries) {
        const full = PosixPath.join(dirPath, entry);
        const st = vfs.statSync(full);
        if (st.isDirectory()) {
          removeDirRecursive(vfs, full, emitMutation);
        } else {
          vfs.unlinkSync(full);
        }
      }
      vfs.rmdirSync(dirPath);
    }
    if (typeof emitMutation === 'function') emitMutation('delete', dirPath);
  } catch (err) {
    _shellLogger.debug('removeDirRecursive failed.', dirPath, err);
  }
}

// ---------------------------------------------------------------------------
// Real npm package installation via the jsDelivr CDN
// ---------------------------------------------------------------------------
const CDN_NPM_BASE = 'https://cdn.jsdelivr.net/npm';
const CDN_NPM_BASES = ['https://cdn.jsdelivr.net/npm', 'https://unpkg.com', 'https://esm.sh'];

// Minimal offline registry, used only when the CDN is unreachable so common
// demos still resolve without network access.
const OFFLINE_PACKAGE_FALLBACKS = {
  'is-even': 'module.exports = function isEven(n) { return (Number(n) % 2) === 0; };\n',
  'tiny-invariant':
    'module.exports = function invariant(condition, message) { if (!condition) throw new Error(message || "Invariant failed"); };\n',
  lodash:
    'module.exports = { isArray: Array.isArray, isObject: function (v) { return v !== null && typeof v === "object"; } };\n',
  'left-pad':
    'module.exports = function leftPad(str, len, ch) { str = String(str); ch = (ch === undefined ? " " : String(ch)); while (str.length < len) str = ch + str; return str.slice(-len); };\n'
};

function packageCtxFetch(ctx) {
  if (ctx && ctx.shell && ctx.shell.options && typeof ctx.shell.options.fetchImpl === 'function') {
    return ctx.shell.options.fetchImpl;
  }
  if (typeof fetch === 'function') return fetch.bind(globalThis);
  return null;
}

function parsePackageSpec(spec) {
  const raw = String(spec || '').trim();
  if (!raw) return { name: '', range: null };
  if (raw.startsWith('@')) {
    const at = raw.indexOf('@', 1);
    if (at === -1) return { name: raw, range: null };
    return { name: raw.slice(0, at), range: raw.slice(at + 1) || null };
  }
  const at = raw.indexOf('@');
  if (at <= 0) return { name: raw, range: null };
  return { name: raw.slice(0, at), range: raw.slice(at + 1) || null };
}

function pickConditionalEntry(value) {
  if (typeof value === 'string') return value;
  // `exports` subpaths may be an array of fallbacks, e.g.
  // `"./shams": [{ "types": "...", "default": "./shams.js" }, "./shams.js"]`.
  if (Array.isArray(value)) {
    for (const item of value) {
      const picked = pickConditionalEntry(item);
      if (picked) return picked;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  // This runtime executes CommonJS, so it prefers CJS-friendly conditions.
  for (const key of ['require', 'node', 'default', 'browser', 'import', 'module']) {
    if (value[key] !== undefined) {
      const picked = pickConditionalEntry(value[key]);
      if (picked) return picked;
    }
  }
  return null;
}

function resolveEntryRelPath(pkgJson) {
  let entry = '';
  const exp = pkgJson && pkgJson.exports;
  if (typeof exp === 'string') {
    entry = stripRelPath(exp);
  } else if (exp && typeof exp === 'object' && exp['.'] !== undefined) {
    entry = stripRelPath(pickConditionalEntry(exp['.']));
  }
  if (!entry) {
    const candidates = [
      pkgJson && pkgJson.main,
      pkgJson && pkgJson.module,
      pkgJson && typeof pkgJson.browser === 'string' ? pkgJson.browser : ''
    ];
    for (const cand of candidates) {
      const safe = stripRelPath(cand);
      if (safe) {
        entry = safe;
        break;
      }
    }
  }
  const normalizedEntry = entry
    ? normalizeNpmSubpath(String(entry), { allowLeadingDotSlash: true })
    : '';
  return normalizedEntry || 'index.js';
}

function stripRelPath(rel) {
  if (
    typeof rel !== 'string' ||
    !rel ||
    rel.includes('\0') ||
    rel.includes('\\') ||
    rel.startsWith('/')
  ) {
    return '';
  }
  return normalizeNpmSubpath(rel, { allowLeadingDotSlash: true }) || '';
}

function isSafeBinName(binName) {
  if (typeof binName !== 'string') return false;
  if (!binName || binName === '.' || binName === '..') return false;
  if (
    binName.includes('/') ||
    binName.includes('\\') ||
    binName.includes('\0') ||
    binName.includes('..')
  ) {
    return false;
  }
  return true;
}

function resolveContainedPath(baseDir, relPath) {
  const safeRel = stripRelPath(relPath);
  if (!safeRel) return null;
  const normalizedBase = PosixPath.normalize(String(baseDir || ''));
  if (!normalizedBase || !normalizedBase.startsWith('/') || normalizedBase === '/') return null;
  const resolved = PosixPath.join(normalizedBase, safeRel);
  if (!resolved.startsWith(normalizedBase + '/')) return null;
  return resolved;
}

function extractRelativeSpecifiers(code) {
  const out = new Set();
  const patterns = [
    /\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g,
    /\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]/g,
    /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]/g,
    /\bimport\s*['"](\.{1,2}\/[^'"]+)['"]/g
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(code)) !== null) out.add(m[1]);
  }
  return Array.from(out);
}

function normalizeRelPath(baseDir, rel) {
  if (
    typeof rel !== 'string' ||
    !rel ||
    rel.startsWith('/') ||
    /[\x00-\x1f\x7f\\?#%]|\s/.test(rel)
  ) {
    return '';
  }
  const parts = String(baseDir || '')
    .split('/')
    .filter(Boolean);
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return '';
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return normalizeNpmSubpath(parts.join('/')) || '';
}

// Small promise-based delay. Used only for CDN retry backoff; falls back to an
// immediate resolve if `setTimeout` is unavailable in the host.
function cdnBackoff(ms) {
  return new Promise<void>((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, ms);
    else resolve();
  });
}

async function fetchTextFromCdn(fetchImpl, url) {
  // A single flaky jsDelivr response used to silently produce an *incomplete*
  // install (the module graph then failed at require-time). Retry transient
  // failures (network error, 429/408, 5xx) but treat 4xx as final.
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchImpl(url);
      if (!res) {
        if (attempt < maxAttempts) {
          await cdnBackoff(attempt * 150);
          continue;
        }
        return null;
      }
      const ok = res.ok === true || res.status === 200 || res.status === undefined;
      if (!ok) {
        const transient = res.status >= 500 || res.status === 429 || res.status === 408;
        if (transient && attempt < maxAttempts) {
          await cdnBackoff(attempt * 150);
          continue;
        }
        return null;
      }
      // jsDelivr answers a *directory* path (e.g. `/pkg@1/libcjs/`) with HTTP 200
      // and an HTML directory listing. Storing that as a module both corrupts the
      // package and later collides with the real directory (EISDIR).
      const contentType =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('content-type') || ''
          : '';
      const isHtmlUrl = /\.html?(?:[?#]|$)/i.test(url);
      if (/text\/html/i.test(contentType) && !isHtmlUrl) return null;
      const text =
        typeof res.text === 'function'
          ? await res.text()
          : String(res.body != null ? res.body : '');
      if (!isHtmlUrl && /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>])/i.test(text)) return null;
      return text;
    } catch (_) {
      if (attempt < maxAttempts) {
        await cdnBackoff(attempt * 150);
        continue;
      }
      return null;
    }
  }
  return null;
}

async function resolvePackageMetadata(fetchImpl, name, range, opts: any = {}) {
  if (!isValidNpmPackageName(name)) return null;
  const strictVersion = Boolean(opts && opts.strictVersion);
  const rangeRes = normalizeNpmVersionRange(range);
  if (!rangeRes.ok) return null;
  const effectiveRange = rangeRes.range;
  for (const base of CDN_NPM_BASES) {
    const urls = [];
    if (effectiveRange) {
      const versionedUrl = buildCdnPackageUrl({
        base,
        pkgName: name,
        version: effectiveRange,
        suffix: 'package.json'
      });
      if (versionedUrl) urls.push(versionedUrl);
      if (!strictVersion) {
        const unversionedUrl = buildCdnPackageUrl({
          base,
          pkgName: name,
          suffix: 'package.json'
        });
        if (unversionedUrl) urls.push(unversionedUrl);
      }
    } else {
      const unversionedUrl = buildCdnPackageUrl({
        base,
        pkgName: name,
        suffix: 'package.json'
      });
      if (unversionedUrl) urls.push(unversionedUrl);
    }
    for (const url of urls) {
      const text = await fetchTextFromCdn(fetchImpl, url);
      if (!text) continue;
      try {
        const parsed = JSON.parse(text);
        if (parsed && isValidResolvedNpmVersion(parsed.version)) {
          parsed._resolvedCdnBase = base;
          return parsed;
        }
        if (parsed && parsed.version !== undefined) {
          _shellLogger.warn('Rejected invalid resolved package version from CDN.', {
            name,
            version: parsed.version,
            url
          });
        }
      } catch (err) {
        _shellLogger.debug('Invalid package.json metadata from CDN.', url, err);
      }
    }
  }
  return null;
}

const ALLOWED_MANIFEST_ORIGINS = ['https://data.jsdelivr.com', 'https://unpkg.com'];
const CDN_FILE_FETCH_CONCURRENCY = 6;
const NODE_EXT_SUFFIXES = [
  '',
  '.js',
  '.json',
  '.mjs',
  '.cjs',
  '/index.js',
  '/index.json',
  '/index.mjs',
  '/index.cjs'
];

function createConcurrencyLimiter(limit) {
  const max = Math.max(1, Number(limit) || 1);
  let active = 0;
  const waiters = [];

  function acquire() {
    if (active < max) {
      active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      waiters.push(() => {
        active++;
        resolve();
      });
    });
  }

  function release() {
    active--;
    const next = waiters.shift();
    if (next) next();
  }

  async function run(fn) {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return { run };
}

function buildCdnManifestUrl(activeCdnBase, pkgName, version) {
  if (!isValidNpmPackageName(pkgName) || !isValidResolvedNpmVersion(version)) return null;
  let baseOrigin = '';
  try {
    baseOrigin = new URL(String(activeCdnBase || '')).origin;
  } catch (_err) {
    return null;
  }
  const pkgSeg = `${pkgName}@${version}`;
  let candidate = '';
  let expectedPrefix = '';
  if (baseOrigin === 'https://cdn.jsdelivr.net') {
    expectedPrefix = '/v1/packages/npm/';
    candidate = `https://data.jsdelivr.com${expectedPrefix}${pkgSeg}?structure=flat`;
  } else if (baseOrigin === 'https://unpkg.com') {
    expectedPrefix = '/';
    candidate = `https://unpkg.com/${pkgSeg}/?meta`;
  } else {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_err) {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    !ALLOWED_MANIFEST_ORIGINS.includes(parsed.origin) ||
    !parsed.pathname.startsWith(expectedPrefix) ||
    parsed.hash ||
    parsed.pathname.includes('..') ||
    /%2e|%2f/i.test(parsed.pathname)
  ) {
    return null;
  }
  let decodedRel = '';
  try {
    decodedRel = decodeURIComponent(parsed.pathname.slice(expectedPrefix.length)).replace(
      /\/+$/,
      ''
    );
  } catch (_err) {
    return null;
  }
  if (decodedRel !== pkgSeg) return null;
  return candidate;
}

function collectManifestPaths(entries, out) {
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      const raw = entry.replace(/^\/+/, '');
      if (raw && !raw.endsWith('/')) {
        const rel = stripRelPath(raw);
        if (rel) out.add(rel);
      }
      continue;
    }
    if (typeof entry !== 'object') continue;
    if (entry.type === 'directory' || Array.isArray(entry.files)) {
      collectManifestPaths(entry.files, out);
      continue;
    }
    const rawPath =
      typeof entry.name === 'string'
        ? entry.name
        : typeof entry.path === 'string'
          ? entry.path
          : '';
    if (!rawPath || rawPath.endsWith('/')) continue;
    const trimmed = rawPath.replace(/^\/+/, '');
    if (!trimmed || trimmed.endsWith('/')) continue;
    const rel = stripRelPath(trimmed);
    if (rel) out.add(rel);
  }
}

async function fetchPackageManifest(fetchImpl, activeCdnBase, name, version, limiter) {
  const manifestUrl = buildCdnManifestUrl(activeCdnBase, name, version);
  if (!manifestUrl) return null;
  const doFetch = async () => {
    try {
      const res = await fetchImpl(manifestUrl);
      if (!res) return null;
      const ok = res.ok === true || res.status === 200 || res.status === undefined;
      if (!ok || res.status === 404) return null;
      const contentType =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('content-type') || ''
          : '';
      if (/text\/html/i.test(contentType)) return null;
      let data = null;
      if (typeof res.text === 'function') {
        const text = await res.text();
        if (!text || /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>])/i.test(text)) return null;
        data = JSON.parse(text);
      } else if (typeof res.json === 'function') {
        data = await res.json();
      }
      const list = Array.isArray(data)
        ? data
        : data && Array.isArray(data.files)
          ? data.files
          : null;
      if (!list || list.length === 0) return null;
      const fileSet = new Set();
      collectManifestPaths(list, fileSet);
      return fileSet.size > 0 ? fileSet : null;
    } catch (err) {
      _shellLogger.debug('Package manifest fetch fell back to probing.', manifestUrl, err);
      return null;
    }
  };
  return limiter ? limiter.run(doFetch) : doFetch();
}

function resolveFromManifest(target, manifestSet) {
  const safe = stripRelPath(target);
  if (!safe) return null;
  for (const suffix of NODE_EXT_SUFFIXES) {
    const cand = stripRelPath(safe + suffix);
    if (cand && manifestSet.has(cand)) return cand;
  }
  return null;
}

function getProbeCandidates(target) {
  const safe = stripRelPath(target);
  if (!safe) return [];
  if (/\.[a-z0-9]+$/i.test(safe)) return [safe];
  const cands = [];
  for (const suffix of NODE_EXT_SUFFIXES) {
    const cand = stripRelPath(safe + suffix);
    if (cand && !cands.includes(cand)) cands.push(cand);
  }
  return cands;
}

// Download a package's entry module, its relative submodules and record its
// declared dependencies so the caller can resolve them transitively.
async function downloadPackageFiles(fetchImpl, name, range, seen, opts: any = {}) {
  const strict = Boolean(opts && opts.strict);
  const force = Boolean(opts && opts.force);
  if (!isValidNpmPackageName(name)) {
    return {
      ok: false,
      invalidSpec: true,
      reason: `${name}: invalid npm package name`
    };
  }
  const rangeRes = normalizeNpmVersionRange(range);
  if (!rangeRes.ok) {
    return {
      ok: false,
      invalidSpec: true,
      reason: `${name}@${range}: invalid npm version range`
    };
  }
  const effectiveRange = rangeRes.range;
  const meta = await resolvePackageMetadata(fetchImpl, name, effectiveRange, {
    strictVersion: Boolean(strict && effectiveRange)
  });
  if (!meta) {
    if (!strict) {
      const fallback = OFFLINE_PACKAGE_FALLBACKS[name];
      if (fallback) {
        const v = effectiveRange ? effectiveRange.replace(/^[\^~>=<\s]+/, '') || '1.0.0' : '1.0.0';
        return {
          ok: true,
          offline: true,
          version: v,
          entry: 'index.js',
          files: [{ rel: 'index.js', content: fallback }],
          deps: []
        };
      }
    }
    const specLabel = effectiveRange ? `${name}@${effectiveRange}` : name;
    return {
      ok: false,
      reason: `${specLabel}: package metadata not found on the registry (invalid package/version or offline)`
    };
  }

  const activeCdnBase = meta._resolvedCdnBase || CDN_NPM_BASE;
  const version = meta.version;
  if (!isValidResolvedNpmVersion(version)) {
    return {
      ok: false,
      invalidSpec: true,
      reason: `${name}: invalid resolved package version "${version}"`
    };
  }
  const key = `${name}@${version}`;
  if (!force && seen.has(key)) {
    return {
      ok: true,
      deduped: true,
      version,
      entry: resolveEntryRelPath(meta),
      files: [],
      deps: []
    };
  }
  seen.add(key);

  const entry = resolveEntryRelPath(meta);
  const files = [];
  const recordedFiles = new Set();
  const inFlightFiles = new Map();
  const fileFetchLimiter =
    opts && opts.fileFetchLimiter
      ? opts.fileFetchLimiter
      : createConcurrencyLimiter(CDN_FILE_FETCH_CONCURRENCY);

  const fetchPackageFile = (rel) => {
    const safeRel = stripRelPath(rel);
    if (!safeRel || safeRel.endsWith('/')) return Promise.resolve(null);
    if (inFlightFiles.has(safeRel)) return inFlightFiles.get(safeRel);
    const fileUrl = buildCdnPackageUrl({
      base: activeCdnBase,
      pkgName: name,
      version,
      exactVersion: true,
      subpath: safeRel
    });
    if (!fileUrl) {
      const missed = Promise.resolve(null);
      inFlightFiles.set(safeRel, missed);
      return missed;
    }
    const pending = fileFetchLimiter.run(() => fetchTextFromCdn(fetchImpl, fileUrl));
    inFlightFiles.set(safeRel, pending);
    return pending;
  };

  const manifestSet = await fetchPackageManifest(
    fetchImpl,
    activeCdnBase,
    name,
    version,
    fileFetchLimiter
  );

  // Seed with the package entry plus any declared `exports` subpaths, so a
  // later `require('pkg/subpath')` (e.g. `entities/decode`) resolves offline.
  // Wildcard keys (`./*`) need no seeding — their files are reached through
  // the relative-require closure or fetched on demand.
  const seedTargets = [entry];
  const expMap = meta.exports;
  if (expMap && typeof expMap === 'object') {
    for (const expKey of Object.keys(expMap)) {
      if (expKey === '.' || expKey.slice(0, 2) !== './' || expKey.includes('*')) continue;
      const target = pickConditionalEntry(expMap[expKey]);
      const safeTarget = stripRelPath(target);
      if (safeTarget) seedTargets.push(safeTarget);
    }
  }

  if (manifestSet) {
    const visited = new Set();
    let frontier = [];
    for (const target of seedTargets) {
      const resolved = resolveFromManifest(target, manifestSet);
      if (resolved && !visited.has(resolved)) {
        visited.add(resolved);
        frontier.push(resolved);
      }
    }
    while (frontier.length > 0) {
      const batch = frontier;
      frontier = [];
      const texts = await Promise.all(batch.map((rel) => fetchPackageFile(rel)));
      for (let idx = 0; idx < batch.length; idx++) {
        const rel = batch[idx];
        const text = texts[idx];
        if (text === null) continue;
        if (!recordedFiles.has(rel)) {
          recordedFiles.add(rel);
          files.push({ rel, content: text });
        }
        const baseDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        for (const spec of extractRelativeSpecifiers(text)) {
          const target = normalizeRelPath(baseDir, spec);
          if (!target) continue;
          const resolved = resolveFromManifest(target, manifestSet);
          if (resolved && !visited.has(resolved)) {
            visited.add(resolved);
            frontier.push(resolved);
          }
        }
      }
    }
  } else {
    const visitedTargets = new Set();
    let frontier = [];
    for (const target of seedTargets) {
      const safeTarget = stripRelPath(target);
      if (safeTarget && !safeTarget.endsWith('/') && !visitedTargets.has(safeTarget)) {
        visitedTargets.add(safeTarget);
        frontier.push(safeTarget);
      }
    }
    while (frontier.length > 0) {
      const batch = frontier;
      frontier = [];
      const results = await Promise.all(
        batch.map(async (target) => {
          const cands = getProbeCandidates(target);
          for (const cand of cands) {
            const text = await fetchPackageFile(cand);
            if (text !== null) return { rel: cand, text };
          }
          return null;
        })
      );
      for (const hit of results) {
        if (!hit) continue;
        const { rel, text } = hit;
        if (recordedFiles.has(rel)) continue;
        recordedFiles.add(rel);
        files.push({ rel, content: text });
        const baseDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        for (const spec of extractRelativeSpecifiers(text)) {
          const target = normalizeRelPath(baseDir, spec);
          if (!target || visitedTargets.has(target)) continue;
          visitedTargets.add(target);
          frontier.push(target);
        }
      }
    }
  }

  // The declared entry may be missing on the CDN; fall back to index.js.
  if (
    !files.some((f) => f.rel === entry) &&
    !recordedFiles.has('index.js') &&
    (!manifestSet || manifestSet.has('index.js'))
  ) {
    const idxText = await fetchPackageFile('index.js');
    if (idxText !== null) {
      recordedFiles.add('index.js');
      files.push({ rel: 'index.js', content: idxText });
    }
  }

  // Declared dependencies plus non-optional peer dependencies (npm v7+ style),
  // so e.g. `npm install react-dom` also pulls in `react`. The *ranges* are
  // preserved (not just the names) so transitives resolve to the version the
  // parent actually asked for — e.g. chalk@4 needs ansi-styles@^4, which itself
  // needs color-convert. Resolving transitive names as "latest" silently breaks
  // the tree (ansi-styles@6 has no deps at all).
  const depSpecs = [];
  const depSeen = new Set();
  const declared = meta.dependencies || {};
  for (const depName of Object.keys(declared)) {
    if (depSeen.has(depName)) continue;
    if (!isValidNpmPackageName(depName)) {
      _shellLogger.warn('Skipped transitive dependency with invalid package name.', {
        parent: name,
        depName
      });
      continue;
    }
    const depRangeRes = normalizeNpmVersionRange(declared[depName] || null);
    if (!depRangeRes.ok) {
      _shellLogger.warn('Skipped transitive dependency with invalid version range.', {
        parent: name,
        depName,
        range: declared[depName]
      });
      continue;
    }
    depSeen.add(depName);
    depSpecs.push({ name: depName, range: depRangeRes.range });
  }
  const peerMeta = meta.peerDependenciesMeta || {};
  const peers = meta.peerDependencies || {};
  for (const peer of Object.keys(peers)) {
    if (peerMeta[peer] && peerMeta[peer].optional) continue;
    if (depSeen.has(peer)) continue;
    if (!isValidNpmPackageName(peer)) {
      _shellLogger.warn('Skipped peer dependency with invalid package name.', {
        parent: name,
        peer
      });
      continue;
    }
    const peerRangeRes = normalizeNpmVersionRange(peers[peer] || null);
    if (!peerRangeRes.ok) {
      _shellLogger.warn('Skipped peer dependency with invalid version range.', {
        parent: name,
        peer,
        range: peers[peer]
      });
      continue;
    }
    depSeen.add(peer);
    depSpecs.push({ name: peer, range: peerRangeRes.range });
  }

  return {
    ok: true,
    version,
    entry,
    files,
    deps: depSpecs,
    pkgBin: meta.bin || null,
    pkgExports: meta.exports && typeof meta.exports === 'object' ? meta.exports : null
  };
}

function installTargetDirs(ctx, name) {
  if (!isValidNpmPackageName(name)) return [];
  const wsNodeModules = '/workspace/node_modules';
  const wsTarget = PosixPath.join(wsNodeModules, name);
  const dirs = [];
  if (wsTarget.startsWith(wsNodeModules + '/')) dirs.push(wsTarget);
  const cwdNodeModules = PosixPath.join(ctx.cwd || '/workspace', 'node_modules');
  const cwdTarget = PosixPath.join(cwdNodeModules, name);
  if (cwdTarget.startsWith(cwdNodeModules + '/') && !dirs.includes(cwdTarget)) {
    dirs.push(cwdTarget);
  }
  return dirs;
}

function writeInstalledPackageFiles(ctx, dirs, name, info) {
  for (const dir of dirs) {
    ensureDirSync(ctx.vfs, dir, ctx.emitMutation);
    for (const f of info.files) {
      if (!f || !f.rel || f.rel.endsWith('/')) continue;
      const full = resolveContainedPath(dir, f.rel);
      if (!full) continue;
      // Never overwrite a directory with a file body (defensive: a stray
      // directory target would otherwise raise EISDIR).
      try {
        if (ctx.vfs.existsSync(full) && ctx.vfs.statSync(full).isDirectory()) continue;
      } catch (err) {
        _shellLogger.debug('Package install statSync check skipped.', full, err);
      }
      ensureDirSync(ctx.vfs, PosixPath.dirname(full), ctx.emitMutation);
      ctx.vfs.writeFileSync(full, f.content);
      if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', full);
    }
    const safeEntry = stripRelPath(info.entry) || 'index.js';
    const modPkgPath = PosixPath.join(dir, 'package.json');
    const modPkg: any = {
      name,
      version: info.version || '1.0.0',
      main: './' + safeEntry
    };
    if (info.pkgBin) {
      if (typeof info.pkgBin === 'string') {
        const safeBin = stripRelPath(info.pkgBin);
        if (safeBin) modPkg.bin = './' + safeBin;
      } else if (typeof info.pkgBin === 'object') {
        const safeBinMap = {};
        for (const [k, v] of Object.entries(info.pkgBin)) {
          if (!isSafeBinName(k) || typeof v !== 'string') continue;
          const safeBin = stripRelPath(v);
          if (safeBin) safeBinMap[k] = './' + safeBin;
        }
        if (Object.keys(safeBinMap).length > 0) modPkg.bin = safeBinMap;
      }
    }
    if (info.pkgExports && typeof info.pkgExports === 'object') {
      const normalized = { '.': './' + safeEntry };
      for (const key of Object.keys(info.pkgExports)) {
        if (key === '.' || key.indexOf('*') !== -1) continue;
        const target = pickConditionalEntry(info.pkgExports[key]);
        const safeTarget = stripRelPath(target);
        if (safeTarget) normalized[key] = './' + safeTarget;
      }
      modPkg.exports = normalized;
    }
    ctx.vfs.writeFileSync(modPkgPath, JSON.stringify(modPkg, null, 2) + '\n');
    if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', modPkgPath);

    // Populate node_modules/.bin/<binName> shims when package declares `bin`
    if (info.pkgBin) {
      const nodeModulesRoot = dir.slice(0, dir.length - name.length - 1);
      const binDir = PosixPath.join(nodeModulesRoot, '.bin');
      const binEntries =
        typeof info.pkgBin === 'string'
          ? { [name.includes('/') ? name.split('/').pop() : name]: info.pkgBin }
          : typeof info.pkgBin === 'object'
            ? info.pkgBin
            : {};
      const validShims = [];
      for (const [binName, relBin] of Object.entries(binEntries)) {
        if (!isSafeBinName(binName) || typeof relBin !== 'string') continue;
        const targetScript = resolveContainedPath(dir, relBin);
        const shimPath = resolveContainedPath(binDir, binName);
        if (!targetScript || !shimPath) continue;
        validShims.push({ shimPath, targetScript });
      }
      if (validShims.length > 0) {
        ensureDirSync(ctx.vfs, binDir, ctx.emitMutation);
        for (const { shimPath, targetScript } of validShims) {
          const shimSource = `// Auto-generated bin shim for ${name}\nrequire(${JSON.stringify(targetScript)});\n`;
          ctx.vfs.writeFileSync(shimPath, shimSource);
          if (typeof ctx.vfs.chmodSync === 'function') {
            try {
              ctx.vfs.chmodSync(shimPath, 0o755);
            } catch (_err) {
              void _err;
            }
          }
          if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', shimPath);
        }
      }
    }
  }
}

const PACKAGE_INSTALL_CONCURRENCY = 8;

async function drainDynamicQueue(queue, concurrency, processItem) {
  const limit = Math.max(1, concurrency);
  let active = 0;
  let settled = false;

  return new Promise<void>((resolve, reject) => {
    function pump() {
      if (settled) return;
      if (queue.length === 0 && active === 0) {
        settled = true;
        resolve();
        return;
      }
      while (active < limit && queue.length > 0) {
        const item = queue.shift();
        active++;
        Promise.resolve()
          .then(() => processItem(item))
          .then(
            () => {
              active--;
              pump();
            },
            (err) => {
              active--;
              if (!settled) {
                settled = true;
                reject(err);
              }
            }
          );
      }
    }

    pump();
  });
}

function writeInstallManifests(ctx, directSpecs, installed, isDev) {
  const { path: pkgPath, data: pkgData } = readPackageJson(ctx.vfs, ctx.cwd);
  const depField = isDev ? 'devDependencies' : 'dependencies';
  if (!pkgData[depField]) pkgData[depField] = {};

  for (const spec of directSpecs) {
    if (!spec || !spec.name) continue;
    pkgData[depField][spec.name] =
      spec.range || (spec.version ? `^${spec.version}` : pkgData[depField][spec.name] || 'latest');
  }
  writePackageJson(ctx.vfs, pkgPath, pkgData, ctx.emitMutation);

  // Also maintain package-lock.json in the same directory for deterministic lockfile verification
  try {
    const lockPath = PosixPath.join(PosixPath.dirname(pkgPath), 'package-lock.json');
    let lockData = {
      name: pkgData.name || 'workspace',
      version: pkgData.version || '1.0.0',
      lockfileVersion: 3,
      packages: {}
    };
    if (ctx.vfs.existsSync(lockPath)) {
      const rawLock = String(ctx.vfs.readFileSync(lockPath, 'utf8') || '');
      const parsedLock = JSON.parse(rawLock);
      if (parsedLock && typeof parsedLock === 'object') {
        lockData = parsedLock;
        if (!lockData.packages || typeof lockData.packages !== 'object') lockData.packages = {};
      }
    }
    for (const inst of installed) {
      if (inst && inst.name) {
        const ver = inst.version || '1.0.0';
        const resolvedUrl =
          buildCdnPackageUrl({ base: CDN_NPM_BASE, pkgName: inst.name, version: ver }) || '';
        lockData.packages[`node_modules/${inst.name}`] = {
          version: ver,
          resolved: resolvedUrl
        };
      }
    }
    ctx.vfs.writeFileSync(lockPath, JSON.stringify(lockData, null, 2) + '\n');
    if (typeof ctx.emitMutation === 'function') ctx.emitMutation('modify', lockPath);
  } catch (err) {
    _shellLogger.debug('Could not write package-lock.json during installPackageBatch.', err);
  }
}

async function installPackageBatch(pkgSpecs, ctx, opts) {
  const options = opts || {};
  const lineCb = typeof options.onLine === 'function' ? options.onLine : null;
  const isDev = Boolean(options.dev);
  const deferManifestWrite = Boolean(options.deferManifestWrite);
  const strict = Boolean(options.strict);
  const replaceExisting = Boolean(options.replaceExisting);

  const fetchImpl = packageCtxFetch(ctx);
  const seen =
    ctx.shell && ctx.shell._cdnSeen
      ? ctx.shell._cdnSeen
      : ctx.shell
        ? (ctx.shell._cdnSeen = new Set())
        : new Set();

  const queue = [];
  const requested = new Set();
  const directMap = new Map();
  const failed = [];

  for (const rawSpec of pkgSpecs || []) {
    const { name: pkgName, range } = parsePackageSpec(rawSpec);
    if (!pkgName) continue;
    if (!isValidNpmPackageName(pkgName)) {
      const reason = `${pkgName}: invalid npm package name`;
      failed.push({ name: pkgName, range, reason });
      if (lineCb) lineCb({ name: pkgName, error: reason });
      continue;
    }
    const rangeRes = normalizeNpmVersionRange(range);
    if (!rangeRes.ok) {
      const reason = `${pkgName}@${range}: invalid npm version range`;
      failed.push({ name: pkgName, range, reason });
      if (lineCb) lineCb({ name: pkgName, error: reason });
      continue;
    }
    const normalizedRange = rangeRes.range;
    if (!directMap.has(pkgName)) {
      directMap.set(pkgName, { name: pkgName, range: normalizedRange, version: null });
    }
    if (!requested.has(pkgName)) {
      requested.add(pkgName);
      queue.push({ name: pkgName, range: normalizedRange, direct: true });
    }
  }

  const installed = [];
  let warning = failed.length > 0 ? failed[0].reason : null;
  const fileFetchLimiter = createConcurrencyLimiter(
    typeof options.fileFetchConcurrency === 'number' && options.fileFetchConcurrency > 0
      ? Math.floor(options.fileFetchConcurrency)
      : CDN_FILE_FETCH_CONCURRENCY
  );

  await drainDynamicQueue(queue, PACKAGE_INSTALL_CONCURRENCY, async (item) => {
    if (replaceExisting && item.direct) {
      for (const key of Array.from(seen)) {
        if (typeof key === 'string' && key.startsWith(`${item.name}@`)) {
          seen.delete(key);
        }
      }
    }
    const info = fetchImpl
      ? await downloadPackageFiles(fetchImpl, item.name, item.range, seen, {
          strict: Boolean(strict && item.direct),
          force: Boolean(replaceExisting && item.direct),
          fileFetchLimiter
        })
      : { ok: false, reason: `${item.name}: no fetch implementation available` };

    if (!info.ok) {
      if (info.invalidSpec || (strict && item.direct)) {
        directMap.delete(item.name);
        failed.push({ name: item.name, range: item.range, reason: info.reason });
        if (!warning) warning = info.reason;
        if (lineCb) lineCb({ name: item.name, error: info.reason });
        return;
      }
      // Final fallback: an empty stub so offline demos still resolve the module.
      writeInstalledPackageFiles(ctx, installTargetDirs(ctx, item.name), item.name, {
        version: '0.0.0',
        entry: 'index.js',
        files: [{ rel: 'index.js', content: 'module.exports = {};\n' }]
      });
      if (!warning) warning = info.reason;
      installed.push({ name: item.name, version: '0.0.0' });
      if (lineCb) lineCb({ name: item.name, version: '0.0.0', offline: true });
      return;
    }

    const targetDirs = installTargetDirs(ctx, item.name);
    if (replaceExisting && item.direct) {
      for (const modDir of targetDirs) {
        removeDirRecursive(ctx.vfs, modDir, ctx.emitMutation);
      }
    }
    writeInstalledPackageFiles(ctx, targetDirs, item.name, info);
    const resolvedVersion = info.version || '1.0.0';
    installed.push({ name: item.name, version: resolvedVersion });
    if (lineCb)
      lineCb({ name: item.name, version: resolvedVersion, deduped: Boolean(info.deduped) });
    if (directMap.has(item.name)) {
      directMap.get(item.name).version = info.version || null;
    }

    for (const dep of info.deps || []) {
      const depName = dep && typeof dep === 'object' ? dep.name : parsePackageSpec(dep).name;
      const depRange = dep && typeof dep === 'object' ? dep.range : parsePackageSpec(dep).range;
      if (!depName || !isValidNpmPackageName(depName)) continue;
      const depRangeRes = normalizeNpmVersionRange(depRange || null);
      if (!depRangeRes.ok) {
        if (!warning) warning = `${depName}@${depRange}: invalid npm version range`;
        continue;
      }
      if (!requested.has(depName)) {
        requested.add(depName);
        queue.push({ name: depName, range: depRangeRes.range, direct: false });
      }
    }
  });

  const directSpecs = Array.from(directMap.values());
  if (!deferManifestWrite && directSpecs.length > 0) {
    writeInstallManifests(ctx, directSpecs, installed, isDev);
  }

  return {
    ok: failed.length === 0 && (directSpecs.length > 0 || (pkgSpecs || []).length === 0),
    directSpecs,
    installed,
    failed,
    warning
  };
}

// Build a live install log: each line is streamed to the terminal as it
// happens (when possible) and accumulated so the command can also return it.
function createInstallEmitter(ctx, sink) {
  const stream = ctx && typeof ctx.onStdout === 'function' ? ctx.onStdout : null;
  return function emit(text) {
    if (!text) return;
    sink.push(text);
    if (stream) stream(text);
  };
}

function formatInstallLine(info) {
  if (!info || !info.name) return '';
  const suffix = info.offline ? ' (offline fallback)' : info.deduped ? ' (deduped)' : '';
  return `  + ${info.name}@${info.version || '1.0.0'}${suffix}\n`;
}

function countInstalledPackages(results) {
  const seen = new Set();
  for (const r of results) {
    if (!r) continue;
    if (r.name) seen.add(r.name);
    for (const p of r.installed || []) {
      if (p && p.name) seen.add(p.name);
    }
  }
  return seen.size;
}

// Resolve + install a list of specs while printing a realistic transcript,
// so `npm install` / `bun add` look like the real tools instead of a terse
// "saved N package(s)".
async function runInstallTranscript(pkgs, ctx, opts) {
  const options = opts || {};
  const manager = options.manager || 'bun';
  const header =
    options.header || (manager === 'npm' ? 'npm install v10.2.0' : 'bun add v1.1.20 (1.1.20)');
  const out = [];
  const emit = createInstallEmitter(ctx, out);
  const started = Date.now();
  emit(`${header}\n\nResolving dependencies...\n`);
  const batch = await installPackageBatch(pkgs, ctx, {
    onLine: (info) => emit(formatInstallLine(info)),
    dev: Boolean(options.dev),
    deferManifestWrite: true
  });
  if (batch.directSpecs.length > 0) {
    writeInstallManifests(ctx, batch.directSpecs, batch.installed, Boolean(options.dev));
  }
  const warning = batch.warning;
  const count = countInstalledPackages([{ installed: batch.installed }]);
  const ms = Date.now() - started;
  if (manager === 'npm') {
    emit(`\nadded ${count} package(s) in ${ms}ms\n`);
  } else if (manager === 'pnpm') {
    emit(
      `\nPackages: +${count}\n${'+'.repeat(Math.min(count, 40))}\nDone in ${ms}ms using pnpm v9.0.0\n`
    );
  } else {
    emit(`Saved lockfile\n\n${count} package(s) installed [${ms}ms]\n`);
  }
  return {
    code: batch.failed.length > 0 && batch.installed.length === 0 ? 1 : 0,
    stdout: out.join(''),
    stderr: warning
      ? `${manager === 'npm' ? 'npm warn' : manager === 'pnpm' ? 'pnpm warn' : 'bun warn'} ${warning}\n`
      : ''
  };
}

function uninstallPackage(pkgName, ctx) {
  const { path: pkgPath, data: pkgData } = readPackageJson(ctx.vfs, ctx.cwd);
  let changed = false;
  if (pkgData.dependencies && pkgName in pkgData.dependencies) {
    delete pkgData.dependencies[pkgName];
    changed = true;
  }
  if (pkgData.devDependencies && pkgName in pkgData.devDependencies) {
    delete pkgData.devDependencies[pkgName];
    changed = true;
  }
  if (changed) {
    writePackageJson(ctx.vfs, pkgPath, pkgData, ctx.emitMutation);
  }

  try {
    const lockPath = PosixPath.join(PosixPath.dirname(pkgPath), 'package-lock.json');
    if (ctx.vfs && typeof ctx.vfs.existsSync === 'function' && ctx.vfs.existsSync(lockPath)) {
      const rawLock = String(ctx.vfs.readFileSync(lockPath, 'utf8') || '');
      const parsedLock = JSON.parse(rawLock);
      const lockKey = `node_modules/${pkgName}`;
      if (parsedLock && parsedLock.packages && lockKey in parsedLock.packages) {
        delete parsedLock.packages[lockKey];
        ctx.vfs.writeFileSync(lockPath, JSON.stringify(parsedLock, null, 2) + '\n');
        if (typeof ctx.emitMutation === 'function') ctx.emitMutation('modify', lockPath);
      }
    }
  } catch (err) {
    _shellLogger.debug('Could not update package-lock.json during uninstallPackage.', err);
  }

  if (ctx.shell && ctx.shell._cdnSeen instanceof Set) {
    for (const key of Array.from(ctx.shell._cdnSeen)) {
      if (typeof key === 'string' && key.startsWith(`${pkgName}@`)) {
        ctx.shell._cdnSeen.delete(key);
      }
    }
  }

  const targetDirs = ['/workspace/node_modules/' + pkgName];
  const cwdTarget = PosixPath.join(ctx.cwd || '/workspace', 'node_modules', pkgName);
  if (!targetDirs.includes(cwdTarget)) targetDirs.push(cwdTarget);

  for (const modDir of targetDirs) {
    removeDirRecursive(ctx.vfs, modDir, ctx.emitMutation);
  }
}

function listDependencies(ctx) {
  const { data: pkgData } = readPackageJson(ctx.vfs, ctx.cwd);
  const deps = Object.assign({}, pkgData.dependencies || {});
  let out = `${pkgData.name || 'project'}@${pkgData.version || '1.0.0'} ${ctx.cwd || '/workspace'}\n`;
  const keys = Object.keys(deps);
  if (keys.length === 0) {
    out += '└── (empty)\n';
  } else {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = String(deps[k]).replace(/^[\^~]/, '');
      const prefix = i === keys.length - 1 ? '└── ' : '├── ';
      out += `${prefix}${k}@${v}\n`;
    }
  }
  return out;
}

function quoteShellArg(arg) {
  const s = String(arg ?? '');
  if (s.length === 0) return "''";
  if (!/[\s"'\\$&|;<>()`!*?~#]/.test(s)) return s;
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

async function runPackageScript(scriptName, scriptArgs, ctx): Promise<ShellCommandResult> {
  const { data: pkgData } = readPackageJson(ctx.vfs, ctx.cwd);
  if (!pkgData.scripts || !pkgData.scripts[scriptName]) {
    return { code: 1, stdout: '', stderr: `npm ERR! Missing script: "${scriptName}"\n` };
  }
  let cmd = pkgData.scripts[scriptName];
  if (scriptArgs && scriptArgs.length > 0) {
    cmd += ' ' + scriptArgs.map(quoteShellArg).join(' ');
  }
  const fallback = (await tryDevScriptFallback(scriptName, cmd, ctx)) as ShellCommandResult | null;
  if (fallback) return fallback;
  const binPrefix = `${PosixPath.join(ctx.cwd || '/workspace', 'node_modules/.bin')}:/workspace/node_modules/.bin`;
  const scriptEnv = {
    ...ctx.env,
    PATH:
      ctx.env && ctx.env.PATH
        ? `${binPrefix}:${ctx.env.PATH}`
        : `${binPrefix}:/usr/local/bin:/usr/bin:/bin`
  };
  const subRes = await ctx.shell.execute(cmd, {
    cwd: ctx.cwd,
    env: scriptEnv,
    stdin: ctx.stdin,
    signal: ctx.signal,
    isBackground: ctx.isBackground,
    onStdout: ctx.onStdout,
    onStderr: ctx.onStderr,
    onRequestStdin:
      ctx.onRequestStdin ||
      (ctx.shell && ctx.shell.options ? ctx.shell.options.onRequestStdin : undefined)
  });
  return {
    code: subRes.code !== undefined ? subRes.code : 0,
    stdout: subRes.stdout || '',
    stderr: subRes.stderr || '',
    alreadyStreamed: Boolean(ctx.onStdout),
    aborted: subRes.aborted
  };
}

// ---------------------------------------------------------------------------
// Built-in static preview server (`serve` / `npm run dev` fallback).
//
// Serves the virtual filesystem over a virtual port so the in-browser Web
// Preview can render a project. `.ts/.tsx/.jsx` sources are transpiled to
// browser-native ESM on the fly, and bare specifiers are resolved to jsDelivr
// `+esm` builds through an injected import map — no bundler required.
// ---------------------------------------------------------------------------

const CDN_ESM_BASE = 'https://cdn.jsdelivr.net/npm';

const PREVIEW_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.tsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8'
};

function isBinaryPreviewMime(mime) {
  const clean = String(mime || '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (!clean) return false;
  return !(
    clean.startsWith('text/') ||
    clean === 'application/javascript' ||
    clean === 'application/json' ||
    clean === 'application/xml' ||
    clean === 'application/xhtml+xml' ||
    clean === 'image/svg+xml'
  );
}

function previewMimeFor(p) {
  const lower = String(p).toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  return PREVIEW_MIME[lower.slice(dot)] || 'application/octet-stream';
}

function isPreviewScriptPath(p) {
  return /\.(?:[cm]?jsx?|tsx?)$/i.test(p) && !/\.d\.ts$/i.test(p);
}

// Collect bare (non-relative) module specifiers referenced by a source file.
function extractBareSpecifiers(code) {
  const out = new Set();
  const patterns = [
    /\bfrom\s*['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g,
    /\brequire\s*\(\s*['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g,
    /\bimport\s*\(\s*['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g,
    /\bimport\s*['"]((?:@[^'"/]+\/)?[^'"./][^'"]*)['"]/g
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(code)) !== null) {
      const spec = m[1];
      if (!spec || spec.startsWith('.') || spec.startsWith('/') || spec.includes(':')) continue;
      out.add(spec);
    }
  }
  return Array.from(out);
}

const PINNED_REACT_MAJOR_VERSIONS = {
  '19': '19.3.1'
};

function normalizeVersionRange(range) {
  if (range === null || range === undefined) return 'latest';
  if (typeof range !== 'string') return null;
  const v = range.trim();
  if (!v || v === '*' || v === 'latest' || /^workspace:(?:\*|\^|~)$/.test(v)) return 'latest';
  const res = normalizeNpmVersionRange(v, { stripRangePrefix: true });
  if (!res.ok) return null;
  return res.range || 'latest';
}

function pinFloatingReactVersion(pkgName, version) {
  if (pkgName !== 'react' && pkgName !== 'react-dom') return version;
  const m = /^(\d+)(?:\.(?:x|\*))?$/i.exec(String(version || ''));
  if (m && PINNED_REACT_MAJOR_VERSIONS[m[1]]) {
    return PINNED_REACT_MAJOR_VERSIONS[m[1]];
  }
  return version;
}

function resolveBareVersion(vfs, rootDir, pkgName) {
  if (!isValidNpmPackageName(pkgName)) return null;
  try {
    const modPkg = PosixPath.join(rootDir, 'node_modules', pkgName, 'package.json');
    if (vfs.existsSync(modPkg)) {
      const parsed = JSON.parse(vfs.readFileSync(modPkg, 'utf8'));
      if (parsed && parsed.version !== undefined) {
        if (isValidResolvedNpmVersion(parsed.version)) return parsed.version;
        _shellLogger.warn('Rejected invalid installed module version.', {
          pkgName,
          version: parsed.version
        });
        return null;
      }
    }
  } catch (err) {
    _shellLogger.debug('Could not read installed module package.json.', pkgName, err);
  }
  try {
    for (const dir of [rootDir, '/workspace']) {
      const pkgPath = PosixPath.join(dir, 'package.json');
      if (!vfs.existsSync(pkgPath)) continue;
      const parsed = JSON.parse(vfs.readFileSync(pkgPath, 'utf8'));
      const deps = Object.assign(
        {},
        parsed.dependencies || {},
        parsed.devDependencies || {},
        parsed.peerDependencies || {}
      );
      if (Object.hasOwn(deps, pkgName)) {
        const normalized = normalizeVersionRange(deps[pkgName]);
        if (!normalized) {
          _shellLogger.warn('Rejected invalid package.json version range in preview.', {
            pkgName,
            range: deps[pkgName]
          });
          return null;
        }
        return pinFloatingReactVersion(pkgName, normalized);
      }
    }
  } catch (err) {
    _shellLogger.debug(
      'Could not read workspace package.json for version resolution.',
      pkgName,
      err
    );
  }
  return 'latest';
}

function cdnEsmUrl(pkgName, version, subpath) {
  return buildCdnPackageUrl({
    base: CDN_ESM_BASE,
    pkgName,
    version,
    subpath: subpath ? String(subpath).replace(/^\/+|\/+$/g, '') : null,
    suffix: '+esm'
  });
}

function buildPreviewImportMap(vfs, rootDir, specifiers) {
  const imports = {};
  const entries = [];
  const resolvedByPkg = {};
  for (const spec of specifiers) {
    const rawSpec = String(spec || '');
    const parts = rawSpec.split('/');
    const pkgName = rawSpec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (!pkgName || !isValidNpmPackageName(pkgName)) {
      _shellLogger.warn('Omitted invalid npm package specifier from preview import map.', {
        spec: rawSpec
      });
      continue;
    }
    const rawSubpath = rawSpec.slice(pkgName.length).replace(/^\/+/, '');
    let subpath = '';
    if (rawSubpath) {
      const normalizedSub = normalizeNpmSubpath(rawSubpath);
      if (!normalizedSub) {
        _shellLogger.warn('Omitted invalid npm subpath from preview import map.', {
          spec: rawSpec
        });
        continue;
      }
      subpath = normalizedSub;
    }
    const version = resolveBareVersion(vfs, rootDir, pkgName);
    if (!version || !isValidNpmVersionRange(version)) {
      _shellLogger.warn('Omitted specifier with invalid version from preview import map.', {
        spec: rawSpec,
        pkgName,
        version
      });
      continue;
    }
    if (!resolvedByPkg[pkgName]) resolvedByPkg[pkgName] = version;
    entries.push({ spec: rawSpec, pkgName, subpath, version });
  }
  const reactVer = resolvedByPkg['react'];
  const reactDomVer = resolvedByPkg['react-dom'];
  let sharedReactVersion = null;
  if (reactVer && reactVer !== 'latest') {
    sharedReactVersion = pinFloatingReactVersion('react', reactVer);
  } else if (reactDomVer && reactDomVer !== 'latest') {
    sharedReactVersion = pinFloatingReactVersion('react-dom', reactDomVer);
  }
  for (const entry of entries) {
    const { spec, pkgName, subpath } = entry;
    const version =
      sharedReactVersion &&
      (pkgName === 'react' || pkgName === 'react-dom') &&
      entry.version === 'latest'
        ? sharedReactVersion
        : pinFloatingReactVersion(pkgName, entry.version);
    if (subpath && /\.css$/i.test(subpath)) {
      const cssHref = buildCdnPackageUrl({
        base: CDN_ESM_BASE,
        pkgName,
        version,
        subpath
      });
      if (!cssHref) {
        _shellLogger.warn('Omitted unsafe CSS loader URL from preview import map.', {
          spec,
          pkgName,
          version,
          subpath
        });
        continue;
      }
      const loader = `if(typeof document!=='undefined'){const l=document.createElement('link');l.rel='stylesheet';l.href=${JSON.stringify(cssHref)};document.head.appendChild(l);}export default ${JSON.stringify(cssHref)};`;
      imports[spec] = `data:text/javascript;charset=utf-8,${encodeURIComponent(loader)}`;
      continue;
    }
    const esmUrl = cdnEsmUrl(pkgName, version, subpath || undefined);
    if (!esmUrl) {
      _shellLogger.warn('Omitted unsafe ESM URL from preview import map.', {
        spec,
        pkgName,
        version,
        subpath
      });
      continue;
    }
    imports[spec] = esmUrl;
  }
  return imports;
}

// Some templates pin a CDN URL in the source instead of importing a bare
// specifier, e.g. `import React from "https://cdn.jsdelivr.net/npm/react@19.3.1/+esm"`.
// Those URL specifiers are resolved by the browser directly, so they bypass the
// generated import map (and with it the project's declared version and the
// multi-CDN fallback). Import maps can remap URL specifiers, so alias each
// literal URL found in the project to the resolved bare-specifier URL.
// The pinned version is kept when the project has no dependency to resolve.
const PINNED_CDN_URL_RE =
  /https?:\/\/(?:cdn\.jsdelivr\.net\/npm|esm\.sh)\/((?:@[^\/'"`@\s]+\/)?[^\/'"`@\s]+)@([^\s'"`),;]+)/g;

function aliasPinnedCdnUrls(vfs, rootDir, text, importMap) {
  if (!text || typeof text !== 'string') return;
  const re = new RegExp(PINNED_CDN_URL_RE.source, 'g');
  let match;
  while ((match = re.exec(text)) !== null) {
    const url = match[0];
    if (url.includes('${')) continue;
    let pkgName;
    let decodedPinnedVersion;
    try {
      pkgName = decodeURIComponent(match[1]);
      decodedPinnedVersion = decodeURIComponent(match[2].split(/[\/?]/)[0]);
    } catch (_err) {
      continue;
    }
    if (!isValidNpmPackageName(pkgName)) continue;
    const rest = match[2];
    const pinnedVersion = rest.split(/[\/?]/)[0];
    const tail = rest.slice(pinnedVersion.length);
    const rawSubpath =
      tail.startsWith('/') && tail !== '/+esm' ? tail.slice(1).split(/[?#]/)[0] : '';
    const trimmedSubpath = rawSubpath.replace(/^\/+|\/+$/g, '');
    const subpath = trimmedSubpath ? normalizeNpmSubpath(trimmedSubpath) : '';
    if (trimmedSubpath && !subpath) continue;
    const bare = subpath ? `${pkgName}/${subpath}` : pkgName;

    const declared = resolveBareVersion(vfs, rootDir, pkgName);
    const version =
      declared && declared !== 'latest'
        ? declared
        : isValidNpmVersionRange(decodedPinnedVersion)
          ? decodedPinnedVersion
          : null;
    if (!version) continue;
    const target = importMap[bare] || cdnEsmUrl(pkgName, version, subpath || undefined);
    if (target && target !== url) importMap[url] = target;
  }
}

function collectPreviewScriptFiles(vfs, rootDir, maxFiles = 200) {
  const files = [];
  const walk = (dir, depth) => {
    if (depth > 8 || files.length >= maxFiles) return;
    let entries = [];
    try {
      entries = vfs.readdirSync(dir);
    } catch (_) {
      return;
    }
    for (const name of entries) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const full = PosixPath.join(dir, name);
      let st;
      try {
        st = vfs.statSync(full);
      } catch (_) {
        continue;
      }
      const dirFlag =
        st && (typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory);
      if (dirFlag) {
        walk(full, depth + 1);
      } else if (isPreviewScriptPath(name) && files.length < maxFiles) {
        try {
          const content = vfs.readFileSync(full, 'utf8');
          const rel = full.startsWith(rootDir + '/') ? full.slice(rootDir.length + 1) : name;
          files.push({ full, rel, content });
        } catch (err) {
          _shellLogger.debug('Preview script read skipped.', full, err);
        }
      }
    }
  };
  walk(rootDir, 0);
  return files;
}

function collectPreviewAssetFiles(vfs, rootDir, maxFiles = 200) {
  const files = [];
  const walk = (dir, depth) => {
    if (depth > 8 || files.length >= maxFiles) return;
    let entries = [];
    try {
      entries = vfs.readdirSync(dir);
    } catch (_) {
      return;
    }
    for (const name of entries) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const full = PosixPath.join(dir, name);
      let st;
      try {
        st = vfs.statSync(full);
      } catch (_) {
        continue;
      }
      const dirFlag =
        st && (typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory);
      if (dirFlag) {
        walk(full, depth + 1);
      } else if (/\.(?:css|json|svg)$/i.test(name) && files.length < maxFiles) {
        try {
          const content = vfs.readFileSync(full, 'utf8');
          const rel = full.startsWith(rootDir + '/') ? full.slice(rootDir.length + 1) : name;
          files.push({ full, rel, content });
        } catch (err) {
          _shellLogger.debug('Preview asset read skipped.', full, err);
        }
      }
    }
  };
  walk(rootDir, 0);
  return files;
}

function encodeBase64Utf8(str) {
  const text = String(str || '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  return '';
}

function toCanonicalPreviewSourceUrl(relPath) {
  return `codelab://workspace/${String(relPath || '').replace(/^\/+/, '')}`;
}

function appendPreviewSourceMapComments(code, canonicalUrl, map) {
  let out = String(code || '');
  if (!out.endsWith('\n')) out += '\n';
  out += `//# sourceURL=${canonicalUrl}\n`;
  if (map && typeof map === 'object') {
    try {
      const b64 = encodeBase64Utf8(JSON.stringify(map));
      if (b64) {
        out += `//# sourceMappingURL=data:application/json;charset=utf-8;base64,${b64}\n`;
      }
    } catch (err) {
      _shellLogger.debug('Preview source map encoding skipped.', canonicalUrl, err);
    }
  }
  return out;
}

function injectPreviewExtras(html, importMap, sourceMaps = null) {
  let out = html;
  const safeImportMapJson = JSON.stringify({ imports: importMap }, null, 2).replace(
    /</g,
    '\\u003c'
  );
  let headTags = `<script type="importmap">\n${safeImportMapJson}\n</script>`;
  if (sourceMaps && typeof sourceMaps === 'object' && Object.keys(sourceMaps).length > 0) {
    const safeSourceMapsJson = JSON.stringify(sourceMaps).replace(/</g, '\\u003c');
    headTags += `\n    <script type="application/json" id="codelab-preview-sourcemaps">${safeSourceMapsJson}</script>`;
  }
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (m) => `${m}\n    ${headTags}`);
  } else {
    out = headTags + '\n' + out;
  }
  const shim = '<script>window.__CODELAB_PREVIEW__ = true;</script>';
  if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, `${shim}\n</body>`);
  else out = out + '\n' + shim;
  return out;
}

function registerPreviewServer(ctx, rootDir, preferredPort) {
  const portTable = ctx.shell && ctx.shell.portTable;
  if (!portTable || typeof portTable.registerServer !== 'function') return null;

  let port = Number(preferredPort) || 3000;
  const taken = new Set(
    (typeof portTable.listServers === 'function' ? portTable.listServers() : []).map((s) =>
      Number(s.port)
    )
  );
  while (taken.has(port)) port++;

  const exists = (p) => {
    try {
      return ctx.vfs.existsSync(p);
    } catch (_) {
      return false;
    }
  };
  const isDir = (p) => {
    try {
      const st = ctx.vfs.statSync(p);
      return Boolean(
        st && (typeof st.isDirectory === 'function' ? st.isDirectory() : st.isDirectory)
      );
    } catch (_) {
      return false;
    }
  };
  const isFile = (p) => exists(p) && !isDir(p);
  const readText = (p) => {
    try {
      return ctx.vfs.readFileSync(p, 'utf8');
    } catch (_) {
      return null;
    }
  };

  const isWithinRoot = (p) => {
    const rootPrefix = rootDir === '/' ? '/' : rootDir + '/';
    return p === rootDir || p.startsWith(rootPrefix);
  };

  const resolveLocalTarget = (baseDir, rawSpec) => {
    if (!rawSpec || typeof rawSpec !== 'string') return null;
    const clean = rawSpec.split(/[?#]/)[0].trim();
    if (!clean || /^(?:https?:|data:|blob:|\/\/)/i.test(clean)) return null;
    const candidateBase = clean.startsWith('/')
      ? PosixPath.join(rootDir, clean.replace(/^\/+/, ''))
      : PosixPath.join(baseDir, clean);
    if (!isWithinRoot(candidateBase)) return null;
    if (isFile(candidateBase)) return candidateBase;
    const cands = [
      candidateBase + '.tsx',
      candidateBase + '.ts',
      candidateBase + '.jsx',
      candidateBase + '.js',
      candidateBase + '.mjs',
      candidateBase + '.cjs',
      PosixPath.join(candidateBase, 'index.tsx'),
      PosixPath.join(candidateBase, 'index.ts'),
      PosixPath.join(candidateBase, 'index.jsx'),
      PosixPath.join(candidateBase, 'index.js')
    ];
    for (const c of cands) {
      if (isWithinRoot(c) && isFile(c)) return c;
    }
    return null;
  };

  const toRelPath = (fullPath) =>
    fullPath.startsWith(rootDir + '/')
      ? fullPath.slice(rootDir.length + 1)
      : fullPath.replace(/^\/+/, '');

  const toLocalImportKey = (fullPath) => `@codelab-local/${toRelPath(fullPath)}`;

  const toNormalizedCssPath = (fullPath) => {
    if (!fullPath || typeof fullPath !== 'string') return '';
    let rel = fullPath;
    if (rel.startsWith('/workspace/')) {
      rel = rel.slice('/workspace/'.length);
    } else {
      const rootPrefix = rootDir === '/' ? '/' : rootDir + '/';
      if (rel.startsWith(rootPrefix)) {
        rel = rel.slice(rootPrefix.length);
      }
    }
    return rel
      .replace(/\\/g, '/')
      .split(/[?#]/)[0]
      .replace(/^(?:\.\/)+/, '')
      .replace(/^\/+/, '');
  };

  const transpileAndRewriteLocalImports = (code, sourcePath) => {
    const rel = toRelPath(sourcePath);
    const url = toCanonicalPreviewSourceUrl(rel);
    let out = code;
    let map = null;
    try {
      const rm = getRuntimeModule();
      if (rm && typeof rm.transpileForBrowser === 'function') {
        const res = rm.transpileForBrowser(out, rel, { keepEsm: true, sourceMap: true });
        if (res && typeof res === 'object' && typeof res.code === 'string') {
          out = res.code;
          map = res.map || null;
        } else if (typeof res === 'string') {
          out = res;
        }
      }
    } catch (err) {
      _shellLogger.warn(`Preview script transpilation failed for ${sourcePath}.`, err);
    }
    const fromDir = PosixPath.dirname(sourcePath);
    const rewriteSpec = (spec) => {
      if (!spec || (!spec.startsWith('.') && !spec.startsWith('/'))) return spec;
      const resolved = resolveLocalTarget(fromDir, spec);
      return resolved ? toLocalImportKey(resolved) : spec;
    };
    out = out.replace(
      /(\b(?:from|import)\s*['"])(\.{1,2}\/[^'"]+|\/[^'"]+)(['"])/g,
      (_, pre, spec, post) => `${pre}${rewriteSpec(spec)}${post}`
    );
    out = out.replace(
      /(\bimport\s*\(\s*['"])(\.{1,2}\/[^'"]+|\/[^'"]+)(['"]\s*\))/g,
      (_, pre, spec, post) => `${pre}${rewriteSpec(spec)}${post}`
    );
    return {
      code: appendPreviewSourceMapComments(out, url, map),
      map,
      rel,
      url
    };
  };

  const inlineLocalCssImports = (cssText, cssDir) => {
    if (!cssText) return '';
    return cssText.replace(
      /@import\s+(?:url\(\s*['"]?([^'")]+)['"]?\s*\)|['"]([^'"]+)['"])\s*;?/gi,
      (full, u1, u2) => {
        const spec = (u1 || u2 || '').trim();
        if (!spec || /^(?:https?:|data:|\/\/)/i.test(spec)) return full;
        if (spec === 'tailwindcss') return '';
        const subTarget = resolveLocalTarget(cssDir, spec);
        if (subTarget && /\.css$/i.test(subTarget)) {
          const subCss = readText(subTarget);
          if (subCss !== null) return subCss;
        }
        return '';
      }
    );
  };

  const buildHtmlPreviewResponse = (htmlBody, htmlTargetPath) => {
    const scriptFiles = collectPreviewScriptFiles(ctx.vfs, rootDir);
    const assetFiles = collectPreviewAssetFiles(ctx.vfs, rootDir);
    const specifiers = new Set();
    const compiledScripts = [];
    const sourceMaps = {};
    for (const f of scriptFiles) {
      for (const s of extractBareSpecifiers(f.content)) specifiers.add(s);
      const compiled = transpileAndRewriteLocalImports(f.content, f.full);
      for (const s of extractBareSpecifiers(compiled.code)) specifiers.add(s);
      compiledScripts.push({ file: f, compiled });
    }
    // Also scan inline module scripts in HTML for bare specifiers
    const inlineScriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let inlineMatch;
    while ((inlineMatch = inlineScriptRe.exec(htmlBody)) !== null) {
      if (inlineMatch[1]) {
        for (const s of extractBareSpecifiers(inlineMatch[1])) specifiers.add(s);
      }
    }

    const importMap = buildPreviewImportMap(ctx.vfs, rootDir, specifiers);
    for (const f of scriptFiles) aliasPinnedCdnUrls(ctx.vfs, rootDir, f.content, importMap);
    aliasPinnedCdnUrls(ctx.vfs, rootDir, htmlBody, importMap);
    for (const { file, compiled } of compiledScripts) {
      const key = toLocalImportKey(file.full);
      importMap[key] = `data:text/javascript;charset=utf-8,${encodeURIComponent(compiled.code)}`;
      sourceMaps[compiled.url] = {
        file: compiled.rel,
        source: file.content,
        map: compiled.map
      };
    }

    let needsTailwindBrowser = false;
    for (const af of assetFiles) {
      const key = toLocalImportKey(af.full);
      if (/\.css$/i.test(af.full)) {
        if (/@import\s+['"]tailwindcss['"]/i.test(af.content)) {
          needsTailwindBrowser = true;
        }
        const resolvedCss = inlineLocalCssImports(af.content, PosixPath.dirname(af.full));
        const normCssPath = toNormalizedCssPath(af.full) || af.rel;
        const cssModuleJs = `const __css=${JSON.stringify(resolvedCss)};if(typeof document!=='undefined'){const __s=document.createElement('style');__s.setAttribute('data-codelab-css',${JSON.stringify(af.rel)});__s.setAttribute('data-codelab-css-path',${JSON.stringify(normCssPath)});__s.textContent=__css;document.head.appendChild(__s);}export default __css;`;
        importMap[key] = `data:text/javascript;charset=utf-8,${encodeURIComponent(cssModuleJs)}`;
      } else if (/\.json$/i.test(af.full)) {
        const jsonModuleJs = `export default ${af.content.trim() || 'null'};`;
        importMap[key] = `data:text/javascript;charset=utf-8,${encodeURIComponent(jsonModuleJs)}`;
      } else if (/\.svg$/i.test(af.full)) {
        const svgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(af.content)}`;
        const svgModuleJs = `export default ${JSON.stringify(svgDataUrl)};`;
        importMap[key] = `data:text/javascript;charset=utf-8,${encodeURIComponent(svgModuleJs)}`;
      }
    }

    const htmlDir = PosixPath.dirname(htmlTargetPath);
    let transformedHtml = htmlBody.replace(/%PUBLIC_URL%\//g, '/').replace(/%PUBLIC_URL%/g, '');

    // Auto-inject entry script for Create React App / bundler templates where index.html omits <script src="...">
    const hasLocalScriptTag = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i.test(
      transformedHtml
    );
    if (!hasLocalScriptTag) {
      const defaultEntries = [
        '/src/main.tsx',
        '/src/main.jsx',
        '/src/main.ts',
        '/src/main.js',
        '/src/index.tsx',
        '/src/index.jsx',
        '/src/index.ts',
        '/src/index.js'
      ];
      for (const cand of defaultEntries) {
        if (isFile(PosixPath.join(rootDir, cand.slice(1)))) {
          const entryTag = `<script type="module" src="${cand}"></script>`;
          if (/<\/body>/i.test(transformedHtml)) {
            transformedHtml = transformedHtml.replace(/<\/body>/i, `  ${entryTag}\n</body>`);
          } else {
            transformedHtml += `\n${entryTag}`;
          }
          break;
        }
      }
    }

    // Inline local <link rel="stylesheet" href="..."> so styles work in opaque-origin / srcdoc frames
    transformedHtml = transformedHtml.replace(/<link\b([^>]*?)>/gi, (fullTag, attrs) => {
      if (!/\brel\s*=\s*["']stylesheet["']/i.test(attrs)) return fullTag;
      const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!hrefMatch) return fullTag;
      const cssTarget = resolveLocalTarget(htmlDir, hrefMatch[1]);
      if (!cssTarget || !/\.css$/i.test(cssTarget)) return fullTag;
      const cssContent = readText(cssTarget);
      if (cssContent === null) return fullTag;
      if (/@import\s+['"]tailwindcss['"]/i.test(cssContent)) {
        needsTailwindBrowser = true;
      }
      const resolvedCss = inlineLocalCssImports(cssContent, PosixPath.dirname(cssTarget)).replace(
        /<\/style/gi,
        '<\\/style'
      );
      const normCssPath = toNormalizedCssPath(cssTarget);
      const safeHref = hrefMatch[1].replace(/"/g, '&quot;');
      const safeCssPath = normCssPath.replace(/"/g, '&quot;');
      return `<style data-codelab-href="${safeHref}" data-codelab-css-path="${safeCssPath}">\n${resolvedCss}\n</style>`;
    });

    // Inline local <script ... src="..."></script> so entry modules & scripts execute reliably in opaque-origin / srcdoc frames
    transformedHtml = transformedHtml.replace(
      /<script\b([^>]*?)>\s*<\/script>/gi,
      (fullTag, attrs) => {
        const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
        if (!srcMatch) return fullTag;
        const scriptTarget = resolveLocalTarget(htmlDir, srcMatch[1]);
        if (!scriptTarget || !isPreviewScriptPath(scriptTarget)) return fullTag;
        const rawScript = readText(scriptTarget);
        if (rawScript === null) return fullTag;
        const escapedSrc = srcMatch[1].replace(/"/g, '&quot;');
        const key = toLocalImportKey(scriptTarget);
        const isMod =
          /\btype\s*=\s*["']module["']/i.test(attrs) ||
          /\.(?:tsx|ts|jsx|mjs)$/i.test(scriptTarget) ||
          /^\s*(?:import|export)\b/m.test(rawScript);
        if (isMod) {
          if (!Object.hasOwn(importMap, key)) {
            const compiled = transpileAndRewriteLocalImports(rawScript, scriptTarget);
            importMap[key] =
              `data:text/javascript;charset=utf-8,${encodeURIComponent(compiled.code)}`;
            sourceMaps[compiled.url] = {
              file: compiled.rel,
              source: rawScript,
              map: compiled.map
            };
          }
          return `<script type="module" data-codelab-src="${escapedSrc}">import ${JSON.stringify(key)};</script>`;
        }
        const compiled = transpileAndRewriteLocalImports(rawScript, scriptTarget);
        sourceMaps[compiled.url] = {
          file: compiled.rel,
          source: rawScript,
          map: compiled.map
        };
        const dataSrc = `data:text/javascript;charset=utf-8,${encodeURIComponent(compiled.code)}`;
        return `<script src="${dataSrc}" data-codelab-src="${escapedSrc}"></script>`;
      }
    );

    if (needsTailwindBrowser && !transformedHtml.includes('@tailwindcss/browser')) {
      const twTag = '<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>';
      if (/<head[^>]*>/i.test(transformedHtml)) {
        transformedHtml = transformedHtml.replace(/<head[^>]*>/i, (m) => `${m}\n    ${twTag}`);
      } else {
        transformedHtml = twTag + '\n' + transformedHtml;
      }
    }

    return injectPreviewExtras(transformedHtml, importMap, sourceMaps);
  };

  const handler = async (request) => {
    let pathname = '/';
    try {
      pathname = decodeURIComponent(new URL(request.url).pathname);
    } catch (err) {
      _shellLogger.debug('Preview URL decode failed.', err);
    }
    const rel = pathname.replace(/^\/+/, '');
    let target = PosixPath.join(rootDir, rel);
    if (!isWithinRoot(target)) {
      return new Response(
        '<!doctype html><meta charset="utf-8"><title>403</title><h1>403 Forbidden</h1>',
        { status: 403, headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    }
    const hasExt = /\.[A-Za-z0-9]+$/.test(rel);

    if (!rel || pathname.endsWith('/') || isDir(target)) {
      const rootIdx = PosixPath.join(target, 'index.html');
      const pubIdx = PosixPath.join(target, 'public', 'index.html');
      target = !exists(rootIdx) && exists(pubIdx) ? pubIdx : rootIdx;
    }
    if (!exists(target) && !hasExt) {
      // Resolve extensionless module specifiers (e.g. `./components/Counter`)
      // the way a bundler / dev server would.
      const cands = [
        target + '.tsx',
        target + '.ts',
        target + '.jsx',
        target + '.js',
        target + '.mjs',
        target + '.cjs',
        PosixPath.join(target, 'index.tsx'),
        PosixPath.join(target, 'index.ts'),
        PosixPath.join(target, 'index.jsx'),
        PosixPath.join(target, 'index.js')
      ];
      for (const c of cands) {
        if (exists(c)) {
          target = c;
          break;
        }
      }
    }
    if (!exists(target) && !hasExt) {
      const rootIdx = PosixPath.join(rootDir, 'index.html');
      const pubIdx = PosixPath.join(rootDir, 'public', 'index.html');
      target = !exists(rootIdx) && exists(pubIdx) ? pubIdx : rootIdx; // SPA fallback
    }
    if (!exists(target)) {
      const htmlHelper = _shellRoot.CodeLabHtml || null;
      const safePath =
        htmlHelper && typeof htmlHelper.escapeHtml === 'function'
          ? htmlHelper.escapeHtml(pathname)
          : String(pathname);
      return new Response(
        `<!doctype html><meta charset="utf-8"><title>404</title><h1>404 Not Found</h1><p>${safePath}</p>`,
        { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    }

    const mimeType = previewMimeFor(target);
    if (isBinaryPreviewMime(mimeType)) {
      let rawBytes = null;
      try {
        rawBytes = ctx.vfs.readFileSync(target);
      } catch (err) {
        _shellLogger.debug('Binary preview asset read failed.', target, err);
      }
      const binaryBody =
        rawBytes instanceof Uint8Array
          ? rawBytes
          : typeof rawBytes === 'string'
            ? new TextEncoder().encode(rawBytes)
            : new Uint8Array(0);
      return new Response(binaryBody as any, {
        status: 200,
        headers: { 'content-type': mimeType }
      });
    }

    let body = readText(target);
    if (body === null) body = '';
    if (/\.html?$/i.test(target)) {
      body = buildHtmlPreviewResponse(body, target);
    } else if (isPreviewScriptPath(target)) {
      const scriptRel = toRelPath(target);
      const scriptUrl = toCanonicalPreviewSourceUrl(scriptRel);
      let scriptMap = null;
      try {
        const rm = getRuntimeModule();
        if (rm && typeof rm.transpileForBrowser === 'function') {
          const res = rm.transpileForBrowser(body, scriptRel, { keepEsm: true, sourceMap: true });
          if (res && typeof res === 'object' && typeof res.code === 'string') {
            body = res.code;
            scriptMap = res.map || null;
          } else if (typeof res === 'string') {
            body = res;
          }
        }
      } catch (err) {
        _shellLogger.warn(`Preview script transpilation failed for ${target}.`, err);
      }
      body = appendPreviewSourceMapComments(body, scriptUrl, scriptMap);
    }

    return new Response(body, { status: 200, headers: { 'content-type': mimeType } });
  };

  const pid =
    ctx.shell && typeof ctx.shell.nextPid === 'number' ? ctx.shell.nextPid++ : ctx.pid || 1000;
  return portTable.registerServer(port, {
    server: {
      close() {
        try {
          portTable.unregisterServer(port);
        } catch (err) {
          _shellLogger.debug('Preview server unregister failed.', port, err);
        }
      }
    },
    fetch: handler,
    name: 'code-lab-serve',
    pid,
    root: rootDir
  });
}

// Common dev-server commands that cannot run inside the virtual runtime are
// transparently redirected to the built-in preview server.
const PREVIEW_TOOL_RE =
  /\b(vite|ng|astro|next|webpack|parcel|esbuild|snowpack|react-scripts|serve|http-server)\b/;
const NATIVE_DEV_SERVER_RE = /^(vite|ng|astro|next|webpack|parcel|esbuild|snowpack|react-scripts)$/;
// The same tools, when typed directly at the prompt (`ng serve`, `vite`).
// `serve` is omitted: it is a first-class builtin shell command.
const DIRECT_DEV_TOOL_RE =
  /^(vite|ng|astro|next|webpack|parcel|esbuild|snowpack|react-scripts|http-server)$/;

/**
 * Holds a foreground interactive server command open until Ctrl+C (SIGINT)
 * or external port shutdown, unregistering the port cleanly on interrupt.
 */
async function waitForForegroundServer(entry, ctx, banner) {
  const portTable = ctx && ctx.shell ? ctx.shell.portTable : null;
  const isInteractiveFg = Boolean(ctx && !ctx.isBackground && ctx.signal);
  if (!isInteractiveFg) {
    return { code: 0, stdout: banner, stderr: '' };
  }

  const fullBanner = `${banner.replace(/\n+$/, '')}\n  ➜  Press Ctrl+C to stop\n\n`;
  if (typeof ctx.onStdout === 'function') {
    ctx.onStdout(fullBanner);
  }

  const closeServer = () => {
    if (entry && entry.server && typeof entry.server.close === 'function') {
      try {
        entry.server.close();
      } catch (err) {
        _shellLogger.debug('Foreground server close failed.', err);
      }
    } else if (portTable && typeof portTable.unregisterServer === 'function' && entry) {
      try {
        portTable.unregisterServer(entry.port);
      } catch (err) {
        _shellLogger.debug('Foreground server unregister failed.', err);
      }
    }
  };

  if (ctx.signal.aborted) {
    closeServer();
    return {
      code: 130,
      stdout: fullBanner,
      stderr: '',
      alreadyStreamed: typeof ctx.onStdout === 'function',
      aborted: true
    };
  }

  return await new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      if (ctx.signal && typeof ctx.signal.removeEventListener === 'function') {
        try {
          ctx.signal.removeEventListener('abort', onAbort);
        } catch (_) {
          void _;
        }
      }
      if (portTable && typeof portTable.off === 'function') {
        try {
          portTable.off('close', onPortClose);
        } catch (_) {
          void _;
        }
      }
    };
    const finish = (code, aborted) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        code,
        stdout: fullBanner,
        stderr: '',
        alreadyStreamed: typeof ctx.onStdout === 'function',
        aborted
      });
    };
    const onAbort = () => {
      closeServer();
      finish(130, true);
    };
    const onPortClose = (closedPort, closedEntry) => {
      if (
        entry &&
        Number(closedPort) === Number(entry.port) &&
        (!closedEntry || closedEntry === entry)
      ) {
        finish(0, false);
      }
    };
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    if (portTable && typeof portTable.on === 'function') {
      portTable.on('close', onPortClose);
    }
  });
}

async function tryDevScriptFallback(scriptName, cmd, ctx, opts?) {
  if (!PREVIEW_TOOL_RE.test(cmd)) return null;
  const bin = (cmd.match(PREVIEW_TOOL_RE) || [])[1];
  const force = Boolean(opts && opts.force);
  const binPath = PosixPath.join('/workspace/node_modules/.bin', bin);
  const isInstalled = ctx.vfs.existsSync(binPath);
  if (!force && !NATIVE_DEV_SERVER_RE.test(bin) && isInstalled) return null;
  const portMatch = cmd.match(/--port(?:=|\s+)(\d+)/);
  const defaultPorts = { ng: 4200, vite: 5173, astro: 4321, next: 3000 };
  const port = portMatch ? Number(portMatch[1]) : defaultPorts[bin] || 3000;
  const rootDir =
    typeof ctx.resolvePath === 'function' ? ctx.resolvePath('.') : ctx.cwd || '/workspace';
  const entry = registerPreviewServer(ctx, rootDir, port);
  if (!entry) return null;
  const note =
    force || isInstalled
      ? `${bin} is a native dev server and cannot execute inside this virtual runtime — using the CodeLab preview server instead.`
      : `${bin} is not available in this virtual runtime — using the CodeLab preview server instead.`;
  const banner = `\n> ${scriptName}\n> ${cmd}\n\n  ${note}\n\n  ➜  Local:   http://127.0.0.1:${entry.port}/\n\n`;
  return await waitForForegroundServer(entry, ctx, banner);
}

function evaluatePosixTest(args, ctx) {
  const cleanArgs = [...args];
  if (cleanArgs.length > 0 && cleanArgs[cleanArgs.length - 1] === ']') {
    cleanArgs.pop();
  }
  if (cleanArgs.length === 0) return 1;

  if (cleanArgs[0] === '!') {
    return evaluatePosixTest(cleanArgs.slice(1), ctx) === 0 ? 1 : 0;
  }

  if (cleanArgs.length === 1) {
    return cleanArgs[0] ? 0 : 1;
  }

  if (cleanArgs.length === 2) {
    const [op, val] = cleanArgs;
    if (op === '-z') return val.length === 0 ? 0 : 1;
    if (op === '-n') return val.length > 0 ? 0 : 1;
    if (op === '-e' || op === '-f' || op === '-d' || op === '-s') {
      const p = ctx.resolvePath(val);
      if (!ctx.vfs.existsSync(p)) return 1;
      if (op === '-e') return 0;
      const st = ctx.vfs.statSync(p);
      if (op === '-f')
        return typeof st.isFile === 'function' ? (st.isFile() ? 0 : 1) : st.isFile ? 0 : 1;
      if (op === '-d')
        return typeof st.isDirectory === 'function'
          ? st.isDirectory()
            ? 0
            : 1
          : st.isDirectory
            ? 0
            : 1;
      if (op === '-s') return st.size > 0 ? 0 : 1;
    }
  }

  if (cleanArgs.length === 3) {
    const [left, op, right] = cleanArgs;
    if (op === '=' || op === '==') return left === right ? 0 : 1;
    if (op === '!=') return left !== right ? 0 : 1;
    const lNum = parseInt(left, 10);
    const rNum = parseInt(right, 10);
    if (op === '-eq') return lNum === rNum ? 0 : 1;
    if (op === '-ne') return lNum !== rNum ? 0 : 1;
    if (op === '-lt') return lNum < rNum ? 0 : 1;
    if (op === '-le') return lNum <= rNum ? 0 : 1;
    if (op === '-gt') return lNum > rNum ? 0 : 1;
    if (op === '-ge') return lNum >= rNum ? 0 : 1;
  }

  return 1;
}

// =========================================================================
// 7. 40+ UNIX COREUTILS LIBRARY (POSIX Virtual Filesystem Implementations)
// =========================================================================
const COREUTILS = {
  // -----------------------------------------------------------------------
  // Navigation & Inspection: pwd, cd, ls, stat
  // -----------------------------------------------------------------------
  async pwd(_args, ctx) {
    const dir = ctx.shell ? ctx.shell.cwd : ctx.cwd;
    return { code: 0, stdout: dir + '\n', stderr: '' };
  },

  async cd(args, ctx) {
    const homeDir = (ctx.env && ctx.env.HOME) || '/home/codelab';
    PosixPath._homeDir = homeDir;
    let target = args[0];
    if (!target || target === '~') {
      target = homeDir;
    } else if (target === '-') {
      target = ctx.env.OLDPWD || ctx.cwd;
    }

    const resolved = ctx.resolvePath(target);
    if (
      resolved === homeDir &&
      !ctx.vfs.existsSync(resolved) &&
      typeof ctx.vfs.mkdirSync === 'function'
    ) {
      try {
        ctx.vfs.mkdirSync(resolved, { recursive: true });
      } catch (_err) {
        void _err;
      }
    }
    if (!ctx.vfs.existsSync(resolved)) {
      return { code: 1, stdout: '', stderr: `cd: ${target}: No such file or directory\n` };
    }

    let isDir = false;
    try {
      isDir = ctx.vfs.statSync(resolved).isDirectory();
    } catch (err) {
      _shellLogger.debug('cd statSync failed.', resolved, err);
    }

    if (!isDir) {
      return { code: 1, stdout: '', stderr: `cd: ${target}: Not a directory\n` };
    }

    const oldPwd = ctx.cwd;
    ctx.cwd = resolved;
    ctx.env.OLDPWD = oldPwd;
    ctx.env.PWD = resolved;
    if (ctx.vfs && typeof ctx.vfs._setCwd === 'function') {
      ctx.vfs._setCwd(resolved);
    }
    if (ctx.shell) {
      ctx.shell.cwd = resolved;
      ctx.shell.env.OLDPWD = oldPwd;
      ctx.shell.env.PWD = resolved;
    }
    return { code: 0, stdout: '', stderr: '' };
  },

  async ls(args, ctx) {
    let showAll = false;
    let longFormat = false;
    let humanReadable = false;
    let reverse = false;
    let sortByTime = false;
    let onePerLine = false;
    let recursive = false;
    let dirOnly = false;
    const paths = [];

    for (const arg of args) {
      if (arg.startsWith('-') && arg.length > 1) {
        for (let j = 1; j < arg.length; j++) {
          const flag = arg[j];
          if (flag === 'a' || flag === 'A') showAll = true;
          else if (flag === 'l') longFormat = true;
          else if (flag === 'h') humanReadable = true;
          else if (flag === 'r') reverse = true;
          else if (flag === 't') sortByTime = true;
          else if (flag === '1') onePerLine = true;
          else if (flag === 'R') recursive = true;
          else if (flag === 'd') dirOnly = true;
        }
      } else {
        paths.push(arg);
      }
    }

    if (paths.length === 0) paths.push('.');

    function formatSize(bytes) {
      if (!humanReadable) return String(bytes).padStart(6, ' ');
      if (bytes < 1024) return `${bytes}B`.padStart(5, ' ');
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`.padStart(5, ' ');
      return `${(bytes / (1024 * 1024)).toFixed(1)}M`.padStart(5, ' ');
    }

    function formatDate(ms) {
      const d = new Date(ms || Date.now());
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec'
      ];
      const m = months[d.getMonth()];
      const day = String(d.getDate()).padStart(2, ' ');
      const hr = String(d.getHours()).padStart(2, '0');
      const min = String(d.getMinutes()).padStart(2, '0');
      return `${m} ${day} ${hr}:${min}`;
    }

    let stdout = '';
    let stderr = '';
    let exitCode = 0;

    function listDir(rawP, absP, showHeader) {
      if (showHeader) {
        stdout += (stdout.length > 0 ? '\n' : '') + `${rawP}:\n`;
      }

      let entries = [];
      try {
        entries = ctx.vfs.readdirSync(absP);
      } catch (err) {
        stderr += `ls: cannot open directory '${rawP}': ${err.message}\n`;
        exitCode = 2;
        return;
      }

      if (showAll) {
        entries = ['.', '..', ...entries];
      } else {
        entries = entries.filter((e) => !e.startsWith('.'));
      }

      const items = entries.map((name) => {
        const itemPath = absP === '/' ? '/' + name : absP + '/' + name;
        let isDirectory = false;
        let size = 0;
        let mtimeMs = Date.now();
        try {
          const st = ctx.vfs.statSync(itemPath);
          isDirectory = st.isDirectory();
          size = st.size;
          mtimeMs = st.mtimeMs || Date.now();
        } catch (err) {
          _shellLogger.debug('ls statSync skipped.', itemPath, err);
        }
        return { name, isDirectory, size, mtimeMs, absPath: itemPath };
      });

      if (sortByTime) {
        items.sort((a, b) => b.mtimeMs - a.mtimeMs);
      } else {
        items.sort((a, b) => a.name.localeCompare(b.name));
      }

      if (reverse) items.reverse();

      if (longFormat) {
        let totalBlocks = 0;
        for (const it of items) totalBlocks += Math.ceil(it.size / 512);
        stdout += `total ${totalBlocks}\n`;
        for (const it of items) {
          const mode = it.isDirectory ? 'drwxr-xr-x' : '-rw-r--r--';
          stdout += `${mode} 1 ${ctx.env.USER || 'codelab'} ${ctx.env.USER || 'codelab'} ${formatSize(it.size)} ${formatDate(it.mtimeMs)} ${it.name}\n`;
        }
      } else if (onePerLine) {
        for (const it of items) stdout += `${it.name}\n`;
      } else {
        stdout += items.map((it) => it.name).join('  ') + (items.length > 0 ? '\n' : '');
      }

      if (recursive) {
        for (const it of items) {
          if (it.isDirectory && it.name !== '.' && it.name !== '..') {
            const childRaw =
              rawP === '/' ? '/' + it.name : rawP.replace(/\/+$/, '') + '/' + it.name;
            listDir(childRaw, it.absPath, true);
          }
        }
      }
    }

    for (let pIdx = 0; pIdx < paths.length; pIdx++) {
      const rawP = paths[pIdx];
      const absP = ctx.resolvePath(rawP);

      if (!ctx.vfs.existsSync(absP)) {
        stderr += `ls: cannot access '${rawP}': No such file or directory\n`;
        exitCode = 2;
        continue;
      }

      let stat;
      try {
        stat = ctx.vfs.statSync(absP);
      } catch (e) {
        stderr += `ls: cannot access '${rawP}': ${e.message}\n`;
        exitCode = 2;
        continue;
      }

      if (stat.isFile() || dirOnly) {
        if (longFormat) {
          stdout += `-rw-r--r-- 1 ${ctx.env.USER || 'codelab'} ${ctx.env.USER || 'codelab'} ${formatSize(stat.size)} ${formatDate(stat.mtimeMs)} ${rawP}\n`;
        } else {
          stdout += `${rawP}\n`;
        }
        continue;
      }

      listDir(rawP, absP, paths.length > 1 || recursive);
    }

    return { code: exitCode, stdout, stderr };
  },

  async stat(args, ctx) {
    if (args.length === 0) {
      return { code: 1, stdout: '', stderr: 'stat: missing operand\n' };
    }
    let stdout = '';
    let stderr = '';
    let code = 0;

    for (const arg of args) {
      const abs = ctx.resolvePath(arg);
      if (!ctx.vfs.existsSync(abs)) {
        stderr += `stat: cannot stat '${arg}': No such file or directory\n`;
        code = 1;
        continue;
      }
      const st = ctx.vfs.statSync(abs);
      const isDir = st.isDirectory();
      const d = new Date(st.mtimeMs || Date.now());
      stdout += `  File: ${arg}\n`;
      stdout += `  Size: ${st.size}\tBlocks: ${Math.ceil(st.size / 512)}\tIO Block: 4096\t${isDir ? 'directory' : 'regular file'}\n`;
      stdout += `Device: 1h/1d\tInode: 100\tLinks: 1\n`;
      stdout += `Access: (${isDir ? '0755/drwxr-xr-x' : '0644/-rw-r--r--'})\tUid: (1000/${ctx.env.USER || 'codelab'})\tGid: (1000/${ctx.env.USER || 'codelab'})\n`;
      stdout += `Access: ${d.toISOString()}\n`;
      stdout += `Modify: ${d.toISOString()}\n`;
      stdout += `Change: ${d.toISOString()}\n`;
      stdout += ` Birth: ${d.toISOString()}\n`;
    }
    return { code, stdout, stderr };
  },

  // -----------------------------------------------------------------------
  // Content Display: cat, head, tail, echo, printf
  // -----------------------------------------------------------------------
  async cat(args, ctx) {
    let numberLines = false;
    let numberNonBlank = false;
    let squeezeBlank = false;
    const files = [];

    for (const arg of args) {
      if (arg === '-n') numberLines = true;
      else if (arg === '-b') numberNonBlank = true;
      else if (arg === '-s') squeezeBlank = true;
      else files.push(arg);
    }

    let rawContent = '';
    let code = 0;
    let stderr = '';

    if (files.length === 0 || (files.length === 1 && files[0] === '-')) {
      rawContent = ctx.stdin || '';
    } else {
      for (const file of files) {
        if (file === '-') {
          rawContent += ctx.stdin || '';
          continue;
        }
        const abs = ctx.resolvePath(file);
        if (!ctx.vfs.existsSync(abs)) {
          stderr += `cat: ${file}: No such file or directory\n`;
          code = 1;
          continue;
        }
        try {
          rawContent += ctx.vfs.readFileSync(abs, 'utf8');
        } catch (err) {
          stderr += `cat: ${file}: ${err.message}\n`;
          code = 1;
        }
      }
    }

    if (!numberLines && !numberNonBlank && !squeezeBlank) {
      return { code, stdout: rawContent, stderr };
    }

    const lines = rawContent.split('\n');
    let outLines = [];
    let lineNum = 1;
    let prevWasBlank = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const isBlank = line.trim() === '';
      if (squeezeBlank && isBlank && prevWasBlank) continue;
      prevWasBlank = isBlank;

      if (numberNonBlank) {
        if (!isBlank) {
          outLines.push(`${String(lineNum++).padStart(6, ' ')}\t${line}`);
        } else {
          outLines.push(line);
        }
      } else if (numberLines) {
        outLines.push(`${String(lineNum++).padStart(6, ' ')}\t${line}`);
      } else {
        outLines.push(line);
      }
    }

    return { code, stdout: outLines.join('\n'), stderr };
  },

  async head(args, ctx) {
    let numLines = 10;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-n' && i + 1 < args.length) {
        const parsed = parseInt(args[++i], 10);
        numLines = isNaN(parsed) ? 10 : parsed;
      } else if (/^-\d+$/.test(a)) {
        const parsed = parseInt(a.slice(1), 10);
        numLines = isNaN(parsed) ? 10 : parsed;
      } else {
        files.push(a);
      }
    }

    function processText(text) {
      if (numLines <= 0) return '';
      const lines = text.split('\n');
      return lines.slice(0, numLines).join('\n') + (lines.length > 0 ? '\n' : '');
    }

    if (files.length === 0) {
      return { code: 0, stdout: processText(ctx.stdin || ''), stderr: '' };
    }

    let stdout = '';
    let stderr = '';
    let code = 0;

    for (const f of files) {
      const abs = ctx.resolvePath(f);
      if (!ctx.vfs.existsSync(abs)) {
        stderr += `head: cannot open '${f}' for reading: No such file or directory\n`;
        code = 1;
        continue;
      }
      if (ctx.vfs.statSync && ctx.vfs.statSync(abs).isDirectory()) {
        stderr += `head: error reading '${f}': Is a directory\n`;
        code = 1;
        continue;
      }
      try {
        const text = ctx.vfs.readFileSync(abs, 'utf8');
        stdout += processText(text);
      } catch (err) {
        stderr += `head: ${err.message}\n`;
        code = 1;
      }
    }

    return { code, stdout, stderr };
  },

  async tail(args, ctx) {
    let numLines = 10;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-n' && i + 1 < args.length) {
        const parsed = parseInt(args[++i], 10);
        numLines = isNaN(parsed) ? 10 : parsed;
      } else if (/^-\d+$/.test(a)) {
        const parsed = parseInt(a.slice(1), 10);
        numLines = isNaN(parsed) ? 10 : parsed;
      } else {
        files.push(a);
      }
    }

    function processText(text) {
      if (numLines <= 0) return '';
      const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
      const slice = lines.slice(Math.max(0, lines.length - numLines));
      return slice.join('\n') + '\n';
    }

    if (files.length === 0) {
      return { code: 0, stdout: processText(ctx.stdin || ''), stderr: '' };
    }

    let stdout = '';
    let stderr = '';
    let code = 0;

    for (const f of files) {
      const abs = ctx.resolvePath(f);
      if (!ctx.vfs.existsSync(abs)) {
        stderr += `tail: cannot open '${f}' for reading: No such file or directory\n`;
        code = 1;
        continue;
      }
      if (ctx.vfs.statSync && ctx.vfs.statSync(abs).isDirectory()) {
        stderr += `tail: error reading '${f}': Is a directory\n`;
        code = 1;
        continue;
      }
      try {
        const text = ctx.vfs.readFileSync(abs, 'utf8');
        stdout += processText(text);
      } catch (err) {
        stderr += `tail: ${err.message}\n`;
        code = 1;
      }
    }

    return { code, stdout, stderr };
  },

  async echo(args, _ctx) {
    let omitNewline = false;
    let interpretEscapes = false;
    let startIdx = 0;

    while (startIdx < args.length && args[startIdx].startsWith('-')) {
      const flag = args[startIdx];
      if (flag === '-n') omitNewline = true;
      else if (flag === '-e') interpretEscapes = true;
      else if (flag === '-ne' || flag === '-en') {
        omitNewline = true;
        interpretEscapes = true;
      } else break;
      startIdx++;
    }

    let out = args.slice(startIdx).join(' ');
    if (interpretEscapes) {
      out = out
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t')
        .replace(/\\r/g, '\r')
        .replace(/\\b/g, '\b')
        .replace(/\\f/g, '\f')
        .replace(/\\\\/g, '\\');
    }

    return { code: 0, stdout: out + (omitNewline ? '' : '\n'), stderr: '' };
  },

  async printf(args, _ctx) {
    if (args.length === 0) return { code: 0, stdout: '', stderr: '' };
    let fmt = args[0]
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\r/g, '\r')
      .replace(/\\\\/g, '\\');

    let argIdx = 1;
    const formatted = fmt.replace(
      /%([-+0 #]*)(\d+)?(?:\.(\d+))?([sdifxX%])/g,
      (match, flags, width, prec, type) => {
        if (type === '%') return '%';
        const val = args[argIdx++];
        if (val === undefined) return '';
        let s = '';
        if (type === 's') {
          s = String(val);
          if (prec !== undefined && prec !== '') s = s.slice(0, parseInt(prec, 10));
        } else if (type === 'd' || type === 'i') {
          s = String(parseInt(val, 10) || 0);
        } else if (type === 'f') {
          const num = parseFloat(val) || 0;
          s = prec !== undefined && prec !== '' ? num.toFixed(parseInt(prec, 10)) : String(num);
        } else if (type === 'x') {
          s = (Number(val) || 0).toString(16);
        } else if (type === 'X') {
          s = (Number(val) || 0).toString(16).toUpperCase();
        } else {
          return match;
        }

        if (width) {
          const w = parseInt(width, 10);
          if (flags && flags.includes('0') && (type === 'd' || type === 'i')) {
            const isNeg = s.startsWith('-');
            if (isNeg) s = s.slice(1);
            s = s.padStart(w - (isNeg ? 1 : 0), '0');
            if (isNeg) s = '-' + s;
          } else if (flags && flags.includes('-')) {
            s = s.padEnd(w, ' ');
          } else {
            s = s.padStart(w, ' ');
          }
        }
        return s;
      }
    );

    return { code: 0, stdout: formatted, stderr: '' };
  },

  // -----------------------------------------------------------------------
  // Search & Matching: grep, find
  // -----------------------------------------------------------------------
  async grep(args, ctx) {
    let ignoreCase = false;
    let invertMatch = false;
    let lineNumbers = false;
    let countOnly = false;
    let filesOnly = false;
    let recursive = false;
    let pattern = null;
    const fileArgs = [];

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg.startsWith('-') && arg.length > 1) {
        for (let j = 1; j < arg.length; j++) {
          const flag = arg[j];
          if (flag === 'i') ignoreCase = true;
          else if (flag === 'v') invertMatch = true;
          else if (flag === 'n') lineNumbers = true;
          else if (flag === 'c') countOnly = true;
          else if (flag === 'l') filesOnly = true;
          else if (flag === 'r' || flag === 'R') recursive = true;
          else if (flag === 'E') continue;
        }
      } else if (pattern === null) {
        pattern = arg;
      } else {
        fileArgs.push(arg);
      }
    }

    if (!pattern) {
      return { code: 2, stdout: '', stderr: 'grep: missing pattern\n' };
    }

    const compiled = compileSafeShellRegExp(pattern, ignoreCase ? 'i' : '');
    if (!compiled.ok || !compiled.regex) {
      return { code: 2, stdout: '', stderr: `grep: invalid pattern: ${compiled.error}\n` };
    }
    const regex = compiled.regex;

    // Collect target files
    const targets = [];
    if (recursive) {
      const roots = fileArgs.length > 0 ? fileArgs : ['.'];
      for (const root of roots) {
        const absRoot = ctx.resolvePath(root);
        function walk(dir) {
          try {
            const entries = ctx.vfs.readdirSync(dir);
            for (const e of entries) {
              const full = dir === '/' ? '/' + e : dir + '/' + e;
              const st = ctx.vfs.statSync(full);
              if (st.isDirectory()) walk(full);
              else targets.push(full);
            }
          } catch (err) {
            _shellLogger.debug('grep directory walk skipped.', dir, err);
          }
        }
        if (ctx.vfs.existsSync(absRoot)) {
          const st = ctx.vfs.statSync(absRoot);
          if (st.isDirectory()) walk(absRoot);
          else targets.push(absRoot);
        }
      }
    } else {
      for (const f of fileArgs) {
        targets.push(ctx.resolvePath(f));
      }
    }

    let stdout = '';
    let stderr = '';
    let totalMatches = 0;
    let hasFileError = false;

    function checkText(text, label) {
      const lines = text.split('\n');
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      let fileMatchCount = 0;
      let fileOutput = '';

      for (let lIdx = 0; lIdx < lines.length; lIdx++) {
        const line = lines[lIdx];
        const matched = regex.test(line);
        const shouldInclude = invertMatch ? !matched : matched;

        if (shouldInclude) {
          fileMatchCount++;
          totalMatches++;
          if (filesOnly) {
            stdout += `${label}\n`;
            return;
          }
          if (!countOnly) {
            const prefix = label ? `${label}:` : '';
            const numPrefix = lineNumbers ? `${lIdx + 1}:` : '';
            fileOutput += `${prefix}${numPrefix}${line}\n`;
          }
        }
      }

      if (countOnly) {
        const prefix = label ? `${label}:` : '';
        stdout += `${prefix}${fileMatchCount}\n`;
      } else {
        stdout += fileOutput;
      }
    }

    if (targets.length === 0) {
      checkText(ctx.stdin || '', '');
    } else {
      const multiple = targets.length > 1;
      for (const t of targets) {
        if (!ctx.vfs.existsSync(t)) {
          stderr += `grep: ${t}: No such file or directory\n`;
          hasFileError = true;
          continue;
        }
        try {
          const content = ctx.vfs.readFileSync(t, 'utf8');
          const displayLabel = multiple ? PosixPath.normalize(t.replace('/workspace/', '')) : '';
          checkText(content, displayLabel);
        } catch (e) {
          stderr += `grep: ${t}: ${e.message}\n`;
          hasFileError = true;
        }
      }
    }

    let exitCode = 1;
    if (totalMatches > 0) exitCode = 0;
    else if (hasFileError) exitCode = 2;

    return { code: exitCode, stdout, stderr };
  },

  async find(args, ctx) {
    let root = '.';
    let namePattern = null;
    let typeFilter = null; // 'f' or 'd'
    let maxDepth = Infinity;

    let i = 0;
    if (args[0] && !args[0].startsWith('-')) {
      root = args[0];
      i = 1;
    }

    while (i < args.length) {
      const opt = args[i];
      if (opt === '-name' && i + 1 < args.length) {
        namePattern = args[++i];
      } else if (opt === '-type' && i + 1 < args.length) {
        typeFilter = args[++i];
      } else if (opt === '-maxdepth' && i + 1 < args.length) {
        const parsedDepth = parseInt(args[++i], 10);
        maxDepth = isNaN(parsedDepth) ? Infinity : parsedDepth;
      }
      i++;
    }

    const nameRegex = namePattern ? globToRegExp(namePattern, false) : null;
    const absRoot = ctx.resolvePath(root);
    const results = [];

    function walk(dirPath, depth) {
      if (depth > maxDepth) return;
      let entries = [];
      try {
        entries = ctx.vfs.readdirSync(dirPath);
      } catch (_) {
        return;
      }

      for (const entry of entries) {
        const full = dirPath === '/' ? '/' + entry : dirPath + '/' + entry;
        let isDir = false;
        try {
          isDir = ctx.vfs.statSync(full).isDirectory();
        } catch (err) {
          _shellLogger.debug('find statSync skipped.', full, err);
        }

        const relPath =
          root === '.'
            ? './' + full.replace(absRoot.endsWith('/') ? absRoot : absRoot + '/', '')
            : full;

        let matches = true;
        if (typeFilter === 'f' && isDir) matches = false;
        if (typeFilter === 'd' && !isDir) matches = false;
        if (nameRegex && !nameRegex.test(entry)) matches = false;

        if (matches) results.push(relPath);
        if (isDir) walk(full, depth + 1);
      }
    }

    // Root itself check
    if (ctx.vfs.existsSync(absRoot)) {
      let isDir = false;
      try {
        isDir = ctx.vfs.statSync(absRoot).isDirectory();
      } catch (err) {
        _shellLogger.debug('find root statSync skipped.', absRoot, err);
      }
      if (!typeFilter || (typeFilter === 'd' && isDir) || (typeFilter === 'f' && !isDir)) {
        if (!nameRegex || nameRegex.test(PosixPath.basename(root))) {
          results.push(root);
        }
      }
      if (isDir) walk(absRoot, 1);
    } else {
      return { code: 1, stdout: '', stderr: `find: '${root}': No such file or directory\n` };
    }

    results.sort();
    return { code: 0, stdout: results.join('\n') + (results.length > 0 ? '\n' : ''), stderr: '' };
  },

  // -----------------------------------------------------------------------
  // Text Manipulation: wc, sort, uniq, sed, awk, cut, tr, diff
  // -----------------------------------------------------------------------
  async wc(args, ctx) {
    let countLines = false;
    let countWords = false;
    let countBytes = false;
    const files = [];

    for (const arg of args) {
      if (arg === '-l') countLines = true;
      else if (arg === '-w') countWords = true;
      else if (arg === '-c' || arg === '-m') countBytes = true;
      else files.push(arg);
    }

    if (!countLines && !countWords && !countBytes) {
      countLines = true;
      countWords = true;
      countBytes = true;
    }

    function countText(text) {
      const lines = text.length === 0 ? 0 : (text.match(/\n/g) || []).length;
      const words = (text.trim().match(/\S+/g) || []).length;
      const bytes =
        typeof Buffer !== 'undefined'
          ? Buffer.byteLength(text, 'utf8')
          : _shellTextEncoder.encode(text).length;
      return { lines, words, bytes };
    }

    function formatCounts(c, label) {
      let parts = [];
      if (countLines) parts.push(String(c.lines).padStart(4, ' '));
      if (countWords) parts.push(String(c.words).padStart(4, ' '));
      if (countBytes) parts.push(String(c.bytes).padStart(4, ' '));
      if (label) parts.push(label);
      return parts.join(' ') + '\n';
    }

    if (files.length === 0) {
      const c = countText(ctx.stdin || '');
      return { code: 0, stdout: formatCounts(c, ''), stderr: '' };
    }

    let stdout = '';
    let stderr = '';
    let code = 0;
    let total = { lines: 0, words: 0, bytes: 0 };

    for (const f of files) {
      const abs = ctx.resolvePath(f);
      if (!ctx.vfs.existsSync(abs)) {
        stderr += `wc: ${f}: No such file or directory\n`;
        code = 1;
        continue;
      }
      try {
        const st = ctx.vfs.statSync(abs);
        if (st.isDirectory()) {
          stderr += `wc: ${f}: Is a directory\n`;
          code = 1;
          continue;
        }
        const content = ctx.vfs.readFileSync(abs, 'utf8');
        const c = countText(content);
        total.lines += c.lines;
        total.words += c.words;
        total.bytes += c.bytes;
        stdout += formatCounts(c, f);
      } catch (e) {
        stderr += `wc: ${f}: ${e.message}\n`;
        code = 1;
      }
    }

    if (files.length > 1) {
      stdout += formatCounts(total, 'total');
    }

    return { code, stdout, stderr };
  },

  async sort(args, ctx) {
    let reverse = false;
    let numeric = false;
    let unique = false;
    let ignoreCase = false;
    let keyCol = null;
    let delim = null;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-k' && i + 1 < args.length) {
        keyCol = parseInt(args[++i], 10) - 1;
      } else if (a === '-t' && i + 1 < args.length) {
        delim = args[++i];
      } else if (a.startsWith('-') && a.length > 1 && !a.startsWith('--')) {
        for (let j = 1; j < a.length; j++) {
          const ch = a[j];
          if (ch === 'r') reverse = true;
          else if (ch === 'n') numeric = true;
          else if (ch === 'u') unique = true;
          else if (ch === 'f') ignoreCase = true;
          else {
            files.push(a);
            break;
          }
        }
      } else {
        files.push(a);
      }
    }

    let text = '';
    if (files.length === 0) {
      text = ctx.stdin || '';
    } else {
      for (const f of files) {
        const abs = ctx.resolvePath(f);
        if (!ctx.vfs.existsSync(abs)) {
          return {
            code: 1,
            stdout: '',
            stderr: `sort: cannot read '${f}': No such file or directory\n`
          };
        }
        try {
          const st = ctx.vfs.statSync(abs);
          if (st.isDirectory()) {
            return { code: 1, stdout: '', stderr: `sort: read failed: ${f}: Is a directory\n` };
          }
          text += ctx.vfs.readFileSync(abs, 'utf8');
        } catch (err) {
          return { code: 1, stdout: '', stderr: `sort: cannot read '${f}': ${err.message}\n` };
        }
      }
    }

    let lines = text.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    lines.sort((a, b) => {
      let valA = a;
      let valB = b;
      if (keyCol !== null) {
        const partsA = delim ? a.split(delim) : a.trim().split(/\s+/);
        const partsB = delim ? b.split(delim) : b.trim().split(/\s+/);
        valA = partsA[keyCol] || '';
        valB = partsB[keyCol] || '';
      }
      if (numeric) {
        const numA = parseFloat(valA) || 0;
        const numB = parseFloat(valB) || 0;
        return numA - numB;
      }
      if (ignoreCase) {
        return valA.toLowerCase().localeCompare(valB.toLowerCase());
      }
      return valA.localeCompare(valB);
    });

    if (reverse) lines.reverse();
    if (unique) {
      lines = Array.from(new Set(lines));
    }

    return { code: 0, stdout: lines.join('\n') + (lines.length > 0 ? '\n' : ''), stderr: '' };
  },

  async uniq(args, ctx) {
    let count = false;
    let duplicatesOnly = false;
    let uniqueOnly = false;
    let ignoreCase = false;
    const files = [];

    for (const a of args) {
      if (a.startsWith('-') && a.length > 1 && !a.startsWith('--')) {
        for (let j = 1; j < a.length; j++) {
          const ch = a[j];
          if (ch === 'c') count = true;
          else if (ch === 'd') duplicatesOnly = true;
          else if (ch === 'u') uniqueOnly = true;
          else if (ch === 'i') ignoreCase = true;
          else {
            files.push(a);
            break;
          }
        }
      } else {
        files.push(a);
      }
    }

    let text = ctx.stdin || '';
    if (files.length > 0) {
      const abs = ctx.resolvePath(files[0]);
      if (!ctx.vfs.existsSync(abs)) {
        return { code: 1, stdout: '', stderr: `uniq: ${files[0]}: No such file or directory\n` };
      }
      try {
        const st = ctx.vfs.statSync(abs);
        if (st.isDirectory()) {
          return {
            code: 1,
            stdout: '',
            stderr: `uniq: error reading '${files[0]}': Is a directory\n`
          };
        }
        text = ctx.vfs.readFileSync(abs, 'utf8');
      } catch (err) {
        return {
          code: 1,
          stdout: '',
          stderr: `uniq: error reading '${files[0]}': ${err.message}\n`
        };
      }
    }

    const lines = text.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    const grouped = [];
    let currentLine = null;
    let currentCount = 0;

    for (const l of lines) {
      const cmp = ignoreCase ? l.toLowerCase() : l;
      const curCmp = ignoreCase && currentLine !== null ? currentLine.toLowerCase() : currentLine;
      if (cmp === curCmp) {
        currentCount++;
      } else {
        if (currentLine !== null) grouped.push({ line: currentLine, count: currentCount });
        currentLine = l;
        currentCount = 1;
      }
    }
    if (currentLine !== null) grouped.push({ line: currentLine, count: currentCount });

    let stdout = '';
    for (const g of grouped) {
      if (duplicatesOnly && g.count === 1) continue;
      if (uniqueOnly && g.count > 1) continue;
      if (count) {
        stdout += `${String(g.count).padStart(4, ' ')} ${g.line}\n`;
      } else {
        stdout += `${g.line}\n`;
      }
    }

    return { code: 0, stdout, stderr: '' };
  },

  async sed(args, ctx) {
    let inPlace = false;
    let script = null;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-i') {
        inPlace = true;
      } else if (a === '-e' && i + 1 < args.length) {
        script = args[++i];
      } else if (!script) {
        script = a;
      } else {
        files.push(a);
      }
    }

    if (!script) {
      return { code: 1, stdout: '', stderr: 'sed: missing expression\n' };
    }

    function splitWithEscape(str, d) {
      const parts = [];
      let cur = '';
      let esc = false;
      for (let idx = 0; idx < str.length; idx++) {
        const ch = str[idx];
        if (esc) {
          if (ch === d) {
            cur += d;
          } else {
            cur += '\\' + ch;
          }
          esc = false;
        } else if (ch === '\\') {
          esc = true;
        } else if (ch === d) {
          parts.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      parts.push(cur);
      return parts;
    }

    function applyScript(content) {
      // Substitute command: s/find/replace/flags (supports custom delimiters like s|foo|bar|g)
      if (script.startsWith('s')) {
        const delim = script[1];
        const parts = splitWithEscape(script.slice(2), delim);
        if (parts.length >= 2) {
          const find = parts[0];
          const repl = parts[1];
          const flags = parts[2] || '';
          const compiled = compileSafeShellRegExp(find, flags.includes('g') ? 'g' : '');
          if (!compiled.ok || !compiled.regex) {
            throw new Error(`invalid pattern: ${compiled.error}`);
          }
          const regex = compiled.regex;
          return content
            .split('\n')
            .map((line) => line.replace(regex, repl))
            .join('\n');
        }
      }
      // Delete command: /pattern/d or 1d
      if (script.endsWith('d')) {
        const addr = script.slice(0, -1);
        if (/^\d+$/.test(addr)) {
          const targetLine = parseInt(addr, 10);
          return content
            .split('\n')
            .filter((_, idx) => idx + 1 !== targetLine)
            .join('\n');
        }
        if (addr.startsWith('/') && addr.endsWith('/')) {
          const pattern = addr.slice(1, -1);
          const compiled = compileSafeShellRegExp(pattern);
          if (!compiled.ok || !compiled.regex) {
            throw new Error(`invalid pattern: ${compiled.error}`);
          }
          const regex = compiled.regex;
          return content
            .split('\n')
            .filter((line) => !regex.test(line))
            .join('\n');
        }
      }
      return content;
    }

    if (files.length === 0) {
      try {
        return { code: 0, stdout: applyScript(ctx.stdin || ''), stderr: '' };
      } catch (err) {
        return { code: 1, stdout: '', stderr: `sed: ${err.message}\n` };
      }
    }

    let stdout = '';
    let stderr = '';
    let code = 0;

    for (const f of files) {
      const abs = ctx.resolvePath(f);
      if (!ctx.vfs.existsSync(abs)) {
        stderr += `sed: can't read ${f}: No such file or directory\n`;
        code = 1;
        continue;
      }
      try {
        const st = ctx.vfs.statSync(abs);
        if (st.isDirectory()) {
          stderr += `sed: couldn't edit ${f}: is a directory\n`;
          code = 1;
          continue;
        }
        const text = ctx.vfs.readFileSync(abs, 'utf8');
        const modified = applyScript(text);
        if (inPlace) {
          ctx.vfs.writeFileSync(abs, modified);
          ctx.emitMutation('change', abs);
        } else {
          stdout += modified;
        }
      } catch (err) {
        stderr += `sed: ${err.message}\n`;
        code = 1;
      }
    }

    return { code, stdout, stderr };
  },

  async awk(args, ctx) {
    let delim = null;
    let script = null;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-F' && i + 1 < args.length) {
        delim = args[++i];
      } else if (a.startsWith('-F') && a.length > 2) {
        delim = a.slice(2);
      } else if (!script) {
        script = a;
      } else {
        files.push(a);
      }
    }

    if (!script) return { code: 1, stdout: '', stderr: 'awk: missing script\n' };

    let delimRegex: RegExp | null = null;
    if (delim && delim.length > 1) {
      const compiled = compileSafeShellRegExp(delim);
      if (!compiled.ok || !compiled.regex) {
        return {
          code: 2,
          stdout: '',
          stderr: `awk: invalid field separator: ${compiled.error}\n`
        };
      }
      delimRegex = compiled.regex;
    }

    let text = ctx.stdin || '';
    if (files.length > 0) {
      text = '';
      for (const f of files) {
        const abs = ctx.resolvePath(f);
        if (!ctx.vfs.existsSync(abs)) {
          return {
            code: 1,
            stdout: '',
            stderr: `awk: cannot open ${f} (No such file or directory)\n`
          };
        }
        try {
          const st = ctx.vfs.statSync(abs);
          if (st.isDirectory()) {
            return { code: 1, stdout: '', stderr: `awk: ${f}: Is a directory\n` };
          }
          text += ctx.vfs.readFileSync(abs, 'utf8');
        } catch (err) {
          return { code: 1, stdout: '', stderr: `awk: ${f}: ${err.message}\n` };
        }
      }
    }

    const lines = text.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    let stdout = '';
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const line = lines[lIdx];
      const cols = delim
        ? delim.length === 1
          ? line.split(delim)
          : line.split(delimRegex as RegExp)
        : line.trim().split(/\s+/);
      const NR = lIdx + 1;
      const NF = cols.length;

      // Basic {print $1, $2, ...} parser
      const printMatch = script.match(/print\s+(.+)}/);
      if (printMatch) {
        const exprs = printMatch[1].split(',').map((s) => s.trim());
        const vals = exprs.map((e) => {
          if (e === '$0') return line;
          if (e === '$NF') return cols[cols.length - 1] || '';
          if (e.startsWith('$')) {
            const colIdx = parseInt(e.slice(1), 10) - 1;
            return cols[colIdx] || '';
          }
          if (e === 'NR') return String(NR);
          if (e === 'NF') return String(NF);
          if (e.startsWith('"') && e.endsWith('"')) return e.slice(1, -1);
          return e;
        });
        stdout += vals.join(' ') + '\n';
      } else {
        stdout += line + '\n';
      }
    }

    return { code: 0, stdout, stderr: '' };
  },

  async cut(args, ctx) {
    let delim = '\t';
    let fields = null;
    let chars = null;
    const files = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-d' && i + 1 < args.length) {
        delim = args[++i];
      } else if (a.startsWith('-d')) {
        delim = a.slice(2);
      } else if (a === '-f' && i + 1 < args.length) {
        fields = args[++i];
      } else if (a.startsWith('-f')) {
        fields = a.slice(2);
      } else if (a === '-c' && i + 1 < args.length) {
        chars = args[++i];
      } else if (a.startsWith('-c')) {
        chars = a.slice(2);
      } else {
        files.push(a);
      }
    }

    function parseRanges(spec) {
      return spec.split(',').map((part) => {
        if (part.includes('-')) {
          const [sStr, eStr] = part.split('-');
          const start = sStr ? Math.max(1, parseInt(sStr, 10)) - 1 : 0;
          const end = eStr ? parseInt(eStr, 10) : Infinity;
          return { start, end };
        }
        const idx = Math.max(1, parseInt(part, 10)) - 1;
        return { start: idx, end: idx + 1 };
      });
    }

    let text = ctx.stdin || '';
    if (files.length > 0) {
      text = '';
      for (const f of files) {
        const abs = ctx.resolvePath(f);
        if (!ctx.vfs.existsSync(abs)) {
          return { code: 1, stdout: '', stderr: `cut: ${f}: No such file or directory\n` };
        }
        try {
          const st = ctx.vfs.statSync(abs);
          if (st.isDirectory()) {
            return { code: 1, stdout: '', stderr: `cut: ${f}: Is a directory\n` };
          }
          text += ctx.vfs.readFileSync(abs, 'utf8');
        } catch (e) {
          return { code: 1, stdout: '', stderr: `cut: ${f}: ${e.message}\n` };
        }
      }
    }

    const lines = text.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    if (chars) {
      const ranges = parseRanges(chars);
      const out = lines.map((line) => {
        let res = '';
        for (const r of ranges) {
          res += line.slice(r.start, r.end === Infinity ? undefined : r.end);
        }
        return res;
      });
      return { code: 0, stdout: out.join('\n') + (out.length > 0 ? '\n' : ''), stderr: '' };
    }

    const fieldRanges = fields ? parseRanges(fields) : [];
    const out = lines.map((line) => {
      if (fieldRanges.length === 0) return line;
      const parts = line.split(delim);
      const chosen = [];
      for (const r of fieldRanges) {
        const endIdx = Math.min(parts.length, r.end);
        for (let c = r.start; c < endIdx; c++) {
          chosen.push(parts[c] !== undefined ? parts[c] : '');
        }
      }
      return chosen.join(delim);
    });

    return { code: 0, stdout: out.join('\n') + (out.length > 0 ? '\n' : ''), stderr: '' };
  },

  async tr(args, ctx) {
    let deleteMode = false;
    let squeezeMode = false;
    let set1 = '';
    let set2 = '';

    for (const a of args) {
      if (a === '-d') deleteMode = true;
      else if (a === '-s') squeezeMode = true;
      else if (a === '-ds' || a === '-sd') {
        deleteMode = true;
        squeezeMode = true;
      } else if (!set1) set1 = a;
      else if (!set2) set2 = a;
    }

    function expandSet(s) {
      if (!s) return '';
      if (s === '[:lower:]') return 'abcdefghijklmnopqrstuvwxyz';
      if (s === '[:upper:]') return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      if (s === '[:digit:]') return '0123456789';
      if (s === '[:space:]') return ' \t\n\r\f\v';
      let res = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r');
      res = res.replace(/(.)-(.)/g, (_, start, end) => {
        const c1 = start.charCodeAt(0);
        const c2 = end.charCodeAt(0);
        if (c1 > c2) return start + '-' + end;
        let r = '';
        for (let c = c1; c <= c2; c++) r += String.fromCharCode(c);
        return r;
      });
      return res;
    }

    const fromChars = expandSet(set1);
    const toChars = expandSet(set2);
    const squeezeChars = squeezeMode ? toChars || fromChars : '';
    const text = ctx.stdin || '';
    let out = '';
    let lastOutChar = '';

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      const idx = fromChars.indexOf(c);
      let mapped = c;
      if (idx !== -1) {
        if (deleteMode) continue;
        if (toChars.length > 0) {
          mapped = toChars[idx] || toChars[toChars.length - 1];
        }
      }
      if (squeezeMode && squeezeChars.includes(mapped) && mapped === lastOutChar) {
        continue;
      }
      out += mapped;
      lastOutChar = mapped;
    }

    return { code: 0, stdout: out, stderr: '' };
  },

  async diff(args, ctx) {
    const files = [];

    for (const a of args) {
      if (a === '-u') continue;
      files.push(a);
    }

    if (files.length < 2) {
      return { code: 2, stdout: '', stderr: 'diff: missing operand\n' };
    }

    const abs1 = ctx.resolvePath(files[0]);
    const abs2 = ctx.resolvePath(files[1]);

    if (!ctx.vfs.existsSync(abs1))
      return { code: 2, stdout: '', stderr: `diff: ${files[0]}: No such file or directory\n` };
    if (!ctx.vfs.existsSync(abs2))
      return { code: 2, stdout: '', stderr: `diff: ${files[1]}: No such file or directory\n` };

    const st1 = ctx.vfs.statSync(abs1);
    if (st1.isDirectory())
      return { code: 2, stdout: '', stderr: `diff: ${files[0]}: Is a directory\n` };
    const st2 = ctx.vfs.statSync(abs2);
    if (st2.isDirectory())
      return { code: 2, stdout: '', stderr: `diff: ${files[1]}: Is a directory\n` };

    const text1 = ctx.vfs.readFileSync(abs1, 'utf8');
    const text2 = ctx.vfs.readFileSync(abs2, 'utf8');

    if (text1 === text2) {
      return { code: 0, stdout: '', stderr: '' };
    }

    const diffResult = computeUnifiedDiff(files[0], files[1], text1, text2);
    return { code: 1, stdout: diffResult, stderr: '' };
  },

  // -----------------------------------------------------------------------
  // File & Directory Operations: cp, mv, rm, mkdir, touch, chmod, tree
  // -----------------------------------------------------------------------
  async mkdir(args, ctx) {
    let recursive = false;
    const dirs = [];

    for (const a of args) {
      if (a === '-p') recursive = true;
      else dirs.push(a);
    }

    if (dirs.length === 0) {
      return { code: 1, stdout: '', stderr: 'mkdir: missing operand\n' };
    }

    let code = 0;
    let stderr = '';

    for (const d of dirs) {
      const abs = ctx.resolvePath(d);
      try {
        if (recursive) {
          const parts = abs.split('/').filter(Boolean);
          let cur = '';
          for (const part of parts) {
            cur += '/' + part;
            if (!ctx.vfs.existsSync(cur)) {
              ctx.vfs.mkdirSync(cur, { recursive: true });
              ctx.emitMutation('create', cur);
            }
          }
        } else {
          ctx.vfs.mkdirSync(abs, { recursive });
          ctx.emitMutation('create', abs);
        }
      } catch (err) {
        stderr += `mkdir: cannot create directory '${d}': ${err.message}\n`;
        code = 1;
      }
    }

    return { code, stdout: '', stderr };
  },

  async touch(args, ctx) {
    if (args.length === 0) {
      return { code: 1, stdout: '', stderr: 'touch: missing file operand\n' };
    }

    let code = 0;
    let stderr = '';

    for (const f of args) {
      if (f.startsWith('-')) continue;
      const abs = ctx.resolvePath(f);
      try {
        if (!ctx.vfs.existsSync(abs)) {
          ctx.vfs.writeFileSync(abs, '');
          ctx.emitMutation('create', abs);
        } else {
          // update timestamp if exists
          const prev = ctx.vfs.readFileSync(abs, 'utf8');
          ctx.vfs.writeFileSync(abs, prev);
          ctx.emitMutation('change', abs);
        }
      } catch (err) {
        stderr += `touch: cannot touch '${f}': ${err.message}\n`;
        code = 1;
      }
    }

    return { code, stdout: '', stderr };
  },

  async rm(args, ctx) {
    let recursive = false;
    let force = false;
    const targets = [];

    for (const a of args) {
      if (a === '-r' || a === '-R' || a === '-rf' || a === '-fr') recursive = true;
      if (a === '-f' || a === '-rf' || a === '-fr') force = true;
      if (!a.startsWith('-')) targets.push(a);
    }

    if (targets.length === 0) {
      if (force) return { code: 0, stdout: '', stderr: '' };
      return { code: 1, stdout: '', stderr: 'rm: missing operand\n' };
    }

    let code = 0;
    let stderr = '';

    for (const t of targets) {
      const abs = ctx.resolvePath(t);
      if (!ctx.vfs.existsSync(abs)) {
        if (!force) {
          stderr += `rm: cannot remove '${t}': No such file or directory\n`;
          code = 1;
        }
        continue;
      }

      const st = ctx.vfs.statSync(abs);
      if (st.isDirectory() && !recursive) {
        stderr += `rm: cannot remove '${t}': Is a directory\n`;
        code = 1;
        continue;
      }

      try {
        if (typeof ctx.vfs.rmSync === 'function') {
          ctx.vfs.rmSync(abs, { recursive, force });
        } else {
          if (st.isDirectory()) ctx.vfs.rmdirSync(abs, { recursive });
          else ctx.vfs.unlinkSync(abs);
        }
        ctx.emitMutation('delete', abs);
      } catch (err) {
        if (!force) {
          stderr += `rm: cannot remove '${t}': ${err.message}\n`;
          code = 1;
        }
      }
    }

    return { code, stdout: '', stderr };
  },

  async cp(args, ctx) {
    let recursive = false;
    const paths = [];

    for (const a of args) {
      if (a === '-r' || a === '-R') recursive = true;
      else if (!a.startsWith('-')) paths.push(a);
    }

    if (paths.length < 2) {
      return { code: 1, stdout: '', stderr: 'cp: missing destination file operand\n' };
    }

    const dest = ctx.resolvePath(paths[paths.length - 1]);
    const sources = paths.slice(0, -1);

    function copyRecursive(srcAbs, destAbs) {
      const st = ctx.vfs.statSync(srcAbs);
      if (st.isDirectory()) {
        ctx.vfs.mkdirSync(destAbs, { recursive: true });
        const entries = ctx.vfs.readdirSync(srcAbs);
        for (const e of entries) {
          copyRecursive(srcAbs + '/' + e, destAbs + '/' + e);
        }
      } else {
        if (typeof ctx.vfs.copyFileSync === 'function') {
          ctx.vfs.copyFileSync(srcAbs, destAbs);
        } else {
          const data = ctx.vfs.readFileSync(srcAbs);
          ctx.vfs.writeFileSync(destAbs, data);
        }
        ctx.emitMutation('create', destAbs);
      }
    }

    for (const src of sources) {
      const srcAbs = ctx.resolvePath(src);
      if (!ctx.vfs.existsSync(srcAbs)) {
        return {
          code: 1,
          stdout: '',
          stderr: `cp: cannot stat '${src}': No such file or directory\n`
        };
      }
      const st = ctx.vfs.statSync(srcAbs);
      if (st.isDirectory() && !recursive) {
        return {
          code: 1,
          stdout: '',
          stderr: `cp: -r not specified; omitting directory '${src}'\n`
        };
      }
      try {
        let targetDest = dest;
        if (ctx.vfs.existsSync(dest) && ctx.vfs.statSync(dest).isDirectory()) {
          targetDest =
            dest === '/'
              ? '/' + PosixPath.basename(srcAbs)
              : dest + '/' + PosixPath.basename(srcAbs);
        }
        copyRecursive(srcAbs, targetDest);
      } catch (e) {
        return { code: 1, stdout: '', stderr: `cp: ${e.message}\n` };
      }
    }

    return { code: 0, stdout: '', stderr: '' };
  },

  async mv(args, ctx) {
    const paths = args.filter((a) => !a.startsWith('-'));
    if (paths.length < 2) {
      return { code: 1, stdout: '', stderr: 'mv: missing destination file operand\n' };
    }

    const src = ctx.resolvePath(paths[0]);
    let dest = ctx.resolvePath(paths[1]);

    if (!ctx.vfs.existsSync(src)) {
      return {
        code: 1,
        stdout: '',
        stderr: `mv: cannot stat '${paths[0]}': No such file or directory\n`
      };
    }

    try {
      if (ctx.vfs.existsSync(dest) && ctx.vfs.statSync(dest).isDirectory()) {
        dest = dest === '/' ? '/' + PosixPath.basename(src) : dest + '/' + PosixPath.basename(src);
      }
      if (typeof ctx.vfs.renameSync === 'function') {
        ctx.vfs.renameSync(src, dest);
      } else {
        const data = ctx.vfs.readFileSync(src);
        ctx.vfs.writeFileSync(dest, data);
        ctx.vfs.unlinkSync(src);
      }
      ctx.emitMutation('rename', dest);
    } catch (err) {
      return { code: 1, stdout: '', stderr: `mv: ${err.message}\n` };
    }

    return { code: 0, stdout: '', stderr: '' };
  },

  async chmod(args, ctx) {
    if (args.length < 2) {
      return { code: 1, stdout: '', stderr: 'chmod: missing operand\n' };
    }
    const modeStr = args[0];
    for (let i = 1; i < args.length; i++) {
      const target = args[i];
      const abs = ctx.resolvePath(target);
      if (!ctx.vfs.existsSync(abs)) {
        return {
          code: 1,
          stdout: '',
          stderr: `chmod: cannot access '${target}': No such file or directory\n`
        };
      }
      if (typeof ctx.vfs.chmodSync === 'function') {
        try {
          ctx.vfs.chmodSync(abs, modeStr);
        } catch (err) {
          return { code: 1, stdout: '', stderr: `chmod: ${err.message}\n` };
        }
      }
    }
    return { code: 0, stdout: '', stderr: '' };
  },

  async tree(args, ctx) {
    let showAll = false;
    let maxLevel = Infinity;
    let root = '.';

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-a') showAll = true;
      else if (a === '-L' && i + 1 < args.length) maxLevel = parseInt(args[++i], 10) || Infinity;
      else if (!a.startsWith('-')) root = a;
    }

    const absRoot = ctx.resolvePath(root);
    if (!ctx.vfs.existsSync(absRoot)) {
      return { code: 1, stdout: '', stderr: `tree: '${root}': No such file or directory\n` };
    }

    let stdout = `${root}\n`;
    let dirCount = 0;
    let fileCount = 0;

    function renderTree(dirPath, prefix, level) {
      if (level > maxLevel) return;
      let entries = [];
      try {
        entries = ctx.vfs.readdirSync(dirPath);
      } catch (_) {
        return;
      }
      if (!showAll) entries = entries.filter((e) => !e.startsWith('.'));
      entries.sort();

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const isLast = i === entries.length - 1;
        const full = dirPath === '/' ? '/' + entry : dirPath + '/' + entry;
        let isDir = false;
        try {
          isDir = ctx.vfs.statSync(full).isDirectory();
        } catch (err) {
          _shellLogger.debug('tree statSync skipped.', full, err);
        }

        stdout += `${prefix}${isLast ? '└── ' : '├── '}${entry}\n`;

        if (isDir) {
          dirCount++;
          renderTree(full, prefix + (isLast ? '    ' : '│   '), level + 1);
        } else {
          fileCount++;
        }
      }
    }

    renderTree(absRoot, '', 1);
    stdout += `\n${dirCount} directories, ${fileCount} files\n`;
    return { code: 0, stdout, stderr: '' };
  },

  // -----------------------------------------------------------------------
  // System, Environment & Process Control: env, export, unset, which,
  // whoami, uname, date, sleep, true, false, clear, history, ps, jobs, kill
  // -----------------------------------------------------------------------
  async env(_args, ctx) {
    const keys = Object.keys(ctx.env).sort();
    let stdout = '';
    for (const k of keys) {
      if (k !== '?' && !k.startsWith('__')) {
        stdout += `${k}=${ctx.env[k]}\n`;
      }
    }
    return { code: 0, stdout, stderr: '' };
  },

  async export(args, ctx) {
    const targetEnv = ctx.shell ? ctx.shell.env : ctx.env;
    if (args.length === 0) {
      const keys = Object.keys(targetEnv)
        .filter((k) => k !== '?' && !k.startsWith('__'))
        .sort();
      let stdout = '';
      for (const k of keys) {
        stdout += `declare -x ${k}="${targetEnv[k]}"\n`;
      }
      return { code: 0, stdout, stderr: '' };
    }

    for (const arg of args) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const key = arg.slice(0, eqIdx);
        const val = arg.slice(eqIdx + 1);
        ctx.env[key] = val;
        if (ctx.shell) ctx.shell.env[key] = val;
      } else {
        const existing =
          ctx.shell && ctx.shell.env[arg] !== undefined ? ctx.shell.env[arg] : ctx.env[arg] || '';
        ctx.env[arg] = existing;
        if (ctx.shell) ctx.shell.env[arg] = existing;
      }
    }

    return { code: 0, stdout: '', stderr: '' };
  },

  async unset(args, ctx) {
    for (const arg of args) {
      delete ctx.env[arg];
      if (ctx.shell) delete ctx.shell.env[arg];
    }
    return { code: 0, stdout: '', stderr: '' };
  },

  async which(args, _ctx) {
    if (args.length === 0) return { code: 1, stdout: '', stderr: '' };
    let stdout = '';
    let code = 0;

    for (const cmd of args) {
      if (COREUTILS[cmd]) {
        stdout += `/usr/bin/${cmd}\n`;
      } else {
        code = 1;
      }
    }

    return { code, stdout, stderr: '' };
  },

  async whoami(_args, ctx) {
    return { code: 0, stdout: `${ctx.env.USER || 'codelab'}\n`, stderr: '' };
  },

  async uname(args, _ctx) {
    const a = args.includes('-a');
    if (a) {
      return {
        code: 0,
        stdout: 'Linux code-lab 6.5.0-codelab #1 SMP PREEMPT x86_64 GNU/Linux\n',
        stderr: ''
      };
    }
    return { code: 0, stdout: 'Linux\n', stderr: '' };
  },

  async date(args, _ctx) {
    const now = new Date();
    if (args.length > 0 && args[0].startsWith('+')) {
      const fmt = args[0].slice(1);
      const pad = (n) => String(n).padStart(2, '0');
      const formatted = fmt
        .replace(/%Y/g, now.getFullYear())
        .replace(/%m/g, pad(now.getMonth() + 1))
        .replace(/%d/g, pad(now.getDate()))
        .replace(/%H/g, pad(now.getHours()))
        .replace(/%M/g, pad(now.getMinutes()))
        .replace(/%S/g, pad(now.getSeconds()))
        .replace(/%s/g, Math.floor(now.getTime() / 1000));
      return { code: 0, stdout: formatted + '\n', stderr: '' };
    }
    return { code: 0, stdout: now.toUTCString() + '\n', stderr: '' };
  },

  async sleep(args, ctx) {
    const sec = parseFloat(args[0]) || 0;
    const ms = Math.max(0, sec * 1000);
    if (ms <= 0) return { code: 0, stdout: '', stderr: '' };
    if (ctx && ctx.signal && ctx.signal.aborted) {
      return { code: 130, stdout: '', stderr: '' };
    }
    await new Promise<void>((resolve) => {
      let timer = null;
      const onAbort = () => {
        if (timer) clearTimeout(timer);
        resolve();
      };
      if (ctx && ctx.signal) {
        ctx.signal.addEventListener('abort', onAbort, { once: true });
      }
      timer = setTimeout(() => {
        if (ctx && ctx.signal) {
          ctx.signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, ms);
    });
    if (ctx && ctx.signal && ctx.signal.aborted) {
      return { code: 130, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  },

  async '['(args, ctx) {
    const code = evaluatePosixTest(args, ctx);
    return { code, stdout: '', stderr: '' };
  },

  async test(args, ctx) {
    const code = evaluatePosixTest(args, ctx);
    return { code, stdout: '', stderr: '' };
  },

  async true() {
    return { code: 0, stdout: '', stderr: '' };
  },

  async false() {
    return { code: 1, stdout: '', stderr: '' };
  },

  async clear() {
    return { code: 0, stdout: '\x1b[2J\x1b[H', stderr: '' };
  },

  async history(args, ctx) {
    if (args[0] === '-c') {
      ctx.shell.history.length = 0;
      return { code: 0, stdout: '', stderr: '' };
    }
    let stdout = '';
    for (let i = 0; i < ctx.shell.history.length; i++) {
      stdout += `${String(i + 1).padStart(5, ' ')}  ${ctx.shell.history[i]}\n`;
    }
    return { code: 0, stdout, stderr: '' };
  },

  async ps(_args, ctx) {
    let stdout = '  PID TTY          TIME CMD\n';
    stdout += '    1 ?        00:00:00 sh\n';
    for (const job of ctx.shell.jobs.values()) {
      if (job.status === 'Running') {
        stdout += `${String(job.pid).padStart(5, ' ')} ?        00:00:00 ${job.command}\n`;
      }
    }
    return { code: 0, stdout, stderr: '' };
  },

  async jobs(_args, ctx) {
    let stdout = '';
    for (const [id, job] of ctx.shell.jobs.entries()) {
      const cleanCmd = String(job.command || '').replace(/\s*&\s*$/, '');
      stdout += `[${id}]+  ${job.status}                       ${cleanCmd} &\n`;
    }
    return { code: 0, stdout, stderr: '' };
  },

  async kill(args, ctx) {
    if (args.length === 0)
      return {
        code: 1,
        stdout: '',
        stderr: 'kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ...\n'
      };
    const target = args[args.length - 1];
    const pid = parseInt(target.replace('%', ''), 10);
    if (isNaN(pid)) {
      return {
        code: 1,
        stdout: '',
        stderr: `kill: ${target}: arguments must be process or job IDs\n`
      };
    }

    let killedJob = false;
    for (const [id, job] of ctx.shell.jobs.entries()) {
      if (job.pid === pid || id === pid) {
        job.status = 'Terminated';
        if (typeof job.abort === 'function') job.abort();
        killedJob = true;
        break;
      }
    }

    let killedPort = false;
    if (ctx.shell.portTable) {
      if (typeof ctx.shell.portTable.killProcess === 'function') {
        killedPort = ctx.shell.portTable.killProcess(pid) || killedPort;
      }
      if (typeof ctx.shell.portTable.unregisterByPid === 'function') {
        killedPort = ctx.shell.portTable.unregisterByPid(pid) || killedPort;
      }
      if (
        typeof ctx.shell.portTable.listServers === 'function' &&
        typeof ctx.shell.portTable.unregisterServer === 'function'
      ) {
        for (const s of ctx.shell.portTable.listServers()) {
          if (s.pid !== undefined && String(s.pid) === String(pid)) {
            if (s.server && typeof s.server.close === 'function') {
              try {
                s.server.close();
              } catch (err) {
                _shellLogger.debug('kill server.close failed.', err);
              }
            }
            if (typeof s.stop === 'function') {
              try {
                s.stop();
              } catch (err) {
                _shellLogger.debug('kill server.stop failed.', err);
              }
            }
            ctx.shell.portTable.unregisterServer(s.port);
            killedPort = true;
          }
        }
      }
    }

    if (killedJob || killedPort) {
      return { code: 0, stdout: '', stderr: '' };
    }

    return { code: 1, stdout: '', stderr: `kill: (${target}) - No such process\n` };
  },

  // -----------------------------------------------------------------------
  // Additional Utilities: dirname, basename, seq, tee
  // -----------------------------------------------------------------------
  async dirname(args) {
    const p = args[0] || '.';
    return { code: 0, stdout: PosixPath.dirname(p) + '\n', stderr: '' };
  },

  async basename(args) {
    const p = args[0] || '';
    const ext = args[1] || '';
    return { code: 0, stdout: PosixPath.basename(p, ext) + '\n', stderr: '' };
  },

  async seq(args) {
    let first = 1;
    let step = 1;
    let last = 1;

    if (args.length === 1) {
      last = parseFloat(args[0]) || 1;
    } else if (args.length === 2) {
      first = parseFloat(args[0]) || 1;
      last = parseFloat(args[1]) || 1;
    } else if (args.length >= 3) {
      first = parseFloat(args[0]) || 1;
      step = parseFloat(args[1]) || 1;
      last = parseFloat(args[2]) || 1;
    }

    let stdout = '';
    for (let cur = first; step > 0 ? cur <= last : cur >= last; cur += step) {
      stdout += `${cur}\n`;
    }
    return { code: 0, stdout, stderr: '' };
  },

  async tee(args, ctx) {
    let append = false;
    const files = [];

    for (const a of args) {
      if (a === '-a') append = true;
      else if (!a.startsWith('-')) files.push(a);
    }

    const input = ctx.stdin || '';
    for (const f of files) {
      const abs = ctx.resolvePath(f);
      if (ctx.vfs.existsSync(abs)) {
        const st = ctx.vfs.statSync(abs);
        if (st.isDirectory()) {
          return { code: 1, stdout: '', stderr: `tee: ${f}: Is a directory\n` };
        }
      }
      if (append) {
        ctx.vfs.appendFileSync(abs, input);
        ctx.emitMutation('change', abs);
      } else {
        ctx.vfs.writeFileSync(abs, input);
        ctx.emitMutation('create', abs);
      }
    }

    return { code: 0, stdout: input, stderr: '' };
  },

  // -----------------------------------------------------------------------
  // Full-Fledged VCS & Public GitHub Clone Engine: git
  // -----------------------------------------------------------------------
  async git(args, ctx) {
    const subcmd = args[0] || 'status';
    if (subcmd === 'version' || subcmd === '--version' || subcmd === '-v') {
      return { code: 0, stdout: 'git version 2.45.0 (CodeLab Virtual Git)\n', stderr: '' };
    }
    if (subcmd === 'help' || subcmd === '--help' || subcmd === '-h') {
      return {
        code: 0,
        stdout:
          'usage: git <command> [<args>]\n\nCommon commands: init, clone, status, add, diff, commit, restore, reset, rm, branch, checkout, switch, merge, stash, tag, show, blame, remote, fetch, pull, push, log\n',
        stderr: ''
      };
    }

    const gitState = ctx.shell.gitState;
    if (!(gitState.branches instanceof Set)) {
      gitState.branches = new Set(
        Array.isArray(gitState.branches) ? gitState.branches : [gitState.branch || 'main']
      );
    }
    if (!gitState.remotes) {
      gitState.remotes = gitState.remoteUrl ? { origin: gitState.remoteUrl } : {};
    }

    let repoRoot = PosixPath.normalize(gitState.repoRoot || ctx.cwd);
    const stagedMap: Map<string, any> = ensureShellStagedMap(gitState, ctx.vfs, repoRoot);

    const toRepoRel = (p) => {
      const abs = ctx.resolvePath(p);
      const prefix = repoRoot === '/' ? '/' : repoRoot + '/';
      if (abs === repoRoot) return '.';
      if (abs.startsWith(prefix)) return normalizeGitRelPath(abs.slice(prefix.length), repoRoot);
      return '';
    };

    if (subcmd !== 'init' && subcmd !== 'clone') {
      const hasDotGitInFs = Boolean(
        ctx.vfs &&
        typeof ctx.vfs.existsSync === 'function' &&
        (ctx.vfs.existsSync(PosixPath.join(repoRoot, '.git')) ||
          ctx.vfs.existsSync(PosixPath.join(ctx.cwd, '.git')))
      );
      if (!gitState.initialized && !hasDotGitInFs) {
        return {
          code: 128,
          stdout: '',
          stderr: 'fatal: not a git repository (or any of the parent directories): .git\n'
        };
      }
      if (hasDotGitInFs && !gitState.initialized) {
        gitState.initialized = true;
      }
    }

    if (subcmd === 'clone') {
      let branchOpt = null;
      const positional = [];
      for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if ((a === '-b' || a === '--branch') && i + 1 < args.length) {
          branchOpt = args[++i];
        } else if (a.startsWith('--branch=')) {
          branchOpt = a.slice('--branch='.length);
        } else if ((a === '--depth' || a === '-o' || a === '--origin') && i + 1 < args.length) {
          i++;
        } else if (a.startsWith('-')) {
          // ignore other flags like --single-branch, -q
        } else {
          positional.push(a);
        }
      }

      const repoArg = positional[0];
      const dirArg = positional[1];
      if (!repoArg) {
        return {
          code: 128,
          stdout: '',
          stderr: 'fatal: You must specify a repository to clone.\n'
        };
      }

      const parsed = parseGitHubRepoUrl(repoArg);
      if (!parsed) {
        return {
          code: 128,
          stdout: '',
          stderr: `fatal: repository '${repoArg}' does not exist or is not a valid GitHub repository URL\n`
        };
      }

      let targetDir;
      let dirDisplayName;
      if (dirArg === '.') {
        targetDir = ctx.cwd;
        dirDisplayName = '.';
      } else if (dirArg) {
        targetDir = ctx.resolvePath(dirArg);
        dirDisplayName = dirArg;
      } else {
        targetDir = PosixPath.join(ctx.cwd, parsed.repo);
        dirDisplayName = parsed.repo;
      }

      const canStream = typeof ctx.onStdout === 'function';
      const streamLine = (text) => {
        if (canStream && text) ctx.onStdout(text);
      };
      streamLine(`Cloning into '${dirDisplayName}'...\n`);
      let enumeratedEmitted = false;
      let lastProgressPct = -1;

      try {
        const activeToken =
          (ctx.shell && ctx.shell.options && ctx.shell.options.githubToken) || getGitHubToken();
        const result = await cloneGitHubRepository(repoArg, ctx.vfs, {
          targetDir,
          branch: branchOpt,
          token: activeToken || undefined,
          fetchImpl: ctx.shell && ctx.shell.options ? ctx.shell.options.fetchImpl : undefined,
          signal: ctx.signal,
          onFile: (absPath) => ctx.emitMutation('create', absPath),
          onProgress: (ev) => {
            if (!ev) return;
            if (
              ev.phase === 'downloading' &&
              !enumeratedEmitted &&
              typeof ev.total === 'number' &&
              ev.total > 0
            ) {
              enumeratedEmitted = true;
              streamLine(`remote: Enumerating objects: ${ev.total}, done.\n`);
              streamLine(`remote: Counting objects: 100% (${ev.total}/${ev.total}), done.\n`);
            }
            if (
              ev.phase === 'downloading' &&
              typeof ev.total === 'number' &&
              ev.total > 0 &&
              typeof ev.loaded === 'number' &&
              ev.loaded < ev.total
            ) {
              const pct = Math.min(100, Math.max(0, Math.floor((ev.loaded / ev.total) * 100)));
              if (pct >= lastProgressPct + 10) {
                lastProgressPct = pct;
                streamLine(`Receiving objects: ${pct}% (${ev.loaded}/${ev.total})\n`);
              }
            }
            if (ev.phase === 'mounting') {
              streamLine(`Resolving deltas: 100% (${ev.total || 0}/${ev.total || 0}), done.\n`);
            }
          }
        });

        const clonedHead = Object.assign({}, result.headSnapshot);
        gitState.initialized = true;
        gitState.branch = result.branch;
        gitState.branches.add(result.branch);
        gitState.remoteUrl = result.url;
        gitState.remotes.origin = result.url;
        gitState.repoRoot = targetDir;
        gitState.headSnapshot = clonedHead;
        gitState.headFiles = clonedHead;
        gitState.commits = result.commits;
        gitState.headCommit = (result.commits && result.commits[0] && result.commits[0].hash) || '';
        gitState.remoteBaseCommitSha = result.remoteCommitSha || null;
        gitState.remoteBaseTreeSha = result.remoteTreeSha || null;
        gitState.remoteDefaultBranch = result.defaultBranch || result.branch;
        gitState.remoteBaseFiles = Object.assign({}, clonedHead);
        if (!gitState.remoteBranchTips || typeof gitState.remoteBranchTips !== 'object') {
          gitState.remoteBranchTips = {};
        }
        if (result.remoteCommitSha) {
          gitState.remoteBranchTips[result.branch] = result.remoteCommitSha;
        }
        if (!gitState.remoteBranchTrees || typeof gitState.remoteBranchTrees !== 'object') {
          gitState.remoteBranchTrees = {};
        }
        if (result.remoteTreeSha) {
          gitState.remoteBranchTrees[result.branch] = result.remoteTreeSha;
        }
        gitState.remoteTracking = {
          branch: result.branch,
          ahead: 0,
          behind: 0,
          remoteSha: result.remoteCommitSha || null,
          unpublished: false,
          status: 'identical',
          fetchedAt: Date.now()
        };
        stagedMap.clear();

        const count = Math.max(1, result.filesWritten);
        const kb = Math.max(0.1, result.totalBytes / 1024).toFixed(1);
        if (!enumeratedEmitted) {
          streamLine(`remote: Enumerating objects: ${count}, done.\n`);
          streamLine(`remote: Counting objects: 100% (${count}/${count}), done.\n`);
        }
        streamLine(`Receiving objects: 100% (${count}/${count}), ${kb} KiB, done.\n`);
        const stdout =
          `Cloning into '${dirDisplayName}'...\n` +
          `remote: Enumerating objects: ${count}, done.\n` +
          `remote: Counting objects: 100% (${count}/${count}), done.\n` +
          `Receiving objects: 100% (${count}/${count}), ${kb} KiB, done.\n`;
        return { code: 0, stdout, stderr: '', alreadyStreamed: canStream };
      } catch (err) {
        if (ctx.signal && ctx.signal.aborted) {
          return { code: 130, stdout: '', stderr: '', aborted: true };
        }
        const msg = err && err.message ? err.message : String(err);
        if (canStream) streamLine(msg.endsWith('\n') ? msg : msg + '\n');
        return { code: 128, stdout: '', stderr: msg.endsWith('\n') ? msg : msg + '\n' };
      }
    }

    if (subcmd === 'init') {
      let initBranch = gitState.branch || 'main';
      let emptyHead = false;
      let dirArg = null;
      for (let i = 1; i < args.length; i++) {
        const a = args[i];
        if ((a === '-b' || a === '--initial-branch') && i + 1 < args.length) {
          initBranch = args[++i];
        } else if (a.startsWith('--initial-branch=')) {
          initBranch = a.slice('--initial-branch='.length) || initBranch;
        } else if (a === '--empty-head') {
          emptyHead = true;
        } else if (!a.startsWith('-') && !dirArg) {
          dirArg = a;
        }
      }
      const initDir = PosixPath.normalize(dirArg ? ctx.resolvePath(dirArg) : ctx.cwd);
      const gitDir = PosixPath.join(initDir, '.git');
      const wasReinitSameDir =
        Boolean(gitState.initialized) &&
        PosixPath.normalize(gitState.repoRoot || ctx.cwd) === initDir &&
        !emptyHead;
      ensureDirSync(ctx.vfs, gitDir, ctx.emitMutation);
      if (!wasReinitSameDir || !ctx.vfs.existsSync(PosixPath.join(gitDir, 'HEAD'))) {
        ctx.vfs.writeFileSync(PosixPath.join(gitDir, 'HEAD'), `ref: refs/heads/${initBranch}\n`);
      }
      ctx.vfs.writeFileSync(
        PosixPath.join(gitDir, 'config'),
        `[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n`
      );
      ctx.emitMutation('create', PosixPath.join(gitDir, 'HEAD'));

      if (wasReinitSameDir && !isUnbornShellHead(gitState)) {
        gitState.branches.add(gitState.branch || initBranch);
        return {
          code: 0,
          stdout: `Reinitialized existing Git repository in ${gitDir}/\n`,
          stderr: ''
        };
      }

      const initSnap = {};
      if (!emptyHead) {
        const currentLive = snapshotWorktree(ctx.vfs, initDir);
        const bootSnap = getBootSnapshotForDir(ctx.shell, initDir);
        for (const [rel, content] of Object.entries(currentLive)) {
          if (Object.hasOwn(bootSnap, rel) && bootSnap[rel] === content) {
            initSnap[rel] = content;
          }
        }
      }
      gitState.initialized = true;
      gitState.branch = initBranch;
      gitState.branches.add(initBranch);
      gitState.repoRoot = initDir;
      gitState.headSnapshot = initSnap;
      gitState.headFiles = initSnap;
      gitState.commits = [];
      gitState.headCommit = '';
      stagedMap.clear();
      return {
        code: 0,
        stdout: `${wasReinitSameDir ? 'Reinitialized existing' : 'Initialized empty'} Git repository in ${gitDir}/\n`,
        stderr: ''
      };
    }

    repoRoot = PosixPath.normalize(gitState.repoRoot || ctx.cwd);
    let scmMod = getScmModule();
    if (
      !scmMod &&
      _shellRoot.CodeLabWorkbenchComponents &&
      typeof (_shellRoot.CodeLabWorkbenchComponents as any).ensureScmPanelChunk === 'function'
    ) {
      try {
        await (_shellRoot.CodeLabWorkbenchComponents as any).ensureScmPanelChunk();
        scmMod = getScmModule();
      } catch (err) {
        _shellLogger.debug('Lazy scm-panel chunk load skipped in git coreutil.', err);
      }
    }

    const buildIgnoreChecker = (liveMap) => {
      const rawIgnore =
        liveMap && typeof liveMap['.gitignore'] === 'string'
          ? liveMap['.gitignore']
          : gitState.headSnapshot && typeof gitState.headSnapshot['.gitignore'] === 'string'
            ? gitState.headSnapshot['.gitignore']
            : '';
      if (!rawIgnore) return () => false;
      if (
        scmMod &&
        typeof scmMod.parseGitignoreRules === 'function' &&
        typeof scmMod.isIgnoredByRules === 'function'
      ) {
        const rules = scmMod.parseGitignoreRules(rawIgnore);
        return (relPath) => scmMod.isIgnoredByRules(relPath, rules);
      }
      return () => false;
    };

    const saveCurrentBranchTip = () => {
      if (scmMod && typeof scmMod.saveBranchTip === 'function') {
        scmMod.saveBranchTip(gitState);
        return;
      }
      if (!gitState.branchHeads || typeof gitState.branchHeads !== 'object')
        gitState.branchHeads = {};
      const curBranch = gitState.branch || 'main';
      gitState.branchHeads[curBranch] = {
        headCommit: gitState.headCommit || '',
        headSnapshot: Object.assign({}, gitState.headSnapshot || gitState.headFiles || {}),
        commits: Array.isArray(gitState.commits)
          ? gitState.commits.map((c) => Object.assign({}, c))
          : []
      };
    };

    if (subcmd === 'status') {
      const isShort =
        args.includes('-s') || args.includes('--short') || args.includes('--porcelain');
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      const isIgnored = buildIgnoreChecker(liveFiles);
      pruneShellStagedMap(gitState, stagedMap, headFiles);
      const unbornHead = isUnbornShellHead(gitState);

      const stagedList = [];
      const unstagedList = [];
      const untrackedList = [];
      const stagedKeysSorted = Array.from(stagedMap.keys()).sort();

      for (const relPath of stagedKeysSorted) {
        const stagedVal = stagedMap.get(relPath);
        const inHead = Object.hasOwn(headFiles, relPath);
        const inLive = Object.hasOwn(liveFiles, relPath);

        if (stagedVal === null) {
          if (inHead) {
            stagedList.push({ status: 'deleted', code: 'D', path: relPath });
          }
          if (inLive && !isIgnored(relPath)) {
            untrackedList.push(relPath);
          }
        } else {
          if (!inHead || unbornHead) {
            stagedList.push({ status: 'new file', code: 'A', path: relPath });
          } else if (stagedVal !== headFiles[relPath]) {
            stagedList.push({ status: 'modified', code: 'M', path: relPath });
          }

          if (!inLive) {
            unstagedList.push({ status: 'deleted', code: 'D', path: relPath });
          } else if (liveFiles[relPath] !== stagedVal) {
            unstagedList.push({ status: 'modified', code: 'M', path: relPath });
          }
        }
      }

      for (const relPath of Object.keys(headFiles).sort()) {
        if (stagedMap.has(relPath)) continue;
        if (!Object.hasOwn(liveFiles, relPath)) {
          unstagedList.push({ status: 'deleted', code: 'D', path: relPath });
        } else if (liveFiles[relPath] !== headFiles[relPath]) {
          unstagedList.push({ status: 'modified', code: 'M', path: relPath });
        }
      }

      for (const relPath of Object.keys(liveFiles).sort()) {
        if (!Object.hasOwn(headFiles, relPath) && !stagedMap.has(relPath)) {
          if (!isIgnored(relPath)) {
            untrackedList.push(relPath);
          }
        }
      }

      unstagedList.sort((a, b) => a.path.localeCompare(b.path));
      untrackedList.sort();

      if (isShort) {
        const shortByPath = new Map();
        for (const item of stagedList) {
          shortByPath.set(item.path, { idx: item.code, wt: ' ' });
        }
        for (const item of unstagedList) {
          const prev = shortByPath.get(item.path);
          if (prev) prev.wt = item.code;
          else shortByPath.set(item.path, { idx: ' ', wt: item.code });
        }
        let sOut = '';
        for (const p of Array.from(shortByPath.keys()).sort()) {
          const pair = shortByPath.get(p);
          sOut += `${pair.idx}${pair.wt} ${p}\n`;
        }
        for (const p of untrackedList) {
          sOut += `?? ${p}\n`;
        }
        return { code: 0, stdout: sOut, stderr: '' };
      }

      let stdout = `On branch ${gitState.branch}\n`;
      if (gitState.remoteUrl) {
        stdout += `Your branch is up to date with 'origin/${gitState.branch}'.\n\n`;
      }
      if (stagedList.length > 0) {
        stdout += 'Changes to be committed:\n';
        for (const item of stagedList) {
          stdout += `\t${item.status}:   ${item.path}\n`;
        }
        stdout += '\n';
      }
      if (unstagedList.length > 0) {
        stdout += 'Changes not staged for commit:\n';
        for (const item of unstagedList) {
          stdout += `\t${item.status}:   ${item.path}\n`;
        }
        stdout += '\n';
      }
      if (untrackedList.length > 0) {
        stdout += 'Untracked files:\n';
        for (const p of untrackedList) {
          stdout += `\t${p}\n`;
        }
        stdout += '\n';
      }
      if (stagedList.length === 0 && unstagedList.length === 0 && untrackedList.length === 0) {
        stdout += 'nothing to commit, working tree clean\n';
      }
      return { code: 0, stdout, stderr: '' };
    }

    if (subcmd === 'diff') {
      const isStaged = args.includes('--staged') || args.includes('--cached');
      const rawFilterArgs = args.slice(1).filter((a) => !a.startsWith('-'));
      const fileFilters = rawFilterArgs.map(toRepoRel);
      const matchAllInRepo = fileFilters.length === 0 || fileFilters.includes('.');
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      pruneShellStagedMap(gitState, stagedMap, headFiles);
      const unbornHead = isUnbornShellHead(gitState);
      const allKeys = Array.from(
        new Set([
          ...Object.keys(headFiles),
          ...Object.keys(liveFiles),
          ...Array.from(stagedMap.keys())
        ])
      ).sort();

      let stdout = '';
      for (const relPath of allKeys) {
        if (!matchAllInRepo && !fileFilters.includes(relPath)) continue;
        if (isStaged) {
          if (!stagedMap.has(relPath)) continue;
          const stagedVal = stagedMap.get(relPath);
          if (!isEffectiveShellStagedChange(gitState, relPath, stagedVal, headFiles)) continue;
          const oldText =
            !unbornHead && Object.hasOwn(headFiles, relPath) ? headFiles[relPath] : '';
          const newText = stagedVal === null ? '' : String(stagedVal);
          if (oldText !== newText) {
            const uDiff = computeUnifiedDiff(`a/${relPath}`, `b/${relPath}`, oldText, newText);
            if (uDiff) stdout += `diff --git a/${relPath} b/${relPath}\n${uDiff}`;
          }
        } else {
          const isTrackedOrStaged = Object.hasOwn(headFiles, relPath) || stagedMap.has(relPath);
          if (!isTrackedOrStaged) continue;
          const baseVal = stagedMap.has(relPath) ? stagedMap.get(relPath) : headFiles[relPath];
          const oldText = baseVal === null || baseVal === undefined ? '' : String(baseVal);
          const newText = Object.hasOwn(liveFiles, relPath) ? liveFiles[relPath] : '';
          if (oldText !== newText) {
            const uDiff = computeUnifiedDiff(`a/${relPath}`, `b/${relPath}`, oldText, newText);
            if (uDiff) stdout += `diff --git a/${relPath} b/${relPath}\n${uDiff}`;
          }
        }
      }
      return { code: 0, stdout, stderr: '' };
    }

    if (subcmd === 'add') {
      const targets = args.slice(1);
      const forceAdd = targets.includes('-f') || targets.includes('--force');
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      const isIgnored = forceAdd ? () => false : buildIgnoreChecker(liveFiles);

      const stagePath = (relPath, explicitTarget = false) => {
        const clean = normalizeGitRelPath(relPath, repoRoot);
        if (!clean) return;
        const inLive = Object.hasOwn(liveFiles, clean);
        const inHead = Object.hasOwn(headFiles, clean);
        if (!inHead && !stagedMap.has(clean) && !explicitTarget && isIgnored(clean)) {
          return;
        }
        if (inLive) {
          applyShellStagedEntry(gitState, stagedMap, clean, liveFiles[clean], headFiles);
        } else if (inHead) {
          applyShellStagedEntry(gitState, stagedMap, clean, null, headFiles);
        } else {
          stagedMap.delete(clean);
        }
      };

      if (
        targets.includes('.') ||
        targets.includes('-A') ||
        targets.includes('--all') ||
        targets.includes('-u')
      ) {
        const includeUntracked = !targets.includes('-u');
        for (const relPath of Object.keys(liveFiles)) {
          const inHead = Object.hasOwn(headFiles, relPath);
          if (!inHead && includeUntracked) {
            stagePath(relPath, false);
          } else if (inHead) {
            stagePath(relPath, false);
          }
        }
        for (const relPath of Object.keys(headFiles)) {
          if (!Object.hasOwn(liveFiles, relPath)) {
            stagePath(relPath, false);
          }
        }
        for (const stagedKey of Array.from(stagedMap.keys())) {
          if (!Object.hasOwn(liveFiles, stagedKey) && !Object.hasOwn(headFiles, stagedKey)) {
            stagedMap.delete(stagedKey);
          }
        }
      } else {
        for (const f of targets) {
          if (f.startsWith('-')) continue;
          const rel = toRepoRel(f);
          if (!rel) continue;
          if (rel === '.') {
            for (const k of Object.keys(liveFiles)) stagePath(k, false);
            for (const k of Object.keys(headFiles)) {
              if (!Object.hasOwn(liveFiles, k)) stagePath(k, false);
            }
            for (const stagedKey of Array.from(stagedMap.keys())) {
              if (!Object.hasOwn(liveFiles, stagedKey) && !Object.hasOwn(headFiles, stagedKey)) {
                stagedMap.delete(stagedKey);
              }
            }
          } else {
            const dirPrefix = rel.replace(/\/+$/, '') + '/';
            const matchedSubfiles = Array.from(
              new Set([
                ...Object.keys(liveFiles).filter((k) => k.startsWith(dirPrefix)),
                ...Object.keys(headFiles).filter((k) => k.startsWith(dirPrefix)),
                ...Array.from(stagedMap.keys()).filter((k) => k.startsWith(dirPrefix))
              ])
            );
            if (matchedSubfiles.length > 0) {
              for (const k of matchedSubfiles) stagePath(k, false);
            } else {
              if (!Object.hasOwn(headFiles, rel) && !stagedMap.has(rel) && isIgnored(rel)) {
                return {
                  code: 1,
                  stdout: '',
                  stderr: `The following paths are ignored by one of your .gitignore files:\n${rel}\nhint: Use -f if you really want to add them.\n`
                };
              }
              stagePath(rel, true);
            }
          }
        }
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'commit') {
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      const isAmend = args.includes('--amend');
      const noEdit = args.includes('--no-edit');
      const autoStageTracked = args.some(
        (a) =>
          a === '-a' ||
          a === '--all' ||
          (a.startsWith('-') && !a.startsWith('--') && a !== '-m' && a.includes('a'))
      );
      if (autoStageTracked) {
        for (const relPath of Object.keys(headFiles)) {
          if (!Object.hasOwn(liveFiles, relPath)) {
            applyShellStagedEntry(gitState, stagedMap, relPath, null, headFiles);
          } else {
            applyShellStagedEntry(gitState, stagedMap, relPath, liveFiles[relPath], headFiles);
          }
        }
      }

      pruneShellStagedMap(gitState, stagedMap, headFiles);

      const pendingMergeHead =
        typeof gitState.mergeHead === 'string' && gitState.mergeHead.trim()
          ? gitState.mergeHead.trim()
          : null;

      if (isAmend && (!Array.isArray(gitState.commits) || gitState.commits.length === 0)) {
        return {
          code: 1,
          stdout: '',
          stderr: 'fatal: You have nothing to amend.\n'
        };
      }

      if (!isAmend && stagedMap.size === 0 && !pendingMergeHead) {
        return {
          code: 1,
          stdout: `On branch ${gitState.branch}\nnothing to commit, working tree clean\n`,
          stderr: ''
        };
      }

      let hasExplicitMsg = false;
      let msg = pendingMergeHead
        ? `Merge branch '${gitState.mergeSource || pendingMergeHead}' into ${gitState.branch}`
        : 'Commit changes';
      const mIdx = args.findIndex((a) => a === '-m' || a === '-am' || a === '-ma');
      if (mIdx !== -1 && mIdx + 1 < args.length) {
        msg = args[mIdx + 1];
        hasExplicitMsg = true;
      } else {
        const mEq = args.find((a) => a.startsWith('--message='));
        if (mEq) {
          msg = mEq.slice('--message='.length);
          hasExplicitMsg = true;
        }
      }
      if (isAmend && (noEdit || !hasExplicitMsg)) {
        msg = String(gitState.commits[0]?.message || 'Commit changes');
      }

      const count = stagedMap.size;
      const author = `${ctx.env.USER || 'CodeLab Developer'} <dev@codelab.internal>`;
      let hash: string;
      if (scmMod && typeof scmMod.commitChanges === 'function') {
        try {
          hash = scmMod.commitChanges(gitState, msg, author, { amend: isAmend });
        } catch (err) {
          return {
            code: 1,
            stdout: '',
            stderr: `${err instanceof Error ? err.message : String(err)}\n`
          };
        }
      } else {
        const nextHead = Object.assign({}, headFiles);
        const summaryParts = [];
        for (const [relPath, stagedVal] of stagedMap.entries()) {
          summaryParts.push(`${relPath}:${stagedVal === null ? '<DEL>' : stagedVal}`);
          if (stagedVal === null) {
            delete nextHead[relPath];
          } else {
            nextHead[relPath] = String(stagedVal);
          }
        }
        const commitTs = Date.now();
        const prevCommit = isAmend ? gitState.commits[0] : null;
        const parentHashes = isAmend
          ? Array.isArray(prevCommit?.parents)
            ? [...prevCommit.parents]
            : gitState.commits.length > 1
              ? [gitState.commits[1].hash]
              : []
          : gitState.headCommit
            ? [gitState.headCommit]
            : [];
        if (!isAmend && pendingMergeHead && !parentHashes.includes(pendingMergeHead)) {
          parentHashes.push(pendingMergeHead);
        }
        hash = computeGitShortHash(
          `${gitState.headCommit || ''}:${pendingMergeHead || ''}:${isAmend ? 'amend:' : ''}${msg}:${commitTs}:${gitState.commits.length}:${summaryParts.join('|')}`
        );
        gitState.headSnapshot = nextHead;
        gitState.headFiles = nextHead;
        const record = {
          hash,
          author,
          date: new Date(commitTs).toUTCString(),
          timestamp: commitTs,
          message: msg,
          files: Object.freeze(Object.assign({}, nextHead)),
          parents: parentHashes
        };
        if (isAmend) {
          gitState.commits[0] = record;
        } else {
          gitState.commits.unshift(record);
        }
        gitState.headCommit = hash;
        stagedMap.clear();
      }
      if (!isAmend) {
        gitState.mergeHead = null;
        gitState.mergeSource = null;
        gitState.mergePreState = null;
        try {
          const mergeHeadPath = `${repoRoot === '/' ? '' : repoRoot}/.git/MERGE_HEAD`;
          if (ctx.vfs.existsSync(mergeHeadPath)) {
            ctx.vfs.unlinkSync(mergeHeadPath);
          }
        } catch (_err) {
          void _err;
        }
      }
      saveCurrentBranchTip();
      return {
        code: 0,
        stdout: `[${gitState.branch} ${hash}] ${msg}\n ${count} file${count === 1 ? '' : 's'} changed\n`,
        stderr: ''
      };
    }

    if (subcmd === 'branch') {
      saveCurrentBranchTip();
      const dIdx = args.findIndex((a) => a === '-d' || a === '-D');
      if (dIdx !== -1 && dIdx + 1 < args.length) {
        const target = args[dIdx + 1];
        if (scmMod && typeof scmMod.deleteBranch === 'function') {
          const res = scmMod.deleteBranch(ctx.shell, target);
          if (!res.ok) {
            return {
              code: 1,
              stdout: '',
              stderr: (res.error || `error: Cannot delete branch '${target}'`) + '\n'
            };
          }
          return {
            code: 0,
            stdout: (res.message || `Deleted branch ${target}.`) + '\n',
            stderr: ''
          };
        }
        if (target === gitState.branch) {
          return {
            code: 1,
            stdout: '',
            stderr: `error: Cannot delete branch '${target}' checked out\n`
          };
        }
        gitState.branches.delete(target);
        if (gitState.branchHeads) delete gitState.branchHeads[target];
        return { code: 0, stdout: `Deleted branch ${target}.\n`, stderr: '' };
      }
      const mIdx = args.findIndex((a) => a === '-m' || a === '-M');
      if (mIdx !== -1 && mIdx + 1 < args.length) {
        const oldName = gitState.branch;
        const newName = args[mIdx + 1];
        gitState.branches.delete(oldName);
        gitState.branch = newName;
        gitState.branches.add(newName);
        if (gitState.branchHeads && gitState.branchHeads[oldName]) {
          gitState.branchHeads[newName] = gitState.branchHeads[oldName];
          delete gitState.branchHeads[oldName];
        }
        return { code: 0, stdout: '', stderr: '' };
      }
      const nonFlags = args.slice(1).filter((a) => !a.startsWith('-'));
      if (nonFlags.length > 0) {
        for (const bName of nonFlags) {
          gitState.branches.add(bName);
          if (!gitState.branchHeads) gitState.branchHeads = {};
          if (!gitState.branchHeads[bName]) {
            gitState.branchHeads[bName] = {
              headCommit: gitState.headCommit || '',
              headSnapshot: Object.assign({}, gitState.headSnapshot || gitState.headFiles || {}),
              commits: Array.isArray(gitState.commits)
                ? gitState.commits.map((c) => Object.assign({}, c))
                : []
            };
          }
        }
        return { code: 0, stdout: '', stderr: '' };
      }

      const showAll = args.includes('-a') || args.includes('--all');
      let stdout = '';
      for (const b of gitState.branches) {
        stdout += b === gitState.branch ? `* ${b}\n` : `  ${b}\n`;
      }
      if (showAll && gitState.remoteUrl) {
        stdout += `  remotes/origin/${gitState.branch}\n`;
      }
      return { code: 0, stdout, stderr: '' };
    }

    if (subcmd === 'checkout' || subcmd === 'switch') {
      const forceCheckout = args.includes('-f') || args.includes('--force');
      const bIdx = args.findIndex((a) => a === '-b' || a === '-B' || a === '-c' || a === '-C');
      if (bIdx !== -1 && bIdx + 1 < args.length) {
        const newBranch = args[bIdx + 1];
        saveCurrentBranchTip();
        gitState.branches.add(newBranch);
        gitState.branch = newBranch;
        saveCurrentBranchTip();
        const headPath = PosixPath.join(repoRoot, '.git/HEAD');
        if (ctx.vfs.existsSync(PosixPath.join(repoRoot, '.git'))) {
          ctx.vfs.writeFileSync(headPath, `ref: refs/heads/${newBranch}\n`);
        }
        return { code: 0, stdout: `Switched to a new branch '${newBranch}'\n`, stderr: '' };
      }

      const target = args.slice(1).find((a) => a !== '--' && !a.startsWith('-'));
      if (!target) {
        return { code: 1, stdout: '', stderr: 'error: branch or path required\n' };
      }

      if (gitState.branches.has(target) && !args.includes('--')) {
        if (scmMod && typeof scmMod.checkoutBranch === 'function') {
          const chkRes = scmMod.checkoutBranch(ctx.shell, target, {
            force: forceCheckout
          });
          if (!chkRes.ok) {
            return {
              code: 1,
              stdout: '',
              stderr: (chkRes.error || `error: cannot checkout '${target}'`) + '\n'
            };
          }
          const headPath = PosixPath.join(repoRoot, '.git/HEAD');
          if (ctx.vfs.existsSync(PosixPath.join(repoRoot, '.git'))) {
            ctx.vfs.writeFileSync(headPath, `ref: refs/heads/${target}\n`);
          }
          return { code: 0, stdout: `Switched to branch '${target}'\n`, stderr: '' };
        }
        saveCurrentBranchTip();
        gitState.branch = target;
        return { code: 0, stdout: `Switched to branch '${target}'\n`, stderr: '' };
      }

      const rel = toRepoRel(target);
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      if (rel && Object.hasOwn(headFiles, rel)) {
        const abs = PosixPath.join(repoRoot, rel);
        ensureDirSync(ctx.vfs, PosixPath.dirname(abs), ctx.emitMutation);
        ctx.vfs.writeFileSync(abs, headFiles[rel]);
        ctx.emitMutation('change', abs);
        return { code: 0, stdout: `Updated 1 path from the index\n`, stderr: '' };
      }

      return {
        code: 1,
        stdout: '',
        stderr: `error: pathspec '${target}' did not match any file(s) known to git\n`
      };
    }

    if (subcmd === 'restore') {
      const isStaged = args.includes('--staged') || args.includes('-S');
      const isWorktree = args.includes('--worktree') || args.includes('-W') || !isStaged;
      const targets = args.slice(1).filter((a) => !a.startsWith('-') && a !== '--');
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      for (const t of targets) {
        const rel = toRepoRel(t);
        if (!rel) continue;
        if (isStaged) {
          if (rel === '.') {
            stagedMap.clear();
          } else {
            const cleanRel = rel.replace(/\/+$/, '');
            const dirPrefix = cleanRel + '/';
            stagedMap.delete(cleanRel);
            for (const k of Array.from(stagedMap.keys())) {
              if (k.startsWith(dirPrefix)) {
                stagedMap.delete(k);
              }
            }
          }
        }
        if (isWorktree) {
          if (rel === '.') {
            for (const [k, v] of Object.entries(headFiles)) {
              const abs = PosixPath.join(repoRoot, k);
              ensureDirSync(ctx.vfs, PosixPath.dirname(abs), ctx.emitMutation);
              ctx.vfs.writeFileSync(abs, v);
              ctx.emitMutation('change', abs);
            }
          } else {
            const cleanRel = rel.replace(/\/+$/, '');
            const dirPrefix = cleanRel + '/';
            const subHeadKeys = Object.keys(headFiles).filter((k) => k.startsWith(dirPrefix));
            if (subHeadKeys.length > 0 && !Object.hasOwn(headFiles, cleanRel)) {
              for (const k of subHeadKeys) {
                const sourceText =
                  !isStaged && stagedMap.has(k) && stagedMap.get(k) !== null
                    ? stagedMap.get(k)
                    : headFiles[k];
                const abs = PosixPath.join(repoRoot, k);
                ensureDirSync(ctx.vfs, PosixPath.dirname(abs), ctx.emitMutation);
                ctx.vfs.writeFileSync(abs, String(sourceText));
                ctx.emitMutation('change', abs);
              }
            } else {
              const sourceText =
                !isStaged && stagedMap.has(cleanRel) && stagedMap.get(cleanRel) !== null
                  ? stagedMap.get(cleanRel)
                  : Object.hasOwn(headFiles, cleanRel)
                    ? headFiles[cleanRel]
                    : undefined;
              if (sourceText !== undefined) {
                const abs = PosixPath.join(repoRoot, cleanRel);
                ensureDirSync(ctx.vfs, PosixPath.dirname(abs), ctx.emitMutation);
                ctx.vfs.writeFileSync(abs, String(sourceText));
                ctx.emitMutation('change', abs);
              }
            }
          }
        }
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'reset') {
      const isHard = args.includes('--hard');
      const isSoft = args.includes('--soft');
      const mode = isHard ? 'hard' : isSoft ? 'soft' : 'mixed';
      const rawPositional = args.slice(1).filter((a) => !a.startsWith('-') && a !== '--');

      // Check if first positional arg is a commit ref (HEAD, HEAD~N, HEAD^, branch, tag, or commit hash)
      const firstArg = rawPositional[0];
      const isCommitRef =
        firstArg &&
        (firstArg === 'HEAD' ||
          /^HEAD(?:~\d*|\^+)$/i.test(firstArg) ||
          (scmMod &&
            typeof scmMod.resolveCommitRef === 'function' &&
            scmMod.resolveCommitRef(gitState, firstArg).commit !== null));

      if (
        isCommitRef &&
        rawPositional.length === 1 &&
        (firstArg !== 'HEAD' || isHard) &&
        scmMod &&
        typeof scmMod.resetToRef === 'function'
      ) {
        const resetRes = scmMod.resetToRef(ctx.shell, firstArg, mode);
        if (!resetRes.ok) {
          return {
            code: 128,
            stdout: '',
            stderr: (resetRes.error || `fatal: ambiguous argument '${firstArg}'`) + '\n'
          };
        }
        const out = isHard && resetRes.message ? `${resetRes.message}\n` : '';
        return { code: 0, stdout: out, stderr: '' };
      }

      const fileArgs = rawPositional.filter((a) => a !== 'HEAD');
      if (fileArgs.length > 0 && !isHard && !isSoft) {
        for (const f of fileArgs) {
          const rel = toRepoRel(f);
          if (!rel) continue;
          if (rel === '.') {
            stagedMap.clear();
          } else {
            const cleanRel = rel.replace(/\/+$/, '');
            const dirPrefix = cleanRel + '/';
            stagedMap.delete(cleanRel);
            for (const k of Array.from(stagedMap.keys())) {
              if (k.startsWith(dirPrefix)) {
                stagedMap.delete(k);
              }
            }
          }
        }
        return { code: 0, stdout: '', stderr: '' };
      }

      if (!isSoft) {
        stagedMap.clear();
      }
      if (isHard) {
        const headFiles = gitState.headSnapshot || gitState.headFiles || {};
        const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
        for (const rel of Object.keys(liveFiles)) {
          if (!Object.hasOwn(headFiles, rel)) {
            const abs = PosixPath.join(repoRoot, rel);
            if (typeof ctx.vfs.rmSync === 'function') {
              ctx.vfs.rmSync(abs, { force: true });
            } else if (typeof ctx.vfs.unlinkSync === 'function' && ctx.vfs.existsSync(abs)) {
              ctx.vfs.unlinkSync(abs);
            }
            ctx.emitMutation('delete', abs);
          }
        }
        for (const [rel, text] of Object.entries(headFiles)) {
          const abs = PosixPath.join(repoRoot, rel);
          ensureDirSync(ctx.vfs, PosixPath.dirname(abs), ctx.emitMutation);
          ctx.vfs.writeFileSync(abs, text);
          ctx.emitMutation('change', abs);
        }
      }
      saveCurrentBranchTip();
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'rm') {
      const cachedOnly = args.includes('--cached');
      const isRecursive = args.some((a) => a === '-r' || a === '-rf' || a === '-fr');
      const targets = args.slice(1).filter((a) => !a.startsWith('-') && a !== '--');
      const headFiles = gitState.headSnapshot || gitState.headFiles || {};
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);

      if (targets.length === 0) {
        return { code: 128, stdout: '', stderr: 'usage: git rm [--cached] [-r] [-f] <file>...\n' };
      }

      const removeSingleRel = (rel) => {
        if (!rel) return;
        const abs = PosixPath.join(repoRoot, rel);
        if (!cachedOnly && ctx.vfs.existsSync(abs)) {
          if (typeof ctx.vfs.rmSync === 'function') {
            ctx.vfs.rmSync(abs, { force: true, recursive: isRecursive });
          } else if (typeof ctx.vfs.unlinkSync === 'function') {
            ctx.vfs.unlinkSync(abs);
          }
          ctx.emitMutation('delete', abs);
        }
        if (Object.hasOwn(headFiles, rel)) {
          stagedMap.set(rel, null);
        } else {
          stagedMap.delete(rel);
        }
      };

      for (const t of targets) {
        const rel = toRepoRel(t);
        if (!rel) continue;
        if (rel === '.') {
          if (isRecursive) {
            const allRel = Array.from(
              new Set([
                ...Object.keys(headFiles),
                ...Object.keys(liveFiles),
                ...Array.from(stagedMap.keys())
              ])
            );
            for (const sub of allRel) removeSingleRel(sub);
          }
          continue;
        }
        const dirPrefix = rel.replace(/\/+$/, '') + '/';
        const subMatches = isRecursive
          ? Array.from(
              new Set([
                ...Object.keys(headFiles).filter((k) => k.startsWith(dirPrefix)),
                ...Object.keys(liveFiles).filter((k) => k.startsWith(dirPrefix)),
                ...Array.from(stagedMap.keys()).filter((k) => k.startsWith(dirPrefix))
              ])
            )
          : [];
        if (subMatches.length > 0) {
          for (const sub of subMatches) removeSingleRel(sub);
          if (!cachedOnly)
            removeDirRecursive(ctx.vfs, PosixPath.join(repoRoot, rel), ctx.emitMutation);
        } else {
          const abs = PosixPath.join(repoRoot, rel);
          if (
            !isRecursive &&
            ctx.vfs &&
            typeof ctx.vfs.existsSync === 'function' &&
            ctx.vfs.existsSync(abs) &&
            typeof ctx.vfs.statSync === 'function'
          ) {
            try {
              if (ctx.vfs.statSync(abs).isDirectory()) {
                return {
                  code: 128,
                  stdout: '',
                  stderr: `fatal: not removing '${t}' recursively without -r\n`
                };
              }
            } catch (err) {
              _shellLogger.debug('Failed statting path in git rm.', abs, err);
            }
          }
          removeSingleRel(rel);
        }
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'remote') {
      const sub = args[1];
      if (!sub) {
        const names = Object.keys(gitState.remotes);
        return { code: 0, stdout: names.length > 0 ? names.join('\n') + '\n' : '', stderr: '' };
      }
      if (sub === '-v' || sub === '--verbose') {
        let stdout = '';
        for (const [rName, rUrl] of Object.entries(gitState.remotes)) {
          stdout += `${rName}\t${rUrl} (fetch)\n${rName}\t${rUrl} (push)\n`;
        }
        return { code: 0, stdout, stderr: '' };
      }
      if ((sub === 'add' || sub === 'set-url') && args[2] && args[3]) {
        gitState.remotes[args[2]] = args[3];
        if (args[2] === 'origin') gitState.remoteUrl = args[3];
        return { code: 0, stdout: '', stderr: '' };
      }
      if (sub === 'get-url' && args[2]) {
        const u = gitState.remotes[args[2]];
        if (!u) return { code: 2, stdout: '', stderr: `fatal: No such remote '${args[2]}'\n` };
        return { code: 0, stdout: `${u}\n`, stderr: '' };
      }
      if ((sub === 'remove' || sub === 'rm') && args[2]) {
        delete gitState.remotes[args[2]];
        if (args[2] === 'origin') gitState.remoteUrl = null;
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'pull' || subcmd === 'fetch') {
      const positional = args.slice(1).filter((a) => !a.startsWith('-'));
      const explicitRemote = positional[0] || null;
      const explicitBranch = positional[1] || null;
      const activeToken =
        (ctx.shell && ctx.shell.options && ctx.shell.options.githubToken) || getGitHubToken();
      const fetchImpl = ctx.shell && ctx.shell.options ? ctx.shell.options.fetchImpl : undefined;
      if (subcmd === 'fetch') {
        try {
          const res = await fetchGitHubRemote(gitState, {
            remote: explicitRemote,
            branch: explicitBranch || gitState.branch,
            token: activeToken || undefined,
            fetchImpl,
            signal: ctx.signal
          });
          const cleanUrl = res.remoteUrl.replace(/\.git$/, '');
          if (res.unpublished) {
            return {
              code: 0,
              stdout: `From ${cleanUrl}\n * [unpublished]     ${res.branch} (not yet on origin; ahead ${res.ahead})\n`,
              stderr: ''
            };
          }
          const shortSha = res.remoteSha ? res.remoteSha.slice(0, 7) : 'HEAD';
          const statusLine =
            res.ahead === 0 && res.behind === 0
              ? `Your branch '${res.branch}' is up to date with 'origin/${res.branch}'.`
              : `Your branch '${res.branch}' is ahead ${res.ahead}, behind ${res.behind} relative to 'origin/${res.branch}' (${shortSha}).`;
          return {
            code: 0,
            stdout: `From ${cleanUrl}\n * branch            ${res.branch} -> FETCH_HEAD (${shortSha})\n${statusLine}\n`,
            stderr: ''
          };
        } catch (err) {
          if (ctx.signal && ctx.signal.aborted) {
            return { code: 130, stdout: '', stderr: '', aborted: true };
          }
          const msg = err && err.message ? err.message : String(err);
          return { code: 1, stdout: '', stderr: msg.endsWith('\n') ? msg : msg + '\n' };
        }
      }
      try {
        const result = await pullGitHubRemote(gitState, ctx.vfs, {
          remote: explicitRemote,
          branch: explicitBranch || gitState.branch,
          targetDir: repoRoot,
          token: activeToken || undefined,
          fetchImpl,
          signal: ctx.signal,
          onFile: (absPath) => ctx.emitMutation('change', absPath),
          onDelete: (absPath) => ctx.emitMutation('delete', absPath)
        });
        const cleanUrl = result.remoteUrl.replace(/\.git$/, '');
        if (result.status === 'up-to-date') {
          return {
            code: 0,
            stdout: `From ${cleanUrl}\n * branch            ${result.branch} -> FETCH_HEAD\nAlready up to date.\n`,
            stderr: ''
          };
        }
        if (result.status === 'conflict') {
          const conflictList = Array.isArray(result.conflicts) ? result.conflicts : [];
          const conflictLines = conflictList
            .map((c) => `CONFLICT (content): Merge conflict in ${c}`)
            .join('\n');
          return {
            code: 1,
            stdout: `From ${cleanUrl}\n * branch            ${result.branch} -> FETCH_HEAD\n${conflictLines}\nAutomatic merge failed; fix conflicts and then commit the result.\n`,
            stderr: ''
          };
        }
        const totalChanged = result.updatedFiles.length + result.removedFiles.length;
        if (result.status === 'merged') {
          const summary = `Merge made by the 'ort' strategy. (${totalChanged} file${totalChanged === 1 ? '' : 's'} changed)\n`;
          return {
            code: 0,
            stdout: `From ${cleanUrl}\n * branch            ${result.branch} -> FETCH_HEAD\n${summary}`,
            stderr: ''
          };
        }
        const summary = `Updating to ${result.remoteSha.slice(0, 7)}\nFast-forward (${totalChanged} file${totalChanged === 1 ? '' : 's'} changed)\n`;
        return {
          code: 0,
          stdout: `From ${cleanUrl}\n * branch            ${result.branch} -> FETCH_HEAD\n${summary}`,
          stderr: ''
        };
      } catch (err) {
        if (ctx.signal && ctx.signal.aborted) {
          return { code: 130, stdout: '', stderr: '', aborted: true };
        }
        const msg = err && err.message ? err.message : String(err);
        return { code: 1, stdout: '', stderr: msg.endsWith('\n') ? msg : msg + '\n' };
      }
    }

    if (subcmd === 'stash') {
      if (!Array.isArray(gitState.stashes)) gitState.stashes = [];
      const action = args[1] && !args[1].startsWith('-') ? args[1] : 'push';
      if (action === 'list') {
        const lines = gitState.stashes.map((s, idx) => `stash@{${idx}}: ${s.message}`);
        return { code: 0, stdout: lines.length ? lines.join('\n') + '\n' : '', stderr: '' };
      }
      if (action === 'clear') {
        gitState.stashes = [];
        return { code: 0, stdout: '', stderr: '' };
      }
      if (action === 'drop') {
        const idxMatch = (args[2] || 'stash@{0}').match(/(\d+)/);
        const idx = idxMatch ? parseInt(idxMatch[1], 10) : 0;
        if (scmMod && typeof scmMod.stashDrop === 'function') {
          const res = scmMod.stashDrop(ctx.shell, idx);
          if (!res.ok) {
            return {
              code: 1,
              stdout: '',
              stderr: (res.error || `error: stash@{${idx}} is not a valid reference`) + '\n'
            };
          }
          return { code: 0, stdout: `Dropped stash@{${idx}}\n`, stderr: '' };
        }
        if (idx < 0 || idx >= gitState.stashes.length) {
          return {
            code: 1,
            stdout: '',
            stderr: `error: stash@{${idx}} is not a valid reference\n`
          };
        }
        gitState.stashes.splice(idx, 1);
        return { code: 0, stdout: `Dropped stash@{${idx}}\n`, stderr: '' };
      }
      if (action === 'pop' || action === 'apply') {
        const idxMatch = (args[2] || 'stash@{0}').match(/(\d+)/);
        const idx = idxMatch ? parseInt(idxMatch[1], 10) : 0;
        if (scmMod && typeof scmMod.stashApply === 'function') {
          const res = scmMod.stashApply(ctx.shell, idx, action === 'pop');
          if (res.conflicts && res.conflicts.length > 0) {
            return {
              code: 1,
              stdout:
                (res.message ||
                  res.error ||
                  res.conflicts
                    .map((f) => `CONFLICT (content): Merge conflict in ${f}`)
                    .join('\n') + '\nThe stash entry is kept in case you need it again.') + '\n',
              stderr: ''
            };
          }
          if (!res.ok)
            return { code: 1, stdout: '', stderr: (res.error || 'No stash entries found.') + '\n' };
          return {
            code: 0,
            stdout: `Restored working directory from stash@{${idx}}\n`,
            stderr: ''
          };
        }
        return { code: 1, stdout: '', stderr: 'No stash entries found.\n' };
      }
      if (action === 'push' || action === 'save') {
        let msg = undefined;
        const mIdx = args.findIndex((a) => a === '-m' || a === '--message');
        if (mIdx !== -1 && args[mIdx + 1]) msg = args[mIdx + 1];
        else if (action === 'save' && args[2]) msg = args.slice(2).join(' ');
        const includeUntracked = args.includes('-u') || args.includes('--include-untracked');
        if (scmMod && typeof scmMod.stashPush === 'function') {
          const res = scmMod.stashPush(ctx.shell, msg, includeUntracked);
          if (!res.ok) {
            return { code: 1, stdout: '', stderr: (res.label || 'not a git repository') + '\n' };
          }
          return { code: 0, stdout: (res.label || 'No local changes to save') + '\n', stderr: '' };
        }
      }
      return { code: 1, stdout: '', stderr: `git stash: unknown subcommand '${action}'\n` };
    }

    if (subcmd === 'merge') {
      if (args.includes('--abort')) {
        if (scmMod && typeof scmMod.abortMerge === 'function') {
          const res = scmMod.abortMerge(ctx.shell);
          if (!res.ok) {
            return {
              code: 1,
              stdout: '',
              stderr:
                (res.error ||
                  res.message ||
                  'fatal: There is no merge to abort (MERGE_HEAD missing).') + '\n'
            };
          }
          return { code: 0, stdout: (res.message || 'Merge aborted.') + '\n', stderr: '' };
        }
        return { code: 1, stdout: '', stderr: 'git merge --abort: SCM module unavailable\n' };
      }
      const noFf = args.includes('--no-ff');
      const sourceBranch = args.slice(1).find((a) => !a.startsWith('-'));
      if (!sourceBranch) {
        return { code: 1, stdout: '', stderr: 'fatal: No branch specified to merge.\n' };
      }
      if (scmMod && typeof scmMod.mergeBranch === 'function') {
        const res = scmMod.mergeBranch(ctx.shell, sourceBranch, undefined, { noFf });
        if (!res.ok && (!res.conflicts || res.conflicts.length === 0)) {
          return {
            code: 1,
            stdout: '',
            stderr: (res.message || `merge: ${sourceBranch} - not something we can merge`) + '\n'
          };
        }
        if (res.conflicts && res.conflicts.length > 0) {
          return {
            code: 1,
            stdout:
              (res.message ||
                res.conflicts.map((f) => `CONFLICT (content): Merge conflict in ${f}`).join('\n') +
                  '\nAutomatic merge failed; fix conflicts and then commit the result.') + '\n',
            stderr: ''
          };
        }
        if (res.ok && !res.commitHash) {
          return { code: 0, stdout: (res.message || 'Already up to date.') + '\n', stderr: '' };
        }
        if (res.fastForward && res.commitHash) {
          return {
            code: 0,
            stdout: (res.message || `Updating ..${res.commitHash}\nFast-forward`) + '\n',
            stderr: ''
          };
        }
        if (res.commitHash) {
          const headCommitObj =
            Array.isArray(gitState.commits) && gitState.commits[0]?.hash === res.commitHash
              ? gitState.commits[0]
              : null;
          const mergeMsg =
            headCommitObj?.message || `Merge branch '${sourceBranch}' into ${gitState.branch}`;
          return {
            code: 0,
            stdout: `${res.message || "Merge made by the 'ort' strategy."}\n[${gitState.branch} ${res.commitHash}] ${mergeMsg}\n`,
            stderr: ''
          };
        }
        return { code: 0, stdout: 'Already up to date.\n', stderr: '' };
      }
      return { code: 1, stdout: '', stderr: 'git merge: SCM module unavailable\n' };
    }

    if (subcmd === 'tag') {
      if (!gitState.tags || typeof gitState.tags !== 'object') gitState.tags = {};
      if (args[1] === '-d' && args[2]) {
        if (!gitState.tags[args[2]]) {
          return { code: 1, stdout: '', stderr: `error: tag '${args[2]}' not found.\n` };
        }
        delete gitState.tags[args[2]];
        return { code: 0, stdout: `Deleted tag '${args[2]}'\n`, stderr: '' };
      }
      const tagName = args.slice(1).find((a) => !a.startsWith('-'));
      if (!tagName) {
        const list = Object.keys(gitState.tags).sort();
        return { code: 0, stdout: list.length ? list.join('\n') + '\n' : '', stderr: '' };
      }
      if (!gitState.headCommit) {
        return {
          code: 128,
          stdout: '',
          stderr: `fatal: Failed to resolve 'HEAD' as a valid ref.\n`
        };
      }
      gitState.tags[tagName] = gitState.headCommit;
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcmd === 'show') {
      const ref = args.slice(1).find((a) => !a.startsWith('-')) || 'HEAD';
      if (scmMod && typeof scmMod.showCommit === 'function') {
        const showRes = scmMod.showCommit(gitState, ref);
        if (!showRes.ok) {
          return {
            code: 128,
            stdout: '',
            stderr: showRes.output || `fatal: bad object ${ref}\n`
          };
        }
        return { code: 0, stdout: showRes.output, stderr: '' };
      }
      return { code: 128, stdout: '', stderr: `fatal: bad object ${ref}\n` };
    }

    if (subcmd === 'blame') {
      const fileArg = args.slice(1).find((a) => !a.startsWith('-'));
      if (!fileArg) return { code: 128, stdout: '', stderr: 'usage: git blame <file>\n' };
      const rel = toRepoRel(fileArg);
      const liveFiles = snapshotWorktree(ctx.vfs, repoRoot);
      if (scmMod && typeof scmMod.blameFile === 'function') {
        const liveContent = Object.hasOwn(liveFiles, rel) ? liveFiles[rel] : undefined;
        const blameRes = scmMod.blameFile(gitState, rel, liveContent);
        if (!blameRes.ok) {
          return {
            code: 128,
            stdout: '',
            stderr: blameRes.output || `fatal: no such path '${fileArg}' in HEAD\n`
          };
        }
        return { code: 0, stdout: blameRes.output, stderr: '' };
      }
      return { code: 128, stdout: '', stderr: `fatal: no such path '${fileArg}' in HEAD\n` };
    }

    if (subcmd === 'push') {
      const positional = args.slice(1).filter((a) => !a.startsWith('-'));
      const explicitRemote = positional[0] || null;
      const explicitBranch = positional[1] || null;
      const remoteUrl =
        (explicitRemote && gitState.remotes && gitState.remotes[explicitRemote]) ||
        explicitRemote ||
        gitState.remoteUrl ||
        (gitState.remotes && gitState.remotes.origin);
      if (!remoteUrl) {
        return {
          code: 128,
          stdout: '',
          stderr:
            'fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n'
        };
      }
      const activeToken =
        (ctx.shell && ctx.shell.options && ctx.shell.options.githubToken) || getGitHubToken();
      const fetchImpl = ctx.shell && ctx.shell.options ? ctx.shell.options.fetchImpl : undefined;
      try {
        const res = await pushGitHubRemote(gitState, {
          remote: explicitRemote,
          branch: explicitBranch || gitState.branch,
          token: activeToken || undefined,
          fetchImpl,
          signal: ctx.signal
        });
        const cleanUrl = res.remoteUrl.replace(/\.git$/, '');
        if (res.status === 'up-to-date') {
          return { code: 0, stdout: 'Everything up-to-date\n', stderr: '' };
        }
        if (res.createdBranch) {
          return {
            code: 0,
            stdout: `To ${cleanUrl}\n * [new branch]      ${res.branch} -> ${res.branch}\n`,
            stderr: ''
          };
        }
        const oldShort = res.previousSha ? res.previousSha.slice(0, 7) : '0000000';
        const newShort = res.remoteSha ? res.remoteSha.slice(0, 7) : 'HEAD';
        return {
          code: 0,
          stdout: `To ${cleanUrl}\n   ${oldShort}..${newShort}  ${res.branch} -> ${res.branch}\n`,
          stderr: ''
        };
      } catch (err) {
        if (ctx.signal && ctx.signal.aborted) {
          return { code: 130, stdout: '', stderr: '', aborted: true };
        }
        const msg = err && err.message ? err.message : String(err);
        const exitCode =
          err && (err.code === 'TOKEN_REQUIRED' || err.code === 'NON_GITHUB_REMOTE') ? 128 : 1;
        return { code: exitCode, stdout: '', stderr: msg.endsWith('\n') ? msg : msg + '\n' };
      }
    }

    if (subcmd === 'log') {
      const oneline = args.includes('--oneline');
      let limit = gitState.commits.length;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '-n' && args[i + 1]) limit = parseInt(args[++i], 10) || limit;
        else if (/^-\d+$/.test(args[i])) limit = parseInt(args[i].slice(1), 10) || limit;
      }
      let stdout = '';
      for (const c of gitState.commits.slice(0, limit)) {
        if (oneline) {
          stdout += `${c.hash} ${c.message}\n`;
        } else {
          const authorStr = c.author || 'CodeLab Developer <dev@codelab.internal>';
          const dateStr =
            c.date ||
            (c.timestamp ? new Date(c.timestamp).toUTCString() : new Date(0).toUTCString());
          stdout += `commit ${c.hash}\n`;
          stdout += `Author: ${authorStr}\n`;
          stdout += `Date:   ${dateStr}\n\n`;
          stdout += `    ${c.message}\n\n`;
        }
      }
      return { code: 0, stdout, stderr: '' };
    }

    return {
      code: 1,
      stdout: '',
      stderr: `git: '${subcmd}' is not a git command. See 'git --help'.\n`
    };
  },

  // -----------------------------------------------------------------------
  // Interactive Help: help
  // -----------------------------------------------------------------------
  async help(_args, _ctx) {
    let stdout = 'CodeLab POSIX Shell & UNIX Coreutils (Pure-JS Engine)\n\n';
    stdout += 'Filesystem:\n';
    stdout += '  ls [-l -a -la -lh]     List directory contents\n';
    stdout += '  cd [dir]               Change current directory\n';
    stdout += '  pwd                    Print working directory\n';
    stdout += '  mkdir [-p] [dir...]    Create directories\n';
    stdout += '  touch [file...]        Update timestamp or create empty file\n';
    stdout += '  rm [-r -f] [path...]   Remove files or directories\n';
    stdout += '  cp [-r] [src] [dst]    Copy files or directories\n';
    stdout += '  mv [src] [dst]         Move / rename files\n';
    stdout += '  stat [file...]         Display file status\n';
    stdout += '  tree [-a -L n] [dir]   Visual directory hierarchy\n\n';
    stdout += 'Text & Search:\n';
    stdout += '  cat [-n] [file...]     Concatenate and print files\n';
    stdout += '  head [-n n] [file...]  Output first lines\n';
    stdout += '  tail [-n n] [file...]  Output last lines\n';
    stdout += '  grep [-n -i -r -v -E]  Search lines matching regex\n';
    stdout += '  find [path] [-name pat] Search files in directory tree\n';
    stdout += '  wc [-l -w -c]          Count lines, words, bytes\n';
    stdout += '  sort [-r -n -u]        Sort lines\n';
    stdout += '  uniq [-c -d -u]        Filter repeated lines\n';
    stdout += '  sed [-i] s/pat/rep/g   Stream editor\n';
    stdout += '  awk [-F sep] "{print}" Pattern scanning language\n';
    stdout += '  cut [-d sep -f list]   Cut out selected fields\n';
    stdout += '  tr [-d] set1 set2      Translate or delete characters\n';
    stdout += '  diff [-u] f1 f2        Compare files line by line\n\n';
    stdout += 'System & Shell:\n';
    stdout += '  echo [-n -e] [args...] Print arguments\n';
    stdout += '  printf format [args..] Formatted output\n';
    stdout += '  env, export, unset     Environment variable manipulation\n';
    stdout += '  which, whoami, uname   System identification\n';
    stdout += '  date, sleep, clear     Date, delay, terminal screen control\n';
    stdout += '  history, ps, jobs, kill Process and job management\n';
    stdout += '  git [status diff log]  Built-in version control\n';
    stdout += '  node, bun, npm, pnpm, npx, bunx CLI runtime and package shims\n';
    stdout += '  g++, clang++, c++      C++20 WebAssembly compiler (via cppExtension)\n';
    stdout += '  python, python3, pytest Python 3.12 WebAssembly runtime (via pythonExtension)\n';
    stdout +=
      '  serve [dir] [--port]   Built-in preview server (transpiles TS/JSX for the browser)\n';
    stdout += '  ports, curl            Port table inspection & HTTP requests\n';
    stdout += '  hey, ab, wrk           Concurrent HTTP load generator & latency percentiles\n';
    stdout +=
      '  chaos                  Network fault injection (delay, drop, error, partition, crash, heal)\n';
    stdout +=
      '  sqlite3, redis-cli     Interactive SQLite SQL engine & in-memory Redis data store CLI\n';
    return { code: 0, stdout, stderr: '' };
  },

  // -----------------------------------------------------------------------
  // Language Runtimes & Package Managers: node, bun, npm, npx, bunx
  // -----------------------------------------------------------------------
  async node(args, ctx) {
    if (!hasVirtualRuntime()) {
      return { code: 1, stdout: '', stderr: 'node: Virtual runtime engine is not available\n' };
    }
    if (args[0] === '-v' || args[0] === '--version') {
      return { code: 0, stdout: 'v22.0.0\n', stderr: '' };
    }
    if (args.length === 0 || args[0] === '-i' || args[0] === '--interactive') {
      const onRequestStdin =
        (typeof ctx.onRequestStdin === 'function' ? ctx.onRequestStdin : null) ||
        (ctx.shell && ctx.shell.options && typeof ctx.shell.options.onRequestStdin === 'function'
          ? ctx.shell.options.onRequestStdin
          : null);
      if (ctx.stdin && !onRequestStdin) {
        return await runJsInShellContext(
          executeJsInShellRuntime,
          {
            mode: 'repl',
            replCode: ctx.stdin,
            printReplResult: true,
            stdin: ''
          },
          ctx
        );
      }
      if (onRequestStdin && !ctx.stdin) {
        const banner = 'Welcome to Node.js v22.0.0.\nType ".help" for more information.\n';
        let fullOut = banner;
        let fullErr = '';
        if (ctx.onStdout) ctx.onStdout(banner);
        const replSessionId =
          'node_repl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const rm = getRuntimeModule();
        try {
          while (!(ctx.signal && ctx.signal.aborted)) {
            const line = await onRequestStdin('> ');
            if (line === null || line === undefined) break;
            const trimmed = String(line).trim();
            if (trimmed === '.exit') break;
            if (trimmed === '.help') {
              const helpMsg =
                '.break    Sometimes you get stuck, this gets you out\n' +
                '.clear    Break, and also clear the local context\n' +
                '.exit     Exit the REPL\n' +
                '.help     Print this help message\n';
              fullOut += helpMsg;
              if (ctx.onStdout) ctx.onStdout(helpMsg);
              continue;
            }
            if (trimmed === '.clear' || trimmed === '.break') {
              if (trimmed === '.clear' && rm && typeof rm.clearReplSession === 'function') {
                rm.clearReplSession(replSessionId);
              }
              continue;
            }
            if (!trimmed) continue;
            const stepRes = await executeJsInShellRuntime(
              {
                mode: 'repl',
                replSessionId,
                replCode: String(line),
                printReplResult: true,
                env: ctx.env,
                cwd: ctx.cwd,
                vfs: ctx.vfs,
                activePortTable: ctx.shell ? ctx.shell.portTable : null,
                pid: ctx.pid,
                onRequestStdin,
                onStdout: (t) => {
                  fullOut += t;
                  if (ctx.onStdout) ctx.onStdout(t);
                },
                onStderr: (t) => {
                  fullErr += t;
                  if (ctx.onStderr) ctx.onStderr(t);
                },
                signal: ctx.signal
              },
              ctx
            );
            void stepRes;
          }
        } finally {
          if (rm && typeof rm.clearReplSession === 'function') {
            rm.clearReplSession(replSessionId);
          }
        }
        return { code: 0, stdout: fullOut, stderr: fullErr, alreadyStreamed: true };
      }
      return {
        code: 0,
        stdout: 'Welcome to Node.js v22.0.0.\nType ".help" for more information.\n',
        stderr: ''
      };
    }

    if (args[0] === '-e' || args[0] === '--eval') {
      const code = args[1] || '';
      return await runJsInShellContext(
        executeJsInShellRuntime,
        {
          mode: 'repl',
          replCode: code,
          printReplResult: false
        },
        ctx
      );
    }

    if (args[0] === '-p' || args[0] === '--print') {
      const code = args[1] || '';
      return await runJsInShellContext(
        executeJsInShellRuntime,
        {
          mode: 'repl',
          replCode: code,
          printReplResult: true
        },
        ctx
      );
    }

    if (args[0] === '--test') {
      return await runJsTestSuite(executeJsInShellRuntime, ctx, {
        targetArg: args[1],
        matchFile: NODE_TEST_FILE_FILTER
      });
    }

    const scriptFile = ctx.resolvePath(args[0]);
    if (!ctx.vfs.existsSync(scriptFile)) {
      return { code: 1, stdout: '', stderr: `node: cannot find module '${args[0]}'\n` };
    }

    const scriptArgs = args.slice(1);
    return await runJsInShellContext(
      executeJsInShellRuntime,
      {
        mode: 'run',
        entry: scriptFile,
        argv: ['node', scriptFile, ...scriptArgs]
      },
      ctx
    );
  },

  async 'g++'(args, ctx) {
    if (args.includes('--version') || args.includes('-v')) {
      return {
        code: 0,
        stdout:
          'clang version 18.1.8 (Target: wasm32-unknown-wasi)\nTarget: wasm32-unknown-wasi\nThread model: posix\nInstalledDir: /usr/bin\n',
        stderr: ''
      };
    }
    if (args.includes('--help') || args.includes('-h')) {
      return {
        code: 0,
        stdout:
          'Usage: g++ [options] file...\n' +
          'Options:\n' +
          '  -std=<standard>    Assume that the input sources are for <standard> (c++17, c++20, c++23)\n' +
          '  -O0, -O1, -O2, -O3 Optimization level\n' +
          '  -o <file>          Write output to <file> (default: a.out)\n' +
          '  -I <dir>           Add directory to include search path\n',
        stderr: ''
      };
    }

    const sourceFiles = [];
    const extraFlags = [];
    let outputPath = PosixPath.join(ctx.cwd, 'a.out');
    let std = 'c++20';
    let optLevel = '-O2';

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '-o' && i + 1 < args.length) {
        outputPath = ctx.resolvePath(args[++i]);
      } else if (arg.startsWith('-o') && arg.length > 2) {
        outputPath = ctx.resolvePath(arg.slice(2));
      } else if (arg.startsWith('-std=')) {
        const val = arg.slice(5);
        if (val === 'c++17' || val === 'gnu++17') std = 'c++17';
        else if (val === 'c++23' || val === 'c++2b' || val === 'gnu++23') std = 'c++23';
        else std = 'c++20';
      } else if (arg === '-O0' || arg === '-O1' || arg === '-O2' || arg === '-O3') {
        optLevel = arg;
      } else if (arg.startsWith('-I') || arg.startsWith('-D') || arg.startsWith('-W')) {
        extraFlags.push(arg);
      } else if (!arg.startsWith('-')) {
        sourceFiles.push(ctx.resolvePath(arg));
      }
    }

    if (sourceFiles.length === 0) {
      return {
        code: 1,
        stdout: '',
        stderr: 'g++: fatal error: no input files\ncompilation terminated.\n'
      };
    }

    for (const src of sourceFiles) {
      if (!ctx.vfs.existsSync(src)) {
        return { code: 1, stdout: '', stderr: `g++: error: ${src}: No such file or directory\n` };
      }
    }

    let cppCompiler =
      (ctx.shell && ctx.shell.options && ctx.shell.options.cppCompiler) ||
      (globalThis as any).__codelabCppCompiler ||
      (typeof window !== 'undefined' && (window as any).__codelabCppCompiler);

    if (
      typeof cppCompiler !== 'function' &&
      ctx.shell &&
      ctx.shell.options &&
      typeof ctx.shell.options.ensureLanguageExtension === 'function'
    ) {
      await ctx.shell.options.ensureLanguageExtension('cpp');
      cppCompiler =
        (ctx.shell && ctx.shell.options && ctx.shell.options.cppCompiler) ||
        (typeof globalThis !== 'undefined' && (globalThis as any).__codelabCppCompiler) ||
        (typeof window !== 'undefined' && (window as any).__codelabCppCompiler);
    }

    if (typeof cppCompiler !== 'function') {
      return {
        code: 1,
        stdout: '',
        stderr:
          'g++: C++ toolchain is not enabled. Enable cppExtension from "@innovatorved/code-lab/extensions/cpp" to compile C++ files.\n'
      };
    }

    let outText = '';
    let errText = '';
    const compileRes = await cppCompiler({
      entry: sourceFiles[0],
      sourceFiles,
      outputPath,
      std,
      optLevel,
      extraFlags,
      vfs: ctx.vfs,
      signal: ctx.signal,
      onStdout: (t) => {
        outText += t;
        if (ctx.onStdout) ctx.onStdout(t);
      },
      onStderr: (t) => {
        errText += t;
        if (ctx.onStderr) ctx.onStderr(t);
      }
    });

    if (!compileRes || compileRes.exitCode !== 0) {
      return {
        code: (compileRes && compileRes.exitCode) || 1,
        stdout: outText,
        stderr: errText || 'g++: error: linker command failed with exit code 1\n'
      };
    }

    if (compileRes.wasmBinary) {
      ctx.vfs.writeFileSync(outputPath, compileRes.wasmBinary);
      if (typeof ctx.vfs.chmodSync === 'function') {
        try {
          ctx.vfs.chmodSync(outputPath, 0o755);
        } catch (err) {
          _shellLogger.debug('chmodSync failed on compiled binary', err);
        }
      }
      if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', outputPath);
    }

    return { code: 0, stdout: outText, stderr: errText };
  },

  async 'clang++'(args, ctx) {
    return COREUTILS['g++'](args, ctx);
  },

  async 'c++'(args, ctx) {
    return COREUTILS['g++'](args, ctx);
  },

  async python3(args, ctx) {
    if (args[0] === '--version' || args[0] === '-V') {
      return { code: 0, stdout: 'Python 3.12.8 (CPython WebAssembly via Pyodide)\n', stderr: '' };
    }

    if (args[0] === '-m' && args[1] === 'http.server') {
      let port = 8000;
      let dirArg = '.';
      for (let i = 2; i < args.length; i++) {
        const a = args[i];
        if ((a === '-d' || a === '--directory') && args[i + 1]) {
          dirArg = args[++i];
        } else if (a.startsWith('--directory=')) {
          dirArg = a.slice('--directory='.length) || '.';
        } else if (a === '-b' || a === '--bind') {
          i++;
        } else if (/^\d+$/.test(a)) {
          port = Number(a);
        }
      }
      const rootDir = ctx.resolvePath(dirArg);
      if (!ctx.vfs.existsSync(rootDir)) {
        return {
          code: 1,
          stdout: '',
          stderr: `python3: http.server: ${dirArg}: No such file or directory\n`
        };
      }
      const entry = registerPreviewServer(ctx, rootDir, port);
      if (!entry) {
        return {
          code: 1,
          stdout: '',
          stderr: 'python3: http.server: no virtual port table available\n'
        };
      }
      const banner = `Serving HTTP on 127.0.0.1 port ${entry.port} (http://127.0.0.1:${entry.port}/) ...\n`;
      return await waitForForegroundServer(entry, ctx, banner);
    }

    const resolvePyCompiler = () =>
      (ctx.shell && ctx.shell.options && ctx.shell.options.pythonCompiler) ||
      (globalThis as any).__codelabPythonCompiler ||
      (typeof window !== 'undefined' && (window as any).__codelabPythonCompiler);
    const ensurePyCompiler = async () => {
      let compiler = resolvePyCompiler();
      if (
        typeof compiler !== 'function' &&
        ctx.shell &&
        ctx.shell.options &&
        typeof ctx.shell.options.ensureLanguageExtension === 'function'
      ) {
        await ctx.shell.options.ensureLanguageExtension('py');
        compiler = resolvePyCompiler();
      }
      return compiler;
    };

    const onRequestStdin =
      (typeof ctx.onRequestStdin === 'function' ? ctx.onRequestStdin : null) ||
      (ctx.shell && ctx.shell.options && typeof ctx.shell.options.onRequestStdin === 'function'
        ? ctx.shell.options.onRequestStdin
        : undefined);

    const onFigure =
      (typeof ctx.onFigure === 'function' ? ctx.onFigure : null) ||
      (typeof ctx.shell?.options?.onPythonFigure === 'function'
        ? ctx.shell.options.onPythonFigure
        : undefined);

    const onVariables =
      (typeof ctx.onVariables === 'function' ? ctx.onVariables : null) ||
      (typeof ctx.shell?.options?.onPythonVariables === 'function'
        ? ctx.shell.options.onPythonVariables
        : undefined);

    const onPythonRunStart =
      (typeof ctx.onPythonRunStart === 'function' ? ctx.onPythonRunStart : null) ||
      (typeof ctx.shell?.options?.onPythonRunStart === 'function'
        ? ctx.shell.options.onPythonRunStart
        : undefined);

    const runPy = async (
      compiler: (req: Record<string, unknown>) =>
        | Promise<
            | {
                ok?: boolean;
                exitCode?: number;
                figures?: unknown[];
                variables?: unknown[];
                replIncomplete?: boolean;
              }
            | null
            | undefined
          >
        | {
            ok?: boolean;
            exitCode?: number;
            figures?: unknown[];
            variables?: unknown[];
            replIncomplete?: boolean;
          }
        | null
        | undefined,
      extraReq: Record<string, unknown>,
      resetPlots: boolean
    ) => {
      const figs: unknown[] = [];
      let varsEmitted = false;
      if (resetPlots && onPythonRunStart) onPythonRunStart();
      const res = await compiler({
        env: ctx.env,
        cwd: ctx.cwd,
        vfs: ctx.vfs,
        signal: ctx.signal,
        ...extraReq,
        onFigure: (fig: unknown) => {
          figs.push(fig);
          if (onFigure) onFigure(fig);
        },
        onVariables: (vars: unknown) => {
          varsEmitted = true;
          if (onVariables) onVariables(vars);
        }
      });
      if (!figs.length && Array.isArray(res?.figures)) {
        for (const fig of res.figures) {
          figs.push(fig);
          if (onFigure) onFigure(fig);
        }
      }
      if (!varsEmitted && Array.isArray(res?.variables) && onVariables) {
        onVariables(res.variables);
      }
      return { res, figs };
    };

    if (args.length === 0 || args[0] === '-i') {
      if (!ctx.stdin && !onRequestStdin) {
        return { code: 0, stdout: 'Python 3.12.8 (CPython WebAssembly via Pyodide)\n', stderr: '' };
      }
      const pyCompiler = await ensurePyCompiler();
      if (typeof pyCompiler !== 'function') {
        return {
          code: 1,
          stdout: '',
          stderr:
            'python3: Python WebAssembly toolchain is not enabled. Enable pythonExtension from "@innovatorved/code-lab/extensions/python".\n'
        };
      }
      if (ctx.stdin && !onRequestStdin) {
        let outText = '';
        let errText = '';
        const { res, figs } = await runPy(
          pyCompiler,
          {
            source: ctx.stdin,
            stdin: '',
            onStdout: (t: string) => {
              outText += t;
              if (ctx.onStdout) ctx.onStdout(t);
            },
            onStderr: (t: string) => {
              errText += t;
              if (ctx.onStderr) ctx.onStderr(t);
            }
          },
          true
        );
        return {
          code: res && res.ok ? 0 : (res && res.exitCode) || 1,
          stdout: outText,
          stderr: errText,
          ...(figs.length > 0 ? { figures: figs } : {})
        };
      }
      const banner =
        'Python 3.12.8 (CPython WebAssembly via Pyodide)\nType "exit()" or Ctrl+D to exit.\n';
      let fullOut = banner;
      let fullErr = '';
      if (ctx.onStdout) ctx.onStdout(banner);
      const buffer: string[] = [];
      try {
        while (!(ctx.signal && ctx.signal.aborted)) {
          const prompt = buffer.length > 0 ? '... ' : '>>> ';
          let line: unknown;
          try {
            line = await onRequestStdin(prompt);
          } catch (stdinErr) {
            const msg = stdinErr instanceof Error ? stdinErr.message : String(stdinErr || '');
            const name = stdinErr instanceof Error ? stdinErr.name : '';
            if (/KeyboardInterrupt/i.test(name) || /KeyboardInterrupt/i.test(msg)) {
              buffer.length = 0;
              fullErr += 'KeyboardInterrupt\n';
              if (ctx.onStderr) ctx.onStderr('KeyboardInterrupt\n');
              continue;
            }
            if (ctx.signal && ctx.signal.aborted) {
              buffer.length = 0;
              break;
            }
            throw stdinErr;
          }
          if (line === null || line === undefined) {
            buffer.length = 0;
            break;
          }
          const rawLine = String(line);
          const trimmed = rawLine.trim();
          if (buffer.length === 0) {
            if (trimmed === 'exit()' || trimmed === 'quit()') break;
            if (!trimmed) continue;
            buffer.push(rawLine);
          } else {
            buffer.push(trimmed === '' ? '' : rawLine);
          }
          const source = buffer.join('\n');
          try {
            const { res } = await runPy(
              pyCompiler,
              {
                source,
                repl: true,
                stdin: '',
                onRequestStdin,
                onStdout: (t: string) => {
                  fullOut += t;
                  if (ctx.onStdout) ctx.onStdout(t);
                },
                onStderr: (t: string) => {
                  fullErr += t;
                  if (ctx.onStderr) ctx.onStderr(t);
                }
              },
              false
            );
            if (!res || !res.replIncomplete) {
              buffer.length = 0;
            }
          } catch (execErr) {
            buffer.length = 0;
            const errMsg = execErr instanceof Error ? execErr.message : String(execErr || '');
            if (errMsg) {
              const lineOut = errMsg.endsWith('\n') ? errMsg : `${errMsg}\n`;
              fullErr += lineOut;
              if (ctx.onStderr) ctx.onStderr(lineOut);
            }
          }
        }
      } finally {
        buffer.length = 0;
        try {
          const { res } = await runPy(
            pyCompiler,
            {
              source: '',
              repl: true,
              resetRepl: true,
              stdin: '',
              signal: undefined
            },
            false
          );
          if ((!res || !Array.isArray(res.variables)) && onVariables) {
            onVariables([]);
          }
        } catch (_resetErr) {
          void _resetErr;
          if (onVariables) onVariables([]);
        }
      }
      return { code: 0, stdout: fullOut, stderr: fullErr, alreadyStreamed: true };
    }

    let codeToRun = undefined;
    let entryFile = undefined;

    if (args[0] === '-c' && args.length > 1) {
      codeToRun = args[1];
    } else if (!args[0].startsWith('-')) {
      entryFile = ctx.resolvePath(args[0]);
    }

    const pyCompiler = await ensurePyCompiler();
    if (typeof pyCompiler !== 'function') {
      return {
        code: 1,
        stdout: '',
        stderr:
          'python3: Python WebAssembly toolchain is not enabled. Enable pythonExtension from "@innovatorved/code-lab/extensions/python".\n'
      };
    }

    let outText = '';
    let errText = '';
    const { res, figs } = await runPy(
      pyCompiler,
      {
        entry: entryFile,
        source: codeToRun,
        stdin: ctx.stdin || '',
        onRequestStdin,
        onStdout: (t: string) => {
          outText += t;
          if (ctx.onStdout) ctx.onStdout(t);
        },
        onStderr: (t: string) => {
          errText += t;
          if (ctx.onStderr) ctx.onStderr(t);
        }
      },
      true
    );

    return {
      code: res && res.ok ? 0 : (res && res.exitCode) || 1,
      stdout: outText,
      stderr: errText,
      ...(figs.length > 0 ? { figures: figs } : {})
    };
  },

  async python(args, ctx) {
    return COREUTILS['python3'](args, ctx);
  },

  async pytest(args, ctx) {
    if (args.length > 0 && (args[0] === '--version' || args[0] === '-V')) {
      return { code: 0, stdout: 'pytest 8.3.4 (Python 3.12 WebAssembly)\n', stderr: '' };
    }
    const testFiles = args.filter((a) => !a.startsWith('-'));
    let target = testFiles[0];
    if (!target && ctx.vfs) {
      try {
        const searchDir =
          (typeof ctx.cwd === 'string' && ctx.cwd.trim() ? ctx.cwd : '/workspace').replace(
            /\/+$/,
            ''
          ) || '/workspace';
        const testFileRe = /(?:^|\/)(?:test_.*|.*_test|test)\.py$/i;
        if (typeof ctx.vfs.toSnapshot === 'function') {
          const cwdFiles = Object.keys(ctx.vfs.toSnapshot(searchDir));
          target = cwdFiles.find((f) => testFileRe.test(f));
          if (!target && searchDir !== '/workspace') {
            const wsFiles = Object.keys(ctx.vfs.toSnapshot('/workspace'));
            const foundInWs = wsFiles.find((f) => testFileRe.test(f));
            if (foundInWs) {
              target = foundInWs.startsWith('/') ? foundInWs : `/workspace/${foundInWs}`;
            }
          }
        } else if (typeof ctx.vfs.getSnapshot === 'function') {
          const entries = ctx.vfs.getSnapshot();
          const filePaths = Array.isArray(entries)
            ? entries
                .filter((e: any) => e && !e.isDirectory && !e.deleted && typeof e.path === 'string')
                .map((e: any) => e.path)
            : [];
          const prefix = `${searchDir}/`;
          target =
            filePaths.find(
              (p: string) => p.startsWith(prefix) && testFileRe.test(p.slice(prefix.length))
            ) || filePaths.find((p: string) => p.startsWith('/workspace/') && testFileRe.test(p));
        } else {
          const allFiles = Object.keys(ctx.vfs.files || {});
          target = allFiles.find((f) => testFileRe.test(f));
        }
      } catch (err) {
        void err;
      }
    }
    target = target || 'test.py';
    return COREUTILS['python3']([target], ctx);
  },

  async pip(args, ctx) {
    const PIP_HELP = [
      'Usage:',
      '  pip <command> [options]',
      '',
      'Commands:',
      '  install      Install packages (PyPI pure-Python wheels & Pyodide packages)',
      '  uninstall    Uninstall packages',
      '  list         List installed packages',
      '  freeze       Output installed packages in requirements format',
      '  show         Show information about installed packages',
      '',
      'General Options:',
      '  -h, --help      Show help',
      '  -V, --version   Show version and exit',
      ''
    ].join('\n');

    if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
      return { code: 0, stdout: PIP_HELP, stderr: '' };
    }

    if (args[0] === '--version' || args[0] === '-V') {
      return { code: 0, stdout: 'pip 24.0 from /usr/lib/python/pip (python 3.12)\n', stderr: '' };
    }

    const sub = args[0];
    const rest = args.slice(1);

    const resolveReqPath = (reqPath: string, baseDir?: string): string => {
      if (PosixPath.isAbsolute(reqPath)) return PosixPath.normalize(reqPath);
      if (!baseDir && typeof ctx.resolvePath === 'function') {
        return ctx.resolvePath(reqPath);
      }
      const cwd = baseDir || ctx.cwd || '/workspace';
      return PosixPath.normalize(PosixPath.join(cwd, reqPath));
    };

    const readVfsFile = (resolvedPath: string, rawPath: string): string | null => {
      if (!ctx.vfs) return null;
      if (typeof ctx.vfs.existsSync === 'function' && typeof ctx.vfs.readFileSync === 'function') {
        if (ctx.vfs.existsSync(resolvedPath)) {
          return String(ctx.vfs.readFileSync(resolvedPath, 'utf8'));
        }
        return null;
      }
      const files = ctx.vfs.files;
      if (files instanceof Map) {
        const candidate =
          files.get(resolvedPath) ??
          files.get(resolvedPath.replace(/^\/+/, '')) ??
          files.get(rawPath);
        if (candidate !== undefined) return String(candidate);
      } else if (files && typeof files === 'object') {
        const noLead = resolvedPath.replace(/^\/+/, '');
        if (Object.hasOwn(files, resolvedPath)) {
          return String(files[resolvedPath]);
        }
        if (Object.hasOwn(files, noLead)) {
          return String(files[noLead]);
        }
        if (Object.hasOwn(files, rawPath)) {
          return String(files[rawPath]);
        }
      }
      return null;
    };

    const loadRequirementsFile = (
      reqPath: string,
      baseDir?: string,
      visited: Set<string> = new Set()
    ): { ok: boolean; specs: string[]; error?: string } => {
      const resolved = resolveReqPath(reqPath, baseDir);
      if (visited.has(resolved)) return { ok: true, specs: [] };
      visited.add(resolved);
      const content = readVfsFile(resolved, reqPath);
      if (content === null) {
        return {
          ok: false,
          specs: [],
          error: `ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${reqPath}'\n`
        };
      }
      const specs: string[] = [];
      const fileDir = PosixPath.dirname(resolved);
      for (const rawLine of content.split(/\r?\n/)) {
        const withoutComment = rawLine.replace(/(?:^|\s)#.*$/, '').trim();
        if (!withoutComment) continue;
        const nestedMatch = /^(?:-r|--requirement)(?:=|\s+)(.+)$/.exec(withoutComment);
        if (nestedMatch) {
          const nested = loadRequirementsFile(nestedMatch[1].trim(), fileDir, visited);
          if (!nested.ok) return nested;
          specs.push(...nested.specs);
          continue;
        }
        specs.push(withoutComment);
      }
      return { ok: true, specs };
    };

    const getToolchain = () =>
      (ctx.shell && ctx.shell.options && ctx.shell.options.pythonToolchain) ||
      (globalThis as any).__codelabPythonToolchain ||
      (typeof window !== 'undefined' && (window as any).__codelabPythonToolchain);

    const ensureToolchain = async () => {
      let tc = getToolchain();
      if (
        !tc &&
        ctx.shell &&
        ctx.shell.options &&
        typeof ctx.shell.options.ensureLanguageExtension === 'function'
      ) {
        await ctx.shell.options.ensureLanguageExtension('py');
        tc = getToolchain();
      }
      return tc;
    };

    const noToolchainResult = () => ({
      code: 1,
      stdout: '',
      stderr:
        'pip: Python WebAssembly toolchain is not enabled. Enable pythonExtension from "@innovatorved/code-lab/extensions/python".\n'
    });

    if (sub === 'install') {
      let upgrade = false;
      let noDeps = false;
      let quiet = false;
      const specs: string[] = [];

      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (arg === '-h' || arg === '--help') {
          return {
            code: 0,
            stdout:
              'Usage: pip install [options] <requirement specifier> ...\n\nOptions:\n  -r, --requirement <file>  Install from the given requirements file\n  -U, --upgrade             Upgrade all specified packages\n  --no-deps                 Do not install package dependencies\n  -q, --quiet               Give less output\n',
            stderr: ''
          };
        }
        if (arg === '-U' || arg === '--upgrade') {
          upgrade = true;
          continue;
        }
        if (arg === '--no-deps') {
          noDeps = true;
          continue;
        }
        if (arg === '-q' || arg === '--quiet') {
          quiet = true;
          continue;
        }
        if (arg === '-r' || arg === '--requirement') {
          const reqFile = rest[++i];
          if (!reqFile) {
            return {
              code: 1,
              stdout: '',
              stderr: `ERROR: ${arg} option requires an argument\n`
            };
          }
          const loaded = loadRequirementsFile(reqFile);
          if (!loaded.ok) {
            return { code: 1, stdout: '', stderr: loaded.error };
          }
          specs.push(...loaded.specs);
          continue;
        }
        if (arg.startsWith('--requirement=')) {
          const reqFile = arg.slice('--requirement='.length);
          if (!reqFile) {
            return {
              code: 1,
              stdout: '',
              stderr: 'ERROR: --requirement option requires an argument\n'
            };
          }
          const loaded = loadRequirementsFile(reqFile);
          if (!loaded.ok) {
            return { code: 1, stdout: '', stderr: loaded.error };
          }
          specs.push(...loaded.specs);
          continue;
        }
        if (arg.startsWith('-r') && arg.length > 2) {
          const reqFile = arg.slice(2);
          const loaded = loadRequirementsFile(reqFile);
          if (!loaded.ok) {
            return { code: 1, stdout: '', stderr: loaded.error };
          }
          specs.push(...loaded.specs);
          continue;
        }
        if (arg.startsWith('-')) {
          return { code: 1, stdout: '', stderr: `ERROR: no such option: ${arg}\n` };
        }
        specs.push(arg);
      }

      if (specs.length === 0) {
        return {
          code: 1,
          stdout: '',
          stderr: 'ERROR: You must give at least one requirement to install (see "pip --help")\n'
        };
      }

      const toolchain = await ensureToolchain();
      if (!toolchain || typeof toolchain.installPackages !== 'function') {
        return noToolchainResult();
      }

      const res = await toolchain.installPackages(specs, { upgrade, noDeps });
      if (res.ok) {
        return {
          code: 0,
          stdout: quiet ? '' : `Successfully installed ${res.installed.join(' ') || 'packages'}\n`,
          stderr: ''
        };
      }
      return {
        code: 1,
        stdout: '',
        stderr: `ERROR: ${res.error || `Could not find a version that satisfies the requirement ${specs.join(', ')}`}\n`
      };
    }

    if (sub === 'list') {
      let format = 'columns';
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (arg === '-h' || arg === '--help') {
          return {
            code: 0,
            stdout:
              'Usage: pip list [options]\n\nOptions:\n  --format <columns|freeze>  Select the output format\n',
            stderr: ''
          };
        }
        if (arg === '--format' && rest[i + 1]) {
          format = rest[++i];
          continue;
        }
        if (arg.startsWith('--format=')) {
          format = arg.slice('--format='.length);
          continue;
        }
        if (arg.startsWith('-')) {
          return { code: 1, stdout: '', stderr: `ERROR: no such option: ${arg}\n` };
        }
      }

      const toolchain = await ensureToolchain();
      if (!toolchain || typeof toolchain.listPackages !== 'function') {
        return noToolchainResult();
      }

      const res = await toolchain.listPackages();
      if (!res.ok) {
        return {
          code: 1,
          stdout: '',
          stderr: `ERROR: ${res.error || 'Failed to list packages'}\n`
        };
      }
      if (res.packages.length === 0) {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (format === 'freeze') {
        return {
          code: 0,
          stdout: res.packages.map((p: any) => `${p.name}==${p.version}`).join('\n') + '\n',
          stderr: ''
        };
      }
      const nameWidth = Math.max(
        'Package'.length,
        ...res.packages.map((p: any) => String(p.name || '').length)
      );
      const verWidth = Math.max(
        'Version'.length,
        ...res.packages.map((p: any) => String(p.version || '').length)
      );
      const lines = [
        `${'Package'.padEnd(nameWidth)} ${'Version'.padEnd(verWidth)}`,
        `${'-'.repeat(nameWidth)} ${'-'.repeat(verWidth)}`,
        ...res.packages.map(
          (p: any) => `${String(p.name || '').padEnd(nameWidth)} ${String(p.version || '')}`
        )
      ];
      return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
    }

    if (sub === 'freeze') {
      for (const arg of rest) {
        if (arg === '-h' || arg === '--help') {
          return {
            code: 0,
            stdout: 'Usage: pip freeze\n\nOutput installed packages in requirements format.\n',
            stderr: ''
          };
        }
        if (arg.startsWith('-')) {
          return { code: 1, stdout: '', stderr: `ERROR: no such option: ${arg}\n` };
        }
      }

      const toolchain = await ensureToolchain();
      if (!toolchain || typeof toolchain.freezePackages !== 'function') {
        return noToolchainResult();
      }

      const res = await toolchain.freezePackages();
      if (!res.ok) {
        return {
          code: 1,
          stdout: '',
          stderr: `ERROR: ${res.error || 'Failed to freeze packages'}\n`
        };
      }
      return {
        code: 0,
        stdout: res.lines.length > 0 ? res.lines.join('\n') + '\n' : '',
        stderr: ''
      };
    }

    if (sub === 'show') {
      const names: string[] = [];
      for (const arg of rest) {
        if (arg === '-h' || arg === '--help') {
          return {
            code: 0,
            stdout: 'Usage: pip show <package> ...\n\nShow information about installed packages.\n',
            stderr: ''
          };
        }
        if (arg.startsWith('-')) {
          return { code: 1, stdout: '', stderr: `ERROR: no such option: ${arg}\n` };
        }
        names.push(arg);
      }

      if (names.length === 0) {
        return {
          code: 1,
          stdout: '',
          stderr: 'ERROR: Please provide a package name or names.\n'
        };
      }

      const toolchain = await ensureToolchain();
      if (!toolchain || typeof toolchain.showPackage !== 'function') {
        return noToolchainResult();
      }

      const blocks: string[] = [];
      const missing: string[] = [];
      for (const pkg of names) {
        const res = await toolchain.showPackage(pkg);
        if (res.ok && res.info) {
          const info = res.info;
          blocks.push(
            [
              `Name: ${info.name}`,
              `Version: ${info.version}`,
              `Summary: ${info.summary || ''}`,
              `Home-page: ${info.homePage || ''}`,
              `Author: ${info.author || ''}`,
              `License: ${info.license || ''}`,
              `Location: ${info.location || '/lib/python3.12/site-packages'}`,
              `Requires: ${Array.isArray(info.requires) ? info.requires.join(', ') : ''}`
            ].join('\n') + '\n'
          );
        } else {
          missing.push(pkg);
        }
      }

      if (missing.length > 0) {
        return {
          code: 1,
          stdout: blocks.join('---\n'),
          stderr: `WARNING: Package(s) not found: ${missing.join(', ')}\n`
        };
      }

      return { code: 0, stdout: blocks.join('---\n'), stderr: '' };
    }

    if (sub === 'uninstall') {
      let quiet = false;
      const names: string[] = [];
      for (let i = 0; i < rest.length; i++) {
        const arg = rest[i];
        if (arg === '-h' || arg === '--help') {
          return {
            code: 0,
            stdout:
              'Usage: pip uninstall [options] <package> ...\n\nOptions:\n  -y, --yes                 Do not ask for confirmation of uninstall deletions\n  -r, --requirement <file>  Uninstall all the packages listed in the given requirements file\n  -q, --quiet               Give less output\n',
            stderr: ''
          };
        }
        if (arg === '-y' || arg === '--yes') {
          continue;
        }
        if (arg === '-q' || arg === '--quiet') {
          quiet = true;
          continue;
        }
        if (arg === '-r' || arg === '--requirement') {
          const reqFile = rest[++i];
          if (!reqFile) {
            return {
              code: 1,
              stdout: '',
              stderr: `ERROR: ${arg} option requires an argument\n`
            };
          }
          const loaded = loadRequirementsFile(reqFile);
          if (!loaded.ok) {
            return { code: 1, stdout: '', stderr: loaded.error };
          }
          names.push(...loaded.specs);
          continue;
        }
        if (arg.startsWith('--requirement=')) {
          const reqFile = arg.slice('--requirement='.length);
          const loaded = loadRequirementsFile(reqFile);
          if (!loaded.ok) {
            return { code: 1, stdout: '', stderr: loaded.error };
          }
          names.push(...loaded.specs);
          continue;
        }
        if (arg.startsWith('-')) {
          return { code: 1, stdout: '', stderr: `ERROR: no such option: ${arg}\n` };
        }
        names.push(arg);
      }

      if (names.length === 0) {
        return {
          code: 1,
          stdout: '',
          stderr: 'ERROR: You must give at least one requirement to uninstall (see "pip --help")\n'
        };
      }

      const toolchain = await ensureToolchain();
      if (!toolchain || typeof toolchain.uninstallPackages !== 'function') {
        return noToolchainResult();
      }

      const res = await toolchain.uninstallPackages(names);
      if (res.ok) {
        return {
          code: 0,
          stdout: quiet ? '' : `Successfully uninstalled ${res.uninstalled.join(' ')}\n`,
          stderr: ''
        };
      }
      return {
        code: 1,
        stdout: '',
        stderr: `ERROR: ${res.error || `Cannot uninstall ${names.join(', ')}`}\n`
      };
    }

    return {
      code: 1,
      stdout: '',
      stderr: `ERROR: unknown command "${sub}"\nUse "pip --help" for a list of available commands.\n`
    };
  },

  async pip3(args, ctx) {
    return COREUTILS['pip'](args, ctx);
  },

  async bun(args, ctx) {
    if (args.length === 0) {
      return { code: 0, stdout: 'Bun v1.1.20\n', stderr: '' };
    }

    const sub = args[0];

    if (sub === '--version' || sub === '-v' || sub === '--revision') {
      return { code: 0, stdout: '1.1.20\n', stderr: '' };
    }

    if (sub === '--help' || sub === '-h') {
      return {
        code: 0,
        stdout:
          'Bun v1.1.20\nUsage: bun <command> [flags]\n\nCommands:\n  run <file|script>    Run a file or package script\n  install, i, add      Install dependencies\n  remove, rm           Remove dependencies\n  test                 Run tests\n  init                 Scaffold a new project\n  -e <code>            Evaluate JavaScript\n',
        stderr: ''
      };
    }

    if (sub === 'pm') {
      if (args[1] === 'ls') {
        return { code: 0, stdout: listDependencies(ctx), stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (sub === '-e') {
      const code = args[1] || '';
      return await runJsInShellContext(
        executeJsInShellRuntime,
        {
          mode: 'repl',
          replCode: code,
          printReplResult: false
        },
        ctx
      );
    }

    if (sub === 'test') {
      return await runJsTestSuite(executeJsInShellRuntime, ctx, {
        targetArg: args[1],
        matchFile: BUN_TEST_FILE_FILTER
      });
    }

    if (sub === 'run') {
      const target = args[1];
      if (!target) {
        return { code: 0, stdout: listDependencies(ctx), stderr: '' };
      }
      const resolved = ctx.resolvePath(target);
      if (ctx.vfs.existsSync(resolved)) {
        const scriptArgs = args.slice(2);
        return await runJsInShellContext(
          executeJsInShellRuntime,
          {
            mode: 'run',
            entry: resolved,
            argv: ['bun', resolved, ...scriptArgs]
          },
          ctx
        );
      }
    }

    return await dispatchPackageManagerCommand(
      args,
      ctx,
      {
        ...BUN_PACKAGE_MANAGER_CONFIG,
        beforeScriptFallback: async (targetSub, cmdArgs, cmdCtx) => {
          const resolved = cmdCtx.resolvePath(targetSub);
          if (!cmdCtx.vfs.existsSync(resolved)) return null;
          return await runJsInShellContext(
            executeJsInShellRuntime,
            {
              mode: 'run',
              entry: resolved,
              argv: ['bun', resolved, ...cmdArgs.slice(1)]
            },
            cmdCtx
          );
        }
      },
      {
        readPackageJson,
        runInstallTranscript,
        uninstallPackage,
        listDependencies,
        runPackageScript
      }
    );
  },

  async npm(args, ctx) {
    if (args.length === 0) {
      return { code: 0, stdout: 'npm v10.2.0\n', stderr: '' };
    }
    const sub = args[0];
    if (sub === '--version' || sub === '-v' || sub === 'version') {
      return { code: 0, stdout: '10.2.0\n', stderr: '' };
    }
    if (sub === '--help' || sub === '-h' || sub === 'help') {
      return {
        code: 0,
        stdout:
          'npm v10.2.0\nUsage: npm <command>\n\nCommands: init, install, uninstall, list, run, start, test\n',
        stderr: ''
      };
    }

    return await dispatchPackageManagerCommand(args, ctx, NPM_PACKAGE_MANAGER_CONFIG, {
      readPackageJson,
      runInstallTranscript,
      uninstallPackage,
      listDependencies,
      runPackageScript
    });
  },

  async npx(args, ctx) {
    const filtered = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-y' || args[i] === '--yes' || args[i] === '--no-install') continue;
      filtered.push(args[i]);
    }
    if (filtered.length === 0) {
      return { code: 1, stdout: '', stderr: 'npx: missing command\n' };
    }
    const cmd = filtered[0];
    const cmdArgs = filtered.slice(1);
    const localBin = PosixPath.join(ctx.cwd || '/workspace', 'node_modules/.bin', cmd);
    const rootBin = PosixPath.join('/workspace/node_modules/.bin', cmd);
    const binPath = ctx.vfs.existsSync(localBin)
      ? localBin
      : ctx.vfs.existsSync(rootBin)
        ? rootBin
        : null;
    if (binPath) {
      const shimSrc = String(ctx.vfs.readFileSync(binPath, 'utf8') || '');
      const execMatch = shimSrc.match(/exec\s+node\s+"([^"]+)"/);
      if (execMatch && execMatch[1]) {
        return await ctx.shell.commands.node([execMatch[1], ...cmdArgs], ctx);
      }
      return await ctx.shell.commands.node([binPath, ...cmdArgs], ctx);
    }
    const cmdStr = [cmd, ...cmdArgs].map(quoteShellArg).join(' ');
    return await ctx.shell.execute(cmdStr, {
      cwd: ctx.cwd,
      env: ctx.env,
      stdin: ctx.stdin,
      signal: ctx.signal,
      onStdout: ctx.onStdout,
      onStderr: ctx.onStderr,
      onRequestStdin: ctx.onRequestStdin
    });
  },

  async bunx(args, ctx) {
    return await this.npx(args, ctx);
  },

  async pnpm(args, ctx) {
    if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
      return {
        code: 0,
        stdout:
          'pnpm v9.0.0\nUsage: pnpm <command>\n\nCommands:\n  install, i      Install all dependencies\n  add <pkg>       Add a dependency (-D for dev)\n  remove, rm      Remove a dependency\n  list, ls        List dependencies\n  run <script>    Run a package script\n  exec <cmd>      Run a command from node_modules/.bin\n  dlx <pkg>       Fetch and run a package\n  --version, -v   Print the version\n',
        stderr: ''
      };
    }
    const sub = args[0];
    if (sub === '--version' || sub === '-v') {
      return { code: 0, stdout: '9.0.0\n', stderr: '' };
    }
    if (sub === 'exec') {
      const cmd = args[1];
      if (!cmd) return { code: 1, stdout: '', stderr: 'pnpm: exec requires a command\n' };
      return await this.npx([cmd, ...args.slice(2)], ctx);
    }

    if (sub === 'dlx') {
      return await this.npx(args.slice(1), ctx);
    }

    return await dispatchPackageManagerCommand(args, ctx, PNPM_PACKAGE_MANAGER_CONFIG, {
      readPackageJson,
      runInstallTranscript,
      uninstallPackage,
      listDependencies,
      runPackageScript
    });
  },

  async serve(args, ctx) {
    if (args[0] === '--help' || args[0] === '-h') {
      return {
        code: 0,
        stdout:
          'Usage: serve [dir] [--port <n>]\n\n  Starts the built-in CodeLab preview server on the virtual port table.\n  HTML/CSS/JS are served statically, .ts/.tsx/.jsx are transpiled to\n  browser-native ESM on the fly, and bare imports resolve to jsDelivr ESM.\n\n  Open the Web Preview drawer (or http://127.0.0.1:<port>/) to view it.\n',
        stderr: ''
      };
    }
    const rootArg = (() => {
      const positionals = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--port' || a === '-p') {
          i++;
          continue;
        }
        if (a.startsWith('-')) continue;
        positionals.push(a);
      }
      return positionals[0];
    })();
    let port = 3000;
    for (let i = 0; i < args.length; i++) {
      if ((args[i] === '--port' || args[i] === '-p') && args[i + 1]) {
        port = Number(args[i + 1]) || port;
        i++;
      } else if (args[i].startsWith('--port=')) port = Number(args[i].split('=')[1]) || port;
    }
    const rootDir = ctx.resolvePath(rootArg || '.');
    if (!ctx.vfs.existsSync(rootDir)) {
      return { code: 1, stdout: '', stderr: `serve: ${rootArg}: No such file or directory\n` };
    }
    const entry = registerPreviewServer(ctx, rootDir, port);
    if (!entry) {
      return { code: 1, stdout: '', stderr: 'serve: no virtual port table available\n' };
    }
    const banner = `\n  ⚡ CodeLab preview server\n\n  ➜  Local:   http://127.0.0.1:${entry.port}/\n  ➜  Root:    ${rootDir}\n  ➜  Preview: open the Web Preview drawer for port ${entry.port}\n\n`;
    return await waitForForegroundServer(entry, ctx, banner);
  },

  // -----------------------------------------------------------------------
  // Port Table & HTTP Inspection: ports, curl
  // -----------------------------------------------------------------------
  async ports(_args, ctx) {
    const portTable = ctx.shell && ctx.shell.portTable;
    if (!portTable || typeof portTable.listServers !== 'function') {
      return { code: 0, stdout: 'PORT     PID     NAME\n', stderr: '' };
    }
    let servers = portTable.listServers();
    if (servers.length === 0 && ctx.shell && ctx.shell.jobs instanceof Map) {
      const now = Date.now();
      let hasFreshBgJob = false;
      for (const job of ctx.shell.jobs.values()) {
        if (job && job.status === 'Running' && now - (job.startTime || 0) < 500) {
          hasFreshBgJob = true;
          break;
        }
      }
      if (hasFreshBgJob && typeof portTable.on === 'function') {
        await new Promise((resolve) => {
          let done = false;
          let unsub = null;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(waitTimer);
            if (typeof unsub === 'function') unsub();
            resolve(undefined);
          };
          const waitTimer = setTimeout(finish, 250);
          unsub = portTable.on('listen', finish);
        });
        servers = portTable.listServers();
      }
    }
    let out = 'PORT     PID     NAME\n';
    for (const s of servers) {
      const portStr = String(s.port || '').padEnd(8, ' ');
      const pidStr = String(s.pid !== undefined ? s.pid : '-').padEnd(8, ' ');
      const nameStr = s.name || s.type || 'server';
      out += `${portStr} ${pidStr} ${nameStr}\n`;
    }
    return { code: 0, stdout: out, stderr: '' };
  },

  async curl(args, ctx) {
    let method = null;
    const headers = {};
    let data = null;
    let includeHeaders = false;
    let url = null;

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '-X' || arg === '--request') {
        method = args[++i];
      } else if (arg === '-H' || arg === '--header') {
        const h = args[++i] || '';
        const colon = h.indexOf(':');
        if (colon !== -1) {
          headers[h.slice(0, colon).trim().toLowerCase()] = h.slice(colon + 1).trim();
        }
      } else if (arg === '-d' || arg === '--data' || arg === '--data-raw') {
        data = args[++i];
        if (!method) method = 'POST';
      } else if (arg === '-i' || arg === '--include' || arg === '-v' || arg === '--verbose') {
        includeHeaders = true;
      } else if (arg === '-s' || arg === '--silent') {
        // silent
      } else if (!arg.startsWith('-')) {
        url = arg;
      }
    }

    if (!url) {
      return { code: 1, stdout: '', stderr: 'curl: no URL specified!\n' };
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'http://' + url;
    }
    if (!method) method = 'GET';

    const portTable = (ctx.shell && ctx.shell.portTable) || null;
    const fetchImpl =
      ctx.shell &&
      ctx.shell.options &&
      typeof (ctx.shell.options.fetch || ctx.shell.options.fetchImpl) === 'function'
        ? ctx.shell.options.fetch || ctx.shell.options.fetchImpl
        : fetch;
    let isLoopback = false;
    try {
      const parsedUrl = new URL(url);
      const host = parsedUrl.hostname.toLowerCase();
      isLoopback =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '[::1]';
    } catch (err) {
      _shellLogger.debug('curl URL parse fallback', url, err);
    }
    let resp = null;
    let lastErr = null;
    const maxAttempts = portTable && isLoopback ? 25 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        if (portTable && isLoopback) {
          resp = await portTable.dispatchRequest(url, {
            method,
            headers,
            body: data
          });
          lastErr = null;
          break;
        } else {
          resp = await fetchImpl(url, {
            method,
            headers,
            body: data
          });
          lastErr = null;
          break;
        }
      } catch (err) {
        lastErr = err;
        if (err && err.chaosEffect) break;
        if (attempt + 1 < maxAttempts) {
          await new Promise((r) => setTimeout(r, 15));
        }
      }
    }

    if (!resp) {
      return {
        code: 7,
        stdout: '',
        stderr: `curl: (7) Failed to connect to host: ${lastErr ? lastErr.message : 'Connection refused'}\n`
      };
    }

    const bodyText = typeof resp.text === 'function' ? await resp.text() : String(resp.body || '');
    let output = '';

    if (includeHeaders) {
      output += `HTTP/1.1 ${resp.status || 200} ${resp.statusText || 'OK'}\r\n`;
      if (resp.headers) {
        if (typeof resp.headers.forEach === 'function') {
          resp.headers.forEach((val, key) => {
            output += `${key}: ${val}\r\n`;
          });
        } else if (typeof resp.headers.entries === 'function') {
          for (const [k, v] of resp.headers.entries()) {
            output += `${k}: ${v}\r\n`;
          }
        } else {
          for (const [k, v] of Object.entries(resp.headers)) {
            output += `${k}: ${v}\r\n`;
          }
        }
      }
      output += '\r\n';
    }

    output += bodyText;
    return { code: 0, stdout: output, stderr: '' };
  },

  async hey(args, ctx) {
    let totalRequests = 50;
    let concurrency = 10;
    let method = 'GET';
    const headers = {};
    let body = null;
    let jsonOut = false;
    let url = '';

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if ((a === '-n' || a === '--requests') && i + 1 < args.length) {
        totalRequests = Math.max(1, Math.min(2000, parseInt(args[++i], 10) || 50));
      } else if ((a === '-c' || a === '--concurrency') && i + 1 < args.length) {
        concurrency = Math.max(1, Math.min(200, parseInt(args[++i], 10) || 10));
      } else if ((a === '-m' || a === '-X' || a === '--method') && i + 1 < args.length) {
        method = String(args[++i]).toUpperCase();
      } else if ((a === '-H' || a === '--header') && i + 1 < args.length) {
        const h = args[++i];
        const idx = h.indexOf(':');
        if (idx !== -1) headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
      } else if ((a === '-d' || a === '--body' || a === '--data') && i + 1 < args.length) {
        body = args[++i];
        if (method === 'GET') method = 'POST';
      } else if (a === '--json') {
        jsonOut = true;
      } else if (!a.startsWith('-')) {
        url = a;
      }
    }

    if (!url) {
      return {
        code: 1,
        stdout: '',
        stderr:
          'Usage: hey [-n requests] [-c concurrency] [-m METHOD] [-H "Header: val"] [-d body] [--json] <url>\n'
      };
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'http://' + url;
    }
    concurrency = Math.min(concurrency, totalRequests);

    const portTable = (ctx.shell && ctx.shell.portTable) || null;
    const fetchImpl =
      ctx.shell &&
      ctx.shell.options &&
      typeof (ctx.shell.options.fetch || ctx.shell.options.fetchImpl) === 'function'
        ? ctx.shell.options.fetch || ctx.shell.options.fetchImpl
        : fetch;
    let isLoopback = false;
    try {
      const parsedUrl = new URL(url);
      const host = parsedUrl.hostname.toLowerCase();
      isLoopback =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '[::1]';
    } catch (err) {
      _shellLogger.debug('hey URL parse fallback', url, err);
    }
    const latencies = [];
    const statusCounts = {};
    const errorCounts = {};
    let totalBytes = 0;
    let issued = 0;

    const tStart = performance.now();

    const worker = async () => {
      while (true) {
        const idx = issued++;
        if (idx >= totalRequests) break;
        const reqStart = performance.now();
        try {
          let resp;
          if (portTable && isLoopback) {
            resp = await portTable.dispatchRequest(url, { method, headers: { ...headers }, body });
          } else {
            resp = await fetchImpl(url, { method, headers: { ...headers }, body });
          }
          const reqEnd = performance.now();
          const dur = Math.max(0.05, reqEnd - reqStart);
          latencies.push(dur);
          const code = (resp && resp.status) || 200;
          statusCounts[code] = (statusCounts[code] || 0) + 1;
          const txt =
            resp && typeof resp.text === 'function'
              ? await resp.text()
              : String((resp && resp.body) || '');
          totalBytes += txt.length;
        } catch (err) {
          const reqEnd = performance.now();
          latencies.push(Math.max(0.05, reqEnd - reqStart));
          const key = (err && (err.chaosEffect || err.code)) || 'ERROR';
          errorCounts[key] = (errorCounts[key] || 0) + 1;
        }
      }
    };

    const workers = [];
    for (let w = 0; w < concurrency; w++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    const tEnd = performance.now();
    const totalSec = Math.max(0.001, (tEnd - tStart) / 1000);
    latencies.sort((a, b) => a - b);

    const pct = (p) => {
      if (latencies.length === 0) return 0;
      const idx = Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length));
      return Number(latencies[idx].toFixed(2));
    };

    const minLat = latencies.length ? Number(latencies[0].toFixed(2)) : 0;
    const maxLat = latencies.length ? Number(latencies[latencies.length - 1].toFixed(2)) : 0;
    const avgLat = latencies.length
      ? Number((latencies.reduce((acc, v) => acc + v, 0) / latencies.length).toFixed(2))
      : 0;
    const rps = Number((totalRequests / totalSec).toFixed(2));
    const p50 = pct(50);
    const p90 = pct(90);
    const p95 = pct(95);
    const p99 = pct(99);

    if (jsonOut) {
      return {
        code: 0,
        stdout:
          JSON.stringify(
            {
              url,
              method,
              requests: totalRequests,
              concurrency,
              durationSec: Number(totalSec.toFixed(4)),
              rps,
              totalBytes,
              latencyMs: { min: minLat, avg: avgLat, p50, p90, p95, p99, max: maxLat },
              statusCodes: statusCounts,
              errors: errorCounts
            },
            null,
            2
          ) + '\n',
        stderr: ''
      };
    }

    // Build 5-bucket ASCII histogram
    let histLines = '';
    if (latencies.length > 0) {
      const buckets = 5;
      const span = Math.max(0.5, maxLat - minLat);
      const step = span / buckets;
      const counts = new Array(buckets).fill(0);
      for (const l of latencies) {
        const b = Math.min(buckets - 1, Math.floor((l - minLat) / step));
        counts[b]++;
      }
      const maxCount = Math.max(1, ...counts);
      for (let b = 0; b < buckets; b++) {
        const edge = (minLat + step * (b + 1)).toFixed(2).padStart(7);
        const countStr = `[${counts[b]}]`.padStart(6);
        const barLen = Math.round((counts[b] / maxCount) * 28);
        histLines += `  ${edge} ms ${countStr} |${'■'.repeat(barLen)}\n`;
      }
    }

    let statusLines = '';
    for (const [code, count] of Object.entries(statusCounts)) {
      statusLines += `  [${code}]\t${count} responses\n`;
    }
    for (const [errKey, count] of Object.entries(errorCounts)) {
      statusLines += `  [${errKey}]\t${count} failed\n`;
    }

    const out =
      `\nSummary:\n` +
      `  Total:\t${totalSec.toFixed(4)} secs\n` +
      `  Slowest:\t${maxLat.toFixed(2)} ms\n` +
      `  Fastest:\t${minLat.toFixed(2)} ms\n` +
      `  Average:\t${avgLat.toFixed(2)} ms\n` +
      `  Requests/sec:\t${rps.toFixed(2)}\n` +
      `  Total data:\t${totalBytes} bytes\n` +
      `\nResponse time histogram:\n` +
      histLines +
      `\nLatency distribution:\n` +
      `  50% in ${p50.toFixed(2)} ms (p50)\n` +
      `  90% in ${p90.toFixed(2)} ms (p90)\n` +
      `  95% in ${p95.toFixed(2)} ms (p95)\n` +
      `  99% in ${p99.toFixed(2)} ms (p99)\n` +
      `\nStatus code distribution:\n` +
      statusLines;

    return { code: 0, stdout: out, stderr: '' };
  },

  async ab(args, ctx) {
    return COREUTILS.hey(args, ctx);
  },

  async wrk(args, ctx) {
    return COREUTILS.hey(args, ctx);
  },

  async chaos(args, ctx) {
    const portTable = (ctx.shell && ctx.shell.portTable) || null;
    if (!portTable || typeof portTable.setChaosRule !== 'function') {
      return {
        code: 1,
        stdout: '',
        stderr: 'chaos: virtual port table does not support chaos injection\n'
      };
    }

    const sub = (args[0] || 'status').toLowerCase();

    if (sub === 'status' || sub === 'list' || sub === 'ls') {
      const rules = portTable.listChaosRules ? portTable.listChaosRules() : [];
      if (rules.length === 0) {
        return {
          code: 0,
          stdout: 'No active chaos rules. All virtual ports are healthy.\n',
          stderr: ''
        };
      }
      const lines = ['PORT\tSTATE\tLATENCY\tJITTER\tDROP%\tERR%\tSTATUS\tPARTITION_FROM'];
      for (const r of rules) {
        lines.push(
          `:${r.port}\t${r.crashed ? 'CRASHED' : 'ACTIVE'}\t${r.latencyMs || 0}ms\t${r.jitterMs || 0}ms\t` +
            `${Math.round((r.dropRate || 0) * 100)}%\t${Math.round((r.errorRate || 0) * 100)}%\t` +
            `${r.errorStatus || 503}\t${(r.partitionFromPorts || []).join(',') || '-'}`
        );
      }
      return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
    }

    if (sub === 'reset' || sub === 'clear') {
      portTable.clearChaosRules();
      return {
        code: 0,
        stdout: 'Cleared all network chaos rules. All nodes healed.\n',
        stderr: ''
      };
    }

    if (sub === 'latency' || sub === 'delay') {
      const port = parseInt(args[1], 10);
      const latencyMs = parseInt(args[2], 10) || 0;
      let jitterMs = 0;
      for (let i = 3; i < args.length; i++) {
        if ((args[i] === '--jitter' || args[i] === '-j') && args[i + 1]) {
          jitterMs = parseInt(args[++i], 10) || 0;
        }
      }
      if (!port)
        return {
          code: 1,
          stdout: '',
          stderr: 'Usage: chaos latency <port> <ms> [--jitter <ms>]\n'
        };
      portTable.setChaosRule(port, { latencyMs, jitterMs });
      return {
        code: 0,
        stdout: `Injected +${latencyMs}ms latency (jitter ±${jitterMs}ms) on port :${port}\n`,
        stderr: ''
      };
    }

    if (sub === 'drop' || sub === 'loss') {
      const port = parseInt(args[1], 10);
      const rawRate = parseFloat(args[2]);
      if (!port || isNaN(rawRate))
        return { code: 1, stdout: '', stderr: 'Usage: chaos drop <port> <rate 0..1 or 0..100>\n' };
      const dropRate = rawRate > 1 ? rawRate / 100 : rawRate;
      portTable.setChaosRule(port, { dropRate });
      return {
        code: 0,
        stdout: `Injected ${Math.round(dropRate * 100)}% packet drop (ETIMEDOUT) on port :${port}\n`,
        stderr: ''
      };
    }

    if (sub === 'error' || sub === 'fail' || sub === '503') {
      const port = parseInt(args[1], 10);
      const rawRate = args[2] !== undefined ? parseFloat(args[2]) : 0.25;
      let errorStatus = 503;
      for (let i = 3; i < args.length; i++) {
        if ((args[i] === '--status' || args[i] === '-s') && args[i + 1]) {
          errorStatus = parseInt(args[++i], 10) || 503;
        }
      }
      if (!port || isNaN(rawRate))
        return { code: 1, stdout: '', stderr: 'Usage: chaos error <port> <rate> [--status 503]\n' };
      const errorRate = rawRate > 1 ? rawRate / 100 : rawRate;
      portTable.setChaosRule(port, { errorRate, errorStatus });
      return {
        code: 0,
        stdout: `Injected ${Math.round(errorRate * 100)}% HTTP ${errorStatus} error rate on port :${port}\n`,
        stderr: ''
      };
    }

    if (sub === 'crash' || sub === 'kill' || sub === 'down') {
      const port = parseInt(args[1], 10);
      if (!port) return { code: 1, stdout: '', stderr: 'Usage: chaos crash <port>\n' };
      portTable.setChaosRule(port, { crashed: true });
      return {
        code: 0,
        stdout: `Port :${port} marked CRASHED (all connections will fail with ECONNREFUSED)\n`,
        stderr: ''
      };
    }

    if (sub === 'heal' || sub === 'up' || sub === 'recover') {
      const port = parseInt(args[1], 10);
      if (!port) {
        portTable.clearChaosRules();
        return {
          code: 0,
          stdout: 'Cleared all network chaos rules. All nodes healed.\n',
          stderr: ''
        };
      }
      portTable.clearChaosRules(port);
      return {
        code: 0,
        stdout: `Port :${port} healed (all fault injections removed)\n`,
        stderr: ''
      };
    }

    if (sub === 'partition' || sub === 'isolate') {
      const fromPort = parseInt(args[1], 10);
      const toPort = parseInt(args[2], 10);
      if (!fromPort || !toPort)
        return { code: 1, stdout: '', stderr: 'Usage: chaos partition <fromPort> <toPort>\n' };
      const existing = portTable.getChaosRule(toPort) || { partitionFromPorts: [] };
      const list = Array.from(new Set([...(existing.partitionFromPorts || []), fromPort]));
      portTable.setChaosRule(toPort, { partitionFromPorts: list });
      return {
        code: 0,
        stdout: `Network partition active: :${fromPort} -X-> :${toPort} (EHOSTUNREACH)\n`,
        stderr: ''
      };
    }

    return {
      code: 1,
      stdout: '',
      stderr:
        'Usage: chaos <command> [args]\n' +
        'Commands:\n' +
        '  chaos status                            List active fault rules\n' +
        '  chaos latency <port> <ms> [--jitter ms] Add network latency & jitter\n' +
        '  chaos error <port> <rate> [--status N]  Inject HTTP 503/429 error rate (e.g. 0.25)\n' +
        '  chaos drop <port> <rate>                Inject packet drop / timeout rate\n' +
        '  chaos crash <port>                      Simulate node crash (ECONNREFUSED)\n' +
        '  chaos partition <fromPort> <toPort>     Block traffic between two ports\n' +
        '  chaos heal [port]                       Heal a port (or all ports)\n' +
        '  chaos reset                             Remove all chaos rules\n'
    };
  },

  async sqlite3(args, ctx) {
    let format = 'pipe';
    let showHeader = false;
    const positional = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-header' || a === '--header') showHeader = true;
      else if (a === '-column' || a === '--column' || a === '-table' || a === '--table') {
        format = 'column';
        showHeader = true;
      } else if (a === '-json' || a === '--json') format = 'json';
      else if (a === '-csv' || a === '--csv') format = 'csv';
      else if (!a.startsWith('-')) positional.push(a);
    }

    let dbFile = ':memory:';
    let sqlInput = '';

    if (positional.length === 1) {
      if (
        /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|PRAGMA|EXPLAIN|BEGIN|COMMIT|WITH|\.)/i.test(
          positional[0]
        )
      ) {
        sqlInput = positional[0];
      } else {
        dbFile = positional[0];
      }
    } else if (positional.length >= 2) {
      dbFile = positional[0];
      sqlInput = positional.slice(1).join(' ');
    }

    if (!sqlInput && ctx.stdin) {
      sqlInput = String(ctx.stdin).trim();
    }

    const onRequestStdin =
      (typeof ctx.onRequestStdin === 'function' ? ctx.onRequestStdin : null) ||
      (ctx.shell && ctx.shell.options && typeof ctx.shell.options.onRequestStdin === 'function'
        ? ctx.shell.options.onRequestStdin
        : null);

    if (!sqlInput && !onRequestStdin) {
      return {
        code: 0,
        stdout:
          'SQLite 3.45.0 (CodeLab VFS Engine)\nUsage: sqlite3 [-column] [-header] [-json] [dbfile] "SQL"\n',
        stderr: ''
      };
    }

    const rm = getRuntimeModule();
    const createDb =
      (rm && typeof rm.createSqliteDatabase === 'function' ? rm.createSqliteDatabase : null) ||
      (globalThis as any)._codeLabCreateSqliteDatabase;

    if (typeof createDb !== 'function') {
      return { code: 1, stdout: '', stderr: 'sqlite3: SQLite engine not initialized in runtime\n' };
    }

    const executeSqlBatch = (db, batchText) => {
      const trimmed = String(batchText || '').trim();
      if (!trimmed) return '';
      if (trimmed === '.tables') {
        const names = Array.from(db.tables.keys());
        return names.length ? names.join('  ') + '\n' : '';
      }
      if (trimmed.startsWith('.schema')) {
        const lines = [];
        for (const [name, t] of db.tables.entries()) {
          const cols = t.columns.map((c) => `${c.name} ${c.type || 'TEXT'}`).join(', ');
          lines.push(`CREATE TABLE ${name} (${cols});`);
        }
        for (const idx of db.indexes.values()) {
          lines.push(
            `CREATE ${idx.unique ? 'UNIQUE ' : ''}INDEX ${idx.name} ON ${idx.table} (${idx.columns.join(', ')});`
          );
        }
        return lines.join('\n') + (lines.length ? '\n' : '');
      }
      if (trimmed === '.indexes' || trimmed === '.indices') {
        const names = Array.from(db.indexes.keys());
        return names.length ? names.join('  ') + '\n' : '';
      }

      const stmts = trimmed
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const outputs = [];
      const runStmts = () => {
        for (const stmt of stmts) {
          const isQuery = /^(SELECT|EXPLAIN|PRAGMA)\b/i.test(stmt);
          const res = isQuery ? db.query(stmt).all() : (db.run(stmt), []);
          if (Array.isArray(res) && res.length > 0) {
            if (format === 'json') {
              outputs.push(JSON.stringify(res, null, 2));
            } else if (format === 'column') {
              const cols = Object.keys(res[0]);
              const widths = cols.map((c) =>
                Math.max(c.length, ...res.map((r) => String(r[c] ?? '').length))
              );
              if (showHeader) {
                outputs.push(cols.map((c, i) => c.padEnd(widths[i])).join('  '));
                outputs.push(widths.map((w) => '-'.repeat(w)).join('  '));
              }
              for (const row of res) {
                outputs.push(cols.map((c, i) => String(row[c] ?? '').padEnd(widths[i])).join('  '));
              }
            } else {
              const cols = Object.keys(res[0]);
              const sep = format === 'csv' ? ',' : '|';
              if (showHeader) outputs.push(cols.join(sep));
              for (const row of res) {
                outputs.push(cols.map((c) => String(row[c] ?? '')).join(sep));
              }
            }
          }
        }
      };
      if (typeof db._withDeferredPersist === 'function') {
        db._withDeferredPersist(runStmts);
      } else {
        runStmts();
      }
      return outputs.length ? outputs.join('\n') + '\n' : '';
    };

    try {
      const SqliteDatabase = createDb(ctx.vfs, () => ctx.shell.cwd);
      const db = new SqliteDatabase(dbFile);

      if (!sqlInput && onRequestStdin) {
        const banner =
          'SQLite version 3.45.0 (CodeLab VFS Engine)\nEnter ".help" for usage hints, ".quit" to exit.\n';
        let fullOut = banner;
        let fullErr = '';
        if (ctx.onStdout) ctx.onStdout(banner);
        while (!(ctx.signal && ctx.signal.aborted)) {
          const line = await onRequestStdin('sqlite> ');
          if (line === null || line === undefined) break;
          const trimmedLine = String(line).trim();
          if (trimmedLine === '.quit' || trimmedLine === '.exit') break;
          if (trimmedLine === '.help') {
            const h =
              '.tables   List names of tables\n.schema   Show CREATE statements\n.indexes  Show names of indexes\n.quit     Exit this program\n';
            fullOut += h;
            if (ctx.onStdout) ctx.onStdout(h);
            continue;
          }
          if (!trimmedLine) continue;
          try {
            const stepOut = executeSqlBatch(db, trimmedLine);
            if (stepOut) {
              fullOut += stepOut;
              if (ctx.onStdout) ctx.onStdout(stepOut);
            }
          } catch (stepErr) {
            const errMsg = `Error: ${stepErr.message || String(stepErr)}\n`;
            fullErr += errMsg;
            if (ctx.onStderr) ctx.onStderr(errMsg);
          }
        }
        return { code: 0, stdout: fullOut, stderr: fullErr, alreadyStreamed: true };
      }

      const out = executeSqlBatch(db, sqlInput);
      return { code: 0, stdout: out, stderr: '' };
    } catch (err) {
      return { code: 1, stdout: '', stderr: `Error: ${err.message || String(err)}\n` };
    }
  },

  async read(args, ctx) {
    let prompt = '';
    let rawMode = false;
    const varNames = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-r') {
        rawMode = true;
      } else if (a === '-p' && i + 1 < args.length) {
        prompt = String(args[++i]);
      } else if (a.startsWith('-') && a.length > 1) {
        if (a.includes('r')) rawMode = true;
      } else {
        varNames.push(a);
      }
    }
    if (varNames.length === 0) varNames.push('REPLY');

    let line = null;
    if (ctx.stdin && String(ctx.stdin).length > 0) {
      const str = String(ctx.stdin);
      const nl = str.indexOf('\n');
      line = nl === -1 ? str : str.slice(0, nl);
      if (line.endsWith('\r')) line = line.slice(0, -1);
    } else {
      const onRequestStdin =
        (typeof ctx.onRequestStdin === 'function' ? ctx.onRequestStdin : null) ||
        (ctx.shell && ctx.shell.options && typeof ctx.shell.options.onRequestStdin === 'function'
          ? ctx.shell.options.onRequestStdin
          : null);
      if (onRequestStdin) {
        line = await onRequestStdin(prompt);
      }
    }

    if (line === null || line === undefined) {
      return { code: 1, stdout: '', stderr: '' };
    }

    let processed = String(line).replace(/\r?\n$/, '');
    if (!rawMode) {
      processed = processed.replace(/\\(.)/g, '$1');
    }

    const ifs = ctx.env && ctx.env.IFS !== undefined ? String(ctx.env.IFS) : ' \t\n';
    if (varNames.length === 1) {
      const trimmed = ifs.includes(' ') ? processed.trim() : processed;
      ctx.env[varNames[0]] = trimmed;
      if (ctx.shell) ctx.shell.env[varNames[0]] = trimmed;
    } else {
      const sepRe =
        ifs.length > 0
          ? new RegExp('[' + ifs.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&') + ']+')
          : null;
      const parts = sepRe ? processed.trim().split(sepRe) : [processed];
      for (let idx = 0; idx < varNames.length; idx++) {
        const vName = varNames[idx];
        const val = idx === varNames.length - 1 ? parts.slice(idx).join(' ') : parts[idx] || '';
        ctx.env[vName] = val;
        if (ctx.shell) ctx.shell.env[vName] = val;
      }
    }
    return { code: 0, stdout: '', stderr: '' };
  },

  async tsc(args, ctx) {
    if (args.includes('--version') || args.includes('-v')) {
      return { code: 0, stdout: 'Version 5.6.3\n', stderr: '' };
    }
    if (args.includes('--help') || args.includes('-h')) {
      return {
        code: 0,
        stdout:
          'Version 5.6.3\nSyntax: tsc [options] [file...]\n\nOptions:\n' +
          '  --init          Initializes a TypeScript project and creates a tsconfig.json file.\n' +
          '  --noEmit        Do not emit outputs.\n' +
          '  --outDir <dir>  Redirect output structure to the directory.\n' +
          "  -v, --version   Print the compiler's version.\n",
        stderr: ''
      };
    }
    if (args.includes('--init')) {
      const tsconfigPath = PosixPath.join(ctx.cwd, 'tsconfig.json');
      if (!ctx.vfs.existsSync(tsconfigPath)) {
        ctx.vfs.writeFileSync(
          tsconfigPath,
          JSON.stringify(
            {
              compilerOptions: {
                target: 'ES2022',
                module: 'ESNext',
                moduleResolution: 'bundler',
                strict: true,
                esModuleInterop: true,
                skipLibCheck: true,
                jsx: 'react-jsx'
              }
            },
            null,
            2
          ) + '\n'
        );
        if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', tsconfigPath);
      }
      return { code: 0, stdout: 'Created a new tsconfig.json\n', stderr: '' };
    }

    const noEmit = args.includes('--noEmit');
    let outDir = null;
    const explicitFiles = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--outDir' && i + 1 < args.length) {
        outDir = ctx.resolvePath(args[++i]);
      } else if (a === '-p' || a === '--project') {
        i++;
      } else if (!a.startsWith('-')) {
        explicitFiles.push(ctx.resolvePath(a));
      }
    }

    const files = [];
    if (explicitFiles.length > 0) {
      files.push(...explicitFiles);
    } else {
      const scanTs = (dir) => {
        if (!ctx.vfs.existsSync(dir)) return;
        for (const entry of ctx.vfs.readdirSync(dir)) {
          if (entry === 'node_modules' || entry === '.git' || entry === 'dist') continue;
          const full = PosixPath.join(dir, entry);
          const st = ctx.vfs.statSync(full);
          if (st.isDirectory()) scanTs(full);
          else if (/\.(ts|tsx)$/i.test(entry) && !entry.endsWith('.d.ts')) files.push(full);
        }
      };
      scanTs(ctx.cwd);
    }

    let errOut = '';
    let exitCode = 0;
    for (const filePath of files) {
      if (!ctx.vfs.existsSync(filePath)) {
        errOut += `error TS6053: File '${filePath}' not found.\n`;
        exitCode = 2;
        continue;
      }
      const src = String(ctx.vfs.readFileSync(filePath, 'utf8') || '');
      try {
        const tsCompiler = globalThis.ts || null;
        let jsOut = '';
        if (tsCompiler && typeof tsCompiler.transpileModule === 'function') {
          const tr = tsCompiler.transpileModule(src, {
            fileName: filePath,
            reportDiagnostics: true,
            compilerOptions: {
              target: tsCompiler.ScriptTarget ? tsCompiler.ScriptTarget.ES2022 : 9,
              module: tsCompiler.ModuleKind ? tsCompiler.ModuleKind.ESNext : 99
            }
          });
          if (Array.isArray(tr.diagnostics) && tr.diagnostics.length > 0) {
            for (const d of tr.diagnostics) {
              const msg =
                typeof d.messageText === 'string'
                  ? d.messageText
                  : (d.messageText && d.messageText.messageText) || 'Syntax error';
              errOut += `${PosixPath.relative(ctx.cwd, filePath)}(1,1): error TS${d.code || 1005}: ${msg}\n`;
            }
            exitCode = 2;
            continue;
          }
          jsOut = tr.outputText;
        } else {
          // Deterministic CSP-safe delimiter & unterminated string check before transpiling
          let inStr = null;
          let inLineComment = false;
          let inBlockComment = false;
          let braceBalance = 0;
          let parenBalance = 0;
          let lineNo = 1;
          for (let ci = 0; ci < src.length; ci++) {
            const ch = src[ci];
            const nxt = src[ci + 1];
            if (ch === '\n') {
              lineNo++;
              if (inStr === '"' || inStr === "'") {
                throw new Error(`Line ${lineNo - 1}: Unterminated string literal.`);
              }
              inLineComment = false;
              continue;
            }
            if (inLineComment) continue;
            if (inBlockComment) {
              if (ch === '*' && nxt === '/') {
                inBlockComment = false;
                ci++;
              }
              continue;
            }
            if (inStr) {
              if (ch === '\\') {
                ci++;
                continue;
              }
              if (ch === inStr) inStr = null;
              continue;
            }
            if (ch === '/' && nxt === '/') {
              inLineComment = true;
              ci++;
              continue;
            }
            if (ch === '/' && nxt === '*') {
              inBlockComment = true;
              ci++;
              continue;
            }
            if (ch === '"' || ch === "'" || ch === '`') {
              inStr = ch;
              continue;
            }
            if (ch === '{') braceBalance++;
            else if (ch === '}') braceBalance--;
            else if (ch === '(') parenBalance++;
            else if (ch === ')') parenBalance--;
            if (braceBalance < 0 || parenBalance < 0) {
              throw new Error(`Line ${lineNo}: Unexpected closing token '${ch}'.`);
            }
          }
          if (inStr) throw new Error(`Line ${lineNo}: Unterminated string literal.`);
          if (braceBalance !== 0 || parenBalance !== 0) {
            throw new Error(
              `Line ${lineNo}: Unexpected end of file (unclosed '${braceBalance !== 0 ? '{' : '('}').`
            );
          }
          jsOut = transpileTS(src, filePath);
        }
        if (!noEmit) {
          const rel = PosixPath.relative(ctx.cwd, filePath).replace(/\.(tsx|ts)$/i, '.js');
          const dest = outDir
            ? PosixPath.join(outDir, rel)
            : filePath.replace(/\.(tsx|ts)$/i, '.js');
          const destDir = PosixPath.dirname(dest);
          if (!ctx.vfs.existsSync(destDir)) ctx.vfs.mkdirSync(destDir, { recursive: true });
          ctx.vfs.writeFileSync(dest, jsOut);
          if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', dest);
        }
      } catch (err) {
        errOut += `${PosixPath.relative(ctx.cwd, filePath)}(1,1): error TS1005: ${err.message || String(err)}\n`;
        exitCode = 2;
      }
    }
    return { code: exitCode, stdout: '', stderr: errOut };
  }
};

COREUTILS['redis-cli'] = async function redisCli(args, ctx) {
  const storePath = '/workspace/.codelab-redis.json';
  const loadState = () => {
    try {
      if (ctx.vfs.existsSync(storePath)) {
        const raw = JSON.parse(ctx.vfs.readFileSync(storePath, 'utf8'));
        if (raw && typeof raw === 'object') return raw;
      }
    } catch (err) {
      _shellLogger.debug('redis-cli state read fallback:', err);
    }
    return { kv: {}, hashes: {}, lists: {}, sets: {}, zsets: {}, expires: {} };
  };
  const saveState = (state) => {
    try {
      ctx.vfs.writeFileSync(storePath, JSON.stringify(state));
    } catch (err) {
      _shellLogger.debug('redis-cli state write failed:', err);
    }
  };

  const state = loadState();
  const now = Date.now();
  // Evict expired keys lazily
  for (const [k, exp] of Object.entries(state.expires || {})) {
    if (typeof exp === 'number' && exp <= now) {
      delete state.kv[k];
      delete state.hashes[k];
      delete state.lists[k];
      delete state.sets[k];
      delete state.zsets[k];
      delete state.expires[k];
    }
  }

  // Filter out connection flags (-h, -p, -n)
  const cmdArgs = [];
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-h' || args[i] === '-p' || args[i] === '-n') && i + 1 < args.length) {
      i++;
      continue;
    }
    cmdArgs.push(args[i]);
  }

  if (cmdArgs.length === 0 && ctx.stdin) {
    const firstLine = String(ctx.stdin).trim().split(/\r?\n/)[0];
    if (firstLine) cmdArgs.push(...firstLine.split(/\s+/));
  }

  if (cmdArgs.length === 0) {
    return {
      code: 0,
      stdout: 'redis-cli 7.2.4 (CodeLab VFS Store)\nUsage: redis-cli <COMMAND> [args...]\n',
      stderr: ''
    };
  }

  const cmd = String(cmdArgs[0]).toUpperCase();
  const rest = cmdArgs.slice(1);

  const outInt = (n) => `(integer) ${n}\n`;
  const outBulk = (v) => (v === null || v === undefined ? '(nil)\n' : `"${v}"\n`);
  const outArray = (arr) => {
    if (!arr || arr.length === 0) return '(empty array)\n';
    return arr.map((item, i) => `${i + 1}) "${item}"`).join('\n') + '\n';
  };

  if (cmd === 'PING') {
    return { code: 0, stdout: rest[0] ? outBulk(rest[0]) : 'PONG\n', stderr: '' };
  }
  if (cmd === 'FLUSHALL' || cmd === 'FLUSHDB') {
    saveState({ kv: {}, hashes: {}, lists: {}, sets: {}, zsets: {}, expires: {} });
    return { code: 0, stdout: 'OK\n', stderr: '' };
  }
  if (cmd === 'DBSIZE') {
    const allKeys = new Set([
      ...Object.keys(state.kv),
      ...Object.keys(state.hashes),
      ...Object.keys(state.lists),
      ...Object.keys(state.sets),
      ...Object.keys(state.zsets)
    ]);
    return { code: 0, stdout: outInt(allKeys.size), stderr: '' };
  }
  if (cmd === 'INFO') {
    const allKeys = new Set([
      ...Object.keys(state.kv),
      ...Object.keys(state.hashes),
      ...Object.keys(state.lists),
      ...Object.keys(state.sets),
      ...Object.keys(state.zsets)
    ]);
    return {
      code: 0,
      stdout: `# Server\nredis_version:7.2.4-codelab\n# Keyspace\ndb0:keys=${allKeys.size},expires=${Object.keys(state.expires).length}\n`,
      stderr: ''
    };
  }
  if (cmd === 'SET') {
    const [key, val, ...opts] = rest;
    if (!key || val === undefined)
      return { code: 1, stdout: '', stderr: 'ERR wrong number of arguments for SET\n' };
    let nx = false;
    let xx = false;
    let ttlMs = null;
    for (let i = 0; i < opts.length; i++) {
      const u = String(opts[i]).toUpperCase();
      if (u === 'NX') nx = true;
      else if (u === 'XX') xx = true;
      else if (u === 'EX' && opts[i + 1]) ttlMs = parseInt(opts[++i], 10) * 1000;
      else if (u === 'PX' && opts[i + 1]) ttlMs = parseInt(opts[++i], 10);
    }
    const exists = Object.hasOwn(state.kv, key);
    if (nx && exists) return { code: 0, stdout: '(nil)\n', stderr: '' };
    if (xx && !exists) return { code: 0, stdout: '(nil)\n', stderr: '' };
    state.kv[key] = String(val);
    if (ttlMs && ttlMs > 0) state.expires[key] = now + ttlMs;
    else delete state.expires[key];
    saveState(state);
    return { code: 0, stdout: 'OK\n', stderr: '' };
  }
  if (cmd === 'GET') {
    const key = rest[0];
    const val = Object.hasOwn(state.kv, key) ? state.kv[key] : null;
    saveState(state);
    return { code: 0, stdout: outBulk(val), stderr: '' };
  }
  if (cmd === 'MSET') {
    for (let i = 0; i + 1 < rest.length; i += 2) {
      state.kv[rest[i]] = String(rest[i + 1]);
    }
    saveState(state);
    return { code: 0, stdout: 'OK\n', stderr: '' };
  }
  if (cmd === 'MGET') {
    const lines = rest.map(
      (k, i) => `${i + 1}) ${Object.hasOwn(state.kv, k) ? `"${state.kv[k]}"` : '(nil)'}`
    );
    return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
  }
  if (cmd === 'DEL') {
    let count = 0;
    for (const k of rest) {
      if (
        Object.hasOwn(state.kv, k) ||
        Object.hasOwn(state.hashes, k) ||
        Object.hasOwn(state.lists, k) ||
        Object.hasOwn(state.sets, k) ||
        Object.hasOwn(state.zsets, k)
      ) {
        delete state.kv[k];
        delete state.hashes[k];
        delete state.lists[k];
        delete state.sets[k];
        delete state.zsets[k];
        delete state.expires[k];
        count++;
      }
    }
    saveState(state);
    return { code: 0, stdout: outInt(count), stderr: '' };
  }
  if (cmd === 'EXISTS') {
    let count = 0;
    for (const k of rest) {
      if (
        Object.hasOwn(state.kv, k) ||
        Object.hasOwn(state.hashes, k) ||
        Object.hasOwn(state.lists, k) ||
        Object.hasOwn(state.sets, k) ||
        Object.hasOwn(state.zsets, k)
      )
        count++;
    }
    return { code: 0, stdout: outInt(count), stderr: '' };
  }
  if (cmd === 'INCR' || cmd === 'DECR' || cmd === 'INCRBY' || cmd === 'DECRBY') {
    const key = rest[0];
    const delta =
      cmd === 'INCR'
        ? 1
        : cmd === 'DECR'
          ? -1
          : (parseInt(rest[1], 10) || 0) * (cmd === 'DECRBY' ? -1 : 1);
    const cur = parseInt(state.kv[key] || '0', 10) || 0;
    const next = cur + delta;
    state.kv[key] = String(next);
    saveState(state);
    return { code: 0, stdout: outInt(next), stderr: '' };
  }
  if (cmd === 'EXPIRE') {
    const [key, secs] = rest;
    const hasKey =
      Object.hasOwn(state.kv, key) ||
      Object.hasOwn(state.hashes, key) ||
      Object.hasOwn(state.lists, key) ||
      Object.hasOwn(state.sets, key) ||
      Object.hasOwn(state.zsets, key);
    if (!hasKey) return { code: 0, stdout: outInt(0), stderr: '' };
    state.expires[key] = now + (parseInt(secs, 10) || 0) * 1000;
    saveState(state);
    return { code: 0, stdout: outInt(1), stderr: '' };
  }
  if (cmd === 'TTL') {
    const key = rest[0];
    const hasKey =
      Object.hasOwn(state.kv, key) ||
      Object.hasOwn(state.hashes, key) ||
      Object.hasOwn(state.lists, key) ||
      Object.hasOwn(state.sets, key) ||
      Object.hasOwn(state.zsets, key);
    if (!hasKey) return { code: 0, stdout: outInt(-2), stderr: '' };
    if (!state.expires[key]) return { code: 0, stdout: outInt(-1), stderr: '' };
    const rem = Math.max(0, Math.ceil((state.expires[key] - now) / 1000));
    return { code: 0, stdout: outInt(rem), stderr: '' };
  }
  if (cmd === 'KEYS') {
    const pat = rest[0] || '*';
    const allKeys = Array.from(
      new Set([
        ...Object.keys(state.kv),
        ...Object.keys(state.hashes),
        ...Object.keys(state.lists),
        ...Object.keys(state.sets),
        ...Object.keys(state.zsets)
      ])
    ).filter((k) => matchGlobLinear(k, pat, { isPath: false }));
    return { code: 0, stdout: outArray(allKeys), stderr: '' };
  }
  if (cmd === 'HSET') {
    const key = rest[0];
    state.hashes[key] = state.hashes[key] || {};
    let added = 0;
    for (let i = 1; i + 1 < rest.length; i += 2) {
      if (!Object.hasOwn(state.hashes[key], rest[i])) added++;
      state.hashes[key][rest[i]] = String(rest[i + 1]);
    }
    saveState(state);
    return { code: 0, stdout: outInt(added), stderr: '' };
  }
  if (cmd === 'HGET') {
    const [key, field] = rest;
    const val =
      state.hashes[key] && Object.hasOwn(state.hashes[key], field)
        ? state.hashes[key][field]
        : null;
    return { code: 0, stdout: outBulk(val), stderr: '' };
  }
  if (cmd === 'HGETALL') {
    const key = rest[0];
    const h = state.hashes[key] || {};
    const flat = [];
    for (const [f, v] of Object.entries(h)) flat.push(f, v);
    return { code: 0, stdout: outArray(flat), stderr: '' };
  }
  if (cmd === 'HDEL') {
    const [key, ...fields] = rest;
    const h = state.hashes[key] || {};
    let count = 0;
    for (const f of fields) {
      if (Object.hasOwn(h, f)) {
        delete h[f];
        count++;
      }
    }
    saveState(state);
    return { code: 0, stdout: outInt(count), stderr: '' };
  }
  if (cmd === 'LPUSH' || cmd === 'RPUSH') {
    const [key, ...vals] = rest;
    state.lists[key] = state.lists[key] || [];
    for (const v of vals) {
      if (cmd === 'LPUSH') state.lists[key].unshift(String(v));
      else state.lists[key].push(String(v));
    }
    saveState(state);
    return { code: 0, stdout: outInt(state.lists[key].length), stderr: '' };
  }
  if (cmd === 'LPOP' || cmd === 'RPOP') {
    const key = rest[0];
    const list = state.lists[key] || [];
    const val = list.length === 0 ? null : cmd === 'LPOP' ? list.shift() : list.pop();
    saveState(state);
    return { code: 0, stdout: outBulk(val), stderr: '' };
  }
  if (cmd === 'LRANGE') {
    const [key, sRaw, eRaw] = rest;
    const list = state.lists[key] || [];
    let s = parseInt(sRaw, 10) || 0;
    let e = parseInt(eRaw, 10);
    if (isNaN(e)) e = -1;
    if (s < 0) s = Math.max(0, list.length + s);
    if (e < 0) e = list.length + e;
    return { code: 0, stdout: outArray(list.slice(s, e + 1)), stderr: '' };
  }
  if (cmd === 'LLEN') {
    const list = state.lists[rest[0]] || [];
    return { code: 0, stdout: outInt(list.length), stderr: '' };
  }
  if (cmd === 'SADD') {
    const [key, ...members] = rest;
    const set = new Set(state.sets[key] || []);
    let added = 0;
    for (const m of members) {
      if (!set.has(String(m))) {
        set.add(String(m));
        added++;
      }
    }
    state.sets[key] = Array.from(set);
    saveState(state);
    return { code: 0, stdout: outInt(added), stderr: '' };
  }
  if (cmd === 'SMEMBERS') {
    return { code: 0, stdout: outArray(state.sets[rest[0]] || []), stderr: '' };
  }
  if (cmd === 'SISMEMBER') {
    const [key, member] = rest;
    const set = new Set(state.sets[key] || []);
    return { code: 0, stdout: outInt(set.has(String(member)) ? 1 : 0), stderr: '' };
  }
  if (cmd === 'SREM') {
    const [key, ...members] = rest;
    const set = new Set(state.sets[key] || []);
    let removed = 0;
    for (const m of members) {
      if (set.delete(String(m))) removed++;
    }
    state.sets[key] = Array.from(set);
    saveState(state);
    return { code: 0, stdout: outInt(removed), stderr: '' };
  }
  if (cmd === 'ZADD') {
    const [key, ...pairs] = rest;
    state.zsets[key] = state.zsets[key] || {};
    let added = 0;
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const score = parseFloat(pairs[i]);
      const member = String(pairs[i + 1]);
      if (!Object.hasOwn(state.zsets[key], member)) added++;
      state.zsets[key][member] = isNaN(score) ? 0 : score;
    }
    saveState(state);
    return { code: 0, stdout: outInt(added), stderr: '' };
  }
  if (cmd === 'ZSCORE') {
    const [key, member] = rest;
    const z = state.zsets[key] || {};
    return {
      code: 0,
      stdout: Object.hasOwn(z, member) ? outBulk(String(z[member])) : '(nil)\n',
      stderr: ''
    };
  }
  if (cmd === 'ZRANGE' || cmd === 'ZREVRANGE') {
    const [key, sRaw, eRaw, flag] = rest;
    const z = state.zsets[key] || {};
    const entries = (Object.entries(z) as [string, number][]).sort((a, b) =>
      cmd === 'ZREVRANGE'
        ? b[1] - a[1] || b[0].localeCompare(a[0])
        : a[1] - b[1] || a[0].localeCompare(b[0])
    );
    let s = parseInt(sRaw, 10) || 0;
    let e = parseInt(eRaw, 10);
    if (isNaN(e)) e = -1;
    if (s < 0) s = Math.max(0, entries.length + s);
    if (e < 0) e = entries.length + e;
    const slice = entries.slice(s, e + 1);
    const withScores = flag && String(flag).toUpperCase() === 'WITHSCORES';
    const out = [];
    for (const [m, sc] of slice) {
      out.push(m);
      if (withScores) out.push(String(sc));
    }
    return { code: 0, stdout: outArray(out), stderr: '' };
  }
  if (cmd === 'ZCARD') {
    const z = state.zsets[rest[0]] || {};
    return { code: 0, stdout: outInt(Object.keys(z).length), stderr: '' };
  }
  if (cmd === 'ZREM') {
    const [key, ...members] = rest;
    const z = state.zsets[key] || {};
    let removed = 0;
    for (const m of members) {
      if (Object.hasOwn(z, m)) {
        delete z[m];
        removed++;
      }
    }
    saveState(state);
    return { code: 0, stdout: outInt(removed), stderr: '' };
  }
  if (cmd === 'EVAL') {
    const script = String(rest[0] || '');
    const numKeys = Math.max(0, parseInt(rest[1], 10) || 0);
    const keys = rest.slice(2, 2 + numKeys);
    const argv = rest.slice(2 + numKeys);
    const k0 = keys[0] || 'bucket:default';
    if (/token_bucket|tokens/i.test(script)) {
      const capacity = Math.max(1, parseInt(argv[0], 10) || 10);
      const current = state.kv[k0] !== undefined ? parseInt(state.kv[k0], 10) : capacity;
      if (current > 0) {
        const rem = current - 1;
        state.kv[k0] = String(rem);
        saveState(state);
        return { code: 0, stdout: `1) (integer) 1\n2) (integer) ${rem}\n`, stderr: '' };
      }
      return { code: 0, stdout: `1) (integer) 0\n2) (integer) 0\n`, stderr: '' };
    }
    return { code: 0, stdout: outBulk('OK'), stderr: '' };
  }

  return { code: 1, stdout: '', stderr: `ERR unknown command '${cmd}'\n` };
};

// =========================================================================
// 8. POSIX SHELL EXECUTION ENGINE
// =========================================================================
class PosixShell {
  [key: string]: any;
  constructor(options: any = {}) {
    this.options = options;
    this.portTable =
      options.portTable ||
      (typeof createVirtualPortTable === 'function' ? createVirtualPortTable() : null);
    this.vfs = options.vfs || createFallbackVfs();
    this.env = Object.assign(
      {
        PATH: '/workspace/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
        PWD: '/workspace',
        HOME: '/home/codelab',
        USER: 'codelab',
        SHELL: '/bin/sh',
        TERM: 'xterm-256color',
        '?': '0'
      },
      options.env || {}
    );
    PosixPath._homeDir = this.env.HOME || '/home/codelab';
    this.cwd = this.env.PWD || '/workspace';
    if (this.vfs && typeof this.vfs._setCwd === 'function') {
      this.vfs._setCwd(this.cwd);
    }
    if (
      this.vfs &&
      typeof this.vfs.mkdirSync === 'function' &&
      typeof this.vfs.existsSync === 'function' &&
      this.env.HOME &&
      !this.vfs.existsSync(this.env.HOME)
    ) {
      try {
        this.vfs.mkdirSync(this.env.HOME, { recursive: true });
      } catch (_err) {
        void _err;
      }
    }
    if (options.files && typeof options.files === 'object') {
      for (const [k, v] of Object.entries(options.files)) {
        const abs = PosixPath.resolve(this.cwd, k);
        if (typeof this.vfs.mkdirSync === 'function') {
          const parentDir = PosixPath.dirname(abs);
          if (
            parentDir &&
            parentDir !== '/' &&
            (typeof this.vfs.existsSync !== 'function' || !this.vfs.existsSync(parentDir))
          ) {
            this.vfs.mkdirSync(parentDir, { recursive: true });
          }
        }
        if (typeof this.vfs.writeFileSync === 'function') {
          this.vfs.writeFileSync(abs, String(v ?? ''));
        }
      }
    }
    this.history = [];
    this.jobs = new Map();
    this.nextJobId = 1;
    this.nextPid = 100;
    this.commands = Object.assign({}, COREUTILS, options.commands || {});

    this._initialBootRoot = options._initialBootRoot
      ? PosixPath.normalize(options._initialBootRoot)
      : PosixPath.normalize(this.cwd || '/workspace');
    this._initialBootSnapshot =
      options._initialBootSnapshot && typeof options._initialBootSnapshot === 'object'
        ? options._initialBootSnapshot
        : snapshotWorktree(this.vfs, this._initialBootRoot);

    if (options.gitState && typeof options.gitState === 'object') {
      this.gitState = options.gitState;
    } else {
      this.gitState = createUnifiedShellGitState(this.vfs, this.cwd, options);
    }
  }

  resolvePath(p) {
    PosixPath._homeDir = (this.env && this.env.HOME) || '/home/codelab';
    if (!p) return this.cwd;
    return PosixPath.resolve(this.cwd, p);
  }

  _resolvePathBinary(name) {
    if (!name || !this.vfs || typeof this.vfs.existsSync !== 'function') return null;
    const n = String(name);
    if (n.includes('/')) return null;
    const localBin = PosixPath.join(this.cwd || '/workspace', 'node_modules/.bin', n);
    if (this.vfs.existsSync(localBin)) return localBin;
    const pathDirs = String(
      (this.env && this.env.PATH) || '/workspace/node_modules/.bin:/usr/local/bin:/usr/bin:/bin'
    )
      .split(':')
      .filter(Boolean);
    for (const dir of pathDirs) {
      const candidate = PosixPath.join(dir, n);
      if (this.vfs.existsSync(candidate)) return candidate;
    }
    const rootBin = PosixPath.join('/workspace/node_modules/.bin', n);
    if (this.vfs.existsSync(rootBin)) return rootBin;
    return null;
  }

  // True when `name` resolves to a shell function, coreutil, or PATH/.bin shim.
  hasCommand(name) {
    if (!name) return false;
    const n = String(name);
    if (this.functions && Object.hasOwn(this.functions, n)) return true;
    if (this.commands && Object.hasOwn(this.commands, n)) return true;
    return Boolean(this._resolvePathBinary(n));
  }

  _emitVfsMutation(type, absPath) {
    if (!this.vfs) return;
    const evt = { type, path: absPath, timestamp: Date.now() };
    if (typeof this.vfs.emit === 'function') {
      this.vfs.emit('mutation', evt);
      this.vfs.emit('change', evt);
    } else if (typeof this.vfs._emit === 'function') {
      this.vfs._emit('mutation', evt);
      this.vfs._emit('change', evt);
    }
    if (typeof this.options.onFsChange === 'function') {
      this.options.onFsChange(evt);
    }
  }

  // Evaluate Word token to string (with variable expansion & command substitution)
  async evaluateWord(wordToken, env) {
    if (!wordToken) return '';
    if (typeof wordToken === 'string') return wordToken;

    let result = '';
    for (const seg of wordToken.segments) {
      if (seg.type === 'literal' || seg.type === 'single_quoted') {
        result += seg.value;
      } else if (seg.type === 'variable') {
        result += this._expandVariable(seg.name, env);
      } else if (seg.type === 'arith') {
        result += evaluateArithmetic(seg.expr, env, this.env);
      } else if (seg.type === 'subshell') {
        result += await this._executeSubshell(seg.command, env);
      } else if (seg.type === 'double_quoted') {
        for (const part of seg.parts) {
          if (part.type === 'literal') result += part.value;
          else if (part.type === 'variable') result += this._expandVariable(part.name, env);
          else if (part.type === 'arith') result += evaluateArithmetic(part.expr, env, this.env);
          else if (part.type === 'subshell')
            result += await this._executeSubshell(part.command, env);
        }
      }
    }
    return result;
  }

  // Evaluate Word token to argument list (includes glob expansion against VFS)
  async evaluateWordToArgs(wordToken, env) {
    const raw = await this.evaluateWord(wordToken, env);
    if (wordToken.hasWildcard) {
      return expandGlob(raw, this.cwd, this.vfs);
    }
    return [raw];
  }

  _expandVariable(name, env) {
    if (name === '?') return env['?'] !== undefined ? String(env['?']) : '0';
    if (name === '$') return '1';
    if (name === 'PWD') return this.cwd;
    if (name === 'OLDPWD') return env.OLDPWD || this.cwd;

    if (name.startsWith('#') && name.length > 1) {
      const k = name.slice(1);
      const val = env[k] !== undefined ? String(env[k]) : '';
      return String(val.length);
    }

    // Handle parameter expansion defaults: ${VAR:=default}, ${VAR:-default}, ${VAR:+alt}, ${VAR-default}, ${VAR=default}
    if (name.includes(':=')) {
      const idx = name.indexOf(':=');
      const k = name.slice(0, idx);
      const def = name.slice(idx + 2);
      if (env[k] === undefined || env[k] === '') {
        env[k] = def;
        this.env[k] = def;
      }
      return String(env[k]);
    }
    if (name.includes(':-')) {
      const idx = name.indexOf(':-');
      const k = name.slice(0, idx);
      const def = name.slice(idx + 2);
      return env[k] !== undefined && env[k] !== '' ? String(env[k]) : def;
    }
    if (name.includes(':+')) {
      const idx = name.indexOf(':+');
      const k = name.slice(0, idx);
      const alt = name.slice(idx + 2);
      return env[k] !== undefined && env[k] !== '' ? alt : '';
    }
    if (name.includes('=')) {
      const idx = name.indexOf('=');
      const k = name.slice(0, idx);
      const def = name.slice(idx + 1);
      if (env[k] === undefined) {
        env[k] = def;
        this.env[k] = def;
      }
      return String(env[k]);
    }
    if (name.includes('-')) {
      const idx = name.indexOf('-');
      const k = name.slice(0, idx);
      const def = name.slice(idx + 1);
      return env[k] !== undefined ? String(env[k]) : def;
    }

    return env[name] !== undefined ? String(env[name]) : '';
  }

  _createChildShell(env) {
    return new PosixShell({
      ...this.options,
      files: undefined,
      vfs: this.vfs,
      portTable: this.portTable,
      gitState: this.gitState,
      _initialBootRoot: this._initialBootRoot,
      _initialBootSnapshot: this._initialBootSnapshot,
      env
    });
  }

  async _executeSubshell(commandStr, env) {
    const subShell = this._createChildShell({ ...env, PWD: this.cwd });
    subShell.cwd = this.cwd;
    const res = await subShell.execute(commandStr);
    // POSIX removes trailing newlines from command substitution
    return res.stdout.replace(/\r?\n+$/, '');
  }

  // Main execute entrypoint
  async execute(commandLine, execOptions: any = {}) {
    const trimmed = (commandLine || '').trim();
    if (!trimmed || trimmed.startsWith('#')) {
      return { code: 0, exitCode: 0, stdout: '', stderr: '', ok: true };
    }

    this.history.push(trimmed);
    if (this.history.length > 1000) {
      this.history.splice(0, this.history.length - 1000);
    }
    if (this.jobs.size > 256) {
      for (const [jid, j] of this.jobs.entries()) {
        if (this.jobs.size <= 256) break;
        if (j && j.status !== 'Running') this.jobs.delete(jid);
      }
    }

    const cwd = execOptions.cwd ? this.resolvePath(execOptions.cwd) : this.cwd;
    this.cwd = cwd;
    this.env.PWD = cwd;

    let currentEnv = Object.assign({}, this.env, execOptions.env || {});
    const ast = parseShellCommand(trimmed);
    let combinedStdout = '';
    let combinedStderr = '';
    let lastCode = 0;

    for (const item of ast.items) {
      if (execOptions.signal && execOptions.signal.aborted) {
        return {
          code: 130,
          exitCode: 130,
          stdout: combinedStdout,
          stderr: combinedStderr,
          aborted: true
        };
      }
      if (item.background) {
        const bgMsg = this._spawnBackgroundJob(
          item.node,
          { ...execOptions, env: currentEnv },
          trimmed
        );
        combinedStdout += bgMsg;
        lastCode = 0;
      } else {
        const runContext = {
          ...execOptions,
          env: Object.assign({}, this.env, currentEnv),
          cwd: this.cwd
        };
        const res = await this._executeAstNode(item.node, runContext);
        combinedStdout += res.stdout || '';
        combinedStderr += res.stderr || '';
        lastCode = res.code !== undefined ? res.code : 0;
        this.env['?'] = String(lastCode);
        Object.assign(currentEnv, this.env);
        if (res.aborted || (execOptions.signal && execOptions.signal.aborted)) {
          return {
            code: 130,
            exitCode: 130,
            stdout: combinedStdout,
            stderr: combinedStderr,
            aborted: true
          };
        }
        if (res.controlFlow && res.controlFlow.type === 'exit') {
          lastCode = res.controlFlow.code !== undefined ? res.controlFlow.code : lastCode;
          break;
        }
      }
    }

    return {
      code: lastCode,
      exitCode: lastCode,
      stdout: combinedStdout,
      stderr: combinedStderr,
      ok: lastCode === 0
    };
  }

  async executeCommand(commandLine, execOptions: any = {}) {
    return this.execute(commandLine, execOptions);
  }

  async _expandHeredocBody(rawBody, cmdEnv) {
    const src = String(rawBody || '');
    let out = '';
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\' && i + 1 < src.length && '$`\\\n'.includes(src[i + 1])) {
        if (src[i + 1] === '\n') {
          i += 2;
          continue;
        }
        out += src[i + 1];
        i += 2;
        continue;
      }
      if (ch === '$' && src[i + 1] === '(' && src[i + 2] === '(') {
        i += 3;
        let depth = 2;
        let expr = '';
        while (i < src.length && depth > 0) {
          if (src[i] === '(') {
            depth++;
            expr += '(';
            i++;
          } else if (src[i] === ')') {
            if (depth === 2 && src[i + 1] === ')') {
              depth = 0;
              i += 2;
              break;
            }
            depth--;
            if (depth > 0) expr += ')';
            i++;
          } else {
            expr += src[i++];
          }
        }
        out += evaluateArithmetic(expr, cmdEnv, this.env);
        continue;
      }
      if (ch === '$' && src[i + 1] === '(') {
        i += 2;
        let depth = 1;
        let sub = '';
        while (i < src.length && depth > 0) {
          if (src[i] === '(') depth++;
          else if (src[i] === ')') depth--;
          if (depth > 0) sub += src[i];
          i++;
        }
        out += await this._executeSubshell(sub, cmdEnv);
        continue;
      }
      if (ch === '`') {
        i++;
        let sub = '';
        while (i < src.length && src[i] !== '`') sub += src[i++];
        if (i < src.length && src[i] === '`') i++;
        out += await this._executeSubshell(sub, cmdEnv);
        continue;
      }
      if (ch === '$') {
        i++;
        if (src[i] === '{') {
          i++;
          let varName = '';
          let bDepth = 1;
          while (i < src.length && bDepth > 0) {
            if (src[i] === '{') bDepth++;
            else if (src[i] === '}') bDepth--;
            if (bDepth > 0) varName += src[i];
            i++;
          }
          out += this._expandVariable(varName, cmdEnv);
        } else if (i < src.length && /[0-9?!$#@*]/.test(src[i])) {
          out += this._expandVariable(src[i++], cmdEnv);
        } else if (i < src.length && /[a-zA-Z_]/.test(src[i])) {
          let varName = '';
          while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) varName += src[i++];
          out += this._expandVariable(varName, cmdEnv);
        } else {
          out += '$';
        }
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  async _resolveInputRedirect(red, cmdEnv) {
    if (red.type === '<') {
      const target = await this.evaluateWord(red.target, cmdEnv);
      const absTarget = this.resolvePath(target);
      if (!this.vfs.existsSync(absTarget)) {
        return {
          ok: false,
          error: { code: 1, stdout: '', stderr: `shell: ${target}: No such file or directory\n` }
        };
      }
      try {
        return { ok: true, stdin: this.vfs.readFileSync(absTarget, 'utf8') };
      } catch (err) {
        return {
          ok: false,
          error: { code: 1, stdout: '', stderr: `shell: ${target}: ${err.message}\n` }
        };
      }
    }
    if (red.type === '<<<') {
      const val = await this.evaluateWord(red.target, cmdEnv);
      return { ok: true, stdin: val + '\n' };
    }
    if (red.type === '<<') {
      let body = String(red.body || '');
      if (red.stripTabs) {
        body = body.replace(/^\t+/gm, '');
      }
      if (!red.quoted) {
        body = await this._expandHeredocBody(body, cmdEnv);
      }
      return { ok: true, stdin: body };
    }
    return null;
  }

  _evaluateDoubleBracket(rawArgs) {
    const closeIdx = rawArgs.lastIndexOf(']]');
    if (closeIdx === -1) {
      return { code: 2, stdout: '', stderr: 'shell: [[: missing `]]`\n' };
    }
    const tokens = rawArgs.slice(0, closeIdx);
    let idx = 0;

    const parseOr = () => {
      let left = parseAnd();
      while (tokens[idx] === '||') {
        idx++;
        const right = parseAnd();
        left = left || right;
      }
      return left;
    };

    const parseAnd = () => {
      let left = parseNot();
      while (tokens[idx] === '&&') {
        idx++;
        const right = parseNot();
        left = left && right;
      }
      return left;
    };

    const parseNot = () => {
      if (tokens[idx] === '!') {
        idx++;
        return !parseNot();
      }
      return parsePrimary();
    };

    const parsePrimary = () => {
      if (idx >= tokens.length) return false;
      if (tokens[idx] === '(') {
        idx++;
        const val = parseOr();
        if (tokens[idx] === ')') idx++;
        return val;
      }
      const unary = tokens[idx];
      if (/^-(?:z|n|e|f|d|s)$/.test(unary) && idx + 1 < tokens.length) {
        idx++;
        const operand = String(tokens[idx++] ?? '');
        if (unary === '-z') return operand.length === 0;
        if (unary === '-n') return operand.length > 0;
        const abs = this.resolvePath(operand);
        const exists = this.vfs.existsSync(abs);
        if (unary === '-e') return exists;
        if (!exists) return false;
        const st = this.vfs.statSync(abs);
        if (unary === '-d') return Boolean(st && st.isDirectory());
        if (unary === '-f') return Boolean(st && !st.isDirectory());
        if (unary === '-s') return Boolean(st && !st.isDirectory() && st.size > 0);
      }
      const left = String(tokens[idx++] ?? '');
      const op = tokens[idx];
      if (
        op &&
        /^(?:==|=|!=|=~|<|>|-eq|-ne|-lt|-le|-gt|-ge)$/.test(op) &&
        idx + 1 < tokens.length
      ) {
        idx++;
        const right = String(tokens[idx++] ?? '');
        if (op === '==' || op === '=')
          return globToRegExp(right, { isPath: false, characterClasses: false }).test(left);
        if (op === '!=')
          return !globToRegExp(right, { isPath: false, characterClasses: false }).test(left);
        if (op === '=~') {
          const compiled = compileSafeShellRegExp(right);
          if (!compiled.ok || !compiled.regex) {
            _shellLogger.debug('[[ =~ invalid or unsafe regex', right, compiled.error);
            return false;
          }
          return compiled.regex.test(left);
        }
        if (op === '<') return left < right;
        if (op === '>') return left > right;
        const ln = Number(left) || 0;
        const rn = Number(right) || 0;
        if (op === '-eq') return ln === rn;
        if (op === '-ne') return ln !== rn;
        if (op === '-lt') return ln < rn;
        if (op === '-le') return ln <= rn;
        if (op === '-gt') return ln > rn;
        if (op === '-ge') return ln >= rn;
      }
      return left.length > 0;
    };

    const ok = parseOr();
    return { code: ok ? 0 : 1, stdout: '', stderr: '' };
  }

  async _executeWithRedirects(redirects, context, execFn) {
    if (!redirects || redirects.length === 0) {
      return execFn(context);
    }

    const cmdEnv = Object.assign({}, this.env, context.env);
    let fd1 = { type: 'stdout' };
    let fd2 = { type: 'stderr' };
    let effectiveStdin = context.stdin || '';

    for (const red of redirects) {
      if (red.type === '<' || red.type === '<<' || red.type === '<<<') {
        const inRes = await this._resolveInputRedirect(red, cmdEnv);
        if (inRes && !inRes.ok) return inRes.error;
        if (inRes && inRes.ok) effectiveStdin = inRes.stdin;
      }
    }

    for (const red of redirects) {
      if (red.type === '<' || red.type === '<<' || red.type === '<<<') continue;
      if (red.type === '>' || red.type === '>>' || red.type === '&>') {
        const target = await this.evaluateWord(red.target, cmdEnv);
        const abs = this.resolvePath(target);
        const parentDir = PosixPath.dirname(abs);
        if (!this.vfs.existsSync(parentDir)) {
          return { code: 1, stdout: '', stderr: `shell: ${target}: No such file or directory\n` };
        }
        if (red.type === '>') {
          this.vfs.writeFileSync(abs, '');
          this._emitVfsMutation('create', abs);
          const dest = { type: 'file', path: abs, append: true };
          if (red.sourceFd === 2) fd2 = dest;
          else fd1 = dest;
        } else if (red.type === '>>') {
          if (!this.vfs.existsSync(abs)) {
            this.vfs.writeFileSync(abs, '');
            this._emitVfsMutation('create', abs);
          }
          const dest = { type: 'file', path: abs, append: true };
          if (red.sourceFd === 2) fd2 = dest;
          else fd1 = dest;
        } else if (red.type === '&>') {
          this.vfs.writeFileSync(abs, '');
          this._emitVfsMutation('create', abs);
          const dest = { type: 'file', path: abs, append: true };
          fd1 = dest;
          fd2 = dest;
        }
      } else if (red.type === '>&') {
        if (red.sourceFd === 2 && red.targetFd === 1) fd2 = { ...fd1 };
        else if (red.sourceFd === 1 && red.targetFd === 2) fd1 = { ...fd2 };
      }
    }

    let finalStdout = '';
    let finalStderr = '';

    const routeChunk = (fd, text) => {
      if (!text) return;
      if (fd.type === 'stdout') {
        finalStdout += text;
        if (context.onStdout) context.onStdout(text);
      } else if (fd.type === 'stderr') {
        finalStderr += text;
        if (context.onStderr) context.onStderr(text);
      } else if (fd.type === 'file') {
        this.vfs.appendFileSync(fd.path, text);
        this._emitVfsMutation('change', fd.path);
      }
    };

    const childContext = {
      ...context,
      stdin: effectiveStdin,
      onStdout: (c) => routeChunk(fd1, c),
      onStderr: (c) => routeChunk(fd2, c)
    };

    const res = await execFn(childContext);
    return {
      ...res,
      stdout: finalStdout,
      stderr: finalStderr
    };
  }

  _formatAstNodeLabel(node) {
    if (!node) return '';
    if (node.type === 'Command') {
      const parts = [];
      for (const envVar of node.envVars || []) {
        if (envVar && envVar.token && envVar.token.raw) parts.push(envVar.token.raw);
      }
      if (node.name && node.name.raw) parts.push(node.name.raw);
      for (const arg of node.args || []) {
        if (arg && arg.raw) parts.push(arg.raw);
      }
      return parts.join(' ');
    }
    if (node.type === 'Pipeline') {
      const body = (node.commands || [])
        .map((cmd) => this._formatAstNodeLabel(cmd))
        .filter(Boolean)
        .join(' | ');
      return body ? (node.negated ? `! ${body}` : body) : '';
    }
    if (node.type === 'Logical') {
      const left = this._formatAstNodeLabel(node.left);
      const right = this._formatAstNodeLabel(node.right);
      if (left && right) return `${left} ${node.op} ${right}`;
      return left || right;
    }
    if (node.type === 'Sequence') {
      return (node.items || [])
        .map((it) => {
          const text = this._formatAstNodeLabel(it.node);
          return text ? (it.background ? `${text} &` : text) : '';
        })
        .filter(Boolean)
        .join('; ');
    }
    if (node.type === 'BraceGroup') {
      const body = this._formatAstNodeLabel(node.body);
      return body ? `{ ${body}; }` : '';
    }
    if (node.type === 'Subshell') {
      const body = this._formatAstNodeLabel(node.body);
      return body ? `(${body})` : '';
    }
    return '';
  }

  _spawnBackgroundJob(node, runContext, commandLabel) {
    const ctx = runContext || {};
    const pid = this.nextPid++;
    const jobId = this.nextJobId++;
    const jobAbortCtrl = new AbortController();
    const job: any = {
      id: jobId,
      pid,
      command: commandLabel || 'background',
      status: 'Running',
      startTime: Date.now(),
      abort: () => {
        jobAbortCtrl.abort();
      }
    };
    this.jobs.set(jobId, job);
    if (typeof this.options.onJobStart === 'function') this.options.onJobStart(job);

    // Run in background promise with its own independent AbortSignal
    this._executeAstNode(node, {
      ...ctx,
      signal: jobAbortCtrl.signal,
      env: Object.assign({}, this.env, ctx.env || {}),
      cwd: this.cwd,
      pid,
      isBackground: true
    })
      .then((res) => {
        if (job.status !== 'Terminated') {
          job.status = 'Done';
          job.exitCode = res.code;
          if (typeof this.options.onJobEnd === 'function') this.options.onJobEnd(job);
        }
      })
      .catch((err) => {
        if (job.status !== 'Terminated') {
          job.status = 'Failed';
          job.error = err;
          if (typeof this.options.onJobEnd === 'function') this.options.onJobEnd(job);
        }
      });

    const bgMsg = `[${jobId}] ${pid}\n`;
    if (ctx.onStdout) ctx.onStdout(bgMsg);
    return bgMsg;
  }

  async _executeAstNode(node, context) {
    if (!node) return { code: 0, stdout: '', stderr: '' };
    if (context.signal && context.signal.aborted) {
      return { code: 130, stdout: '', stderr: '', aborted: true };
    }

    // 1. Sequence
    if (node.type === 'Sequence') {
      let combinedStdout = '';
      let combinedStderr = '';
      let lastCode = 0;
      let controlFlow = null;

      for (const item of node.items || []) {
        if (context.signal && context.signal.aborted) {
          return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
        }
        if (item.background) {
          const bgMsg = this._spawnBackgroundJob(
            item.node,
            context,
            this._formatAstNodeLabel(item.node) || 'background'
          );
          combinedStdout += bgMsg;
          lastCode = 0;
        } else {
          const res = await this._executeAstNode(item.node, context);
          combinedStdout += res.stdout || '';
          combinedStderr += res.stderr || '';
          lastCode = res.code !== undefined ? res.code : 0;
          this.env['?'] = String(lastCode);
          if (context.env) context.env['?'] = String(lastCode);
          if (res.controlFlow) {
            controlFlow = res.controlFlow;
            break;
          }
          if (res.aborted || (context.signal && context.signal.aborted)) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
        }
      }
      return { code: lastCode, stdout: combinedStdout, stderr: combinedStderr, controlFlow };
    }

    // 2. Logical (&&, ||)
    if (node.type === 'Logical') {
      const leftRes = await this._executeAstNode(node.left, context);
      if (leftRes.aborted || (context.signal && context.signal.aborted)) {
        return { ...leftRes, code: 130, aborted: true };
      }
      if (leftRes.controlFlow) return leftRes;
      if (node.op === '&&') {
        if (leftRes.code === 0) {
          const nextContext = {
            ...context,
            cwd: this.cwd,
            env: Object.assign({}, this.env)
          };
          const rightRes = await this._executeAstNode(node.right, nextContext);
          return {
            code: rightRes.code,
            stdout: (leftRes.stdout || '') + (rightRes.stdout || ''),
            stderr: (leftRes.stderr || '') + (rightRes.stderr || ''),
            controlFlow: rightRes.controlFlow,
            aborted: rightRes.aborted
          };
        }
        return leftRes;
      } else if (node.op === '||') {
        if (leftRes.code !== 0) {
          const nextContext = {
            ...context,
            cwd: this.cwd,
            env: Object.assign({}, this.env)
          };
          const rightRes = await this._executeAstNode(node.right, nextContext);
          return {
            code: rightRes.code,
            stdout: (leftRes.stdout || '') + (rightRes.stdout || ''),
            stderr: (leftRes.stderr || '') + (rightRes.stderr || ''),
            controlFlow: rightRes.controlFlow,
            aborted: rightRes.aborted
          };
        }
        return leftRes;
      }
    }

    // 3. Pipeline (|)
    if (node.type === 'Pipeline') {
      return this._executePipeline(node, context);
    }

    // 4. Command
    if (node.type === 'Command') {
      return this._executeSimpleCommand(node, context);
    }

    // 5. FunctionDef
    if (node.type === 'FunctionDef') {
      if (!this.functions) this.functions = {};
      this.functions[node.name] = node;
      return { code: 0, stdout: '', stderr: '' };
    }

    // 6. For loop
    if (node.type === 'For') {
      return this._executeWithRedirects(node.redirects, context, async (innerCtx) => {
        let combinedStdout = '';
        let combinedStderr = '';
        let lastCode = 0;
        const wordItems = [];
        if (node.items) {
          for (const itemTok of node.items) {
            const expanded = await this.evaluateWordToArgs(itemTok, innerCtx.env);
            wordItems.push(...expanded);
          }
        } else {
          wordItems.push(...(innerCtx.positionalArgs || []));
        }

        let loopIter = 0;
        for (const val of wordItems) {
          if (++loopIter % 250 === 0 && typeof setTimeout === 'function') {
            await new Promise((r) => setTimeout(r, 0));
          }
          if (innerCtx.signal && innerCtx.signal.aborted) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          innerCtx.env[node.varName] = val;
          this.env[node.varName] = val;
          const stepRes = await this._executeAstNode(node.body, innerCtx);
          combinedStdout += stepRes.stdout || '';
          combinedStderr += stepRes.stderr || '';
          lastCode = stepRes.code !== undefined ? stepRes.code : 0;
          this.env['?'] = String(lastCode);
          if (innerCtx.env) innerCtx.env['?'] = String(lastCode);
          if (stepRes.aborted || (innerCtx.signal && innerCtx.signal.aborted)) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          if (stepRes.controlFlow) {
            if (stepRes.controlFlow.type === 'break') {
              const count = stepRes.controlFlow.count || 1;
              if (count > 1) {
                return {
                  code: lastCode,
                  stdout: combinedStdout,
                  stderr: combinedStderr,
                  controlFlow: { type: 'break', count: count - 1 }
                };
              }
              break;
            } else if (stepRes.controlFlow.type === 'continue') {
              const count = stepRes.controlFlow.count || 1;
              if (count > 1) {
                return {
                  code: lastCode,
                  stdout: combinedStdout,
                  stderr: combinedStderr,
                  controlFlow: { type: 'continue', count: count - 1 }
                };
              }
              continue;
            } else {
              return {
                code: lastCode,
                stdout: combinedStdout,
                stderr: combinedStderr,
                controlFlow: stepRes.controlFlow
              };
            }
          }
        }
        return { code: lastCode, stdout: combinedStdout, stderr: combinedStderr };
      });
    }

    // 7. While & Until loops
    if (node.type === 'While' || node.type === 'Until') {
      return this._executeWithRedirects(node.redirects, context, async (innerCtx) => {
        const isWhile = node.type === 'While';
        let combinedStdout = '';
        let combinedStderr = '';
        let lastCode = 0;

        let loopIter = 0;
        while (true) {
          if (++loopIter % 250 === 0 && typeof setTimeout === 'function') {
            await new Promise((r) => setTimeout(r, 0));
          }
          if (innerCtx.signal && innerCtx.signal.aborted) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          const condRes = await this._executeAstNode(node.cond, innerCtx);
          combinedStdout += condRes.stdout || '';
          combinedStderr += condRes.stderr || '';
          if (condRes.aborted || (innerCtx.signal && innerCtx.signal.aborted)) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          if (condRes.controlFlow) {
            return {
              code: condRes.code,
              stdout: combinedStdout,
              stderr: combinedStderr,
              controlFlow: condRes.controlFlow
            };
          }
          const condSuccess = condRes.code === 0;
          if (isWhile ? !condSuccess : condSuccess) {
            break;
          }
          if (innerCtx.signal && innerCtx.signal.aborted) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          const bodyRes = await this._executeAstNode(node.body, innerCtx);
          combinedStdout += bodyRes.stdout || '';
          combinedStderr += bodyRes.stderr || '';
          lastCode = bodyRes.code !== undefined ? bodyRes.code : 0;
          this.env['?'] = String(lastCode);
          if (innerCtx.env) innerCtx.env['?'] = String(lastCode);
          if (bodyRes.aborted || (innerCtx.signal && innerCtx.signal.aborted)) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          if (bodyRes.controlFlow) {
            if (bodyRes.controlFlow.type === 'break') {
              const count = bodyRes.controlFlow.count || 1;
              if (count > 1) {
                return {
                  code: lastCode,
                  stdout: combinedStdout,
                  stderr: combinedStderr,
                  controlFlow: { type: 'break', count: count - 1 }
                };
              }
              break;
            } else if (bodyRes.controlFlow.type === 'continue') {
              const count = bodyRes.controlFlow.count || 1;
              if (count > 1) {
                return {
                  code: lastCode,
                  stdout: combinedStdout,
                  stderr: combinedStderr,
                  controlFlow: { type: 'continue', count: count - 1 }
                };
              }
              continue;
            } else {
              return {
                code: lastCode,
                stdout: combinedStdout,
                stderr: combinedStderr,
                controlFlow: bodyRes.controlFlow
              };
            }
          }
        }
        return { code: lastCode, stdout: combinedStdout, stderr: combinedStderr };
      });
    }

    // 8. If conditional
    if (node.type === 'If') {
      return this._executeWithRedirects(node.redirects, context, async (innerCtx) => {
        let combinedStdout = '';
        let combinedStderr = '';
        for (const branch of node.branches || []) {
          if (innerCtx.signal && innerCtx.signal.aborted) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          const condRes = await this._executeAstNode(branch.cond, innerCtx);
          combinedStdout += condRes.stdout || '';
          combinedStderr += condRes.stderr || '';
          if (condRes.aborted || (innerCtx.signal && innerCtx.signal.aborted)) {
            return { code: 130, stdout: combinedStdout, stderr: combinedStderr, aborted: true };
          }
          if (condRes.code === 0) {
            const bodyRes = await this._executeAstNode(branch.body, innerCtx);
            combinedStdout += bodyRes.stdout || '';
            combinedStderr += bodyRes.stderr || '';
            return {
              code: bodyRes.code,
              stdout: combinedStdout,
              stderr: combinedStderr,
              controlFlow: bodyRes.controlFlow,
              aborted: bodyRes.aborted
            };
          }
        }
        if (node.elseBody) {
          const elseRes = await this._executeAstNode(node.elseBody, innerCtx);
          combinedStdout += elseRes.stdout || '';
          combinedStderr += elseRes.stderr || '';
          return {
            code: elseRes.code,
            stdout: combinedStdout,
            stderr: combinedStderr,
            controlFlow: elseRes.controlFlow,
            aborted: elseRes.aborted
          };
        }
        return { code: 0, stdout: combinedStdout, stderr: combinedStderr };
      });
    }

    // 9. Brace Group
    if (node.type === 'BraceGroup') {
      return this._executeWithRedirects(node.redirects, context, (innerCtx) => {
        return this._executeAstNode(node.body, innerCtx);
      });
    }

    // 10. Subshell
    if (node.type === 'Subshell') {
      return this._executeWithRedirects(node.redirects, context, async (innerCtx) => {
        const subShell = this._createChildShell(Object.assign({}, this.env, innerCtx.env || {}));
        subShell.cwd = innerCtx.cwd || this.cwd;
        const subContext = {
          ...innerCtx,
          env: Object.assign({}, this.env, innerCtx.env || {}),
          cwd: subShell.cwd
        };
        return subShell._executeAstNode(node.body, subContext);
      });
    }

    // 11. Case statement
    if (node.type === 'Case') {
      return this._executeWithRedirects(node.redirects, context, async (innerCtx) => {
        const targetWord = await this.evaluateWord(node.word, innerCtx.env);
        for (const clause of node.clauses || []) {
          let matched = false;
          for (const patTok of clause.patterns || []) {
            const patStr = await this.evaluateWord(patTok, innerCtx.env);
            if (
              patStr === '*' ||
              patStr === targetWord ||
              matchGlobLinear(targetWord, patStr, { isPath: false })
            ) {
              matched = true;
              break;
            }
          }
          if (matched) {
            return this._executeAstNode(clause.body, innerCtx);
          }
        }
        return { code: 0, stdout: '', stderr: '' };
      });
    }

    return { code: 0, stdout: '', stderr: '' };
  }

  async _executePipeline(pipelineNode, context) {
    const commands = pipelineNode.commands || [];
    let currentStdin = context.stdin || '';
    let combinedStderr = '';
    let lastResult: any = { code: 0, stdout: '', stderr: '' };
    const isolateSubshells = commands.length > 1;
    const parentCwd = this.cwd;

    for (let i = 0; i < commands.length; i++) {
      if (context.signal && context.signal.aborted) {
        return {
          code: 130,
          stdout: lastResult.stdout || '',
          stderr: combinedStderr,
          aborted: true
        };
      }

      const cmd = commands[i];
      const isLast = i === commands.length - 1;

      const cmdContext = {
        ...context,
        stdin: currentStdin,
        // Only forward to external onStdout if it's the last command and not redirected
        onStdout: isLast ? context.onStdout : null,
        onStderr: context.onStderr
      };

      let res;
      if (isolateSubshells) {
        const stageEnv = Object.assign({}, this.env, context.env || {});
        const stageShell = this._createChildShell(stageEnv);
        stageShell.cwd = context.cwd || parentCwd;
        stageShell.functions = Object.assign({}, this.functions || {});
        res = await stageShell._executeAstNode(cmd, {
          ...cmdContext,
          cwd: stageShell.cwd,
          env: Object.assign({}, stageEnv)
        });
        if (this.vfs && typeof this.vfs._setCwd === 'function') {
          this.vfs._setCwd(parentCwd);
        }
      } else {
        res = await this._executeAstNode(cmd, cmdContext);
      }

      currentStdin = res.stdout || '';
      combinedStderr += res.stderr || '';
      lastResult = res;

      if (res.aborted || (context.signal && context.signal.aborted)) {
        return {
          code: 130,
          stdout: lastResult.stdout || '',
          stderr: combinedStderr,
          aborted: true
        };
      }
    }

    let finalCode = lastResult.code !== undefined ? lastResult.code : 0;
    if (pipelineNode.negated && !lastResult.aborted) {
      finalCode = finalCode === 0 ? 1 : 0;
    }

    return {
      code: finalCode,
      stdout: lastResult.stdout || '',
      stderr: combinedStderr,
      controlFlow: lastResult.controlFlow,
      aborted: Boolean(lastResult.aborted || (context.signal && context.signal.aborted))
    };
  }

  async _executeSimpleCommand(cmdNode, context) {
    // 1. Process local environment assignments
    const cmdEnv = Object.assign({}, this.env, context.env);
    for (const envAssign of cmdNode.envVars) {
      const val = await this.evaluateWord(envAssign.token, cmdEnv);
      const eqIdx = val.indexOf('=');
      if (eqIdx !== -1) {
        const k = val.slice(0, eqIdx);
        const v = val.slice(eqIdx + 1);
        cmdEnv[k] = v;
        if (!cmdNode.name) {
          this.env[k] = v; // persistent if assignment-only
          context.env[k] = v;
        }
      }
    }

    if (!cmdNode.name) {
      Object.assign(context.env, this.env);
      return { code: 0, stdout: '', stderr: '' };
    }

    // 2. Evaluate command name and arguments
    const cmdName = await this.evaluateWord(cmdNode.name, cmdEnv);
    const args = [];
    for (const argToken of cmdNode.args) {
      const expanded = await this.evaluateWordToArgs(argToken, cmdEnv);
      args.push(...expanded);
    }

    // 3. Built-in flow control & POSIX special builtins
    if (cmdName === ':') {
      Object.assign(this.env, cmdEnv);
      Object.assign(context.env, cmdEnv);
      return { code: 0, stdout: '', stderr: '' };
    }
    if (cmdName === 'exit') {
      const rawCode = args.length > 0 ? parseInt(args[0], 10) : parseInt(this.env['?'] || '0', 10);
      const code = Number.isNaN(rawCode) ? 2 : ((rawCode % 256) + 256) % 256;
      return { code, stdout: '', stderr: '', controlFlow: { type: 'exit', code } };
    }
    if (cmdName === '[[') {
      return this._evaluateDoubleBracket(args);
    }
    if (cmdName === 'break') {
      const count = parseInt(args[0], 10) || 1;
      return { code: 0, stdout: '', stderr: '', controlFlow: { type: 'break', count } };
    }
    if (cmdName === 'continue') {
      const count = parseInt(args[0], 10) || 1;
      return { code: 0, stdout: '', stderr: '', controlFlow: { type: 'continue', count } };
    }
    if (cmdName === 'return') {
      const code = parseInt(args[0], 10) || 0;
      return { code, stdout: '', stderr: '', controlFlow: { type: 'return', code } };
    }

    if (context.signal && context.signal.aborted) {
      return { code: 130, stdout: '', stderr: '', aborted: true };
    }

    // 4. Process input redirection (<, 0<, <<, <<-, <<<)
    let effectiveStdin = context.stdin || '';
    for (const red of cmdNode.redirects) {
      if (red.type === '<' || red.type === '<<' || red.type === '<<<') {
        const inRes = await this._resolveInputRedirect(red, cmdEnv);
        if (inRes && !inRes.ok) return inRes.error;
        if (inRes && inRes.ok) effectiveStdin = inRes.stdin;
      }
    }

    // 5. Validate output redirections and setup file descriptors
    let fd1 = { type: 'stdout' };
    let fd2 = { type: 'stderr' };

    for (const red of cmdNode.redirects) {
      if (red.type === '<' || red.type === '<<' || red.type === '<<<') continue;
      if (red.type === '>' || red.type === '>>' || red.type === '&>') {
        const target = await this.evaluateWord(red.target, cmdEnv);
        const abs = this.resolvePath(target);
        const parentDir = PosixPath.dirname(abs);
        if (!this.vfs.existsSync(parentDir)) {
          return { code: 1, stdout: '', stderr: `shell: ${target}: No such file or directory\n` };
        }
        const parentSt = this.vfs.statSync(parentDir);
        if (!parentSt.isDirectory()) {
          return { code: 1, stdout: '', stderr: `shell: ${target}: Not a directory\n` };
        }
        if (this.vfs.existsSync(abs) && this.vfs.statSync(abs).isDirectory()) {
          return { code: 1, stdout: '', stderr: `shell: ${target}: Is a directory\n` };
        }

        if (red.type === '>') {
          this.vfs.writeFileSync(abs, '');
          this._emitVfsMutation('create', abs);
          const dest = { type: 'file', path: abs, append: true };
          if (red.sourceFd === 2) {
            fd2 = dest;
          } else {
            fd1 = dest;
          }
        } else if (red.type === '>>') {
          if (!this.vfs.existsSync(abs)) {
            this.vfs.writeFileSync(abs, '');
            this._emitVfsMutation('create', abs);
          }
          const dest = { type: 'file', path: abs, append: true };
          if (red.sourceFd === 2) {
            fd2 = dest;
          } else {
            fd1 = dest;
          }
        } else if (red.type === '&>') {
          this.vfs.writeFileSync(abs, '');
          this._emitVfsMutation('create', abs);
          const dest = { type: 'file', path: abs, append: true };
          fd1 = dest;
          fd2 = dest;
        }
      } else if (red.type === '>&') {
        if (red.sourceFd === 2 && red.targetFd === 1) {
          fd2 = { ...fd1 };
        } else if (red.sourceFd === 1 && red.targetFd === 2) {
          fd1 = { ...fd2 };
        }
      }
    }

    // 6. Setup output routing with stream tracking
    let stdoutOut = '';
    let stderrOut = '';
    let streamedStdoutBytes = 0;
    let streamedStderrBytes = 0;

    const routeOutput = (fd, text, isStreamChunk = false) => {
      if (!text) return;
      if (fd.type === 'stdout') {
        stdoutOut += text;
        if (isStreamChunk && context.onStdout) context.onStdout(text);
      } else if (fd.type === 'stderr') {
        stderrOut += text;
        if (isStreamChunk && context.onStderr) context.onStderr(text);
      } else if (fd.type === 'file') {
        this.vfs.appendFileSync(fd.path, text);
        this._emitVfsMutation('change', fd.path);
      }
    };

    const cmdCtx = {
      vfs: this.vfs,
      shell: this,
      portTable: this.portTable,
      cwd: this.cwd,
      env: cmdEnv,
      stdin: effectiveStdin,
      pid: context.pid || 1000,
      isBackground: Boolean(context.isBackground),
      resolvePath: (p) => this.resolvePath(p),
      emitMutation: (type, p) => this._emitVfsMutation(type, p),
      signal: context.signal,
      onRequestStdin:
        (typeof context.onRequestStdin === 'function' ? context.onRequestStdin : null) ||
        (this.options && typeof this.options.onRequestStdin === 'function'
          ? this.options.onRequestStdin
          : undefined),
      onStdout: (chunk) => {
        if (!chunk) return;
        streamedStdoutBytes += chunk.length;
        routeOutput(fd1, chunk, true);
      },
      onStderr: (chunk) => {
        if (!chunk) return;
        streamedStderrBytes += chunk.length;
        routeOutput(fd2, chunk, true);
      }
    };

    // 7. Command execution dispatch
    let res;
    const resolvedPathBin =
      !(this.functions && this.functions[cmdName]) && !this.commands[cmdName]
        ? this._resolvePathBinary(cmdName)
        : null;
    if (this.functions && this.functions[cmdName]) {
      const fnDef = this.functions[cmdName];
      const fnEnv = Object.assign({}, cmdEnv);
      args.forEach((a, i) => {
        fnEnv[String(i + 1)] = a;
      });
      fnEnv['#'] = String(args.length);
      fnEnv['@'] = args.join(' ');
      fnEnv['*'] = args.join(' ');
      const fnRes = await this._executeAstNode(fnDef.body, {
        ...context,
        env: fnEnv,
        positionalArgs: args
      });
      res = {
        code: fnRes.controlFlow?.type === 'return' ? fnRes.controlFlow.code : fnRes.code || 0,
        stdout: fnRes.stdout || '',
        stderr: fnRes.stderr || ''
      };
    } else if (this.commands[cmdName]) {
      res = await this.commands[cmdName](args, cmdCtx);
      if (cmdName === 'export' || cmdName === 'unset' || cmdName === 'cd' || cmdName === 'read') {
        for (const k of Object.keys(context.env)) {
          if (/^(\d+|#|@|\*)$/.test(k)) continue;
          if (!(k in this.env)) delete context.env[k];
        }
        Object.assign(context.env, this.env);
        context.cwd = this.cwd;
      }
    } else if (resolvedPathBin) {
      const shimSrc = String(this.vfs.readFileSync(resolvedPathBin, 'utf8') || '');
      const execMatch = shimSrc.match(/exec\s+node\s+"([^"]+)"/);
      if (execMatch && execMatch[1]) {
        res = await this.commands.node([execMatch[1], ...args], cmdCtx);
      } else {
        res = await this.commands.node([resolvedPathBin, ...args], cmdCtx);
      }
    } else if (
      (cmdName.startsWith('./') || cmdName.startsWith('../') || cmdName.startsWith('/')) &&
      this.vfs.existsSync(this.resolvePath(cmdName))
    ) {
      const absBin = this.resolvePath(cmdName);
      const st = this.vfs.statSync(absBin);
      if (st && st.isDirectory()) {
        res = { code: 126, stdout: '', stderr: `shell: ${cmdName}: Is a directory\n` };
      } else if (hasVirtualRuntime()) {
        let rawData = null;
        try {
          rawData =
            typeof this.vfs._getRawFileBytes === 'function'
              ? this.vfs._getRawFileBytes(absBin) || this.vfs.readFileSync(absBin)
              : this.vfs.readFileSync(absBin);
        } catch (err) {
          _shellLogger.debug('Failed to read binary', err);
        }
        const isWasmMagic =
          (rawData instanceof Uint8Array &&
            rawData.length >= 4 &&
            rawData[0] === 0x00 &&
            rawData[1] === 0x61 &&
            rawData[2] === 0x73 &&
            rawData[3] === 0x6d) ||
          (typeof rawData === 'string' && rawData.startsWith('\0asm'));
        const runFn = isWasmMagic
          ? executeInVirtualRuntime
          : (rOpts) => executeJsInShellRuntime(rOpts, cmdCtx);
        const runRes = await runFn({
          mode: 'run',
          entry: absBin,
          wasmBinary: isWasmMagic && rawData instanceof Uint8Array ? rawData : undefined,
          argv: [cmdName, ...args],
          stdin: effectiveStdin,
          env: cmdEnv,
          cwd: this.cwd,
          vfs: this.vfs,
          activePortTable: this.portTable,
          pid: cmdCtx.pid,
          isBackground: cmdCtx.isBackground,
          onRequestStdin: cmdCtx.onRequestStdin,
          onStdout: cmdCtx.onStdout,
          onStderr: cmdCtx.onStderr,
          signal: context.signal
        });
        res = {
          code: runRes.ok ? 0 : runRes.exitCode || 1,
          stdout: runRes.stdout || '',
          stderr: runRes.stderr || ''
        };
      } else {
        res = { code: 126, stdout: '', stderr: `shell: ${cmdName}: cannot execute binary file\n` };
      }
    } else if (DIRECT_DEV_TOOL_RE.test(cmdName)) {
      // A native dev server (vite/ng/astro/…) typed directly. It cannot run in
      // this runtime — whether or not it was installed — so route it to the
      // built-in preview server rather than reporting a misleading "command
      // not found".
      const fb = await tryDevScriptFallback(cmdName, [cmdName, ...args].join(' '), cmdCtx, {
        force: true
      });
      res = fb || { code: 127, stdout: '', stderr: `shell: ${cmdName}: command not found\n` };
    } else if (typeof this.options.onProcessSpawn === 'function') {
      const spawned = await this.options.onProcessSpawn(cmdName, args, {
        cwd: this.cwd,
        env: cmdEnv,
        stdin: effectiveStdin,
        onStdout: cmdCtx.onStdout,
        onStderr: cmdCtx.onStderr,
        signal: context.signal
      });
      if (spawned !== undefined && spawned !== null) {
        res = spawned;
      } else {
        res = { code: 127, stdout: '', stderr: `shell: ${cmdName}: command not found\n` };
      }
    } else {
      res = { code: 127, stdout: '', stderr: `shell: ${cmdName}: command not found\n` };
    }

    if (!res) res = { code: 0, stdout: '', stderr: '' };

    // Route any remaining unstreamed output
    if (res.stdout) {
      if (res.alreadyStreamed) {
        stdoutOut = res.stdout;
      } else if (streamedStdoutBytes > 0) {
        if (res.stdout.length > streamedStdoutBytes) {
          routeOutput(fd1, res.stdout.slice(streamedStdoutBytes), true);
        }
      } else {
        routeOutput(fd1, res.stdout, false);
        if (context.onStdout && stdoutOut) context.onStdout(stdoutOut);
      }
    }
    if (res.stderr) {
      if (streamedStderrBytes > 0) {
        if (res.stderr.length > streamedStderrBytes) {
          routeOutput(fd2, res.stderr.slice(streamedStderrBytes), true);
        }
      } else {
        routeOutput(fd2, res.stderr, false);
        if (context.onStderr && stderrOut) context.onStderr(stderrOut);
      }
    }

    return {
      code: res.code !== undefined ? res.code : 0,
      stdout: stdoutOut,
      stderr: stderrOut,
      controlFlow: res.controlFlow,
      aborted: res.aborted || (context.signal && context.signal.aborted)
    };
  }

  async installPackages(pkgSpecs, opts: any = {}) {
    const specs = Array.isArray(pkgSpecs) ? pkgSpecs : [pkgSpecs];
    const ctx = {
      vfs: this.vfs,
      cwd: this.cwd || '/workspace',
      shell: this,
      env: this.env,
      emitMutation: typeof opts.emitMutation === 'function' ? opts.emitMutation : undefined
    };
    return await installPackageBatch(specs, ctx, {
      onLine: typeof opts.onLine === 'function' ? opts.onLine : null,
      dev: Boolean(opts.dev),
      deferManifestWrite: Boolean(opts.deferManifestWrite),
      strict: opts.strict !== false,
      replaceExisting: Boolean(opts.replaceExisting)
    });
  }

  uninstallPackage(pkgName, opts: any = {}) {
    const name = String(pkgName || '').trim();
    if (!name) return { ok: false, name: '' };
    const ctx = {
      vfs: this.vfs,
      cwd: this.cwd || '/workspace',
      shell: this,
      env: this.env,
      emitMutation: typeof opts.emitMutation === 'function' ? opts.emitMutation : undefined
    };
    uninstallPackage(name, ctx);
    return { ok: true, name };
  }
}

function createPosixShell(options: any = {}) {
  return new PosixShell(options);
}

const CodeLabShell = {
  createPosixShell,
  parseShellCommand,
  tokenizeShell,
  PosixShell,
  COREUTILS,
  PosixPath,
  expandGlob,
  createVirtualPortTable,
  parseGitHubRepoUrl,
  cloneGitHubRepository,
  GitHubCloneError,
  setGitHubToken,
  getGitHubToken,
  clearGitHubToken,
  hasGitHubToken,
  classifyGitHubApiResponse,
  fetchGitHubRemote,
  pullGitHubRemote,
  pushGitHubRemote,
  createGitHubPullRequest
};

export {
  createPosixShell,
  parseShellCommand,
  tokenizeShell,
  PosixShell,
  COREUTILS,
  PosixPath,
  expandGlob,
  createVirtualPortTable,
  parseGitHubRepoUrl,
  cloneGitHubRepository,
  GitHubCloneError,
  setGitHubToken,
  getGitHubToken,
  clearGitHubToken,
  hasGitHubToken,
  classifyGitHubApiResponse,
  fetchGitHubRemote,
  pullGitHubRemote,
  pushGitHubRemote,
  createGitHubPullRequest,
  CodeLabShell
};

export default CodeLabShell;
