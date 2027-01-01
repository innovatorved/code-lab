#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Cross-File Search & Replace Verification Suite
 * Covers R2: Workspace-wide multi-file search and replace engine.
 * Follows 4-Tier Opaque-Box Methodology:
 *   - Tier 1: Feature Coverage (exact search, case, whole word, regex, glob filters, replace)
 *   - Tier 2: Boundary & Corner Cases (empty queries, invalid regex, capture groups, empty replace)
 *   - Tier 3: Cross-Feature Interactions (atomic multi-file replace & re-search verification)
 *   - Tier 4: Real-World Scenarios (large-scale symbol refactoring across modules)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');
const { getSearchEngine } = require('./helpers/modules.js');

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

// ── In-Memory Reference Search & Replace Engine ───────────────────────────────
// Conforms to interface contracts in PROJECT.md
function referenceSearchInFiles(files, options) {
  const query = options.query || '';
  if (!query) return { matches: [], totalMatches: 0, fileCount: 0 };

  const isCaseSensitive = Boolean(options.caseSensitive);
  const isWholeWord = Boolean(options.wholeWord);
  const isRegex = Boolean(options.regex);
  const includeGlob = options.include;
  const excludeGlob = options.exclude;

  let patternStr = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (isWholeWord) {
    patternStr = `\\b${patternStr}\\b`;
  }

  let regex;
  try {
    regex = new RegExp(patternStr, isCaseSensitive ? 'g' : 'gi');
  } catch (err) {
    return { matches: [], totalMatches: 0, fileCount: 0, error: err.message };
  }

  const matches = [];
  let totalMatches = 0;

  for (const [filePath, content] of Object.entries(files)) {
    if (includeGlob && !filePath.includes(includeGlob.replace(/\*/g, ''))) continue;
    if (excludeGlob && filePath.includes(excludeGlob.replace(/[!*]/g, ''))) continue;

    const fileMatches = [];
    const lines = content.split('\n');

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const lineText = lines[lineIndex];
      let m;
      regex.lastIndex = 0;
      while ((m = regex.exec(lineText)) !== null) {
        fileMatches.push({
          line: lineIndex + 1,
          col: m.index + 1,
          length: m[0].length,
          lineText
        });
        totalMatches++;
        if (!m[0].length) break;
      }
    }

    if (fileMatches.length > 0) {
      matches.push({
        file: filePath,
        matches: fileMatches
      });
    }
  }

  return { matches, totalMatches, fileCount: matches.length };
}

function referenceReplaceInFiles(files, options, replacement, targetFiles) {
  const searchRes = referenceSearchInFiles(files, options);
  const updatedFiles = { ...files };
  const filesAffected = [];
  let replacedCount = 0;

  for (const fileMatch of searchRes.matches) {
    if (targetFiles && !targetFiles.includes(fileMatch.file)) continue;

    const originalContent = files[fileMatch.file];
    const isCaseSensitive = Boolean(options.caseSensitive);
    const isWholeWord = Boolean(options.wholeWord);
    const isRegex = Boolean(options.regex);

    let patternStr = isRegex ? options.query : options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (isWholeWord) patternStr = `\\b${patternStr}\\b`;
    const regex = new RegExp(patternStr, isCaseSensitive ? 'g' : 'gi');

    let countInFile = 0;
    const newContent = originalContent.replace(regex, (...args) => {
      countInFile++;
      return typeof replacement === 'string' ? replacement : args[0];
    });

    if (countInFile > 0) {
      updatedFiles[fileMatch.file] = newContent;
      filesAffected.push(fileMatch.file);
      replacedCount += countInFile;
    }
  }

  return { updatedFiles, replacedCount, filesAffected };
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Cross-File Search & Replace Engine Suite (R2: Workbench UX)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  const engine = getSearchEngine();
  const searchInFiles =
    engine && engine.searchInFiles ? engine.searchInFiles : referenceSearchInFiles;
  const replaceInFiles =
    engine && engine.replaceInFiles ? engine.replaceInFiles : referenceReplaceInFiles;

  const sampleFiles = {
    'src/index.js': 'import { greet } from "./greet.js";\nconsole.log(greet("World"));\n',
    'src/greet.js': 'export function greet(name) {\n  return "Hello, " + name + "!";\n}\n',
    'src/utils/math.js':
      'export const add = (a, b) => a + b;\nexport const multiply = (a, b) => a * b;\n',
    'README.md': '# Welcome\nUse greet("Alice") to say hello.\n'
  };

  // ── Tier 1: Feature Coverage ──────────────────────────────────────────────
  console.log('── Tier 1: Feature Coverage ──');

  await test('T1.1: Exact match query finds all occurrences with file, line, and col', async () => {
    const res = searchInFiles(sampleFiles, { query: 'greet' });
    assert.equal(res.fileCount, 3, 'Must match across 3 files (index.js, greet.js, README.md)');
    assert.ok(res.totalMatches >= 4, 'Must find at least 4 occurrences of greet');

    const indexMatch = res.matches.find((m) => m.file === 'src/index.js');
    assert.ok(indexMatch);
    assert.equal(indexMatch.matches[0].line, 1);
  });

  await test('T1.2: Case sensitivity toggle (caseSensitive: true vs false)', async () => {
    const caseSensitive = searchInFiles(sampleFiles, { query: 'GREET', caseSensitive: true });
    assert.equal(
      caseSensitive.totalMatches,
      0,
      'Should find 0 matches for GREET when caseSensitive is true'
    );

    const caseInsensitive = searchInFiles(sampleFiles, { query: 'GREET', caseSensitive: false });
    assert.ok(
      caseInsensitive.totalMatches >= 4,
      'Should find occurrences when caseSensitive is false'
    );
  });

  await test('T1.3: Whole word matching (wholeWord: true)', async () => {
    const testFiles = {
      'test.js': 'const cat = 1;\nconst concatenate = 2;\nconst bobcat = 3;'
    };
    const wholeWordRes = searchInFiles(testFiles, { query: 'cat', wholeWord: true });
    assert.equal(
      wholeWordRes.totalMatches,
      1,
      'wholeWord: true should only match standalone "cat"'
    );

    const partWordRes = searchInFiles(testFiles, { query: 'cat', wholeWord: false });
    assert.equal(
      partWordRes.totalMatches,
      3,
      'wholeWord: false should match cat, concatenate, and bobcat'
    );
  });

  await test('T1.4: Regular expression search (regex: true)', async () => {
    const regexRes = searchInFiles(sampleFiles, { query: 'export (function|const)', regex: true });
    assert.ok(regexRes.totalMatches >= 3, 'Regex should match export function and export const');
    assert.equal(regexRes.fileCount, 2);
  });

  await test('T1.5: File include glob filter', async () => {
    const res = searchInFiles(sampleFiles, { query: 'greet', include: 'greet.js' });
    assert.equal(res.fileCount, 1, 'Should only search in matched include glob file');
    assert.equal(res.matches[0].file, 'src/greet.js');
  });

  await test('T1.6: Atomic replaceInFiles replaces occurrences and reports statistics', async () => {
    const replaceRes = replaceInFiles(sampleFiles, { query: 'greet' }, 'salute');
    assert.ok(replaceRes.replacedCount >= 4, 'Should count replaced instances');
    assert.ok(replaceRes.filesAffected.includes('src/index.js'));
    assert.ok(replaceRes.filesAffected.includes('src/greet.js'));
    assert.ok(replaceRes.updatedFiles['src/index.js'].includes('salute'));
    assert.ok(!replaceRes.updatedFiles['src/index.js'].includes('greet'));
  });

  // ── Tier 2: Boundary & Corner Cases ───────────────────────────────────────
  console.log('── Tier 2: Boundary & Corner Cases ──');

  await test('T2.1: Empty query returns 0 matches without crashing', async () => {
    const res = searchInFiles(sampleFiles, { query: '' });
    assert.equal(res.totalMatches, 0);
    assert.equal(res.matches.length, 0);
  });

  await test('T2.2: Invalid regex handles cleanly without unhandled exception', async () => {
    const res = searchInFiles(sampleFiles, { query: '[a-z(', regex: true });
    assert.ok(res.totalMatches === 0 || res.error, 'Invalid regex handled gracefully');
  });

  await test('T2.3: Replacement with empty string performs clean deletion', async () => {
    const files = { 'a.js': 'const removeMe = 1;' };
    const res = replaceInFiles(files, { query: 'removeMe' }, '');
    assert.equal(res.updatedFiles['a.js'], 'const  = 1;');
    assert.equal(res.replacedCount, 1);
  });

  await test('T2.4: targetFiles restricts replacement to specific subset', async () => {
    const res = replaceInFiles(sampleFiles, { query: 'greet' }, 'sayHi', ['src/index.js']);
    assert.equal(res.filesAffected.length, 1);
    assert.equal(res.filesAffected[0], 'src/index.js');
    assert.ok(
      res.updatedFiles['src/greet.js'].includes('greet'),
      'src/greet.js should remain untouched'
    );
  });

  // ── Tier 3: Cross-Feature Interactions ───────────────────────────────────
  console.log('── Tier 3: Cross-Feature Interactions ──');

  await test('T3.1: Replace and verify idempotence (search again yields 0 results)', async () => {
    const targetQuery = 'CodeLabTargetSymbol';
    const initialFiles = {
      'file1.js': 'const CodeLabTargetSymbol = 100;',
      'file2.js': 'console.log(CodeLabTargetSymbol);'
    };

    const firstSearch = searchInFiles(initialFiles, { query: targetQuery });
    assert.equal(firstSearch.totalMatches, 2);

    const replaced = replaceInFiles(initialFiles, { query: targetQuery }, 'ReplacedSymbol');
    const secondSearch = searchInFiles(replaced.updatedFiles, { query: targetQuery });
    assert.equal(
      secondSearch.totalMatches,
      0,
      'Original symbol must no longer exist after replacement'
    );

    const verifyNew = searchInFiles(replaced.updatedFiles, { query: 'ReplacedSymbol' });
    assert.equal(verifyNew.totalMatches, 2, 'New symbol must be found in both files');
  });

  // ── Tier 4: Real-World Scenarios ──────────────────────────────────────────
  console.log('── Tier 4: Real-World Scenarios ──');

  await test('T4.1: Workspace symbol renaming scenario across 10 files', async () => {
    const workspace = {};
    for (let i = 1; i <= 10; i++) {
      workspace[`src/module_${i}.js`] =
        `import { legacyApi } from "./api.js";\nexport const doJob${i} = () => legacyApi(${i});\n`;
    }
    workspace['src/api.js'] = 'export const legacyApi = (v) => v * 10;\n';

    const searchResult = searchInFiles(workspace, { query: 'legacyApi', wholeWord: true });
    assert.equal(searchResult.totalMatches, 21);
    assert.equal(searchResult.fileCount, 11);

    const refactored = replaceInFiles(
      workspace,
      { query: 'legacyApi', wholeWord: true },
      'modernApi'
    );
    assert.equal(refactored.replacedCount, 21);
    assert.equal(refactored.filesAffected.length, 11);

    for (const [filePath, content] of Object.entries(refactored.updatedFiles)) {
      assert.ok(content.includes('modernApi'), `${filePath} must contain modernApi`);
      assert.ok(!content.includes('legacyApi'), `${filePath} must not contain legacyApi`);
    }
  });

  // ── Tier 5: Linear-Time Glob Matching & ReDoS Regressions ─────────────────
  console.log('── Tier 5: Linear-Time Glob Matching & ReDoS Regressions ──');

  const CodeLab = loader.loadCodeLab();
  const Modular = loader.modular;
  const WorkbenchClass = CodeLab.CodeLabWorkbench || CodeLab.Workbench;
  const matchesGlob = engine.matchesGlob;

  const makeFakeWorkbench = (excludePatterns) => {
    const wb = Object.create(WorkbenchClass.prototype);
    wb.configuration = {
      get(key, fallback) {
        if (key === 'files.exclude') return excludePatterns;
        return fallback;
      }
    };
    return wb;
  };

  const deepPath = 'a/'.repeat(24) + 'b';
  const repeatedGlobstar = '**/'.repeat(12) + 'nomatch';
  const nonAdjacentGlobstar = '**/a'.repeat(16) + '/nomatch';
  const repeatedStars = '*a'.repeat(20) + 'b';
  const longA = 'a'.repeat(40) + 'c';
  const oversizedPattern = '**/'.repeat(1000) + 'nomatch';

  await test('T5.1: matchesGlob handles pathological repeated **/ and * globs in <50ms', async () => {
    const t0 = performance.now();
    assert.equal(matchesGlob(deepPath, repeatedGlobstar), false);
    assert.equal(matchesGlob(deepPath, nonAdjacentGlobstar), false);
    assert.equal(matchesGlob(longA, repeatedStars), false);
    assert.equal(matchesGlob(deepPath, oversizedPattern), false);
    const dt = performance.now() - t0;
    assert.ok(dt < 50, `Expected <50ms, took ${dt.toFixed(2)}ms`);
  });

  await test('T5.2: searchInFiles with pathological repeated **/ exclude completes in <50ms', async () => {
    const t0 = performance.now();
    const res = searchInFiles(
      { [deepPath]: 'hello\n' },
      { query: 'hello', exclude: [repeatedGlobstar, nonAdjacentGlobstar, oversizedPattern] }
    );
    const dt = performance.now() - t0;
    assert.equal(res.totalMatches, 1);
    assert.equal(res.fileCount, 1);
    assert.ok(dt < 50, `Expected <50ms, took ${dt.toFixed(2)}ms`);
  });

  await test('T5.3: replaceInFiles with pathological repeated **/ exclude completes in <50ms', async () => {
    const t0 = performance.now();
    const res = replaceInFiles(
      { [deepPath]: 'hello world\n' },
      { query: 'hello', exclude: [repeatedGlobstar, nonAdjacentGlobstar] },
      'hi'
    );
    const dt = performance.now() - t0;
    assert.equal(res.replacedCount, 1);
    assert.equal(res.updatedFiles[deepPath], 'hi world\n');
    assert.ok(dt < 50, `Expected <50ms, took ${dt.toFixed(2)}ms`);
  });

  await test('T5.4: workbench _isPathExcluded and _globToRegExp handle pathological globs in <50ms', async () => {
    const wb = makeFakeWorkbench([
      repeatedGlobstar,
      nonAdjacentGlobstar,
      repeatedStars,
      oversizedPattern
    ]);
    const t0 = performance.now();
    assert.equal(wb._isPathExcluded(deepPath), false);
    assert.equal(wb._isPathExcluded(longA), false);

    const reCollapsed = wb._globToRegExp(repeatedGlobstar);
    assert.ok(reCollapsed instanceof RegExp);
    assert.equal(reCollapsed.test(deepPath), false);

    const reCapped = wb._globToRegExp(nonAdjacentGlobstar);
    assert.ok(reCapped instanceof RegExp);
    assert.equal(reCapped.test(deepPath), false);

    const reOversized = wb._globToRegExp(oversizedPattern);
    assert.ok(reOversized instanceof RegExp);
    assert.equal(reOversized.test(deepPath), false);

    const dt = performance.now() - t0;
    assert.ok(dt < 50, `Expected <50ms, took ${dt.toFixed(2)}ms`);
  });

  await test('T5.5: @code-lab/core matchesGlob, globToRegExp, and rankWorkspaceFiles handle pathological globs in <50ms', async () => {
    const t0 = performance.now();
    assert.equal(Modular.matchesGlob(deepPath, repeatedGlobstar), false);
    assert.equal(Modular.matchesGlob(deepPath, nonAdjacentGlobstar), false);
    assert.equal(Modular.matchesGlob(longA, repeatedStars), false);
    assert.equal(Modular.matchesGlob(deepPath, oversizedPattern), false);

    const reCollapsed = Modular.globToRegExp(repeatedGlobstar);
    assert.ok(reCollapsed instanceof RegExp);
    assert.equal(reCollapsed.test(deepPath), false);

    const reCapped = Modular.globToRegExp(nonAdjacentGlobstar);
    assert.ok(reCapped instanceof RegExp);
    assert.equal(reCapped.test(deepPath), false);

    const ranked = Modular.rankWorkspaceFiles([deepPath, 'src/index.ts'], '', [
      repeatedGlobstar,
      nonAdjacentGlobstar
    ]);
    assert.deepEqual(ranked, [deepPath, 'src/index.ts']);

    const dt = performance.now() - t0;
    assert.ok(dt < 50, `Expected <50ms, took ${dt.toFixed(2)}ms`);
  });

  await test('T5.6: Standard globs, comma-separated patterns, basename and substring fallbacks keep identical semantics', async () => {
    assert.equal(matchesGlob('src/app.ts', '*.ts'), true);
    assert.equal(matchesGlob('src/app.js', '*.ts'), false);
    assert.equal(matchesGlob('src/nested/app.js', '**/*.js'), true);
    assert.equal(matchesGlob('app.js', '**/*.js'), true);
    assert.equal(matchesGlob('a/b', 'a/**/b'), true);
    assert.equal(matchesGlob('a/x/y/b', 'a/**/b'), true);
    assert.equal(matchesGlob('a/x/y/c', 'a/**/b'), false);
    assert.equal(matchesGlob('src/foo1.ts', 'src/foo?.ts'), true);
    assert.equal(matchesGlob('src/foo/.ts', 'src/foo?.ts'), false);
    assert.equal(matchesGlob('src/app.ts', '*.ts, *.js'), true);
    assert.equal(matchesGlob('src/app.js', '*.ts, *.js'), true);
    assert.equal(matchesGlob('src/app.py', '*.ts, *.js'), false);
    assert.equal(matchesGlob('src/greet.js', 'greet.js'), true);
    assert.equal(matchesGlob('src/app.ts', ''), true);

    assert.equal(Modular.matchesGlob('app.ts', '*.ts'), true);
    assert.equal(Modular.matchesGlob('src/app.ts', '*.ts'), false);
    assert.equal(Modular.matchesGlob('src/nested/app.js', '**/*.js'), true);
    assert.equal(Modular.matchesGlob('a/b', 'a/**/b'), true);
    assert.equal(Modular.matchesGlob('a/x/y/b', 'a/**/b'), true);
    assert.equal(Modular.matchesGlob('src/foo1.ts', 'src/foo?.ts'), true);
    assert.equal(Modular.matchesGlob('src/foo/.ts', 'src/foo?.ts'), false);
  });

  await test('T5.7: Leading ./ and /, trailing slashes, empty patterns, and regex metacharacters', async () => {
    assert.equal(matchesGlob('./src/app.ts', '/src/*.ts'), true);
    assert.equal(matchesGlob('/src/app.ts', './src/*.ts'), true);
    assert.equal(Modular.matchesGlob('./src/app.ts', '/src/*.ts'), true);
    assert.equal(Modular.matchesGlob('/src/app.ts', './src/*.ts'), true);
    assert.equal(Modular.matchesGlob('', ''), true);
    assert.equal(Modular.matchesGlob('src/app.ts', ''), false);

    const wb = makeFakeWorkbench([
      './build/',
      '**/build-cache/**',
      '*.secret',
      'src/file(1).ts',
      'src/array[0].*'
    ]);
    assert.equal(wb._isPathExcluded('build'), true);
    assert.equal(wb._isPathExcluded('build/out.js'), true);
    assert.equal(wb._isPathExcluded('./build/nested/out.js'), true);
    assert.equal(wb._isPathExcluded('packages/a/build-cache/item.js'), true);
    assert.equal(wb._isPathExcluded('src/config.secret'), true);
    assert.equal(wb._isPathExcluded('src/index.ts'), false);
    assert.equal(wb._isPathExcluded('.git/HEAD'), true);
    assert.equal(wb._isPathExcluded('src/file(1).ts'), true);
    assert.equal(wb._isPathExcluded('src/file1.ts'), false);
    assert.equal(wb._isPathExcluded('src/array[0].js'), true);
    assert.equal(wb._isPathExcluded('src/array0.js'), false);

    const specialPaths = [
      'src/app+v1.ts',
      'src/file(1).ts',
      'src/array[0].ts',
      'src/price$100.ts',
      'src/caret^top.ts',
      'src/braces{a|b}.ts'
    ];
    for (const p of specialPaths) {
      assert.equal(matchesGlob(p, 'src/*.ts'), true);
      assert.equal(matchesGlob(p, p), true);
      assert.equal(Modular.matchesGlob(p, p), true);
      assert.equal(Modular.matchesGlob(p, `**/${p.split('/').pop()}`), true);
    }
    assert.equal(matchesGlob('src/appXv1.ts', 'src/app+v1*.ts'), false);
    assert.equal(Modular.matchesGlob('src/appXv1.ts', 'src/app+v1*.ts'), false);
    assert.equal(Modular.matchesGlob('src/file1.ts', 'src/file(1)*.ts'), false);
    assert.equal(Modular.matchesGlob('src/array0.ts', 'src/array[0]*.ts'), false);
    assert.equal(Modular.matchesGlob('src/price100.ts', 'src/price$100*.ts'), false);
  });

  // ── Tier 6: Transactional Multi-File Undo, Inline Previews & Sidebar UX ──
  console.log('── Tier 6: Transactional Multi-File Undo, Inline Previews & Sidebar UX ──');

  const { doc, DOMEvent } = require('./helpers/mock-dom.js');
  const applyPreserveCase = engine.applyPreserveCase;
  const computeMatchReplacement = engine.computeMatchReplacement;

  function mountSearchWorkbench(files, extraOpts = {}) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const wb = CodeLab.create(host, {
      labId: `search-tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      persistState: false,
      files,
      ...extraOpts
    });
    wb.setSidebarView('search');
    return {
      host,
      wb,
      cleanup() {
        try {
          wb.destroy();
        } catch (_err) {
          void _err;
        }
        if (host.parentNode) host.parentNode.removeChild(host);
      }
    };
  }

  await test('T6.1: applyPreserveCase and computeMatchReplacement handle UPPER, lower, Title, camelCase, PascalCase, and regex groups', async () => {
    assert.equal(applyPreserveCase('FOO', 'bar'), 'BAR');
    assert.equal(applyPreserveCase('USER_NAME', 'account_name'), 'ACCOUNT_NAME');
    assert.equal(applyPreserveCase('foo', 'Bar'), 'bar');
    assert.equal(applyPreserveCase('Foo', 'bar'), 'Bar');
    assert.equal(applyPreserveCase('Foo', 'BAR'), 'Bar');
    assert.equal(applyPreserveCase('userName', 'accountName'), 'accountName');
    assert.equal(applyPreserveCase('userName', 'AccountName'), 'accountName');
    assert.equal(applyPreserveCase('UserName', 'accountName'), 'AccountName');
    assert.equal(applyPreserveCase('UserName', 'AccountName'), 'AccountName');
    assert.equal(applyPreserveCase('UserName', 'account'), 'Account');

    // Regex capture group + preserveCase consistency between preview and replaceInFiles
    const preview1 = computeMatchReplacement('UserName', '(user)(name)', '$1Id', {
      regex: true,
      caseSensitive: false,
      preserveCase: true
    });
    assert.equal(preview1, 'UserId');

    const files = {
      'a.js': 'const userName = 1;\nclass UserName {}\nconst USERNAME = 2;\n'
    };
    const replaced = replaceInFiles(
      files,
      { query: 'userName', caseSensitive: false, preserveCase: true },
      'accountName'
    );
    assert.equal(
      replaced.updatedFiles['a.js'],
      'const accountName = 1;\nclass AccountName {}\nconst ACCOUNTNAME = 2;\n'
    );
  });

  await test('T6.2: Typing in #cl-search-replace-input renders live inline diff previews respecting regex and Preserve Case without writing files', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const userName = 1;\nclass UserName {}\n'
    });
    try {
      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      const preserveBtn = host.querySelector('[data-cl-search-opt="preserveCase"]');
      assert.ok(searchInput && replaceInput && preserveBtn);

      searchInput.value = 'userName';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(host.querySelectorAll('.codelab-search-replace-old').length, 0);
      assert.equal(host.querySelectorAll('.codelab-search-highlight').length, 2);

      // Typing replacement text immediately shows inline diff previews
      replaceInput.value = 'accountName';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      const olds = host.querySelectorAll('.codelab-search-replace-old');
      const news = host.querySelectorAll('.codelab-search-replace-new');
      assert.equal(olds.length, 2);
      assert.equal(news.length, 2);
      assert.equal(olds[0].textContent, 'userName');
      assert.equal(news[0].textContent, 'accountName');
      assert.equal(olds[1].textContent, 'UserName');
      assert.equal(news[1].textContent, 'accountName');

      // Enabling Preserve Case adapts inline preview for UserName -> AccountName
      preserveBtn.click();
      const newsAfterPreserve = host.querySelectorAll('.codelab-search-replace-new');
      assert.equal(newsAfterPreserve[0].textContent, 'accountName');
      assert.equal(newsAfterPreserve[1].textContent, 'AccountName');

      // Files must remain unmodified during preview
      assert.equal(wb.getFile('a.js'), 'const userName = 1;\nclass UserName {}\n');
    } finally {
      cleanup();
    }
  });

  await test('T6.3: Collapsible file groups and dismissing files/matches exclude them from Replace All and Replace File', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const token = 1;\nconst token = 2;\n',
      'b.js': 'const token = 3;\n'
    });
    try {
      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      searchInput.value = 'token';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      replaceInput.value = 'secret';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));

      // Collapse a.js group
      const toggleBtn = host.querySelector(
        '[data-cl-action="search-toggle-group"][data-cl-search-group-file="a.js"]'
      );
      assert.ok(toggleBtn);
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
      toggleBtn.click();
      const collapsedGroup = host.querySelector(
        '.codelab-search-group[data-search-group-file="a.js"]'
      );
      assert.ok(collapsedGroup.classList.contains('is-collapsed'));
      assert.equal(
        host
          .querySelector('[data-cl-action="search-toggle-group"][data-cl-search-group-file="a.js"]')
          .getAttribute('aria-expanded'),
        'false'
      );
      // Expand again
      host
        .querySelector('[data-cl-action="search-toggle-group"][data-cl-search-group-file="a.js"]')
        .click();

      // Dismiss file b.js and dismiss line 1 match in a.js
      host
        .querySelector('[data-cl-action="search-dismiss-file"][data-cl-search-target-file="b.js"]')
        .click();
      host
        .querySelector(
          '[data-cl-action="search-dismiss-match"][data-cl-search-target-file="a.js"][data-cl-search-line="1"]'
        )
        .click();

      assert.equal(host.querySelectorAll('.codelab-search-group').length, 1);
      assert.equal(host.querySelectorAll('.codelab-search-match').length, 1);
      assert.ok(host.querySelector('[data-cl-action="search-clear-dismissed"]'));

      // Replace All should only replace the remaining match (a.js line 2)
      host.querySelector('[data-cl-action="search-replace-all"]').click();
      const dlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
      assert.ok(dlg);
      assert.match(dlg.textContent, /1 match across 1 file/);
      assert.doesNotMatch(dlg.textContent, /cannot be undone/i);
      host.querySelector('#cl-modal-slot #cl-replace-all-confirm-btn').click();

      assert.equal(wb.getFile('a.js'), 'const token = 1;\nconst secret = 2;\n');
      assert.equal(wb.getFile('b.js'), 'const token = 3;\n');

      // Restore dismissed items
      host.querySelector('[data-cl-action="search-clear-dismissed"]').click();
      assert.equal(host.querySelectorAll('.codelab-search-group').length, 2);
    } finally {
      cleanup();
    }
  });

  await test('T6.4: Search Only in Open Editors restricts results and replacements to openTabs', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'open.js': 'const target = 1;\n',
      'closed.js': 'const target = 2;\n'
    });
    try {
      wb.openTabs = ['open.js'];
      wb.activeFile = 'open.js';

      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      const openEditorsBtn = host.querySelector('[data-cl-search-opt="openEditorsOnly"]');
      assert.ok(openEditorsBtn);

      searchInput.value = 'target';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(host.querySelectorAll('.codelab-search-group').length, 2);

      openEditorsBtn.click();
      assert.equal(host.querySelectorAll('.codelab-search-group').length, 1);
      assert.ok(host.querySelector('.codelab-search-group[data-search-group-file="open.js"]'));

      replaceInput.value = 'updated';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      host.querySelector('[data-cl-action="search-replace-all"]').click();
      host.querySelector('#cl-modal-slot #cl-replace-all-confirm-btn').click();

      assert.equal(wb.getFile('open.js'), 'const updated = 1;\n');
      assert.equal(wb.getFile('closed.js'), 'const target = 2;\n');
    } finally {
      cleanup();
    }
  });

  await test('T6.5: Clicking a match focuses it so Replace modifies the selected match and advances focus', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const foo = 1;\nconst foo = 2;\n',
      'b.js': 'const foo = 3;\n'
    });
    try {
      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      searchInput.value = 'foo';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      replaceInput.value = 'bar';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));

      // Click the 2nd match (a.js line 2)
      const secondJump = host.querySelector(
        '[data-cl-search-file="a.js"][data-cl-search-line="2"]'
      );
      assert.ok(secondJump);
      secondJump.click();
      assert.equal(secondJump.getAttribute('aria-current'), 'true');

      // Click Replace (search-replace-one) -> should replace a.js line 2, NOT line 1
      host.querySelector('[data-cl-action="search-replace-one"]').click();
      assert.equal(wb.getFile('a.js'), 'const foo = 1;\nconst bar = 2;\n');
      assert.equal(wb.getFile('b.js'), 'const foo = 3;\n');

      // Focus should advance to the next match (b.js line 1)
      assert.deepEqual(wb._searchState.activeMatch, { file: 'b.js', line: 1, col: 7 });

      // Clicking Replace again modifies b.js line 1
      host.querySelector('[data-cl-action="search-replace-one"]').click();
      assert.equal(wb.getFile('b.js'), 'const bar = 3;\n');
      assert.equal(wb.getFile('a.js'), 'const foo = 1;\nconst bar = 2;\n');
    } finally {
      cleanup();
    }
  });

  await test('T6.6: Open Monaco models use pushEditOperations + pushUndoStop (never setValue) and sync VFS/fallback editor', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'open.js': 'const alpha = 1;\n',
      'closed.js': 'const alpha = 2;\n'
    });
    try {
      let setValueCalls = 0;
      let pushUndoStopCalls = 0;
      const editOps = [];
      let modelVal = 'const alpha = 1;\n';
      const mockModel = {
        getValue() {
          return modelVal;
        },
        setValue(v) {
          setValueCalls++;
          modelVal = v;
        },
        getFullModelRange() {
          return { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 1 };
        },
        pushUndoStop() {
          pushUndoStopCalls++;
        },
        pushEditOperations(_sel, edits) {
          editOps.push(...edits);
          if (edits[0]) modelVal = edits[0].text;
          return null;
        }
      };
      wb.models.set('open.js', mockModel);

      const res = wb.replaceInWorkspace({ query: 'alpha', replacement: 'beta' });
      assert.equal(res.replacedCount, 2);
      assert.equal(
        setValueCalls,
        0,
        'm.setValue must NOT be called when pushEditOperations exists'
      );
      assert.ok(pushUndoStopCalls >= 2, 'pushUndoStop must bracket pushEditOperations');
      assert.equal(editOps.length, 1);
      assert.equal(modelVal, 'const beta = 1;\n');
      assert.equal(wb.getFile('closed.js'), 'const beta = 2;\n');

      // Undo via transaction also uses pushEditOperations (still 0 setValue calls)
      const undoRes = wb.undoLastReplace();
      assert.equal(undoRes.undone, true);
      assert.equal(setValueCalls, 0);
      assert.equal(editOps.length, 2);
      assert.equal(modelVal, 'const alpha = 1;\n');
      assert.equal(wb.getFile('open.js'), 'const alpha = 1;\n');
      assert.equal(wb.getFile('closed.js'), 'const alpha = 2;\n');
    } finally {
      cleanup();
    }
  });

  await test('T6.7: Transactional undo via toast button & Command Palette, stack cap at 20, and clear on setFiles', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const x = 1;\n',
      'b.js': 'const x = 2;\n'
    });
    try {
      wb._searchState.query = 'const x';
      wb._searchState.replaceText = 'let y';
      wb._renderSearchSidebarResults();

      host.querySelector('[data-cl-action="search-replace-all"]').click();
      host.querySelector('#cl-modal-slot #cl-replace-all-confirm-btn').click();
      assert.equal(wb.getFile('a.js'), 'let y = 1;\n');
      assert.equal(wb.getFile('b.js'), 'let y = 2;\n');

      // Click Undo Replace inside the completion toast
      const undoBtn = host.querySelector('#cl-toast-container [data-cl-toast-action="true"]');
      assert.ok(undoBtn, 'Completion toast must render an Undo Replace action button');
      assert.match(undoBtn.textContent, /Undo Replace/);
      undoBtn.click();
      assert.equal(wb.getFile('a.js'), 'const x = 1;\n');
      assert.equal(wb.getFile('b.js'), 'const x = 2;\n');

      // Command palette command also undoes replacement
      wb.replaceInWorkspace({ query: 'const x', replacement: 'var z' });
      assert.equal(wb.getFile('a.js'), 'var z = 1;\n');
      if (wb.commands && typeof wb.commands.executeCommand === 'function') {
        await wb.commands.executeCommand('search.action.undoReplace');
      } else {
        wb.undoLastReplace();
      }
      assert.equal(wb.getFile('a.js'), 'const x = 1;\n');
      assert.equal(wb.getFile('b.js'), 'const x = 2;\n');

      // Stack cap at 20
      for (let i = 0; i < 25; i++) {
        wb.replaceInWorkspace({
          query: i === 0 ? 'const x' : `v${i - 1}`,
          replacement: `v${i}`
        });
      }
      assert.equal(wb._replaceUndoStack.length, 20, 'Undo stack must be capped at 20 transactions');

      // Loading a new workspace clears the undo stack
      wb.setFiles({ 'fresh.js': 'console.log("fresh");\n' });
      assert.equal(wb._replaceUndoStack.length, 0, 'setFiles must clear stale undo transactions');
    } finally {
      cleanup();
    }
  });

  await test('T6.8: Manual edit conflict prompts user to revert unchanged only or force restore all', async () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const item = 1;\n',
      'b.js': 'const item = 2;\n'
    });
    try {
      // 1. Conflict -> Revert Unchanged Only preserves manual edit in a.js and restores b.js
      wb.replaceInWorkspace({ query: 'item', replacement: 'entry' });
      wb.files['a.js'] = 'const entry = 1; // manual edit\n';

      const res1 = wb.undoLastReplace();
      assert.equal(res1.conflict, true);
      assert.deepEqual(res1.conflictedFiles, ['a.js']);
      assert.deepEqual(res1.unchangedFiles, ['b.js']);

      const dlg1 = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
      assert.ok(dlg1, 'Conflict modal must open when a file was manually edited');
      assert.match(dlg1.textContent, /a\.js/);
      const revertUnchangedBtn = dlg1.querySelector('#cl-undo-replace-unchanged-btn');
      assert.ok(revertUnchangedBtn);
      revertUnchangedBtn.click();

      assert.equal(wb.getFile('a.js'), 'const entry = 1; // manual edit\n');
      assert.equal(wb.getFile('b.js'), 'const item = 2;\n');

      // 2. Conflict -> Force Restore All overwrites manual edit when user explicitly chooses it
      wb.replaceInWorkspace({ query: 'const', replacement: 'let' });
      wb.files['a.js'] = 'let entry = 1; // another manual edit\n';

      const res2 = wb.undoLastReplace();
      assert.equal(res2.conflict, true);
      const forceBtn = host.querySelector('#cl-modal-slot #cl-undo-replace-force-btn');
      assert.ok(forceBtn);
      forceBtn.click();

      assert.equal(wb.getFile('a.js'), 'const entry = 1; // manual edit\n');
      assert.equal(wb.getFile('b.js'), 'const item = 2;\n');
    } finally {
      cleanup();
    }
  });

  console.log('── Tier 7: Search Worker Offloading, Incremental Delta Sync & Main-Thread Cache ──');

  await test('T7.1: Pre-compiled globs, Set targetFiles, and whole-file pre-check preserve exact regex/anchor/lookbehind semantics', () => {
    const files = {
      'src/a.ts': 'header\nconst alpha = 1;\nfooter',
      'src/b.js': 'const ALPHA = 2;\nbar',
      'docs/c.md': 'const alpha = 3;\n'
    };
    const anchored = searchInFiles(files, {
      query: '^const alpha',
      regex: true,
      caseSensitive: true,
      include: '*.ts, *.js',
      exclude: 'docs/**'
    });
    assert.equal(anchored.totalMatches, 1);
    assert.equal(anchored.matches[0].file, 'src/a.ts');
    assert.equal(anchored.matches[0].matches[0].line, 2);

    const lookbehind = searchInFiles(files, {
      query: '(?<!\\n)const',
      regex: true,
      targetFiles: ['src/a.ts', 'src/b.js']
    });
    assert.equal(lookbehind.totalMatches, 2);
  });

  await test('T7.2: Sidebar replace preview, preserveCase, collapse, dismiss, and restore reuse cached raw results without re-scanning', () => {
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const token = 1;\nconst token = 2;\n',
      'b.js': 'const token = 3;\n'
    });
    try {
      let searchCalls = 0;
      const origSearch = wb.searchWorkspace.bind(wb);
      wb.searchWorkspace = (...args) => {
        searchCalls++;
        return origSearch(...args);
      };

      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      searchInput.value = 'token';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(searchCalls, 1, 'initial query executes searchWorkspace once');

      replaceInput.value = 'secret';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(searchCalls, 1, 'typing replace text must reuse cached raw result');

      host.querySelector('[data-cl-search-opt="preserveCase"]').click();
      assert.equal(searchCalls, 1, 'toggling preserveCase must reuse cached raw result');

      host
        .querySelector('[data-cl-action="search-toggle-group"][data-cl-search-group-file="a.js"]')
        .click();
      assert.equal(searchCalls, 1, 'collapsing group must reuse cached raw result');

      host
        .querySelector('[data-cl-action="search-dismiss-file"][data-cl-search-target-file="b.js"]')
        .click();
      assert.equal(searchCalls, 1, 'dismissing file must reuse cached raw result');

      host
        .querySelector(
          '[data-cl-action="search-dismiss-match"][data-cl-search-target-file="a.js"][data-cl-search-line="1"]'
        )
        .click();
      assert.equal(searchCalls, 1, 'dismissing match must reuse cached raw result');

      host.querySelector('[data-cl-action="search-clear-dismissed"]').click();
      assert.equal(searchCalls, 1, 'restoring dismissed items must reuse cached raw result');
      assert.equal(host.querySelectorAll('.codelab-search-group').length, 2);
    } finally {
      cleanup();
    }
  });

  await test('T7.3: Search Worker controller handles lazy init, incremental deltas, monotonic cancellation, UI cache, dispose, and CSP fallback', () => {
    const origWorker = globalThis.Worker;
    const origBlob = globalThis.Blob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    const spawned = [];
    const revokedUrls = [];
    let throwOnConstruct = false;

    class MockWorker {
      constructor(url) {
        if (throwOnConstruct) throw new Error('CSP blocked blob worker');
        this.url = url;
        this.messages = [];
        this.terminated = false;
        this.onmessage = null;
        this.onerror = null;
        spawned.push(this);
      }
      postMessage(msg) {
        this.messages.push(msg);
      }
      terminate() {
        this.terminated = true;
      }
      emitResult(requestId, result) {
        if (typeof this.onmessage === 'function') {
          this.onmessage({ data: { type: 'result', requestId, result } });
        }
      }
    }

    globalThis.Worker = MockWorker;
    globalThis.Blob = class MockBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts && opts.type;
      }
    };
    URL.createObjectURL = () => 'blob:mock-search-worker';
    URL.revokeObjectURL = (u) => revokedUrls.push(u);

    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const alpha = 1;\n',
      'b.js': 'const beta = 2;\n'
    });
    wb._allowSearchWorkerInNonBrowser = true;
    try {
      // Lazy: no worker before first search
      assert.equal(spawned.length, 0, 'worker must not spawn before first search');

      const searchInput = host.querySelector('#cl-search-input');
      searchInput.value = 'alpha';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(spawned.length, 1, 'worker spawns lazily on first search');
      const w = spawned[0];
      assert.equal(w.messages[0].type, 'init');
      assert.equal(w.messages[1].type, 'search');
      const req1 = w.messages[1].requestId;

      // Rapid second query supersedes first
      searchInput.value = 'beta';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(w.messages[2].type, 'search');
      const req2 = w.messages[2].requestId;
      assert.ok(req2 > req1, 'requestId must increase monotonically');

      // Deliver newer response first, then stale out-of-order response
      w.emitResult(req2, searchInFiles(wb.files, { query: 'beta' }));
      assert.ok(host.querySelector('#cl-search-results').textContent.includes('b.js'));
      w.emitResult(req1, searchInFiles(wb.files, { query: 'alpha' }));
      assert.ok(
        host.querySelector('#cl-search-results').textContent.includes('b.js'),
        'stale worker response must be discarded'
      );
      assert.ok(!host.querySelector('#cl-search-results').textContent.includes('a.js'));

      // UI-only actions must not post to worker
      const msgCountBeforeUi = w.messages.length;
      const replaceInput = host.querySelector('#cl-search-replace-input');
      replaceInput.value = 'gamma';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      host
        .querySelector('[data-cl-action="search-toggle-group"][data-cl-search-group-file="b.js"]')
        .click();
      host
        .querySelector('[data-cl-action="search-dismiss-file"][data-cl-search-target-file="b.js"]')
        .click();
      host.querySelector('[data-cl-action="search-clear-dismissed"]').click();
      assert.equal(
        w.messages.length,
        msgCountBeforeUi,
        'UI-only interactions must post 0 worker messages'
      );

      // Incremental file delta on create/delete
      wb.createFile('c.js', 'const beta = 3;\n');
      const createDelta = w.messages[w.messages.length - 1];
      assert.equal(createDelta.type, 'delta');
      assert.deepEqual(createDelta.set, [['c.js', 'const beta = 3;\n']]);

      wb.deleteFile('c.js');
      const deleteDelta = w.messages[w.messages.length - 1];
      assert.equal(deleteDelta.type, 'delta');
      assert.deepEqual(deleteDelta.del, ['c.js']);

      // Destroy terminates worker and revokes object URL
      cleanup();
      assert.equal(w.terminated, true, 'destroy() must terminate search worker');
      assert.deepEqual(revokedUrls, ['blob:mock-search-worker']);

      // CSP constructor failure falls back to synchronous search
      throwOnConstruct = true;
      const mounted2 = mountSearchWorkbench({ 'x.js': 'const cspFallback = 1;\n' });
      mounted2.wb._allowSearchWorkerInNonBrowser = true;
      try {
        const inp2 = mounted2.host.querySelector('#cl-search-input');
        inp2.value = 'cspFallback';
        inp2.dispatchEvent(new DOMEvent('input', { bubbles: true }));
        assert.ok(
          mounted2.host.querySelector('#cl-search-results').textContent.includes('x.js'),
          'CSP Worker failure must fall back synchronously'
        );
      } finally {
        mounted2.cleanup();
      }
    } finally {
      globalThis.Worker = origWorker;
      globalThis.Blob = origBlob;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  await test('T7.4: Regex lookahead and lookbehind replacements evaluate in line context across replaceInFiles and sidebar previews', async () => {
    // 1. Positive lookahead: foo(?=bar)
    const lookaheadFiles = {
      'a.js': 'const a = foobar;\nconst b = foo;\n'
    };
    const lookaheadRes = replaceInFiles(
      lookaheadFiles,
      { query: 'foo(?=bar)', regex: true, caseSensitive: true },
      'baz'
    );
    assert.equal(lookaheadRes.updatedFiles['a.js'], 'const a = bazbar;\nconst b = foo;\n');
    assert.equal(lookaheadRes.replacedCount, 1);
    assert.equal(lookaheadRes.filesModified, 1);
    assert.deepEqual(lookaheadRes.filesAffected, ['a.js']);

    // 2. Positive lookbehind: (?<=const )\w+
    const lookbehindFiles = {
      'b.js': 'const alpha = 1;\nlet beta = 2;\nconst gamma = 3;\n'
    };
    const lookbehindRes = replaceInFiles(
      lookbehindFiles,
      { query: '(?<=const )\\w+', regex: true, caseSensitive: true },
      'renamed_$&'
    );
    assert.equal(
      lookbehindRes.updatedFiles['b.js'],
      'const renamed_alpha = 1;\nlet beta = 2;\nconst renamed_gamma = 3;\n'
    );
    assert.equal(lookbehindRes.replacedCount, 2);
    assert.equal(lookbehindRes.filesModified, 1);

    // 3. Capture groups, named groups, $$, and preserveCase with line context
    const ctxLine = 'const UserName = 1;';
    assert.equal(
      computeMatchReplacement(
        'UserName',
        '(?<=const )(?<prefix>user)(name)',
        '$<prefix>Id_$$',
        { regex: true, caseSensitive: false, preserveCase: true },
        { lineText: ctxLine, matchIndex: 6 }
      ),
      'UserId_$'
    );
    // Fallback without context preserves existing isolated behavior
    assert.equal(
      computeMatchReplacement('UserName', '(user)(name)', '$1Id', {
        regex: true,
        caseSensitive: false,
        preserveCase: true
      }),
      'UserId'
    );
    // Failed sticky match at wrong index safely returns matchText unchanged
    assert.equal(
      computeMatchReplacement(
        'alpha',
        '(?<=const )\\w+',
        'beta',
        { regex: true, caseSensitive: true },
        { lineText: 'let alpha = 1;', matchIndex: 4 }
      ),
      'alpha'
    );

    // 4. Zero-length lookaround match inserts without infinite loop
    const zeroLenRes = replaceInFiles(
      { 'z.js': 'foobar foo\n' },
      { query: '(?=bar)', regex: true },
      '_'
    );
    assert.equal(zeroLenRes.updatedFiles['z.js'], 'foo_bar foo\n');
    assert.equal(zeroLenRes.replacedCount, 1);
    assert.equal(zeroLenRes.filesModified, 1);

    // 5. Sidebar inline preview and single-match replace use full line context
    const { host, wb, cleanup } = mountSearchWorkbench({
      'a.js': 'const alpha = foobar;\nconst beta = foo;\n'
    });
    try {
      const searchInput = host.querySelector('#cl-search-input');
      const replaceInput = host.querySelector('#cl-search-replace-input');
      const regexBtn = host.querySelector('[data-cl-search-opt="regex"]');
      assert.ok(searchInput && replaceInput && regexBtn);

      regexBtn.click();
      searchInput.value = 'foo(?=bar)';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      replaceInput.value = 'baz';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));

      const olds = host.querySelectorAll('.codelab-search-replace-old');
      const news = host.querySelectorAll('.codelab-search-replace-new');
      assert.equal(olds.length, 1);
      assert.equal(olds[0].textContent, 'foo');
      assert.equal(news[0].textContent, 'baz');

      host.querySelector('[data-cl-action="search-replace-one"]').click();
      assert.equal(wb.getFile('a.js'), 'const alpha = bazbar;\nconst beta = foo;\n');

      // Lookbehind in sidebar preview and single-match replace
      searchInput.value = '(?<=const )\\w+';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      replaceInput.value = '$&_v2';
      replaceInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));

      const lbNews = host.querySelectorAll('.codelab-search-replace-new');
      assert.equal(lbNews.length, 2);
      assert.equal(lbNews[0].textContent, 'alpha_v2');
      assert.equal(lbNews[1].textContent, 'beta_v2');

      host.querySelector('[data-cl-action="search-replace-one"]').click();
      assert.equal(wb.getFile('a.js'), 'const alpha_v2 = bazbar;\nconst beta = foo;\n');
    } finally {
      cleanup();
    }
  });

  await test('T7.4b: replaceInFiles whole-file pre-checks skip splitting non-matching files and preserve lookbehind/anchor/zero-length/excludeMatches parity', () => {
    const files = {
      'src/match.ts': 'header\nconst alpha = 1;\nconst alpha = 2;\nfooter\n',
      'src/miss1.ts': 'export const beta = 10;\nexport const gamma = 20;\n',
      'src/miss2.ts': 'export const delta = 30;\nexport const epsilon = 40;\n'
    };

    // 1. Verify String.prototype.split('\n') is skipped for non-matching files
    const origSplit = String.prototype.split;
    let newlineSplits = 0;
    String.prototype.split = function (sep, limit) {
      if (sep === '\n') newlineSplits++;
      return origSplit.call(this, sep, limit);
    };
    try {
      // Case-sensitive literal non-whole-word -> indexOf pre-check
      newlineSplits = 0;
      const litRes = replaceInFiles(files, { query: 'alpha', caseSensitive: true }, 'omega');
      assert.equal(litRes.replacedCount, 2);
      assert.deepEqual(litRes.filesAffected, ['src/match.ts']);
      assert.equal(newlineSplits, 1, 'indexOf pre-check must skip splitting non-matching files');

      // Case-insensitive literal -> preCheckRegex (im)
      newlineSplits = 0;
      const ciRes = replaceInFiles(files, { query: 'ALPHA', caseSensitive: false }, 'omega');
      assert.equal(ciRes.replacedCount, 2);
      assert.deepEqual(ciRes.filesAffected, ['src/match.ts']);
      assert.equal(newlineSplits, 1, 'preCheckRegex (im) must skip splitting non-matching files');

      // Whole-word case-sensitive -> preCheckRegex (m)
      newlineSplits = 0;
      const wwRes = replaceInFiles(
        files,
        { query: 'alpha', caseSensitive: true, wholeWord: true },
        'omega'
      );
      assert.equal(wwRes.replacedCount, 2);
      assert.equal(
        newlineSplits,
        1,
        'wholeWord preCheckRegex (m) must skip splitting non-matching files'
      );

      // Anchored regex -> preCheckRegex (m)
      newlineSplits = 0;
      const anchoredRes = replaceInFiles(
        files,
        { query: '^const (alpha)', regex: true, caseSensitive: true },
        'let $1'
      );
      assert.equal(anchoredRes.replacedCount, 2);
      assert.equal(
        anchoredRes.updatedFiles['src/match.ts'],
        'header\nlet alpha = 1;\nlet alpha = 2;\nfooter\n'
      );
      assert.equal(
        newlineSplits,
        1,
        'anchored regex preCheckRegex must skip splitting non-matching files'
      );
    } finally {
      String.prototype.split = origSplit;
    }

    // 2. Lookbehind patterns (?<) must bypass preCheckRegex and preserve exact per-line matching
    // Whole-file /(?<!\n)const/m.test('header\nconst alpha = 1;\nfooter') is false, so bypassing
    // preCheckRegex is required to match line 2 per-line.
    const lbFiles = {
      'src/a.ts': 'header\nconst alpha = 1;\nfooter',
      'src/b.ts': 'const beta = 2;\n'
    };
    const negLb = replaceInFiles(lbFiles, { query: '(?<!\\n)const', regex: true }, 'let');
    assert.equal(negLb.replacedCount, 2, 'negative lookbehind must match on every line start');
    assert.equal(negLb.updatedFiles['src/a.ts'], 'header\nlet alpha = 1;\nfooter');
    assert.equal(negLb.updatedFiles['src/b.ts'], 'let beta = 2;\n');

    // 3. Zero-length regex, excludeMatches, and invalid regex parity
    const zeroLen = replaceInFiles({ 'z.ts': 'a\nb' }, { query: '^', regex: true }, '> ');
    assert.equal(zeroLen.replacedCount, 2);
    assert.equal(zeroLen.updatedFiles['z.ts'], '> a\n> b');

    const excluded = replaceInFiles(
      { 'e.ts': 'const alpha = 1;\nconst alpha = 2;\n' },
      {
        query: '(alpha)',
        regex: true,
        caseSensitive: true,
        excludeMatches: [{ file: 'e.ts', line: 1, col: 7 }]
      },
      'my_$1'
    );
    assert.equal(excluded.replacedCount, 1);
    assert.equal(excluded.updatedFiles['e.ts'], 'const alpha = 1;\nconst my_alpha = 2;\n');

    const invalid = replaceInFiles(files, { query: '[unclosed(', regex: true }, 'x');
    assert.equal(invalid.replacedCount, 0);
    assert.equal(invalid.filesModified, 0);
  });

  await test('T7.5: replaceInFiles and _renderSearchSidebarFromRawResult hoist non-global RegExp compilation and preserve replacement parity', () => {
    const manyLines = Array.from({ length: 50 }, (_, i) => `const user_${i} = 1;`).join('\n');
    const denseFiles = { 'src/users.ts': manyLines };

    // Verify computeMatchReplacement optional compiledRegex parameter parity
    const directRep = computeMatchReplacement('UserName', '(user)(name)', '$1Id', {
      regex: true,
      caseSensitive: false,
      wholeWord: true,
      preserveCase: true
    });
    const hoistedRx = new RegExp('\\b(user)(name)\\b', 'i');
    const hoistedRep = computeMatchReplacement(
      'UserName',
      '(user)(name)',
      '$1Id',
      { regex: true, caseSensitive: false, wholeWord: true, preserveCase: true },
      hoistedRx
    );
    assert.equal(hoistedRep, directRep);
    assert.equal(hoistedRep, 'UserId');

    // Spy on RegExp constructor to count non-global RegExp compilations
    const OrigRegExp = globalThis.RegExp;
    let nonGlobalCompiles = 0;
    const SpyRegExp = new Proxy(OrigRegExp, {
      construct(target, args, newTarget) {
        const flags = typeof args[1] === 'string' ? args[1] : '';
        if (!flags.includes('g') && !flags.includes('m')) {
          nonGlobalCompiles++;
        }
        return Reflect.construct(target, args, newTarget);
      }
    });

    const { host, wb, cleanup } = mountSearchWorkbench(denseFiles);
    try {
      globalThis.RegExp = SpyRegExp;

      // 1. replaceInFiles across 50 regex matches compiles at most 1 non-global RegExp
      nonGlobalCompiles = 0;
      const repRes = replaceInFiles(
        denseFiles,
        { query: '(user)_(\\d+)', regex: true, caseSensitive: true, preserveCase: true },
        'account_$2_$1'
      );
      assert.equal(repRes.replacedCount, 50);
      assert.ok(repRes.updatedFiles['src/users.ts'].includes('const account_0_user = 1;'));
      assert.ok(repRes.updatedFiles['src/users.ts'].includes('const account_49_user = 1;'));
      assert.equal(
        nonGlobalCompiles,
        1,
        `replaceInFiles must compile at most 1 non-global RegExp (got ${nonGlobalCompiles})`
      );

      // 2. _renderSearchSidebarFromRawResult across 50 regex matches compiles at most 1 non-global RegExp
      globalThis.RegExp = OrigRegExp;
      const rawSearch = searchInFiles(denseFiles, {
        query: '(user)_(\\d+)',
        regex: true,
        caseSensitive: true
      });
      const resultsEl = host.querySelector('#cl-search-results');
      const state = wb._ensureSearchState();
      state.query = '(user)_(\\d+)';
      state.replaceText = 'account_$2_$1';
      state.regex = true;
      state.caseSensitive = true;
      state.preserveCase = true;

      globalThis.RegExp = SpyRegExp;
      nonGlobalCompiles = 0;
      wb._renderSearchSidebarFromRawResult(resultsEl, state, rawSearch);
      assert.equal(
        nonGlobalCompiles,
        1,
        `_renderSearchSidebarFromRawResult must compile at most 1 non-global RegExp (got ${nonGlobalCompiles})`
      );

      const news = resultsEl.querySelectorAll('.codelab-search-replace-new');
      assert.equal(news.length, 50);
      assert.equal(news[0].textContent, 'account_0_user');
      assert.equal(news[49].textContent, 'account_49_user');
    } finally {
      globalThis.RegExp = OrigRegExp;
      cleanup();
    }
  });

  await test('T7.5: Identity no-op replacements report zero replacedCount and filesModified, and whole-word alternations stay word-bound', async () => {
    // 1. Identity no-op replacement (regex and literal) must report 0 modified
    const noopFiles = { 'a.js': 'const foo = 1;\nconst bar = 2;\n' };
    const noopRegex = replaceInFiles(noopFiles, { query: 'foo', regex: true }, '$&');
    assert.equal(noopRegex.replacedCount, 0);
    assert.equal(noopRegex.filesModified, 0);
    assert.deepEqual(noopRegex.filesAffected, []);
    assert.equal(noopRegex.updatedFiles['a.js'], noopFiles['a.js']);

    const noopLiteral = replaceInFiles(noopFiles, { query: 'foo' }, 'foo');
    assert.equal(noopLiteral.replacedCount, 0);
    assert.equal(noopLiteral.filesModified, 0);
    assert.deepEqual(noopLiteral.filesAffected, []);

    // Mixed line: first match is a no-op (FOO -> FOO), second match changes (foo -> FOO)
    const mixedFiles = { 'm.js': 'const FOO = foo;\n' };
    const mixedRes = replaceInFiles(mixedFiles, { query: 'foo', caseSensitive: false }, 'FOO');
    assert.equal(mixedRes.updatedFiles['m.js'], 'const FOO = FOO;\n');
    assert.equal(mixedRes.replacedCount, 1);
    assert.equal(mixedRes.filesModified, 1);

    // 2. Whole-word regex alternation foo|bar must NOT match inside foobar
    const altFiles = {
      'w.js': 'const foobar = foo + bar + barfoo;\n'
    };
    const altSearch = searchInFiles(altFiles, {
      query: 'foo|bar',
      regex: true,
      wholeWord: true
    });
    assert.equal(
      altSearch.totalMatches,
      2,
      'whole-word foo|bar must only match standalone foo and bar'
    );
    assert.deepEqual(
      altSearch.matches[0].matches.map((m) => m.matchText),
      ['foo', 'bar']
    );

    const altReplace = replaceInFiles(
      altFiles,
      { query: 'foo|bar', regex: true, wholeWord: true },
      'baz'
    );
    assert.equal(altReplace.updatedFiles['w.js'], 'const foobar = baz + baz + barfoo;\n');
    assert.equal(altReplace.replacedCount, 2);
    assert.equal(altReplace.filesModified, 1);

    // Whole-word alternation inside serialized worker source
    if (typeof engine.createSearchWorkerSource === 'function') {
      const workerSrc = engine.createSearchWorkerSource();
      assert.ok(
        workerSrc.includes('(?:'),
        'serialized search worker source must wrap wholeWord patterns in a non-capturing group'
      );
    }
  });

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Search & Replace Suite Complete: ${passed} passed, ${failed} failed`);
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
