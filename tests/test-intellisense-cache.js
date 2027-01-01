#!/usr/bin/env node
'use strict';

/**
 * Regression & performance suite for per-file CSS variable and SQL schema table
 * caching in `initializeMonacoIntelligence` (`dist/chunks/intellisense.js`).
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const { DIST, loadCodeLab } = require('./helpers/load');

loadCodeLab();
const intelMod = require(path.join(DIST, 'chunks', 'intellisense.js'));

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

function createMockMonaco() {
  const completionProviders = new Map();
  const hoverProviders = new Map();

  class MockRange {
    constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
      this.startLineNumber = startLineNumber;
      this.startColumn = startColumn;
      this.endLineNumber = endLineNumber;
      this.endColumn = endColumn;
    }
  }

  const monaco = {
    Range: MockRange,
    editor: {
      defineTheme() {}
    },
    languages: {
      CompletionItemKind: {
        Function: 1,
        Field: 4,
        Variable: 5,
        Struct: 6,
        Keyword: 17,
        Snippet: 27
      },
      CompletionItemInsertTextRule: {
        InsertAsSnippet: 4
      },
      registerCompletionItemProvider(lang, provider) {
        if (!completionProviders.has(lang)) completionProviders.set(lang, []);
        completionProviders.get(lang).push(provider);
        return { dispose() {} };
      },
      registerHoverProvider(lang, provider) {
        if (!hoverProviders.has(lang)) hoverProviders.set(lang, []);
        hoverProviders.get(lang).push(provider);
        return { dispose() {} };
      }
    }
  };

  return { monaco, completionProviders, hoverProviders };
}

function createMockModel(text) {
  const lines = String(text || '').split('\n');
  return {
    getValue() {
      return String(text || '');
    },
    getLineContent(lineNumber) {
      return lines[lineNumber - 1] || '';
    },
    getWordUntilPosition(pos) {
      const line = lines[pos.lineNumber - 1] || '';
      const prefix = line.slice(0, pos.column - 1);
      const match = prefix.match(/([A-Za-z0-9_-]*)$/);
      const word = match ? match[1] : '';
      return {
        word,
        startColumn: pos.column - word.length,
        endColumn: pos.column
      };
    },
    getWordAtPosition(pos) {
      const line = lines[pos.lineNumber - 1] || '';
      const idx = pos.column - 1;
      const re = /[A-Za-z_][A-Za-z0-9_]*/g;
      let m;
      while ((m = re.exec(line)) !== null) {
        if (idx >= m.index && idx <= m.index + m[0].length) {
          return {
            word: m[0],
            startColumn: m.index + 1,
            endColumn: m.index + m[0].length + 1
          };
        }
      }
      return null;
    }
  };
}

// Reference uncached collectors matching the original implementation
function referenceCollectCssVariables(files) {
  const vars = new Map();
  const re = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;}\n]+)/g;
  for (const [file, content] of Object.entries(files || {})) {
    if (!/\.(?:css|scss|less|html)$/i.test(file)) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(String(content || ''))) !== null) {
      if (!vars.has(m[1])) {
        vars.set(m[1], { value: m[2].trim(), file });
      }
    }
  }
  return vars;
}

function referenceCollectSqlSchemaTables(files, currentContent = '') {
  const tables = new Map();
  const sources = [
    ...Object.entries(files || {})
      .filter(([f]) => /\.sql$/i.test(f))
      .map(([, c]) => c),
    currentContent
  ];
  const createTableRe =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s*\(([\s\S]*?)\)\s*;/gi;

  for (const src of sources) {
    if (!src) continue;
    createTableRe.lastIndex = 0;
    let m;
    while ((m = createTableRe.exec(src)) !== null) {
      const tableName = m[1];
      const body = m[2];
      const cols = [];
      for (const rawLine of body.split(',')) {
        const trimmed = rawLine.trim();
        if (!trimmed || /^(?:PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\b/i.test(trimmed)) continue;
        const colMatch = trimmed.match(
          /^["`[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s+([A-Za-z0-9_()]+)/
        );
        if (colMatch) {
          cols.push({ name: colMatch[1], type: colMatch[2].toUpperCase() });
        }
      }
      tables.set(tableName, cols);
    }
  }
  return Array.from(tables.entries()).map(([table, columns]) => ({ table, columns }));
}

function spyRegexExec(predicate, fn) {
  const origExec = RegExp.prototype.exec;
  let count = 0;
  RegExp.prototype.exec = function patchedExec(str) {
    if (predicate(this)) {
      count++;
    }
    return origExec.call(this, str);
  };
  try {
    const result = fn();
    return { count, result };
  } finally {
    RegExp.prototype.exec = origExec;
  }
}

const isCssDeclRegex = (re) => re.source.includes('--[a-zA-Z0-9_-]+') && re.source.includes(':');
const isSqlTableRegex = (re) => re.source.includes('CREATE\\s+TABLE');

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   CSS Variable & SQL Schema Per-File Cache Regression Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    'CSS/SCSS/LESS completion and hover match uncached output across edits, duplicates, reordering, deletions, and bulk replacement',
    () => {
      let files = {
        'styles/base.css': ':root { --primary: #111; --shared: from-base; --shared: ignored-dup; }',
        'styles/theme.scss': '$accent: red; :root { --shared: from-scss; --accent-var: #f00; }',
        'styles/extra.less': ':root { --less-gap: 12px; }',
        'index.html': '<style>:root { --html-var: 4px; }</style>',
        'src/app.js': 'const s = "--ignored-js: 999px;";'
      };
      const { monaco, completionProviders, hoverProviders } = createMockMonaco();
      intelMod.initializeMonacoIntelligence(monaco, () => files);

      const assertCssParity = (label) => {
        const expected = referenceCollectCssVariables(files);
        for (const lang of ['css', 'scss', 'less']) {
          const comp = completionProviders.get(lang).at(-1);
          const hover = hoverProviders.get(lang)[0];

          const compModel = createMockModel('color: var(--');
          const compRes = comp.provideCompletionItems(compModel, { lineNumber: 1, column: 14 });
          const expectedSuggestions = Array.from(expected.entries()).map(([name, info]) => ({
            label: name,
            kind: 5,
            detail: `${info.value} (${info.file})`,
            insertText: name,
            range: { startLineNumber: 1, startColumn: 12, endLineNumber: 1, endColumn: 14 }
          }));
          assert.deepEqual(
            compRes.suggestions,
            expectedSuggestions,
            `${label} (${lang} completion)`
          );

          for (const [varName, info] of expected.entries()) {
            const hoverModel = createMockModel(`color: var(${varName});`);
            const hoverRes = hover.provideHover(hoverModel, { lineNumber: 1, column: 14 });
            assert.ok(hoverRes, `${label} (${lang} hover ${varName})`);
            assert.deepEqual(
              hoverRes.contents,
              [
                { value: `\`\`\`css\n${varName}: ${info.value};\n\`\`\`` },
                { value: `Defined in \`${info.file}\`` }
              ],
              `${label} (${lang} hover contents ${varName})`
            );
          }
        }
      };

      // 1. Initial multi-file state & first-definition-wins
      assertCssParity('initial');

      // 2. Single-file edit
      files['styles/base.css'] = ':root { --primary: #222; --new-var: 8px; }';
      assertCssParity('single-file edit');

      // 3. Reorder files without changing content (theme.scss before base.css)
      files = {
        'styles/theme.scss': files['styles/theme.scss'],
        'styles/base.css': files['styles/base.css'],
        'styles/extra.less': files['styles/extra.less'],
        'index.html': files['index.html'],
        'src/app.js': files['src/app.js']
      };
      // Reordering unchanged files should do 0 declaration regex parses
      const reorderSpy = spyRegexExec(isCssDeclRegex, () => {
        const comp = completionProviders.get('css').at(-1);
        return comp.provideCompletionItems(createMockModel('color: var(--'), {
          lineNumber: 1,
          column: 14
        });
      });
      assert.equal(reorderSpy.count, 0, 'reordering unchanged CSS files must not reparse content');
      assertCssParity('reordered');

      // 4. Delete a file — stale variables must disappear
      delete files['styles/extra.less'];
      assertCssParity('deleted file');
      const deletedHover = hoverProviders
        .get('css')[0]
        .provideHover(createMockModel('gap: var(--less-gap);'), { lineNumber: 1, column: 12 });
      assert.equal(deletedHover, null, 'deleted CSS file variable must not resolve on hover');

      // 5. Bulk workspace replacement
      files = {
        'fresh.css': ':root { --fresh: #0f0; }'
      };
      assertCssParity('bulk replacement');
    }
  );

  await runTest(
    'SQL completion and hover match uncached output across edits, duplicates, currentContent override, deletions, and case collisions',
    () => {
      let files = {
        'schema/01_users.sql':
          'CREATE TABLE IF NOT EXISTS users (\n  id INTEGER PRIMARY KEY,\n  email TEXT NOT NULL,\n  CONSTRAINT uq_email UNIQUE (email)\n);',
        'schema/02_orders.sql':
          'CREATE TABLE "orders" (\n  order_id INT,\n  user_id INT,\n  FOREIGN KEY (user_id) REFERENCES users(id)\n);',
        'schema/03_override.sql':
          'CREATE TABLE users (\n  id BIGINT,\n  username VARCHAR(64)\n);\nCREATE TABLE Users (\n  legacy_id INT\n);',
        'notes.txt': 'CREATE TABLE ignored_table (x INT);'
      };
      const { monaco, completionProviders, hoverProviders } = createMockMonaco();
      intelMod.initializeMonacoIntelligence(monaco, () => files);

      const sqlComp = completionProviders.get('sql').at(-1);
      const sqlHover = hoverProviders.get('sql')[0];

      const assertSqlParity = (label, currentSql) => {
        const expectedTables = referenceCollectSqlSchemaTables(files, currentSql);

        // Dot completion for each table (case-insensitive)
        for (const t of expectedTables) {
          const line = `SELECT ${t.table.toUpperCase()}.`;
          const model = createMockModel(`${currentSql}\n${line}`);
          const lineNumber = currentSql.split('\n').length + 1;
          const res = sqlComp.provideCompletionItems(model, {
            lineNumber,
            column: line.length + 1
          });
          const expectedMatch = expectedTables.find(
            (x) => x.table.toLowerCase() === t.table.toLowerCase()
          );
          const expectedCols = expectedMatch.columns.map((col) => ({
            label: col.name,
            kind: 4,
            detail: `${expectedMatch.table}.${col.name} (${col.type})`,
            insertText: col.name,
            range: {
              startLineNumber: lineNumber,
              startColumn: line.length + 1,
              endLineNumber: lineNumber,
              endColumn: line.length + 1
            }
          }));
          assert.deepEqual(res.suggestions, expectedCols, `${label} dot-completion ${t.table}`);

          // Hover on table name
          const hoverLine = `SELECT * FROM ${t.table.toLowerCase()}`;
          const hoverModel = createMockModel(`${currentSql}\n${hoverLine}`);
          const hoverRes = sqlHover.provideHover(hoverModel, {
            lineNumber,
            column: 'SELECT * FROM '.length + 2
          });
          const expectedColsStr = expectedMatch.columns
            .map((c) => `  ${c.name} ${c.type}`)
            .join(',\n');
          assert.deepEqual(
            hoverRes.contents,
            [{ value: `\`\`\`sql\nTABLE ${expectedMatch.table} (\n${expectedColsStr}\n)\n\`\`\`` }],
            `${label} hover ${t.table}`
          );
        }

        // General completion table & column list parity
        const genLine = 'SELECT ';
        const genModel = createMockModel(`${currentSql}\n${genLine}`);
        const genLineNo = currentSql.split('\n').length + 1;
        const genRes = sqlComp.provideCompletionItems(genModel, {
          lineNumber: genLineNo,
          column: genLine.length + 1
        });
        const tableSuggestions = genRes.suggestions
          .filter((s) => s.kind === 6)
          .map((s) => ({ label: s.label, detail: s.detail }));
        const expectedTableSuggestions = expectedTables.map((t) => ({
          label: t.table,
          detail: `Table (${t.columns.map((c) => c.name).join(', ')})`
        }));
        assert.deepEqual(tableSuggestions, expectedTableSuggestions, `${label} general tables`);
      };

      // 1. Initial multi-file + last-definition-wins + case collision
      assertSqlParity('initial', '');

      // 2. currentContent overrides workspace .sql table
      const overrideBuf = 'CREATE TABLE orders (\n  order_id UUID,\n  total NUMERIC(10,2)\n);';
      assertSqlParity('currentContent override', overrideBuf);

      // 3. Clearing currentContent reverts to workspace .sql table
      assertSqlParity('currentContent cleared', '');

      // 4. Edit a workspace .sql file
      files['schema/02_orders.sql'] = 'CREATE TABLE orders (\n  id INT,\n  status TEXT\n);';
      assertSqlParity('edited sql file', '');

      // 5. Delete a workspace .sql file
      delete files['schema/02_orders.sql'];
      assertSqlParity('deleted sql file', '');
      const deletedHover = sqlHover.provideHover(createMockModel('SELECT * FROM orders'), {
        lineNumber: 1,
        column: 16
      });
      assert.equal(deletedHover, null, 'deleted SQL table must not resolve on hover');

      // 6. Bulk workspace replacement
      files = {
        'new.sql': 'CREATE TABLE products (sku TEXT, price REAL);'
      };
      assertSqlParity('bulk replacement', '');
    }
  );

  await runTest(
    'Steady-state calls perform 0 regex parses and single-file edits in 500 files reparse only 1 file',
    () => {
      const files = {};
      for (let i = 0; i < 500; i++) {
        files[`styles/s_${i}.css`] = `:root { --var-${i}: ${i}px; }\n`;
        files[`sql/t_${i}.sql`] = `CREATE TABLE tbl_${i} (id INT, col_${i} TEXT);\n`;
      }

      const { monaco, completionProviders, hoverProviders } = createMockMonaco();
      intelMod.initializeMonacoIntelligence(monaco, () => files);

      const cssComp = completionProviders.get('css').at(-1);
      const cssHover = hoverProviders.get('css')[0];
      const sqlComp = completionProviders.get('sql').at(-1);
      const sqlHover = hoverProviders.get('sql')[0];

      const cssHoverModel = createMockModel('color: var(--var-250);');
      const cssCompModel = createMockModel('color: var(--');
      const sqlModel = createMockModel('SELECT * FROM tbl_250;\nSELECT tbl_250.');

      // Cold warm-up
      cssHover.provideHover(cssHoverModel, { lineNumber: 1, column: 14 });
      sqlHover.provideHover(sqlModel, { lineNumber: 1, column: 16 });

      // Steady-state CSS hover & completion: 0 declaration regex executions
      const steadyCss = spyRegexExec(isCssDeclRegex, () => {
        cssHover.provideHover(cssHoverModel, { lineNumber: 1, column: 14 });
        cssComp.provideCompletionItems(cssCompModel, { lineNumber: 1, column: 14 });
      });
      assert.equal(steadyCss.count, 0, 'steady-state CSS hover/completion must run 0 decl regexes');

      // Steady-state SQL hover & completion: 0 CREATE TABLE regex executions
      const steadySql = spyRegexExec(isSqlTableRegex, () => {
        sqlHover.provideHover(sqlModel, { lineNumber: 1, column: 16 });
        sqlComp.provideCompletionItems(sqlModel, { lineNumber: 2, column: 16 });
      });
      assert.equal(
        steadySql.count,
        0,
        'steady-state SQL hover/completion must run 0 CREATE TABLE regexes'
      );

      // Edit 1 of 500 CSS files (contains 1 custom property -> 2 exec calls: 1 match + 1 null)
      files['styles/s_250.css'] = ':root { --var-250: 999px; }\n';
      const editCss = spyRegexExec(isCssDeclRegex, () =>
        cssHover.provideHover(cssHoverModel, { lineNumber: 1, column: 14 })
      );
      assert.equal(editCss.count, 2, 'editing 1 CSS file in 500 must reparse only that 1 file');
      assert.match(editCss.result.contents[0].value, /999px/);

      // Edit 1 of 500 SQL files (contains 1 CREATE TABLE -> 2 exec calls: 1 match + 1 null)
      files['sql/t_250.sql'] = 'CREATE TABLE tbl_250 (id INT, updated_col TEXT);\n';
      const editSql = spyRegexExec(isSqlTableRegex, () =>
        sqlComp.provideCompletionItems(sqlModel, { lineNumber: 2, column: 16 })
      );
      assert.equal(editSql.count, 2, 'editing 1 SQL file in 500 must reparse only that 1 file');
      assert.ok(
        editSql.result.suggestions.some((s) => s.label === 'updated_col'),
        'edited SQL table columns must appear immediately'
      );
    }
  );

  await runTest('WeakMap cache isolates multiple Monaco instances cleanly', () => {
    const filesA = {
      'a.css': ':root { --only-a: #aaa; }',
      'a.sql': 'CREATE TABLE table_a (id INT);'
    };
    const filesB = {
      'b.css': ':root { --only-b: #bbb; }',
      'b.sql': 'CREATE TABLE table_b (id INT);'
    };

    const instA = createMockMonaco();
    const instB = createMockMonaco();
    intelMod.initializeMonacoIntelligence(instA.monaco, () => filesA);
    intelMod.initializeMonacoIntelligence(instB.monaco, () => filesB);

    const hoverCssA = instA.hoverProviders
      .get('css')[0]
      .provideHover(createMockModel('color: var(--only-a);'), { lineNumber: 1, column: 14 });
    const hoverCssAForB = instA.hoverProviders
      .get('css')[0]
      .provideHover(createMockModel('color: var(--only-b);'), { lineNumber: 1, column: 14 });
    const hoverCssB = instB.hoverProviders
      .get('css')[0]
      .provideHover(createMockModel('color: var(--only-b);'), { lineNumber: 1, column: 14 });

    assert.ok(hoverCssA, 'instance A resolves --only-a');
    assert.equal(hoverCssAForB, null, 'instance A must not see instance B CSS variables');
    assert.ok(hoverCssB, 'instance B resolves --only-b');

    const hoverSqlA = instA.hoverProviders
      .get('sql')[0]
      .provideHover(createMockModel('SELECT * FROM table_a'), { lineNumber: 1, column: 16 });
    const hoverSqlAForB = instA.hoverProviders
      .get('sql')[0]
      .provideHover(createMockModel('SELECT * FROM table_b'), { lineNumber: 1, column: 16 });
    const hoverSqlB = instB.hoverProviders
      .get('sql')[0]
      .provideHover(createMockModel('SELECT * FROM table_b'), { lineNumber: 1, column: 16 });

    assert.ok(hoverSqlA, 'instance A resolves table_a');
    assert.equal(hoverSqlAForB, null, 'instance A must not see instance B SQL tables');
    assert.ok(hoverSqlB, 'instance B resolves table_b');
  });

  await runTest(
    '500-file benchmark confirms fast steady-state hover and single-file edit completion',
    () => {
      const files = {};
      for (let i = 0; i < 500; i++) {
        files[`styles/file_${i}.css`] =
          `:root {\n  --color-${i}-a: #123456;\n  --color-${i}-b: #abcdef;\n  --space-${i}: ${i}px;\n}\n` +
          `.cls-${i} { color: var(--color-${i}-a); padding: var(--space-${i}); }\n`;
        files[`db/schema_${i}.sql`] =
          `CREATE TABLE table_${i} (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  val_${i} REAL\n);\n`;
      }

      const { monaco, completionProviders, hoverProviders } = createMockMonaco();
      intelMod.initializeMonacoIntelligence(monaco, () => files);

      const cssComp = completionProviders.get('css').at(-1);
      const cssHover = hoverProviders.get('css')[0];
      const sqlComp = completionProviders.get('sql').at(-1);
      const sqlHover = hoverProviders.get('sql')[0];

      const cssHoverModel = createMockModel('color: var(--color-250-a);');
      const cssCompModel = createMockModel('color: var(--');
      const sqlHoverModel = createMockModel('SELECT * FROM table_250');
      const sqlSpaceModel = createMockModel('SELECT ');

      // Warm cache
      cssHover.provideHover(cssHoverModel, { lineNumber: 1, column: 15 });
      sqlHover.provideHover(sqlHoverModel, { lineNumber: 1, column: 16 });

      const measure = (iters, fn) => {
        const samples = [];
        for (let i = 0; i < iters; i++) {
          const t0 = performance.now();
          fn(i);
          samples.push(performance.now() - t0);
        }
        samples.sort((a, b) => a - b);
        return { p50: percentile(samples, 50), p95: percentile(samples, 95) };
      };

      const cssHoverStats = measure(40, () => {
        const res = cssHover.provideHover(cssHoverModel, { lineNumber: 1, column: 15 });
        assert.ok(res);
      });
      const sqlHoverStats = measure(40, () => {
        const res = sqlHover.provideHover(sqlHoverModel, { lineNumber: 1, column: 16 });
        assert.ok(res);
      });
      const cssEditStats = measure(25, (i) => {
        files['styles/file_250.css'] =
          `:root {\n  --color-250-a: #${String(100000 + i)};\n  --color-250-b: #abcdef;\n  --space-250: ${i}px;\n}\n`;
        const res = cssComp.provideCompletionItems(cssCompModel, { lineNumber: 1, column: 14 });
        assert.ok(res.suggestions.length >= 1500);
      });
      const sqlEditStats = measure(25, (i) => {
        files['db/schema_250.sql'] =
          `CREATE TABLE table_250 (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  val_250_${i} REAL\n);\n`;
        const res = sqlComp.provideCompletionItems(sqlSpaceModel, { lineNumber: 1, column: 8 });
        assert.ok(res.suggestions.length >= 2000);
      });

      console.log(
        `    [500-file bench] CSS hover p50=${cssHoverStats.p50.toFixed(2)}ms p95=${cssHoverStats.p95.toFixed(2)}ms`
      );
      console.log(
        `    [500-file bench] SQL hover p50=${sqlHoverStats.p50.toFixed(2)}ms p95=${sqlHoverStats.p95.toFixed(2)}ms`
      );
      console.log(
        `    [500-file bench] CSS edit completion p50=${cssEditStats.p50.toFixed(2)}ms p95=${cssEditStats.p95.toFixed(2)}ms`
      );
      console.log(
        `    [500-file bench] SQL edit completion p50=${sqlEditStats.p50.toFixed(2)}ms p95=${sqlEditStats.p95.toFixed(2)}ms`
      );

      // Generous upper bounds for CI VMs while still catching O(N * regex) regressions
      assert.ok(
        cssHoverStats.p50 < 5,
        `CSS steady-state hover p50 too slow: ${cssHoverStats.p50.toFixed(2)}ms`
      );
      assert.ok(
        sqlHoverStats.p50 < 5,
        `SQL steady-state hover p50 too slow: ${sqlHoverStats.p50.toFixed(2)}ms`
      );
      assert.ok(
        cssEditStats.p50 < 10,
        `CSS single-file edit completion p50 too slow: ${cssEditStats.p50.toFixed(2)}ms`
      );
      assert.ok(
        sqlEditStats.p50 < 10,
        `SQL single-file edit completion p50 too slow: ${sqlEditStats.p50.toFixed(2)}ms`
      );
    }
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
