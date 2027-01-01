import { test, expect, type Page } from '@playwright/test';

async function selectDrawerTab(page: Page, tabId: string): Promise<void> {
  const tab = page.locator(`#cl-drawer [data-cl-drawertab="${tabId}"]`).first();
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  await page.locator('#cl-drawer-overflow-btn').click();
  await page.locator(`#cl-drawer-overflow-menu [data-cl-overflow-drawertab="${tabId}"]`).click();
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Real Chromium E2E Spec: Modular IDE Workbench & `@innovatorved/code-lab/sql`
 *
 * Verifies in real headless Chromium:
 *   1. Modular IDE Workbench:
 *      - File creation & renaming, running code, terminal command
 *      - Non-destructive Settings Editor Tab (`openSettings()`, `[data-cl-tab="__settings__"]`, `#cl-settings-host`, search, close tab)
 *      - Live `.codelab/settings.json` update changing editor `fontSize` & theme with zero reload
 *      - Command Palette (`Cmd/Ctrl+K`), Quick Open, reload persistence, Observability drawer,
 *        and declarative Plugin contribution
 *   2. Standalone `@innovatorved/code-lab/sql` (`/tests/browser/fixtures/sql.html`) & SQL Guided Lab:
 *      - `SELECT o.` with `FROM customers c JOIN orders o` alias completion listbox (`role="listbox"`)
 *      - Schema pill `insertAtCursor`
 *      - `Control+Enter` selected vs full SQL execution (`effectiveSql`)
 *      - Inline wavy error diagnostics + ARIA live status
 *      - `Escape` -> `Tab` moving focus cleanly to the next focusable button (WCAG 2.1.2)
 *      - Live `<html data-theme="light">` MutationObserver sync
 *      - Zero uncaught `pageerror` exceptions
 * ═══════════════════════════════════════════════════════════════════════════════
 */

test.describe('Modular IDE Workbench in Chromium', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('non-destructive Settings tab, live .codelab/settings.json sync, command palette, observability, and plugins work with 0 page errors', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // 1. Open non-destructive Settings tab (zero modal <dialog>), filter settings, and close cleanly
    await page.evaluate(() => (window as any).__codelabTest.ide.openSettings());
    await expect(page.locator('dialog.cl-settings-dialog[open]')).toHaveCount(0);
    const settingsTab = page.locator('.codelab-editor-col [data-cl-tab="__settings__"]');
    const settingsHost = page.locator('#cl-settings-host');
    await expect(settingsTab).toBeVisible();
    await expect(settingsHost).toBeVisible();

    const searchInput = settingsHost.locator('[data-role="settings-search"]');
    await searchInput.fill('fontSize');
    await expect(settingsHost.locator('[data-role="settings-list"]')).toContainText('Font Size');

    await page.locator('[data-action="close-tab"][data-cl-close-tab="__settings__"]').click();
    await expect(settingsHost).toBeHidden();
    await expect(settingsTab).toHaveCount(0);

    // 2. Live .codelab/settings.json edit updates editor fontSize & theme without page reload
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.createFile(
        '.codelab/settings.json',
        JSON.stringify(
          {
            'editor.fontSize': 19,
            'workbench.colorTheme': 'light'
          },
          null,
          2
        )
      );
      ide._syncDotCodelabConfig();
    });

    const fontSizeAfter = await page.evaluate(() =>
      (window as any).__codelabTest.ide.configuration.get('editor.fontSize')
    );
    expect(fontSizeAfter).toBe(19);
    await expect(page.locator('.codelab')).toHaveAttribute('data-cl-theme', 'light');

    // 3. File create + rename + run code + Command Palette + Quick Open + Observability panel
    await page.evaluate(async () => {
      const ide = (window as any).__codelabTest.ide;
      ide.createFile('utils.js', 'module.exports = { answer: 42 };\n');
      ide.renameFile('utils.js', 'math-utils.js');
      ide.files['index.js'] =
        'const { answer } = require("./math-utils.js");\nconsole.log("ANSWER=" + answer);\n';
      await ide.runDemo();
    });

    const hasRenamed = await page.evaluate(() =>
      Boolean((window as any).__codelabTest.ide.files['math-utils.js'])
    );
    expect(hasRenamed).toBe(true);

    // Command palette & Quick Open
    await page.evaluate(() => (window as any).__codelabTest.ide.openCommandPalette('files'));
    await expect(page.locator('#cl-palette-input')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.evaluate(() => (window as any).__codelabTest.ide.openCommandPalette('commands'));
    await expect(page.locator('#cl-palette-input')).toBeVisible();
    await page.keyboard.press('Escape');

    // Register a custom plugin contributing a drawer tab & switch to Observability tab
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.registerPlugin({
        id: 'e2e.metrics-plugin',
        name: 'E2E Metrics Plugin',
        version: '1.0.0',
        contributes: {
          panels: [
            {
              id: 'e2e-custom-panel',
              title: 'E2E Panel',
              location: 'drawer',
              render(el: HTMLElement) {
                el.innerHTML = '<div id="e2e-plugin-rendered">Plugin Drawer Ready</div>';
              }
            }
          ]
        }
      });
      ide.switchDrawerTab('e2e-custom-panel');
    });
    await expect(page.locator('#e2e-plugin-rendered')).toHaveText('Plugin Drawer Ready');

    await selectDrawerTab(page, 'observability');
    await expect(page.locator('.cl-observability-panel')).toContainText('e2e.metrics-plugin');

    // 4. Reload persistence check
    await page.reload();
    await expect(page.locator('.codelab-workbench')).toBeVisible();
    const persistedAfterReload = await page.evaluate(() =>
      Boolean((window as any).__codelabTest.ide.files['math-utils.js'])
    );
    expect(persistedAfterReload).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('SQL Guided Lab workbench hides multi-file chrome and verifies steps via sqlRunner', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount({
        lang: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT id, email FROM customers ORDER BY id;',
        steps: [
          { id: 's1', title: 'List Customers', instructions: 'Select id and email ordered by id.' }
        ],
        sqlRunner: async () => ({
          columns: ['id', 'email'],
          rows: [
            [1, 'ada@ analytical.org'],
            [2, 'grace@compiler.org']
          ],
          rowCount: 2,
          durationMs: 1.4,
          verification: { passed: true, message: 'All customers returned!' }
        })
      });
    });

    await expect(page.locator('.codelab.is-sql-single-file')).toBeVisible();
    await expect(page.locator('.codelab-explorer')).toBeHidden();

    // Guided SQL toolbar renders Run Query and Explain Plan, and guided sidebar renders Verify Step
    await expect(page.locator('#cl-editor-actions [data-cl-action="run-demo"]')).toBeVisible();
    await expect(page.locator('#cl-editor-actions [data-cl-action="explain-sql"]')).toBeVisible();
    await expect(page.locator('.codelab-guide [data-cl-action="verify-step"]')).toBeVisible();

    // Clicking Run Query and Explain Plan must not auto-complete Step 1
    await page.evaluate(() => (window as any).__codelabTest.ide.runSql('run'));
    const completedAfterRun = await page.evaluate(() =>
      (window as any).__codelabTest.ide.completedSteps.has('s1')
    );
    expect(completedAfterRun).toBe(false);
    await page.locator('#cl-editor-actions [data-cl-action="explain-sql"]').click();
    const completedAfterExplain = await page.evaluate(() =>
      (window as any).__codelabTest.ide.completedSteps.has('s1')
    );
    expect(completedAfterExplain).toBe(false);

    // Pressing Ctrl+Shift+F inside SQL editor reaches workbench Search in Files without reformatting SQL
    const sqlTa = page.locator('#cl-sql-editor-host .cl-sql-textarea');
    const unformattedSql = 'select id, email from customers order by id;';
    await page.evaluate(
      (val) => (window as any).__codelabTest.ide._sqlWorkbenchEditor.setValue(val),
      unformattedSql
    );
    await sqlTa.focus();
    await page.keyboard.press('Control+Shift+F');
    const searchCheck = await page.evaluate(() => ({
      view: (window as any).__codelabTest.ide.activeSidebarView,
      sql: (window as any).__codelabTest.ide._sqlWorkbenchEditor.getValue()
    }));
    expect(searchCheck.view).toBe('search');
    expect(searchCheck.sql).toBe(unformattedSql);

    // Explicit Verify Step marks Step 1 complete
    await page.evaluate(() => (window as any).__codelabTest.ide.runSql('verify'));
    const completedAfterVerify = await page.evaluate(() =>
      (window as any).__codelabTest.ide.completedSteps.has('s1')
    );
    expect(completedAfterVerify).toBe(true);
    await expect(page.locator('.cl-sql-results-table')).toBeVisible();
    await expect(page.locator('.cl-sql-results-table')).toContainText('grace@compiler.org');
    expect(pageErrors).toEqual([]);
  });

  test('SQL results table uses data-col-label instead of inline style to prevent CSS injection from multiline column labels', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');

    const cssCheck = await page.evaluate(async () => {
      (window as any).__codelabTest.unmount();
      const inertSql = "SELECT 'a\n; outline: 2px solid magenta;'";
      const wb = (window as any).CodeLab.mount('#app', {
        id: 'sql-css-check',
        mode: 'sandbox',
        language: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        entry: 'query.sql',
        files: { 'query.sql': inertSql }
      });
      await wb.runSql();
      const td = document.querySelector('.cl-sql-results-table tbody td') as HTMLElement | null;
      return {
        hasTd: Boolean(td),
        styleAttr: td ? td.getAttribute('style') : 'missing',
        inlineOutlineStyle: td ? td.style.outlineStyle : 'missing',
        computedOutlineStyle: td ? window.getComputedStyle(td).outlineStyle : 'missing',
        dataColLabel: td ? td.getAttribute('data-col-label') : null
      };
    });

    expect(cssCheck.hasTd).toBe(true);
    expect(cssCheck.styleAttr).toBeNull();
    expect(cssCheck.inlineOutlineStyle).toBe('');
    expect(cssCheck.computedOutlineStyle).toBe('none');
    expect(cssCheck.dataColLabel).not.toBeNull();
    expect(cssCheck.dataColLabel).not.toMatch(/[\r\n\f\u0000-\u001f]/);
    expect(cssCheck.dataColLabel).toContain('outline: 2px solid magenta;');

    // Verify normal, empty/missing, and quote/backslash/HTML-metacharacter column labels in narrow container (< 520px)
    await page.setViewportSize({ width: 420, height: 800 });
    const edgeCheck = await page.evaluate(async () => {
      (window as any).__codelabTest.unmount();
      const wb = (window as any).CodeLab.mount('#app', {
        id: 'sql-col-label-edges',
        mode: 'sandbox',
        language: 'sql',
        sqlDialect: 'postgres',
        persistState: false,
        code: 'SELECT 1;',
        sqlRunner: async () => ({
          columns: ['email', '', undefined, 'a"b\'c\\d<e>\n\t;color:red'],
          rows: [['ada@example.org', 'empty-label', 'missing-label', 'special-label']],
          rowCount: 1,
          durationMs: 0.5
        })
      });
      await wb.runSql();
      const tds = Array.from(
        document.querySelectorAll('.cl-sql-results-table tbody td')
      ) as HTMLElement[];
      return tds.map((td) => ({
        styleAttr: td.getAttribute('style'),
        dataColLabel: td.getAttribute('data-col-label'),
        beforeContent: window.getComputedStyle(td, '::before').content
      }));
    });

    // Chromium serializes `content: attr(data-col-label) ': '` as `"label: "`,
    // whereas Firefox and WebKit serialize each CSS string token separately (`"label" ": "`).
    const parseCssContentStrings = (raw: string): string => {
      const tokens = raw.match(/"(?:\\.|[^"\\])*"/g);
      if (!tokens || tokens.join(' ') !== raw) return raw;
      return tokens.map((token) => JSON.parse(token) as string).join('');
    };

    expect(edgeCheck).toHaveLength(4);
    for (const cell of edgeCheck) {
      expect(cell.styleAttr).toBeNull();
    }
    expect(edgeCheck[0].dataColLabel).toBe('email');
    expect(parseCssContentStrings(edgeCheck[0].beforeContent)).toBe('email: ');
    expect(edgeCheck[1].dataColLabel).toBe('');
    expect(parseCssContentStrings(edgeCheck[1].beforeContent)).toBe(': ');
    expect(edgeCheck[2].dataColLabel).toBe('');
    expect(parseCssContentStrings(edgeCheck[2].beforeContent)).toBe(': ');
    expect(edgeCheck[3].dataColLabel).toBe('a"b\'c\\d<e> ;color:red');
    expect(parseCssContentStrings(edgeCheck[3].beforeContent)).toBe('a"b\'c\\d<e> ;color:red: ');
    expect(pageErrors).toEqual([]);
  });
});

test.describe('Standalone @innovatorved/code-lab/sql in Chromium', () => {
  test('alias autocomplete, schema pill insert, selection execution, wavy diagnostics, Esc->Tab focus escape, and theme sync', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/sql.html');
    const textarea = page.locator('.cl-sql-textarea');
    await expect(textarea).toBeVisible();

    // 1. Typing `SELECT o.` with `FROM customers c JOIN orders o` opens alias completion popup in fixed portal
    await page.evaluate(() => {
      (window as any).__sqlEditor.setValue(
        'SELECT  FROM customers c JOIN orders o ON o.customer_id = c.id;'
      );
    });
    await textarea.focus();
    await page.evaluate(() => {
      const ta = document.querySelector('.cl-sql-textarea') as HTMLTextAreaElement;
      ta.selectionStart = 7;
      ta.selectionEnd = 7;
    });
    await page.keyboard.type('o.');

    const listbox = page.locator('.cl-sql-completions[data-open="true"]');
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('total_cents');
    await expect(listbox).toContainText('PK');
    const portalMetrics = await page.evaluate(() => {
      const el = document.querySelector('.cl-sql-completions') as HTMLElement;
      const surface = document.querySelector('.cl-sql-surface') as HTMLElement;
      return {
        position: window.getComputedStyle(el).position,
        insideSurface: surface.contains(el),
        rect: el.getBoundingClientRect()
      };
    });
    expect(portalMetrics.position).toBe('fixed');
    expect(portalMetrics.insideSurface).toBe(false);
    expect(portalMetrics.rect.height).toBeGreaterThan(40);

    // Accept completion with Tab or Enter, or close with Escape
    await page.keyboard.press('Escape');
    await expect(page.locator('.cl-sql-completions')).toHaveAttribute('data-open', 'false');

    // 2. Clickable schema pill inserts column at cursor
    await page.click('#pill-total-cents');
    const valAfterPill = await page.evaluate(() => (window as any).__sqlEditor.getValue());
    expect(valAfterPill).toContain('o.total_cents');

    // 3. Ctrl+Enter with selected SQL executes ONLY the selection
    await page.evaluate(() => {
      const ed = (window as any).__sqlEditor;
      ed.setValue('SELECT 1 AS first_q;\nSELECT 2 AS second_q;');
      const ta = document.querySelector('.cl-sql-textarea') as HTMLTextAreaElement;
      ta.focus();
      ta.selectionStart = 'SELECT 1 AS first_q;\n'.length;
      ta.selectionEnd = ed.getValue().length;
    });
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('#run-log')).toHaveText('SELECT 2 AS second_q;');

    // 4. Inline wavy error diagnostic + ARIA status banner, cleared immediately on typing
    await page.evaluate(() => {
      const ed = (window as any).__sqlEditor;
      const sql = 'SELECT missing_col FROM orders;';
      ed.setValue(sql);
      const diag = (window as any).CodeLabSql.parseSqlEngineError(
        { message: 'ERROR: column "missing_col" does not exist', position: '8' },
        sql,
        'postgres'
      );
      ed.setDiagnostics([diag]);
    });
    await expect(page.locator('.cl-sql-diag-error')).toBeVisible();
    await expect(page.locator('.cl-sql-diagnostics')).toContainText('missing_col');
    await expect(textarea).toHaveAttribute('aria-invalid', 'true');
    await textarea.focus();
    await page.keyboard.type(' ');
    await expect(page.locator('.cl-sql-diag-error')).toHaveCount(0);
    await expect(textarea).not.toHaveAttribute('aria-invalid', 'true');

    // 5. WCAG 2.1.2 No Keyboard Trap: Escape -> Tab moves focus cleanly out of editor
    await textarea.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(textarea).not.toBeFocused();
    await expect(page.locator('#next-focusable-input')).toBeFocused();

    // 6. Live <html data-theme="light"> MutationObserver sync when editor theme is 'auto'
    await page.evaluate(() => {
      (window as any).__sqlEditor.setTheme('auto');
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await expect(page.locator('.cl-sql-root')).toHaveAttribute('data-cl-sql-theme', 'light');

    expect(pageErrors).toEqual([]);
  });
});

test.describe('Cloud IDE deferred boot and on-demand SQL styles', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('paints landing dialog before deferred /dist/code-lab.js finishes, queues SQL demo click cleanly, and never requests /dist/code-lab-sql.css', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    const requestedUrls: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => requestedUrls.push(req.url()));

    let releaseBundle!: () => void;
    const bundleHeld = new Promise<void>((resolve) => {
      releaseBundle = resolve;
    });
    let bundleRequested!: () => void;
    const bundleRequestStarted = new Promise<void>((resolve) => {
      bundleRequested = resolve;
    });

    await page.route('**/dist/code-lab.js', async (route) => {
      bundleRequested();
      await bundleHeld;
      await route.continue();
    });

    // Navigate without waiting for load/DOMContentLoaded so we can assert pre-bundle paint
    const navPromise = page.goto('/cloud-ide', { waitUntil: 'commit' });
    await bundleRequestStarted;

    // Landing dialog must already be open & visible BEFORE /dist/code-lab.js finishes
    const landingDialog = page.locator('#landing-overlay');
    await expect(landingDialog).toBeVisible();
    const hasCodeLabYet = await page.evaluate(() => Boolean((window as any).CodeLab));
    expect(hasCodeLabYet).toBe(false);

    // Click SQL Studio chip while /dist/code-lab.js is still in flight
    await page.locator('.chip-item[data-demo="sql"]').click();

    // Release /dist/code-lab.js and wait for navigation & workspace mount
    releaseBundle();
    await navPromise;

    await expect.poll(() => page.evaluate(() => Boolean((window as any).__codelabIde))).toBe(true);
    await expect(landingDialog).toBeHidden();
    await expect(page.locator('#codelab-sql-inline-styles')).toHaveCount(1);
    await expect(page.locator('.cl-sql-root')).toBeVisible();

    expect(requestedUrls.some((u) => u.includes('/dist/code-lab-sql.css'))).toBe(false);
    expect(pageErrors).toEqual([]);
  });

  test('auto-hydrates ?demo=sql and ?blank=1 deep links once deferred bundle is ready', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/cloud-ide?demo=sql');
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__codelabIde))).toBe(true);
    await expect(page.locator('#landing-overlay')).toBeHidden();
    await expect(page.locator('#codelab-sql-inline-styles')).toHaveCount(1);

    await page.goto('/cloud-ide?blank=1');
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__codelabIde))).toBe(true);
    await expect(page.locator('#landing-overlay')).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('SQL Studio multi-statement results switch across Result 1..3 tabs and export CSV, JSON, and Markdown', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');

    await page.evaluate(async () => {
      (window as any).__codelabTest.unmount();
      const wb = (window as any).CodeLab.mount('#app', {
        id: 'sql-multi-export-e2e',
        mode: 'sandbox',
        language: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        entry: 'query.sql',
        files: {
          'query.sql': [
            'CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price INTEGER);',
            "INSERT INTO products VALUES (1, 'Widget, Pro', 25), (2, 'Pipe | Item', NULL);",
            'SELECT id, name FROM products WHERE id = 1;',
            'SELECT id, name, price FROM products ORDER BY id;',
            'SELECT COUNT(*) AS total_products FROM products;'
          ].join('\n')
        }
      });
      await wb.runSql();
    });

    const tabs = page.locator('[role="tab"][data-result-index]');
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveText('Result 1');
    await expect(tabs.nth(1)).toHaveText('Result 2');
    await expect(tabs.nth(2)).toHaveText('Result 3');
    await expect(page.locator('.cl-sql-results-table')).toContainText('Widget, Pro');

    // Switch to Result 2 and verify NULL rendering + rows
    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cl-sql-results-table')).toContainText('Pipe | Item');
    await expect(page.locator('.cl-sql-results-table')).toContainText('NULL');

    // Open export menu and verify all 5 actions
    const exportBtn = page.locator('[data-action="toggle-export"]');
    await exportBtn.click();
    const menu = page.locator('.cl-sql-export-menu');
    await expect(menu).toBeVisible();
    await expect(menu.locator('[role="menuitem"]')).toHaveCount(5);

    // Click Copy as Markdown and verify clipboard/live announcement
    await menu.locator('[data-export-action="copy-markdown"]').click();
    await expect(page.locator('[data-role="results-status"]')).toContainText(
      'Copied Result 2 as Markdown'
    );

    // Switch to Result 3 via keyboard ArrowRight
    await tabs.nth(1).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.cl-sql-results-table')).toContainText('total_products');

    expect(pageErrors).toEqual([]);
  });

  test('SQL Schema Explorer sidebar and Query History drawer work end-to-end with persistence', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await page.evaluate(() => {
      localStorage.removeItem('codelab_v1_sql-studio-e2e');
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount({
        id: 'sql-studio-e2e',
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: true,
        files: {
          'schema.sql': `
            CREATE TABLE customers (
              id INTEGER PRIMARY KEY,
              name TEXT NOT NULL,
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
            INSERT INTO customers (id, name, tier) VALUES (1, 'Ada Lovelace', 'pro'), (2, 'Grace Hopper', 'enterprise');
            INSERT INTO orders (id, customer_id, total_cents) VALUES (101, 1, 4500), (102, 2, 9200);
          `,
          'query.sql': 'SELECT '
        }
      });
    });

    // Open Schema Explorer from primary activity bar
    const schemaBtn = page.locator('#cl-activity-sql-schema');
    await expect(schemaBtn).toBeVisible();
    await schemaBtn.click();
    await expect(page.locator('#cl-sidebar-sql-schema')).toBeVisible();
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('customers');
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('orders');
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('idx_orders_customer');
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('PK');
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('FK');

    // Click a column to insert its identifier at the SQL editor cursor
    await page
      .locator('#cl-sql-schema-tree .cl-sql-schema-col[data-cl-sql-insert="total_cents"]')
      .click();
    const afterInsert = await page.evaluate(() =>
      (window as any).__codelabTest.ide._sqlWorkbenchEditor.getValue()
    );
    expect(afterInsert).toContain('total_cents');

    // Trigger Quick Preview on customers table
    await page.locator('#cl-sql-schema-tree [data-cl-sql-preview-table="customers"]').click();
    await expect(page.locator('.cl-sql-results-table')).toBeVisible();
    await expect(page.locator('.cl-sql-results-table')).toContainText('Ada Lovelace');

    // Run a failing query so history has both success and error entries
    await page.evaluate(() =>
      (window as any).__codelabTest.ide.runSql('run', {
        sql: 'SELECT * FROM missing_table;',
        selectedSql: '',
        effectiveSql: 'SELECT * FROM missing_table;'
      })
    );

    // Switch to Query History sub-view inside the Query Results drawer
    await page.locator('[data-cl-sql-subview="history"]').click();
    await expect(page.locator('.cl-sql-history-list')).toBeVisible();
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(2);

    // Select the earlier successful preview query and restore it to the editor
    await page.locator('.cl-sql-history-item').nth(1).click();
    await page.locator('[data-cl-action="sql-history-restore"]').click();
    const restoredSql = await page.evaluate(() =>
      (window as any).__codelabTest.ide._sqlWorkbenchEditor.getValue()
    );
    expect(restoredSql).toBe('SELECT * FROM customers LIMIT 20;');

    // Verify localStorage persists lightweight history without result rows
    await page.evaluate(() => (window as any).__codelabTest.ide._saveState());
    const persistedCheck = await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      const raw = localStorage.getItem(ide._storageKey()) || '';
      const parsed = raw ? JSON.parse(raw) : null;
      const historyJson = JSON.stringify(parsed?.sqlHistory || []);
      return {
        hasRowPayloadInHistory:
          historyJson.includes('Ada Lovelace') ||
          (parsed?.sqlHistory || []).some((entry: any) => 'rows' in entry || 'columns' in entry),
        historyCount: parsed && Array.isArray(parsed.sqlHistory) ? parsed.sqlHistory.length : 0
      };
    });
    expect(persistedCheck.hasRowPayloadInHistory).toBe(false);
    expect(persistedCheck.historyCount).toBe(2);

    expect(pageErrors).toEqual([]);
  });

  test('SQL Query History drawer contains split panes with inline subbar filters at 1280x800', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');
    await page.evaluate(async () => {
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount({
        id: 'sql-history-containment-e2e',
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql': `
            CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, tier TEXT);
            CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, status TEXT, total_cents INTEGER NOT NULL);
          `,
          'seed.sql': `
            INSERT INTO customers (id, name, tier) VALUES (1, 'Ada Lovelace', 'pro'), (2, 'Grace Hopper', 'enterprise');
            INSERT INTO orders (id, customer_id, status, total_cents) VALUES (101, 1, 'paid', 4500), (102, 2, 'paid', 9200);
          `,
          'query.sql': [
            'SELECT',
            '  c.name,',
            '  c.tier,',
            '  COUNT(o.id) AS paid_orders,',
            '  SUM(o.total_cents) / 100.0 AS revenue_usd',
            'FROM customers c',
            'JOIN orders o ON o.customer_id = c.id',
            "WHERE o.status = 'paid'",
            'GROUP BY c.id, c.name, c.tier',
            'ORDER BY revenue_usd DESC;'
          ].join('\n')
        }
      });

      const ide = (window as any).__codelabTest.ide;
      await ide.runSql('run', {
        sql: 'SELECT * FROM customers;',
        selectedSql: '',
        effectiveSql: 'SELECT * FROM customers;'
      });
      await ide.runSql('run', {
        sql: 'SELECT * FROM orders;',
        selectedSql: '',
        effectiveSql: 'SELECT * FROM orders;'
      });
      await ide.runSql('run', {
        sql: 'SELECT * FROM nonexistent_table;',
        selectedSql: '',
        effectiveSql: 'SELECT * FROM nonexistent_table;'
      });
      await ide.runSql('run');
    });

    // Results sub-view does not render history filter controls in the subbar
    await expect(page.locator('.cl-sql-drawer-subbar .cl-sql-history-toolbar')).toHaveCount(0);

    // Switch to History sub-view
    await page.locator('[data-cl-sql-subview="history"]').click();
    await expect(page.locator('.cl-sql-drawer-subbar #cl-sql-history-filter')).toBeVisible();
    await expect(page.locator('.cl-sql-drawer-subbar [data-cl-sql-history-status]')).toHaveCount(3);
    await expect(
      page.locator('.cl-sql-drawer-subbar [data-cl-action="sql-history-clear"]')
    ).toBeVisible();
    await expect(page.locator('.cl-sql-history-panel .cl-sql-history-toolbar')).toHaveCount(0);

    // Verify vertical containment, single-row header, visible SQL lines, and independent scrolling
    const layout = await page.evaluate(() => {
      const panel = document.querySelector('.cl-sql-history-panel') as HTMLElement;
      const list = document.querySelector('.cl-sql-history-list') as HTMLElement;
      const detail = document.querySelector('.cl-sql-history-detail') as HTMLElement;
      const header = document.querySelector('.cl-sql-history-detail__header') as HTMLElement;
      const sql = document.querySelector('.cl-sql-history-detail__sql') as HTMLElement;
      const sqlCs = getComputedStyle(sql);
      const lineHeight = parseFloat(sqlCs.lineHeight);
      const innerHeight =
        sql.clientHeight - parseFloat(sqlCs.paddingTop) - parseFloat(sqlCs.paddingBottom);
      const actionTops = Array.from(
        document.querySelectorAll('.cl-sql-history-detail__actions button')
      ).map((btn) => Math.round(btn.getBoundingClientRect().top));
      return {
        panelClientHeight: panel.clientHeight,
        panelScrollHeight: panel.scrollHeight,
        detailBottom: detail.getBoundingClientRect().bottom,
        viewportHeight: window.innerHeight,
        headerHeight: header.getBoundingClientRect().height,
        actionTops,
        listClientHeight: list.clientHeight,
        listScrollHeight: list.scrollHeight,
        sqlClientHeight: sql.clientHeight,
        sqlScrollHeight: sql.scrollHeight,
        visibleSqlLines: innerHeight / lineHeight
      };
    });

    expect(layout.panelScrollHeight).toBeLessThanOrEqual(layout.panelClientHeight);
    expect(layout.detailBottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.headerHeight).toBeLessThanOrEqual(34);
    expect(new Set(layout.actionTops).size).toBe(1);
    expect(layout.visibleSqlLines).toBeGreaterThanOrEqual(3);
    expect(layout.listScrollHeight).toBeGreaterThan(layout.listClientHeight);
    expect(layout.sqlScrollHeight).toBeGreaterThan(layout.sqlClientHeight);

    // Resizing bottom panel taller expands both panes beyond legacy 180px/300px caps
    await page.evaluate(() => {
      const drawer = document.querySelector('.codelab-drawer, #cl-drawer') as HTMLElement | null;
      if (drawer) drawer.style.height = '460px';
    });
    const resized = await page.evaluate(() => {
      const list = document.querySelector('.cl-sql-history-list') as HTMLElement;
      const sql = document.querySelector('.cl-sql-history-detail__sql') as HTMLElement;
      return { listClientHeight: list.clientHeight, sqlClientHeight: sql.clientHeight };
    });
    expect(resized.listClientHeight).toBeGreaterThan(300);
    expect(resized.sqlClientHeight).toBeGreaterThan(180);

    // Inline filter controls & actions continue to work
    await page.locator('[data-cl-sql-history-status="error"]').click();
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(1);
    await page.locator('[data-cl-sql-history-status="all"]').click();
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(4);

    await page.locator('#cl-sql-history-filter').fill('orders');
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(2);
    await page.locator('#cl-sql-history-filter').fill('');
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(4);

    await page.locator('[data-cl-action="sql-history-inspect"]').click();
    await expect(page.locator('.cl-sql-results-table')).toBeVisible();

    await page.locator('[data-cl-sql-subview="history"]').click();
    await page.locator('[data-cl-action="sql-history-clear"]').click();
    await expect(page.locator('.cl-sql-history-item')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('SQL Table Editor commits inline edits/inserts and Import Wizard handles rollback and new table creation', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await page.evaluate(() => {
      localStorage.removeItem('codelab_v1_sql-table-editor-e2e');
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount({
        id: 'sql-table-editor-e2e',
        lang: 'sql',
        sqlDialect: 'sqlite',
        persistState: false,
        files: {
          'schema.sql': `
            CREATE TABLE customers (
              id INTEGER PRIMARY KEY,
              name TEXT NOT NULL,
              tier TEXT
            );
          `,
          'seed.sql': `
            INSERT INTO customers (id, name, tier) VALUES (1, 'Ada Lovelace', 'pro'), (2, 'Grace Hopper', 'enterprise');
          `,
          'query.sql': 'SELECT * FROM customers ORDER BY id;'
        }
      });
    });

    // Open Schema Explorer and launch Table Editor for customers
    await page.locator('#cl-activity-sql-schema').click();
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('customers');
    await page.locator('#cl-sql-schema-tree [data-cl-sql-edit-table="customers"]').click();
    await expect(page.locator('[data-te-action="insert-row"]')).toBeVisible();
    await expect(page.locator('[data-te-cell="e:0:name"]')).toContainText('Ada Lovelace');

    // Double-click cell to edit inline and commit with Enter
    await page.locator('[data-te-cell="e:0:name"]').dblclick();
    const cellInput = page.locator('[data-te-input="1"]');
    await expect(cellInput).toBeVisible();
    await cellInput.fill('Ada Byron');
    await cellInput.press('Enter');
    await expect(page.locator('[data-te-cell="e:0:name"]')).toContainText('Ada Byron');
    await expect(page.locator('[data-te-cell="e:0:name"]')).toHaveClass(/cl-sql-cell-dirty/);

    // Insert a new row and fill its cells
    await page.locator('[data-te-action="insert-row"]').click();
    await page.locator('[data-te-cell="n:1:id"]').dblclick();
    await page.locator('[data-te-input="1"]').fill('3');
    await page.locator('[data-te-input="1"]').press('Enter');
    await page.locator('[data-te-cell="n:1:name"]').dblclick();
    await page.locator('[data-te-input="1"]').fill('Alan Turing');
    await page.locator('[data-te-input="1"]').press('Enter');
    await page.locator('[data-te-cell="n:1:tier"]').dblclick();
    await page.locator('[data-te-input="1"]').fill('pro');
    await page.locator('[data-te-input="1"]').press('Enter');

    // Save Changes and confirm Schema Explorer row count refreshes to 3
    await page.locator('[data-te-action="save-changes"]').click();
    await expect(page.locator('[data-te-action="save-changes"]')).toBeDisabled();
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('3');

    // Open CSV/JSON Import Wizard from Schema Explorer header
    await page.locator('#cl-sidebar-sql-schema [data-cl-action="sql-import-data"]').click();
    await expect(page.locator('.cl-sql-import-dialog')).toBeVisible();

    // Test atomic rollback on duplicate PK at row 2 when importing into existing customers table
    await page
      .locator('#cl-sql-imp-paste')
      .fill('id,name,tier\n4,Katherine Johnson,pro\n1,Duplicate,free');
    await page.locator('#cl-sql-imp-mode').selectOption('existing');
    await page.locator('#cl-sql-imp-table').selectOption('customers');
    await page.locator('[data-imp-action="import"]').click();
    await expect(page.locator('.cl-sql-import-alert')).toContainText('Row 2');

    // Switch to Create New Table mode and import valid CSV
    await page.locator('#cl-sql-imp-paste').fill('sku,label,price\nA1,Widget,15\nB2,Gadget,25');
    await page.locator('#cl-sql-imp-mode').selectOption('new');
    await page.locator('#cl-sql-imp-new-table').fill('suppliers');
    await page.locator('[data-imp-action="import"]').click();
    await expect(page.locator('.cl-sql-import-dialog')).toBeHidden();

    // Verify new table appears in Schema Explorer immediately
    await expect(page.locator('#cl-sql-schema-tree')).toContainText('suppliers');

    // Run a regular SELECT query to confirm Table Editor mode exits cleanly and Export remains intact
    await page.evaluate(() =>
      (window as any).__codelabTest.ide.runSql('run', {
        sql: 'SELECT id, name FROM customers ORDER BY id;',
        selectedSql: '',
        effectiveSql: 'SELECT id, name FROM customers ORDER BY id;'
      })
    );
    await expect(page.locator('[data-te-action="insert-row"]')).toHaveCount(0);
    await expect(page.locator('.cl-sql-results-table')).toContainText('Ada Byron');
    await expect(page.locator('.cl-sql-results-table')).toContainText('Alan Turing');
    await expect(page.locator('.cl-sql-export-trigger')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
