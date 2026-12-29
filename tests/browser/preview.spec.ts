import { test, expect } from '@playwright/test';
import {
  HOST_ORIGIN,
  mountPreview,
  openPreview,
  readPreviewCsp,
  waitForPreviewMessage
} from './preview-harness';

/**
 * Browser-level Web Preview hardening (N-01).
 *
 * The preview document is sandboxed **without** `allow-same-origin`, so it has
 * an opaque origin. Two consequences these specs pin down:
 *
 *   1. `'self'` matches nothing inside the frame — the CSP must name the host
 *      origin literally or the app's own assets are blocked.
 *   2. Preview code cannot touch `parent.document` or host storage, while
 *      inline scripts, `postMessage` and shimmed storage keep working.
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/browser/fixtures/');
});

test('preview iframe is sandboxed without allow-same-origin', async ({ page }) => {
  await mountPreview(
    page,
    '<!doctype html><html><head><title>App</title></head><body>preview</body></html>'
  );

  const attrs = await page.evaluate(() => {
    const iframe = document.querySelector('#cl-preview-iframe');
    return {
      sandbox: iframe ? iframe.getAttribute('sandbox') : null,
      allow: iframe ? iframe.getAttribute('allow') : null,
      referrerpolicy: iframe ? iframe.getAttribute('referrerpolicy') : null
    };
  });

  expect(attrs.sandbox).toContain('allow-scripts');
  expect(attrs.sandbox).toContain('allow-forms');
  // allow-scripts + allow-same-origin lets a preview rewrite its own sandbox.
  expect(attrs.sandbox).not.toContain('allow-same-origin');
  expect(attrs.allow).toContain('camera');
  expect(attrs.allow).toContain('geolocation');
  expect(attrs.referrerpolicy).toBe('no-referrer-when-downgrade');
});

test("preview CSP names the host origin because 'self' would be opaque", async ({ page }) => {
  await mountPreview(page, '<!doctype html><html><head></head><body>hello</body></html>');

  const policy = await page.evaluate(() => window.__codelabTest.ide._previewPolicy());
  expect(policy).toContain(`default-src ${HOST_ORIGIN} data: blob:`);
  expect(policy).toContain("object-src 'none'");
  const beforeAncestors = policy.slice(0, policy.indexOf('frame-ancestors'));
  expect(beforeAncestors).not.toContain("'self'");

  const srcdoc = await readPreviewCsp(page);
  expect(srcdoc).toContain('http-equiv="Content-Security-Policy"');
  expect(srcdoc).toContain('data-codelab-preview-shims');
  expect(srcdoc).toContain('<base href="/__preview/3000/">');
  // Exactly one policy and one set of shims.
  expect(srcdoc.match(/Content-Security-Policy/g)).toHaveLength(1);
  expect(srcdoc.match(/data-codelab-preview-shims/g)).toHaveLength(1);
});

test('inline scripts run inside the sandbox', async ({ page }) => {
  const message = waitForPreviewMessage(page, 'code-lab-inline-ran');
  await mountPreview(
    page,
    '<!doctype html><html><body><script>parent.postMessage({ type: "code-lab-inline-ran" }, "*");</script><p>hi</p></body></html>'
  );

  expect(await message).not.toBeNull();
});

test('a third-party script is blocked and reported in the toolbar', async ({ page }) => {
  const message = waitForPreviewMessage(page, 'code-lab-evil-ran', 2000);
  await mountPreview(
    page,
    '<!doctype html><html><body><script src="https://evil.example/x.js"></script><p>preview</p></body></html>'
  );

  expect(await message).toBeNull();
  await expect(page.locator('#cl-preview-csp-status')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#cl-preview-csp-status')).toContainText('evil.example');
});

test('a CSP violation is emitted to hosts via preview-violation', async ({ page }) => {
  await mountPreview(page, '<!doctype html><html><body><p>idle</p></body></html>');

  const detail = page.evaluate(
    () =>
      new Promise<any>((resolve) => {
        window.__codelabTest.ide.on('preview-violation', (value: any) => resolve(value));
      })
  );

  await openPreview(
    page,
    '<!doctype html><html><body><script src="https://evil.example/tracker.js"></script></body></html>',
    3001
  );

  const violation = await detail;
  expect(violation.blockedURI).toContain('evil.example');
  expect(violation.directive).toContain('script-src');
});

test('preview defaults to bottom drawer on 768px viewport and right split pane on 1280px viewport', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 800 });
  await mountPreview(page, '<!doctype html><html><body><h1>Narrow</h1></body></html>');

  await expect(page.locator('.codelab-workspace')).not.toHaveClass(/has-preview-split/);
  await expect(page.locator('#cl-preview-split')).toBeHidden();
  await expect(
    page.locator('[data-cl-action="preview-dock-toggle"]').filter({ visible: true }).first()
  ).toContainText('Dock Right');

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await mountPreview(page, '<!doctype html><html><body><h1>Desktop</h1></body></html>');

  await expect(page.locator('.codelab-workspace')).toHaveClass(/has-preview-split/);
  await expect(page.locator('#cl-preview-split')).toBeVisible();
  await expect(
    page.locator('[data-cl-action="preview-dock-toggle"]').filter({ visible: true }).first()
  ).toContainText('Dock Bottom');
  const drawerTab = await page.evaluate(() => (window as any).__codelabTest.ide.drawerTab);
  expect(drawerTab).toBe('terminal');
});

test('Auto-Reload toggle pauses live reloads during edits and highlights Reload until refreshed or resumed', async ({
  page
}) => {
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    (window as any).__previewRenderCount = 0;
    ide.portTable.registerServer(3000, {
      name: 'live-server',
      fetch: () => {
        (window as any).__previewRenderCount += 1;
        return new Response(
          `<!doctype html><html><body><p id="count">Render ${(window as any).__previewRenderCount}</p></body></html>`,
          { headers: { 'Content-Type': 'text/html' } }
        );
      }
    });
    await ide._openWebPreview(3000);
  });

  const autoReloadBtn = page
    .locator('[data-cl-action="preview-auto-reload-toggle"]')
    .filter({ visible: true })
    .first();
  const reloadBtn = page
    .locator('[data-cl-action="preview-reload"]')
    .filter({ visible: true })
    .first();
  const badge = page.locator('#cl-preview-reload-badge');

  await expect(autoReloadBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(badge).toBeHidden();
  expect(await page.evaluate(() => (window as any).__previewRenderCount)).toBe(1);

  // Pause Auto-Reload
  await autoReloadBtn.click();
  await expect(autoReloadBtn).toHaveAttribute('aria-pressed', 'false');

  // Edit workspace file -> must not reload after 300ms debounce, must highlight Reload with pending badge
  await page.evaluate(() => {
    (window as any).__codelabTest.ide._notifyCodeChange('index.js', 'console.log("edited");');
  });
  await page.waitForTimeout(420);

  expect(await page.evaluate(() => (window as any).__previewRenderCount)).toBe(1);
  await expect(reloadBtn).toHaveClass(/has-pending-changes/);
  await expect(badge).toBeVisible();

  // Manual Reload fetches fresh content and clears badge
  await reloadBtn.click();
  await expect.poll(() => page.evaluate(() => (window as any).__previewRenderCount)).toBe(2);
  await expect(reloadBtn).not.toHaveClass(/has-pending-changes/);
  await expect(badge).toBeHidden();

  // Edit again while paused, then re-enable Auto-Reload -> reloads automatically
  await page.evaluate(() => {
    (window as any).__codelabTest.ide._notifyCodeChange('index.js', 'console.log("edited-2");');
  });
  await expect(badge).toBeVisible();
  await autoReloadBtn.click();
  await expect(autoReloadBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).__previewRenderCount)).toBe(3);
  await expect(badge).toBeHidden();
});

test('Pop Out button and _popoutPreview are guarded by _previewSwReady', async ({ page }) => {
  await mountPreview(page, '<!doctype html><html><body><h1>SW Guard</h1></body></html>');

  const popoutBtn = page
    .locator('[data-cl-action="preview-popout"]')
    .filter({ visible: true })
    .first();
  const hint = page.locator('#cl-preview-hint');

  // Force _previewSwReady = false and verify disabled button, tooltip, hint, and blocked window.open
  const blockedResult = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._previewSwReady = false;
    ide._updatePreviewPopoutUI();
    let openedUrl: string | null = null;
    const origOpen = window.open;
    window.open = ((url?: string | URL) => {
      openedUrl = url ? String(url) : null;
      return null;
    }) as typeof window.open;
    try {
      const ret = ide._popoutPreview();
      return { ret, openedUrl };
    } finally {
      window.open = origOpen;
    }
  });

  expect(blockedResult.ret).toBeNull();
  expect(blockedResult.openedUrl).toBeNull();
  await expect(popoutBtn).toBeDisabled();
  await expect(popoutBtn).toHaveAttribute('title', /service worker/i);
  await expect(hint).toContainText(/service worker/i);

  // Flip _previewSwReady = true -> button enables and _popoutPreview opens /__preview/<port>/
  const allowedResult = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._previewSwReady = true;
    ide._updatePreviewPopoutUI();
    let openedUrl: string | null = null;
    const origOpen = window.open;
    window.open = ((url?: string | URL) => {
      openedUrl = url ? String(url) : null;
      return null;
    }) as typeof window.open;
    try {
      const ret = ide._popoutPreview();
      return { ret, openedUrl };
    } finally {
      window.open = origOpen;
    }
  });

  expect(allowedResult.ret).toBe('/__preview/3000/');
  expect(allowedResult.openedUrl).toBe('/__preview/3000/');
  await expect(popoutBtn).toBeEnabled();
});

test('concurrent port launches coalesce into one summary toast, sync status bar badge, and stay clear of toolbars and mobile activity bar', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/index.html');
  await page.waitForFunction(() => Boolean((window as any).__codelabTest?.ide));

  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setPanelVisible(true);
    ide.switchDrawerTab('terminal', { ensureVisible: true });
    for (const [port, name] of [
      [3001, 'worker-1'],
      [3002, 'worker-2'],
      [3003, 'worker-3'],
      [3000, 'load-balancer']
    ] as const) {
      ide.portTable.registerServer(port, {
        name,
        fetch: () =>
          new Response(`<!doctype html><html><body><h1>${name} :${port}</h1></body></html>`, {
            headers: { 'Content-Type': 'text/html' }
          })
      });
    }
  });

  const toasts = page.locator('#cl-toast-container .codelab-toast--port');
  await expect(toasts).toHaveCount(1);
  await expect(toasts.first()).toContainText('4 servers listening');
  await expect(toasts.first()).toContainText('Ports 3000, 3001, 3002, 3003');

  const statusPorts = page.locator('#cl-status-ports');
  await expect(statusPorts).toBeVisible();
  await expect(statusPorts).toContainText('4 ports');

  // Desktop: toast does not overlap the terminal drawer action bar.
  const desktopOverlap = await page.evaluate(() => {
    const toastEl = document.querySelector('#cl-toast-container .codelab-toast--port');
    const actionsEl = document.querySelector('.codelab-drawer__actions');
    if (!toastEl || !actionsEl) return { ok: false };
    const t = toastEl.getBoundingClientRect();
    const a = actionsEl.getBoundingClientRect();
    const overlaps = !(
      t.right <= a.left ||
      t.left >= a.right ||
      t.bottom <= a.top ||
      t.top >= a.bottom
    );
    return { ok: !overlaps, toastTop: t.top, actionsBottom: a.bottom };
  });
  expect(desktopOverlap.ok).toBe(true);

  // Mobile (375x812): toast stays clear of the left activity bar and settings icon.
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileClearance = await page.evaluate(() => {
    const toastEl = document.querySelector('#cl-toast-container .codelab-toast--port');
    const activityBar = document.querySelector('.codelab-activitybar');
    if (!toastEl || !activityBar) return { ok: false };
    const t = toastEl.getBoundingClientRect();
    const ab = activityBar.getBoundingClientRect();
    return {
      ok: t.left >= ab.right && t.right <= window.innerWidth,
      toastLeft: t.left,
      activityBarRight: ab.right,
      toastRight: t.right
    };
  });
  expect(mobileClearance.ok).toBe(true);

  // Return to desktop and test View Ports, status bar badge, Open Web Preview, close button, and stopping all servers.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#cl-toast-container [data-cl-action="open-ports-panel"]').click();
  await expect(page.locator('#cl-toast-container .codelab-toast--port')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).__codelabTest.ide.drawerTab))
    .toBe('ports');

  // Switch back to terminal and verify clicking #cl-status-ports opens Ports tab.
  await page.evaluate(() => {
    (window as any).__codelabTest.ide.switchDrawerTab('terminal', { ensureVisible: true });
  });
  await statusPorts.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__codelabTest.ide.drawerTab))
    .toBe('ports');

  // Re-trigger summary toast and verify single close button dismisses immediately.
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.switchDrawerTab('terminal', { ensureVisible: true });
    ide._enqueuePortToast({ port: 3000, name: 'load-balancer' });
    ide._enqueuePortToast({ port: 3001, name: 'worker-1' });
  });
  await expect(toasts).toHaveCount(1);
  await page.locator('#cl-toast-container [data-cl-action="dismiss-toast"]').click();
  await expect(toasts).toHaveCount(0);

  // Re-trigger summary toast and verify Open Web Preview targets primary port 3000.
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._enqueuePortToast({ port: 3001, name: 'worker-1' });
    ide._enqueuePortToast({ port: 3000, name: 'load-balancer' });
  });
  await page.locator('#cl-toast-container [data-cl-action="open-web-preview"]').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__codelabTest.ide.previewState?.port))
    .toBe(3000);

  // Stopping all servers hides #cl-status-ports.
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    for (const p of [3000, 3001, 3002, 3003]) ide.portTable.unregister(p);
  });
  await expect(statusPorts).toBeHidden();
});
