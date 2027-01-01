import { test, expect, type Page } from '@playwright/test';

async function assertDialogKeyboardContainment(page: Page, dialogSelector: string): Promise<void> {
  const dlg = page.locator(dialogSelector).first();
  await expect(dlg).toBeVisible();

  const info = await dlg.evaluate((el) => {
    const isDialog = el.tagName === 'DIALOG';
    const isModal = el.matches(':modal');
    const hasName = Boolean(
      el.getAttribute('aria-label') ||
      (el.getAttribute('aria-labelledby') &&
        document.getElementById(el.getAttribute('aria-labelledby')!))
    );
    const focusables = Array.from(
      el.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => {
      if (node.hasAttribute('hidden') || node.closest('[hidden], [inert]')) return false;
      const st = window.getComputedStyle(node);
      return st.display !== 'none' && st.visibility !== 'hidden';
    });
    return { isDialog, isModal, hasName, count: focusables.length };
  });

  expect(info.isDialog).toBe(true);
  expect(info.isModal).toBe(true);
  expect(info.hasName).toBe(true);
  expect(info.count).toBeGreaterThan(0);

  // Focus last focusable element, press Tab -> must wrap to first focusable inside dialog
  await dlg.evaluate((el) => {
    const focusables = Array.from(
      el.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => !node.hasAttribute('hidden') && !node.closest('[hidden], [inert]'));
    focusables[focusables.length - 1]?.focus();
  });
  await page.keyboard.press('Tab');

  const afterForwardTab = await dlg.evaluate((el) => {
    const focusables = Array.from(
      el.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => !node.hasAttribute('hidden') && !node.closest('[hidden], [inert]'));
    return {
      inside: el.contains(document.activeElement),
      atFirst: document.activeElement === focusables[0]
    };
  });
  expect(afterForwardTab.inside).toBe(true);
  expect(afterForwardTab.atFirst).toBe(true);

  // Press Shift+Tab from first focusable -> must wrap to last focusable inside dialog
  await page.keyboard.press('Shift+Tab');
  const afterReverseTab = await dlg.evaluate((el) => {
    const focusables = Array.from(
      el.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => !node.hasAttribute('hidden') && !node.closest('[hidden], [inert]'));
    return {
      inside: el.contains(document.activeElement),
      atLast: document.activeElement === focusables[focusables.length - 1]
    };
  });
  expect(afterReverseTab.inside).toBe(true);
  expect(afterReverseTab.atLast).toBe(true);
}

test.describe('Unified Native Dialog Keyboard Accessibility (WCAG 2.2 Level A)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('All workbench modals render as native <dialog>, trap Tab/Shift+Tab, dismiss via Escape, and restore focus', async ({
    page
  }) => {
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    const triggerBtn = page.locator('#cl-app-menu-btn');

    const modalCases: Array<{
      name: string;
      open: () => Promise<void>;
      selector: string;
      expectedRole?: string;
    }> = [
      {
        name: 'Command Palette',
        open: () =>
          page.evaluate(() => (window as any).__codelabTest.ide.openCommandPalette('commands')),
        selector: '#cl-modal-slot dialog.codelab-dialog.codelab-dialog--palette'
      },
      {
        name: 'Diff Viewer',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.showDiffModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog.codelab-dialog--diff'
      },
      {
        name: 'Reset Workspace Confirm',
        open: () =>
          page.evaluate(() => {
            const ide = (window as any).__codelabTest.ide;
            ide.setFile('temp-reset-check.js', 'export const a = 1;\n');
            ide.resetLab({ ui: true });
          }),
        selector: '#cl-modal-slot dialog#reset-confirm-modal.codelab-dialog',
        expectedRole: 'alertdialog'
      },
      {
        name: 'Packages',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.showPackagesModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog'
      },
      {
        name: 'Reference Solution',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.showSolutionModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog'
      },
      {
        name: 'Workspace Confirm',
        open: () =>
          page.evaluate(() => {
            void (window as any).__codelabTest.ide._showWorkspaceConfirmModal({
              title: 'Confirm Workspace',
              message: 'Choose workspace action.'
            });
          }),
        selector: '#cl-modal-slot dialog#workspace-confirm-modal.codelab-dialog'
      },
      {
        name: 'Open Recent Workspace',
        open: () =>
          page.evaluate(() => (window as any).__codelabTest.ide.showOpenRecentWorkspaceModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog[data-cl-modal="recent-workspaces"]'
      },
      {
        name: 'Go to Line/Column',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.promptGoToLine()),
        selector: '#cl-modal-slot dialog.codelab-dialog'
      },
      {
        name: 'Keyboard Shortcuts',
        open: () =>
          page.evaluate(() => (window as any).__codelabTest.ide.showKeyboardShortcutsReference()),
        selector: '#cl-modal-slot dialog.codelab-dialog'
      },
      {
        name: 'Clone Repository',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.showCloneRepoModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog[data-cl-modal="clone-repo"]'
      },
      {
        name: 'Delete Confirm',
        open: () =>
          page.evaluate(() => {
            const ide = (window as any).__codelabTest.ide;
            ide.setFile('deleteme.js', 'const x = 1;\n');
            void ide._confirmDeletePath('file', 'deleteme.js');
          }),
        selector: '#cl-modal-slot dialog#delete-confirm-modal.codelab-dialog'
      },
      {
        name: 'Share Snapshot',
        open: () =>
          page.evaluate(() => {
            const ide = (window as any).__codelabTest.ide;
            ide._openShareSnapshotDialog({
              mode: 'clipboard-fallback',
              url: 'https://code-lab.vedgupta.in/#snapshot=test-token'
            });
          }),
        selector: '#cl-modal-slot dialog#share-snapshot-modal.codelab-dialog'
      },
      {
        name: 'Delete Workspace Confirm',
        open: () =>
          page.evaluate(() => {
            const ide = (window as any).__codelabTest.ide;
            void ide._confirmDeleteWorkspace('ws-test-a11y', 'Test Workspace');
          }),
        selector: '#cl-modal-slot dialog#delete-workspace-confirm-modal.codelab-dialog'
      },
      {
        name: 'About CodeLab',
        open: () => page.evaluate(() => (window as any).__codelabTest.ide.showAboutModal()),
        selector: '#cl-modal-slot dialog.codelab-dialog'
      }
    ];

    for (const mc of modalCases) {
      await triggerBtn.focus();
      await expect(triggerBtn).toBeFocused();
      await mc.open();
      await assertDialogKeyboardContainment(page, mc.selector);

      if (mc.expectedRole) {
        await expect(page.locator(mc.selector)).toHaveAttribute('role', mc.expectedRole);
      }

      await page.keyboard.press('Escape');
      await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toHaveCount(0);
      await expect(triggerBtn).toBeFocused();
    }
  });

  test('Dismissing #delete-confirm-modal from explorer context menu restores focus to the originating explorer treeitem', async ({
    page
  }) => {
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.setFile('ctx-focus-check.js', 'export const ok = true;\n');
    });

    const fileItem = page.locator('.codelab-file-item[data-cl-file="ctx-focus-check.js"]');
    await expect(fileItem).toBeVisible();
    await fileItem.click({ button: 'right' });

    const deleteMenuItem = page.locator(
      '#cl-context-menu-slot [role="menuitem"][data-ctx-action="delete-file"]'
    );
    await expect(deleteMenuItem).toBeVisible();
    await deleteMenuItem.click();

    const deleteDialog = page.locator('#cl-modal-slot dialog#delete-confirm-modal.codelab-dialog');
    await expect(deleteDialog).toBeVisible();
    await assertDialogKeyboardContainment(
      page,
      '#cl-modal-slot dialog#delete-confirm-modal.codelab-dialog'
    );

    await page.keyboard.press('Escape');
    await expect(deleteDialog).toHaveCount(0);
    await expect(fileItem).toBeFocused();
  });

  test('SettingsDialogController traps Tab/Shift+Tab, dismisses via Escape, restores focus, and supports non-showModal fallback', async ({
    page
  }) => {
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    await page.evaluate(async () => {
      const mod = (window as any).CodeLab.modular;
      await mod.ensureUiDialogs();
      const host = document.createElement('div');
      host.id = 'test-settings-host';
      const trigger = document.createElement('button');
      trigger.id = 'test-settings-trigger';
      trigger.textContent = 'Open Settings Modal';
      host.appendChild(trigger);
      document.body.appendChild(host);

      const cfg = new mod.ConfigurationService();
      const ctrl = new mod.SettingsDialogController(host, { configuration: cfg });
      trigger.addEventListener('click', () => ctrl.open());
      (window as any).__testSettings = { host, trigger, ctrl, cfg };
    });

    const trigger = page.locator('#test-settings-trigger');
    await trigger.focus();
    await trigger.click();

    await assertDialogKeyboardContainment(page, '#test-settings-host dialog.cl-settings-dialog');
    await page.keyboard.press('Escape');
    await expect(page.locator('#test-settings-host dialog.cl-settings-dialog')).toBeHidden();
    await expect(trigger).toBeFocused();

    // Non-showModal fallback path
    await page.evaluate(() => {
      const dlg = document.querySelector('#test-settings-host dialog.cl-settings-dialog') as any;
      dlg.showModal = undefined;
    });
    await trigger.focus();
    await trigger.click();
    const fallbackState = await page.evaluate(() => {
      const dlg = document.querySelector('#test-settings-host dialog.cl-settings-dialog')!;
      return {
        role: dlg.getAttribute('role'),
        ariaModal: dlg.getAttribute('aria-modal'),
        open: dlg.hasAttribute('open')
      };
    });
    expect(fallbackState.role).toBe('dialog');
    expect(fallbackState.ariaModal).toBe('true');
    expect(fallbackState.open).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.locator('#test-settings-host dialog.cl-settings-dialog')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('Cloud IDE #landing-overlay uses native <dialog>, traps focus, dismisses on initial Escape, and restores focus when reopened', async ({
    page
  }) => {
    await page.goto('/cloud-ide');
    const overlay = page.locator('#landing-overlay');
    await expect(overlay).toBeVisible();

    await expect(overlay).toHaveAttribute('aria-labelledby', 'landing-title');
    await expect(page.locator('#landing-title')).toBeVisible();
    const landingTitleTag = await page.locator('#landing-title').evaluate((el) => el.tagName);
    expect(landingTitleTag).toBe('H2');
    await assertDialogKeyboardContainment(page, 'dialog#landing-overlay');

    // Pressing Escape on initial load (before ideInstance exists) opens a blank workspace, hides overlay,
    // moves focus into the mounted workspace or #main-content (never BODY), and keeps one active <h1>.
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    const postDismissState = await page.evaluate(() => {
      const ae = document.activeElement;
      const workbench = document.querySelector('.codelab-workbench');
      const mainContent = document.getElementById('main-content');
      const h1OutsideOverlay = Array.from(document.querySelectorAll('h1')).filter(
        (el) => !el.closest('#landing-overlay')
      );
      return {
        activeTag: ae ? ae.tagName : null,
        inWorkspaceOrMain: Boolean(
          ae &&
          ((workbench && workbench.contains(ae)) ||
            ae === mainContent ||
            (mainContent && mainContent.contains(ae)))
        ),
        h1Count: h1OutsideOverlay.length,
        h1Id: h1OutsideOverlay[0]?.id ?? null
      };
    });
    expect(postDismissState.activeTag).not.toBe('BODY');
    expect(postDismissState.inWorkspaceOrMain).toBe(true);
    expect(postDismissState.h1Count).toBe(1);
    expect(postDismissState.h1Id).toBe('cloud-topbar-workspace');

    // Reopening #landing-overlay after ideInstance exists and pressing Escape restores focus to trigger
    const menuBtn = page.locator('#cl-app-menu-btn');
    await menuBtn.focus();
    await expect(menuBtn).toBeFocused();

    await page.evaluate(() => (window as any).__openLandingOverlay());
    await expect(overlay).toBeVisible();
    await assertDialogKeyboardContainment(page, 'dialog#landing-overlay');

    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
    await expect(menuBtn).toBeFocused();

    // Clicking #open-launcher-btn in host topbar reopens native <dialog id="landing-overlay"> as a top-layer modal
    await expect(page.locator('#cloud-ide-launcher-btn')).toHaveCount(0);
    const launcherBtn = page.locator('#open-launcher-btn');
    await expect(launcherBtn).toBeVisible();
    await launcherBtn.click();
    await expect(overlay).toBeVisible();
    const isTopLayerModal = await overlay.evaluate(
      (el) => el.hasAttribute('open') && el.matches(':modal')
    );
    expect(isTopLayerModal).toBe(true);
    await assertDialogKeyboardContainment(page, 'dialog#landing-overlay');

    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
    await expect(launcherBtn).toBeFocused();
  });

  test('Clicking #landing-close-btn on initial Cloud IDE load focuses the workspace or #main-content instead of BODY', async ({
    page
  }) => {
    await page.goto('/cloud-ide');
    const overlay = page.locator('#landing-overlay');
    await expect(overlay).toBeVisible();

    await page.locator('#landing-close-btn').click();
    await expect(overlay).toBeHidden();
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    const postClose = await page.evaluate(() => {
      const ae = document.activeElement;
      const workbench = document.querySelector('.codelab-workbench');
      const mainContent = document.getElementById('main-content');
      return {
        activeTag: ae ? ae.tagName : null,
        inWorkspaceOrMain: Boolean(
          ae &&
          ((workbench && workbench.contains(ae)) ||
            ae === mainContent ||
            (mainContent && mainContent.contains(ae)))
        )
      };
    });
    expect(postClose.activeTag).not.toBe('BODY');
    expect(postClose.inWorkspaceOrMain).toBe(true);
  });
});
