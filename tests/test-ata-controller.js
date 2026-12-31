#!/usr/bin/env node
'use strict';

/**
 * Automatic Type Acquisition (ATA) Controller Regression Suite
 *
 * Verifies:
 * 1. extractBarePackageSpecifiers ignores invalid scopes (@/, @/components) and
 *    tsconfig.json / jsconfig.json compilerOptions.paths aliases while retaining
 *    valid scoped npm packages (@types/node, @tanstack/react-query).
 * 2. Shared lazy IndexedDB connection manager opens codelab_ata_cache_v1 once,
 *    handles onversionchange / onclose resets, and closes the connection when
 *    the last active WorkspaceAtaController disposes (0 leaked handles).
 * 3. Negative cache (in-memory + IndexedDB) with configurable TTL prevents
 *    redundant CDN requests across repeated edits, retries after TTL expiry,
 *    and is cleared by registerLocalPackageTypes.
 * 4. Existing plain-string .d.ts entries in codelab_ata_cache_v1 resolve as
 *    cache hits without CDN requests.
 * 5. Bounded concurrency queue + HTTP limiter keeps peak concurrent HTTP
 *    requests at or below the configured limit (default 4) during a 15-package burst.
 * 6. Parallel CDN probes launch esm.sh, jsDelivr direct, and jsDelivr @types/
 *    concurrently (2 round-trip cold-scan depth) and abort losing probes once
 *    a valid .d.ts payload resolves.
 * 7. dispose() aborts in-flight CDN requests, prevents late addExtraLib
 *    injection, and closes the shared IDB connection when no controllers remain.
 * 8. Graceful degradation when indexedDB or AbortController is unavailable.
 */

const assert = require('node:assert/strict');
const { loadCodeLab } = require('./helpers/load');

const CodeLab = loadCodeLab();
const { WorkspaceAtaController, extractBarePackageSpecifiers } = CodeLab.CodeLabWorkbenchComponents;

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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(5);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function createMockMonaco() {
  const tsLibs = [];
  const jsLibs = [];
  let disposedCount = 0;
  return {
    tsLibs,
    jsLibs,
    get disposedCount() {
      return disposedCount;
    },
    languages: {
      typescript: {
        typescriptDefaults: {
          addExtraLib(content, filePath) {
            tsLibs.push({ content, filePath });
            return {
              dispose() {
                disposedCount++;
              }
            };
          }
        },
        javascriptDefaults: {
          addExtraLib(content, filePath) {
            jsLibs.push({ content, filePath });
            return {
              dispose() {
                disposedCount++;
              }
            };
          }
        }
      }
    }
  };
}

function createMockIndexedDB(initialEntries = {}) {
  const storeData = new Map(Object.entries(initialEntries));
  let openCount = 0;
  let openConnections = 0;
  const liveHandles = [];

  const mockIdb = {
    open(name, version) {
      openCount++;
      const req = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null
      };
      queueMicrotask(() => {
        let closed = false;
        const db = {
          name,
          version,
          onversionchange: null,
          onclose: null,
          objectStoreNames: {
            contains(storeName) {
              return storeName === 'dts';
            }
          },
          createObjectStore() {
            return {};
          },
          transaction(_storeName, _mode) {
            if (closed) {
              throw new Error('InvalidStateError: database connection is closing');
            }
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get(key) {
                    const getReq = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      getReq.result = storeData.has(key) ? storeData.get(key) : undefined;
                      if (typeof getReq.onsuccess === 'function') getReq.onsuccess();
                      if (typeof tx.oncomplete === 'function') tx.oncomplete();
                    });
                    return getReq;
                  },
                  put(val, key) {
                    queueMicrotask(() => {
                      storeData.set(key, val);
                      if (typeof tx.oncomplete === 'function') tx.oncomplete();
                    });
                  },
                  delete(key) {
                    storeData.delete(key);
                  }
                };
              }
            };
            return tx;
          },
          close() {
            if (!closed) {
              closed = true;
              openConnections--;
              if (typeof db.onclose === 'function') db.onclose();
            }
          },
          triggerVersionChange() {
            if (typeof db.onversionchange === 'function') db.onversionchange();
          }
        };
        openConnections++;
        liveHandles.push(db);
        req.result = db;
        if (typeof req.onupgradeneeded === 'function') req.onupgradeneeded();
        if (typeof req.onsuccess === 'function') req.onsuccess();
      });
      return req;
    }
  };

  return {
    mockIdb,
    storeData,
    liveHandles,
    get openCount() {
      return openCount;
    },
    get openConnections() {
      return openConnections;
    }
  };
}

function makeResponse(ok, body, headersObj = {}) {
  const headersMap = new Map(
    Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    ok,
    status: ok ? 200 : 404,
    headers: {
      get(k) {
        return headersMap.get(String(k).toLowerCase()) ?? null;
      }
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : body;
    }
  };
}

function withGlobals(overrides, fn) {
  const saved = new Map();
  for (const key of Object.keys(overrides)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: overrides[key],
      configurable: true,
      writable: true
    });
  }
  const restore = () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete globalThis[key];
      }
    }
  };
  return Promise.resolve().then(fn).finally(restore);
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Automatic Type Acquisition (ATA) Controller Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('extractBarePackageSpecifiers excludes @/ invalid scopes and tsconfig/jsconfig paths aliases while keeping valid scoped packages', () => {
    const files = {
      'tsconfig.json': `{
        // JSONC comment should be stripped cleanly
        "compilerOptions": {
          "paths": {
            "@/*": ["./src/*"],
            "@app/*": ["src/app/*"],
            "@internal/config": ["src/config.ts"],
            "*": ["src/types/*"],
          }
        }
      }`,
      'jsconfig.json': `{
        "compilerOptions": {
          "paths": {
            "~/*": ["src/*"]
          }
        }
      }`,
      'src/index.ts': `
        import Button from '@/components/Button';
        import rootAlias from '@/';
        import appHelper from '@app/utils/date';
        import cfg from '@internal/config';
        import tildeUtil from '~/helpers/format';
        import type { Buffer } from '@types/node';
        import { useQuery } from '@tanstack/react-query';
        import { z } from 'zod/v4';
        import fs from 'node:fs';
        import path from 'path';
        import local from './local';
      `,
      'package.json': JSON.stringify({
        dependencies: {
          lodash: '^4.17.21',
          '@radix-ui/react-dialog': '^1.0.0'
        }
      })
    };

    const specs = extractBarePackageSpecifiers(files).sort();
    assert.deepEqual(specs, [
      '@radix-ui/react-dialog',
      '@tanstack/react-query',
      '@types/node',
      'lodash',
      'zod'
    ]);
  });

  await test('extractBarePackageSpecifiers excludes @/ even without tsconfig.json', () => {
    const specs = extractBarePackageSpecifiers({
      'src/main.tsx': `
        import Foo from '@/components/Foo';
        import Bad from '@/.';
        import Good from '@tanstack/react-query/devtools';
      `
    });
    assert.deepEqual(specs, ['@tanstack/react-query']);
  });

  await test('shared IDB connection opens once, handles onversionchange, and closes when last controller disposes', async () => {
    const idb = createMockIndexedDB({
      'legacy-pkg': 'export declare const legacy: number;'
    });
    let fetchCalls = 0;

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async () => {
          fetchCalls++;
          return makeResponse(false, '');
        }
      },
      async () => {
        const monaco1 = createMockMonaco();
        const monaco2 = createMockMonaco();
        const c1 = new WorkspaceAtaController(monaco1);
        const c2 = new WorkspaceAtaController(monaco2);

        await c1.scanNow({ 'index.ts': `import 'legacy-pkg';` });
        await waitFor(() => monaco1.tsLibs.length === 1);

        // Plain-string entry resolved as cache hit with 0 CDN requests.
        assert.equal(fetchCalls, 0);
        assert.equal(monaco1.tsLibs[0].content, 'export declare const legacy: number;');
        assert.equal(idb.openCount, 1);
        assert.equal(idb.openConnections, 1);

        // Second controller reuses the same shared IDB connection.
        await c2.scanNow({ 'index.ts': `import 'legacy-pkg';` });
        await waitFor(() => monaco2.tsLibs.length === 1);
        assert.equal(idb.openCount, 1);
        assert.equal(idb.openConnections, 1);

        // Disposing first controller leaves shared connection open for second controller.
        c1.dispose();
        assert.equal(idb.openConnections, 1);

        // Triggering onversionchange resets and closes the handle cleanly.
        idb.liveHandles[0].triggerVersionChange();
        assert.equal(idb.openConnections, 0);

        // Subsequent access lazily reopens once.
        await c2.scanNow({ 'app.ts': `import 'another-missing';` });
        await waitFor(() => idb.storeData.has('another-missing'));
        assert.equal(idb.openCount, 2);
        assert.equal(idb.openConnections, 1);

        // Disposing the last active controller closes the shared IDB connection.
        c2.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  await test('negative cache prevents redundant CDN requests across 10 edits, retries after TTL expiry, and clears on registerLocalPackageTypes', async () => {
    const idb = createMockIndexedDB();
    let fetchCalls = 0;

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async () => {
          fetchCalls++;
          return makeResponse(false, '');
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco, { negativeCacheTtlMs: 60_000 });
        const files = {
          'src/index.ts': `
            import 'untyped-a';
            import 'untyped-b';
            import 'untyped-c';
            import 'untyped-d';
          `
        };

        await controller.scanNow(files);
        await waitFor(
          () =>
            idb.storeData.has('untyped-a') &&
            idb.storeData.has('untyped-b') &&
            idb.storeData.has('untyped-c') &&
            idb.storeData.has('untyped-d')
        );

        const coldFetchCalls = fetchCalls;
        assert.ok(coldFetchCalls > 0, 'cold scan should probe CDN');
        assert.equal(idb.openCount, 1);

        // 10 subsequent edits must make 0 additional CDN requests.
        for (let i = 0; i < 10; i++) {
          await controller.scanNow({
            'src/index.ts': `${files['src/index.ts']}\n// edit ${i}`
          });
          await delay(5);
        }
        assert.equal(fetchCalls, coldFetchCalls, 'subsequent edits must hit negative cache');

        // Registering local types clears the negative cache entry in memory and IDB.
        controller.registerLocalPackageTypes('untyped-a', 'export declare const a: string;');
        await waitFor(() => !idb.storeData.has('untyped-a'));
        assert.equal(monaco.tsLibs.length, 1);

        controller.dispose();
        assert.equal(idb.openConnections, 0);

        // New controller with a short TTL retries once an expired negative cache entry passes TTL.
        const shortTtlMonaco = createMockMonaco();
        const shortCtrl = new WorkspaceAtaController(shortTtlMonaco, { negativeCacheTtlMs: 35 });
        idb.storeData.set('expiring-pkg', { kind: 'miss', expiresAt: Date.now() - 10 });
        const beforeRetry = fetchCalls;
        await shortCtrl.scanNow({ 'index.ts': `import 'expiring-pkg';` });
        await waitFor(() => fetchCalls > beforeRetry);
        await waitFor(() => {
          const rec = idb.storeData.get('expiring-pkg');
          return rec && rec.kind === 'miss' && rec.expiresAt > Date.now();
        });

        // Wait for TTL expiry and verify retry triggers again.
        const afterFirstMiss = fetchCalls;
        await delay(50);
        await shortCtrl.scanNow({ 'index.ts': `import 'expiring-pkg';` });
        await waitFor(() => fetchCalls > afterFirstMiss);

        shortCtrl.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  await test('15-package burst stays within default concurrency limit (4) and deduplicates queued/in-flight packages', async () => {
    const idb = createMockIndexedDB();
    let inFlightHttp = 0;
    let peakHttp = 0;
    const requestedPackages = new Set();

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async (url, init) => {
          inFlightHttp++;
          if (inFlightHttp > peakHttp) peakHttp = inFlightHttp;
          try {
            await delay(12);
            if (init?.signal?.aborted) {
              throw new Error('AbortError');
            }
            const urlStr = String(url);
            if (urlStr.startsWith('https://esm.sh/') && init?.method === 'HEAD') {
              const pkg = urlStr.slice('https://esm.sh/'.length);
              requestedPackages.add(pkg);
              return makeResponse(true, '', {
                'x-typescript-types': `/types/${pkg}/index.d.ts`
              });
            }
            if (urlStr.startsWith('https://esm.sh/types/')) {
              return makeResponse(true, `export declare const ok: boolean;`);
            }
            return makeResponse(false, '');
          } finally {
            inFlightHttp--;
          }
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);
        const imports = Array.from({ length: 15 }, (_, i) => `import 'burst-pkg-${i}';`).join('\n');
        const files = { 'src/burst.ts': imports };

        // Trigger duplicate scans rapidly to verify deduplication.
        await controller.scanNow(files);
        await controller.scanNow(files);

        await waitFor(() => monaco.tsLibs.length === 15, 5000);
        assert.ok(peakHttp <= 4, `expected peak concurrent HTTP <= 4, got ${peakHttp}`);
        assert.equal(requestedPackages.size, 15);
        assert.equal(idb.openCount, 1);

        controller.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  await test('parallel CDN probes run concurrently (2 round-trip depth) and abort losing probes when a valid .d.ts resolves', async () => {
    const idb = createMockIndexedDB();
    let abortedSignals = 0;
    const seenUrls = [];

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async (url, init) => {
          const urlStr = String(url);
          seenUrls.push(`${init?.method || 'GET'} ${urlStr}`);

          if (urlStr === 'https://esm.sh/fast-pkg' && init?.method === 'HEAD') {
            await delay(10);
            return makeResponse(true, '', {
              'x-typescript-types': 'https://esm.sh/fast-pkg/index.d.ts'
            });
          }
          if (urlStr === 'https://esm.sh/fast-pkg/index.d.ts') {
            await delay(10);
            return makeResponse(true, 'export declare function fast(): void;');
          }

          // Slow jsDelivr probes should be aborted once esm.sh resolves.
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(makeResponse(false, '')), 500);
            if (init?.signal) {
              if (init.signal.aborted) {
                clearTimeout(timer);
                abortedSignals++;
                reject(new Error('AbortError'));
                return;
              }
              init.signal.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer);
                  abortedSignals++;
                  reject(new Error('AbortError'));
                },
                { once: true }
              );
            }
          });
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);

        const startedAt = Date.now();
        await controller.scanNow({ 'index.ts': `import 'fast-pkg';` });
        await waitFor(() => monaco.tsLibs.length === 1);
        const elapsedMs = Date.now() - startedAt;

        assert.ok(
          elapsedMs < 250,
          `parallel probe should finish in ~2 round trips, took ${elapsedMs}ms`
        );
        assert.ok(
          seenUrls.some((u) => u.includes('esm.sh/fast-pkg')) &&
            seenUrls.some((u) => u.includes('cdn.jsdelivr.net/npm/fast-pkg/package.json')) &&
            seenUrls.some((u) => u.includes('cdn.jsdelivr.net/npm/@types/fast-pkg/package.json')),
          `all 3 CDN strategies should launch concurrently: ${JSON.stringify(seenUrls)}`
        );
        assert.ok(
          abortedSignals >= 2,
          `expected losing probes to be aborted, got ${abortedSignals}`
        );

        controller.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  await test('dispose() aborts in-flight CDN fetches, prevents late addExtraLib injection, and closes shared IDB', async () => {
    const idb = createMockIndexedDB();
    let abortedCount = 0;
    let resolveDelayedFetch = null;

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: (_url, init) =>
          new Promise((resolve, reject) => {
            resolveDelayedFetch = () =>
              resolve(makeResponse(true, 'export declare const late: number;'));
            if (init?.signal) {
              init.signal.addEventListener(
                'abort',
                () => {
                  abortedCount++;
                  reject(new Error('AbortError'));
                },
                { once: true }
              );
            }
          })
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);
        await controller.scanNow({ 'index.ts': `import 'slow-pkg';` });
        await waitFor(() => resolveDelayedFetch !== null);

        controller.dispose();

        assert.ok(
          abortedCount >= 1,
          `expected in-flight fetch to abort on dispose, got ${abortedCount}`
        );
        assert.equal(idb.openConnections, 0, 'shared IDB connection must close on dispose');

        // Even if a fetch somehow settled late, addExtraLib must never be called after dispose.
        if (resolveDelayedFetch) resolveDelayedFetch();
        await delay(20);
        assert.equal(monaco.tsLibs.length, 0);
        assert.equal(idb.storeData.size, 0, 'aborted fetch must not populate negative cache');
      }
    );
  });

  await test('degrades gracefully when indexedDB and AbortController are unavailable', async () => {
    await withGlobals(
      {
        indexedDB: undefined,
        AbortController: undefined,
        fetch: async (url, init) => {
          const urlStr = String(url);
          if (urlStr === 'https://esm.sh/no-idb-pkg' && init?.method === 'HEAD') {
            return makeResponse(true, '', {
              'x-typescript-types': 'https://esm.sh/no-idb-pkg/index.d.ts'
            });
          }
          if (urlStr === 'https://esm.sh/no-idb-pkg/index.d.ts') {
            return makeResponse(true, 'export declare const graceful: true;');
          }
          return makeResponse(false, '');
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);
        await controller.scanNow({ 'index.ts': `import 'no-idb-pkg';` });
        await waitFor(() => monaco.tsLibs.length === 1);
        assert.equal(monaco.tsLibs[0].content, 'export declare const graceful: true;');
        controller.dispose();
      }
    );
  });

  await test('rejects cross-origin/non-HTTPS esm.sh type headers and jsDelivr traversal/malformed types paths', async () => {
    const idb = createMockIndexedDB();
    const fetchedUrls = [];

    const badEsmHeaders = {
      '@valid-scope/redirect-test': 'http://example.invalid/marker.d.ts',
      'proto-rel-pkg': '//example.invalid/marker.d.ts',
      'https-cross-origin-pkg': 'https://example.invalid/marker.d.ts',
      'http-downgrade-pkg': 'http://esm.sh/http-downgrade-pkg/index.d.ts'
    };

    const badJsDelivrMeta = {
      'traversal-pkg': { name: 'traversal-pkg', types: '../../other-pkg/marker.d.ts' },
      'encoded-traversal-pkg': {
        name: 'encoded-traversal-pkg',
        types: '%2e%2e/%2e%2e/other-pkg/marker.d.ts'
      },
      'backslash-pkg': { name: 'backslash-pkg', types: 'dist\\..\\..\\other-pkg\\marker.d.ts' },
      'query-pkg': { name: 'query-pkg', types: 'index.d.ts?token=leak' },
      'fragment-pkg': { name: 'fragment-pkg', types: 'index.d.ts#frag' },
      'nonstring-types-pkg': { name: 'nonstring-types-pkg', types: ['../other-pkg/marker.d.ts'] }
    };

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async (url, init) => {
          const urlStr = String(url);
          const method = init?.method || 'GET';
          fetchedUrls.push(urlStr);

          if (method === 'HEAD' && urlStr.startsWith('https://esm.sh/')) {
            const pkg = urlStr.slice('https://esm.sh/'.length);
            if (Object.prototype.hasOwnProperty.call(badEsmHeaders, pkg)) {
              return makeResponse(true, '', { 'X-TypeScript-Types': badEsmHeaders[pkg] });
            }
          }

          if (method === 'GET' && urlStr.startsWith('https://cdn.jsdelivr.net/npm/')) {
            const match = /^https:\/\/cdn\.jsdelivr\.net\/npm\/([^/]+)\/package\.json$/.exec(
              urlStr
            );
            if (match && Object.prototype.hasOwnProperty.call(badJsDelivrMeta, match[1])) {
              return makeResponse(true, badJsDelivrMeta[match[1]], {
                'content-type': 'application/json'
              });
            }
          }

          return makeResponse(false, '');
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);
        const allPkgs = [...Object.keys(badEsmHeaders), ...Object.keys(badJsDelivrMeta)];
        const deps = Object.fromEntries(allPkgs.map((p) => [p, '^1.0.0']));

        await controller.scanNow({ 'package.json': JSON.stringify({ dependencies: deps }) });
        await waitFor(() => allPkgs.every((pkg) => idb.storeData.has(pkg)), 4000);

        assert.equal(monaco.tsLibs.length, 0, 'no malicious or invalid type payloads should load');
        for (const forbidden of [
          'http://example.invalid/marker.d.ts',
          'https://example.invalid/marker.d.ts',
          'http://esm.sh/http-downgrade-pkg/index.d.ts',
          'https://cdn.jsdelivr.net/other-pkg/marker.d.ts',
          'https://cdn.jsdelivr.net/npm/other-pkg/marker.d.ts',
          'https://cdn.jsdelivr.net/npm/query-pkg/index.d.ts?token=leak',
          'https://cdn.jsdelivr.net/npm/fragment-pkg/index.d.ts#frag'
        ]) {
          assert.ok(
            !fetchedUrls.includes(forbidden),
            `must not fetch disallowed URL ${forbidden}, saw: ${JSON.stringify(fetchedUrls)}`
          );
        }
        assert.ok(
          !fetchedUrls.some((u) => u.includes('other-pkg') || u.includes('example.invalid')),
          `no cross-origin or escaped-package URLs should be fetched: ${JSON.stringify(fetchedUrls)}`
        );

        controller.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  await test('preserves valid same-origin esm.sh headers and in-package jsDelivr types/typings/default paths', async () => {
    const idb = createMockIndexedDB();

    await withGlobals(
      {
        indexedDB: idb.mockIdb,
        fetch: async (url, init) => {
          const urlStr = String(url);
          const method = init?.method || 'GET';

          if (method === 'HEAD' && urlStr === 'https://esm.sh/valid-esm-abs') {
            return makeResponse(true, '', {
              'X-TypeScript-Types': 'https://esm.sh/v135/valid-esm-abs@1.0.0/index.d.ts'
            });
          }
          if (method === 'GET' && urlStr === 'https://esm.sh/v135/valid-esm-abs@1.0.0/index.d.ts') {
            return makeResponse(true, 'export declare const esmAbs: 1;');
          }

          if (method === 'HEAD' && urlStr === 'https://esm.sh/valid-esm-rel') {
            return makeResponse(true, '', {
              'X-TypeScript-Types': '/v135/valid-esm-rel@1.0.0/types/index.d.ts'
            });
          }
          if (
            method === 'GET' &&
            urlStr === 'https://esm.sh/v135/valid-esm-rel@1.0.0/types/index.d.ts'
          ) {
            return makeResponse(true, 'export declare const esmRel: 2;');
          }

          if (
            method === 'GET' &&
            urlStr === 'https://cdn.jsdelivr.net/npm/valid-jsdelivr-types/package.json'
          ) {
            return makeResponse(true, { name: 'valid-jsdelivr-types', types: './dist/index.d.ts' });
          }
          if (
            method === 'GET' &&
            urlStr === 'https://cdn.jsdelivr.net/npm/valid-jsdelivr-types/dist/index.d.ts'
          ) {
            return makeResponse(true, 'export declare const jsdTypes: 3;');
          }

          if (
            method === 'GET' &&
            urlStr === 'https://cdn.jsdelivr.net/npm/valid-jsdelivr-default/package.json'
          ) {
            return makeResponse(true, { name: 'valid-jsdelivr-default' });
          }
          if (
            method === 'GET' &&
            urlStr === 'https://cdn.jsdelivr.net/npm/valid-jsdelivr-default/index.d.ts'
          ) {
            return makeResponse(true, 'export declare const jsdDefault: 4;');
          }

          return makeResponse(false, '');
        }
      },
      async () => {
        const monaco = createMockMonaco();
        const controller = new WorkspaceAtaController(monaco);
        await controller.scanNow({
          'package.json': JSON.stringify({
            dependencies: {
              'valid-esm-abs': '^1.0.0',
              'valid-esm-rel': '^1.0.0',
              'valid-jsdelivr-types': '^1.0.0',
              'valid-jsdelivr-default': '^1.0.0'
            }
          })
        });
        await waitFor(() => monaco.tsLibs.length === 4, 4000);

        const contents = monaco.tsLibs.map((l) => l.content).sort();
        assert.deepEqual(contents, [
          'export declare const esmAbs: 1;',
          'export declare const esmRel: 2;',
          'export declare const jsdDefault: 4;',
          'export declare const jsdTypes: 3;'
        ]);

        controller.dispose();
        assert.equal(idb.openConnections, 0);
      }
    );
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`ATA Controller Suite Complete: ${passed} passed, ${failures.length} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n[${f.name}]`);
      console.error(f.err && f.err.stack ? f.err.stack : f.err);
    }
    process.exit(1);
  }
})();
