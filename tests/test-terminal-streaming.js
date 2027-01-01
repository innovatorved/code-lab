'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Milestone 1: Real-Time Terminal Command Streaming & Interruption Test Suite
 *
 * Requirements:
 * 1. Real-Time Streaming Output without Buffering (interval delta verification)
 * 2. Shell Compound AST Node Visitors (For, While, Until, If, test/[ built-in)
 * 3. Carriage Return (\r) In-Place Rewrites (line overwrite collapse)
 * 4. ANSI Escape Sequences Handling (\x1b[2K, \x1b[1A, \x1b[G, \x1b[2J, color preservation)
 * 5. Ctrl+C / SIGINT Interruption (<50ms termination, exitCode 130, timer cleanup)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const runtime = require('./helpers/load').runtime;
const shell = require('./helpers/load').shell;
const terminal = require('./helpers/load').terminal;
const workbench = require('./helpers/load').workbench;

async function runTestSuite() {
  let passed = 0;
  let failed = 0;
  const errors = [];

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      errors.push({ name, err });
      console.error(`  ✗ ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Milestone 1: Real-Time Terminal Streaming & SIGINT Verification Suite    ');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 1: Real-Time Streaming Output without Buffering
  // ───────────────────────────────────────────────────────────────────────────
  console.log('=== Tier 1: Real-Time Streaming Output without Buffering ===');

  await test('[T1.1] Runtime emits chunks incrementally over time rather than batching at exit', async () => {
    const chunkTimestamps = [];
    const t0 = Date.now();

    const res = await runtime.executeInVirtualRuntime({
      entry: 'stream-test.js',
      files: {
        'stream-test.js': `
          let count = 0;
          const timer = setInterval(() => {
            console.log('chunk-' + count);
            count++;
            if (count >= 3) {
              clearInterval(timer);
            }
          }, 40);
        `
      },
      onStdout: (chunk) => {
        chunkTimestamps.push({ text: chunk.trim(), time: Date.now() - t0 });
      }
    });

    assert.equal(res.ok, true, res.stderr);
    assert.equal(
      chunkTimestamps.length >= 3,
      true,
      `Expected >= 3 chunks, got ${chunkTimestamps.length}`
    );

    // Verify time delta: first and last chunk must be spaced apart by interval (>60ms)
    const timeSpread = chunkTimestamps[chunkTimestamps.length - 1].time - chunkTimestamps[0].time;
    assert.equal(
      timeSpread >= 60,
      true,
      `Expected time spread >= 60ms between chunks, got ${timeSpread}ms (indicates batching)`
    );
    assert.equal(chunkTimestamps[0].text, 'chunk-0');
    assert.equal(chunkTimestamps[1].text, 'chunk-1');
  });

  await test('[T1.2] Shell execute routes streaming stdout in real time to onStdout callback', async () => {
    const posix = shell.createPosixShell();
    posix.vfs.writeFileSync(
      '/workspace/counter.js',
      `
      let i = 0;
      const t = setInterval(() => {
        process.stdout.write('step:' + i + '\\n');
        i++;
        if (i >= 3) clearInterval(t);
      }, 35);
    `
    );

    const streamed = [];
    const res = await posix.execute('node counter.js', {
      onStdout: (chunk) => {
        streamed.push({ chunk: chunk.trim(), time: Date.now() });
      }
    });

    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(streamed.length >= 3, true, `Expected >= 3 chunks, received ${streamed.length}`);
    const spread = streamed[streamed.length - 1].time - streamed[0].time;
    assert.equal(spread >= 50, true, `Expected spread >= 50ms, got ${spread}ms`);
  });

  await test('[T1.3] Shell routes stderr stream chunks to onStderr callback separately', async () => {
    const posix = shell.createPosixShell();
    posix.vfs.writeFileSync(
      '/workspace/err-stream.js',
      `
      console.log('out-1');
      console.error('err-1');
      console.log('out-2');
    `
    );

    const outChunks = [];
    const errChunks = [];

    const res = await posix.execute('node err-stream.js', {
      onStdout: (c) => outChunks.push(c.trim()),
      onStderr: (c) => errChunks.push(c.trim())
    });

    assert.equal(res.exitCode, 0);
    assert.equal(outChunks.includes('out-1'), true);
    assert.equal(outChunks.includes('out-2'), true);
    assert.equal(errChunks.includes('err-1'), true);
  });

  await test('[T1.4] Shell loop body streaming emits iteration chunks incrementally via onStdout', async () => {
    const posix = shell.createPosixShell();
    const timestamps = [];
    const t0 = Date.now();

    const res = await posix.execute('for i in 1 2 3; do echo "loop-$i"; sleep 0.04; done', {
      onStdout: (c) => {
        timestamps.push({ chunk: c.trim(), time: Date.now() - t0 });
      }
    });

    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(timestamps.length >= 3, true, `Expected >= 3 chunks, got ${timestamps.length}`);
    const spread = timestamps[timestamps.length - 1].time - timestamps[0].time;
    assert.equal(spread >= 50, true, `Expected spread >= 50ms, got ${spread}ms`);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 2: Shell Compound AST Node Visitors
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 2: Shell Compound AST Node Visitors ===');

  await test('[T2.1] For loop executes sequentially and binds variable', async () => {
    const posix = shell.createPosixShell();
    const res = await posix.execute('for item in alpha beta gamma; do echo "got: $item"; done');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(res.stdout, 'got: alpha\ngot: beta\ngot: gamma\n');
  });

  await test('[T2.2] While loop with [ test builtin comparison terminates accurately', async () => {
    const posix = shell.createPosixShell();
    const cmd = 'val=0; while [ $val -lt 3 ]; do echo "tick-$val"; val=$((val + 1)); done';
    const res = await posix.execute(cmd);
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(res.stdout, 'tick-0\ntick-1\ntick-2\n');
  });

  await test('[T2.3] Until loop executes until condition evaluates to true', async () => {
    const posix = shell.createPosixShell();
    const cmd = 'idx=0; until [ $idx -ge 3 ]; do echo "u-$idx"; idx=$((idx + 1)); done';
    const res = await posix.execute(cmd);
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(res.stdout, 'u-0\nu-1\nu-2\n');
  });

  await test('[T2.4] If / then / elif / else branching logic executes correct branches', async () => {
    const posix = shell.createPosixShell();
    const res1 = await posix.execute('if [ 5 -gt 2 ]; then echo "greater"; else echo "less"; fi');
    assert.equal(res1.stdout.trim(), 'greater');

    const res2 = await posix.execute(
      'if [ 2 -gt 5 ]; then echo "greater"; elif [ 2 -eq 2 ]; then echo "equal"; else echo "other"; fi'
    );
    assert.equal(res2.stdout.trim(), 'equal');

    const res3 = await posix.execute(
      'if [ "abc" = "xyz" ]; then echo "same"; else echo "diff"; fi'
    );
    assert.equal(res3.stdout.trim(), 'diff');
  });

  await test('[T2.5] POSIX test and [ builtin supports string, int, and file operators', async () => {
    const posix = shell.createPosixShell();
    posix.vfs.writeFileSync('/workspace/sample.txt', 'hello world');
    posix.vfs.mkdirSync('/workspace/testdir', { recursive: true });

    // File operators
    const f1 = await posix.execute('[ -f /workspace/sample.txt ] && echo "is-file"');
    assert.equal(f1.stdout.trim(), 'is-file');

    const f2 = await posix.execute('[ -d /workspace/testdir ] && echo "is-dir"');
    assert.equal(f2.stdout.trim(), 'is-dir');

    const f3 = await posix.execute('[ ! -f /workspace/nonexistent.txt ] && echo "not-exists"');
    assert.equal(f3.stdout.trim(), 'not-exists');

    // String operators
    const s1 = await posix.execute('[ -z "" ] && echo "empty"');
    assert.equal(s1.stdout.trim(), 'empty');

    const s2 = await posix.execute('[ -n "nonempty" ] && echo "has-text"');
    assert.equal(s2.stdout.trim(), 'has-text');

    // Integer operators
    const i1 = await posix.execute('[ 42 -ge 42 ] && [ 10 -lt 20 ] && echo "math-ok"');
    assert.equal(i1.stdout.trim(), 'math-ok');
  });

  await test('[T2.6] For loop break and continue controls loop iteration', async () => {
    const posix = shell.createPosixShell();
    const resBreak = await posix.execute(
      'for x in 1 2 3 4 5; do if [ $x -eq 3 ]; then break; fi; echo $x; done'
    );
    assert.equal(resBreak.stdout.trim(), '1\n2');

    const resCont = await posix.execute(
      'for x in 1 2 3 4; do if [ $x -eq 2 ]; then continue; fi; echo $x; done'
    );
    assert.equal(resCont.stdout.trim(), '1\n3\n4');
  });

  await test('[T2.7] Case statement matches exact and wildcard branches', async () => {
    const posix = shell.createPosixShell();
    const res1 = await posix.execute(
      'val="prod"; case $val in dev) echo "development";; prod) echo "production";; *) echo "unknown";; esac'
    );
    assert.equal(res1.stdout.trim(), 'production');

    const res2 = await posix.execute(
      'val="testing"; case $val in test*) echo "matched-prefix";; *) echo "fallback";; esac'
    );
    assert.equal(res2.stdout.trim(), 'matched-prefix');
  });

  await test('[T2.8] Pipelines execute with stdout flowing into stdin', async () => {
    const posix = shell.createPosixShell();
    posix.vfs.writeFileSync('/workspace/list.txt', 'cherry\napple\nbanana\n');
    const res = await posix.execute('cat /workspace/list.txt | grep apple');
    assert.equal(res.stdout.trim(), 'apple');
  });

  await test('[T2.9] Functions definition and execution with positional arguments', async () => {
    const posix = shell.createPosixShell();
    const res = await posix.execute('greet() { echo "Hello, $1!"; }; greet Developer');
    assert.equal(res.stdout.trim(), 'Hello, Developer!');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 3: Carriage Return (\r) In-Place Rewrites
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 3: Carriage Return (\\r) In-Place Rewrites ===');

  await test('[T3.1] PTYTerminalEngine collapses multiple \\r progress updates into single line', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('Loading: 10%\r');
    engine.writeStreamChunk('Loading: 50%\r');
    engine.writeStreamChunk('Loading: 100%\n');

    assert.equal(engine.logs.length, 1, `Expected exactly 1 log line, got ${engine.logs.length}`);
    assert.equal(engine.logs[0].text, 'Loading: 100%\n');
  });

  await test('[T3.2] resolveAnsiControlCodes overwrites buffer correctly upon \\r', () => {
    const fn = terminal.resolveAnsiControlCodes;
    assert.equal(typeof fn, 'function', 'resolveAnsiControlCodes must be exported');

    assert.equal(fn('Progress: 0%\rProgress: 50%\rProgress: 100%'), 'Progress: 100%');
    assert.equal(fn('hello\rworld'), 'world');
    assert.equal(fn('multi\r\nline\r\ntext'), 'multi\nline\ntext');
    assert.equal(fn('first line\rsecond\nthird'), 'second\nthird');
  });

  await test('[T3.3] Consecutive progress bars with \\n demarcations create clean discrete lines', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    // Task 1
    engine.writeStreamChunk('Task 1: 0%\r');
    engine.writeStreamChunk('Task 1: 100%\n');
    // Task 2
    engine.writeStreamChunk('Task 2: 0%\r');
    engine.writeStreamChunk('Task 2: 100%\n');

    assert.equal(engine.logs.length, 2, `Expected 2 log lines, got ${engine.logs.length}`);
    assert.equal(engine.logs[0].text, 'Task 1: 100%\n');
    assert.equal(engine.logs[1].text, 'Task 2: 100%\n');
  });

  await test('[T3.4] Workbench _appendTerminalStream collapses carriage return updates in-place', () => {
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };

    const wb = new workbench.CodeLabWorkbench(mockContainer, { id: 'test-lab' });
    wb.terminalLogs = [];
    wb._appendTerminalStream('stdout', 'Installing 10%\r');
    wb._appendTerminalStream('stdout', 'Installing 50%\r');
    wb._appendTerminalStream('stdout', 'Installing 100%\n');
    wb._flushTerminalStream();

    assert.equal(wb.terminalLogs.length, 1, `Expected 1 line, got ${wb.terminalLogs.length}`);
    assert.equal(wb.terminalLogs[0].text, 'Installing 100%');
  });

  await test('[T3.5] Workbench streams newline-terminated chunks to the live DOM immediately', () => {
    const logDiv = {
      children: [],
      appendChild(el) {
        el.parentNode = this;
        this.children.push(el);
      },
      lastElementChild: null
    };
    const mockContainer = {
      querySelector: (sel) => (sel === '#cl-terminal-log' ? logDiv : null),
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const prevDoc = globalThis.document;
    globalThis.document = {
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: () => ({ innerHTML: '', className: '', parentNode: null, textContent: '' })
    };

    try {
      const wb = new workbench.CodeLabWorkbench(mockContainer, { id: 'stream-dom-lab' });
      // Production wires the PTY engine without a container, so the workbench is the renderer.
      assert.ok(wb.ptyEngine, 'ptyEngine should be initialised');
      assert.ok(!wb.ptyEngine.container, 'ptyEngine must not own the DOM in production wiring');

      wb._appendTerminalStream('stdout', 'Cloning into demo...\n');
      assert.equal(
        logDiv.children.length,
        1,
        'a newline-terminated chunk must render a DOM line immediately'
      );
      assert.equal(logDiv.children[0].innerHTML, 'Cloning into demo...');

      wb._appendTerminalStream('stdout', 'Receiving objects: 50%\n');
      assert.equal(
        logDiv.children.length,
        2,
        'each completed line must append without waiting for the command to finish'
      );

      // Carriage-return progress updates overwrite the active line in place (no new nodes).
      wb._appendTerminalStream('stdout', 'Receiving objects: 80%\r');
      wb._appendTerminalStream('stdout', 'Receiving objects: 100%\r');
      wb._appendTerminalStream('stdout', 'Receiving objects: 100% (10/10), done.\n');
      assert.equal(
        logDiv.children.length,
        3,
        'carriage-return updates must not accumulate extra DOM lines'
      );
      assert.equal(logDiv.children[2].innerHTML, 'Receiving objects: 100% (10/10), done.');

      // A trailing partial line is shown, then reused when its newline arrives.
      wb._appendTerminalStream('stdout', 'Resolving deltas');
      assert.equal(logDiv.children.length, 4);
      assert.equal(logDiv.children[3].innerHTML, 'Resolving deltas');
      wb._appendTerminalStream('stdout', ': 100% done.\n');
      assert.equal(logDiv.children.length, 4, 'finishing a partial line must reuse the same node');
      assert.equal(logDiv.children[3].innerHTML, 'Resolving deltas: 100% done.');
    } finally {
      globalThis.document = prevDoc;
    }
  });

  await test('[T3.6] \\r rewrites collapse multi-character bulk runs within and across chunks', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('Downloading step 1\rDownloading step 2\rDone!\n');
    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Done!\n');

    engine.writeStreamChunk('Phase A: 25%\r');
    engine.writeStreamChunk('Phase A: 100% complete');
    engine.writeStreamChunk(' (ok)\n');
    assert.equal(engine.logs.length, 2);
    assert.equal(engine.logs[1].text, 'Phase A: 100% complete (ok)\n');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 4: ANSI Escape Sequences Handling
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 4: ANSI Escape Sequences Handling ===');

  await test('[T4.1] \\x1b[2K clears entire current line', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('Fatal error occurred\x1b[2KRetrying connection...\n');

    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Retrying connection...\n');

    const resolved = terminal.resolveAnsiControlCodes('Error\x1b[2KSuccess');
    assert.equal(resolved, 'Success');
  });

  await test('[T4.2] \\x1b[1A moves cursor up one line to rewrite previous committed line', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('Original Line\n');
    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Original Line\n');

    engine.writeStreamChunk('\x1b[1AOverwritten Line\n');
    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Overwritten Line\n');
  });

  await test('[T4.3] \\x1b[2J clears all terminal logs', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('Line 1\n');
    engine.writeStreamChunk('Line 2\n');
    assert.equal(engine.logs.length, 2);

    engine.writeStreamChunk('\x1b[2JFresh Line\n');
    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Fresh Line\n');
  });

  await test('[T4.4] ansiToHtml preserves color codes without breaking on control sequences', () => {
    const greenText = '\x1b[32mOK\x1b[0m';
    const html = terminal.ansiToHtml(greenText);
    assert.equal(
      html.includes('cl-ansi-green'),
      true,
      `Expected green color style in html: ${html}`
    );
    assert.equal(html.includes('OK'), true);

    const boldRed = '\x1b[1m\x1b[31mFAIL\x1b[0m';
    const boldHtml = terminal.ansiToHtml(boldRed);
    assert.equal(boldHtml.includes('FAIL'), true);
    assert.equal(boldHtml.includes('cl-ansi-red'), true);
  });

  await test('[T4.5] Split CSI and OSC escape sequences across chunks parse identically', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    // Split CSI across single ESC and partial params
    engine.writeStreamChunk('Status: \x1b');
    engine.writeStreamChunk('[3');
    engine.writeStreamChunk('2mOK\x1b[0m');
    // Split BEL-terminated OSC
    engine.writeStreamChunk('\x1b]0;Window');
    engine.writeStreamChunk(' Title\x07');
    // Split ST-terminated OSC right before backslash
    engine.writeStreamChunk('\x1b]2;Tab Name\x1b');
    engine.writeStreamChunk('\\');
    // Complete ST-terminated OSC at end of chunk must not stall in _pendingEscape
    engine.writeStreamChunk(' done\x1b]0;CompleteST\x1b\\');
    assert.equal(engine._pendingEscape, '');
    engine.writeStreamChunk('\n');

    assert.equal(engine.logs.length, 1);
    assert.equal(engine.logs[0].text, 'Status: \x1b[32mOK\x1b[0m done\n');
  });

  await test('[T4.6] Unrecognized \\x1b sequences fall through literally before subsequent escapes', () => {
    const engine = terminal.createPTYTerminalEngine(null);
    engine.writeStreamChunk('pre\x1bXmid\x1b[31mred\x1b[0m\n');
    engine.writeStreamChunk('bad\x1b[1!csi\x1b[32mok\x1b[0m\n');

    assert.equal(engine.logs.length, 2);
    assert.equal(engine.logs[0].text, 'pre\x1bXmid\x1b[31mred\x1b[0m\n');
    assert.equal(engine.logs[1].text, 'bad\x1b[1!csi\x1b[32mok\x1b[0m\n');
  });

  await test('[T4.7] Large mixed ANSI/plain burst produces identical logs whether single or chunked', () => {
    const lines = [];
    for (let i = 0; i < 600; i++) {
      lines.push(
        `\x1b]0;job-${i}\x1b\\\x1b[90m[${i}]\x1b[0m progress 50%\r\x1b[32m[${i}] OK\x1b[0m payload=alpha-beta-gamma\n`
      );
    }
    const payload = lines.join('');

    const single = terminal.createPTYTerminalEngine(null);
    single.writeStreamChunk(payload);

    const chunked = terminal.createPTYTerminalEngine(null);
    const step = 37;
    for (let offset = 0; offset < payload.length; offset += step) {
      chunked.writeStreamChunk(payload.slice(offset, offset + step));
    }

    assert.equal(chunked._pendingEscape, '');
    assert.equal(single._pendingEscape, '');
    assert.equal(chunked.logs.length, single.logs.length);
    for (let i = 0; i < single.logs.length; i++) {
      assert.equal(chunked.logs[i].text, single.logs[i].text, `Mismatch at line ${i}`);
      assert.equal(chunked.logs[i].type, single.logs[i].type, `Type mismatch at line ${i}`);
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 5: Ctrl+C / SIGINT Interruption
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 5: Ctrl+C / SIGINT Interruption ===');

  await test('[T5.1] Virtual runtime execution halts immediately on signal abort with exitCode 130', async () => {
    const abortCtrl = new AbortController();
    const t0 = Date.now();

    // Schedule abort after 60ms
    setTimeout(() => {
      abortCtrl.abort('SIGINT');
    }, 60);

    const res = await runtime.executeInVirtualRuntime({
      entry: 'infinite.js',
      files: {
        'infinite.js': `
          setInterval(() => {
            console.log('alive');
          }, 100);
        `
      },
      signal: abortCtrl.signal,
      timeoutMs: 30000 // would hang for 30s without abort
    });

    const elapsed = Date.now() - t0;
    assert.equal(elapsed < 1000, true, `Expected execution to halt <1000ms, took ${elapsed}ms`);
    assert.equal(res.exitCode, 130, `Expected exitCode 130, got ${res.exitCode}`);
    assert.equal(res.cancelled, true, 'Expected res.cancelled to be true');
    assert.equal(res.ok, false);
  });

  await test('[T5.2] Shell sleep command aborts cleanly with exitCode 130 upon signal abort', async () => {
    const posix = shell.createPosixShell();
    const abortCtrl = new AbortController();
    const t0 = Date.now();

    setTimeout(() => {
      abortCtrl.abort('SIGINT');
    }, 50);

    const res = await posix.execute('sleep 10', {
      signal: abortCtrl.signal
    });

    const elapsed = Date.now() - t0;
    assert.equal(elapsed < 500, true, `Expected sleep to abort in <500ms, took ${elapsed}ms`);
    assert.equal(res.exitCode, 130, `Expected exitCode 130, got ${res.exitCode}`);
  });

  await test('[T5.3] Workbench _handleInterrupt terminates active execution and resets UI state', () => {
    // Create minimal mock DOM container
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };

    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'test-lab',
      files: { 'demo.js': 'console.log("demo");' }
    });

    const abortCtrl = new AbortController();
    wb._activeCommandAbortController = abortCtrl;
    wb.isRunning = true;

    assert.equal(abortCtrl.signal.aborted, false);
    assert.equal(wb.isRunning, true);

    // Trigger Ctrl+C / SIGINT interrupt
    wb._handleInterrupt();

    assert.equal(abortCtrl.signal.aborted, true, 'AbortController must be aborted');
    assert.equal(wb.isRunning, false, 'isRunning must be reset to false');
    assert.equal(wb._activeCommandAbortController, null, 'active controller must be cleared');

    const lastLog = wb.terminalLogs[wb.terminalLogs.length - 1];
    assert.equal(lastLog && lastLog.text, '^C', 'Last terminal log must be ^C');
  });

  await test('[T5.4] Aborting Virtual Runtime clears all active interval timers and immediately unblocks', async () => {
    const abortCtrl = new AbortController();
    const t0 = Date.now();

    setTimeout(() => {
      abortCtrl.abort('SIGINT');
    }, 40);

    const res = await runtime.executeInVirtualRuntime({
      entry: 'timer-clear.js',
      files: {
        'timer-clear.js': `
          let c = 0;
          setInterval(() => {
            c++;
          }, 10);
        `
      },
      signal: abortCtrl.signal,
      timeoutMs: 30000
    });

    const elapsed = Date.now() - t0;
    assert.equal(elapsed < 600, true, `Execution took ${elapsed}ms, expected <600ms`);
    assert.equal(res.cancelled, true, 'res.cancelled must be true');
    assert.equal(res.exitCode, 130, 'exitCode must be 130');
  });

  await test('[T5.5] _isAbortResult classifies cancelled/aborted/exit-130 results as aborts', () => {
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'abort-classify',
      files: { 'demo.js': 'console.log(1);' }
    });

    assert.equal(wb._isAbortResult({ cancelled: true }, null), true, 'cancelled => abort');
    assert.equal(wb._isAbortResult({ aborted: true }, null), true, 'aborted => abort');
    assert.equal(wb._isAbortResult({ exitCode: 130 }, null), true, 'exitCode 130 => abort');
    assert.equal(
      wb._isAbortResult({ exitCode: 0, stdout: 'ok' }, null),
      false,
      'normal result is not an abort'
    );

    const ac = new AbortController();
    ac.abort('SIGINT');
    assert.equal(wb._isAbortResult(null, ac.signal), true, 'aborted signal => abort');
    assert.equal(
      wb._isAbortResult(null, new AbortController().signal),
      false,
      'live signal => not abort'
    );
  });

  await test('[T5.5b] _runWithExecutionHarness preserves run vs test ordering, HTTP trace rules, error prefixes, and abort cleanup', async () => {
    const createMockWb = (files) => {
      const mockContainer = {
        innerHTML: '',
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {}
      };
      return new workbench.CodeLabWorkbench(mockContainer, {
        id: 'harness-contract',
        files
      });
    };

    // 1. _executeEntryFile: fallback logs before telemetry HUD, live HTTP trace preserved
    const wbRun = createMockWb({ 'demo.js': 'console.log("hi");' });
    assert.equal(typeof wbRun._runWithExecutionHarness, 'function');
    const runOrder = [];
    const origPushRun = wbRun._pushTerminalLog.bind(wbRun);
    wbRun._pushTerminalLog = (entry) => {
      if (entry.type === 'stdout') runOrder.push('fallback-stdout');
      origPushRun(entry);
    };
    wbRun._updateTelemetryHud = () => {
      runOrder.push('telemetry');
    };
    wbRun._executeRuntime = async (opts) => {
      assert.equal(opts.mode, 'run');
      assert.equal(typeof opts.onHttpTrace, 'function');
      opts.onHttpTrace({ id: 'live-1', method: 'GET', url: '/live' });
      return {
        exitCode: 0,
        stdout: 'fallback-out\n',
        stderr: '',
        httpTrace: [{ id: 'res-1', method: 'GET', url: '/stale' }],
        durationMs: 12
      };
    };
    const runRes = await wbRun._executeEntryFile('demo.js');
    assert.equal(runRes.exitCode, 0);
    assert.deepEqual(runOrder, ['fallback-stdout', 'telemetry']);
    assert.equal(wbRun.lastHttpTrace.length, 1);
    assert.equal(wbRun.lastHttpTrace[0].id, 'live-1');
    assert.equal(wbRun.isRunning, false);
    assert.equal(wbRun._activeCommandAbortController, null);

    // 2. runTests: telemetry HUD & lastTestResults before fallback logs, unconditional lastHttpTrace
    const wbTest = createMockWb({ 'test.js': 'test("a", () => {});' });
    wbTest.lastHttpTrace = [{ id: 'pre-existing', method: 'GET', url: '/old' }];
    const testOrder = [];
    const origPushTest = wbTest._pushTerminalLog.bind(wbTest);
    wbTest._pushTerminalLog = (entry) => {
      if (entry.type === 'stdout') testOrder.push('fallback-stdout');
      origPushTest(entry);
    };
    wbTest._updateTelemetryHud = () => {
      testOrder.push('telemetry');
    };
    wbTest._executeRuntime = async (opts) => {
      assert.equal(opts.mode, 'test');
      assert.equal(opts.onHttpTrace, undefined);
      assert.deepEqual(opts.testFilter, ['a']);
      return {
        exitCode: 0,
        stdout: 'test-fallback\n',
        stderr: '',
        testResults: [{ name: 'a', status: 'pass' }],
        httpTrace: [{ id: 'test-trace', method: 'POST', url: '/test' }],
        durationMs: 7
      };
    };
    const testRes = await wbTest.runTests(['a']);
    assert.equal(testRes.exitCode, 0);
    assert.deepEqual(testOrder, ['telemetry', 'fallback-stdout']);
    assert.equal(wbTest.lastTestResults.length, 1);
    assert.equal(wbTest.lastHttpTrace.length, 1);
    assert.equal(wbTest.lastHttpTrace[0].id, 'test-trace');
    assert.equal(wbTest.isRunning, false);
    assert.equal(wbTest._activeCommandAbortController, null);

    // 3. Error prefixes & abort error suppression
    const wbErr = createMockWb({ 'demo.js': '1', 'test.js': '1' });
    const errLogs = [];
    wbErr._pushTerminalLog = (entry) => {
      if (entry.type === 'stderr') errLogs.push(entry.text);
    };
    wbErr._executeRuntime = async () => {
      throw new Error('boom');
    };
    await wbErr._executeEntryFile('demo.js');
    await wbErr.runTests();
    assert.ok(errLogs[0].startsWith('Execution error: ') && errLogs[0].includes('boom'));
    assert.ok(errLogs[1].startsWith('Test runner error: ') && errLogs[1].includes('boom'));

    const abortErrLogs = [];
    wbErr._pushTerminalLog = (entry) => {
      if (entry.type === 'stderr') abortErrLogs.push(entry.text);
    };
    wbErr._executeRuntime = async () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    };
    await wbErr._executeEntryFile('demo.js');
    assert.equal(abortErrLogs.length, 0);
    assert.equal(wbErr.isRunning, false);
    assert.equal(wbErr._activeCommandAbortController, null);
  });

  await test('[T5.6] Interrupting a command prints exactly one ^C and no SIGINT/error spam', () => {
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'abort-noise',
      files: { 'demo.js': 'console.log(1);' }
    });

    const abortCtrl = new AbortController();
    wb._activeCommandAbortController = abortCtrl;
    wb.isRunning = true;

    wb._handleInterrupt();

    const texts = wb.terminalLogs.map((l) => l.text);
    assert.equal(texts.filter((t) => t === '^C').length, 1, 'Exactly one ^C must be printed');
    assert.equal(
      texts.some((t) =>
        /SIGINT|Interrupted by user|Execution error|Test runner error/.test(String(t))
      ),
      false,
      'Interrupt must not leak SIGINT / abort error noise into the terminal'
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 6: Foreground Command Locking & Background Job Isolation
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 6: Foreground Command Locking & Background Job Isolation ===');

  await test('[T6.1] PTYTerminalEngine locks input while async command is running and echoes command immediately', async () => {
    let resolveCmd;
    const executed = [];
    const engine = terminal.createPTYTerminalEngine(null, {
      onCommand: (cmd) => {
        executed.push(cmd);
        return new Promise((resolve) => {
          resolveCmd = resolve;
        });
      }
    });

    engine.buffer = 'sleep 5';
    engine.cursor = engine.buffer.length;
    engine.submitLine();

    // Immediately after submitLine, command should be echoed and engine should be busy
    assert.equal(
      engine.isBusy,
      true,
      'Engine must be marked busy while async onCommand is pending'
    );
    assert.equal(
      engine.isCommandRunning(),
      true,
      'isCommandRunning() must return true while command is running'
    );
    assert.equal(executed.length, 1);
    assert.equal(executed[0], 'sleep 5');
    assert.equal(
      engine.logs.some((l) => l.type === 'system' && l.text.includes('sleep 5')),
      true,
      'Command must be echoed to logs immediately'
    );

    // Attempt to type and submit another command while busy
    engine.handleKeyDown({
      key: 'l',
      preventDefault: () => {},
      ctrlKey: false,
      metaKey: false,
      altKey: false
    });
    engine.handleKeyDown({
      key: 's',
      preventDefault: () => {},
      ctrlKey: false,
      metaKey: false,
      altKey: false
    });
    engine.handleKeyDown({
      key: 'Enter',
      preventDefault: () => {},
      ctrlKey: false,
      metaKey: false,
      altKey: false
    });

    assert.equal(engine.buffer, '', 'Typing must be blocked while foreground command is running');
    assert.equal(executed.length, 1, 'Concurrent command submission must be blocked while busy');

    // Resolve the running command
    resolveCmd();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(engine.isBusy, false, 'Engine must clear isBusy after command resolves');
    assert.equal(
      engine.isCommandRunning(),
      false,
      'isCommandRunning() must return false after command resolves'
    );
  });

  await test('[T6.2] Workbench _handleReplCommand hides prompt while busy and rejects concurrent commands', async () => {
    const activeLine = {
      style: { display: '' },
      innerHTML: '',
      setAttribute(k, v) {
        this[k] = v;
      },
      removeAttribute(k) {
        delete this[k];
      }
    };
    const promptEl = { textContent: 'codelab:~$ ' };
    const logDiv = {
      children: [],
      appendChild(el) {
        el.parentNode = this;
        this.children.push(el);
      },
      scrollTop: 0,
      scrollHeight: 100
    };
    const mockContainer = {
      innerHTML: '',
      querySelector: (sel) => {
        if (sel === '#cl-pty-active-line') return activeLine;
        if (sel === '.codelab-pty__prompt') return promptEl;
        if (sel === '#cl-terminal-log') return logDiv;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener: () => {}
    };

    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'busy-lock-lab',
      files: { 'index.js': 'console.log("hi");' }
    });

    let resolveShell;
    const executedCmds = [];
    wb.shell.execute = (cmd) => {
      executedCmds.push(cmd);
      return new Promise((resolve) => {
        resolveShell = () => resolve({ stdout: 'done\n', stderr: '', exitCode: 0 });
      });
    };

    const p1 = wb._handleReplCommand('node index.js');

    // While p1 is pending:
    assert.equal(wb.isRunning, true, 'Workbench must be in running state');
    assert.equal(activeLine['data-busy'], 'true', 'Active prompt line must have data-busy="true"');
    assert.equal(
      promptEl.textContent,
      '',
      'Active prompt label must be cleared while command runs'
    );
    assert.equal(
      wb.terminalLogs.some((l) => l.type === 'system' && l.text.includes('node index.js')),
      true,
      'Command must be echoed before shell.execute finishes'
    );

    // Try running a second command concurrently
    await wb._handleReplCommand('echo second');
    assert.equal(
      executedCmds.length,
      1,
      'Second command must not execute while first command is still running'
    );

    // Finish first command
    resolveShell();
    await p1;

    assert.equal(wb.isRunning, false, 'Workbench must clear isRunning after command completes');
    assert.equal(
      activeLine['data-busy'],
      undefined,
      'data-busy attribute must be removed after command completes'
    );
    assert.equal(
      promptEl.textContent.includes('codelab:'),
      true,
      'Active prompt label must be restored after command completes'
    );
  });

  await test('[T6.3] Background jobs (&) survive foreground Ctrl+C abort and can be killed individually', async () => {
    const posix = shell.createPosixShell();
    const bgRes = await posix.execute('sleep 5 &');
    assert.equal(bgRes.exitCode, 0);

    // Foreground command aborted via Ctrl+C
    const fgAbort = new AbortController();
    setTimeout(() => fgAbort.abort('SIGINT'), 30);
    const fgRes = await posix.execute('sleep 5', { signal: fgAbort.signal });
    assert.equal(fgRes.exitCode, 130);

    // Background job must still be running
    const jobsRes = await posix.execute('jobs');
    assert.equal(
      jobsRes.stdout.includes('Running'),
      true,
      `Expected background job to still be Running, got: ${jobsRes.stdout}`
    );

    // Kill background job #1
    const killRes = await posix.execute('kill %1');
    assert.equal(killRes.exitCode, 0);
  });

  await test('[T6.4] Terminal session clear preserves session log array across session switches', async () => {
    const mockContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'session-clear-lab',
      files: { 'index.js': 'console.log("hi");' }
    });

    wb._ensureTerminalSessions();
    wb.terminalLogs.push({ type: 'stdout', text: 'session 1 output' });
    assert.equal(wb.listTerminalSessions()[0].logCount > 1, true);

    // Clear terminal logs in session-1
    wb._clearTerminalLogs();
    assert.equal(wb.terminalLogs.length, 0, 'Session 1 logs must be empty after clear');

    // Create session 2 and switch back to session 1
    const s2 = wb.createTerminalSession('bash-2');
    wb.terminalLogs.push({ type: 'stdout', text: 'session 2 output' });
    wb.switchTerminalSession('session-1');

    assert.equal(
      wb.terminalLogs.length,
      0,
      'Session 1 logs must remain cleared after switching back from session 2'
    );
    wb.switchTerminalSession(s2);
    assert.equal(wb.terminalLogs.length, 1, 'Session 2 logs must remain intact');
  });

  await test('[T6.5] Interactive SCM stage/unstage/commit & _refreshDrawerTabs dynamic tab insertion', async () => {
    const termTabEl = {
      insertAdjacentHTML: () => {}
    };
    const drawerTabsEl = {
      querySelector: (sel) => (sel === '[data-cl-drawertab="terminal"]' ? termTabEl : null)
    };
    const mockContainer = {
      innerHTML: '',
      querySelector: (sel) => (sel === '.codelab-drawer__tabs' ? drawerTabsEl : null),
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const wb = new workbench.CodeLabWorkbench(mockContainer, {
      id: 'scm-ui-lab',
      files: { 'index.js': 'const a = 1;\n' }
    });

    // Ensure _refreshDrawerTabs does not throw ReferenceError when stdin/tests tabs are absent
    assert.doesNotThrow(() => wb._refreshDrawerTabs());

    // Uninitialized workspace returns empty git status
    assert.equal(
      wb.getGitStatus().length,
      0,
      'Uninitialized workspace must return empty git status'
    );

    // Initialize repository before testing stage / unstage / commit
    wb._initGitRepoInScm();

    // Modify file and test stage / unstage / commit
    wb.files['index.js'] = 'const a = 2;\n';
    wb.files['new.js'] = 'export const b = 3;\n';

    let status = wb.getGitStatus();
    assert.equal(status.length >= 2, true, 'Expected modified and untracked files in status');

    wb.stageGitFile('index.js');
    status = wb.getGitStatus();
    const stagedIdx = status.find((s) => s.path === 'index.js' && s.staged);
    assert.equal(Boolean(stagedIdx), true, 'index.js should be staged');

    wb.unstageGitFile('index.js');
    status = wb.getGitStatus();
    assert.equal(
      status.some((s) => s.path === 'index.js' && s.staged),
      false,
      'index.js should be unstaged'
    );

    wb.stageAllGitFiles();
    status = wb.getGitStatus();
    assert.equal(
      status.every((s) => s.staged),
      true,
      'All changed files should be staged after stageAllGitFiles()'
    );

    const commitHash = wb.commitGitChanges('feat: update index and add new.js');
    assert.equal(
      typeof commitHash === 'string' && commitHash.length > 0,
      true,
      'commitGitChanges must return commit hash'
    );
    assert.equal(wb.getGitStatus().length, 0, 'Working tree must be clean after commit');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Tier 7: Frame-Batched DOM Updates, Ring Scrollback & Incremental AutoComplete
  // ───────────────────────────────────────────────────────────────────────────
  console.log(
    '\n=== Tier 7: Frame-Batched DOM Updates, Ring Scrollback & Incremental AutoComplete ==='
  );

  function createInstrumentedDom({ withFragment = true } = {}) {
    const stats = {
      querySelectorCalls: 0,
      scrollHeightReads: 0,
      innerHtmlWrites: 0,
      innerHtmlBytes: 0,
      createElementCalls: 0,
      createFragmentCalls: 0,
      logAppendChildCalls: 0,
      logRemoveChildCalls: 0,
      containerInnerHtmlWrites: 0
    };

    const makeEl = (tag = 'div') => {
      let _innerHTML = '';
      return {
        tagName: tag.toUpperCase(),
        className: '',
        parentNode: null,
        style: {},
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        removeAttribute(k) {
          delete this.attrs[k];
        },
        get innerHTML() {
          return _innerHTML;
        },
        set innerHTML(val) {
          const s = String(val);
          stats.innerHtmlWrites++;
          stats.innerHtmlBytes += s.length;
          _innerHTML = s;
        }
      };
    };

    const logEl = {
      children: [],
      get firstChild() {
        return this.children[0] || null;
      },
      appendChild(node) {
        stats.logAppendChildCalls++;
        if (node && node._isFragment) {
          for (const child of node.children) {
            child.parentNode = this;
            this.children.push(child);
          }
          node.children = [];
        } else if (node) {
          node.parentNode = this;
          this.children.push(node);
        }
        return node;
      },
      removeChild(node) {
        stats.logRemoveChildCalls++;
        const idx = this.children.indexOf(node);
        if (idx !== -1) {
          this.children.splice(idx, 1);
          node.parentNode = null;
        }
        return node;
      },
      get innerHTML() {
        return this.children.map((c) => c.innerHTML).join('');
      },
      set innerHTML(val) {
        if (val === '') {
          for (const c of this.children) c.parentNode = null;
          this.children.length = 0;
        }
      }
    };

    const surfaceEl = {
      scrollTop: 0,
      get scrollHeight() {
        stats.scrollHeightReads++;
        return logEl.children.length * 20;
      },
      addEventListener() {},
      removeEventListener() {}
    };

    const activeLineEl = makeEl('div');
    const inputEl = { value: '', focus() {}, addEventListener() {}, removeEventListener() {} };
    let _containerHtml = '';
    const container = {
      get innerHTML() {
        return _containerHtml;
      },
      set innerHTML(val) {
        stats.containerInnerHtmlWrites++;
        _containerHtml = String(val);
      },
      querySelector(sel) {
        stats.querySelectorCalls++;
        if (sel === '#cl-terminal-log') return logEl;
        if (sel === '#cl-terminal-surface') return surfaceEl;
        if (sel === '#cl-pty-active-line') return activeLineEl;
        if (sel === '#cl-repl-input') return inputEl;
        return null;
      },
      addEventListener() {},
      removeEventListener() {}
    };

    const mockDocument = {
      createElement(tag) {
        stats.createElementCalls++;
        return makeEl(tag);
      }
    };
    if (withFragment) {
      mockDocument.createDocumentFragment = () => {
        stats.createFragmentCalls++;
        return {
          _isFragment: true,
          children: [],
          appendChild(child) {
            this.children.push(child);
            return child;
          }
        };
      };
    }

    return { container, logEl, surfaceEl, activeLineEl, inputEl, mockDocument, stats };
  }

  await test('[T7.1] Synchronous fallback flushes immediately without requestAnimationFrame and caches DOM refs', () => {
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const env = createInstrumentedDom({ withFragment: false });
    globalThis.document = env.mockDocument;
    globalThis.requestAnimationFrame = undefined;
    globalThis.cancelAnimationFrame = undefined;

    try {
      const engine = terminal.createPTYTerminalEngine(env.container);
      const queriesAfterMount = env.stats.querySelectorCalls;

      engine.writeStreamChunk('Progress 10%\r');
      assert.equal(env.logEl.children.length, 1);
      assert.equal(env.logEl.children[0].innerHTML, 'Progress 10%');

      engine.writeStreamChunk('Progress 100%\n');
      assert.equal(env.logEl.children.length, 1);
      assert.equal(env.logEl.children[0].innerHTML, 'Progress 100%\n');

      engine.writeStreamChunk('Second line\n');
      assert.equal(env.logEl.children.length, 2);
      assert.equal(env.logEl.children[1].innerHTML, 'Second line\n');

      // Cursor up rewrites previous line using cached DOM element without re-querying container
      engine.writeStreamChunk('\x1b[1ARewritten second line\n');
      assert.equal(env.logEl.children.length, 2);
      assert.equal(env.logEl.children[1].innerHTML, 'Rewritten second line\n');

      assert.equal(
        env.stats.querySelectorCalls,
        queriesAfterMount,
        'Stream updates must reuse cached DOM refs instead of calling querySelector'
      );
      engine.destroy();
    } finally {
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });

  await test('[T7.2] Coalesced single-frame rAF flush batches 500 single-line chunks and multi-line bursts', () => {
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const env = createInstrumentedDom({ withFragment: true });
    let nextRafId = 1;
    const rafQueue = new Map();
    const cancelledIds = [];

    globalThis.document = env.mockDocument;
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      cancelledIds.push(id);
      rafQueue.delete(id);
    };

    const flushFrame = () => {
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb();
    };

    try {
      const engine = terminal.createPTYTerminalEngine(env.container);
      const queriesAfterMount = env.stats.querySelectorCalls;
      env.stats.scrollHeightReads = 0;
      env.stats.innerHtmlWrites = 0;
      env.stats.innerHtmlBytes = 0;
      env.stats.createFragmentCalls = 0;
      env.stats.logAppendChildCalls = 0;

      // 500 single-line chunks in one frame
      for (let i = 0; i < 500; i++) {
        engine.writeStreamChunk('x');
      }

      // Logical state is updated immediately, DOM flush is coalesced into 1 rAF
      assert.equal(engine.logs.length, 1);
      assert.equal(engine.logs[0].text.length, 500);
      assert.equal(rafQueue.size, 1, 'Expected exactly 1 scheduled requestAnimationFrame');
      assert.equal(
        env.logEl.children.length,
        0,
        'DOM must not mutate before animation frame fires'
      );
      assert.equal(env.stats.scrollHeightReads, 0, 'scrollHeight must not be read before flush');

      flushFrame();

      assert.equal(env.logEl.children.length, 1);
      assert.equal(env.logEl.children[0].innerHTML.length, 500);
      assert.equal(
        env.stats.innerHtmlWrites,
        1,
        '500 single-line chunks must only write innerHTML once per frame'
      );
      assert.equal(env.stats.innerHtmlBytes, 500, 'Expected O(N) HTML bytes written, not O(N^2)');
      assert.equal(
        env.stats.scrollHeightReads,
        1,
        'Expected exactly 1 scrollHeight read per frame'
      );
      assert.equal(
        env.stats.querySelectorCalls,
        queriesAfterMount,
        'Expected 0 querySelector calls during flush'
      );

      // Multi-line burst uses DocumentFragment for single logEl.appendChild
      env.stats.scrollHeightReads = 0;
      env.stats.createFragmentCalls = 0;
      env.stats.logAppendChildCalls = 0;

      engine.writeStreamChunk('\n');
      for (let i = 0; i < 25; i++) {
        engine.writeStreamChunk(`burst-line-${i}\n`);
      }
      assert.equal(rafQueue.size, 1);
      flushFrame();

      assert.equal(env.logEl.children.length, 26);
      assert.equal(
        env.stats.createFragmentCalls,
        1,
        'Expected 1 DocumentFragment for multi-line append'
      );
      assert.equal(env.stats.logAppendChildCalls, 1, 'Expected 1 logEl.appendChild(fragment) call');
      assert.equal(
        env.stats.scrollHeightReads,
        1,
        'Expected 1 scrollHeight read for the entire burst'
      );

      // Pending rAF cancellation on clear(), render(), and destroy()
      engine.writeStreamChunk('stale-before-clear\n');
      assert.equal(rafQueue.size, 1);
      engine.clear();
      assert.equal(rafQueue.size, 0, 'clear() must cancel pending rAF');
      assert.equal(cancelledIds.length, 1);
      assert.equal(env.logEl.children.length, 0);

      engine.writeStreamChunk('before-submit');
      assert.equal(rafQueue.size, 1);
      engine.buffer = 'echo hi';
      engine.submitLine();
      assert.equal(rafQueue.size, 0, 'submitLine() must flush pending rAF before echoing command');
      assert.equal(env.logEl.children.length, 2);
      assert.equal(env.logEl.children[0].innerHTML, 'before-submit');
      assert.equal(env.logEl.children[1].innerHTML.includes('echo hi'), true);

      engine.writeStreamChunk('stale-before-render\n');
      assert.equal(rafQueue.size, 1);
      engine.render();
      assert.equal(rafQueue.size, 0, 'render() must cancel pending rAF');

      engine.writeStreamChunk('stale-before-destroy\n');
      assert.equal(rafQueue.size, 1);
      engine.destroy();
      assert.equal(rafQueue.size, 0, 'destroy() must cancel pending rAF');
    } finally {
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });

  await test('[T7.3] Ring scrollback buffer evicts oldest lines at maxScrollback and preserves logs contract', () => {
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const env = createInstrumentedDom({ withFragment: true });
    globalThis.document = env.mockDocument;
    globalThis.requestAnimationFrame = undefined;
    globalThis.cancelAnimationFrame = undefined;

    try {
      const maxScrollback = 50;
      const engine = terminal.createPTYTerminalEngine(env.container, { maxScrollback });

      // Push 130 lines (> 2 * maxScrollback to exercise both head advancement and compaction)
      for (let i = 0; i < 130; i++) {
        engine.writeStreamChunk(`line-${i}\n`);
      }

      assert.equal(engine.logs.length, maxScrollback, `Expected logs.length === ${maxScrollback}`);
      assert.equal(engine.logs[0].text, 'line-80\n');
      assert.equal(engine.logs[maxScrollback - 1].text, 'line-129\n');
      assert.equal(
        env.logEl.children.length,
        maxScrollback,
        'DOM children must be pruned to maxScrollback'
      );
      assert.equal(env.logEl.children[0].innerHTML, 'line-80\n');
      assert.equal(env.logEl.children[maxScrollback - 1].innerHTML, 'line-129\n');

      // Public logs setter contract
      engine.logs = [
        { type: 'stdout', text: 'reset-0' },
        { type: 'stderr', text: 'reset-1' }
      ];
      assert.equal(engine.logs.length, 2);
      assert.equal(engine.logs[0].text, 'reset-0');
      assert.equal(engine.logs[1].type, 'stderr');

      engine.destroy();
    } finally {
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });

  await test('[T7.4] autoComplete appends completion candidates incrementally without full render()', () => {
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const env = createInstrumentedDom({ withFragment: true });
    globalThis.document = env.mockDocument;
    globalThis.requestAnimationFrame = undefined;
    globalThis.cancelAnimationFrame = undefined;

    try {
      const engine = terminal.createPTYTerminalEngine(env.container, {
        getCompletions: () => ({
          tokenStart: 0,
          token: 'e',
          matches: ['echo', 'env', 'export']
        })
      });

      for (let i = 0; i < 20; i++) {
        engine.writeStreamChunk(`existing-${i}\n`);
      }
      const firstExistingNode = env.logEl.children[0];
      const containerHtmlWritesBefore = env.stats.containerInnerHtmlWrites;

      let renderCalls = 0;
      const origRender = engine.render.bind(engine);
      engine.render = () => {
        renderCalls++;
        return origRender();
      };

      engine.buffer = 'e';
      engine.cursor = 1;
      engine.autoComplete();

      assert.equal(renderCalls, 0, 'autoComplete must not invoke full render()');
      assert.equal(
        env.stats.containerInnerHtmlWrites,
        containerHtmlWritesBefore,
        'autoComplete must not rewrite container.innerHTML'
      );
      assert.equal(env.logEl.children.length, 22, 'autoComplete must append 2 completion lines');
      assert.equal(
        env.logEl.children[0],
        firstExistingNode,
        'Existing scrollback DOM nodes must be preserved'
      );
      assert.equal(env.logEl.children[20].innerHTML.includes('codelab:/workspace$ e'), true);
      assert.equal(env.logEl.children[21].innerHTML, 'echo  env  export');
      assert.equal(engine.logs.length, 22);

      engine.destroy();
    } finally {
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });

  // Tier 7: XtermTerminalEngine Line-Editing, Error Reporting & Interrupts
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n=== Tier 7: XtermTerminalEngine Prompt Redraw, Errors, Search & Paste Abort ===');

  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const xtermTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codelab-xterm-stream-'));
  const xtermBundleOut = path.join(xtermTmp, 'xterm-adapter.cjs');
  const repoRoot = path.resolve(__dirname, '..');
  execFileSync(
    path.join(repoRoot, 'node_modules', '.bin', 'esbuild'),
    [
      'src/workbench/xterm-adapter.ts',
      '--bundle',
      '--format=cjs',
      '--platform=node',
      `--outfile=${xtermBundleOut}`,
      '--log-level=warning'
    ],
    { cwd: repoRoot, stdio: 'inherit' }
  );
  const { XtermTerminalEngine } = require(xtermBundleOut);

  function createMockXterm(cols = 10, rows = 24) {
    const writes = [];
    return {
      cols,
      rows,
      writes,
      options: { convertEol: true },
      write(chunk) {
        writes.push(String(chunk));
      },
      reset() {
        writes.push('<RESET>');
      },
      clear() {
        writes.push('<CLEAR>');
      },
      focus() {},
      dispose() {}
    };
  }

  try {
    await test('[T7.1] Wrapped prompt redraw tracks multi-row offsets, exact column boundary, and cols <= 0 guard', () => {
      const eng = new XtermTerminalEngine(null, { cwd: '/workspace' });
      eng.promptOverride = '$ ';
      const mockXterm = createMockXterm(10, 24);
      eng.xterm = mockXterm;

      // Exact column boundary: prompt (2) + buffer (8) = 10 === cols
      eng.buffer = '12345678';
      eng.cursor = 8;
      eng.updateActiveLine();
      assert.equal(eng._promptRowCount, 1);
      assert.equal(eng._promptCursorRow, 0);

      // Wrap onto second row: prompt (2) + buffer (9) = 11 > cols
      eng.buffer = '123456789';
      eng.cursor = 9;
      eng.updateActiveLine();
      assert.equal(eng._promptRowCount, 2);
      assert.equal(eng._promptCursorRow, 1);
      assert.equal(mockXterm.writes[mockXterm.writes.length - 1].includes('\x1b[J'), true);

      // Move cursor back onto row 0 (cursor=7 -> offset=9 -> row 0, col 9 -> CHA 10G)
      eng.cursor = 7;
      eng.updateActiveLine();
      const midWrite = mockXterm.writes[mockXterm.writes.length - 1];
      assert.equal(
        midWrite.startsWith('\x1b[1A\r\x1b[J'),
        true,
        `Expected move-up and erase down, got: ${JSON.stringify(midWrite)}`
      );
      assert.equal(
        midWrite.endsWith('\r\x1b[1A\x1b[10G'),
        true,
        `Expected row 0 col 10 cursor restore, got: ${JSON.stringify(midWrite)}`
      );
      assert.equal(eng._promptCursorRow, 0);
      assert.equal(eng._promptRowCount, 2);

      // Shrink back to 1 row: should still clear down with \x1b[J to erase old row 1
      eng.buffer = '12345678';
      eng.cursor = 8;
      eng.updateActiveLine();
      const shrinkWrite = mockXterm.writes[mockXterm.writes.length - 1];
      assert.equal(
        shrinkWrite.startsWith('\r\x1b[J'),
        true,
        `Expected erase down when shrinking from 2 rows, got: ${JSON.stringify(shrinkWrite)}`
      );
      assert.equal(eng._promptRowCount, 1);
      assert.equal(eng._promptCursorRow, 0);

      // Guard against cols <= 0 during hidden-container renders
      mockXterm.cols = 0;
      eng.buffer = 'abcdefghijklmno';
      eng.cursor = 10;
      eng.updateActiveLine();
      const zeroColsWrite = mockXterm.writes[mockXterm.writes.length - 1];
      assert.equal(zeroColsWrite.includes('NaN'), false);
      assert.equal(zeroColsWrite.includes('Infinity'), false);
      assert.equal(eng._promptRowCount, 1);
      assert.equal(eng._promptCursorRow, 0);

      // clear() resets prompt tracking so redraw after xterm.reset() does not emit stale move-up
      mockXterm.cols = 10;
      eng.buffer = '';
      eng.cursor = 0;
      const writesBeforeClear = mockXterm.writes.length;
      eng.clear();
      const postClearWrites = mockXterm.writes.slice(writesBeforeClear);
      assert.equal(postClearWrites[0], '<RESET>');
      assert.equal(
        postClearWrites[1].includes('\x1b[1A'),
        false,
        'Redraw after clear() must not move cursor up'
      );
      assert.equal(eng._promptRowCount, 1);
      assert.equal(eng._promptCursorRow, 0);
    });

    await test('[T7.2] submitLine writes rejected async onCommand errors to terminal stderr before clearing isBusy', async () => {
      const eng = new XtermTerminalEngine(null, {
        onCommand: async () => {
          throw new Error('simulated command failure');
        }
      });
      const mockXterm = createMockXterm(80, 24);
      eng.xterm = mockXterm;
      eng.buffer = 'explode';
      eng.cursor = 7;

      eng.submitLine();
      await new Promise((r) => setTimeout(r, 25));

      assert.equal(eng.isBusy, false, 'isBusy should reset after rejected promise');
      assert.equal(
        mockXterm.writes.some(
          (w) => w.includes('\x1b[31m') && w.includes('simulated command failure')
        ),
        true,
        'Expected red ANSI stderr error output in xterm writes'
      );
      assert.equal(
        eng.logs.some((l) => l.type === 'stderr' && l.text.includes('simulated command failure')),
        true,
        'Expected stderr mirror log entry for rejected command'
      );
    });

    await test('[T7.3] Ctrl+R reverse search displays (failed reverse-i-search) on unmatched non-empty query', () => {
      const eng = new XtermTerminalEngine(null, {
        history: ['echo hello', 'ls -la']
      });
      const mockXterm = createMockXterm(80, 24);
      eng.xterm = mockXterm;

      // Enter reverse search
      eng._handleXtermData('\x12');
      eng._handleXtermData('z');
      eng._handleXtermData('z');
      const failedWrite = mockXterm.writes[mockXterm.writes.length - 1];
      assert.equal(
        failedWrite.includes('(failed reverse-i-search)'),
        true,
        `Expected failed indicator, got: ${JSON.stringify(failedWrite)}`
      );

      // Backspace to empty and search for matching command
      eng._handleXtermData('\x7f');
      eng._handleXtermData('\x7f');
      eng._handleXtermData('e');
      eng._handleXtermData('c');
      const matchedWrite = mockXterm.writes[mockXterm.writes.length - 1];
      assert.equal(
        matchedWrite.includes('(failed reverse-i-search)'),
        false,
        'Matched search should not show failed indicator'
      );
      assert.equal(matchedWrite.includes('(reverse-i-search)'), true);
      assert.equal(eng.buffer, 'echo hello');
    });

    await test('[T7.4] Ctrl+C interrupt cancels remaining lines in multi-line pasteText', async () => {
      const executed = [];
      const eng = new XtermTerminalEngine(null, {
        onCommand: async (line) => {
          executed.push(line);
          await new Promise((r) => setTimeout(r, 50));
        }
      });
      const mockXterm = createMockXterm(80, 24);
      eng.xterm = mockXterm;

      const pastePromise = eng.pasteText('first\nsecond\nthird\ntrailing');
      await new Promise((r) => setTimeout(r, 10));
      eng._handleXtermData('\x03');
      await pastePromise;

      assert.deepEqual(
        executed,
        ['first'],
        'Only the first command should have executed before Ctrl+C'
      );
      assert.equal(
        eng.buffer,
        '',
        'Trailing pasted text should not be inserted after Ctrl+C abort'
      );
    });

    await test('[T7.5] Batched mirror DOM flushes coalesce 500 progress chunks and 500 partial chunks to 1 resolve/innerHTML per frame', () => {
      const { DOMDocument } = require('./helpers/mock-dom');
      const mockDoc = new DOMDocument();
      const prevDoc = globalThis.document;
      const prevRaf = globalThis.requestAnimationFrame;
      const prevCancelRaf = globalThis.cancelAnimationFrame;
      const prevHelpers = globalThis.CodeLabTerminal;

      let resolveCalls = 0;
      let ansiCalls = 0;
      let rafSeq = 0;
      const rafQueue = new Map();
      const flushRaf = () => {
        const pending = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of pending) cb(0);
      };

      globalThis.document = mockDoc;
      globalThis.requestAnimationFrame = (cb) => {
        const id = ++rafSeq;
        rafQueue.set(id, cb);
        return id;
      };
      globalThis.cancelAnimationFrame = (id) => {
        rafQueue.delete(id);
      };
      globalThis.CodeLabTerminal = {
        resolveAnsiControlCodes(raw) {
          resolveCalls++;
          return terminal.resolveAnsiControlCodes(raw);
        },
        ansiToHtml(raw) {
          ansiCalls++;
          return terminal.ansiToHtml(raw);
        }
      };

      try {
        const host = mockDoc.createElement('div');
        mockDoc.body.appendChild(host);
        const eng = new XtermTerminalEngine(host, { maxScrollback: 500 });
        eng.isBusy = true;

        // 500 carriage-return progress chunks in one frame
        resolveCalls = 0;
        ansiCalls = 0;
        for (let i = 1; i <= 500; i++) {
          eng.writeStreamChunk(`\rProgress ${i}%`, 'stdout');
        }
        assert.equal(resolveCalls, 0, 'Progress chunks should not synchronously resolve ANSI');
        assert.equal(ansiCalls, 0, 'Progress chunks should not synchronously render HTML');
        assert.equal(rafQueue.size, 1, 'Should schedule a single RAF for 500 progress chunks');

        flushRaf();
        assert.equal(
          resolveCalls,
          1,
          `Expected 1 resolveAnsiControlCodes call per frame, got ${resolveCalls}`
        );
        assert.equal(ansiCalls, 1, `Expected 1 ansiToHtml call per frame, got ${ansiCalls}`);
        const logEl = host.querySelector('#cl-terminal-log');
        assert.equal(logEl.children.length, 1);
        assert.equal(logEl.children[0].textContent, 'Progress 500%');

        // Updating the same active line in a second frame updates in place
        resolveCalls = 0;
        ansiCalls = 0;
        eng.writeStreamChunk('\rProgress 100% done\n', 'stdout');
        flushRaf();
        assert.equal(logEl.children.length, 1, 'Finalizing active line must update existing node');
        assert.equal(logEl.children[0].textContent, 'Progress 100% done\n');

        // 500 partial chunks in one frame
        resolveCalls = 0;
        ansiCalls = 0;
        for (let i = 0; i < 500; i++) {
          eng.writeStreamChunk(`p${i}-`, 'stdout');
        }
        assert.equal(resolveCalls, 0, 'Partial chunks should not synchronously resolve ANSI');
        assert.equal(ansiCalls, 0, 'Partial chunks should not synchronously render HTML');
        flushRaf();
        assert.equal(resolveCalls, 1, `Expected 1 resolve call for 500 partial chunks`);
        assert.equal(ansiCalls, 1, `Expected 1 ansiToHtml call for 500 partial chunks`);
        assert.equal(logEl.children.length, 2);
        assert.equal(logEl.children[1].textContent.startsWith('p0-p1-'), true);
        assert.equal(logEl.children[1].textContent.endsWith('p499-'), true);

        // Split \r + \n across chunks must preserve line text
        eng.writeStreamChunk('\nhello\r', 'stdout');
        eng.writeStreamChunk('\n', 'stdout');
        flushRaf();
        assert.equal(
          eng.logs[eng.logs.length - 1].text,
          'hello\n',
          'Split \\r followed by \\n must preserve line text'
        );

        eng.destroy();
      } finally {
        globalThis.document = prevDoc;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCancelRaf;
        globalThis.CodeLabTerminal = prevHelpers;
      }
    });

    await test('[T7.6] Cached #cl-terminal-log avoids uncached querySelector during streaming and survives split-pane ID renaming', () => {
      const { DOMDocument } = require('./helpers/mock-dom');
      const mockDoc = new DOMDocument();
      const prevDoc = globalThis.document;
      const prevRaf = globalThis.requestAnimationFrame;
      const prevCancelRaf = globalThis.cancelAnimationFrame;

      let rafSeq = 0;
      const rafQueue = new Map();
      const canceled = [];
      const flushRaf = () => {
        const pending = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of pending) cb(0);
      };

      globalThis.document = mockDoc;
      globalThis.requestAnimationFrame = (cb) => {
        const id = ++rafSeq;
        rafQueue.set(id, cb);
        return id;
      };
      globalThis.cancelAnimationFrame = (id) => {
        canceled.push(id);
        rafQueue.delete(id);
      };

      try {
        const host = mockDoc.createElement('div');
        mockDoc.body.appendChild(host);
        const eng = new XtermTerminalEngine(host, { maxScrollback: 3000 });
        eng.isBusy = true;

        let logQueries = 0;
        const origQuerySelector = host.querySelector.bind(host);
        host.querySelector = (sel) => {
          if (sel === '#cl-terminal-log') logQueries++;
          return origQuerySelector(sel);
        };

        // Stream 2,000 lines with zero uncached #cl-terminal-log queries
        for (let i = 0; i < 2000; i++) {
          eng.writeStreamChunk(`line-${i}\n`, 'stdout');
        }
        flushRaf();
        assert.equal(
          logQueries,
          0,
          `Expected 0 uncached #cl-terminal-log queries, got ${logQueries}`
        );

        // Simulate split-pane ID suffixing from workbench.ts
        const logEl = origQuerySelector('#cl-terminal-log');
        logEl.setAttribute('data-cl-base-id', 'cl-terminal-log');
        logEl.id = 'cl-terminal-log-term-2';

        eng.writeStreamChunk('after-split-rename\n', 'stdout');
        flushRaf();
        assert.equal(logQueries, 0, 'Split-pane ID rename must keep cached #cl-terminal-log node');
        assert.equal(logEl.children.length, 2001);
        assert.equal(logEl.children[2000].textContent, 'after-split-rename\n');

        // Pending RAF is canceled on destroy() and cached ref is cleared
        eng.writeStreamChunk('queued-before-destroy\n', 'stdout');
        assert.equal(rafQueue.size, 1);
        eng.destroy();
        assert.equal(rafQueue.size, 0, 'destroy() must cancel pending mirror RAF');
        assert.equal(canceled.length >= 1, true);
        assert.equal(eng._logEl, null, 'destroy() must clear cached _logEl');
      } finally {
        globalThis.document = prevDoc;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCancelRaf;
      }
    });

    await test('[T7.7] Ring-buffer scrollback preserves logs array identity, sync-flushes on setMaxScrollback/syncDomMirrorWithLogs/no-RAF, and cancels RAF on clear()', () => {
      const { DOMDocument } = require('./helpers/mock-dom');
      const mockDoc = new DOMDocument();
      const prevDoc = globalThis.document;
      const prevRaf = globalThis.requestAnimationFrame;
      const prevCancelRaf = globalThis.cancelAnimationFrame;

      let rafSeq = 0;
      const rafQueue = new Map();
      const flushRaf = () => {
        const pending = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of pending) cb(0);
      };

      globalThis.document = mockDoc;
      globalThis.requestAnimationFrame = (cb) => {
        const id = ++rafSeq;
        rafQueue.set(id, cb);
        return id;
      };
      globalThis.cancelAnimationFrame = (id) => {
        rafQueue.delete(id);
      };

      try {
        const host = mockDoc.createElement('div');
        mockDoc.body.appendChild(host);
        const eng = new XtermTerminalEngine(host, { maxScrollback: 100 });
        eng.isBusy = true;
        const sharedLogsRef = eng.logs;

        for (let i = 0; i < 500; i++) {
          eng.writeStreamChunk(`row-${i}\n`, 'stdout');
        }
        flushRaf();

        assert.equal(eng.logs === sharedLogsRef, true, 'logs getter must preserve array identity');
        assert.equal(eng.logs.length, 100);
        assert.equal(eng.logs[0].text, 'row-400\n');
        assert.equal(eng.logs[99].text, 'row-499\n');
        const logEl = host.querySelector('#cl-terminal-log');
        assert.equal(logEl.children.length, 100);

        // Queue a line, then call setMaxScrollback -> flushes synchronously and trims
        eng.writeStreamChunk('row-500\n', 'stdout');
        assert.equal(rafQueue.size, 1);
        eng.setMaxScrollback(40);
        assert.equal(rafQueue.size, 0, 'setMaxScrollback must flush pending RAF synchronously');
        assert.equal(
          eng.logs === sharedLogsRef,
          true,
          'setMaxScrollback must preserve array identity'
        );
        assert.equal(eng.logs.length, 40);
        assert.equal(eng.logs[39].text, 'row-500\n');
        assert.equal(logEl.children.length, 40);

        // Queue a line, then call syncDomMirrorWithLogs -> flushes synchronously
        eng.writeStreamChunk('row-501\n', 'stdout');
        assert.equal(rafQueue.size, 1);
        eng.syncDomMirrorWithLogs();
        assert.equal(
          rafQueue.size,
          0,
          'syncDomMirrorWithLogs must flush pending RAF synchronously'
        );
        assert.equal(logEl.children[39].textContent, 'row-501\n');

        // Queue a line, then call clear() -> cancels pending RAF and preserves array identity
        eng.writeStreamChunk('before-clear\n', 'stdout');
        assert.equal(rafQueue.size, 1);
        eng.clear();
        assert.equal(rafQueue.size, 0, 'clear() must cancel pending mirror RAF');
        assert.equal(eng.logs === sharedLogsRef, true, 'clear() must preserve logs array identity');
        assert.equal(eng.logs.length, 0);
        assert.equal(logEl.children.length, 0);

        // Without requestAnimationFrame, mirror updates flush synchronously
        globalThis.requestAnimationFrame = undefined;
        eng.writeStreamChunk('sync-line\n', 'stdout');
        assert.equal(logEl.children.length, 1);
        assert.equal(logEl.children[0].textContent, 'sync-line\n');

        eng.destroy();
      } finally {
        globalThis.document = prevDoc;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCancelRaf;
      }
    });

    await test('[T7.8] Chunked _rawReplay ring buffer bounds memory and returns exact UTF-8 tail', () => {
      const eng = new XtermTerminalEngine(null, { mode: 'raw' });
      const max = XtermTerminalEngine.RAW_REPLAY_MAX;
      const chunkPayload = '0123456789abcdef'.repeat(64); // 1024 chars per chunk
      let expectedTail = '';
      for (let i = 0; i < 600; i++) {
        const tag = `[${String(i).padStart(4, '0')}]`;
        const chunk = tag + chunkPayload.slice(tag.length);
        eng.writeRaw(chunk);
        expectedTail += chunk;
        if (expectedTail.length > max) {
          expectedTail = expectedTail.slice(expectedTail.length - max);
        }
      }
      const actual = eng.getRawReplay();
      assert.equal(actual.length, max);
      assert.equal(actual, expectedTail);

      // clear() in raw mode resets replay buffer
      eng.clear();
      assert.equal(eng.getRawReplay(), '');
    });
  } finally {
    fs.rmSync(xtermTmp, { recursive: true, force: true });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Summary
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`Test Execution Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failed > 0) {
    console.error('Failed test details:');
    for (const f of errors) {
      console.error(`- ${f.name}:`, f.err);
    }
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal test suite failure:', err);
  process.exit(1);
});
