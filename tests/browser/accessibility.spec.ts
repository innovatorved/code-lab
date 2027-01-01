import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Accessibility E2E regression tests covering:
 * - Statusbar landmark semantics & label-in-name
 * - Dedicated polite runtime status announcer (without focus movement)
 * - Programmatic accessible names on workbench controls
 * - Skip link keyboard focus & main landmark deduplication
 * - SQL diagnostics persistent live region (not display: none)
 * - Cloud IDE 320px narrow-viewport reflow & #progress-box live region
 */

const DIST_DIR = path.resolve(__dirname, '../../dist');

async function interceptCdnToLocalDist(page: import('@playwright/test').Page) {
  await page.route('https://cdn.jsdelivr.net/**', async (route) => {
    const url = route.request().url();
    const match = url.match(/\/@innovatorved\/code-lab@[^/]+\/dist\/(.+)$/);
    if (match) {
      const localPath = path.join(DIST_DIR, match[1]);
      if (fs.existsSync(localPath)) {
        const contentType = localPath.endsWith('.css') ? 'text/css' : 'text/javascript';
        await route.fulfill({ status: 200, contentType, body: fs.readFileSync(localPath) });
        return;
      }
    }
    await route.abort();
  });
}

test.describe('Workbench & Host Accessibility', () => {
  test('standalone workbench exposes valid landmarks, skip link, statusbar semantics, and named controls', async ({
    page
  }) => {
    await interceptCdnToLocalDist(page);
    await page.goto('/workbench?theme=dark&persist=0');
    await expect(page.locator('#cl-statusbar')).toBeVisible();

    // Footer keeps native contentinfo role (no role="status" or aria-live)
    const statusbarAttrs = await page.locator('#cl-statusbar').evaluate((el) => ({
      tag: el.tagName,
      role: el.getAttribute('role'),
      ariaLive: el.getAttribute('aria-live')
    }));
    expect(statusbarAttrs).toEqual({ tag: 'FOOTER', role: null, ariaLive: null });

    // Dedicated visually hidden announcer exists
    await expect(page.locator('#cl-status-announcer')).toHaveAttribute('role', 'status');
    await expect(page.locator('#cl-status-announcer')).toHaveAttribute('aria-live', 'polite');

    // Non-Git workspace hides statusbar-scm and renders zero Explorer git badges
    const scmBtn = page.locator('[data-cl-action="statusbar-scm"]');
    await expect(scmBtn).toBeHidden();
    await expect(page.locator('#cl-explorer-list [data-git-status]')).toHaveCount(0);

    const probsBtn = page.locator('[data-cl-action="statusbar-problems"]');
    const probsVisible = (await probsBtn.innerText()).trim();
    const probsLabel = await probsBtn.getAttribute('aria-label');
    expect(probsLabel || '').toContain(probsVisible);

    // Split run trigger & sibling explorer toolbar buttons have accessible names, and role="tree" has no non-treeitem buttons
    await expect(page.locator('#cl-split-run-trigger')).toHaveAttribute(
      'aria-label',
      'More Execution Options'
    );
    await expect(page.locator('#cl-explorer-list .codelab-node-action')).toHaveCount(0);
    const toolbarActions = page.locator(
      '#cl-sidebar-explorer .codelab-explorer__actions .codelab-explorer__btn'
    );
    const toolbarActionCount = await toolbarActions.count();
    expect(toolbarActionCount).toBeGreaterThan(0);
    for (let i = 0; i < toolbarActionCount; i++) {
      const label = await toolbarActions.nth(i).getAttribute('aria-label');
      expect((label || '').trim().length).toBeGreaterThan(0);
    }

    // Standalone mount assigns exactly one main landmark
    await expect(page.locator('main, [role="main"]')).toHaveCount(1);

    // First Tab focuses a visible skip link pointing to the main landmark
    await page.keyboard.press('Tab');
    const skipLink = page.locator('.codelab-skip-link');
    await expect(skipLink).toBeFocused();
    const box = await skipLink.boundingBox();
    expect(box && box.width > 40 && box.height > 15).toBeTruthy();

    // Initializing a Git repository reveals statusbar-scm with aria-label matching visible branch text
    await page.locator('[data-cl-activity="scm"]').click();
    await expect(page.locator('#cl-scm-init-btn')).toBeVisible();
    await page.locator('#cl-scm-init-btn').click();
    await expect(scmBtn).toBeVisible();
    const scmVisible = (await scmBtn.innerText()).trim();
    const scmLabel = await scmBtn.getAttribute('aria-label');
    expect(scmVisible).toBe('main');
    expect(scmLabel || '').toContain(scmVisible);
    await page.locator('[data-cl-activity="explorer"]').click();
    await expect(page.locator('#cl-explorer-list [data-git-status="U"]').first()).toBeVisible();
  });

  test('host pages with <main> avoid duplicate main landmarks and expose focus-visible skip links', async ({
    page
  }) => {
    await interceptCdnToLocalDist(page);
    for (const url of [
      '/examples/index.html',
      '/examples/guided-lab-embed.html',
      '/examples/sql-playground-embed.html',
      '/cloud-ide?blank=1'
    ]) {
      await page.goto(url);
      await page.waitForSelector('main', { timeout: 15000 });
      await expect(page.locator('main, [role="main"]')).toHaveCount(1);

      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          text: (el.textContent || '').trim(),
          w: rect.width,
          h: rect.height
        };
      });
      expect(focused?.tag).toBe('A');
      expect(focused?.text).toMatch(/Skip to main content/i);
      expect((focused?.w || 0) > 40 && (focused?.h || 0) > 15).toBeTruthy();
    }
  });

  test('SQL diagnostics live region remains mounted in accessibility tree without display: none', async ({
    page
  }) => {
    await interceptCdnToLocalDist(page);
    await page.goto('/examples/sql-playground-embed.html');
    const diag = page.locator('.cl-sql-diagnostics');
    await expect(diag).toHaveAttribute('role', 'status');
    await expect(diag).toHaveAttribute('aria-live', 'polite');

    const displayWhenEmpty = await diag.evaluate((el) => window.getComputedStyle(el).display);
    expect(displayWhenEmpty).not.toBe('none');
  });

  test('Cloud IDE landing overlay reflows at 320px width without clipping or horizontal overflow and keeps #progress-box mounted', async ({
    page
  }) => {
    await interceptCdnToLocalDist(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/cloud-ide');
    await expect(page.locator('.landing-card')).toBeVisible();

    const progressBox = page.locator('#progress-box');
    await expect(progressBox).toHaveAttribute('role', 'log');
    await expect(progressBox).toHaveAttribute('aria-live', 'polite');
    await expect(progressBox).toHaveAttribute('aria-atomic', 'false');
    const progressDisplay = await progressBox.evaluate((el) => window.getComputedStyle(el).display);
    expect(progressDisplay).not.toBe('none');

    const metrics = await page.evaluate(() => {
      const overlay = document.querySelector('.landing-overlay') as HTMLElement;
      const card = document.querySelector('.landing-card') as HTMLElement;
      const cardRect = card.getBoundingClientRect();
      const before = overlay.scrollTop;
      overlay.scrollTop = overlay.scrollHeight;
      const after = overlay.scrollTop;
      overlay.scrollTop = 0;
      return {
        cardTop: cardRect.top,
        overlayScrollWidth: overlay.scrollWidth,
        overlayClientWidth: overlay.clientWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        docClientWidth: document.documentElement.clientWidth,
        scrollable: after > before
      };
    });

    expect(metrics.cardTop).toBeGreaterThanOrEqual(0);
    expect(metrics.overlayScrollWidth).toBeLessThanOrEqual(metrics.overlayClientWidth);
    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.docClientWidth);
    expect(metrics.scrollable).toBe(true);
  });
});
