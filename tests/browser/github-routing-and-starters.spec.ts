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

    // Topbar label, copy-badge URL, preserved URL params, and isolated files
    await expect(page.locator('#cloud-topbar-workspace')).toHaveText('acme/demo');
    const badgeBtn = page.locator('#copy-badge-btn');
    await expect(badgeBtn).toBeVisible();
    expect(await badgeBtn.getAttribute('data-badge-url')).toContain('/github/acme/demo');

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
    const badgeBtn = page.locator('#copy-badge-btn');
    await expect(badgeBtn).toBeVisible();
    expect(await badgeBtn.getAttribute('data-badge-url')).toContain(
      '/code-lab/github/acme/subpath'
    );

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
});
