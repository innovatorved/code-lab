import { test, expect } from '@playwright/test';

const GUIDED_LAB_OPTIONS = {
  labId: 'mobile-guided-lab',
  title: 'Load Balancer Lab',
  mode: 'guided',
  lang: 'js',
  persistState: false,
  files: {
    'cluster.js': [
      'const http = require("http");',
      'const { startWorker } = require("./worker");',
      'const WORKER_PORTS = [3001, 3002, 3003];',
      'WORKER_PORTS.forEach(startWorker);',
      'console.log("Cluster ready");'
    ].join('\n'),
    'worker.js': 'exports.startWorker = (port) => console.log("worker", port);\n',
    'lb.js': 'exports.startLoadBalancer = (port, workers) => ({ port, workers });\n'
  },
  steps: [
    {
      title: 'Start worker pool',
      description: 'Initialize three HTTP workers on ports 3001, 3002, and 3003.',
      file: 'cluster.js'
    },
    {
      title: 'Verify round-robin routing',
      description: 'Route six incoming requests evenly across healthy worker nodes.',
      file: 'lb.js'
    }
  ]
};

const STANDARD_WORKSPACE_OPTIONS = {
  labId: 'mobile-standard-ws',
  title: 'Cluster Workspace',
  lang: 'js',
  persistState: false,
  files: {
    'cluster.js': 'const { startWorker } = require("./worker");\nstartWorker(3001);\n',
    'worker.js': 'exports.startWorker = (port) => console.log("Worker on", port);\n',
    'README.md': '# Cluster Workspace\n'
  }
};

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
});

for (const width of [375, 390]) {
  test(`standard workspace collapses sidebar and keeps editor & Run button unobstructed at ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/tests/browser/fixtures/');
    await page.evaluate((opts) => {
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount(opts);
    }, STANDARD_WORKSPACE_OPTIONS);

    const shell = page.locator('.codelab');
    const sidebar = page.locator('#cl-sidebar');
    const editorCol = page.locator('.codelab-editor-col');
    const runBtn = page.locator('#cl-primary-exec-btn');

    await expect(shell).toHaveClass(/sidebar-collapsed/);
    await expect(sidebar).toBeHidden();
    await expect(runBtn).toBeVisible();
    await expect(runBtn).toContainText('Run Code');

    // Editor uses >= 80% of viewport width and primary action fits without horizontal overflow.
    const metrics = await page.evaluate(() => {
      const editorRect = document.querySelector('.codelab-editor-col')!.getBoundingClientRect();
      const runRect = document.querySelector('#cl-primary-exec-btn')!.getBoundingClientRect();
      const hasHorizOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      return {
        vw: window.innerWidth,
        editorWidth: editorRect.width,
        runRight: runRect.right,
        hasHorizOverflow
      };
    });
    expect(metrics.editorWidth / metrics.vw).toBeGreaterThanOrEqual(0.8);
    expect(metrics.runRight).toBeLessThanOrEqual(metrics.vw + 1);
    expect(metrics.hasHorizOverflow).toBe(false);

    // Tapping Explorer opens #cl-sidebar as an overlay drawer without crushing the editor behind it.
    const explorerBtn = page.locator('#cl-activitybar [data-cl-activity="explorer"]');
    await expect(explorerBtn).toHaveAttribute('aria-pressed', 'false');
    await explorerBtn.click();

    await expect(sidebar).toBeVisible();
    await expect(explorerBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(explorerBtn).toHaveClass(/active/);
    await expect(page.locator('#cl-mobile-backdrop')).toBeVisible();

    const drawerMetrics = await page.evaluate(() => {
      const sidebarRect = document.querySelector('#cl-sidebar')!.getBoundingClientRect();
      const editorRect = document.querySelector('.codelab-editor-col')!.getBoundingClientRect();
      return {
        vw: window.innerWidth,
        sidebarWidth: sidebarRect.width,
        editorWidth: editorRect.width
      };
    });
    expect(drawerMetrics.sidebarWidth).toBeLessThanOrEqual(drawerMetrics.vw * 0.85 + 1);
    expect(drawerMetrics.editorWidth).toBeGreaterThanOrEqual(metrics.editorWidth - 2);

    // Selecting a file from #cl-explorer-list opens it and auto-closes the drawer.
    await page.locator('#cl-explorer-list .codelab-file-item[data-cl-file="worker.js"]').click();
    await expect(sidebar).toBeHidden();
    await expect(page.locator('#cl-mobile-backdrop')).toBeHidden();
    await expect(explorerBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#cl-tabs .codelab-tab.active')).toContainText('worker.js');
    await expect(editorCol).toBeVisible();
  });
}

for (const width of [375, 390]) {
  test(`guided lab shows Verify Step on load and opens readable Guide drawer at ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/tests/browser/fixtures/');
    await page.evaluate((opts) => {
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount(opts);
    }, GUIDED_LAB_OPTIONS);

    const guidePane = page.locator('#cl-guide-pane');
    const guideBtn = page.locator('#cl-toggle-guide-btn');
    const verifyBtn = page.locator('#cl-primary-exec-btn');

    await expect(guidePane).toBeHidden();
    await expect(guideBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(guideBtn).not.toHaveClass(/active/);
    await expect(verifyBtn).toBeVisible();
    await expect(verifyBtn).toContainText('Verify Step');

    // Verify Step stays inside viewport with no horizontal overflow.
    const verifyRect = await verifyBtn.boundingBox();
    expect(verifyRect).not.toBeNull();
    expect(verifyRect!.x + verifyRect!.width).toBeLessThanOrEqual(width + 1);

    // Tapping Guided Lab Steps opens #cl-guide-pane as an overlay drawer with step pills, instructions, and close control.
    await guideBtn.click();
    await expect(guidePane).toBeVisible();
    await expect(guideBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(guideBtn).toHaveClass(/active/);
    await expect(page.locator('#cl-mobile-backdrop')).toBeVisible();
    await expect(page.locator('#cl-step-pills .codelab-step-pill').first()).toBeVisible();
    await expect(page.locator('#cl-guide-content')).toContainText('Start worker pool');
    await expect(page.locator('#cl-guide-pane .codelab-guide__collapse-btn')).toBeVisible();

    const guideRect = await guidePane.boundingBox();
    expect(guideRect).not.toBeNull();
    expect(guideRect!.width).toBeLessThanOrEqual(width * 0.85 + 1);

    // Opening Explorer closes the Guide drawer (mutual exclusion).
    const explorerBtn = page.locator('#cl-activitybar [data-cl-activity="explorer"]');
    await explorerBtn.click();
    await expect(guidePane).toBeHidden();
    await expect(guideBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#cl-sidebar')).toBeVisible();
    await expect(explorerBtn).toHaveAttribute('aria-pressed', 'true');

    // Pressing Escape dismisses the open mobile drawer and backdrop.
    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-sidebar')).toBeHidden();
    await expect(page.locator('#cl-mobile-backdrop')).toBeHidden();
    await expect(explorerBtn).toHaveAttribute('aria-pressed', 'false');

    // Re-open Guide and dismiss by tapping the backdrop scrim.
    await guideBtn.click();
    await expect(guidePane).toBeVisible();
    await page.locator('#cl-mobile-backdrop').click({ position: { x: width - 50, y: 200 } });
    await expect(guidePane).toBeHidden();
    await expect(page.locator('#cl-mobile-backdrop')).toBeHidden();
    await expect(guideBtn).toHaveAttribute('aria-pressed', 'false');
  });
}

test('mobile toolbar overflow menu, status bar panel toggle, and 390px -> 1280px desktop restoration', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
  }, GUIDED_LAB_OPTIONS);

  // Mobile toolbar overflow menu houses secondary actions while Verify Step remains pinned.
  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');
  await expect(overflowBtn).toBeVisible();
  await overflowBtn.click();
  await expect(overflowMenu).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-mode="guided"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-mode="sandbox"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="open-packages"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="export-workspace"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="share-snapshot"]')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(overflowMenu).toBeHidden();

  // Status bar keeps runtime status and panel toggle visible and functional.
  const panelToggle = page.locator('#cl-status-panel-toggle');
  const runtimeStatus = page.locator('#cl-status-runtime');
  const drawer = page.locator('#cl-drawer');
  await expect(runtimeStatus).toBeVisible();
  await expect(panelToggle).toBeVisible();

  const wasCollapsed = await page
    .locator('.codelab')
    .evaluate((el) => el.classList.contains('panel-collapsed'));
  await panelToggle.click();
  const afterToggleCollapsed = await page
    .locator('.codelab')
    .evaluate((el) => el.classList.contains('panel-collapsed'));
  expect(afterToggleCollapsed).toBe(!wasCollapsed);
  await panelToggle.click();
  await expect(drawer).toBeVisible();

  // Open a mobile drawer before resizing to desktop to verify clean restoration.
  await page.locator('#cl-toggle-guide-btn').click();
  await expect(page.locator('.codelab')).toHaveClass(/mobile-drawer-open/);
  await expect(page.locator('#cl-mobile-backdrop')).toBeVisible();

  // Resize from 390px to 1280px: restores docked desktop layout without stale overlay classes or orphaned backdrop.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.codelab')).not.toHaveClass(/mobile-drawer-open/);
  await expect(page.locator('.codelab')).not.toHaveClass(/mobile-guide-open/);
  await expect(page.locator('.codelab')).not.toHaveClass(/mobile-sidebar-open/);
  await expect(page.locator('.codelab')).not.toHaveClass(/is-narrow-layout/);
  await expect(page.locator('#cl-mobile-backdrop')).toBeHidden();
  await expect(page.locator('#cl-toolbar-overflow-btn')).toBeHidden();
  await expect(page.locator('#cl-guide-pane')).toBeVisible();
});

test('Cloud IDE omits duplicate #cloud-ide-launcher-btn in tab bar and fits overflow button inside 390px viewport', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  const duplicateLauncherBtn = page.locator('#cloud-ide-launcher-btn');
  const topbarProjectsBtn = page.locator('#open-launcher-btn');
  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');

  // Duplicate tab-bar launcher button is removed; host topbar Projects button remains available.
  await expect(duplicateLauncherBtn).toHaveCount(0);
  await expect(topbarProjectsBtn).toBeVisible();
  await expect(overflowBtn).toBeVisible();
  const overflowBox = await overflowBtn.boundingBox();
  expect(overflowBox).not.toBeNull();
  if (overflowBox) {
    expect(overflowBox.x).toBeGreaterThanOrEqual(0);
    expect(overflowBox.x + overflowBox.width).toBeLessThanOrEqual(390);
  }

  // Opening overflow menu exposes secondary actions without duplicating visible controls.
  await overflowBtn.click();
  await expect(overflowMenu).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="share-snapshot"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overflowMenu).toBeHidden();

  // Host topbar Projects button opens the native landing dialog.
  await topbarProjectsBtn.click();
  const overlay = page.locator('#landing-overlay');
  await expect(overlay).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();

  // Resizing back to 1280px desktop hides overflow button and still has no duplicate launcher button.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(duplicateLauncherBtn).toHaveCount(0);
  await expect(overflowBtn).toBeHidden();
});

for (const vp of [
  { width: 375, height: 812 },
  { width: 390, height: 844 }
]) {
  test(`Keyboard Shortcuts renders stacked cards without horizontal overflow at ${vp.width}x${vp.height} and restores 5-column table on desktop`, async ({
    page
  }) => {
    await page.setViewportSize(vp);
    await page.goto('/tests/browser/fixtures/');
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.setFile(
        '.codelab/keybindings.json',
        JSON.stringify(
          [
            {
              key: 'Ctrl+Alt+S',
              command: 'workbench.action.files.save',
              when: 'editorTextFocus'
            }
          ],
          null,
          2
        )
      );
      (window as any).__codelabTest.ide.showKeyboardShortcutsReference();
    });

    const dialog = page.locator('[data-cl-kb-dialog="true"]');
    await expect(dialog).toBeVisible();
    await page.evaluate(async () => {
      const dlg = document.querySelector('dialog.codelab-dialog--keybindings');
      if (dlg && typeof dlg.getAnimations === 'function') {
        await Promise.all(
          dlg.getAnimations({ subtree: true }).map((anim) => anim.finished.catch(() => {}))
        );
      }
    });

    const mobileMetrics = await page.evaluate(() => {
      const wrap = document.querySelector('.cl-kb-table-wrap') as HTMLElement;
      const modal = document.querySelector('.cl-kb-modal') as HTMLElement;
      const modalRect = modal.getBoundingClientRect();
      const jsonBtn = document.querySelector('[data-cl-kb-action="open-json"]') as HTMLElement;
      const jsonFull = jsonBtn.querySelector('.cl-kb-json-btn__full') as HTMLElement;
      const jsonShort = jsonBtn.querySelector('.cl-kb-json-btn__short') as HTMLElement;
      const closeBtn = document.querySelector('.cl-kb-header .codelab-modal__close') as HTMLElement;
      const userRow = document.querySelector(
        'tr[data-cl-kb-command="workbench.action.files.save"]:has(.cl-kb-source--user)'
      ) as HTMLElement;
      const rowButtons = Array.from(userRow.querySelectorAll('button')).map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          text: (btn.textContent || '').trim(),
          height: r.height,
          left: r.left,
          right: r.right,
          inBounds: r.left >= modalRect.left - 1 && r.right <= modalRect.right + 1
        };
      });
      return {
        scrollWidth: wrap.scrollWidth,
        clientWidth: wrap.clientWidth,
        jsonFullVisible: getComputedStyle(jsonFull).display !== 'none',
        jsonShortVisible: getComputedStyle(jsonShort).display !== 'none',
        jsonAriaLabel: jsonBtn.getAttribute('aria-label'),
        jsonBtnHeight: jsonBtn.getBoundingClientRect().height,
        closeBtnHeight: closeBtn.getBoundingClientRect().height,
        whenVisible:
          getComputedStyle(userRow.querySelector('.cl-kb-cell-when') as HTMLElement).display !==
          'none',
        rowButtons
      };
    });

    expect(mobileMetrics.scrollWidth).toBeLessThanOrEqual(mobileMetrics.clientWidth);
    expect(mobileMetrics.jsonFullVisible).toBe(false);
    expect(mobileMetrics.jsonShortVisible).toBe(true);
    expect(mobileMetrics.jsonAriaLabel).toBe('Open Keyboard Shortcuts (JSON)');
    expect(mobileMetrics.jsonBtnHeight).toBeGreaterThanOrEqual(36);
    expect(mobileMetrics.closeBtnHeight).toBeGreaterThanOrEqual(36);
    expect(mobileMetrics.whenVisible).toBe(true);
    expect(mobileMetrics.rowButtons.map((b) => b.text)).toEqual(['Edit', 'Unbind', 'Reset']);
    for (const btn of mobileMetrics.rowButtons) {
      expect(btn.inBounds, `Button ${btn.text} should stay within modal bounds`).toBe(true);
      expect(btn.height, `Button ${btn.text} height should be >= 36px`).toBeGreaterThanOrEqual(36);
    }

    // Resize to desktop and verify 5-column table & full JSON button label are restored
    await page.setViewportSize({ width: 1280, height: 800 });
    const desktopMetrics = await page.evaluate(() => {
      const thead = document.querySelector('.cl-kb-table thead') as HTMLElement;
      const jsonFull = document.querySelector('.cl-kb-json-btn__full') as HTMLElement;
      const jsonShort = document.querySelector('.cl-kb-json-btn__short') as HTMLElement;
      const row = document.querySelector('.cl-kb-row') as HTMLElement;
      return {
        theadWidth: thead.getBoundingClientRect().width,
        jsonFullVisible: getComputedStyle(jsonFull).display !== 'none',
        jsonShortVisible: getComputedStyle(jsonShort).display !== 'none',
        rowDisplay: getComputedStyle(row).display
      };
    });
    expect(desktopMetrics.theadWidth).toBeGreaterThan(200);
    expect(desktopMetrics.jsonFullVisible).toBe(true);
    expect(desktopMetrics.jsonShortVisible).toBe(false);
    expect(desktopMetrics.rowDisplay).toBe('table-row');
  });

  test(`Settings compacts header, scopes, and category selector without overflow at ${vp.width}x${vp.height} and restores sidebar on desktop`, async ({
    page
  }) => {
    await page.setViewportSize(vp);
    await page.goto('/cloud-ide?blank=1');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    const settingsBtn = page
      .locator('#cl-activitybar [data-cl-activity="settings"], button[aria-label="Settings"]')
      .first();
    await settingsBtn.click();
    await expect(page.locator('.cl-settings-inline')).toBeVisible();

    const mobileMetrics = await page.evaluate(() => {
      const scopes = document.querySelector('.cl-settings-scopes') as HTMLElement;
      const cats = document.querySelector('.cl-settings-categories') as HTMLElement;
      const list = document.querySelector('.cl-settings-list') as HTMLElement;
      const select = document.querySelector(
        '[data-role="settings-category-select"]'
      ) as HTMLSelectElement;
      const tabs = Array.from(scopes.querySelectorAll('[role="tab"]')).map((t) => ({
        text: (t as HTMLElement).innerText.trim(),
        title: t.getAttribute('title') || '',
        height: t.getBoundingClientRect().height
      }));
      const headerBtns = Array.from(document.querySelectorAll('.cl-settings-actions button')).map(
        (b) => ({
          text: (b as HTMLElement).innerText.trim(),
          ariaLabel: b.getAttribute('aria-label') || '',
          height: b.getBoundingClientRect().height
        })
      );
      return {
        scopesScrollW: scopes.scrollWidth,
        scopesClientW: scopes.clientWidth,
        catsScrollW: cats.scrollWidth,
        catsClientW: cats.clientWidth,
        listHeight: list.getBoundingClientRect().height,
        selectVisible: getComputedStyle(select).display !== 'none',
        selectHeight: select.getBoundingClientRect().height,
        tabs,
        headerBtns
      };
    });

    expect(mobileMetrics.scopesScrollW).toBeLessThanOrEqual(mobileMetrics.scopesClientW);
    expect(mobileMetrics.catsScrollW).toBeLessThanOrEqual(mobileMetrics.catsClientW);
    expect(mobileMetrics.listHeight).toBeGreaterThanOrEqual(260);
    expect(mobileMetrics.selectVisible).toBe(true);
    expect(mobileMetrics.selectHeight).toBeGreaterThanOrEqual(36);
    expect(mobileMetrics.tabs.map((t) => t.text)).toEqual(['User', 'Workspace']);
    expect(mobileMetrics.tabs[1]?.title).toContain('.codelab/settings.json');
    for (const tab of mobileMetrics.tabs) {
      expect(tab.height).toBeGreaterThanOrEqual(36);
    }
    expect(mobileMetrics.headerBtns.map((b) => b.text)).toEqual(['JSON', 'Export', 'Reset']);
    for (const btn of mobileMetrics.headerBtns) {
      expect(btn.height).toBeGreaterThanOrEqual(36);
    }

    // Switch scope to Workspace and select Terminal, Preview, Runtime, SQL via compact category select
    const wsTab = page.locator('[data-settings-scope="workspace"]');
    await wsTab.click();
    await expect(wsTab).toHaveAttribute('aria-selected', 'true');

    const catSelect = page.locator('[data-role="settings-category-select"]');
    for (const category of ['Terminal', 'Preview', 'Runtime', 'SQL']) {
      await catSelect.selectOption(category);
      await expect(catSelect).toHaveValue(category);
      await expect(
        page.locator(`[data-role="settings-categories"] [data-settings-cat="${category}"]`)
      ).toHaveAttribute('aria-current', 'true');
    }

    // Resize back to desktop and verify left-rail category sidebar and full Workspace tab label return
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(catSelect).toBeHidden();
    await expect(
      page.locator('[data-role="settings-categories"] [data-settings-cat="Terminal"]')
    ).toBeVisible();
    await expect(wsTab).toContainText('.codelab/settings.json');
  });
}
