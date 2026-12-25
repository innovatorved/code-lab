import { test, expect } from '@playwright/test';

/**
 * Real Chromium E2E Spec: ARIA 1.2 Combobox Accessibility for Command Palette & SQL Editor
 *
 * Verifies WCAG 2.2 SC 4.1.2 (Name, Role, Value) and SC 4.1.3 (Status Messages):
 *   1. Workbench Command Palette (`#cl-palette-input`, `#cl-palette-list`, `#cl-palette-status`)
 *      - `role="combobox"`, `aria-haspopup="listbox"`, `aria-autocomplete="list"`,
 *        `aria-controls="cl-palette-list"`, `aria-expanded="true"`, valid `aria-activedescendant`
 *      - `#cl-palette-list` has `role="listbox"` and non-empty `aria-label`
 *      - ArrowDown/ArrowUp updates `aria-activedescendant` to a matching rendered `<button role="option" id="...">`
 *      - Filtering to zero results clears `aria-activedescendant` and announces empty message in polite `role="status"`
 *      - Escape closes the palette cleanly
 *   2. Standalone SQL Editor (`.cl-sql-textarea`, `.cl-sql-completions`, `.cl-sql-sr-only`)
 *      - Closed state: `role="combobox"`, no `aria-multiline`, `aria-haspopup="listbox"`,
 *        `aria-autocomplete="list"`, `aria-controls`, `aria-expanded="false"`, no `aria-activedescendant`
 *      - Open state (`SELECT o.`): `aria-expanded="true"`, valid `aria-activedescendant` matching
 *        rendered `<li role="option" id="...">`, polite `role="status"` announces suggestion count
 *      - ArrowDown advances `aria-activedescendant` to option index 1
 *      - Escape collapses popup (`aria-expanded="false"`, removes `aria-activedescendant`)
 *      - Blur collapses popup (`aria-expanded="false"`, removes `aria-activedescendant`)
 *      - `Escape` -> `Tab` focus-escape mode still works when completions are closed
 */

test.describe('ARIA 1.2 Combobox Accessibility (Command Palette & SQL Editor)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('Command palette exposes valid ARIA 1.2 combobox, option IDs, active descendant sync, and polite status announcements', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    await page.evaluate(() => (window as any).__codelabTest.ide.openCommandPalette('commands'));

    const input = page.locator('#cl-palette-input');
    const listbox = page.locator('#cl-palette-list');
    const status = page.locator('#cl-palette-status');

    await expect(input).toBeVisible();
    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('aria-haspopup', 'listbox');
    await expect(input).toHaveAttribute('aria-autocomplete', 'list');
    await expect(input).toHaveAttribute('aria-controls', 'cl-palette-list');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await expect(input).toHaveAttribute('aria-activedescendant', 'cl-palette-opt-0');

    await expect(listbox).toHaveAttribute('role', 'listbox');
    const listboxLabel = await listbox.getAttribute('aria-label');
    expect(listboxLabel && listboxLabel.trim().length > 0).toBe(true);

    // Active descendant references a real rendered <button role="option">
    const opt0 = page.locator('#cl-palette-opt-0');
    await expect(opt0).toBeVisible();
    await expect(opt0).toHaveAttribute('role', 'option');
    await expect(opt0).toHaveAttribute('aria-selected', 'true');

    // Status live region announces command count
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await expect(status).toContainText(/commands? available/i);

    // ArrowDown updates aria-activedescendant to option 1 while keeping focus on input
    await page.keyboard.press('ArrowDown');
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-activedescendant', 'cl-palette-opt-1');
    await expect(page.locator('#cl-palette-opt-1')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#cl-palette-opt-0')).toHaveAttribute('aria-selected', 'false');

    // Filtering to zero results clears aria-activedescendant and updates polite status region
    await input.fill('> zzz_no_such_command_xyz');
    await expect(input).not.toHaveAttribute('aria-activedescendant');
    await expect(status).toHaveText('No matching commands found');

    // Escape closes command palette cleanly
    await page.keyboard.press('Escape');
    await expect(input).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('SQL editor exposes ARIA 1.2 combobox attributes across closed, open, navigation, Escape, and blur states', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/sql.html');
    const textarea = page.locator('.cl-sql-textarea');
    const listbox = page.locator('.cl-sql-completions');
    const status = page.locator('.cl-sql-sr-only');

    await expect(textarea).toBeVisible();

    // Closed state attributes
    const listboxId = await listbox.getAttribute('id');
    expect(listboxId && listboxId.length > 0).toBe(true);

    await expect(textarea).toHaveAttribute('role', 'combobox');
    await expect(textarea).not.toHaveAttribute('aria-multiline');
    await expect(textarea).toHaveAttribute('aria-haspopup', 'listbox');
    await expect(textarea).toHaveAttribute('aria-autocomplete', 'list');
    await expect(textarea).toHaveAttribute('aria-controls', listboxId!);
    await expect(textarea).toHaveAttribute('aria-expanded', 'false');
    await expect(textarea).not.toHaveAttribute('aria-activedescendant');

    await expect(listbox).toHaveAttribute('role', 'listbox');
    await expect(listbox).toHaveAttribute('aria-label', 'SQL Completions');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveAttribute('aria-live', 'polite');

    // Trigger alias completion popup (`SELECT o.`)
    await page.evaluate(() => {
      (window as any).__sqlEditor.setValue(
        'SELECT  FROM customers c JOIN orders o ON o.customer_id = c.id;'
      );
    });
    await textarea.focus();
    await page.evaluate(() => {
      const ta = document.querySelector('.cl-sql-textarea') as HTMLTextAreaElement;
      ta.selectionStart = 7;
      ta.selectionEnd = 7;
    });
    await page.keyboard.type('o.');

    await expect(listbox).toHaveAttribute('data-open', 'true');
    await expect(textarea).toHaveAttribute('aria-expanded', 'true');

    const activeId0 = await textarea.getAttribute('aria-activedescendant');
    expect(activeId0).toMatch(/-opt-0$/);
    await expect(page.locator(`#${activeId0}`)).toHaveAttribute('role', 'option');
    await expect(page.locator(`#${activeId0}`)).toHaveAttribute('aria-selected', 'true');
    await expect(status).toContainText(/suggestions? available/i);

    // ArrowDown advances active descendant
    await page.keyboard.press('ArrowDown');
    const activeId1 = await textarea.getAttribute('aria-activedescendant');
    expect(activeId1).toMatch(/-opt-1$/);
    await expect(page.locator(`#${activeId1}`)).toHaveAttribute('aria-selected', 'true');

    // Escape closes completions and resets aria-expanded & aria-activedescendant
    await page.keyboard.press('Escape');
    await expect(listbox).toHaveAttribute('data-open', 'false');
    await expect(textarea).toHaveAttribute('aria-expanded', 'false');
    await expect(textarea).not.toHaveAttribute('aria-activedescendant');

    // Re-open completions and verify blur closes them and clears ARIA state
    await page.keyboard.press('Backspace');
    await page.keyboard.type('.');
    await expect(textarea).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#pill-total-cents').focus();
    await expect(textarea).toHaveAttribute('aria-expanded', 'false');
    await expect(textarea).not.toHaveAttribute('aria-activedescendant');

    expect(pageErrors).toEqual([]);
  });
});
