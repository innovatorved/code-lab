import { test, expect } from '@playwright/test';

/**
 * Browser E2E spec verifying:
 * - Foreground `serve` holds the terminal until Ctrl+C and unregisters the port on SIGINT
 * - Multi-terminal session isolation (running state, Ctrl+C, and shell env vars)
 * - Customizable initial `settings` passed to `CodeLab.mount()` remain editable by the user
 */

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/');
});

test('foreground serve holds terminal until Ctrl+C and isolates second terminal session', async ({
  page
}) => {
  const result = await page.evaluate(async () => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      persistState: false,
      files: {
        'index.html': '<!doctype html><h1>Hello CodeLab</h1>'
      }
    });
    const ide = t.ide;
    const raw = ide._instance || ide;
    const sess1Id = raw._activeTerminalSessionId || 'session-1';

    // Start foreground serve in session 1 without awaiting completion
    let finished = false;
    const servePromise = raw
      ._handleReplCommand('serve --port 4501', { sessionId: sess1Id })
      .then(() => {
        finished = true;
      });

    await new Promise((r) => setTimeout(r, 80));
    const heldWhileRunning = !finished;
    const sess1Busy = Boolean(raw.isRunning);
    const portUp = raw.portTable.listServers().some((s: any) => Number(s.port) === 4501);

    // Export an env var in session 2 and verify session 2 is NOT blocked by session 1's foreground server
    const sess2Id = raw.createTerminalSession('bash-2');
    const sess2Busy = Boolean(raw.isRunning);
    await raw._handleReplCommand('export SESSION_TAG=two', { sessionId: sess2Id });
    await raw._handleReplCommand('echo $SESSION_TAG', { sessionId: sess2Id });
    const sess2SawTwo = raw.terminalLogs.some((l: any) => String(l.text || '').includes('two'));

    // Ctrl+C in session 2 must NOT kill session 1's server
    raw._handleInterrupt({ sessionId: sess2Id });
    await new Promise((r) => setTimeout(r, 30));
    const stillUpAfterSess2CtrlC = raw.portTable
      .listServers()
      .some((s: any) => Number(s.port) === 4501);

    // Switch back to session 1 and send Ctrl+C -> must stop the server and free port 4501
    raw.switchTerminalSession(sess1Id);
    const sess1EnvIsolated = raw.shell.env.SESSION_TAG === undefined;
    raw._handleInterrupt({ sessionId: sess1Id });
    await servePromise;
    const portClosedAfterCtrlC = !raw.portTable
      .listServers()
      .some((s: any) => Number(s.port) === 4501);

    return {
      heldWhileRunning,
      sess1Busy,
      portUp,
      sess2Busy,
      sess2SawTwo,
      stillUpAfterSess2CtrlC,
      sess1EnvIsolated,
      portClosedAfterCtrlC
    };
  });

  expect(result.heldWhileRunning).toBe(true);
  expect(result.sess1Busy).toBe(true);
  expect(result.portUp).toBe(true);
  expect(result.sess2Busy).toBe(false);
  expect(result.sess2SawTwo).toBe(true);
  expect(result.stillUpAfterSess2CtrlC).toBe(true);
  expect(result.sess1EnvIsolated).toBe(true);
  expect(result.portClosedAfterCtrlC).toBe(true);
});

test('init settings passed to CodeLab.mount() apply immediately and remain user-editable', async ({
  page
}) => {
  const result = await page.evaluate(() => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      persistState: false,
      settings: {
        'editor.fontSize': 16,
        'workbench.colorTheme': 'light'
      },
      files: {
        'index.js': 'console.log(1);'
      }
    });
    const raw = t.ide._instance || t.ide;
    const initialSize = raw.configuration.get('editor.fontSize');
    const initialTheme = raw.configuration.get('workbench.colorTheme');

    // End-user can still change settings seeded via options.settings
    raw.configuration.setUserSetting('editor.fontSize', 19);
    const updatedSize = raw.configuration.get('editor.fontSize');

    return { initialSize, initialTheme, updatedSize };
  });

  expect(result.initialSize).toBe(16);
  expect(result.initialTheme).toBe('light');
  expect(result.updatedSize).toBe(19);
});

test('drag-and-drop OS file upload and Zen Mode work in browser', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      persistState: false,
      files: {
        'src/app.js': 'console.log("hello");'
      }
    });
    const raw = t.ide._instance || t.ide;

    // 1. Test importDroppedFiles: normal file + ignored .git path
    const goodFile = new File(['export const answer = 42;\n'], 'helper.js', {
      type: 'text/javascript'
    });
    const ignoredFile = new File(['secret'], 'config', { type: 'text/plain' });
    Object.defineProperty(ignoredFile, 'webkitRelativePath', { value: '.git/config' });

    const imported = await raw.importDroppedFiles([goodFile, ignoredFile], 'src');
    const content = raw.files['src/helper.js'];
    const vfs = raw.shell?.vfs || raw.vfs;
    const vfsContent =
      vfs && typeof vfs.readFileSync === 'function'
        ? vfs.readFileSync('/workspace/src/helper.js', 'utf8')
        : null;
    const ignoredImported = Object.prototype.hasOwnProperty.call(raw.files, 'src/.git/config');
    const activeFileAfterImport = raw.activeFile;

    // 2. Test toggleZenMode: enters Zen Mode and restores prior layout when toggled off
    const shell = raw.container.querySelector('.codelab');
    const sidebarBefore = raw.sidebarVisible;
    const panelBefore = raw.panelVisible;

    const zenOn = raw.toggleZenMode();
    const hasZenClassOn = Boolean(shell && shell.classList.contains('is-zen-mode'));
    const statusBarEl = shell ? shell.querySelector('.codelab-statusbar') : null;
    const statusBarHiddenDuringZen = statusBarEl
      ? getComputedStyle(statusBarEl).display === 'none'
      : true;
    const sidebarDuringZen = raw.sidebarVisible;
    const panelDuringZen = raw.panelVisible;

    const zenOff = raw.toggleZenMode();
    const hasZenClassOff = Boolean(shell && shell.classList.contains('is-zen-mode'));
    const sidebarAfterZen = raw.sidebarVisible;
    const panelAfterZen = raw.panelVisible;

    return {
      imported,
      content,
      vfsContent,
      ignoredImported,
      activeFileAfterImport,
      sidebarBefore,
      panelBefore,
      zenOn,
      hasZenClassOn,
      statusBarHiddenDuringZen,
      sidebarDuringZen,
      panelDuringZen,
      zenOff,
      hasZenClassOff,
      sidebarAfterZen,
      panelAfterZen
    };
  });

  expect(result.imported).toEqual(['src/helper.js']);
  expect(result.content).toBe('export const answer = 42;\n');
  expect(result.vfsContent).toBe('export const answer = 42;\n');
  expect(result.ignoredImported).toBe(false);
  expect(result.activeFileAfterImport).toBe('src/helper.js');

  expect(result.zenOn).toBe(true);
  expect(result.hasZenClassOn).toBe(true);
  expect(result.statusBarHiddenDuringZen).toBe(true);
  expect(result.sidebarDuringZen).toBe(false);
  expect(result.panelDuringZen).toBe(false);

  expect(result.zenOff).toBe(false);
  expect(result.hasZenClassOff).toBe(false);
  expect(result.sidebarAfterZen).toBe(result.sidebarBefore);
  expect(result.panelAfterZen).toBe(result.panelBefore);
});

test('terminal command history persists across reloads with Up Arrow and Ctrl+R recall and scrubs secrets', async ({
  page
}) => {
  const labId = `e2e-term-history-${Date.now()}`;

  // 1. Mount with persistState: true, run safe + secret commands, and persist state
  const beforeReload = await page.evaluate(async (id) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      labId: id,
      persistState: true,
      files: {
        'index.js': 'console.log("history test");'
      }
    });
    const raw = t.ide._instance || t.ide;
    const key = raw._storageKey();
    localStorage.removeItem(key);
    await raw._handleReplCommand('echo first-persisted-cmd');
    await raw._handleReplCommand('export API_KEY=supersecretvalue123');
    await raw._handleReplCommand(
      'curl -H "Authorization: Bearer tok_secret_987654321" https://example.com'
    );
    await raw._handleReplCommand('echo second-persisted-cmd');
    raw._saveState({ flushFiles: true });
    const stored = JSON.parse(localStorage.getItem(key) || '{}');
    return { storedHistory: stored.replHistory };
  }, labId);

  expect(beforeReload.storedHistory).toEqual([
    'echo first-persisted-cmd',
    'echo second-persisted-cmd'
  ]);

  // 2. Reload page and remount with same labId
  await page.reload();

  const afterReload = await page.evaluate(async (id) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      labId: id,
      persistState: true,
      files: {
        'index.js': 'console.log("history test");'
      }
    });
    const raw = t.ide._instance || t.ide;
    const key = raw._storageKey();

    // Wait briefly for xterm runtime if available, otherwise fall back to ptyEngine
    await new Promise((r) => setTimeout(r, 150));
    const activeXterm =
      typeof raw._getActiveXtermEngine === 'function' ? raw._getActiveXtermEngine() : null;
    const engine = activeXterm || raw.ptyEngine;

    // Up Arrow recall on active terminal engine
    let upArrowBuffer = '';
    let ctrlRMatched = '';
    if (engine && typeof engine.handleKey === 'function') {
      engine.handleKey({ key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
      upArrowBuffer = engine.buffer || '';

      // Clear and test Ctrl+R reverse search for the first persisted command
      engine.buffer = '';
      engine.cursor = 0;
      engine.handleKey({ key: 'r', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
      for (const ch of 'first-persisted') {
        engine.handleKey({ key: ch, preventDefault() {}, stopPropagation() {} });
      }
      ctrlRMatched =
        engine.searchMatchIdx >= 0 && Array.isArray(engine.history)
          ? engine.history[engine.searchMatchIdx] || ''
          : '';
      // Exit reverse search cleanly
      engine.handleKey({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    } else if (engine && typeof engine._handleXtermData === 'function') {
      // XtermTerminalEngine processes ANSI escape sequences via _handleXtermData
      engine._handleXtermData('\x1b[A'); // Up Arrow
      upArrowBuffer = engine.buffer || '';

      engine.buffer = '';
      engine.cursor = 0;
      engine._handleXtermData('\x12'); // Ctrl+R
      for (const ch of 'first-persisted') {
        engine._handleXtermData(ch);
      }
      ctrlRMatched =
        engine.searchMatchIdx >= 0 && Array.isArray(engine.history)
          ? engine.history[engine.searchMatchIdx] || ''
          : '';
      engine._handleXtermData('\x1b'); // Escape
    }

    // New terminal session inherits persisted workspace history
    raw.createTerminalSession('bash-2');
    const newTabHistory = [...raw.replHistory];

    localStorage.removeItem(key);
    return {
      hydratedHistory: Array.isArray(engine?.history) ? [...engine.history] : [],
      upArrowBuffer,
      ctrlRMatched,
      newTabHistory
    };
  }, labId);

  expect(afterReload.hydratedHistory).toEqual([
    'echo first-persisted-cmd',
    'echo second-persisted-cmd'
  ]);
  expect(afterReload.upArrowBuffer).toBe('echo second-persisted-cmd');
  expect(afterReload.ctrlRMatched).toBe('echo first-persisted-cmd');
  expect(afterReload.newTabHistory).toEqual([
    'echo first-persisted-cmd',
    'echo second-persisted-cmd'
  ]);
});
