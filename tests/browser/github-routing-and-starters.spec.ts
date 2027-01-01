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

    const badgeBtn = page.locator('#copy-badge-btn');
    await expect(badgeBtn).toBeVisible();
    const badgeMarkdown = await badgeBtn.getAttribute('data-badge-markdown');
    expect(badgeMarkdown).toContain('[![Open in CodeLab]');
    expect(badgeMarkdown).toContain('/github/mdn/todo-react)');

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

  test('backward-compatible ?repo= and ?demo=react hydrate properly', async ({ page }) => {
    await mockGitHubApi(page, {
      'README.md': '# Legacy Query Param Repo\n'
    });

    await page.goto('/cloud-ide?repo=mdn/todo-react');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#cloud-topbar-workspace')).toContainText('mdn/todo-react');

    await page.goto('/cloud-ide?demo=react');
    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('#copy-badge-btn')).toBeHidden();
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
