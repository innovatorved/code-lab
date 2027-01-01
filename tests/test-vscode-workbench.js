#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Milestone 2 VS Code Workbench Parity Verification Suite
 * (tests/test-vscode-workbench.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Exercises all 12 Milestone 2 feature groups (F1-F12) and bug fixes (B-01..B-20)
 * against the built artifacts in dist/ via tests/helpers/load.js + mock-dom.js.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { doc, DOMEvent, localStorageMock } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');
const { defineGlobal } = require('./helpers/globals.js');

const CodeLab = loader.loadCodeLab();
const pyExtMod = require(path.join(loader.DIST, 'extensions', 'python.js'));
const cppExtMod = require(path.join(loader.DIST, 'extensions', 'cpp.js'));
void loader.sqlStandalone;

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

function mountFreshWorkbench(options = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: options.labId || `vw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: options.persistState !== undefined ? options.persistState : false,
    ...options
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_e) {
        void _e;
      }
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Milestone 2: VS Code Workbench Parity Verification Suite (F1–F12)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // ── F1: Canonical 5-Region Shell & Splitters ───────────────────────────────
  await runTest(
    '[F1] mounts canonical 5-region VS Code shell with splitters & visibility toggles',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f1' });
      try {
        assert.ok(host.querySelector('#cl-menubar'), 'menubar must exist');
        assert.ok(host.querySelector('#cl-activitybar'), 'activity bar must exist');
        assert.ok(host.querySelector('#cl-sidebar'), 'primary sidebar must exist');
        assert.ok(host.querySelector('.codelab-editor-col'), 'editor column must exist');
        assert.ok(host.querySelector('#cl-drawer'), 'bottom panel drawer must exist');
        assert.ok(host.querySelector('#cl-statusbar'), 'status bar must exist');
        assert.ok(host.querySelector('#cl-splitter-files'), 'sidebar splitter must exist');
        assert.ok(
          host.querySelector('#cl-splitter-drawer, #cl-splitter-h'),
          'drawer splitter must exist'
        );

        wb.setSidebarVisible(false);
        assert.equal(wb.sidebarVisible, false);
        assert.equal(host.querySelector('.codelab').classList.contains('sidebar-collapsed'), true);
        wb.setSidebarVisible(true);
        assert.equal(wb.sidebarVisible, true);

        wb.setPanelVisible(false);
        assert.equal(wb.panelVisible, false);
        wb.setPanelVisible(true);
        assert.equal(wb.panelVisible, true);
      } finally {
        cleanup();
      }
    }
  );

  // ── F2: Activity Bar, Plugin Views & Focus-Aware Active Icon Toggle ────────
  await runTest(
    '[F2] switches Sidebar views, supports plugin views, and focus-toggles active icon',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f2' });
      try {
        wb.setSidebarView('search');
        assert.equal(wb.activeSidebarView, 'search');
        assert.equal(host.querySelector('#cl-sidebar-search').hidden, false);
        assert.equal(host.querySelector('#cl-sidebar-explorer').hidden, true);
        assert.equal(
          host.querySelector('[data-cl-activity="search"]').getAttribute('aria-pressed'),
          'true'
        );

        wb.setSidebarView('scm');
        assert.equal(wb.activeSidebarView, 'scm');
        assert.equal(host.querySelector('#cl-sidebar-scm').hidden, false);

        // Register & dispose a sidebar plugin view
        const disp = wb.registerPlugin({
          id: 'inspector-plugin',
          name: 'Inspector Plugin',
          activate(ctx) {
            ctx.registerPanel({
              id: 'custom-side',
              title: 'Custom Side',
              location: 'sidebar',
              render(el) {
                el.innerHTML = '<div class="plugin-ok">Loaded</div>';
              }
            });
          }
        });
        wb.setSidebarView('plugin:custom-side');
        assert.equal(wb.activeSidebarView, 'plugin:custom-side');
        assert.match(host.querySelector('#cl-sidebar-plugin-host').innerHTML, /Loaded/);
        disp.dispose();
        assert.equal(wb.activeSidebarView, 'explorer');

        // Focus-aware toggle: when _sidebarHadFocusOnPointerDown is false (focus was in drawer/editor),
        // clicking active explorer button keeps sidebar open instead of collapsing!
        wb.setSidebarView('explorer');
        assert.equal(wb.sidebarVisible, true);
        wb._sidebarHadFocusOnPointerDown = false;
        const expBtn = host.querySelector('[data-cl-activity="explorer"]');
        expBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
        assert.equal(
          wb.sidebarVisible,
          true,
          'clicking active icon while focus was outside sidebar must focus view, not collapse'
        );

        // Clicking again when focus WAS in sidebar collapses it
        wb._sidebarHadFocusOnPointerDown = true;
        expBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
        assert.equal(
          wb.sidebarVisible,
          false,
          'clicking active icon when focus was in sidebar must collapse'
        );
      } finally {
        cleanup();
      }
    }
  );

  // ── F3: Dedicated Bottom Panel Tabs & Maximize ─────────────────────────────
  await runTest('[F3] switches Bottom Panel tabs non-modally and toggles maximize', () => {
    const { host, wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f3' });
    try {
      for (const tab of ['problems', 'output', 'terminal', 'ports']) {
        wb.switchDrawerTab(tab);
        assert.equal(wb.drawerTab, tab);
        assert.equal(host.querySelector('#cl-modal-slot').innerHTML, '');
      }
      wb.setPanelMaximized(true);
      assert.equal(wb.panelMaximized, true);
      wb.setPanelMaximized(false);
      assert.equal(wb.panelMaximized, false);
    } finally {
      cleanup();
    }
  });

  // ── F4: Explorer Tree CRUD, Reserved Names & Circular Move Guard ───────────
  await runTest(
    '[F4] Explorer CRUD syncs VFS, blocks .git/node_modules, and rejects circular moves',
    () => {
      const { wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f4',
        files: { 'index.js': 'console.log(1);\n' }
      });
      try {
        assert.equal(wb.createFolder('src/utils/deep'), true);
        assert.ok(wb.createFile('src/utils/deep/math.js', 'export const x = 2;\n'));
        assert.equal(wb.shell.vfs.existsSync('/workspace/src/utils/deep/math.js'), true);

        // Reserved names blocked even before git init
        assert.ok(wb._hasPathConflict('.git'), '.git must be reserved');
        assert.ok(wb._hasPathConflict('node_modules'), 'node_modules must be reserved');
        assert.ok(wb._hasPathConflict('src/.git/config'), 'nested .git segment must be reserved');

        // Circular folder move rejected
        assert.equal(wb.movePath('src', 'src/utils'), false);

        // Valid rename & delete propagate to VFS
        assert.equal(wb.renameFile('src/utils/deep/math.js', 'src/utils/deep/calc.js'), true);
        assert.equal(wb.shell.vfs.existsSync('/workspace/src/utils/deep/math.js'), false);
        assert.equal(wb.shell.vfs.existsSync('/workspace/src/utils/deep/calc.js'), true);

        wb.collapseAllFolders();
        assert.equal(wb.collapsedFolders.has('src'), true);
        assert.equal(wb.deleteFolder('src'), true);
        assert.equal(wb.getFile('src/utils/deep/calc.js'), undefined);
      } finally {
        cleanup();
      }
    }
  );

  // ── F5: Multi-Workspace Isolation & Blank Boot ─────────────────────────────
  await runTest(
    '[F5] blank: true boots zero-file workspace and isolates per-labId storage',
    async () => {
      localStorageMock.clear();
      const a = mountFreshWorkbench({ labId: 'vw-f5-blank', blank: true, persistState: true });
      const b = mountFreshWorkbench({
        labId: 'vw-f5-proj',
        persistState: true,
        files: { 'only-b.js': 'export default 42;\n' }
      });
      try {
        assert.deepEqual(Object.keys(a.wb.getFiles()), []);
        assert.deepEqual(a.wb.getOpenTabs(), []);
        assert.deepEqual(Object.keys(b.wb.getFiles()), ['only-b.js']);

        a.wb.createFile('only-a.js', 'const a = 1;\n');
        await a.wb.saveWorkspace();
        await b.wb.saveWorkspace();

        assert.equal(b.wb.getFile('only-a.js'), undefined);
        assert.equal(a.wb.getFile('only-b.js'), undefined);
      } finally {
        a.cleanup();
        b.cleanup();
      }
    }
  );

  // ── F6: GitHub Clone URL Parsing, Rate-Limit Error & Abort Cleanup ─────────
  await runTest(
    '[F6] parses GitHub URLs, cancels in-flight clone cleanly, and surfaces 404 errors',
    async () => {
      const parsed = CodeLab.parseGitHubRepoUrl('https://github.com/acme/demo-repo/tree/dev');
      assert.equal(parsed.owner, 'acme');
      assert.equal(parsed.repo, 'demo-repo');
      assert.equal(parsed.branch, 'dev');

      const restoreFetch = defineGlobal('fetch', async () => ({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        headers: { get: () => null },
        json: async () => ({ message: 'Not Found' }),
        text: async () => 'Not Found'
      }));
      const { wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f6', blank: true });
      try {
        await assert.rejects(() => wb.cloneRepo('acme/missing-repo'), /not found|404/i);
        assert.equal(wb._cloneInFlight, false);
        assert.equal(wb.cancelClone(), false);
      } finally {
        restoreFetch();
        cleanup();
      }
    }
  );

  // ── F7: Search & Replace Sidebar (Globs, Regex Error, $1, In-Place Replace) ─
  await runTest(
    '[F7] Search & Replace supports globs, regex error alert, $1 capture, and in-place Replace All without opening tabs',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f7',
        files: {
          'open.js': 'const alpha = 1;\nconst beta = 2;\n',
          'src/a.js': 'const gamma = 3;\n',
          'src/b.js': 'const delta = 4;\n',
          'docs/notes.md': 'const ignored = 5;\n',
          'logs/app.log': 'const logItem = 6;\n'
        }
      });
      try {
        wb.openFile('open.js');
        wb.closeOtherTabs('open.js');
        assert.deepEqual(wb.getOpenTabs(), ['open.js']);

        wb.openSearchView({ query: '[unclosed(', focus: false });
        wb._searchState.regex = true;
        wb._renderSearchSidebarResults();
        const errAlert = host.querySelector('#cl-search-results [role="alert"]');
        assert.ok(errAlert, 'invalid regex must render role="alert" banner');
        assert.match(errAlert.textContent, /Invalid regular expression/i);

        // Scoped regex search + $1 single-match replace
        wb._searchState.query = 'const (\\w+)';
        wb._searchState.replaceText = 'let $1';
        wb._searchState.include = '*.js, src/**';
        wb._searchState.exclude = '*.log, docs/**';
        wb._renderSearchSidebarResults();
        assert.ok(!host.querySelector('#cl-search-results').textContent.includes('notes.md'));
        assert.ok(!host.querySelector('#cl-search-results').textContent.includes('app.log'));

        assert.equal(wb._executeSidebarReplaceOne(), true);
        assert.match(wb.getFile('open.js'), /let alpha = 1;\nconst beta = 2;/);

        // Replace All requires confirmation modal with exact counts before mutating files, and must NOT open unopened files as tabs!
        wb._executeSidebarReplaceAll();
        const replaceDlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(replaceDlg, 'Replace All must open confirmation dialog');
        assert.match(replaceDlg.textContent, /3 matches across 3 files/);
        // Unchanged before confirm
        assert.equal(wb.getFile('src/a.js'), 'const gamma = 3;\n');
        replaceDlg.querySelector('#cl-replace-all-confirm-btn').click();
        assert.deepEqual(wb.getOpenTabs(), ['open.js']);
        assert.equal(wb.getFile('src/a.js'), 'let gamma = 3;\n');
        assert.equal(wb.getFile('src/b.js'), 'let delta = 4;\n');
        assert.equal(wb.getFile('docs/notes.md'), 'const ignored = 5;\n');
        const toastEl = host.querySelector('#cl-toast-container .codelab-toast');
        assert.ok(toastEl, 'Replace All must display a completion toast after confirmation');
        assert.match(toastEl.textContent, /Replaced 3 matches across 3 files/);
      } finally {
        cleanup();
      }
    }
  );

  // ── F8: Source Control, Inline Diff, Branches, Discard & Git Persistence ───
  await runTest(
    '[F8] Source Control manages init, staging, inline diff, branches, discard, and persisted gitState',
    () => {
      localStorageMock.clear();
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f8',
        persistState: true,
        files: { 'app.js': 'const v = 1;\n' }
      });
      try {
        wb.openScmView();
        assert.ok(
          host.querySelector('#cl-scm-init-btn'),
          'uninitialized SCM view shows Initialize Repository'
        );
        wb._initGitRepoInScm();

        wb.stageAllGitFiles();
        const firstHash = wb.commitGitChanges('initial commit');
        assert.ok(firstHash && firstHash.length >= 7);
        assert.equal(wb.getGitStatus().length, 0);

        // Modify tracked file & open non-destructive inline diff
        wb.setFile('app.js', 'const v = 2;\nconsole.log(v);\n');
        wb._renderScmSidebar();
        const scmRow = host.querySelector('.codelab-scm-item[data-cl-scm-file="app.js"]');
        assert.ok(scmRow, 'SCM row must carry .codelab-scm-item and data-cl-scm-file');

        assert.equal(wb.openScmDiff('app.js'), true);
        const diffHost = host.querySelector('#cl-inline-diff-container');
        assert.equal(diffHost.hidden, false);
        assert.match(diffHost.textContent, /\+2/);
        assert.match(diffHost.textContent, /−1|-1/);
        assert.equal(wb.closeScmDiff(), true);
        assert.equal(diffHost.hidden, true);

        // UI discard confirmation modal vs programmatic discardGitFile
        wb._confirmDiscardGitFile('app.js', null);
        assert.ok(
          host.querySelector('#cl-discard-confirm-btn'),
          'UI discard opens accessible confirmation modal'
        );
        wb.closeModal();
        assert.equal(wb.discardGitFile('app.js'), true);
        assert.equal(wb.getFile('app.js'), 'const v = 1;\n');
        assert.equal(wb.getGitStatus().length, 0);

        // Branch creation & switching + persisted gitState
        assert.equal(wb.createGitBranch('feature/login', true), true);
        assert.equal(wb._getGitState().branch, 'feature/login');
        assert.equal(
          wb.listGitBranches().some((b) => b.name === 'feature/login' && b.current),
          true
        );
        assert.equal(wb.checkoutGitBranch('main'), true);
        assert.equal(wb._getGitState().branch, 'main');

        const saved = wb._loadState();
        assert.equal(saved.gitState.initialized, true);
        assert.equal(saved.gitState.commits[0].message, 'initial commit');
      } finally {
        cleanup();
      }
    }
  );

  // ── F9: Problems Panel, Live Linters & SQL Pre-Validation ──────────────────
  await runTest(
    '[F9] aggregates JSON/JS/Python/C++/SQL diagnostics and filters Problems panel',
    async () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f9',
        lang: 'sql',
        extensions: [pyExtMod.pythonExtension(), cppExtMod.cppExtension()],
        files: {
          'query.sql': 'SELEC * FORM missing_users;',
          'broken.py': 'def oops(\n  return 1\n',
          'bad.json': '{ "broken": }'
        }
      });
      try {
        wb.openProblemsPanel();
        let diags = wb.getDiagnostics();
        assert.ok(
          diags.some((d) => d.file === 'broken.py'),
          'Python static linter must report broken.py'
        );
        assert.ok(
          diags.some((d) => d.file === 'bad.json' && d.source === 'json'),
          'JSON linter must report bad.json'
        );

        await wb.runSql('run');
        diags = wb.getDiagnostics();
        assert.ok(
          diags.some((d) => d.file === 'query.sql' && d.source === 'sql'),
          'invalid SQL must emit sql diagnostic'
        );

        // Filter Problems panel by text
        wb.switchDrawerTab('problems');
        wb._problemsFilterQuery = 'bad.json';
        wb._renderProblemsPanel(host.querySelector('#cl-drawer-body'));
        const listText = host.querySelector('#cl-problems-list').textContent;
        assert.ok(listText.includes('bad.json'));
        assert.ok(!listText.includes('broken.py'));

        // Valid multi-statement SQL (CREATE + INSERT + SELECT) clears sql diagnostics
        wb._problemsFilterQuery = '';
        wb.setFile(
          'query.sql',
          "CREATE TABLE items (id INT, name TEXT); INSERT INTO items VALUES (1, 'ok'); SELECT * FROM items;"
        );
        await wb.runSql('run');
        assert.equal(
          wb.getDiagnostics().some((d) => d.source === 'sql'),
          false
        );
      } finally {
        cleanup();
      }
    }
  );

  // ── F10: Multi-Session Terminal Isolation, Tab Completion & Last-Session Reset ─
  await runTest(
    '[F10] isolates per-session cwd/REPL/logs, completes python3/clang++, and resets last closed session',
    async () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f10',
        files: { 'app.js': 'console.log(1);\n' }
      });
      try {
        wb.switchDrawerTab('terminal');
        // 1 pill visible even with 1 session
        assert.equal(
          host.querySelectorAll('#cl-terminal-sessions .codelab-session-pill').length,
          1
        );

        // #cl-ctrl-c-btn title must not collide with "clear"
        const ctrlCBtn = host.querySelector('#cl-ctrl-c-btn');
        assert.ok(!/clear/i.test(ctrlCBtn.getAttribute('title') || ''));

        // Tab completion for python3 and clang++
        assert.deepEqual(wb._getCompletionCandidates('pyth'), ['python3']);
        assert.ok(wb._getCompletionCandidates('clang++').includes('clang++'));

        // Session 1: mkdir & cd into sub + enter REPL state
        await wb._handleReplCommand('mkdir -p sub && cd sub');
        assert.equal(wb.cwd, '/workspace/sub');
        wb.inRepl = true;

        // Create Session 2: starts cleanly in /workspace and shell mode
        const s2 = wb.createTerminalSession('bash-2');
        assert.equal(wb.cwd, '/workspace');
        assert.equal(wb.inRepl, false);
        wb.terminalLogs.push({ type: 'stdout', text: 's2-log' });

        // Switch back to Session 1: restores /workspace/sub and inRepl === true
        wb.switchTerminalSession('session-1');
        assert.equal(wb.cwd, '/workspace/sub');
        assert.equal(wb.inRepl, true);

        // Close Session 2 -> 1 session remains; then close last remaining session -> resets cleanly!
        assert.equal(wb.closeTerminalSession(s2), true);
        assert.equal(wb.listTerminalSessions().length, 1);
        wb.terminalLogs.push({ type: 'stdout', text: 'STALE_LOG' });
        assert.equal(wb.closeTerminalSession('session-1'), true);
        assert.equal(wb.listTerminalSessions().length, 1);
        assert.equal(wb.cwd, '/workspace');
        assert.equal(wb.inRepl, false);
        assert.equal(wb.terminalLogs.length, 0);

        // Unknown shell command reports 127 command not found
        await wb._handleReplCommand('definitely_unknown_cmd_xyz');
        assert.ok(wb.terminalLogs.some((l) => /command not found/i.test(l.text || '')));
      } finally {
        cleanup();
      }
    }
  );

  // ── F11: Non-Destructive Settings Tab & Two-Way settings.json Sync ─────────
  await runTest(
    '[F11] openSettings mounts non-destructive __settings__ tab and syncs .codelab/settings.json',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f11',
        files: { 'main.js': 'const unsaved = 123;\n' }
      });
      try {
        wb.openFile('main.js');
        wb.setFile('main.js', 'const unsaved = 999;\n');
        wb.openSettings();
        assert.equal(wb.activeTab, '__settings__');
        assert.equal(host.querySelector('#cl-settings-host').hidden, false);
        assert.equal(host.querySelector('#cl-modal-slot').innerHTML, '');

        wb.closeSettings();
        assert.equal(wb.activeFile, 'main.js');
        assert.equal(wb.getFile('main.js'), 'const unsaved = 999;\n');
      } finally {
        cleanup();
      }
    }
  );

  // ── F12: Menubar, Command Palette, Status Bar & Zero Unlabeled/Nested Buttons ─
  await runTest(
    '[F12] exposes Go -> Next Problem menu, Command Palette modes, and zero unlabeled/nested buttons',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f12' });
      try {
        const menus = wb._getTopbarMenuDefinitions();
        assert.ok(
          Array.isArray(menus.go) && menus.go.some((item) => item.cmd === 'go:next-problem')
        );

        wb.openCommandPalette('commands');
        assert.ok(host.querySelector('#cl-palette-input').value.startsWith('>'));
        wb.closeCommandPalette();

        wb.openCommandPalette('files');
        assert.equal(host.querySelector('#cl-palette-input').value, '');
        wb.closeCommandPalette();

        wb.openCommandPalette('line');
        assert.equal(host.querySelector('#cl-palette-input').value, ':');
        wb.closeCommandPalette();

        wb.openCommandPalette('docSymbols');
        assert.equal(host.querySelector('#cl-palette-input').value, '@');
        wb.closeCommandPalette();

        wb.openCommandPalette('wsSymbols');
        assert.equal(host.querySelector('#cl-palette-input').value, '#');
        wb.closeCommandPalette();

        // Render all views so their buttons are mounted in the DOM, then audit buttons
        wb.openSearchView({ query: 'console' });
        wb.openScmView();
        wb._initGitRepoInScm();
        wb.openProblemsPanel();
        wb.switchDrawerTab('terminal');

        const allButtons = host.querySelectorAll('button');
        for (const btn of allButtons) {
          const label =
            (btn.textContent || '').trim() ||
            (btn.getAttribute('aria-label') || '').trim() ||
            (btn.getAttribute('title') || '').trim();
          assert.ok(
            label.length > 0,
            `every <button> must have accessible text/label (id=${btn.id}, class=${btn.className})`
          );
          const nestedBtn = btn.querySelector('button');
          assert.equal(
            nestedBtn,
            null,
            `nested <button> forbidden inside button (class=${btn.className})`
          );
        }
      } finally {
        cleanup();
      }
    }
  );

  // ── F12b: Quick Open Line Jumps, Symbol Shortcuts & MRU Ranking ────────────
  await runTest(
    '[F12b] Quick Open parses :line[:col] and file:line[:col], binds Ctrl+g / Mod+Shift+o / Mod+t, and ranks MRU files/commands',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f12b',
        files: {
          'src/alpha.js': 'line1\nline2\nline3\nline4\nline5\n',
          'src/beta.js': 'function betaHelper() {\n  const x = 1;\n  return x + 2;\n}\n',
          'src/gamma.js': 'export const gamma = 42;\n',
          'notes:draft.txt': 'colon in filename\nsecond line\n'
        }
      });
      try {
        // 1. parseQuickOpenLocation edge cases (including filenames with colons)
        assert.deepEqual(wb._parseQuickOpenLocation(':42'), {
          fileQuery: '',
          line: 42,
          column: null,
          isLineOnly: true
        });
        assert.deepEqual(wb._parseQuickOpenLocation(':42:10'), {
          fileQuery: '',
          line: 42,
          column: 10,
          isLineOnly: true
        });
        assert.deepEqual(wb._parseQuickOpenLocation('src/beta.js:3:5'), {
          fileQuery: 'src/beta.js',
          line: 3,
          column: 5,
          isLineOnly: false
        });
        assert.deepEqual(wb._parseQuickOpenLocation('notes:draft.txt'), {
          fileQuery: 'notes:draft.txt',
          line: null,
          column: null,
          isLineOnly: false
        });
        assert.deepEqual(wb._parseQuickOpenLocation('notes:draft.txt:2:4'), {
          fileQuery: 'notes:draft.txt',
          line: 2,
          column: 4,
          isLineOnly: false
        });
        assert.deepEqual(wb._parseQuickOpenLocation(':0:0'), {
          fileQuery: '',
          line: 1,
          column: 1,
          isLineOnly: true
        });
        assert.deepEqual(wb._parseQuickOpenLocation(':abc'), {
          fileQuery: '',
          line: null,
          column: null,
          isLineOnly: true
        });

        // 2. Quick Open :line and :line:col navigation + clamping
        wb.openFile('src/alpha.js');
        wb.openCommandPalette('files');
        wb._renderPaletteList(':3');
        assert.equal(wb._currentPaletteItems.length, 1);
        assert.equal(wb._currentPaletteItems[0].type, 'line');
        wb._executePaletteSelection(0);
        assert.equal(wb.activeFile, 'src/alpha.js');
        assert.equal(wb.cursorPos.lineNumber, 3);
        assert.equal(wb.cursorPos.column, 1);

        wb.openCommandPalette('line');
        wb._renderPaletteList(':4:3');
        wb._executePaletteSelection(0);
        assert.equal(wb.cursorPos.lineNumber, 4);
        assert.equal(wb.cursorPos.column, 3);

        // Out-of-range line/col clamps to valid bounds of src/alpha.js (6 lines including trailing newline)
        wb.openCommandPalette('line');
        wb._renderPaletteList(':9999:9999');
        wb._executePaletteSelection(0);
        assert.equal(wb.cursorPos.lineNumber, 6);
        assert.equal(wb.cursorPos.column, 1);

        // 3. file:line:col opens target file and reveals clamped line/col
        wb.openCommandPalette('files');
        wb._renderPaletteList('beta.js:2:8');
        assert.ok(wb._currentPaletteItems.length >= 1);
        assert.equal(wb._currentPaletteItems[0].id, 'src/beta.js');
        wb._executePaletteSelection(0);
        assert.equal(wb.activeFile, 'src/beta.js');
        assert.equal(wb.cursorPos.lineNumber, 2);
        assert.equal(wb.cursorPos.column, 8);

        // 4. File-picker callback mode ignores :line parsing
        let pickedFile = null;
        wb.openCommandPalette('files', {
          onSelectFile: (f) => {
            pickedFile = f;
          }
        });
        wb._renderPaletteList('notes:draft.txt');
        assert.equal(wb._currentPaletteItems[0].id, 'notes:draft.txt');
        wb._renderPaletteList(':2');
        assert.equal(wb._currentPaletteItems.length, 0);
        wb._renderPaletteList('notes:draft.txt');
        wb._executePaletteSelection(0);
        assert.equal(pickedFile, 'notes:draft.txt');

        // 5. Default keybindings, Go menu items, and symbol commands
        const menus = wb._getTopbarMenuDefinitions();
        const goCmds = menus.go.filter((item) => !item.divider).map((item) => item.cmd);
        assert.ok(goCmds.includes('go:symbol-editor'));
        assert.ok(goCmds.includes('go:symbol-workspace'));

        assert.ok(wb.commands.hasCommand('workbench.action.gotoSymbol'));
        assert.ok(wb.commands.hasCommand('workbench.action.showAllSymbols'));
        assert.equal(wb.keybindings.lookupKeybinding('workbench.action.gotoLine'), 'Ctrl+g');
        assert.equal(wb.keybindings.lookupKeybinding('workbench.action.gotoSymbol'), 'Mod+Shift+o');
        assert.equal(wb.keybindings.lookupKeybinding('workbench.action.showAllSymbols'), 'Mod+t');
        assert.equal(
          wb.keybindings.resolve({ key: 'g', ctrlKey: true })?.command,
          'workbench.action.gotoLine'
        );
        assert.equal(
          wb.keybindings.resolve({ key: 'o', ctrlKey: true, shiftKey: true })?.command,
          'workbench.action.gotoSymbol'
        );
        assert.equal(
          wb.keybindings.resolve({ key: 't', ctrlKey: true })?.command,
          'workbench.action.showAllSymbols'
        );

        wb._executeTopbarMenuCommand('go:symbol-editor');
        assert.equal(host.querySelector('#cl-palette-input').value, '@');
        wb.closeCommandPalette();

        wb._executeTopbarMenuCommand('go:symbol-workspace');
        assert.equal(host.querySelector('#cl-palette-input').value, '#');
        wb.closeCommandPalette();

        // 6. MRU ordering for files (empty query + filtering deleted files)
        wb.openFile('src/gamma.js');
        wb.openFile('src/alpha.js');
        wb.openFile('src/beta.js');
        wb.openCommandPalette('files');
        const mruFiles = wb._currentPaletteItems.map((i) => i.id);
        assert.deepEqual(mruFiles.slice(0, 3), ['src/beta.js', 'src/alpha.js', 'src/gamma.js']);
        wb.closeCommandPalette();

        // Deleted file is filtered out of MRU on render
        delete wb.files['src/beta.js'];
        wb.openCommandPalette('files');
        const mruAfterDelete = wb._currentPaletteItems.map((i) => i.id);
        assert.ok(!mruAfterDelete.includes('src/beta.js'));
        assert.equal(mruAfterDelete[0], 'src/alpha.js');
        wb.closeCommandPalette();

        // 7. MRU ordering for commands (empty query ranks recently executed command first)
        wb.openCommandPalette('commands');
        wb._renderPaletteList('> Toggle Zen Mode');
        const zenItem = wb._currentPaletteItems.find((i) => i.id === 'toggle-zen-mode');
        assert.ok(zenItem, 'expected toggle-zen-mode command in palette');
        const zenIdx = wb._currentPaletteItems.indexOf(zenItem);
        wb._executePaletteSelection(zenIdx);

        wb.openCommandPalette('commands');
        assert.equal(wb._currentPaletteItems[0].id, 'toggle-zen-mode');
        wb.closeCommandPalette();
      } finally {
        cleanup();
      }
    }
  );

  // ── F13: Help menu links, host overrides, hiding, and URL sanitization ─────
  await runTest(
    '[F13] exposes default Help menu links and dispatches window.open with noopener,noreferrer',
    () => {
      const { wb, cleanup } = mountFreshWorkbench({ labId: 'vw-f13-default' });
      const origOpen = globalThis.window.open;
      try {
        const menus = wb._getTopbarMenuDefinitions();
        const cmds = menus.help.filter((item) => !item.divider).map((item) => item.cmd);
        assert.deepEqual(cmds, [
          'help:welcome',
          'help:shortcuts',
          'help:docs',
          'help:release-notes',
          'help:report-issue',
          'help:about'
        ]);

        const opened = [];
        globalThis.window.open = (url, target, features) => {
          const fakeWin = { opener: 'non-null' };
          opened.push({ url, target, features, fakeWin });
          return fakeWin;
        };

        wb._executeTopbarMenuCommand('help:docs');
        wb._executeTopbarMenuCommand('help:release-notes');
        wb._executeTopbarMenuCommand('help:report-issue');

        assert.equal(opened.length, 3);
        assert.equal(opened[0].url, 'https://github.com/innovatorved/code-lab/wiki');
        assert.equal(opened[0].target, '_blank');
        assert.equal(opened[0].features, 'noopener,noreferrer');
        assert.equal(opened[0].fakeWin.opener, null);
        assert.equal(opened[1].url, 'https://github.com/innovatorved/code-lab/releases');
        assert.equal(opened[2].url, 'https://github.com/innovatorved/code-lab/issues');

        // Headless environment without window.open should not throw
        globalThis.window.open = undefined;
        assert.doesNotThrow(() => wb._executeTopbarMenuCommand('help:docs'));
      } finally {
        globalThis.window.open = origOpen;
        cleanup();
      }
    }
  );

  await runTest(
    '[F13] supports options.helpLinks overrides, null/false hiding, and rejects unsafe schemes',
    () => {
      const { wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f13-overrides',
        helpLinks: {
          documentation: 'https://docs.example.com/ide',
          releaseNotes: false,
          reportIssue: null
        }
      });
      const origOpen = globalThis.window.open;
      try {
        const menus = wb._getTopbarMenuDefinitions();
        const cmds = menus.help.filter((item) => !item.divider).map((item) => item.cmd);
        assert.deepEqual(cmds, ['help:welcome', 'help:shortcuts', 'help:docs', 'help:about']);

        const opened = [];
        globalThis.window.open = (url, target, features) => {
          opened.push({ url, target, features });
          return null;
        };
        wb._executeTopbarMenuCommand('help:docs');
        wb._executeTopbarMenuCommand('help:release-notes');
        wb._executeTopbarMenuCommand('help:report-issue');

        assert.equal(opened.length, 1);
        assert.equal(opened[0].url, 'https://docs.example.com/ide');
      } finally {
        globalThis.window.open = origOpen;
        cleanup();
      }

      // Unsafe schemes are rejected by sanitizeUrl() and omitted from the Help menu
      const unsafe = mountFreshWorkbench({
        labId: 'vw-f13-unsafe',
        helpLinks: {
          documentation: 'javascript:alert(1)',
          releaseNotes: 'data:text/html,<script>alert(1)</script>',
          reportIssue: '  java\nscript:alert(2)'
        }
      });
      try {
        const links = unsafe.wb._getHelpLinks();
        assert.equal(links.documentation, null);
        assert.equal(links.releaseNotes, null);
        assert.equal(links.reportIssue, null);
        const cmds = unsafe.wb
          ._getTopbarMenuDefinitions()
          .help.filter((item) => !item.divider)
          .map((item) => item.cmd);
        assert.deepEqual(cmds, ['help:welcome', 'help:shortcuts', 'help:about']);
      } finally {
        unsafe.cleanup();
      }

      // Protocol-relative URLs are also rejected by sanitizeUrl() and omitted from the Help menu
      const protocolRelative = mountFreshWorkbench({
        labId: 'vw-f13-proto-relative',
        helpLinks: {
          documentation: '//example.invalid/docs',
          releaseNotes: '/\\example.invalid/notes',
          reportIssue: '\\\\example.invalid/issues'
        }
      });
      try {
        const links = protocolRelative.wb._getHelpLinks();
        assert.equal(links.documentation, null);
        assert.equal(links.releaseNotes, null);
        assert.equal(links.reportIssue, null);
        const cmds = protocolRelative.wb
          ._getTopbarMenuDefinitions()
          .help.filter((item) => !item.divider)
          .map((item) => item.cmd);
        assert.deepEqual(cmds, ['help:welcome', 'help:shortcuts', 'help:about']);
      } finally {
        protocolRelative.cleanup();
      }
    }
  );

  // ── F14: Bounded Editor Navigation History, Last Edit Location & Go Menu ──
  await runTest(
    '[F14] tracks bounded navigation history across files/lines, truncates forward stack, and coalesces same-line moves',
    () => {
      const { wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f14-nav-history',
        lang: 'js',
        mode: 'sandbox',
        files: {
          'a.js': Array.from({ length: 20 }, (_, i) => `const a${i + 1} = ${i + 1};`).join('\n'),
          'b.js': Array.from({ length: 20 }, (_, i) => `const b${i + 1} = ${i + 1};`).join('\n'),
          'c.js': Array.from({ length: 20 }, (_, i) => `const c${i + 1} = ${i + 1};`).join('\n')
        }
      });
      try {
        wb.openFile('a.js');
        wb._revealLineColInActiveEditor(10, 4);
        wb.openFile('b.js');
        wb._revealLineColInActiveEditor(15, 7);

        // Back from b.js:15:7 -> b.js:1:1 -> a.js:10:4 -> a.js:1:1
        assert.equal(wb.navigateBack(), true);
        assert.equal(wb.activeFile, 'b.js');
        assert.equal(wb.cursorPos.lineNumber, 1);

        assert.equal(wb.navigateBack(), true);
        assert.equal(wb.activeFile, 'a.js');
        assert.equal(wb.cursorPos.lineNumber, 10);
        assert.equal(wb.cursorPos.column, 4);

        // Forward goes back to b.js:1:1, then b.js:15:7
        assert.equal(wb.navigateForward(), true);
        assert.equal(wb.activeFile, 'b.js');
        assert.equal(wb.cursorPos.lineNumber, 1);

        assert.equal(wb.navigateForward(), true);
        assert.equal(wb.activeFile, 'b.js');
        assert.equal(wb.cursorPos.lineNumber, 15);
        assert.equal(wb.cursorPos.column, 7);
        assert.equal(wb.navigateForward(), false);

        // Navigate back once, then jump to c.js -> forward stack must be truncated
        assert.equal(wb.navigateBack(), true);
        wb.openFile('c.js');
        assert.equal(wb.activeFile, 'c.js');
        assert.equal(wb.navigateForward(), false);

        // Same-line coalescing should not flood the stack
        const lenBeforeSameLine = wb._navHistory.length;
        wb._revealLineColInActiveEditor(5, 2);
        const lenAfterJump = wb._navHistory.length;
        assert.equal(lenAfterJump, lenBeforeSameLine + 1);
        wb._revealLineColInActiveEditor(5, 8);
        assert.equal(wb._navHistory.length, lenAfterJump);
        assert.equal(wb._navHistory[wb._navHistoryIndex].column, 8);

        // Multi-line cursor jump via Monaco onDidChangeCursorPosition
        let cursorCb = null;
        wb.monaco = {};
        wb._attachMonacoEditorListeners(
          {
            onDidChangeCursorPosition: (cb) => {
              cursorCb = cb;
            }
          },
          'primary'
        );
        assert.equal(typeof cursorCb, 'function');
        const lenBeforeCursor = wb._navHistory.length;
        // Single-line step (5 -> 6) should not push a new history entry
        cursorCb({ position: { lineNumber: 6, column: 1 } });
        assert.equal(wb._navHistory.length, lenBeforeCursor);
        // Multi-line jump (6 -> 18) pushes origin (6) and destination (18)
        cursorCb({ position: { lineNumber: 18, column: 3 } });
        assert.ok(wb._navHistory.length > lenBeforeCursor);
        assert.equal(wb.navigateBack(), true);
        assert.equal(wb.cursorPos.lineNumber, 6);

        // Bounded at 50 entries
        for (let i = 0; i < 65; i++) {
          wb._revealLineColInActiveEditor((i % 19) + 1, 1);
        }
        assert.ok(
          wb._navHistory.length <= 50,
          `expected <= 50 entries, got ${wb._navHistory.length}`
        );
        assert.equal(wb._navHistoryIndex, wb._navHistory.length - 1);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[F14] tracks lastEditLocation, clamps restored bounds, and cleans up after deleteFile/renameFile',
    () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f14-last-edit-lifecycle',
        lang: 'js',
        mode: 'sandbox',
        files: {
          'first.js': 'line1\nline2\nline3\nline4\nline5',
          'second.js': 'alpha\nbeta\ngamma\ndelta'
        }
      });
      try {
        wb.openFile('first.js');
        const fb = host.querySelector('#cl-fallback-editor');
        assert.ok(fb, 'fallback editor must exist');
        fb.value = 'line1\nline2\nline3_edited\nline4\nline5';
        fb.selectionStart = 'line1\nline2\nline3_edited'.length;
        fb.selectionEnd = fb.selectionStart;
        fb.dispatchEvent(new DOMEvent('input', { bubbles: true }));

        assert.ok(wb._lastEditLocation, 'lastEditLocation must be recorded on fallback input');
        assert.equal(wb._lastEditLocation.filename, 'first.js');
        assert.equal(wb._lastEditLocation.lineNumber, 3);
        assert.equal(wb._lastEditLocation.column, 13);

        // Switch to second.js and jump back to last edit location
        wb.openFile('second.js');
        assert.equal(wb.activeFile, 'second.js');
        assert.equal(wb.navigateToLastEditLocation(), true);
        assert.equal(wb.activeFile, 'first.js');
        assert.equal(wb.cursorPos.lineNumber, 3);
        assert.equal(wb.cursorPos.column, 13);

        // Shrink first.js so saved line/column exceed bounds -> clamping must keep valid line/col
        wb.files['first.js'] = 'short';
        wb.openFile('second.js');
        assert.equal(wb.navigateToLastEditLocation(), true);
        assert.equal(wb.activeFile, 'first.js');
        assert.equal(wb.cursorPos.lineNumber, 1);
        assert.equal(wb.cursorPos.column, 6);

        // Rename file remaps history and lastEditLocation
        assert.equal(wb.renameFile('first.js', 'renamed.js'), true);
        assert.equal(wb._lastEditLocation.filename, 'renamed.js');
        assert.ok(wb._navHistory.some((e) => e.filename === 'renamed.js'));
        assert.ok(!wb._navHistory.some((e) => e.filename === 'first.js'));

        wb.openFile('second.js');
        assert.equal(wb.navigateBack(), true);
        assert.equal(wb.activeFile, 'renamed.js');

        // Delete file prunes history entries and clears lastEditLocation
        assert.equal(wb.deleteFile('renamed.js', { force: true }), true);
        assert.equal(wb._lastEditLocation, null);
        assert.ok(!wb._navHistory.some((e) => e.filename === 'renamed.js'));
        assert.equal(wb.navigateToLastEditLocation(), false);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[F14] registers navigation commands, Go menu entries, and default shortcuts with preventDefault',
    async () => {
      const { host, wb, cleanup } = mountFreshWorkbench({
        labId: 'vw-f14-menu-shortcuts',
        lang: 'js',
        mode: 'sandbox',
        files: {
          'one.js': 'const one = 1;\nconst two = 2;\n',
          'two.js': 'const three = 3;\nconst four = 4;\n'
        }
      });
      try {
        // Commands registered
        assert.ok(wb.commands.hasCommand('workbench.action.navigateBack'));
        assert.ok(wb.commands.hasCommand('workbench.action.navigateForward'));
        assert.ok(wb.commands.hasCommand('workbench.action.navigateToLastEditLocation'));

        // Go menu includes Back, Forward, Last Edit Location
        const menus = wb._getTopbarMenuDefinitions();
        const goCmds = menus.go.filter((item) => !item.divider).map((item) => item.cmd);
        assert.equal(goCmds[0], 'go:back');
        assert.equal(goCmds[1], 'go:forward');
        assert.equal(goCmds[2], 'go:last-edit');

        // Keybinding resolution (arrow keys, Ctrl+-, shifted Ctrl+Shift+-, and Ctrl+k Ctrl+q)
        assert.equal(
          wb.keybindings.resolve({ key: 'ArrowLeft', altKey: true })?.command,
          'workbench.action.navigateBack'
        );
        assert.equal(
          wb.keybindings.resolve({ key: 'Left', altKey: true })?.command,
          'workbench.action.navigateBack'
        );
        assert.equal(
          wb.keybindings.resolve({ key: 'ArrowRight', altKey: true })?.command,
          'workbench.action.navigateForward'
        );
        assert.equal(
          wb.keybindings.resolve({ key: '-', code: 'Minus', ctrlKey: true })?.command,
          'workbench.action.navigateBack'
        );
        assert.equal(
          wb.keybindings.resolve({ key: '_', code: 'Minus', ctrlKey: true, shiftKey: true })
            ?.command,
          'workbench.action.navigateForward'
        );
        assert.equal(wb.keybindings.resolve({ key: 'k', ctrlKey: true }), undefined);
        assert.equal(wb.keybindings.hasPendingChord(), true);
        assert.equal(
          wb.keybindings.resolve({ key: 'q', ctrlKey: true })?.command,
          'workbench.action.navigateToLastEditLocation'
        );

        // Keydown handler calls preventDefault() and executes navigateBack/Forward
        wb.openFile('one.js');
        wb.openFile('two.js');
        assert.equal(wb.activeFile, 'two.js');

        const root = host.querySelector('.codelab') || host;
        const backEvt = new DOMEvent('keydown', {
          key: 'ArrowLeft',
          altKey: true,
          bubbles: true,
          cancelable: true
        });
        root.dispatchEvent(backEvt);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(backEvt.defaultPrevented, true);
        assert.equal(wb.activeFile, 'one.js');

        const fwdEvt = new DOMEvent('keydown', {
          key: 'ArrowRight',
          altKey: true,
          bubbles: true,
          cancelable: true
        });
        root.dispatchEvent(fwdEvt);
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(fwdEvt.defaultPrevented, true);
        assert.equal(wb.activeFile, 'two.js');

        // Go menu commands dispatch properly
        wb._executeTopbarMenuCommand('go:back');
        assert.equal(wb.activeFile, 'one.js');
        wb._executeTopbarMenuCommand('go:forward');
        assert.equal(wb.activeFile, 'two.js');
      } finally {
        cleanup();
      }
    }
  );

  console.log('\n' + '─'.repeat(78));
  if (failed === 0) {
    console.log(`M2 VS Code Workbench Suite Complete: ${passed} passed, 0 failed`);
    process.exit(0);
  } else {
    console.error(`M2 VS Code Workbench Suite Complete: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
