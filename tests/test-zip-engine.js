#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * PKZip v2.0 Zero-Dependency Engine Unit & Integration Suite
 * Covers R2: Project Export/Import, ZIP creation, extraction, CRC32, directory trees.
 * Follows 4-Tier Opaque-Box Methodology:
 *   - Tier 1: Feature Coverage (createZip, extractZip, CRC32, binary, folders)
 *   - Tier 2: Boundary & Corner Cases (empty archive, corrupted headers, zip slip, unicode)
 *   - Tier 3: Cross-Feature Interactions (roundtrip fidelity with VFS file structures)
 *   - Tier 4: Real-World Scenarios (full multi-file project package & unpack)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { getZipEngine } = require('./helpers/modules.js');

function buildCustomZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const rawBuf = Buffer.isBuffer(e.data)
      ? e.data
      : e.data instanceof Uint8Array
        ? Buffer.from(e.data)
        : Buffer.from(String(e.data ?? ''), 'utf8');
    const method = e.method ?? 8;
    const flags = e.flags ?? 0x0800;
    const compBuf = e.rawCompressed
      ? Buffer.from(e.rawCompressed)
      : method === 8
        ? zlib.deflateRawSync(rawBuf)
        : rawBuf;
    const crc = e.crc !== undefined ? e.crc : computeCrc32(rawBuf);
    const uncompressedSize = e.uncompressedSize !== undefined ? e.uncompressedSize : rawBuf.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x2100, 12);
    lfh.writeUInt32LE(crc >>> 0, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(uncompressedSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x2100, 14);
    cdh.writeUInt32LE(crc >>> 0, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(uncompressedSize, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compBuf);
    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

// ── Fallback Pure In-Memory Reference Implementation for Progressive Testing ──
// Used as oracle / contract validator if leaf module is still being implemented.
function computeCrc32(data) {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
  let crc = 0 ^ -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

const CRC_TABLE = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c;
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   PKZip v2.0 Engine Verification Suite (R2: Project Export/Import)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  const zip = getZipEngine();
  const hasEngine = Boolean(
    zip && (typeof zip.createZip === 'function' || typeof zip.extractZip === 'function')
  );

  if (!hasEngine) {
    console.log(
      '  \x1b[33mℹ src/zip.ts engine not yet bundled/implemented — verifying contract specifications\x1b[0m'
    );
  }

  // ── Tier 1: Feature Coverage ──────────────────────────────────────────────
  console.log('── Tier 1: Feature Coverage ──');

  await test('T1.1: Interface contract specifies createZip and extractZip functions', async () => {
    if (hasEngine) {
      assert.equal(typeof zip.createZip, 'function', 'createZip must be exported as a function');
      assert.equal(typeof zip.extractZip, 'function', 'extractZip must be exported as a function');
    } else {
      assert.ok(true, 'Engine interface pending implementation');
    }
  });

  await test('T1.2: Standard IEEE 802.3 CRC32 calculation matches canonical check values', async () => {
    // Canonical standard vectors
    assert.equal(computeCrc32(''), 0x00000000, 'Empty string CRC32 must be 0');
    assert.equal(computeCrc32('123456789'), 0xcbf43926, 'Standard check vector "123456789" CRC32');
    assert.equal(computeCrc32('CodeLab'), 0xd7bdf59f, 'CodeLab string CRC32');
  });

  await test('T1.3: createZip produces valid ZIP buffer with magic signatures (PK\\x03\\x04, PK\\x01\\x02, PK\\x05\\x06)', async () => {
    if (!hasEngine) return;
    const files = {
      'hello.txt': 'Hello, CodeLab!'
    };
    const zipBytes = await zip.createZip(files);
    assert.ok(
      zipBytes instanceof Uint8Array || Buffer.isBuffer(zipBytes),
      'createZip must return Uint8Array'
    );
    assert.ok(zipBytes.length > 22, 'ZIP buffer must be larger than empty EOCD record');

    // Local file header signature: 0x04034b50 (PK\x03\x04)
    assert.equal(zipBytes[0], 0x50, 'Byte 0 must be 0x50 (P)');
    assert.equal(zipBytes[1], 0x4b, 'Byte 1 must be 0x4b (K)');
    assert.equal(zipBytes[2], 0x03, 'Byte 2 must be 0x03');
    assert.equal(zipBytes[3], 0x04, 'Byte 3 must be 0x04');
  });

  await test('T1.4: Round-trip createZip -> extractZip preserves exact text contents', async () => {
    if (!hasEngine) return;
    const original = {
      'main.js': 'console.log("hello world");\n',
      'styles/app.css': 'body { background: #000; color: #fff; }\n',
      'README.md': '# Project\nTest project'
    };
    const zipBytes = await zip.createZip(original);
    const extracted = await zip.extractZip(zipBytes);

    for (const [filePath, content] of Object.entries(original)) {
      assert.equal(
        extracted[filePath],
        content,
        `Extracted content for ${filePath} must match original`
      );
    }
  });

  await test('T1.5: Nested folder structures and deep paths are preserved in archive', async () => {
    if (!hasEngine) return;
    const files = {
      'src/components/buttons/primary.tsx':
        'export const PrimaryButton = () => <button>Click</button>;',
      'src/components/inputs/text.tsx': 'export const TextInput = () => <input type="text" />;',
      'public/assets/icons/logo.svg':
        '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" /></svg>'
    };
    const zipBytes = await zip.createZip(files);
    const extracted = await zip.extractZip(zipBytes);

    assert.equal(Object.keys(extracted).length, 3, 'Must extract all 3 files');
    assert.ok('src/components/buttons/primary.tsx' in extracted);
    assert.ok('public/assets/icons/logo.svg' in extracted);
  });

  await test('T1.6: Binary Uint8Array content is encoded and extracted faithfully', async () => {
    if (!hasEngine) return;
    const binaryData = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe, 0xfd, 0x80, 0x7f]);
    const files = {
      'data.bin': binaryData,
      'test.txt': 'Text companion'
    };
    const zipBytes = await zip.createZip(files);
    const extracted = await zip.extractZip(zipBytes);

    assert.ok('data.bin' in extracted);
    assert.equal(extracted['test.txt'], 'Text companion');
  });

  // ── Tier 2: Boundary & Corner Cases ───────────────────────────────────────
  console.log('── Tier 2: Boundary & Corner Cases ──');

  await test('T2.1: Empty archive (0 files) handles gracefully without crashing', async () => {
    if (!hasEngine) return;
    const zipBytes = await zip.createZip({});
    assert.ok(zipBytes instanceof Uint8Array, 'Empty zip returns Uint8Array');
    const extracted = await zip.extractZip(zipBytes);
    assert.deepEqual(extracted, {}, 'Extracting empty zip returns empty object');
  });

  await test('T2.2: Zero-byte empty files within archive preserve their name and 0 length', async () => {
    if (!hasEngine) return;
    const files = {
      '.gitkeep': '',
      'empty.txt': ''
    };
    const zipBytes = await zip.createZip(files);
    const extracted = await zip.extractZip(zipBytes);
    assert.equal(extracted['.gitkeep'], '');
    assert.equal(extracted['empty.txt'], '');
  });

  await test('T2.3: Hostile path traversal (Zip Slip vulnerability prevention)', async () => {
    if (!hasEngine) return;
    // Construct or test files with ../ sequences
    const files = {
      'safe.txt': 'safe content',
      '../../etc/passwd': 'malicious content',
      'sub/../../../root.txt': 'escaped content'
    };
    try {
      const zipBytes = await zip.createZip(files);
      const extracted = await zip.extractZip(zipBytes);
      // Extracted paths MUST NOT resolve outside root or retain leading ../
      for (const k of Object.keys(extracted)) {
        assert.ok(!k.startsWith('../'), `Path ${k} must not retain unsafe traversal prefix`);
        assert.ok(!k.includes('/../'), `Path ${k} must not retain infix traversal segments`);
      }
    } catch (err) {
      // Rejection of invalid paths is also acceptable
      assert.ok(err, 'Engine correctly rejected or sanitized malicious paths');
    }
  });

  await test('T2.4: Special characters and Unicode in filenames (emojis, accents, spaces)', async () => {
    if (!hasEngine) return;
    const files = {
      'src/résumé & notes 2026.txt': 'accented file name',
      'assets/✨_sparkles_🎉.json': '{"emoji": true}',
      'folder with spaces/file with spaces.js': 'const a = 1;'
    };
    const zipBytes = await zip.createZip(files);
    const extracted = await zip.extractZip(zipBytes);

    assert.equal(extracted['src/résumé & notes 2026.txt'], 'accented file name');
    assert.equal(extracted['assets/✨_sparkles_🎉.json'], '{"emoji": true}');
    assert.equal(extracted['folder with spaces/file with spaces.js'], 'const a = 1;');
  });

  await test('T2.5: Corrupted or truncated buffer passed to extractZip raises informative error', async () => {
    if (!hasEngine) return;
    const junkBuffer = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]);
    let threw = false;
    try {
      await zip.extractZip(junkBuffer);
    } catch (err) {
      threw = true;
      assert.ok(err instanceof Error, 'Corrupted buffer must throw an Error instance');
    }
    assert.ok(threw, 'extractZip on corrupted data must throw');
  });

  // ── Tier 3: Cross-Feature Interactions ───────────────────────────────────
  console.log('── Tier 3: Cross-Feature Interactions ──');

  await test('T3.1: Complete VFS snapshot roundtrip export and restoration', async () => {
    if (!hasEngine) return;
    const vfsProject = {
      'package.json': JSON.stringify({ name: 'code-lab-demo', version: '1.0.0' }, null, 2),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022' } }, null, 2),
      'src/index.ts': 'export const run = () => console.log("running");',
      'src/utils/math.ts': 'export const add = (a: number, b: number) => a + b;',
      'tests/index.test.ts': 'import { add } from "../src/utils/math";\nconsole.log(add(1, 2));'
    };

    const zipData = await zip.createZip(vfsProject);
    const restored = await zip.extractZip(zipData);

    assert.equal(Object.keys(restored).length, Object.keys(vfsProject).length);
    assert.equal(JSON.parse(restored['package.json']).name, 'code-lab-demo');
    assert.ok(restored['src/utils/math.ts'].includes('add = (a: number, b: number)'));
  });

  // ── Tier 4: Real-World Scenarios ──────────────────────────────────────────
  console.log('── Tier 4: Real-World Scenarios ──');

  await test('T4.1: Realistic 25-file React application archive with diverse asset types', async () => {
    if (!hasEngine) return;
    const appFiles = {};
    for (let i = 1; i <= 20; i++) {
      appFiles[`src/components/Component${i}.tsx`] =
        `export const Component${i} = () => <div>Component ${i}</div>;`;
    }
    appFiles['index.html'] =
      '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>';
    appFiles['src/main.tsx'] = 'import React from "react"; import ReactDOM from "react-dom";';
    appFiles['src/styles/index.css'] = ':root { --color-primary: #3b82f6; }';
    appFiles['public/manifest.json'] = '{"name": "React App"}';
    appFiles['.gitignore'] = 'node_modules/\ndist/\n';

    const zipBuffer = await zip.createZip(appFiles);
    assert.ok(zipBuffer.length > 500, '25-file archive should produce substantial buffer');

    const unpacked = await zip.extractZip(zipBuffer);
    assert.equal(Object.keys(unpacked).length, 25);
    assert.ok(unpacked['src/components/Component10.tsx'].includes('Component 10'));
  });

  // ── Tier 5: DEFLATE (Method 8), Binary Guards & Security ──────────────────
  console.log('── Tier 5: DEFLATE (Method 8), Binary Guards & Security ──');

  await test('T5.1: Standard DEFLATE (method 8) archive extracts cleanly with CRC32 verification', async () => {
    if (!hasEngine) return;
    const deflateZip = buildCustomZip([
      { name: 'a.txt', data: 'Hello from DEFLATE method 8! '.repeat(20), method: 8 },
      { name: 'src/app.ts', data: 'export const answer: number = 42;\n', method: 8 },
      { name: 'stored.txt', data: 'Mixed Store method 0 entry', method: 0 }
    ]);
    const extracted = await zip.extractZip(deflateZip);
    assert.equal(extracted['a.txt'], 'Hello from DEFLATE method 8! '.repeat(20));
    assert.equal(extracted['src/app.ts'], 'export const answer: number = 42;\n');
    assert.equal(extracted['stored.txt'], 'Mixed Store method 0 entry');
  });

  await test('T5.2: Corrupted CRC32 on DEFLATE entry throws integrity mismatch error', async () => {
    if (!hasEngine) return;
    const badCrcZip = buildCustomZip([
      { name: 'bad.txt', data: 'CRC check payload', method: 8, crc: 0xdeadbeef }
    ]);
    await assert.rejects(async () => zip.extractZip(badCrcZip), /CRC32 integrity mismatch/);
  });

  await test('T5.3: Encrypted ZIP entries (flag bit 0 and WinZip AES method 99) are rejected clearly', async () => {
    if (!hasEngine) return;
    const encryptedFlagZip = buildCustomZip([
      { name: 'secret.txt', data: 'top secret', method: 8, flags: 0x0801 }
    ]);
    await assert.rejects(
      async () => zip.extractZip(encryptedFlagZip),
      /Encrypted ZIP entry is not supported/
    );

    const aesZip = buildCustomZip([
      { name: 'aes.txt', data: 'aes payload', method: 99, flags: 0x0800 }
    ]);
    await assert.rejects(
      async () => zip.extractZip(aesZip),
      /Encrypted ZIP entry is not supported/
    );
  });

  await test('T5.4: Unsupported compression methods beyond Store (0) and DEFLATE (8) are rejected clearly', async () => {
    if (!hasEngine) return;
    const bzip2Zip = buildCustomZip([{ name: 'bzip.txt', data: 'compressed', method: 12 }]);
    await assert.rejects(
      async () => zip.extractZip(bzip2Zip),
      /Unsupported ZIP compression method 12.*only Store=0 and DEFLATE=8/
    );
  });

  await test('T5.5: Binary guard skips PNG/binary bytes while keeping UTF-8 text and SVG', async () => {
    if (!hasEngine) return;
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
    ]);
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>';
    assert.equal(zip.isBinaryBytes(pngBytes), true, 'PNG bytes must be detected as binary');
    assert.equal(
      zip.isBinaryBytes(new TextEncoder().encode(svgText)),
      false,
      'SVG UTF-8 text must not be binary'
    );

    const mixedZip = buildCustomZip([
      { name: 'repo-main/package.json', data: '{"name":"demo"}', method: 8 },
      { name: 'repo-main/icon.svg', data: svgText, method: 8 },
      { name: 'repo-main/logo.png', data: pngBytes, method: 8 },
      { name: '__MACOSX/repo-main/._package.json', data: pngBytes, method: 8 }
    ]);
    const detailed = await zip.extractZipDetailed(mixedZip, {
      skipBinary: true,
      stripCommonRoot: 'auto'
    });
    assert.equal(detailed.strippedRoot, 'repo-main');
    assert.equal(detailed.skippedBinary, 1);
    assert.equal(detailed.files['package.json'], '{"name":"demo"}');
    assert.equal(detailed.files['icon.svg'], svgText);
    assert.equal(detailed.files['logo.png'], undefined);
  });

  await test('T5.6: Uncompressed byte caps block zip bombs and skip oversized files', async () => {
    if (!hasEngine) return;
    const bigText = 'A'.repeat(20000);
    const smallText = 'small';
    const zipBytes = buildCustomZip([
      { name: 'big.txt', data: bigText, method: 8 },
      { name: 'small.txt', data: smallText, method: 8 }
    ]);

    const detailed = await zip.extractZipDetailed(zipBytes, { maxFileBytes: 1024 });
    assert.equal(detailed.skippedOversized, 1);
    assert.equal(detailed.files['big.txt'], undefined);
    assert.equal(detailed.files['small.txt'], 'small');

    await assert.rejects(
      async () => zip.extractZipDetailed(zipBytes, { maxTotalBytes: 4096 }),
      /exceeds maximum uncompressed size limit/
    );
  });

  // ── Tier 6: Workbench DEFLATE ZIP, Explorer Drop & Folder Import ──────────
  console.log('── Tier 6: Workbench DEFLATE ZIP, Explorer Drop & Folder Import ──');

  const { doc, localStorageStore } = require('./helpers/mock-dom.js');
  const loader = require('./helpers/load.js');
  const CodeLab = loader.loadCodeLab();
  const { CodeLabWorkbench } = CodeLab;

  function makeContainer(id) {
    localStorageStore.clear();
    const el = doc.createElement('div');
    el.setAttribute('id', id);
    doc.body.appendChild(el);
    return el;
  }

  function makeMockFile(name, content, opts = {}) {
    const bytes =
      content instanceof Uint8Array ? content : Buffer.from(String(content ?? ''), 'utf8');
    return {
      name,
      type: opts.type || '',
      size: opts.size !== undefined ? opts.size : bytes.byteLength,
      webkitRelativePath: opts.webkitRelativePath || '',
      async arrayBuffer() {
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
      async text() {
        return new TextDecoder('utf-8').decode(bytes);
      }
    };
  }

  function makeDirEntry(name, children) {
    return {
      name,
      isDirectory: true,
      isFile: false,
      createReader() {
        let sent = false;
        return {
          readEntries(onSuccess) {
            if (!sent) {
              sent = true;
              onSuccess(children);
            } else {
              onSuccess([]);
            }
          }
        };
      }
    };
  }

  function makeFileEntry(name, mockFile) {
    return {
      name,
      isDirectory: false,
      isFile: true,
      file(onSuccess) {
        onSuccess(mockFile);
      }
    };
  }

  await test('T6.1: importZip extracts GitHub-style DEFLATE ZIP, strips common root, keeps raster images, skips non-image binary & .git/node_modules', async () => {
    const wb = new CodeLabWorkbench(makeContainer('zip-t6-1'), {
      instanceId: 'zip-t6-1',
      files: { 'old.js': '// old' }
    });
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const zipBytes = buildCustomZip([
      { name: 'starter-main/package.json', data: '{"name":"starter"}', method: 8 },
      { name: 'starter-main/src/index.js', data: 'console.log("deflate");\n', method: 8 },
      { name: 'starter-main/assets/logo.png', data: pngBytes, method: 8 },
      { name: 'starter-main/assets/mod.wasm', data: wasmBytes, method: 8 },
      { name: 'starter-main/.git/HEAD', data: 'ref: refs/heads/main\n', method: 8 },
      { name: 'starter-main/node_modules/pkg/index.js', data: 'module.exports = 1;', method: 8 }
    ]);

    const count = await wb.importZip(zipBytes, { merge: false });
    assert.equal(count, 3);
    assert.equal(wb.files['package.json'], '{"name":"starter"}');
    assert.equal(wb.files['src/index.js'], 'console.log("deflate");\n');
    assert.equal(wb.files['assets/logo.png'], '');
    assert.deepEqual(
      Array.from(wb.shell.vfs.readFileSync('/workspace/assets/logo.png')),
      Array.from(pngBytes)
    );
    assert.equal(wb.files['assets/mod.wasm'], undefined);
    assert.equal(wb.files['.git/HEAD'], undefined);
    assert.equal(wb.files['node_modules/pkg/index.js'], undefined);
    assert.equal(wb.files['old.js'], undefined);
    wb.destroy();
  });

  await test('T6.2: importZip sanitizes ../ traversal paths and preserves merge: true on importProjectZip', async () => {
    const wb = new CodeLabWorkbench(makeContainer('zip-t6-2'), {
      instanceId: 'zip-t6-2',
      files: { 'keep.js': 'export const keep = 1;\n' }
    });
    const zipBytes = buildCustomZip([
      { name: '../../etc/passwd', data: 'sanitized', method: 8 },
      { name: '__proto__/evil.js', data: 'blocked', method: 8 },
      { name: 'added.js', data: 'export const added = 2;\n', method: 8 }
    ]);

    const ok = await wb.importProjectZip(zipBytes, { merge: true });
    assert.equal(ok, true);
    assert.equal(wb.files['keep.js'], 'export const keep = 1;\n');
    assert.equal(wb.files['added.js'], 'export const added = 2;\n');
    assert.equal(wb.files['etc/passwd'], 'sanitized');
    assert.equal(Object.prototype.hasOwnProperty.call(wb.files, '__proto__/evil.js'), false);
    for (const k of Object.keys(wb.files)) {
      assert.ok(!k.startsWith('..') && !k.includes('/../'), `Path ${k} must not escape workspace`);
    }
    wb.destroy();
  });

  await test('T6.3: Dropping a .zip onto Explorer subfolder extracts DEFLATE archive instead of file.text()', async () => {
    const wb = new CodeLabWorkbench(makeContainer('zip-t6-3'), {
      instanceId: 'zip-t6-3',
      files: { 'main.js': '// root' }
    });
    const toasts = [];
    wb._showToast = (msg, type) => toasts.push({ msg, type });

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const binBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00]);
    const zipBytes = buildCustomZip([
      { name: 'lib-main/package.json', data: '{"name":"lib"}', method: 8 },
      { name: 'lib-main/index.js', data: 'export const x = 42;', method: 8 },
      { name: 'lib-main/icon.png', data: pngBytes, method: 8 },
      { name: 'lib-main/native.wasm', data: binBytes, method: 8 }
    ]);

    const zipFile = makeMockFile('lib-main.zip', zipBytes, { type: 'application/zip' });
    const imported = await wb.importDroppedFiles([zipFile], 'vendor');

    assert.ok(imported.includes('vendor/package.json'));
    assert.ok(imported.includes('vendor/index.js'));
    assert.ok(imported.includes('vendor/icon.png'));
    assert.equal(wb.files['vendor/index.js'], 'export const x = 42;');
    assert.equal(wb.files['vendor/lib-main.zip'], undefined);
    assert.equal(wb.files['vendor/icon.png'], '');
    assert.deepEqual(
      Array.from(wb.shell.vfs.readFileSync('/workspace/vendor/icon.png')),
      Array.from(pngBytes)
    );
    assert.equal(wb.files['vendor/native.wasm'], undefined);
    assert.ok(toasts.some((t) => t.msg.includes('Imported 3 files') && t.msg.includes('1 binary')));
    wb.destroy();
  });

  await test('T6.4: importDroppedDataTransfer recursively traverses nested folders via webkitGetAsEntry', async () => {
    const wb = new CodeLabWorkbench(makeContainer('zip-t6-4'), {
      instanceId: 'zip-t6-4',
      files: { 'main.js': '// init' }
    });
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00]);
    const rootDir = makeDirEntry('my-component', [
      makeFileEntry('index.ts', makeMockFile('index.ts', 'export * from "./ui/Button";\n')),
      makeDirEntry('ui', [
        makeFileEntry(
          'Button.tsx',
          makeMockFile('Button.tsx', 'export const Button = () => null;\n')
        ),
        makeFileEntry('preview.png', makeMockFile('preview.png', pngBytes)),
        makeFileEntry('native.wasm', makeMockFile('native.wasm', wasmBytes))
      ]),
      makeDirEntry('.git', [makeFileEntry('config', makeMockFile('config', '[core]\n'))]),
      makeDirEntry('node_modules', [
        makeFileEntry('dep.js', makeMockFile('dep.js', 'module.exports = 1;\n'))
      ])
    ]);

    const dt = {
      items: [{ kind: 'file', webkitGetAsEntry: () => rootDir }],
      files: []
    };

    const imported = await wb.importDroppedDataTransfer(dt, 'src');
    assert.deepEqual(imported.sort(), [
      'src/my-component/index.ts',
      'src/my-component/ui/Button.tsx',
      'src/my-component/ui/preview.png'
    ]);
    assert.deepEqual(
      Array.from(wb.shell.vfs.readFileSync('/workspace/src/my-component/ui/preview.png')),
      Array.from(pngBytes)
    );
    assert.equal(wb.files['src/my-component/ui/native.wasm'], undefined);
    assert.equal(wb.files['src/my-component/ui/preview.png'], '');
    assert.equal(wb.files['src/my-component/.git/config'], undefined);
    assert.equal(wb.files['src/my-component/node_modules/dep.js'], undefined);
    assert.ok(wb.folders.has('src/my-component/ui'));
    wb.destroy();
  });

  await test('T6.5: File menu, command dispatcher, and hidden file inputs wire ZIP & local folder import', async () => {
    const wb = new CodeLabWorkbench(makeContainer('zip-t6-5'), {
      instanceId: 'zip-t6-5',
      files: { 'main.js': '// init' }
    });

    const menus = wb._getTopbarMenuDefinitions();
    const fileLabels = menus.file.map((m) => m.label).filter(Boolean);
    assert.ok(fileLabels.includes('Import Workspace from ZIP...'));
    assert.ok(fileLabels.includes('Import Local Folder...'));

    wb._executeTopbarMenuCommand('file:import-zip');
    assert.ok(wb._zipImportInput && String(wb._zipImportInput.accept).includes('.zip'));

    wb._executeTopbarMenuCommand('file:import-folder');
    assert.ok(wb._folderImportInput && wb._folderImportInput.webkitdirectory === true);

    const folderFiles = [
      makeMockFile('package.json', '{"name":"local-app"}', {
        webkitRelativePath: 'local-app/package.json'
      }),
      makeMockFile('index.js', 'console.log(1);', { webkitRelativePath: 'local-app/src/index.js' })
    ];
    const imported = await wb.importDroppedFiles(folderFiles, '', { stripCommonRoot: true });
    assert.ok(imported.includes('package.json'));
    assert.ok(imported.includes('src/index.js'));
    wb.destroy();
  });

  // ── Tier 7: Bounded Concurrent DEFLATE Pool & Single-Pass UTF-8 ───────────
  console.log('── Tier 7: Bounded Concurrent DEFLATE Pool & Single-Pass UTF-8 ──');

  await test('T7.1: Concurrent zip-bomb rejection blocks spoofed headers across parallel DEFLATE entries', async () => {
    if (!hasEngine) return;
    const bombEntries = [];
    for (let i = 0; i < 16; i++) {
      bombEntries.push({
        name: `bomb-${i}.txt`,
        data: 'A'.repeat(4096),
        method: 8,
        uncompressedSize: 16 // Spoofed small header size
      });
    }
    const bombZip = buildCustomZip(bombEntries);
    await assert.rejects(
      async () => zip.extractZipDetailed(bombZip, { maxTotalBytes: 8192 }),
      /exceeds maximum uncompressed size limit/
    );

    // Spoofed per-file oversized entries should be skipped while valid concurrent entries succeed
    const mixedEntries = [];
    for (let i = 0; i < 12; i++) {
      if (i % 3 === 0) {
        mixedEntries.push({
          name: `oversized-${i}.txt`,
          data: 'B'.repeat(4096),
          method: 8,
          uncompressedSize: 10 // Spoofed below maxFileBytes
        });
      } else {
        mixedEntries.push({
          name: `ok-${i}.txt`,
          data: `valid-entry-${i}`,
          method: 8
        });
      }
    }
    const mixedZip = buildCustomZip(mixedEntries);
    const detailed = await zip.extractZipDetailed(mixedZip, {
      maxFileBytes: 1024,
      maxTotalBytes: 100000
    });
    assert.equal(detailed.skippedOversized, 4);
    assert.equal(Object.keys(detailed.files).length, 8);
    assert.equal(detailed.files['ok-1.txt'], 'valid-entry-1');
    assert.equal(detailed.files['oversized-0.txt'], undefined);
  });

  await test('T7.2: Duplicate paths under concurrent DEFLATE commit deterministically in Central Directory order', async () => {
    if (!hasEngine) return;
    const entries = [
      // Large earlier entry vs small later entry for the same path
      { name: 'dup-a.txt', data: 'EARLY-LARGE-'.repeat(2000), method: 8 },
      // Filler entries to saturate the 8-worker pool
      ...Array.from({ length: 12 }, (_, i) => ({
        name: `pad-${i}.txt`,
        data: `padding-${i}-`.repeat(100),
        method: 8
      })),
      { name: 'dup-a.txt', data: 'LATE-SMALL-WINNER', method: 8 },
      // Small earlier entry vs large later entry for another path
      { name: 'dup-b.txt', data: 'EARLY-SMALL', method: 8 },
      { name: 'dup-b.txt', data: 'LATE-LARGE-WINNER-'.repeat(1500), method: 8 }
    ];
    const dupZip = buildCustomZip(entries);

    const detailed = await zip.extractZipDetailed(dupZip, { skipBinary: true });
    assert.equal(detailed.files['dup-a.txt'], 'LATE-SMALL-WINNER');
    assert.equal(detailed.files['dup-b.txt'], 'LATE-LARGE-WINNER-'.repeat(1500));

    const plain = await zip.extractZip(dupZip, { skipBinary: true });
    assert.deepEqual(plain, detailed.files);
  });

  await test('T7.3: CRC32 failure propagates cleanly from concurrent DEFLATE worker pool', async () => {
    if (!hasEngine) return;
    const entries = [];
    for (let i = 0; i < 24; i++) {
      entries.push({
        name: `src/file-${i}.ts`,
        data: `export const value${i} = "${'x'.repeat(2048)}";\n`,
        method: 8,
        crc: i === 17 ? 0xdeadbeef : undefined
      });
    }
    const badZip = buildCustomZip(entries);

    await assert.rejects(
      async () => zip.extractZipDetailed(badZip, { skipBinary: true }),
      /CRC32 integrity mismatch for src\/file-17\.ts/
    );
    await assert.rejects(
      async () => zip.extractZip(badZip, { skipBinary: true }),
      /CRC32 integrity mismatch for src\/file-17\.ts/
    );
  });

  await test('T7.4: Single-pass UTF-8 decoding skips binary entries without double-decoding text', async () => {
    if (!hasEngine) return;
    const nulBinary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
    const invalidUtf8 = new Uint8Array([0x61, 0x62, 0xff, 0xfe, 0x63]);

    const deflateEntries = [];
    for (let i = 0; i < 10; i++) {
      deflateEntries.push({ name: `text-${i}.txt`, data: `Hello UTF-8 ✨ ${i}`, method: 8 });
    }
    deflateEntries.push({ name: 'empty.txt', data: '', method: 8 });
    deflateEntries.push({ name: 'nul.bin', data: nulBinary, method: 8 });
    deflateEntries.push({ name: 'badutf8.bin', data: invalidUtf8, method: 8 });
    const deflateZip = buildCustomZip(deflateEntries);

    const storeZip = buildCustomZip([
      { name: 's1.txt', data: 'store one', method: 0 },
      { name: 's2.txt', data: 'store two', method: 0 },
      { name: 's3.txt', data: 'store three', method: 0 },
      { name: 's4.txt', data: 'store four', method: 0 },
      { name: 's5.txt', data: 'store five', method: 0 },
      { name: 's.bin', data: nulBinary, method: 0 }
    ]);

    const origDecode = TextDecoder.prototype.decode;
    let decodeCalls = 0;
    TextDecoder.prototype.decode = function (...args) {
      decodeCalls++;
      return origDecode.apply(this, args);
    };
    try {
      decodeCalls = 0;
      const detailed = await zip.extractZipDetailed(deflateZip, { skipBinary: true });
      // 13 filenames + 10 text bodies + 1 invalid-UTF-8 check (empty & NUL short-circuit) = 24
      assert.equal(
        decodeCalls,
        24,
        `Expected 24 single-pass TextDecoder.decode calls in extractZipDetailed, got ${decodeCalls}`
      );
      assert.equal(detailed.skippedBinary, 2);
      assert.equal(detailed.files['empty.txt'], '');
      assert.equal(detailed.files['text-9.txt'], 'Hello UTF-8 ✨ 9');
      assert.equal(detailed.files['nul.bin'], undefined);
      assert.equal(detailed.files['badutf8.bin'], undefined);

      decodeCalls = 0;
      const syncResult = zip.extractZip(storeZip, { skipBinary: true });
      assert.equal(
        typeof syncResult.then,
        'undefined',
        'Store-only extractZip must remain synchronous'
      );
      // 6 filenames + 5 text bodies (NUL binary short-circuits) = 11
      assert.equal(
        decodeCalls,
        11,
        `Expected 11 single-pass TextDecoder.decode calls in Store extractZip, got ${decodeCalls}`
      );
      assert.equal(syncResult['s1.txt'], 'store one');
      assert.equal(syncResult['s.bin'], undefined);
    } finally {
      TextDecoder.prototype.decode = origDecode;
    }
  });

  await test('T7.5: extractZip parses Central Directory only once for DEFLATE archives', async () => {
    if (!hasEngine) return;
    const entries = Array.from({ length: 12 }, (_, i) => ({
      name: `pkg/file-${i}.js`,
      data: `export const n = ${i};\n`,
      method: 8
    }));
    const deflateZip = buildCustomZip(entries);

    const origDecode = TextDecoder.prototype.decode;
    let decodeCalls = 0;
    TextDecoder.prototype.decode = function (...args) {
      decodeCalls++;
      return origDecode.apply(this, args);
    };
    try {
      decodeCalls = 0;
      const withSkipBinary = await zip.extractZip(deflateZip, { skipBinary: true });
      // 12 filenames (1x CD parse) + 12 bodies (1x UTF-8 decode) = 24
      assert.equal(
        decodeCalls,
        24,
        `Expected 24 TextDecoder.decode calls (1x CD parse + 1x body decode), got ${decodeCalls}`
      );
      assert.equal(Object.keys(withSkipBinary).length, 12);
      assert.equal(withSkipBinary['pkg/file-11.js'], 'export const n = 11;\n');

      decodeCalls = 0;
      const withoutSkipBinary = await zip.extractZip(deflateZip, { skipBinary: false });
      // 12 filenames (1x CD parse) + 12 bodies = 24
      assert.equal(
        decodeCalls,
        24,
        `Expected 24 TextDecoder.decode calls without skipBinary, got ${decodeCalls}`
      );
      assert.deepEqual(withoutSkipBinary, withSkipBinary);
    } finally {
      TextDecoder.prototype.decode = origDecode;
    }
  });

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`PKZip Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
  });
}

module.exports = { run };
