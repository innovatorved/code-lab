#!/usr/bin/env node
'use strict';

/**
 * Static `/github/` Fallback Routing & Built-In Starter Catalog — Test Suite
 *
 * Verifies:
 *   1. `DEFAULT_WELCOME_TEMPLATES` catalog (>= 12 self-contained starters across 5 categories)
 *      exported from CJS (`dist/code-lab.js`) and ESM (`dist/code-lab.esm.js`).
 *   2. `filterWelcomeTemplates` keyword search & category filtering.
 *   3. Core workbench defaults to `DEFAULT_WELCOME_TEMPLATES` when `welcomeTemplates` is omitted,
 *      renders search & category chips + empty-state reset, and loads templates via `setFiles`.
 *   4. Explicit `welcomeTemplates: []` disables templates and preserves Walkthroughs fallback.
 *   5. Static fallback assets (`astro.config.mjs`, `public/_redirects`, `src/pages/404.astro`)
 *      and `/github/` + `/github.com/` path parsing across `/tree/`, `/blob/`, `/commit/`, `/pull/`.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { DOMEvent, localStorageStore } = require('./helpers/mock-dom');

const ROOT = path.resolve(__dirname, '..');
const CodeLab = require(path.join(ROOT, 'dist', 'code-lab.js'));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Static /github/ Fallback Routing & Built-In Starter Catalog');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('DEFAULT_WELCOME_TEMPLATES ships >= 12 self-contained starters across 5 categories', () => {
    const templates = CodeLab.DEFAULT_WELCOME_TEMPLATES;
    assert.ok(Array.isArray(templates), 'DEFAULT_WELCOME_TEMPLATES must be an array');
    assert.ok(
      templates.length >= 12,
      `Expected at least 12 built-in starters, got ${templates.length}`
    );

    const categories = new Set(templates.map((t) => t.category));
    for (const requiredCat of ['Web', 'Backend', 'Data & SQL', 'Python', 'Systems']) {
      assert.ok(categories.has(requiredCat), `Missing starter category: ${requiredCat}`);
    }

    const ids = new Set();
    for (const tpl of templates) {
      assert.ok(tpl.id && !ids.has(tpl.id), `Duplicate or missing template id: ${tpl.id}`);
      ids.add(tpl.id);
      assert.ok(tpl.title && tpl.description && tpl.badge, `Incomplete metadata on ${tpl.id}`);
      assert.ok(tpl.language && tpl.entry, `Missing language/entry on ${tpl.id}`);
      assert.ok(
        tpl.files && typeof tpl.files === 'object' && typeof tpl.files[tpl.entry] === 'string',
        `Template ${tpl.id} must define files["${tpl.entry}"]`
      );
    }

    for (const expectedId of [
      'vanilla-web',
      'react',
      'typescript',
      'vite-esm',
      'node-api',
      'python-data',
      'sql',
      'python',
      'cpp',
      'sd-cluster',
      'sd-shortener'
    ]) {
      assert.ok(ids.has(expectedId), `Expected starter id "${expectedId}" in catalog`);
    }
  });

  await test('ESM bundle exports DEFAULT_WELCOME_TEMPLATES and filterWelcomeTemplates', async () => {
    const esm = await import(pathToFileURL(path.join(ROOT, 'dist', 'code-lab.esm.js')).href);
    assert.ok(Array.isArray(esm.DEFAULT_WELCOME_TEMPLATES));
    assert.equal(esm.DEFAULT_WELCOME_TEMPLATES.length, CodeLab.DEFAULT_WELCOME_TEMPLATES.length);
    assert.equal(typeof esm.filterWelcomeTemplates, 'function');
  });

  await test('filterWelcomeTemplates filters by keyword, badge, description, and category', () => {
    const all = CodeLab.DEFAULT_WELCOME_TEMPLATES;
    assert.equal(CodeLab.filterWelcomeTemplates(all, '', 'All').length, all.length);

    const webOnly = CodeLab.filterWelcomeTemplates(all, '', 'Web');
    assert.ok(webOnly.length >= 4);
    assert.ok(webOnly.every((t) => t.category === 'Web'));

    const pySearch = CodeLab.filterWelcomeTemplates(all, 'csv', 'All');
    assert.equal(pySearch.length, 1);
    assert.equal(pySearch[0].id, 'python-data');

    const badgeSearch = CodeLab.filterWelcomeTemplates(all, 'C++20', 'Systems');
    assert.ok(badgeSearch.some((t) => t.id === 'cpp'));

    const empty = CodeLab.filterWelcomeTemplates(all, 'nonexistent-xyz-999', 'All');
    assert.equal(empty.length, 0);
  });

  await test('CodeLab.mount without welcomeTemplates renders searchable catalog and loads via setFiles', () => {
    localStorageStore.clear();
    document.body.innerHTML = '';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const wb = CodeLab.mount(container, {
      labId: 'default-catalog-mount-test',
      blank: true,
      files: {},
      entry: null,
      persistState: false
    });

    try {
      assert.equal(wb.welcomeTabOpen, true, 'welcomeTabOpen should default to true on blank mount');
      const welcomeHost = container.querySelector('#cl-welcome-host');
      assert.ok(welcomeHost, '#cl-welcome-host must exist');

      const initialCards = welcomeHost.querySelectorAll('[data-cl-action="welcome-load-template"]');
      assert.equal(
        initialCards.length,
        CodeLab.DEFAULT_WELCOME_TEMPLATES.length,
        'All built-in starter cards must render by default'
      );

      const searchInput = welcomeHost.querySelector('[data-cl-welcome-template-search]');
      assert.ok(searchInput, 'Welcome tab must render starter search input');

      // Filter by category chip
      const pyChip = welcomeHost.querySelector('[data-cl-welcome-category="Python"]');
      assert.ok(pyChip, 'Python category chip must render');
      pyChip.click();
      const pyCards = welcomeHost.querySelectorAll('[data-cl-action="welcome-load-template"]');
      assert.ok(pyCards.length >= 2, 'Python category should show Python starters');
      assert.ok(
        [...pyCards].every((c) => c.getAttribute('data-category') === 'Python'),
        'Every visible card must belong to Python category'
      );

      // Search with no matches -> empty state + reset button
      searchInput.value = 'zzzz-no-match';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      const resetBtn = welcomeHost.querySelector('[data-cl-welcome-reset-filters]');
      assert.ok(resetBtn, 'Empty-state reset button must render when no starters match');
      resetBtn.click();
      assert.equal(
        welcomeHost.querySelectorAll('[data-cl-action="welcome-load-template"]').length,
        CodeLab.DEFAULT_WELCOME_TEMPLATES.length,
        'Reset button must restore full starter catalog'
      );

      // Clicking a starter card loads its files directly via setFiles
      const vanillaCard = welcomeHost.querySelector(
        '[data-cl-action="welcome-load-template"][data-demo="vanilla-web"]'
      );
      assert.ok(vanillaCard, 'vanilla-web card must exist');
      vanillaCard.click();
      assert.equal(wb.welcomeTabOpen, false, 'Selecting a template must close Welcome tab');
      assert.ok(wb.files['index.html'], 'vanilla-web index.html must be loaded via setFiles');
      assert.ok(wb.files['app.js'], 'vanilla-web app.js must be loaded via setFiles');
      assert.equal(wb.activeFile, 'index.html', 'Entry file index.html must be opened');
    } finally {
      wb.destroy();
      document.body.innerHTML = '';
      localStorageStore.clear();
    }
  });

  await test('CodeLab.mount with welcomeTemplates: [] hides templates and shows Walkthroughs', () => {
    localStorageStore.clear();
    document.body.innerHTML = '';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const wb = CodeLab.mount(container, {
      labId: 'empty-templates-walkthrough-test',
      blank: true,
      files: {},
      entry: null,
      persistState: false,
      welcomeTemplates: []
    });

    try {
      assert.equal(
        wb.welcomeTabOpen,
        false,
        'welcomeTabOpen must be false when welcomeTemplates: []'
      );
      wb.openWelcomeTab();
      const welcomeHost = container.querySelector('#cl-welcome-host');
      assert.ok(welcomeHost, '#cl-welcome-host must exist');
      assert.equal(
        welcomeHost.querySelectorAll('[data-cl-action="welcome-load-template"]').length,
        0,
        'Zero template cards should render when welcomeTemplates: []'
      );
      assert.ok(
        welcomeHost.innerHTML.includes('Walkthroughs'),
        'Walkthroughs fallback must render when welcomeTemplates: []'
      );
    } finally {
      wb.destroy();
      document.body.innerHTML = '';
      localStorageStore.clear();
    }
  });

  await test('Static fallback routing files exist and preserve output: static', () => {
    const astroCfg = fs.readFileSync(
      path.join(ROOT, 'examples', 'cloud-ide', 'astro.config.mjs'),
      'utf8'
    );
    assert.ok(astroCfg.includes("output: 'static'"), 'astro.config.mjs must keep output: static');

    const redirects = fs.readFileSync(
      path.join(ROOT, 'examples', 'cloud-ide', 'public', '_redirects'),
      'utf8'
    );
    assert.ok(redirects.includes('/github/* /index.html 200'), '_redirects must rewrite /github/*');
    assert.ok(
      redirects.includes('/github.com/* /index.html 200'),
      '_redirects must rewrite /github.com/*'
    );

    const fallback404 = fs.readFileSync(
      path.join(ROOT, 'examples', 'cloud-ide', 'src', 'pages', '404.astro'),
      'utf8'
    );
    assert.ok(
      fallback404.includes('codelab:gh-route-fallback'),
      '404.astro must store fallback path in sessionStorage'
    );
    assert.ok(
      fallback404.includes('github') && fallback404.includes('github\\.com'),
      '404.astro must match /github/ and /github.com/ paths'
    );
  });

  await test('parseGitHubRepoUrl parses /github/ and /github.com/ path targets accurately', () => {
    const parseFromRoute = (pathname) => {
      const m = pathname.match(/^(?:\/cloud-ide)?\/(?:github|github\.com)(?:\/(.*))?$/i);
      if (!m || !m[1]) return null;
      const tail = m[1].replace(/^\/+|\/+$/g, '');
      return tail ? CodeLab.parseGitHubRepoUrl(`https://github.com/${tail}`) : null;
    };

    const basic = parseFromRoute('/github/mdn/todo-react');
    assert.equal(basic.owner, 'mdn');
    assert.equal(basic.repo, 'todo-react');

    const dotCom = parseFromRoute('/github.com/mdn/todo-react');
    assert.equal(dotCom.owner, 'mdn');
    assert.equal(dotCom.repo, 'todo-react');

    const tree = parseFromRoute('/github/owner/repo/tree/main/src/components');
    assert.equal(tree.owner, 'owner');
    assert.equal(tree.repo, 'repo');
    assert.equal(tree.branch, 'main');
    assert.equal(tree.subpath, 'src/components');

    const blob = parseFromRoute('/github/owner/repo/blob/dev/README.md');
    assert.equal(blob.branch, 'dev');
    assert.equal(blob.subpath, 'README.md');

    const commit = parseFromRoute('/github/owner/repo/commit/deadbeef');
    assert.equal(commit.commitSha, 'deadbeef');

    const pr = parseFromRoute('/github/owner/repo/pull/42');
    assert.equal(pr.pullNumber, 42);

    assert.equal(parseFromRoute('/github/'), null);
    assert.equal(parseFromRoute('/github/only-owner'), null);
    assert.equal(parseFromRoute('/github/owner/repo/invalid/segment'), null);
  });

  await test('404.astro blocks protocol-relative and backslash redirects while preserving valid same-origin fallbacks', () => {
    const fallback404 = fs.readFileSync(
      path.join(ROOT, 'examples', 'cloud-ide', 'src', 'pages', '404.astro'),
      'utf8'
    );
    const scriptMatch = fallback404.match(/<script\s+is:inline>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, '404.astro must contain an inline fallback router script');
    const inlineScript = scriptMatch[1];

    function runFallbackScript(pathname, opts = {}) {
      const origin = opts.origin || 'https://victim.example';
      const replaced = [];
      const stored = new Map();
      const sessionStorage = opts.blockSessionStorage
        ? {
            setItem() {
              throw new Error('SecurityError: storage blocked');
            }
          }
        : {
            setItem(k, v) {
              stored.set(k, v);
            }
          };
      const localStorage = {
        getItem() {
          return null;
        }
      };
      const sandbox = {
        URL,
        encodeURIComponent,
        sessionStorage,
        localStorage,
        document: {
          documentElement: {
            setAttribute() {}
          }
        },
        window: {
          location: {
            origin,
            pathname,
            replace(target) {
              replaced.push(target);
            }
          }
        }
      };
      vm.runInNewContext(inlineScript, sandbox);
      return { replaced, stored };
    }

    // Crafted protocol-relative, backslash, and arbitrary prefixes must NOT redirect or write sessionStorage
    for (const maliciousPath of [
      '//localhost:9999/github/owner/repo',
      '/\\localhost:9999/github/owner/repo',
      '/%5clocalhost:9999/github/owner/repo',
      '/evil.example/github/owner/repo',
      '/cloud-ide\\evil/github/owner/repo',
      '//evil.example/github.com/owner/repo'
    ]) {
      const res = runFallbackScript(maliciousPath);
      assert.equal(
        res.replaced.length,
        0,
        `Malicious path "${maliciousPath}" must not trigger window.location.replace`
      );
      assert.equal(
        res.stored.size,
        0,
        `Malicious path "${maliciousPath}" must not be stored in sessionStorage`
      );

      const resNoStorage = runFallbackScript(maliciousPath, { blockSessionStorage: true });
      assert.equal(
        resNoStorage.replaced.length,
        0,
        `Malicious path "${maliciousPath}" must not redirect when sessionStorage is blocked`
      );
    }

    // Valid root and /cloud-ide fallback paths still redirect same-origin and persist fallback path
    const validRoot = runFallbackScript('/github/owner/repo');
    assert.deepEqual(validRoot.replaced, ['https://victim.example/']);
    assert.equal(validRoot.stored.get('codelab:gh-route-fallback'), '/github/owner/repo');

    const validDotCom = runFallbackScript('/github.com/owner/repo/tree/main');
    assert.deepEqual(validDotCom.replaced, ['https://victim.example/']);
    assert.equal(
      validDotCom.stored.get('codelab:gh-route-fallback'),
      '/github.com/owner/repo/tree/main'
    );

    const validCloudIde = runFallbackScript('/cloud-ide/github/owner/repo');
    assert.deepEqual(validCloudIde.replaced, ['https://victim.example/cloud-ide/']);
    assert.equal(
      validCloudIde.stored.get('codelab:gh-route-fallback'),
      '/cloud-ide/github/owner/repo'
    );

    // When sessionStorage is unavailable, ?repo= fallback still redirects to validated same-origin root
    const validNoStorage = runFallbackScript('/github/owner/repo', { blockSessionStorage: true });
    assert.deepEqual(validNoStorage.replaced, [
      'https://victim.example/?repo=' + encodeURIComponent('https://github.com/owner/repo')
    ]);

    const validCloudIdeNoStorage = runFallbackScript('/cloud-ide/github/owner/repo', {
      blockSessionStorage: true
    });
    assert.deepEqual(validCloudIdeNoStorage.replaced, [
      'https://victim.example/cloud-ide/?repo=' +
        encodeURIComponent('https://github.com/owner/repo')
    ]);
  });

  await test('Starter validator rejects empty titles, code-lab fallbacks, and minified source lines', () => {
    function validateStarterTemplate(tpl) {
      const title = typeof tpl.title === 'string' ? tpl.title.trim() : '';
      if (!title) {
        throw new Error(`Starter "${tpl.id}" has an empty title`);
      }
      if (title.toLowerCase() === 'code-lab' || title.toLowerCase() === 'cloud-ide') {
        throw new Error(`Starter "${tpl.id}" uses generic fallback title "${title}"`);
      }
      if (title === tpl.id) {
        throw new Error(`Starter "${tpl.id}" uses raw id as title`);
      }
      for (const [fileName, content] of Object.entries(tpl.files || {})) {
        if (typeof content !== 'string' || !content.trim()) {
          throw new Error(`Starter "${tpl.id}" file "${fileName}" is empty`);
        }
        const lines = content.replace(/\r\n/g, '\n').split('\n');
        const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
        if (nonEmptyLines.length < 2) {
          throw new Error(`Starter "${tpl.id}" file "${fileName}" is a single-line minified file`);
        }
        for (const [idx, line] of lines.entries()) {
          if (line.length > 100) {
            throw new Error(
              `Starter "${tpl.id}" file "${fileName}" line ${idx + 1} exceeds 100 chars (${line.length})`
            );
          }
          if (
            fileName.endsWith('.html') &&
            /<\/(?:head|title|body|main|h1|button)><[a-z]/i.test(line)
          ) {
            throw new Error(
              `Starter "${tpl.id}" file "${fileName}" line ${idx + 1} contains minified HTML tags`
            );
          }
          if (fileName.endsWith('.css') && /\{[^}]*;[^}]*\}/.test(line)) {
            throw new Error(
              `Starter "${tpl.id}" file "${fileName}" line ${idx + 1} contains minified CSS rules`
            );
          }
          if (
            /\.(?:js|ts|tsx|cpp)$/.test(fileName) &&
            !/^\s*for\s*\(/.test(line) &&
            (line.match(/;/g) || []).length >= 2
          ) {
            throw new Error(
              `Starter "${tpl.id}" file "${fileName}" line ${idx + 1} contains multiple minified statements`
            );
          }
        }
      }
    }

    for (const tpl of CodeLab.DEFAULT_WELCOME_TEMPLATES) {
      validateStarterTemplate(tpl);
    }

    assert.throws(
      () =>
        validateStarterTemplate({
          id: 'bad-empty-title',
          title: '   ',
          files: { 'a.js': 'const x = 1;\nconsole.log(x);\n' }
        }),
      /empty title/i
    );
    assert.throws(
      () =>
        validateStarterTemplate({
          id: 'bad-fallback-title',
          title: 'code-lab',
          files: { 'a.js': 'const x = 1;\nconsole.log(x);\n' }
        }),
      /generic fallback title/i
    );
    assert.throws(
      () =>
        validateStarterTemplate({
          id: 'bad-single-line',
          title: 'Valid Starter',
          files: { 'styles.css': 'body{font-family:system-ui;padding:24px}\n' }
        }),
      /single-line minified/i
    );
    assert.throws(
      () =>
        validateStarterTemplate({
          id: 'bad-minified-html',
          title: 'Valid Starter',
          files: {
            'index.html':
              '<!doctype html>\n<html><head><title>A</title></head><body><main></main></body></html>\n'
          }
        }),
      /minified HTML/i
    );
    assert.throws(
      () =>
        validateStarterTemplate({
          id: 'bad-minified-js',
          title: 'Valid Starter',
          files: {
            'app.js': 'const first = 1;\nconst second = 2; console.log(first + second);\n'
          }
        }),
      /multiple minified statements/i
    );
  });

  await test('Cloud IDE index.astro passes canonical starter titles and updates title/banner in ensureIde', () => {
    const indexAstro = fs.readFileSync(
      path.join(ROOT, 'examples', 'cloud-ide', 'src', 'pages', 'index.astro'),
      'utf8'
    );

    // Every featured demo helper must resolve its descriptor via getDemoDescriptorByLabId and pass title
    for (const fnName of [
      'openSystemDesignDemo',
      'openFrameworkDemo',
      'openLanguageDemo',
      'openSqlDemo'
    ]) {
      const start = indexAstro.indexOf(`function ${fnName}(`);
      assert.ok(start !== -1, `Missing function ${fnName} in index.astro`);
      const body = indexAstro.slice(start, start + 1200);
      assert.ok(
        body.includes('getDemoDescriptorByLabId('),
        `${fnName} must resolve descriptor via getDemoDescriptorByLabId`
      );
      assert.ok(
        /ensureIde\(\{[\s\S]*?\btitle\b/.test(body),
        `${fnName} must pass title to ensureIde`
      );
    }

    // All 6 canonical demo descriptors must define non-generic titles
    const descStart = indexAstro.indexOf('function getDemoDescriptorByLabId(');
    assert.ok(descStart !== -1, 'Missing getDemoDescriptorByLabId in index.astro');
    const descBody = indexAstro.slice(descStart, descStart + 2600);
    for (const expectedTitle of [
      'SQL Studio',
      'React + TypeScript Demo',
      'L7 Load Balancer & Chaos Cluster',
      'URL Shortener',
      'C++20 WASI',
      'Python 3.12'
    ]) {
      assert.ok(
        descBody.includes(expectedTitle),
        `getDemoDescriptorByLabId missing canonical title containing "${expectedTitle}"`
      );
    }

    // ensureIde must sync ideInstance.title, topbar badge, and terminal ready banner
    const ensureStart = indexAstro.indexOf('function ensureIde(');
    assert.ok(ensureStart !== -1, 'Missing ensureIde in index.astro');
    const ensureBlock = indexAstro.slice(Math.max(0, ensureStart - 1800), ensureStart + 900);
    assert.ok(
      ensureBlock.includes('syncIdeTitleAndBanner(ideInstance'),
      'ensureIde must sync title and banner when reusing an existing IDE instance'
    );
    assert.ok(
      ensureBlock.includes('[CodeLab] Virtual Node.js v22 Runtime ready ('),
      'ensureIde title sync must update the terminal ready banner'
    );
    assert.ok(
      ensureBlock.includes('updateTopbarWorkspaceLabel('),
      'ensureIde must update the topbar workspace badge'
    );
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
