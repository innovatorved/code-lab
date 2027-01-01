(function (root) {
  'use strict';

  var FALLBACK_STORAGE_KEY = 'codelab:gh-route-fallback';
  var GITHUB_ROUTE_PATH_RE = /^(.*?)\/(github|github\.com)(?:\/(.*))?$/i;

  function normalizeBasePrefix(prefix) {
    if (!prefix || typeof prefix !== 'string') return '';
    var trimmed = prefix.trim().replace(/\/+$/g, '');
    if (!trimmed || trimmed === '/') return '';
    return trimmed.charAt(0) === '/' ? trimmed : '/' + trimmed;
  }

  function buildRootPath(basePrefix) {
    var normalized = normalizeBasePrefix(basePrefix);
    return normalized ? normalized + '/' : '/';
  }

  function matchGitHubRoutePath(pathname) {
    if (typeof pathname !== 'string') return null;
    var rawPath = pathname || '/';
    var match = rawPath.match(GITHUB_ROUTE_PATH_RE);
    if (!match) return null;
    var basePrefix = normalizeBasePrefix(match[1] || '');
    var routeMarker = match[2] || 'github';
    var rawTail = (match[3] || '').replace(/^\/+|\/+$/g, '');
    return {
      basePrefix: basePrefix,
      routeMarker: routeMarker,
      rawTail: rawTail
    };
  }

  function parseGitHubRepoSpec(input, externalParser) {
    if (!input || typeof input !== 'string') return null;
    if (typeof externalParser === 'function') {
      return externalParser(input);
    }
    var cleaned = input
      .trim()
      .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
      .replace(/^\/+|\/+$/g, '');
    var segs = cleaned.split('/').filter(Boolean);
    if (segs.length < 2) return null;
    var owner = segs[0];
    var repo = segs[1].replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !repo || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      return null;
    }
    var branch = null;
    var commitSha = null;
    var pullNumber = null;
    var subpath = null;
    if (segs.length > 2) {
      var kind = segs[2];
      if (kind === 'tree' || kind === 'blob') {
        if (segs.length < 4 || !segs[3]) return null;
        branch = segs[3];
        subpath = segs.length > 4 ? segs.slice(4).join('/') : null;
      } else if (kind === 'commit') {
        if (segs.length !== 4 || !/^[0-9a-fA-F]{4,40}$/.test(segs[3])) return null;
        commitSha = segs[3];
      } else if (kind === 'pull') {
        if (segs.length < 4 || !/^\d+$/.test(segs[3])) return null;
        if (segs.length > 5 || (segs.length === 5 && !/^(?:files|commits|checks)$/.test(segs[4]))) {
          return null;
        }
        pullNumber = Number(segs[3]);
      } else {
        return null;
      }
    }
    return {
      owner: owner,
      repo: repo,
      branch: branch,
      commitSha: commitSha,
      pullNumber: pullNumber,
      subpath: subpath,
      fullName: owner + '/' + repo
    };
  }

  function buildGitHubCanonicalTail(parsed, rawTail) {
    if (!parsed || !parsed.owner || !parsed.repo) return '';
    var base = parsed.owner + '/' + parsed.repo;
    if (rawTail) {
      var parts = String(rawTail)
        .replace(/^\/+|\/+$/g, '')
        .split('/')
        .filter(Boolean);
      if (parts.length > 2 && /^(?:tree|blob|commit|pull)$/i.test(parts[2])) {
        return base + '/' + parts.slice(2).join('/');
      }
    }
    if (parsed.commitSha) return base + '/commit/' + parsed.commitSha;
    if (parsed.pullNumber) return base + '/pull/' + parsed.pullNumber;
    if (parsed.branch && parsed.subpath)
      return base + '/tree/' + parsed.branch + '/' + parsed.subpath;
    if (parsed.branch) return base + '/tree/' + parsed.branch;
    return base;
  }

  function buildCanonicalGitHubPath(basePrefix, canonicalTail) {
    var normalized = normalizeBasePrefix(basePrefix);
    var tail = String(canonicalTail || '').replace(/^\/+|\/+$/g, '');
    return normalized + '/github' + (tail ? '/' + tail : '');
  }

  function parseGitHubRoutePath(pathname, externalParser) {
    var rawPath = String(pathname || '/');
    var matched = matchGitHubRoutePath(rawPath);
    if (!matched) {
      return { isGitHubRoute: false, valid: false, basePrefix: '' };
    }
    var basePrefix = matched.basePrefix;
    var rawTail = matched.rawTail;
    if (!rawTail) {
      return { isGitHubRoute: true, valid: false, rawTail: '', basePrefix: basePrefix };
    }
    var candidateUrl = 'https://github.com/' + rawTail;
    var parsed = parseGitHubRepoSpec(candidateUrl, externalParser);
    if (!parsed) {
      return { isGitHubRoute: true, valid: false, rawTail: rawTail, basePrefix: basePrefix };
    }
    var canonicalTail = buildGitHubCanonicalTail(parsed, rawTail);
    var hasExtraSegments = canonicalTail !== parsed.owner + '/' + parsed.repo;
    return {
      isGitHubRoute: true,
      valid: true,
      parsed: parsed,
      rawTail: rawTail,
      basePrefix: basePrefix,
      canonicalPath: buildCanonicalGitHubPath(basePrefix, canonicalTail),
      targetRepo: hasExtraSegments
        ? 'https://github.com/' + canonicalTail
        : parsed.owner + '/' + parsed.repo
    };
  }

  function validateFallbackTarget(rawTarget) {
    if (typeof rawTarget !== 'string' || !rawTarget) {
      return { valid: false };
    }
    if (/[\r\n\0]/.test(rawTarget)) {
      return { valid: false };
    }
    if (
      rawTarget.charAt(0) !== '/' ||
      rawTarget.charAt(1) === '/' ||
      rawTarget.charAt(1) === '\\'
    ) {
      return { valid: false };
    }
    var hashIdx = rawTarget.indexOf('#');
    var beforeHash = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
    var hash = hashIdx >= 0 ? rawTarget.slice(hashIdx) : '';
    var queryIdx = beforeHash.indexOf('?');
    var pathname = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
    var search = queryIdx >= 0 ? beforeHash.slice(queryIdx) : '';

    if (
      !pathname ||
      pathname.charAt(0) !== '/' ||
      pathname.charAt(1) === '/' ||
      pathname.indexOf('\\') !== -1 ||
      pathname.indexOf('://') !== -1
    ) {
      return { valid: false };
    }

    if (typeof URL === 'function') {
      try {
        var resolved = new URL(rawTarget, 'https://codelab.invalid');
        if (resolved.origin !== 'https://codelab.invalid') {
          return { valid: false };
        }
      } catch (err) {
        void err;
        return { valid: false };
      }
    }

    var matched = matchGitHubRoutePath(pathname);
    if (!matched) {
      return { valid: false };
    }

    return {
      valid: true,
      pathname: pathname,
      search: search,
      hash: hash,
      fullPath: pathname + search + hash,
      basePrefix: matched.basePrefix,
      rawTail: matched.rawTail
    };
  }

  function build404FallbackPlan(locationLike) {
    var pathname =
      (locationLike && typeof locationLike.pathname === 'string' && locationLike.pathname) || '/';
    var search = locationLike && typeof locationLike.search === 'string' ? locationLike.search : '';
    var hash = locationLike && typeof locationLike.hash === 'string' ? locationLike.hash : '';
    if (
      /^\/[\/\\]/.test(pathname) ||
      pathname.indexOf('\\') !== -1 ||
      pathname.indexOf('://') !== -1
    ) {
      return { matched: false };
    }
    var matched = matchGitHubRoutePath(pathname);
    if (!matched) {
      return { matched: false };
    }
    var basePrefix = matched.basePrefix;
    if (
      basePrefix &&
      (/^\/[\/\\]/.test(basePrefix) ||
        basePrefix.indexOf('\\') !== -1 ||
        basePrefix.indexOf('://') !== -1)
    ) {
      return { matched: false };
    }
    var rootUrl = buildRootPath(basePrefix);
    var fallbackValue = pathname + search + hash;

    var params = new URLSearchParams(search);
    if (matched.rawTail) {
      params.set('repo', 'https://github.com/' + matched.rawTail);
    }
    var queryStr = params.toString();
    var noStorageRedirectUrl = rootUrl + (queryStr ? '?' + queryStr : '') + hash;

    var origin =
      locationLike && typeof locationLike.origin === 'string' ? locationLike.origin : '';
    if (origin && typeof URL === 'function') {
      try {
        if (
          new URL(rootUrl, origin).origin !== origin ||
          new URL(noStorageRedirectUrl, origin).origin !== origin
        ) {
          return { matched: false };
        }
      } catch (err) {
        void err;
        return { matched: false };
      }
    }

    return {
      matched: true,
      basePrefix: basePrefix,
      rawTail: matched.rawTail,
      rootUrl: rootUrl,
      fallbackValue: fallbackValue,
      noStorageRedirectUrl: noStorageRedirectUrl
    };
  }

  function restoreFallbackPath(storage, historyObj) {
    if (
      !storage ||
      typeof storage.getItem !== 'function' ||
      !historyObj ||
      typeof historyObj.replaceState !== 'function'
    ) {
      return null;
    }
    try {
      var savedPath = storage.getItem(FALLBACK_STORAGE_KEY);
      if (!savedPath) return null;
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(FALLBACK_STORAGE_KEY);
      }
      var validated = validateFallbackTarget(savedPath);
      if (!validated.valid) return null;
      historyObj.replaceState({}, '', validated.fullPath);
      return validated;
    } catch (err) {
      void err;
      return null;
    }
  }

  function computeReplacedUrl(currentHref, nextParams, externalParser) {
    var url = new URL(currentHref);
    url.searchParams.delete('demo');
    url.searchParams.delete('repo');
    url.searchParams.delete('blank');
    url.searchParams.delete('empty');
    url.searchParams.delete('workspace');
    url.searchParams.delete('labId');
    if (/^#?(?:codelab|snapshot)=/.test(url.hash || '')) {
      url.hash = '';
    }

    var curPath = url.pathname || '/';
    var isRootHost = curPath === '/' || curPath === '/index.html';
    var ghMatch = matchGitHubRoutePath(curPath);
    var repoValue = nextParams && typeof nextParams === 'object' ? nextParams.repo : null;
    var normalizedToGitHubPath = false;

    if (repoValue && (isRootHost || ghMatch)) {
      var parsed = parseGitHubRepoSpec(String(repoValue), externalParser);
      if (parsed && parsed.owner && parsed.repo) {
        var rawTail = String(repoValue)
          .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
          .replace(/^\/+|\/+$/g, '');
        var canonicalTail = buildGitHubCanonicalTail(parsed, rawTail);
        var activePrefix = ghMatch ? ghMatch.basePrefix : '';
        url.pathname = buildCanonicalGitHubPath(activePrefix, canonicalTail);
        normalizedToGitHubPath = true;
      }
    } else if (!repoValue && ghMatch) {
      url.pathname = buildRootPath(ghMatch.basePrefix);
    }

    if (nextParams && typeof nextParams === 'object') {
      var entries = Object.entries(nextParams);
      for (var i = 0; i < entries.length; i++) {
        var key = entries[i][0];
        var val = entries[i][1];
        if (key === 'repo' && normalizedToGitHubPath) continue;
        if (val !== null && val !== undefined && val !== '') {
          url.searchParams.set(key, String(val));
        }
      }
    }

    return url.toString();
  }

  function resolveGitHubRouteHydration(options) {
    var githubRoute = options && options.githubRoute ? options.githubRoute : null;
    var urlWorkspace = options && options.urlWorkspace ? String(options.urlWorkspace).trim() : '';
    var urlRepo = options && options.urlRepo ? String(options.urlRepo).trim() : '';
    var hasSavedWorkspace = Boolean(options && options.hasSavedWorkspace);

    if (githubRoute && githubRoute.isGitHubRoute) {
      if (!githubRoute.valid) {
        return {
          action: 'invalid-github-route',
          rawTail: githubRoute.rawTail || '',
          basePrefix: githubRoute.basePrefix || ''
        };
      }
      if (urlWorkspace && hasSavedWorkspace) {
        return {
          action: 'hydrate-workspace',
          workspaceId: urlWorkspace,
          targetRepo: githubRoute.targetRepo,
          basePrefix: githubRoute.basePrefix || ''
        };
      }
      return {
        action: 'clone-repo',
        targetRepo: githubRoute.targetRepo,
        basePrefix: githubRoute.basePrefix || ''
      };
    }

    if (urlWorkspace) {
      if (urlRepo && !hasSavedWorkspace) {
        return {
          action: 'clone-repo',
          targetRepo: urlRepo,
          basePrefix: ''
        };
      }
      return {
        action: 'hydrate-workspace',
        workspaceId: urlWorkspace,
        targetRepo: urlRepo || null,
        basePrefix: ''
      };
    }

    if (urlRepo) {
      return {
        action: 'clone-repo',
        targetRepo: urlRepo,
        basePrefix: ''
      };
    }

    return { action: 'none' };
  }

  var api = {
    FALLBACK_STORAGE_KEY: FALLBACK_STORAGE_KEY,
    GITHUB_ROUTE_PATH_RE: GITHUB_ROUTE_PATH_RE,
    normalizeBasePrefix: normalizeBasePrefix,
    buildRootPath: buildRootPath,
    matchGitHubRoutePath: matchGitHubRoutePath,
    parseGitHubRepoSpec: parseGitHubRepoSpec,
    buildGitHubCanonicalTail: buildGitHubCanonicalTail,
    buildCanonicalGitHubPath: buildCanonicalGitHubPath,
    parseGitHubRoutePath: parseGitHubRoutePath,
    validateFallbackTarget: validateFallbackTarget,
    build404FallbackPlan: build404FallbackPlan,
    restoreFallbackPath: restoreFallbackPath,
    computeReplacedUrl: computeReplacedUrl,
    resolveGitHubRouteHydration: resolveGitHubRouteHydration
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.__codelabGitHubRouting = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
