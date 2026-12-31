/**
 * Shared npm package specifier validation and canonical CDN URL boundary checks.
 */

export interface NormalizeVersionRangeOptions {
  stripRangePrefix?: boolean;
}

export interface NormalizedVersionRangeResult {
  readonly ok: boolean;
  readonly range: string | null;
}

export interface NormalizeSubpathOptions {
  allowLeadingDotSlash?: boolean;
}

export interface CdnPackageUrlOptions {
  base: string;
  pkgName: string;
  version?: string | null;
  exactVersion?: boolean;
  subpath?: string | null;
  suffix?: string | null;
  allowedOrigins?: readonly string[];
}

export interface NpmSpecHelpers {
  readonly DEFAULT_ALLOWED_CDN_ORIGINS: readonly string[];
  isValidNpmPackageName(name: unknown): boolean;
  isValidResolvedNpmVersion(version: unknown): boolean;
  isValidNpmVersionRange(range: unknown): boolean;
  normalizeNpmVersionRange(
    rawRange: unknown,
    options?: NormalizeVersionRangeOptions
  ): NormalizedVersionRangeResult;
  normalizeNpmSubpath(subpath: unknown, options?: NormalizeSubpathOptions): string | null;
  isValidNpmSubpath(subpath: unknown): boolean;
  buildCdnPackageUrl(options: CdnPackageUrlOptions): string | null;
}

export function createNpmSpecHelpers(): NpmSpecHelpers {
  const DEFAULT_ALLOWED_CDN_ORIGINS: readonly string[] = Object.freeze([
    'https://cdn.jsdelivr.net',
    'https://unpkg.com',
    'https://esm.sh'
  ]);
  const CTRL_RE = /[\x00-\x1f\x7f]/;
  const CTRL_OR_WS_RE = /[\x00-\x1f\x7f\s]/;
  const BAD_VER_RE = /[\/\\?#%@]/;
  const BAD_SUB_RE = /[\\?#%]/;
  const PKG_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
  const SEMVER_RE =
    /^\d+(?:\.\d+){1,2}(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
  const COMP_RE =
    /^(?:>=|<=|[<>^~=])?v?(?:\d+|x|X|\*)(?:\.(?:\d+|x|X|\*)(?:\.(?:\d+|x|X|\*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)?)?$/;
  const TAG_RE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
  const RANGE_PREFIX_RE = /^(?:>=|<=|[\^~><=v])+/;

  function isValidNpmPackageName(name: unknown): boolean {
    return (
      typeof name === 'string' &&
      name.length > 0 &&
      name.length <= 214 &&
      !CTRL_OR_WS_RE.test(name) &&
      !name.includes('..') &&
      !BAD_SUB_RE.test(name) &&
      PKG_RE.test(name)
    );
  }

  function isValidResolvedNpmVersion(version: unknown): boolean {
    return (
      typeof version === 'string' &&
      version.length > 0 &&
      version.length <= 128 &&
      !CTRL_OR_WS_RE.test(version) &&
      !version.includes('..') &&
      !BAD_VER_RE.test(version) &&
      SEMVER_RE.test(version)
    );
  }

  function isValidNpmVersionRange(range: unknown): boolean {
    return (
      typeof range === 'string' &&
      range.length > 0 &&
      range.length <= 128 &&
      !CTRL_OR_WS_RE.test(range) &&
      !range.includes('..') &&
      !BAD_VER_RE.test(range) &&
      (COMP_RE.test(range) || TAG_RE.test(range))
    );
  }

  function normalizeNpmVersionRange(
    rawRange: unknown,
    options?: NormalizeVersionRangeOptions
  ): NormalizedVersionRangeResult {
    const strip = Boolean(options && options.stripRangePrefix);
    if (rawRange === null || rawRange === undefined) return { ok: true, range: null };
    if (typeof rawRange !== 'string' || CTRL_RE.test(rawRange)) return { ok: false, range: null };
    const s = rawRange.trim().replace(/([<>^~=])\s+(?=[v\d*xX])/g, '$1');
    if (!s || s === '*' || s === 'latest') return { ok: true, range: null };
    if (s.length > 128 || s.includes('..') || BAD_VER_RE.test(s)) return { ok: false, range: null };

    let tok: string | null = null;
    if (!/\s/.test(s) && !s.includes('||')) {
      if (!isValidNpmVersionRange(s)) return { ok: false, range: null };
      if (!strip) return { ok: true, range: s };
      if (TAG_RE.test(s)) return { ok: true, range: s === 'latest' ? null : s };
      tok = s;
    } else {
      const branches = s.split('||').map((b) => b.trim());
      if (branches.some((b) => !b)) return { ok: false, range: null };
      for (const b of branches) {
        const toks = b.split(/\s+/);
        if (!toks.length || toks.some((t) => !COMP_RE.test(t))) return { ok: false, range: null };
        tok = toks[0];
      }
    }
    if (!tok) return { ok: false, range: null };
    const out = strip ? tok.replace(RANGE_PREFIX_RE, '') : tok;
    if (!out || out === '*') return { ok: true, range: null };
    return isValidNpmVersionRange(out) ? { ok: true, range: out } : { ok: false, range: null };
  }

  function normalizeNpmSubpath(subpath: unknown, options?: NormalizeSubpathOptions): string | null {
    if (
      typeof subpath !== 'string' ||
      !subpath ||
      subpath.length > 512 ||
      CTRL_OR_WS_RE.test(subpath) ||
      BAD_SUB_RE.test(subpath)
    ) {
      return null;
    }
    let raw = subpath;
    if (options && options.allowLeadingDotSlash) {
      while (raw.startsWith('./')) raw = raw.slice(2);
    }
    if (!raw || raw.startsWith('/') || raw.endsWith('/')) return null;
    const segs = raw.split('/');
    for (const seg of segs) {
      if (!seg || seg === '.' || seg === '..') return null;
    }
    return segs.join('/');
  }

  function isValidNpmSubpath(subpath: unknown): boolean {
    return normalizeNpmSubpath(subpath) !== null;
  }

  function buildCdnPackageUrl(opts: CdnPackageUrlOptions): string | null {
    if (!opts || typeof opts !== 'object' || typeof opts.base !== 'string' || !opts.base) {
      return null;
    }
    const allowed = opts.allowedOrigins || DEFAULT_ALLOWED_CDN_ORIGINS;
    let baseUrl: URL;
    try {
      baseUrl = new URL(opts.base);
    } catch (_e) {
      return null;
    }
    if (
      baseUrl.protocol !== 'https:' ||
      !allowed.includes(baseUrl.origin) ||
      baseUrl.search ||
      baseUrl.hash ||
      !isValidNpmPackageName(opts.pkgName)
    ) {
      return null;
    }

    let ver: string | null = null;
    if (opts.version) {
      const ok = opts.exactVersion
        ? isValidResolvedNpmVersion(opts.version)
        : isValidNpmVersionRange(opts.version);
      if (!ok) return null;
      ver = opts.version;
    }
    let sub: string | null = null;
    if (opts.subpath) {
      sub = normalizeNpmSubpath(opts.subpath);
      if (!sub) return null;
    }
    let suf: string | null = null;
    if (opts.suffix) {
      suf = normalizeNpmSubpath(opts.suffix);
      if (!suf) return null;
    }

    const prefix = `${baseUrl.pathname.replace(/\/+$/, '')}/`;
    const pkgSeg = ver ? `${opts.pkgName}@${ver}` : opts.pkgName;
    const segs = [pkgSeg];
    if (sub) segs.push(sub);
    if (suf) segs.push(suf);
    const candidate = `${baseUrl.origin}${prefix}${segs.join('/')}`;

    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch (_e) {
      return null;
    }
    if (
      parsed.origin !== baseUrl.origin ||
      !parsed.pathname.startsWith(prefix) ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname.includes('..') ||
      /%2e|%2f/i.test(parsed.pathname)
    ) {
      return null;
    }
    let decodedRel: string;
    try {
      decodedRel = decodeURIComponent(parsed.pathname.slice(prefix.length));
    } catch (_e) {
      return null;
    }
    if (decodedRel !== pkgSeg && !decodedRel.startsWith(`${pkgSeg}/`)) return null;
    return candidate;
  }

  return {
    DEFAULT_ALLOWED_CDN_ORIGINS,
    isValidNpmPackageName,
    isValidResolvedNpmVersion,
    isValidNpmVersionRange,
    normalizeNpmVersionRange,
    normalizeNpmSubpath,
    isValidNpmSubpath,
    buildCdnPackageUrl
  };
}

const _h = createNpmSpecHelpers();
export const DEFAULT_ALLOWED_CDN_ORIGINS = _h.DEFAULT_ALLOWED_CDN_ORIGINS;
export const isValidNpmPackageName = _h.isValidNpmPackageName;
export const isValidResolvedNpmVersion = _h.isValidResolvedNpmVersion;
export const isValidNpmVersionRange = _h.isValidNpmVersionRange;
export const normalizeNpmVersionRange = _h.normalizeNpmVersionRange;
export const normalizeNpmSubpath = _h.normalizeNpmSubpath;
export const isValidNpmSubpath = _h.isValidNpmSubpath;
export const buildCdnPackageUrl = _h.buildCdnPackageUrl;
