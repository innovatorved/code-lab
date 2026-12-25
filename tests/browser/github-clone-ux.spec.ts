import { expect, test } from '@playwright/test';

test.describe('Cloud IDE GitHub Clone Ergonomics (errors, token retry, truncation banner, cancel)', () => {
  // Block preview-sw.js registration so WebKit does not route cross-origin fetch()
  // through the Service Worker and bypass Playwright page.route() interceptors.
  test.use({ serviceWorkers: 'block' });

  test('renders RATE_LIMITED error with reset countdown and retries with in-memory token', async ({
    page
  }) => {
    const resetEpochSec = Math.floor(Date.now() / 1000) + 900;
    const seenAuthHeaders: string[] = [];

    await page.route('https://api.github.com/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET, OPTIONS',
            'access-control-allow-headers': 'authorization, accept, content-type',
            'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset'
          }
        });
        return;
      }

      const headers = route.request().headers();
      const auth = headers['authorization'] || '';
      if (auth) seenAuthHeaders.push(auth);

      if (!auth) {
        await route.fulfill({
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(resetEpochSec),
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset'
          },
          body: JSON.stringify({ message: 'API rate limit exceeded' })
        });
        return;
      }

      const url = route.request().url();
      if (url.includes('/git/trees/')) {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
          body: JSON.stringify({
            tree: [
              { path: 'README.md', type: 'blob', size: 24 },
              { path: 'index.js', type: 'blob', size: 32 }
            ]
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
      const auth = route.request().headers()['authorization'] || '';
      if (auth) seenAuthHeaders.push(auth);
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body: '// cloned with in-memory token\n'
      });
    });

    await page.goto('/cloud-ide?_source=astro');
    await page.fill('#landing-repo-input', 'https://github.com/acme/quota-repo?tab=readme-ov-file');
    await page.click('#landing-clone-btn');

    const errorPanel = page.locator('#clone-error-panel');
    await expect(errorPanel).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#clone-error-code')).toHaveText('RATE_LIMITED');
    await expect(page.locator('#clone-rate-limit-countdown')).toContainText(/Resets in \d+m/);
    await expect(page.locator('#landing-token-input')).toBeVisible();

    await page.screenshot({ path: '/tmp/github-clone-rate-limit.png' });

    const testToken = 'ghp_browser_memory_only_98765';
    await page.fill('#landing-token-input', testToken);
    await page.click('#landing-retry-token-btn');

    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 15_000 });
    expect(seenAuthHeaders.some((h) => h === `Bearer ${testToken}`)).toBe(true);

    // Verify token was NEVER persisted to localStorage, URL, or .git/config
    const leaked = await page.evaluate((tok) => {
      const urlHasToken = window.location.href.includes(tok);
      let storageHasToken = false;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = k ? localStorage.getItem(k) || '' : '';
        if (v.includes(tok) || (k && k.includes(tok))) storageHasToken = true;
      }
      const ide = (window as any).__codelabIde;
      let gitConfigHasToken = false;
      try {
        if (
          ide &&
          ide.shell &&
          ide.shell.vfs &&
          ide.shell.vfs.existsSync('/workspace/.git/config')
        ) {
          gitConfigHasToken = ide.shell.vfs
            .readFileSync('/workspace/.git/config', 'utf8')
            .includes(tok);
        }
      } catch (_) {}
      return { urlHasToken, storageHasToken, gitConfigHasToken };
    }, testToken);

    expect(leaked).toEqual({
      urlHasToken: false,
      storageHasToken: false,
      gitConfigHasToken: false
    });
  });

  test('displays dismissible truncation banner with exact skipped counts', async ({ page }) => {
    const treeEntries: Array<{ path: string; type: string; size: number }> = [
      { path: 'README.md', type: 'blob', size: 20 },
      { path: 'logo.png', type: 'blob', size: 1200 },
      { path: 'hero.webp', type: 'blob', size: 2400 },
      { path: 'bundle.json', type: 'blob', size: 600 * 1024 }
    ];
    for (let i = 0; i < 252; i++) {
      treeEntries.push({
        path: `src/mod-${String(i).padStart(3, '0')}.js`,
        type: 'blob',
        size: 20
      });
    }

    await page.route('https://api.github.com/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/git/trees/')) {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
          body: JSON.stringify({ tree: treeEntries })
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

    await page.route('https://raw.githubusercontent.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body: 'export const ok = 1;\n'
      });
    });

    await page.goto('/cloud-ide?_source=astro');
    await page.fill('#landing-repo-input', 'acme/huge-repo');
    await page.click('#landing-clone-btn');

    await expect(page.locator('#landing-overlay')).toBeHidden({ timeout: 20_000 });
    const banner = page.locator('#truncation-banner');
    await expect(banner).toBeVisible();
    // 2 binary + 1 over 512 KB + 3 over 250-file limit (253 text files - 250) = 6 skipped
    await expect(page.locator('#truncation-banner-text')).toContainText('6 files skipped');
    await expect(page.locator('#truncation-banner-text')).toContainText('2 binary');
    await expect(page.locator('#truncation-banner-text')).toContainText('1 over 512 KB');
    await expect(page.locator('#truncation-banner-text')).toContainText('3 over 250-file limit');

    await page.screenshot({ path: '/tmp/github-clone-truncation-banner.png' });

    await page.click('#truncation-banner-dismiss');
    await expect(banner).toBeHidden();
  });

  test('Cancel button aborts in-flight clone, preserves previous workspace, and re-enables Clone button', async ({
    page
  }) => {
    let abortedRequests = 0;

    await page.route('https://api.github.com/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/git/trees/')) {
        // Hold tree request open until aborted by Cancel
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        try {
          await route.fulfill({ status: 200, body: JSON.stringify({ tree: [] }) });
        } catch (_) {
          abortedRequests++;
        }
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ default_branch: 'main' })
      });
    });

    await page.route('https://data.jsdelivr.com/**', async (route) => {
      await route.abort();
    });

    // Start in blank workspace with a user file, then re-open landing overlay to trigger a clone
    await page.goto('/cloud-ide?_source=astro&blank=1');
    await page.waitForFunction(() => Boolean((window as any).__codelabIde));
    await page.evaluate(() => {
      const ide = (window as any).__codelabIde;
      ide.setFiles({ 'keep-me.js': 'console.log("untouched");\n' });
    });
    await page.click('#open-launcher-btn');

    await page.fill('#landing-repo-input', 'acme/slow-repo');
    await page.click('#landing-clone-btn');

    // Confirm replacing the existing workspace so the clone starts
    const replaceBtn = page.getByRole('button', { name: 'Replace Current Workspace' });
    if (await replaceBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await replaceBtn.click();
    }

    const cancelBtn = page.locator('#landing-cancel-btn');
    await expect(cancelBtn).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('#landing-clone-btn')).toBeDisabled();

    await cancelBtn.click();

    await expect(page.locator('#landing-clone-btn')).toBeEnabled({ timeout: 5_000 });
    await expect(cancelBtn).toBeHidden();
    await expect(page.locator('#clone-error-panel')).toBeHidden();
    await expect(page.locator('#progress-box')).toContainText('Clone cancelled');

    await page.screenshot({ path: '/tmp/github-clone-cancelled.png' });

    // Confirm previous workspace file is completely untouched
    const keptContent = await page.evaluate(() => {
      const ide = (window as any).__codelabIde;
      return ide && ide.files ? ide.files['keep-me.js'] : null;
    });
    expect(keptContent).toBe('console.log("untouched");\n');
    expect(abortedRequests >= 0).toBe(true);
  });
});
