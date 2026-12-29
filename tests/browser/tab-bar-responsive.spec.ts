import { test, expect } from '@playwright/test';

const L7_WORKSPACE_OPTIONS = {
  lang: 'js',
  title: 'L7 Load Balancer',
  files: {
    'worker.js': 'export function handle(req) { return { status: 200, req }; }\n',
    'lb.js':
      'import { handle } from "./worker.js";\nexport function route(req) { return handle(req); }\n',
    'cluster.js': 'import { route } from "./lb.js";\nconsole.log(route("/health"));\n',
    'README.md': '# L7 Load Balancer\n\nMulti-file workspace.\n'
  },
  activeFile: 'cluster.js',
  openTabs: ['worker.js', 'lb.js', 'cluster.js', 'README.md']
};

const SQL_STUDIO_OPTIONS = {
  lang: 'sql',
  title: 'SQL Studio',
  mode: 'guided',
  steps: [
    {
      id: 'step-1',
      title: 'Query Orders',
      instructions: 'Select all orders.',
      checks: [{ type: 'contains', file: 'query.sql', pattern: 'SELECT' }]
    }
  ],
  files: {
    'schema.sql': 'CREATE TABLE orders (id INT, total INT);\n',
    'seed.sql': 'INSERT INTO orders VALUES (1, 100), (2, 250);\n',
    'indexes.sql': 'CREATE INDEX idx_orders_total ON orders(total);\n',
    'analytics.sql': 'SELECT COUNT(*) FROM orders;\n',
    'query.sql': 'SELECT * FROM orders ORDER BY id;\n'
  },
  activeFile: 'query.sql',
  openTabs: ['schema.sql', 'seed.sql', 'indexes.sql', 'analytics.sql', 'query.sql']
};

test('desktop 1280x800 split-editor collapses secondary actions into overflow menu and keeps primary tabs >= 160px with active tab scrolled into view', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
  }, L7_WORKSPACE_OPTIONS);

  // Preserve 35px single-row tab bar height and WAI-ARIA tablist bindings
  const initialMetrics = await page.evaluate(() => {
    const bar = document.querySelector('.codelab-tabs-bar')!.getBoundingClientRect();
    const tablist = document.querySelector('#cl-tabs [role="tablist"]');
    const owns = tablist?.getAttribute('aria-owns') || '';
    const tabs = Array.from(document.querySelectorAll('#cl-tabs .codelab-tab'));
    const splitBtn = document.querySelector('#cl-split-editor-btn')!.getBoundingClientRect();
    const readmeTab = document
      .querySelector('#cl-tabs .codelab-tab[data-cl-file="README.md"]')!
      .getBoundingClientRect();
    return {
      barHeight: Math.round(bar.height),
      hasTablist: Boolean(tablist),
      ownsCount: owns.split(/\s+/).filter(Boolean).length,
      tabCount: tabs.length,
      readmeRight: readmeTab.right,
      splitLeft: splitBtn.left
    };
  });
  expect(initialMetrics.barHeight).toBe(35);
  expect(initialMetrics.hasTablist).toBe(true);
  expect(initialMetrics.ownsCount).toBe(initialMetrics.tabCount);
  expect(initialMetrics.readmeRight).toBeLessThanOrEqual(initialMetrics.splitLeft + 1);

  // Open split editor and open .codelab/keybindings.json in primary pane
  await page.locator('#cl-split-editor-btn').click();
  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);

  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.focusEditorGroup('primary');
    ide.createFile(
      '.codelab/keybindings.json',
      '[\n  { "key": "cmd+k", "command": "workbench.action.showCommands" }\n]\n'
    );
  });

  // Primary tab strip stays >= 160px, active tab is scrolled into view, and overflow button appears
  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  const primaryExecBtn = page.locator('#cl-primary-exec-btn');
  await expect(overflowBtn).toBeVisible();
  await expect(primaryExecBtn).toBeVisible();

  const splitMetrics = await page.evaluate(() => {
    const tabsEl = document.querySelector('#cl-tabs') as HTMLElement;
    const activeTab = tabsEl.querySelector('.codelab-tab.active') as HTMLElement;
    const tabsRect = tabsEl.getBoundingClientRect();
    const activeRect = activeTab.getBoundingClientRect();
    const barRect = document
      .querySelector('.codelab-editor-col[data-editor-group="primary"] .codelab-tabs-bar')!
      .getBoundingClientRect();
    return {
      barHeight: Math.round(barRect.height),
      tabsWidth: tabsRect.width,
      activeFile: activeTab.dataset.clFile,
      activeVisible: activeRect.left >= tabsRect.left - 2 && activeRect.right <= tabsRect.right + 2,
      hasOverflowLeft: tabsEl.classList.contains('has-overflow-left')
    };
  });
  expect(splitMetrics.barHeight).toBe(35);
  expect(splitMetrics.tabsWidth).toBeGreaterThanOrEqual(160);
  expect(splitMetrics.activeFile).toBe('.codelab/keybindings.json');
  expect(splitMetrics.activeVisible).toBe(true);
  expect(splitMetrics.hasOverflowLeft).toBe(true);

  // Overflow menu contains collapsed controls (Packages, Share) and clicking Packages opens Packages modal
  await overflowBtn.click();
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');
  await expect(overflowMenu).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="open-packages"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="share-snapshot"]')).toBeVisible();
  // Export is visible in desktop breadcrumbs, so it must not be duplicated in overflow menu
  await expect(overflowMenu.locator('[data-cl-action="export-workspace"]')).toHaveCount(0);

  await overflowMenu.locator('[data-cl-action="open-packages"]').click();
  await expect(overflowMenu).toBeHidden();
  await expect(page.locator('dialog[open] .codelab-modal')).toContainText(
    'Packages & Virtual Node Runtime'
  );
});

test('tablet 768x1024 keeps .codelab-tabs readable (>= 160px) and collapses secondary actions into overflow menu', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
  }, L7_WORKSPACE_OPTIONS);

  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  await expect(overflowBtn).toBeVisible();
  await expect(page.locator('#cl-primary-exec-btn')).toBeVisible();

  const metrics = await page.evaluate(() => {
    const tabsEl = document.querySelector('#cl-tabs') as HTMLElement;
    const activeTab = tabsEl.querySelector('.codelab-tab.active') as HTMLElement;
    const tabsRect = tabsEl.getBoundingClientRect();
    const activeRect = activeTab.getBoundingClientRect();
    return {
      tabsWidth: tabsRect.width,
      activeFile: activeTab.dataset.clFile,
      activeVisible: activeRect.left >= tabsRect.left - 2 && activeRect.right <= tabsRect.right + 2
    };
  });
  expect(metrics.tabsWidth).toBeGreaterThanOrEqual(160);
  expect(metrics.activeFile).toBe('cluster.js');
  expect(metrics.activeVisible).toBe(true);

  await overflowBtn.click();
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');
  await expect(overflowMenu).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="open-packages"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="share-snapshot"]')).toBeVisible();
});

test('SQL Studio with query.sql active scrolls active tab into view and applies overflow fade mask', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
  }, SQL_STUDIO_OPTIONS);

  const metrics = await page.evaluate(() => {
    const tabsEl = document.querySelector('#cl-tabs') as HTMLElement;
    const activeTab = tabsEl.querySelector('.codelab-tab.active') as HTMLElement;
    const tabsRect = tabsEl.getBoundingClientRect();
    const activeRect = activeTab.getBoundingClientRect();
    return {
      tabsWidth: tabsRect.width,
      activeFile: activeTab.dataset.clFile,
      activeVisible: activeRect.left >= tabsRect.left - 2 && activeRect.right <= tabsRect.right + 2,
      hasOverflowLeft: tabsEl.classList.contains('has-overflow-left')
    };
  });

  expect(metrics.tabsWidth).toBeGreaterThanOrEqual(160);
  expect(metrics.activeFile).toBe('query.sql');
  expect(metrics.activeVisible).toBe(true);
  expect(metrics.hasOverflowLeft).toBe(true);

  // Verify SQL guided actions are folded into overflow menu at narrow width
  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  await expect(overflowBtn).toBeVisible();
  await overflowBtn.click();
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');
  await expect(overflowMenu.locator('[data-cl-action="run-demo"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="explain-sql"]')).toBeVisible();
});
