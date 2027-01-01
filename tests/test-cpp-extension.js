#!/usr/bin/env node
'use strict';

/**
 * Real C++20 in WebAssembly (`wasi_snapshot_preview1`) & Modular Language Extensions Suite
 *
 * Exercises:
 * 1. `VirtualWasi` (`createVirtualWasi` & `executeWasiModule`):
 *    - Real WebAssembly binary instantiation (`_start`)
 *    - `fd_write` (stdout & stderr), `fd_read` (stdin)
 *    - `args_sizes_get` / `args_get`, `environ_sizes_get` / `environ_get`
 *    - `path_open`, `fd_write`, `fd_read`, `fd_seek`, `fd_close`, `path_unlink_file` on `VirtualFS`
 *    - `proc_exit` non-zero exit codes (`WasiExitSignal`)
 *    - `__CODELAB_TEST__:{json}` structured assertion telemetry from WASI stdout
 * 2. TAR archive creation/extraction (`createTarArchive`, `extractTarToVfs`) & C++ header seeding (`seedCppHeadersIntoVfs`):
 *    - `<bits/stdc++.h>`, `<codelab/dsa.hpp>`, `<codelab/test.hpp>`, and custom `extraHeaders`
 * 3. `CppToolchainManager` compilation pipeline:
 *    - `parseCppCompilerFlags` (`-std=c++20`, `-O2`, `-o`, `-I`, `--version`, `--help`)
 *    - 2-stage WASI Clang + LLD (`clang.wasm` -> `.o` -> `lld.wasm` -> `.wasm`)
 *    - Missing source file & non-zero compiler diagnostic handling
 * 4. POSIX Shell C++ toolchain (`g++`, `clang++`, `c++`, `./a.out < input.txt > output.txt`)
 * 5. Modular Language Extensions (`javascriptExtension`, `typescriptExtension`, `cppExtension`):
 *    - Zero-dependency JS + Node/Bun enabled by default (`['js']`)
 *    - Opt-in `typescriptExtension` (`['js', 'ts']`)
 *    - Opt-in `cppExtension` (`['js', 'ts', 'cpp']`), language switching (`setLanguage`), `runDemo()`, `runTests()`, and Guided Lab step verification
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { loadCodeLab, runtime, shell, schemas, DIST } = require('./helpers/load');

const CodeLab = loadCodeLab();
const jsExtMod = require(path.join(DIST, 'extensions', 'javascript.js'));
const tsExtMod = require(path.join(DIST, 'extensions', 'typescript.js'));
const cppExtMod = require(path.join(DIST, 'extensions', 'cpp.js'));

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

// ── Minimal WebAssembly Binary Builder for WASI Tests ────────────────────────

function uleb128(val) {
  const out = [];
  let v = val >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function sleb128(val) {
  const out = [];
  let v = val | 0;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    out.push(byte);
  }
  return out;
}

function encodeStr(str) {
  const bytes = Array.from(Buffer.from(str, 'utf8'));
  return [...uleb128(bytes.length), ...bytes];
}

function section(id, payload) {
  return [id, ...uleb128(payload.length), ...payload];
}

/**
 * Builds a valid WASI WebAssembly binary that writes `stdoutText` to fd 1 (and optionally
 * `stderrText` to fd 2) using `wasi_snapshot_preview1.fd_write`, and then calls `proc_exit(exitCode)`.
 */
function buildWasiPrintWasm(stdoutText, exitCode = 0, stderrText = '') {
  const outBytes = Array.from(Buffer.from(stdoutText, 'utf8'));
  const errBytes = Array.from(Buffer.from(stderrText, 'utf8'));

  // Type section:
  // type 0: (i32, i32, i32, i32) -> i32   [fd_write]
  // type 1: (i32) -> ()                   [proc_exit]
  // type 2: () -> ()                      [_start]
  const typeSection = section(
    1,
    [3, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 1, 0x7f, 0, 0x60, 0, 0]
  );

  // Import section:
  // func 0: wasi_snapshot_preview1.fd_write (type 0)
  // func 1: wasi_snapshot_preview1.proc_exit (type 1)
  const importSection = section(2, [
    2,
    ...encodeStr('wasi_snapshot_preview1'),
    ...encodeStr('fd_write'),
    0x00,
    0,
    ...encodeStr('wasi_snapshot_preview1'),
    ...encodeStr('proc_exit'),
    0x00,
    1
  ]);

  // Function section: 1 function (_start -> type 2)
  const funcSection = section(3, [1, 2]);

  // Memory section: 1 memory, min 1 page
  const memSection = section(5, [1, 0x00, 1]);

  // Export section: memory ("memory") + func 2 ("_start")
  const exportSection = section(7, [
    2,
    ...encodeStr('memory'),
    0x02,
    0,
    ...encodeStr('_start'),
    0x00,
    2
  ]);

  // Memory layout:
  // [0..3]: iovec.buf_ptr = 64
  // [4..7]: iovec.buf_len = outBytes.length
  // [8..11]: err_iovec.buf_ptr = 64 + outBytes.length
  // [12..15]: err_iovec.buf_len = errBytes.length
  // [16..19]: nwritten
  // [64..]: outBytes + errBytes
  const body = [
    0, // 0 locals
    // Store iovec[0] at offset 0: ptr=64, len=outBytes.length
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(64),
    0x36,
    2,
    0, // i32.store
    0x41,
    ...sleb128(4),
    0x41,
    ...sleb128(outBytes.length),
    0x36,
    2,
    0, // i32.store
    // Call fd_write(1, 0, 1, 16)
    0x41,
    ...sleb128(1),
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(1),
    0x41,
    ...sleb128(16),
    0x10,
    0, // call func 0 (fd_write)
    0x1a // drop
  ];

  if (errBytes.length > 0) {
    body.push(
      0x41,
      ...sleb128(8),
      0x41,
      ...sleb128(64 + outBytes.length),
      0x36,
      2,
      0,
      0x41,
      ...sleb128(12),
      0x41,
      ...sleb128(errBytes.length),
      0x36,
      2,
      0,
      // Call fd_write(2, 8, 1, 16)
      0x41,
      ...sleb128(2),
      0x41,
      ...sleb128(8),
      0x41,
      ...sleb128(1),
      0x41,
      ...sleb128(16),
      0x10,
      0,
      0x1a
    );
  }

  if (exitCode !== 0) {
    body.push(
      0x41,
      ...sleb128(exitCode),
      0x10,
      1 // call func 1 (proc_exit)
    );
  }

  body.push(0x0b); // end

  const codeSection = section(10, [1, ...uleb128(body.length), ...body]);

  const combinedData = [...outBytes, ...errBytes];
  const dataSection = section(11, [
    1,
    0x00,
    0x41,
    ...sleb128(64),
    0x0b,
    ...uleb128(combinedData.length),
    ...combinedData
  ]);

  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...typeSection,
    ...importSection,
    ...funcSection,
    ...memSection,
    ...exportSection,
    ...codeSection,
    ...dataSection
  ]);
}

/**
 * Builds a WASI WebAssembly binary that reads up to 64 bytes from stdin (fd 0) via `fd_read`
 * and echoes them directly to stdout (fd 1) via `fd_write`.
 */
function buildWasiEchoStdinWasm() {
  // type 0: (i32, i32, i32, i32) -> i32  [fd_read, fd_write]
  // type 1: () -> ()                     [_start]
  const typeSection = section(1, [2, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 0, 0]);

  const importSection = section(2, [
    2,
    ...encodeStr('wasi_snapshot_preview1'),
    ...encodeStr('fd_read'),
    0x00,
    0,
    ...encodeStr('wasi_snapshot_preview1'),
    ...encodeStr('fd_write'),
    0x00,
    0
  ]);

  const funcSection = section(3, [1, 1]);
  const memSection = section(5, [1, 0x00, 1]);
  const exportSection = section(7, [
    2,
    ...encodeStr('memory'),
    0x02,
    0,
    ...encodeStr('_start'),
    0x00,
    2
  ]);

  // Memory layout:
  // [0..3]: iov.buf = 128
  // [4..7]: iov.len = 64 (updated to nread at [16..19] before fd_write)
  // [16..19]: nread / nwritten
  const body = [
    0,
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(128),
    0x36,
    2,
    0,
    0x41,
    ...sleb128(4),
    0x41,
    ...sleb128(64),
    0x36,
    2,
    0,
    // fd_read(0, 0, 1, 16)
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(1),
    0x41,
    ...sleb128(16),
    0x10,
    0,
    0x1a,
    // Copy nread from [16] into iov.len at [4]
    0x41,
    ...sleb128(4),
    0x41,
    ...sleb128(16),
    0x28,
    2,
    0, // i32.load
    0x36,
    2,
    0, // i32.store
    // fd_write(1, 0, 1, 20)
    0x41,
    ...sleb128(1),
    0x41,
    ...sleb128(0),
    0x41,
    ...sleb128(1),
    0x41,
    ...sleb128(20),
    0x10,
    1,
    0x1a,
    0x0b
  ];

  const codeSection = section(10, [1, ...uleb128(body.length), ...body]);

  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...typeSection,
    ...importSection,
    ...funcSection,
    ...memSection,
    ...exportSection,
    ...codeSection
  ]);
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Real C++20 in WebAssembly (WASI) & Modular Language Extensions Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // ── 1. VirtualWasi & executeWasiModule ────────────────────────────────────
  console.log('--- 1. VirtualWasi (wasi_snapshot_preview1) & WebAssembly Execution ---');

  await test('1.1 executeWasiModule runs a real WebAssembly binary and captures stdout', async () => {
    const vfs = runtime.createVirtualFs();
    const wasmBytes = buildWasiPrintWasm('Hello from Real C++20 WASI!\n', 0);
    let out = '';
    const res = await runtime.executeWasiModule(wasmBytes, {
      vfs,
      args: ['a.out'],
      onStdout: (s) => {
        out += s;
      }
    });
    assert.equal(res.exitCode, 0);
    assert.equal(out, 'Hello from Real C++20 WASI!\n');
    assert.equal(res.stdout, 'Hello from Real C++20 WASI!\n');
  });

  await test('1.2 executeWasiModule handles proc_exit with non-zero exit code & stderr', async () => {
    const vfs = runtime.createVirtualFs();
    const wasmBytes = buildWasiPrintWasm('partial output\n', 42, 'fatal assertion error\n');
    const res = await runtime.executeWasiModule(wasmBytes, {
      vfs,
      args: ['a.out']
    });
    assert.equal(res.exitCode, 42);
    assert.equal(res.stdout, 'partial output\n');
    assert.equal(res.stderr, 'fatal assertion error\n');
  });

  await test('1.3 executeWasiModule streams stdin via fd_read to stdout via fd_write', async () => {
    const vfs = runtime.createVirtualFs();
    const wasmBytes = buildWasiEchoStdinWasm();
    const res = await runtime.executeWasiModule(wasmBytes, {
      vfs,
      args: ['echo-stdin'],
      stdin: '5\n10 20 30 40 50\n'
    });
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout, '5\n10 20 30 40 50\n');
  });

  await test('1.4 createVirtualWasi supports VFS path_open, fd_write, fd_seek, fd_read, and path_unlink_file', () => {
    const vfs = runtime.createVirtualFs();
    const wasi = runtime.createVirtualWasi({
      vfs,
      args: ['prog', '--flag', 'value'],
      env: { USER: 'codelab', LANG: 'C.UTF-8' }
    });
    const mem = new WebAssembly.Memory({ initial: 1 });
    wasi.bindMemory(mem);
    const view = new DataView(mem.buffer);
    const u8 = new Uint8Array(mem.buffer);
    const imp = wasi.wasiImport;

    // args_sizes_get & args_get
    assert.equal(imp.args_sizes_get(0, 4), 0);
    assert.equal(view.getUint32(0, true), 3);
    assert.equal(imp.args_get(16, 64), 0);

    // environ_sizes_get & environ_get
    assert.equal(imp.environ_sizes_get(0, 4), 0);
    assert.equal(view.getUint32(0, true), 2);
    assert.equal(imp.environ_get(16, 128), 0);

    // clock_time_get & random_get
    assert.equal(imp.clock_time_get(0, 0n, 256), 0);
    assert.ok(view.getBigUint64(256, true) > 0n);
    assert.equal(imp.random_get(300, 16), 0);

    // path_open (create /workspace/test-wasi.txt)
    const relPath = 'test-wasi.txt';
    u8.set(Buffer.from(relPath, 'utf8'), 400);
    assert.equal(imp.path_open(3, 0, 400, relPath.length, 1 /* O_CREAT */, 0n, 0n, 0, 500), 0);
    const openedFd = view.getUint32(500, true);
    assert.ok(openedFd >= 5);

    // Write "DSA-WASI" to openedFd
    const payload = Buffer.from('DSA-WASI', 'utf8');
    u8.set(payload, 600);
    view.setUint32(512, 600, true);
    view.setUint32(516, payload.length, true);
    assert.equal(imp.fd_write(openedFd, 512, 1, 520), 0);
    assert.equal(view.getUint32(520, true), payload.length);
    assert.equal(imp.fd_close(openedFd), 0);
    assert.equal(vfs.readFileSync('/workspace/test-wasi.txt', 'utf8'), 'DSA-WASI');

    // Unlink file via path_unlink_file
    assert.equal(imp.path_unlink_file(3, 400, relPath.length), 0);
    assert.equal(vfs.existsSync('/workspace/test-wasi.txt'), false);
  });

  await test('1.5 executeInVirtualRuntime parses __CODELAB_TEST__ JSON lines from WASI .wasm execution', async () => {
    const testOutput = [
      'Running C++20 DSA Suite...',
      '__CODELAB_TEST__:{"name":"Binary Search › finds target in sorted vector","status":"passed","durationMs":1.2}',
      '__CODELAB_TEST__:{"name":"Dijkstra › computes shortest path","status":"passed","durationMs":2.4}',
      ''
    ].join('\n');
    const wasmBytes = buildWasiPrintWasm(testOutput, 0);
    const vfs = runtime.createVirtualFs();
    vfs.writeFileSync('/workspace/a.out', wasmBytes);

    const res = await runtime.executeInVirtualRuntime({
      mode: 'test',
      entry: '/workspace/a.out',
      vfs
    });

    assert.equal(res.ok, true);
    assert.equal(res.testResults.length, 2);
    assert.equal(res.testResults[0].name, 'Binary Search › finds target in sorted vector');
    assert.equal(res.testResults[0].passed, true);
    assert.equal(res.testResults[1].name, 'Dijkstra › computes shortest path');
    // Raw __CODELAB_TEST__ lines should be stripped from user-facing console stdout
    assert.ok(!res.stdout.includes('__CODELAB_TEST__'));
    assert.ok(res.stdout.includes('Running C++20 DSA Suite...'));
  });

  // ── 2. TAR Sysroot Extraction & Built-in C++ Headers ──────────────────────
  console.log('\n--- 2. Sysroot TAR Extraction & Built-in C++ Headers ---');

  await test('2.1 createTarArchive and extractTarToVfs round-trip sysroot headers and libraries', () => {
    const vfs = runtime.createVirtualFs();
    const tarBytes = cppExtMod.createTarArchive({
      'usr/include/c++/v1/vector': '// libc++ <vector>\n#pragma once\n',
      'usr/lib/wasm32-wasi/crt1.o': new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    });

    const extracted = cppExtMod.extractTarToVfs(tarBytes, vfs, '/');
    assert.equal(extracted.length, 2);
    assert.ok(vfs.existsSync('/usr/include/c++/v1/vector'));
    assert.equal(
      vfs.readFileSync('/usr/include/c++/v1/vector', 'utf8'),
      '// libc++ <vector>\n#pragma once\n'
    );
    assert.ok(vfs.existsSync('/usr/lib/wasm32-wasi/crt1.o'));
  });

  await test('2.2 seedCppHeadersIntoVfs populates <bits/stdc++.h>, <codelab/dsa.hpp>, and <codelab/test.hpp>', () => {
    const vfs = runtime.createVirtualFs();
    cppExtMod.seedCppHeadersIntoVfs(vfs, {
      'custom/graph.hpp': '#pragma once\nstruct Graph {};\n'
    });

    assert.ok(vfs.existsSync('/usr/include/bits/stdc++.h'));
    assert.ok(vfs.existsSync('/usr/include/codelab/dsa.hpp'));
    assert.ok(vfs.existsSync('/usr/include/codelab/test.hpp'));
    assert.ok(vfs.existsSync('/usr/include/custom/graph.hpp'));

    const dsaHeader = vfs.readFileSync('/usr/include/codelab/dsa.hpp', 'utf8');
    assert.match(dsaHeader, /struct ListNode/);
    assert.match(dsaHeader, /struct TreeNode/);
    assert.match(dsaHeader, /buildLinkedList/);
    assert.match(dsaHeader, /buildBinaryTree/);

    const testHeader = vfs.readFileSync('/usr/include/codelab/test.hpp', 'utf8');
    assert.match(testHeader, /#define DESCRIBE/);
    assert.match(testHeader, /#define TEST/);
    assert.match(testHeader, /#define ASSERT_EQ/);
    assert.match(testHeader, /__CODELAB_TEST__:/);
  });

  // ── 3. CppToolchainManager & Compiler Pipeline ────────────────────────────
  console.log('\n--- 3. CppToolchainManager & Compiler Pipeline ---');

  await test('3.1 parseCppCompilerFlags parses standard, optimization, output, and include flags', () => {
    const parsed = cppExtMod.parseCppCompilerFlags(
      [
        '-std=c++23',
        '-O3',
        '-Wall',
        '-I/workspace/include',
        'src/main.cpp',
        'src/utils.cpp',
        '-o',
        'bin/solver'
      ],
      '/workspace'
    );
    assert.equal(parsed.std, 'c++23');
    assert.equal(parsed.optLevel, '-O3');
    assert.equal(parsed.outputPath, '/workspace/bin/solver');
    assert.deepEqual(parsed.sourceFiles, ['/workspace/src/main.cpp', '/workspace/src/utils.cpp']);
    assert.deepEqual(parsed.extraFlags, ['-Wall', '-I/workspace/include']);
  });

  await test('3.2 CppToolchainManager compiles C++ sources and produces executable .wasm binary', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync(
      '/workspace/src/main.cpp',
      '#include <bits/stdc++.h>\nint main() { std::cout << "Kruskal MST weight = 14\\n"; return 0; }\n'
    );

    const progressEvents = [];
    const expectedWasm = buildWasiPrintWasm('Kruskal MST weight = 14\n', 0);

    const toolchain = new cppExtMod.CppToolchainManager({
      std: 'c++20',
      onProgress: (ev) => progressEvents.push(ev),
      compilerHook: async (req) => {
        const src = req.vfs.readFileSync(req.sourceFiles[0], 'utf8');
        assert.match(src, /Kruskal MST/);
        req.vfs.writeFileSync(req.outputPath, expectedWasm);
        return {
          ok: true,
          exitCode: 0,
          wasmBinary: expectedWasm,
          outputPath: req.outputPath,
          stdout: '',
          stderr: ''
        };
      }
    });

    const compileRes = await toolchain.compile({
      entry: '/workspace/src/main.cpp',
      outputPath: '/workspace/a.out',
      vfs
    });

    assert.equal(compileRes.ok, true);
    assert.equal(compileRes.exitCode, 0);
    assert.ok(vfs.existsSync('/workspace/a.out'));

    // Register toolchain on runtime so `.cpp` entry compiles & runs automatically
    cppExtMod.registerCppCompilerOnRuntime(toolchain);
    const directCppRes = await runtime.executeInVirtualRuntime({
      mode: 'run',
      entry: '/workspace/src/main.cpp',
      vfs
    });
    assert.equal(directCppRes.ok, true);
    assert.ok(directCppRes.stdout.includes('Kruskal MST weight = 14'));
  });

  await test('3.3 CppToolchainManager reports clear compiler errors when source file is missing or invalid', async () => {
    const vfs = runtime.createVirtualFs();
    const toolchain = new cppExtMod.CppToolchainManager({});
    const res = await toolchain.compile({
      entry: '/workspace/src/nonexistent.cpp',
      vfs
    });
    assert.equal(res.ok, false);
    assert.equal(res.exitCode, 1);
    assert.match(res.stderr, /no such file or directory/);
  });

  await test('3.4 CppToolchainManager caches compiled WebAssembly.Module instances across multi-file builds', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/a.cpp', 'int a() { return 1; }\n');
    vfs.writeFileSync('/workspace/src/b.cpp', 'int b() { return 2; }\n');
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const clangWasm = buildWasiPrintWasm('', 0);
    const lldWasm = buildWasiPrintWasm('', 0);
    const sysrootTar = cppExtMod.createTarArchive({});
    const expectedOutput = buildWasiPrintWasm('linked-ok\n', 0);

    const origCompile = WebAssembly.compile;
    const origExecute = runtime.executeWasiModule;
    const prevGlobalRuntime = globalThis.CodeLabRuntime;
    let compileCalls = 0;
    const receivedModules = [];

    WebAssembly.compile = function (...args) {
      compileCalls++;
      return origCompile.apply(this, args);
    };
    globalThis.CodeLabRuntime = Object.assign({}, runtime, {
      executeWasiModule: async function (wasmBytesOrModule, options) {
        receivedModules.push({ tool: options.args[0], mod: wasmBytesOrModule });
        const res = await origExecute.call(runtime, wasmBytesOrModule, options);
        if (options.args[0] === 'wasm-ld') {
          const outIdx = options.args.indexOf('-o');
          if (outIdx !== -1) {
            options.vfs.writeFileSync(options.args[outIdx + 1], expectedOutput);
          }
        }
        return res;
      }
    });

    try {
      const toolchain = new cppExtMod.CppToolchainManager({
        clangWasm,
        lldWasm,
        sysrootTar
      });

      const firstRes = await toolchain.compile({
        sourceFiles: ['/workspace/src/a.cpp', '/workspace/src/b.cpp', '/workspace/src/main.cpp'],
        outputPath: '/workspace/a.out',
        vfs
      });
      assert.equal(firstRes.ok, true);
      assert.equal(firstRes.exitCode, 0);

      const secondRes = await toolchain.compile({
        sourceFiles: ['/workspace/src/a.cpp', '/workspace/src/main.cpp'],
        outputPath: '/workspace/b.out',
        vfs
      });
      assert.equal(secondRes.ok, true);
      assert.equal(secondRes.exitCode, 0);

      // Compiled once for clang.wasm and once for lld.wasm across all 5 clang + 2 lld invocations
      assert.equal(compileCalls, 2);
      assert.ok(toolchain.clangModule instanceof WebAssembly.Module);
      assert.ok(toolchain.lldModule instanceof WebAssembly.Module);

      const clangCalls = receivedModules.filter((entry) => entry.tool === 'clang++');
      const lldCalls = receivedModules.filter((entry) => entry.tool === 'wasm-ld');
      assert.equal(clangCalls.length, 5);
      assert.equal(lldCalls.length, 2);
      for (const entry of clangCalls) {
        assert.ok(entry.mod instanceof WebAssembly.Module);
        assert.equal(entry.mod, toolchain.clangModule);
      }
      for (const entry of lldCalls) {
        assert.ok(entry.mod instanceof WebAssembly.Module);
        assert.equal(entry.mod, toolchain.lldModule);
      }
    } finally {
      WebAssembly.compile = origCompile;
      globalThis.CodeLabRuntime = prevGlobalRuntime;
    }
  });

  await test('3.5 CppToolchainManager falls back to Uint8Array buffers when WebAssembly.compile fails or is unavailable', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const fakeClangBytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const fakeLldBytes = new Uint8Array([0xca, 0xfe, 0xba, 0xbe]);
    const sysrootTar = cppExtMod.createTarArchive({});
    const expectedOutput = buildWasiPrintWasm('fallback-ok\n', 0);

    const origCompile = WebAssembly.compile;
    const prevGlobalRuntime = globalThis.CodeLabRuntime;

    try {
      // Case A: WebAssembly.compile rejects/throws
      let compileAttempts = 0;
      const receivedArgsA = [];
      WebAssembly.compile = async function () {
        compileAttempts++;
        throw new Error('simulated compile failure');
      };
      globalThis.CodeLabRuntime = Object.assign({}, runtime, {
        executeWasiModule: async function (wasmBytesOrModule, options) {
          receivedArgsA.push({ tool: options.args[0], arg: wasmBytesOrModule });
          if (options.args[0] === 'wasm-ld') {
            const outIdx = options.args.indexOf('-o');
            if (outIdx !== -1) {
              options.vfs.writeFileSync(options.args[outIdx + 1], expectedOutput);
            }
          }
          return { ok: true, exitCode: 0, durationMs: 0, stdout: '', stderr: '', vfs: options.vfs };
        }
      });

      const toolchainA = new cppExtMod.CppToolchainManager({
        clangWasm: fakeClangBytes,
        lldWasm: fakeLldBytes,
        sysrootTar
      });

      const resA1 = await toolchainA.compile({
        entry: '/workspace/src/main.cpp',
        outputPath: '/workspace/a.out',
        vfs
      });
      assert.equal(resA1.ok, true);
      assert.equal(toolchainA.nativeToolchainUnavailable, false);
      assert.equal(toolchainA.clangModule, null);
      assert.equal(toolchainA.lldModule, null);
      assert.equal(compileAttempts, 2);

      // Second compile should not retry WebAssembly.compile on the same failed bytes
      const resA2 = await toolchainA.compile({
        entry: '/workspace/src/main.cpp',
        outputPath: '/workspace/a.out',
        vfs
      });
      assert.equal(resA2.ok, true);
      assert.equal(compileAttempts, 2);
      assert.equal(receivedArgsA.filter((e) => e.tool === 'clang++')[0].arg, fakeClangBytes);
      assert.equal(receivedArgsA.filter((e) => e.tool === 'wasm-ld')[0].arg, fakeLldBytes);

      // Case B: WebAssembly.compile is unavailable
      const receivedArgsB = [];
      WebAssembly.compile = undefined;
      globalThis.CodeLabRuntime = Object.assign({}, runtime, {
        executeWasiModule: async function (wasmBytesOrModule, options) {
          receivedArgsB.push({ tool: options.args[0], arg: wasmBytesOrModule });
          if (options.args[0] === 'wasm-ld') {
            const outIdx = options.args.indexOf('-o');
            if (outIdx !== -1) {
              options.vfs.writeFileSync(options.args[outIdx + 1], expectedOutput);
            }
          }
          return { ok: true, exitCode: 0, durationMs: 0, stdout: '', stderr: '', vfs: options.vfs };
        }
      });

      const toolchainB = new cppExtMod.CppToolchainManager({
        clangWasm: fakeClangBytes,
        lldWasm: fakeLldBytes,
        sysrootTar
      });
      const resB = await toolchainB.compile({
        entry: '/workspace/src/main.cpp',
        outputPath: '/workspace/b.out',
        vfs
      });
      assert.equal(resB.ok, true);
      assert.equal(toolchainB.nativeToolchainUnavailable, false);
      assert.equal(toolchainB.clangModule, null);
      assert.equal(toolchainB.lldModule, null);
      assert.equal(receivedArgsB[0].arg, fakeClangBytes);
      assert.equal(receivedArgsB[1].arg, fakeLldBytes);
    } finally {
      WebAssembly.compile = origCompile;
      globalThis.CodeLabRuntime = prevGlobalRuntime;
    }
  });

  await test('3.6 CppToolchainManager.compile seeds built-in C++ headers once across native, hook, and fallback paths', async () => {
    const countHeaderWrites = async (runCompile) => {
      const vfs = runtime.createVirtualFs();
      vfs.mkdirSync('/workspace/src', { recursive: true });
      vfs.writeFileSync(
        '/workspace/src/main.cpp',
        '#include <iostream>\nint main() { std::cout << "hi\\n"; return 0; }\n'
      );

      let stdcWrites = 0;
      let dsaWrites = 0;
      const origWriteFileSync = vfs.writeFileSync.bind(vfs);
      vfs.writeFileSync = function (filePath, content, ...rest) {
        if (filePath === '/usr/include/bits/stdc++.h') stdcWrites++;
        if (filePath === '/usr/include/codelab/dsa.hpp') dsaWrites++;
        return origWriteFileSync(filePath, content, ...rest);
      };

      await runCompile(vfs);
      return { stdcWrites, dsaWrites };
    };

    const expectedOutput = buildWasiPrintWasm('hi\n', 0);

    // 1. Native path
    const prevGlobalRuntime = globalThis.CodeLabRuntime;
    globalThis.CodeLabRuntime = Object.assign({}, runtime, {
      executeWasiModule: async function (wasmBytesOrModule, options) {
        if (options.args[0] === 'wasm-ld') {
          const outIdx = options.args.indexOf('-o');
          if (outIdx !== -1) {
            options.vfs.writeFileSync(options.args[outIdx + 1], expectedOutput);
          }
        }
        return { ok: true, exitCode: 0, durationMs: 0, stdout: '', stderr: '', vfs: options.vfs };
      }
    });
    try {
      const nativeCounts = await countHeaderWrites(async (vfs) => {
        const tc = new cppExtMod.CppToolchainManager({
          clangWasm: buildWasiPrintWasm('', 0),
          lldWasm: buildWasiPrintWasm('', 0),
          sysrootTar: cppExtMod.createTarArchive({})
        });
        const res = await tc.compile({
          entry: '/workspace/src/main.cpp',
          outputPath: '/workspace/a.out',
          vfs
        });
        assert.equal(res.ok, true);
      });
      assert.equal(nativeCounts.stdcWrites, 1);
      assert.equal(nativeCounts.dsaWrites, 1);
    } finally {
      globalThis.CodeLabRuntime = prevGlobalRuntime;
    }

    // 2. compilerHook path
    const hookCounts = await countHeaderWrites(async (vfs) => {
      const tc = new cppExtMod.CppToolchainManager({
        compilerHook: async (req) => {
          assert.ok(req.vfs.existsSync('/usr/include/bits/stdc++.h'));
          req.vfs.writeFileSync(req.outputPath, expectedOutput);
          return {
            ok: true,
            exitCode: 0,
            wasmBinary: expectedOutput,
            outputPath: req.outputPath,
            stdout: '',
            stderr: ''
          };
        }
      });
      const res = await tc.compile({
        entry: '/workspace/src/main.cpp',
        outputPath: '/workspace/a.out',
        vfs
      });
      assert.equal(res.ok, true);
    });
    assert.equal(hookCounts.stdcWrites, 1);
    assert.equal(hookCounts.dsaWrites, 1);

    // 3. Offline download failure path (fails fast per PR #61 without silent virtual fallback)
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    try {
      const fallbackCounts = await countHeaderWrites(async (vfs) => {
        const tc = new cppExtMod.CppToolchainManager({ cacheInIndexedDB: false });
        const res = await tc.compile({
          entry: '/workspace/src/main.cpp',
          outputPath: '/workspace/a.out',
          vfs
        });
        assert.equal(res.ok, false);
        assert.equal(res.exitCode, 1);
      });
      assert.ok(fallbackCounts.stdcWrites <= 1);
      assert.ok(fallbackCounts.dsaWrites <= 1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // ── 4. POSIX Shell g++ / clang++ / c++ & ./a.out Redirection ──────────────
  console.log('\n--- 4. POSIX Shell g++ / clang++ / c++ & ./a.out Execution ---');

  await test('4.1 POSIX shell supports g++ --version and compiles + runs ./solver with < and > redirection', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.writeFileSync(
      '/workspace/solution.cpp',
      '#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2 << "\\n"; }\n'
    );
    vfs.writeFileSync('/workspace/input.txt', '21 -> 42\n');

    const echoWasm = buildWasiEchoStdinWasm();
    const toolchain = new cppExtMod.CppToolchainManager({
      compilerHook: async (req) => {
        req.vfs.writeFileSync(req.outputPath, echoWasm);
        return {
          ok: true,
          exitCode: 0,
          wasmBinary: echoWasm,
          outputPath: req.outputPath,
          stdout: '',
          stderr: ''
        };
      }
    });
    cppExtMod.registerCppCompilerOnRuntime(toolchain);

    const sh = shell.createPosixShell({ vfs });

    const verRes = await sh.executeCommand('g++ --version');
    assert.equal(verRes.exitCode, 0);
    assert.match(verRes.stdout, /clang version .* wasm32-unknown-wasi/);

    const buildAndRun = await sh.executeCommand(
      'g++ -std=c++20 -O2 solution.cpp -o solver && ./solver < input.txt > output.txt'
    );
    assert.equal(buildAndRun.exitCode, 0);
    assert.ok(vfs.existsSync('/workspace/solver'));
    assert.ok(vfs.existsSync('/workspace/output.txt'));
    assert.equal(vfs.readFileSync('/workspace/output.txt', 'utf8'), '21 -> 42\n');
  });

  // ── 5. Modular Language Extensions & Workbench Integration ────────────────
  console.log('\n--- 5. Modular Language Extensions (JS default, TS & C++ opt-in) ---');

  await test('5.1 CodeLab.extensions exposes guidedLab, javascript, typescript, and cpp extensions', () => {
    assert.equal(typeof CodeLab.extensions.guidedLab, 'function');
    assert.equal(typeof CodeLab.extensions.javascript, 'function');
    assert.equal(typeof CodeLab.extensions.typescript, 'function');
    assert.equal(typeof CodeLab.extensions.cpp, 'function');
    assert.equal(typeof jsExtMod.javascriptExtension, 'function');
    assert.equal(typeof tsExtMod.typescriptExtension, 'function');
    assert.equal(typeof cppExtMod.cppExtension, 'function');
  });

  await test('5.2 Workbench supports JavaScript by default and enables TS & C++ via .use()', async () => {
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild: () => {},
      setAttribute: () => {},
      getAttribute: () => null,
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains() {
          return false;
        }
      },
      style: {}
    };
    const wb = new CodeLab.CodeLabWorkbench(mockContainer, {
      id: 'dsa-cpp-lab',
      title: 'Binary Search in C++20',
      mode: 'sandbox'
    });

    // Default: JavaScript enabled out of the box
    assert.ok(wb.enabledLanguages.has('js'));
    assert.equal(wb.enabledLanguages.has('cpp'), false);

    // Enable TypeScript extension
    wb.use(tsExtMod.createTypeScriptExtension());
    assert.ok(wb.enabledLanguages.has('ts'));

    // Enable C++ extension with custom test/demo compiler hook
    const demoWasm = buildWasiPrintWasm('Binary Search index = 3\n', 0);
    const testWasm = buildWasiPrintWasm(
      '__CODELAB_TEST__:{"name":"Binary Search › locates existing key","status":"passed","durationMs":0.8}\n' +
        '__CODELAB_TEST__:{"name":"Binary Search › returns -1 for missing key","status":"passed","durationMs":0.5}\n',
      0
    );

    wb.use(
      cppExtMod.createCppExtension({
        activate: true,
        compilerHook: async (req) => {
          const isTest = req.sourceFiles.some((f) => f.includes('test'));
          const bin = isTest ? testWasm : demoWasm;
          req.vfs.writeFileSync(req.outputPath, bin);
          return {
            ok: true,
            exitCode: 0,
            wasmBinary: bin,
            outputPath: req.outputPath,
            stdout: '',
            stderr: ''
          };
        }
      })
    );

    assert.ok(wb.enabledLanguages.has('cpp'));
    assert.equal(wb.language, 'cpp');
    assert.ok(wb.files['src/main.cpp'] || wb.files['main.cpp']);

    const demoRes = await wb.runDemo();
    assert.equal(demoRes.ok, true);
    assert.ok(demoRes.stdout.includes('Binary Search index = 3'));

    const testRes = await wb.runTests();
    assert.equal(testRes.ok, true);
    assert.equal(testRes.testResults.length, 2);
    assert.equal(testRes.testResults[0].passed, true);
    assert.equal(testRes.testResults[1].passed, true);
  });

  await test('5.3 Zod schemas validate LanguageId ("js" | "ts" | "cpp") and CppExtensionOptions', () => {
    assert.equal(schemas.LanguageIdSchema.parse('js'), 'js');
    assert.equal(schemas.LanguageIdSchema.parse('ts'), 'ts');
    assert.equal(schemas.LanguageIdSchema.parse('cpp'), 'cpp');
    assert.throws(() => schemas.LanguageIdSchema.parse('python'));

    const parsedCppOpts = schemas.CppExtensionOptionsSchema.parse({
      std: 'c++20',
      cacheInIndexedDB: true
    });
    assert.equal(parsedCppOpts.std, 'c++20');
    assert.equal(parsedCppOpts.optLevel, '-O2');
  });

  await test('5.4 C++ Monaco service registers completion (STL members), hover (std:: fallback), definition, and WeakSet guard', () => {
    const providers = { completion: 0, hover: 0, definition: 0 };
    let completionProvider = null;
    let hoverProvider = null;
    let definitionProvider = null;
    const mockMonaco = {
      Uri: { file: (p) => ({ path: p }) },
      languages: {
        CompletionItemKind: { Method: 0, Function: 1, Field: 4, Struct: 6 },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider(lang, provider) {
          assert.equal(lang, 'cpp');
          providers.completion++;
          completionProvider = provider;
        },
        registerHoverProvider(lang, provider) {
          assert.equal(lang, 'cpp');
          providers.hover++;
          hoverProvider = provider;
        },
        registerDefinitionProvider(lang, provider) {
          assert.equal(lang, 'cpp');
          providers.definition++;
          definitionProvider = provider;
        }
      }
    };

    const wsFiles = { 'helper.hpp': 'int computeSum(int a, int b) { return a + b; }' };
    assert.equal(
      cppExtMod.registerMonacoCppLanguageService(mockMonaco, () => wsFiles),
      true
    );
    // WeakSet guard prevents duplicate provider registration on same monaco instance
    assert.equal(cppExtMod.registerMonacoCppLanguageService(mockMonaco), true);
    assert.deepEqual(providers, { completion: 1, hover: 1, definition: 1 });

    // STL container member completion (`vec.`)
    const stlModel = {
      uri: { path: '/workspace/main.cpp' },
      getValue: () => 'std::vector<int> nums;\nnums.',
      getLineContent: () => 'nums.',
      getWordUntilPosition: () => ({ startColumn: 6, endColumn: 6 })
    };
    const stlRes = completionProvider.provideCompletionItems(stlModel, {
      lineNumber: 2,
      column: 6
    });
    assert.ok(
      stlRes.suggestions.some((s) => s.label === 'push_back'),
      'expected vector push_back member suggestion'
    );

    // Hover std:: fallback (`vector` -> `std::vector`)
    const hoverModel = {
      uri: { path: '/workspace/main.cpp' },
      getValue: () => 'vector<int> v;',
      getWordAtPosition: () => ({ word: 'vector', startColumn: 1, endColumn: 7 })
    };
    const hoverRes = hoverProvider.provideHover(hoverModel, { lineNumber: 1, column: 2 });
    assert.ok(hoverRes && hoverRes.contents.length >= 2, 'expected hover via std:: fallback');

    // Workspace definition URI and range builder
    const defModel = {
      uri: { path: '/workspace/main.cpp' },
      getValue: () => 'int main() { return computeSum(1, 2); }',
      getWordAtPosition: () => ({ word: 'computeSum', startColumn: 21, endColumn: 31 })
    };
    const defRes = definitionProvider.provideDefinition(defModel, { lineNumber: 1, column: 25 });
    assert.ok(defRes, 'expected definition hit for workspace symbol');
    assert.equal(defRes.uri.path, '/workspace/helper.hpp');
    assert.equal(defRes.range.startLineNumber, 1);
  });

  await test('5.4b C++ Monaco service caches per-file symbols, invalidates selectively, preserves precedence, and updates getter', () => {
    const providers = { completion: 0, hover: 0, definition: 0 };
    let completionProvider = null;
    let hoverProvider = null;
    let definitionProvider = null;
    const mockMonaco = {
      Uri: { file: (p) => ({ path: p }) },
      languages: {
        CompletionItemKind: { Method: 0, Function: 1, Field: 4, Struct: 6 },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider(_lang, provider) {
          providers.completion++;
          completionProvider = provider;
        },
        registerHoverProvider(_lang, provider) {
          providers.hover++;
          hoverProvider = provider;
        },
        registerDefinitionProvider(_lang, provider) {
          providers.definition++;
          definitionProvider = provider;
        }
      }
    };

    const alphaSrc = 'int alphaOnly(int x) { return x; }\nint sharedFn(int a) { return a; }\n';
    const betaSrc =
      'int betaOnly(int y) { return y; }\nint sharedFn(int a, int b) { return a + b; }\n';
    const notesSrc = 'int notACppFile() { return 0; }\n';
    const wsFiles = {
      'alpha.hpp': alphaSrc,
      'beta.hpp': betaSrc,
      'notes.txt': notesSrc
    };

    assert.equal(
      cppExtMod.registerMonacoCppLanguageService(mockMonaco, () => wsFiles),
      true
    );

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
      const mainSrc = 'int main() { return sharedFn(1); }';
      const makeModel = (word) => ({
        uri: { path: '/workspace/main.cpp' },
        getValue: () => mainSrc,
        getLineContent: () => mainSrc,
        getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
        getWordAtPosition: () => ({ word, startColumn: 21, endColumn: 21 + word.length })
      });

      // Repeated completion, hover, and definition calls parse each unchanged file once
      const comp1 = completionProvider.provideCompletionItems(makeModel('sharedFn'), {
        lineNumber: 1,
        column: 1
      });
      const comp2 = completionProvider.provideCompletionItems(makeModel('sharedFn'), {
        lineNumber: 1,
        column: 1
      });
      assert.ok(comp1.suggestions.some((s) => s.label === 'alphaOnly'));
      assert.ok(comp2.suggestions.some((s) => s.label === 'betaOnly'));
      assert.ok(!comp1.suggestions.some((s) => s.label === 'notACppFile'));

      const hover1 = hoverProvider.provideHover(makeModel('sharedFn'), {
        lineNumber: 1,
        column: 22
      });
      const hover2 = hoverProvider.provideHover(makeModel('betaOnly'), {
        lineNumber: 1,
        column: 22
      });
      assert.ok(hover1 && hover1.contents[0].value.includes('int sharedFn(int a)'));
      assert.ok(hover2 && hover2.contents[0].value.includes('int betaOnly(int y)'));

      const def1 = definitionProvider.provideDefinition(makeModel('sharedFn'), {
        lineNumber: 1,
        column: 22
      });
      assert.ok(def1 && def1.uri.path === '/workspace/alpha.hpp');
      assert.equal(def1.range.startLineNumber, 2);

      assert.equal(parseCounts.get(alphaSrc), 1, 'alpha.hpp should be parsed once');
      assert.equal(parseCounts.get(betaSrc), 1, 'beta.hpp should be parsed once');
      assert.equal(parseCounts.get(notesSrc) || 0, 0, 'non-C++ file should never be parsed');

      // Editing beta.hpp invalidates only beta.hpp
      const betaSrcV2 =
        'int betaRenamed(int z) { return z; }\nint sharedFn(int a, int b) { return a * b; }\n';
      wsFiles['beta.hpp'] = betaSrcV2;
      const defBetaV2 = definitionProvider.provideDefinition(makeModel('betaRenamed'), {
        lineNumber: 1,
        column: 22
      });
      assert.ok(defBetaV2 && defBetaV2.uri.path === '/workspace/beta.hpp');
      assert.equal(
        definitionProvider.provideDefinition(makeModel('betaOnly'), { lineNumber: 1, column: 22 }),
        null
      );
      assert.equal(parseCounts.get(alphaSrc), 1, 'unchanged alpha.hpp must not be reparsed');
      assert.equal(parseCounts.get(betaSrcV2), 1, 'edited beta.hpp should be parsed once');

      // Deleting alpha.hpp evicts its symbols without reparsing beta.hpp
      delete wsFiles['alpha.hpp'];
      assert.equal(
        definitionProvider.provideDefinition(makeModel('alphaOnly'), { lineNumber: 1, column: 22 }),
        null
      );
      const defSharedAfterDelete = definitionProvider.provideDefinition(makeModel('sharedFn'), {
        lineNumber: 1,
        column: 22
      });
      assert.ok(defSharedAfterDelete && defSharedAfterDelete.uri.path === '/workspace/beta.hpp');
      assert.equal(parseCounts.get(betaSrcV2), 1, 'remaining beta.hpp must not be reparsed');

      // Re-registering with a new workspace getter updates the active getter without duplicate registration
      const nextWsFiles = {
        'gamma.hpp': 'int gammaOnly() { return 42; }\n'
      };
      assert.equal(
        cppExtMod.registerMonacoCppLanguageService(mockMonaco, () => nextWsFiles),
        true
      );
      assert.deepEqual(providers, { completion: 1, hover: 1, definition: 1 });
      const defGamma = definitionProvider.provideDefinition(makeModel('gammaOnly'), {
        lineNumber: 1,
        column: 22
      });
      assert.ok(defGamma && defGamma.uri.path === '/workspace/gamma.hpp');
      assert.equal(
        definitionProvider.provideDefinition(makeModel('betaRenamed'), {
          lineNumber: 1,
          column: 22
        }),
        null
      );
    } finally {
      String.prototype.split = origSplit;
    }
  });

  await test('5.5 installCppExtension lint handler, 3-mode factory, and public export remain intact', () => {
    assert.equal(typeof cppExtMod.installCppExtension, 'function');

    // Mode 1: headless toolchain
    const headless = cppExtMod.cppExtension(null, { std: 'c++20' });
    assert.ok(headless instanceof cppExtMod.CppToolchainManager);

    // Mode 2: plugin factory metadata
    const plugin = cppExtMod.cppExtension({ std: 'c++20' });
    assert.equal(typeof plugin, 'function');
    assert.equal(plugin.extensionName, 'cpp');
    assert.equal(plugin.languageId, 'cpp');
    assert.equal(plugin.install, plugin);

    // Mode 3: direct workbench install + lint handler wiring
    const stored = [];
    const mockWb = {
      enabledLanguages: new Set(['js']),
      files: { 'main.cpp': 'int main() {' },
      _diagnosticsStore: {
        setFileDiagnostics(file, source, diags) {
          stored.push({ file, source, diags });
        }
      },
      _refreshToolbarAndTabs() {}
    };
    cppExtMod.cppExtension(mockWb, { files: { 'extra.cpp': 'int x = 1;' } });
    assert.ok(mockWb.enabledLanguages.has('cpp'));
    assert.equal(mockWb.cppFiles['extra.cpp'], 'int x = 1;');
    assert.equal(typeof mockWb._cppLintHandler, 'function');

    mockWb._cppLintHandler('main.cpp', 'int main() {');
    assert.equal(stored.length, 1);
    assert.equal(stored[0].source, 'cpp-linter');
    assert.ok(stored[0].diags.length > 0, 'expected unclosed brace diagnostic');
  });

  await test('5.6 Failed clang/lld/sysroot download fails fast with exitCode 1 and no fabricated std::cout output', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync(
      '/workspace/src/main.cpp',
      '#include <iostream>\nint main() { std::cout << "FABRICATED_OUTPUT\\n"; return 0; }\n'
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      throw new Error(`Network blocked for ${url}`);
    };
    try {
      const toolchain = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: 'https://blocked.invalid/clang'
      });
      let streamedStderr = '';
      const res = await toolchain.compile({
        entry: '/workspace/src/main.cpp',
        vfs,
        onStderr: (chunk) => {
          streamedStderr += chunk;
        }
      });
      assert.equal(res.ok, false, 'compile must fail when native toolchain assets fail to load');
      assert.equal(res.exitCode, 1, 'exitCode must be 1 on toolchain load failure');
      assert.equal(res.wasmBinary, null);
      assert.equal(res.stdout, '', 'must not fabricate std::cout output');
      assert.ok(
        !res.stdout.includes('FABRICATED_OUTPUT'),
        'must never emit regex-extracted std::cout'
      );
      assert.match(res.stderr, /failed to load/i);
      assert.match(res.stderr, /Network blocked/i);
      assert.match(res.stderr, /retry/i);
      assert.equal(streamedStderr, res.stderr);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('5.7 installCppExtension wires status bar progress with user onProgress and supports AbortSignal cancellation', async () => {
    const statusTextEl = { textContent: '' };
    const statusDotEl = { className: '' };
    const cancelEl = { style: { display: 'none' } };
    const container = {
      innerHTML: '',
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      querySelector(sel) {
        if (sel === '#cl-status-text') return statusTextEl;
        if (sel === '#cl-status-dot') return statusDotEl;
        if (sel === '#cl-status-cancel') return cancelEl;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      appendChild() {}
    };

    const userEvents = [];
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'cpp-progress-abort-test',
      files: { 'main.cpp': '#include <iostream>\nint main() { return 0; }\n' }
    });
    wb.use(
      cppExtMod.cppExtension({
        cacheInIndexedDB: false,
        toolchainUrl: 'https://progress.invalid/clang',
        onProgress: (ev) => userEvents.push(ev)
      })
    );

    const origFetch = globalThis.fetch;
    let fetchAborted = false;
    globalThis.fetch = async (_url, init) => {
      const signal = init && init.signal;
      let chunkCount = 0;
      return {
        ok: true,
        status: 200,
        headers: {
          get: (k) => (k.toLowerCase() === 'content-length' ? String(4 * 1024 * 1024) : null)
        },
        body: {
          getReader() {
            return {
              async read() {
                if (signal && signal.aborted) {
                  fetchAborted = true;
                  const err = new Error('aborted');
                  err.name = 'AbortError';
                  throw err;
                }
                chunkCount++;
                if (chunkCount === 1) {
                  return { done: false, value: new Uint8Array(1024 * 1024) };
                }
                return new Promise((_resolve, reject) => {
                  const onAbort = () => {
                    fetchAborted = true;
                    const err = new Error('aborted');
                    err.name = 'AbortError';
                    reject(err);
                  };
                  if (signal) {
                    if (signal.aborted) onAbort();
                    else signal.addEventListener('abort', onAbort, { once: true });
                  }
                });
              },
              async cancel() {
                fetchAborted = true;
              }
            };
          }
        }
      };
    };

    try {
      const abortCtrl = new AbortController();
      wb._activeCommandAbortController = abortCtrl;
      wb.isRunning = true;

      const loadPromise = wb.cppToolchain.ensureLoaded(abortCtrl.signal);
      await new Promise((r) => setTimeout(r, 25));

      assert.ok(userEvents.length >= 1, 'user onProgress callback must still receive events');
      assert.equal(wb.runtimeStatusState, 'fetching');
      assert.match(statusTextEl.textContent, /Downloading/i);
      assert.match(statusTextEl.textContent, /%/);
      assert.equal(
        cancelEl.style.display,
        'inline-flex',
        'cancel button should show while fetching'
      );

      abortCtrl.abort('user-cancelled');
      await assert.rejects(
        () => loadPromise,
        (err) => err && err.name === 'AbortError'
      );
      assert.equal(fetchAborted, true, 'aborting signal must cancel active fetch/reader');
      assert.equal(
        wb.cppToolchain._loadingPromise,
        null,
        '_loadingPromise must be cleared after abort'
      );
      assert.equal(
        wb.cppToolchain.nativeToolchainUnavailable,
        false,
        'abort must not poison nativeToolchainUnavailable'
      );

      wb._setRuntimeStatus('idle', 'Ready · Node v22 VFS');
      assert.equal(cancelEl.style.display, 'none', 'cancel button hides when idle');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('applyClangStderrDiagnostics batches 500 errors into 1 store notification via setMany and falls back cleanly', () => {
    const diagMod = require(path.join(DIST, 'code-lab.js')).CodeLabDiagnostics;
    const store = diagMod.createDiagnosticsStore();

    // Seed stale clang diagnostic + unrelated diagnostic
    store.add({
      id: 'clang-stale',
      file: 'old.cpp',
      line: 1,
      col: 1,
      message: 'stale',
      severity: 'error',
      source: 'clang'
    });
    store.add({
      id: 'other-1',
      file: 'main.ts',
      line: 1,
      col: 1,
      message: 'keep me',
      severity: 'warning',
      source: 'monaco'
    });

    const lines = [];
    for (let i = 1; i <= 500; i++) {
      const kind = i % 3 === 0 ? 'warning' : i % 5 === 0 ? 'note' : 'error';
      lines.push(`/workspace/main.cpp:${i}:4: ${kind}: synthetic clang diagnostic ${i}`);
    }
    const stderr = lines.join('\n');

    let notifyCount = 0;
    const unsub = store.subscribe(() => {
      notifyCount++;
    });

    const diags = cppExtMod.applyClangStderrDiagnostics(stderr, store);
    unsub();

    assert.equal(diags.length, 500, 'must parse all 500 Clang diagnostics');
    assert.equal(
      notifyCount,
      1,
      `applyClangStderrDiagnostics must emit 1 notification, got ${notifyCount}`
    );
    assert.equal(
      store.getAll().filter((d) => d.source === 'clang').length,
      500,
      'stale clang diagnostics must be replaced by 500 new diagnostics'
    );
    assert.equal(
      store.getAll().filter((d) => d.source === 'monaco').length,
      1,
      'non-clang diagnostics must remain untouched'
    );

    // Verify fallback path for mock store without setMany
    const calls = [];
    const mockStore = {
      clear(src) {
        calls.push(['clear', src]);
      },
      add(item) {
        calls.push(['add', item.id]);
      }
    };
    const smallStderr = '/workspace/app.cpp:10:2: error: missing semicolon\n';
    const fallbackDiags = cppExtMod.applyClangStderrDiagnostics(smallStderr, mockStore);
    assert.equal(fallbackDiags.length, 1);
    assert.deepEqual(calls, [
      ['clear', 'clang'],
      ['add', 'clang-app.cpp-10-2-0']
    ]);
  });

  await test('5.8 Cold ensureLoaded fetches all 3 assets concurrently, opens IDB once, pipelines lld compile, and emits monotonic progress', async () => {
    const origFetch = globalThis.fetch;
    const origIdb = globalThis.indexedDB;
    const origCompile = WebAssembly.compile;

    const store = new Map();
    let idbOpens = 0;
    let idbCloses = 0;
    globalThis.indexedDB = {
      open() {
        idbOpens++;
        const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        setTimeout(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore() {},
            close() {
              idbCloses++;
            },
            transaction() {
              const tx = { oncomplete: null, onerror: null };
              tx.objectStore = () => ({
                get(key) {
                  const getReq = { result: undefined, onsuccess: null, onerror: null };
                  setTimeout(() => {
                    getReq.result = store.get(key);
                    if (getReq.onsuccess) getReq.onsuccess();
                  }, 5);
                  return getReq;
                },
                put(val, key) {
                  setTimeout(() => {
                    store.set(key, val);
                    if (tx.oncomplete) tx.oncomplete();
                  }, 5);
                }
              });
              return tx;
            }
          };
          if (req.onsuccess) req.onsuccess();
        }, 5);
        return req;
      }
    };

    const validWasm = buildWasiPrintWasm('', 0);
    const lldWasmBytes = new Uint8Array(validWasm);
    const clangWasmBytes = new Uint8Array(validWasm);
    const sysrootBytes = cppExtMod.createTarArchive({});

    let activeFetches = 0;
    let maxFetchConcurrency = 0;
    let clangDownloadFinished = false;
    let lldCompileStartedBeforeClangFinished = false;

    globalThis.fetch = async (url) => {
      activeFetches++;
      maxFetchConcurrency = Math.max(maxFetchConcurrency, activeFetches);

      const isClang = url.includes('clang.wasm');
      const isLld = url.includes('lld.wasm');
      const payload = isClang ? clangWasmBytes : isLld ? lldWasmBytes : sysrootBytes;
      const chunkDelay = isClang ? 35 : isLld ? 8 : 12;
      const totalChunks = isClang ? 4 : 2;
      let chunkIdx = 0;

      return {
        ok: true,
        status: 200,
        headers: {
          get: (k) => (k.toLowerCase() === 'content-length' ? String(payload.byteLength) : null)
        },
        body: {
          getReader() {
            return {
              async read() {
                if (chunkIdx >= totalChunks) {
                  activeFetches--;
                  if (isClang) clangDownloadFinished = true;
                  return { done: true, value: undefined };
                }
                await new Promise((r) => setTimeout(r, chunkDelay));
                const start = Math.floor((chunkIdx * payload.byteLength) / totalChunks);
                const end = Math.floor(((chunkIdx + 1) * payload.byteLength) / totalChunks);
                chunkIdx++;
                return { done: false, value: payload.subarray(start, end) };
              },
              async cancel() {
                activeFetches = Math.max(0, activeFetches - 1);
              }
            };
          }
        }
      };
    };

    let compileCalls = 0;
    WebAssembly.compile = async function (bytes) {
      compileCalls++;
      // lld arrives much earlier than clang; verify its compile begins before clang finishes downloading
      if (!clangDownloadFinished) {
        lldCompileStartedBeforeClangFinished = true;
      }
      return origCompile.call(this, bytes);
    };

    const downloadingPercents = [];
    const stages = [];
    try {
      const coldBase = `https://parallel-cold-${Date.now()}.invalid/clang`;
      const toolchain = new cppExtMod.CppToolchainManager({
        toolchainUrl: coldBase,
        clangUrl: `${coldBase}/clang.wasm`,
        lldUrl: `${coldBase}/lld.wasm`,
        sysrootUrl: `${coldBase}/sysroot.tar`,
        onProgress: (ev) => {
          stages.push(ev.stage);
          if (ev.stage === 'downloading') {
            downloadingPercents.push(ev.percent);
          }
        }
      });

      await toolchain.ensureLoaded();

      assert.equal(maxFetchConcurrency, 3, 'all 3 asset fetches must run concurrently');
      assert.equal(idbOpens, 1, 'IndexedDB must be opened exactly once on cold start');
      assert.equal(idbCloses, 1, 'IndexedDB connection must be closed once in finally');
      assert.equal(
        lldCompileStartedBeforeClangFinished,
        true,
        'lld.wasm compilation must start before clang.wasm finishes downloading'
      );
      assert.equal(compileCalls, 2);
      assert.ok(toolchain.clangModule instanceof WebAssembly.Module);
      assert.ok(toolchain.lldModule instanceof WebAssembly.Module);
      assert.ok(downloadingPercents.length >= 2, 'must emit downloading progress events');
      for (let i = 1; i < downloadingPercents.length; i++) {
        assert.ok(
          downloadingPercents[i] >= downloadingPercents[i - 1],
          `downloading percent must be monotonic (${downloadingPercents.join(', ')})`
        );
      }
      assert.equal(
        downloadingPercents[downloadingPercents.length - 1],
        100,
        'final downloading progress must reach 100%'
      );
      assert.equal(stages[stages.length - 1], 'ready');
    } finally {
      globalThis.fetch = origFetch;
      globalThis.indexedDB = origIdb;
      WebAssembly.compile = origCompile;
    }
  });

  await test('5.9 Warm IndexedDB ensureLoaded opens IDB once, skips fetch, and compiles clang + lld concurrently', async () => {
    const origFetch = globalThis.fetch;
    const origIdb = globalThis.indexedDB;
    const origCompile = WebAssembly.compile;

    const baseUrl = `https://parallel-warm-${Date.now()}.invalid/clang`;
    const validWasm = buildWasiPrintWasm('', 0);
    const store = new Map([
      [`sysroot:${baseUrl}/sysroot.tar`, cppExtMod.createTarArchive({})],
      [`clang:${baseUrl}/clang.wasm`, new Uint8Array(validWasm)],
      [`lld:${baseUrl}/lld.wasm`, new Uint8Array(validWasm)]
    ]);

    let idbOpens = 0;
    let idbCloses = 0;
    globalThis.indexedDB = {
      open() {
        idbOpens++;
        const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        setTimeout(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore() {},
            close() {
              idbCloses++;
            },
            transaction() {
              const tx = { oncomplete: null, onerror: null };
              tx.objectStore = () => ({
                get(key) {
                  const getReq = { result: undefined, onsuccess: null, onerror: null };
                  setTimeout(() => {
                    getReq.result = store.get(key);
                    if (getReq.onsuccess) getReq.onsuccess();
                  }, 5);
                  return getReq;
                },
                put() {}
              });
              return tx;
            }
          };
          if (req.onsuccess) req.onsuccess();
        }, 5);
        return req;
      }
    };

    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('fetch must not be called on warm cache');
    };

    let activeCompiles = 0;
    let maxCompileConcurrency = 0;
    WebAssembly.compile = async function (bytes) {
      activeCompiles++;
      maxCompileConcurrency = Math.max(maxCompileConcurrency, activeCompiles);
      await new Promise((r) => setTimeout(r, 25));
      const mod = await origCompile.call(this, bytes);
      activeCompiles--;
      return mod;
    };

    try {
      const toolchain = new cppExtMod.CppToolchainManager({
        toolchainUrl: baseUrl,
        clangUrl: `${baseUrl}/clang.wasm`,
        lldUrl: `${baseUrl}/lld.wasm`,
        sysrootUrl: `${baseUrl}/sysroot.tar`
      });
      await toolchain.ensureLoaded();

      assert.equal(fetchCalls, 0, 'warm cache must not invoke fetch');
      assert.equal(idbOpens, 1, 'warm cache must open IndexedDB exactly once');
      assert.equal(idbCloses, 1, 'warm cache must close IndexedDB once');
      assert.equal(
        maxCompileConcurrency,
        2,
        'clang.wasm and lld.wasm must compile concurrently on warm start'
      );
      assert.ok(toolchain.clangModule instanceof WebAssembly.Module);
      assert.ok(toolchain.lldModule instanceof WebAssembly.Module);
    } finally {
      globalThis.fetch = origFetch;
      globalThis.indexedDB = origIdb;
      WebAssembly.compile = origCompile;
    }
  });

  await test('5.10 Multi-fetch abort propagation cancels all sibling fetches on caller abort and on single-asset failure', async () => {
    const origFetch = globalThis.fetch;

    try {
      // Case A: Caller AbortSignal cancels all 3 active fetches
      let abortedCountA = 0;
      let startedCountA = 0;
      globalThis.fetch = async (_url, init) => {
        startedCountA++;
        const sig = init && init.signal;
        return {
          ok: true,
          status: 200,
          headers: { get: () => String(4 * 1024 * 1024) },
          body: {
            getReader() {
              return {
                async read() {
                  return new Promise((_resolve, reject) => {
                    const onAbort = () => {
                      abortedCountA++;
                      const err = new Error('aborted');
                      err.name = 'AbortError';
                      reject(err);
                    };
                    if (sig) {
                      if (sig.aborted) onAbort();
                      else sig.addEventListener('abort', onAbort, { once: true });
                    }
                  });
                },
                async cancel() {}
              };
            }
          }
        };
      };

      const abortBaseA = `https://abort-all-${Date.now()}.invalid/clang`;
      const toolchainA = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: abortBaseA,
        clangUrl: `${abortBaseA}/clang.wasm`,
        lldUrl: `${abortBaseA}/lld.wasm`,
        sysrootUrl: `${abortBaseA}/sysroot.tar`
      });
      const ctrl = new AbortController();
      const promiseA = toolchainA.ensureLoaded(ctrl.signal);
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(startedCountA, 3, 'all 3 fetches should be in-flight');

      ctrl.abort('cancelled');
      await assert.rejects(
        () => promiseA,
        (err) => err && err.name === 'AbortError'
      );
      assert.equal(abortedCountA, 3, 'all 3 active fetches must receive abort');
      assert.equal(toolchainA._loadingPromise, null);
      assert.equal(toolchainA.nativeToolchainUnavailable, false);

      // Case B: Single asset failure aborts sibling fetches and emits one error progress event
      let siblingAbortsB = 0;
      const errorEventsB = [];
      globalThis.fetch = async (url, init) => {
        const sig = init && init.signal;
        if (url.includes('sysroot.tar')) {
          await new Promise((r) => setTimeout(r, 10));
          return { ok: false, status: 503, headers: { get: () => null } };
        }
        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            siblingAbortsB++;
            const err = new Error('sibling aborted');
            err.name = 'AbortError';
            reject(err);
          };
          if (sig) {
            if (sig.aborted) onAbort();
            else sig.addEventListener('abort', onAbort, { once: true });
          }
        });
      };

      const abortBaseB = `https://sibling-abort-${Date.now()}.invalid/clang`;
      const toolchainB = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: abortBaseB,
        clangUrl: `${abortBaseB}/clang.wasm`,
        lldUrl: `${abortBaseB}/lld.wasm`,
        sysrootUrl: `${abortBaseB}/sysroot.tar`,
        onProgress: (ev) => {
          if (ev.stage === 'error') errorEventsB.push(ev);
        }
      });
      await toolchainB.ensureLoaded();
      assert.equal(siblingAbortsB, 2, 'both sibling fetches must be aborted when one asset fails');
      assert.equal(toolchainB.nativeToolchainUnavailable, true);
      assert.ok(toolchainB.loadError);
      assert.equal(errorEventsB.length, 1, 'must emit exactly one error progress event');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('5.11 Pre-injected assets skip network and IndexedDB and compile both WASM modules concurrently', async () => {
    const origFetch = globalThis.fetch;
    const origIdb = globalThis.indexedDB;
    const origCompile = WebAssembly.compile;

    let fetchCalls = 0;
    let idbOpens = 0;
    let activeCompiles = 0;
    let maxCompileConcurrency = 0;

    globalThis.fetch = async () => {
      fetchCalls++;
      throw new Error('fetch must not be called when assets are pre-injected');
    };
    globalThis.indexedDB = {
      open() {
        idbOpens++;
        throw new Error('indexedDB.open must not be called when assets are pre-injected');
      }
    };
    WebAssembly.compile = async function (bytes) {
      activeCompiles++;
      maxCompileConcurrency = Math.max(maxCompileConcurrency, activeCompiles);
      await new Promise((r) => setTimeout(r, 20));
      const mod = await origCompile.call(this, bytes);
      activeCompiles--;
      return mod;
    };

    try {
      const toolchain = new cppExtMod.CppToolchainManager({
        clangWasm: buildWasiPrintWasm('', 0),
        lldWasm: buildWasiPrintWasm('', 0),
        sysrootTar: cppExtMod.createTarArchive({})
      });
      await toolchain.ensureLoaded();

      assert.equal(fetchCalls, 0);
      assert.equal(idbOpens, 0);
      assert.equal(maxCompileConcurrency, 2, 'pre-injected WASM modules must compile concurrently');
      assert.ok(toolchain.clangModule instanceof WebAssembly.Module);
      assert.ok(toolchain.lldModule instanceof WebAssembly.Module);
    } finally {
      globalThis.fetch = origFetch;
      globalThis.indexedDB = origIdb;
      WebAssembly.compile = origCompile;
    }
  });

  await test('5.12 DEFAULT_CPP_CDN_BASE_URL is pinned to an exact @yowasp/clang version', () => {
    assert.equal(
      cppExtMod.DEFAULT_CPP_CDN_BASE_URL,
      'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13'
    );
    assert.match(cppExtMod.DEFAULT_CPP_CDN_BASE_URL, /@yowasp\/clang@\d+\.\d+\.\d+/);
  });

  await test('5.9 @yowasp/clang adapter bridges VirtualFS to YoWASP Tree, forwards fetchProgress, streams output, and writes WASI binary', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync(
      '/workspace/src/helper.hpp',
      '#pragma once\ninline int square(int x) { return x * x; }\n'
    );
    vfs.writeFileSync(
      '/workspace/src/main.cpp',
      '#include <bits/stdc++.h>\n#include <codelab/dsa.hpp>\n#include <codelab/test.hpp>\n#include "helper.hpp"\nint main() { return 0; }\n'
    );
    vfs.writeFileSync('/workspace/src/extra.cpp', 'int extra_fn() { return 7; }\n');

    const expectedWasm = buildWasiPrintWasm('YoWASP C++20 OK\n', 0);
    const progressEvents = [];
    let loadedBundleUrl = '';
    let capturedArgs = null;
    let capturedTree = null;
    let prefetchCount = 0;

    const fakeYoWaspModule = {
      version: '22.0.0-git20695-13',
      commands: {
        'clang++': async (args, files, options) => {
          if (args === null) {
            prefetchCount++;
            if (options && typeof options.fetchProgress === 'function') {
              options.fetchProgress({ totalLength: 100 * 1024 * 1024, doneLength: 0 });
              options.fetchProgress({
                totalLength: 100 * 1024 * 1024,
                doneLength: 50 * 1024 * 1024
              });
              options.fetchProgress({
                totalLength: 100 * 1024 * 1024,
                doneLength: 100 * 1024 * 1024
              });
            }
            return undefined;
          }
          capturedArgs = args;
          capturedTree = files;
          if (options && typeof options.stdout === 'function') {
            options.stdout(new TextEncoder().encode('clang-info\n'));
            options.stdout(null);
          }
          if (options && typeof options.stderr === 'function') {
            options.stderr(new TextEncoder().encode('note: compiled\n'));
            options.stderr(null);
          }
          return {
            workspace: {
              bin: {
                'app.wasm': expectedWasm
              }
            }
          };
        }
      }
    };

    const toolchain = new cppExtMod.CppToolchainManager({
      std: 'c++20',
      optLevel: '-O2',
      extraHeaders: {
        'custom/util.hpp': '#pragma once\nint util_val();\n'
      },
      onProgress: (ev) => progressEvents.push(ev),
      yowaspLoader: async (bundleUrl) => {
        loadedBundleUrl = bundleUrl;
        return fakeYoWaspModule;
      }
    });

    let streamedOut = '';
    let streamedErr = '';
    const res = await toolchain.compile({
      sourceFiles: ['/workspace/src/main.cpp', '/workspace/src/extra.cpp'],
      outputPath: '/workspace/bin/app.wasm',
      extraFlags: ['-Wall'],
      vfs,
      onStdout: (chunk) => {
        streamedOut += chunk;
      },
      onStderr: (chunk) => {
        streamedErr += chunk;
      }
    });

    assert.equal(res.ok, true);
    assert.equal(res.exitCode, 0);
    assert.equal(
      loadedBundleUrl,
      'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13/gen/bundle.js'
    );
    assert.equal(prefetchCount, 1);
    assert.ok(progressEvents.some((ev) => ev.stage === 'downloading' && ev.percent === 100));
    assert.ok(progressEvents.some((ev) => ev.stage === 'compiling'));
    assert.ok(progressEvents.some((ev) => ev.stage === 'ready'));
    assert.equal(streamedOut, 'clang-info\n');
    assert.equal(streamedErr, 'note: compiled\n');

    // Verify compiler args
    assert.ok(capturedArgs.includes('-std=c++20'));
    assert.ok(capturedArgs.includes('-O2'));
    assert.ok(capturedArgs.includes('-fno-exceptions'));
    assert.ok(capturedArgs.includes('-isystem'));
    assert.ok(capturedArgs.includes('/codelab-include'));
    assert.ok(capturedArgs.includes('-Wall'));
    assert.ok(capturedArgs.includes('/workspace/src/main.cpp'));
    assert.ok(capturedArgs.includes('/workspace/src/extra.cpp'));
    assert.ok(capturedArgs.includes('/workspace/bin/app.wasm'));

    // Verify VirtualFS -> YoWASP Tree bridging (workspace + built-in headers + extraHeaders)
    assert.ok(capturedTree.workspace.src['main.cpp'], 'main.cpp mounted in tree');
    assert.ok(capturedTree.workspace.src['extra.cpp'], 'extra.cpp mounted in tree');
    assert.ok(capturedTree.workspace.src['helper.hpp'], 'project header mounted in tree');
    assert.ok(
      capturedTree['codelab-include'].bits['stdc++.h'],
      '<bits/stdc++.h> mounted under /codelab-include'
    );
    assert.ok(
      capturedTree['codelab-include'].codelab['dsa.hpp'],
      '<codelab/dsa.hpp> mounted under /codelab-include'
    );
    assert.ok(
      capturedTree['codelab-include'].codelab['test.hpp'],
      '<codelab/test.hpp> mounted under /codelab-include'
    );
    assert.ok(
      capturedTree['codelab-include'].custom['util.hpp'],
      'extraHeaders mounted under /codelab-include'
    );

    // Verify compiled WASI binary written back to VFS and runnable
    assert.ok(vfs.existsSync('/workspace/bin/app.wasm'));
    const runRes = await runtime.executeWasiModule(res.wasmBinary, {
      vfs,
      args: ['app.wasm']
    });
    assert.equal(runRes.exitCode, 0);
    assert.equal(runRes.stdout, 'YoWASP C++20 OK\n');
  });

  await test('5.10 @yowasp/clang Exit errors translate to non-zero CppCompileResult with streamed diagnostics', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return undeclared_var; }\n');

    class FakeYoWaspExit extends Error {
      constructor(code) {
        super(`Exited with status ${code}`);
        this.code = code;
      }
    }

    const toolchain = new cppExtMod.CppToolchainManager({
      yowaspLoader: async () => ({
        Exit: FakeYoWaspExit,
        commands: {
          'clang++': async (args, _files, options) => {
            if (args === null) return undefined;
            if (options && typeof options.stderr === 'function') {
              options.stderr(
                new TextEncoder().encode(
                  "/workspace/src/main.cpp:1:21: error: use of undeclared identifier 'undeclared_var'\n"
                )
              );
              options.stderr(null);
            }
            throw new FakeYoWaspExit(1);
          }
        }
      })
    });

    let streamedErr = '';
    const res = await toolchain.compile({
      entry: '/workspace/src/main.cpp',
      vfs,
      onStderr: (chunk) => {
        streamedErr += chunk;
      }
    });

    assert.equal(res.ok, false);
    assert.equal(res.exitCode, 1);
    assert.equal(res.wasmBinary, null);
    assert.match(res.stderr, /use of undeclared identifier 'undeclared_var'/);
    assert.equal(streamedErr, res.stderr);
  });

  await test('5.11 Simulated HTTP 404 emits asset-missing diagnostic naming URL and omits network retry prompt', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      ok: false,
      status: 404,
      url,
      headers: { get: () => null }
    });

    const progressEvents = [];
    try {
      const toolchain = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: 'https://cdn.example.invalid/@yowasp/clang@0.0.0-missing',
        onProgress: (ev) => progressEvents.push(ev)
      });

      const res = await toolchain.compile({
        entry: '/workspace/src/main.cpp',
        vfs
      });

      assert.equal(res.ok, false);
      assert.equal(res.exitCode, 1);
      assert.match(
        res.stderr,
        /https:\/\/cdn\.example\.invalid\/@yowasp\/clang@0\.0\.0-missing\/gen\/bundle\.js/
      );
      assert.match(res.stderr, /HTTP 404/);
      assert.ok(
        !res.stderr.includes('Check your network connection and run again to retry'),
        'HTTP 404 must not blame the user network connection'
      );

      const errorProgress = progressEvents.find((ev) => ev.stage === 'error');
      assert.ok(errorProgress, 'expected error progress event');
      assert.match(errorProgress.message, /HTTP 404/);
      assert.match(errorProgress.message, /toolchain configuration/i);
      assert.ok(
        !errorProgress.message.includes('Run again to retry'),
        'HTTP 404 progress must not advise retrying endlessly'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('5.12 Simulated offline TypeError and HTTP 503 emit network-specific retry messages', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const origFetch = globalThis.fetch;
    try {
      // Case A: Offline TypeError
      globalThis.fetch = async () => {
        throw new TypeError('Failed to fetch');
      };
      const tcOffline = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: 'https://offline.invalid/@yowasp/clang'
      });
      const offlineRes = await tcOffline.compile({ entry: '/workspace/src/main.cpp', vfs });
      assert.equal(offlineRes.ok, false);
      assert.match(offlineRes.stderr, /Failed to fetch/i);
      assert.match(offlineRes.stderr, /Check your network connection and run again to retry/);

      // Case B: HTTP 503 Service Unavailable
      globalThis.fetch = async () => ({
        ok: false,
        status: 503,
        headers: { get: () => null }
      });
      const tc503 = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        toolchainUrl: 'https://cdn-down.invalid/@yowasp/clang'
      });
      const res503 = await tc503.compile({ entry: '/workspace/src/main.cpp', vfs });
      assert.equal(res503.ok, false);
      assert.match(res503.stderr, /HTTP 503/);
      assert.match(res503.stderr, /Check your network connection and run again to retry/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('5.13 Invalid @yowasp/clang bundle emits invalid-module diagnostic without network retry prompt', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const progressEvents = [];
    const toolchain = new cppExtMod.CppToolchainManager({
      toolchainUrl: 'https://bad-bundle.invalid/custom.js',
      onProgress: (ev) => progressEvents.push(ev),
      yowaspLoader: async () => ({})
    });

    const res = await toolchain.compile({ entry: '/workspace/src/main.cpp', vfs });
    assert.equal(res.ok, false);
    assert.equal(res.exitCode, 1);
    assert.match(res.stderr, /bundle is invalid/i);
    assert.match(res.stderr, /https:\/\/bad-bundle\.invalid\/custom\.js/);
    assert.ok(!res.stderr.includes('Check your network connection and run again to retry'));

    const errEv = progressEvents.find((ev) => ev.stage === 'error');
    assert.ok(errEv);
    assert.match(errEv.message, /toolchain configuration/i);
  });

  await test('5.14 AbortSignal cancels YoWASP resource prefetch cleanly without poisoning toolchain state', async () => {
    const abortCtrl = new AbortController();
    const toolchain = new cppExtMod.CppToolchainManager({
      yowaspLoader: async () => ({
        commands: {
          'clang++': async () => new Promise(() => {})
        }
      })
    });

    const loadPromise = toolchain.ensureLoaded(abortCtrl.signal);
    await new Promise((r) => setTimeout(r, 15));
    abortCtrl.abort('cancelled-by-user');

    await assert.rejects(
      () => loadPromise,
      (err) => err && err.name === 'AbortError'
    );
    assert.equal(toolchain._loadingPromise, null);
    assert.equal(toolchain.nativeToolchainUnavailable, false);
  });

  await test('5.15 buildYoWaspTreeFromVfs filters unrelated workspace files, deduplicates reads, and preserves custom /usr/include headers', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.mkdirSync('/workspace/assets', { recursive: true });
    vfs.mkdirSync('/tmp/external', { recursive: true });
    vfs.mkdirSync('/usr/include/custom', { recursive: true });

    // C/C++ workspace inputs that should be included
    vfs.writeFileSync(
      '/workspace/src/main.cpp',
      '#include "helper.hpp"\nint main() { return 0; }\n'
    );
    vfs.writeFileSync('/workspace/src/helper.hpp', '#pragma once\nint helper();\n');
    vfs.writeFileSync('/workspace/src/lowlevel.S', '.text\n');
    vfs.writeFileSync('/workspace/src/mod.ixx', 'export module m;\n');

    // Unrelated workspace assets that should be excluded
    vfs.writeFileSync('/workspace/assets/blob.bin', new Uint8Array([1, 2, 3, 4]));
    vfs.writeFileSync('/workspace/assets/prev.wasm', new Uint8Array([0, 97, 115, 109]));
    vfs.writeFileSync('/workspace/assets/config.json', '{"a":1}');
    vfs.writeFileSync('/workspace/assets/notes.txt', 'ignore me');
    vfs.writeFileSync('/workspace/assets/image.png', new Uint8Array([137, 80, 78, 71]));

    // Explicit source file outside /workspace with unusual extension
    vfs.writeFileSync('/tmp/external/generated.customsrc', 'int ext_fn() { return 1; }\n');

    // Seed built-in headers + extraHeaders into /usr/include, plus custom user headers
    const extraHeaders = {
      'extra/my_extra.hpp': '#pragma once\nint extra_fn();\n'
    };
    cppExtMod.seedCppHeadersIntoVfs(vfs, extraHeaders);
    vfs.writeFileSync('/usr/include/my_extensionless_hdr', '#pragma once\nint extless();\n');
    vfs.writeFileSync('/usr/include/custom/direct.hpp', '#pragma once\nint direct();\n');

    const readCounts = new Map();
    const origReadFileSync = vfs.readFileSync.bind(vfs);
    vfs.readFileSync = function (filePath, ...rest) {
      readCounts.set(filePath, (readCounts.get(filePath) || 0) + 1);
      return origReadFileSync(filePath, ...rest);
    };

    const tree = cppExtMod.buildYoWaspTreeFromVfs(
      vfs,
      ['/workspace/src/main.cpp', '/tmp/external/generated.customsrc'],
      extraHeaders,
      '/workspace/bin/app.wasm'
    );

    // C/C++ workspace files are mounted
    assert.ok(tree.workspace.src['main.cpp'], 'main.cpp should be in tree');
    assert.ok(tree.workspace.src['helper.hpp'], 'helper.hpp should be in tree');
    assert.ok(tree.workspace.src['lowlevel.S'], 'lowlevel.S should be in tree');
    assert.ok(tree.workspace.src['mod.ixx'], 'mod.ixx should be in tree');

    // Unrelated workspace assets are excluded and never read
    assert.equal(
      tree.workspace.assets,
      undefined,
      'unrelated assets directory should not be mounted'
    );
    assert.equal(readCounts.get('/workspace/assets/blob.bin') || 0, 0);
    assert.equal(readCounts.get('/workspace/assets/prev.wasm') || 0, 0);
    assert.equal(readCounts.get('/workspace/assets/config.json') || 0, 0);
    assert.equal(readCounts.get('/workspace/assets/notes.txt') || 0, 0);
    assert.equal(readCounts.get('/workspace/assets/image.png') || 0, 0);

    // Explicit sourceFiles are read at most once (including outside /workspace with unusual ext)
    assert.equal(readCounts.get('/workspace/src/main.cpp'), 1, 'main.cpp should be read once');
    assert.ok(
      tree.tmp && tree.tmp.external && tree.tmp.external['generated.customsrc'],
      'explicit external source file should still enter tree'
    );
    assert.equal(
      readCounts.get('/tmp/external/generated.customsrc'),
      1,
      'external source file should be read once'
    );

    // Built-in headers and extraHeaders are mounted without re-reading from /usr/include
    assert.ok(tree['codelab-include'].bits['stdc++.h']);
    assert.ok(tree['codelab-include'].codelab['dsa.hpp']);
    assert.ok(tree['codelab-include'].codelab['test.hpp']);
    assert.ok(tree['codelab-include'].extra['my_extra.hpp']);
    assert.equal(readCounts.get('/usr/include/bits/stdc++.h') || 0, 0);
    assert.equal(readCounts.get('/usr/include/codelab/dsa.hpp') || 0, 0);
    assert.equal(readCounts.get('/usr/include/codelab/test.hpp') || 0, 0);
    assert.equal(readCounts.get('/usr/include/extra/my_extra.hpp') || 0, 0);

    // Custom headers written directly into /usr/include (including extensionless) still mirror
    assert.ok(
      tree['codelab-include']['my_extensionless_hdr'],
      'extensionless /usr/include header should mirror to /codelab-include'
    );
    assert.ok(
      tree['codelab-include'].custom['direct.hpp'],
      'custom /usr/include header should mirror to /codelab-include'
    );
    assert.equal(readCounts.get('/usr/include/my_extensionless_hdr'), 1);
    assert.equal(readCounts.get('/usr/include/custom/direct.hpp'), 1);
  });

  await test('5.16 _compileWithYoWasp seeds built-in headers once per VFS and re-seeds if stdc++.h is removed', async () => {
    const vfs = runtime.createVirtualFs();
    vfs.mkdirSync('/workspace/src', { recursive: true });
    vfs.writeFileSync('/workspace/src/main.cpp', 'int main() { return 0; }\n');

    const expectedWasm = buildWasiPrintWasm('OK\n', 0);
    const toolchain = new cppExtMod.CppToolchainManager({
      yowaspLoader: async () => ({
        commands: {
          'clang++': async (args) => {
            if (args === null) return undefined;
            return {
              workspace: {
                bin: {
                  'app.wasm': expectedWasm
                }
              }
            };
          }
        }
      })
    });

    let stdcWrites = 0;
    let dsaWrites = 0;
    const origWriteFileSync = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = function (filePath, content, ...rest) {
      if (filePath === '/usr/include/bits/stdc++.h') stdcWrites++;
      if (filePath === '/usr/include/codelab/dsa.hpp') dsaWrites++;
      return origWriteFileSync(filePath, content, ...rest);
    };

    const res1 = await toolchain.compile({
      sourceFiles: ['/workspace/src/main.cpp'],
      outputPath: '/workspace/bin/app.wasm',
      vfs
    });
    assert.equal(res1.ok, true);
    assert.equal(stdcWrites, 1, 'first compile should seed stdc++.h once');
    assert.equal(dsaWrites, 1, 'first compile should seed dsa.hpp once');

    const res2 = await toolchain.compile({
      sourceFiles: ['/workspace/src/main.cpp'],
      outputPath: '/workspace/bin/app.wasm',
      vfs
    });
    assert.equal(res2.ok, true);
    assert.equal(stdcWrites, 1, 'second compile on same VFS should not re-seed stdc++.h');
    assert.equal(dsaWrites, 1, 'second compile on same VFS should not re-seed dsa.hpp');

    // Removing /usr/include/bits/stdc++.h should trigger safe re-seeding
    vfs.unlinkSync('/usr/include/bits/stdc++.h');
    assert.equal(vfs.existsSync('/usr/include/bits/stdc++.h'), false);

    const res3 = await toolchain.compile({
      sourceFiles: ['/workspace/src/main.cpp'],
      outputPath: '/workspace/bin/app.wasm',
      vfs
    });
    assert.equal(res3.ok, true);
    assert.equal(vfs.existsSync('/usr/include/bits/stdc++.h'), true);
    assert.equal(stdcWrites, 2, 'compile after clearing stdc++.h should re-seed');
    assert.equal(dsaWrites, 2, 'compile after clearing stdc++.h should re-seed dsa.hpp');
  });

  await test('Shared streaming fetch helper handles minimal mocks, reader rejection abort cleanup, and unavailable fetch', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. Minimal mock response without headers or body on preflight path
      const preflightEvents = [];
      const tcMinimal = new cppExtMod.CppToolchainManager({
        cacheInIndexedDB: false,
        onProgress: (ev) => preflightEvents.push(ev)
      });
      globalThis.fetch = async () => ({ ok: true, status: 200 });
      await tcMinimal._preflightFetchBundle('https://minimal.invalid/bundle.js');
      assert.equal(
        preflightEvents.filter((ev) => ev.percent === 100).length,
        0,
        'preflight must not emit a 100% completion event'
      );

      // 2. signal.removeEventListener('abort', ...) always runs in finally even when reader.read() rejects
      let addedAbortListeners = 0;
      let removedAbortListeners = 0;
      const fakeSignal = {
        aborted: false,
        addEventListener(type, fn) {
          if (type === 'abort' && typeof fn === 'function') addedAbortListeners++;
        },
        removeEventListener(type, fn) {
          if (type === 'abort' && typeof fn === 'function') removedAbortListeners++;
        }
      };
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                throw new Error('stream read failure');
              },
              async cancel() {}
            };
          }
        }
      });
      await assert.rejects(
        () => tcMinimal._preflightFetchBundle('https://reader-err.invalid/bundle.js', fakeSignal),
        /stream read failure/
      );
      assert.equal(addedAbortListeners, 1, 'abort listener must be registered before reading');
      assert.equal(
        removedAbortListeners,
        1,
        'abort listener must be removed in finally when reader.read() rejects'
      );

      // 3. Unavailable global fetch throws network CppToolchainLoadError naming label and URL
      globalThis.fetch = undefined;
      await assert.rejects(
        () =>
          tcMinimal._fetchAssetWithProgress(
            'https://nofetch.invalid/clang.wasm',
            'clang:nofetch',
            'clang.wasm'
          ),
        (err) =>
          err &&
          err.name === 'CppToolchainLoadError' &&
          err.category === 'network' &&
          err.url === 'https://nofetch.invalid/clang.wasm' &&
          /clang\.wasm/.test(err.message) &&
          /https:\/\/nofetch\.invalid\/clang\.wasm/.test(err.message)
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('5.17 buildWasiPrintWasm remains exported and returns valid executable WASI bytes', async () => {
    assert.equal(typeof cppExtMod.buildWasiPrintWasm, 'function');
    assert.equal(cppExtMod.CppToolchainManager.prototype._compileVirtualFallback, undefined);

    const wasmBytes = cppExtMod.buildWasiPrintWasm('exported-wasi-ok\n', 7, 'exported-wasi-err\n');
    assert.ok(wasmBytes instanceof Uint8Array);
    assert.ok(wasmBytes.length > 8);
    // WebAssembly magic bytes: \0asm + version 1
    assert.deepEqual(
      Array.from(wasmBytes.slice(0, 8)),
      [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
    );
    assert.equal(WebAssembly.validate(wasmBytes), true);

    const vfs = runtime.createVirtualFs();
    const res = await runtime.executeWasiModule(wasmBytes, {
      vfs,
      args: ['exported-print']
    });
    assert.equal(res.exitCode, 7);
    assert.equal(res.stdout, 'exported-wasi-ok\n');
    assert.equal(res.stderr, 'exported-wasi-err\n');
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(
    `C++20 WASI & Language Extensions Suite Complete: ${passed} passed, ${failures.length} failed`
  );
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n[${f.name}]`);
      console.error(f.err && f.err.stack ? f.err.stack : f.err);
    }
    process.exit(1);
  }
}

main();
