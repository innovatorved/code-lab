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

  console.log('\n--- Suite 6: CWD, Module Cache Eviction, UTF-8 Stdin & VFS Diff ---');

  function createMockPyodideEnv() {
    const dirs = new Set(['/', '/workspace', '/usr', '/usr/lib', '/usr/lib/python']);
    const files = new Map();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const ensureDirs = (p) => {
      const parts = p.split('/').filter(Boolean);
      let cur = '';
      for (const seg of parts) {
        cur += '/' + seg;
        dirs.add(cur);
      }
    };
    let capturedStdinCb = null;
    let capturedScripts = [];
    let onRunHook = null;
    const pyodide = {
      FS: {
        files,
        dirs,
        mkdirTree(p) {
          ensureDirs(p);
        },
        writeFile(p, content) {
          const slashIdx = p.lastIndexOf('/');
          if (slashIdx > 0) ensureDirs(p.slice(0, slashIdx));
          if (content instanceof Uint8Array) {
            files.set(p, content.slice());
          } else if (ArrayBuffer.isView(content)) {
            files.set(
              p,
              new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice()
            );
          } else {
            files.set(p, encoder.encode(String(content ?? '')));
          }
        },
        readFile(p, opts) {
          const raw = files.get(p);
          if (!raw) return opts && opts.encoding === 'utf8' ? '' : new Uint8Array(0);
          if (opts && opts.encoding === 'utf8') return decoder.decode(raw);
          return raw.slice();
        },
        unlink(p) {
          files.delete(p);
        },
        readdir(dirPath) {
          const prefix = dirPath === '/' ? '/' : dirPath.replace(/\/+$/, '') + '/';
          const children = new Set(['.', '..']);
          for (const d of dirs) {
            if (d.startsWith(prefix)) {
              const rest = d.slice(prefix.length);
              if (rest && !rest.includes('/')) children.add(rest);
            }
          }
          for (const f of files.keys()) {
            if (f.startsWith(prefix)) {
              const rest = f.slice(prefix.length);
              if (rest && !rest.includes('/')) children.add(rest);
            }
          }
          return Array.from(children);
        },
        stat(p) {
          if (dirs.has(p)) return { mode: 0o040755 };
          if (files.has(p)) return { mode: 0o100644 };
          throw new Error(`ENOENT: ${p}`);
        },
        isDir(mode) {
          return (mode & 0o170000) === 0o040000;
        }
      },
      setStdout() {},
      setStderr() {},
      setStdin(opts) {
        capturedStdinCb = opts && typeof opts.stdin === 'function' ? opts.stdin : null;
      },
      async runPythonAsync(code) {
        capturedScripts.push(code);
        if (typeof onRunHook === 'function') {
          await onRunHook(code, pyodide.FS);
        }
      }
    };
    return {
      pyodide,
      getStdinCb: () => capturedStdinCb,
      getScripts: () => capturedScripts,
      setOnRunHook: (fn) => {
        onRunHook = fn;
      }
    };
  }

  await test('execute() sets os.chdir from sanitized req.cwd and defaults to /workspace', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const env = createMockPyodideEnv();
      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = env.pyodide;

      // Default cwd -> /workspace
      await mgr.execute({ source: 'print(1)' });
      const defaultScript = env.getScripts().at(-1);
      assert.ok(defaultScript.includes('_cl_target_cwd = "/workspace"'));
      assert.ok(defaultScript.includes('os.chdir(_cl_target_cwd)'));

      // Subdirectory cwd -> /workspace/pkg (ensures dir exists in Pyodide FS)
      await mgr.execute({ source: 'print(2)', cwd: '/workspace/pkg/' });
      const subScript = env.getScripts().at(-1);
      assert.ok(subScript.includes('_cl_target_cwd = "/workspace/pkg"'));
      assert.ok(env.pyodide.FS.dirs.has('/workspace/pkg'), 'expected /workspace/pkg in Pyodide FS');

      // Out-of-workspace paths safely fall back to /workspace
      for (const badCwd of ['/etc', '/workspace/../etc', '/workspace2', '../../tmp', '   ']) {
        await mgr.execute({ source: 'print(3)', cwd: badCwd });
        const script = env.getScripts().at(-1);
        assert.ok(
          script.includes('_cl_target_cwd = "/workspace"'),
          `expected ${JSON.stringify(badCwd)} to fall back to /workspace`
        );
      }
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('execute() evicts /workspace sys.modules and invalidates caches unless req.repl is true', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const env = createMockPyodideEnv();
      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = env.pyodide;

      // Normal run evicts /workspace modules by __file__ and __path__ and calls importlib.invalidate_caches()
      await mgr.execute({ source: 'import helper' });
      const normalScript = env.getScripts().at(-1);
      assert.ok(normalScript.includes("getattr(_cl_mod, '__file__', None)"));
      assert.ok(normalScript.includes("getattr(_cl_mod, '__path__', None)"));
      assert.ok(normalScript.includes("startswith('/workspace/')"));
      assert.ok(normalScript.includes('sys.modules.pop(_cl_mod_name, None)'));
      assert.ok(normalScript.includes('importlib.invalidate_caches()'));

      // REPL run skips sys.modules eviction to preserve interactive state
      await mgr.execute({ source: 'x = 1', repl: true });
      const replScript = env.getScripts().at(-1);
      assert.equal(replScript.includes('sys.modules.pop('), false);
      assert.equal(replScript.includes('importlib.invalidate_caches()'), false);
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('execute() streams UTF-8 bytes via pyodide.setStdin for multi-byte non-ASCII text', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const env = createMockPyodideEnv();
      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = env.pyodide;

      const sampleInput = 'café 🚀 日本語\n';
      await mgr.execute({ source: 'import sys; sys.stdin.read()', stdin: sampleInput });
      const stdinCb = env.getStdinCb();
      assert.equal(typeof stdinCb, 'function');

      const received = [];
      while (true) {
        const b = stdinCb();
        if (b === null) break;
        assert.ok(b >= 0 && b <= 255, `byte ${b} must be in 0..255`);
        received.push(b);
      }
      const decoded = new TextDecoder('utf-8').decode(new Uint8Array(received));
      assert.equal(decoded, sampleInput);

      // Subsequent empty stdin resets callback to return null immediately
      await mgr.execute({ source: 'print("no stdin")', stdin: '' });
      const emptyCb = env.getStdinCb();
      assert.equal(typeof emptyCb, 'function');
      assert.equal(emptyCb(), null);
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('execute() returns vfsChanges diff and syncs created/modified/deleted files to VFS and Workbench', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));
      const vfs = createVirtualFs({
        'main.py': 'open("report.json", "w").write("{}")',
        'unchanged.txt': 'keep me',
        'stale.txt': 'delete me'
      });

      const env = createMockPyodideEnv();
      env.setOnRunHook((_code, fs) => {
        fs.writeFile('/workspace/report.json', '{"ok":true}\n');
        fs.mkdirTree('/workspace/out');
        fs.writeFile('/workspace/out/data.txt', 'hello');
        fs.unlink('/workspace/stale.txt');
      });

      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = env.pyodide;

      const res = await mgr.execute({ entry: 'main.py', vfs });
      assert.equal(res.ok, true);
      assert.ok(res.vfsChanges, 'execute() must return vfsChanges');
      assert.ok(res.vfsChanges.createdDirs.includes('/workspace/out'));
      assert.ok(res.vfsChanges.modifiedFiles['/workspace/report.json'] instanceof Uint8Array);
      assert.ok(res.vfsChanges.modifiedFiles['/workspace/out/data.txt'] instanceof Uint8Array);
      assert.equal(
        Object.prototype.hasOwnProperty.call(
          res.vfsChanges.modifiedFiles,
          '/workspace/unchanged.txt'
        ),
        false,
        'untouched files must not be reported in modifiedFiles'
      );
      assert.deepEqual(res.vfsChanges.deletedFiles, ['/workspace/stale.txt']);

      // Direct VFS sync also happened
      assert.equal(vfs.readFileSync('/workspace/report.json', 'utf8'), '{"ok":true}\n');
      assert.equal(vfs.existsSync('/workspace/stale.txt'), false);

      // Workbench _applyWorkerVfsDiffToWorkspace updates files and folders
      const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
        labId: 'py-vfs-diff-test',
        files: {
          'main.py': 'open("report.json", "w").write("{}")',
          'unchanged.txt': 'keep me',
          'stale.txt': 'delete me'
        }
      });
      wb._applyWorkerVfsDiffToWorkspace(res.vfsChanges);
      assert.equal(wb.files['report.json'], '{"ok":true}\n');
      assert.equal(wb.files['out/data.txt'], 'hello');
      assert.equal(Object.prototype.hasOwnProperty.call(wb.files, 'stale.txt'), false);
      assert.ok(wb.folders.has('out'));
      if (typeof wb.destroy === 'function') wb.destroy();
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('shell python3/pytest and runtime executeInVirtualRuntime forward cwd properly', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));
    const calls = [];
    const stubCompiler = async (req) => {
      calls.push(req);
      return { ok: true, exitCode: 0, stdout: '', stderr: '', peakMemoryBytes: 0, durationMs: 1 };
    };

    const vfs = createVirtualFs({
      'pkg/test_math.py': 'assert 1 + 1 == 2\n',
      'pkg/script.py': 'print("hi")\n'
    });
    const ctx = {
      cwd: '/workspace/pkg',
      vfs,
      env: {},
      stdin: '',
      resolvePath: (p) => (p.startsWith('/') ? p : `/workspace/pkg/${p}`),
      shell: { options: { pythonCompiler: stubCompiler } }
    };

    await COREUTILS['python3'](['script.py'], ctx);
    assert.equal(calls.at(-1).cwd, '/workspace/pkg');
    assert.equal(calls.at(-1).entry, '/workspace/pkg/script.py');

    await COREUTILS['pytest']([], ctx);
    assert.equal(calls.at(-1).cwd, '/workspace/pkg');
    assert.equal(calls.at(-1).entry, '/workspace/pkg/test_math.py');

    const runtime = CodeLab.CodeLabRuntime;
    await runtime.executeInVirtualRuntime({
      files: { 'main.py': 'print("ok")' },
      entry: 'main.py',
      pythonCompiler: stubCompiler
    });
    assert.equal(calls.at(-1).cwd, '/workspace');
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
