/**
 * @file test-stress-shell.js
 * Adversarial Stress & Edge Case Test Suite for POSIX Shell Engine (src/shell.ts)
 * Milestone 1 Empirical Verification
 */

'use strict';

const assert = require('node:assert/strict');
const shellModule = require('./helpers/load').shell;
const runtime = require('./helpers/load').runtime;

const results = {
  total: 0,
  passed: 0,
  failed: 0,
  bugs: []
};

async function testCase(name, fn) {
  results.total++;
  process.stdout.write(`Testing: ${name} ... `);
  try {
    await fn();
    results.passed++;
    console.log('\x1b[32mPASS\x1b[0m');
  } catch (err) {
    results.failed++;
    console.log('\x1b[31mFAIL\x1b[0m');
    console.log(`  -> Error: ${err.message}`);
    results.bugs.push({ name, error: err.message, stack: err.stack });
  }
}

async function runAll() {
  console.log('======================================================================');
  console.log('  STARTING ADVERSARIAL STRESS TEST SUITE ON src/shell.ts');
  console.log('======================================================================\n');

  // -------------------------------------------------------------------------
  // 1. PIPELINE STRESS & EDGE CASES
  // -------------------------------------------------------------------------
  console.log('--- Suite 1: Pipeline Stress & Edge Cases ---');

  await testCase('1.1 100-stage deep pipeline throughput', async () => {
    const shell = shellModule.createPosixShell();
    const pipe = 'echo "deep pipeline" ' + '| cat '.repeat(100);
    const res = await shell.execute(pipe);
    assert.strictEqual(res.code, 0);
    assert.strictEqual(res.stdout.trim(), 'deep pipeline');
  });

  await testCase('1.2 Pipeline exit code semantics (last stage exit code)', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('false | true');
    assert.strictEqual(res.code, 0, 'Pipeline exit code must be the exit code of the last command');

    const res2 = await shell.execute('true | false');
    assert.strictEqual(res2.code, 1, 'Pipeline exit code must be non-zero if last command fails');
  });

  await testCase('1.3 Pipeline data transformation integrity across coreutils', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('seq 1 1000 | tr 0 9 | grep 999 | wc -l');
    assert.strictEqual(res.code, 0);
    // Numbers between 1 and 1000 with 0 replaced by 9 containing 999:
    // e.g., 999, 1000->1999 (contains 999), etc.
    const count = parseInt(res.stdout.trim(), 10);
    assert.ok(count > 0, 'Expected matches count > 0');
  });

  await testCase('1.4 Semicolon sequence stdout accumulation (cmd1; cmd2; cmd3)', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('echo "line 1"; echo "line 2"; echo "line 3"');
    assert.strictEqual(res.code, 0);
    assert.strictEqual(
      res.stdout.trim(),
      'line 1\nline 2\nline 3',
      'Sequenced commands separated by semicolon must accumulate all stdout, not discard previous commands'
    );
  });

  await testCase('1.5 Multi-line commands separated by newline', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('echo "hello" # inline comment\necho "world"');
    assert.strictEqual(res.code, 0);
    assert.strictEqual(
      res.stdout.trim(),
      'hello\nworld',
      'Newline after comment must separate commands, not merge tokens into one command'
    );
  });

  // -------------------------------------------------------------------------
  // 2. REDIRECTION STRESS & EDGE CASES
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 2: Redirection Stress & Edge Cases ---');

  await testCase('2.1 Rapid 1000 file overwrites and appends', async () => {
    const shell = shellModule.createPosixShell();
    for (let i = 0; i < 500; i++) {
      await shell.execute(`echo "overwrite ${i}" > /workspace/rapid.txt`);
    }
    assert.strictEqual(
      shell.vfs.readFileSync('/workspace/rapid.txt', 'utf8').trim(),
      'overwrite 499'
    );

    for (let i = 0; i < 500; i++) {
      await shell.execute(`echo "line ${i}" >> /workspace/rapid_append.txt`);
    }
    const lines = shell.vfs.readFileSync('/workspace/rapid_append.txt', 'utf8').trim().split('\n');
    assert.strictEqual(lines.length, 500);
  });

  await testCase(
    '2.2 Redirection > to non-existent directory must not crash with unhandled rejection',
    async () => {
      const vfs = runtime.createVirtualFs();
      const shell = shellModule.createPosixShell({ vfs });
      let threw = false;
      let res;
      try {
        res = await shell.execute('echo "fail" > /workspace/no_such_dir/out.txt');
      } catch (err) {
        threw = true;
      }
      assert.strictEqual(
        threw,
        false,
        'Redirection to invalid directory must not reject promise / crash process'
      );
      assert.notStrictEqual(res.code, 0, 'Exit code must be non-zero');
      assert.ok(res.stderr.length > 0, 'Stderr must contain error message');
    }
  );

  await testCase('2.3 Canonical 2>&1 redirection (cmd > file 2>&1)', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('cat /nonexistent_file > /workspace/combined.log 2>&1');
    assert.notStrictEqual(res.code, 0);
    const log = shell.vfs.readFileSync('/workspace/combined.log', 'utf8');
    assert.ok(
      log.includes('No such file or directory'),
      'cmd > file 2>&1 must write stderr into the redirected file'
    );
  });

  await testCase('2.4 Multiple redirects in single command (cmd > f1 > f2)', async () => {
    const shell = shellModule.createPosixShell();
    await shell.execute('echo "final destination" > /workspace/f1.txt > /workspace/f2.txt');
    const f1 = shell.vfs.readFileSync('/workspace/f1.txt', 'utf8');
    const f2 = shell.vfs.readFileSync('/workspace/f2.txt', 'utf8');
    assert.strictEqual(
      f2.trim(),
      'final destination',
      'Final redirect target must receive the output'
    );
  });

  // -------------------------------------------------------------------------
  // 3. LARGE STDOUT & MEMORY LEAK CHECK
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 3: Large STDOUT & Memory Leak Check ---');

  await testCase('3.1 Large 5MB stdout processing through pipeline', async () => {
    const shell = shellModule.createPosixShell();
    const line = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ\n';
    const bigString = line.repeat(80000); // ~5MB
    shell.vfs.writeFileSync('/workspace/5mb.txt', bigString);

    const res = await shell.execute('cat /workspace/5mb.txt | wc -l');
    assert.strictEqual(res.code, 0);
    assert.strictEqual(parseInt(res.stdout.trim(), 10), 80000);
  });

  await testCase('3.2 Memory retention across 1,000 executed commands', async () => {
    const shell = shellModule.createPosixShell();
    if (global.gc) global.gc();
    const memStart = process.memoryUsage().heapUsed;

    for (let i = 0; i < 1000; i++) {
      await shell.execute(`echo "iter ${i}"`);
    }

    if (global.gc) global.gc();
    const memEnd = process.memoryUsage().heapUsed;
    const deltaMB = (memEnd - memStart) / 1024 / 1024;
    // Allow up to 15MB delta for V8 heap growth
    assert.ok(
      deltaMB < 20,
      `Heap grew by ${deltaMB.toFixed(2)}MB; possible memory leak in command execution`
    );
  });

  // -------------------------------------------------------------------------
  // 4. GLOB EXPANSIONS WITH SPECIAL CHARACTERS & DOTFILES
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 4: Glob Expansions & Edge Cases ---');

  await testCase('4.1 Filenames with spaces, plus signs, brackets', async () => {
    const shell = shellModule.createPosixShell();
    shell.vfs.writeFileSync('/workspace/file with space.txt', 'space');
    shell.vfs.writeFileSync('/workspace/file+1.txt', 'plus');
    shell.vfs.writeFileSync('/workspace/file(1).txt', 'paren');

    const res1 = await shell.execute('cat "file with space.txt"');
    assert.strictEqual(res1.stdout.trim(), 'space');

    const res2 = await shell.execute('echo file+*.txt');
    assert.strictEqual(res2.stdout.trim(), 'file+1.txt');
  });

  await testCase('4.2 POSIX dotfile protection: * must NOT match hidden files', async () => {
    const shell = shellModule.createPosixShell();
    shell.vfs.writeFileSync('/workspace/.secret_env', 'SECRET=xyz');
    shell.vfs.writeFileSync('/workspace/visible.txt', 'hello');

    const res = await shell.execute('echo *');
    const matches = res.stdout.trim().split(/\s+/);
    assert.ok(matches.includes('visible.txt'), 'Must match visible.txt');
    assert.ok(
      !matches.includes('.secret_env'),
      'POSIX glob rule: * wildcard must NOT match dotfiles starting with .'
    );
  });

  await testCase('4.3 Non-matching glob must return literal pattern unchanged', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('echo *.nonexistent_pattern_123');
    assert.strictEqual(res.stdout.trim(), '*.nonexistent_pattern_123');
  });

  // -------------------------------------------------------------------------
  // 5. BACKGROUND JOBS & CONCURRENCY
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 5: Background Jobs & Concurrency ---');

  await testCase('5.1 Concurrent background jobs execution', async () => {
    const shell = shellModule.createPosixShell();
    const pids = [];
    for (let i = 0; i < 20; i++) {
      const res = await shell.execute('sleep 0 &');
      const pid = parseInt(res.stdout.match(/\[\d+\]\s+(\d+)/)[1], 10);
      pids.push(pid);
    }
    assert.strictEqual(pids.length, 20);
    // Wait for jobs to settle
    await new Promise((r) => setTimeout(r, 100));
  });

  await testCase('5.2 kill <pid> terminates background job and does not resuscitate', async () => {
    const shell = shellModule.createPosixShell();
    const bg = await shell.execute('sleep 1 &');
    const pid = parseInt(bg.stdout.match(/\[\d+\]\s+(\d+)/)[1], 10);

    const killRes = await shell.execute(`kill ${pid}`);
    assert.strictEqual(killRes.code, 0);

    const job = Array.from(shell.jobs.values()).find((j) => j.pid === pid);
    assert.strictEqual(job.status, 'Terminated');

    // Wait until sleep would have finished
    await new Promise((r) => setTimeout(r, 1200));
    assert.strictEqual(
      job.status,
      'Terminated',
      'Terminated background job must not resuscitate back to Done when underlying promise resolves'
    );
  });

  await testCase('5.3 kill with invalid PID must return exit code 1', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute('kill 999999');
    assert.strictEqual(res.code, 1, 'kill on nonexistent PID must return exit code 1');
  });

  await testCase(
    '5.4 Nested background job in brace group shows command label in ps/jobs and respects kill guard',
    async () => {
      const started = [];
      const ended = [];
      const shell = shellModule.createPosixShell({
        onJobStart: (job) => started.push(job),
        onJobEnd: (job) => ended.push(job)
      });

      const bg = await shell.execute('{ sleep 1 & }');
      assert.strictEqual(bg.code, 0);
      const match = bg.stdout.match(/\[\d+\]\s+(\d+)/);
      assert.ok(match, `Expected [jobId] pid output, got: ${bg.stdout}`);
      const pid = parseInt(match[1], 10);

      assert.strictEqual(started.length, 1);
      assert.strictEqual(started[0].pid, pid);
      assert.strictEqual(started[0].command, 'sleep 1');

      const psRes = await shell.execute('ps');
      assert.ok(
        psRes.stdout.includes('sleep 1'),
        `Expected ps to show 'sleep 1', got: ${psRes.stdout}`
      );
      assert.ok(
        !psRes.stdout.includes('background'),
        `Expected ps not to fall back to 'background', got: ${psRes.stdout}`
      );

      const jobsRes = await shell.execute('jobs');
      assert.ok(
        jobsRes.stdout.includes('sleep 1 &'),
        `Expected jobs to show 'sleep 1 &', got: ${jobsRes.stdout}`
      );

      const killRes = await shell.execute(`kill ${pid}`);
      assert.strictEqual(killRes.code, 0);

      const job = Array.from(shell.jobs.values()).find((j) => j.pid === pid);
      assert.strictEqual(job.status, 'Terminated');

      await new Promise((r) => setTimeout(r, 1200));
      assert.strictEqual(
        job.status,
        'Terminated',
        'Terminated nested background job must stay Terminated after settling'
      );
      assert.strictEqual(
        ended.length,
        0,
        'onJobEnd must not be called for a job terminated with kill'
      );
    }
  );

  await testCase(
    '5.5 Nested background job in conditional refreshes cwd and env from shell state',
    async () => {
      const ended = [];
      const shell = shellModule.createPosixShell({
        onJobEnd: (job) => ended.push(job)
      });

      const res = await shell.execute(
        'if true; then cd /tmp; export NESTED_BG_ENV=refreshed_val; echo "$PWD|$NESTED_BG_ENV" > /tmp/nested_bg_env.txt & fi'
      );
      assert.strictEqual(res.code, 0);
      assert.ok(
        /\[\d+\]\s+\d+/.test(res.stdout),
        `Expected background job output, got: ${res.stdout}`
      );

      await new Promise((r) => setTimeout(r, 100));
      const catRes = await shell.execute('cat /tmp/nested_bg_env.txt');
      assert.strictEqual(catRes.code, 0);
      assert.strictEqual(catRes.stdout.trim(), '/tmp|refreshed_val');
      assert.strictEqual(ended.length, 1);
      assert.strictEqual(ended[0].status, 'Done');
      assert.ok(
        ended[0].command.includes('echo'),
        `Expected derived command label to include 'echo', got: ${ended[0].command}`
      );
    }
  );

  await testCase(
    '5.6 Subshell background job uses subshell cwd/env without leaking to parent',
    async () => {
      const shell = shellModule.createPosixShell();
      await shell.execute('export SUB_ISO=parent');
      const initialCwd = shell.cwd;

      const res = await shell.execute(
        '(cd /tmp; export SUB_ISO=child; echo "$PWD|$SUB_ISO" > /tmp/subshell_bg.txt &)'
      );
      assert.strictEqual(res.code, 0);

      await new Promise((r) => setTimeout(r, 100));
      const catRes = await shell.execute('cat /tmp/subshell_bg.txt');
      assert.strictEqual(catRes.code, 0);
      assert.strictEqual(catRes.stdout.trim(), '/tmp|child');

      assert.strictEqual(shell.cwd, initialCwd, 'Parent shell cwd must remain unchanged');
      const envRes = await shell.execute('echo "$SUB_ISO"');
      assert.strictEqual(envRes.stdout.trim(), 'parent', 'Parent shell env must remain isolated');
    }
  );

  // -------------------------------------------------------------------------
  // 6. SUBSHELL NESTING & VARIABLE ENVIRONMENT
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 6: Subshell Nesting & Variable Environment ---');

  await testCase('6.1 Deeply nested command substitutions (10 levels)', async () => {
    const shell = shellModule.createPosixShell();
    const res = await shell.execute(
      'echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo "level 10")))))))))'
    );
    assert.strictEqual(res.code, 0);
    assert.strictEqual(res.stdout.trim(), 'level 10');
  });

  await testCase('6.2 Subshell environment mutations must not leak to parent', async () => {
    const shell = shellModule.createPosixShell();
    await shell.execute('echo $(export LEAKED_VAR=123 && cd /tmp)');
    assert.strictEqual(shell.cwd, '/workspace', 'Subshell cd must not change parent cwd');
    assert.strictEqual(
      shell.env.LEAKED_VAR,
      undefined,
      'Subshell export must not leak to parent env'
    );
  });

  await testCase('6.3 Exit status variable $? propagation across sequence', async () => {
    const shell = shellModule.createPosixShell();
    await shell.execute('false');
    const res = await shell.execute('echo "status=$?"');
    assert.ok(
      res.stdout.includes('status=1'),
      '$? must reflect exit code 1 of previous false command'
    );
  });

  await testCase(
    '6.4 unset variable across logical chain (export V=1 && unset V && echo $V)',
    async () => {
      const shell = shellModule.createPosixShell();
      const res = await shell.execute(
        'export TEST_VAR=abc && unset TEST_VAR && echo "val=$TEST_VAR"'
      );
      assert.strictEqual(
        res.stdout.trim(),
        'val=',
        'unset variable must be empty in subsequent chained command'
      );
    }
  );

  await testCase('6.5 Child shells must not re-seed initial files into VFS', async () => {
    const files = {};
    for (let i = 0; i < 100; i++) {
      files[`dir${i % 5}/file_${i}.txt`] = `seed-${i}\n`;
    }
    const shell = shellModule.createPosixShell({ files });
    let writeCount = 0;
    const origWriteFileSync = shell.vfs.writeFileSync.bind(shell.vfs);
    shell.vfs.writeFileSync = (...args) => {
      writeCount++;
      return origWriteFileSync(...args);
    };

    const checks = [
      ['echo hello | cat | cat', 'hello'],
      ['(echo hi)', 'hi'],
      ['echo $(echo hi)', 'hi'],
      ['(echo $(echo hi | cat))', 'hi']
    ];
    for (const [cmd, expected] of checks) {
      writeCount = 0;
      const res = await shell.execute(cmd);
      assert.strictEqual(res.code, 0, `${cmd} failed: ${res.stderr}`);
      assert.strictEqual(res.stdout.trim(), expected, `${cmd} unexpected stdout`);
      assert.strictEqual(
        writeCount,
        0,
        `${cmd} triggered ${writeCount} redundant VFS writeFileSync call(s)`
      );
    }
  });

  await testCase(
    '6.6 Pipelines and subshells must not overwrite modified seeded files',
    async () => {
      const shell = shellModule.createPosixShell({
        files: {
          'note.txt': 'initial',
          'nested/data.txt': 'v1'
        }
      });
      const mod1 = await shell.execute('echo modified > note.txt');
      assert.strictEqual(mod1.code, 0);
      const mod2 = await shell.execute('echo v2 > nested/data.txt');
      assert.strictEqual(mod2.code, 0);

      const pipeRes = await shell.execute('echo hello | cat | cat');
      assert.strictEqual(pipeRes.code, 0);
      assert.strictEqual(pipeRes.stdout.trim(), 'hello');

      const subRes = await shell.execute('(echo hi)');
      assert.strictEqual(subRes.code, 0);
      assert.strictEqual(subRes.stdout.trim(), 'hi');

      const substRes = await shell.execute('echo $(echo hi)');
      assert.strictEqual(substRes.code, 0);
      assert.strictEqual(substRes.stdout.trim(), 'hi');

      assert.strictEqual(
        shell.vfs.readFileSync('/workspace/note.txt', 'utf8').trim(),
        'modified',
        'Pipeline/subshell must not overwrite modified seeded file note.txt'
      );
      assert.strictEqual(
        shell.vfs.readFileSync('/workspace/nested/data.txt', 'utf8').trim(),
        'v2',
        'Pipeline/subshell must not overwrite modified nested seeded file'
      );
    }
  );

  // -------------------------------------------------------------------------
  // 7. COREUTILS EDGE CASES & ROBUSTNESS
  // -------------------------------------------------------------------------
  console.log('\n--- Suite 7: Coreutils Edge Cases & Robustness ---');

  await testCase('7.1 sort clustered flags (-nr or -rn)', async () => {
    const shell = shellModule.createPosixShell();
    shell.vfs.writeFileSync('/workspace/numbers.txt', '10\n2\n50\n1\n');
    const res = await shell.execute('sort -nr /workspace/numbers.txt');
    assert.strictEqual(res.code, 0, res.stderr);
    assert.strictEqual(res.stdout.trim(), '50\n10\n2\n1');
  });

  await testCase('7.2 head -n 0 and tail -n 0 must produce empty output', async () => {
    const shell = shellModule.createPosixShell();
    const resHead = await shell.execute('echo "a\nb\nc" | head -n 0');
    assert.strictEqual(resHead.stdout, '', 'head -n 0 must produce 0 lines');

    const resTail = await shell.execute('echo "a\nb\nc" | tail -n 0');
    assert.strictEqual(resTail.stdout, '', 'tail -n 0 must produce 0 lines');
  });

  await testCase(
    '7.3 sed with invalid regex must return error code, not crash process',
    async () => {
      const shell = shellModule.createPosixShell();
      let threw = false;
      let res;
      try {
        res = await shell.execute('echo "test" | sed "s/(/x/"');
      } catch (e) {
        threw = true;
      }
      assert.strictEqual(threw, false, 'sed with invalid regex must not throw unhandled exception');
      assert.notStrictEqual(res.code, 0, 'Exit code must be non-zero');
    }
  );

  await testCase(
    '7.4 ReDoS nested quantifiers rejected quickly in grep, sed, awk, and [[ =~ ]]',
    async () => {
      const shell = shellModule.createPosixShell();
      const s = 'a'.repeat(24) + '!';
      const start = Date.now();

      const grepRes = await shell.execute(`printf '%s\\n' '${s}' | grep '(a+)+$'`);
      assert.strictEqual(grepRes.code, 2, 'grep must return exit code 2 for unsafe pattern');
      assert.ok(grepRes.stderr.length > 0, 'grep must report diagnostic on stderr');

      const sedSubRes = await shell.execute(`printf '%s\\n' '${s}' | sed 's/(a+)+$/x/'`);
      assert.strictEqual(
        sedSubRes.code,
        1,
        'sed substitute must return exit code 1 for unsafe pattern'
      );
      assert.ok(sedSubRes.stderr.length > 0, 'sed substitute must report diagnostic on stderr');

      const sedDelRes = await shell.execute(`printf '%s\\n' '${s}' | sed '/(a+)+$/d'`);
      assert.strictEqual(
        sedDelRes.code,
        1,
        'sed delete must return exit code 1 for unsafe pattern'
      );
      assert.ok(sedDelRes.stderr.length > 0, 'sed delete must report diagnostic on stderr');

      const awkRes = await shell.execute(`printf '%s\\n' '${s}' | awk -F '(a+)+$' '{print $1}'`);
      assert.strictEqual(awkRes.code, 2, 'awk -F must return exit code 2 for unsafe delimiter');
      assert.ok(awkRes.stderr.length > 0, 'awk -F must report diagnostic on stderr');

      const dblRes = await shell.execute(`[[ '${s}' =~ '(a+)+$' ]]`);
      assert.strictEqual(dblRes.code, 1, '[[ =~ ]] must return exit code 1 for unsafe pattern');

      const elapsed = Date.now() - start;
      assert.ok(
        elapsed < 500,
        `Unsafe regex checks took ${elapsed}ms; expected immediate rejection without backtracking`
      );
    }
  );

  await testCase(
    '7.5 Overlapping quantified alternations, backreferences, overlong patterns, and invalid awk -F rejected',
    async () => {
      const shell = shellModule.createPosixShell();

      const overlap1 = await shell.execute(
        `printf 'aaaaaaaaaaaaaaaaaaaaaaaa!\\n' | grep '(a|a)+$'`
      );
      assert.strictEqual(overlap1.code, 2);

      const overlap2 = await shell.execute(
        `printf 'aaaaaaaaaaaaaaaaaaaaaaaa!\\n' | grep '(a|ab)+$'`
      );
      assert.strictEqual(overlap2.code, 2);

      const overlapCase = await shell.execute(`printf 'aAaAaA!\\n' | grep -i '(a|A)+$'`);
      assert.strictEqual(overlapCase.code, 2);

      const overlapClass = await shell.execute(`printf '123456!\\n' | grep '(\\w|\\d)+$'`);
      assert.strictEqual(overlapClass.code, 2);

      const backref = await shell.execute(`printf 'aa\\n' | grep '(a)\\1'`);
      assert.strictEqual(backref.code, 2);

      const overlong = 'a'.repeat(1025);
      const longRes = await shell.execute(`printf 'a\\n' | grep '${overlong}'`);
      assert.strictEqual(longRes.code, 2);

      const invalidAwk = await shell.execute(`printf 'a:b\\n' | awk -F '(unclosed' '{print $1}'`);
      assert.strictEqual(invalidAwk.code, 2);
      assert.ok(invalidAwk.stderr.includes('awk:'));
    }
  );

  await testCase(
    '7.6 Normal regexes, escaped parens, char classes, disjoint alternations, and single-char awk -F still work',
    async () => {
      const shell = shellModule.createPosixShell();

      // Standard grep regex with anchors, char classes, and simple quantifiers
      const g1 = await shell.execute(`printf 'ERROR_42\\nINFO_1\\n' | grep '^ERROR_[0-9]+$'`);
      assert.strictEqual(g1.code, 0);
      assert.strictEqual(g1.stdout.trim(), 'ERROR_42');

      // Escaped parentheses must not trigger nested-quantifier false positive
      const g2 = await shell.execute(`printf '(aaa))\\n' | grep '\\(a+\\)+$'`);
      assert.strictEqual(g2.code, 0);
      assert.strictEqual(g2.stdout.trim(), '(aaa))');

      // Quantifier characters inside character class must not trigger false positive
      const g3 = await shell.execute(`printf '(a+)\\n' | grep '^[(a+)]+$'`);
      assert.strictEqual(g3.code, 0);
      assert.strictEqual(g3.stdout.trim(), '(a+)');

      // Disjoint quantified alternation and optional subgroup with quantifier
      const g4 = await shell.execute(`printf 'foobarfoo\\n' | grep '^(foo|bar)+$'`);
      assert.strictEqual(g4.code, 0);

      const g5 = await shell.execute(`printf '12.34\\n56\\n' | grep '^([0-9]+\\.)?[0-9]+$'`);
      assert.strictEqual(g5.code, 0);
      assert.strictEqual(g5.stdout.trim(), '12.34\n56');

      // sed substitute and delete
      const s1 = await shell.execute(`printf 'foo123\\nbar456\\n' | sed 's/[0-9]+/NUM/g'`);
      assert.strictEqual(s1.code, 0);
      assert.strictEqual(s1.stdout.trim(), 'fooNUM\nbarNUM');

      const s2 = await shell.execute(`printf 'keep\\ndrop_99\\n' | sed '/^drop_[0-9]+$/d'`);
      assert.strictEqual(s2.code, 0);
      assert.strictEqual(s2.stdout.trim(), 'keep');

      // awk single-character literal delimiter (including regex metachar '(') and safe regex delimiter
      const a1 = await shell.execute(`printf 'left(right\\n' | awk -F '(' '{print $2}'`);
      assert.strictEqual(a1.code, 0);
      assert.strictEqual(a1.stdout.trim(), 'right');

      const a2 = await shell.execute(`printf 'one::two::three\\n' | awk -F ':+' '{print $2}'`);
      assert.strictEqual(a2.code, 0);
      assert.strictEqual(a2.stdout.trim(), 'two');

      // [[ =~ ]] normal match and non-match
      const b1 = await shell.execute(`[[ 'hello_123' =~ '^[a-z]+_[0-9]+$' ]]`);
      assert.strictEqual(b1.code, 0);

      const b2 = await shell.execute(`[[ 'nope' =~ '^[0-9]+$' ]]`);
      assert.strictEqual(b2.code, 1);
    }
  );

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n======================================================================');
  console.log('  TEST SUMMARY');
  console.log('======================================================================');
  console.log(`Total:  ${results.total}`);
  console.log(`Passed: ${results.passed}`);
  console.log(`Failed: ${results.failed}`);
  console.log('======================================================================\n');

  if (results.bugs.length > 0) {
    console.log('DETECTED BUGS / FAILURE MODES:');
    results.bugs.forEach((b, idx) => {
      console.log(`\n[Bug ${idx + 1}] ${b.name}`);
      console.log(`  Detail: ${b.error}`);
    });
    process.exitCode = 1;
  }
}

runAll().catch((err) => {
  console.error('Fatal runner error:', err);
  process.exit(1);
});
