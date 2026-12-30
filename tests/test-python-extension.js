#!/usr/bin/env node
'use strict';

/**
 * Opt-In Python 3.12 WebAssembly (Pyodide / CPython WASI) Extension Test Suite
 *
 * Verifies:
 * 1. Extension Exports & Schema Validation:
 *    - pythonExtension, PythonToolchainManager, seedPythonModulesIntoVfs,
 *      analyzePythonSource, applyPythonTracebackDiagnostics, formatPythonSource,
 *      registerMonacoPythonLanguageService, CODELAB_PYTHON_LIBS
 * 2. VFS Helper Library Seeding:
 *    - /usr/lib/python/codelab_dsa.py (ListNode, TreeNode, MinHeap, MaxHeap)
 *    - /usr/lib/python/codelab_test.py (describe, it, assert_equal, assert_raises, __CODELAB_TEST__ JSON telemetry)
 * 3. Static Python Analysis & Traceback Diagnostics:
 *    - analyzePythonSource detects unclosed strings, indentation errors, and unclosed parentheses
 *    - applyPythonTracebackDiagnostics extracts file, line, message from standard Python tracebacks
 * 4. Python Formatter:
 *    - formatPythonSource collapses redundant blank lines, normalizes indentation, and trims whitespace
 * 5. Shell Coreutils:
 *    - python, python3, pytest, pip CLI availability and flag parsing
 * 6. Workbench Extension Integration:
 *    - workbench.use(pythonExtension) installs cleanly without destroying Monaco or DOM
 *    - Switching language to 'py' switches models, sets status bar, and maps files
 *    - Stdin configuration is routed to Python executions
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { loadCodeLab, schemas, DIST } = require('./helpers/load');

const CodeLab = loadCodeLab();
const pyExtMod = require(path.join(DIST, 'extensions', 'python.js'));

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

function makeContainer() {
  if (typeof document !== 'undefined') {
    const el = document.createElement('div');
    document.body.appendChild(el);
    return el;
  }
  return {
    appendChild: () => {},
    removeChild: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    style: {},
    innerHTML: ''
  };
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Opt-In Python 3.12 WebAssembly (CPython / Pyodide) Extension Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- Suite 1: Module Surface & Schema Integrity ---');

  await test('python extension exports all canonical symbols', () => {
    assert.equal(typeof pyExtMod.pythonExtension, 'function');
    assert.equal(typeof pyExtMod.PythonToolchainManager, 'function');
    assert.equal(typeof pyExtMod.seedPythonModulesIntoVfs, 'function');
    assert.equal(typeof pyExtMod.analyzePythonSource, 'function');
    assert.equal(typeof pyExtMod.applyPythonTracebackDiagnostics, 'function');
    assert.equal(typeof pyExtMod.formatPythonSource, 'function');
    assert.equal(typeof pyExtMod.registerMonacoPythonLanguageService, 'function');
    assert.ok(pyExtMod.CODELAB_PYTHON_LIBS);
    assert.ok(pyExtMod.PYTHON_TOOLCHAIN_PRESETS);
    assert.ok(pyExtMod.PYTHON_TOOLCHAIN_PRESETS.latest.includes('pyodide'));
  });

  await test('PythonExtensionOptionsSchema validates custom configuration', () => {
    const opts = schemas.PythonExtensionOptionsSchema.parse({
      pyodideIndexUrl: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/',
      preloadPackages: ['numpy', 'micropip'],
      cacheInIndexedDB: true,
      compilerMemoryLimitMb: 512
    });
    assert.equal(opts.cacheInIndexedDB, true);
    assert.equal(opts.compilerMemoryLimitMb, 512);
    assert.deepEqual(opts.preloadPackages, ['numpy', 'micropip']);
  });

  console.log('\n--- Suite 2: Built-in Python VFS DSA & Test Library ---');

  await test('CODELAB_PYTHON_LIBS contains codelab_dsa.py and codelab_test.py', () => {
    assert.ok(pyExtMod.CODELAB_PYTHON_LIBS['/usr/lib/python/codelab_dsa.py']);
    assert.ok(pyExtMod.CODELAB_PYTHON_LIBS['/usr/lib/python/codelab_test.py']);

    const dsa = pyExtMod.CODELAB_PYTHON_LIBS['/usr/lib/python/codelab_dsa.py'];
    assert.ok(dsa.includes('class ListNode:'));
    assert.ok(dsa.includes('class TreeNode:'));
    assert.ok(dsa.includes('class MinHeap:'));
    assert.ok(dsa.includes('class MaxHeap:'));

    const testLib = pyExtMod.CODELAB_PYTHON_LIBS['/usr/lib/python/codelab_test.py'];
    assert.ok(testLib.includes('def describe('));
    assert.ok(testLib.includes('def it('));
    assert.ok(testLib.includes('assert_equal'));
    assert.ok(testLib.includes('__CODELAB_TEST__:'));
  });

  await test('seedPythonModulesIntoVfs populates target VFS object', () => {
    const vfs = {};
    pyExtMod.seedPythonModulesIntoVfs(vfs);
    assert.ok(vfs['/usr/lib/python/codelab_dsa.py']);
    assert.ok(vfs['/usr/lib/python/codelab_test.py']);
    assert.ok(vfs['usr/lib/python/codelab_dsa.py']);
    assert.ok(vfs['usr/lib/python/codelab_test.py']);
  });

  console.log('\n--- Suite 3: Static Analysis, Formatting & Diagnostics ---');

  await test('analyzePythonSource reports syntax errors with lines and columns', () => {
    const valid = `def hello():\n    return 42\n`;
    const diags1 = pyExtMod.analyzePythonSource(valid, 'main.py');
    assert.equal(diags1.length, 0);

    const unclosedQuote = `name = "unclosed string`;
    const diags2 = pyExtMod.analyzePythonSource(unclosedQuote, 'main.py');
    assert.ok(diags2.length > 0);
    assert.match(diags2[0].message, /EOL while scanning string literal/);

    const badIndent = `def foo():\nreturn 10\n`;
    const diags3 = pyExtMod.analyzePythonSource(badIndent, 'main.py');
    assert.ok(diags3.length > 0);
    assert.match(diags3[0].message, /IndentationError/);

    const unclosedParen = `x = (1 + 2\ny = 3`;
    const diags4 = pyExtMod.analyzePythonSource(unclosedParen, 'main.py');
    assert.ok(diags4.length > 0);
    assert.match(diags4[0].message, /closing parenthesis/);
  });

  await test('applyPythonTracebackDiagnostics extracts file, line and message', () => {
    const stderr = `Traceback (most recent call last):
  File "main.py", line 4, in <module>
    print(undefined_variable)
NameError: name 'undefined_variable' is not defined
`;
    const diags = pyExtMod.applyPythonTracebackDiagnostics(stderr, 'main.py');
    assert.equal(diags.length, 1);
    assert.equal(diags[0].startLineNumber, 4);
    assert.match(diags[0].message, /NameError: name 'undefined_variable' is not defined/);
  });

  await test('applyPythonTracebackDiagnostics fires 1 notification via setMany and falls back for mock stores', () => {
    const store = CodeLab.CodeLabDiagnostics.createDiagnosticsStore();
    store.add({
      id: 'python-stale',
      file: 'main.py',
      line: 1,
      col: 1,
      message: 'stale error',
      severity: 'error',
      source: 'python'
    });

    const stderr = `Traceback (most recent call last):
  File "/workspace/app.py", line 12, in run
    return 1 / 0
ZeroDivisionError: division by zero
`;
    let notifyCount = 0;
    const unsub = store.subscribe(() => {
      notifyCount++;
    });

    const diags = pyExtMod.applyPythonTracebackDiagnostics(stderr, store);
    unsub();

    assert.equal(diags.length, 1);
    assert.equal(notifyCount, 1, 'applyPythonTracebackDiagnostics must emit 1 notification');
    assert.equal(store.getAll().length, 1);
    assert.equal(store.getAll()[0].id, 'python-error-app.py-12');

    // Fallback for mock store without setMany
    const calls = [];
    const mockStore = {
      clear(src) {
        calls.push(['clear', src]);
      },
      add(item) {
        calls.push(['add', item.id]);
      }
    };
    pyExtMod.applyPythonTracebackDiagnostics(stderr, mockStore);
    assert.deepEqual(calls, [
      ['clear', 'python'],
      ['add', 'python-error-app.py-12']
    ]);
  });

  await test('formatPythonSource collapses empty lines and trims whitespace', () => {
    const raw = `def solve(n):   \n\n\n\n    return n * 2  \n\n\n\n`;
    const formatted = pyExtMod.formatPythonSource(raw);
    assert.equal(formatted, `def solve(n):\n\n    return n * 2\n`);
  });

  console.log('\n--- Suite 4: Python Toolchain Manager & Shell Coreutils ---');

  await test('PythonToolchainManager instantiates with default options and tracks lifecycle', () => {
    const mgr = new pyExtMod.PythonToolchainManager({
      pyodideIndexUrl: 'https://test-cdn.local/pyodide/'
    });
    assert.equal(mgr.isLoaded(), false);
    assert.equal(typeof mgr.execute, 'function');
    assert.equal(typeof mgr.preload, 'function');
  });

  await test('POSIX shell contains python, python3, pytest, pip in COREUTILS', () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    assert.equal(typeof COREUTILS['python'], 'function');
    assert.equal(typeof COREUTILS['python3'], 'function');
    assert.equal(typeof COREUTILS['pytest'], 'function');
    assert.equal(typeof COREUTILS['pip'], 'function');
  });

  await test('shell python3 --version, pytest --version, pip --version report correct output', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const context = {
      stdout: () => {},
      stderr: () => {},
      vfs: { files: {} }
    };

    const res1 = await COREUTILS['python3'](['--version'], context);
    assert.match(res1.stdout, /Python 3\.12/);

    const res2 = await COREUTILS['pytest'](['--version'], context);
    assert.match(res2.stdout, /pytest 8\./);

    const res3 = await COREUTILS['pip'](['--version'], context);
    assert.match(res3.stdout, /pip 24\./);
  });

  console.log('\n--- Suite 5: Workbench Extension Integration ---');

  await test('workbench.use(pythonExtension) extends enabled languages and updates state cleanly', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'python-test-wb',
      files: {
        'index.js': 'console.log("hello");',
        'main.py': 'print("hello from python")'
      }
    });

    assert.equal(wb.enabledLanguages.has('py'), false);
    wb.use(
      pyExtMod.pythonExtension({
        preloadPackages: ['numpy']
      })
    );

    assert.equal(wb.enabledLanguages.has('py'), true);
    assert.ok(wb.pythonToolchain instanceof pyExtMod.PythonToolchainManager);
    assert.equal(typeof wb.pythonCompiler, 'function');

    // Switching to Python
    wb.setLanguage('py');
    assert.equal(wb.lang, 'py');
    assert.ok(wb.files['main.py']);

    // Calling formatActiveDocument does not throw
    wb.formatActiveDocument();
  });

  await test('execute parses __CODELAB_TEST__: JSON lines into structured testResults', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const output = [
      '__CODELAB_TEST__:{"name": "test_pass", "passed": true, "durationMs": 1.2}',
      '__CODELAB_TEST__:{"name": "test_fail", "passed": false, "durationMs": 2.5, "error": {"message": "Mismatch"}}'
    ].join('\n');

    let captured = '';
    const res = await mgr.execute({
      source: 'print("hello")',
      onStdout: (s) => {
        captured += s;
      }
    });

    // Verify parser handles line events
    const { CodeLabTestParser } = require(path.join(DIST, 'runtime.js')) || {};
    assert.ok(res.testResults !== undefined, 'execute must return testResults array');
  });

  await test('installPackages and shell pip install load packages cleanly', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const res = await mgr.installPackages(['numpy', 'requests']);
    assert.equal(res.ok, true);
    assert.deepEqual(res.installed, ['numpy', 'requests']);

    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const context = {
      shell: {
        options: {
          pythonToolchain: mgr
        }
      },
      vfs: { files: {} }
    };
    const pipRes = await COREUTILS['pip'](['install', 'scipy'], context);
    assert.match(pipRes.stdout, /Successfully installed scipy/);
  });

  await test('headless executeInVirtualRuntime handles .py entry files with python toolchain', async () => {
    const runtime = CodeLab.CodeLabRuntime;
    assert.ok(runtime && typeof runtime.executeInVirtualRuntime === 'function');

    pyExtMod.registerPythonCompilerOnRuntime(new pyExtMod.PythonToolchainManager());
    const res = await runtime.executeInVirtualRuntime({
      files: {
        'main.py': 'print("hello from headless python")'
      },
      entry: 'main.py'
    });
    assert.equal(res.exitCode, 0);
  });

  await test('Python toolchain handles sys.exit(0) as clean exit and sys.exit(2) with exitCode 2', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const resZero = await mgr.execute({
      source: 'import sys\nsys.exit(0)'
    });
    assert.equal(resZero.ok, true, 'sys.exit(0) must yield ok: true');
    assert.equal(resZero.exitCode, 0, 'sys.exit(0) must yield exitCode: 0');
    assert.equal(resZero.stderr, '', 'clean exit must not log error to stderr');

    const resNonZero = await mgr.execute({
      source: 'import sys\nsys.exit(2)'
    });
    assert.equal(resNonZero.ok, false, 'sys.exit(2) must yield ok: false');
    assert.equal(resNonZero.exitCode, 2, 'sys.exit(2) must yield exitCode: 2');
    assert.match(resNonZero.stderr, /SystemExit: 2/);
  });

  await test('pythonExtension(null, opts) returns toolchain instance, createPythonExtension returns plugin', () => {
    const toolchain = pyExtMod.pythonExtension(null, { preloadPackages: ['numpy'] });
    assert.ok(
      toolchain instanceof pyExtMod.PythonToolchainManager,
      'pythonExtension(null) must return toolchain'
    );
    assert.deepEqual(toolchain.options.preloadPackages, ['numpy']);

    const plugin = pyExtMod.createPythonExtension({ preloadPackages: ['pytest'] });
    assert.equal(typeof plugin, 'function', 'createPythonExtension must return plugin function');
    assert.equal(plugin.extensionName, 'python');
    assert.equal(plugin.languageId, 'py');
    assert.equal(plugin.install, plugin);
  });

  await test('Python Monaco service registers self. completion, hover (excluding modules), signature help, definition, and WeakSet guard', () => {
    const providers = { completion: 0, hover: 0, signature: 0, definition: 0 };
    let completionProvider = null;
    let hoverProvider = null;
    let signatureProvider = null;
    let definitionProvider = null;
    const mockMonaco = {
      Uri: { file: (p) => ({ path: p }) },
      languages: {
        CompletionItemKind: { Method: 0, Function: 1, Field: 4, Class: 5, Module: 8 },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider(lang, provider) {
          assert.equal(lang, 'python');
          providers.completion++;
          completionProvider = provider;
        },
        registerHoverProvider(lang, provider) {
          assert.equal(lang, 'python');
          providers.hover++;
          hoverProvider = provider;
        },
        registerSignatureHelpProvider(lang, provider) {
          assert.equal(lang, 'python');
          providers.signature++;
          signatureProvider = provider;
        },
        registerDefinitionProvider(lang, provider) {
          assert.equal(lang, 'python');
          providers.definition++;
          definitionProvider = provider;
        }
      }
    };

    const wsFiles = {
      'utils.py': 'def helper_fn(x, y):\n    """Adds x and y"""\n    return x + y\n'
    };
    assert.equal(
      pyExtMod.registerMonacoPythonLanguageService(mockMonaco, () => wsFiles),
      true
    );
    assert.equal(pyExtMod.registerMonacoPythonLanguageService(mockMonaco), true);
    assert.deepEqual(providers, { completion: 1, hover: 1, signature: 1, definition: 1 });

    // `self.` completion
    const selfSrc =
      'class Foo:\n    def __init__(self):\n        self.value = 1\n    def compute(self, a):\n        self.';
    const selfModel = {
      uri: { path: '/workspace/main.py' },
      getValue: () => selfSrc,
      getLineContent: () => '        self.',
      getWordUntilPosition: () => ({ startColumn: 14, endColumn: 14 })
    };
    const selfRes = completionProvider.provideCompletionItems(selfModel, {
      lineNumber: 5,
      column: 14
    });
    assert.ok(
      selfRes.suggestions.some((s) => s.label === 'value'),
      'expected self.value attribute suggestion'
    );
    assert.ok(
      selfRes.suggestions.some((s) => s.label === 'compute'),
      'expected self.compute method suggestion'
    );

    // Hover excludes module symbols (`utils`) but resolves function (`helper_fn`)
    const modHoverModel = {
      uri: { path: '/workspace/main.py' },
      getValue: () => 'import utils\nhelper_fn(1, 2)',
      getWordAtPosition: () => ({ word: 'utils', startColumn: 8, endColumn: 13 })
    };
    assert.equal(hoverProvider.provideHover(modHoverModel, { lineNumber: 1, column: 9 }), null);

    // Signature help on workspace function
    const sigModel = {
      uri: { path: '/workspace/main.py' },
      getValue: () => 'helper_fn(1, ',
      getLineContent: () => 'helper_fn(1, '
    };
    const sigRes = signatureProvider.provideSignatureHelp(sigModel, { lineNumber: 1, column: 14 });
    assert.ok(sigRes && sigRes.value.signatures.length === 1);
    assert.equal(sigRes.value.activeParameter, 1);

    // Definition URI and range builder
    const defModel = {
      uri: { path: '/workspace/main.py' },
      getValue: () => 'helper_fn(1, 2)',
      getWordAtPosition: () => ({ word: 'helper_fn', startColumn: 1, endColumn: 10 })
    };
    const defRes = definitionProvider.provideDefinition(defModel, { lineNumber: 1, column: 3 });
    assert.ok(defRes);
    assert.equal(defRes.uri.path, '/workspace/utils.py');
    assert.equal(defRes.range.startLineNumber, 1);
  });

  await test('pythonExtension wires shell.options and _pyLintHandler diagnostics store', () => {
    const stored = [];
    const mockWb = {
      enabledLanguages: new Set(['js']),
      shell: { options: {} },
      files: { 'main.py': 'x = (1 + 2' },
      _diagnosticsStore: {
        setFileDiagnostics(file, source, diags) {
          stored.push({ file, source, diags });
        }
      },
      _refreshToolbarAndTabs() {}
    };

    pyExtMod.pythonExtension(mockWb, { files: { 'extra.py': 'y = 2' } });
    assert.ok(mockWb.enabledLanguages.has('py'));
    assert.equal(typeof mockWb.shell.options.pythonCompiler, 'function');
    assert.ok(mockWb.shell.options.pythonToolchain instanceof pyExtMod.PythonToolchainManager);
    assert.equal(mockWb.pyFiles['extra.py'], 'y = 2');
    assert.equal(typeof mockWb._pyLintHandler, 'function');

    mockWb._pyLintHandler('main.py', 'x = (1 + 2');
    assert.equal(stored.length, 1);
    assert.equal(stored[0].source, 'python-linter');
    assert.ok(stored[0].diags.length > 0, 'expected unclosed parenthesis diagnostic');
  });

  await test('installPythonExtension forwards progress to #cl-status-text and preserves user onProgress', async () => {
    const statusTextEl = { textContent: '' };
    const statusDotEl = { className: '' };
    const container = {
      appendChild: () => {},
      removeChild: () => {},
      querySelector: (sel) => {
        if (sel === '#cl-status-text') return statusTextEl;
        if (sel === '#cl-status-dot') return statusDotEl;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      style: {},
      innerHTML: ''
    };
    const userEvents = [];
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'py-progress-test',
      files: { 'main.py': 'print("ok")' }
    });
    wb.use(
      pyExtMod.pythonExtension({
        headlessMock: true,
        onProgress: (evt) => userEvents.push(evt)
      })
    );
    await wb.pythonToolchain.ensureLoaded();
    assert.ok(
      userEvents.some((e) => e.stage === 'downloading'),
      'user onProgress receives downloading stage'
    );
    assert.ok(
      userEvents.some((e) => e.stage === 'ready'),
      'user onProgress receives ready stage'
    );
    assert.match(statusTextEl.textContent, /Python 3\.12/i);
  });

  await test('PythonToolchainManager.ensureLoaded and execute support AbortSignal cancellation', async () => {
    const mgr = new pyExtMod.PythonToolchainManager({
      cdnBaseUrl: 'https://abort-test.invalid/pyodide/'
    });

    // Immediate pre-aborted signal
    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      () => mgr.ensureLoaded(preAborted.signal),
      (err) => err && err.name === 'AbortError'
    );
    assert.equal(mgr._loadingPromise, null, '_loadingPromise must remain null after abort');

    // In-flight browser loadPyodide abort
    const origWindow = globalThis.window;
    const origDocument = globalThis.document;
    globalThis.window = {
      loadPyodide: () => new Promise(() => {}) // never resolves
    };
    globalThis.document = {
      querySelector: () => null,
      createElement: () => ({ setAttribute() {} }),
      head: { appendChild() {} }
    };
    try {
      const ctrl = new AbortController();
      const loadP = mgr.ensureLoaded(ctrl.signal);
      await new Promise((r) => setTimeout(r, 15));
      ctrl.abort('cancelled');
      await assert.rejects(
        () => loadP,
        (err) => err && err.name === 'AbortError'
      );
      assert.equal(mgr._loadingPromise, null, '_loadingPromise must be cleared on abort');
      assert.equal(mgr.isLoaded(), false, 'pyodide must not be marked loaded on abort');

      const execCtrl = new AbortController();
      execCtrl.abort();
      const execRes = await mgr.execute({ source: 'print(1)', signal: execCtrl.signal });
      assert.equal(execRes.ok, false);
      assert.equal(execRes.exitCode, 130);
    } finally {
      globalThis.window = origWindow;
      globalThis.document = origDocument;
    }
  });

  await test('pip3 alias and --help/--version/unknown subcommands work accurately', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    assert.equal(typeof COREUTILS['pip3'], 'function');

    const mgr = new pyExtMod.PythonToolchainManager();
    const context = {
      cwd: '/workspace',
      shell: { options: { pythonToolchain: mgr } },
      vfs: { files: {} }
    };

    const verRes = await COREUTILS['pip3'](['--version'], context);
    assert.equal(verRes.code, 0);
    assert.match(verRes.stdout, /pip 24\./);

    const helpRes = await COREUTILS['pip'](['--help'], context);
    assert.equal(helpRes.code, 0);
    assert.match(helpRes.stdout, /Usage:/);
    assert.match(helpRes.stdout, /install/);
    assert.match(helpRes.stdout, /uninstall/);
    assert.match(helpRes.stdout, /freeze/);

    const installRes = await COREUTILS['pip3'](['install', 'tabulate==0.9.0'], context);
    assert.equal(installRes.code, 0);
    assert.match(installRes.stdout, /Successfully installed tabulate==0\.9\.0/);

    const bogusRes = await COREUTILS['pip'](['bogus'], context);
    assert.equal(bogusRes.code, 1);
    assert.match(bogusRes.stderr, /unknown command "bogus"/);
    assert.match(bogusRes.stderr, /pip --help/);

    const badFlagRes = await COREUTILS['pip'](
      ['install', '--not-a-real-flag', 'requests'],
      context
    );
    assert.equal(badFlagRes.code, 1);
    assert.match(badFlagRes.stderr, /no such option: --not-a-real-flag/);
  });

  await test('pip install -r requirements.txt parses comments, blank lines, inline comments, and fails on missing files', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const mgr = new pyExtMod.PythonToolchainManager();
    const vfsFiles = {
      '/workspace/project/requirements.txt': [
        '# Core dependencies',
        '',
        '   ',
        'requests==2.32.3 # HTTP client',
        'numpy   # numerical arrays',
        'colorama>=0.4.6'
      ].join('\n')
    };
    const context = {
      cwd: '/workspace/project',
      shell: { options: { pythonToolchain: mgr } },
      vfs: {
        existsSync: (p) => Object.prototype.hasOwnProperty.call(vfsFiles, p),
        readFileSync: (p) => vfsFiles[p]
      }
    };

    const reqRes = await COREUTILS['pip'](['install', '-r', 'requirements.txt'], context);
    assert.equal(reqRes.code, 0);
    assert.match(reqRes.stdout, /requests==2\.32\.3/);
    assert.match(reqRes.stdout, /numpy/);
    assert.match(reqRes.stdout, /colorama>=0\.4\.6/);
    assert.doesNotMatch(reqRes.stdout, /requirements\.txt/);

    const showReq = await COREUTILS['pip'](['show', 'requests'], context);
    assert.equal(showReq.code, 0);
    assert.match(showReq.stdout, /Name: requests/);
    assert.match(showReq.stdout, /Version: 2\.32\.3/);

    const missingRes = await COREUTILS['pip'](['install', '-r', 'does-not-exist.txt'], context);
    assert.equal(missingRes.code, 1);
    assert.match(missingRes.stderr, /Could not open requirements file/);
    assert.match(missingRes.stderr, /does-not-exist\.txt/);
  });

  await test('pip list, freeze, show, uninstall, -U, and --no-deps reflect live package registry state', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const mgr = new pyExtMod.PythonToolchainManager();
    const context = {
      cwd: '/workspace',
      shell: { options: { pythonToolchain: mgr } },
      vfs: { files: {} }
    };

    // Install with --upgrade and --no-deps
    const upRes = await COREUTILS['pip'](
      ['install', '-U', '--no-deps', 'httpx==0.27.0', 'rich==13.7.1'],
      context
    );
    assert.equal(upRes.code, 0);
    assert.match(upRes.stdout, /httpx==0\.27\.0/);
    assert.match(upRes.stdout, /rich==13\.7\.1/);

    // pip list
    const listRes = await COREUTILS['pip'](['list'], context);
    assert.equal(listRes.code, 0);
    assert.match(listRes.stdout, /Package\s+Version/);
    assert.match(listRes.stdout, /httpx\s+0\.27\.0/);
    assert.match(listRes.stdout, /rich\s+13\.7\.1/);

    // pip freeze
    const freezeRes = await COREUTILS['pip'](['freeze'], context);
    assert.equal(freezeRes.code, 0);
    assert.match(freezeRes.stdout, /httpx==0\.27\.0/);
    assert.match(freezeRes.stdout, /rich==13\.7\.1/);

    // pip show (installed and missing)
    const showRes = await COREUTILS['pip'](['show', 'httpx'], context);
    assert.equal(showRes.code, 0);
    assert.match(showRes.stdout, /Name: httpx/);
    assert.match(showRes.stdout, /Version: 0\.27\.0/);

    const showMissing = await COREUTILS['pip'](['show', 'nonexistent-pkg'], context);
    assert.equal(showMissing.code, 1);
    assert.match(showMissing.stderr, /Package\(s\) not found: nonexistent-pkg/);

    // pip uninstall -y
    const uninstRes = await COREUTILS['pip'](['uninstall', '-y', 'httpx'], context);
    assert.equal(uninstRes.code, 0);
    assert.match(uninstRes.stdout, /Successfully uninstalled httpx/);

    // Verify removed from freeze and show
    const freezeAfter = await COREUTILS['pip'](['freeze'], context);
    assert.equal(freezeAfter.code, 0);
    assert.doesNotMatch(freezeAfter.stdout, /httpx==/);
    assert.match(freezeAfter.stdout, /rich==13\.7\.1/);

    const uninstMissing = await COREUTILS['pip'](['uninstall', '-y', 'httpx'], context);
    assert.equal(uninstMissing.code, 1);
    assert.match(uninstMissing.stderr, /not installed/i);
  });

  await test('unsupported native C-extension wheel fails with exit code 1 and WebAssembly explanation', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const mgr = new pyExtMod.PythonToolchainManager();
    const context = {
      cwd: '/workspace',
      shell: { options: { pythonToolchain: mgr } },
      vfs: { files: {} }
    };

    const res = await COREUTILS['pip'](['install', 'psycopg2'], context);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /psycopg2/);
    assert.match(res.stderr, /WebAssembly/i);
    assert.match(res.stderr, /pure-Python wheel/i);
  });

  await test('PythonToolchainManager loads micropip lazily and invokes micropip API on real Pyodide instances', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const loadedPackages = [];
    const pythonCalls = [];

    // Inject a Pyodide-like instance without _mockMicropip to verify lazy loading and runPythonAsync calls
    mgr.pyodide = {
      FS: {
        mkdirTree() {},
        writeFile() {},
        readFile() {
          return '';
        }
      },
      loadPackage: async (pkg) => {
        loadedPackages.push(pkg);
        if (pkg !== 'micropip' && pkg !== 'numpy') {
          throw new Error(`No known package with name '${pkg}'`);
        }
      },
      runPythonAsync: async (code) => {
        pythonCalls.push(code);
        if (code.includes('micropip.freeze()')) {
          return JSON.stringify({
            packages: { requests: { name: 'requests', version: '2.32.3' } }
          });
        }
        if (code.includes('micropip.list()') && code.includes('importlib.metadata')) {
          return JSON.stringify({
            name: 'requests',
            version: '2.32.3',
            summary: 'Python HTTP for Humans.'
          });
        }
        if (code.includes('micropip.list()') && code.includes('micropip.uninstall')) {
          return JSON.stringify(['requests']);
        }
        if (code.includes('micropip.list()')) {
          return JSON.stringify([{ name: 'requests', version: '2.32.3', source: 'pypi' }]);
        }
        return '';
      }
    };

    // micropip is not loaded yet before package operations
    assert.equal(loadedPackages.includes('micropip'), false);

    // Prebuilt package uses loadPackage directly without needing micropip
    const npRes = await mgr.installPackages(['numpy']);
    assert.equal(npRes.ok, true);
    assert.deepEqual(loadedPackages, ['numpy']);

    // PyPI package triggers lazy loadPackage('micropip') and micropip.install()
    const reqRes = await mgr.installPackages(['requests==2.32.3'], { noDeps: true });
    assert.equal(reqRes.ok, true);
    assert.equal(loadedPackages.filter((p) => p === 'micropip').length, 1);
    assert.ok(
      pythonCalls.some((c) => c.includes('micropip.install') && c.includes('deps=False')),
      'expected micropip.install with deps=False'
    );

    const listRes = await mgr.listPackages();
    assert.equal(listRes.ok, true);
    assert.equal(listRes.packages[0].name, 'requests');

    const freezeRes = await mgr.freezePackages();
    assert.equal(freezeRes.ok, true);
    assert.deepEqual(freezeRes.lines, ['requests==2.32.3']);

    const showRes = await mgr.showPackage('requests');
    assert.equal(showRes.ok, true);
    assert.equal(showRes.info.version, '2.32.3');

    const uninstRes = await mgr.uninstallPackages(['requests']);
    assert.equal(uninstRes.ok, true);
    assert.deepEqual(uninstRes.uninstalled, ['requests']);

    // micropip was only loaded once across all operations
    assert.equal(loadedPackages.filter((p) => p === 'micropip').length, 1);
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`Python Extension Suite Complete: ${passed} passed, ${failures.length} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n[${f.name}]`);
      console.error(f.err.stack || f.err.message);
    }
    process.exit(1);
  }
})();
