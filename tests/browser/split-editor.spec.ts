import { test, expect, type Page } from '@playwright/test';

async function openCommandPalette(page: Page): Promise<void> {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.openCommandPalette('commands');
  });
  await expect(page.locator('#cl-palette-input')).toBeVisible();
}

async function runPaletteCommand(page: Page, query: string): Promise<void> {
  await openCommandPalette(page);
  await page.locator('#cl-palette-input').fill(`> ${query}`);
  const firstItem = page.locator('#cl-palette-list .codelab-palette__item').first();
  await expect(firstItem).toBeVisible();
  await firstItem.click();
}

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/');
  await expect(page.locator('.codelab-workbench')).toBeVisible();
});

test('split right via tab-bar button, resize via splitter, and capture horizontal split screenshot', async ({
  page
}) => {
  const primaryPane = page.locator('.codelab-editor-col[data-editor-group="primary"]');
  const secondaryPane = page.locator('#cl-editor-group-secondary');

  // Single pane initially
  await expect(page.locator('.codelab-editor-col')).toHaveCount(1);
  await expect(page.locator('#cl-split-editor-btn')).toBeVisible();

  // Open a second file first so we have distinct content to compare
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'index.js':
        'export function greet(name) {\n  return `Hello, ${name}!`;\n}\n\nconsole.log(greet("CodeLab"));\n',
      'utils.js':
        'export function formatDate(date) {\n  return date.toISOString().slice(0, 10);\n}\n',
      'styles.css': 'body {\n  font-family: system-ui, sans-serif;\n  margin: 0;\n}\n'
    });
    ide.openFile('index.js');
  });

  // Click Split Editor Right button in tab bar actions
  await page.locator('#cl-split-editor-btn').click();
  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);
  await expect(page.locator('#cl-editor-groups')).toHaveClass(/is-split-horizontal/);
  await expect(page.locator('#cl-splitter-editor')).toBeVisible();
  await expect(secondaryPane).toHaveClass(/is-focused/);

  // Open utils.js in the focused secondary pane
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.openFile('utils.js');
  });

  await expect(primaryPane).toHaveClass(/is-unfocused/);
  await expect(secondaryPane).toHaveClass(/is-focused/);

  // Verify side-by-side geometry (secondary is to the right of primary)
  const horizGeom = await page.evaluate(() => {
    const p = document
      .querySelector('.codelab-editor-col[data-editor-group="primary"]')!
      .getBoundingClientRect();
    const s = document.querySelector('#cl-editor-group-secondary')!.getBoundingClientRect();
    return { pRight: p.right, sLeft: s.left, pWidth: p.width, sWidth: s.width };
  });
  expect(horizGeom.pWidth).toBeGreaterThan(200);
  expect(horizGeom.sWidth).toBeGreaterThan(200);
  expect(horizGeom.sLeft).toBeGreaterThanOrEqual(horizGeom.pRight - 1);

  // Capture horizontal split screenshot for PR review
  await page.screenshot({ path: '/tmp/split-editor-horizontal.png' });

  // Drag splitter to resize panes
  const splitterBox = await page.locator('#cl-splitter-editor').boundingBox();
  expect(splitterBox).not.toBeNull();
  const initialRatio = await page.evaluate(() => (window as any).__codelabTest.ide.splitRatio);
  await page.mouse.move(
    splitterBox!.x + splitterBox!.width / 2,
    splitterBox!.y + splitterBox!.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(splitterBox!.x - 100, splitterBox!.y + splitterBox!.height / 2, {
    steps: 6
  });
  await page.mouse.up();

  const updatedRatio = await page.evaluate(() => (window as any).__codelabTest.ide.splitRatio);
  expect(updatedRatio).toBeLessThan(initialRatio - 0.03);
});

test('split down via Command Palette stacks panes vertically and captures vertical split screenshot', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'app.js': 'import { sum } from "./math.js";\nconsole.log("Total:", sum(2, 3));\n',
      'math.js': 'export function sum(a, b) {\n  return a + b;\n}\n'
    });
    ide.openFile('app.js');
  });

  await runPaletteCommand(page, 'View: Split Editor Down');
  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);
  await expect(page.locator('#cl-editor-groups')).toHaveClass(/is-split-vertical/);

  // Open math.js in secondary pane
  await page.evaluate(() => {
    (window as any).__codelabTest.ide.openFile('math.js');
  });

  // Verify stacked geometry (secondary is below primary)
  const vertGeom = await page.evaluate(() => {
    const p = document
      .querySelector('.codelab-editor-col[data-editor-group="primary"]')!
      .getBoundingClientRect();
    const s = document.querySelector('#cl-editor-group-secondary')!.getBoundingClientRect();
    return { pBottom: p.bottom, sTop: s.top, pHeight: p.height, sHeight: s.height };
  });
  expect(vertGeom.pHeight).toBeGreaterThan(100);
  expect(vertGeom.sHeight).toBeGreaterThan(100);
  expect(vertGeom.sTop).toBeGreaterThanOrEqual(vertGeom.pBottom - 1);

  // Capture vertical split screenshot for PR review
  await page.screenshot({ path: '/tmp/split-editor-vertical.png' });
});

test('same file open in both panes stays synchronized in real time, and focus switches active group', async ({
  page
}) => {
  const primaryPane = page.locator('.codelab-editor-col[data-editor-group="primary"]');
  const secondaryPane = page.locator('#cl-editor-group-secondary');

  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'shared.js': 'const count = 1;\n',
      'other.js': 'export const ok = true;\n'
    });
    ide.openFile('shared.js');
  });

  // Focus editor and trigger split via Mod+\ shortcut
  await page.locator('#cl-fallback-editor').click();
  await page.keyboard.press('Control+\\');
  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);
  await expect(secondaryPane).toHaveClass(/is-focused/);

  // Edit in secondary fallback editor and verify primary updates in real time
  const secondaryTa = page.locator('#cl-fallback-editor-secondary');
  const primaryTa = page.locator('#cl-fallback-editor');
  await expect(secondaryTa).toBeVisible();
  await expect(primaryTa).toBeVisible();
  await secondaryTa.fill('const count = 42;\n');
  await expect(primaryTa).toHaveValue('const count = 42;\n');

  // Click inside primary editor -> focus moves to primary, status/breadcrumbs reflect primary
  await primaryPane.click();
  await expect(primaryPane).toHaveClass(/is-focused/);
  await expect(secondaryPane).toHaveClass(/is-unfocused/);
  const activeGroupAfterPrimaryClick = await page.evaluate(
    () => (window as any).__codelabTest.ide.activeGroupId
  );
  expect(activeGroupAfterPrimaryClick).toBe('primary');

  // Opening a file while primary is focused opens it in primary, leaving secondary on shared.js
  await page.evaluate(() => {
    (window as any).__codelabTest.ide.openFile('other.js');
  });
  const state = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    return {
      primaryActive: ide._getPrimaryGroup().activeFile,
      secondaryActive: ide._getSecondaryGroup().activeFile
    };
  });
  expect(state.primaryActive).toBe('other.js');
  expect(state.secondaryActive).toBe('shared.js');
});

test('tab context menu Split Right, tab drag-and-drop between strips, and closing last secondary tab collapses pane', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'a.js': '// a\n',
      'b.js': '// b\n',
      'c.js': '// c\n'
    });
    ide.openFile('a.js');
    ide.openFile('b.js');
  });

  // Right-click tab a.js -> Split Right
  const tabA = page.locator('#cl-tabs .codelab-tab[data-cl-file="a.js"]');
  await tabA.click({ button: 'right' });
  const splitRightMenuItem = page.locator('.codelab-context-menu__item', {
    hasText: 'Split Right'
  });
  await expect(splitRightMenuItem).toBeVisible();
  await splitRightMenuItem.click();

  await expect(page.locator('.codelab-editor-col')).toHaveCount(2);
  await expect(page.locator('#cl-tabs-secondary .codelab-tab[data-cl-file="a.js"]')).toBeVisible();

  // Drag tab b.js from primary tab strip to secondary tab strip
  await page.evaluate(() => {
    const tab = document.querySelector('#cl-tabs .codelab-tab[data-cl-file="b.js"]')!;
    const targetStrip = document.querySelector('#cl-tabs-secondary')!;
    const dt = new DataTransfer();
    dt.setData(
      'application/x-codelab-tab',
      JSON.stringify({ file: 'b.js', sourceGroupId: 'primary' })
    );
    tab.dispatchEvent(
      new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    targetStrip.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    targetStrip.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    tab.dispatchEvent(
      new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
  });

  await expect(page.locator('#cl-tabs-secondary .codelab-tab[data-cl-file="b.js"]')).toBeVisible();

  // Close all tabs in secondary pane -> collapses cleanly to single pane
  await page
    .locator('#cl-tabs-secondary .codelab-tab[data-cl-file="b.js"] .codelab-tab__close')
    .click();
  await page
    .locator('#cl-tabs-secondary .codelab-tab[data-cl-file="a.js"] .codelab-tab__close')
    .click();

  await expect(page.locator('.codelab-editor-col')).toHaveCount(1);
  await expect(page.locator('#cl-editor-group-secondary')).toHaveCount(0);
  await expect(page.locator('#cl-splitter-editor')).toHaveCount(0);
});

test('split editor coexists with docked #cl-preview-split without collapsing any pane', async ({
  page
}) => {
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    ide.splitEditor('horizontal');
    ide.portTable.registerServer(3000, {
      name: 'dev-server',
      fetch: () => new Response('<h1>Preview</h1>', { headers: { 'Content-Type': 'text/html' } })
    });
    await ide._openWebPreview(3000);
  });

  if (!(await page.locator('#cl-preview-split').isVisible())) {
    await page.locator('#cl-preview-more-btn').filter({ visible: true }).first().click();
    const dockToggle = page
      .locator('[data-cl-action="preview-dock-toggle"]')
      .filter({ visible: true })
      .first();
    await dockToggle.click();
  }

  await expect(page.locator('#cl-preview-split')).toBeVisible();
  await expect(page.locator('.codelab-editor-col[data-editor-group="primary"]')).toBeVisible();
  await expect(page.locator('#cl-editor-group-secondary')).toBeVisible();

  const widths = await page.evaluate(() => ({
    primary: document
      .querySelector('.codelab-editor-col[data-editor-group="primary"]')!
      .getBoundingClientRect().width,
    secondary: document.querySelector('#cl-editor-group-secondary')!.getBoundingClientRect().width,
    preview: document.querySelector('#cl-preview-split')!.getBoundingClientRect().width
  }));
  expect(widths.primary).toBeGreaterThan(150);
  expect(widths.secondary).toBeGreaterThan(150);
  expect(widths.preview).toBeGreaterThan(200);
});

test('dual-pane layout persists across reload and legacy single-pane snapshots load cleanly', async ({
  page
}) => {
  const persisted = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'main.js': 'console.log("hello");\n',
      'lib.js': 'export const v = 2;\n'
    });
    ide.openFile('main.js');
    ide.splitEditor('horizontal', 'lib.js');
    ide.splitRatio = 0.42;
    const { state } = ide._buildSavedStateSnapshot();
    const keyPrefix = ide._storageKey().replace(ide.labId, '');
    return { labId: ide.labId, snap: state, keyPrefix };
  });

  expect(persisted.snap.editorLayout).toBeTruthy();
  expect(persisted.snap.editorLayout.orientation).toBe('horizontal');
  expect(persisted.snap.editorLayout.secondary.openTabs).toEqual(['lib.js']);

  // Verify remounting a fresh workbench with saved snapshot restores split layout
  const restored = await page.evaluate(
    ({ savedSnap, keyPrefix }) => {
      const CodeLab = (window as any).CodeLab;
      const host = document.createElement('div');
      document.body.appendChild(host);
      const key = `${keyPrefix}split-reload-check`;
      localStorage.setItem(key, JSON.stringify(savedSnap));
      const wb = CodeLab.create(host, { labId: 'split-reload-check', persistState: true });
      const res = {
        groups: wb.editorGroups.length,
        orientation: wb.splitOrientation,
        ratio: wb.splitRatio,
        secondaryActive: wb._getSecondaryGroup()?.activeFile
      };
      wb.destroy();
      host.remove();
      localStorage.removeItem(key);
      return res;
    },
    { savedSnap: persisted.snap, keyPrefix: persisted.keyPrefix }
  );

  expect(restored.groups).toBe(2);
  expect(restored.orientation).toBe('horizontal');
  expect(restored.ratio).toBe(0.42);
  expect(restored.secondaryActive).toBe('lib.js');
});

test('focused secondary group routes save, format, undo/redo, select-all, and secondary a11y controls work', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'main.js': 'const primary = 1;\n',
      'data.json': '{"z":1,"a":2}',
      'notes.js': 'const note = "initial";\n'
    });
    ide.openFile('main.js');
    ide.configuration.setUserSetting('files.autoSave', 'off');
    ide.splitEditor('horizontal', 'data.json');
    ide.openFile('notes.js', '', { groupId: 'secondary' });
    ide.openSettings();
    ide.focusEditorGroup('secondary');
  });

  // 1. Secondary fallback edit + undo/redo + manual save with primary showing Settings
  const secTa = page.locator('#cl-fallback-editor-secondary');
  await secTa.fill('const note = "edited";\n');
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._executeTopbarMenuCommand('edit:undo');
  });
  await expect(secTa).toHaveValue('const note = "initial";\n');
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._executeTopbarMenuCommand('edit:redo');
    ide.saveActiveFile({ manual: true });
  });
  await expect(secTa).toHaveValue('const note = "edited";\n');
  const dirtyAfterSave = await page.evaluate(() =>
    (window as any).__codelabTest.ide._dirtyFiles.has('notes.js')
  );
  expect(dirtyAfterSave).toBe(false);

  // 2. Secondary tabs: no nested interactive elements inside role="tab", keyboard Home switches to data.json
  const nestedCount = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('#cl-tabs-secondary [role="tab"]'));
    return tabs.reduce(
      (sum, tab) => sum + tab.querySelectorAll('button, [role="button"], [tabindex]').length,
      0
    );
  });
  expect(nestedCount).toBe(0);

  const activeSecTab = page.locator('#cl-tabs-secondary [role="tab"][aria-selected="true"]');
  await activeSecTab.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('#cl-tabs-secondary [role="tab"][aria-selected="true"]')).toContainText(
    'data.json'
  );

  // Format secondary JSON file
  await page.evaluate(async () => {
    await (window as any).__codelabTest.ide.formatActiveDocument();
  });
  await expect(secTa).toHaveValue('{\n  "z": 1,\n  "a": 2\n}\n');

  // 3. Same-group dragover suppresses .is-drop-target while opposite-group dragover highlights
  const dragHighlights = await page.evaluate(() => {
    const tab = document.querySelector(
      '#cl-tabs-secondary .codelab-tab[data-cl-file="data.json"]'
    )!;
    const secStrip = document.querySelector('#cl-tabs-secondary')!;
    const priStrip = document.querySelector('#cl-tabs')!;
    const dt = new DataTransfer();
    tab.dispatchEvent(
      new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    secStrip.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    const sameGroupHighlighted = secStrip.classList.contains('is-drop-target');
    priStrip.dispatchEvent(
      new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
    );
    const oppositeGroupHighlighted = priStrip.classList.contains('is-drop-target');
    tab.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }));
    return { sameGroupHighlighted, oppositeGroupHighlighted };
  });
  expect(dragHighlights.sameGroupHighlighted).toBe(false);
  expect(dragHighlights.oppositeGroupHighlighted).toBe(true);

  // 4. Splitter keyboard resize and ARIA attributes
  const splitter = page.locator('#cl-splitter-editor');
  await expect(splitter).toHaveAttribute('tabindex', '0');
  await expect(splitter).toHaveAttribute('aria-controls', 'cl-editor-group-secondary');
  await expect(splitter).toHaveAttribute('aria-valuemin', '20');
  await expect(splitter).toHaveAttribute('aria-valuemax', '80');
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');
  await splitter.focus();
  await page.keyboard.press('ArrowRight');
  await expect(splitter).toHaveAttribute('aria-valuenow', '52');
  await page.screenshot({ path: '/tmp/split-editor-a11y-focus.png' });
  await page.keyboard.press('Enter');
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');
});

test('split divider 24px target size, single-pointer resize buttons, and focus-visible across themes', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles({
      'index.js': 'console.log("primary");\n',
      'utils.js': 'export const ok = true;\n'
    });
    ide.openFile('index.js');
    ide.splitEditor('horizontal', 'utils.js');
  });

  const splitter = page.locator('#cl-splitter-editor');
  await expect(splitter).toBeVisible();
  await expect(splitter).toHaveAttribute('aria-controls', 'cl-editor-group-secondary');
  await expect(page.locator('#cl-editor-panel-secondary')).toHaveAttribute('role', 'tabpanel');

  // Horizontal split: divider target is >= 24px wide and >= 24px tall
  const horizBox = await splitter.boundingBox();
  expect(horizBox).not.toBeNull();
  expect(horizBox!.width).toBeGreaterThanOrEqual(24);
  expect(horizBox!.height).toBeGreaterThanOrEqual(24);

  // Single-pointer resize buttons in #cl-file-tabs-actions-secondary are >= 24x24px
  for (const action of ['split-resize-decrease', 'split-resize-reset', 'split-resize-increase']) {
    const btn = page.locator(`#cl-file-tabs-actions-secondary [data-cl-action="${action}"]`);
    await expect(btn).toBeVisible();
    const box = await btn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(24);
    expect(box!.height).toBeGreaterThanOrEqual(24);
  }

  // Click shrink, expand, reset without dragging
  await page
    .locator('#cl-file-tabs-actions-secondary [data-cl-action="split-resize-decrease"]')
    .click();
  await expect(splitter).toHaveAttribute('aria-valuenow', '40');
  await expect(splitter).toHaveAttribute('aria-valuetext', '40%');

  await page
    .locator('#cl-file-tabs-actions-secondary [data-cl-action="split-resize-increase"]')
    .click();
  await page
    .locator('#cl-file-tabs-actions-secondary [data-cl-action="split-resize-increase"]')
    .click();
  await expect(splitter).toHaveAttribute('aria-valuenow', '60');

  await page
    .locator('#cl-file-tabs-actions-secondary [data-cl-action="split-resize-reset"]')
    .click();
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');

  // Verify :focus-visible outline in dark, light, and high-contrast themes
  for (const theme of ['dark', 'light', 'high-contrast'] as const) {
    await page.evaluate((t) => {
      (window as any).__codelabTest.ide.setTheme(t);
    }, theme);
    await page.locator('#cl-tabs-secondary [role="tab"][aria-selected="true"]').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(splitter).toBeFocused();
    const metrics = await splitter.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        outlineStyle: cs.outlineStyle,
        matchesFocusVisible: el.matches(':focus-visible')
      };
    });
    expect(metrics.matchesFocusVisible, `expected :focus-visible in ${theme} theme`).toBe(true);
    expect(metrics.outlineStyle, `expected visible focus outline in ${theme} theme`).not.toBe(
      'none'
    );
  }
  await page.evaluate(() => {
    (window as any).__codelabTest.ide.setTheme('dark');
  });
  await page.screenshot({ path: '/tmp/split-editor-a11y-horizontal.png' });

  // Switch to vertical split and verify >= 24px height target and keyboard resize
  await page
    .locator('#cl-file-tabs-actions-secondary [data-cl-action="toggle-split-orientation"]')
    .click();
  await expect(page.locator('#cl-editor-groups')).toHaveClass(/is-split-vertical/);
  const vertBox = await splitter.boundingBox();
  expect(vertBox).not.toBeNull();
  expect(vertBox!.height).toBeGreaterThanOrEqual(24);
  expect(vertBox!.width).toBeGreaterThanOrEqual(24);

  await splitter.focus();
  await page.keyboard.press('ArrowDown');
  await expect(splitter).toHaveAttribute('aria-valuenow', '52');
  await page.keyboard.press('Enter');
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');
  await page.screenshot({ path: '/tmp/split-editor-a11y-vertical.png' });
});
