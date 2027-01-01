import { expect, test } from '@playwright/test';

test.describe('Explorer Timeline: per-file Git commits and IndexedDB Local History', () => {
  test.use({ serviceWorkers: 'block' });

  test('records Local History across reloads in a non-Git workspace, inspects diff, restores safely, and clears history', async ({
    page
  }) => {
    const labId = `timeline-e2e-${Date.now()}`;
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto(`/workbench?theme=dark&lab=${encodeURIComponent(labId)}`);
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );

    // Save two distinct edits to the active file
    const activeFile = await page.evaluate(() => {
      const wb = (
        window as unknown as {
          __codelabIde: {
            getFiles: () => Record<string, string>;
            setFile: (p: string, c: string) => void;
            openFile: (p: string) => void;
            saveActiveFile: (opts?: Record<string, unknown>) => boolean;
          };
        }
      ).__codelabIde;
      wb.setFile('sandbox.js', 'export const version = 1;\nconsole.log("v1");\n');
      wb.openFile('sandbox.js');
      wb.saveActiveFile({ manual: true });
      wb.setFile('sandbox.js', 'export const version = 2;\nconsole.log("v2");\n');
      wb.saveActiveFile({ manual: true });
      return 'sandbox.js';
    });

    // Open Timeline section
    const timelineDetails = page.locator('#cl-explorer-timeline');
    const isOpen = await timelineDetails.evaluate((el) => (el as HTMLDetailsElement).open);
    if (!isOpen) {
      await timelineDetails.locator('summary .codelab-timeline-summary__title').click();
    }

    const localItems = page.locator(
      '#cl-explorer-timeline-body .codelab-timeline-item[data-timeline-provider="local"]'
    );
    await expect(localItems).toHaveCount(2);

    // Full page reload to verify IndexedDB persistence
    await page.reload();
    await page.waitForFunction(() =>
      Boolean((window as unknown as { __codelabIde?: unknown }).__codelabIde)
    );
    await page.evaluate((file) => {
      const wb = (window as unknown as { __codelabIde: { openFile: (p: string) => void } })
        .__codelabIde;
      wb.openFile(file);
    }, activeFile);

    const isOpenAfterReload = await timelineDetails.evaluate(
      (el) => (el as HTMLDetailsElement).open
    );
    if (!isOpenAfterReload) {
      await timelineDetails.locator('summary .codelab-timeline-summary__title').click();
    }

    await expect(localItems).toHaveCount(2);

    // Introduce broken unsaved code, then inspect diff against v1 snapshot
    await page.evaluate((file) => {
      const wb = (
        window as unknown as { __codelabIde: { setFile: (p: string, c: string) => void } }
      ).__codelabIde;
      wb.setFile(file, 'export const version = "BROKEN";\n');
    }, activeFile);

    await localItems.last().locator('[data-cl-action="timeline-open-local-diff"]').click();
    const diffHost = page.locator('#cl-inline-diff-container');
    await expect(diffHost).toBeVisible();
    await expect(diffHost.locator('.codelab-scm-diff-header')).toContainText('sandbox.js');
    await page.screenshot({ path: '/tmp/timeline-local-history-diff.png' });

    // Click Restore on the v1 Local History entry
    await localItems.last().locator('[data-cl-action="timeline-restore-local"]').click();
    await expect(diffHost).toBeHidden();

    const restoredText = await page.evaluate((file) => {
      const wb = (window as unknown as { __codelabIde: { getFiles: () => Record<string, string> } })
        .__codelabIde;
      return wb.getFiles()[file];
    }, activeFile);
    expect(restoredText).toContain('version = 1');

    // Pre-restore snapshot should now be in Local History (3 entries total)
    await expect(localItems).toHaveCount(3);
    await expect(localItems.first()).toContainText('Before Restore');

    // Clear Local History for active file
    await page.click('#cl-timeline-clear-local');
    await expect(localItems).toHaveCount(0);
    await expect(page.locator('#cl-explorer-timeline-body')).toContainText(
      'No timeline events recorded for this file yet.'
    );
  });

  test('interleaves per-file Git commits with Local History saves and supports provider filters', async ({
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
    await expect(page.locator('#cl-scm-branch-select')).toBeVisible();

    await page.evaluate(() => {
      const wb = (
        window as unknown as { __codelabIde: Record<string, (...args: unknown[]) => unknown> }
      ).__codelabIde;
      wb.setFile('alpha.js', 'export const a = 1;\n');
      wb.setFile('beta.js', 'export const b = 1;\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Initial files');

      // Commit touching only beta.js
      wb.setFile('beta.js', 'export const b = 2;\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Beta-only change');

      // Commit touching alpha.js
      wb.setFile('alpha.js', 'export const a = 2;\n');
      wb.stageAllGitFiles();
      wb.commitGitChanges('Alpha feature update');

      // Switch to Explorer, open alpha.js, and make a local save
      wb.openFile('alpha.js');
      wb.setFile('alpha.js', 'export const a = 3;\n');
      wb.saveActiveFile({ manual: true });
    });

    await page.click('[data-cl-activity="explorer"]');
    const timelineDetails = page.locator('#cl-explorer-timeline');
    const isOpen = await timelineDetails.evaluate((el) => (el as HTMLDetailsElement).open);
    if (!isOpen) {
      await timelineDetails.locator('summary .codelab-timeline-summary__title').click();
    }

    const timelineBody = page.locator('#cl-explorer-timeline-body');
    await expect(timelineBody).toContainText('Alpha feature update');
    await expect(timelineBody).toContainText('File Saved');
    await expect(timelineBody).not.toContainText('Beta-only change');

    await page.screenshot({ path: '/tmp/timeline-git-and-local.png' });

    // Clicking Git commit opens commit diff
    await timelineBody
      .locator(
        '.codelab-timeline-item[data-timeline-provider="git"] [data-cl-action="timeline-open-git-diff"]'
      )
      .first()
      .click();
    await expect(page.locator('#cl-inline-diff-container')).toBeVisible();
    await page.click('[data-cl-action="scm-close-diff"]');

    // Toggle Git filter off
    await page.click('#cl-timeline-filter-git');
    await expect(page.locator('#cl-timeline-filter-git')).toHaveAttribute('aria-pressed', 'false');
    await expect(timelineBody).not.toContainText('Alpha feature update');
    await expect(timelineBody).toContainText('File Saved');

    // Toggle Git filter back on, Local filter off
    await page.click('#cl-timeline-filter-git');
    await page.click('#cl-timeline-filter-local');
    await expect(page.locator('#cl-timeline-filter-local')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    await expect(timelineBody).toContainText('Alpha feature update');
    await expect(timelineBody).not.toContainText('File Saved');
  });
});
