import { test, expect, type Page } from '@playwright/test';

interface TestWindow extends Window {
  __codelabTest: {
    ide: {
      files: Record<string, string>;
      activeFile: string;
      drawerCollapsed: boolean;
      panelVisible: boolean;
      sidebarVisible: boolean;
      toggleCommandPalette: (force?: boolean, mode?: string) => void;
      showKeyboardShortcutsReference: () => void;
      openWorkspaceKeybindingsJson: () => void;
      setFile: (path: string, content: string, opts?: Record<string, unknown>) => void;
      keybindings: {
        getEffectiveRules: () => Array<{
          key: string;
          command: string;
          when?: string;
          source?: string;
        }>;
      };
      commands: {
        getCommands: () => Array<{ id: string; title: string }>;
      };
    };
  };
}

async function openShortcutsViaPalette(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as TestWindow).__codelabTest.ide.toggleCommandPalette(true, 'commands');
  });
  const paletteInput = page.locator('#cl-palette-input');
  await expect(paletteInput).toBeVisible();
  await paletteInput.fill('> Preferences: Open Keyboard Shortcuts');
  const firstMatch = page.getByRole('option', {
    name: 'Preferences: Open Keyboard Shortcuts',
    exact: true
  });
  await expect(firstMatch).toBeVisible();
  await firstMatch.click();
  await expect(page.locator('[data-cl-kb-dialog="true"]')).toBeVisible();
}

test.describe('Interactive Keyboard Shortcuts Editor', () => {
  test('lists live effective rules and unbound commands, filters live, records with conflict warnings, persists to .codelab/keybindings.json, unbinds, resets, and opens JSON', async ({
    page
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('net::ERR_FAILED')) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });

    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    // 1. Open via Command Palette and verify live rules + unbound commands
    await openShortcutsViaPalette(page);
    const { totalCommands, expectedRows } = await page.evaluate(() => {
      const ide = (window as unknown as TestWindow).__codelabTest.ide;
      const commands = ide.commands.getCommands();
      const effectiveRules = ide.keybindings.getEffectiveRules();
      const boundCommands = new Set(effectiveRules.map((rule) => rule.command));
      const unboundCommands = commands.filter((cmd) => !boundCommands.has(cmd.id)).length;
      return {
        totalCommands: commands.length,
        expectedRows: effectiveRules.length + unboundCommands
      };
    });
    expect(totalCommands).toBeGreaterThan(15);
    expect(expectedRows).toBeGreaterThan(totalCommands);

    // Multi-binding commands (e.g. showCommands, navigateBack, navigateForward) add extra rows beyond totalCommands
    const rows = page.locator('tr[data-cl-kb-row-id]');
    await expect(rows).toHaveCount(expectedRows);

    // Source filter chips display plain-language labels while preserving @source:* filter values
    await expect(page.locator('.cl-kb-chip[data-cl-kb-filter=""]')).toHaveText('All');
    await expect(page.locator('.cl-kb-chip[data-cl-kb-filter="@source:user"]')).toHaveText('User');
    await expect(page.locator('.cl-kb-chip[data-cl-kb-filter="@source:default"]')).toHaveText(
      'Default'
    );
    await expect(page.locator('.cl-kb-chip[data-cl-kb-filter="@source:plugin"]')).toHaveText(
      'Plugin'
    );

    // Core command like codeLab.runCode should appear in the table
    const runCodeRow = page.locator('tr[data-cl-kb-command="codeLab.runCode"]');
    await expect(runCodeRow).toBeVisible();
    await expect(runCodeRow).toContainText('CodeLab: Run Code');

    // 2. Live search by command ID, chord, and @source: prefixes
    const searchInput = page.locator('[data-cl-kb-role="search"]');
    await searchInput.fill('togglePanel');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('workbench.action.togglePanel');

    await searchInput.fill('@source:default');
    const defaultCount = await rows.count();
    expect(defaultCount).toBeGreaterThanOrEqual(10);

    await searchInput.fill('@source:user');
    await expect(page.locator('.cl-kb-empty-row')).toBeVisible();

    // 3. Record a new chord for workbench.action.togglePanel with live conflict warning
    await searchInput.fill('workbench.action.togglePanel');
    await expect(rows).toHaveCount(1);
    await rows.first().locator('[data-cl-kb-action="edit"]').click();

    const recorder = page.locator('[data-cl-kb-recorder="active"]');
    await expect(recorder).toBeVisible();

    // Lone modifier press is ignored (Save remains disabled)
    await page.keyboard.press('Control');
    await expect(recorder.locator('[data-cl-kb-action="recorder-confirm"]')).toBeDisabled();

    // Press an already-bound chord (Ctrl+B is bound to workbench.action.toggleSidebarVisibility)
    // Global sidebar toggle must be suppressed while recording!
    const sidebarBefore = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.sidebarVisible
    );
    await page.keyboard.press('Control+b');
    const sidebarAfterRecordPress = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.sidebarVisible
    );
    expect(sidebarAfterRecordPress).toBe(sidebarBefore);

    // Live conflict count & conflicting command name shown before confirmation
    const conflictBanner = recorder.locator('[data-cl-kb-role="conflicts"]');
    await expect(conflictBanner).toBeVisible();
    await expect(conflictBanner).toContainText('1 existing command');
    await expect(conflictBanner).toContainText('workbench.action.toggleSidebarVisibility');

    // Verify <dialog> is wide enough and conflict alert + command IDs are not clipped
    const kbDialogBox = await page
      .locator('dialog.codelab-dialog.codelab-dialog--keybindings')
      .boundingBox();
    const kbModalBox = await page.locator('.cl-kb-modal').boundingBox();
    const conflictBox = await conflictBanner.boundingBox();
    expect(kbDialogBox).not.toBeNull();
    expect(kbModalBox).not.toBeNull();
    expect(conflictBox).not.toBeNull();
    if (kbDialogBox && kbModalBox && conflictBox) {
      expect(kbDialogBox.width).toBeGreaterThan(600);
      expect(kbModalBox.x + kbModalBox.width).toBeLessThanOrEqual(
        kbDialogBox.x + kbDialogBox.width + 1
      );
      expect(conflictBox.x).toBeGreaterThanOrEqual(kbDialogBox.x - 1);
      expect(conflictBox.x + conflictBox.width).toBeLessThanOrEqual(
        kbDialogBox.x + kbDialogBox.width + 1
      );
      expect(conflictBox.y + conflictBox.height).toBeLessThanOrEqual(
        kbDialogBox.y + kbDialogBox.height + 1
      );
    }

    // Press a non-conflicting chord (Alt+Shift+P) and confirm with Enter
    await page.keyboard.press('Alt+Shift+p');
    await expect(conflictBanner).toHaveCount(0);
    await expect(recorder.locator('[data-cl-kb-action="recorder-confirm"]')).toBeEnabled();
    await page.keyboard.press('Enter');
    await expect(recorder).toHaveCount(0);

    // Verify .codelab/keybindings.json was persisted with -command and new user rule
    const kbFileAfterRebind = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbFileAfterRebind).toContain('"-workbench.action.togglePanel"');
    expect(kbFileAfterRebind).toContain('"Alt+Shift+p"');
    expect(kbFileAfterRebind).toContain('"workbench.action.togglePanel"');

    // Verify @source:user now shows the rebound command
    await searchInput.fill('@source:user');
    await expect(
      page.locator('tr[data-cl-kb-command="workbench.action.togglePanel"]')
    ).toBeVisible();

    // Close modal with Escape and verify the new shortcut works immediately without page reload
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-cl-kb-dialog="true"]')).toHaveCount(0);

    const panelBefore = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.panelVisible
    );
    await page.keyboard.press('Alt+Shift+p');
    const panelAfter = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.panelVisible
    );
    expect(panelAfter).toBe(!panelBefore);

    // 4. Reopen, reset the customized shortcut, and verify default returns
    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.showKeyboardShortcutsReference();
    });
    await expect(page.locator('[data-cl-kb-dialog="true"]')).toBeVisible();
    await page.locator('[data-cl-kb-role="search"]').fill('workbench.action.togglePanel');
    await page
      .locator('tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="reset"]')
      .click();

    const kbFileAfterReset = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbFileAfterReset.trim()).toBe('[]');
    await expect(
      page.locator('tr[data-cl-kb-command="workbench.action.togglePanel"] .cl-kb-source')
    ).toHaveText('default');

    // 5. Unbind a default shortcut and verify -command entry is written
    await page
      .locator('tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="unbind"]')
      .click();
    const kbFileAfterUnbind = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbFileAfterUnbind).toContain('"-workbench.action.togglePanel"');

    // 6. Clicking Open Keyboard Shortcuts (JSON) opens .codelab/keybindings.json in the editor
    await page.locator('[data-cl-kb-action="open-json"]').click();
    await expect(page.locator('[data-cl-kb-dialog="true"]')).toHaveCount(0);
    const activeFile = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.activeFile
    );
    expect(activeFile).toBe('.codelab/keybindings.json');

    // 7. Syntax error in .codelab/keybindings.json shows clear warning and does not overwrite
    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.setFile(
        '.codelab/keybindings.json',
        '[ { "key": "Mod+k" "command": "codeLab.runCode" } ]'
      );
      (window as unknown as TestWindow).__codelabTest.ide.showKeyboardShortcutsReference();
    });
    await expect(page.locator('[data-cl-kb-role="syntax-warning"]')).toBeVisible();
    await expect(page.locator('[data-cl-kb-action="edit"]').first()).toBeDisabled();

    expect(consoleErrors).toEqual([]);
  });

  test('cancels recording on Escape without closing modal, traps Tab focus, and opens keybindings.json from Command Palette', async ({
    page
  }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    // Focus a known element before opening modal so we can verify focus restoration
    const settingsBtn = page
      .locator('#cl-activitybar [data-cl-activity="settings"], button[aria-label="Settings"]')
      .first();
    if (await settingsBtn.count()) {
      await settingsBtn.focus();
    }

    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.showKeyboardShortcutsReference();
    });
    const dialog = page.locator('[data-cl-kb-dialog="true"]');
    await expect(dialog).toBeVisible();

    // Open recorder then press Escape -> recorder closes, modal stays open
    await dialog.locator('[data-cl-kb-action="edit"]').first().click();
    await expect(page.locator('[data-cl-kb-recorder="active"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-cl-kb-recorder="active"]')).toHaveCount(0);
    await expect(dialog).toBeVisible();

    // Focus stays trapped inside the dialog on Shift+Tab from first element
    const firstFocusable = dialog.locator('[data-cl-kb-action="open-json"]');
    await firstFocusable.focus();
    await page.keyboard.press('Shift+Tab');
    const focusInsideDialog = await page.evaluate(() => {
      const dlg = document.querySelector('[data-cl-kb-dialog="true"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(focusInsideDialog).toBe(true);

    // Close modal with Escape
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Open .codelab/keybindings.json via Command Palette
    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.toggleCommandPalette(true, 'commands');
    });
    await page.locator('#cl-palette-input').fill('> Preferences: Open Keyboard Shortcuts (JSON)');
    const jsonOption = page.getByRole('option', {
      name: 'Preferences: Open Keyboard Shortcuts (JSON)',
      exact: true
    });
    await expect(jsonOption).toBeVisible();
    await jsonOption.click();
    const activeFile = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.activeFile
    );
    expect(activeFile).toBe('.codelab/keybindings.json');
  });

  test('recorder Cancel/Save buttons activate cleanly with Enter and Space via keyboard', async ({
    page
  }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.showKeyboardShortcutsReference();
    });
    const dialog = page.locator('[data-cl-kb-dialog="true"]');
    await expect(dialog).toBeVisible();

    await dialog.locator('[data-cl-kb-role="search"]').fill('workbench.action.togglePanel');
    const row = page.locator('tr[data-cl-kb-command="workbench.action.togglePanel"]');
    await expect(row).toHaveCount(1);

    // 1. Record a chord, Tab to Cancel (Esc), press Enter -> cancels without saving
    await row.locator('[data-cl-kb-action="edit"]').click();
    const recorder = page.locator('[data-cl-kb-recorder="active"]');
    await expect(recorder).toBeVisible();
    await page.keyboard.press('Alt+Shift+k');
    await expect(recorder.locator('[data-cl-kb-action="recorder-confirm"]')).toBeEnabled();

    await page.keyboard.press('Tab');
    await expect(recorder.locator('[data-cl-kb-action="recorder-cancel"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(recorder).toHaveCount(0);

    const kbAfterCancelEnter = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbAfterCancelEnter).toBeUndefined();

    // 2. Record a chord, Tab to Cancel (Esc), press Space -> cancels without saving
    await row.locator('[data-cl-kb-action="edit"]').click();
    await expect(recorder).toBeVisible();
    await page.keyboard.press('Alt+Shift+k');
    await page.keyboard.press('Tab');
    await expect(recorder.locator('[data-cl-kb-action="recorder-cancel"]')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(recorder).toHaveCount(0);

    const kbAfterCancelSpace = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbAfterCancelSpace).toBeUndefined();

    // 3. Record a chord, Tab twice to Save Keybinding (Enter), press Space -> saves recorded chord (not Space)
    await row.locator('[data-cl-kb-action="edit"]').click();
    await expect(recorder).toBeVisible();
    await page.keyboard.press('Alt+Shift+k');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(recorder.locator('[data-cl-kb-action="recorder-confirm"]')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(recorder).toHaveCount(0);

    const kbAfterSaveSpace = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['.codelab/keybindings.json']
    );
    expect(kbAfterSaveSpace).toContain('"Alt+Shift+k"');
    expect(kbAfterSaveSpace).not.toContain('"Space"');
  });

  test('unbinding and rebinding core shortcuts routes through KeybindingService and updates OS-accurate badges', async ({
    page
  }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    // Verify tooltips on Linux/non-Mac use Ctrl/Alt/Shift (no macOS glyphs)
    const explorerTitle = await page
      .locator('#cl-activitybar [data-cl-activity="explorer"]')
      .getAttribute('title');
    expect(explorerTitle).toBe('Explorer (Ctrl+Shift+E)');

    const settingsTitle = await page
      .locator('#cl-activitybar [data-cl-activity="settings"]')
      .getAttribute('title');
    expect(settingsTitle).toBe('Settings (Ctrl+,)');

    // Unbind Mod+P (Quick Open), Mod+Shift+P & F1 (Show Commands), and rebind Quick Open to Alt+Shift+Q
    await page.evaluate(() => {
      const ide = (window as unknown as TestWindow).__codelabTest.ide;
      ide.setFile(
        '.codelab/keybindings.json',
        JSON.stringify(
          [
            { key: 'Mod+p', command: '-workbench.action.quickOpen' },
            { key: 'Alt+Shift+q', command: 'workbench.action.quickOpen' },
            { key: 'Mod+Shift+p', command: '-workbench.action.showCommands' },
            { key: 'F1', command: '-workbench.action.showCommands' },
            { key: 'Mod+,', command: '-workbench.action.openSettings' }
          ],
          null,
          2
        )
      );
    });

    // Pressing unbound Ctrl+P, Ctrl+Shift+P, F1 must NOT open Command Palette
    await page.keyboard.press('Control+p');
    await expect(page.locator('#cl-palette-input')).toHaveCount(0);

    await page.keyboard.press('Control+Shift+p');
    await expect(page.locator('#cl-palette-input')).toHaveCount(0);

    await page.keyboard.press('F1');
    await expect(page.locator('#cl-palette-input')).toHaveCount(0);

    // Pressing rebound Alt+Shift+Q opens Quick Open immediately
    await page.keyboard.press('Alt+Shift+q');
    await expect(page.locator('#cl-palette-input')).toBeVisible();
    await page.keyboard.press('Escape');

    // Open Command Palette programmatically to verify OS-accurate badges and omitted unbound badge
    await page.evaluate(() => {
      (window as unknown as TestWindow).__codelabTest.ide.toggleCommandPalette(true, 'commands');
    });
    const paletteInput = page.locator('#cl-palette-input');
    await expect(paletteInput).toBeVisible();

    // Unbound Open Settings should omit its shortcut badge
    await paletteInput.fill('> Preferences: Open Settings (UI)');
    const settingsOption = page
      .locator('.codelab-palette__item', { hasText: 'Preferences: Open Settings (UI)' })
      .first();
    await expect(settingsOption).toBeVisible();
    await expect(settingsOption.locator('.codelab-palette__kbd')).toHaveCount(0);

    // Bound Toggle Panel should display Linux Ctrl+J badge
    await paletteInput.fill('> View: Toggle Panel Visibility');
    const panelOption = page
      .locator('.codelab-palette__item', { hasText: 'View: Toggle Panel Visibility' })
      .first();
    await expect(panelOption).toBeVisible();
    await expect(panelOption).toContainText('Ctrl+J');
  });
});
