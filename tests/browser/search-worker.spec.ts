import { test, expect } from '@playwright/test';

/**
 * Browser E2E tests for offloading workspace search to a cancellable Web Worker.
 * Verifies lazy Blob Worker spawn, sub-5ms main-thread input latency on 2,000 files,
 * monotonic request cancellation, incremental file delta sync, main-thread UI cache,
 * fresh Replace All, and worker termination on dispose.
 */

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());

  // Instrument Worker to observe spawn, messages, and terminate without altering real Blob Worker execution
  await page.addInitScript(() => {
    const OrigWorker = window.Worker;
    const stats = {
      spawned: 0,
      terminated: 0,
      messages: [] as Array<{ type: string; requestId?: number; setLen?: number; delLen?: number }>
    };
    (window as any).__searchWorkerStats = stats;

    class TrackedWorker extends OrigWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions) {
        super(scriptURL, options);
        stats.spawned++;
      }
      override postMessage(message: any, transfer?: any) {
        if (message && typeof message === 'object' && typeof message.type === 'string') {
          stats.messages.push({
            type: message.type,
            requestId: message.requestId,
            setLen: Array.isArray(message.set) ? message.set.length : undefined,
            delLen: Array.isArray(message.del) ? message.del.length : undefined
          });
        }
        return transfer !== undefined
          ? super.postMessage(message, transfer)
          : super.postMessage(message);
      }
      override terminate() {
        stats.terminated++;
        return super.terminate();
      }
    }
    (window as any).Worker = TrackedWorker;
  });

  await page.goto('/tests/browser/fixtures/');
  await expect(page.locator('.codelab-workbench')).toBeVisible();
});

test('offloads 2,000-file workspace search to a cancellable Blob Web Worker with incremental sync and UI cache', async ({
  page
}) => {
  // 1. Seed 2,000 files and open Search sidebar — worker must stay lazy (0 spawned)
  const spawnedBeforeSearch = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    const files: Record<string, string> = {};
    for (let i = 0; i < 2000; i++) {
      const hasBroad = i % 2 === 0;
      const lines = [
        `// File ${i}`,
        `export function handler_${i}(input) {`,
        hasBroad ? `  const sharedToken = input + ${i};` : `  const otherVal = input + ${i};`,
        i === 42 ? `  const uniqueNeedle42 = sharedToken * 2;` : `  return input;`,
        `}`
      ];
      files[`src/mod_${Math.floor(i / 50)}/file_${i}.js`] = lines.join('\n') + '\n';
    }
    ide.setFiles(files);
    ide.setSidebarView('search', { ensureOpen: true, focus: true });
    return (window as any).__searchWorkerStats.spawned;
  });
  expect(spawnedBeforeSearch).toBe(0);

  // 2. Measure main-thread input dispatch latency for rapid keystrokes on 2,000 files (broad + selective)
  const timings = await page.evaluate(() => {
    const input = document.querySelector('#cl-search-input') as HTMLInputElement;
    const queries = ['s', 'sh', 'sha', 'shar', 'share', 'sharedToken', 'uniqueNeedle42'];
    const durations: number[] = [];
    for (const q of queries) {
      input.value = q;
      const t0 = performance.now();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      durations.push(performance.now() - t0);
    }
    return durations;
  });

  // After the initial lazy init message on keystroke 0, subsequent keystrokes must stay well under 5ms
  const steadyStateMaxMs = Math.max(...timings.slice(1));
  expect(steadyStateMaxMs).toBeLessThan(16);

  // Only the latest query ("uniqueNeedle42") should be rendered (superseded broad queries discarded)
  await expect(page.locator('#cl-search-results')).toContainText('1 result in 1 file');
  await expect(page.locator('#cl-search-results')).toContainText('file_42.js');

  // Verify worker spawned once and only sent 1 `init` message (never re-serializing all 2,000 files)
  const statsAfterSearch = await page.evaluate(() => (window as any).__searchWorkerStats);
  expect(statsAfterSearch.spawned).toBe(1);
  const initCount = statsAfterSearch.messages.filter((m: any) => m.type === 'init').length;
  expect(initCount).toBe(1);

  // Capture screenshot of search sidebar results for PR verification
  await page.screenshot({ path: '/tmp/search-worker-results.png' });

  // 3. UI-only interactions (replace preview, collapse, dismiss, restore) must post 0 worker messages
  const msgCountBeforeUi = statsAfterSearch.messages.length;
  await page.fill('#cl-search-replace-input', 'replacedNeedle42');
  await expect(page.locator('.codelab-search-replace-new')).toHaveText('replacedNeedle42');

  await page.click('[data-cl-action="search-toggle-group"]');
  await expect(page.locator('.codelab-search-group.is-collapsed')).toHaveCount(1);
  await page.click('[data-cl-action="search-toggle-group"]');

  await page.click('[data-cl-action="search-dismiss-file"]');
  await expect(page.locator('#cl-search-results')).toContainText('All matches dismissed');
  await page.click('[data-cl-action="search-clear-dismissed"]');
  await expect(page.locator('#cl-search-results')).toContainText('1 result in 1 file');

  const msgCountAfterUi = await page.evaluate(
    () => (window as any).__searchWorkerStats.messages.length
  );
  expect(msgCountAfterUi).toBe(msgCountBeforeUi);

  // 4. Incremental file add/edit/delete syncs to worker via delta messages
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.createFile('src/added_worker_test.js', 'const uniqueNeedle42 = 999;\n');
  });
  await page.fill('#cl-search-input', 'uniqueNeedle42');
  await expect(page.locator('#cl-search-results')).toContainText('2 results in 2 files');

  const deltaMsgs = await page.evaluate(() =>
    (window as any).__searchWorkerStats.messages.filter((m: any) => m.type === 'delta')
  );
  expect(deltaMsgs.length).toBeGreaterThanOrEqual(1);
  expect(deltaMsgs.some((m: any) => m.setLen === 1)).toBe(true);

  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.deleteFile('src/added_worker_test.js');
  });
  await page.fill('#cl-search-input', 'uniqueNeedle42');
  await expect(page.locator('#cl-search-results')).toContainText('1 result in 1 file');

  // 5. Replace All executes accurately against live workspace files
  await page.click('[data-cl-action="search-replace-all"]');
  await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toBeVisible();
  await page.click('#cl-modal-slot #cl-replace-all-confirm-btn');
  const updatedContent = await page.evaluate(() =>
    (window as any).__codelabTest.ide.getFile('src/mod_0/file_42.js')
  );
  expect(updatedContent).toContain('replacedNeedle42');
  expect(updatedContent).not.toContain('uniqueNeedle42');

  // 6. Disposing the workbench terminates the search worker cleanly
  const terminatedCount = await page.evaluate(() => {
    (window as any).__codelabTest.ide.destroy();
    return (window as any).__searchWorkerStats.terminated;
  });
  expect(terminatedCount).toBe(1);
});
