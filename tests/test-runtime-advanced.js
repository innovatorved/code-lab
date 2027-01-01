'use strict';

const assert = require('node:assert/strict');
const runtime = require('./helpers/load').runtime;

async function runTests() {
  let passed = 0;
  let failed = 0;

  async function check(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log('=== CodeLab Advanced Runtime Verification Suite ===\n');

  // 1. TypeScript Transpiler: Regex literal masking, comments in enums, satisfies, as { ... }, derived constructor parameter properties, export *
  await check('TS: Regex literals with //, !, and : are preserved intact', async () => {
    const res = await runtime.executeInVirtualRuntime({
      entry: 'index.ts',
      files: {
        'index.ts': `
          const urlRegex: RegExp = /^https?:\\/\\/[a-z0-9.-]+(:\\d+)?\\/path!$/i;
          const bangRegex = /hello!world/g;
          console.log(urlRegex.test('https://example.com:8080/path!'));
          console.log(bangRegex.test('hello!world'));
        `
      }
    });
    assert.equal(res.ok, true, res.stderr);
    assert.equal(res.stdout.trim(), 'true\ntrue');
  });

  await check('TS: Enum with single-line and multi-line comments inside body', async () => {
    const res = await runtime.executeInVirtualRuntime({
      entry: 'index.ts',
      files: {
        'index.ts': `
          export enum HttpStatus {
            // Informational
            Continue = 100,
            /* Success
               codes */
            OK = 200,
            Created, // 201
            BadRequest = 'BAD_REQ' // string enum member
          }
          console.log(HttpStatus.Continue, HttpStatus.OK, HttpStatus.Created, HttpStatus.BadRequest, HttpStatus[200]);
        `
      }
    });
    assert.equal(res.ok, true, res.stderr);
    assert.equal(res.stdout.trim(), '100 200 201 BAD_REQ OK');
  });

  await check(
    'TS: Multi-line import type / export type, satisfies, and complex as { ... } casts',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'index.ts',
        files: {
          'types.ts': `
          export interface Config {
            host: string;
            port: number;
          }
        `,
          'index.ts': `
          import type {
            Config
          } from './types';
          export type {
            Config
          };

          const raw: unknown = { host: 'localhost', port: 3000 };
          const cfg = (raw as { host: string; port: number }) satisfies Config;
          const list = [1, 2, 3] as Array<{ id: number } | number>;
          console.log(cfg.host + ':' + cfg.port + ':' + list.length);
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(res.stdout.trim(), 'localhost:3000:3');
    }
  );

  await check('TS: Derived class constructor parameter properties after super(...)', async () => {
    const res = await runtime.executeInVirtualRuntime({
      entry: 'index.ts',
      files: {
        'index.ts': `
          class Base {
            constructor(public readonly id: string) {}
          }
          class Derived extends Base {
            constructor(
              id: string,
              private count: number = 5,
              protected label: string = 'item'
            ) {
              super(id);
            }
            summary(): string {
              return \`\${this.id}:\${this.label}:\${this.count}\`;
            }
          }
          const d = new Derived('abc', 42, 'widget');
          console.log(d.summary());
        `
      }
    });
    assert.equal(res.ok, true, res.stderr);
    assert.equal(res.stdout.trim(), 'abc:widget:42');
  });

  await check('TS: Non-null assertions with generic calls fn!<T>() and fn<T>()!', async () => {
    const res = await runtime.executeInVirtualRuntime({
      entry: 'index.ts',
      files: {
        'index.ts': `
          function identity<T>(val: T): T { return val; }
          const fn: typeof identity | null = identity;
          const a = fn!<string>('alpha');
          const b = identity<string>('beta')!;
          console.log(a, b);
        `
      }
    });
    assert.equal(res.ok, true, res.stderr);
    assert.equal(res.stdout.trim(), 'alpha beta');
  });

  await check(
    'TS: ESM export *, export * as ns, and export default class + named export interop',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'main.ts',
        files: {
          'math.ts': `
          export const PI = 3.14;
          export function double(x: number): number { return x * 2; }
        `,
          'logger.ts': `
          export default class Logger {
            constructor(public prefix: string) {}
            format(msg: string) { return \`[\${this.prefix}] \${msg}\`; }
          }
          export const DEFAULT_PREFIX = 'APP';
          export function makeDefaultLogger() {
            return new Logger(DEFAULT_PREFIX);
          }
        `,
          'barrel.ts': `
          export * from './math';
          export * as mathNs from './math';
        `,
          'main.ts': `
          import Logger, { DEFAULT_PREFIX, makeDefaultLogger } from './logger';
          import { PI, double, mathNs } from './barrel';
          const l1 = new Logger(DEFAULT_PREFIX);
          const l2 = makeDefaultLogger();
          console.log(l1.format('hi'), l2.format('ok'), PI, double(7), mathNs.double(3));
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(res.stdout.trim(), '[APP] hi [APP] ok 3.14 14 6');
    }
  );

  // 2. Virtual FS: fs/promises, async callback methods, streams, FileHandle
  await check(
    'VFS: fs/promises (writeFile, readFile, mkdir, readdir, stat, copyFile, open FileHandle)',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        files: {
          'index.js': `
          const fsp = require('node:fs/promises');
          const fs = require('node:fs');

          async function main() {
            await fsp.mkdir('/workspace/data/nested', { recursive: true });
            await fsp.writeFile('/workspace/data/nested/hello.txt', 'Hello Async FS!');
            await fsp.copyFile('/workspace/data/nested/hello.txt', '/workspace/data/nested/copy.txt');
            const text = await fsp.readFile('/workspace/data/nested/copy.txt', 'utf8');

            const fh = await fsp.open('/workspace/data/nested/handle.txt', 'w+');
            await fh.writeFile('HandleContent');
            const hText = await fh.readFile('utf8');
            await fh.close();

            // Stream test
            const chunks = [];
            await new Promise((resolve, reject) => {
              const rs = fs.createReadStream('/workspace/data/nested/hello.txt', { encoding: 'utf8', highWaterMark: 5 });
              rs.on('data', (c) => chunks.push(c));
              rs.on('end', resolve);
              rs.on('error', reject);
            });

            console.log(text, '|', hText, '|', chunks.join(''));
          }
          main();
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(res.stdout.trim(), 'Hello Async FS! | HandleContent | Hello Async FS!');
    }
  );

  // 3. Virtual Net: In-memory TCP loopback server & client
  await check('Net: In-memory loopback TCP Server and Socket bidirectional streaming', async () => {
    const res = await runtime.executeInVirtualRuntime({
      entry: 'index.js',
      files: {
        'index.js': `
          const net = require('node:net');
          assertIP();
          function assertIP() {
            if (net.isIP('127.0.0.1') !== 4 || net.isIP('::1') !== 6 || net.isIP('bad') !== 0) {
              throw new Error('net.isIP failed');
            }
          }

          const server = net.createServer((socket) => {
            socket.on('data', (data) => {
              socket.write('ECHO:' + data.toString().toUpperCase());
              socket.end();
            });
          });

          server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            const client = net.createConnection({ port, host: '127.0.0.1' }, () => {
              client.write('ping-tcp');
            });
            let received = '';
            client.on('data', (chunk) => {
              received += chunk.toString();
            });
            client.on('end', () => {
              console.log('TCP_RESULT=' + received);
              server.close();
            });
          });
        `
      }
    });
    assert.equal(res.ok, true, res.stderr);
    assert.equal(res.stdout.trim(), 'TCP_RESULT=ECHO:PING-TCP');
    assert.equal(
      res.httpTrace.some((t) => t.protocol === 'TCP'),
      true
    );
  });

  // 4. StringDecoder, DNS, URL.resolve, Util.isDeepStrictEqual, PerfHooks
  await check(
    'Built-ins: string_decoder, dns/promises, url.resolve, util.isDeepStrictEqual, perf_hooks',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        files: {
          'index.js': `
          const { StringDecoder } = require('node:string_decoder');
          const dns = require('node:dns');
          const dnsPromises = require('node:dns/promises');
          const url = require('node:url');
          const util = require('node:util');
          const { performance, PerformanceObserver } = require('node:perf_hooks');

          async function main() {
            // Multi-byte euro sign € (0xE2 0x82 0xAC) split across chunks
            const decoder = new StringDecoder('utf8');
            const part1 = decoder.write(Buffer.from([0xE2, 0x82]));
            const part2 = decoder.write(Buffer.from([0xAC]));
            const euro = part1 + part2 + decoder.end();

            // DNS
            const lookupRes = await dnsPromises.lookup('localhost');
            const v4 = await dnsPromises.resolve4('example.com');

            // URL.resolve
            const resolvedUrl = url.resolve('https://example.com/dir/page.html', '../other/file.js');

            // util.isDeepStrictEqual
            const eq1 = util.isDeepStrictEqual({ a: 1, b: [2, 3] }, { a: 1, b: [2, 3] });
            const eq2 = util.isDeepStrictEqual({ a: 1 }, { a: '1' });

            // perf_hooks
            const observed = [];
            const obs = new PerformanceObserver((list) => {
              observed.push(...list.getEntries().map((e) => e.name));
            });
            obs.observe({ entryTypes: ['mark', 'measure'] });
            performance.mark('start-work');
            performance.mark('end-work');
            performance.measure('work-duration', 'start-work', 'end-work');
            obs.disconnect();

            console.log(JSON.stringify({
              euro,
              ip: lookupRes.address,
              v4: v4[0],
              resolvedUrl,
              eq1,
              eq2,
              observed
            }));
          }
          main();
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      const data = JSON.parse(res.stdout.trim());
      assert.equal(data.euro, '€');
      assert.equal(data.ip, '127.0.0.1');
      assert.equal(data.v4, '93.184.216.34');
      assert.equal(data.resolvedUrl, 'https://example.com/other/file.js');
      assert.equal(data.eq1, true);
      assert.equal(data.eq2, false);
      assert.deepEqual(data.observed, ['start-work', 'end-work', 'work-duration']);
    }
  );

  // 5. Child Process & Process EventEmitter
  await check(
    'ChildProcess & Process: execSync / exec running node scripts in VFS + process EventEmitter',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        files: {
          'worker-script.ts': `
          const arg: string = process.argv[2] || 'default';
          console.log('WORKER_RAN:' + arg.toUpperCase());
        `,
          'index.js': `
          const cp = require('node:child_process');
          const util = require('node:util');
          const execAsync = util.promisify(cp.exec);

          process.on('warning', (w) => {
            console.log('GOT_WARN:' + w.message);
          });

          async function main() {
            process.emitWarning('custom-warning');
            const out1 = cp.execSync('node worker-script.ts hello', { encoding: 'utf8' }).trim();
            const { stdout: out2 } = await execAsync('echo async-shell-ok');
            console.log(out1 + '|' + out2.trim() + '|pid=' + process.pid);
          }
          main();
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      const lines = res.stdout.trim().split('\n');
      assert.equal(lines[0], 'GOT_WARN:custom-warning');
      assert.equal(lines[1], 'WORKER_RAN:HELLO|async-shell-ok|pid=1000');
    }
  );

  // 6. NPM / node_modules & package.json exports resolution + options.packages injection
  await check(
    'Module Resolution: node_modules package.json exports/subpaths and options.packages injection',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'src/app.ts',
        packages: {
          'virtual-lodash': {
            chunk(arr, size) {
              const out = [];
              for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
              return out;
            }
          },
          'virtual-str-pkg': `module.exports = { greet: (n) => 'Hi ' + n };`
        },
        files: {
          'node_modules/@acme/toolkit/package.json': JSON.stringify({
            name: '@acme/toolkit',
            version: '1.0.0',
            exports: {
              '.': { require: './dist/index.js', default: './dist/index.js' },
              './math': './dist/math.ts'
            }
          }),
          'node_modules/@acme/toolkit/dist/index.js': `
          module.exports = { name: 'acme-toolkit' };
        `,
          'node_modules/@acme/toolkit/dist/math.ts': `
          export function cube(n: number): number { return n * n * n; }
        `,
          'src/app.ts': `
          import toolkit from '@acme/toolkit';
          import { cube } from '@acme/toolkit/math';
          const _ = require('virtual-lodash');
          const strPkg = require('virtual-str-pkg');

          console.log(toolkit.name, cube(3), JSON.stringify(_.chunk([1, 2, 3, 4], 2)), strPkg.greet('Coder'));
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(res.stdout.trim(), 'acme-toolkit 27 [[1,2],[3,4]] Hi Coder');
    }
  );

  // 7. Full Node.js console.* methods (table, dir, time/timeLog/timeEnd, count/countReset, assert, group/groupEnd, trace, printf specifiers)
  await check(
    'Console: table, dir, time/timeLog/timeEnd, count/countReset, assert, group/groupEnd, trace, printf %s/%d/%j',
    async () => {
      let cleared = false;
      const res = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        onConsoleClear: () => {
          cleared = true;
        },
        files: {
          'index.js': `
          console.log('printf: %s=%d %j %%', 'answer', 42, { ok: true });
          console.log('all-specs: %s %d %i %f %j %o %O %%', 'str', '42', '12.9px', '3.5rem', { k: 1 }, { a: 2 }, { b: 3 });
          const circular = { name: 'loop' };
          circular.self = circular;
          console.log('circ: %j', circular);
          console.log('trailing: %s', 'head', { extra: true }, new Error('tail-boom'));
          console.log('single-pct: 100%%');
          console.dir({ nested: { a: [1, 2] } }, { depth: 2 });
          console.table([
            { service: 'auth', rps: 1200 },
            { service: 'billing', rps: 450 }
          ], ['service', 'rps']);

          console.count('req');
          console.count('req');
          console.countReset('req');
          console.count('req');

          console.time('db-query');
          console.timeLog('db-query', 'step1');
          console.timeEnd('db-query');
          console.timeEnd('missing-label');

          console.group('OuterGroup');
          console.log('inside-outer');
          console.groupCollapsed('InnerGroup');
          console.log('inside-inner');
          console.groupEnd();
          console.groupEnd();

          console.assert(true, 'should not print');
          console.assert(false, 'expected %s to be %d', 'status', 200);
          console.trace('trace-marker');
          console.clear();
        `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(cleared, true);
      assert.match(res.stdout, /printf: answer=42 \{"ok":true\} %/);
      assert.match(res.stdout, /all-specs: str 42 12 3\.5 \{"k":1\} \{ a: 2 \} \{ b: 3 \} %/);
      assert.match(res.stdout, /circ: \[Circular\]/);
      assert.match(res.stdout, /trailing: head \{"extra":true\} Error: tail-boom/);
      assert.match(res.stdout, /single-pct: 100%%/);
      assert.match(res.stdout, /nested: \{ a: \[ 1, 2 \] \}/);
      assert.match(res.stdout, /\(index\)/);
      assert.match(res.stdout, /'auth'/);
      assert.match(res.stdout, /1200/);
      assert.match(res.stdout, /req: 1\nreq: 2\nreq: 1/);
      assert.match(res.stdout, /db-query: \d+\.\d+ms step1/);
      assert.match(res.stdout, /db-query: \d+\.\d+ms/);
      assert.match(res.stdout, /OuterGroup\n  inside-outer\n  InnerGroup\n    inside-inner/);
      assert.match(res.stderr, /Warning: No such label 'missing-label' for console\.timeEnd\(\)/);
      assert.match(res.stderr, /Assertion failed: expected status to be 200/);
      assert.match(res.stderr, /Trace: trace-marker/);
      assert.equal(res.stderr.includes('should not print'), false);
    }
  );

  // 8. Output Flood Circuit Breaker (maxOutputBytes and maxConsoleCalls + child_process protection)
  await check(
    'Flood Protection: maxOutputBytes and maxConsoleCalls truncate runaway stdout/stderr and subcommands safely',
    async () => {
      const byteCapRes = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        maxOutputBytes: 512,
        files: {
          'index.js': `
          for (let i = 0; i < 200; i++) {
            console.log('LINE_' + i + '_' + 'X'.repeat(40));
          }
        `
        }
      });
      assert.equal(byteCapRes.ok, true);
      assert.match(byteCapRes.stdout, /\[Output truncated: exceeded 256 KB limit\]/);
      assert.equal(byteCapRes.stdout.length <= 600, true);

      const callCapRes = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        maxConsoleCalls: 25,
        files: {
          'index.js': `
          for (let i = 0; i < 500; i++) {
            console.log('msg', i);
          }
        `
        }
      });
      assert.equal(callCapRes.ok, true);
      assert.match(callCapRes.stdout, /\[Output truncated: exceeded 256 KB limit\]/);
      const lineCount = callCapRes.stdout.trim().split('\n').length;
      assert.equal(lineCount <= 27, true);

      const subCmdFloodRes = await runtime.executeInVirtualRuntime({
        entry: 'index.js',
        maxOutputBytes: 512,
        files: {
          'child.js': `
          for (let i = 0; i < 200; i++) {
            process.stdout.write('CHILD_FLOOD_' + 'Y'.repeat(50) + '\\n');
          }
        `,
          'index.js': `
          const cp = require('node:child_process');
          const out = cp.execSync('node child.js', { encoding: 'utf8' });
          console.log('LEN=' + out.length);
        `
        }
      });
      assert.equal(subCmdFloodRes.ok, true);
      assert.match(subCmdFloodRes.stdout, /\[Output truncated: exceeded 256 KB limit\]/);
    }
  );

  // 9. Multi-Instance Worker Concurrency & Per-Instance Cancellation
  await check(
    'Worker Concurrency: Multiple concurrent executeInWorker calls run in parallel without canceling other instances',
    async () => {
      const prevWorker = globalThis.Worker;
      const prevCreateObjURL = URL.createObjectURL;
      let createdWorkers = 0;
      let terminatedWorkers = 0;

      class MockWorker {
        constructor() {
          createdWorkers++;
          this.onmessage = null;
          this.onerror = null;
        }
        postMessage(msg) {
          const { requestId, payload } = msg;
          setTimeout(async () => {
            const result = await runtime.executeInVirtualRuntime(payload);
            if (this.onmessage) {
              this.onmessage({ data: { requestId, type: 'complete', result } });
            }
          }, 25);
        }
        terminate() {
          terminatedWorkers++;
        }
      }

      globalThis.Worker = MockWorker;
      URL.createObjectURL = () => 'blob:mock-worker-url';

      try {
        // Launch two concurrent executions from two separate <code-lab> instances (instance-A and instance-B)
        const [resA, resB] = await Promise.all([
          runtime.executeInWorker({
            instanceId: 'instance-A',
            entry: 'index.js',
            files: { 'index.js': `console.log('FROM_A');` }
          }),
          runtime.executeInWorker({
            instanceId: 'instance-B',
            entry: 'index.js',
            files: { 'index.js': `console.log('FROM_B');` }
          })
        ]);

        assert.equal(resA.ok, true);
        assert.equal(resA.stdout.trim(), 'FROM_A');
        assert.equal(resB.ok, true);
        assert.equal(resB.stdout.trim(), 'FROM_B');
        // Warm worker + 1 ephemeral worker for the concurrent second job
        assert.equal(createdWorkers, 2);
        assert.equal(terminatedWorkers, 1);

        // Re-triggering instance-A while in-flight cancels only instance-A's first run, leaving instance-B intact
        const pA1 = runtime.executeInWorker({
          instanceId: 'instance-A',
          entry: 'index.js',
          files: { 'index.js': `console.log('A1');` }
        });
        const pB1 = runtime.executeInWorker({
          instanceId: 'instance-B',
          entry: 'index.js',
          files: { 'index.js': `console.log('B1');` }
        });
        const pA2 = runtime.executeInWorker({
          instanceId: 'instance-A',
          entry: 'index.js',
          files: { 'index.js': `console.log('A2');` }
        });

        const [rA1, rB1, rA2] = await Promise.all([pA1, pB1, pA2]);
        assert.equal(rA1.cancelled, true);
        assert.equal(rB1.ok, true);
        assert.equal(rB1.stdout.trim(), 'B1');
        assert.equal(rA2.ok, true);
        assert.equal(rA2.stdout.trim(), 'A2');
      } finally {
        globalThis.Worker = prevWorker;
        URL.createObjectURL = prevCreateObjURL;
      }
    }
  );

  await check(
    'preloadNpmPackages: onProgress callback overload + Map cache overload (regression: existingCache.has)',
    async () => {
      const prevFetch = globalThis.fetch;
      try {
        // 1) Workbench contract: pass a progress callback as the 2nd argument.
        //    Before the fix this threw "existingCache.has is not a function".
        const requested = [];
        globalThis.fetch = async (url) => {
          requested.push(String(url));
          return { ok: true, text: async () => `/* stub ${url} */`, json: async () => ({}) };
        };
        const seen = [];
        const loaded = await runtime.preloadNpmPackages(
          {
            'package.json': JSON.stringify({
              dependencies: { 'cl-alpha-pkg': '^1.0.0', 'cl-beta-pkg': '^1.0.0' }
            }),
            'index.js': "const a = require('cl-alpha-pkg');\n"
          },
          (name) => {
            seen.push(name);
          }
        );
        assert.deepEqual(seen.slice().sort(), ['cl-alpha-pkg', 'cl-beta-pkg']);
        const moduleUrls = requested.filter((u) => !u.endsWith('/package.json'));
        assert.equal(moduleUrls.length, 2, 'one module fetch per package');
        assert.ok(loaded['cl-alpha-pkg'] && loaded['cl-beta-pkg']);

        // 2) Back-compat: passing a Map as the 2nd argument reuses cached text and skips fetching.
        globalThis.fetch = async () => {
          throw new Error('fetch must not run for a cached package');
        };
        const cache = new Map([['cl-gamma-pkg', 'module.exports = 42;']]);
        const loaded2 = await runtime.preloadNpmPackages(
          { 'entry.js': "require('cl-gamma-pkg')" },
          cache
        );
        assert.equal(loaded2['cl-gamma-pkg'], 'module.exports = 42;');

        // 3) Both: Map cache in 2nd position, callback in 3rd.
        const seen3 = [];
        globalThis.fetch = async (url) => ({
          ok: true,
          text: async () => `/* c */`,
          json: async () => ({})
        });
        await runtime.preloadNpmPackages(
          { 'entry.js': "require('cl-delta-pkg')" },
          new Map(),
          (name) => {
            seen3.push(name);
          }
        );
        assert.deepEqual(seen3, ['cl-delta-pkg']);
      } finally {
        globalThis.fetch = prevFetch;
      }
    }
  );

  await check(
    'preloadNpmPackages: follows transitive dependencies declared in package.json',
    async () => {
      const prevFetch = globalThis.fetch;
      try {
        const canned = {
          'is-even-x/package.json': JSON.stringify({
            name: 'is-even-x',
            version: '1.0.0',
            dependencies: { 'is-odd-x': '^1' }
          }),
          'is-even-x': 'module.exports = 1;',
          'is-odd-x/package.json': JSON.stringify({
            name: 'is-odd-x',
            version: '1.0.0',
            dependencies: {}
          }),
          'is-odd-x': 'module.exports = 2;'
        };
        const called = [];
        globalThis.fetch = async (url) => {
          const key = String(url).replace('https://cdn.jsdelivr.net/npm/', '');
          called.push(key);
          const val = canned[key];
          return val !== undefined
            ? { ok: true, status: 200, text: async () => val, json: async () => JSON.parse(val) }
            : { ok: false, status: 404, text: async () => '', json: async () => ({}) };
        };
        const loaded = await runtime.preloadNpmPackages({
          'package.json': JSON.stringify({ dependencies: { 'is-even-x': '^1' } })
        });
        assert.ok(loaded['is-even-x'] !== undefined, 'direct package should be loaded');
        assert.ok(loaded['is-odd-x'] !== undefined, 'transitive dependency should be loaded');
        assert.ok(
          called.includes('is-odd-x/package.json'),
          'metadata for the transitive dep must be fetched'
        );
      } finally {
        globalThis.fetch = prevFetch;
      }
    }
  );

  await check(
    'preloadNpmPackages: honors pinned version ranges from package.json and surfaces fetch errors',
    async () => {
      const prevFetch = globalThis.fetch;
      try {
        const urls = [];
        globalThis.fetch = async (url) => {
          const u = String(url);
          urls.push(u);
          if (u === 'https://cdn.jsdelivr.net/npm/pinned-pkg@1.2.3/package.json') {
            return {
              ok: true,
              status: 200,
              json: async () => ({ name: 'pinned-pkg', version: '1.2.3', dependencies: {} }),
              text: async () => '{}'
            };
          }
          if (u === 'https://cdn.jsdelivr.net/npm/pinned-pkg@1.2.3') {
            return {
              ok: true,
              status: 200,
              text: async () => 'module.exports = "v1.2.3";',
              json: async () => ({})
            };
          }
          if (u === 'https://cdn.jsdelivr.net/npm/pinned-pkg@2.0.0/package.json') {
            return {
              ok: true,
              status: 200,
              json: async () => ({ name: 'pinned-pkg', version: '2.0.0', dependencies: {} }),
              text: async () => '{}'
            };
          }
          if (u === 'https://cdn.jsdelivr.net/npm/pinned-pkg@2.0.0') {
            return {
              ok: true,
              status: 200,
              text: async () => 'module.exports = "v2.0.0";',
              json: async () => ({})
            };
          }
          return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
        };

        const cache = new Map();
        const loadedV1 = await runtime.preloadNpmPackages(
          { 'package.json': JSON.stringify({ dependencies: { 'pinned-pkg': '1.2.3' } }) },
          cache
        );
        assert.equal(loadedV1['pinned-pkg'], 'module.exports = "v1.2.3";');
        assert.ok(
          urls.includes('https://cdn.jsdelivr.net/npm/pinned-pkg@1.2.3'),
          'must fetch pinned version URL from jsDelivr'
        );

        const loadedV2 = await runtime.preloadNpmPackages(
          { 'package.json': JSON.stringify({ dependencies: { 'pinned-pkg': '2.0.0' } }) },
          cache
        );
        assert.equal(loadedV2['pinned-pkg'], 'module.exports = "v2.0.0";');
        assert.ok(
          urls.includes('https://cdn.jsdelivr.net/npm/pinned-pkg@2.0.0'),
          'changing pinned version must fetch the new version rather than returning stale cache'
        );

        const errors = [];
        const loadedMissing = await runtime.preloadNpmPackages(
          {
            'package.json': JSON.stringify({ dependencies: { 'definitely-missing-pkg': '9.9.9' } })
          },
          {
            cache: new Map(),
            onError: (spec, msg) => errors.push({ spec, msg })
          }
        );
        assert.equal(loadedMissing['definitely-missing-pkg'], undefined);
        assert.equal(errors.length, 1, 'onError must be invoked when package fetch fails');
        assert.equal(errors[0].spec, 'definitely-missing-pkg@9.9.9');
        assert.match(errors[0].msg, /HTTP 404/);
      } finally {
        globalThis.fetch = prevFetch;
      }
    }
  );

  // 17. JSX / TSX transpilation (classic createElement runtime)
  await check(
    'JSX: TSX element is rewritten to React.createElement with an auto React binding',
    async () => {
      const out = runtime.transpileTS('const el = <div id="a">Hi</div>;', 'app.tsx');
      assert.ok(out.includes('React.createElement("div"'), out);
      assert.ok(out.includes('{ id: "a" }'), out);
      assert.ok(out.includes('"Hi"'), out);
      assert.ok(
        out.includes('const React = require("react")'),
        'classic runtime injects a React binding'
      );
    }
  );

  await check('JSX: text containing an apostrophe survives the literal-masking pass', async () => {
    const out = runtime.transpileTS("const el = <p>Don't panic</p>;", 'app.tsx');
    assert.ok(out.includes('"Don\'t panic"'), out);
  });

  await check(
    'JSX: fragments and nested elements transform to createElement/Fragment',
    async () => {
      const out = runtime.transpileTS('const el = <><span>a</span><b/></>;', 'app.jsx');
      assert.ok(out.includes('React.createElement(React.Fragment'), out);
      assert.ok(out.includes('React.createElement("span"'), out);
      assert.ok(out.includes('React.createElement("b", null)'), out);
    }
  );

  await check('JSX: custom pragma via @jsx comment is honoured (Preact h)', async () => {
    const out = runtime.transpileTS('/** @jsx h */\nconst el = <div>hi</div>;', 'app.jsx');
    assert.ok(out.includes('h("div"'), out);
    assert.ok(!out.includes('React.createElement'), 'custom pragma must not use React');
  });

  await check(
    'JSX: JS strings/templates that merely look like markup are left untouched',
    async () => {
      const src = 'const a = "<div>{x}</div>";\nconst b = `<div>${x}</div>`;\n';
      const out = runtime.transpileTS(src, 'plain.js');
      assert.equal(out, src, 'markup-only strings must not be transpiled');
    }
  );

  await check(
    'TS: prose in comments ("used as ES2015") no longer triggers the TS transpiler',
    async () => {
      const src =
        '/** Used as ES2015 template strings. */\nmodule.exports = function f(a) { return a; };\n';
      const out = runtime.transpileTS(src, 'lodash-like.js');
      assert.equal(out, src, 'plain JS with prose comments must be returned unchanged');
    }
  );

  // 18. Transpiler O(1) slash disambiguation & LRU cache isolation
  await check(
    'TS: O(1) slash disambiguation after operators, keywords, identifiers, Unicode whitespace, comments, and masked literals',
    async () => {
      const res = await runtime.executeInVirtualRuntime({
        entry: 'slash-cases.ts',
        files: {
          'slash-cases.ts': `
            // Operators before regex literals (containing TS-like ':' and '!' to verify masking)
            const rEq: RegExp = /a:b!c/i;
            const rParen = (/x:y!/g);
            const rArr = [/m:n!/, /p:q!/];
            const rTernary = true ? /yes:1!/ : /no:2!/;
            const rLogic = false || /or:3!/;
            const rNot = !/not:4!/.test('x');

            // Keywords before regex literals (including ASCII and Unicode whitespace)
            function retRegex(): RegExp { return /ret:1!/; }
            function retUnicodeWs(): RegExp { return\u00a0\u2003\u3000/uni:2!/; }
            function caseRegex(v: number): RegExp {
              switch (v) {
                case 1: return /case:3!/;
                default: return /def:4!/;
              }
            }
            const tOf: string = typeof /typ:5!/;
            const vOp: undefined = void /void:6!/;
            async function awaitRegex(): Promise<RegExp> {
              return await /await:7!/;
            }
            function* yieldRegex(): Generator<RegExp> {
              yield /yield:8!/;
            }
            const hasIn = 'a' in { a: 1 } && /in:9!/.test('in:9!');
            let ofHit = false;
            for (const x of [/of:10!/]) { ofHit = x.test('of:10!'); }

            // Identifiers ending in keywords must divide, NOT start a regex
            const myreturn: number = 100;
            const _in: number = 20;
            const typeof1: number = 30;
            const yield_: number = 40;
            const div1 = myreturn / 2 / 5;
            const div2 = _in / 2 + typeof1 / 3 + yield_ / 4;

            // Masked literals & comments followed by division
            const strDiv = (Number('24') / 3) + ('12'.length / 2);
            const tplDiv = (\`\${18}\`.length / 2);
            const commentDiv = (10 /* comment */ / 2);

            async function main() {
              const aw = await awaitRegex();
              const yv = yieldRegex().next().value;
              console.log([
                rEq.test('A:B!C'),
                rParen.test('x:y!'),
                rArr[0].test('m:n!'),
                rTernary.test('yes:1!'),
                rLogic.test('or:3!'),
                rNot,
                retRegex().test('ret:1!'),
                retUnicodeWs().test('uni:2!'),
                caseRegex(1).test('case:3!'),
                tOf,
                vOp === undefined,
                aw.test('await:7!'),
                yv.test('yield:8!'),
                hasIn,
                ofHit,
                div1,
                div2,
                strDiv,
                tplDiv,
                commentDiv
              ].join(','));
            }
            main();
          `
        }
      });
      assert.equal(res.ok, true, res.stderr);
      assert.equal(
        res.stdout.trim(),
        'true,true,true,true,true,true,true,true,true,object,true,true,true,true,true,10,30,9,1,5'
      );
    }
  );

  await check(
    'TS: transpileTS cache isolates outputs across .ts, .tsx, .js, keepEsm, and expressionOnly modes',
    async () => {
      // Same source with ESM export + TS annotation
      const esmTsSrc = 'export const answer: number = 42;\n';
      const cjsTs1 = runtime.transpileTS(esmTsSrc, 'mod.ts');
      const cjsTs2 = runtime.transpileTS(esmTsSrc, 'mod.ts');
      const esmKept = runtime.transpileTS(esmTsSrc, 'mod.ts', { keepEsm: true });
      assert.equal(cjsTs1, cjsTs2, 'repeated .ts CJS call must return identical cached output');
      assert.ok(cjsTs1.includes('exports.answer'), 'CJS mode must rewrite export');
      assert.ok(
        esmKept.includes('export const answer = 42'),
        'keepEsm mode must preserve ESM export'
      );
      assert.notEqual(cjsTs1, esmKept, 'keepEsm flag must isolate cache entries');

      // Same source with ambiguous generic/JSX syntax across .js vs .ts vs .tsx
      const jsxSrc = 'const view = <section>hello</section>;\n';
      const tsxOut = runtime.transpileTS(jsxSrc, 'view.tsx');
      const tsxEsmOut = runtime.transpileTS(jsxSrc, 'view.tsx', { keepEsm: true });
      assert.ok(tsxOut.includes('const React = require("react")'), tsxOut);
      assert.ok(tsxEsmOut.includes('import React from "react"'), tsxEsmOut);
      assert.notEqual(tsxOut, tsxEsmOut, '.tsx CJS and keepEsm outputs must not collide');

      // Plain JS vs TS extension with type-like code
      const plainSrc = 'const x = 1;\n';
      const plainJs = runtime.transpileTS(plainSrc, 'plain.js');
      const plainTs = runtime.transpileTS(plainSrc, 'plain.ts');
      assert.equal(plainJs, plainSrc);
      assert.equal(plainTs, plainSrc);

      // expressionOnly mode must not collide with full-file cache
      const exprSrc = 'export const val: number = 7;';
      const fullOut = runtime.transpileTS(exprSrc, 'expr.ts');
      const exprOut = runtime.transpileTS(exprSrc, 'expr.ts', { expressionOnly: true });
      assert.ok(fullOut.includes('exports.val'), fullOut);
      assert.ok(!exprOut.includes('exports.val'), exprOut);
    }
  );

  console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

runTests();
