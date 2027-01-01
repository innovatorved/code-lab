/**
 * @innovatorved/code-lab — Shared POSIX Path & Glob Utilities
 * ============================================================================
 * Bundled as `CodeLabPath` into the full and standalone shell bundles so
 * classic scripts reuse the single canonical `PosixPath`, `globToRegExp`, and
 * `matchesGlob` implementations from `@code-lab/core`.
 */

import {
  PosixPath,
  WORKSPACE_ROOT,
  normalizeWorkspacePath,
  globToRegExp,
  matchGlobLinear,
  matchesGlob,
  type GlobToRegExpOptions,
  type MatchGlobLinearOptions,
  type NormalizeWorkspacePathOptions
} from '../packages/core/src/path';

export {
  PosixPath,
  WORKSPACE_ROOT,
  normalizeWorkspacePath,
  globToRegExp,
  matchGlobLinear,
  matchesGlob,
  type GlobToRegExpOptions,
  type MatchGlobLinearOptions,
  type NormalizeWorkspacePathOptions
};

const _pathNamespace = {
  PosixPath,
  WORKSPACE_ROOT,
  normalizeWorkspacePath,
  globToRegExp,
  matchGlobLinear,
  matchesGlob
};

const _globalRoot = globalThis as Record<string, unknown>;
if (!_globalRoot.CodeLabPath) {
  _globalRoot.CodeLabPath = _pathNamespace;
}

export default _pathNamespace;
