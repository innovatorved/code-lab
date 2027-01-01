#!/usr/bin/env node
'use strict';

/**
 * Auto-Close Tag Scoping Regression Suite
 *
 * Verifies that `attachAutoCloseTagBehavior`:
 * 1. Does NOT inject closing tags in plain `.ts` / `.js` (or untitled) buffers
 *    for TypeScript generics, JavaScript comparisons, or angle-bracket tokens.
 * 2. In `.tsx` and `.jsx` files, skips generics and comparisons while still
 *    closing valid JSX opening tags (including PascalCase components and
 *    expressions with preceding whitespace, `(`, `{`, `=`, `:`, `,`, `?`, `=>`,
 *    or `return `, as well as attribute strings/expressions containing `&&`,
 *    `||`, or `extends`).
 * 3. Preserves existing behavior for `html` and `xml` models, including void
 *    HTML tags, self-closing `/>`, and duplicate closing-tag checks.
 */

const assert = require('node:assert/strict');
const { loadCodeLab } = require('./helpers/load');

const CodeLab = loadCodeLab();
const { attachAutoCloseTagBehavior } = CodeLab.CodeLabWorkbenchComponents;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

/**
 * Simulates typing `>` at the end of `prefix` (before optional `suffix`) in a
 * mock Monaco editor with `attachAutoCloseTagBehavior` attached.
 */
function simulateTypeGreaterThan({ langId, uri, prefix, suffix = '' }) {
  let content = `${prefix}>${suffix}`;
  let listener = null;
  let lastPosition = null;
  const editsApplied = [];

  const model = {
    uri,
    getLanguageId: () => langId,
    getLineContent: () => content,
    getWordUntilPosition: () => ({ word: '', startColumn: 1, endColumn: 1 }),
    getWordAtPosition: () => null
  };

  const editor = {
    onDidChangeModelContent(cb) {
      listener = cb;
      return { dispose: () => {} };
    },
    getModel: () => model,
    executeEdits(source, edits) {
      editsApplied.push({ source, edits });
      for (const edit of edits) {
        const idx = edit.range.startColumn - 1;
        content = content.slice(0, idx) + edit.text + content.slice(idx);
      }
    },
    setPosition(pos) {
      lastPosition = pos;
    }
  };

  const monaco = {
    Range: class Range {
      constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
        this.startLineNumber = startLineNumber;
        this.startColumn = startColumn;
        this.endLineNumber = endLineNumber;
        this.endColumn = endColumn;
      }
    }
  };

  const disposable = attachAutoCloseTagBehavior(monaco, editor);
  assert.equal(typeof listener, 'function', 'onDidChangeModelContent listener must be registered');

  const typedCol = prefix.length + 1;
  listener({
    changes: [
      {
        text: '>',
        range: {
          startLineNumber: 1,
          startColumn: typedCol,
          endLineNumber: 1,
          endColumn: typedCol
        }
      }
    ]
  });

  if (disposable && typeof disposable.dispose === 'function') {
    disposable.dispose();
  }

  return { content, editsApplied, lastPosition };
}

console.log('\n════════════════════════════════════════════════════════════════════════════');
console.log('   Auto-Close Tag Scoping Regression Suite');
console.log('════════════════════════════════════════════════════════════════════════════\n');

test('plain .ts file skips TypeScript generics and comparisons', () => {
  const cases = [
    'const xs: Array<string',
    'async function f(): Promise<void',
    'const s = new Set<number',
    'function pick<T extends object',
    'if (a<b && c',
    'const tag = <div'
  ];

  for (const prefix of cases) {
    const res = simulateTypeGreaterThan({
      langId: 'typescript',
      uri: { path: '/workspace/src/utils.ts', toString: () => 'file:///workspace/src/utils.ts' },
      prefix
    });
    assert.equal(res.editsApplied.length, 0, `expected no auto-close for "${prefix}>" in .ts`);
    assert.equal(res.content, `${prefix}>`);
  }
});

test('plain .js, .mts, and .cjs files skip auto-close tag insertion', () => {
  const files = [
    { langId: 'javascript', uri: 'file:///workspace/src/app.js' },
    { langId: 'javascript', uri: { toString: () => 'file:///workspace/src/app.cjs' } },
    { langId: 'typescript', uri: { path: '/workspace/src/mod.mts' } }
  ];

  for (const file of files) {
    for (const prefix of ['if (a<b && c', 'const el = <div']) {
      const res = simulateTypeGreaterThan({ ...file, prefix });
      assert.equal(
        res.editsApplied.length,
        0,
        `expected no auto-close for "${prefix}>" in ${String(file.uri)}`
      );
      assert.equal(res.content, `${prefix}>`);
    }
  }
});

test('javascript and typescript models without a uri default to no auto-close', () => {
  for (const langId of ['javascript', 'typescript']) {
    const res = simulateTypeGreaterThan({
      langId,
      uri: undefined,
      prefix: 'return <div class="box"'
    });
    assert.equal(
      res.editsApplied.length,
      0,
      `expected no auto-close when model.uri is missing for ${langId}`
    );
  }
});

test('.tsx and .jsx files skip generics and comparisons', () => {
  const nonJsxCases = [
    'const xs: Array<string',
    'async function f(): Promise<void',
    'const s = new Set<number',
    'function pick<T extends object',
    'const fn = <T extends object',
    'const fn2 = <T extends { id: string }',
    'const val = getFn()<Foo',
    'const item = arr[0]<Bar',
    'if (a<b && c',
    'if (a <b && c',
    'if (a <b || c'
  ];

  const uris = [
    { langId: 'typescript', uri: { path: '/workspace/src/App.tsx' } },
    { langId: 'javascript', uri: { toString: () => 'file:///workspace/src/App.jsx' } }
  ];

  for (const target of uris) {
    for (const prefix of nonJsxCases) {
      const res = simulateTypeGreaterThan({ ...target, prefix });
      assert.equal(
        res.editsApplied.length,
        0,
        `expected no auto-close for "${prefix}>" in ${target.langId} JSX file`
      );
      assert.equal(res.content, `${prefix}>`);
    }
  }
});

test('.tsx and .jsx files auto-close valid JSX opening tags in all valid expression contexts', () => {
  const jsxCases = [
    { prefix: '<div class="box"', expectedTag: 'div' },
    { prefix: '  <section', expectedTag: 'section' },
    { prefix: 'return <main', expectedTag: 'main' },
    { prefix: 'return (<MyComponent prop="x"', expectedTag: 'MyComponent' },
    { prefix: '{<Panel', expectedTag: 'Panel' },
    { prefix: 'const el = <Card', expectedTag: 'Card' },
    { prefix: 'const el=<Card', expectedTag: 'Card' },
    { prefix: 'cond ? <Alpha', expectedTag: 'Alpha' },
    { prefix: 'cond ? <Alpha></Alpha> : <Beta', expectedTag: 'Beta' },
    { prefix: 'items.map((x) => <Row key={x}', expectedTag: 'Row' },
    { prefix: '[<Item>, <Item', expectedTag: 'Item' },
    { prefix: '<Comp show={a && b}', expectedTag: 'Comp' },
    { prefix: '<Comp show={a || b}', expectedTag: 'Comp' },
    { prefix: '<Comp label={"a}b" && c}', expectedTag: 'Comp' },
    { prefix: '<div title="a && b extends c"', expectedTag: 'div' }
  ];

  const targets = [
    { langId: 'typescript', uri: 'file:///workspace/src/App.tsx' },
    { langId: 'typescript', uri: { path: '/workspace/src/App.TSX' } },
    { langId: 'javascript', uri: { toString: () => 'file:///workspace/src/App.jsx?v=1' } }
  ];

  for (const target of targets) {
    for (const { prefix, expectedTag } of jsxCases) {
      const res = simulateTypeGreaterThan({ ...target, prefix });
      assert.equal(
        res.editsApplied.length,
        1,
        `expected auto-close for "${prefix}>" in ${target.langId}`
      );
      assert.equal(res.content, `${prefix}></${expectedTag}>`);
      assert.deepEqual(res.lastPosition, { lineNumber: 1, column: prefix.length + 2 });
    }
  }
});

test('html and xml models preserve auto-closing, void tag skipping, self-closing, and duplicate guards', () => {
  const htmlDiv = simulateTypeGreaterThan({
    langId: 'html',
    uri: undefined,
    prefix: '<div class="box"'
  });
  assert.equal(htmlDiv.content, '<div class="box"></div>');

  const xmlNote = simulateTypeGreaterThan({
    langId: 'xml',
    uri: undefined,
    prefix: '<note lang="en"'
  });
  assert.equal(xmlNote.content, '<note lang="en"></note>');

  const voidImg = simulateTypeGreaterThan({
    langId: 'html',
    uri: 'file:///workspace/index.html',
    prefix: '<img src="a.png"'
  });
  assert.equal(voidImg.editsApplied.length, 0);
  assert.equal(voidImg.content, '<img src="a.png">');

  const selfClosing = simulateTypeGreaterThan({
    langId: 'html',
    uri: 'file:///workspace/index.html',
    prefix: '<div /'
  });
  assert.equal(selfClosing.editsApplied.length, 0);
  assert.equal(selfClosing.content, '<div />');

  const duplicate = simulateTypeGreaterThan({
    langId: 'html',
    uri: 'file:///workspace/index.html',
    prefix: '<div',
    suffix: '</div>'
  });
  assert.equal(duplicate.editsApplied.length, 0);
  assert.equal(duplicate.content, '<div></div>');
});

console.log(`\nSummary: ${passed} passed, ${failures.length} failed.`);
if (failures.length > 0) {
  process.exitCode = 1;
}
