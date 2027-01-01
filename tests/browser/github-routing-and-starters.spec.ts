import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

async function mockGitHubApi(page: import('@playwright/test').Page, files: Record<string, string>) {
  await page.route('https://api.github.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, OPTIONS',
          'access-control-allow-headers': 'authorization, accept, content-type'
        }
      });
      return;
    }
    const url = route.request().url();
    if (url.includes('/git/trees/')) {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          tree: Object.entries(files).map(([p, content]) => ({
            path: p,
            type: 'blob',
            size: content.length
          }))
        })
      });
      return;
    }
    if (url.includes('/commits')) {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify([])
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body: JSON.stringify({ default_branch: 'main' })
    });
  });

  await page.route('https://data.jsdelivr.com/**', async (route) => {
    await route.fulfill({ status: 404, body: 'Not Found' });
  });

  await page.route('https://raw.githubusercontent.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, OPTIONS',
          'access-control-allow-headers': 'authorization, accept, content-type'
        }
      });
      return;
    }
    const reqUrl = route.request().url();
    const matchedKey = Object.keys(files).find((k) => reqUrl.endsWith('/' + k));
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
      body: matchedKey ? files[matchedKey] : '// mocked file\n'
    });
  });
}

test.describe('Static /github/ Routing & Built-In Starter Catalog', () => {
  test.use({ serviceWorkers: 'block' });

  test('direct /github/mdn/todo-react route clones automatically and exposes Markdown badge', async ({
    page
  }) => {
    await mockGitHubApi(page, {
      'README.md': '# Todo React\n',
      'src/App.jsx': 'export default function App() { return <h1>Todo</h1>; }\n'
    });

    await page.goto('/github/mdn/todo-react');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toContainText('mdn/todo-react');

    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/github/mdn/todo-react');
    expect(currentUrl.searchParams.get('repo')).toBeNull();

    const shareBtn = page.locator('#share-embed-btn');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();
    const badgeInput = page.locator('#cl-share-badge-input');
    await expect(badgeInput).toBeVisible();
    const badgeMarkdown = await badgeInput.inputValue();
    expect(badgeMarkdown).toContain('[![Open in CodeLab]');
    expect(badgeMarkdown).toContain('/github/mdn/todo-react)');
    await page.keyboard.press('Escape');

    await page.screenshot({ path: '/tmp/cloud-ide-github-badge.png' });
  });

  test('direct /github/owner/repo/tree/main/src route clones subpath without manual input', async ({
    page
  }) => {
    await mockGitHubApi(page, {
      'src/index.ts': 'export const ok = true;\n',
      'README.md': '# Root\n'
    });

    await page.goto('/github/acme/monorepo/tree/main/src');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });

    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/github/acme/monorepo/tree/main/src');
  });

  test('malformed /github/ path displays actionable error and recovery form', async ({ page }) => {
    await page.goto('/github/only-owner');
    await expect(page.locator('#landing-overlay')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#clone-error-panel')).toBeVisible();
    await expect(page.locator('#clone-error-code')).toHaveText('INVALID_URL');
    await expect(page.locator('#landing-repo-input')).toBeVisible();
  });

  test('reloading /github/owner/repo?workspace=<isolatedId> hydrates saved isolated workspace instead of shared repo workspace', async ({
    page
  }) => {
    const isolatedLabId = 'repo-acme-demo-m1abc';
    let githubApiRequests = 0;
    await page.route('https://api.github.com/**', (route) => {
      githubApiRequests += 1;
      return route.abort();
    });

    // Seed both a shared repo workspace and an isolated workspace with distinct edits
    await page.goto('/cloud-ide?blank=1');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await page.evaluate((labId) => {
      localStorage.setItem(
        'sd-codelab-v1:repo-acme-demo',
        JSON.stringify({
          mode: 'sandbox',
          lang: 'js',
          hasSnapshot: { 'sandbox:js': true },
          customFiles: {
            'sandbox:js': {
              'README.md': '# Shared Workspace\n'
            }
          },
          updatedAt: Date.now()
        })
      );
      localStorage.setItem(
        `sd-codelab-v1:${labId}`,
        JSON.stringify({
          mode: 'sandbox',
          lang: 'js',
          hasSnapshot: { 'sandbox:js': true },
          customFiles: {
            'sandbox:js': {
              'README.md': '# Isolated Edits Preserved\n',
              'notes.txt': 'isolated-only-file\n'
            }
          },
          updatedAt: Date.now()
        })
      );
    }, isolatedLabId);

    await page.goto(`/github/acme/demo?workspace=${isolatedLabId}`);
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect
      .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
      .toBe(isolatedLabId);
    expect(githubApiRequests).toBe(0);

    // Topbar label, Share dialog badge URL, preserved URL params, and isolated files
    await expect(page.locator('#cloud-topbar-workspace')).toHaveText('acme/demo');
    const shareBtn = page.locator('#share-embed-btn');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();
    const badgeInput = page.locator('#cl-share-badge-input');
    await expect(badgeInput).toBeVisible();
    expect(await badgeInput.inputValue()).toContain('/github/acme/demo)');
    await page.keyboard.press('Escape');

    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/github/acme/demo');
    expect(currentUrl.searchParams.get('workspace')).toBe(isolatedLabId);

    const files = await page.evaluate(() => (window as any).__codelabIde?.files || {});
    expect(files['README.md']).toContain('Isolated Edits Preserved');
    expect(files['notes.txt']).toContain('isolated-only-file');

    await page.screenshot({ path: '/tmp/cloud-ide-isolated-workspace-reload.png' });
  });

  test('reloading /github/owner/repo?workspace=<missing> falls back to cloning owner/repo', async ({
    page
  }) => {
    await mockGitHubApi(page, {
      'README.md': '# Freshly Cloned Repo\n'
    });

    await page.goto('/github/acme/fresh-repo?workspace=repo-acme-fresh-repo-missing');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toContainText('acme/fresh-repo');

    const activeLabId = await page.evaluate(() => (window as any).__codelabIde?.labId);
    expect(activeLabId).toBe('repo-acme-fresh-repo');

    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/github/acme/fresh-repo');
    expect(currentUrl.searchParams.get('workspace')).toBe('repo-acme-fresh-repo');
  });

  test('404.astro fallback on /code-lab/github/owner/repo?workspace=...#L10 restores full path, query, hash, and isolated workspace', async ({
    page
  }) => {
    const isolatedLabId = 'repo-acme-subpath-m1abc';

    await page.goto('/code-lab/?blank=1');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await page.evaluate((labId) => {
      localStorage.setItem(
        `sd-codelab-v1:${labId}`,
        JSON.stringify({
          mode: 'sandbox',
          lang: 'js',
          hasSnapshot: { 'sandbox:js': true },
          customFiles: {
            'sandbox:js': {
              'README.md': '# Subpath Isolated Workspace\n'
            }
          },
          updatedAt: Date.now()
        })
      );
    }, isolatedLabId);

    // /code-lab/github/... serves 404.astro, which stores pathname+search+hash,
    // redirects to /code-lab/, and index.astro restores the full URL before hydration.
    await page.goto(`/code-lab/github/acme/subpath?workspace=${isolatedLabId}#L10`);
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect
      .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
      .toBe(isolatedLabId);

    const finalUrl = new URL(page.url());
    expect(finalUrl.pathname).toBe('/code-lab/github/acme/subpath');
    expect(finalUrl.searchParams.get('workspace')).toBe(isolatedLabId);
    expect(finalUrl.hash).toBe('#L10');

    await expect(page.locator('#cloud-topbar-workspace')).toHaveText('acme/subpath');
    const shareBtn = page.locator('#share-embed-btn');
    await expect(shareBtn).toBeVisible();
    await shareBtn.click();
    const badgeInput = page.locator('#cl-share-badge-input');
    await expect(badgeInput).toBeVisible();
    expect(await badgeInput.inputValue()).toContain('/code-lab/github/acme/subpath)');
    await page.keyboard.press('Escape');

    await page.screenshot({ path: '/tmp/cloud-ide-subpath-404-restore.png' });
  });

  test('backward-compatible ?repo= and ?demo=react hydrate properly', async ({ page }) => {
    await mockGitHubApi(page, {
      'README.md': '# Legacy Query Param Repo\n'
    });

    await page.goto('/cloud-ide?repo=mdn/todo-react');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toContainText('mdn/todo-react');

    await page.goto('/cloud-ide?demo=react');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await page.locator('#share-embed-btn').click();
    await expect(page.locator('#cl-share-badge-input')).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('Cloud IDE landing screen filters 12+ starters by search, category chip, and empty-state reset', async ({
    page
  }) => {
    await page.goto('/cloud-ide');
    await expect(page.locator('#landing-overlay')).toBeVisible({ timeout: 10_000 });

    const cards = page.locator('#landing-starter-grid .starter-card');
    const initialCount = await cards.count();
    expect(initialCount).toBeGreaterThanOrEqual(12);

    await page.screenshot({ path: '/tmp/cloud-ide-starters.png' });

    // Category filter chip
    await page.click('#landing-starter-categories [data-starter-category="Web"]');
    const webCount = await cards.count();
    expect(webCount).toBeGreaterThanOrEqual(4);
    expect(webCount).toBeLessThan(initialCount);

    // Keyword search
    await page.click('#landing-starter-categories [data-starter-category="All"]');
    await page.fill('#landing-starter-search', 'REST API');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('Node.js REST API');

    // Empty state + reset
    await page.fill('#landing-starter-search', 'no-such-starter-xyz');
    await expect(page.locator('#landing-starter-reset')).toBeVisible();
    await page.click('#landing-starter-reset');
    await expect(cards).toHaveCount(initialCount);

    // Launch a new starter
    await page.click('#landing-starter-grid .starter-card[data-demo="vanilla-web"]');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toContainText('Vanilla HTML / CSS / JS');
  });

  test('Featured starters display canonical titles in topbar & terminal banner and update on switch', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const cases: Array<{ demo: string; title: string }> = [
      { demo: 'python', title: 'Python 3.12 · Async & VFS' },
      { demo: 'cpp', title: 'C++20 WASI · DSA Benchmark' },
      { demo: 'react', title: 'React + TypeScript Demo' },
      { demo: 'sd-cluster', title: 'L7 Load Balancer & Chaos Cluster' },
      { demo: 'sd-shortener', title: 'URL Shortener · SQLite + Singleflight' }
    ];

    for (const item of cases) {
      await page.goto(`/cloud-ide?demo=${item.demo}`);
      await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
      await expect(page.locator('#cloud-topbar-workspace')).toHaveText(item.title);
      const terminalReady = await page.evaluate(() => {
        const ide = (window as any).__codelabIde;
        const firstSys = Array.isArray(ide?.terminalLogs)
          ? ide.terminalLogs.find((l: any) => l && l.type === 'system')
          : null;
        return { title: ide?.title || '', banner: firstSys?.text || '' };
      });
      expect(terminalReady.title).toBe(item.title);
      expect(terminalReady.banner).toContain(item.title);
      expect(terminalReady.banner).not.toContain('(code-lab)');
    }

    // Switch from the active starter to another starter via the launcher
    await page.click('#open-launcher-btn');
    await expect(page.locator('#landing-overlay')).toBeVisible();
    await page.click('#landing-starter-grid .starter-card[data-demo="python"]');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toHaveText('Python 3.12 · Async & VFS');
  });

  test('General built-in starters open formatted multi-line files without horizontal scrolling at 1280x800', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto('/cloud-ide?demo=vanilla-web');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toHaveText('Vanilla HTML / CSS / JS');

    const files = await page.evaluate(() => (window as any).__codelabIde?.files || {});
    for (const name of ['index.html', 'styles.css', 'app.js']) {
      const content = String(files[name] || '');
      const lines = content.split('\n').filter((line) => line.trim().length > 0);
      expect(lines.length).toBeGreaterThanOrEqual(4);
      const maxLen = Math.max(...lines.map((line) => line.length));
      expect(maxLen).toBeLessThanOrEqual(85);
    }
  });

  test('Core workbench Welcome tab renders built-in searchable catalog by default and honors welcomeTemplates: []', async ({
    page
  }) => {
    await page.goto('/workbench?blank=1&persist=0');
    const welcomeHost = page.locator('#cl-welcome-host');
    await expect(welcomeHost).toBeVisible({ timeout: 10_000 });

    const cards = welcomeHost.locator('[data-cl-action="welcome-load-template"]');
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(12);

    await page.screenshot({ path: '/tmp/workbench-welcome-catalog.png' });

    // Filter by category and search
    await welcomeHost.locator('[data-cl-welcome-category="Python"]').click();
    expect(await cards.count()).toBeGreaterThanOrEqual(2);

    await welcomeHost.locator('[data-cl-welcome-template-search]').fill('zzzz-none');
    await expect(welcomeHost.locator('[data-cl-welcome-reset-filters]')).toBeVisible();
    await welcomeHost.locator('[data-cl-welcome-reset-filters]').click();
    await expect(cards).toHaveCount(count);

    // Click a template to load via setFiles
    await welcomeHost
      .locator('[data-cl-action="welcome-load-template"][data-demo="typescript"]')
      .click();
    await expect(welcomeHost).toBeHidden();
    const activeFile = await page.evaluate(() => (window as any).__codelabIde?.activeFile);
    expect(activeFile).toBe('index.ts');

    // Remount with welcomeTemplates: [] -> hides templates and preserves Walkthroughs
    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      const ide = (window as any).__codelabTest.mount({
        blank: true,
        files: {},
        entry: null,
        persistState: false,
        welcomeTemplates: []
      });
      ide.openWelcomeTab();
    });
    await expect(welcomeHost).toBeVisible();
    await expect(welcomeHost.locator('[data-cl-action="welcome-load-template"]')).toHaveCount(0);
    await expect(welcomeHost).toContainText('Walkthroughs');
  });

  test('404.astro blocks protocol-relative and backslash open redirects while preserving valid fallback paths', async ({
    page
  }) => {
    const astro404Path = path.resolve(
      process.cwd(),
      'examples',
      'cloud-ide',
      'src',
      'pages',
      '404.astro'
    );
    const rawAstro = fs.readFileSync(astro404Path, 'utf8');
    const html404 = rawAstro
      .replace(/^\uFEFF?\s*---[\s\S]*?---\r?\n?/, '')
      .replace(/\s+is:(?:inline|global)(?:=(?:"[^"]*"|'[^']*'))?/g, '');

    let targetRequests = 0;
    const targetServer = http.createServer((_req, res) => {
      targetRequests += 1;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Target Origin</body></html>');
    });

    const victimServer = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/' || reqPath === '/cloud-ide' || reqPath === '/cloud-ide/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body>Cloud IDE Root</body></html>');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html404);
    });

    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    await new Promise<void>((resolve) => victimServer.listen(0, '127.0.0.1', () => resolve()));

    try {
      const targetAddress = targetServer.address();
      const victimAddress = victimServer.address();
      if (
        !targetAddress ||
        typeof targetAddress === 'string' ||
        !victimAddress ||
        typeof victimAddress === 'string'
      ) {
        throw new Error('Failed to bind ephemeral ports');
      }

      const targetPort = targetAddress.port;
      const victimOrigin = `http://127.0.0.1:${victimAddress.port}`;

      // Protocol-relative prefix must stay on victimOrigin and make 0 requests to targetServer
      await page.goto(`${victimOrigin}//localhost:${targetPort}/github/owner/repo`, {
        waitUntil: 'load'
      });
      expect(new URL(page.url()).origin).toBe(victimOrigin);
      expect(targetRequests).toBe(0);
      expect(
        await page.evaluate(() => sessionStorage.getItem('codelab:gh-route-fallback'))
      ).toBeNull();
      await expect(page.locator('h1')).toHaveText('Page not found');
      await page.screenshot({ path: '/tmp/cloud-ide-404-safe.png' });

      // Backslash prefix must also stay on victimOrigin and make 0 requests to targetServer
      await page.goto(`${victimOrigin}/\\localhost:${targetPort}/github/owner/repo`, {
        waitUntil: 'load'
      });
      expect(new URL(page.url()).origin).toBe(victimOrigin);
      expect(targetRequests).toBe(0);
      expect(
        await page.evaluate(() => sessionStorage.getItem('codelab:gh-route-fallback'))
      ).toBeNull();

      // Valid /github/owner/repo still redirects to / on victimOrigin and stores fallback path
      await page.goto(`${victimOrigin}/github/owner/repo`, { waitUntil: 'load' });
      expect(new URL(page.url()).origin).toBe(victimOrigin);
      expect(new URL(page.url()).pathname).toBe('/');
      expect(await page.evaluate(() => sessionStorage.getItem('codelab:gh-route-fallback'))).toBe(
        '/github/owner/repo'
      );

      // Valid /cloud-ide/github/owner/repo still redirects to /cloud-ide/ on victimOrigin
      await page.goto(`${victimOrigin}/cloud-ide/github/owner/repo`, { waitUntil: 'load' });
      expect(new URL(page.url()).origin).toBe(victimOrigin);
      expect(new URL(page.url()).pathname).toBe('/cloud-ide/');
      expect(await page.evaluate(() => sessionStorage.getItem('codelab:gh-route-fallback'))).toBe(
        '/cloud-ide/github/owner/repo'
      );
    } finally {
      await new Promise<void>((resolve) => victimServer.close(() => resolve()));
      await new Promise<void>((resolve) => targetServer.close(() => resolve()));
    }
  });

  test('Starter template click in non-empty workspace confirms, preserves on Cancel, syncs SQL language on Replace, and isolates on New Isolated Workspace', async ({
    page
  }) => {
    await page.goto('/workbench?blank=1&persist=0');
    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      const ide = (window as any).__codelabTest.mount({
        labId: 'e2e-active-js-ws',
        title: 'Active JS Workspace',
        lang: 'js',
        files: {
          'app.js': 'console.log("keep my work");\n'
        },
        entry: 'app.js',
        persistState: true
      });
      ide.openWelcomeTab();
    });

    const welcomeHost = page.locator('#cl-welcome-host');
    await expect(welcomeHost).toBeVisible({ timeout: 10_000 });

    const sqlCard = welcomeHost.locator(
      '[data-cl-action="welcome-load-template"][data-demo="sql"]'
    );
    await sqlCard.focus();
    await sqlCard.click();

    const modal = page.locator('#workspace-confirm-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('SQL Studio');
    await page.screenshot({ path: '/tmp/template-confirm-modal.png' });

    // Cancel preserves files, active language, Welcome tab, and restores focus
    await modal.locator('[data-cl-confirm="cancel"]').click();
    await expect(modal).toHaveCount(0);
    await expect(welcomeHost).toBeVisible();
    const afterCancel = await page.evaluate(() => {
      const ide = (window as any).__codelabIde;
      return {
        labId: ide.labId,
        lang: ide.lang,
        appJs: ide.files['app.js'],
        focusedDemo: document.activeElement?.getAttribute('data-demo')
      };
    });
    expect(afterCancel.labId).toBe('e2e-active-js-ws');
    expect(afterCancel.lang).toBe('js');
    expect(afterCancel.appJs).toBe('console.log("keep my work");\n');
    expect(afterCancel.focusedDemo).toBe('sql');

    // New Isolated Workspace preserves prior workspace in Recent Workspaces
    await sqlCard.click();
    await expect(modal).toBeVisible();
    await modal.locator('[data-cl-confirm="isolated"]').click();
    await expect(modal).toHaveCount(0);
    await expect(welcomeHost).toBeHidden();

    const afterIsolated = await page.evaluate(() => {
      const ide = (window as any).__codelabIde;
      const wsMod = ide._getWorkspaceStorageMod();
      const recents =
        wsMod && typeof wsMod.listWorkspaces === 'function' ? wsMod.listWorkspaces() : [];
      return {
        labId: ide.labId,
        lang: ide.lang,
        activeFile: ide.activeFile,
        hasOldFile: Object.hasOwn(ide.files, 'app.js'),
        hasQuerySql: Object.hasOwn(ide.files, 'query.sql'),
        editorLangId: ide.contextKeys.getContext('editorLangId'),
        drawerTab: ide.drawerTab,
        priorInRecents: recents.some((w: any) => w && w.labId === 'e2e-active-js-ws')
      };
    });
    expect(afterIsolated.labId).not.toBe('e2e-active-js-ws');
    expect(afterIsolated.lang).toBe('sql');
    expect(afterIsolated.activeFile).toBe('query.sql');
    expect(afterIsolated.hasOldFile).toBe(false);
    expect(afterIsolated.hasQuerySql).toBe(true);
    expect(afterIsolated.editorLangId).toBe('sql');
    expect(afterIsolated.drawerTab).toBe('sql-results');
    expect(afterIsolated.priorInRecents).toBe(true);
    await expect(page.locator('[data-cl-drawertab="sql-results"]')).toBeVisible();
    await page.screenshot({ path: '/tmp/template-sql-loaded.png' });

    // Replace Current Workspace from SQL -> Python updates language and keeps isolated labId
    await page.evaluate(() => {
      (window as any).__codelabIde.openWelcomeTab();
    });
    await expect(welcomeHost).toBeVisible();
    await welcomeHost
      .locator('[data-cl-action="welcome-load-template"][data-demo="python"]')
      .click();
    await expect(modal).toBeVisible();
    await modal.locator('[data-cl-confirm="replace"]').click();
    await expect(modal).toHaveCount(0);

    const afterReplace = await page.evaluate(() => {
      const ide = (window as any).__codelabIde;
      return {
        labId: ide.labId,
        lang: ide.lang,
        activeFile: ide.activeFile,
        hasQuerySql: Object.hasOwn(ide.files, 'query.sql'),
        hasMainPy: Object.hasOwn(ide.files, 'main.py'),
        editorLangId: ide.contextKeys.getContext('editorLangId')
      };
    });
    expect(afterReplace.labId).toBe(afterIsolated.labId);
    expect(afterReplace.lang).toBe('py');
    expect(afterReplace.activeFile).toBe('main.py');
    expect(afterReplace.hasQuerySql).toBe(false);
    expect(afterReplace.hasMainPy).toBe(true);
    expect(afterReplace.editorLangId).toBe('py');
  });
});
