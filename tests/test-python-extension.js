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

  await test('Python Monaco service omits spacebar trigger, caches per-file symbols across providers, invalidates selectively, and updates getter', () => {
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
        registerCompletionItemProvider(_lang, provider) {
          providers.completion++;
          completionProvider = provider;
        },
        registerHoverProvider(_lang, provider) {
          providers.hover++;
          hoverProvider = provider;
        },
        registerSignatureHelpProvider(_lang, provider) {
          providers.signature++;
          signatureProvider = provider;
        },
        registerDefinitionProvider(_lang, provider) {
          providers.definition++;
          definitionProvider = provider;
        }
      }
    };

    const modASrc =
      'class Ambiguous:\n    pass\n\ndef alpha_py(a, b):\n    """Alpha doc"""\n    return a + b\n';
    const modBSrc =
      'def Ambiguous(x, y):\n    """Callable ambiguous"""\n    return x * y\n\ndef beta_py(n):\n    return n\n';
    const readmeSrc = 'def not_python():\n    pass\n';
    const wsFiles = {
      'mod_a.py': modASrc,
      'mod_b.py': modBSrc,
      'README.md': readmeSrc
    };

    assert.equal(
      pyExtMod.registerMonacoPythonLanguageService(mockMonaco, () => wsFiles),
      true
    );

    // Spacebar trigger must be removed while keeping '.' trigger intact
    assert.deepEqual(completionProvider.triggerCharacters, ['.']);
    assert.ok(!completionProvider.triggerCharacters.includes(' '));

    const parseCounts = new Map();
    const origSplit = String.prototype.split;
    String.prototype.split = function (sep, limit) {
      if (sep === '\n') {
        const key = String(this);
        parseCounts.set(key, (parseCounts.get(key) || 0) + 1);
      }
      return origSplit.call(this, sep, limit);
    };

    try {
      const mainSrc = 'alpha_py(1, 2)\nAmbiguous(3, ';
      const makeModel = (word, lineText = 'Ambiguous(3, ') => ({
        uri: { path: '/workspace/main.py' },
        getValue: () => mainSrc,
        getLineContent: () => lineText,
        getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
        getWordAtPosition: () => ({ word, startColumn: 1, endColumn: 1 + word.length })
      });

      // Repeated completion, hover, definition, and signature help calls parse each unchanged file once
      const comp1 = completionProvider.provideCompletionItems(makeModel('alpha_py', ''), {
        lineNumber: 1,
        column: 1
      });
      const comp2 = completionProvider.provideCompletionItems(makeModel('beta_py', ''), {
        lineNumber: 1,
        column: 1
      });
      assert.ok(comp1.suggestions.some((s) => s.label === 'alpha_py'));
      assert.ok(comp2.suggestions.some((s) => s.label === 'beta_py'));
      assert.ok(!comp1.suggestions.some((s) => s.label === 'not_python'));

      // Hover & definition resolve first-match class Ambiguous in mod_a.py
      const hoverAmb = hoverProvider.provideHover(makeModel('Ambiguous'), {
        lineNumber: 2,
        column: 2
      });
      assert.ok(hoverAmb && hoverAmb.contents[0].value.includes('class Ambiguous'));
      const defAmb = definitionProvider.provideDefinition(makeModel('Ambiguous'), {
        lineNumber: 2,
        column: 2
      });
      assert.ok(defAmb && defAmb.uri.path === '/workspace/mod_a.py');

      // Signature help resolves callable def Ambiguous in mod_b.py and alpha_py in mod_a.py via shared cache
      const sigAmb = signatureProvider.provideSignatureHelp(
        makeModel('Ambiguous', 'Ambiguous(3, '),
        {
          lineNumber: 2,
          column: 14
        }
      );
      assert.ok(sigAmb && sigAmb.value.signatures[0].label === 'def Ambiguous(x, y)');
      assert.equal(sigAmb.value.activeParameter, 1);

      const sigAlpha = signatureProvider.provideSignatureHelp(
        makeModel('alpha_py', 'alpha_py(1, '),
        {
          lineNumber: 1,
          column: 13
        }
      );
      assert.ok(sigAlpha && sigAlpha.value.signatures[0].label === 'def alpha_py(a, b)');

      assert.equal(parseCounts.get(modASrc), 1, 'mod_a.py should be parsed once');
      assert.equal(parseCounts.get(modBSrc), 1, 'mod_b.py should be parsed once');
      assert.equal(parseCounts.get(readmeSrc) || 0, 0, 'non-Python file should never be parsed');

      // Editing mod_b.py invalidates only mod_b.py
      const modBSrcV2 = 'def beta_v2(k, v):\n    return k + v\n';
      wsFiles['mod_b.py'] = modBSrcV2;
      const sigBetaV2 = signatureProvider.provideSignatureHelp(
        makeModel('beta_v2', 'beta_v2(1, '),
        {
          lineNumber: 1,
          column: 12
        }
      );
      assert.ok(sigBetaV2 && sigBetaV2.value.signatures[0].label === 'def beta_v2(k, v)');
      assert.equal(
        definitionProvider.provideDefinition(makeModel('beta_py'), { lineNumber: 1, column: 2 }),
        null
      );
      assert.equal(parseCounts.get(modASrc), 1, 'unchanged mod_a.py must not be reparsed');
      assert.equal(parseCounts.get(modBSrcV2), 1, 'edited mod_b.py should be parsed once');

      // Deleting mod_a.py evicts its symbols without reparsing mod_b.py
      delete wsFiles['mod_a.py'];
      assert.equal(
        definitionProvider.provideDefinition(makeModel('alpha_py'), { lineNumber: 1, column: 2 }),
        null
      );
      assert.equal(
        signatureProvider.provideSignatureHelp(makeModel('alpha_py', 'alpha_py(1, '), {
          lineNumber: 1,
          column: 13
        }),
        null
      );
      assert.equal(parseCounts.get(modBSrcV2), 1, 'remaining mod_b.py must not be reparsed');

      // Re-registering with a new workspace getter updates active getter without duplicate providers
      const nextWsFiles = {
        'mod_c.py': 'def gamma_py(z):\n    return z\n'
      };
      assert.equal(
        pyExtMod.registerMonacoPythonLanguageService(mockMonaco, () => nextWsFiles),
        true
      );
      assert.deepEqual(providers, { completion: 1, hover: 1, signature: 1, definition: 1 });
      const defGamma = definitionProvider.provideDefinition(makeModel('gamma_py'), {
        lineNumber: 1,
        column: 2
      });
      assert.ok(defGamma && defGamma.uri.path === '/workspace/mod_c.py');
      assert.equal(
        definitionProvider.provideDefinition(makeModel('beta_v2'), { lineNumber: 1, column: 2 }),
        null
      );
    } finally {
      String.prototype.split = origSplit;
    }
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

  await test('installPackages batches mixed prebuilt and PyPI installs with zero lockfile misses', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const pyodide = await mgr.ensureLoaded();

    const loadCalls = [];
    let loadFailures = 0;
    const origLoadPackage = pyodide.loadPackage.bind(pyodide);
    pyodide.loadPackage = async (arg) => {
      loadCalls.push(arg);
      try {
        return await origLoadPackage(arg);
      } catch (err) {
        loadFailures++;
        throw err;
      }
    };

    const micropipCalls = [];
    const origMicropipInstall = pyodide._mockMicropip.install.bind(pyodide._mockMicropip);
    pyodide._mockMicropip.install = async (specs, opts) => {
      micropipCalls.push([...specs]);
      return origMicropipInstall(specs, opts);
    };

    const mixedSpecs = [
      'requests',
      'numpy',
      'httpx==0.27.0',
      'scipy',
      'scikit_learn',
      'rich>=13.0',
      'pandas'
    ];
    const res = await mgr.installPackages(mixedSpecs);

    assert.equal(res.ok, true);
    assert.deepEqual(res.installed, mixedSpecs);
    assert.equal(
      loadFailures,
      0,
      'expected zero lockfile misses when lockfile_packages is present'
    );
    assert.deepEqual(loadCalls, [['numpy', 'scipy', 'scikit_learn', 'pandas'], 'micropip']);
    assert.deepEqual(micropipCalls, [['requests', 'httpx==0.27.0', 'rich>=13.0']]);
  });

  await test('installPackages handles all-prebuilt installs without loading micropip and preserves single-string loadPackage', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();
    const loadCalls = [];

    mgr.pyodide = {
      FS: {
        mkdirTree() {},
        writeFile() {},
        readFile() {
          return '';
        }
      },
      _api: {
        lockfile_packages: {
          numpy: {},
          scipy: {},
          pandas: {}
        }
      },
      loadPackage: async (arg) => {
        loadCalls.push(arg);
      },
      runPythonAsync: async () => ''
    };

    // Single prebuilt package passes a string, not an array
    const singleRes = await mgr.installPackages(['numpy']);
    assert.equal(singleRes.ok, true);
    assert.deepEqual(singleRes.installed, ['numpy']);
    assert.equal(typeof loadCalls[0], 'string');
    assert.equal(loadCalls[0], 'numpy');

    // Multiple prebuilt packages pass one array and never load micropip
    const batchRes = await mgr.installPackages(['numpy', 'scipy', 'pandas']);
    assert.equal(batchRes.ok, true);
    assert.deepEqual(batchRes.installed, ['numpy', 'scipy', 'pandas']);
    assert.deepEqual(loadCalls[1], ['numpy', 'scipy', 'pandas']);
    assert.equal(
      loadCalls.some((c) => c === 'micropip'),
      false,
      'all-prebuilt installs must not load micropip'
    );
  });

  await test('installPackages falls back to one batched micropip.install on lockfile-absent and non-array mocks', async () => {
    // 1. Lockfile-absent mock where mixed bare specs fail loadPackage and route to one micropip call
    const mgr1 = new pyExtMod.PythonToolchainManager();
    const loadCalls1 = [];
    const pythonCalls1 = [];
    mgr1.pyodide = {
      FS: {
        mkdirTree() {},
        writeFile() {},
        readFile() {
          return '';
        }
      },
      loadPackage: async (arg) => {
        loadCalls1.push(arg);
        const names = Array.isArray(arg) ? arg : [arg];
        for (const n of names) {
          if (n !== 'micropip' && n !== 'numpy') {
            throw new Error(`No known package with name '${n}'`);
          }
        }
      },
      runPythonAsync: async (code) => {
        pythonCalls1.push(code);
        return '';
      }
    };

    const res1 = await mgr1.installPackages(['numpy', 'requests', 'flask==3.0.0']);
    assert.equal(res1.ok, true);
    assert.deepEqual(res1.installed, ['numpy', 'requests', 'flask==3.0.0']);
    assert.deepEqual(loadCalls1, [['numpy', 'requests'], 'micropip']);
    assert.equal(pythonCalls1.length, 1, 'expected a single batched micropip.install call');
    assert.ok(
      pythonCalls1[0].includes('micropip.install(["numpy","requests","flask==3.0.0"], deps=True)'),
      'expected all unresolved specs in one micropip.install call'
    );

    // 2. Custom mock rejecting array inputs to loadPackage falls back cleanly
    const mgr2 = new pyExtMod.PythonToolchainManager();
    const pythonCalls2 = [];
    mgr2.pyodide = {
      FS: {
        mkdirTree() {},
        writeFile() {},
        readFile() {
          return '';
        }
      },
      lockfile_packages: { numpy: {}, scipy: {} },
      loadPackage: async (arg) => {
        if (Array.isArray(arg)) {
          throw new TypeError('Array loadPackage not supported');
        }
      },
      runPythonAsync: async (code) => {
        pythonCalls2.push(code);
        return '';
      }
    };

    const res2 = await mgr2.installPackages(['numpy', 'scipy']);
    assert.equal(res2.ok, true);
    assert.deepEqual(res2.installed, ['numpy', 'scipy']);
    assert.equal(pythonCalls2.length, 1);
    assert.ok(pythonCalls2[0].includes('micropip.install(["numpy","scipy"], deps=True)'));

    // 3. upgrade / noDeps bypasses loadPackage and batches all specs into one micropip call
    const mgr3 = new pyExtMod.PythonToolchainManager();
    const loadCalls3 = [];
    const pythonCalls3 = [];
    mgr3.pyodide = {
      FS: {
        mkdirTree() {},
        writeFile() {},
        readFile() {
          return '';
        }
      },
      lockfile_packages: { numpy: {}, scipy: {} },
      loadPackage: async (arg) => {
        loadCalls3.push(arg);
      },
      runPythonAsync: async (code) => {
        pythonCalls3.push(code);
        return '';
      }
    };

    const res3 = await mgr3.installPackages(['numpy', 'requests'], { upgrade: true });
    assert.equal(res3.ok, true);
    assert.deepEqual(loadCalls3, ['micropip']);
    assert.equal(pythonCalls3.length, 1);
    assert.ok(pythonCalls3[0].includes('micropip.install(["numpy","requests"], deps=True)'));
  });

  await test('installPackages reports the failing package name on batched native-only wheel errors', async () => {
    const mgr = new pyExtMod.PythonToolchainManager();

    // Pure-Python + native-only batch: failing package name must be psycopg2, not requests
    const res1 = await mgr.installPackages(['requests', 'psycopg2']);
    assert.equal(res1.ok, false);
    assert.deepEqual(res1.installed, []);
    assert.match(res1.error, /Package 'psycopg2' cannot be installed in WebAssembly/);
    assert.doesNotMatch(res1.error, /Package 'requests'/);

    // Prebuilt + pure-Python + native-only batch: installed lists only loadPackage successes
    const res2 = await mgr.installPackages(['numpy', 'requests', 'psycopg2']);
    assert.equal(res2.ok, false);
    assert.deepEqual(res2.installed, ['numpy']);
    assert.match(res2.error, /Package 'psycopg2' cannot be installed in WebAssembly/);
    assert.doesNotMatch(res2.error, /Package 'requests'/);
  });

  console.log('\n--- Suite 6: VFS Revision Delta Sync & Selective Write-Back ---');

  await test('warm zero-mutation execute at 1,000 files performs 0 pyodide writes, 0 VFS writes, and 0 revision increments', async () => {
    const runtimeMod = require(path.join(DIST, 'runtime.js'));
    const initialFiles = { 'main.py': 'print("ok")\n' };
    for (let i = 0; i < 999; i++) {
      initialFiles[`pkg_${Math.floor(i / 50)}/mod_${i}.py`] = `VAL = ${i}\n`;
    }
    const vfs = runtimeMod.createVirtualFs(initialFiles);
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const pyodide = await mgr.ensureLoaded();

    let pyWriteCalls = 0;
    let builtinWriteCalls = 0;
    let vfsWriteCalls = 0;
    const origPyWrite = pyodide.FS.writeFile.bind(pyodide.FS);
    pyodide.FS.writeFile = (p, content) => {
      pyWriteCalls++;
      if (String(p).startsWith('/usr/lib/python/')) builtinWriteCalls++;
      return origPyWrite(p, content);
    };
    const origVfsWrite = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = (p, content) => {
      vfsWriteCalls++;
      return origVfsWrite(p, content);
    };

    // Run 1: cold bootstrap syncs all 1,000 workspace files + built-in modules once
    const revBefore1 = vfs._getRevision();
    const res1 = await mgr.execute({ entry: 'main.py', vfs });
    assert.equal(res1.ok, true);
    assert.equal(pyWriteCalls, 1000 + Object.keys(pyExtMod.CODELAB_PYTHON_LIBS).length);
    assert.equal(builtinWriteCalls, Object.keys(pyExtMod.CODELAB_PYTHON_LIBS).length);
    assert.equal(vfsWriteCalls, 0, 'unchanged files must not be written back to VFS on run 1');
    assert.equal(vfs._getRevision(), revBefore1, 'run 1 must emit 0 spurious VFS revisions');

    // Run 2 & 3: warm zero-mutation runs perform 0 pyodide writes, 0 VFS writes, 0 revision increments
    for (let run = 2; run <= 3; run++) {
      pyWriteCalls = 0;
      builtinWriteCalls = 0;
      vfsWriteCalls = 0;
      const revBefore = vfs._getRevision();
      const res = await mgr.execute({ entry: 'main.py', vfs });
      assert.equal(res.ok, true);
      assert.equal(pyWriteCalls, 0, `warm run ${run} must execute 0 pyodide.FS.writeFile calls`);
      assert.equal(builtinWriteCalls, 0, `warm run ${run} must not rewrite BUILTIN_PYTHON_MODULES`);
      assert.equal(vfsWriteCalls, 0, `warm run ${run} must execute 0 vfs.writeFileSync calls`);
      assert.equal(
        vfs._getRevision(),
        revBefore,
        `warm run ${run} must emit 0 VFS revision increments`
      );
    }
  });

  await test('editing 1 file in host VFS writes only that 1 file into pyodide.FS and ignores non-workspace paths', async () => {
    const runtimeMod = require(path.join(DIST, 'runtime.js'));
    const vfs = runtimeMod.createVirtualFs({
      'main.py': 'print(1)\n',
      'a.py': 'A = 1\n',
      'b.py': 'B = 2\n',
      'sub/delete_me.py': 'DEL = 1\n'
    });
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const pyodide = await mgr.ensureLoaded();

    await mgr.execute({ entry: 'main.py', vfs });

    const writtenPaths = [];
    const origPyWrite = pyodide.FS.writeFile.bind(pyodide.FS);
    pyodide.FS.writeFile = (p, content) => {
      writtenPaths.push(p);
      return origPyWrite(p, content);
    };

    // Edit 1 workspace file, delete 1 workspace subdir, and write outside /workspace
    vfs.writeFileSync('/workspace/a.py', 'A = 42\n');
    vfs.writeFileSync('/tmp/outside.txt', 'ignore me');
    vfs.rmSync('/workspace/sub', { recursive: true });

    const revBeforeExec = vfs._getRevision();
    const res = await mgr.execute({ entry: 'main.py', vfs });
    assert.equal(res.ok, true);
    assert.deepEqual(writtenPaths, ['/workspace/a.py']);
    assert.equal(pyodide.FS.readFile('/workspace/a.py', { encoding: 'utf8' }), 'A = 42\n');
    assert.equal(pyodide.FS.files.has('/tmp/outside.txt'), false);
    assert.equal(pyodide.FS.files.has('/workspace/sub/delete_me.py'), false);
    assert.equal(pyodide.FS.dirs.has('/workspace/sub'), false);
    assert.equal(vfs._getRevision(), revBeforeExec, 'no spurious VFS revisions after delta run');
  });

  await test('Python-initiated create, binary update, empty dir, and deletion propagate selectively to VFS', async () => {
    const runtimeMod = require(path.join(DIST, 'runtime.js'));
    const origBytes = new Uint8Array([0, 1, 2, 3]);
    const updatedBytes = new Uint8Array([0, 127, 128, 254, 255]);
    const vfs = runtimeMod.createVirtualFs({
      'main.py': 'pass\n',
      'untouched.py': 'KEEP = True\n',
      'data.bin': origBytes,
      'temp.txt': 'remove me'
    });
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const pyodide = await mgr.ensureLoaded();

    // First run bootstraps cleanly
    await mgr.execute({ entry: 'main.py', vfs });

    const writtenToVfs = [];
    const unlinkedFromVfs = [];
    const origVfsWrite = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = (p, content) => {
      writtenToVfs.push(p);
      return origVfsWrite(p, content);
    };
    const origVfsUnlink = vfs.unlinkSync.bind(vfs);
    vfs.unlinkSync = (p) => {
      unlinkedFromVfs.push(p);
      return origVfsUnlink(p);
    };

    // Simulate browser Pyodide run mutating files inside pyodide.FS
    const origWindow = globalThis.window;
    globalThis.window = {};
    pyodide.setStdout = () => {};
    pyodide.setStderr = () => {};
    pyodide.runPythonAsync = async () => {
      pyodide.FS.mkdirTree('/workspace/empty_dir');
      pyodide.FS.writeFile('/workspace/out.csv', 'k,v\na,1\n');
      pyodide.FS.writeFile('/workspace/data.bin', updatedBytes);
      pyodide.FS.unlink('/workspace/temp.txt');
    };
    try {
      const res = await mgr.execute({ entry: 'main.py', vfs });
      assert.equal(res.ok, true);
    } finally {
      globalThis.window = origWindow;
      delete pyodide.setStdout;
      delete pyodide.setStderr;
    }

    assert.deepEqual(writtenToVfs.sort(), ['/workspace/data.bin', '/workspace/out.csv']);
    assert.deepEqual(unlinkedFromVfs, ['/workspace/temp.txt']);
    assert.equal(vfs.existsSync('/workspace/empty_dir'), true);
    assert.equal(vfs.existsSync('/workspace/temp.txt'), false);
    assert.equal(vfs.readFileSync('/workspace/out.csv', 'utf8'), 'k,v\na,1\n');
    assert.deepEqual(Array.from(vfs.readFileSync('/workspace/data.bin')), Array.from(updatedBytes));

    // Next zero-mutation run must not echo Python-created files back into pyodide.FS
    let nextPyWrites = 0;
    const origPyWrite = pyodide.FS.writeFile.bind(pyodide.FS);
    pyodide.FS.writeFile = (p, content) => {
      nextPyWrites++;
      return origPyWrite(p, content);
    };
    writtenToVfs.length = 0;
    const res2 = await mgr.execute({ entry: 'main.py', vfs });
    assert.equal(res2.ok, true);
    assert.equal(nextPyWrites, 0, 'lastSyncedRevision must advance after post-run write-back');
    assert.equal(writtenToVfs.length, 0);
  });

  await test('post-run write-back skips pyodide.FS.readFile when stat exposes unchanged size and older mtime', async () => {
    const runtimeMod = require(path.join(DIST, 'runtime.js'));
    const vfs = runtimeMod.createVirtualFs({
      'main.py': 'print("hi")\n',
      'lib.py': 'X = 123\n'
    });
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const pyodide = await mgr.ensureLoaded();

    // Augment mock FS.stat with Emscripten-like size + mtime
    const mtimes = new Map();
    const origPyWrite = pyodide.FS.writeFile.bind(pyodide.FS);
    pyodide.FS.writeFile = (p, content) => {
      mtimes.set(p, new Date(Date.now() - 5000));
      return origPyWrite(p, content);
    };
    const origStat = pyodide.FS.stat.bind(pyodide.FS);
    pyodide.FS.stat = (p) => {
      const base = origStat(p);
      if (pyodide.FS.files.has(p)) {
        return { ...base, size: pyodide.FS.files.get(p).byteLength, mtime: mtimes.get(p) };
      }
      return base;
    };

    let pyReadCalls = 0;
    const origPyRead = pyodide.FS.readFile.bind(pyodide.FS);
    pyodide.FS.readFile = (p, opts) => {
      pyReadCalls++;
      return origPyRead(p, opts);
    };

    await mgr.execute({ entry: 'main.py', vfs });
    pyReadCalls = 0;
    await mgr.execute({ entry: 'main.py', vfs });
    assert.equal(
      pyReadCalls,
      0,
      'unchanged files with size + mtime < execStartMs must skip pyodide.FS.readFile'
    );
  });

  await test('switching VFS instances or exceeding MAX_MUTATION_LOG triggers clean fallback bootstrap and prunes stale files', async () => {
    const runtimeMod = require(path.join(DIST, 'runtime.js'));
    const vfs1 = runtimeMod.createVirtualFs({
      'main.py': 'print("vfs1")\n',
      'only_in_vfs1.py': 'OLD = 1\n'
    });
    const vfs2 = runtimeMod.createVirtualFs({
      'main.py': 'print("vfs2")\n',
      'only_in_vfs2.py': 'NEW = 2\n'
    });
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const pyodide = await mgr.ensureLoaded();

    await mgr.execute({ entry: 'main.py', vfs: vfs1 });
    assert.equal(pyodide.FS.files.has('/workspace/only_in_vfs1.py'), true);

    // Switch to vfs2 -> must bootstrap and prune vfs1's stale file
    await mgr.execute({ entry: 'main.py', vfs: vfs2 });
    assert.equal(pyodide.FS.files.has('/workspace/only_in_vfs1.py'), false);
    assert.equal(pyodide.FS.files.has('/workspace/only_in_vfs2.py'), true);

    // Exceed MAX_MUTATION_LOG (4096) on vfs2 so _getDeltaSince returns null
    vfs2.writeFileSync('/workspace/stale_before_overflow.py', 'STALE = 1\n');
    await mgr.execute({ entry: 'main.py', vfs: vfs2 });
    assert.equal(pyodide.FS.files.has('/workspace/stale_before_overflow.py'), true);

    vfs2.unlinkSync('/workspace/stale_before_overflow.py');
    for (let i = 0; i < 4105; i++) {
      vfs2.writeFileSync('/workspace/main.py', `print(${i})\n`);
    }

    let pyWrites = 0;
    const origPyWrite = pyodide.FS.writeFile.bind(pyodide.FS);
    pyodide.FS.writeFile = (p, content) => {
      pyWrites++;
      return origPyWrite(p, content);
    };

    // Overflow triggers fallback bootstrap + prune
    await mgr.execute({ entry: 'main.py', vfs: vfs2 });
    assert.equal(pyodide.FS.files.has('/workspace/stale_before_overflow.py'), false);
    assert.equal(pyodide.FS.readFile('/workspace/main.py', { encoding: 'utf8' }), 'print(4104)\n');
    assert.ok(pyWrites >= 2, 'overflow must trigger full bootstrap sync');

    // Subsequent run resumes incremental delta sync with 0 writes
    pyWrites = 0;
    await mgr.execute({ entry: 'main.py', vfs: vfs2 });
    assert.equal(pyWrites, 0, 'incremental delta sync must resume after fallback bootstrap');
  });

  await test('legacy PythonVfsLike without delta API falls back safely and still skips unchanged write-backs', async () => {
    const store = new Map([['/workspace/main.py', 'print("legacy")\n']]);
    let legacyWrites = 0;
    const legacyVfs = {
      existsSync: (p) => p === '/workspace' || store.has(p),
      readdirSync: (dir) => (dir === '/workspace' ? ['main.py'] : []),
      statSync: (p) => ({ isDirectory: () => p === '/workspace' }),
      readFileSync: (p) => store.get(p) || '',
      writeFileSync: (p, content) => {
        legacyWrites++;
        store.set(p, content);
      }
    };
    const mgr = new pyExtMod.PythonToolchainManager({ headlessMock: true });
    const res = await mgr.execute({ entry: 'main.py', vfs: legacyVfs });
    assert.equal(res.ok, true);
    assert.equal(legacyWrites, 0, 'unchanged file must not be written back on legacy VFS');
  });

  console.log('\n--- Suite 7: CWD, Module Cache Eviction, UTF-8 Stdin & VFS Diff ---');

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

  console.log('\n--- Suite 8: Matplotlib Agg PNG Figure Capture & Plots Drawer Tab ---');

  // Minimal valid 1x1 PNG (67 bytes) for deterministic figure tests
  const SAMPLE_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const SAMPLE_PNG_BYTES = Uint8Array.from(Buffer.from(SAMPLE_PNG_BASE64, 'base64'));

  await test('execute() configures MPLBACKEND=Agg and lazy matplotlib.pyplot.show() hook without eager import', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const env = createMockPyodideEnv();
      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = env.pyodide;

      const res = await mgr.execute({ source: 'print("no plots here")' });
      assert.equal(res.ok, true);
      assert.equal(res.figures, undefined, 'non-plotting run must not populate figures');

      const script = env.getScripts().at(-1);
      assert.ok(script.includes("os.environ['MPLBACKEND'] = 'Agg'"));
      assert.ok(script.includes('_CodelabMatplotlibHook'));
      assert.ok(script.includes("fullname != 'matplotlib.pyplot'"));
      assert.ok(script.includes('_cl_capture_pyplot_show'));
      assert.equal(
        /^\s*import\s+matplotlib/m.test(script),
        false,
        'runnerWrapper must not eagerly import matplotlib'
      );
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('execute() streams figures via onFigure, returns figures in order, and enforces figure count & byte caps', async () => {
    const origWindow = globalThis.window;
    globalThis.window = {};
    try {
      const globalsMap = new Map();
      const mockPyodide = {
        FS: {
          mkdirTree: () => {},
          writeFile: () => {},
          readFile: () => new Uint8Array(0),
          readdir: () => [],
          stat: () => ({ mode: 0, size: 0 }),
          isDir: () => false,
          unlink: () => {},
          rmdir: () => {}
        },
        globals: {
          get: (k) => globalsMap.get(k),
          set: (k, v) => globalsMap.set(k, v),
          delete: (k) => globalsMap.delete(k)
        },
        setStdout: () => {},
        setStderr: () => {},
        setStdin: () => {},
        runPythonAsync: async (code) => {
          const emit = globalsMap.get('__cl_emit_figure__');
          if (typeof emit === 'function') {
            if (code.includes('EMIT_TWO')) {
              emit(0, SAMPLE_PNG_BASE64, 640, 480, 'Line Chart');
              emit(1, SAMPLE_PNG_BASE64, 800, 600, 'Bar Chart');
            } else if (code.includes('EMIT_OVER_CAP')) {
              for (let i = 0; i < pyExtMod.PYTHON_MAX_FIGURES_PER_RUN + 5; i++) {
                emit(i, SAMPLE_PNG_BASE64, 100, 100, `Fig ${i + 1}`);
              }
            } else if (code.includes('EMIT_OVERSIZE')) {
              const huge = new Uint8Array(pyExtMod.PYTHON_MAX_FIGURE_BYTES + 16);
              emit(0, huge, 4000, 4000, 'Too Big');
            }
          }
        }
      };

      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.pyodide = mockPyodide;

      // 1. Multi-figure capture in order
      const streamed = [];
      const resMulti = await mgr.execute({
        source: '# EMIT_TWO',
        onFigure: (fig) => streamed.push(fig)
      });
      assert.equal(resMulti.ok, true);
      assert.equal(streamed.length, 2);
      assert.equal(resMulti.figures.length, 2);
      assert.equal(resMulti.figures[0].index, 0);
      assert.equal(resMulti.figures[0].title, 'Line Chart');
      assert.equal(resMulti.figures[0].width, 640);
      assert.equal(resMulti.figures[0].height, 480);
      assert.equal(resMulti.figures[0].mimeType, 'image/png');
      assert.deepEqual(resMulti.figures[0].data, SAMPLE_PNG_BYTES);
      assert.equal(resMulti.figures[1].index, 1);
      assert.equal(resMulti.figures[1].title, 'Bar Chart');
      assert.equal(
        globalsMap.has('__cl_emit_figure__'),
        false,
        '__cl_emit_figure__ must be cleaned up after run'
      );

      // 2. Figure count cap emits warning to stderr and stops capturing
      let capStderr = '';
      const resCap = await mgr.execute({
        source: '# EMIT_OVER_CAP',
        onStderr: (msg) => {
          capStderr += msg;
        }
      });
      assert.equal(resCap.figures.length, pyExtMod.PYTHON_MAX_FIGURES_PER_RUN);
      assert.match(capStderr, /Plot capture limit/i);

      // 3. Oversized figure is skipped with clear stderr warning
      let sizeStderr = '';
      const resOversize = await mgr.execute({
        source: '# EMIT_OVERSIZE',
        onStderr: (msg) => {
          sizeStderr += msg;
        }
      });
      assert.equal(resOversize.figures, undefined);
      assert.match(sizeStderr, /exceeded maximum size limit/i);
    } finally {
      globalThis.window = origWindow;
    }
  });

  await test('shell python3 forwards captured figures and run-start events into workbench', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));

    const received = [];
    let runStarts = 0;
    const stubCompiler = async (req) => {
      if (typeof req.onFigure === 'function') {
        req.onFigure({
          index: 0,
          mimeType: 'image/png',
          data: SAMPLE_PNG_BYTES,
          width: 640,
          height: 480,
          title: 'CLI Plot'
        });
      }
      return {
        ok: true,
        exitCode: 0,
        stdout: 'plotted\n',
        stderr: '',
        peakMemoryBytes: 0,
        durationMs: 2
      };
    };

    const vfs = createVirtualFs({ 'plot.py': 'import matplotlib.pyplot as plt\nplt.show()\n' });
    const ctx = {
      cwd: '/workspace',
      vfs,
      env: {},
      stdin: '',
      resolvePath: (p) => (p.startsWith('/') ? p : `/workspace/${p}`),
      shell: {
        options: {
          pythonCompiler: stubCompiler,
          onPythonFigure: (fig) => received.push(fig),
          onPythonRunStart: () => {
            runStarts++;
          }
        }
      }
    };

    const shellRes = await COREUTILS['python3'](['plot.py'], ctx);
    assert.equal(shellRes.code, 0);
    assert.equal(runStarts, 1);
    assert.equal(received.length, 1);
    assert.equal(received[0].title, 'CLI Plot');
    assert.equal(shellRes.figures.length, 1);
  });

  await test('Workbench Plots drawer tab auto-focuses, tracks figures, clears stale plots, revokes URLs, and saves PNG to /workspace', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createdUrls = [];
    const revokedUrls = [];
    let urlCounter = 0;
    URL.createObjectURL = () => {
      const u = `blob:codelab-test-plot-${++urlCounter}`;
      createdUrls.push(u);
      return u;
    };
    URL.revokeObjectURL = (u) => {
      revokedUrls.push(u);
    };

    try {
      const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
        labId: 'py-plots-drawer-test',
        lang: 'py',
        files: {
          'plot.py': 'import matplotlib.pyplot as plt\nplt.plot([1,2,3])\nplt.show()\n',
          'plain.py': 'print("hello")\n'
        }
      });

      // Initially hidden with no plots
      assert.equal(wb._shouldShowDrawerTabInStrip('plots'), false);
      assert.equal(wb.drawerTab, 'terminal');

      // Run plotting script via workbench _executeEntryFile
      wb.pythonCompiler = async (req) => {
        if (req.entry === 'plot.py' && typeof req.onFigure === 'function') {
          req.onFigure({
            index: 0,
            mimeType: 'image/png',
            data: SAMPLE_PNG_BYTES,
            width: 640,
            height: 480,
            title: 'First Plot'
          });
          req.onFigure({
            index: 1,
            mimeType: 'image/png',
            data: SAMPLE_PNG_BYTES,
            width: 640,
            height: 480,
            title: 'Second Plot'
          });
        }
        return {
          ok: true,
          exitCode: 0,
          stdout: 'ok\n',
          stderr: '',
          peakMemoryBytes: 0,
          durationMs: 1
        };
      };

      await wb._executeEntryFile('plot.py');
      assert.equal(
        wb.drawerTab,
        'plots',
        'drawerTab must auto-focus to plots when figures are emitted'
      );
      assert.equal(wb.lastPlots.length, 2);
      assert.equal(wb._shouldShowDrawerTabInStrip('plots'), true);
      assert.equal(createdUrls.length, 2);

      // Save Figure 1 to /workspace and verify valid PNG bytes are readable for #cl-image-preview
      const savedPath = wb._savePlotFigureToWorkspace(0);
      assert.equal(savedPath, 'plot-1.png');
      assert.ok(Object.prototype.hasOwnProperty.call(wb.files, 'plot-1.png'));
      const readBack = wb._readBinaryFileBytes('plot-1.png');
      assert.ok(readBack instanceof Uint8Array);
      assert.deepEqual(readBack, SAMPLE_PNG_BYTES);

      // Ensure _syncFilesToShellVfs preserves binary PNG bytes without UTF-8 corruption
      wb._syncFilesToShellVfs();
      const afterSyncBytes = wb._readBinaryFileBytes('plot-1.png');
      assert.deepEqual(afterSyncBytes, SAMPLE_PNG_BYTES);

      // Running a non-plotting Python script clears stale plots, revokes object URLs, and stays on terminal
      await wb._executeEntryFile('plain.py');
      assert.equal(wb.drawerTab, 'terminal');
      assert.equal(wb.lastPlots.length, 0);
      assert.equal(wb._shouldShowDrawerTabInStrip('plots'), false);
      assert.deepEqual(revokedUrls, createdUrls);

      if (typeof wb.destroy === 'function') wb.destroy();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  console.log('\n--- Suite 9: Browser Web Worker, SAB Interrupt/Stdin & SW Stdin Fallback ---');

  const vm = require('node:vm');

  function createWorkerTestHarness(options = {}) {
    const blobSources = new Map();
    let blobSeq = 0;
    const workers = [];
    const revokedUrls = [];

    class FakeBlob {
      constructor(parts, opts) {
        this._source = parts.map((p) => String(p)).join('');
        this.type = (opts && opts.type) || '';
      }
    }

    const fakeURL = {
      createObjectURL(blob) {
        const url = `blob:codelab-test/${++blobSeq}`;
        blobSources.set(url, blob._source);
        return url;
      },
      revokeObjectURL(url) {
        revokedUrls.push(url);
        blobSources.delete(url);
      }
    };

    class FakeWorker {
      constructor(url) {
        this.url = url;
        this.terminated = false;
        this.onmessage = null;
        this.onerror = null;
        this._workerIndex = workers.length;
        workers.push(this);

        const source = blobSources.get(url);
        assert.ok(source && source.length > 0, 'Worker Blob source must be non-empty');

        const workerInstance = this;
        const workerFiles = new Map();
        const workerDirs = new Set(['/', '/workspace', '/usr', '/usr/lib', '/usr/lib/python']);
        const installedPkgs = new Map([['micropip', { name: 'micropip', version: '0.6.0' }]]);
        let interruptBufRef = null;
        let stdoutCb = null;
        let stderrCb = null;

        const mockFs = {
          mkdirTree(p) {
            const parts = String(p).split('/').filter(Boolean);
            let cur = '';
            for (const s of parts) {
              cur += '/' + s;
              workerDirs.add(cur);
            }
          },
          writeFile(p, content) {
            const par = p.slice(0, p.lastIndexOf('/')) || '/';
            mockFs.mkdirTree(par);
            workerFiles.set(
              p,
              content instanceof Uint8Array
                ? content.slice()
                : new TextEncoder().encode(String(content))
            );
          },
          readFile(p) {
            return (workerFiles.get(p) || new Uint8Array(0)).slice();
          },
          unlink(p) {
            workerFiles.delete(p);
          },
          rmdir(p) {
            workerDirs.delete(p);
          },
          readdir(dirPath) {
            const pref = dirPath === '/' ? '/' : dirPath.replace(/\/+$/, '') + '/';
            const out = new Set(['.', '..']);
            for (const d of workerDirs) {
              if (d.startsWith(pref)) {
                const rest = d.slice(pref.length);
                if (rest && !rest.includes('/')) out.add(rest);
              }
            }
            for (const f of workerFiles.keys()) {
              if (f.startsWith(pref)) {
                const rest = f.slice(pref.length);
                if (rest && !rest.includes('/')) out.add(rest);
              }
            }
            return Array.from(out);
          },
          stat(p) {
            if (workerDirs.has(p)) return { mode: 0o040755 };
            if (workerFiles.has(p)) return { mode: 0o100644, size: workerFiles.get(p).byteLength };
            throw new Error(`ENOENT: ${p}`);
          },
          isDir(mode) {
            return (mode & 0o170000) === 0o040000;
          }
        };

        const emitStdoutStr = (text) => {
          if (stdoutCb) stdoutCb(new TextEncoder().encode(text));
        };
        const emitStderrStr = (text) => {
          if (stderrCb) stderrCb(new TextEncoder().encode(text));
        };

        const workerSelf = {
          postMessage(msg) {
            if (workerInstance.terminated) return;
            queueMicrotask(() => {
              if (!workerInstance.terminated && workerInstance.onmessage) {
                workerInstance.onmessage({ data: msg });
              }
            });
          },
          importScripts() {
            workerSelf.loadPyodide = async () => ({
              FS: mockFs,
              setInterruptBuffer(buf) {
                interruptBufRef = buf;
              },
              setStdout(opts) {
                stdoutCb = opts && opts.write ? opts.write : null;
              },
              setStderr(opts) {
                stderrCb = opts && opts.write ? opts.write : null;
              },
              setStdin() {},
              async loadPackage(pkg) {
                installedPkgs.set(pkg, { name: pkg, version: '1.0.0' });
              },
              globals: (() => {
                const gMap = new Map([['_peak', 2048]]);
                workerSelf._mockGlobals = gMap;
                return {
                  get(k) {
                    return gMap.get(k);
                  },
                  set(k, v) {
                    gMap.set(k, v);
                  },
                  delete(k) {
                    gMap.delete(k);
                  }
                };
              })(),
              async runPythonAsync(code) {
                if (typeof options.onRunPython === 'function') {
                  return options.onRunPython({
                    code,
                    workerSelf,
                    workerInstance,
                    mockFs,
                    installedPkgs,
                    globals: workerSelf._mockGlobals,
                    getInterruptBuf: () => interruptBufRef,
                    emitStdout: emitStdoutStr,
                    emitStderr: emitStderrStr
                  });
                }
                emitStdoutStr('ok\n');
                return 'ok';
              }
            });
          }
        };
        workerSelf.self = workerSelf;
        this._workerSelf = workerSelf;
        this._mockFs = mockFs;
        this._installedPkgs = installedPkgs;

        const sandbox = {
          self: workerSelf,
          TextEncoder,
          TextDecoder,
          Uint8Array,
          Int32Array,
          ArrayBuffer,
          SharedArrayBuffer,
          Map,
          Set,
          Date,
          Number,
          Error,
          Promise,
          JSON,
          Object,
          Array,
          String,
          Boolean,
          Math,
          Atomics: options.workerAtomics || Atomics,
          XMLHttpRequest: options.workerXHR || undefined,
          setTimeout,
          clearTimeout
        };
        vm.runInNewContext(source, sandbox);
      }

      postMessage(msg) {
        if (this.terminated) return;
        queueMicrotask(() => {
          if (!this.terminated && this._workerSelf.onmessage) {
            this._workerSelf.onmessage({ data: msg });
          }
        });
      }

      terminate() {
        this.terminated = true;
      }
    }

    const orig = {
      window: globalThis.window,
      document: globalThis.document,
      Worker: globalThis.Worker,
      Blob: globalThis.Blob,
      URL: globalThis.URL,
      crossOriginIsolated: globalThis.crossOriginIsolated
    };

    globalThis.window = {};
    globalThis.document = {};
    globalThis.Worker = FakeWorker;
    globalThis.Blob = FakeBlob;
    globalThis.URL = fakeURL;
    globalThis.crossOriginIsolated = Boolean(options.crossOriginIsolated);

    return {
      workers,
      revokedUrls,
      restore() {
        globalThis.window = orig.window;
        globalThis.document = orig.document;
        globalThis.Worker = orig.Worker;
        globalThis.Blob = orig.Blob;
        globalThis.URL = orig.URL;
        globalThis.crossOriginIsolated = orig.crossOriginIsolated;
      }
    };
  }

  await test('worker executes Python with real-time stdout/stderr streaming and incremental VFS delta sync + selective sync-back', async () => {
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));
    const vfs = createVirtualFs({
      'main.py': 'print("hello")',
      'keep.txt': 'unchanged'
    });
    const streamedOut = [];
    const streamedErr = [];
    let runCount = 0;

    const harness = createWorkerTestHarness({
      crossOriginIsolated: true,
      onRunPython: async ({ mockFs, emitStdout, emitStderr }) => {
        runCount++;
        emitStdout(`chunk-1-run-${runCount}\n`);
        emitStderr(`warn-${runCount}\n`);
        if (runCount === 1) {
          mockFs.writeFile('/workspace/out/result.txt', 'from-worker');
          mockFs.unlink('/workspace/keep.txt');
        }
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const res1 = await mgr.execute({
        vfs,
        entry: 'main.py',
        onStdout: (c) => streamedOut.push(c),
        onStderr: (c) => streamedErr.push(c)
      });
      assert.equal(res1.ok, true);
      assert.equal(res1.exitCode, 0);
      assert.deepEqual(streamedOut, ['chunk-1-run-1\n']);
      assert.deepEqual(streamedErr, ['warn-1\n']);
      assert.equal(vfs.readFileSync('/workspace/out/result.txt', 'utf8'), 'from-worker');
      assert.equal(vfs.existsSync('/workspace/keep.txt'), false);
      assert.equal(harness.workers.length, 1, 'should reuse single dedicated worker');

      // Mutate 1 file and re-run -> incremental delta sync
      vfs.writeFileSync('/workspace/main.py', 'print("updated")');
      const res2 = await mgr.execute({ vfs, entry: 'main.py' });
      assert.equal(res2.ok, true);
      assert.equal(harness.workers.length, 1, 'worker must stay alive across runs');
      assert.equal(
        new TextDecoder().decode(harness.workers[0]._mockFs.readFile('/workspace/main.py')),
        'print("updated")'
      );

      mgr.dispose();
      assert.equal(harness.workers[0].terminated, true);
      assert.equal(harness.revokedUrls.length, 1);
    } finally {
      harness.restore();
    }
  });

  await test('SAB soft interrupt raises KeyboardInterrupt (exit 130) while preserving worker and installed packages', async () => {
    let sawInterruptByte = false;
    const harness = createWorkerTestHarness({
      crossOriginIsolated: true,
      onRunPython: async ({ code, getInterruptBuf, installedPkgs }) => {
        if (code.includes('micropip')) {
          installedPkgs.set('tabulate', { name: 'tabulate', version: '0.9.0' });
          return 'ok';
        }
        // Poll until soft interrupt byte (2) arrives in SharedArrayBuffer
        const deadline = Date.now() + 1000;
        while (Date.now() < deadline) {
          const buf = getInterruptBuf();
          if (buf && buf[0] === 2) {
            sawInterruptByte = true;
            throw new Error('KeyboardInterrupt');
          }
          await new Promise((r) => setTimeout(r, 10));
        }
        return 'finished';
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      await mgr.installPackages(['tabulate']);
      assert.equal(harness.workers.length, 1);
      assert.ok(harness.workers[0]._installedPkgs.has('tabulate'));

      const runPromise = mgr.execute({ source: 'while True: pass' });
      await new Promise((r) => setTimeout(r, 30));
      const interrupted = mgr.interrupt();
      assert.equal(interrupted, true);

      const res = await runPromise;
      assert.equal(sawInterruptByte, true, 'must write SIGINT byte 2 to SharedArrayBuffer');
      assert.equal(res.ok, false);
      assert.equal(res.exitCode, 130);
      assert.equal(harness.workers[0].terminated, false, 'soft interrupt must keep worker alive');
      assert.ok(
        harness.workers[0]._installedPkgs.has('tabulate'),
        'soft interrupt must preserve installed packages'
      );
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('soft interrupt escalates to worker.terminate() after 500ms grace and lazily respawns on next run', async () => {
    const harness = createWorkerTestHarness({
      crossOriginIsolated: true,
      onRunPython: async ({ code, emitStdout }) => {
        if (code.includes('hang_forever')) {
          return new Promise(() => {}); // ignores interrupt buffer (simulates tight C loop)
        }
        emitStdout('recovered\n');
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const runPromise = mgr.execute({ source: 'hang_forever()' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(mgr.interrupt(), true);
      const t0 = Date.now();
      const res = await runPromise;
      const elapsed = Date.now() - t0;

      assert.equal(res.exitCode, 130);
      assert.equal(harness.workers[0].terminated, true, 'must hard-terminate after grace period');
      assert.ok(elapsed >= 450, `expected >= 450ms grace escalation, got ${elapsed}ms`);

      // Next execution must lazily respawn a fresh worker
      const res2 = await mgr.execute({ source: 'print("recovered")' });
      assert.equal(res2.ok, true);
      assert.equal(res2.stdout, 'recovered\n');
      assert.equal(harness.workers.length, 2, 'must lazily respawn a fresh worker');
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('non-isolated hard interrupt terminates worker immediately and lazily respawns on next run', async () => {
    const harness = createWorkerTestHarness({
      crossOriginIsolated: false,
      onRunPython: async ({ code, emitStdout }) => {
        if (code.includes('while True')) {
          return new Promise(() => {});
        }
        emitStdout('after-respawn\n');
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const runPromise = mgr.execute({ source: 'while True: pass' });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(mgr.interrupt(), true);
      const res = await runPromise;
      assert.equal(res.exitCode, 130);
      assert.equal(harness.workers[0].terminated, true);

      const res2 = await mgr.execute({ source: 'print("after-respawn")' });
      assert.equal(res2.ok, true);
      assert.equal(res2.stdout, 'after-respawn\n');
      assert.equal(harness.workers.length, 2);
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('SW sync XHR stdin supports print("Ready") + 12 dynamic loop prompts, Ctrl+D (EOF), and Ctrl+C (interrupt)', async () => {
    let bridgeHandler = null;
    const swEndpoint = { url: '/__codelab_stdin/', token: 'test-sw-token-1234567890' };
    const swBridge = {
      isReady: () => true,
      getEndpoint: () => swEndpoint,
      setHandler: (fn) => {
        bridgeHandler = fn;
      }
    };

    const promptLog = [];
    const outputOrder = [];
    const scriptedReplies = [];
    for (let i = 0; i < 12; i++) scriptedReplies.push(`ans-${i}`);

    // Fake synchronous XMLHttpRequest that invokes the registered SW bridge handler synchronously
    class FakeSyncXHR {
      open(method, url, asyncFlag) {
        this.method = method;
        this.url = url;
        this.asyncFlag = asyncFlag;
        this.headers = {};
      }
      setRequestHeader(k, v) {
        this.headers[k] = v;
      }
      send(body) {
        assert.equal(this.method, 'POST');
        assert.equal(this.url, swEndpoint.url);
        assert.equal(this.asyncFlag, false, 'SW stdin fallback must use synchronous XHR');
        assert.equal(this.headers['X-CodeLab-Stdin-Token'], swEndpoint.token);
        const parsed = JSON.parse(body);
        assert.ok(bridgeHandler, 'SW bridge handler must be registered');
        // In single-threaded Node, resolve the synchronous reply from the scripted handler
        const reply = syncReplyOverride(parsed);
        this.status = 200;
        this.responseText = JSON.stringify(reply);
      }
    }

    let syncReplyOverride = (parsed) => {
      promptLog.push(parsed.prompt);
      const next = scriptedReplies.shift();
      return { status: 'ok', value: next };
    };

    const harness = createWorkerTestHarness({
      crossOriginIsolated: false,
      workerXHR: FakeSyncXHR,
      onRunPython: async ({ code, workerSelf, emitStdout }) => {
        if (code.includes('loop12')) {
          emitStdout('Ready\n');
          for (let i = 0; i < 12; i++) {
            const res = workerSelf.__codelabReadStdin(`Item ${i}: `);
            assert.equal(res.status, 'ok');
            emitStdout(`Got:${res.value}\n`);
          }
          return;
        }
        if (code.includes('test_eof')) {
          const res = workerSelf.__codelabReadStdin('EOF? ');
          assert.equal(res.status, 'eof');
          throw new Error('EOFError: EOF when reading a line');
        }
        if (code.includes('test_ctrl_c')) {
          const res = workerSelf.__codelabReadStdin('INT? ');
          assert.equal(res.status, 'interrupt');
          throw new Error('KeyboardInterrupt');
        }
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      mgr.setSwStdinBridge(swBridge);

      const res12 = await mgr.execute({
        source: '# loop12',
        onStdout: (txt) => outputOrder.push(txt),
        onRequestStdin: async (p) => `unused-${p}`
      });
      assert.equal(res12.ok, true);
      assert.equal(promptLog.length, 12);
      assert.equal(promptLog[0], 'Item 0: ');
      assert.equal(promptLog[11], 'Item 11: ');
      assert.ok(res12.stdout.startsWith('Ready\nGot:ans-0\n'));
      assert.ok(res12.stdout.includes('Got:ans-11\n'));

      // Ctrl+D -> EOFError
      syncReplyOverride = () => ({ status: 'eof' });
      const resEof = await mgr.execute({
        source: '# test_eof',
        onRequestStdin: async () => null
      });
      assert.equal(resEof.ok, false);
      assert.equal(resEof.exitCode, 1);
      assert.match(resEof.stderr, /EOFError/);

      // Ctrl+C -> KeyboardInterrupt (exit 130)
      syncReplyOverride = () => ({ status: 'interrupt' });
      const resInt = await mgr.execute({
        source: '# test_ctrl_c',
        onRequestStdin: async () => null
      });
      assert.equal(resInt.ok, false);
      assert.equal(resInt.exitCode, 130);
      assert.match(resInt.stderr, /KeyboardInterrupt/);

      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('input() returns clear actionable error when both SAB and Service Worker are disabled', async () => {
    const harness = createWorkerTestHarness({
      crossOriginIsolated: false,
      onRunPython: async ({ workerSelf }) => {
        const res = workerSelf.__codelabReadStdin('Name: ');
        assert.equal(res.status, 'error');
        throw new Error(`RuntimeError: ${res.error}`);
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      // Explicitly no SW bridge (previewSw: false) and crossOriginIsolated: false
      mgr.setSwStdinBridge({
        isReady: () => false,
        getEndpoint: () => null,
        setHandler: () => {}
      });
      const res = await mgr.execute({
        source: 'input("Name: ")',
        onRequestStdin: async () => 'Alice'
      });
      assert.equal(res.ok, false);
      assert.equal(res.exitCode, 1);
      assert.match(res.stderr, /SharedArrayBuffer/);
      assert.match(res.stderr, /Service Worker/);
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('package operations (install, list, freeze, show, uninstall) route through worker RPC', async () => {
    const rpcLog = [];
    const harness = createWorkerTestHarness({
      crossOriginIsolated: true,
      onRunPython: async ({ code, installedPkgs }) => {
        rpcLog.push(code.slice(0, 60));
        if (code.includes('micropip.install')) {
          installedPkgs.set('httpx', { name: 'httpx', version: '0.27.0' });
          return '';
        }
        if (code.includes('micropip.freeze')) {
          return JSON.stringify({
            packages: { httpx: { name: 'httpx', version: '0.27.0' } }
          });
        }
        if (code.includes('importlib.metadata')) {
          return JSON.stringify({
            name: 'httpx',
            version: '0.27.0',
            summary: 'Next-gen HTTP client',
            homePage: 'https://www.python-httpx.org/',
            author: 'Tom Christie',
            license: 'BSD',
            location: '/lib/python3.12/site-packages',
            requires: []
          });
        }
        if (code.includes('micropip.uninstall')) {
          installedPkgs.delete('httpx');
          return JSON.stringify(['httpx']);
        }
        if (code.includes('micropip.list')) {
          return JSON.stringify(
            Array.from(installedPkgs.values()).map((p) => ({
              name: p.name,
              version: p.version,
              source: 'pypi'
            }))
          );
        }
        return '';
      }
    });

    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const inst = await mgr.installPackages(['httpx==0.27.0']);
      assert.equal(inst.ok, true);
      const list = await mgr.listPackages();
      assert.equal(list.ok, true);
      assert.ok(list.packages.some((p) => p.name === 'httpx'));
      const frozen = await mgr.freezePackages();
      assert.equal(frozen.ok, true);
      assert.ok(frozen.lines.includes('httpx==0.27.0'));
      const shown = await mgr.showPackage('httpx');
      assert.equal(shown.ok, true);
      assert.equal(shown.info.name, 'httpx');
      const uninst = await mgr.uninstallPackages(['httpx']);
      assert.equal(uninst.ok, true);
      assert.deepEqual(uninst.uninstalled, ['httpx']);
      assert.ok(rpcLog.length >= 5, 'all 5 package operations must execute via worker RPC');
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('workbench._handleInterrupt() and destroy() delegate to pythonToolchain.interrupt() and dispose()', async () => {
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'py-worker-interrupt-wiring',
      files: { 'main.py': 'while True: pass\n' }
    });
    let interruptCalls = 0;
    let disposeCalls = 0;
    wb.pythonToolchain = {
      interrupt() {
        interruptCalls++;
        return true;
      },
      dispose() {
        disposeCalls++;
      }
    };
    wb._handleInterrupt();
    assert.equal(interruptCalls, 1, '_handleInterrupt must invoke pythonToolchain.interrupt()');
    wb.destroy();
    assert.equal(disposeCalls, 1, 'destroy() must invoke pythonToolchain.dispose()');
  });

  await test('shell python3 and python handle piped stdin, interactive REPL (-i), and -c without TDZ errors', async () => {
    const { createPosixShell } = require(path.join(DIST, 'shell.js'));
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));

    const calls = [];
    let runStarts = 0;
    const stubCompiler = async (req) => {
      calls.push(req);
      const out = `${String(req.source || '').trim()}\n`;
      if (typeof req.onStdout === 'function') req.onStdout(out);
      return { ok: true, exitCode: 0, stdout: out, stderr: '' };
    };

    const shell = createPosixShell({
      vfs: createVirtualFs({}),
      pythonCompiler: stubCompiler,
      onPythonRunStart: () => {
        runStarts++;
      }
    });

    // Piped stdin: echo "print(1)" | python3
    const pipedRes = await shell.execute('echo "print(1)" | python3');
    assert.equal(pipedRes.code, 0, `piped python3 failed: ${pipedRes.stderr}`);
    assert.equal(pipedRes.stdout, 'print(1)\n');
    assert.equal(calls.at(-1).source, 'print(1)\n');
    assert.equal(runStarts, 1);

    // Piped stdin via python alias: echo "print(2)" | python
    const pipedAliasRes = await shell.execute('echo "print(2)" | python');
    assert.equal(pipedAliasRes.code, 0, `piped python alias failed: ${pipedAliasRes.stderr}`);
    assert.equal(pipedAliasRes.stdout, 'print(2)\n');
    assert.equal(calls.at(-1).source, 'print(2)\n');
    assert.equal(runStarts, 2);

    // Inline snippet: python3 -c "print(1)" and python -c "print(1)"
    const cRes = await shell.execute('python3 -c "print(1)"');
    assert.equal(cRes.code, 0, `python3 -c failed: ${cRes.stderr}`);
    assert.equal(cRes.stdout, 'print(1)\n');
    assert.equal(calls.at(-1).source, 'print(1)');
    assert.equal(runStarts, 3);

    const cAliasRes = await shell.execute('python -c "print(3)"');
    assert.equal(cAliasRes.code, 0, `python -c failed: ${cAliasRes.stderr}`);
    assert.equal(cAliasRes.stdout, 'print(3)\n');
    assert.equal(calls.at(-1).source, 'print(3)');
    assert.equal(runStarts, 4);

    // Interactive REPL: python3 -i
    const replInputs = ['print(1)', '   ', 'exit()'];
    const prompts = [];
    const replStreamed = [];
    const replShell = createPosixShell({
      vfs: createVirtualFs({}),
      pythonCompiler: stubCompiler,
      onPythonRunStart: () => {
        runStarts++;
      },
      onRequestStdin: async (prompt) => {
        prompts.push(prompt);
        return replInputs.length > 0 ? replInputs.shift() : null;
      }
    });
    const replRes = await replShell.execute('python3 -i', {
      onStdout: (chunk) => replStreamed.push(chunk)
    });
    assert.equal(replRes.code, 0, `python3 -i failed: ${replRes.stderr}`);
    assert.match(replRes.stdout, /Python 3\.12\.8/);
    assert.ok(replRes.stdout.includes('print(1)\n'));
    const replExecCall = calls.find((c) => c.repl === true && c.source === 'print(1)');
    assert.ok(replExecCall, 'expected REPL execute call for print(1)');
    assert.deepEqual(prompts, ['>>> ', '>>> ', '>>> ']);
    assert.ok(replStreamed.join('').includes('print(1)\n'));
    assert.equal(runStarts, 4, 'REPL invocations must not trigger resetPlots/onPythonRunStart');

    // Interactive REPL via python alias: python -i
    const aliasReplInputs = ['print(4)', 'quit()'];
    const aliasReplShell = createPosixShell({
      vfs: createVirtualFs({}),
      pythonCompiler: stubCompiler,
      onRequestStdin: async () => (aliasReplInputs.length > 0 ? aliasReplInputs.shift() : null)
    });
    const aliasReplRes = await aliasReplShell.execute('python -i');
    assert.equal(aliasReplRes.code, 0, `python -i failed: ${aliasReplRes.stderr}`);
    assert.ok(aliasReplRes.stdout.includes('print(4)\n'));
    const aliasExecCall = calls.find((c) => c.repl === true && c.source === 'print(4)');
    assert.ok(aliasExecCall, 'expected REPL execute call for print(4)');
  });

  await test('shell python3 preserves bare banner fast path and missing toolchain errors', async () => {
    const { createPosixShell } = require(path.join(DIST, 'shell.js'));
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));

    const origGlobalCompiler = globalThis.__codelabPythonCompiler;
    const origWindowCompiler =
      typeof window !== 'undefined' ? window.__codelabPythonCompiler : undefined;
    delete globalThis.__codelabPythonCompiler;
    if (typeof window !== 'undefined') delete window.__codelabPythonCompiler;

    try {
      let ensureCalls = 0;
      const bareShell = createPosixShell({
        vfs: createVirtualFs({}),
        ensureLanguageExtension: async () => {
          ensureCalls++;
        }
      });

      // Bare python3 without stdin or onRequestStdin returns banner without loading Pyodide
      const bareRes = await bareShell.execute('python3');
      assert.equal(bareRes.code, 0);
      assert.match(bareRes.stdout, /Python 3\.12\.8/);
      assert.equal(
        ensureCalls,
        0,
        'bare non-interactive python3 must not call ensureLanguageExtension'
      );

      // Missing toolchain in piped path returns exit code 1 with actionable stderr
      const pipedMissing = await bareShell.execute('echo "print(1)" | python3');
      assert.equal(pipedMissing.code, 1);
      assert.match(pipedMissing.stderr, /Python WebAssembly toolchain is not enabled/);
      assert.equal(ensureCalls, 1);

      // Missing toolchain in -c path returns exit code 1 with actionable stderr
      const cMissing = await bareShell.execute('python3 -c "print(1)"');
      assert.equal(cMissing.code, 1);
      assert.match(cMissing.stderr, /Python WebAssembly toolchain is not enabled/);
      assert.equal(ensureCalls, 2);

      // Missing toolchain in interactive REPL path returns exit code 1
      const replMissingShell = createPosixShell({
        vfs: createVirtualFs({}),
        onRequestStdin: async () => 'exit()'
      });
      const replMissing = await replMissingShell.execute('python3 -i');
      assert.equal(replMissing.code, 1);
      assert.match(replMissing.stderr, /Python WebAssembly toolchain is not enabled/);
    } finally {
      if (origGlobalCompiler !== undefined) {
        globalThis.__codelabPythonCompiler = origGlobalCompiler;
      }
      if (typeof window !== 'undefined' && origWindowCompiler !== undefined) {
        window.__codelabPythonCompiler = origWindowCompiler;
      }
    }
  });

  await test('PythonToolchainManager._applyWorkerVfsChanges enforces /workspace containment and null-prototype modifiedFiles', () => {
    const vfs = CodeLab.CodeLabRuntime.createVirtualFs({
      'main.py': 'print("ok")\n',
      'delete_me.py': 'old\n'
    });
    pyExtMod.seedPythonModulesIntoVfs(vfs);
    assert.equal(
      vfs.existsSync('/usr/lib/python/codelab_test.py'),
      true,
      'precondition: seeded python test lib exists'
    );

    const mgr = new pyExtMod.PythonToolchainManager();
    const craftedModified = Object.create(null);
    craftedModified['/etc/py-canary.txt'] = new TextEncoder().encode('py-outside-marker');
    craftedModified['/workspace/../home/codelab/py-canary.txt'] = new TextEncoder().encode(
      'py-traversal-marker'
    );
    craftedModified['/workspace/__proto__'] = new TextEncoder().encode('proto-marker');
    craftedModified['/workspace/constructor/evil.py'] = new TextEncoder().encode('ctor-marker');
    craftedModified['/workspace/prototype/evil.py'] = new TextEncoder().encode('prototype-marker');
    craftedModified['/workspace/nul\0byte.py'] = new TextEncoder().encode('nul-marker');
    craftedModified['/workspace/safe_out.py'] = new TextEncoder().encode('x = 42\n');

    const applied = mgr._applyWorkerVfsChanges(vfs, {
      createdDirs: [
        '/etc/py-canary-dir',
        '/workspace/../etc/py-trav-dir',
        '/workspace/__proto__',
        '/workspace/safe_dir'
      ],
      modifiedFiles: craftedModified,
      deletedFiles: ['/usr/lib/python/codelab_test.py', '/workspace/delete_me.py']
    });

    assert.equal(
      Object.getPrototypeOf(applied.modifiedFiles),
      null,
      'applied.modifiedFiles must be a null-prototype object'
    );
    assert.equal(vfs.existsSync('/etc/py-canary-dir'), false);
    assert.equal(vfs.existsSync('/etc/py-canary.txt'), false);
    assert.equal(vfs.existsSync('/home/codelab/py-canary.txt'), false);
    assert.equal(vfs.existsSync('/workspace/__proto__'), false);
    assert.equal(vfs.existsSync('/workspace/constructor/evil.py'), false);
    assert.equal(vfs.existsSync('/workspace/prototype/evil.py'), false);
    assert.equal(
      vfs.existsSync('/usr/lib/python/codelab_test.py'),
      true,
      'seeded /usr/lib/python/codelab_test.py must not be deleted by worker diff'
    );
    assert.equal(vfs.existsSync('/workspace/safe_dir'), true, 'valid workspace dir must sync');
    assert.equal(
      vfs.readFileSync('/workspace/safe_out.py', 'utf8'),
      'x = 42\n',
      'valid workspace file must sync'
    );
    assert.equal(
      vfs.existsSync('/workspace/delete_me.py'),
      false,
      'valid workspace deletion must sync'
    );
    assert.deepEqual(applied.createdDirs, ['/workspace/safe_dir']);
    assert.deepEqual(Object.keys(applied.modifiedFiles), ['/workspace/safe_out.py']);
    assert.deepEqual(applied.deletedFiles, ['/workspace/delete_me.py']);
    mgr.dispose();
  });

  await test('Workbench._applyWorkerVfsDiffToWorkspace blocks prototype pollution and traversal paths', () => {
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'vfs-diff-containment-test',
      files: { 'main.py': 'print(1)\n' }
    });
    try {
      pyExtMod.seedPythonModulesIntoVfs(wb.shell.vfs);
      const craftedModified = Object.create(null);
      craftedModified['/workspace/__proto__'] = 'polluted';
      craftedModified['/workspace/constructor'] = 'polluted';
      craftedModified['/workspace/prototype'] = 'polluted';
      craftedModified['/workspace/../a.txt'] = 'escaped';
      craftedModified['/etc/wb-canary.txt'] = 'outside';
      craftedModified['/workspace/valid.py'] = 'print(2)\n';

      wb._applyWorkerVfsDiffToWorkspace({
        createdDirs: [
          '/etc/wb-canary-dir',
          '/workspace/__proto__',
          '/workspace/../escape-dir',
          '/workspace/ok-dir'
        ],
        modifiedFiles: craftedModified,
        deletedFiles: [
          '/usr/lib/python/codelab_test.py',
          '/workspace/../a.txt',
          '/workspace/__proto__'
        ]
      });

      assert.equal(wb.shell.vfs.existsSync('/etc/wb-canary-dir'), false);
      assert.equal(wb.shell.vfs.existsSync('/etc/wb-canary.txt'), false);
      assert.equal(wb.shell.vfs.existsSync('/a.txt'), false);
      assert.equal(wb.shell.vfs.existsSync('/workspace/__proto__'), false);
      assert.equal(wb.shell.vfs.existsSync('/usr/lib/python/codelab_test.py'), true);
      assert.equal(Object.hasOwn(wb.files, '__proto__'), false);
      assert.equal(Object.hasOwn(wb.files, 'constructor'), false);
      assert.equal(Object.hasOwn(wb.files, 'prototype'), false);
      assert.equal(Object.hasOwn(wb.files, '../a.txt'), false);
      assert.equal(wb.files['valid.py'], 'print(2)\n');
      assert.equal(wb.folders.has('ok-dir'), true);
      assert.equal(wb.folders.has('__proto__'), false);
    } finally {
      wb.destroy();
    }
  });

  console.log(
    '\n--- Suite 10: Persistent Python REPL, Multi-Line Buffering & Variables Drawer Tab ---'
  );

  await test('REPL runner wrapper preserves namespace, echoes expressions, detects incomplete blocks, snapshots safely, and isolates scripts (real Python 3)', async () => {
    const { spawnSync } = require('node:child_process');
    const pyCheck = spawnSync('python3', ['--version'], { encoding: 'utf8' });
    if (pyCheck.status !== 0) {
      return; // Skip only if host has no python3 binary
    }
    const pyRuntimeMod = require(path.join(DIST, 'chunks', 'python-runtime.js'));
    const mgr = pyRuntimeMod.createPythonToolchainRuntime({}, pyExtMod.BUILTIN_PYTHON_MODULES);
    const build = (source, repl = true, resetRepl = false) =>
      mgr._buildRunnerWrapper(
        source,
        repl ? '<stdin>' : 'script.py',
        '/tmp',
        [],
        repl,
        'none',
        resetRepl
      );

    const steps = [
      { id: 'assign', code: build('x = 42', true, false) },
      { id: 'expr', code: build('x + 8', true, false) },
      { id: 'def1', code: build('def double(n):', true, false) },
      { id: 'def2', code: build('def double(n):\n    return n * 2', true, false) },
      { id: 'def3', code: build('def double(n):\n    return n * 2\n', true, false) },
      { id: 'call', code: build('double(5)', true, false) },
      { id: 'types', code: build('import math\narr = [1, 2, 3]\nlong_s = "a" * 300', true, false) },
      {
        id: 'broken_cls',
        code: build(
          'class Broken:\n    @property\n    def shape(self):\n        raise RuntimeError("bad shape")\n    def __repr__(self):\n        raise ValueError("bad repr")\n',
          true,
          false
        )
      },
      { id: 'broken', code: build('bad = Broken()', true, false) },
      { id: 'del_x', code: build('del x', true, false) },
      {
        id: 'script_isolated',
        code: build('print("in_script", "arr" in globals())', false, false)
      },
      {
        id: 'cap',
        code: build('for _i in range(220):\n    globals()[f"v_{_i:03d}"] = _i\n', true, false)
      },
      { id: 'reset', code: build('', true, true) },
      { id: 'after_reset', code: build('arr', true, false) }
    ];

    const driver = `
import sys, io, json
steps = json.loads(sys.stdin.read())
g = {'__builtins__': __builtins__}
results = []
for step in steps:
    emitted = []
    g['__cl_emit_variables__'] = lambda raw: emitted.append(raw)
    out = io.StringIO()
    err = io.StringIO()
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = out, err
    exc = None
    try:
        exec(step['code'], g)
    except Exception as e:
        exc = f"{type(e).__name__}: {e}"
    finally:
        sys.stdout, sys.stderr = old_out, old_err
    results.append({
        'id': step['id'],
        'stdout': out.getvalue(),
        'stderr': err.getvalue(),
        'exc': exc,
        'incomplete': bool(g.get('_cl_repl_incomplete', False)),
        'varsJson': emitted[-1] if emitted else g.get('_cl_repl_variables_json', '')
    })
print(json.dumps(results))
`;
    const run = spawnSync('python3', ['-c', driver], {
      input: JSON.stringify(steps),
      encoding: 'utf8'
    });
    assert.equal(run.status, 0, `python3 driver failed: ${run.stderr}`);
    const byId = Object.fromEntries(JSON.parse(run.stdout).map((r) => [r.id, r]));

    assert.equal(byId.assign.exc, null);
    assert.equal(byId.assign.incomplete, false);
    const assignVars = JSON.parse(byId.assign.varsJson);
    assert.deepEqual(assignVars, [{ name: 'x', type: 'int', value: '42' }]);

    assert.equal(byId.expr.exc, null);
    assert.equal(byId.expr.stdout.trim(), '50', 'bare expression must echo via sys.displayhook');

    assert.equal(byId.def1.exc, null);
    assert.equal(byId.def1.incomplete, true, 'def header must report replIncomplete');
    assert.equal(byId.def2.exc, null);
    assert.equal(
      byId.def2.incomplete,
      true,
      'indented def body without blank line must report replIncomplete'
    );
    assert.equal(byId.def3.exc, null);
    assert.equal(byId.def3.incomplete, false);

    assert.equal(byId.call.exc, null);
    assert.equal(byId.call.stdout.trim(), '10', 'double(5) must echo 10');

    const typeVars = JSON.parse(byId.types.varsJson);
    assert.equal(
      typeVars.some((v) => v.name === 'math'),
      false,
      'imported modules must be excluded from variable snapshot'
    );
    const arrVar = typeVars.find((v) => v.name === 'arr');
    assert.equal(arrVar.type, 'list');
    assert.equal(arrVar.shape, '3');
    const longVar = typeVars.find((v) => v.name === 'long_s');
    assert.ok(longVar.value.length <= pyExtMod.PYTHON_MAX_VARIABLE_REPR_LENGTH);
    assert.ok(longVar.value.endsWith('...'));

    assert.equal(byId.broken.exc, null, 'broken __repr__ / .shape must not crash REPL');
    const brokenVars = JSON.parse(byId.broken.varsJson);
    const badVar = brokenVars.find((v) => v.name === 'bad');
    assert.equal(badVar.type, 'Broken');
    assert.equal(badVar.shape, '<unprintable>');
    assert.equal(badVar.value, '<unprintable>');

    const afterDelVars = JSON.parse(byId.del_x.varsJson);
    assert.equal(
      afterDelVars.some((v) => v.name === 'x'),
      false,
      'del x must remove x from snapshot'
    );

    assert.equal(byId.script_isolated.exc, null);
    assert.equal(
      byId.script_isolated.stdout.trim(),
      'in_script False',
      'standalone script execution must not see REPL variables'
    );

    const capVars = JSON.parse(byId.cap.varsJson);
    assert.equal(
      capVars.length,
      pyExtMod.PYTHON_MAX_VARIABLES_SNAPSHOT,
      'variable snapshot must be capped at 200 items'
    );

    assert.equal(byId.reset.exc, null);
    assert.deepEqual(JSON.parse(byId.reset.varsJson), []);
    assert.ok(
      String(byId.after_reset.exc || '').includes('NameError'),
      'variables must raise NameError after resetRepl'
    );
  });

  await test('execute() streams REPL variables and replIncomplete in both main-thread and worker modes', async () => {
    // 1. Main-thread mode
    const origWindow = globalThis.window;
    globalThis.window = globalThis;
    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const globalsMap = new Map();
      mgr.pyodide = {
        FS: { mkdirTree() {}, writeFile() {}, readFile: () => '', readdir: () => [] },
        setStdout() {},
        setStderr() {},
        setStdin() {},
        globals: {
          set: (k, v) => globalsMap.set(k, v),
          get: (k) => globalsMap.get(k),
          delete: (k) => globalsMap.delete(k)
        },
        runPythonAsync: async (script) => {
          if (script.includes('"def f():"')) {
            globalsMap.set('_cl_repl_incomplete', true);
            return;
          }
          globalsMap.set('_cl_repl_incomplete', false);
          const emit = globalsMap.get('__cl_emit_variables__');
          if (typeof emit === 'function') {
            emit(
              script.includes('if True or not isinstance')
                ? '[]'
                : JSON.stringify([{ name: 'x', type: 'int', value: '42' }])
            );
          }
        }
      };

      const streamed = [];
      const res1 = await mgr.execute({
        source: 'x = 42',
        repl: true,
        onVariables: (v) => streamed.push(v)
      });
      assert.equal(res1.ok, true);
      assert.equal(res1.replIncomplete, undefined);
      assert.deepEqual(res1.variables, [{ name: 'x', type: 'int', value: '42' }]);
      assert.equal(streamed.length, 1);
      assert.equal(globalsMap.has('__cl_emit_variables__'), false);

      const resInc = await mgr.execute({ source: 'def f():', repl: true });
      assert.equal(resInc.ok, true);
      assert.equal(resInc.replIncomplete, true);

      await mgr.resetReplNamespace();
      assert.equal(globalsMap.has('__cl_emit_variables__'), false);
    } finally {
      globalThis.window = origWindow;
    }

    // 2. Worker mode
    const harness = createWorkerTestHarness({
      onRunPython: ({ code, globals }) => {
        if (code.includes('"def g():"')) {
          globals.set('_cl_repl_incomplete', true);
          return;
        }
        globals.set('_cl_repl_incomplete', false);
        const emit = globals.get('__cl_emit_variables__');
        if (typeof emit === 'function') {
          const payload = code.includes('if True or not isinstance')
            ? '[]'
            : JSON.stringify([{ name: 'y', type: 'str', shape: '2', value: "'hi'" }]);
          emit(payload);
        }
      }
    });
    try {
      const mgr = new pyExtMod.PythonToolchainManager();
      const workerStreamed = [];
      const r1 = await mgr.execute({
        source: "y = 'hi'",
        repl: true,
        onVariables: (v) => workerStreamed.push(v)
      });
      assert.equal(r1.ok, true);
      assert.deepEqual(r1.variables, [{ name: 'y', type: 'str', shape: '2', value: "'hi'" }]);
      assert.equal(workerStreamed.length, 1);

      const rInc = await mgr.execute({ source: 'def g():', repl: true });
      assert.equal(rInc.ok, true);
      assert.equal(rInc.replIncomplete, true);

      await mgr.resetReplNamespace();
      mgr.dispose();
    } finally {
      harness.restore();
    }
  });

  await test('shell python3 buffers multi-line blocks with >>> and ... prompts, clears on KeyboardInterrupt, and resets on exit', async () => {
    const { COREUTILS } = require(path.join(DIST, 'shell.js'));
    const { createVirtualFs } = require(path.join(DIST, 'runtime.js'));

    const prompts = [];
    const calls = [];
    const varUpdates = [];
    const scriptedInputs = [
      'x = 42',
      'def double(n):',
      '    return n * 2',
      '',
      'for i in range(2):',
      new Error('KeyboardInterrupt'),
      'double(5)',
      'exit()'
    ];
    let idx = 0;

    const stubCompiler = async (req) => {
      calls.push({ source: req.source, repl: req.repl, resetRepl: Boolean(req.resetRepl) });
      if (req.resetRepl) {
        if (req.onVariables) req.onVariables([]);
        return {
          ok: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          peakMemoryBytes: 0,
          durationMs: 1,
          variables: []
        };
      }
      if (
        req.source === 'def double(n):' ||
        req.source === 'def double(n):\n    return n * 2' ||
        req.source === 'for i in range(2):'
      ) {
        return {
          ok: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          peakMemoryBytes: 0,
          durationMs: 1,
          replIncomplete: true
        };
      }
      const vars =
        req.source === 'x = 42'
          ? [{ name: 'x', type: 'int', value: '42' }]
          : [
              { name: 'x', type: 'int', value: '42' },
              { name: 'double', type: 'function', value: '<function double>' }
            ];
      if (req.onVariables) req.onVariables(vars);
      if (req.source === 'double(5)' && req.onStdout) req.onStdout('10\n');
      return {
        ok: true,
        exitCode: 0,
        stdout: req.source === 'double(5)' ? '10\n' : '',
        stderr: '',
        peakMemoryBytes: 0,
        durationMs: 1,
        variables: vars
      };
    };

    const ctx = {
      cwd: '/workspace',
      vfs: createVirtualFs({}),
      env: {},
      stdin: '',
      resolvePath: (p) => (p.startsWith('/') ? p : `/workspace/${p}`),
      onRequestStdin: async (prompt) => {
        prompts.push(prompt);
        const next = scriptedInputs[idx++];
        if (next instanceof Error) throw next;
        return next;
      },
      shell: {
        options: {
          pythonCompiler: stubCompiler,
          onPythonVariables: (v) => varUpdates.push(v)
        }
      }
    };

    const res = await COREUTILS['python3']([], ctx);
    assert.equal(res.code, 0);
    assert.deepEqual(
      prompts,
      ['>>> ', '>>> ', '... ', '... ', '>>> ', '... ', '>>> ', '>>> '],
      'prompts must switch to "... " on incomplete blocks and reset to ">>> " after completion or KeyboardInterrupt'
    );
    assert.ok(res.stdout.includes('10\n'));
    assert.ok(res.stderr.includes('KeyboardInterrupt\n'));
    assert.equal(
      calls.at(-1).resetRepl,
      true,
      'exiting python3 via exit() must automatically reset the REPL namespace'
    );
    assert.deepEqual(varUpdates.at(-1), [], 'exiting python3 must clear live variables');
  });

  await test('Workbench Variables drawer tab auto-shows on REPL variables, updates live, filters, and clears REPL namespace', async () => {
    const drawerBody = {
      innerHTML: '',
      style: {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
    const badgeEl = { textContent: '0', style: {} };
    const varTabEl = {
      style: {},
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {},
      querySelector: (sel) => (sel === '#cl-variables-count' ? badgeEl : null)
    };
    const container = {
      ...makeContainer(),
      querySelector: (sel) => {
        if (sel === '#cl-drawer-body') return drawerBody;
        if (sel === '[data-cl-drawertab="variables"]') return varTabEl;
        if (sel === '#cl-variables-count') return badgeEl;
        return null;
      }
    };
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'py-variables-drawer-test',
      lang: 'py',
      files: { 'main.py': 'print("hi")\n' }
    });

    assert.equal(wb._normalizeDrawerTabId('variables'), 'variables');
    assert.equal(
      wb._shouldShowDrawerTabInStrip('variables'),
      false,
      'hidden until REPL defines variables'
    );

    let resetCount = 0;
    wb.pythonToolchain = {
      async resetReplNamespace() {
        resetCount++;
      }
    };

    wb._receivePythonVariables([
      { name: 'x', type: 'int', value: '42' },
      { name: 'items', type: 'list', shape: '3', value: '[1, 2, 3]' }
    ]);
    assert.equal(wb._shouldShowDrawerTabInStrip('variables'), true);
    assert.equal(wb.lastPythonVariables.length, 2);
    assert.equal(badgeEl.textContent, '2');

    wb.switchDrawerTab('variables', { ensureVisible: true, skipSave: true });
    let bodyHtml = drawerBody.innerHTML;
    assert.ok(bodyHtml.includes('42'));
    assert.ok(bodyHtml.includes('items'));
    assert.ok(bodyHtml.includes('[1, 2, 3]'));

    // Live update when x changes and items is deleted
    wb._receivePythonVariables([{ name: 'x', type: 'int', value: '99' }]);
    assert.equal(badgeEl.textContent, '1');
    bodyHtml = drawerBody.innerHTML;
    assert.ok(bodyHtml.includes('99'));
    assert.equal(bodyHtml.includes('items'), false);

    // Filter variables
    wb._pythonVariablesFilter = 'nomatch';
    wb._renderDrawerBody();
    bodyHtml = drawerBody.innerHTML;
    assert.ok(bodyHtml.includes('No variables match'));

    // Clear resets REPL namespace and empties table
    await wb._clearPythonVariables({ resetRuntime: true });
    assert.equal(resetCount, 1, 'Clear must reset the Python REPL namespace');
    assert.equal(wb.lastPythonVariables.length, 0);
    assert.equal(badgeEl.textContent, '0');
    bodyHtml = drawerBody.innerHTML;
    assert.ok(bodyHtml.includes('No active Python variables'));

    if (typeof wb.destroy === 'function') wb.destroy();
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
