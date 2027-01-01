#!/usr/bin/env node
'use strict';

/**
 * Unified zero-dependency HTTP server for the browser and VS Code E2E Playwright suites.
 *
 * Routes:
 *   - GET /healthz    -> 200 JSON readiness probe `{"ok":true,"port":<port>}`
 *   - GET /           -> Serves `tests/browser/fixtures/index.html`
 *   - GET /workbench  -> Full-viewport (100vw x 100vh) standalone CodeLab SDK host
 *                        supporting ?labId=, ?blank=1, ?empty=1, ?lang=, ?mode=,
 *                        ?persist=0|1, ?theme=, ?git=1, ?nomount=1
 *   - GET /cloud-ide  -> Serves built `examples/cloud-ide/dist/index.html` when present
 *                        and at least as fresh as `src/pages/index.astro` (unless `?_source=astro`);
 *                        otherwise strips YAML frontmatter & `is:inline`/`is:global` from `index.astro`
 *   - Static assets   -> `/tests/*`, `/dist/*`, `/packages/*`, `/examples/*` from repo root FIRST;
 *                        `/_astro/*`, `/fonts/*`, `/favicon.svg`, `/preview-sw.js` cascading across
 *                        `examples/cloud-ide/dist/` -> `examples/cloud-ide/public/` -> repo root,
 *                        with clean 204 fallback for missing `/favicon.ico`, `/favicon.svg`, `/fonts/*`.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const CLOUD_IDE_DIR = path.join(ROOT, 'examples', 'cloud-ide');
const CLOUD_IDE_DIST = path.join(CLOUD_IDE_DIR, 'dist');
const CLOUD_IDE_PUBLIC = path.join(CLOUD_IDE_DIR, 'public');
const CLOUD_IDE_DIST_INDEX = path.join(CLOUD_IDE_DIST, 'index.html');
const CLOUD_IDE_DIST_404 = path.join(CLOUD_IDE_DIST, '404.html');
const CLOUD_IDE_ASTRO_INDEX = path.join(CLOUD_IDE_DIR, 'src', 'pages', 'index.astro');
const CLOUD_IDE_ASTRO_404 = path.join(CLOUD_IDE_DIR, 'src', 'pages', '404.astro');
const CLOUD_IDE_GITHUB_ROUTING = path.join(CLOUD_IDE_DIR, 'src', 'lib', 'github-routing.js');

const HOST = process.env.HOST || process.env.VSCODE_E2E_HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || process.env.VSCODE_E2E_PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8'
};

const WORKBENCH_HTML = `<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>code-lab VS Code E2E Workbench</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/dist/code-lab.css" />
    <link rel="stylesheet" href="/dist/code-lab-sql.css" />
    <style>
      @font-face {
        font-family: "Geist";
        font-style: normal;
        font-weight: 100 900;
        font-display: swap;
        src: url("/fonts/geist-latin.woff2") format("woff2");
      }
      @font-face {
        font-family: "Geist Mono";
        font-style: normal;
        font-weight: 100 900;
        font-display: swap;
        src: url("/fonts/geist-mono-latin.woff2") format("woff2");
      }
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        background: #0f0f10;
        font-family: "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
      }
      #app {
        width: 100vw;
        height: 100vh;
        overflow: hidden;
      }
      #app .codelab {
        width: 100%;
        height: 100%;
        max-height: none;
        border: none;
        border-radius: 0;
      }
    </style>
  </head>
  <body>
    <div id="app"></div>
    <script src="/dist/code-lab.js"></script>
    <script src="/dist/code-lab-sql.umd.js"></script>
    <script src="/dist/extensions/typescript.js"></script>
    <script src="/dist/extensions/python.js"></script>
    <script src="/dist/extensions/cpp.js"></script>
    <script src="/dist/extensions/guided-lab.js"></script>
    <script>
      (function () {
        const params = new URLSearchParams(window.location.search);
        const themeParam = params.get('theme') || 'dark';
        document.documentElement.setAttribute('data-theme', themeParam);

        function getDefaultExtensions() {
          return [
            window.CodeLabTypeScript && (window.CodeLabTypeScript.typescriptExtension || window.CodeLabTypeScript.default),
            window.CodeLabPython && (window.CodeLabPython.pythonExtension || window.CodeLabPython.default),
            window.CodeLabCpp && (window.CodeLabCpp.cppExtension || window.CodeLabCpp.default)
          ].filter(Boolean);
        }

        function buildOptionsFromQuery(overrides) {
          const isBlank = params.get('blank') === '1';
          const isEmpty = params.get('empty') === '1';
          const isSqlSingle = params.get('sqlSingle') === '1';
          const lang = params.get('lang') || (isSqlSingle ? 'sql' : 'js');
          const mode = params.get('mode') || (isSqlSingle ? 'guided' : 'sandbox');
          const persistParam = params.get('persist');
          const persistState = persistParam === '0' || persistParam === 'false' ? false : true;
          const labId = params.get('labId') || (isBlank ? 'blank-workspace' : 'vscode-e2e-lab');

          let defaultFiles;
          if (isEmpty || isBlank) {
            defaultFiles = {};
          } else if (lang === 'py') {
            defaultFiles = {
              'main.py': 'def greet(name: str) -> str:\\n    return f"Hello, {name}"\\n\\nprint(greet("code-lab"))\\n'
            };
          } else if (lang === 'cpp') {
            defaultFiles = {
              'main.cpp': '#include <iostream>\\nint main() { std::cout << "Hello C++\\\\n"; return 0; }\\n'
            };
          } else if (lang === 'ts') {
            defaultFiles = {
              'index.ts': 'export const label: string = "code-lab";\\nconsole.log(label);\\n'
            };
          } else if (lang === 'sql') {
            defaultFiles = isSqlSingle
              ? { 'query.sql': 'SELECT 1 AS ok;\\n' }
              : {
                  'schema.sql': 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);\\nINSERT INTO users (id, name) VALUES (1, \\'Ada\\');\\n',
                  'query.sql': 'SELECT id, name FROM users;\\n'
                };
          } else {
            defaultFiles = {
              'index.js': 'const msg = "hello from code-lab";\\nconsole.log(msg);\\n',
              'src/utils.js': 'module.exports = { add: (a, b) => a + b };\\n'
            };
          }

          if (params.get('git') === '1' && !isEmpty && !isBlank) {
            defaultFiles['.git/HEAD'] = 'ref: refs/heads/main\\n';
          }

          const baseOptions = {
            labId,
            title: params.get('title') || 'code-lab',
            mode,
            lang,
            language: lang,
            theme: themeParam,
            persistState,
            showExplorer: !isSqlSingle,
            extensions: getDefaultExtensions(),
            files: defaultFiles
          };

          if (mode === 'guided') {
            baseOptions.hasGuidedLab = true;
            baseOptions.steps = [
              { id: 'step-1', title: 'Step 1', instructions: 'Implement the starter module.' },
              { id: 'step-2', title: 'Step 2', instructions: 'Verify output in terminal.' }
            ];
          }

          return Object.assign(baseOptions, overrides || {});
        }

        window.__codelabTest = {
          ide: null,
          mount(customOptions) {
            const el = document.getElementById('app');
            const opts = customOptions ? Object.assign(buildOptionsFromQuery(), customOptions) : buildOptionsFromQuery();
            const ide = window.CodeLab.mount(el, opts);
            window.__codelabTest.ide = ide;
            window.__codelabIde = ide;
            return ide;
          },
          unmount() {
            const el = document.getElementById('app');
            window.CodeLab.unmount(el);
            window.__codelabTest.ide = null;
            window.__codelabIde = null;
          }
        };

        if (params.get('nomount') !== '1') {
          window.__codelabTest.mount();
        }
      })();
    </script>
  </body>
</html>`;

function extractHtmlFromAstro(astroSource) {
  const withoutFrontmatter = astroSource.replace(/^\uFEFF?\s*---[\s\S]*?---\r?\n?/, '');
  const withInlinedRouting = withoutFrontmatter.replace(
    /<script(?:\s+is:inline)?\s+set:html=\{githubRoutingScript\}\s*><\/script>/g,
    () => {
      const routingCode = fs.readFileSync(CLOUD_IDE_GITHUB_ROUTING, 'utf8');
      return `<script>${routingCode}</script>`;
    }
  );
  return withInlinedRouting.replace(/\s+is:(?:inline|global)(?:=(?:"[^"]*"|'[^']*'))?/g, '');
}

function serveCloudIdePage(reqUrl, res, { distPath, astroPath, statusCode = 200 }) {
  const parsed = new URL(reqUrl, `http://${HOST}:${PORT}`);
  const forceAstroFallback = parsed.searchParams.get('_source') === 'astro';

  let distStat = null;
  let astroStat = null;
  let routingStat = null;
  try {
    distStat = fs.statSync(distPath);
  } catch (_) {
    distStat = null;
  }
  try {
    astroStat = fs.statSync(astroPath);
  } catch (_) {
    astroStat = null;
  }
  try {
    routingStat = fs.statSync(CLOUD_IDE_GITHUB_ROUTING);
  } catch (_) {
    routingStat = null;
  }

  const latestSourceMtime = Math.max(
    astroStat ? astroStat.mtimeMs : 0,
    routingStat ? routingStat.mtimeMs : 0
  );

  const useBuiltDist = Boolean(
    !forceAstroFallback && distStat && distStat.isFile() && distStat.mtimeMs >= latestSourceMtime
  );

  if (useBuiltDist) {
    const html = fs.readFileSync(distPath, 'utf8');
    res.writeHead(statusCode, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Cloud-Ide-Source': 'astro-dist'
    });
    res.end(html);
    return;
  }

  if (astroStat && astroStat.isFile()) {
    const rawAstro = fs.readFileSync(astroPath, 'utf8');
    const html = extractHtmlFromAstro(rawAstro);
    res.writeHead(statusCode, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Cloud-Ide-Source': 'astro-fallback'
    });
    res.end(html);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Cloud IDE page not found in dist/ or src/pages/');
}

function serveCloudIdeIndex(reqUrl, res) {
  serveCloudIdePage(reqUrl, res, {
    distPath: CLOUD_IDE_DIST_INDEX,
    astroPath: CLOUD_IDE_ASTRO_INDEX,
    statusCode: 200
  });
}

function serveCloudIde404(reqUrl, res) {
  serveCloudIdePage(reqUrl, res, {
    distPath: CLOUD_IDE_DIST_404,
    astroPath: CLOUD_IDE_ASTRO_404,
    statusCode: 404
  });
}

function safeJoin(baseDir, relPathname) {
  const cleanRel = relPathname.replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function resolveStaticCandidates(pathname) {
  const rel = pathname.endsWith('/') ? pathname + 'index.html' : pathname;

  if (
    rel.startsWith('/tests/') ||
    rel.startsWith('/dist/') ||
    rel.startsWith('/packages/') ||
    rel.startsWith('/examples/')
  ) {
    return [
      safeJoin(ROOT, rel),
      safeJoin(CLOUD_IDE_DIST, rel),
      safeJoin(CLOUD_IDE_PUBLIC, rel)
    ].filter(Boolean);
  }

  return [
    safeJoin(CLOUD_IDE_DIST, rel),
    safeJoin(CLOUD_IDE_PUBLIC, rel),
    safeJoin(ROOT, rel)
  ].filter(Boolean);
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '/';
  let pathname = '/';
  try {
    pathname = decodeURIComponent(rawUrl.split('?')[0].split('#')[0]);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Bad Request');
    return;
  }

  if (pathname === '/healthz') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ ok: true, port: PORT }));
    return;
  }

  if (pathname === '/workbench' || pathname === '/workbench/') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(WORKBENCH_HTML);
    return;
  }

  if (
    pathname === '/cloud-ide' ||
    pathname === '/cloud-ide/' ||
    pathname === '/cloud-ide/index.html' ||
    pathname === '/code-lab' ||
    pathname === '/code-lab/' ||
    pathname === '/code-lab/index.html' ||
    pathname === '/github' ||
    pathname.startsWith('/github/') ||
    pathname === '/github.com' ||
    pathname.startsWith('/github.com/') ||
    pathname === '/cloud-ide/github' ||
    pathname.startsWith('/cloud-ide/github/') ||
    pathname === '/cloud-ide/github.com' ||
    pathname.startsWith('/cloud-ide/github.com/')
  ) {
    serveCloudIdeIndex(rawUrl, res);
    return;
  }

  if (
    pathname === '/code-lab/github' ||
    pathname.startsWith('/code-lab/github/') ||
    pathname === '/code-lab/github.com' ||
    pathname.startsWith('/code-lab/github.com/')
  ) {
    serveCloudIde404(rawUrl, res);
    return;
  }

  let normalizedPath = pathname === '/' ? '/tests/browser/fixtures/index.html' : pathname;
  if (normalizedPath.startsWith('/cloud-ide/')) {
    normalizedPath = normalizedPath.slice('/cloud-ide'.length);
  } else if (normalizedPath.startsWith('/code-lab/')) {
    normalizedPath = normalizedPath.slice('/code-lab'.length);
  }

  const candidates = resolveStaticCandidates(normalizedPath);
  if (candidates.length === 0) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
    return;
  }

  for (const candidate of candidates) {
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) {
        const data = fs.readFileSync(candidate);
        const type = MIME[path.extname(candidate).toLowerCase()] || 'application/octet-stream';
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
        if (range && (range[1] || range[2])) {
          const size = data.length;
          const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          if (start > end || start >= size) {
            res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
            return;
          }
          res.writeHead(206, {
            'Content-Type': type,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': end - start + 1,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff'
          });
          res.end(data.subarray(start, end + 1));
          return;
        }
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Type': type,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(data);
        return;
      }
    } catch (_) {
      // Try next candidate directory
    }
  }

  if (
    normalizedPath === '/favicon.ico' ||
    normalizedPath === '/favicon.svg' ||
    normalizedPath.startsWith('/fonts/')
  ) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Not found: ${pathname}`);
});

server.listen(PORT, HOST, () => {
  console.log(`browser test server: http://${HOST}:${PORT}/tests/browser/fixtures/`);
});
