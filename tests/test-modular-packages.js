#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Phase 2/3/4 — Modular Workspace Packages & Kernel Integration Suite
 *
 * Exercises all shipped `@code-lab/*` packages via `dist/code-lab.js`:
 *   - @code-lab/core: ServiceContainer (singleton/transient/child/cycle/dispose),
 *     DisposableStore, Emitter + setGlobalEventMonitor, CodeLabError, Logger, PosixPath
 *   - @code-lab/fs: FileSystemService (MemoryBackend),
 *     binary Uint8Array round-trip, watchers, recursive delete, rename
 *   - @code-lab/settings: parseJsonc (comments, trailing commas, line/col errors),
 *     validateJsonSchema, 4-layer ConfigurationService (default < user < workspace < override,
 *     invalid setting fallback + SettingDiagnostic, profile export/import, URL param round-trip),
 *     parseTasksConfig, parseExtensionsConfig
 *   - @code-lab/commands: ContextKeyService (`when` parser), CommandRegistry,
 *     KeybindingService (`Mod+` chords, `-command` unbinding, `when` precedence)
 *   - @code-lab/ui: ThemeService (dark/light/high-contrast + custom JSON theme),
 *     PluginRegistry (declarative contributions, lazy activationEvents, full dispose),
 *     SettingsDialogController (`<dialog closedby="any">`, search, category filter),
 *     WorkbenchErrorBoundary (`role="alert"`), rankWorkspaceFiles fuzzy scorer,
 *     createCodeLabKernel full lifecycle & observability event log
 *   - tools/check-boundaries.js: negative tests proving cross-layer, DOM-in-core,
 *     deep-import, and circular-dependency violations are caught
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { doc } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');
const { checkBoundaries, PACKAGE_LAYERS } = require('../tools/check-boundaries.js');

const Modular = loader.modular;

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

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Modular Architecture Suite (@code-lab/* Workspaces & Kernel)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[M1] DI ServiceContainer resolves singletons, instances, child scopes, and detects cycles',
    () => {
      const { ServiceContainer, createServiceId, isCodeLabError } = Modular;
      const IAlpha = createServiceId('test.alpha');
      const IBeta = createServiceId('test.beta');
      const IEnv = createServiceId('test.env');

      const root = new ServiceContainer();
      let disposedAlpha = 0;

      root.registerSingleton(IAlpha, () => ({
        tag: 'alpha-v1',
        dispose() {
          disposedAlpha++;
        }
      }));
      root.registerSingleton(IBeta, (c) => ({
        alphaTag: c.get(IAlpha).tag
      }));
      root.registerInstance(IEnv, { mode: 'production' });

      const a1 = root.get(IAlpha);
      const a2 = root.get(IAlpha);
      assert.equal(a1, a2, 'singleton must return identical instance');
      assert.equal(root.get(IBeta).alphaTag, 'alpha-v1');
      assert.equal(root.get(IEnv).mode, 'production');
      assert.equal(root.tryGet(createServiceId('missing.svc')), undefined);

      const child = root.createChild();
      assert.equal(child.get(IAlpha), a1, 'child inherits parent singleton');
      const IChildOnly = createServiceId('test.childOnly');
      child.registerInstance(IChildOnly, { ok: true });
      assert.equal(child.has(IChildOnly), true);
      assert.equal(root.has(IChildOnly), false);

      // Circular dependency detection: X -> Y -> X
      const cycleContainer = new ServiceContainer();
      const IX = createServiceId('cycle.X');
      const IY = createServiceId('cycle.Y');
      cycleContainer.registerSingleton(IX, (c) => ({ y: c.get(IY) }));
      cycleContainer.registerSingleton(IY, (c) => ({ x: c.get(IX) }));
      assert.throws(
        () => cycleContainer.get(IX),
        (err) =>
          isCodeLabError(err) && err.message.includes('cycle.X') && err.message.includes('cycle.Y')
      );

      root.dispose();
      assert.equal(disposedAlpha, 1, 'disposing container must dispose singleton instances');
    }
  );

  await runTest(
    '[M2] DisposableStore, MutableDisposable, Emitter, and setGlobalEventMonitor leave zero leaks',
    () => {
      const { DisposableStore, MutableDisposable, Emitter, setGlobalEventMonitor, toDisposable } =
        Modular;
      const traces = [];
      const monitorDisp = setGlobalEventMonitor((rec) => traces.push(rec));

      const store = new DisposableStore();
      let cleaned = 0;
      store.add(
        toDisposable(() => {
          cleaned++;
        })
      );

      const mut = store.add(new MutableDisposable());
      let firstMutDisposed = false;
      mut.value = toDisposable(() => {
        firstMutDisposed = true;
      });
      mut.value = toDisposable(() => {
        cleaned += 10;
      });
      assert.equal(firstMutDisposed, true, 'reassigning MutableDisposable disposes previous value');

      const emitter = store.add(new Emitter({ name: 'test.ping' }));
      const received = [];
      const sub = emitter.event((payload) => received.push(payload));
      emitter.fire('hello');
      assert.deepEqual(received, ['hello']);
      assert.ok(
        traces.some((t) => t.channel === 'test.ping'),
        'global monitor captures emitted events'
      );

      sub.dispose();
      emitter.fire('after-sub-dispose');
      assert.deepEqual(received, ['hello'], 'disposed subscription must not fire');

      store.dispose();
      monitorDisp.dispose();
      assert.equal(cleaned, 11, 'all registered disposables cleaned up');
    }
  );

  await runTest(
    '[M3] FileSystemService supports text, binary Uint8Array, watchers, rename, and MemoryBackend',
    async () => {
      const { FileSystemService, MemoryBackend } = Modular;
      const mem = new MemoryBackend({ '/workspace/readme.md': '# Hello' });
      const vfs = new FileSystemService(mem);
      await vfs.hydrate();

      assert.equal(vfs.exists('readme.md'), true);
      assert.equal(vfs.readFile('/workspace/readme.md'), '# Hello');

      const events = [];
      const sub = vfs.onDidChangeFile((ev) => events.push(`${ev.type}:${ev.path}`));

      const rawBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
      vfs.writeFile('/workspace/bin/mod.wasm', rawBytes);
      assert.deepEqual(Array.from(vfs.readFileBytes('bin/mod.wasm')), Array.from(rawBytes));
      assert.equal(vfs.stat('bin/mod.wasm').size, 8);

      vfs.rename('bin/mod.wasm', 'bin/app.wasm');
      assert.equal(vfs.exists('bin/mod.wasm'), false);
      assert.equal(vfs.exists('bin/app.wasm'), true);

      vfs.deleteFile('/workspace/bin', { recursive: true });
      assert.equal(vfs.exists('bin/app.wasm'), false);
      assert.ok(events.includes('created:/workspace/bin/mod.wasm'));

      sub.dispose();
      vfs.dispose();
    }
  );

  await runTest(
    '[M3b] FileSystemService.loadRecord enforces root containment and rejects traversal, absolute, NUL, and non-string entries',
    async () => {
      const { FileSystemService, MemoryBackend, isCodeLabError } = Modular;
      const mem = new MemoryBackend();
      const vfs = new FileSystemService(mem);

      const invalidRecords = [
        { '../direct-escape.txt': 'inert-marker' },
        { '/etc/direct-abs.txt': 'inert-marker' },
        { 'src/../../escaped.txt': 'inert-marker' },
        { '../workspace2/sibling-escape.txt': 'inert-marker' },
        { 'a\0b.txt': 'inert-marker' },
        { '': 'inert-marker' },
        { 'valid.txt': 'ok', '../direct-escape.txt': 'inert-marker' },
        { 'bad-type.txt': 123 }
      ];

      for (const rec of invalidRecords) {
        assert.throws(
          () => vfs.loadRecord(rec, '/workspace'),
          (err) => isCodeLabError(err) && err.code === 'ERR_INVALID_ARGUMENT',
          `expected ERR_INVALID_ARGUMENT for ${JSON.stringify(Object.keys(rec))}`
        );
      }

      await vfs.flush();
      const persistedAfterRejects = await mem.loadAll();
      assert.equal(
        persistedAfterRejects.size,
        0,
        'no files should be persisted when loadRecord rejects invalid entries'
      );

      // Legitimate nested relative paths and dotfiles succeed inside /workspace
      vfs.loadRecord(
        {
          'index.js': "console.log('ok')",
          'src/utils/math.ts': 'export const x = 1;',
          '.vscode/settings.json': '{}'
        },
        '/workspace'
      );
      await vfs.flush();
      const persisted = await mem.loadAll();
      assert.deepEqual(Array.from(persisted.keys()).sort(), [
        '/workspace/.vscode/settings.json',
        '/workspace/index.js',
        '/workspace/src/utils/math.ts'
      ]);

      // Root-relative prefix = '/' remains supported for valid relative keys, while still rejecting NUL/leading slash
      const rootMem = new MemoryBackend();
      const rootVfs = new FileSystemService(rootMem);
      rootVfs.loadRecord({ 'etc/hosts': '127.0.0.1 localhost', 'workspace/a.txt': 'hi' }, '/');
      await rootVfs.flush();
      assert.equal(rootVfs.readFile('/etc/hosts'), '127.0.0.1 localhost');
      assert.equal(rootVfs.readFile('/workspace/a.txt'), 'hi');
      assert.throws(
        () => rootVfs.loadRecord({ '/etc/passwd': 'bad' }, '/'),
        (err) => isCodeLabError(err) && err.code === 'ERR_INVALID_ARGUMENT'
      );
      assert.throws(
        () => rootVfs.loadRecord({ 'a\0b': 'bad' }, '/'),
        (err) => isCodeLabError(err) && err.code === 'ERR_INVALID_ARGUMENT'
      );

      vfs.dispose();
      rootVfs.dispose();
    }
  );

  await runTest(
    '[M4] JSONC parser, 4-layer ConfigurationService cascade, schema diagnostics, and URL/profile sync',
    () => {
      const { parseJsonc, ConfigurationService, parseTasksConfig, parseExtensionsConfig } = Modular;

      const parsed = parseJsonc(`{
      // Single-line comment with "//not-a-comment" inside string
      "editor.fontSize": 16, /* block comment */
      "url": "https://example.com/path",
      "arr": [1, 2, 3,],
    }`);
      assert.equal(parsed.errors.length, 0);
      assert.equal(parsed.value['editor.fontSize'], 16);
      assert.equal(parsed.value.url, 'https://example.com/path');
      assert.deepEqual(parsed.value.arr, [1, 2, 3]);

      const broken = parseJsonc('{\n  "editor.fontSize": \n}');
      assert.ok(broken.errors.length > 0 && broken.errors[0].line >= 2);

      // 4-layer cascade: default < user < workspace < override
      const cfg = new ConfigurationService(true);
      const defaultSize = cfg.get('editor.fontSize');
      assert.equal(typeof defaultSize, 'number');

      cfg.setUserSetting('editor.fontSize', 15);
      assert.equal(cfg.get('editor.fontSize'), 15);
      assert.equal(cfg.inspect('editor.fontSize').effectiveSource, 'user');

      const diagsValid = cfg.loadWorkspaceSettingsJson(`{
      // Workspace override
      "editor.fontSize": 18,
      "editor.tabSize": 4,
    }`);
      assert.equal(diagsValid.length, 0);
      assert.equal(cfg.get('editor.fontSize'), 18);
      assert.equal(cfg.inspect('editor.fontSize').effectiveSource, 'workspace');

      cfg.setOverrides({ 'editor.fontSize': 20 });
      assert.equal(cfg.get('editor.fontSize'), 20);
      assert.equal(cfg.inspect('editor.fontSize').effectiveSource, 'override');

      cfg.setOverrides({});
      assert.equal(cfg.get('editor.fontSize'), 18);

      // Invalid workspace setting produces diagnostic & falls back safely to user value (15)
      const diagsInvalid = cfg.loadWorkspaceSettingsJson(`{
      "editor.fontSize": "not-a-number"
    }`);
      assert.ok(diagsInvalid.length > 0, 'invalid type must emit SettingDiagnostic');
      assert.equal(
        cfg.get('editor.fontSize'),
        15,
        'invalid workspace value must fall back to user scope'
      );

      // Profile export/import & URL query parameter round-trip
      const exported = cfg.exportProfile();
      const cfg2 = new ConfigurationService(true);
      assert.equal(cfg2.importProfile(exported).length, 0);
      assert.equal(cfg2.get('editor.fontSize'), 15);

      const encodedUrl = cfg.toUrlParam();
      const cfg3 = new ConfigurationService(true);
      assert.equal(cfg3.applyUrlParam(encodedUrl).length, 0);
      assert.equal(cfg3.get('editor.fontSize'), 15);

      // Tasks & Extensions workspace configs
      const tasksRes = parseTasksConfig(`{
      "version": "2.0.0",
      "tasks": [
        { "id": "test", "label": "Run Unit Tests", "command": "bun test", "group": "test", "runOn": "folderOpen" }
      ]
    }`);
      assert.equal(tasksRes.diagnostics.length, 0);
      assert.equal(tasksRes.tasks.length, 1);
      assert.equal(tasksRes.tasks[0].runOn, 'folderOpen');

      const extRes = parseExtensionsConfig(`{
      "recommendations": ["acme.sql-linter"],
      "autoActivate": ["acme.sql-linter"]
    }`);
      assert.equal(extRes.diagnostics.length, 0);
      assert.deepEqual(extRes.config.recommendations, ['acme.sql-linter']);

      cfg.dispose();
      cfg2.dispose();
      cfg3.dispose();
    }
  );

  await runTest(
    '[M5] ContextKeyService ("when" expressions), CommandRegistry, and KeybindingService (-command unbind)',
    async () => {
      const { ContextKeyService, CommandRegistry, KeybindingService } = Modular;
      const ctx = new ContextKeyService();
      ctx.setContext('editorFocus', true);
      ctx.setContext('resourceLangId', 'sql');
      ctx.setContext('readOnly', false);

      assert.equal(ctx.evaluateWhen("editorFocus && resourceLangId == 'sql' && !readOnly"), true);
      assert.equal(ctx.evaluateWhen("editorFocus && resourceLangId == 'python'"), false);
      assert.equal(
        ctx.evaluateWhen("(resourceLangId == 'ts' || resourceLangId == 'sql') && editorFocus"),
        true
      );

      const commands = new CommandRegistry();
      let ranArgs = null;
      commands.registerCommand({
        id: 'sql.runSelection',
        title: 'Run Selected SQL',
        when: "resourceLangId == 'sql'",
        handler: (arg) => {
          ranArgs = arg;
          return 'executed';
        }
      });
      assert.equal(await commands.executeCommand('sql.runSelection', { limit: 10 }), 'executed');
      assert.deepEqual(ranArgs, { limit: 10 });

      const kb = new KeybindingService(ctx);
      kb.registerKeybinding({ key: 'Mod+Enter', command: 'workbench.runCode' });
      kb.registerKeybinding({
        key: 'Mod+Enter',
        command: 'sql.runSelection',
        when: "editorFocus && resourceLangId == 'sql'"
      });

      // Contextual SQL rule overrides generic Mod+Enter when SQL editor is focused
      const resolvedSql = kb.resolve({ key: 'Enter', metaKey: true });
      assert.equal(resolvedSql && resolvedSql.command, 'sql.runSelection');

      // User keybindings can unbind via `-command`
      kb.setUserKeybindings([{ key: 'Mod+Enter', command: '-sql.runSelection' }]);
      const afterUnbind = kb.resolve({ key: 'Enter', ctrlKey: true });
      assert.equal(afterUnbind && afterUnbind.command, 'workbench.runCode');

      kb.dispose();
      commands.dispose();
      ctx.dispose();
    }
  );

  await runTest(
    '[M6] ThemeService, PluginRegistry (lazy activation + dispose), SettingsDialog, ErrorBoundary, and Fuzzy Quick Open',
    async () => {
      const {
        createCodeLabKernel,
        parseCustomTheme,
        SettingsDialogController,
        WorkbenchErrorBoundary,
        rankWorkspaceFiles
      } = Modular;

      const kernel = createCodeLabKernel({
        instanceId: 'modular-ui-test',
        initialFiles: {
          'src/index.ts': 'export const x = 1;',
          'src/db/queries.sql': 'SELECT 1;',
          'node_modules/pkg/index.js': 'module.exports = {};'
        }
      });

      // ThemeService: built-ins + custom JSON theme
      assert.equal(kernel.themes.setTheme('light').kind, 'light');
      assert.equal(kernel.themes.setTheme('high-contrast').kind, 'high-contrast');
      const customTheme = parseCustomTheme(
        JSON.stringify({
          id: 'solar-ink',
          label: 'Solar Ink',
          kind: 'dark',
          tokens: { '--cl-bg': '#002b36', '--cl-accent': '#2aa198' }
        })
      );
      assert.ok(customTheme);
      kernel.themes.registerTheme(customTheme);
      assert.equal(kernel.themes.setTheme('solar-ink').id, 'solar-ink');

      // PluginRegistry: declarative contribution BEFORE activation, then lazy activation on event
      let activatedCount = 0;
      let deactivatedCount = 0;
      const pluginDisp = kernel.plugins.registerPlugin({
        id: 'test.lazy-sql-helper',
        name: 'Lazy SQL Helper',
        version: '0.1.0',
        activationEvents: ['onLanguage:sql'],
        contributes: {
          settings: [
            {
              key: 'lazySql.maxRows',
              title: 'Max Rows',
              description: 'Maximum rows fetched',
              category: 'SQL',
              defaultValue: 250,
              schema: { type: 'number', minimum: 1, maximum: 5000 }
            }
          ],
          commands: [
            {
              id: 'lazySql.ping',
              title: 'Ping SQL Helper',
              handler: () => 'pong'
            }
          ]
        },
        activate(ctx) {
          activatedCount++;
          ctx.logger.info('Lazy SQL helper activated');
        },
        deactivate() {
          deactivatedCount++;
        }
      });

      assert.equal(activatedCount, 0, 'lazy plugin must not run activate() on registration');
      assert.equal(
        kernel.configuration.get('lazySql.maxRows'),
        250,
        'contributed setting available immediately'
      );

      await kernel.plugins.fireActivationEvent('onLanguage:sql');
      assert.equal(activatedCount, 1, 'plugin activates when matching activationEvent fires');
      assert.equal(await kernel.commands.executeCommand('lazySql.ping'), 'pong');

      pluginDisp.dispose();
      assert.equal(deactivatedCount, 1, 'disposing plugin registration calls deactivate()');
      assert.equal(
        kernel.commands.hasCommand('lazySql.ping'),
        false,
        'contributed command removed on dispose'
      );

      // SettingsDialogController + WorkbenchErrorBoundary
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const dialogCtrl = new SettingsDialogController(host, {
        configuration: kernel.configuration
      });
      dialogCtrl.open();
      const dialogEl = host.querySelector('dialog.cl-settings-dialog');
      assert.ok(dialogEl, 'SettingsDialogController mounts native <dialog>');
      assert.equal(dialogEl.getAttribute('closedby'), 'any');
      assert.ok(
        dialogEl.getAttribute('data-cl-theme'),
        'SettingsDialogController sets data-cl-theme on dialog'
      );
      const closeBtn = dialogEl.querySelector('[data-settings-action="close"]');
      assert.ok(closeBtn, 'SettingsDialogController renders close button');
      assert.equal(closeBtn.getAttribute('aria-label'), 'Close');
      assert.equal(closeBtn.getAttribute('title'), 'Close (Esc)');
      kernel.configuration.setUserSetting('workbench.colorTheme', 'light');
      assert.equal(
        dialogEl.getAttribute('data-cl-theme'),
        'light',
        'SettingsDialogController updates data-cl-theme live on config change'
      );
      dialogCtrl.syncTheme('high-contrast');
      assert.equal(
        dialogEl.getAttribute('data-cl-theme'),
        'high-contrast',
        'SettingsDialogController.syncTheme updates data-cl-theme'
      );
      dialogCtrl.close();
      dialogCtrl.dispose();

      const boundary = new WorkbenchErrorBoundary(host, kernel.logger);
      boundary.capture(new Error('Synthetic panel failure'), 'UnitTest');
      const alertEl = host.querySelector('[role="alert"]');
      assert.ok(alertEl && alertEl.textContent.includes('Synthetic panel failure'));

      // Fuzzy Quick Open file ranking with exclude patterns
      const ranked = rankWorkspaceFiles(
        ['src/index.ts', 'src/components/SqlResultTable.tsx', 'node_modules/pkg/index.js'],
        'sqlres',
        ['**/node_modules/**']
      );
      assert.deepEqual(ranked, ['src/components/SqlResultTable.tsx']);

      assert.ok(kernel.getRecentEvents().length > 0, 'kernel records event bus traces');
      kernel.dispose();
    }
  );

  await runTest(
    '[M7] Architecture boundary enforcer verifies live repo and rejects cross-layer, DOM-in-core, deep-import, and cycle violations',
    () => {
      const liveCheck = checkBoundaries(loader.ROOT);
      assert.equal(
        liveCheck.ok,
        true,
        `Live repo boundary violations: ${liveCheck.violations.join('; ')}`
      );
      assert.equal(liveCheck.packageCount, 6);

      // Build a synthetic mini-workspace in tmpdir with deliberate violations
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-boundary-test-'));
      try {
        for (const meta of Object.values(PACKAGE_LAYERS)) {
          const srcDir = path.join(tmpRoot, meta.dir, 'src');
          fs.mkdirSync(srcDir, { recursive: true });
          fs.writeFileSync(path.join(srcDir, 'index.ts'), 'export const ok = 1;\n');
        }
        // 1. Layer 0 (@code-lab/core) illegally imports Layer 3 (@code-lab/ui) AND touches `window`
        fs.writeFileSync(
          path.join(tmpRoot, 'packages/core/src/index.ts'),
          `import { ok } from '@code-lab/ui';\nexport const href = window.location.href;\nexport { ok };\n`
        );
        // 2. Layer 1 (@code-lab/fs) uses forbidden deep package import + local cycle
        fs.writeFileSync(
          path.join(tmpRoot, 'packages/fs/src/index.ts'),
          `import { ok } from '@code-lab/core/src/internal';\nimport { b } from './b';\nexport const a = b + Number(ok);\n`
        );
        fs.writeFileSync(
          path.join(tmpRoot, 'packages/fs/src/b.ts'),
          `import { a } from './index';\nexport const b = a + 1;\n`
        );

        const badRes = checkBoundaries(tmpRoot);
        assert.equal(badRes.ok, false, 'checkBoundaries must fail on synthetic violations');
        const joined = badRes.violations.join('\n');
        assert.match(joined, /\[layer-violation\]/);
        assert.match(joined, /\[no-dom-in-core\]/);
        assert.match(joined, /\[no-deep-package-import\]/);
        assert.match(joined, /\[circular-dependency\]/);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
  );

  await runTest(
    '[M8] Centralized five-character escapeHtml in @code-lab/core, CodeLabHtml, and standalone dist/terminal.js & dist/shell.js',
    () => {
      const { escapeHtml } = Modular;
      assert.equal(typeof escapeHtml, 'function', '@code-lab/core exports escapeHtml');

      // Five-character escaping + nullish handling
      assert.equal(
        escapeHtml(`& < > " '`),
        '&amp; &lt; &gt; &quot; &#39;',
        '@code-lab/core escapeHtml must escape all five HTML characters including single quote'
      );
      assert.equal(escapeHtml(null), '', 'escapeHtml(null) returns empty string');
      assert.equal(escapeHtml(undefined), '', 'escapeHtml(undefined) returns empty string');
      assert.equal(escapeHtml(42), '42', 'escapeHtml stringifies non-nullish primitives');

      // CodeLabHtml preserves SafeHtml while delegating raw strings to core
      const CodeLabHtml = globalThis.CodeLabHtml;
      assert.ok(
        CodeLabHtml && typeof CodeLabHtml.escapeHtml === 'function',
        'CodeLabHtml is available'
      );
      assert.equal(CodeLabHtml.escapeHtml(`a'b"c<d>e&f`), 'a&#39;b&quot;c&lt;d&gt;e&amp;f');
      assert.equal(CodeLabHtml.escapeHtml(null), '');
      assert.equal(CodeLabHtml.escapeHtml(undefined), '');
      assert.equal(CodeLabHtml.escapeHtml(CodeLabHtml.raw("<b>'ok'</b>")), "<b>'ok'</b>");

      // Standalone dist/terminal.js loads in an isolated VM without pre-existing CodeLabHtml
      const termSrc = fs.readFileSync(path.join(loader.DIST, 'terminal.js'), 'utf8');
      const termSandbox = { console, setTimeout, clearTimeout, setInterval, clearInterval };
      termSandbox.globalThis = termSandbox;
      vm.runInNewContext(termSrc, termSandbox, { filename: 'dist/terminal.js' });
      assert.ok(
        termSandbox.CodeLabHtml && typeof termSandbox.CodeLabHtml.escapeHtml === 'function',
        'standalone dist/terminal.js defines CodeLabHtml before factory runs'
      );
      assert.ok(
        termSandbox.CodeLabTerminal && typeof termSandbox.CodeLabTerminal.escapeHtml === 'function',
        'standalone dist/terminal.js exports CodeLabTerminal.escapeHtml'
      );
      assert.equal(
        termSandbox.CodeLabTerminal.escapeHtml(`& < > " '`),
        '&amp; &lt; &gt; &quot; &#39;'
      );
      assert.equal(termSandbox.CodeLabTerminal.escapeHtml(null), '');
      assert.equal(termSandbox.CodeLabTerminal.escapeHtml(undefined), '');
      assert.ok(
        termSandbox.CodeLabTerminal.ansiToHtml("it's <ok>").includes('&#39;') &&
          termSandbox.CodeLabTerminal.ansiToHtml("it's <ok>").includes('&lt;ok&gt;'),
        'standalone terminal ansiToHtml escapes single quotes and angle brackets'
      );

      // Standalone dist/shell.js loads in an isolated VM without pre-existing CodeLabHtml
      const shellSrc = fs.readFileSync(path.join(loader.DIST, 'shell.js'), 'utf8');
      const shellSandbox = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        URL,
        TextEncoder,
        TextDecoder,
        Uint8Array
      };
      shellSandbox.globalThis = shellSandbox;
      vm.runInNewContext(shellSrc, shellSandbox, { filename: 'dist/shell.js' });
      assert.ok(
        shellSandbox.CodeLabHtml && typeof shellSandbox.CodeLabHtml.escapeHtml === 'function',
        'standalone dist/shell.js defines CodeLabHtml before factory runs'
      );
      assert.ok(
        shellSandbox.CodeLabShell &&
          typeof shellSandbox.CodeLabShell.createPosixShell === 'function',
        'standalone dist/shell.js exports CodeLabShell'
      );
      assert.equal(shellSandbox.CodeLabHtml.escapeHtml(`/'xss'&"`), '/&#39;xss&#39;&amp;&quot;');
    }
  );

  await runTest(
    '[M9] @code-lab/core globToRegExp supports default, isPath, and characterClasses options consistently',
    () => {
      const { globToRegExp, matchesGlob, PosixPath } = Modular;

      // Default mode: isPath=true, characterClasses=false
      const defaultStar = globToRegExp('*.ts');
      assert.equal(defaultStar.test('app.ts'), true);
      assert.equal(defaultStar.test('src/app.ts'), false, 'default * must not cross /');

      const defaultGlobstar = globToRegExp('**/dist/**');
      assert.equal(defaultGlobstar.test('dist/app.js'), true);
      assert.equal(defaultGlobstar.test('packages/core/dist/index.js'), true);
      assert.equal(defaultGlobstar.test('src/index.ts'), false);

      // Brackets are literal when characterClasses=false (default)
      const literalBracket = globToRegExp('file[1].ts');
      assert.equal(literalBracket.test('file[1].ts'), true);
      assert.equal(literalBracket.test('file1.ts'), false);

      // Non-path mode: isPath=false allows * and ? to cross /
      const nonPath = globToRegExp('a*b?c', { isPath: false });
      assert.equal(nonPath.test('a/x/b/c'), true);
      assert.equal(nonPath.test('abxc'), true);
      assert.equal(globToRegExp('a/**/b', { isPath: false }).test('a/b'), false);
      assert.equal(globToRegExp('a/**/b', { isPath: false }).test('a/x/b'), true);

      // Character classes mode: characterClasses=true supports [...], [!...] and unclosed [
      const charClass = globToRegExp('[a-c][!0-9]?.txt', { isPath: true, characterClasses: true });
      assert.equal(charClass.test('ax1.txt'), true);
      assert.equal(charClass.test('a51.txt'), false);
      assert.equal(charClass.test('dx1.txt'), false);
      assert.equal(charClass.test('ax/.txt'), false, 'isPath=true keeps ? from crossing /');

      const unclosed = globToRegExp('file[1.txt', { characterClasses: true });
      assert.equal(unclosed.test('file[1.txt'), true);

      // Double-bracket mode: isPath=false, characterClasses=false
      const dblBracket = globToRegExp('src/[1]*', { isPath: false, characterClasses: false });
      assert.equal(dblBracket.test('src/[1]/a/b'), true);
      assert.equal(dblBracket.test('src/1/a/b'), false);

      // matchesGlob & PosixPath sanity
      assert.equal(matchesGlob('/src/utils/path.ts', '**/utils/*.ts'), true);
      assert.equal(PosixPath.relative('/workspace', '/workspace/src/app.ts'), 'src/app.ts');
      assert.equal(
        PosixPath.relative('/workspace/src', '/workspace/lib/util.ts'),
        '../lib/util.ts'
      );
    }
  );

  await runTest(
    '[M10] Shell PosixPath delegation (including relative & tsc), globs, and standalone dist/shell.js work identically',
    async () => {
      const vm = require('node:vm');
      const shellSource = fs.readFileSync(path.join(loader.ROOT, 'dist', 'shell.js'), 'utf8');
      assert.equal(
        shellSource.includes('CodeLabModular'),
        false,
        'standalone dist/shell.js must not bundle CodeLabModular'
      );

      const sandbox = {
        console,
        setTimeout,
        clearTimeout,
        URL,
        TextEncoder,
        TextDecoder,
        Uint8Array,
        Map,
        Set,
        Promise,
        RegExp,
        Date,
        Math,
        JSON,
        Error,
        TypeError,
        Array,
        Object,
        String,
        Number,
        Boolean,
        Symbol
      };
      sandbox.globalThis = sandbox;
      const ctx = vm.createContext(sandbox);
      vm.runInContext(shellSource, ctx);

      const standaloneShell = sandbox.CodeLabShell;
      assert.ok(
        standaloneShell && standaloneShell.PosixPath,
        'standalone dist/shell.js exposes CodeLabShell.PosixPath'
      );
      assert.equal(
        typeof standaloneShell.PosixPath.relative,
        'function',
        'CodeLabShell.PosixPath.relative must exist'
      );
      assert.equal(
        standaloneShell.PosixPath.relative('/workspace', '/workspace/src/app.ts'),
        'src/app.ts'
      );
      assert.equal(standaloneShell.PosixPath.relative('/workspace/src', '/workspace/src'), '.');
      assert.equal(
        standaloneShell.PosixPath.normalize(''),
        '/',
        'shell normalize("") preserves "/"'
      );
      assert.equal(standaloneShell.PosixPath.basename('/foo/.js', '.js'), '.js');
      assert.equal(
        standaloneShell.PosixPath.resolve('/workspace', '~/notes.txt'),
        '/home/codelab/notes.txt'
      );

      // Also verify full-bundle CodeLabShell.PosixPath.relative
      assert.equal(
        loader.shell.PosixPath.relative('/workspace', '/workspace/src/app.ts'),
        'src/app.ts'
      );

      // Exercise shell runtime in standalone bundle: glob expansion, dotfile protection, find -name, [[ ]], and tsc
      const vfs = loader.runtime.createVirtualFs({
        '/workspace/a1.txt': 'a1',
        '/workspace/b2.txt': 'b2',
        '/workspace/z9.txt': 'z9',
        '/workspace/.env': 'SECRET=1',
        '/workspace/src/app.ts': 'export const answer: number = 42;\n',
        '/workspace/src/broken.ts': 'export const x = (\n'
      });
      const sh = standaloneShell.createPosixShell({ vfs, cwd: '/workspace' });

      // Bracket class glob expansion + dotfile protection
      const globRes = await sh.execute('echo [a-b]*.txt');
      assert.equal(globRes.code, 0);
      assert.equal(globRes.stdout.trim(), 'a1.txt b2.txt');

      const starRes = await sh.execute('echo *');
      assert.equal(starRes.code, 0);
      assert.equal(starRes.stdout.includes('.env'), false, 'POSIX * must not match dotfiles');

      // find -name with bracket character classes
      const findRes = await sh.execute('find /workspace -name "[a-b]*.txt"');
      assert.equal(findRes.code, 0);
      assert.ok(findRes.stdout.includes('/workspace/a1.txt'));
      assert.ok(findRes.stdout.includes('/workspace/b2.txt'));
      assert.equal(findRes.stdout.includes('z9.txt'), false);

      // [[ ... ]] pattern matching (isPath=false, characterClasses=false)
      assert.equal((await sh.execute('[[ "src/app.ts" == src/* ]]')).code, 0);
      assert.equal((await sh.execute('[[ "a/b/c" == a*c ]]')).code, 0);
      assert.equal((await sh.execute('[[ "file[1].ts" == file[1].ts ]]')).code, 0);
      assert.equal((await sh.execute('[[ "file1.ts" == file[1].ts ]]')).code, 1);

      // tsc builtin exercises PosixPath.relative both on emit and on syntax error
      const tscOk = await sh.execute('tsc src/app.ts --outDir dist');
      assert.equal(tscOk.code, 0, `tsc emit should succeed: ${tscOk.stderr}`);
      assert.equal(
        vfs.existsSync('/workspace/dist/src/app.js'),
        true,
        'tsc --outDir should emit using PosixPath.relative'
      );

      const tscErr = await sh.execute('tsc src/broken.ts --noEmit');
      assert.equal(tscErr.code, 2);
      assert.ok(
        tscErr.stderr.includes('src/broken.ts'),
        `tsc error should format relative path: ${tscErr.stderr}`
      );
    }
  );

  await runTest(
    '[M11] ComboboxAriaController manages ARIA 1.2 combobox, listbox, option IDs, and polite status without DOM globals',
    () => {
      const { createComboboxAriaController } = Modular;
      assert.equal(typeof createComboboxAriaController, 'function');

      const makeMockEl = () => {
        const attrs = new Map();
        let text = '';
        return {
          attrs,
          get text() {
            return text;
          },
          adapter: {
            setAttribute(k, v) {
              attrs.set(k, v);
            },
            removeAttribute(k) {
              attrs.delete(k);
            },
            setText(t) {
              text = t;
            }
          }
        };
      };

      const inputEl = makeMockEl();
      inputEl.attrs.set('aria-multiline', 'true');
      const listEl = makeMockEl();
      const statusEl = makeMockEl();

      const ctrl = createComboboxAriaController({
        input: inputEl.adapter,
        listbox: listEl.adapter,
        status: statusEl.adapter,
        listboxId: 'demo-list',
        listboxLabel: 'Demo suggestions',
        idPrefix: 'demo',
        itemLabel: 'suggestion'
      });

      assert.equal(inputEl.attrs.get('role'), 'combobox');
      assert.equal(inputEl.attrs.get('aria-haspopup'), 'listbox');
      assert.equal(inputEl.attrs.get('aria-autocomplete'), 'list');
      assert.equal(inputEl.attrs.get('aria-controls'), 'demo-list');
      assert.equal(inputEl.attrs.get('aria-expanded'), 'false');
      assert.equal(inputEl.attrs.has('aria-activedescendant'), false);
      assert.equal(inputEl.attrs.has('aria-multiline'), false, 'init removes aria-multiline');
      assert.equal(listEl.attrs.get('role'), 'listbox');
      assert.equal(listEl.attrs.get('aria-label'), 'Demo suggestions');
      assert.equal(statusEl.attrs.get('role'), 'status');
      assert.equal(statusEl.attrs.get('aria-live'), 'polite');
      assert.equal(ctrl.getOptionId(2), 'demo-opt-2');

      // Sync open with 3 items, active index 0
      const active0 = ctrl.syncOpen(3, 0);
      assert.equal(active0, 'demo-opt-0');
      assert.equal(ctrl.isOpen, true);
      assert.equal(inputEl.attrs.get('aria-expanded'), 'true');
      assert.equal(inputEl.attrs.get('aria-activedescendant'), 'demo-opt-0');
      assert.equal(statusEl.text, '3 suggestions available');

      // Update active index while open
      const active2 = ctrl.setActiveIndex(2, 3);
      assert.equal(active2, 'demo-opt-2');
      assert.equal(inputEl.attrs.get('aria-activedescendant'), 'demo-opt-2');

      // Zero results clears aria-activedescendant and announces empty state
      const activeEmpty = ctrl.syncOpen(0, 0, { emptyMessage: 'No matching suggestions found' });
      assert.equal(activeEmpty, null);
      assert.equal(inputEl.attrs.has('aria-activedescendant'), false);
      assert.equal(statusEl.text, 'No matching suggestions found');

      // Collapse sets aria-expanded="false", clears active descendant and status
      ctrl.collapse();
      assert.equal(ctrl.isOpen, false);
      assert.equal(inputEl.attrs.get('aria-expanded'), 'false');
      assert.equal(inputEl.attrs.has('aria-activedescendant'), false);
      assert.equal(statusEl.text, '');
    }
  );

  console.log('\n' + '─'.repeat(78));
  if (failures.length > 0) {
    console.error(`Modular Architecture Suite FAILED: ${passed} passed, ${failures.length} failed`);
    process.exit(1);
  }
  console.log(`Modular Architecture Suite PASSED: ${passed}/${passed} assertions green`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
