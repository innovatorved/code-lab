#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Image & SVG Preview Pane Verification Suite
 * (tests/test-image-preview.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Covers:
 *   1. Raster image MIME detection (.png, .jpg, .jpeg, .gif, .webp, .ico)
 *   2. SVG markup sanitization (script tags, foreignObject, inline handlers, JS URLs)
 *   3. Raster preview rendering from shell.vfs & _cachedBinaryFilesSnapshot
 *   4. Zoom controls (Fit, 100%, +, -) & metadata readout
 *   5. Blob URL lifecycle revocation on tab switch, hide, and destroy()
 *   6. SVG Preview / Edit Source toggle & malformed/empty SVG error handling
 *   7. Corrupt/unreadable raster fallback keeps Download button enabled
 *   8. Non-image binaries (.wasm, .zip) preserve .codelab-file-guard fallback
 *   9. Secondary split tab unaffected when displaying a text file
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc, localStorageMock } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();

// Valid 1x1 transparent PNG bytes
const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82
]);

let passed = 0;
let failed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function withMockBlobUrls(fn) {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let seq = 0;
  const created = [];
  const revoked = [];
  const blobs = new Map();

  URL.createObjectURL = (blob) => {
    const id = `blob:mock-${++seq}`;
    created.push(id);
    blobs.set(id, blob);
    return id;
  };
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };

  return Promise.resolve()
    .then(() => fn({ created, revoked, blobs }))
    .finally(() => {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    });
}

function mountWorkbench(files, activeFile) {
  localStorageMock.clear();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const ide = new CodeLab.CodeLabWorkbench(host, {
    labId: 'test-image-preview-' + Math.random().toString(36).slice(2, 8),
    persistState: false,
    files,
    activeFile
  });
  return {
    host,
    ide,
    cleanup() {
      try {
        ide.destroy();
      } catch (_err) {
        void _err;
      }
      host.remove();
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Image & SVG Preview Pane Suite (tests/test-image-preview.js)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest('1. Detects raster & SVG MIME types and rejects non-image binaries', () => {
    const { ide, cleanup } = mountWorkbench({ 'index.js': 'console.log(1);' }, 'index.js');
    try {
      assert.equal(ide._getImageMimeType('logo.png'), 'image/png');
      assert.equal(ide._getImageMimeType('PHOTO.JPG'), 'image/jpeg');
      assert.equal(ide._getImageMimeType('banner.jpeg'), 'image/jpeg');
      assert.equal(ide._getImageMimeType('anim.gif'), 'image/gif');
      assert.equal(ide._getImageMimeType('hero.webp'), 'image/webp');
      assert.equal(ide._getImageMimeType('favicon.ico'), 'image/x-icon');
      assert.equal(ide._getImageMimeType('icon.svg'), 'image/svg+xml');

      assert.equal(ide._getImageMimeType('module.wasm'), null);
      assert.equal(ide._getImageMimeType('archive.zip'), null);
      assert.equal(ide._getImageMimeType('doc.pdf'), null);
      assert.equal(ide._getImageMimeType('font.woff2'), null);
      assert.equal(ide._getImageMimeType('app.ts'), null);
    } finally {
      cleanup();
    }
  });

  await runTest('2. Sanitizes SVG markup (scripts, foreignObject, event handlers, JS URLs)', () => {
    const { ide, cleanup } = mountWorkbench({ 'index.js': '' }, 'index.js');
    try {
      const hostile = [
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" width="64" height="64">',
        '<script>alert("xss")</script>',
        '<scr<foreignObject></foreignObject>ipt>/* INERT_MARKER */</scr<foreignObject></foreignObject>ipt>',
        '<foreignObject><body onload="alert(2)">hi</body></foreignObject>',
        '<set attributeName="href" to="javascript:INERT_MARKER"/>',
        '<animate attributeName="href" values="javascript:alert(6)"/>',
        '<animateTransform attributeName="transform" type="rotate" from="0" to="360"/>',
        '<a href="javascript:alert(3)" xlink:href="&#x6a;avascript:alert(4)">',
        '<rect/onmouseover="INERT_MARKER" onclick="evil()" width="64" height="64" fill="#38bdf8" style="background:url(javascript:alert(5))" />',
        '</a>',
        '<a/href="javascript:INERT_MARKER"><text>ok</text></a>',
        '<a href="data:image/svg+xml,<svg onload=alert(7)>"><circle cx="16" cy="16" r="8" fill="url(#grad1)"/></a>',
        '<a xlink:href="data:image/svg+xml;base64,PHN2Zz4="><line x1="0" y1="0" x2="10" y2="10"/></a>',
        '<a href="#safe-section"><tspan>anchor</tspan></a>',
        '<a href="https://example.com/docs"><tspan>external</tspan></a>',
        '</svg>'
      ].join('');

      const clean = ide._sanitizeSvgMarkup(hostile);
      assert.ok(!/<script/i.test(clean), 'script tag must be stripped');
      assert.ok(!/<foreignObject/i.test(clean), 'foreignObject must be stripped');
      assert.ok(!/<set\b/i.test(clean), 'set animation element must be stripped');
      assert.ok(!/<animate/i.test(clean), 'animate elements must be stripped');
      assert.ok(!/\bonload\s*=/i.test(clean), 'onload handler must be stripped');
      assert.ok(!/\bonclick\s*=/i.test(clean), 'onclick handler must be stripped');
      assert.ok(!/\bonmouseover\s*=/i.test(clean), 'slash-separated onmouseover must be stripped');
      assert.ok(!/javascript:/i.test(clean), 'javascript: URLs must be stripped');
      assert.ok(!/data:image\/svg\+xml/i.test(clean), 'data:image/svg+xml URLs must be stripped');
      assert.ok(!/INERT_MARKER/.test(clean), 'all inert bypass markers must be removed');
      assert.ok(clean.includes('<rect'), 'safe SVG geometry must be preserved');
      assert.ok(clean.includes('fill="#38bdf8"'), 'safe SVG attributes must be preserved');
      assert.ok(
        clean.includes('fill="url(#grad1)"'),
        'safe local gradient url(#id) must be preserved'
      );
      assert.ok(clean.includes('href="#safe-section"'), 'safe fragment href must be preserved');
      assert.ok(
        clean.includes('href="https://example.com/docs"'),
        'safe https href must be preserved'
      );

      // Empty and malformed inputs never throw and fail closed to empty string
      assert.equal(ide._sanitizeSvgMarkup(''), '');
      assert.equal(ide._sanitizeSvgMarkup(null), '');
      assert.equal(ide._sanitizeSvgMarkup('not valid xml <<<'), '');
    } finally {
      cleanup();
    }
  });

  await runTest(
    '3. Renders raster PNG from shell.vfs with zoom controls, metadata, and blob revocation',
    async () => {
      await withMockBlobUrls(({ created, revoked, blobs }) => {
        const { ide, cleanup } = mountWorkbench(
          {
            'index.js': 'console.log("hello");',
            'pixel.png': ''
          },
          'index.js'
        );
        try {
          // Write raw PNG bytes into shell.vfs
          ide.shell.vfs.writeFileSync('/workspace/pixel.png', VALID_PNG_BYTES);
          ide.openFile('pixel.png');

          const previewEl = ide.container.querySelector('#cl-image-preview');
          assert.ok(previewEl, '#cl-image-preview must exist');
          assert.equal(previewEl.style.display, 'flex');

          const imgEl = previewEl.querySelector('[data-role="image-preview-img"]');
          assert.ok(imgEl, 'img element must be rendered');
          assert.equal(created.length, 1, 'should create one blob URL');
          assert.equal(imgEl.getAttribute('src'), created[0]);
          assert.equal(blobs.get(created[0]).type, 'image/png');

          // Size metadata reflects real VFS byte length
          const sizeEl = previewEl.querySelector('[data-role="image-size"]');
          assert.equal(sizeEl.textContent, `${VALID_PNG_BYTES.byteLength} B`);

          // Zoom controls: Fit -> + -> 100% -> -
          assert.equal(ide._imagePreviewZoom, 'fit');
          assert.equal(ide._setImagePreviewZoom('in'), 125);
          assert.equal(
            previewEl.querySelector('[data-role="image-zoom-readout"]').textContent,
            '125%'
          );
          assert.equal(ide._setImagePreviewZoom(100), 100);
          assert.equal(
            previewEl.querySelector('[data-role="image-zoom-readout"]').textContent,
            '100%'
          );
          assert.equal(ide._setImagePreviewZoom('out'), 75);
          assert.equal(ide._setImagePreviewZoom('fit'), 'fit');

          // Switching tabs hides preview and revokes blob URL
          ide.openFile('index.js');
          assert.equal(previewEl.style.display, 'none');
          assert.ok(revoked.includes(created[0]), 'blob URL must be revoked on tab switch');
        } finally {
          cleanup();
        }
      });
    }
  );

  await runTest(
    '4. Falls back to _cachedBinaryFilesSnapshot when shell.vfs does not have the file',
    async () => {
      await withMockBlobUrls(({ created, blobs }) => {
        const { ide, cleanup } = mountWorkbench(
          {
            'index.js': 'const x = 1;',
            'cached.webp': ''
          },
          'index.js'
        );
        try {
          // Ensure VFS does not contain cached.webp, only _cachedBinaryFilesSnapshot does
          ide._cachedBinaryFilesSnapshot = {
            'cached.webp': new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00])
          };
          ide.openFile('cached.webp');

          const previewEl = ide.container.querySelector('#cl-image-preview');
          assert.equal(previewEl.style.display, 'flex');
          assert.equal(created.length, 1);
          assert.equal(blobs.get(created[0]).type, 'image/webp');
          assert.equal(previewEl.querySelector('[data-role="image-size"]').textContent, '8 B');
        } finally {
          cleanup();
        }
      });
    }
  );

  await runTest('5. Revokes active blob URL on destroy()', async () => {
    await withMockBlobUrls(({ created, revoked }) => {
      const { ide, cleanup } = mountWorkbench(
        {
          'sprite.png': ''
        },
        'sprite.png'
      );
      try {
        ide.shell.vfs.writeFileSync('/workspace/sprite.png', VALID_PNG_BYTES);
        ide._syncActiveFileToView();
        assert.ok(created.length >= 1, 'should create a blob URL for sprite.png');
        const activeUrl = created[created.length - 1];
        ide.destroy();
        assert.ok(revoked.includes(activeUrl), 'destroy() must revoke active blob URL');
      } finally {
        cleanup();
      }
    });
  });

  await runTest(
    '6. SVG Preview / Edit Source toggle renders sanitized SVG and revokes blob on toggle off',
    async () => {
      await withMockBlobUrls(async ({ created, revoked, blobs }) => {
        const svgSource = [
          '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" onload="alert(1)">',
          '<script>evil()</script>',
          '<scr<foreignObject></foreignObject>ipt>/* INERT_MARKER */</scr<foreignObject></foreignObject>ipt>',
          '<rect/onmouseover="INERT_MARKER" width="32" height="32"/>',
          '<set attributeName="href" to="javascript:INERT_MARKER"/>',
          '<animate attributeName="opacity" from="0" to="1"/>',
          '<a/href="javascript:INERT_MARKER"><text>ok</text></a>',
          '<a href="data:image/svg+xml;base64,PHN2Zz4="><circle cx="40" cy="40" r="30" fill="#22c55e"/></a>',
          '</svg>'
        ].join('');
        const { ide, cleanup } = mountWorkbench(
          {
            'icon.svg': svgSource,
            'index.js': 'export const ok = true;'
          },
          'icon.svg'
        );
        try {
          // Initially in source edit mode with Preview toggle button
          const toggleBtn = ide.container.querySelector('[data-cl-action="toggle-svg-preview"]');
          assert.ok(toggleBtn, 'toggle-svg-preview button must render for .svg files');
          assert.equal(toggleBtn.textContent.trim(), 'Preview');
          assert.equal(ide.container.querySelector('#cl-image-preview').style.display, 'none');

          // Toggle preview ON
          const isOpen = ide.toggleSvgPreview(true);
          assert.equal(isOpen, true);
          const previewEl = ide.container.querySelector('#cl-image-preview');
          assert.equal(previewEl.style.display, 'flex');
          assert.equal(created.length, 1);

          const blob = blobs.get(created[0]);
          assert.ok(blob.type.startsWith('image/svg+xml'), 'SVG blob must have image/svg+xml MIME');
          const renderedSvgText = await blob.text();
          assert.ok(
            !renderedSvgText.includes('<script'),
            'rendered SVG blob must not contain script'
          );
          assert.ok(
            !renderedSvgText.includes('onload='),
            'rendered SVG blob must not contain onload'
          );
          assert.ok(
            !/onmouseover/i.test(renderedSvgText),
            'rendered SVG blob must not contain slash-separated onmouseover'
          );
          assert.ok(!/<set\b/i.test(renderedSvgText), 'rendered SVG blob must not contain <set>');
          assert.ok(
            !/<animate/i.test(renderedSvgText),
            'rendered SVG blob must not contain <animate>'
          );
          assert.ok(
            !/javascript:/i.test(renderedSvgText),
            'rendered SVG blob must not contain javascript: href'
          );
          assert.ok(
            !/data:image\/svg\+xml/i.test(renderedSvgText),
            'rendered SVG blob must not contain data:image/svg+xml URL'
          );
          assert.ok(
            !renderedSvgText.includes('INERT_MARKER'),
            'rendered SVG blob must not retain any bypass markers'
          );
          assert.ok(renderedSvgText.includes('<circle'), 'rendered SVG blob must keep circle');

          const toggleBtnAfter = ide.container.querySelector(
            '[data-cl-action="toggle-svg-preview"]'
          );
          assert.equal(toggleBtnAfter.textContent.trim(), 'Edit Source');

          // Toggle preview OFF
          ide.toggleSvgPreview(false);
          assert.equal(previewEl.style.display, 'none');
          assert.ok(revoked.includes(created[0]), 'toggling SVG preview off must revoke blob URL');
        } finally {
          cleanup();
        }
      });
    }
  );

  await runTest(
    '7. Corrupt/empty raster and malformed SVG show fallback error with Download enabled',
    async () => {
      await withMockBlobUrls(() => {
        const { ide, cleanup } = mountWorkbench(
          {
            'broken.png': '',
            'empty.svg': '   '
          },
          'broken.png'
        );
        try {
          const previewEl = ide.container.querySelector('#cl-image-preview');
          assert.equal(previewEl.style.display, 'flex');
          assert.ok(
            previewEl.querySelector('.codelab-image-preview__error'),
            'empty/unreadable raster should render error state'
          );
          const downloadBtn = previewEl.querySelector('[data-cl-action="image-preview-download"]');
          assert.ok(downloadBtn, 'Download button must remain present on error state');
          assert.ok(!downloadBtn.disabled, 'Download button must remain enabled');

          // Malformed/empty SVG
          ide.openFile('empty.svg');
          ide.toggleSvgPreview(true);
          assert.equal(previewEl.style.display, 'flex');
          assert.ok(
            previewEl.querySelector('.codelab-image-preview__error'),
            'empty/malformed SVG should render error state without throwing'
          );
          assert.ok(
            previewEl.querySelector('[data-cl-action="image-preview-download"]'),
            'Download button must remain present on malformed SVG error state'
          );
        } finally {
          cleanup();
        }
      });
    }
  );

  await runTest('8. Non-image binaries (.wasm, .zip) keep .codelab-file-guard fallback', () => {
    const { ide, cleanup } = mountWorkbench(
      {
        'mod.wasm': '\x00asm\x01\x00\x00\x00',
        'bundle.zip': 'PK\x03\x04\x00\x00'
      },
      'mod.wasm'
    );
    try {
      const previewEl = ide.container.querySelector('#cl-image-preview');
      const emptyEl = ide.container.querySelector('#cl-empty-editor');
      assert.equal(previewEl.style.display, 'none');
      assert.equal(emptyEl.style.display, 'flex');
      assert.ok(emptyEl.querySelector('.codelab-file-guard'), '.wasm must render file guard');

      ide.openFile('bundle.zip');
      assert.equal(previewEl.style.display, 'none');
      assert.equal(emptyEl.style.display, 'flex');
      assert.ok(emptyEl.querySelector('.codelab-file-guard'), '.zip must render file guard');
    } finally {
      cleanup();
    }
  });

  await runTest(
    '9. Secondary split tab remains unaffected when displaying a text file',
    async () => {
      await withMockBlobUrls(() => {
        const { ide, cleanup } = mountWorkbench(
          {
            'app.js': 'const answer = 42;',
            'photo.png': ''
          },
          'app.js'
        );
        try {
          ide.shell.vfs.writeFileSync('/workspace/photo.png', VALID_PNG_BYTES);
          if (typeof ide.splitEditorRight === 'function') {
            ide.splitEditorRight();
            // Open image in primary group while secondary group keeps app.js
            ide.openFile('photo.png', '', { groupId: 'primary' });
            assert.equal(ide.container.querySelector('#cl-image-preview').style.display, 'flex');
            assert.equal(ide._getSecondaryGroup().activeFile, 'app.js');
          }
        } finally {
          cleanup();
        }
      });
    }
  );

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
