#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * First-Class SQL Playground & Inline Editor Suite (`@innovatorved/code-lab/sql`)
 *
 * Verifies every requirement for `sql-in-depth` integration:
 *   1. Bundle budget: `dist/code-lab-sql.umd.js` + `dist/code-lab-sql.css` < 32 KB gzipped,
 *      zero WASM binaries bundled, CJS/UMD + global `CodeLab.createSqlEditor` parity
 *   2. PostgreSQL 18 & SQLite 3 tokenizer + HTML syntax highlighter
 *   3. Zero-dependency `formatSql` formatter (keyword case, indentation, idempotence)
 *   4. Schema-aware `extractTableAliases` & `completeSql` (`SELECT o.` -> `orders` columns,
 *      PK/FK badges, CTEs, no completions inside strings/comments)
 *   5. `parseSqlEngineError` for PostgreSQL/PGlite (`position`, `LINE N:`, `HINT:`)
 *      and SQLite (`near "..."`)
 *   6. `createSqlEditor` (`inline` x 5 instances + `playground` mode): `Cmd+Enter`
 *      selection vs full query (`effectiveSql`), `Shift+Alt+F` format, `Cmd+/` comment
 *      toggle, `Esc` -> `Tab` focus escape (WCAG 2.1.2), `insertAtCursor`, wavy
 *      diagnostics + ARIA live announcement, light/dark theme sync
 *   7. `CodeLabWorkbench` Guided Lab (`lang: 'sql'`): single-file explorer hiding,
 *      custom `sqlRunner` 3-step verification, and built-in SQLite fallback
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { DOMEvent, doc, localStorageStore } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const CodeLabSql = loader.sqlStandalone;
const CodeLabSqlStudio = loader.sqlStudio;
const { CodeLabWorkbench } = CodeLab;

const ECOMMERCE_SCHEMA = {
  dialect: 'postgres',
  tables: [
    {
      name: 'customers',
      rowCount: 12500,
      columns: [
        { name: 'id', type: 'bigint', primaryKey: true, nullable: false },
        { name: 'email', type: 'text', nullable: false },
        { name: 'tier', type: 'text', nullable: true }
      ]
    },
    {
      name: 'orders',
      rowCount: 84000,
      columns: [
        { name: 'id', type: 'bigint', primaryKey: true, nullable: false },
        { name: 'customer_id', type: 'bigint', references: 'customers.id', nullable: false },
        { name: 'total_cents', type: 'integer', nullable: false },
        { name: 'payload', type: 'jsonb', nullable: true },
        { name: 'created_at', type: 'timestamptz', nullable: false }
      ]
    }
  ],
  functions: [
    {
      name: 'date_trunc',
      signature: 'date_trunc(field, source)',
      returnType: 'timestamptz',
      description: 'Truncate timestamp'
    }
  ]
};

let passed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  ✗ ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function fireKey(target, init) {
  const ev = new DOMEvent('keydown', { bubbles: true, cancelable: true });
  Object.assign(ev, {
    key: init.key,
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    shiftKey: Boolean(init.shiftKey),
    altKey: Boolean(init.altKey),
    isComposing: Boolean(init.isComposing),
    keyCode: init.keyCode || 0
  });
  target.dispatchEvent(ev);
  return ev;
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   SQL Playground & Inline Editor Suite (@innovatorved/code-lab/sql)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[S1] Standalone SQL bundle gzip size is < 32 KB (JS + CSS combined) with zero WASM overhead',
    () => {
      const jsPath = path.join(loader.DIST, 'code-lab-sql.umd.js');
      const esmPath = path.join(loader.DIST, 'code-lab-sql.esm.js');
      const cssPath = path.join(loader.DIST, 'code-lab-sql.css');
      const dtsPath = path.join(loader.DIST, 'code-lab-sql.d.ts');

      assert.ok(fs.existsSync(jsPath), 'dist/code-lab-sql.umd.js exists');
      assert.ok(fs.existsSync(esmPath), 'dist/code-lab-sql.esm.js exists');
      assert.ok(fs.existsSync(cssPath), 'dist/code-lab-sql.css exists');
      assert.ok(fs.existsSync(dtsPath), 'dist/code-lab-sql.d.ts exists');

      const jsRaw = fs.readFileSync(jsPath);
      const cssRaw = fs.readFileSync(cssPath);
      const combinedGzipBytes = zlib.gzipSync(jsRaw).byteLength + zlib.gzipSync(cssRaw).byteLength;
      const combinedKb = combinedGzipBytes / 1024;
      console.log(
        `      → code-lab-sql gzipped (UMD JS + CSS): ${combinedKb.toFixed(2)} KB (budget: 32.00 KB)`
      );
      assert.ok(
        combinedGzipBytes < 32 * 1024,
        `Expected < 32 KB gzipped, got ${combinedKb.toFixed(2)} KB`
      );

      const jsText = jsRaw.toString('utf8');
      assert.equal(
        jsText.includes('WebAssembly.instantiate'),
        false,
        'SQL editor bundle must not boot WASM'
      );
      assert.equal(
        typeof CodeLab.createSqlEditor,
        'function',
        'Umbrella attaches CodeLab.createSqlEditor'
      );
      assert.equal(
        typeof CodeLabSql.createSqlEditor,
        'function',
        'Standalone exposes CodeLabSql.createSqlEditor'
      );
      assert.equal(
        typeof CodeLabSql.formatSql,
        'function',
        'Standalone exposes CodeLabSql.formatSql'
      );
    }
  );

  await runTest(
    '[S2] PostgreSQL 18 and SQLite 3 tokenizers accurately classify dialect-specific syntax',
    () => {
      const pgSql = `
      EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      WITH RECURSIVE regional AS (
        SELECT o.id::text, o.payload->>'region' AS reg, $1::int AS min_total, $$raw$dollar$$ AS tag
        FROM orders o
        LEFT JOIN LATERAL (SELECT 1) sub ON true
        WHERE o.payload @> '{"vip":true}' AND o.payload->>'email' ILIKE '%@acme.io'
      )
      SELECT COUNT(*) FILTER (WHERE min_total > 0) OVER (PARTITION BY reg ROWS BETWEEN 1 PRECEDING AND CURRENT ROW)
      FROM regional RETURNING *;
    `;
      const pgTokens = CodeLabSql.tokenizeSql(pgSql, 'postgres');
      assert.ok(
        pgTokens.some((t) => t.type === 'cast' && t.value === '::text'),
        'Postgres ::type cast token'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'param' && t.value === '$1'),
        'Postgres $1 parameter token'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'string' && t.value === '$$raw$dollar$$'),
        'Postgres $$ dollar string'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'operator' && t.value === '->>'),
        'Postgres ->> JSONB operator'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'operator' && t.value === '@>'),
        'Postgres @> JSONB operator'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'keyword' && t.value.toUpperCase() === 'LATERAL'),
        'Postgres LATERAL'
      );
      assert.ok(
        pgTokens.some((t) => t.type === 'keyword' && t.value.toUpperCase() === 'ILIKE'),
        'Postgres ILIKE'
      );

      const sqliteSql = `
      PRAGMA foreign_keys = ON;
      EXPLAIN QUERY PLAN
      CREATE TABLE \`kv_cache\` ([item_key] TEXT PRIMARY KEY, val BLOB) WITHOUT ROWID;
      INSERT INTO \`kv_cache\` VALUES ('k1', x'cafe') ON CONFLICT(item_key) DO UPDATE SET val = excluded.val
      WHERE item_key GLOB 'k*';
    `;
      const liteTokens = CodeLabSql.tokenizeSql(sqliteSql, 'sqlite');
      assert.ok(
        liteTokens.some((t) => t.type === 'keyword' && t.value.toUpperCase() === 'PRAGMA'),
        'SQLite PRAGMA'
      );
      assert.ok(
        liteTokens.some((t) => t.type === 'keyword' && t.value.toUpperCase() === 'GLOB'),
        'SQLite GLOB'
      );
      assert.ok(
        liteTokens.some((t) => t.type === 'quoted-ident' && t.value === '`kv_cache`'),
        'SQLite backtick ident'
      );
      assert.ok(
        liteTokens.some((t) => t.type === 'quoted-ident' && t.value === '[item_key]'),
        'SQLite bracket ident'
      );

      const html = CodeLabSql.highlightSql(
        "SELECT '<script>alert(1)</script>' FROM orders;",
        'postgres'
      );
      assert.equal(html.includes('<script>'), false, 'highlightSql escapes HTML entities safely');
    }
  );

  await runTest(
    '[S3] Built-in SQL formatter uppercases keywords, indents clauses, preserves literals, and is idempotent',
    () => {
      const messy =
        "select c.email, count(o.id) as order_cnt from customers c inner join orders o on o.customer_id = c.id where c.tier = 'select from where' group by c.email order by order_cnt desc limit 10;";
      const formattedOnce = CodeLabSql.formatSql(messy, {
        dialect: 'postgres',
        indent: 2,
        keywordCase: 'upper'
      });
      const formattedTwice = CodeLabSql.formatSql(formattedOnce, {
        dialect: 'postgres',
        indent: 2,
        keywordCase: 'upper'
      });

      assert.equal(formattedOnce, formattedTwice, 'formatSql must be idempotent');
      assert.match(formattedOnce, /^SELECT\b/);
      assert.match(formattedOnce, /\nFROM customers c/);
      assert.match(formattedOnce, /\nINNER JOIN orders o/);
      assert.match(formattedOnce, /\nWHERE c\.tier = 'select from where'/);
      assert.match(formattedOnce, /\nGROUP BY c\.email/);
      assert.match(formattedOnce, /\nORDER BY order_cnt DESC/);
    }
  );

  await runTest(
    '[S4] Schema-aware autocomplete resolves table aliases (SELECT o.), CTEs, PK/FK badges, and suppresses in strings/comments',
    () => {
      const query =
        'WITH recent_cte AS (SELECT 1) SELECT o. FROM customers c JOIN orders o ON o.customer_id = c.id';
      const dotOffset = query.indexOf('o.') + 2;

      const items = CodeLabSql.completeSql(query, dotOffset, ECOMMERCE_SCHEMA, 'postgres');
      const labels = items.map((it) => it.label);
      assert.deepEqual(
        labels,
        ['id', 'customer_id', 'total_cents', 'payload', 'created_at'],
        'typing o. must resolve alias o -> orders columns'
      );
      const pkCol = items.find((it) => it.label === 'id');
      const fkCol = items.find((it) => it.label === 'customer_id');
      assert.equal(pkCol.secondaryBadge, 'PK');
      assert.equal(fkCol.secondaryBadge, 'FK→customers.id');

      // FROM clause suggests schema tables + CTEs
      const fromQuery = 'WITH active_users AS (SELECT 1) SELECT * FROM ';
      const fromItems = CodeLabSql.completeSql(
        fromQuery,
        fromQuery.length,
        ECOMMERCE_SCHEMA,
        'postgres'
      );
      assert.ok(fromItems.some((it) => it.kind === 'table' && it.label === 'orders'));
      assert.ok(fromItems.some((it) => it.kind === 'cte' && it.label === 'active_users'));

      // Never suggest inside string literal or line comment
      const inStr = "SELECT 'o.";
      assert.equal(
        CodeLabSql.completeSql(inStr, inStr.length, ECOMMERCE_SCHEMA, 'postgres').length,
        0
      );
      const inComment = 'SELECT 1 -- o.';
      assert.equal(
        CodeLabSql.completeSql(inComment, inComment.length, ECOMMERCE_SCHEMA, 'postgres').length,
        0
      );
    }
  );

  await runTest(
    '[S5] parseSqlEngineError maps PostgreSQL/PGlite POSITION + HINT and SQLite near "..." to exact token spans',
    () => {
      const badPg = 'SELECT id,\n       totl_cents\nFROM orders;';
      const pos = badPg.indexOf('totl_cents') + 1; // 1-based Postgres position
      const pgDiag = CodeLabSql.parseSqlEngineError(
        {
          message:
            'ERROR: column "totl_cents" does not exist\nHINT: Perhaps you meant to reference the column "orders.total_cents".',
          position: String(pos)
        },
        badPg,
        'postgres'
      );
      assert.equal(pgDiag.line, 2);
      assert.equal(badPg.slice(pgDiag.fromOffset, pgDiag.toOffset), 'totl_cents');
      assert.match(pgDiag.hint || '', /orders\.total_cents/);

      const badSqlite = 'SELECT id FORM orders;';
      const liteDiag = CodeLabSql.parseSqlEngineError(
        new Error('SQLITE_ERROR: near "FORM": syntax error'),
        badSqlite,
        'sqlite'
      );
      assert.equal(liteDiag.line, 1);
      assert.equal(badSqlite.slice(liteDiag.fromOffset, liteDiag.toOffset), 'FORM');
    }
  );

  await runTest(
    '[S6] createSqlEditor mounts 5+ inline instances safely and handles Cmd+Enter selection, format, comment toggle, Esc->Tab, and diagnostics',
    () => {
      // Mount 5 inline SQL editors on the same page simultaneously
      const inlineInstances = [];
      for (let i = 0; i < 5; i++) {
        const box = doc.createElement('div');
        doc.body.appendChild(box);
        const ed = CodeLabSql.createSqlEditor(box, {
          mode: 'inline',
          dialect: 'postgres',
          value: `SELECT ${i + 1} AS step_num;`,
          minLines: 2,
          maxLines: 8
        });
        inlineInstances.push(ed);
        assert.equal(box.querySelectorAll('.cl-sql-textarea').length, 1);
        assert.equal(
          box.querySelectorAll('.cl-sql-toolbar').length,
          0,
          'inline mode hides heavy toolbar by default'
        );
      }
      assert.equal(inlineInstances[4].getValue(), 'SELECT 5 AS step_num;');
      for (const ed of inlineInstances) ed.destroy();

      // Full playground editor ergonomics & accessibility test
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const runCalls = [];
      const editor = CodeLabSql.createSqlEditor(host, {
        mode: 'playground',
        dialect: 'postgres',
        schema: ECOMMERCE_SCHEMA,
        theme: 'light',
        value: 'select id from customers;\nselect count(*) from orders;',
        onRun: (payload) => runCalls.push(payload)
      });

      const rootEl = host.querySelector('.cl-sql-root');
      const textarea = host.querySelector('.cl-sql-textarea');
      const completionList =
        (document.body && document.body.querySelector('.cl-sql-completions')) ||
        host.querySelector('.cl-sql-completions');
      const srStatus = host.querySelector('.cl-sql-sr-only');
      assert.equal(rootEl.getAttribute('data-theme'), 'light');
      assert.equal(textarea.getAttribute('role'), 'combobox');
      assert.equal(
        textarea.getAttribute('aria-multiline'),
        null,
        'aria-multiline must be omitted on role="combobox"'
      );
      assert.equal(textarea.getAttribute('aria-haspopup'), 'listbox');
      assert.equal(textarea.getAttribute('aria-autocomplete'), 'list');
      assert.equal(textarea.getAttribute('aria-controls'), completionList.id);
      assert.equal(textarea.getAttribute('aria-expanded'), 'false');
      assert.equal(textarea.getAttribute('aria-activedescendant'), null);
      assert.equal(completionList.getAttribute('role'), 'listbox');
      assert.equal(completionList.getAttribute('aria-label'), 'SQL Completions');
      assert.equal(srStatus.getAttribute('role'), 'status');
      assert.equal(srStatus.getAttribute('aria-live'), 'polite');

      // 1. Cmd+Enter with selection runs ONLY selectedSql as effectiveSql
      const fullVal = editor.getValue();
      const secondStmtStart = fullVal.indexOf('select count(*)');
      textarea.selectionStart = secondStmtStart;
      textarea.selectionEnd = fullVal.length;
      fireKey(textarea, { key: 'Enter', metaKey: true });
      assert.equal(runCalls.length, 1);
      assert.equal(runCalls[0].selectedSql, 'select count(*) from orders;');
      assert.equal(runCalls[0].effectiveSql, 'select count(*) from orders;');
      assert.equal(runCalls[0].sql, fullVal);

      // 2. IME composition guard: Enter while composing must NOT trigger run
      fireKey(textarea, { key: 'Enter', metaKey: true, isComposing: true });
      assert.equal(runCalls.length, 1, 'IME composition Enter must not submit query');

      // 3. Shift+Alt+F formats SQL
      textarea.selectionStart = 0;
      textarea.selectionEnd = 0;
      fireKey(textarea, { key: 'F', shiftKey: true, altKey: true });
      assert.match(editor.getValue(), /^SELECT\s+id\nFROM customers;/);

      // 4. Cmd+/ toggles `-- ` line comment on and off
      textarea.selectionStart = 0;
      textarea.selectionEnd = 6;
      fireKey(textarea, { key: '/', metaKey: true });
      assert.match(editor.getValue(), /^-- SELECT/);
      fireKey(textarea, { key: '/', metaKey: true });
      assert.match(editor.getValue(), /^SELECT/);

      // 5. Esc enables Tab-moves-focus mode (WCAG 2.1.2 no keyboard trap)
      fireKey(textarea, { key: 'Escape' });
      const tabAfterEsc = fireKey(textarea, { key: 'Tab' });
      assert.equal(
        tabAfterEsc.defaultPrevented,
        false,
        'After Esc, Tab must not preventDefault so focus leaves editor'
      );

      // 6. Diagnostics wavy underline + ARIA live region + clearDiagnostics
      const diag = CodeLabSql.parseSqlEngineError(
        new Error('SQLITE_ERROR: near "customers": table missing'),
        editor.getValue(),
        'sqlite'
      );
      editor.setDiagnostics([diag]);
      assert.ok(host.querySelector('.cl-sql-diag-error'), 'backdrop renders wavy error span');
      const diagBanner = host.querySelector('.cl-sql-diagnostics');
      assert.equal(diagBanner.getAttribute('data-visible'), 'true');
      editor.clearDiagnostics();
      assert.equal(diagBanner.getAttribute('data-visible'), 'false');

      // 7. insertAtCursor for clickable schema pills
      editor.setValue('SELECT  FROM orders;');
      textarea.selectionStart = 7;
      textarea.selectionEnd = 7;
      editor.insertAtCursor('total_cents');
      assert.equal(editor.getValue(), 'SELECT total_cents FROM orders;');

      editor.destroy();
    }
  );

  await runTest(
    '[S7] CodeLabWorkbench supports SQL Guided Labs (single-file chrome, custom sqlRunner, and built-in SQLite fallback)',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const runnerRequests = [];
      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT id, total_cents FROM orders WHERE total_cents > 1000;',
        steps: [
          {
            id: 'step-1',
            title: 'Filter High-Value Orders',
            instructions: 'Select orders above 1000 cents.'
          },
          {
            id: 'step-2',
            title: 'Aggregate by Customer',
            instructions: 'Group totals by customer_id.'
          }
        ],
        sqlRunner: async (req) => {
          runnerRequests.push(req);
          return {
            columns: ['id', 'total_cents'],
            rows: [
              [101, 4500],
              [102, 8900]
            ],
            rowCount: 2,
            durationMs: 1.8,
            verification: {
              passed: true,
              message: 'Step 1 verified: 2 high-value orders returned.'
            }
          };
        }
      });

      assert.equal(
        mountEl.classList.contains('is-sql-single-file') ||
          Boolean(mountEl.querySelector('.is-sql-single-file')),
        true,
        'single-file SQL workbench hides multi-file explorer noise'
      );

      const res = await wb.runSql('verify');
      assert.equal(runnerRequests.length, 1);
      assert.equal(runnerRequests[0].dialect, 'postgres');
      assert.equal(runnerRequests[0].mode, 'verify');
      assert.equal(res.rowCount, 2);
      assert.equal(
        wb.completedSteps.has('step-1'),
        true,
        'passing sqlRunner verification marks Guided Lab step complete'
      );

      const tableHtml = mountEl.innerHTML;
      assert.ok(
        tableHtml.includes('cl-sql-results-table'),
        'workbench renders semantic SQL results table'
      );
      assert.ok(
        tableHtml.includes('4500') && tableHtml.includes('8900'),
        'SQL result cells rendered'
      );
      wb.destroy();

      // Built-in SQLite fallback when no custom `sqlRunner` is supplied
      const fallbackEl = doc.createElement('div');
      doc.body.appendChild(fallbackEl);
      const wbFallback = new CodeLabWorkbench(fallbackEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        code: `
        CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);
        INSERT INTO items (id, name) VALUES (1, 'B-Tree'), (2, 'WAL');
        SELECT id, name FROM items ORDER BY id;
      `
      });
      const fallbackRes = await wbFallback.runSql('run');
      assert.equal(fallbackRes.rowCount, 2);
      assert.deepEqual(fallbackRes.columns, ['id', 'name']);
      wbFallback.destroy();
    }
  );

  await runTest(
    '[S8] highlightSql sorted diagnostic sweep produces byte-identical HTML to first-match reference on overlapping diagnostics',
    () => {
      const sql =
        'SELECT o.id, o.total_cents, c.email\nFROM orders o\nJOIN customers c ON c.id = o.customer_id\nWHERE o.total_cents > 100;';
      const diagnostics = [
        // Later range appears FIRST in diagnostics array (must win over broader earlier-starting range)
        {
          severity: 'error',
          message: 'first-in-array-error <check>',
          fromOffset: sql.indexOf('total_cents'),
          toOffset: sql.indexOf('total_cents') + 'total_cents'.length
        },
        // Broad warning spanning line 1 (starts earlier than diagnostic 0, must lose on `total_cents`, win on `SELECT`, `o`, `id`, `c`, `email`)
        { severity: 'warning', message: 'broad-line-1-warning', line: 1 },
        // Exact same span as diagnostic 0 with different severity (must lose to diagnostic 0)
        {
          severity: 'info',
          message: 'duplicate-span-info',
          fromOffset: sql.indexOf('total_cents'),
          toOffset: sql.indexOf('total_cents') + 'total_cents'.length
        },
        // Line+column diagnostic on line 3
        { severity: 'info', message: 'line3-col-info', line: 3, column: 6 },
        // Line 4 second `total_cents`
        {
          severity: 'warning',
          message: 'line4-warning',
          fromOffset: sql.lastIndexOf('total_cents'),
          toOffset: sql.lastIndexOf('total_cents') + 'total_cents'.length
        }
      ];

      // Reference O(T * D) implementation matching baseline commit ebf3d46
      function referenceHighlight(src, dialect, diags) {
        const tokens = CodeLabSql.tokenizeSql(src, dialect);
        const lineStarts = [0];
        for (let i = 0; i < src.length; i++) {
          if (src[i] === '\n') lineStarts.push(i + 1);
        }
        const ranges = [];
        for (const d of diags) {
          let from = d.fromOffset;
          let to = d.toOffset;
          if (from === undefined && d.line !== undefined && d.line >= 1) {
            const lineIdx = Math.min(d.line - 1, lineStarts.length - 1);
            const lineStart = lineStarts[lineIdx];
            const nextNl = src.indexOf('\n', lineStart);
            const lineEnd = nextNl === -1 ? src.length : nextNl;
            if (d.column !== undefined && d.column >= 1) {
              from = Math.min(lineStart + d.column - 1, lineEnd);
              let tokEnd = from;
              while (tokEnd < lineEnd && !/\s|[(),;]/.test(src[tokEnd])) tokEnd++;
              to = tokEnd > from ? tokEnd : Math.min(from + 1, lineEnd);
            } else {
              from = lineStart;
              to = lineEnd;
            }
          }
          if (from !== undefined) {
            const safeFrom = Math.max(0, Math.min(from, src.length));
            const safeTo = Math.max(safeFrom + 1, Math.min(to ?? safeFrom + 1, src.length));
            if (safeFrom < src.length) {
              ranges.push({ from: safeFrom, to: safeTo, severity: d.severity, message: d.message });
            }
          }
        }
        const clsMap = {
          keyword: 'cl-sql-tok-kw',
          function: 'cl-sql-tok-fn',
          type: 'cl-sql-tok-type',
          cast: 'cl-sql-tok-type',
          string: 'cl-sql-tok-str',
          number: 'cl-sql-tok-num',
          operator: 'cl-sql-tok-op',
          param: 'cl-sql-tok-param',
          'quoted-ident': 'cl-sql-tok-qident',
          comment: 'cl-sql-tok-comment'
        };
        const parts = [];
        for (const tok of tokens) {
          const cls = clsMap[tok.type] || null;
          const overlapping = ranges.find((r) => tok.start < r.to && tok.end > r.from);
          const escaped = CodeLabSql.escapeSqlHtml(tok.value);
          let rendered = cls ? `<span class="${cls}">${escaped}</span>` : escaped;
          if (overlapping && tok.type !== 'whitespace') {
            const diagCls =
              overlapping.severity === 'error'
                ? 'cl-sql-diag-error'
                : overlapping.severity === 'warning'
                  ? 'cl-sql-diag-warning'
                  : 'cl-sql-diag-info';
            rendered = `<span class="${diagCls}" title="${CodeLabSql.escapeSqlHtml(overlapping.message)}">${rendered}</span>`;
          }
          parts.push(rendered);
        }
        if (src.endsWith('\n') || src.length === 0) parts.push(' ');
        return parts.join('');
      }

      const actual = CodeLabSql.highlightSql(sql, 'postgres', diagnostics);
      const expected = referenceHighlight(sql, 'postgres', diagnostics);
      assert.equal(
        actual,
        expected,
        'highlightSql must be byte-identical to first-match reference'
      );

      // Also verify empty diagnostics and trailing newline
      assert.equal(
        CodeLabSql.highlightSql(sql + '\n', 'postgres', []),
        referenceHighlight(sql + '\n', 'postgres', []),
        'highlightSql with empty diagnostics and trailing newline must match'
      );
    }
  );

  await runTest(
    '[S9] Single-pass tokenization on input events, lazy alias extraction, and maxItems early exit',
    () => {
      const esbuild = require('esbuild');
      const vm = require('node:vm');
      const built = esbuild.buildSync({
        entryPoints: [path.resolve(__dirname, '..', 'packages', 'sql', 'src', 'index.ts')],
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'neutral',
        mainFields: ['module', 'main']
      });
      let code = built.outputFiles[0].text;
      assert.ok(code.includes('function tokenizeSql('), 'unminified bundle exposes tokenizeSql');
      assert.ok(
        code.includes('function extractTableAliasesFromTokens('),
        'unminified bundle exposes extractTableAliasesFromTokens'
      );
      code = code.replace(
        /function tokenizeSql\(([^)]*)\)\s*\{/,
        'function tokenizeSql($1) { __counts.tokenize++;'
      );
      code = code.replace(
        /function extractTableAliasesFromTokens\(([^)]*)\)\s*\{/,
        'function extractTableAliasesFromTokens($1) { __counts.aliases++;'
      );

      const counts = { tokenize: 0, aliases: 0 };
      const mod = { exports: {} };
      vm.runInNewContext(code, {
        module: mod,
        exports: mod.exports,
        __counts: counts,
        document: doc,
        window: globalThis.window,
        MutationObserver: globalThis.MutationObserver,
        setTimeout
      });
      const InstrumentedSql = mod.exports;

      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const editor = InstrumentedSql.createSqlEditor(host, {
        mode: 'inline',
        dialect: 'postgres',
        schema: ECOMMERCE_SCHEMA,
        value: 'SELECT o.id FROM customers c JOIN orders o ON o.customer_id = c.id;'
      });
      const textarea = host.querySelector('.cl-sql-textarea');

      // 1. Ordinary character input with prefix -> tokenizeSql called at most ONCE
      counts.tokenize = 0;
      counts.aliases = 0;
      textarea.value = 'SELECT tot FROM customers c JOIN orders o ON o.customer_id = c.id;';
      textarea.selectionStart = 10;
      textarea.selectionEnd = 10;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(counts.tokenize, 1, 'input with prefix must call tokenizeSql exactly once');
      assert.equal(counts.aliases, 1, 'input with prefix extracts aliases once');

      // 2. Dot qualifier input `o.` -> tokenizeSql called at most ONCE
      counts.tokenize = 0;
      counts.aliases = 0;
      textarea.value = 'SELECT o. FROM customers c JOIN orders o ON o.customer_id = c.id;';
      textarea.selectionStart = 9;
      textarea.selectionEnd = 9;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(
        counts.tokenize,
        1,
        'input with dot qualifier must call tokenizeSql exactly once'
      );
      assert.equal(counts.aliases, 1, 'dot qualifier extracts aliases once');

      // 3. Space / non-triggering cursor -> tokenizeSql called ONCE and alias extraction SKIPPED
      counts.tokenize = 0;
      counts.aliases = 0;
      textarea.value = 'SELECT o.id,  FROM customers c JOIN orders o ON o.customer_id = c.id;';
      textarea.selectionStart = 13;
      textarea.selectionEnd = 13;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(counts.tokenize, 1, 'non-triggering input must call tokenizeSql exactly once');
      assert.equal(counts.aliases, 0, 'non-triggering cursor must skip extractTableAliases');

      // 4. setDiagnostics / clearDiagnostics with unchanged SQL -> 0 tokenizeSql calls
      counts.tokenize = 0;
      editor.setDiagnostics([{ severity: 'error', message: 'boom', fromOffset: 7, toOffset: 11 }]);
      editor.clearDiagnostics();
      assert.equal(counts.tokenize, 0, 'setDiagnostics/clearDiagnostics reuse cached tokens');

      // 5. Direct completeSql skips extractTableAliases when cursor has no trigger
      counts.aliases = 0;
      const noTrigger = InstrumentedSql.completeSql(
        'SELECT 1 + ',
        11,
        ECOMMERCE_SCHEMA,
        'postgres',
        10
      );
      assert.equal(noTrigger.length, 0);
      assert.equal(counts.aliases, 0, 'completeSql skips alias extraction when no trigger');

      // 6. maxItems cap stops early and preserves exact order
      const capped = CodeLabSql.completeSql(
        'SELECT c FROM orders o',
        8,
        ECOMMERCE_SCHEMA,
        'postgres',
        2
      );
      const full = CodeLabSql.completeSql(
        'SELECT c FROM orders o',
        8,
        ECOMMERCE_SCHEMA,
        'postgres',
        40
      );
      assert.equal(capped.length, 2);
      assert.deepEqual(capped, full.slice(0, 2), 'maxItems cap preserves exact ordering');

      // 7. Unclosed string/comment & edge-case prefix checks
      assert.equal(
        CodeLabSql.completeSql('SELECT /* unclosed o.', 21, ECOMMERCE_SCHEMA, 'postgres').length,
        0
      );
      assert.equal(
        CodeLabSql.completeSql('SELECT $$unclosed o.', 20, ECOMMERCE_SCHEMA, 'postgres').length,
        0
      );
      assert.ok(
        CodeLabSql.completeSql("SELECT E'hello'", 8, ECOMMERCE_SCHEMA, 'postgres').length > 0,
        'cursor between E and quote is not inside string'
      );

      editor.destroy();
    }
  );

  await runTest(
    '[S10] updateHeightAndGutter skips gutterEl.innerHTML writes when line count and diagnostic severities are unchanged',
    () => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const editor = CodeLabSql.createSqlEditor(host, {
        mode: 'inline',
        dialect: 'postgres',
        schema: ECOMMERCE_SCHEMA,
        value: 'SELECT id\nFROM orders\nWHERE total_cents > 0;'
      });
      const textarea = host.querySelector('.cl-sql-textarea');
      const gutter = host.querySelector('.cl-sql-gutter');

      // Instrument gutter.innerHTML setter
      const protoDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(gutter), 'innerHTML');
      let gutterWrites = 0;
      Object.defineProperty(gutter, 'innerHTML', {
        configurable: true,
        get() {
          return protoDesc.get.call(this);
        },
        set(val) {
          gutterWrites++;
          protoDesc.set.call(this, val);
        }
      });

      // Ordinary character edit on same line count with no diagnostic changes -> 0 gutter writes
      textarea.value = 'SELECT id, total_cents\nFROM orders\nWHERE total_cents > 0;';
      textarea.selectionStart = 22;
      textarea.selectionEnd = 22;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(
        gutterWrites,
        0,
        'ordinary single-line edit must not rewrite gutterEl.innerHTML'
      );

      // Adding a newline changes line count -> 1 gutter write
      textarea.value = 'SELECT id, total_cents\nFROM orders\nWHERE total_cents > 0\nLIMIT 10;';
      textarea.selectionStart = textarea.value.length;
      textarea.selectionEnd = textarea.value.length;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(gutterWrites, 1, 'changing line count must rewrite gutterEl.innerHTML once');

      // Setting an offset-based diagnostic on line 2 -> 1 gutter write with data-diag="error" on line 2
      const ordersOffset = textarea.value.indexOf('orders');
      editor.setDiagnostics([
        {
          severity: 'error',
          message: 'missing table',
          fromOffset: ordersOffset,
          toOffset: ordersOffset + 6
        }
      ]);
      assert.equal(gutterWrites, 2, 'adding diagnostic must update gutterEl.innerHTML');
      const gutterLines = gutter.querySelectorAll('.cl-sql-gutter-line');
      assert.equal(gutterLines.length, 4);
      assert.equal(
        gutterLines[1].getAttribute('data-diag'),
        'error',
        'binary search resolves offset to line 2'
      );

      // Re-setting equivalent diagnostic on same line -> 0 additional gutter writes
      editor.setDiagnostics([
        {
          severity: 'error',
          message: 'different msg same line',
          fromOffset: ordersOffset,
          toOffset: ordersOffset + 6
        }
      ]);
      assert.equal(gutterWrites, 2, 'unchanged line severities must skip gutterEl.innerHTML write');

      // Clearing diagnostics -> 1 gutter write
      editor.clearDiagnostics();
      assert.equal(gutterWrites, 3, 'clearing diagnostics must update gutterEl.innerHTML');

      editor.destroy();
    }
  );

  await runTest(
    '[S11b] createSqlEditor undo/redo history covers manual input, programmatic edits, shortcuts, guards, and setValue reset',
    () => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const changes = [];
      const editor = CodeLabSql.createSqlEditor(host, {
        mode: 'inline',
        dialect: 'postgres',
        schema: ECOMMERCE_SCHEMA,
        value: 'select id from orders;',
        onChange: (val) => changes.push(val)
      });
      const textarea = host.querySelector('.cl-sql-textarea');
      const completionLists = doc.body.querySelectorAll('.cl-sql-completions');
      const completionList = completionLists[completionLists.length - 1];

      // Empty history is a clean no-op
      assert.equal(editor.undo(), false, 'undo on empty stack returns false');
      assert.equal(editor.redo(), false, 'redo on empty stack returns false');

      // 1. Manual input event
      textarea.selectionStart = 22;
      textarea.selectionEnd = 22;
      textarea.dispatchEvent(new DOMEvent('click', { bubbles: true }));
      textarea.value = 'select id, total_cents from orders;';
      textarea.selectionStart = 22;
      textarea.selectionEnd = 22;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(editor.getValue(), 'select id, total_cents from orders;');

      assert.equal(editor.undo(), true, 'undo reverts manual input');
      assert.equal(editor.getValue(), 'select id from orders;');
      assert.equal(changes[changes.length - 1], 'select id from orders;', 'undo triggers onChange');

      assert.equal(editor.redo(), true, 'redo reapplies manual input');
      assert.equal(editor.getValue(), 'select id, total_cents from orders;');
      assert.equal(
        changes[changes.length - 1],
        'select id, total_cents from orders;',
        'redo triggers onChange'
      );

      // 2. format() undo/redo (and idempotent format does not add duplicate snapshot)
      const beforeFormat = editor.getValue();
      const formatted = editor.format();
      assert.notEqual(formatted, beforeFormat);
      editor.format(); // idempotent call should not push duplicate snapshot
      assert.equal(editor.undo(), true, 'undo reverts format()');
      assert.equal(editor.getValue(), beforeFormat);
      assert.equal(editor.redo(), true, 'redo reapplies format()');
      assert.equal(editor.getValue(), formatted);

      // 3. toggleLineComments (Cmd+/) undo/redo
      textarea.selectionStart = 0;
      textarea.selectionEnd = 6;
      fireKey(textarea, { key: '/', metaKey: true });
      assert.match(editor.getValue(), /^-- /);
      assert.equal(editor.undo(), true, 'undo reverts toggleLineComments');
      assert.equal(editor.getValue(), formatted);
      assert.equal(editor.redo(), true, 'redo reapplies toggleLineComments');
      assert.match(editor.getValue(), /^-- /);
      editor.undo();

      // 4. Tab indent & Shift+Tab outdent undo/redo
      textarea.selectionStart = 0;
      textarea.selectionEnd = 0;
      fireKey(textarea, { key: 'Tab' });
      assert.equal(editor.getValue().startsWith('  '), true);
      fireKey(textarea, { key: 'Tab', shiftKey: true });
      assert.equal(editor.getValue(), formatted);
      assert.equal(editor.undo(), true, 'undo reverts Shift+Tab outdent');
      assert.equal(editor.getValue().startsWith('  '), true);
      assert.equal(editor.undo(), true, 'undo reverts Tab indent');
      assert.equal(editor.getValue(), formatted);

      // 5. Auto-indent on Enter & auto-pairing undo/redo
      editor.setValue('SELECT');
      assert.equal(editor.undo(), false, 'setValue resets undo history');
      textarea.selectionStart = 6;
      textarea.selectionEnd = 6;
      fireKey(textarea, { key: 'Enter' });
      assert.equal(editor.getValue(), 'SELECT\n  ');
      assert.equal(editor.undo(), true, 'undo reverts auto-indent Enter');
      assert.equal(editor.getValue(), 'SELECT');

      textarea.selectionStart = 6;
      textarea.selectionEnd = 6;
      fireKey(textarea, { key: '(' });
      assert.equal(editor.getValue(), 'SELECT()');
      assert.equal(editor.undo(), true, 'undo reverts auto-pairing');
      assert.equal(editor.getValue(), 'SELECT');

      // 6. insertAtCursor undo/redo
      editor.setValue('SELECT  FROM orders;');
      textarea.selectionStart = 7;
      textarea.selectionEnd = 7;
      editor.insertAtCursor('total_cents');
      assert.equal(editor.getValue(), 'SELECT total_cents FROM orders;');
      assert.equal(textarea.selectionStart, 18);
      assert.equal(editor.undo(), true, 'undo reverts insertAtCursor');
      assert.equal(editor.getValue(), 'SELECT  FROM orders;');
      assert.equal(textarea.selectionStart, 7, 'undo restores pre-insert cursor position');
      assert.equal(editor.redo(), true, 'redo reapplies insertAtCursor');
      assert.equal(editor.getValue(), 'SELECT total_cents FROM orders;');
      assert.equal(textarea.selectionStart, 18, 'redo restores post-insert cursor position');

      // 7. Completion applyCompletion undo/redo + completion dismissal on undo
      editor.setValue('SELECT o. FROM orders o');
      textarea.value = 'SELECT o. FROM orders o';
      textarea.selectionStart = 9;
      textarea.selectionEnd = 9;
      textarea.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(completionList.getAttribute('data-open'), 'true', 'completions open for o.');
      fireKey(textarea, { key: 'Enter' });
      assert.equal(editor.getValue(), 'SELECT o.id FROM orders o');
      assert.equal(editor.undo(), true, 'undo reverts applyCompletion');
      assert.equal(editor.getValue(), 'SELECT o. FROM orders o');
      assert.equal(completionList.getAttribute('data-open'), 'false', 'undo dismisses completions');
      assert.equal(editor.redo(), true, 'redo reapplies applyCompletion');
      assert.equal(editor.getValue(), 'SELECT o.id FROM orders o');

      // 8. Keyboard shortcuts (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y) + IME & readOnly guards
      fireKey(textarea, { key: 'z', metaKey: true, isComposing: true });
      assert.equal(
        editor.getValue(),
        'SELECT o.id FROM orders o',
        'IME composition Cmd+Z must not undo'
      );

      fireKey(textarea, { key: 'z', ctrlKey: true });
      assert.equal(editor.getValue(), 'SELECT o. FROM orders o', 'Ctrl+Z undoes');

      fireKey(textarea, { key: 'Z', ctrlKey: true, shiftKey: true });
      assert.equal(editor.getValue(), 'SELECT o.id FROM orders o', 'Ctrl+Shift+Z redoes');

      fireKey(textarea, { key: 'z', metaKey: true });
      assert.equal(editor.getValue(), 'SELECT o. FROM orders o', 'Cmd+Z undoes');

      fireKey(textarea, { key: 'y', ctrlKey: true });
      assert.equal(editor.getValue(), 'SELECT o.id FROM orders o', 'Ctrl+Y redoes');

      editor.setReadOnly(true);
      assert.equal(editor.undo(), false, 'readOnly blocks undo()');
      fireKey(textarea, { key: 'z', ctrlKey: true });
      assert.equal(editor.getValue(), 'SELECT o.id FROM orders o', 'readOnly blocks Ctrl+Z');
      editor.setReadOnly(false);

      // 9. Bounded stack (max 100 entries)
      editor.setValue('SELECT 0;');
      for (let i = 1; i <= 115; i++) {
        textarea.selectionStart = editor.getValue().length;
        textarea.selectionEnd = editor.getValue().length;
        editor.insertAtCursor(` ${i}`);
      }
      let undoCount = 0;
      while (editor.undo()) undoCount++;
      assert.equal(undoCount, 100, 'undo stack is bounded to 100 snapshots');

      editor.destroy();
    }
  );

  await runTest(
    '[S12] escapeSqlHtml and highlightSql escape all five HTML characters including single quotes and handle nullish inputs',
    () => {
      assert.equal(
        CodeLabSql.escapeSqlHtml(`& < > " '`),
        '&amp; &lt; &gt; &quot; &#39;',
        'escapeSqlHtml must escape &, <, >, ", and single quote'
      );
      assert.equal(CodeLabSql.escapeSqlHtml(null), '', 'escapeSqlHtml(null) returns empty string');
      assert.equal(
        CodeLabSql.escapeSqlHtml(undefined),
        '',
        'escapeSqlHtml(undefined) returns empty string'
      );

      const highlighted = CodeLabSql.highlightSql("SELECT 'O''Brien' <tag> & \"col\"", 'postgres');
      assert.ok(
        highlighted.includes('&#39;'),
        'highlightSql escapes single quotes in SQL string literals'
      );
      assert.ok(highlighted.includes('&lt;'), 'highlightSql escapes <');
      assert.ok(highlighted.includes('&gt;'), 'highlightSql escapes >');
      assert.ok(highlighted.includes('&amp;'), 'highlightSql escapes &');
      assert.ok(highlighted.includes('&quot;'), 'highlightSql escapes "');
    }
  );

  await runTest(
    '[S8] Guided SQL toolbar exposes Explain Plan, non-verify runs do not auto-complete steps, and editor overlays/shortcuts behave cleanly',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const runnerModes = [];
      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        code: 'SELECT 1 AS n;',
        steps: [
          { id: 's1', title: 'Step 1', instructions: 'Write query.' },
          { id: 's2', title: 'Step 2', instructions: 'Inspect plan.' }
        ],
        sqlRunner: async (req) => {
          runnerModes.push(req.mode);
          if (req.mode === 'explain') {
            return {
              columns: ['id', 'parent', 'detail'],
              rows: [[0, 0, 'SEARCH orders USING INDEX idx_orders_customer_status']],
              rowCount: 1,
              plan: 'SEARCH orders USING INDEX idx_orders_customer_status'
            };
          }
          return {
            columns: ['n'],
            rows: [[1]],
            rowCount: 1,
            verification: req.mode === 'verify' ? { passed: true, message: 'Verified!' } : undefined
          };
        }
      });

      // Guided SQL toolbar must render Run Query, Explain Plan, and Verify Step
      const explainBtn = mountEl.querySelector('[data-cl-action="explain-sql"]');
      assert.ok(explainBtn, 'Guided SQL toolbar renders Explain Plan button');
      assert.ok(
        mountEl.querySelector('[data-cl-action="run-demo"]'),
        'Guided SQL toolbar renders Run Query button'
      );
      assert.ok(
        mountEl.querySelector('[data-cl-action="verify-step"]'),
        'Guided SQL toolbar renders Verify Step button'
      );

      // Run and Explain must NOT mark Step 1 completed
      await wb.runSql('run');
      assert.equal(
        wb.completedSteps.has('s1'),
        false,
        'runSql("run") must not auto-complete Step 1'
      );
      await wb.runSql('explain');
      assert.equal(
        wb.completedSteps.has('s1'),
        false,
        'runSql("explain") must not auto-complete Step 1'
      );
      assert.match(wb.lastSqlResult.plan || '', /idx_orders_customer_status/);

      // Explicit verify marks Step 1 completed
      await wb.runSql('verify');
      assert.equal(
        wb.completedSteps.has('s1'),
        true,
        'runSql("verify") marks Step 1 completed when passing'
      );
      assert.deepEqual(runnerModes, ['run', 'explain', 'verify']);
      wb.destroy();

      // Inline editor: portal completions outside .cl-sql-surface, cleanup on destroy, input clears diagnostics, Cmd/Ctrl+Shift+F free, Esc pill visible
      const inlineHost = doc.createElement('div');
      doc.body.appendChild(inlineHost);
      const portalsBefore = doc.body.querySelectorAll('.cl-sql-completions').length;
      const inlineEd = CodeLabSql.createSqlEditor(inlineHost, {
        mode: 'inline',
        dialect: 'postgres',
        schema: ECOMMERCE_SCHEMA,
        value: 'select id from customers;',
        minLines: 3,
        maxLines: 6
      });
      const ta = inlineHost.querySelector('.cl-sql-textarea');
      const surface = inlineHost.querySelector('.cl-sql-surface');
      assert.equal(
        surface.querySelectorAll('.cl-sql-completions').length,
        0,
        '.cl-sql-completions must NOT be mounted inside .cl-sql-surface'
      );
      assert.equal(
        doc.body.querySelectorAll('.cl-sql-completions').length,
        portalsBefore + 1,
        '.cl-sql-completions is mounted in body portal'
      );

      // Cmd/Ctrl+Shift+F must NOT be intercepted or format SQL
      const unformatted = inlineEd.getValue();
      const cmdShiftF = fireKey(ta, { key: 'F', metaKey: true, shiftKey: true });
      assert.equal(
        cmdShiftF.defaultPrevented,
        false,
        'Cmd+Shift+F must not be prevented by SQL editor'
      );
      assert.equal(inlineEd.getValue(), unformatted, 'Cmd+Shift+F must not format SQL');

      // Shift+Alt+F still formats SQL
      const shiftAltF = fireKey(ta, { key: 'F', shiftKey: true, altKey: true });
      assert.equal(shiftAltF.defaultPrevented, true, 'Shift+Alt+F is handled by SQL editor');
      assert.match(inlineEd.getValue(), /^SELECT\s+id\nFROM customers;/);

      // Typing clears active diagnostics and aria-invalid immediately
      const errDiag = CodeLabSql.parseSqlEngineError(
        { message: 'ERROR: column "id" does not exist', position: '8' },
        inlineEd.getValue(),
        'postgres'
      );
      inlineEd.setDiagnostics([errDiag]);
      assert.equal(ta.getAttribute('aria-invalid'), 'true');
      assert.ok(inlineHost.querySelector('.cl-sql-diag-error'));
      ta.value = inlineEd.getValue() + ' ';
      ta.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(inlineEd.getDiagnostics().length, 0, 'input clears active diagnostics');
      assert.equal(ta.getAttribute('aria-invalid'), null, 'input resets aria-invalid');
      assert.equal(
        inlineHost.querySelectorAll('.cl-sql-diag-error').length,
        0,
        'input clears stale diagnostic highlight'
      );

      // Esc in inline mode toggles visible tab-mode-indicator pill
      const tabPill = inlineHost.querySelector('.cl-sql-tab-pill[data-role="tab-mode-indicator"]');
      assert.ok(tabPill, 'inline mode renders compact tab-mode-indicator pill');
      assert.equal(tabPill.getAttribute('data-visible'), 'false');
      fireKey(ta, { key: 'Escape' });
      assert.equal(tabPill.getAttribute('data-visible'), 'true');
      assert.ok(tabPill.textContent.includes('Tab moves focus'));

      // destroy() removes portal node cleanly
      inlineEd.destroy();
      assert.equal(
        doc.body.querySelectorAll('.cl-sql-completions').length,
        portalsBefore,
        'destroy() removes portal completion list'
      );
    }
  );

  await runTest(
    '[S9] SQL results table renders data-col-label without inline style attribute for multiline and special-character column labels',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const inertSql = "SELECT 'a\n; outline: 2px solid magenta;'";
      const wbSqlite = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        entry: 'query.sql',
        files: { 'query.sql': inertSql }
      });
      try {
        await wbSqlite.runSql('run');
        const html = mountEl.innerHTML;
        assert.ok(html.includes('cl-sql-results-table'), 'renders SQL results table');
        assert.ok(
          !html.includes('--col-label'),
          'does not emit inline --col-label CSS custom property'
        );
        assert.ok(
          !/<td\b[^>]*\bstyle=/.test(html),
          'SQL data cells must not have an inline style attribute'
        );
        const match = html.match(/<td\s+data-col-label="([^"]*)">/);
        assert.ok(match, 'renders data-col-label attribute on <td>');
        assert.ok(
          !/[\r\n\f\u0000-\u001f]/.test(match[1]),
          'normalizes newline and control characters in data-col-label'
        );
      } finally {
        wbSqlite.destroy();
      }

      const edgeEl = doc.createElement('div');
      doc.body.appendChild(edgeEl);
      const wbEdges = new CodeLabWorkbench(edgeEl, {
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT 1;',
        sqlRunner: async () => ({
          columns: ['email', '', undefined, 'a"b\'c\\d<e>\r\n\t;color:red'],
          rows: [['ada@example.org', 'empty', 'missing', 'special']],
          rowCount: 1,
          durationMs: 0.4
        })
      });
      try {
        await wbEdges.runSql('run');
        const edgeHtml = edgeEl.innerHTML;
        assert.ok(
          !/<td\b[^>]*\bstyle=/.test(edgeHtml),
          'edge-case SQL data cells must not have an inline style attribute'
        );
        assert.ok(
          edgeHtml.includes('<td data-col-label="email">ada@example.org</td>'),
          'preserves normal column label'
        );
        assert.ok(
          edgeHtml.includes('<td data-col-label="">empty</td>'),
          'renders empty string for empty column label'
        );
        assert.ok(
          edgeHtml.includes('<td data-col-label="">missing</td>'),
          'renders empty string for missing column label without null/undefined'
        );
        assert.ok(
          edgeHtml.includes(
            '<td data-col-label="a&quot;b&#39;c\\d&lt;e&gt; ;color:red">special</td>'
          ),
          'HTML-escapes quotes and metacharacters while preserving backslashes and normalizing control chars'
        );
      } finally {
        wbEdges.destroy();
      }
    }
  );

  await runTest(
    '[S13] Cloud IDE defers /dist/code-lab.js, omits duplicate /dist/code-lab-sql.css, and dist/code-lab-sql.css is minified',
    () => {
      const indexAstroPath = path.join(
        loader.ROOT,
        'examples',
        'cloud-ide',
        'src',
        'pages',
        'index.astro'
      );
      const indexAstro = fs.readFileSync(indexAstroPath, 'utf8');
      assert.ok(
        indexAstro.includes('<script is:inline defer src="/dist/code-lab.js"></script>'),
        'examples/cloud-ide/src/pages/index.astro must defer /dist/code-lab.js'
      );
      assert.equal(
        indexAstro.includes('/dist/code-lab-sql.css'),
        false,
        'examples/cloud-ide/src/pages/index.astro must not link duplicate /dist/code-lab-sql.css'
      );

      const cloudIdeSqlCss = path.join(
        loader.ROOT,
        'examples',
        'cloud-ide',
        'public',
        'dist',
        'code-lab-sql.css'
      );
      assert.equal(
        fs.existsSync(cloudIdeSqlCss),
        false,
        'examples/cloud-ide/public/dist/code-lab-sql.css must not be copied'
      );

      const distSqlCssPath = path.join(loader.DIST, 'code-lab-sql.css');
      const distSqlCss = fs.readFileSync(distSqlCssPath, 'utf8');
      assert.ok(distSqlCss.length > 0, 'dist/code-lab-sql.css must remain populated');
      assert.ok(
        distSqlCss.length < 16000,
        `Expected minified dist/code-lab-sql.css (< 16000 B), got ${distSqlCss.length} B`
      );
      assert.equal(
        distSqlCss.includes('/*'),
        false,
        'dist/code-lab-sql.css should have comments stripped by esbuild minification'
      );
    }
  );

  await runTest(
    '[S14] SqliteDatabase LIKE uses deterministic two-pointer wildcard matching without ReDoS backtracking',
    () => {
      const SqliteDb = loader.runtime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [1, 'Alpha_Beta']);
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [2, 'foo.bar[0](baz)+*?$^\\|{a}']);
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [3, 'line1\nline2']);
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [4, '']);
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [5, null]);
      db.run('INSERT INTO items (id, name) VALUES (?, ?)', [6, 'a'.repeat(30)]);

      // Case-insensitive matching with % and _ wildcards
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE 'alpha%beta'")
          .all()
          .map((r) => r.id),
        [1],
        'case-insensitive % wildcard match'
      );
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE 'ALPHA_BETA'")
          .all()
          .map((r) => r.id),
        [1],
        'case-insensitive _ wildcard match'
      );
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE 'a%%%%b_t_'")
          .all()
          .map((r) => r.id),
        [1],
        'consecutive % wildcards collapse cleanly'
      );

      // Literal regex metacharacters without escaping
      assert.deepEqual(
        db
          .query('SELECT id FROM items WHERE name LIKE ?')
          .all('foo.bar[0](baz)+*?$^\\|{a}')
          .map((r) => r.id),
        [2],
        'regex metacharacters match literally'
      );
      assert.deepEqual(
        db
          .query('SELECT id FROM items WHERE name LIKE ?')
          .all('fooXbar[0](baz)+*?$^\\|{a}')
          .map((r) => r.id),
        [],
        'literal dot does not act as regex wildcard'
      );

      // Newline matching with % and _
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE 'line1_line2'")
          .all()
          .map((r) => r.id),
        [3],
        '_ matches newline character'
      );
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE 'line1%line2'")
          .all()
          .map((r) => r.id),
        [3],
        '% matches newline character'
      );

      // Empty strings and null columns (String(row[col] ?? '') coercion)
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE ''")
          .all()
          .map((r) => r.id),
        [4, 5],
        'empty pattern matches empty string and null columns coerced to empty string'
      );
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE '%'")
          .all()
          .map((r) => r.id),
        [1, 2, 3, 4, 5, 6],
        '% matches all rows including empty and null'
      );
      assert.deepEqual(
        db
          .query("SELECT id FROM items WHERE name LIKE '_'")
          .all()
          .map((r) => r.id),
        [],
        '_ does not match empty string or null'
      );

      // Adversarial repeated %a patterns stay bounded (no CWE-1333 ReDoS backtracking)
      const timings = [];
      for (const k of [4, 6, 8, 10, 20]) {
        const pat = '%a'.repeat(k) + '%b';
        const t0 = performance.now();
        const rows = db.query(`SELECT name FROM items WHERE name LIKE '${pat}'`).all();
        const dt = performance.now() - t0;
        timings.push({ k, dt });
        assert.deepEqual(rows, [], `adversarial pattern k=${k} should not match`);
        assert.ok(
          dt < 100,
          `LIKE with adversarial pattern k=${k} took ${dt.toFixed(2)}ms (expected < 100ms)`
        );
      }
      assert.ok(
        timings.every((t) => t.dt < 100),
        'all adversarial LIKE patterns remain bounded'
      );
    }
  );

  await runTest(
    '[S14b] Pure CSV (RFC 4180 + formula sanitization), JSON, and Markdown serializers handle NULL, objects, quotes, newlines, and pipes',
    () => {
      const sampleSet = {
        columns: ['id', 'note', 'score', 'meta', 'formula'],
        rows: [
          [1, 'Hello, "world"\nline 2', -42, { ok: true }, '=SUM(A1:A2)'],
          [2, 'a | b', null, undefined, '+cmd']
        ],
        rowCount: 2
      };

      const csv = CodeLabSql.serializeSqlResultToCsv(sampleSet);
      const csvLines = csv.split('\r\n');
      assert.equal(csvLines[0], 'id,note,score,meta,formula');
      assert.ok(
        csv.includes('"Hello, ""world""\nline 2"'),
        'RFC 4180 quotes commas, quotes, and newlines'
      );
      assert.ok(csv.includes(',-42,'), 'numeric negative values are not formula-prefixed');
      assert.ok(csv.includes('"{""ok"":true}"'), 'objects are JSON-serialized and quoted in CSV');
      assert.ok(csv.includes("'=SUM(A1:A2)"), 'formula-leading string cells are sanitized in CSV');
      assert.ok(csv.includes("'+cmd"), 'plus-leading string cells are sanitized in CSV');
      assert.ok(csv.includes('2,a | b,,,'), 'NULL and undefined serialize as empty CSV fields');

      const jsonText = CodeLabSql.serializeSqlResultToJson(sampleSet);
      const parsed = JSON.parse(jsonText);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0].note, 'Hello, "world"\nline 2');
      assert.equal(parsed[0].score, -42);
      assert.deepEqual(parsed[0].meta, { ok: true });
      assert.equal(parsed[1].score, null);
      assert.equal(parsed[1].meta, null);

      const md = CodeLabSql.serializeSqlResultToMarkdown(sampleSet);
      assert.ok(
        md.startsWith('| id | note | score | meta | formula |\n| --- | --- | --- | --- | --- |\n')
      );
      assert.ok(md.includes('Hello, "world"<br>line 2'), 'Markdown escapes newlines with <br>');
      assert.ok(md.includes('a \\| b'), 'Markdown escapes pipe characters');
      assert.ok(md.includes('| NULL | NULL |'), 'Markdown displays NULL for nullish cells');

      // Formula-prefixed column headers (=, +, -, @, \t, \r) are neutralized by default
      const formulaHeaderSet = {
        columns: ['=1+1', '+2+2', '-3+3', '@SUM(A1:A2)', '\tcmd', '\rcmd', '=HYPERLINK("a","b")'],
        rows: [['=1+1', '+2+2', '-3+3', '@SUM(A1:A2)', '\tcmd', '\rcmd', '=HYPERLINK("a","b")']],
        rowCount: 1
      };
      const sanitizedHeaderCsv = CodeLabSql.serializeSqlResultToCsv(formulaHeaderSet);
      const [sanitizedHeaderLine, sanitizedDataLine] = sanitizedHeaderCsv.split('\r\n');
      const expectedSanitizedLine = `'=1+1,'+2+2,'-3+3,'@SUM(A1:A2),'\tcmd,"'\rcmd","'=HYPERLINK(""a"",""b"")"`;
      assert.equal(
        sanitizedHeaderLine,
        expectedSanitizedLine,
        'formula-prefixed CSV headers are sanitized and RFC 4180 quoted by default'
      );
      assert.equal(
        sanitizedDataLine,
        expectedSanitizedLine,
        'formula-prefixed CSV data cells match header sanitization'
      );

      // Record-row derived headers are also sanitized by default
      const recordRowCsv = CodeLabSql.serializeSqlResultToCsv({
        columns: [],
        rows: [{ '=1+1': 'ok', '+col': 42 }],
        rowCount: 1
      });
      assert.equal(
        recordRowCsv.split('\r\n')[0],
        "'=1+1,'+col",
        'headers derived from record-row object keys are sanitized by default'
      );

      // Opting out with sanitizeFormulas: false leaves formula headers and data cells unchanged
      const rawHeaderCsv = CodeLabSql.serializeSqlResultToCsv(formulaHeaderSet, {
        sanitizeFormulas: false
      });
      const [rawHeaderLine, rawDataLine] = rawHeaderCsv.split('\r\n');
      const expectedRawLine = `=1+1,+2+2,-3+3,@SUM(A1:A2),\tcmd,"\rcmd","=HYPERLINK(""a"",""b"")"`;
      assert.equal(
        rawHeaderLine,
        expectedRawLine,
        'formula-prefixed CSV headers are left unchanged when sanitizeFormulas is false'
      );
      assert.equal(
        rawDataLine,
        expectedRawLine,
        'formula-prefixed CSV data cells are left unchanged when sanitizeFormulas is false'
      );
    }
  );

  await runTest(
    '[S15] Multi-statement SQLite script preserves all SELECT/WITH/PRAGMA result sets, renders Result 1..3 tabs, and keeps top-level backward compatibility',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        code: `
          CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT, qty INTEGER);
          INSERT INTO widgets (id, name, qty) VALUES (1, 'Alpha', 10), (2, 'Beta', 25);
          SELECT id, name FROM widgets WHERE id = 1;
          PRAGMA table_info(widgets);
          SELECT id, name, qty FROM widgets ORDER BY id;
        `
      });

      try {
        const res = await wb.runSql('run');
        assert.ok(Array.isArray(res.resultSets), 'runSql populates resultSets array');
        assert.equal(res.resultSets.length, 3, 'all 3 query statements are preserved');
        assert.equal(res.resultSets[0].label, 'Result 1');
        assert.equal(res.resultSets[1].label, 'Result 2');
        assert.equal(res.resultSets[2].label, 'Result 3');
        assert.deepEqual(res.resultSets[0].columns, ['id', 'name']);
        assert.equal(res.resultSets[0].rowCount, 1);
        assert.ok(res.resultSets[1].columns.includes('name'), 'PRAGMA result set preserved');
        assert.equal(res.resultSets[1].rowCount, 3);
        assert.deepEqual(res.resultSets[2].columns, ['id', 'name', 'qty']);
        assert.equal(res.resultSets[2].rowCount, 2);

        // Top-level fields stay populated from the final result set for backward compatibility
        assert.deepEqual(res.columns, ['id', 'name', 'qty']);
        assert.equal(res.rowCount, 2);

        // UI renders Result 1, Result 2, Result 3 tabs and execMs duration
        const tabs = mountEl.querySelectorAll('[role="tab"][data-result-index]');
        assert.equal(tabs.length, 3, 'renders 3 result-set tabs');
        assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
        assert.ok(mountEl.innerHTML.includes('Alpha'), 'shows Result 1 rows initially');
        assert.ok(mountEl.innerHTML.includes(' ms'), 'displays execMs duration');

        // Switching to Result 2 updates table and active tab state
        tabs[1].dispatchEvent(new DOMEvent('click', { bubbles: true }));
        const tabsAfter = mountEl.querySelectorAll('[role="tab"][data-result-index]');
        assert.equal(tabsAfter[1].getAttribute('aria-selected'), 'true');
        assert.ok(mountEl.innerHTML.includes('cid') && mountEl.innerHTML.includes('INTEGER'));

        // Keyboard ArrowRight advances from Result 2 to Result 3
        fireKey(tabsAfter[1], { key: 'ArrowRight' });
        const tabsFinal = mountEl.querySelectorAll('[role="tab"][data-result-index]');
        assert.equal(tabsFinal[2].getAttribute('aria-selected'), 'true');
        assert.ok(mountEl.innerHTML.includes('Beta') && mountEl.innerHTML.includes('25'));
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '[S16] Legacy custom sqlRunner returning only { columns, rows } without resultSets renders and exports cleanly, and error/empty results disable export',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT 1;',
        sqlRunner: async () => ({
          columns: ['user', 'bio'],
          rows: [['ada', '<script>alert(1)</script>']],
          rowCount: 1,
          execMs: 4.5
        })
      });

      try {
        await wb.runSql('run');
        assert.equal(
          mountEl.querySelectorAll('[role="tab"][data-result-index]').length,
          0,
          'single result set does not render multi-result switcher tabs'
        );
        assert.ok(mountEl.innerHTML.includes('4.5 ms'), 'displays execMs in toolbar/caption');
        assert.equal(
          mountEl.querySelectorAll('script').length,
          0,
          'HTML cell values are safely escaped and never parsed as DOM elements'
        );
        const exportTrigger = mountEl.querySelector('[data-action="toggle-export"]');
        assert.ok(exportTrigger, 'export trigger rendered');
        assert.equal(
          exportTrigger.getAttribute('disabled'),
          null,
          'export enabled for valid result'
        );

        const exportedMd = await wb._sqlResultsViewer.exportActive('copy-markdown');
        assert.ok(exportedMd.includes('| user | bio |'));
        assert.ok(exportedMd.includes('<script>alert(1)</script>'));
      } finally {
        wb.destroy();
      }

      // Disabled export on error and zero-column result
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const viewer = CodeLabSql.createSqlResultsViewer(host, {
        result: { columns: [], rows: [], rowCount: 0, error: 'syntax error at or near "FROM"' }
      });
      const disabledBtn = host.querySelector('[data-action="toggle-export"]');
      assert.notEqual(disabledBtn.getAttribute('disabled'), null, 'export disabled on error');
      assert.equal(
        await viewer.exportActive('copy-csv'),
        null,
        'exportActive returns null on error'
      );

      viewer.setResult({ columns: [], rows: [], rowCount: 0, execMs: 1.2 });
      const zeroColBtn = host.querySelector('[data-action="toggle-export"]');
      assert.notEqual(zeroColBtn.getAttribute('disabled'), null, 'export disabled on 0 columns');
      viewer.destroy();
    }
  );

  await runTest(
    '[S17] Standalone createSqlEditor (playground) mounts createSqlResultsViewer into editor.slots.results with clipboard fallback and download hooks',
    async () => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const editor = CodeLabSql.createSqlEditor(host, {
        mode: 'playground',
        dialect: 'postgres',
        value: 'SELECT 1; SELECT 2;'
      });
      assert.ok(editor.slots && editor.slots.results, 'playground exposes results slot');

      const downloads = [];
      const notifications = [];
      const viewer = CodeLabSql.createSqlResultsViewer(editor.slots.results, {
        filenamePrefix: 'pg-demo',
        onDownload: (content, filename, mimeType, format) => {
          downloads.push({ content, filename, mimeType, format });
        },
        onNotify: (msg, level) => {
          notifications.push({ msg, level });
        }
      });

      viewer.setResult({
        execMs: 3.2,
        resultSets: [
          { label: 'Result 1', columns: ['id', 'label'], rows: [[1, 'first, item']], rowCount: 1 },
          { label: 'Result 2', columns: ['total'], rows: [[99]], rowCount: 1 }
        ]
      });

      // Switch to Result 2 and export JSON + CSV
      viewer.setActiveIndex(1);
      assert.equal(viewer.getActiveIndex(), 1);

      const jsonOut = await viewer.exportActive('download-json');
      assert.equal(downloads.length, 1);
      assert.equal(downloads[0].filename, 'pg-demo-2.json');
      assert.equal(downloads[0].mimeType, 'application/json;charset=utf-8');
      assert.deepEqual(JSON.parse(jsonOut), [{ total: 99 }]);

      // Verify clipboard fallback path when navigator.clipboard is unavailable
      const origExecCommand = doc.execCommand;
      let execCopyCalls = 0;
      doc.execCommand = (cmd) => {
        if (cmd === 'copy') execCopyCalls++;
        return true;
      };
      try {
        const csvOut = await viewer.exportActive('copy-csv');
        assert.equal(csvOut, 'total\r\n99');
        assert.ok(
          execCopyCalls >= 1 || notifications.some((n) => n.msg.includes('Copied Result 2 as CSV'))
        );
        const statusEl = editor.slots.results.querySelector('[data-role="results-status"]');
        assert.ok(
          statusEl && statusEl.textContent.includes('Copied Result 2 as CSV'),
          'aria-live status announces copy confirmation'
        );
      } finally {
        doc.execCommand = origExecCommand;
      }

      viewer.destroy();
      editor.destroy();
    }
  );

  await runTest(
    '[S16] Live SQLite schema introspection extracts tables, row counts, PK, FK, NOT NULL, and indexes',
    () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const schema = CodeLabSqlStudio.introspectSqliteSchema(
        SqliteDb,
        {
          'schema.sql': `
            CREATE TABLE customers (
              id INTEGER PRIMARY KEY,
              email TEXT NOT NULL UNIQUE,
              tier TEXT
            );
            CREATE TABLE orders (
              id INTEGER PRIMARY KEY,
              customer_id INTEGER NOT NULL REFERENCES customers(id),
              total_cents INTEGER NOT NULL
            );
            CREATE INDEX idx_orders_customer ON orders (customer_id);
          `,
          'seed.sql': `
            INSERT INTO customers (id, email, tier) VALUES (1, 'ada@example.com', 'pro'), (2, 'grace@example.com', 'free');
            INSERT INTO orders (id, customer_id, total_cents) VALUES (10, 1, 4500), (11, 1, 8900), (12, 2, 1200);
          `
        },
        'sqlite'
      );

      assert.ok(schema && Array.isArray(schema.tables), 'introspected schema returned');
      assert.equal(schema.tables.length, 2);
      const customers = schema.tables.find((t) => t.name === 'customers');
      const orders = schema.tables.find((t) => t.name === 'orders');
      assert.ok(customers && orders, 'both customers and orders tables introspected');
      assert.equal(customers.rowCount, 2, 'customers row count');
      assert.equal(orders.rowCount, 3, 'orders row count');

      const custId = customers.columns.find((c) => c.name === 'id');
      const custEmail = customers.columns.find((c) => c.name === 'email');
      const ordCust = orders.columns.find((c) => c.name === 'customer_id');
      assert.equal(custId.primaryKey, true, 'customers.id marked PK');
      assert.equal(custEmail.nullable, false, 'customers.email marked NOT NULL');
      assert.equal(ordCust.fk, 'customers.id', 'orders.customer_id FK target');
      assert.equal(ordCust.references, 'customers.id', 'orders.customer_id references target');
      assert.equal(ordCust.nullable, false, 'orders.customer_id NOT NULL');
      assert.ok(
        Array.isArray(orders.indexes) &&
          orders.indexes.some(
            (idx) => idx.name === 'idx_orders_customer' && idx.columns.includes('customer_id')
          ),
        'orders index metadata extracted'
      );

      const filteredHtml = CodeLabSqlStudio.renderSqlSchemaTreeHtml(schema, {
        query: 'total_cents'
      });
      assert.ok(filteredHtml.includes('orders'), 'filtered tree keeps matching table');
      assert.ok(filteredHtml.includes('total_cents'), 'filtered tree renders matching column');
      assert.equal(
        filteredHtml.includes('customers'),
        false,
        'filtered tree hides non-matching table'
      );
    }
  );

  await runTest(
    '[S17] Workbench Schema Explorer syncs with setSqlSchema & schema.sql edits, inserts identifiers, and runs quick preview',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql': `
            CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);
          `,
          'seed.sql': `
            INSERT INTO users (id, email) VALUES (1, 'a@b.io'), (2, 'c@d.io');
          `,
          'query.sql': 'SELECT '
        }
      });

      const actBtn = mountEl.querySelector('#cl-activity-sql-schema');
      assert.ok(actBtn, 'SQL Schema Explorer activity bar button rendered');
      assert.equal(
        Boolean(actBtn.hidden),
        false,
        'SQL Schema Explorer icon visible for SQL workspace'
      );

      wb.setSidebarView('sql-schema', { ensureOpen: true, focus: false });
      const treeEl = mountEl.querySelector('#cl-sql-schema-tree');
      assert.ok(treeEl && treeEl.innerHTML.includes('users'), 'introspected users table rendered');
      assert.ok(treeEl.innerHTML.includes('email'), 'introspected email column rendered');
      assert.ok(treeEl.innerHTML.includes('2 rows'), 'introspected row count rendered');

      // Click-to-insert identifier at cursor via SqlEditorInstance.insertAtCursor
      let insertedVal = null;
      wb._sqlWorkbenchEditor = {
        getValue: () => wb.files['query.sql'],
        setValue: (v) => {
          wb.files['query.sql'] = v;
        },
        insertAtCursor: (text) => {
          insertedVal = text;
          wb.files['query.sql'] += text;
        },
        setSchema: (s) => {
          wb._lastSyncedSchema = s;
        },
        setDiagnostics: () => {},
        focus: () => {}
      };
      assert.equal(wb._insertSqlIdentifierAtCursor('email'), true);
      assert.equal(insertedVal, 'email');
      assert.equal(wb.files['query.sql'], 'SELECT email');

      // Quick preview query executes SELECT * FROM users LIMIT 20;
      const previewQuery = CodeLabSqlStudio.buildQuickPreviewQuery('users', 'sqlite');
      assert.equal(previewQuery, 'SELECT * FROM users LIMIT 20;');
      const previewRes = await wb.runSql('run', {
        sql: previewQuery,
        selectedSql: '',
        effectiveSql: previewQuery
      });
      assert.equal(previewRes.rowCount, 2);

      // setSqlSchema updates both Schema Explorer and editor autocomplete schema
      wb.setSqlSchema({
        dialect: 'postgres',
        tables: [
          {
            name: 'invoices',
            rowCount: 42,
            columns: [{ name: 'invoice_id', type: 'uuid', primaryKey: true, nullable: false }]
          }
        ]
      });
      assert.ok(treeEl.innerHTML.includes('invoices'), 'setSqlSchema updates Schema Explorer DOM');
      assert.equal(wb._lastSyncedSchema.tables[0].name, 'invoices', 'setSqlSchema syncs editor');

      // Editing schema.sql re-introspects after the 250ms debounce window and updates both Schema Explorer & editor
      wb.files['schema.sql'] =
        'CREATE TABLE projects (id INTEGER PRIMARY KEY, slug TEXT NOT NULL);';
      wb._notifyCodeChange('schema.sql', wb.files['schema.sql']);
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(
        treeEl.innerHTML.includes('projects'),
        'editing schema.sql refreshes Schema Explorer'
      );
      assert.equal(
        wb._lastSyncedSchema.tables[0].name,
        'projects',
        'editing schema.sql syncs editor'
      );

      wb.destroy();
    }
  );

  await runTest(
    '[S18] Query History records run/explain/verify/errors up to 50 entries and supports restore, rerun, and snapshot inspection',
    async () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);
      let callCount = 0;

      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT 1 AS n;',
        sqlRunner: async (req) => {
          callCount += 1;
          if (req.sql.includes('BAD_TABLE')) {
            return { error: 'relation "bad_table" does not exist', durationMs: 2.5 };
          }
          return {
            columns: ['call_num', 'mode'],
            rows: [[callCount, req.mode]],
            rowCount: 1,
            durationMs: 3.2
          };
        }
      });

      await wb.runSql('run', { sql: 'SELECT 1;', selectedSql: '', effectiveSql: 'SELECT 1;' });
      await wb.runSql('explain', {
        sql: 'SELECT 2;',
        selectedSql: '',
        effectiveSql: 'SELECT 2;'
      });
      await wb.runSql('run', {
        sql: 'SELECT * FROM BAD_TABLE;',
        selectedSql: '',
        effectiveSql: 'SELECT * FROM BAD_TABLE;'
      });

      assert.equal(wb.sqlHistory.length, 3, 'all 3 executions recorded in history');
      assert.equal(wb.sqlHistory[0].error.includes('bad_table'), true, 'newest entry is error');
      assert.equal(wb.sqlHistory[1].mode, 'explain', 'second entry preserves explain mode');
      assert.equal(wb.sqlHistory[2].sql, 'SELECT 1;', 'oldest entry preserved');
      assert.equal(wb._sqlResultSnapshots.size, 3, 'in-memory result snapshots stored');

      // Bounded to 50 entries
      for (let i = 0; i < 55; i++) {
        await wb.runSql('run', {
          sql: `SELECT ${i + 10};`,
          selectedSql: '',
          effectiveSql: `SELECT ${i + 10};`
        });
      }
      assert.equal(
        wb.sqlHistory.length,
        CodeLabSqlStudio.MAX_SQL_HISTORY_ENTRIES,
        'history bounded at 50 entries'
      );
      assert.equal(
        wb._sqlResultSnapshots.size,
        CodeLabSqlStudio.MAX_SQL_HISTORY_ENTRIES,
        'in-memory snapshots pruned to 50 entries'
      );

      // Switch to History sub-view and verify rendering
      wb._sqlDrawerSubView = 'history';
      wb._renderDrawerBody();
      const drawerBodyEl = mountEl.querySelector('#cl-drawer-body');
      const drawerHtml = drawerBodyEl.innerHTML;
      assert.ok(drawerHtml.includes('cl-sql-history-list'), 'history sub-view renders list');
      assert.ok(drawerHtml.includes('Restore to Editor'), 'restore button rendered');
      assert.ok(drawerHtml.includes('Re-run'), 're-run button rendered');

      // Filter controls live inline in .cl-sql-drawer-subbar (not inside .cl-sql-history-panel)
      const subbarEl = drawerBodyEl.querySelector('.cl-sql-drawer-subbar');
      const historyPanelEl = drawerBodyEl.querySelector('.cl-sql-history-panel');
      assert.ok(subbarEl, 'drawer subbar rendered');
      assert.ok(
        subbarEl.querySelector('.cl-sql-drawer-subtabs[role="tablist"]'),
        'subtabs wrapped in role="tablist"'
      );
      assert.ok(
        subbarEl.querySelector('#cl-sql-history-filter'),
        'history search filter rendered inline in .cl-sql-drawer-subbar'
      );
      assert.ok(
        subbarEl.querySelector('.cl-sql-history-status-filters'),
        'status filter chips rendered inline in .cl-sql-drawer-subbar'
      );
      assert.ok(
        subbarEl.querySelector('[data-cl-action="sql-history-clear"]'),
        'clear button rendered inline in .cl-sql-drawer-subbar'
      );
      assert.equal(
        historyPanelEl.querySelector('.cl-sql-history-toolbar'),
        null,
        'history panel does not render a separate toolbar row'
      );

      // Switching back to Results sub-view omits history toolbar from .cl-sql-drawer-subbar
      wb._sqlDrawerSubView = 'results';
      wb._renderDrawerBody();
      assert.equal(
        mountEl.querySelector('#cl-drawer-body .cl-sql-drawer-subbar .cl-sql-history-toolbar'),
        null,
        'Results sub-view does not render history filter controls in subbar'
      );
      wb._sqlDrawerSubView = 'history';
      wb._renderDrawerBody();

      // Restore an older entry to the active editor
      const targetEntry = wb.sqlHistory[5];
      wb._restoreSqlFromHistory(targetEntry.id);
      assert.equal(wb.files[wb.activeFile], targetEntry.sql, 'restore replaces active SQL file');

      // Re-run an entry
      const prevLen = wb.sqlHistory.length;
      await wb._rerunSqlFromHistory(targetEntry.id);
      assert.equal(wb.sqlHistory.length, prevLen, 'bounded length preserved after rerun');
      assert.equal(wb.sqlHistory[0].sql, targetEntry.sql, 're-run entry recorded at top');

      wb.destroy();
    }
  );

  await runTest(
    '[S19] Query History persists lightweight metadata across reload (no result rows) and handles storage errors gracefully',
    async () => {
      localStorageStore.clear();
      const origSetItem = globalThis.localStorage.setItem;

      try {
        const el1 = doc.createElement('div');
        doc.body.appendChild(el1);
        const wb1 = new CodeLabWorkbench(el1, {
          id: 'sql-history-persist-test',
          lang: 'sql',
          sqlDialect: 'postgres',
          persistState: true,
          code: 'SELECT secret_row_payload FROM audit;',
          sqlRunner: async () => ({
            columns: ['secret_row_payload'],
            rows: [['HEAVY_RESULT_ROW_DATA_SHOULD_NOT_PERSIST']],
            rowCount: 1,
            durationMs: 4.5
          })
        });
        await wb1.runSql('run');
        wb1._saveState();

        const rawSaved = localStorageStore.get(wb1._storageKey());
        assert.ok(rawSaved, 'state saved to localStorage');
        assert.equal(
          rawSaved.includes('HEAVY_RESULT_ROW_DATA_SHOULD_NOT_PERSIST'),
          false,
          'persisted state must exclude full result row arrays'
        );
        const parsed = JSON.parse(rawSaved);
        assert.equal(parsed.sqlHistory.length, 1);
        assert.equal(parsed.sqlHistory[0].sql, 'SELECT secret_row_payload FROM audit;');
        assert.equal(parsed.sqlHistory[0].rowCount, 1);
        assert.equal('rows' in parsed.sqlHistory[0], false, 'no rows property on persisted entry');
        wb1.destroy();

        // Reload in a fresh workbench instance
        const el2 = doc.createElement('div');
        doc.body.appendChild(el2);
        const wb2 = new CodeLabWorkbench(el2, {
          id: 'sql-history-persist-test',
          lang: 'sql',
          sqlDialect: 'postgres',
          persistState: true,
          code: 'SELECT 1;'
        });
        assert.equal(wb2.sqlHistory.length, 1, 'history hydrated on reload');
        assert.equal(wb2.sqlHistory[0].sql, 'SELECT secret_row_payload FROM audit;');

        // Simulate full/disabled storage (QuotaExceededError) — must not throw
        globalThis.localStorage.setItem = () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        };
        await wb2.runSql('run', {
          sql: 'SELECT 99;',
          selectedSql: '',
          effectiveSql: 'SELECT 99;'
        });
        assert.doesNotThrow(() => wb2._saveState(), 'storage error handled gracefully');
        wb2.destroy();
      } finally {
        globalThis.localStorage.setItem = origSetItem;
      }
    }
  );

  await runTest(
    '[S21] SqliteDatabase DISTINCT deduplicates rows with type-preserving equality and collapses NULLs',
    () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec(`
        CREATE TABLE emps (id INTEGER PRIMARY KEY, name TEXT, dept_id INTEGER, role TEXT);
        INSERT INTO emps (id, name, dept_id, role) VALUES
          (1, 'Alice', 10, 'eng'),
          (2, 'Bob', 10, 'eng'),
          (3, 'Cara', 20, 'ops'),
          (4, 'Dan', NULL, 'eng'),
          (5, 'Eve', NULL, 'eng'),
          (6, 'Fay', NULL, 'ops');
      `);

      const distinctDepts = db
        .query('SELECT DISTINCT dept_id FROM emps ORDER BY dept_id ASC')
        .all()
        .map((r) => r.dept_id);
      assert.deepEqual(
        distinctDepts,
        [null, 10, 20],
        'DISTINCT returns one row per distinct value including a single null'
      );

      const distinctPairs = db
        .query('SELECT DISTINCT dept_id, role FROM emps ORDER BY dept_id ASC, role ASC')
        .all();
      assert.deepEqual(distinctPairs, [
        { dept_id: null, role: 'eng' },
        { dept_id: null, role: 'ops' },
        { dept_id: 10, role: 'eng' },
        { dept_id: 20, role: 'ops' }
      ]);

      // Mixed types: 1 vs '1' and null vs 'null' must remain distinct
      db.exec('CREATE TABLE mixed (v TEXT);');
      db.run('INSERT INTO mixed (v) VALUES (?)', [1]);
      db.run('INSERT INTO mixed (v) VALUES (?)', ['1']);
      db.run('INSERT INTO mixed (v) VALUES (?)', [1]);
      db.run('INSERT INTO mixed (v) VALUES (?)', [null]);
      db.run('INSERT INTO mixed (v) VALUES (?)', [null]);
      db.run('INSERT INTO mixed (v) VALUES (?)', ['null']);
      const distinctMixed = db
        .query('SELECT DISTINCT v FROM mixed ORDER BY v ASC')
        .all()
        .map((r) => r.v);
      assert.deepEqual(
        distinctMixed,
        [null, 1, '1', 'null'],
        'DISTINCT preserves type distinctions between 1/"1" and null/"null"'
      );

      // DISTINCT with LIMIT
      const limited = db
        .query('SELECT DISTINCT dept_id FROM emps ORDER BY dept_id ASC LIMIT 2')
        .all()
        .map((r) => r.dept_id);
      assert.deepEqual(limited, [null, 10], 'DISTINCT runs before ORDER BY and LIMIT');
    }
  );

  await runTest(
    '[S22] SqliteDatabase INNER JOIN and LEFT JOIN exclude NULL keys and never equate NULL with "null"',
    () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec(`
        CREATE TABLE emps (id INTEGER PRIMARY KEY, name TEXT, dept_key TEXT);
        CREATE TABLE depts (id INTEGER PRIMARY KEY, dept_key TEXT, dept_name TEXT);
        INSERT INTO emps (id, name, dept_key) VALUES
          (1, 'Alice', 'eng'),
          (2, 'Bob', NULL),
          (3, 'Cara', 'null');
        INSERT INTO depts (id, dept_key, dept_name) VALUES
          (10, 'eng', 'Engineering'),
          (20, NULL, 'OrphanDept'),
          (30, 'null', 'LiteralNullDept');
      `);

      const inner = db
        .query(
          'SELECT e.name, d.dept_name FROM emps e INNER JOIN depts d ON e.dept_key = d.dept_key ORDER BY e.id ASC'
        )
        .all();
      assert.deepEqual(
        inner,
        [
          { name: 'Alice', dept_name: 'Engineering' },
          { name: 'Cara', dept_name: 'LiteralNullDept' }
        ],
        'INNER JOIN never matches NULL with NULL or NULL with "null"'
      );

      const left = db
        .query(
          'SELECT e.name, d.dept_name FROM emps e LEFT JOIN depts d ON e.dept_key = d.dept_key ORDER BY e.id ASC'
        )
        .all();
      assert.deepEqual(
        left,
        [
          { name: 'Alice', dept_name: 'Engineering' },
          { name: 'Bob', dept_name: null },
          { name: 'Cara', dept_name: 'LiteralNullDept' }
        ],
        'LEFT JOIN pads unmatched NULL-key row with NULL while matching literal "null"'
      );

      // Fallback loop path (same-side predicate with NULLs) must also exclude NULL matches
      db.exec(`
        CREATE TABLE pairs (id INTEGER PRIMARY KEY, a TEXT, b TEXT);
        CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT);
        INSERT INTO pairs (id, a, b) VALUES (1, 'x', 'x'), (2, NULL, NULL), (3, NULL, 'null');
        INSERT INTO tags (id, label) VALUES (1, 't1');
      `);
      const fallbackInner = db
        .query('SELECT p.id, t.label FROM pairs p INNER JOIN tags t ON p.a = p.b')
        .all();
      assert.deepEqual(
        fallbackInner,
        [{ id: 1, label: 't1' }],
        'Fallback join loop excludes NULL = NULL and NULL = "null"'
      );
      const fallbackLeft = db
        .query('SELECT p.id, t.label FROM pairs p LEFT JOIN tags t ON p.a = p.b ORDER BY p.id ASC')
        .all();
      assert.deepEqual(fallbackLeft, [
        { id: 1, label: 't1' },
        { id: 2, label: null },
        { id: 3, label: null }
      ]);
    }
  );

  await runTest(
    '[S23] SqliteDatabase ORDER BY supports multi-column, qualified names, aliases, and SQLite NULL/text ordering',
    () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec(`
        CREATE TABLE emps (id INTEGER PRIMARY KEY, name TEXT, dept_id INTEGER, salary INTEGER);
        INSERT INTO emps (id, name, dept_id, salary) VALUES
          (1, 'Charlie', 2, 90),
          (2, 'Alice', 1, 120),
          (3, 'Bob', 1, 100),
          (4, 'Dan', 1, NULL),
          (5, 'Eve', NULL, 200),
          (6, 'Fay', 2, 150);
      `);

      // Multi-column ORDER BY with mixed directions and NULLs
      const multi = db
        .query('SELECT name, dept_id, salary FROM emps ORDER BY dept_id, salary DESC')
        .all();
      assert.deepEqual(
        multi.map((r) => [r.name, r.dept_id, r.salary]),
        [
          ['Eve', null, 200],
          ['Alice', 1, 120],
          ['Bob', 1, 100],
          ['Dan', 1, null],
          ['Fay', 2, 150],
          ['Charlie', 2, 90]
        ],
        'ORDER BY dept_id ASC (NULL first), salary DESC (NULL last)'
      );

      // Qualified column name after projection strips table alias
      const qualified = db
        .query('SELECT e.name, e.salary FROM emps e ORDER BY e.salary DESC, e.name ASC')
        .all();
      assert.deepEqual(
        qualified.map((r) => [r.name, r.salary]),
        [
          ['Eve', 200],
          ['Fay', 150],
          ['Alice', 120],
          ['Bob', 100],
          ['Charlie', 90],
          ['Dan', null]
        ],
        'ORDER BY e.salary DESC resolves qualified names and puts NULL last in DESC'
      );

      // Lexicographical text ordering with NULLs
      const textAsc = db
        .query('SELECT name FROM emps ORDER BY name ASC')
        .all()
        .map((r) => r.name);
      assert.deepEqual(textAsc, ['Alice', 'Bob', 'Charlie', 'Dan', 'Eve', 'Fay']);

      const textDesc = db
        .query('SELECT name FROM emps ORDER BY name DESC')
        .all()
        .map((r) => r.name);
      assert.deepEqual(textDesc, ['Fay', 'Eve', 'Dan', 'Charlie', 'Bob', 'Alice']);

      // Output alias in GROUP BY + ORDER BY
      const byAlias = db
        .query(
          'SELECT dept_id, AVG(salary) AS avg_sal FROM emps GROUP BY dept_id ORDER BY avg_sal DESC'
        )
        .all();
      assert.deepEqual(byAlias, [
        { dept_id: null, avg_sal: 200 },
        { dept_id: 2, avg_sal: 120 },
        { dept_id: 1, avg_sal: 110 }
      ]);
    }
  );

  await runTest(
    '[S24] SqliteDatabase aggregates ignore NULLs, return NULL on empty/all-NULL sets, and compare text without numeric coercion',
    () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec(`
        CREATE TABLE emps (id INTEGER PRIMARY KEY, name TEXT, salary INTEGER);
        INSERT INTO emps (id, name, salary) VALUES
          (1, 'Charlie', 100),
          (2, 'Alice', NULL),
          (3, 'Bob', 200),
          (4, NULL, NULL);
      `);

      const agg = db
        .query(
          'SELECT AVG(salary) AS avg_sal, SUM(salary) AS sum_sal, MIN(salary) AS min_sal, MAX(salary) AS max_sal, MIN(name) AS min_name, MAX(name) AS max_name, COUNT(salary) AS cnt_sal, COUNT(*) AS cnt_all FROM emps'
        )
        .all();
      assert.deepEqual(agg, [
        {
          avg_sal: 150,
          sum_sal: 300,
          min_sal: 100,
          max_sal: 200,
          min_name: 'Alice',
          max_name: 'Charlie',
          cnt_sal: 2,
          cnt_all: 4
        }
      ]);

      // All-NULL column returns NULL for AVG/SUM/MIN/MAX and ROUND(AVG(...), 2), 0 for COUNT(col)
      db.exec(`
        CREATE TABLE all_nulls (id INTEGER PRIMARY KEY, val INTEGER, label TEXT);
        INSERT INTO all_nulls (id, val, label) VALUES (1, NULL, NULL), (2, NULL, NULL);
      `);
      const allNullAgg = db
        .query(
          'SELECT AVG(val) AS a, SUM(val) AS s, MIN(val) AS mn, MAX(val) AS mx, MIN(label) AS ml, ROUND(AVG(val), 2) AS ra, COUNT(val) AS cv, COUNT(*) AS ca FROM all_nulls'
        )
        .all();
      assert.deepEqual(allNullAgg, [
        { a: null, s: null, mn: null, mx: null, ml: null, ra: null, cv: 0, ca: 2 }
      ]);

      // Empty table returns NULL for AVG/SUM/MIN/MAX and 0 for COUNT
      db.exec('CREATE TABLE empty_emps (id INTEGER PRIMARY KEY, name TEXT, salary INTEGER);');
      const emptyAgg = db
        .query(
          'SELECT AVG(salary) AS a, SUM(salary) AS s, MIN(salary) AS mn, MAX(salary) AS mx, MIN(name) AS mname, COUNT(salary) AS cs, COUNT(*) AS ca FROM empty_emps'
        )
        .all();
      assert.deepEqual(emptyAgg, [
        { a: null, s: null, mn: null, mx: null, mname: null, cs: 0, ca: 0 }
      ]);

      // Mixed-type MIN/MAX follows SQLite storage-class ordering (number < text)
      db.exec('CREATE TABLE mixed_vals (v TEXT);');
      db.run('INSERT INTO mixed_vals (v) VALUES (?)', [null]);
      db.run('INSERT INTO mixed_vals (v) VALUES (?)', [10]);
      db.run('INSERT INTO mixed_vals (v) VALUES (?)', ['2']);
      db.run('INSERT INTO mixed_vals (v) VALUES (?)', ['abc']);
      const mixedAgg = db.query('SELECT MIN(v) AS mn, MAX(v) AS mx FROM mixed_vals').all();
      assert.deepEqual(mixedAgg, [{ mn: 10, mx: 'abc' }]);
    }
  );

  await runTest(
    '[S20] SQL schema refresh debounces rapid edits, skips seed.sql on schema.sql edits, defers hidden sidebar work, and guards setSchema re-highlighting',
    async () => {
      // 1. introspectSqliteSchema with includeSeed: false skips seed.sql and omits rowCount
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const executedSql = [];
      class TrackingSqliteDb extends SqliteDb {
        exec(sql) {
          executedSql.push(String(sql));
          return super.exec(sql);
        }
      }
      const sqlFiles = {
        'schema.sql': 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);',
        'seed.sql': "INSERT INTO users (id, name) VALUES (1, 'Ada'), (2, 'Grace'), (3, 'Linus');"
      };

      const schemaOnly = CodeLabSqlStudio.introspectSqliteSchema(
        TrackingSqliteDb,
        sqlFiles,
        'sqlite',
        {
          includeSeed: false
        }
      );
      assert.ok(
        schemaOnly && schemaOnly.tables.length === 1,
        'schema-only introspection finds table'
      );
      assert.equal(
        'rowCount' in schemaOnly.tables[0],
        false,
        'includeSeed: false omits rowCount on returned tables'
      );
      assert.equal(
        executedSql.some((s) => s.includes('INSERT INTO users')),
        false,
        'includeSeed: false does not execute seed.sql'
      );
      assert.equal(
        CodeLabSqlStudio.renderSqlSchemaTreeHtml(schemaOnly).includes('users'),
        true,
        'renderSqlSchemaTreeHtml renders tables cleanly without rowCount'
      );

      executedSql.length = 0;
      const fullSchema = CodeLabSqlStudio.introspectSqliteSchema(
        TrackingSqliteDb,
        sqlFiles,
        'sqlite'
      );
      assert.equal(fullSchema.tables[0].rowCount, 3, 'default introspection includes rowCount');
      assert.equal(
        executedSql.some((s) => s.includes('INSERT INTO users')),
        true,
        'default introspection executes seed.sql'
      );

      // 2. SqlEditorInstance.setSchema skips renderHighlight() when dialect is unchanged
      const edHost = doc.createElement('div');
      doc.body.appendChild(edHost);
      const editor = CodeLabSql.createSqlEditor(edHost, {
        value: 'SELECT * FROM users;',
        dialect: 'sqlite',
        schema: fullSchema
      });
      const highlightEl = edHost.querySelector('.cl-sql-backdrop');
      assert.ok(highlightEl, 'SQL editor highlight element exists');
      let highlightWrites = 0;
      const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(highlightEl),
        'innerHTML'
      );
      let curHighlightHtml = highlightEl.innerHTML;
      Object.defineProperty(highlightEl, 'innerHTML', {
        configurable: true,
        get() {
          return origInnerHtmlDesc?.get ? origInnerHtmlDesc.get.call(this) : curHighlightHtml;
        },
        set(val) {
          highlightWrites += 1;
          curHighlightHtml = val;
          if (origInnerHtmlDesc?.set) origInnerHtmlDesc.set.call(this, val);
        }
      });
      editor.setSchema(schemaOnly);
      assert.equal(editor.getSchema(), schemaOnly, 'setSchema updates schema reference');
      assert.equal(
        highlightWrites,
        0,
        'setSchema with same dialect does not invoke renderHighlight()'
      );
      editor.setSchema({ dialect: 'postgres', tables: schemaOnly.tables });
      assert.equal(editor.getDialect(), 'postgres', 'setSchema updates dialect when changed');
      assert.ok(highlightWrites > 0, 'setSchema with different dialect invokes renderHighlight()');
      editor.destroy();

      // 3. Workbench debouncing, cached rowCount preservation, hidden sidebar deferral, manual refresh, and destroy cleanup
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);
      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql': 'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);',
          'seed.sql': "INSERT INTO users (id, email) VALUES (1, 'a@b.io'), (2, 'c@d.io');",
          'query.sql': 'SELECT * FROM users;'
        }
      });

      const treeEl = mountEl.querySelector('#cl-sql-schema-tree');
      assert.equal(
        treeEl.innerHTML,
        '',
        'SQL Schema tree DOM is skipped while Explorer sidebar is active'
      );

      // Open SQL Schema sidebar to populate initial schema + cached rowCount (2)
      wb.setSidebarView('sql-schema', { ensureOpen: true, focus: false });
      assert.ok(treeEl.innerHTML.includes('2 rows'), 'initial open renders rowCount');

      const introspectCalls = [];
      const origIntrospect = wb._introspectWorkspaceSqlSchema.bind(wb);
      wb._introspectWorkspaceSqlSchema = (opts) => {
        introspectCalls.push(opts || null);
        return origIntrospect(opts);
      };

      // 20 rapid edits to schema.sql -> at most 1 debounced introspection with includeSeed: false, preserving rowCount
      for (let i = 0; i < 20; i++) {
        wb.files['schema.sql'] =
          `CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL, bio_${i} TEXT); CREATE TABLE audit (id INTEGER PRIMARY KEY);`;
        wb._notifyCodeChange('schema.sql', wb.files['schema.sql']);
      }
      assert.equal(
        introspectCalls.length,
        0,
        'rapid schema.sql edits do not introspect synchronously'
      );
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(
        introspectCalls.length,
        1,
        '20 rapid schema.sql edits trigger exactly 1 debounced introspection'
      );
      assert.equal(
        introspectCalls[0]?.includeSeed,
        false,
        'schema.sql live edit calls introspection with includeSeed: false'
      );
      const usersAfterSchemaEdit = wb._introspectedSqlSchema.tables.find((t) => t.name === 'users');
      const auditAfterSchemaEdit = wb._introspectedSqlSchema.tables.find((t) => t.name === 'audit');
      assert.equal(
        usersAfterSchemaEdit.rowCount,
        2,
        'cached rowCount preserved for matching table after schema.sql edit'
      );
      assert.equal(
        'rowCount' in auditAfterSchemaEdit,
        false,
        'newly added table omits rowCount until seed refresh'
      );

      // Switch to Explorer sidebar (hide SQL Schema sidebar) and make 20 rapid edits to seed.sql
      wb.setSidebarView('explorer', { ensureOpen: true, focus: false });
      introspectCalls.length = 0;
      const treeHtmlBeforeHiddenSeed = treeEl.innerHTML;
      for (let i = 0; i < 20; i++) {
        wb.files['seed.sql'] =
          "INSERT INTO users (id, email) VALUES (1, 'a@b.io'), (2, 'c@d.io'), (3, 'e@f.io'), (4, 'g@h.io');";
        wb._notifyCodeChange('seed.sql', wb.files['seed.sql']);
      }
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(
        introspectCalls.length,
        0,
        'seed.sql edits while SQL Schema sidebar is hidden do not run introspection'
      );
      assert.equal(
        wb._sqlSeedRowCountsStale,
        true,
        'seed.sql edit while sidebar is hidden marks row counts stale'
      );
      assert.equal(
        treeEl.innerHTML,
        treeHtmlBeforeHiddenSeed,
        'hidden SQL Schema sidebar skips #cl-sql-schema-tree innerHTML replacement'
      );

      // Opening SQL Schema sidebar triggers exactly one full refresh with updated row counts
      wb.setSidebarView('sql-schema', { ensureOpen: true, focus: false });
      assert.equal(
        introspectCalls.length,
        1,
        'opening SQL Schema sidebar triggers one refresh for stale seed row counts'
      );
      assert.notEqual(
        introspectCalls[0]?.includeSeed,
        false,
        'opening stale sidebar runs full introspection with seed'
      );
      assert.ok(
        treeEl.innerHTML.includes('4 rows'),
        'sidebar shows updated rowCount after opening'
      );

      // Manual refresh action executes immediately with includeSeed: true
      introspectCalls.length = 0;
      wb.files['seed.sql'] =
        "INSERT INTO users (id, email) VALUES (1, 'a@b.io'), (2, 'c@d.io'), (3, 'e@f.io'), (4, 'g@h.io'), (5, 'i@j.io');";
      CodeLabSqlStudio.dispatchSqlStudioAction(wb, 'sql-schema-refresh', null);
      assert.equal(
        introspectCalls.length,
        1,
        'manual sql-schema-refresh runs immediately without debounce'
      );
      assert.ok(
        treeEl.innerHTML.includes('5 rows'),
        'manual refresh updates sidebar row counts immediately'
      );

      // destroy() cancels pending debounce timer so no introspection fires after destroy
      introspectCalls.length = 0;
      wb.files['schema.sql'] = 'CREATE TABLE destroyed_check (id INTEGER PRIMARY KEY);';
      wb._notifyCodeChange('schema.sql', wb.files['schema.sql']);
      wb.destroy();
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(
        introspectCalls.length,
        0,
        'pending debounce timer does not execute after destroy()'
      );
    }
  );

  await runTest(
    '[S20] SqliteDatabase supports quoted identifiers, rowid targeting, NOT NULL/PK enforcement, and BEGIN/ROLLBACK transactions',
    async () => {
      const SqliteDb = CodeLabRuntime.createSqliteDatabase(null, () => '/workspace');
      const db = new SqliteDb(':memory:');
      db.exec(
        'CREATE TABLE "user_notes" ("note text" TEXT NOT NULL, "score" INTEGER);' +
          'CREATE TABLE "items" ("id" INTEGER PRIMARY KEY, "title" TEXT NOT NULL);'
      );
      db.run('INSERT INTO "user_notes" ("note text", "score") VALUES (?, ?)', ['First', 10]);
      db.run('INSERT INTO "user_notes" ("note text", "score") VALUES (?, ?)', ['Second', 20]);

      const withRowid = db.query('SELECT rowid, * FROM "user_notes" ORDER BY rowid ASC').all();
      assert.equal(withRowid.length, 2);
      assert.equal(withRowid[0].rowid, 1);
      assert.equal(withRowid[1].rowid, 2);

      // Update and delete by rowid
      db.run('UPDATE "user_notes" SET "note text" = ?, "score" = ? WHERE rowid = ?', [
        'Updated',
        null,
        1
      ]);
      const afterUpd = db.query('SELECT * FROM "user_notes" WHERE rowid = ?').get(1);
      assert.equal(afterUpd['note text'], 'Updated');
      assert.equal(afterUpd.score, null);

      // NOT NULL constraint violation
      assert.throws(
        () => db.run('INSERT INTO "user_notes" ("note text", "score") VALUES (?, ?)', [null, 5]),
        /NOT NULL/i,
        'NOT NULL column rejects NULL insert'
      );

      // PRIMARY KEY uniqueness + transaction rollback
      db.run('INSERT INTO "items" ("id", "title") VALUES (?, ?)', [1, 'Alpha']);
      db.run('BEGIN');
      db.run('INSERT INTO "items" ("id", "title") VALUES (?, ?)', [2, 'Beta']);
      assert.throws(
        () => db.run('INSERT INTO "items" ("id", "title") VALUES (?, ?)', [1, 'Dup']),
        /UNIQUE|PRIMARY KEY/i
      );
      db.run('ROLLBACK');
      const rowsAfterRollback = db.query('SELECT * FROM "items"').all();
      assert.equal(rowsAfterRollback.length, 1, 'ROLLBACK restores pre-transaction table state');
    }
  );

  await runTest(
    '[S21] Table Editor DML builder generates parameterized SQL, enforces row keys, and validates NOT NULL/numeric/boolean types',
    async () => {
      const pgNoPkTable = {
        name: 'audit_logs',
        columns: [
          { name: 'event', type: 'TEXT', nullable: false },
          { name: 'count', type: 'INTEGER', nullable: true }
        ]
      };
      const pgKey = CodeLabSql.resolveTableRowKey(pgNoPkTable, 'postgres');
      assert.equal(pgKey.editable, false, 'PostgreSQL table without PK/unique key is read-only');
      assert.equal(pgKey.mode, 'readonly');

      const sqliteNoPkKey = CodeLabSql.resolveTableRowKey(pgNoPkTable, 'sqlite');
      assert.equal(sqliteNoPkKey.editable, true, 'SQLite table without PK falls back to rowid');
      assert.equal(sqliteNoPkKey.mode, 'rowid');

      assert.equal(
        CodeLabSql.validateCellValue({ name: 'email', type: 'TEXT', nullable: false }, null).valid,
        false,
        'NOT NULL rejects NULL'
      );
      assert.equal(
        CodeLabSql.validateCellValue({ name: 'qty', type: 'INTEGER' }, 'abc').valid,
        false,
        'INTEGER rejects non-integer text'
      );
      assert.equal(
        CodeLabSql.validateCellValue({ name: 'qty', type: 'INTEGER' }, '42').value,
        42,
        'INTEGER coerces numeric string'
      );
      assert.equal(
        CodeLabSql.validateCellValue({ name: 'active', type: 'BOOLEAN' }, 'true').value,
        true
      );
      assert.equal(
        CodeLabSql.validateCellValue({ name: 'active', type: 'BOOLEAN' }, 'maybe').valid,
        false
      );

      const ordersTable = {
        name: 'orders',
        columns: [
          { name: 'id', type: 'INTEGER', pk: true, nullable: false },
          { name: 'customer', type: 'TEXT', nullable: false },
          { name: 'total', type: 'REAL', nullable: true }
        ]
      };
      const pkKey = CodeLabSql.resolveTableRowKey(ordersTable, 'postgres');
      const batch = CodeLabSql.buildTableDmlBatch({
        table: ordersTable,
        dialect: 'postgres',
        rowKey: pkKey,
        originalColumns: ['id', 'customer', 'total'],
        originalRows: [
          [1, 'Ada', 10.5],
          [2, 'Grace', 20.0]
        ],
        cellEdits: new Map([
          [
            0,
            new Map([
              ['customer', "O'Brien"],
              ['total', null]
            ])
          ]
        ]),
        insertedRows: [{ id: null, customer: 'Linus', total: 99.5 }],
        deletedRowIndices: new Set([1])
      });
      assert.equal(batch.statements.length, 3);
      assert.equal(batch.summary.deletes, 1);
      assert.equal(batch.summary.updates, 1);
      assert.equal(batch.summary.inserts, 1);
      assert.ok(batch.statements[0].sql.includes('DELETE FROM "orders" WHERE "id" = $1'));
      assert.deepEqual(batch.statements[0].params, [2]);
      assert.ok(
        batch.statements[1].sql.includes(
          'UPDATE "orders" SET "customer" = $1, "total" = $2 WHERE "id" = $3'
        )
      );
      assert.deepEqual(batch.statements[1].params, ["O'Brien", null, 1]);
      assert.ok(
        batch.statements[2].sql.includes(
          'INSERT INTO "orders" ("customer", "total") VALUES ($1, $2)'
        )
      );
      assert.deepEqual(batch.statements[2].params, ['Linus', 99.5]);
    }
  );

  await runTest(
    '[S22] Workbench Table Editor persists SQLite edits across queries, refreshes Schema Explorer row counts, and shows read-only banner for keyless PostgreSQL tables',
    async () => {
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);
      const wb = new CodeLabWorkbench(mountEl, {
        id: 'sql-table-editor-sqlite-test',
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql':
            'CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER);',
          'seed.sql': "INSERT INTO products VALUES (1, 'Pen', 5), (2, 'Notebook', 12);",
          'query.sql': 'SELECT * FROM products ORDER BY id;'
        }
      });

      await wb.openSqlTableEditor('products');
      assert.ok(wb._sqlTableEditorState, 'Table Editor state initialized');
      assert.equal(wb.lastSqlResult.rows.length, 2, 'Loaded 2 rows into Table Editor');

      // Commit batched update + insert + delete through workbench
      const batch = CodeLabSql.buildTableDmlBatch({
        table: wb._sqlTableEditorState.table,
        dialect: 'sqlite',
        rowKey: wb._sqlTableEditorState.rowKey,
        originalColumns: wb.lastSqlResult.columns,
        originalRows: wb.lastSqlResult.rows,
        cellEdits: new Map([[0, new Map([['name', 'Fountain Pen']])]]),
        insertedRows: [{ id: 3, name: 'Ink', price: 9 }],
        deletedRowIndices: new Set([1])
      });
      const commitRes = await wb._commitSqlTableEditorBatch(batch);
      assert.equal(commitRes.ok, true, 'SQLite Table Editor commit succeeded');

      // Verify Schema Explorer row count refreshed (2 + 1 - 1 = 2) and persisted across a fresh SELECT
      const refreshedSchema = wb._getEffectiveSqlSchema();
      assert.equal(refreshedSchema.tables.find((t) => t.name === 'products').rowCount, 2);

      await wb.runSql('run', {
        sql: 'SELECT id, name, price FROM products ORDER BY id;',
        selectedSql: '',
        effectiveSql: 'SELECT id, name, price FROM products ORDER BY id;'
      });
      assert.equal(wb._sqlTableEditorState, null, 'Running SELECT exits Table Editor mode');
      assert.equal(wb.lastSqlResult.rows.length, 2);
      assert.equal(wb.lastSqlResult.rows[0][1], 'Fountain Pen');
      assert.equal(wb.lastSqlResult.rows[1][1], 'Ink');
      wb.destroy();

      // PostgreSQL table without PK opens in read-only mode with banner
      const pgMount = doc.createElement('div');
      doc.body.appendChild(pgMount);
      const pgCalls = [];
      const pgWb = new CodeLabWorkbench(pgMount, {
        id: 'sql-table-editor-pg-readonly-test',
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT 1;',
        sqlSchema: {
          dialect: 'postgres',
          tables: [
            {
              name: 'events',
              rowCount: 1,
              columns: [
                { name: 'kind', type: 'TEXT', nullable: false },
                { name: 'payload', type: 'TEXT', nullable: true }
              ]
            }
          ]
        },
        sqlRunner: async (req) => {
          pgCalls.push(req);
          if (req.sql.startsWith('SELECT COUNT')) {
            return { columns: ['total'], rows: [[1]], rowCount: 1 };
          }
          return { columns: ['kind', 'payload'], rows: [['login', '{}']], rowCount: 1 };
        }
      });
      await pgWb.openSqlTableEditor('events');
      assert.equal(pgWb._sqlTableEditorState.rowKey.editable, false);
      assert.ok(pgCalls.length >= 1, 'PostgreSQL runner queried for table contents');
      const drawerHtml = pgMount.querySelector('#cl-drawer-body')?.innerHTML || '';
      assert.ok(
        drawerHtml.includes('Read-only mode:'),
        'Read-only banner rendered for PostgreSQL table without primary/unique key'
      );
      pgWb.destroy();
    }
  );

  await runTest(
    '[S23] CSV/JSON/JSONL import parser detects delimiters, infers column types, and builds parameterized chunked batches',
    async () => {
      const uiDialogs = require(path.join(loader.DIST, 'chunks', 'keybindings-editor.js'));
      assert.equal(uiDialogs.detectCsvDelimiter('a;b;c\n1;2;3'), ';');
      assert.equal(uiDialogs.detectCsvDelimiter('a\tb\tc\n1\t2\t3'), '\t');

      const csv = uiDialogs.parseCsvData(
        'id,name,active,score\n1,"Doe, Jane",true,98.5\n2,Bob,false,\n'
      );
      assert.equal(csv.delimiter, ',');
      assert.equal(csv.hasHeader, true);
      assert.deepEqual(csv.columns, ['id', 'name', 'active', 'score']);
      assert.equal(csv.rows.length, 2);
      assert.equal(csv.rows[0][1], 'Doe, Jane');

      const inferred = uiDialogs.inferSqlColumnTypes(csv.columns, csv.rows, 'sqlite');
      assert.equal(inferred[0].type, 'INTEGER');
      assert.equal(inferred[1].type, 'TEXT');
      assert.equal(inferred[2].type, 'BOOLEAN');
      assert.equal(inferred[3].type, 'REAL');
      assert.equal(inferred[3].nullable, true);

      const ddl = uiDialogs.buildCreateTableSql('imported_users', inferred, 'sqlite');
      assert.ok(ddl.startsWith('CREATE TABLE "imported_users"'));

      const jsonl = uiDialogs.parseJsonData(
        '{"id":1,"name":"A"}\n{"id":2,"name":"B","extra":true}'
      );
      assert.deepEqual(jsonl.columns, ['id', 'name', 'extra']);
      assert.equal(jsonl.rows.length, 2);
      assert.equal(jsonl.rows[0][2], null);
      assert.equal(jsonl.rows[1][2], true);

      const batches = uiDialogs.buildImportInsertBatches({
        tableName: 'imported_users',
        dialect: 'postgres',
        mappings: inferred.map((c, idx) => ({
          sourceIndex: idx,
          sourceName: c.name,
          targetColumn: c.name,
          targetType: c.type
        })),
        rows: csv.rows,
        batchSize: 1
      });
      assert.equal(batches.length, 2, 'Chunked into 2 batches of 1 row each');
      assert.equal(batches[0].startRow, 1);
      assert.equal(batches[1].startRow, 2);
      assert.ok(batches[0].statements[0].sql.includes('$1, $2, $3, $4'));
      assert.deepEqual(batches[0].statements[0].params, [1, 'Doe, Jane', true, 98.5]);
      assert.deepEqual(batches[1].statements[0].params, [2, 'Bob', false, null]);
    }
  );

  await runTest(
    '[S24] Workbench SQL import executes atomically with rollback and failing row reporting on constraint error, and creates new tables on success',
    async () => {
      const uiDialogs = require(path.join(loader.DIST, 'chunks', 'keybindings-editor.js'));
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);
      const wb = new CodeLabWorkbench(mountEl, {
        id: 'sql-import-tx-test',
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql': 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);',
          'seed.sql': "INSERT INTO users VALUES (1, 'Ada');",
          'query.sql': 'SELECT * FROM users;'
        }
      });

      // Row 2 has duplicate PK 1 -> must roll back entire import and report failedRow: 2
      const badCsv = uiDialogs.parseCsvData('id,name\n2,Grace\n1,Duplicate\n');
      const badBatches = uiDialogs.buildImportInsertBatches({
        tableName: 'users',
        dialect: 'sqlite',
        mappings: [
          { sourceIndex: 0, sourceName: 'id', targetColumn: 'id', targetType: 'INTEGER' },
          { sourceIndex: 1, sourceName: 'name', targetColumn: 'name', targetType: 'TEXT' }
        ],
        rows: badCsv.rows
      });
      const failRes = await wb._executeSqlImportPlan({
        mode: 'existing',
        tableName: 'users',
        dialect: 'sqlite',
        createTableSql: null,
        totalRows: badCsv.rows.length,
        batches: badBatches
      });
      assert.equal(failRes.ok, false, 'Import with PK conflict fails');
      assert.equal(failRes.failedRow, 2, 'Exact 1-based failing row number reported');
      assert.equal(
        wb._getEffectiveSqlSchema().tables.find((t) => t.name === 'users').rowCount,
        1,
        'Rollback leaves original table untouched'
      );

      // Successful import into a brand new table
      const goodJson = uiDialogs.parseJsonData(
        JSON.stringify([
          { sku: 'A1', qty: 10 },
          { sku: 'B2', qty: 25 }
        ])
      );
      const inferred = uiDialogs.inferSqlColumnTypes(goodJson.columns, goodJson.rows, 'sqlite');
      const okRes = await wb._executeSqlImportPlan({
        mode: 'new',
        tableName: 'inventory',
        dialect: 'sqlite',
        createTableSql: uiDialogs.buildCreateTableSql('inventory', inferred, 'sqlite'),
        totalRows: goodJson.rows.length,
        batches: uiDialogs.buildImportInsertBatches({
          tableName: 'inventory',
          dialect: 'sqlite',
          mappings: inferred.map((c, i) => ({
            sourceIndex: i,
            sourceName: c.name,
            targetColumn: c.name,
            targetType: c.type
          })),
          rows: goodJson.rows
        })
      });
      assert.equal(okRes.ok, true);
      assert.equal(okRes.importedRows, 2);
      const invTable = wb._getEffectiveSqlSchema().tables.find((t) => t.name === 'inventory');
      assert.ok(invTable, 'New imported table appears in Schema Explorer immediately');
      assert.equal(invTable.rowCount, 2);
      wb.destroy();
    }
  );

  console.log('\n' + '─'.repeat(78));
  if (failures.length > 0) {
    console.error(`SQL Playground Suite FAILED: ${passed} passed, ${failures.length} failed`);
    process.exit(1);
  }
  console.log(`SQL Playground Suite PASSED: ${passed}/${passed} assertions green`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
