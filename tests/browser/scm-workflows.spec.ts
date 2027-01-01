import { expect, test } from '@playwright/test';

test.describe('Source Control commit diffs, stashes, branch actions, and merge conflicts', () => {
  test.use({ serviceWorkers: 'block' });

  test('expands commit history, opens read-only commit diff, manages stashes, merges & resolves conflicts, and deletes branch', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/workbench?theme=dark&persist=0');
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );

    // Initialize git repo, make two commits on main
    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.openScmView();
    });

    await page.click('#cl-scm-init-btn');
    await expect(page.locator('#cl-scm-branch-select')).toBeVisible();

    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.setFile('app.js', 'const greeting = "hello";\nconsole.log(greeting);\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Initial commit');
      wb.setFile('app.js', 'const greeting = "hello world";\nconsole.log(greeting);\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Update greeting message');
      wb.openScmView();
    });

    // 1. Expand commit in Commit History and open per-file read-only diff
    const firstCommitBtn = page.locator('[data-cl-action="scm-toggle-commit"]').first();
    await expect(firstCommitBtn).toContainText('Update greeting message');
    await firstCommitBtn.click();

    const commitDetails = page.locator('.codelab-scm-commit-details').first();
    await expect(commitDetails).toBeVisible();
    await expect(commitDetails).toContainText('CodeLab Developer');
    const commitFileBtn = commitDetails.locator('[data-cl-action="scm-open-commit-file"]').first();
    await expect(commitFileBtn).toContainText('app.js');
    await commitFileBtn.click();

    const diffHost = page.locator('#cl-inline-diff-container');
    await expect(diffHost).toBeVisible();
    await expect(diffHost.locator('.codelab-scm-diff-header')).toContainText('app.js');
    await page.screenshot({ path: '/tmp/scm-commit-diff.png' });

    await page.click('[data-cl-action="scm-close-diff"]');
    await expect(diffHost).toBeHidden();

    // 2. Stashes: create, apply, pop, and drop with confirmation
    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.setFile('app.js', 'const greeting = "wip stash";\nconsole.log(greeting);\n');
      wb.setFile('scratch.txt', 'untracked note\n');
      wb.openScmView();
    });

    await page.click('#cl-scm-stash-toggle-btn');
    await expect(page.locator('#cl-scm-stash-form')).toBeVisible();
    await page.fill('#cl-scm-stash-message-input', 'WIP greeting experiment');
    await page.check('#cl-scm-stash-untracked-input');
    await page.click('#cl-scm-stash-submit-btn');

    const stashRow = page.locator('#cl-scm-stashes-list .codelab-scm-stash-row').first();
    await expect(stashRow).toContainText('WIP greeting experiment');
    await page.screenshot({ path: '/tmp/scm-stashes.png' });

    // Apply stash (keeps entry)
    await stashRow.locator('[data-cl-action="scm-stash-apply"]').click();
    const afterApply = await page.evaluate(() => {
      const wb = (window as unknown as { __codelabIde: { getFiles: () => Record<string, string> } })
        .__codelabIde;
      return wb.getFiles()['app.js'];
    });
    expect(afterApply).toContain('wip stash');
    await expect(page.locator('#cl-scm-stashes-list .codelab-scm-stash-row')).toHaveCount(1);

    // Drop stash via confirmation dialog
    await stashRow.locator('[data-cl-action="scm-stash-drop"]').click();
    await expect(page.locator('#cl-drop-stash-confirm-btn')).toBeVisible();
    await page.click('#cl-drop-stash-confirm-btn');
    await expect(page.locator('#cl-scm-stashes-list')).toContainText('No stashes saved.');

    // Reset dirty files before branching
    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.discardGitFile('app.js');
      wb.discardGitFile('scratch.txt');
    });

    // 3. Create feature branch, make conflicting edits on both branches, merge via branch bar
    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.createGitBranch('feature/conflict-demo', true);
      wb.setFile('app.js', 'const greeting = "hello from feature";\nconsole.log(greeting);\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Feature greeting');
      wb.checkoutGitBranch('main');
      wb.setFile('app.js', 'const greeting = "hello from main";\nconsole.log(greeting);\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Main greeting');
      wb.openScmView();
    });

    await page.click('#cl-scm-merge-branch-btn');
    await expect(page.locator('#cl-scm-merge-branch-form')).toBeVisible();
    await page.selectOption('#cl-scm-merge-branch-select', 'feature/conflict-demo');
    await page.click('#cl-scm-merge-branch-submit');

    // Conflicted file appears in Merge Changes and conflict banner + Monaco CodeLens are visible
    await expect(page.locator('#cl-scm-merge-list')).toContainText('app.js');
    await expect(page.locator('#cl-conflict-banner')).toBeVisible();
    await expect(page.locator('#cl-conflict-banner')).toContainText('Merge Conflict');
    const codeLensBar = page.locator('.codelens-decoration').first();
    await expect(codeLensBar).toContainText('Accept Current Change', { timeout: 10_000 });
    await expect(codeLensBar).toContainText('Accept Incoming Change');
    await expect(codeLensBar).toContainText('Accept Both Changes');
    await expect(codeLensBar).toContainText('Compare Changes');
    await page.screenshot({ path: '/tmp/scm-merge-conflict.png' });

    // Attempting to stage conflicted file is blocked with warning
    const stagedBeforeResolve = await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      return wb.stageGitFile('app.js');
    });
    expect(stagedBeforeResolve).toBe(false);

    // Resolve conflict directly via Monaco inline CodeLens "Accept Incoming Change"
    await codeLensBar.getByText('Accept Incoming Change').click();
    await expect(page.locator('#cl-conflict-banner')).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('#cl-scm-merge-list')).toHaveCount(0);

    const resolvedContent = await page.evaluate(() => {
      const wb = (window as unknown as { __codelabIde: { getFiles: () => Record<string, string> } })
        .__codelabIde;
      return wb.getFiles()['app.js'];
    });
    expect(resolvedContent).toContain('hello from feature');
    expect(resolvedContent).not.toContain('<<<<<<<');

    // Now staging and committing succeeds cleanly
    await page.click('[data-cl-action="scm-stage-all"]');
    await page.fill('#cl-scm-commit-input', 'Merge feature/conflict-demo');
    await page.click('#cl-scm-commit-btn');
    await expect(page.locator('[data-cl-action="scm-toggle-commit"]').first()).toContainText(
      'Merge feature/conflict-demo'
    );

    // 4. Delete non-active branch via branch bar + confirmation dialog
    await page.click('#cl-scm-delete-branch-btn');
    await expect(page.locator('#cl-scm-delete-branch-form')).toBeVisible();
    await page.selectOption('#cl-scm-delete-branch-select', 'feature/conflict-demo');
    await page.click('#cl-scm-delete-branch-submit');
    await expect(page.locator('#cl-delete-branch-confirm-btn')).toBeVisible();
    await page.click('#cl-delete-branch-confirm-btn');

    const branchesAfterDelete = await page.evaluate(() => {
      const wb = (
        window as unknown as {
          __codelabIde: { listGitBranches: () => Array<{ name: string; current: boolean }> };
        }
      ).__codelabIde;
      return wb.listGitBranches().map((b) => b.name);
    });
    expect(branchesAfterDelete).toEqual(['main']);
  });

  test('recovers from DIRTY_WORKTREE pull error using Stash and Pull button', async ({ page }) => {
    const baseCommitSha = '1111111111111111111111111111111111111111';
    const baseTreeSha = '2222222222222222222222222222222222222222';
    const remoteCommitSha = '3333333333333333333333333333333333333333';
    const remoteTreeSha = '4444444444444444444444444444444444444444';
    let remoteAdvanced = false;

    const corsHeaders = {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'authorization, accept, content-type'
    };

    await page.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      const url = req.url();
      if (req.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      if (url.endsWith('/repos/acme/stash-demo')) {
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
            sha: remoteAdvanced ? remoteTreeSha : baseTreeSha,
            tree: [{ path: 'index.js', type: 'blob', size: 24, sha: 'blob-index' }]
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
              sha: remoteAdvanced ? remoteCommitSha : baseCommitSha,
              commit: {
                message: remoteAdvanced ? 'Remote update' : 'Initial commit',
                tree: { sha: remoteAdvanced ? remoteTreeSha : baseTreeSha },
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
      if (url.includes('/git/ref/heads/main')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({
            ref: 'refs/heads/main',
            object: { sha: remoteAdvanced ? remoteCommitSha : baseCommitSha }
          })
        });
        return;
      }
      if (url.includes('/compare/')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({
            status: 'ahead',
            ahead_by: 1,
            behind_by: 0,
            commits: [
              {
                sha: remoteCommitSha,
                commit: {
                  message: 'Remote update',
                  tree: { sha: remoteTreeSha },
                  author: { name: 'acme', date: '2026-01-02T00:00:00Z' }
                }
              }
            ],
            files: [{ filename: 'index.js', status: 'modified' }]
          })
        });
        return;
      }
      if (url.includes('/git/commits/')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          body: JSON.stringify({
            sha: remoteCommitSha,
            message: 'Remote update',
            tree: { sha: remoteTreeSha },
            author: { name: 'acme', date: '2026-01-02T00:00:00Z' }
          })
        });
        return;
      }
      await route.fulfill({ status: 404, headers: corsHeaders, body: '{}' });
    });

    await page.route('https://raw.githubusercontent.com/**', async (route) => {
      const body = remoteAdvanced ? 'console.log("from remote");\n' : 'console.log("initial");\n';
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body
      });
    });

    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/workbench?theme=dark&persist=0');
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );

    await page.evaluate(async () => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      await wb.cloneRepo('https://github.com/acme/stash-demo');
      wb.setFile('index.js', 'console.log("dirty local edit");\n');
      wb.openScmView();
    });

    remoteAdvanced = true;
    await page.click('#cl-scm-pull-btn');

    // Error banner displays Stash and Pull recovery button
    await expect(page.locator('#cl-scm-remote-notice')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#cl-scm-stash-and-pull-btn')).toBeVisible();
    await page.screenshot({ path: '/tmp/scm-dirty-pull-recovery.png' });

    // Clicking Stash and Pull stashes local edits, completes pull, and shows stash entry
    await page.click('#cl-scm-stash-and-pull-btn');
    await expect(page.locator('#cl-scm-remote-notice')).toContainText('Pulled', {
      timeout: 10_000
    });
    await expect(page.locator('#cl-scm-stashes-list .codelab-scm-stash-row')).toHaveCount(1);

    const pulledContent = await page.evaluate(() => {
      const wb = (window as unknown as { __codelabIde: { getFiles: () => Record<string, string> } })
        .__codelabIde;
      return wb.getFiles()['index.js'];
    });
    expect(pulledContent).toContain('from remote');
  });

  test('supports Commit (Amend), Undo Last Commit, inline & Status Bar Git Blame, and paginated searchable history', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/workbench?theme=dark&persist=0');
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );

    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.openScmView();
    });

    await page.click('#cl-scm-init-btn');
    await expect(page.locator('#cl-scm-amend-btn')).toBeVisible();
    await expect(page.locator('#cl-scm-undo-commit-btn')).toBeVisible();

    // Seed 12 commits so history pagination (Load More) and blame are exercised
    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.setFile(
        'main.js',
        'const version = 1;\nconst status = "ready";\nconsole.log(version, status);\n'
      );
      wb.stageAllGitFiles();
      wb.commitGitChanges('Initial scaffold');
      for (let i = 2; i <= 12; i++) {
        wb.setFile(
          'main.js',
          `const version = ${i};\nconst status = "ready";\nconsole.log(version, status);\n`
        );
        wb.stageAllGitFiles();
        wb.commitGitChanges(`Release step #${i}`);
      }
      wb.openFile('main.js');
      wb.openScmView();
    });

    // Verify paginated history (10 visible + Load More button)
    await expect(page.locator('.codelab-scm-commit-item')).toHaveCount(10);
    await expect(page.locator('#cl-scm-history-load-more')).toBeVisible();

    // Toggle Git Blame via Status Bar button
    const blameBtn = page.locator('#cl-status-git-blame');
    await expect(blameBtn).toBeVisible();
    await expect(blameBtn).toContainText('Blame: Off');
    await blameBtn.click();
    await expect(blameBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(blameBtn).toContainText('CodeLab Developer');
    await expect(page.locator('.codelab-git-blame-inline')).toBeVisible();
    await expect(page.locator('.codelab-git-blame-inline')).toContainText('CodeLab Developer');
    await page.screenshot({ path: '/tmp/scm-blame-and-history.png' });

    // Click Load More to expand beyond 10 commits
    await page.click('#cl-scm-history-load-more');
    await expect(page.locator('.codelab-scm-commit-item')).toHaveCount(12);
    await expect(page.locator('#cl-scm-history-load-more')).toBeHidden();

    // Filter Commit History by message
    await page.fill('#cl-scm-history-filter', 'Initial scaffold');
    await expect(page.locator('.codelab-scm-commit-item')).toHaveCount(1);
    await expect(page.locator('.codelab-scm-commit-msg').first()).toContainText('Initial scaffold');
    await page.fill('#cl-scm-history-filter', '');
    await expect(page.locator('.codelab-scm-commit-item')).toHaveCount(10);

    // Commit (Amend) with a new message updates HEAD without growing commit count
    await page.fill('#cl-scm-commit-input', 'Release step #12 (amended)');
    await page.click('#cl-scm-amend-btn');
    await expect(page.locator('.codelab-scm-commit-msg').first()).toContainText(
      'Release step #12 (amended)'
    );
    const countAfterAmend = await page.evaluate(() => {
      const wb = (window as unknown as { __codelabIde: { getGitLog: (n: number) => unknown[] } })
        .__codelabIde;
      return wb.getGitLog(50).length;
    });
    expect(countAfterAmend).toBe(12);

    // Undo Last Commit resets softly, keeps edits staged, and restores commit message
    await page.click('#cl-scm-undo-commit-btn');
    await expect(page.locator('#cl-scm-commit-input')).toHaveValue('Release step #12 (amended)');
    await expect(page.locator('#cl-scm-staged-list')).toContainText('main.js');
    await page.screenshot({ path: '/tmp/scm-undo-last-commit.png' });
  });
});
