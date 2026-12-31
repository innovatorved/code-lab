import { test, expect } from '@playwright/test';

/**
 * Browser-level markdown XSS regression.
 *
 * These specs exercise the real Guide pane, which renders README and step
 * instructions through the markdown renderer and assigns the result to
 * `innerHTML`. That is the exact sink an attacker-controlled repository README
 * reaches.
 */

const XSS_README = [
  '# Project README',
  '',
  '<script>window.__xss = true</script>',
  '<img src=x onerror="window.__xss = true">',
  '<svg onload="window.__xss = true"></svg>',
  '<iframe src="javascript:window.__xss = true"></iframe>',
  '<details open ontoggle="window.__xss = true">details</details>',
  '[click me](javascript:window.__xss=true)',
  '[data link](data:text/html,<script>window.__xss=true</script>)',
  '<https://example.com>'
].join('\n\n');

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.addInitScript(() => {
    (window as any).__xss = false;
    // If a payload manages to execute, record it instead of opening a dialog.
    (window as any).alert = () => {
      (window as any).__xss = true;
    };
    (window as any).confirm = () => {
      (window as any).__xss = true;
      return false;
    };
    (window as any).prompt = () => {
      (window as any).__xss = true;
      return null;
    };
  });
  await page.goto('/tests/browser/fixtures/');
});

async function mountGuideWith(page: import('@playwright/test').Page, readme: string) {
  await page.evaluate((markdown) => {
    (window as any).__codelabTest.mount({
      hasGuidedLab: true,
      mode: 'guided',
      files: {
        'README.md': markdown,
        'index.js': 'console.log("safe");'
      },
      steps: [{ id: 'step-1', title: 'Step 1', instructions: markdown }]
    });
  }, readme);
}

test('malicious step instructions render as inert text', async ({ page }) => {
  await mountGuideWith(page, XSS_README);

  const guide = page.locator('#cl-guide-content');
  await expect(guide).toContainText('<script>');

  const result = await page.evaluate(() => {
    const root = document.getElementById('cl-guide-content');
    return {
      xss: (window as any).__xss,
      scripts: root ? root.querySelectorAll('script').length : -1,
      iframes: root ? root.querySelectorAll('iframe').length : -1,
      images: root ? root.querySelectorAll('img').length : -1,
      eventAttrs: root
        ? Array.from(root.querySelectorAll('*')).filter((el) =>
            Array.from(el.attributes).some((attr) => /^on/i.test(attr.name))
          ).length
        : -1,
      hrefs: root
        ? Array.from(root.querySelectorAll('a')).map((a) => a.getAttribute('href') || '')
        : []
    };
  });

  expect(result.xss).toBe(false);
  expect(result.scripts).toBe(0);
  expect(result.iframes).toBe(0);
  expect(result.images).toBe(0);
  expect(result.eventAttrs).toBe(0);
  for (const href of result.hrefs) {
    expect(href.toLowerCase()).not.toContain('javascript:');
    expect(href.toLowerCase()).not.toContain('data:text/html');
  }
});

test('malicious README tab renders as inert text', async ({ page }) => {
  await mountGuideWith(page, XSS_README);

  await page.locator('[data-cl-guidetab="readme"]').click();

  const guide = page.locator('#cl-guide-content');
  await expect(guide).toContainText('<script>');
  await expect(guide).toContainText('click me');

  // Clicking the neutralized javascript: link must not execute anything.
  await page.locator('#cl-guide-content a', { hasText: 'click me' }).click();
  await page.waitForTimeout(100);

  const result = await page.evaluate(() => {
    const root = document.getElementById('cl-guide-content');
    const link = Array.from(root?.querySelectorAll('a') || []).find(
      (a) => a.textContent === 'click me'
    );
    return {
      xss: (window as any).__xss,
      href: link ? link.getAttribute('href') : null,
      activeTag: document.activeElement ? document.activeElement.tagName.toLowerCase() : null
    };
  });

  expect(result.xss).toBe(false);
  expect(result.href).toBe('#');
});

test('SVG preview sanitizes hostile and bypass SVG payloads via browser DOMParser allowlist', async ({
  page
}) => {
  const inertBypassSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">',
    '<rect/onmouseover="INERT_MARKER" width="32" height="32"/>',
    '<scr<foreignObject></foreignObject>ipt>/* INERT_MARKER */</scr<foreignObject></foreignObject>ipt>',
    '<set attributeName="href" to="javascript:INERT_MARKER"/>',
    '<a/href="javascript:INERT_MARKER"><text>ok</text></a>',
    '</svg>'
  ].join('');

  const wellFormedHostileSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120" height="120" onload="window.__xss = true">',
    '<defs><linearGradient id="g"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs>',
    '<script>window.__xss = true</script>',
    '<foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml" onload="window.__xss = true">bad</body></foreignObject>',
    '<style>rect { fill: url(javascript:window.__xss=true); }</style>',
    '<set attributeName="href" to="javascript:window.__xss=true"/>',
    '<animate attributeName="opacity" from="0" to="1"/>',
    '<a href="javascript:window.__xss=true" xlink:href="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+">',
    '<rect width="120" height="120" rx="16" fill="url(#g)" onclick="window.__xss = true" style="background:url(javascript:alert(1))"/>',
    '</a>',
    '<a href="#safe-id"><circle cx="60" cy="60" r="28" fill="#ffffff"/></a>',
    '</svg>'
  ].join('');

  const result = await page.evaluate(
    async ({ bypassSvg, hostileSvg }) => {
      (window as any).__codelabTest.mount({
        files: {
          'bypass.svg': bypassSvg,
          'hostile.svg': hostileSvg,
          'index.js': 'console.log("safe");'
        },
        activeFile: 'bypass.svg'
      });
      const ide = (window as any).__codelabTest.ide;

      // 1. Malformed/bypass SVG fails closed in browser XML parser (no Blob created)
      ide.toggleSvgPreview(true);
      const bypassImg = ide.container.querySelector('[data-role="image-preview-img"]');
      const bypassError = ide.container.querySelector('.codelab-image-preview__error');
      const bypassSanitized = ide._sanitizeSvgMarkup(bypassSvg);

      // 2. Well-formed hostile SVG is sanitized via DOM allowlist and rendered as Blob
      ide.openFile('hostile.svg');
      ide.toggleSvgPreview(true);
      const hostileImg = ide.container.querySelector(
        '[data-role="image-preview-img"]'
      ) as HTMLImageElement | null;
      let blobText = '';
      if (hostileImg && hostileImg.src && hostileImg.src.startsWith('blob:')) {
        const res = await fetch(hostileImg.src);
        blobText = await res.text();
      }

      return {
        xss: (window as any).__xss,
        bypassHasImg: Boolean(bypassImg),
        bypassHasError: Boolean(bypassError),
        bypassSanitized,
        hostileHasImg: Boolean(hostileImg),
        blobText
      };
    },
    { bypassSvg: inertBypassSvg, hostileSvg: wellFormedHostileSvg }
  );

  expect(result.xss).toBe(false);
  expect(result.bypassHasImg).toBe(false);
  expect(result.bypassHasError).toBe(true);
  expect(result.bypassSanitized).toBe('');

  expect(result.hostileHasImg).toBe(true);
  expect(result.blobText).not.toMatch(/<script/i);
  expect(result.blobText).not.toMatch(/<foreignObject/i);
  expect(result.blobText).not.toMatch(/<style/i);
  expect(result.blobText).not.toMatch(/<set\b/i);
  expect(result.blobText).not.toMatch(/<animate/i);
  expect(result.blobText).not.toMatch(/\bon(?:load|click|mouseover)\s*=/i);
  expect(result.blobText).not.toMatch(/javascript:/i);
  expect(result.blobText).not.toMatch(/data:image\/svg\+xml/i);
  expect(result.blobText).toContain('<rect');
  expect(result.blobText).toContain('fill="url(#g)"');
  expect(result.blobText).toContain('<circle');
  expect(result.blobText).toContain('href="#safe-id"');
});
