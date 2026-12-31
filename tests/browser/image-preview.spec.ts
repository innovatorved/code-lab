import { test, expect } from '@playwright/test';

// 2x2 valid PNG bytes (teal square)
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.codelab-workbench')).toBeVisible();
});

test('ingests raster PNG, renders split image/SVG previews with independent zoom, and transitions cleanly across inline diff', async ({
  page
}) => {
  // Use dark theme for crisp visual verification
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setTheme('dark');
    ide.setFiles({
      'styles.css':
        ':root {\n  --brand: #38bdf8;\n  --surface: #0f172a;\n}\n\n.hero-card {\n  display: flex;\n  align-items: center;\n  gap: 16px;\n}\n',
      'icon.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="24" fill="#0f172a"/><circle cx="80" cy="80" r="46" fill="#38bdf8"/><path d="M58 82l14 14 30-34" fill="none" stroke="#0f172a" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    });
    ide.openFile('styles.css');
  });

  // 1. Ingest a raster PNG and a non-image binary (.wasm) via importDroppedFiles
  const importResult = await page.evaluate(async (pngB64) => {
    const ide = (window as any).__codelabTest.ide;
    const raw = atob(pngB64);
    const pngBytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) pngBytes[i] = raw.charCodeAt(i);
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const pngFile = new File([pngBytes], 'tile.png', { type: 'image/png' });
    const wasmFile = new File([wasmBytes], 'native.wasm', { type: 'application/wasm' });
    const imported = await ide.importDroppedFiles([pngFile, wasmFile], 'assets');
    return {
      imported,
      hasPng: ide.files['assets/tile.png'] !== undefined,
      hasWasm: ide.files['assets/native.wasm'] !== undefined
    };
  }, SAMPLE_PNG_BASE64);

  expect(importResult.imported).toEqual(['assets/tile.png']);
  expect(importResult.hasPng).toBe(true);
  expect(importResult.hasWasm).toBe(false);

  // Primary preview renders tile.png with decoded natural dimensions (2 × 2 px)
  const primaryPreview = page.locator('#cl-image-preview');
  await expect(primaryPreview).toBeVisible();
  await expect(primaryPreview.locator('[data-role="image-preview-img"]')).toBeVisible();
  await expect(primaryPreview.locator('[data-role="image-dimensions"]')).toHaveText('2 × 2 px');

  // 2. Open secondary split pane with icon.svg beside styles.css / tile.png
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.openFile('styles.css', '', { groupId: 'primary' });
    ide.splitEditor('horizontal', 'icon.svg');
  });

  const secondaryPreview = page.locator('#cl-image-preview-secondary');
  await expect(secondaryPreview).toBeVisible();
  await expect(secondaryPreview.locator('[data-role="image-preview-img"]')).toBeVisible();
  await expect(primaryPreview).toBeHidden();

  // Zoom secondary SVG preview to 125% via its toolbar button
  await secondaryPreview.locator('[data-cl-action="image-zoom-in"]').click();
  await expect(secondaryPreview.locator('[data-role="image-zoom-readout"]')).toHaveText('125%');

  // Capture screenshot of code + secondary SVG image preview split view
  await page.screenshot({ path: '/tmp/split-image-preview.png' });

  // Also open tile.png in primary while secondary keeps icon.svg at 125%
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.openFile('assets/tile.png', '', { groupId: 'primary' });
  });
  await expect(primaryPreview).toBeVisible();
  await expect(secondaryPreview).toBeVisible();
  await expect(primaryPreview.locator('[data-role="image-zoom-readout"]')).toHaveText('Fit');
  await expect(secondaryPreview.locator('[data-role="image-zoom-readout"]')).toHaveText('125%');

  // Zoom primary to 200% and verify secondary remains 125%
  await primaryPreview.locator('[data-cl-action="image-zoom-100"]').click();
  await expect(primaryPreview.locator('[data-role="image-zoom-readout"]')).toHaveText('100%');
  await expect(secondaryPreview.locator('[data-role="image-zoom-readout"]')).toHaveText('125%');

  // Close secondary group and verify primary preview stays visible
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.closeEditorGroup('secondary');
  });
  await expect(page.locator('#cl-editor-group-secondary')).toHaveCount(0);
  await expect(primaryPreview).toBeVisible();

  // 3. Open inline diff while #cl-image-preview is active -> hides #cl-image-preview
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const diffMgr = await ide._ensureDiffManagerAsync();
    diffMgr.openCustomDiff({
      file: 'styles.css',
      originalLabel: 'HEAD',
      modifiedLabel: 'Working Tree',
      originalContent: ':root {\n  --brand: #38bdf8;\n}\n',
      modifiedContent: ':root {\n  --brand: #22c55e;\n}\n'
    });
  });

  const diffContainer = page.locator('#cl-inline-diff-container');
  await expect(diffContainer).toBeVisible();
  await expect(primaryPreview).toBeHidden();

  // Capture screenshot verifying diff overlay cleanly hides #cl-image-preview
  await page.screenshot({ path: '/tmp/diff-over-image-preview.png' });

  // Close inline diff -> restores #cl-image-preview
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide._ensureDiffManager().closeInlineDiff();
  });

  await expect(diffContainer).toBeHidden();
  await expect(primaryPreview).toBeVisible();
  await expect(primaryPreview.locator('[data-role="image-preview-img"]')).toBeVisible();
});
