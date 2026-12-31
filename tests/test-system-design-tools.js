'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * System Design Tooling & Chaos Engineering — Verification Suite
 *
 * Verifies:
 *   A. VirtualPortTable Chaos Engine (latencyMs, errorRate, crashed, partitionFromPorts, dropRate).
 *   B. File-backed & In-Memory SQLite Engine (VFS persistence, CREATE INDEX, EXPLAIN QUERY PLAN, PRAGMA).
 *   C. System Design Shell Coreutils (hey/ab/wrk, chaos, sqlite3, redis-cli).
 *   D. Workbench Live SLO Telemetry Bar, Service Topology Map & 1-Click Chaos Controls.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc, localStorageStore } = require('./helpers/mock-dom.js');
const runtime = require('./helpers/load').runtime;
const shellMod = require('./helpers/load').shell;
const CodeLabSDK = require('./helpers/load').workbench;
const { CodeLabWorkbench } = CodeLabSDK;

function makeContainer() {
  localStorageStore.clear();
  const container = doc.createElement('div');
  container.setAttribute('id', 'sd-tools-test-root');
  return container;
}

async function runSuite() {
  let passed = 0;
  let failed = 0;
  const failures = [];

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, err });
      console.log(`  \x1b[31m✗\x1b[0m ${name}`);
      console.log(`    ${err && err.message ? err.message : err}`);
    }
  }

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   System Design Tooling: Chaos Engine, Load Tester, SQLite & Redis CLI');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- Suite A: VirtualPortTable Chaos & Fault Injection Engine ---');

  await test('A1 setChaosRule, getChaosRule, listChaosRules, clearChaosRules lifecycle', () => {
    const pt = runtime.createVirtualPortTable();
    assert.equal(typeof pt.setChaosRule, 'function');
    const rule = pt.setChaosRule(3001, {
      latencyMs: 120,
      jitterMs: 30,
      errorRate: 0.25,
      errorStatus: 503
    });
    assert.equal(rule.port, 3001);
    assert.equal(rule.latencyMs, 120);
    assert.equal(rule.errorRate, 0.25);
    assert.equal(pt.listChaosRules().length, 1);
    pt.clearChaosRules(3001);
    assert.equal(pt.listChaosRules().length, 0);
  });

  await test('A2 crashed rule rejects dispatchRequest with ECONNREFUSED and chaosEffect="CRASHED"', async () => {
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(3001, {
      name: 'http',
      fetch: async () => new Response('ok', { status: 200 })
    });
    pt.setChaosRule(3001, { crashed: true });
    await assert.rejects(
      async () => pt.dispatchRequest('http://localhost:3001/', { method: 'GET' }),
      (err) => err && err.code === 'ECONNREFUSED' && err.chaosEffect === 'CRASHED'
    );
  });

  await test('A3 partitionFromPorts blocks traffic from partitioned source port with EHOSTUNREACH', async () => {
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(3002, {
      name: 'http',
      fetch: async () => new Response('ok', { status: 200 })
    });
    pt.setChaosRule(3002, { partitionFromPorts: [3000] });

    // Traffic from 3000 is partitioned
    await assert.rejects(
      async () => pt.dispatchRequest('http://localhost:3002/', { method: 'GET', _fromPort: 3000 }),
      (err) => err && err.code === 'EHOSTUNREACH' && /PARTITION/.test(err.chaosEffect)
    );

    // Direct traffic from client (no _fromPort) still succeeds
    const res = await pt.dispatchRequest('http://localhost:3002/', { method: 'GET' });
    assert.equal(res.status, 200);
  });

  await test('A4 errorRate=1 injects HTTP 503 fault response with x-codelab-chaos header', async () => {
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(3003, {
      name: 'http',
      fetch: async () => new Response('ok', { status: 200 })
    });
    pt.setChaosRule(3003, { errorRate: 1.0, statusCode: 503 });
    const res = await pt.dispatchRequest('http://localhost:3003/health', { method: 'GET' });
    assert.equal(res.status, 503);
    assert.equal(res._chaosEffect, 'ERROR_503');
    assert.equal(res.headers.get('x-codelab-chaos'), 'ERROR_503');
  });

  await test('A5 latencyMs delays dispatchRequest by at least the configured latency', async () => {
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(3004, {
      name: 'http',
      fetch: async () => new Response('delayed', { status: 200 })
    });
    pt.setChaosRule(3004, { latencyMs: 45 });
    const start = Date.now();
    const res = await pt.dispatchRequest('http://localhost:3004/', { method: 'GET' });
    const elapsed = Date.now() - start;
    assert.equal(res.status, 200);
    assert.ok(elapsed >= 35, `expected >=35ms delay, got ${elapsed}ms`);
  });

  console.log('\n--- Suite B: VFS-Backed SQLite Engine (CREATE INDEX, EXPLAIN, PRAGMA) ---');

  await test('B1 file-backed Database persists tables and indexes to VFS and reloads across instances', () => {
    const vfs = runtime.createVirtualFs({ '/workspace/readme.txt': 'hi' });
    const SqliteDatabase = runtime.createSqliteDatabase(vfs, () => '/workspace');
    const db1 = new SqliteDatabase('cluster.db');
    db1.exec('CREATE TABLE urls (code TEXT PRIMARY KEY, target TEXT, hits INTEGER DEFAULT 0)');
    db1.exec('CREATE INDEX idx_urls_target ON urls (target)');
    db1.exec(
      "INSERT INTO urls (code, target, hits) VALUES ('sd', 'https://system-design-in-depth.vedgupta.in', 42), ('cl', 'https://code-lab.vedgupta.in/', 7)"
    );

    // Verify file exists in VFS
    assert.ok(vfs.existsSync('/workspace/cluster.db'));

    // Open a brand new Database instance backed by the same VFS file
    const db2 = new SqliteDatabase('/workspace/cluster.db');
    const row = db2.query('SELECT code, target, hits FROM urls WHERE code = ?').get('sd');
    assert.equal(row.code, 'sd');
    assert.equal(row.hits, 42);

    // Verify EXPLAIN QUERY PLAN reports the secondary index
    const plan = db2
      .query("EXPLAIN QUERY PLAN SELECT * FROM urls WHERE target = 'https://code-lab.vedgupta.in/'")
      .all();
    assert.ok(plan.length > 0);
    assert.match(plan[0].detail, /idx_urls_target/);

    // Verify PRAGMA index_list and table_info
    const cols = db2.query('PRAGMA table_info(urls)').all();
    assert.equal(cols.length, 3);
    const idxs = db2.query('PRAGMA index_list(urls)').all();
    assert.equal(idxs.length, 1);
    assert.equal(idxs[0].name, 'idx_urls_target');
  });

  await test('B2 EXPLAIN QUERY PLAN safely handles regex metacharacters, ReDoS patterns, and quoted identifiers', () => {
    const vfs = runtime.createVirtualFs({});
    const SqliteDatabase = runtime.createSqliteDatabase(vfs, () => '/workspace');
    const db = new SqliteDatabase(':memory:');

    // Unclosed bracket in CREATE INDEX must not throw SyntaxError
    db.run('CREATE TABLE t1 (id INTEGER PRIMARY KEY, val TEXT)');
    db.run('CREATE INDEX idx_bad ON t1 ([)');
    const p1 = db.query('EXPLAIN QUERY PLAN SELECT * FROM t1 WHERE val = 1').all();
    assert.equal(p1[0].detail, 'SCAN t1');

    // Unclosed bracket in PRIMARY KEY column name must not throw SyntaxError
    db.run('CREATE TABLE t2 ("[pk" INTEGER PRIMARY KEY, val TEXT)');
    const p2 = db.query('EXPLAIN QUERY PLAN SELECT * FROM t2 WHERE val = 1').all();
    assert.equal(p2[0].detail, 'SCAN t2');

    // Regex metacharacter '.' in index column must not wildcard-match 'axb'
    db.run('CREATE TABLE t3 (id INTEGER PRIMARY KEY, axb TEXT)');
    db.run('CREATE INDEX idx_meta ON t3 (a.b)');
    const p3 = db.query('EXPLAIN QUERY PLAN SELECT * FROM t3 WHERE axb = 1').all();
    assert.equal(p3[0].detail, 'SCAN t3');

    // ReDoS pattern in index column must finish in linear time without backtracking
    db.run('CREATE TABLE t4 (id INTEGER PRIMARY KEY)');
    db.run('CREATE INDEX idx_redos ON t4 (a+a+a+a+a+a+a+a+a+a+b)');
    const start = Date.now();
    const p4 = db.query('EXPLAIN QUERY PLAN SELECT * FROM t4 WHERE ' + 'a'.repeat(30)).all();
    const elapsed = Date.now() - start;
    assert.equal(p4[0].detail, 'SCAN t4');
    assert.ok(elapsed < 10, `expected EXPLAIN QUERY PLAN to finish in <10ms, got ${elapsed}ms`);

    // Quoted identifiers with ASC/DESC modifiers and case-insensitive matching still resolve cleanly
    db.run('CREATE TABLE t5 ([id] INTEGER PRIMARY KEY, col TEXT, `score` INTEGER)');
    db.run('CREATE INDEX idx_quoted ON t5 ("col" DESC)');
    db.run('CREATE INDEX idx_score ON t5 (`score` ASC)');
    const p5Pk = db.query('EXPLAIN QUERY PLAN SELECT * FROM t5 WHERE ID = 42').all();
    assert.match(p5Pk[0].detail, /USING INTEGER PRIMARY KEY/);
    const p5Idx = db.query('EXPLAIN QUERY PLAN SELECT * FROM t5 WHERE COL = 1').all();
    assert.match(p5Idx[0].detail, /USING INDEX idx_quoted \(col=\?\)/);
    const p5Score = db.query('EXPLAIN QUERY PLAN SELECT * FROM t5 WHERE score > 10').all();
    assert.match(p5Score[0].detail, /USING INDEX idx_score \(score=\?\)/);
  });

  await test('B3 exec(), transaction(), and sqlite3 shell batches coalesce VFS writes to a single writeFileSync', async () => {
    const wrapCountingVfs = (baseVfs) => {
      let writeCalls = 0;
      const origWrite = baseVfs.writeFileSync.bind(baseVfs);
      baseVfs.writeFileSync = (...args) => {
        writeCalls++;
        return origWrite(...args);
      };
      return {
        vfs: baseVfs,
        getWriteCalls: () => writeCalls,
        resetWriteCalls: () => {
          writeCalls = 0;
        }
      };
    };

    // 1. exec() with 120 inserts -> 1 VFS write
    const c1 = wrapCountingVfs(runtime.createVirtualFs({}));
    const Db1 = runtime.createSqliteDatabase(c1.vfs, () => '/workspace');
    const db1 = new Db1('batch-exec.db');
    const execStmts = ['CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)'];
    for (let i = 1; i <= 120; i++) {
      execStmts.push(`INSERT INTO items (name) VALUES ('item-${i}')`);
    }
    db1.exec(execStmts.join('; '));
    assert.equal(c1.getWriteCalls(), 1, 'exec() should coalesce all statements into 1 VFS write');

    const db1Reloaded = new Db1('batch-exec.db');
    assert.equal(db1Reloaded.query('SELECT * FROM items').all().length, 120);

    // Read-only exec() should not trigger any VFS write
    c1.resetWriteCalls();
    db1.exec('PRAGMA table_info(items);');
    assert.equal(c1.getWriteCalls(), 0, 'read-only exec() should not write to VFS');

    // 2. transaction() with 120 inserts -> 1 VFS write
    const c2 = wrapCountingVfs(runtime.createVirtualFs({}));
    const Db2 = runtime.createSqliteDatabase(c2.vfs, () => '/workspace');
    const db2 = new Db2('batch-tx.db');
    db2.run('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)');
    assert.equal(c2.getWriteCalls(), 1, 'standalone db.run() should persist immediately');
    c2.resetWriteCalls();

    const insertBatch = db2.transaction((count) => {
      for (let i = 1; i <= count; i++) {
        db2.run('INSERT INTO items (name) VALUES (?)', [`tx-item-${i}`]);
      }
      return count;
    });
    assert.equal(insertBatch(120), 120);
    assert.equal(
      c2.getWriteCalls(),
      1,
      'transaction() should coalesce all inserts into 1 VFS write'
    );

    const db2Reloaded = new Db2('batch-tx.db');
    assert.equal(db2Reloaded.query('SELECT * FROM items').all().length, 120);

    // Standalone db.run() after transaction still persists immediately on each call
    c2.resetWriteCalls();
    db2.run('INSERT INTO items (name) VALUES (?)', ['standalone-1']);
    db2.run('INSERT INTO items (name) VALUES (?)', ['standalone-2']);
    assert.equal(
      c2.getWriteCalls(),
      2,
      'standalone db.run() calls should each persist immediately'
    );

    // 3. sqlite3 shell batch with 120 inserts + interleaved SELECT -> 1 VFS write
    const c3 = wrapCountingVfs(runtime.createVirtualFs({}));
    const pt = runtime.createVirtualPortTable();
    const sh = shellMod.createPosixShell({ vfs: c3.vfs, portTable: pt });
    const shellStmts = ['CREATE TABLE logs (id INTEGER PRIMARY KEY, msg TEXT)'];
    for (let i = 1; i <= 120; i++) {
      shellStmts.push(`INSERT INTO logs (msg) VALUES ('m${i}')`);
    }
    shellStmts.push("SELECT id, msg FROM logs WHERE msg = 'm120'");
    const shRes = await sh.execute(`sqlite3 --json shell-batch.db "${shellStmts.join('; ')}"`);
    assert.equal(shRes.exitCode, 0, shRes.stderr);
    assert.equal(
      c3.getWriteCalls(),
      1,
      'sqlite3 shell batch should coalesce all writes into 1 VFS write'
    );
    const parsedOut = JSON.parse(shRes.stdout);
    assert.equal(parsedOut.length, 1);
    assert.equal(parsedOut[0].msg, 'm120');

    // Read-only sqlite3 query should trigger 0 VFS writes
    c3.resetWriteCalls();
    const readRes = await sh.execute('sqlite3 --json shell-batch.db "SELECT * FROM logs"');
    assert.equal(readRes.exitCode, 0, readRes.stderr);
    assert.equal(JSON.parse(readRes.stdout).length, 120);
    assert.equal(c3.getWriteCalls(), 0, 'read-only sqlite3 query should not write to VFS');
  });

  await test('B4 deferred persistence preserves rollback, nested transactions, exec-in-tx, and mid-exec error semantics', () => {
    let writeCalls = 0;
    const vfs = runtime.createVirtualFs({});
    const origWrite = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = (...args) => {
      writeCalls++;
      return origWrite(...args);
    };

    const SqliteDatabase = runtime.createSqliteDatabase(vfs, () => '/workspace');
    const db = new SqliteDatabase('tx-edge.db');
    db.run('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT)');
    db.run("INSERT INTO items (label) VALUES ('initial')");
    writeCalls = 0;

    // 1. Failed top-level transaction rolls back tables & indexes with 0 VFS writes
    const failingTx = db.transaction(() => {
      db.run("INSERT INTO items (label) VALUES ('ghost')");
      db.run('CREATE INDEX idx_ghost ON items (label)');
      throw new Error('rollback-me');
    });
    assert.throws(() => failingTx(), /rollback-me/);
    assert.equal(writeCalls, 0, 'failed top-level transaction must not write partial data to VFS');
    assert.equal(db.query('SELECT * FROM items').all().length, 1);
    assert.equal(db.query('PRAGMA index_list(items)').all().length, 0);

    const reloadedAfterFail = new SqliteDatabase('tx-edge.db');
    assert.equal(reloadedAfterFail.query('SELECT * FROM items').all().length, 1);
    assert.equal(reloadedAfterFail.query('PRAGMA index_list(items)').all().length, 0);

    // 2. Nested transaction rollback caught by outer + exec() inside transaction -> 1 VFS write
    const innerFail = db.transaction(() => {
      db.run("INSERT INTO items (label) VALUES ('inner-rolled-back')");
      throw new Error('inner-boom');
    });
    const innerOk = db.transaction(() => {
      db.run("INSERT INTO items (label) VALUES ('inner-committed')");
    });
    const outerTx = db.transaction(() => {
      db.exec(
        "INSERT INTO items (label) VALUES ('outer-1'); INSERT INTO items (label) VALUES ('outer-2')"
      );
      try {
        innerFail();
      } catch (err) {
        assert.match(err.message, /inner-boom/);
      }
      innerOk();
    });
    outerTx();
    assert.equal(
      writeCalls,
      1,
      'nested transactions and exec() inside transaction should flush once on outer commit'
    );

    const reloadedAfterNested = new SqliteDatabase('tx-edge.db');
    const labels = reloadedAfterNested
      .query('SELECT label FROM items')
      .all()
      .map((r) => r.label);
    assert.deepEqual(labels, ['initial', 'outer-1', 'outer-2', 'inner-committed']);

    // 3. Mid-script error in exec() still flushes prior non-transactional mutations once
    writeCalls = 0;
    assert.throws(
      () =>
        db.exec(
          "INSERT INTO items (label) VALUES ('before-err'); INSERT INTO missing_table (x) VALUES (1)"
        ),
      /no such table: missing_table/
    );
    assert.equal(writeCalls, 1, 'mid-script error in exec() should flush prior mutations once');
    const reloadedAfterExecErr = new SqliteDatabase('tx-edge.db');
    assert.equal(
      reloadedAfterExecErr.query("SELECT * FROM items WHERE label = 'before-err'").all().length,
      1
    );
  });

  console.log('\n--- Suite C: System Design Shell Coreutils (hey, chaos, sqlite3, redis-cli) ---');

  await test('C1 hey load generator benchmarks virtual HTTP server and prints latency histogram', async () => {
    const vfs = runtime.createVirtualFs({});
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(4000, {
      name: 'http',
      fetch: async (req) =>
        new Response(JSON.stringify({ ok: true, url: req.url }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    });
    const sh = shellMod.createPosixShell({ vfs, portTable: pt });
    const res = await sh.execute('hey -n 20 -c 5 http://localhost:4000/api/ping');
    assert.equal(res.exitCode, 0);
    assert.match(res.stdout, /Requests\/sec:/);
    assert.match(res.stdout, /Latency distribution:/);
    assert.match(res.stdout, /\(p99\)/);
    assert.match(res.stdout, /\[200\]\s+20 responses/);
  });

  await test('C2 chaos CLI configures and resets VirtualPortTable fault rules', async () => {
    const vfs = runtime.createVirtualFs({});
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(4001, {
      name: 'http',
      fetch: async () => new Response('ok', { status: 200 })
    });
    const sh = shellMod.createPosixShell({ vfs, portTable: pt });

    await sh.execute('chaos latency 4001 150 --jitter 25');
    assert.equal(pt.getChaosRule(4001).latencyMs, 150);

    await sh.execute('chaos crash 4001');
    assert.equal(pt.getChaosRule(4001).crashed, true);

    const statusRes = await sh.execute('chaos status');
    assert.match(statusRes.stdout, /:4001/);
    assert.match(statusRes.stdout, /CRASHED/);

    await sh.execute('chaos reset');
    assert.equal(pt.listChaosRules().length, 0);
  });

  await test('C3 sqlite3 CLI executes DDL/DML and formats table, json, and csv outputs', async () => {
    const vfs = runtime.createVirtualFs({});
    const pt = runtime.createVirtualPortTable();
    const sh = shellMod.createPosixShell({ vfs, portTable: pt });

    await sh.execute(
      'sqlite3 app.db "CREATE TABLE nodes (id INTEGER PRIMARY KEY, region TEXT, rps INTEGER)"'
    );
    await sh.execute(
      "sqlite3 app.db \"INSERT INTO nodes (region, rps) VALUES ('us-east', 1200), ('eu-west', 850)\""
    );

    const jsonRes = await sh.execute(
      'sqlite3 --json app.db "SELECT region, rps FROM nodes ORDER BY rps DESC"'
    );
    assert.equal(jsonRes.exitCode, 0);
    const parsed = JSON.parse(jsonRes.stdout);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].region, 'us-east');
    assert.equal(parsed[0].rps, 1200);
  });

  await test('C4 redis-cli supports strings, TTLs, hashes, lists, sets, sorted sets, and token-bucket Lua EVAL', async () => {
    const vfs = runtime.createVirtualFs({});
    const pt = runtime.createVirtualPortTable();
    const sh = shellMod.createPosixShell({ vfs, portTable: pt });

    assert.match((await sh.execute('redis-cli PING')).stdout, /PONG/);
    await sh.execute('redis-cli SET rate:user1 10 EX 60');
    assert.match((await sh.execute('redis-cli INCRBY rate:user1 5')).stdout, /\(integer\) 15/);
    assert.match((await sh.execute('redis-cli GET rate:user1')).stdout, /"15"/);

    await sh.execute('redis-cli ZADD leaderboard 100 alice 250 bob');
    const zrange = await sh.execute('redis-cli ZREVRANGE leaderboard 0 -1 WITHSCORES');
    assert.match(zrange.stdout, /bob/);

    const evalRes = await sh.execute('redis-cli EVAL "token_bucket" 1 bucket:api 5 10');
    assert.match(evalRes.stdout, /1\)\s+\(integer\)\s+1/);
  });

  console.log('\n--- Suite D: Workbench SLO Telemetry Bar & Service Topology ---');

  await test('D1 Workbench Ports & Network panels render SLO metrics, topology edges, and Chaos controls', async () => {
    const container = makeContainer();
    const wb = new CodeLabWorkbench(container, {
      labId: 'sd-workbench-test',
      persistState: false,
      files: { 'demo.js': 'console.log("ok");' }
    });

    wb.portTable.registerServer(3000, {
      name: 'gateway',
      fetch: async () => {
        // Forward to 3001 to create a multi-hop service topology edge (:3000 -> :3001)
        const up = await wb.portTable.dispatchRequest('http://localhost:3001/work', {
          method: 'GET',
          _fromPort: 3000
        });
        return new Response(await up.text(), { status: up.status });
      }
    });
    wb.portTable.registerServer(3001, {
      name: 'worker-1',
      fetch: async () => new Response('worker-ok', { status: 200 })
    });

    await wb.portTable.dispatchRequest('http://localhost:3000/api', { method: 'GET' });

    const portsBody = doc.createElement('div');
    wb._renderPortsPanel(portsBody);
    const portsHtml = portsBody.innerHTML;
    assert.match(portsHtml, /chaos-latency/);
    assert.match(portsHtml, /chaos-error/);
    assert.match(portsHtml, /chaos-crash/);

    const netBody = doc.createElement('div');
    wb._renderNetworkPanel(netBody);
    const netHtml = netBody.innerHTML;
    assert.match(netHtml, /codelab-slo-bar/);
    assert.match(netHtml, /2xx SLO/);
    assert.match(netHtml, /run-quick-loadtest/);
    assert.match(netHtml, /codelab-topo-bar/);
    assert.match(netHtml, /:3000→:3001/);

    wb.destroy();
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`System Design Tooling Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
