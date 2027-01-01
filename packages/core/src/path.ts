/**
 * @code-lab/core — Pure POSIX path and glob matching utilities (zero Node/DOM deps).
 */

export const PosixPath = {
  isAbsolute(filePath: string): boolean {
    return filePath.startsWith('/');
  },

  normalize(filePath: string): string {
    if (!filePath) return '.';
    const isAbs = filePath.startsWith('/');
    const parts = filePath.split('/');
    const stack: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (stack.length > 0 && stack[stack.length - 1] !== '..') {
          stack.pop();
        } else if (!isAbs) {
          stack.push('..');
        }
      } else {
        stack.push(part);
      }
    }
    const joined = stack.join('/');
    if (isAbs) return '/' + joined;
    return joined || '.';
  },

  join(...segments: string[]): string {
    const filtered = segments.filter((s) => s.length > 0);
    if (filtered.length === 0) return '.';
    return PosixPath.normalize(filtered.join('/'));
  },

  dirname(filePath: string): string {
    const norm = PosixPath.normalize(filePath);
    if (norm === '/') return '/';
    const idx = norm.lastIndexOf('/');
    if (idx === -1) return '.';
    if (idx === 0) return '/';
    return norm.slice(0, idx);
  },

  basename(filePath: string, suffix?: string): string {
    const norm = PosixPath.normalize(filePath);
    if (norm === '/') return '/';
    const idx = norm.lastIndexOf('/');
    const base = idx === -1 ? norm : norm.slice(idx + 1);
    if (suffix && base.endsWith(suffix)) {
      return base.slice(0, base.length - suffix.length);
    }
    return base;
  },

  extname(filePath: string): string {
    const base = PosixPath.basename(filePath);
    const idx = base.lastIndexOf('.');
    if (idx <= 0) return '';
    return base.slice(idx);
  },

  relative(from: string, to: string): string {
    const a = PosixPath.normalize(from).replace(/^\/+/, '').split('/').filter(Boolean);
    const b = PosixPath.normalize(to).replace(/^\/+/, '').split('/').filter(Boolean);
    let common = 0;
    while (common < a.length && common < b.length && a[common] === b[common]) {
      common++;
    }
    const up = new Array<string>(a.length - common).fill('..');
    const down = b.slice(common);
    return [...up, ...down].join('/') || '.';
  }
};

export const WORKSPACE_ROOT = '/workspace';

const FORBIDDEN_WORKSPACE_PATH_SEGMENTS = new Set(['..', '__proto__', 'constructor', 'prototype']);

export interface NormalizeWorkspacePathOptions {
  /** When true, `/workspace` itself is allowed (e.g. for directory checks). Default: false. */
  allowRoot?: boolean;
}

/**
 * Validates and canonicalizes a worker/host VFS path so it is strictly confined
 * to `/workspace` (or `/workspace/` when `allowRoot` is false).
 *
 * Rejects non-strings, empty strings, NUL bytes, non-absolute paths, raw `..`
 * traversal segments, and prototype-polluting segments (`__proto__`,
 * `constructor`, `prototype`), then normalizes via `PosixPath.normalize`.
 */
export function normalizeWorkspacePath(
  rawPath: unknown,
  options: NormalizeWorkspacePathOptions = {}
): string | null {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return null;
  }
  if (rawPath.includes('\0') || !rawPath.startsWith('/')) {
    return null;
  }
  const rawSegments = rawPath.split('/');
  for (let i = 0; i < rawSegments.length; i++) {
    if (FORBIDDEN_WORKSPACE_PATH_SEGMENTS.has(rawSegments[i])) {
      return null;
    }
  }
  const normalized = PosixPath.normalize(rawPath);
  if (normalized === WORKSPACE_ROOT) {
    return options.allowRoot ? WORKSPACE_ROOT : null;
  }
  if (!normalized.startsWith(`${WORKSPACE_ROOT}/`)) {
    return null;
  }
  return normalized;
}

export const MAX_GLOB_PATTERN_LENGTH = 2048;
const MAX_REGEX_WILDCARDS = 8;

type GlobToken =
  | { kind: 'globstar-dir' }
  | { kind: 'globstar' }
  | { kind: 'star' }
  | { kind: 'question' }
  | { kind: 'literal'; value: string };

/**
 * Normalizes a glob pattern by collapsing redundant consecutive wildcards
 * (e.g., repeated stars and repeated globstar directory segments).
 */
export function normalizeGlobPattern(pattern: string): string {
  return pattern
    .replace(/\*{3,}/g, '**')
    .replace(/(?:\*\*\/)+/g, '**/')
    .replace(/\*\*\/\*\*(?!\/)/g, '**');
}

export interface MatchGlobLinearOptions {
  /** When true (default), `*` and `?` do not cross `/` and `**\/` matches zero or more path segments. */
  isPath?: boolean;
}

/**
 * Matches a string or POSIX path against a glob pattern in bounded O(N * T) time
 * using iterative dynamic programming (zero regex backtracking).
 * Self-contained (zero outer closures) so it can also run in Web Workers.
 */
export function matchGlobLinear(
  targetPath: string,
  pattern: string,
  options: MatchGlobLinearOptions = {}
): boolean {
  if (pattern.length > 2048) {
    return false;
  }

  const isPath = options.isPath ?? true;
  const normalized = isPath
    ? pattern
        .replace(/\*{3,}/g, '**')
        .replace(/(?:\*\*\/)+/g, '**/')
        .replace(/\*\*\/\*\*(?!\/)/g, '**')
    : pattern.replace(/\*{2,}/g, '*');
  if (normalized === targetPath) return true;
  if (isPath ? normalized === '**' : normalized === '*') return true;

  const tokens: GlobToken[] = [];
  let literalBuf = '';
  const flushLiteral = (): void => {
    if (literalBuf.length > 0) {
      tokens.push({ kind: 'literal', value: literalBuf });
      literalBuf = '';
    }
  };
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      flushLiteral();
      if (!isPath) {
        tokens.push({ kind: 'globstar' });
        i += 1;
        while (i < normalized.length && normalized[i] === '*') {
          i += 1;
        }
      } else if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          tokens.push({ kind: 'globstar-dir' });
          i += 3;
        } else {
          tokens.push({ kind: 'globstar' });
          i += 2;
        }
      } else {
        tokens.push({ kind: 'star' });
        i += 1;
      }
    } else if (ch === '?') {
      flushLiteral();
      tokens.push({ kind: 'question' });
      i += 1;
    } else {
      literalBuf += ch;
      i += 1;
    }
    if (tokens.length > 256) {
      return false;
    }
  }
  flushLiteral();
  if (tokens.length > 256) return false;

  const n = targetPath.length;
  let prev = new Uint8Array(n + 1);
  let next = new Uint8Array(n + 1);
  prev[0] = 1;

  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    next.fill(0);
    let anyReachable = false;

    if (tok.kind === 'globstar-dir') {
      // Equivalent to `(?:.*/)?`: matches empty string or any prefix ending in `/`
      let seen = false;
      for (let k = 0; k <= n; k++) {
        if (k > 0 && targetPath[k - 1] === '/' && seen) {
          next[k] = 1;
          anyReachable = true;
        }
        if (prev[k] === 1) {
          next[k] = 1;
          seen = true;
          anyReachable = true;
        }
      }
    } else if (tok.kind === 'globstar') {
      // Equivalent to `.*`: matches zero or more of any character
      let seen = false;
      for (let k = 0; k <= n; k++) {
        if (prev[k] === 1) {
          seen = true;
        }
        if (seen) {
          next[k] = 1;
          anyReachable = true;
        }
      }
    } else if (tok.kind === 'star') {
      // Equivalent to `[^/]*`: matches zero or more non-`/` characters
      let active = false;
      for (let k = 0; k <= n; k++) {
        if (k > 0 && targetPath[k - 1] === '/') {
          active = false;
        }
        if (prev[k] === 1) {
          active = true;
        }
        if (active) {
          next[k] = 1;
          anyReachable = true;
        }
      }
    } else if (tok.kind === 'question') {
      // Matches a single non-`/` character in path mode, or any single character in non-path mode
      for (let k = 1; k <= n; k++) {
        if (prev[k - 1] === 1 && (!isPath || targetPath[k - 1] !== '/')) {
          next[k] = 1;
          anyReachable = true;
        }
      }
    } else {
      // Literal substring match (regex metacharacters matched literally)
      const lit = tok.value;
      const litLen = lit.length;
      const limit = n - litLen;
      for (let k = 0; k <= limit; k++) {
        if (prev[k] === 1 && targetPath.startsWith(lit, k)) {
          next[k + litLen] = 1;
          anyReachable = true;
        }
      }
    }

    if (!anyReachable) {
      return false;
    }
    const tmp = prev;
    prev = next;
    next = tmp;
  }

  return prev[n] === 1;
}

export interface GlobToRegExpOptions {
  /** When true (default), `*` and `?` do not cross `/` and `**\/` matches zero or more path segments. */
  isPath?: boolean;
  /** When true, `[...]` bracket character classes (including `[!...]`) are compiled into regex classes. Default: false. */
  characterClasses?: boolean;
}

export function globToRegExp(pattern: string, options: GlobToRegExpOptions = {}): RegExp {
  if (pattern.length > MAX_GLOB_PATTERN_LENGTH) {
    return /(?!)/;
  }
  const isPath = options.isPath ?? true;
  const characterClasses = options.characterClasses ?? false;
  const normalized = normalizeGlobPattern(pattern);
  let regex = '^';
  let wildcards = 0;
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      wildcards++;
      if (wildcards > MAX_REGEX_WILDCARDS) {
        return /(?!)/;
      }
      if (isPath) {
        if (normalized[i + 1] === '*') {
          if (normalized[i + 2] === '/') {
            regex += '(?:.*/)?';
            i += 3;
            continue;
          }
          regex += '.*';
          i += 2;
          continue;
        }
        regex += '[^/]*';
        i++;
        continue;
      }
      if (normalized[i + 1] === '*') {
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '.*';
      i++;
      continue;
    }
    if (ch === '?') {
      regex += isPath ? '[^/]' : '.';
      i++;
      continue;
    }
    if (ch === '[' && characterClasses) {
      const close = normalized.indexOf(']', i + 1);
      if (close !== -1) {
        let inner = normalized.slice(i + 1, close);
        if (inner.startsWith('!')) {
          inner = '^' + inner.slice(1);
        }
        regex += '[' + inner + ']';
        i = close + 1;
        continue;
      }
      regex += '\\[';
      i++;
      continue;
    }
    if ('\\^$.|+()[]{}'.includes(ch)) {
      regex += '\\' + ch;
    } else {
      regex += ch;
    }
    i++;
  }
  regex += '$';
  return new RegExp(regex);
}

export function matchesGlob(targetPath: string, pattern: string): boolean {
  const cleanTarget = targetPath
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  const cleanPattern = pattern
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  return matchGlobLinear(cleanTarget, cleanPattern);
}
