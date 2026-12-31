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

test('tablet 768x1024 horizontal split keeps breadcrumbs non-overlapping, toolbar buttons unclipped down to 180px, and folds Export and split-run options into overflow menu', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount({
      ...opts,
      files: {
        ...opts.files,
        'cluster.js': 'function http() {\n  return { status: 200 };\n}\nconsole.log(http());\n'
      }
    });
  }, L7_WORKSPACE_OPTIONS);

  // Enter horizontal split mode
  await page.locator('#cl-split-editor-btn').click();
  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);

  // Ensure a symbol breadcrumb is rendered alongside workspace and cluster.js
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    if (ide && typeof ide._renderBreadcrumbs === 'function') {
      ide._activeSymbol = { name: 'http', kind: 'function', line: 1 };
      ide._renderBreadcrumbs();
    }
  });

  // Secondary tab actions, split-run trigger, and breadcrumb Export fold at <= 360px pane width
  await expect(page.locator('#cl-split-run-trigger')).toBeHidden();
  await expect(page.locator('#cl-split-editor-btn')).toBeHidden();
  await expect(page.locator('#cl-breadcrumbs [data-cl-action="export-workspace"]')).toBeHidden();
  await expect(page.locator('#cl-primary-exec-btn')).toBeVisible();
  await expect(page.locator('#cl-toolbar-overflow-btn')).toBeVisible();

  // Verify breadcrumbs have zero horizontal bounding-box overlap and >= 24px targets
  const breadcrumbMetrics = await page.evaluate(() => {
    const items = Array.from(
      document.querySelectorAll(
        '#cl-breadcrumbs .codelab-breadcrumbs__path .codelab-breadcrumbs__item'
      )
    ).filter((el) => window.getComputedStyle(el).display !== 'none');
    const rects = items.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        text: (el.textContent || '').trim(),
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height
      };
    });
    let overlapCount = 0;
    for (let i = 1; i < rects.length; i++) {
      if (rects[i - 1].right > rects[i].left + 0.5) {
        overlapCount++;
      }
    }
    return { count: rects.length, overlapCount, rects };
  });
  expect(breadcrumbMetrics.count).toBeGreaterThanOrEqual(2);
  expect(breadcrumbMetrics.overlapCount).toBe(0);
  for (const r of breadcrumbMetrics.rects) {
    expect(r.width).toBeGreaterThanOrEqual(24);
    expect(r.height).toBeGreaterThanOrEqual(24);
  }

  // Verify Stop, Run, and Overflow buttons stay inside primary pane at ~227px and at 180px minimum
  const checkToolbarBounds = async () =>
    page.evaluate(() => {
      const col = document.querySelector(
        '.codelab-editor-col[data-editor-group="primary"]'
      ) as HTMLElement;
      const stopBtn = document.querySelector('#cl-stop-btn') as HTMLElement;
      stopBtn.style.display = 'inline-flex';
      const colRect = col.getBoundingClientRect();
      const stopRect = stopBtn.getBoundingClientRect();
      const runRect = document.querySelector('#cl-primary-exec-btn')!.getBoundingClientRect();
      const overflowRect = document
        .querySelector('#cl-toolbar-overflow-btn')!
        .getBoundingClientRect();
      return {
        colWidth: Math.round(colRect.width),
        stopInside:
          stopRect.left >= colRect.left - 0.5 &&
          stopRect.right <= colRect.right + 0.5 &&
          stopRect.width >= 24 &&
          stopRect.height >= 24,
        runInside:
          runRect.left >= colRect.left - 0.5 &&
          runRect.right <= colRect.right + 0.5 &&
          runRect.width >= 24 &&
          runRect.height >= 24,
        overflowInside:
          overflowRect.left >= colRect.left - 0.5 &&
          overflowRect.right <= colRect.right + 0.5 &&
          overflowRect.width >= 24 &&
          overflowRect.height >= 24
      };
    });

  const splitBounds = await checkToolbarBounds();
  expect(splitBounds.colWidth).toBeLessThanOrEqual(360);
  expect(splitBounds.stopInside).toBe(true);
  expect(splitBounds.runInside).toBe(true);
  expect(splitBounds.overflowInside).toBe(true);

  // Shrink primary column to the 180px minimum width
  await page.evaluate(() => {
    const groups = document.querySelector('#cl-editor-groups') as HTMLElement;
    groups.style.setProperty('--cl-editor-split-ratio', '180px');
  });
  const minBounds = await checkToolbarBounds();
  expect(minBounds.colWidth).toBeLessThanOrEqual(185);
  expect(minBounds.stopInside).toBe(true);
  expect(minBounds.runInside).toBe(true);
  expect(minBounds.overflowInside).toBe(true);

  // Reset split ratio and restore Stop button state before testing overflow menu
  await page.evaluate(() => {
    const groups = document.querySelector('#cl-editor-groups') as HTMLElement;
    groups.style.removeProperty('--cl-editor-split-ratio');
    const stopBtn = document.querySelector('#cl-stop-btn') as HTMLElement;
    stopBtn.style.display = 'none';
  });

  // Opening overflow menu exposes Export, Split Editor, and folded split-run execution options
  const overflowBtn = page.locator('#cl-toolbar-overflow-btn');
  const overflowMenu = page.locator('#cl-toolbar-overflow-menu');
  await overflowBtn.click();
  await expect(overflowMenu).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="export-workspace"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="split-editor-right"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="run-demo"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="run-active-file"]')).toBeVisible();
  await expect(overflowMenu.locator('[data-cl-action="open-stdin"]')).toBeVisible();

  // Clicking Configure Stdin / Input switches to the stdin drawer tab and closes the menu
  await overflowMenu.locator('[data-cl-action="open-stdin"]').click();
  await expect(overflowMenu).toBeHidden();
  await expect(page.locator('[data-cl-drawertab="stdin"]')).toHaveAttribute(
    'aria-selected',
    'true'
  );
});
