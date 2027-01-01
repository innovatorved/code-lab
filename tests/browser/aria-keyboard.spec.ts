import { test, expect, type Page } from '@playwright/test';

async function selectDrawerTab(page: Page, tabId: string): Promise<void> {
  const tab = page.locator(`#cl-drawer [data-cl-drawertab="${tabId}"]`).first();
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  await page.locator('#cl-drawer-overflow-btn').click();
  await page.locator(`#cl-drawer-overflow-menu [data-cl-overflow-drawertab="${tabId}"]`).click();
}

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/');
});

test('all four workbench splitters expose WAI-ARIA range attributes and support keyboard resizing', async ({
  page
}) => {
  // Remount with guided lab steps so #cl-splitter-v is rendered alongside files, preview, and bottom splitters
  await page.evaluate(() => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      labId: 'aria-splitter-test',
      mode: 'guided',
      files: {
        'index.js': 'console.log("hello");',
        'src/util.js': 'export const x = 1;'
      },
      steps: [
        { id: 'step-1', title: 'Step 1', description: 'Verify splitters', targetFile: 'index.js' }
      ]
    });
  });

  // Hidden preview splitter must not be tabbable while display:none
  const previewSplitter = page.locator('#cl-splitter-preview');
  await expect(previewSplitter).toBeHidden();
  await expect(previewSplitter).toHaveAttribute('tabindex', '-1');

  // Ensure primary sidebar is visible alongside the guided panel so all splitters are active
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setSidebarVisible(true);
  });

  // Verify guide, sidebar, and bottom splitters expose required ARIA attributes
  for (const [id, orientation, controls] of [
    ['#cl-splitter-v', 'vertical', 'cl-guide-pane'],
    ['#cl-splitter-files', 'vertical', 'cl-sidebar'],
    ['#cl-splitter-h', 'horizontal', 'cl-drawer']
  ] as const) {
    const el = page.locator(id);
    await expect(el).toBeVisible();
    await expect(el).toHaveAttribute('role', 'separator');
    await expect(el).toHaveAttribute('tabindex', '0');
    await expect(el).toHaveAttribute('aria-orientation', orientation);
    await expect(el).toHaveAttribute('aria-controls', controls);
    const label = await el.getAttribute('aria-label');
    expect(label && label.trim().length).toBeGreaterThan(0);
    const min = Number(await el.getAttribute('aria-valuemin'));
    const max = Number(await el.getAttribute('aria-valuemax'));
    const now = Number(await el.getAttribute('aria-valuenow'));
    expect(min).toBeGreaterThan(0);
    expect(max).toBeGreaterThan(min);
    expect(now).toBeGreaterThanOrEqual(min);
    expect(now).toBeLessThanOrEqual(max);
  }

  // Test #cl-splitter-files keyboard resize: ArrowRight, Shift+ArrowRight, Home, End, Enter
  const filesSplitter = page.locator('#cl-splitter-files');
  await filesSplitter.focus();
  const initialFilesNow = Number(await filesSplitter.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowRight');
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(initialFilesNow + 16);
  await page.keyboard.press('Shift+ArrowRight');
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(initialFilesNow + 64);
  await page.keyboard.press('ArrowLeft');
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(initialFilesNow + 48);
  await page.keyboard.press('Home');
  const filesMin = Number(await filesSplitter.getAttribute('aria-valuemin'));
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(filesMin);
  await page.keyboard.press('End');
  const filesMax = Number(await filesSplitter.getAttribute('aria-valuemax'));
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(filesMax);
  await page.keyboard.press('Enter');
  expect(Number(await filesSplitter.getAttribute('aria-valuenow'))).toBe(260);

  // Test #cl-splitter-v keyboard resize
  const guideSplitter = page.locator('#cl-splitter-v');
  await guideSplitter.focus();
  const initialGuideNow = Number(await guideSplitter.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowRight');
  expect(Number(await guideSplitter.getAttribute('aria-valuenow'))).toBe(initialGuideNow + 16);
  await page.keyboard.press('Home');
  expect(Number(await guideSplitter.getAttribute('aria-valuenow'))).toBe(220);
  await page.keyboard.press('Enter');
  expect(Number(await guideSplitter.getAttribute('aria-valuenow'))).toBe(360);

  // Test #cl-splitter-h keyboard resize: ArrowUp grows bottom panel, ArrowDown shrinks, Home/End/Enter
  const hSplitter = page.locator('#cl-splitter-h');
  await hSplitter.focus();
  const initialHNow = Number(await hSplitter.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowUp');
  expect(Number(await hSplitter.getAttribute('aria-valuenow'))).toBe(initialHNow + 16);
  await page.keyboard.press('Shift+ArrowUp');
  expect(Number(await hSplitter.getAttribute('aria-valuenow'))).toBe(initialHNow + 64);
  await page.keyboard.press('ArrowDown');
  expect(Number(await hSplitter.getAttribute('aria-valuenow'))).toBe(initialHNow + 48);
  await page.keyboard.press('Home');
  expect(Number(await hSplitter.getAttribute('aria-valuenow'))).toBe(96);
  await page.keyboard.press('Enter');
  expect(Number(await hSplitter.getAttribute('aria-valuenow'))).toBe(220);

  // Open and dock Web Preview so #cl-splitter-preview becomes visible and tabbable
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    ide.portTable.registerServer(3000, {
      name: 'dev-server',
      fetch: () => new Response('<h1>Preview</h1>', { headers: { 'Content-Type': 'text/html' } })
    });
    await ide._openWebPreview(3000);
    if (ide.previewState?.dockMode !== 'split') {
      ide._togglePreviewDock();
    }
  });

  await expect(previewSplitter).toBeVisible();
  await expect(previewSplitter).toHaveAttribute('tabindex', '0');
  await expect(previewSplitter).toHaveAttribute('aria-controls', 'cl-preview-split');
  await previewSplitter.focus();
  const initialPreviewNow = Number(await previewSplitter.getAttribute('aria-valuenow'));
  // ArrowLeft moves vertical splitter left, widening the right-hand preview pane
  await page.keyboard.press('ArrowLeft');
  const afterLeft = Number(await previewSplitter.getAttribute('aria-valuenow'));
  expect(afterLeft).toBeGreaterThanOrEqual(initialPreviewNow);
  await page.keyboard.press('Home');
  expect(Number(await previewSplitter.getAttribute('aria-valuenow'))).toBe(240);
  await page.keyboard.press('Enter');
  const resetWidth = await page.evaluate(() => (window as any).__codelabTest.ide.previewSplitWidth);
  expect(resetWidth).toBe(0);
});

test('context menus open via Shift+F10/ContextMenu, support roving arrow navigation, and restore focus on Escape/Tab', async ({
  page
}) => {
  await page.evaluate(() => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      labId: 'aria-ctx-menu-test',
      files: {
        'index.js': 'console.log("a");',
        'src/app.js': 'console.log("b");'
      }
    });
  });

  // 1. Explorer file item: Shift+F10 opens context menu & focuses first enabled menuitem
  const fileItem = page.locator('.codelab-file-item[data-cl-file="index.js"]').first();
  await fileItem.focus();
  await page.keyboard.press('Shift+F10');

  const menu = page.locator('.codelab-context-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('role', 'menu');

  const items = menu.locator('[role="menuitem"]');
  const itemCount = await items.count();
  expect(itemCount).toBeGreaterThan(3);

  // First item focused with tabindex=0, rest have tabindex=-1
  await expect(items.nth(0)).toBeFocused();
  await expect(items.nth(0)).toHaveAttribute('tabindex', '0');
  await expect(items.nth(1)).toHaveAttribute('tabindex', '-1');

  // ArrowDown moves focus and roving tabindex, skipping dividers
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await expect(items.nth(1)).toHaveAttribute('tabindex', '0');
  await expect(items.nth(0)).toHaveAttribute('tabindex', '-1');

  // End jumps to last item; ArrowDown wraps to first item
  await page.keyboard.press('End');
  await expect(items.nth(itemCount - 1)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(0)).toBeFocused();

  // ArrowUp wraps to last item; Home jumps to first item
  await page.keyboard.press('ArrowUp');
  await expect(items.nth(itemCount - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.nth(0)).toBeFocused();

  // Escape closes menu and restores focus to triggering file item
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(fileItem).toBeFocused();

  // 2. Folder treeitem: Shift+F10 opens menu and Escape restores focus to .codelab-folder-toggle; ContextMenu + Tab closes without trapping focus
  const folderToggle = page
    .locator('.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle')
    .first();
  await folderToggle.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(folderToggle).toBeFocused();

  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  // Focus should have moved out of the closed menu (not trapped)
  const inClosedMenu = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('.codelab-context-menu'))
  );
  expect(inClosedMenu).toBe(false);

  // 3. Editor tab: Shift+F10 opens tab context menu & Escape returns focus to tab
  const tabItem = page
    .locator('#cl-tabs .codelab-tab[data-cl-file="index.js"] [role="tab"]')
    .first();
  await tabItem.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]').first()).toContainText('Close');
  await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(tabItem).toBeFocused();
});

test('network trace rows expose focusable buttons, keyboard Enter/Space inspection, and focus preservation', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.panelHeight = 360;
    const shell = document.querySelector('.codelab') as HTMLElement | null;
    if (shell) shell.style.setProperty('--cl-drawer-height', '360px');
    ide.lastHttpTrace = [
      {
        id: 'trace-1',
        method: 'GET',
        url: '/api/health',
        port: 3000,
        status: 200,
        statusText: 'OK',
        durationMs: 12.4,
        size: 64,
        requestHeaders: { accept: 'application/json' },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: '{"ok":true}'
      },
      {
        id: 'trace-2',
        method: 'POST',
        url: '/api/orders',
        port: 3000,
        status: 500,
        statusText: 'Internal Server Error',
        durationMs: 48.2,
        size: 128,
        requestHeaders: { 'content-type': 'application/json' },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: '{"error":"db timeout"}'
      }
    ];
  });

  await selectDrawerTab(page, 'network');

  const btn1 = page.locator('#cl-net-tbody .codelab-net-path__btn[data-trace-id="trace-1"]');
  const btn2 = page.locator('#cl-net-tbody .codelab-net-path__btn[data-trace-id="trace-2"]');
  await expect(btn1).toBeVisible();
  await expect(btn2).toBeVisible();
  await expect(btn2).toHaveAttribute('aria-label', 'POST /api/orders, status 500');
  await expect(btn2).toHaveAttribute('aria-pressed', 'false');

  // Activate via keyboard Enter and verify detail pane opens & focus stays on selected trace button
  await btn2.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.codelab-net-detail')).toBeVisible();
  await expect(page.locator('.codelab-net-detail')).toContainText('/api/orders');
  await expect(btn2).toHaveAttribute('aria-pressed', 'true');
  await expect(btn2).toBeFocused();

  // Activate trace-1 via keyboard Space
  await btn1.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('.codelab-net-detail')).toContainText('/api/health');
  await expect(btn1).toHaveAttribute('aria-pressed', 'true');
  await expect(btn1).toBeFocused();

  // Verify in-place filter update preserves focusable <button> markup
  const searchInput = page.locator('#cl-net-search');
  await searchInput.fill('orders');
  await expect(page.locator('#cl-net-tbody .codelab-net-path__btn')).toHaveCount(1);
  await expect(btn2).toHaveAttribute('aria-label', 'POST /api/orders, status 500');

  // Pointer click on non-button cell of the row still opens detail pane
  await page.locator('#cl-net-tbody tr[data-trace-id="trace-2"] .codelab-status-badge').click();
  await expect(page.locator('.codelab-net-detail')).toContainText('/api/orders');
  await expect(btn2).toHaveAttribute('aria-pressed', 'true');

  // Closing detail pane restores focus to the trace button instead of document.body
  await page.locator('[data-cl-action="close-net-detail"]').click();
  await expect(page.locator('.codelab-net-detail')).toHaveCount(0);
  await expect(btn2).toBeFocused();
});

test('ports panel preserves keyboard focus across chaos/port/subtab actions and exposes ARIA and table semantics', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.panelHeight = 420;
    const shell = document.querySelector('.codelab') as HTMLElement | null;
    if (shell) shell.style.setProperty('--cl-drawer-height', '420px');
    ide.portTable.registerServer(3000, {
      name: 'lb-gateway',
      fetch: () =>
        new Response('{"service":"gateway"}', {
          headers: { 'content-type': 'application/json', 'x-upstream': 'node-1' }
        })
    });
    ide.portTable.registerServer(3001, {
      name: 'worker-1',
      fetch: () =>
        new Response('{"service":"worker-1"}', {
          headers: { 'content-type': 'application/json', 'x-upstream': 'worker-1' }
        })
    });
    ide.httpClientState.lastResponse = {
      status: 200,
      statusText: 'OK',
      durationMs: 8.5,
      size: 21,
      headers: { 'content-type': 'application/json', 'x-upstream': 'node-1' },
      body: '{"service":"gateway"}'
    };
  });

  await selectDrawerTab(page, 'ports');

  // 1. .codelab-ports-table headers have scope="col"
  const portThs = page.locator('.codelab-ports-table thead th');
  await expect(portThs).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    await expect(portThs.nth(i)).toHaveAttribute('scope', 'col');
  }

  // 2. Port-scoped aria-labels are unique across rows and aria-pressed is exposed on latency/error only
  const lat3000 = page.locator('[data-cl-action="chaos-latency"][data-port="3000"]');
  const err3000 = page.locator('[data-cl-action="chaos-error"][data-port="3000"]');
  const crash3000 = page.locator('[data-cl-action="chaos-crash"][data-port="3000"]');
  const heal3000 = page.locator('[data-cl-action="chaos-heal"][data-port="3000"]');
  const openClient3000 = page.locator('[data-cl-action="open-port-client"][data-port="3000"]');
  const stop3000 = page.locator('[data-cl-action="stop-port"][data-port="3000"]');
  const stop3001 = page.locator('[data-cl-action="stop-port"][data-port="3001"]');

  await expect(lat3000).toHaveAttribute('aria-pressed', 'false');
  await expect(lat3000).toHaveAttribute('aria-label', '+200ms latency on port 3000');
  await expect(err3000).toHaveAttribute('aria-pressed', 'false');
  await expect(err3000).toHaveAttribute('aria-label', '25% 503 error rate on port 3000');
  await expect(crash3000).not.toHaveAttribute('aria-pressed', /.*/);
  await expect(crash3000).toHaveAttribute('aria-label', 'Crash port 3000');

  // 3. Chaos toggles preserve focus and update aria-pressed / label
  await lat3000.focus();
  await page.keyboard.press('Enter');
  await expect(lat3000).toHaveAttribute('aria-pressed', 'true');
  await expect(lat3000).toBeFocused();

  await err3000.focus();
  await page.keyboard.press('Space');
  await expect(err3000).toHaveAttribute('aria-pressed', 'true');
  await expect(err3000).toBeFocused();

  await crash3000.focus();
  await page.keyboard.press('Enter');
  await expect(crash3000).toContainText('Recover');
  await expect(crash3000).toHaveAttribute('aria-label', 'Recover port 3000');
  await expect(crash3000).not.toHaveAttribute('aria-pressed', /.*/);
  await expect(crash3000).toBeFocused();

  // 4. Heal unmounts itself and moves focus to the row's chaos-crash button
  await expect(heal3000).toBeVisible();
  await heal3000.focus();
  await page.keyboard.press('Enter');
  await expect(heal3000).toHaveCount(0);
  await expect(lat3000).toHaveAttribute('aria-pressed', 'false');
  await expect(err3000).toHaveAttribute('aria-pressed', 'false');
  await expect(crash3000).toContainText('Crash');
  await expect(crash3000).toBeFocused();

  // 5. Open in Client moves focus to #cl-http-url
  await openClient3000.focus();
  await page.keyboard.press('Enter');
  const httpUrlInput = page.locator('#cl-http-url');
  await expect(httpUrlInput).toHaveValue('http://localhost:3000/');
  await expect(httpUrlInput).toBeFocused();

  // 6. HTTP response subtabs preserve focus on Enter, Space, and click, and Headers table has semantic headers
  const previewSubtab = page.locator(
    '#cl-drawer-body .codelab-subtabs [data-cl-http-tab="preview"]'
  );
  const rawSubtab = page.locator('#cl-drawer-body .codelab-subtabs [data-cl-http-tab="raw"]');
  const headersSubtab = page.locator(
    '#cl-drawer-body .codelab-subtabs [data-cl-http-tab="headers"]'
  );

  await previewSubtab.focus();
  await page.keyboard.press('Enter');
  await expect(previewSubtab).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(rawSubtab).toHaveAttribute('aria-selected', 'true');
  await expect(rawSubtab).toBeFocused();

  await page.keyboard.press('Space');
  await expect(rawSubtab).toBeFocused();

  await headersSubtab.click();
  await expect(headersSubtab).toHaveAttribute('aria-selected', 'true');
  await expect(headersSubtab).toBeFocused();

  const headersTableColThs = page.locator('.codelab-headers-table thead th');
  await expect(headersTableColThs).toHaveCount(2);
  await expect(headersTableColThs.nth(0)).toHaveAttribute('scope', 'col');
  await expect(headersTableColThs.nth(1)).toHaveAttribute('scope', 'col');
  const headersTableRowThs = page.locator('.codelab-headers-table tbody th.codelab-header-key');
  await expect(headersTableRowThs).toHaveCount(2);
  await expect(headersTableRowThs.nth(0)).toHaveAttribute('scope', 'row');
  await expect(headersTableRowThs.nth(1)).toHaveAttribute('scope', 'row');

  // 7. Stopping a port focuses the next row's Stop button, and stopping the last port falls back to #cl-http-url
  await stop3000.focus();
  await page.keyboard.press('Enter');
  await expect(stop3000).toHaveCount(0);
  await expect(stop3001).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.locator('.codelab-ports-table')).toHaveCount(0);
  await expect(httpUrlInput).toBeFocused();
});
