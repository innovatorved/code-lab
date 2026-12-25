import { test, expect, type Page } from '@playwright/test';

async function getOutlineMetrics(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        outlineColor: cs.outlineColor,
        outlineOffset: cs.outlineOffset,
        focusRingToken: cs.getPropertyValue('--cl-focus-ring').trim(),
        matchesFocusVisible: el.matches(':focus-visible')
      };
    });
}

test.describe('Shared --cl-focus-ring & :focus-visible accessibility (WCAG 2.2 AA)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('keyboard focus displays 2px solid --cl-focus-ring outline across workbench controls and themes', async ({
    page
  }) => {
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // Verify theme token values in dark, light, and high-contrast modes via ide.setTheme()
    const themeExpectations: Array<{ theme: string; expectedRgb: string }> = [
      { theme: 'dark', expectedRgb: 'rgb(244, 244, 245)' },
      { theme: 'light', expectedRgb: 'rgb(23, 23, 23)' },
      { theme: 'high-contrast', expectedRgb: 'rgb(251, 191, 36)' }
    ];

    for (const { theme, expectedRgb } of themeExpectations) {
      await page.evaluate((t) => {
        (window as any).__codelabTest.ide.setTheme(t);
      }, theme);

      // Tab from the app menu button to the next interactive control
      await page.evaluate(() => {
        const btn = document.querySelector('#cl-app-menu-btn') as HTMLElement | null;
        btn?.focus();
      });
      await page.keyboard.press('Tab');
      const activeOutline = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
          tag: el.tagName,
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          outlineColor: cs.outlineColor,
          matchesFocusVisible: el.matches(':focus-visible')
        };
      });
      expect(activeOutline).not.toBeNull();
      expect(activeOutline!.matchesFocusVisible).toBe(true);
      expect(activeOutline!.outlineStyle).toBe('solid');
      expect(activeOutline!.outlineWidth).toBe('2px');
      expect(activeOutline!.outlineColor).toBe(expectedRgb);
    }

    // Reset to dark theme and verify inset (-2px) focus rings on clipped/flush containers
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.setTheme('dark');
    });

    // Fallback editor
    await page.evaluate(() => {
      const editor = document.querySelector('.codelab-fallback-editor') as HTMLElement | null;
      if (editor) {
        editor.style.display = 'block';
        editor.focus();
      }
    });
    const fallbackMetrics = await getOutlineMetrics(page, '.codelab-fallback-editor');
    expect(fallbackMetrics.matchesFocusVisible).toBe(true);
    expect(fallbackMetrics.outlineStyle).toBe('solid');
    expect(fallbackMetrics.outlineWidth).toBe('2px');
    expect(fallbackMetrics.outlineOffset).toBe('-2px');
    expect(fallbackMetrics.outlineColor).toBe('rgb(244, 244, 245)');

    // Command palette input
    await page.keyboard.press('ControlOrMeta+k');
    const paletteInput = page.locator('.codelab-palette__input');
    if (await paletteInput.isVisible()) {
      const paletteMetrics = await getOutlineMetrics(page, '.codelab-palette__input');
      expect(paletteMetrics.matchesFocusVisible).toBe(true);
      expect(paletteMetrics.outlineStyle).toBe('solid');
      expect(paletteMetrics.outlineWidth).toBe('2px');
      expect(paletteMetrics.outlineOffset).toBe('-2px');
      await page.keyboard.press('Escape');
    }

    // Settings dialog search input uses --cl-focus-ring
    await page.evaluate(() => (window as any).__codelabTest.ide.openSettings());
    const settingsSearch = page.locator('.cl-settings-search').first();
    await expect(settingsSearch).toBeVisible();
    await settingsSearch.focus();
    const settingsMetrics = await getOutlineMetrics(page, '.cl-settings-search');
    expect(settingsMetrics.matchesFocusVisible).toBe(true);
    expect(settingsMetrics.outlineStyle).toBe('solid');
    expect(settingsMetrics.outlineWidth).toBe('2px');
    expect(settingsMetrics.outlineColor).toBe('rgb(244, 244, 245)');

    // Mouse click on button must NOT leave a persistent focus ring (:focus:not(:focus-visible))
    const menuBtn = page.locator('#cl-app-menu-btn');
    await menuBtn.click();
    const clickMetrics = await getOutlineMetrics(page, '#cl-app-menu-btn');
    expect(clickMetrics.matchesFocusVisible).toBe(false);
    expect(clickMetrics.outlineStyle).toBe('none');
  });

  test('standalone SQL textarea uses 2px inset outline and remains visible under forced-colors: active', async ({
    page
  }) => {
    await page.goto('/tests/browser/fixtures/sql.html');
    const textarea = page.locator('.cl-sql-textarea').first();
    await expect(textarea).toBeVisible();

    await textarea.focus();
    const normalMetrics = await getOutlineMetrics(page, '.cl-sql-textarea');
    expect(normalMetrics.matchesFocusVisible).toBe(true);
    expect(normalMetrics.outlineStyle).toBe('solid');
    expect(normalMetrics.outlineWidth).toBe('2px');
    expect(normalMetrics.outlineOffset).toBe('-2px');
    expect(normalMetrics.outlineColor).toBe('rgb(244, 244, 245)');

    // Emulate forced-colors: active (Windows High Contrast)
    await page.emulateMedia({ forcedColors: 'active' });
    await textarea.focus();
    const forcedMetrics = await getOutlineMetrics(page, '.cl-sql-textarea');
    expect(forcedMetrics.matchesFocusVisible).toBe(true);
    expect(forcedMetrics.outlineStyle).toBe('solid');
    expect(forcedMetrics.outlineWidth).toBe('2px');
    expect(forcedMetrics.outlineOffset).toBe('-2px');
  });
});
