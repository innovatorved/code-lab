/**
 * @innovatorved/code-lab — Shared POSIX Path & Glob Utilities
 * ============================================================================
 * Bundled as `CodeLabPath` into the full and standalone shell bundles so
 * classic scripts reuse the single canonical `PosixPath`, `globToRegExp`, and
 * `matchesGlob` implementations from `@code-lab/core`.
 */

import {
  PosixPath,
  globToRegExp,
  matchesGlob,
  type GlobToRegExpOptions
} from '../packages/core/src/path';

export { PosixPath, globToRegExp, matchesGlob, type GlobToRegExpOptions };

const _pathNamespace = {
  PosixPath,
  globToRegExp,
  matchesGlob
};

const _globalRoot =
  typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : null;
if (_globalRoot && !_globalRoot.CodeLabPath) {
  _globalRoot.CodeLabPath = _pathNamespace;
}

export default _pathNamespace;
