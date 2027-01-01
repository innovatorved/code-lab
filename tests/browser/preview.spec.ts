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
  await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
  await expect(
    page.locator('[data-cl-action="preview-dock-toggle"]').filter({ visible: true }).first()
  ).toContainText('Dock Right');

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await mountPreview(page, '<!doctype html><html><body><h1>Desktop</h1></body></html>');

  await expect(page.locator('.codelab-workspace')).toHaveClass(/has-preview-split/);
  await expect(page.locator('#cl-preview-split')).toBeVisible();
  await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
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

  await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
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
  await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
  await autoReloadBtn.click();
  await expect(autoReloadBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).__previewRenderCount)).toBe(3);
  await expect(badge).toBeHidden();
});

test('Pop Out button and _popoutPreview are guarded by _previewSwReady', async ({ page }) => {
  await mountPreview(page, '<!doctype html><html><body><h1>SW Guard</h1></body></html>');

  await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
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

test('preview console pill badges, severity filters, search, jump links, and clear-on-reload work end-to-end', async ({
  page
}) => {
  await mountPreview(
    page,
    `<!doctype html><html><body><h1 id="title">Console Demo</h1><script>
      console.log("hello-info");
      console.warn("careful-warn");
      setTimeout(() => {
        const err = new Error("demo-boom");
        err.stack = "Error: demo-boom\\n    at http://127.0.0.1:3000/src/demo.js:3:7";
        window.dispatchEvent(new ErrorEvent("error", {
          message: "demo-boom",
          filename: "http://127.0.0.1:3000/src/demo.js",
          lineno: 3,
          colno: 7,
          error: err
        }));
      }, 30);
    </script></body></html>`,
    {
      files: {
        'index.js': '',
        'src/demo.js': 'const x = 1;\nconst y = 2;\nthrow new Error("demo-boom");\n'
      }
    }
  );

  // Collapsed pill must show distinct error and warning badges while console drawer is closed
  const consoleDrawer = page.locator('#cl-preview-console');
  const pill = page.locator('#cl-preview-console-pill');
  await expect(consoleDrawer).toBeHidden();
  await expect(pill).toHaveClass(/has-errors/, { timeout: 5000 });
  await expect(pill.locator('.codelab-preview-console-badge--error')).toContainText('1');
  await expect(pill.locator('.codelab-preview-console-badge--warn')).toContainText('1');

  // Clicking the red pill opens console filtered to errors
  await pill.click();
  await expect(consoleDrawer).toBeVisible();
  const body = page.locator('#cl-preview-console-body');
  await expect(body).toContainText('demo-boom');
  await expect(body).not.toContainText('hello-info');

  // Click workspace jump link -> opens src/demo.js at line 3, col 7
  const jumpBtn = body.locator('[data-cl-action="preview-console-jump"]').first();
  await expect(jumpBtn).toContainText('src/demo.js:3');
  await jumpBtn.click();
  const jumpState = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    return { activeTab: ide.activeTab, cursorPos: ide.cursorPos };
  });
  expect(jumpState.activeTab).toBe('src/demo.js');
  expect(jumpState.cursorPos.lineNumber).toBe(3);
  expect(jumpState.cursorPos.column).toBe(7);

  // Switch filter to All and search by keyword without losing buffered logs
  await page.locator('[data-cl-action="preview-console-filter"][data-level="all"]').click();
  await expect(body).toContainText('hello-info');
  await expect(body).toContainText('careful-warn');
  await expect(body).toContainText('demo-boom');

  const searchInput = page.locator('#cl-preview-console-search');
  await searchInput.fill('careful');
  await expect(body).toContainText('careful-warn');
  await expect(body).not.toContainText('hello-info');
  await searchInput.fill('');

  // Toggle Clear on reload off -> reload preserves buffered logs
  const clearOnReloadBtn = page.locator('#cl-preview-console-clear-reload');
  await expect(clearOnReloadBtn).toHaveAttribute('aria-pressed', 'true');
  await clearOnReloadBtn.click();
  await expect(clearOnReloadBtn).toHaveAttribute('aria-pressed', 'false');

  const beforeReloadCount = await page.evaluate(
    () => (window as any).__codelabTest.ide.previewState.consoleLogs.length
  );
  await page.locator('[data-cl-action="preview-reload"]').filter({ visible: true }).first().click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__codelabTest.ide.previewState.consoleLogs.length)
    )
    .toBeGreaterThanOrEqual(beforeReloadCount);
});

test('preview console JS REPL evaluates sync, async, circular, and throwing expressions with history', async ({
  page
}) => {
  await mountPreview(
    page,
    '<!doctype html><html><body><h1 id="repl-heading">Hello REPL</h1><script>window.__replVal = 40;</script></body></html>'
  );

  // Open console drawer
  await page.locator('[data-cl-action="preview-console-toggle"]').first().click();
  const repl = page.locator('#cl-preview-console-repl');
  const body = page.locator('#cl-preview-console-body');
  await expect(repl).toBeVisible();

  // 1. Sync expression reading live preview DOM & window state
  await repl.fill('window.__replVal + 2');
  await repl.press('Enter');
  await expect(body).toContainText('42', { timeout: 5000 });

  await repl.fill('document.getElementById("repl-heading").textContent');
  await repl.press('Enter');
  await expect(body).toContainText('"Hello REPL"', { timeout: 5000 });

  // 2. Async Promise resolution
  await repl.fill('Promise.resolve({ ok: true, n: 7 })');
  await repl.press('Enter');
  await expect(body).toContainText('{"ok":true,"n":7}', { timeout: 5000 });

  // 3. Circular object serialization
  await repl.fill('(() => { const o = { a: 1 }; o.self = o; return o; })()');
  await repl.press('Enter');
  await expect(body).toContainText('[Circular]', { timeout: 5000 });

  // 4. Throwing expression renders error row without crashing
  await repl.fill('nonExistentVar.boom()');
  await repl.press('Enter');
  await expect(body.locator('.codelab-preview-console__row--repl-error')).toContainText(
    /ReferenceError/i,
    { timeout: 5000 }
  );

  // 5. Up/Down arrow history navigation
  await repl.press('ArrowUp');
  await expect(repl).toHaveValue('nonExistentVar.boom()');
  await repl.press('ArrowUp');
  await expect(repl).toHaveValue('(() => { const o = { a: 1 }; o.self = o; return o; })()');
  await repl.press('ArrowDown');
  await expect(repl).toHaveValue('nonExistentVar.boom()');
  await repl.press('ArrowDown');
  await expect(repl).toHaveValue('');
});

test('1280x800 split preview keeps single-row chrome, >=220px viewport with console open, resizable splitter, single-row console bar, and untruncated More popover', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mountPreview(
    page,
    `<!doctype html><html><body style="margin:0;padding:16px;background:#0e1015;color:#fff;font-family:sans-serif">
      <div id="react-card" style="padding:16px;border-radius:10px;background:#131924;border:1px solid #232c3d">
        <h1>Hello from React</h1>
        <p>Rendered entirely in your browser — no bundler, no server.</p>
        <div style="display:flex;gap:8px;align-items:center">
          <span id="counter-val">0</span>
          <button id="inc-btn">Increment</button>
          <button id="reset-btn">Reset</button>
          <input id="note-input" placeholder="Note" />
        </div>
      </div>
    </body></html>`
  );

  // Open the preview console
  await page.locator('[data-cl-action="preview-console-toggle"]').first().click();
  await expect(page.locator('#cl-preview-console')).toBeVisible();
  await expect(page.locator('#cl-splitter-preview-console')).toBeVisible();

  // 1. Single-row .codelab-preview-chrome with zero wrapped controls and visible port badge
  const chromeMetrics = await page.evaluate(() => {
    const chrome = document.querySelector('.codelab-preview-chrome') as HTMLElement;
    const items = Array.from(chrome.children).filter(
      (el) => !(el as HTMLElement).hidden && getComputedStyle(el).display !== 'none'
    );
    const tops = items.map((el) => Math.round(el.getBoundingClientRect().top));
    const minTop = Math.min(...tops);
    const maxTop = Math.max(...tops);
    return {
      chromeHeight: chrome.getBoundingClientRect().height,
      maxTopDelta: maxTop - minTop,
      portBadgeText: document.querySelector('#cl-preview-port-badge')?.textContent?.trim()
    };
  });
  expect(chromeMetrics.maxTopDelta).toBeLessThanOrEqual(4);
  expect(chromeMetrics.chromeHeight).toBeLessThanOrEqual(44);
  expect(chromeMetrics.portBadgeText).toBe(':3000');

  // 2. Viewport keeps >= 220px visible height and React counter controls are visible
  const layoutMetrics = await page.evaluate(() => {
    const preview = document.querySelector('.codelab-preview')!.getBoundingClientRect();
    const viewport = document.querySelector('#cl-preview-viewport')!.getBoundingClientRect();
    const consoleEl = document.querySelector('#cl-preview-console')!.getBoundingClientRect();
    const consoleBar = document
      .querySelector('.codelab-preview-console__bar')!
      .getBoundingClientRect();
    const barChildren = Array.from(
      document.querySelectorAll(
        '.codelab-preview-console__bar-left > *, .codelab-preview-console__bar-right > *'
      )
    );
    const barTops = barChildren.map((el) => Math.round(el.getBoundingClientRect().top));
    return {
      previewHeight: preview.height,
      viewportHeight: viewport.height,
      consoleHeight: consoleEl.height,
      consoleBarHeight: consoleBar.height,
      consoleBarWrapDelta: Math.max(...barTops) - Math.min(...barTops)
    };
  });
  expect(layoutMetrics.viewportHeight).toBeGreaterThanOrEqual(220);
  expect(layoutMetrics.consoleHeight).toBeGreaterThanOrEqual(120);
  expect(layoutMetrics.consoleHeight).toBeLessThanOrEqual(
    Math.ceil(layoutMetrics.previewHeight * 0.45) + 2
  );
  // 5. Console header bar renders on a single non-wrapping row
  expect(layoutMetrics.consoleBarWrapDelta).toBeLessThanOrEqual(4);
  expect(layoutMetrics.consoleBarHeight).toBeLessThanOrEqual(38);

  const frame = page.frameLocator('#cl-preview-iframe');
  await expect(frame.locator('#counter-val')).toBeVisible();
  await expect(frame.locator('#inc-btn')).toBeVisible();
  await expect(frame.locator('#reset-btn')).toBeVisible();
  await expect(frame.locator('#note-input')).toBeVisible();

  // 3. Drag horizontal splitter up to grow console, verify smooth resize + sessionStorage persistence + keyboard arrows
  const splitter = page.locator('#cl-splitter-preview-console');
  const box = await splitter.boundingBox();
  expect(box).not.toBeNull();
  const beforeH = layoutMetrics.consoleHeight;
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y - 60, { steps: 6 });
  await page.mouse.up();

  const afterDragH = await page.evaluate(
    () => document.querySelector('#cl-preview-console')!.getBoundingClientRect().height
  );
  expect(afterDragH).toBeGreaterThan(beforeH + 20);
  const persisted = await page.evaluate(() =>
    sessionStorage.getItem(
      `codelab:preview-console-height:${(window as any).__codelabTest.ide.labId || 'default'}`
    )
  );
  expect(Number(persisted)).toBeGreaterThanOrEqual(120);

  // Keyboard ArrowDown shrinks console, Enter resets to default
  await splitter.focus();
  await page.keyboard.press('ArrowDown');
  const afterArrowH = await page.evaluate(
    () => document.querySelector('#cl-preview-console')!.getBoundingClientRect().height
  );
  expect(afterArrowH).toBeLessThan(afterDragH);
  await page.keyboard.press('Enter');
  const afterResetStorage = await page.evaluate(() =>
    sessionStorage.getItem(
      `codelab:preview-console-height:${(window as any).__codelabTest.ide.labId || 'default'}`
    )
  );
  expect(afterResetStorage).toBeNull();

  // 4. More popover shows untruncated port name and full CSP host policy, and Escape closes it
  await page.locator('#cl-preview-more-btn').click();
  const popover = page.locator('#cl-preview-more-popover');
  await expect(popover).toBeVisible();
  const popoverInfo = await page.evaluate(() => {
    const select = document.querySelector('#cl-preview-port-select') as HTMLSelectElement;
    const csp = document.querySelector('#cl-preview-csp-badge') as HTMLElement;
    return {
      optionText: select?.options[select.selectedIndex]?.textContent || '',
      selectWidth: select?.getBoundingClientRect().width || 0,
      cspText: csp?.textContent || '',
      cspOverflow: csp ? csp.scrollWidth > csp.clientWidth + 1 : true
    };
  });
  expect(popoverInfo.optionText).toContain('Port 3000');
  expect(popoverInfo.selectWidth).toBeGreaterThan(200);
  expect(popoverInfo.cspText).toContain('CSP:');
  expect(popoverInfo.cspOverflow).toBe(false);

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
});

test('preview console keeps REPL entries visible across error, warn, and search filters', async ({
  page
}) => {
  await mountPreview(
    page,
    `<!doctype html><html><body><h1>Filter REPL</h1><script>
      window.__debugState = { count: 7 };
      console.log('filter-page-info');
      console.warn('filter-page-warn');
      setTimeout(() => {
        const err = new Error('filter-page-error');
        window.dispatchEvent(new ErrorEvent('error', {
          message: 'Uncaught Error: filter-page-error',
          filename: location.origin + '/__preview/3000/src/demo.js',
          lineno: 1,
          colno: 1,
          error: err
        }));
      }, 30);
    </script></body></html>`,
    {
      files: {
        'index.js': '',
        'src/demo.js': 'throw new Error("filter-page-error");\n'
      }
    }
  );

  const pill = page.locator('#cl-preview-console-pill');
  const consoleDrawer = page.locator('#cl-preview-console');
  const body = page.locator('#cl-preview-console-body');
  const repl = page.locator('#cl-preview-console-repl');
  const errorFilterBtn = page.locator(
    '[data-cl-action="preview-console-filter"][data-level="error"]'
  );

  // Open console via red error pill -> activates Error filter
  await expect(pill).toHaveClass(/has-errors/, { timeout: 5000 });
  await pill.click();
  await expect(consoleDrawer).toBeVisible();
  await expect(errorFilterBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(body).toContainText('filter-page-error');
  await expect(body).not.toContainText('filter-page-info');
  await expect(body).not.toContainText('filter-page-warn');

  // Evaluate a REPL expression while Error filter is active -> command and result appear immediately
  await repl.fill('window.__debugState.count * 6');
  await repl.press('Enter');
  await expect(body.locator('.codelab-preview-console__row--repl-in')).toContainText(
    'window.__debugState.count * 6'
  );
  await expect(body.locator('.codelab-preview-console__row--repl-out')).toContainText('42', {
    timeout: 5000
  });
  await expect(errorFilterBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(body).not.toContainText('filter-page-info');
  await expect(body).not.toContainText('filter-page-warn');
  await expect(pill.locator('.codelab-preview-console-badge--error')).toContainText('1');
  await expect(pill.locator('.codelab-preview-console-badge--warn')).toContainText('1');

  // Switch to Warn filter -> page errors hide, page warns show, REPL rows remain visible
  await page.locator('[data-cl-action="preview-console-filter"][data-level="warn"]').click();
  await expect(body).toContainText('filter-page-warn');
  await expect(body).not.toContainText('filter-page-error');
  await expect(body.locator('.codelab-preview-console__row--repl-in')).toContainText(
    'window.__debugState.count * 6'
  );
  await expect(body.locator('.codelab-preview-console__row--repl-out')).toContainText('42');

  // Type a non-matching search query -> page logs hide, REPL rows stay visible (no empty-state message)
  await page.locator('[data-cl-action="preview-console-filter"][data-level="all"]').click();
  const searchInput = page.locator('#cl-preview-console-search');
  await searchInput.fill('non-matching-filter-token');
  await expect(body).not.toContainText('filter-page-info');
  await expect(body).not.toContainText('filter-page-warn');
  await expect(body).not.toContainText('filter-page-error');
  await expect(body).not.toContainText('No matching console entries.');
  await expect(body.locator('.codelab-preview-console__row--repl-out')).toContainText('42');

  // Evaluating a throwing expression renders repl-error under the active search filter
  await repl.fill('doesNotExistVar.x');
  await repl.press('Enter');
  await expect(body.locator('.codelab-preview-console__row--repl-error')).toContainText(
    /ReferenceError/i,
    { timeout: 5000 }
  );
  await expect(searchInput).toHaveValue('non-matching-filter-token');
});

test('tablet mode inside a 420px split pane preserves 768px iframe innerWidth while scaling stage to fit', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const responsiveHtml = `<!doctype html>
<html>
<head>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; padding: 16px; background: #fff; color: #111; }
    .badge { display: inline-block; padding: 6px 10px; border-radius: 6px; font-weight: 600; background: #fee2e2; color: #991b1b; }
    @media (min-width: 768px) {
      .badge { background: #dcfce7; color: #166534; }
    }
  </style>
</head>
<body>
  <div id="bp" class="badge">Viewport</div>
  <div id="dims"></div>
  <script>
    window.__instanceToken = window.__instanceToken || Math.random().toString(36).slice(2);
    function report() {
      const isTabletUp = window.matchMedia('(min-width: 768px)').matches;
      document.getElementById('bp').textContent = isTabletUp ? 'Tablet+ (>=768px)' : 'Mobile (<768px)';
      document.getElementById('dims').textContent = window.innerWidth + 'x' + window.innerHeight;
      parent.postMessage({
        type: 'viewport-metrics',
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        isTabletUp,
        token: window.__instanceToken
      }, '*');
    }
    window.addEventListener('resize', report);
    report();
  </script>
</body>
</html>`;

  await page.evaluate(() => {
    (window as any).__latestViewportMetrics = null;
    window.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'viewport-metrics') {
        (window as any).__latestViewportMetrics = event.data;
      }
    });
  });

  await mountPreview(page, responsiveHtml);
  await expect
    .poll(() => page.evaluate(() => (window as any).__latestViewportMetrics))
    .not.toBeNull();
  const initialMetrics = await page.evaluate(() => (window as any).__latestViewportMetrics);

  // Constrain the split preview pane to 420px wide
  await page.evaluate(() => {
    const ws = document.querySelector('.codelab-workspace') as HTMLElement | null;
    if (ws) ws.style.setProperty('--cl-preview-split-width', '420px');
  });

  // Switch to tablet mode (768x1024) via overflow popover
  const moreBtn = page.locator('#cl-preview-more-btn');
  const morePopover = page.locator('#cl-preview-more-popover');
  const ensureMoreOpen = async () => {
    if (await morePopover.isHidden()) {
      await moreBtn.click();
      await expect(morePopover).toBeVisible();
    }
  };
  await ensureMoreOpen();
  await page.locator('[data-cl-action="preview-mode"][data-mode="tablet"]').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__latestViewportMetrics?.innerWidth))
    .toBe(768);
  const tabletMetrics = await page.evaluate(() => (window as any).__latestViewportMetrics);

  expect(tabletMetrics.innerWidth).toBe(768);
  expect(tabletMetrics.innerHeight).toBe(1024);
  expect(tabletMetrics.isTabletUp).toBe(true);
  // Iframe must not reload when switching viewport mode
  expect(tabletMetrics.token).toBe(initialMetrics.token);

  const layout = await page.evaluate(() => {
    const viewport = document.querySelector('#cl-preview-viewport') as HTMLElement;
    const stage = document.querySelector('#cl-preview-stage') as HTMLElement;
    const split = document.querySelector('#cl-preview-split') as HTMLElement;
    const vpRect = viewport.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const splitRect = split.getBoundingClientRect();
    return {
      splitWidth: splitRect.width,
      viewportWidth: vpRect.width,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      scale: Number(viewport.getAttribute('data-scale'))
    };
  });

  expect(layout.splitWidth).toBeLessThanOrEqual(425);
  expect(layout.scale).toBeLessThan(1);
  expect(layout.scale).toBeGreaterThanOrEqual(0.25);
  expect(layout.stageWidth).toBeLessThanOrEqual(layout.viewportWidth);

  // Rotate to landscape (1024x768) without reloading iframe
  await ensureMoreOpen();
  await page.locator('[data-cl-action="preview-rotate"]').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__latestViewportMetrics?.innerWidth))
    .toBe(1024);
  const rotatedMetrics = await page.evaluate(() => (window as any).__latestViewportMetrics);
  expect(rotatedMetrics.innerWidth).toBe(1024);
  expect(rotatedMetrics.innerHeight).toBe(768);
  expect(rotatedMetrics.token).toBe(initialMetrics.token);

  // Enter custom width 640 and verify custom mode without reload
  await ensureMoreOpen();
  const widthInput = page.locator('#cl-preview-width-input');
  await widthInput.fill('640');
  await widthInput.dispatchEvent('change');
  await expect
    .poll(() => page.evaluate(() => (window as any).__latestViewportMetrics?.innerWidth))
    .toBe(640);
  const customMetrics = await page.evaluate(() => (window as any).__latestViewportMetrics);
  expect(customMetrics.innerWidth).toBe(640);
  expect(customMetrics.isTabletUp).toBe(false);
  expect(customMetrics.token).toBe(initialMetrics.token);
  await expect(page.locator('#cl-preview-viewport')).toHaveClass(
    /codelab-preview-viewport--custom/
  );

  // Explicit zoom 50%
  await ensureMoreOpen();
  await page.locator('#cl-preview-zoom-select').selectOption('0.5');
  const zoomedScale = await page.evaluate(() =>
    Number(document.querySelector('#cl-preview-viewport')?.getAttribute('data-scale'))
  );
  expect(zoomedScale).toBe(0.5);
});

test('CSS hot-swap updates linked and module stylesheets in place while preserving DOM state, scroll, storage, and console logs; @import falls back to reload', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(async () => {
    window.__codelabTest.mount({
      previewSwUrl: '/__no_preview_worker__.js',
      files: {
        'index.html': `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="./styles.css">
</head>
<body>
  <div id="hero" class="hero">CSS Hot-Swap Demo</div>
  <div id="card" class="card">Module Styled Card</div>
  <input id="note-input" type="text" value="" placeholder="Type here" />
  <div id="scroll-box" style="height:80px;overflow:auto;border:1px solid #444;">
    <div style="height:400px;">Scrollable content</div>
  </div>
  <script type="module" src="/src/main.js"></script>
</body>
</html>`,
        'styles.css':
          '.hero { background-color: rgb(30, 64, 175); color: rgb(255, 255, 255); padding: 12px; }',
        'src/card.css':
          '.card { border: 3px solid rgb(234, 88, 12); padding: 10px; margin-top: 8px; }',
        'src/base.css': '.hero { font-style: italic; }',
        'src/main.js': `import './card.css';
const token = Math.random().toString(36).slice(2);
window.__bootToken = token;
localStorage.setItem('saved_key', 'keep-local');
sessionStorage.setItem('session_key', 'keep-session');
document.getElementById('note-input').value = 'unsaved-user-text';
document.getElementById('scroll-box').scrollTop = 140;
console.log('preview-booted');
window.addEventListener('message', (ev) => {
  if (ev.data && ev.data.type === 'test:read-state') {
    const heroStyle = getComputedStyle(document.getElementById('hero'));
    const cardStyle = getComputedStyle(document.getElementById('card'));
    parent.postMessage({
      type: 'test:state-snapshot',
      reqId: ev.data.reqId,
      bootToken: window.__bootToken,
      heroBg: heroStyle.backgroundColor,
      heroFontStyle: heroStyle.fontStyle,
      cardBorderColor: cardStyle.borderTopColor,
      inputValue: document.getElementById('note-input').value,
      scrollTop: document.getElementById('scroll-box').scrollTop,
      localVal: localStorage.getItem('saved_key'),
      sessionVal: sessionStorage.getItem('session_key')
    }, '*');
  }
});
parent.postMessage({ type: 'test:boot-ready', bootToken: token }, '*');`
      }
    });

    const ide = window.__codelabTest.ide;
    (window as any).__performLoadCount = 0;
    const origPerformLoad = ide._performPreviewLoad.bind(ide);
    ide._performPreviewLoad = (...args: any[]) => {
      (window as any).__performLoadCount += 1;
      return origPerformLoad(...args);
    };

    await ide.previewApp();
  });

  const readPreviewState = async () => {
    return page.evaluate(
      () =>
        new Promise<any>((resolve) => {
          const reqId = 'snap_' + Math.random().toString(36).slice(2);
          const onMsg = (ev: MessageEvent) => {
            if (ev.data && ev.data.type === 'test:state-snapshot' && ev.data.reqId === reqId) {
              window.removeEventListener('message', onMsg);
              resolve(ev.data);
            }
          };
          window.addEventListener('message', onMsg);
          const iframe = document.querySelector('#cl-preview-iframe') as HTMLIFrameElement;
          iframe.contentWindow!.postMessage({ type: 'test:read-state', reqId }, '*');
        })
    );
  };

  // Wait for initial boot
  await page.waitForFunction(
    () => {
      const ide = (window as any).__codelabTest.ide;
      return (
        ide &&
        ide.previewState &&
        ide.previewState.consoleLogs.some((l: any) => l.text.includes('preview-booted'))
      );
    },
    null,
    { timeout: 10_000 }
  );

  const initial = await readPreviewState();
  expect(initial.heroBg).toBe('rgb(30, 64, 175)');
  expect(initial.cardBorderColor).toBe('rgb(234, 88, 12)');
  expect(initial.inputValue).toBe('unsaved-user-text');
  expect(initial.scrollTop).toBe(140);
  expect(initial.localVal).toBe('keep-local');
  expect(initial.sessionVal).toBe('keep-session');

  // 1. Hot-swap linked stylesheet (styles.css)
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    const nextCss =
      '.hero { background-color: rgb(22, 163, 74); color: rgb(255, 255, 255); padding: 12px; }';
    ide.files['styles.css'] = nextCss;
    ide._notifyCodeChange('styles.css', nextCss);
  });

  await expect
    .poll(async () => (await readPreviewState()).heroBg, { timeout: 5000 })
    .toBe('rgb(22, 163, 74)');

  const afterLinked = await readPreviewState();
  expect(afterLinked.bootToken).toBe(initial.bootToken);
  expect(afterLinked.inputValue).toBe('unsaved-user-text');
  expect(afterLinked.scrollTop).toBe(140);
  expect(afterLinked.localVal).toBe('keep-local');
  expect(afterLinked.sessionVal).toBe('keep-session');
  expect(await page.evaluate(() => (window as any).__performLoadCount)).toBe(1);

  // 2. Hot-swap CSS module (src/card.css)
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    const nextCss =
      '.card { border: 3px solid rgb(147, 51, 234); padding: 10px; margin-top: 8px; }';
    ide.files['src/card.css'] = nextCss;
    ide._notifyCodeChange('src/card.css', nextCss);
  });

  await expect
    .poll(async () => (await readPreviewState()).cardBorderColor, { timeout: 5000 })
    .toBe('rgb(147, 51, 234)');

  const afterModule = await readPreviewState();
  expect(afterModule.bootToken).toBe(initial.bootToken);
  expect(afterModule.inputValue).toBe('unsaved-user-text');
  expect(afterModule.scrollTop).toBe(140);
  expect(afterModule.localVal).toBe('keep-local');
  expect(afterModule.sessionVal).toBe('keep-session');
  expect(await page.evaluate(() => (window as any).__performLoadCount)).toBe(1);
  expect(
    await page.evaluate(() =>
      (window as any).__codelabTest.ide.previewState.consoleLogs.some((l: any) =>
        l.text.includes('preview-booted')
      )
    )
  ).toBe(true);

  // 3. Edit styles.css to add @import -> must fall back to full reload and apply imported rule
  const nextBoot = waitForPreviewMessage(page, 'test:boot-ready', 8000);
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    const nextCss =
      "@import './src/base.css';\n.hero { background-color: rgb(22, 163, 74); color: rgb(255, 255, 255); padding: 12px; }";
    ide.files['styles.css'] = nextCss;
    ide._notifyCodeChange('styles.css', nextCss);
  });

  const bootMsg = await nextBoot;
  expect(bootMsg).not.toBeNull();
  expect(bootMsg.bootToken).not.toBe(initial.bootToken);
  expect(await page.evaluate(() => (window as any).__performLoadCount)).toBe(2);

  const afterImport = await readPreviewState();
  expect(afterImport.heroFontStyle).toBe('italic');
});

test('source-mapped TSX runtime error shows highlighted snippet, exact original line, and click-to-open navigation', async ({
  page
}) => {
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    (window as any).__openedLocations = [];
    const origOpen = ide.openFile.bind(ide);
    const origReveal = ide._revealLineColInActiveEditor.bind(ide);
    ide.openFile = (file: string, ...rest: any[]) => {
      (window as any).__lastOpenedFile = file;
      return origOpen(file, ...rest);
    };
    ide._revealLineColInActiveEditor = (line: number, col: number) => {
      (window as any).__openedLocations.push({
        file: (window as any).__lastOpenedFile,
        line,
        col
      });
      return origReveal(line, col);
    };

    const files: Record<string, string> = {
      'index.html':
        '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
      'src/App.tsx': [
        'interface CardProps {',
        '  title: string;',
        '}',
        'export function renderApp(props: CardProps): any {',
        '  const banner: string = props.title;',
        '  if (banner) {',
        '    throw new Error("Widget exploded: <img src=x onerror=alert(1)>");',
        '  }',
        '  return (',
        '    <div className="app">',
        '      <h1>{banner}</h1>',
        '    </div>',
        '  );',
        '}'
      ].join('\n'),
      'src/main.tsx': [
        'import { renderApp } from "./App.tsx";',
        'const React = { createElement: (...a: any[]) => a };',
        'void React;',
        'renderApp({ title: "Demo" });'
      ].join('\n')
    };

    for (const [rel, content] of Object.entries(files)) {
      ide.files[rel] = content;
      const abs = '/workspace/' + rel;
      const dir = abs.slice(0, abs.lastIndexOf('/'));
      if (dir && dir !== '/workspace') {
        try {
          ide.shell.vfs.mkdirSync(dir, { recursive: true });
        } catch (err) {
          void err;
        }
      }
      ide.shell.vfs.writeFileSync(abs, content);
    }

    await ide.previewApp();
  });

  const frame = page.frameLocator('#cl-preview-iframe');
  const overlay = frame.locator('#codelab-preview-error-overlay');
  await expect(overlay).toBeVisible({ timeout: 5000 });

  // Error message is escaped as plain text (no injected <img> element)
  await expect(overlay).toContainText('Widget exploded: <img src=x onerror=alert(1)>');
  expect(await overlay.locator('img').count()).toBe(0);

  // Top workspace frame resolves to exact original line 7 (no +1 shift from React auto-import)
  const primaryFrameBtn = overlay
    .locator('[data-codelab-workspace-frame] button[data-codelab-open-source]')
    .first();
  await expect(primaryFrameBtn).toContainText('src/App.tsx:7:');
  await expect(primaryFrameBtn).toHaveAttribute('data-file', 'src/App.tsx');
  await expect(primaryFrameBtn).toHaveAttribute('data-line', '7');

  // Contextual code snippet highlights failing line 7
  const failingLine = overlay.locator('[data-codelab-failing-line="true"]');
  await expect(failingLine).toBeVisible();
  await expect(failingLine).toContainText('7');
  await expect(failingLine).toContainText('throw new Error("Widget exploded:');

  // Second workspace frame resolves entry script to src/main.tsx:4 (not about:srcdoc)
  const allWorkspaceBtns = overlay.locator(
    '[data-codelab-workspace-frame] button[data-codelab-open-source]'
  );
  await expect(allWorkspaceBtns.nth(1)).toContainText('src/main.tsx:4:');

  // Clicking the code snippet opens src/App.tsx at line 7 in the workbench editor
  await overlay.locator('[data-codelab-code-snippet="true"]').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const list = (window as any).__openedLocations || [];
        return list.length > 0 ? list[list.length - 1] : null;
      })
    )
    .toMatchObject({ file: 'src/App.tsx', line: 7 });

  // Preview console error strip and console row render clickable original file:line jump buttons
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    if (!ide.previewState.consoleOpen) ide._togglePreviewConsole();
  });
  const stripJump = page.locator(
    '#cl-preview-console-error-strip [data-cl-action="preview-console-jump"]'
  );
  await expect(stripJump).toBeVisible();
  await expect(stripJump).toContainText('src/App.tsx:7');
  await stripJump.click();
  await expect
    .poll(() => page.evaluate(() => ((window as any).__openedLocations || []).length))
    .toBeGreaterThanOrEqual(2);
});

test('inlined entry script unhandled rejection shows original file and collapses external frames', async ({
  page
}) => {
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const files: Record<string, string> = {
      'index.html':
        '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/src/main.tsx"></script></body></html>',
      'src/main.tsx': [
        'async function boot(): Promise<void> {',
        '  await Promise.resolve();',
        '  const err = new Error("Async failure");',
        '  err.stack = [',
        '    "Error: Async failure",',
        '    "    at boot (codelab://workspace/src/main.tsx:4:9)",',
        '    "    at run (https://cdn.jsdelivr.net/npm/react@19.0.0/+esm:12:34)"',
        '  ].join("\\n");',
        '  throw err;',
        '}',
        'boot();'
      ].join('\n')
    };

    for (const [rel, content] of Object.entries(files)) {
      ide.files[rel] = content;
      const abs = '/workspace/' + rel;
      const dir = abs.slice(0, abs.lastIndexOf('/'));
      if (dir && dir !== '/workspace') {
        try {
          ide.shell.vfs.mkdirSync(dir, { recursive: true });
        } catch (err) {
          void err;
        }
      }
      ide.shell.vfs.writeFileSync(abs, content);
    }

    await ide.previewApp();
  });

  const frame = page.frameLocator('#cl-preview-iframe');
  const overlay = frame.locator('#codelab-preview-error-overlay');
  await expect(overlay).toBeVisible({ timeout: 5000 });
  await expect(overlay).toContainText('Async failure');

  // Workspace frame shows src/main.tsx (not about:srcdoc)
  const wsBtn = overlay
    .locator('[data-codelab-workspace-frame] button[data-codelab-open-source]')
    .first();
  await expect(wsBtn).toContainText('src/main.tsx:4:');

  // External CDN frame is collapsed by default and expands on click
  const extToggle = overlay.locator('[data-codelab-toggle-external="true"]');
  const extList = overlay.locator('[data-codelab-external-frames="true"]');
  await expect(extToggle).toBeVisible();
  await expect(extToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(extList).toBeHidden();

  await extToggle.click();
  await expect(extToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(extList).toBeVisible();
  await expect(extList).toContainText('https://cdn.jsdelivr.net/npm/react@19.0.0/+esm:12:34');
});
