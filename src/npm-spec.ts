/**
 * @innovatorved/code-lab — Shared npm Specifier Validation & CDN URL Builder
 * ============================================================================
 * Bundled as `CodeLabNpmSpec` into the umbrella, runtime, and shell bundles so
 * classic scripts reuse a single canonical implementation from `@code-lab/core`.
 */

import {
  DEFAULT_ALLOWED_CDN_ORIGINS,
  createNpmSpecHelpers,
  isValidNpmPackageName,
  isValidResolvedNpmVersion,
  isValidNpmVersionRange,
  normalizeNpmVersionRange,
  normalizeNpmSubpath,
  isValidNpmSubpath,
  buildCdnPackageUrl,
  type NpmSpecHelpers
} from '../packages/core/src/npm-spec';

export {
  DEFAULT_ALLOWED_CDN_ORIGINS,
  createNpmSpecHelpers,
  isValidNpmPackageName,
  isValidResolvedNpmVersion,
  isValidNpmVersionRange,
  normalizeNpmVersionRange,
  normalizeNpmSubpath,
  isValidNpmSubpath,
  buildCdnPackageUrl,
  type NpmSpecHelpers
};

const _npmSpecNamespace = {
  DEFAULT_ALLOWED_CDN_ORIGINS,
  createNpmSpecHelpers,
  isValidNpmPackageName,
  isValidResolvedNpmVersion,
  isValidNpmVersionRange,
  normalizeNpmVersionRange,
  normalizeNpmSubpath,
  isValidNpmSubpath,
  buildCdnPackageUrl
};

const _globalRoot =
  typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : null;
if (_globalRoot && !_globalRoot.CodeLabNpmSpec) {
  _globalRoot.CodeLabNpmSpec = _npmSpecNamespace;
}

export default _npmSpecNamespace;
