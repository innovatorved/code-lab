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
