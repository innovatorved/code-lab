'use strict';

/**
 * Dedicated Unit & Contract Tests for Shared RingScrollbackBuffer
 *
 * Verifies:
 * 1. `src/terminal-scrollback-buffer.ts` has zero DOM global references.
 * 2. Head-pointer indexing (`count`, `getAt`, `indexOf`) across push, eviction,
 *    and compaction.
 * 3. `push(entry, onEvict)` eviction callbacks, FIFO ordering, and compaction.
 * 4. In-place compaction (`preserveIdentity: true`) preserves exact backing
 *    array identity (`===`) across `push`, `trimToMax`, `compactInPlace`, and `clear()`.
 * 5. Slice-based mode (`preserveIdentity: false`) compacts via slice and
 *    detaches on `clear()`.
 * 6. `replaceAll` setter mutation modes: non-mutating slice (`PTYTerminalEngine`)
 *    vs in-place caller-array splice (`XtermTerminalEngine`) vs defensive copy.
 * 7. Edge cases: invalid/non-positive `maxSize`, out-of-bounds `getAt`,
 *    nullish `indexOf`, and non-array `replaceAll`.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, terminal, loadCodeLab } = require('./helpers/load');

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log('\n=== Shared RingScrollbackBuffer Unit Suite ===');

  const umbrella = loadCodeLab();
  const XtermTerminalEngine = umbrella.CodeLabWorkbenchComponents.XtermTerminalEngine;
  const PTYTerminalEngine = terminal.PTYTerminalEngine;
  const scrollbackMod = globalThis.CodeLabTerminalScrollbackBuffer;

  await test('src/terminal-scrollback-buffer.ts contains zero browser DOM global references', () => {
    const sourcePath = path.join(ROOT, 'src', 'terminal-scrollback-buffer.ts');
    const source = fs.readFileSync(sourcePath, 'utf8');
    // Strip comments so JSDoc mentions do not produce false positives
    const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const forbidden of [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bHTMLElement\b/,
      /\brequestAnimationFrame\b/,
      /\bcancelAnimationFrame\b/
    ]) {
      assert.equal(
        forbidden.test(codeOnly),
        false,
        `src/terminal-scrollback-buffer.ts must not reference ${forbidden}`
      );
    }
  });

  await test('RingScrollbackBuffer is exposed and supports head-pointer indexing (count, getAt, indexOf)', () => {
    assert.ok(scrollbackMod, 'CodeLabTerminalScrollbackBuffer must be exposed after bundle load');
    const { RingScrollbackBuffer, DEFAULT_MAX_SCROLLBACK } = scrollbackMod;
    assert.equal(DEFAULT_MAX_SCROLLBACK, 3000);

    const buf = new RingScrollbackBuffer([], { maxSize: 4, preserveIdentity: false });
    assert.equal(buf.count(), 0);
    assert.equal(buf.getAt(0), undefined);
    assert.equal(buf.getAt(-1), undefined);
    assert.equal(buf.indexOf(null), -1);
    assert.equal(buf.indexOf(undefined), -1);

    const items = Array.from({ length: 6 }, (_, i) => ({ id: i }));
    const evicted = [];
    for (const item of items) {
      buf.push(item, (e) => evicted.push(e));
    }

    assert.equal(buf.count(), 4);
    assert.deepEqual(
      evicted.map((e) => e.id),
      [0, 1]
    );
    assert.equal(buf.getAt(0), items[2]);
    assert.equal(buf.getAt(3), items[5]);
    assert.equal(buf.getAt(4), undefined);
    assert.equal(buf.getAt(-1), undefined);
    assert.equal(buf.indexOf(items[2]), 0);
    assert.equal(buf.indexOf(items[5]), 3);
    assert.equal(buf.indexOf(items[0]), -1);
    assert.deepEqual(
      buf.toArray().map((e) => e.id),
      [2, 3, 4, 5]
    );
  });

  await test('push eviction callbacks and in-place compaction preserve exact array identity', () => {
    const { RingScrollbackBuffer } = scrollbackMod;
    const buf = new RingScrollbackBuffer([], { maxSize: 5, preserveIdentity: true });
    const backingRef = buf.toArray();

    const evicted = [];
    // Push 14 items (> 2 * maxSize) to trigger multiple head advancements and in-place compactions
    for (let i = 0; i < 14; i++) {
      const countEvicted = buf.push({ text: `line-${i}` }, (e) => evicted.push(e.text));
      assert.equal(countEvicted, i >= 5 ? 1 : 0);
    }

    assert.deepEqual(
      evicted,
      Array.from({ length: 9 }, (_, i) => `line-${i}`)
    );
    assert.equal(buf.count(), 5);
    assert.equal(buf.toArray(), backingRef, 'toArray() must preserve exact backing array identity');
    assert.deepEqual(
      backingRef.map((e) => e.text),
      ['line-9', 'line-10', 'line-11', 'line-12', 'line-13']
    );

    // Explicit compactInPlace after partial eviction (before automatic threshold)
    buf.push({ text: 'line-14' });
    buf.push({ text: 'line-15' });
    buf.compactInPlace();
    assert.equal(buf.toArray(), backingRef, 'compactInPlace() must preserve array identity');
    assert.deepEqual(
      backingRef.map((e) => e.text),
      ['line-11', 'line-12', 'line-13', 'line-14', 'line-15']
    );

    // clear() preserves array identity when preserveIdentity is true
    buf.clear();
    assert.equal(buf.count(), 0);
    assert.equal(buf.toArray(), backingRef, 'clear() must preserve array identity');
    assert.equal(backingRef.length, 0);
  });

  await test('trimToMax evicts oldest entries in FIFO order, updates maxSize, and compacts', () => {
    const { RingScrollbackBuffer } = scrollbackMod;
    const buf = new RingScrollbackBuffer(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((text) => ({ text })),
      { maxSize: 10, preserveIdentity: true, copyInitial: true }
    );
    const backingRef = buf.toArray();

    // Growing / no-op trimToMax
    assert.equal(buf.trimToMax(8), 0);
    assert.equal(buf.maxSize, 8);
    assert.equal(buf.count(), 6);

    // Shrinking trimToMax
    const evicted = [];
    const removed = buf.trimToMax(3, (e) => evicted.push(e.text));
    assert.equal(removed, 3);
    assert.equal(buf.maxSize, 3);
    assert.deepEqual(evicted, ['a', 'b', 'c']);
    assert.equal(buf.toArray(), backingRef, 'trimToMax must preserve array identity');
    assert.deepEqual(
      backingRef.map((e) => e.text),
      ['d', 'e', 'f']
    );

    // Subsequent push respects the new maxSize (3)
    const evictedOnPush = [];
    buf.push({ text: 'g' }, (e) => evictedOnPush.push(e.text));
    assert.deepEqual(evictedOnPush, ['d']);
    assert.deepEqual(
      buf.toArray().map((e) => e.text),
      ['e', 'f', 'g']
    );
  });

  await test('replaceAll supports non-mutating slice, mutating caller-array splice, copy, and non-array reset', () => {
    const { RingScrollbackBuffer } = scrollbackMod;

    // 1. Non-mutating slice mode (PTYTerminalEngine setter contract)
    const ptyBuf = new RingScrollbackBuffer([], { maxSize: 3, preserveIdentity: false });
    const oversized = ['0', '1', '2', '3', '4'];
    ptyBuf.replaceAll(oversized, { mutateCallerArray: false });
    assert.deepEqual(
      oversized,
      ['0', '1', '2', '3', '4'],
      'non-mutating mode must not alter input'
    );
    assert.deepEqual(ptyBuf.toArray(), ['2', '3', '4']);

    const inBounds = ['x', 'y'];
    ptyBuf.replaceAll(inBounds, { mutateCallerArray: false });
    assert.equal(ptyBuf.toArray(), inBounds, 'in-bounds array is adopted directly');

    // 2. Mutating caller-array splice mode (XtermTerminalEngine setter contract)
    const xtermBuf = new RingScrollbackBuffer([], { maxSize: 3, preserveIdentity: true });
    const sharedOversized = ['a', 'b', 'c', 'd', 'e'];
    xtermBuf.replaceAll(sharedOversized, { mutateCallerArray: true });
    assert.deepEqual(
      sharedOversized,
      ['c', 'd', 'e'],
      'mutating mode must splice oversized caller array in place'
    );
    assert.equal(
      xtermBuf.toArray(),
      sharedOversized,
      'mutating mode must adopt caller array identity'
    );

    // 3. Copy mode
    const copySrc = ['p', 'q', 'r', 's'];
    xtermBuf.replaceAll(copySrc, { copy: true });
    assert.deepEqual(copySrc, ['p', 'q', 'r', 's'], 'copy mode must not mutate caller array');
    assert.notEqual(xtermBuf.toArray(), copySrc, 'copy mode must allocate a fresh array');
    assert.deepEqual(xtermBuf.toArray(), ['q', 'r', 's']);

    // 4. Non-array input resets cleanly
    ptyBuf.replaceAll(null);
    assert.equal(ptyBuf.count(), 0);
    assert.deepEqual(ptyBuf.toArray(), []);
  });

  await test('PTYTerminalEngine and XtermTerminalEngine preserve their distinct logs setter contracts', () => {
    const pty = new PTYTerminalEngine(null, { maxScrollback: 3 });
    const ptyInput = [
      { type: 'stdout', text: '1' },
      { type: 'stdout', text: '2' },
      { type: 'stdout', text: '3' },
      { type: 'stdout', text: '4' }
    ];
    pty.logs = ptyInput;
    assert.equal(ptyInput.length, 4, 'PTYTerminalEngine.logs setter must not mutate caller array');
    assert.deepEqual(
      pty.logs.map((l) => l.text),
      ['2', '3', '4']
    );

    const xterm = new XtermTerminalEngine(null, { maxScrollback: 3 });
    const xtermInput = [
      { type: 'stdout', text: '1' },
      { type: 'stdout', text: '2' },
      { type: 'stdout', text: '3' },
      { type: 'stdout', text: '4' }
    ];
    xterm.logs = xtermInput;
    assert.equal(
      xtermInput.length,
      3,
      'XtermTerminalEngine.logs setter must splice oversized caller array in place'
    );
    assert.equal(xterm.logs, xtermInput, 'XtermTerminalEngine.logs must adopt shared caller array');
    assert.deepEqual(
      xterm.logs.map((l) => l.text),
      ['2', '3', '4']
    );
    xterm.destroy();
  });

  await test('Invalid maxSize values fall back safely to DEFAULT_MAX_SCROLLBACK', () => {
    const { RingScrollbackBuffer, DEFAULT_MAX_SCROLLBACK } = scrollbackMod;
    const b1 = new RingScrollbackBuffer([], { maxSize: 0 });
    const b2 = new RingScrollbackBuffer([], { maxSize: -5 });
    const b3 = new RingScrollbackBuffer([], { maxSize: Number.NaN });
    const b4 = new RingScrollbackBuffer([], { maxSize: Number.POSITIVE_INFINITY });
    assert.equal(b1.maxSize, DEFAULT_MAX_SCROLLBACK);
    assert.equal(b2.maxSize, DEFAULT_MAX_SCROLLBACK);
    assert.equal(b3.maxSize, DEFAULT_MAX_SCROLLBACK);
    assert.equal(b4.maxSize, DEFAULT_MAX_SCROLLBACK);
    assert.equal(b1.setMaxSize(42.9), 42);
  });

  console.log(`\nRingScrollbackBuffer suite: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
