import { expect, test } from '@playwright/test';

test.describe('Source Control GitHub push, sync, pull, and PR workflow', () => {
  test.use({ serviceWorkers: 'block' });

  test('connects session PAT, clones, commits & publishes feature branch, opens PR, and disconnects cleanly', async ({
    page
  }) => {
    const seenAuthHeaders: string[] = [];
    const createdRefs: string[] = [];
    const createdPrs: Array<{ title: string; head: string; base: string }> = [];
    const baseCommitSha = '1111111111111111111111111111111111111111';
    const baseTreeSha = '2222222222222222222222222222222222222222';
    const pushedCommitSha = '3333333333333333333333333333333333333333';
    const pushedTreeSha = '4444444444444444444444444444444444444444';
    const remoteRefs: Record<string, string> = { main: baseCommitSha };

    const corsHeaders = {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'authorization, accept, content-type'
    };

    await page.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      const method = req.method();
      const url = req.url();
      if (method === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }

      const auth = req.headers()['authorization'] || '';
      if (auth) seenAuthHeaders.push(auth);

      if (url.endsWith('/repos/acme/demo-repo')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({ default_branch: 'main' })
        });
        return;
      }

      if (url.includes('/git/trees/main')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({
            sha: baseTreeSha,
            tree: [
              { path: 'README.md', type: 'blob', size: 16, sha: 'blob-readme' },
              { path: 'index.js', type: 'blob', size: 24, sha: 'blob-index' }
            ]
          })
        });
        return;
      }

      if (url.includes('/commits?')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify([
            {
              sha: baseCommitSha,
              commit: {
                message: 'Initial commit',
                tree: { sha: baseTreeSha },
                author: {
                  name: 'acme',
                  email: 'acme@users.noreply.github.com',
                  date: '2026-01-01T00:00:00Z'
                }
              }
            }
          ])
        });
        return;
      }

      const refMatch = url.match(/\/git\/ref\/heads\/(.+)$/);
      if (refMatch && method === 'GET') {
        const branch = decodeURIComponent(refMatch[1]);
        if (!remoteRefs[branch]) {
          await route.fulfill({
            status: 404,
            headers: corsHeaders,
            body: JSON.stringify({ message: 'Not Found' })
          });
          return;
        }
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({ ref: `refs/heads/${branch}`, object: { sha: remoteRefs[branch] } })
        });
        return;
      }

      if (url.includes('/git/blobs') && method === 'POST') {
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          body: JSON.stringify({ sha: '5555555555555555555555555555555555555555' })
        });
        return;
      }

      if (url.endsWith('/git/trees') && method === 'POST') {
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          body: JSON.stringify({ sha: pushedTreeSha })
        });
        return;
      }

      if (url.endsWith('/git/commits') && method === 'POST') {
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          body: JSON.stringify({ sha: pushedCommitSha, tree: { sha: pushedTreeSha } })
        });
        return;
      }

      if (url.endsWith('/git/refs') && method === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        const branch = String(body.ref || '').replace(/^refs\/heads\//, '');
        remoteRefs[branch] = body.sha;
        createdRefs.push(body.ref);
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          body: JSON.stringify({ ref: body.ref, object: { sha: body.sha } })
        });
        return;
      }

      if (url.endsWith('/pulls') && method === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        createdPrs.push({ title: body.title, head: body.head, base: body.base });
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          body: JSON.stringify({
            number: 42,
            html_url: 'https://github.com/acme/demo-repo/pull/42',
            title: body.title,
            state: 'open',
            head: { ref: body.head },
            base: { ref: body.base }
          })
        });
        return;
      }

      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        body: JSON.stringify({ status: 'identical', ahead_by: 0, behind_by: 0, files: [] })
      });
    });

    await page.route('https://data.jsdelivr.com/**', async (route) => {
      await route.fulfill({ status: 404, body: 'Not Found' });
    });

    await page.route('https://raw.githubusercontent.com/**', async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      const url = req.url();
      const body = url.endsWith('README.md') ? '# Demo Repo\n' : 'console.log("hello");\n';
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body
      });
    });

    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto('/workbench?theme=dark&persist=0');
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );

    const testToken = 'ghp_browser_scm_session_token_999';

    // Clone repo via workbench API with session PAT
    await page.evaluate(async (token) => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.setGitHubToken(token);
      await wb.cloneRepo('https://github.com/acme/demo-repo', { token });
      wb.createGitBranch('feat/browser-pr', true);
      // Edit a file so there is a change to commit & push
      const files = wb.getFiles() as Record<string, string>;
      const target = Object.keys(files).find((k) => k.endsWith('index.js')) || 'index.js';
      wb.setFile(target, 'console.log("hello from browser PR");\n');
      wb.openScmView();
    }, testToken);

    // Verify Source Control sidebar renders GitHub controls
    await expect(page.locator('#cl-scm-github-status')).toContainText('GitHub Connected');
    await expect(page.locator('#cl-scm-push-btn')).toContainText('Publish Branch');
    await expect(page.locator('#cl-scm-open-pr-btn')).toBeDisabled();

    // Stage all changes and Commit & Push
    await page.click('[data-cl-action="scm-stage-all"]');
    await page.fill('#cl-scm-commit-input', 'feat: add browser PR greeting');
    await page.screenshot({ path: '/tmp/scm-github-ready-to-push.png' });
    await page.click('#cl-scm-commit-push-btn');
    await expect(page.locator('#cl-scm-open-pr-btn')).toBeEnabled({ timeout: 10_000 });
    expect(createdRefs).toContain('refs/heads/feat/browser-pr');

    // Open New PR form
    await page.click('#cl-scm-open-pr-btn');
    await expect(page.locator('#cl-scm-pr-title-input')).toBeVisible();
    await page.fill('#cl-scm-pr-title-input', 'Add browser PR greeting');
    await page.fill('#cl-scm-pr-body-input', 'Opened directly from CodeLab Source Control.');

    await page.screenshot({ path: '/tmp/scm-github-pr-form.png' });

    await page.click('#cl-scm-pr-submit-btn');
    await expect(page.locator('#cl-scm-pr-success')).toContainText('PR #42', { timeout: 10_000 });
    await expect(page.locator('.codelab-scm-pr-link')).toHaveAttribute(
      'href',
      'https://github.com/acme/demo-repo/pull/42'
    );
    expect(createdPrs).toEqual([
      { title: 'Add browser PR greeting', head: 'feat/browser-pr', base: 'main' }
    ]);

    await page.screenshot({ path: '/tmp/scm-github-pr-created.png' });

    // Verify Authorization header used and PAT never leaked to storage or .git/config
    expect(seenAuthHeaders.some((h) => h === `Bearer ${testToken}`)).toBe(true);
    const leaked = await page.evaluate((token) => {
      const ls = Object.keys(localStorage).some((k) =>
        String(localStorage.getItem(k) || '').includes(token)
      );
      const ss = Object.keys(sessionStorage).some((k) =>
        String(sessionStorage.getItem(k) || '').includes(token)
      );
      const wb = (window as unknown as { __codelabIde: { getFiles: () => Record<string, string> } })
        .__codelabIde;
      const inFiles = Object.values(wb.getFiles()).some((v) => String(v).includes(token));
      return { ls, ss, inFiles };
    }, testToken);
    expect(leaked).toEqual({ ls: false, ss: false, inFiles: false });

    // Disconnect clears session token
    await page.click('#cl-scm-github-disconnect-btn');
    await expect(page.locator('#cl-scm-github-connect-btn')).toBeVisible();
  });
});
