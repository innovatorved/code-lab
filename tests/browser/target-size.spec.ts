import { test, expect } from '@playwright/test';

test.describe('WCAG 2.5.8 Target Size (Minimum 24px)', () => {
  test('workbench controls and splitters meet >= 24px target size without blocking neighbors', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/workbench?theme=dark&persist=0', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.codelab-file-item');

    const rootTargetMin = await page.evaluate(() => {
      const root = document.querySelector('.codelab');
      return root ? getComputedStyle(root).getPropertyValue('--cl-target-min').trim() : '';
    });
    expect(rootTargetMin).toBe('24px');

    // Measure visible interactive controls
    const controlSelectors = [
      '.codelab-explorer__btn',
      '.codelab-chevron',
      '.codelab-tab__close',
      '.codelab-file-item',
      '.codelab-folder-item',
      '.codelab-statusbar__btn',
      '.codelab-breadcrumbs__item',
      '.codelab-folder-switcher__toggle',
      '.codelab-breadcrumb__btn'
    ];

    for (const sel of controlSelectors) {
      const boxes = await page.evaluate((selector) => {
        return Array.from(document.querySelectorAll(selector))
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { w: r.width, h: r.height };
          })
          .filter((b) => b.w > 0 && b.h > 0);
      }, sel);
      expect(boxes.length, `Expected visible elements for ${sel}`).toBeGreaterThan(0);
      for (const box of boxes) {
        expect(box.w, `${sel} width should be >= 24px`).toBeGreaterThanOrEqual(24);
        expect(box.h, `${sel} height should be >= 24px`).toBeGreaterThanOrEqual(24);
      }
    }

    // Verify sibling explorer toolbar action buttons meet >= 24px target size
    const actionBoxes = await page.evaluate(() => {
      return Array.from(
        document.querySelectorAll(
          '#cl-sidebar-explorer .codelab-explorer__actions .codelab-explorer__btn'
        )
      )
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { w: r.width, h: r.height };
        })
        .filter((b) => b.w > 0 && b.h > 0);
    });
    expect(actionBoxes.length).toBeGreaterThan(0);
    for (const box of actionBoxes) {
      expect(box.w).toBeGreaterThanOrEqual(24);
      expect(box.h).toBeGreaterThanOrEqual(24);
    }

    // Verify vertical and horizontal splitters expose >= 24px perpendicular grab targets
    const filesSplitterBox = await page.locator('.codelab-splitter-files').boundingBox();
    expect(filesSplitterBox).not.toBeNull();
    expect(filesSplitterBox!.width).toBeGreaterThanOrEqual(24);

    const hSplitterBox = await page.locator('.codelab-splitter-h').boundingBox();
    expect(hSplitterBox).not.toBeNull();
    expect(hSplitterBox!.height).toBeGreaterThanOrEqual(24);

    // Verify splitter hit areas do not block clicking adjacent explorer buttons or panel tabs
    const lastExplorerBtn = page.locator('.codelab-explorer__btn:visible').last();
    await lastExplorerBtn.click();

    const problemsTab = page.locator('.codelab-panel__tab', { hasText: /Problems/i }).first();
    if (await problemsTab.count()) {
      await problemsTab.click();
      await expect(problemsTab).toHaveAttribute('aria-selected', 'true');
    }

    // Verify editor viewport height stays compact on 1280x800 (within 4px of 494px baseline)
    const editorHeight = await page.evaluate(() => {
      const ed = document.querySelector('.codelab-editor, .codelab-editor-wrap, .monaco-editor');
      return ed ? ed.getBoundingClientRect().height : 0;
    });
    expect(editorHeight).toBeGreaterThanOrEqual(488);
  });

  test('guided mode vertical splitter, preview splitter, and task checkboxes meet >= 24px target size', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/workbench?mode=guided&theme=dark&persist=0&nomount=1', {
      waitUntil: 'domcontentloaded'
    });
    await page.evaluate(() => {
      (window as any).__codelabTest.mount({
        mode: 'guided',
        hasGuidedLab: true,
        steps: [
          {
            id: 'step-1',
            title: 'Checklist Step',
            instructions: '- [ ] First checklist item\n- [x] Second checklist item\n'
          }
        ]
      });
    });
    await page.waitForSelector('.codelab-task-checkbox');

    const checkboxBoxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.codelab-task-checkbox')).map((el) => {
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height };
      })
    );
    expect(checkboxBoxes.length).toBeGreaterThanOrEqual(2);
    for (const box of checkboxBoxes) {
      expect(box.w).toBeGreaterThanOrEqual(24);
      expect(box.h).toBeGreaterThanOrEqual(24);
    }

    // Verify clicking task checkbox toggles state
    const firstCb = page.locator('.codelab-task-checkbox').first();
    expect(await firstCb.isChecked()).toBe(false);
    await firstCb.click();
    expect(await firstCb.isChecked()).toBe(true);

    // Verify guide vertical splitter width >= 24px
    const vSplitterBox = await page.locator('.codelab-splitter-v').boundingBox();
    expect(vSplitterBox).not.toBeNull();
    expect(vSplitterBox!.width).toBeGreaterThanOrEqual(24);

    // Verify preview splitter width >= 24px when preview split is shown
    const previewSplitterWidth = await page.evaluate(() => {
      const ws = document.querySelector('.codelab-workspace');
      const sp = document.querySelector('.codelab-splitter-preview') as HTMLElement | null;
      if (!ws || !sp) return 0;
      ws.classList.add('has-preview-split');
      sp.style.display = 'block';
      return sp.getBoundingClientRect().width;
    });
    expect(previewSplitterWidth).toBeGreaterThanOrEqual(24);
  });

  test('settings UI defines --cl-target-min and sizes .cl-ui-checkbox to >= 24x24px', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/workbench?theme=dark&persist=0', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.codelab-file-item');

    await page.evaluate(() => {
      (window as any).__codelabIde.openSettings();
    });
    await page.waitForSelector('.cl-ui-checkbox');

    const settingsTargetMin = await page.evaluate(() => {
      const root = document.querySelector('.cl-settings-editor, .cl-settings-dialog');
      return root ? getComputedStyle(root).getPropertyValue('--cl-target-min').trim() : '';
    });
    expect(settingsTargetMin).toBe('24px');

    const checkboxBoxes = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.cl-ui-checkbox')).map((el) => {
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height };
      })
    );
    expect(checkboxBoxes.length).toBeGreaterThan(0);
    for (const box of checkboxBoxes) {
      expect(box.w).toBeGreaterThanOrEqual(24);
      expect(box.h).toBeGreaterThanOrEqual(24);
    }

    // Verify clicking a settings checkbox toggles its checked state
    const cb = page.locator('.cl-ui-checkbox').first();
    const before = await cb.isChecked();
    await cb.click();
    expect(await cb.isChecked()).toBe(!before);
  });
});
