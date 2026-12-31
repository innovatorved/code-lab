import { test, expect } from '@playwright/test';

const WORKSPACE_OPTIONS = {
  labId: 'drawer-bar-responsive-ws',
  title: 'Terminal Responsive Workspace',
  lang: 'js',
  persistState: false,
  files: {
    'index.js': 'console.log("hello world");\n',
    'README.md': '# Responsive Drawer Test\n'
  }
};

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
});

test('mobile 390x844 keeps 35px single-row header, pins active TERMINAL tab, folds secondary terminal controls, and keeps Maximize/Close inside viewport', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
    (window as any).__codelabTest.ide.switchDrawerTab('terminal');
  }, WORKSPACE_OPTIONS);

  const bar = page.locator('.codelab-drawer__bar');
  const termTab = page.locator('.codelab-drawer__tabs [data-cl-drawertab="terminal"]');
  const drawerOverflowBtn = page.locator('#cl-drawer-overflow-btn');
  const sessionPill = page.locator('#cl-terminal-sessions .codelab-session-pill').first();
  const ctrlCBtn = page.locator('#cl-ctrl-c-btn');
  const termOverflowBtn = page.locator('#cl-term-actions-overflow-btn');
  const termOverflowMenu = page.locator('#cl-term-actions-overflow-menu');
  const maxBtn = page.locator('#cl-maximize-drawer-btn');
  const closeBtn = page.locator('#cl-close-drawer-btn');

  await expect(bar).toBeVisible();
  await expect(termTab).toBeVisible();
  await expect(drawerOverflowBtn).toBeVisible();
  await expect(sessionPill).toBeVisible();
  await expect(ctrlCBtn).toBeVisible();
  await expect(termOverflowBtn).toBeVisible();
  await expect(maxBtn).toBeVisible();
  await expect(closeBtn).toBeVisible();

  // Secondary terminal buttons are folded on mobile
  await expect(page.locator('#cl-find-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-new-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-split-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-kill-terminal-btn')).toBeHidden();
  await expect(
    page.locator('#cl-drawer-term-actions > [data-cl-action="clear-terminal"]')
  ).toBeHidden();

  // Verify geometry: 35px single row, active TERMINAL tab readable without clipping, Maximize & Close inside 390px viewport
  const metrics = await page.evaluate(() => {
    const vw = window.innerWidth;
    const barEl = document.querySelector('.codelab-drawer__bar') as HTMLElement;
    const barRect = barEl.getBoundingClientRect();
    const tabsEl = document.querySelector('.codelab-drawer__tabs') as HTMLElement;
    const tabsRect = tabsEl.getBoundingClientRect();
    const activeTab = tabsEl.querySelector('[data-cl-drawertab="terminal"]') as HTMLElement;
    const activeRect = activeTab.getBoundingClientRect();
    const maxRect = document.querySelector('#cl-maximize-drawer-btn')!.getBoundingClientRect();
    const closeRect = document.querySelector('#cl-close-drawer-btn')!.getBoundingClientRect();
    const visibleTabs = Array.from(tabsEl.querySelectorAll('.codelab-drawer__tab')).filter(
      (el) => getComputedStyle(el).display !== 'none'
    );
    const anyTabClipped = visibleTabs.some((el) => {
      const r = el.getBoundingClientRect();
      return r.left < tabsRect.left - 1 || r.right > tabsRect.right + 1;
    });
    return {
      vw,
      barHeight: Math.round(barRect.height),
      barRight: barRect.right,
      hasPageHorizOverflow: document.documentElement.scrollWidth > vw + 1,
      tabsScrollWidth: tabsEl.scrollWidth,
      tabsClientWidth: tabsEl.clientWidth,
      activeText: (activeTab.textContent || '').trim(),
      activeWidth: activeRect.width,
      anyTabClipped,
      maxRight: maxRect.right,
      closeRight: closeRect.right
    };
  });

  expect(metrics.barHeight).toBe(35);
  expect(metrics.hasPageHorizOverflow).toBe(false);
  expect(metrics.activeText.toUpperCase()).toBe('TERMINAL');
  expect(metrics.activeWidth).toBeGreaterThan(40);
  expect(metrics.tabsScrollWidth).toBeLessThanOrEqual(metrics.tabsClientWidth + 1);
  expect(metrics.anyTabClipped).toBe(false);
  expect(metrics.maxRight).toBeLessThanOrEqual(metrics.vw + 1);
  expect(metrics.closeRight).toBeLessThanOrEqual(metrics.vw + 1);

  // ARIA attributes on terminal actions overflow toggle
  await expect(termOverflowBtn).toHaveAttribute('aria-haspopup', 'menu');
  await expect(termOverflowBtn).toHaveAttribute('aria-expanded', 'false');

  await termOverflowBtn.click();
  await expect(termOverflowBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(termOverflowMenu).toBeVisible();

  // Menu stays within viewport bounds
  const menuBox = await termOverflowMenu.boundingBox();
  expect(menuBox).not.toBeNull();
  if (menuBox) {
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(390);
  }

  // All folded mobile actions are present
  await expect(termOverflowMenu.locator('[data-cl-action="find-in-terminal"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="new-terminal-session"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="split-terminal-session"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="kill-terminal-session"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="clear-terminal"]')).toBeVisible();

  // Escape closes the overflow menu and resets aria-expanded
  await page.keyboard.press('Escape');
  await expect(termOverflowMenu).toBeHidden();
  await expect(termOverflowBtn).toHaveAttribute('aria-expanded', 'false');

  // Re-open and test outside click dismissal
  await termOverflowBtn.click();
  await expect(termOverflowMenu).toBeVisible();
  await page.locator('#cl-drawer-body').click({ position: { x: 20, y: 20 } });
  await expect(termOverflowMenu).toBeHidden();
  await expect(termOverflowBtn).toHaveAttribute('aria-expanded', 'false');

  // Triggering New Terminal from the overflow menu creates a second session
  const initialSessions = await page.locator('#cl-terminal-sessions .codelab-session-pill').count();
  await termOverflowBtn.click();
  await termOverflowMenu.locator('[data-cl-action="new-terminal-session"]').click();
  await expect(termOverflowMenu).toBeHidden();
  await expect(page.locator('#cl-terminal-sessions .codelab-session-pill')).toHaveCount(
    initialSessions + 1
  );

  // Triggering Kill Terminal from the overflow menu removes the active session
  await termOverflowBtn.click();
  await termOverflowMenu.locator('[data-cl-action="kill-terminal-session"]').click();
  await expect(page.locator('#cl-terminal-sessions .codelab-session-pill')).toHaveCount(
    initialSessions
  );

  // Non-active tabs moved into #cl-drawer-overflow-menu can be selected and pinned
  await drawerOverflowBtn.click();
  const drawerOverflowMenu = page.locator('#cl-drawer-overflow-menu');
  await expect(drawerOverflowMenu).toBeVisible();
  const drawerMenuBox = await drawerOverflowMenu.boundingBox();
  expect(drawerMenuBox).not.toBeNull();
  if (drawerMenuBox) {
    expect(drawerMenuBox.x).toBeGreaterThanOrEqual(0);
    expect(drawerMenuBox.x + drawerMenuBox.width).toBeLessThanOrEqual(390);
  }
  await expect(drawerOverflowMenu.locator('[data-cl-overflow-drawertab="problems"]')).toBeVisible();
  await drawerOverflowMenu.locator('[data-cl-overflow-drawertab="problems"]').click();
  await expect(page.locator('.codelab-drawer__tabs [data-cl-drawertab="problems"]')).toBeVisible();
});

test('mobile 390x844 folds Linux Reset machine into terminal actions overflow menu when enabled', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
    const ide = (window as any).__codelabTest.ide;
    ide.linux = {
      label: 'Linux VM',
      status: 'ready',
      attachTerminal: () => () => {},
      reset: async () => {}
    };
    const termActions = document.querySelector('#cl-drawer-term-actions');
    const overflowHost = document.querySelector('#cl-term-actions-overflow');
    if (termActions && !document.querySelector('#cl-linux-reset-btn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'codelab-btn codelab-btn--icon';
      btn.id = 'cl-linux-reset-btn';
      btn.setAttribute('data-cl-action', 'linux-reset');
      btn.textContent = 'Reset machine';
      termActions.insertBefore(btn, overflowHost);
    }
    ide.switchDrawerTab('terminal');
  }, WORKSPACE_OPTIONS);

  await expect(page.locator('#cl-linux-reset-btn')).toBeHidden();
  await page.locator('#cl-term-actions-overflow-btn').click();
  const resetItem = page.locator('#cl-term-actions-overflow-menu [data-cl-action="linux-reset"]');
  await expect(resetItem).toBeVisible();
  await expect(resetItem).toContainText('Reset machine');
  await resetItem.click();
  await expect(page.locator('#cl-modal-slot #cl-linux-reset-confirm-btn')).toBeVisible();
});

test('tablet 768x1024 keeps active TERMINAL tab visible with zero mid-word clipping and folds Find/Split/Kill', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
    (window as any).__codelabTest.ide.switchDrawerTab('terminal');
  }, WORKSPACE_OPTIONS);

  const termTab = page.locator('.codelab-drawer__tabs [data-cl-drawertab="terminal"]');
  const termOverflowBtn = page.locator('#cl-term-actions-overflow-btn');
  const termOverflowMenu = page.locator('#cl-term-actions-overflow-menu');

  await expect(termTab).toBeVisible();
  await expect(termOverflowBtn).toBeVisible();

  // Tablet folds Find, Split, Kill; keeps New and Clear inline
  await expect(page.locator('#cl-find-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-split-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-kill-terminal-btn')).toBeHidden();
  await expect(page.locator('#cl-new-terminal-btn')).toBeVisible();
  await expect(
    page.locator('#cl-drawer-term-actions > [data-cl-action="clear-terminal"]')
  ).toBeVisible();

  const tabletMetrics = await page.evaluate(() => {
    const barRect = document.querySelector('.codelab-drawer__bar')!.getBoundingClientRect();
    const tabsEl = document.querySelector('.codelab-drawer__tabs') as HTMLElement;
    const tabsRect = tabsEl.getBoundingClientRect();
    const visibleTabs = Array.from(tabsEl.querySelectorAll('.codelab-drawer__tab')).filter(
      (el) => getComputedStyle(el).display !== 'none'
    );
    const anyTabClipped = visibleTabs.some((el) => {
      const r = el.getBoundingClientRect();
      return r.left < tabsRect.left - 1 || r.right > tabsRect.right + 1;
    });
    const termRect = tabsEl
      .querySelector('[data-cl-drawertab="terminal"]')!
      .getBoundingClientRect();
    return {
      barHeight: Math.round(barRect.height),
      tabsScrollWidth: tabsEl.scrollWidth,
      tabsClientWidth: tabsEl.clientWidth,
      anyTabClipped,
      termFullyVisible:
        termRect.width > 40 &&
        termRect.left >= tabsRect.left - 1 &&
        termRect.right <= tabsRect.right + 1
    };
  });

  expect(tabletMetrics.barHeight).toBe(35);
  expect(tabletMetrics.tabsScrollWidth).toBeLessThanOrEqual(tabletMetrics.tabsClientWidth + 1);
  expect(tabletMetrics.anyTabClipped).toBe(false);
  expect(tabletMetrics.termFullyVisible).toBe(true);

  await termOverflowBtn.click();
  await expect(termOverflowMenu.locator('[data-cl-action="find-in-terminal"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="split-terminal-session"]')).toBeVisible();
  await expect(termOverflowMenu.locator('[data-cl-action="kill-terminal-session"]')).toBeVisible();
  // New and Clear are visible inline on tablet, so not duplicated in overflow menu
  await expect(termOverflowMenu.locator('[data-cl-action="new-terminal-session"]')).toHaveCount(0);
  await expect(termOverflowMenu.locator('[data-cl-action="clear-terminal"]')).toHaveCount(0);
});

test('desktop 1280x800 preserves inline terminal buttons and hides terminal overflow button', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    (window as any).__codelabTest.unmount();
    (window as any).__codelabTest.mount(opts);
    (window as any).__codelabTest.ide.switchDrawerTab('terminal');
  }, WORKSPACE_OPTIONS);

  await expect(page.locator('#cl-term-actions-overflow-btn')).toBeHidden();
  await expect(page.locator('#cl-find-terminal-btn')).toBeVisible();
  await expect(page.locator('#cl-new-terminal-btn')).toBeVisible();
  await expect(page.locator('#cl-split-terminal-btn')).toBeVisible();
  await expect(page.locator('#cl-kill-terminal-btn')).toBeVisible();
  await expect(page.locator('#cl-ctrl-c-btn')).toBeVisible();
  await expect(
    page.locator('#cl-drawer-term-actions > [data-cl-action="clear-terminal"]')
  ).toBeVisible();

  const barHeight = await page.evaluate(() =>
    Math.round(document.querySelector('.codelab-drawer__bar')!.getBoundingClientRect().height)
  );
  expect(barHeight).toBe(35);
});
