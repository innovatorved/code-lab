import { test, expect } from '@playwright/test';

/**
 * Browser E2E tests for live local folder mounting via the File System Access API.
 * Uses an in-page mock FileSystemDirectoryHandle stubbed onto `window.showDirectoryPicker`
 * so the full UI flow (File menu, Explorer, status bar, save write-through, reload
 * reconnect banner, external conflict modal, and unsupported-browser fallback) runs
 * hermetically in Chromium.
 */

const MOCK_FS_INIT_SCRIPT = () => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  let clock = 1700000000000;

  function makeDir(name: string) {
    return { kind: 'directory', name, children: new Map<string, any>() };
  }
  function makeFile(name: string, text: string) {
    clock += 1000;
    return { kind: 'file', name, bytes: encoder.encode(text), lastModified: clock };
  }

  const root = makeDir('demo-local-project');
  root.children.set('index.js', makeFile('index.js', 'console.log("hello from local disk");\n'));
  const srcDir = makeDir('src');
  srcDir.children.set('app.js', makeFile('app.js', 'export const greeting = "CodeLab";\n'));
  root.children.set('src', srcDir);

  let permState: 'granted' | 'prompt' | 'denied' = 'granted';

  function wrapFile(node: any, parent: any) {
    return {
      kind: 'file',
      get name() {
        return node.name;
      },
      async getFile() {
        const snap = new Uint8Array(node.bytes);
        const lm = node.lastModified;
        return {
          size: snap.byteLength,
          lastModified: lm,
          async arrayBuffer() {
            return snap.buffer.slice(snap.byteOffset, snap.byteOffset + snap.byteLength);
          },
          async text() {
            return decoder.decode(snap);
          }
        };
      },
      async createWritable() {
        let staged = new Uint8Array(0);
        return {
          async write(data: any) {
            staged =
              data instanceof Uint8Array ? new Uint8Array(data) : encoder.encode(String(data));
          },
          async close() {
            clock += 1000;
            node.bytes = staged;
            node.lastModified = clock;
          }
        };
      },
      async move(targetOrName: any, maybeName?: string) {
        if (typeof targetOrName === 'string') {
          parent.children.delete(node.name);
          node.name = targetOrName;
          parent.children.set(targetOrName, node);
        } else if (targetOrName && targetOrName._node && typeof maybeName === 'string') {
          parent.children.delete(node.name);
          node.name = maybeName;
          targetOrName._node.children.set(maybeName, node);
        }
      }
    };
  }

  function wrapDir(dirNode: any): any {
    return {
      kind: 'directory',
      _node: dirNode,
      get name() {
        return dirNode.name;
      },
      async queryPermission() {
        return permState;
      },
      async requestPermission() {
        permState = 'granted';
        return permState;
      },
      async getDirectoryHandle(name: string, opts: any = {}) {
        let child = dirNode.children.get(name);
        if (!child && opts.create) {
          child = makeDir(name);
          dirNode.children.set(name, child);
        }
        if (!child) {
          const e = new Error(`Not found: ${name}`);
          e.name = 'NotFoundError';
          throw e;
        }
        return wrapDir(child);
      },
      async getFileHandle(name: string, opts: any = {}) {
        let child = dirNode.children.get(name);
        if (!child && opts.create) {
          child = makeFile(name, '');
          dirNode.children.set(name, child);
        }
        if (!child) {
          const e = new Error(`Not found: ${name}`);
          e.name = 'NotFoundError';
          throw e;
        }
        return wrapFile(child, dirNode);
      },
      async removeEntry(name: string) {
        dirNode.children.delete(name);
      },
      async *entries() {
        for (const [k, child] of dirNode.children.entries()) {
          yield [k, child.kind === 'directory' ? wrapDir(child) : wrapFile(child, dirNode)];
        }
      }
    };
  }

  const handle = wrapDir(root);
  (window as any).__mockLocalFs = {
    handle,
    readFile(rel: string) {
      const parts = rel.split('/').filter(Boolean);
      let cur: any = root;
      for (const p of parts) cur = cur?.children?.get(p);
      return cur && cur.kind === 'file' ? decoder.decode(cur.bytes) : undefined;
    },
    externalModify(rel: string, text: string) {
      const parts = rel.split('/').filter(Boolean);
      let cur: any = root;
      for (const p of parts) cur = cur?.children?.get(p);
      if (cur && cur.kind === 'file') {
        clock += 5000;
        cur.bytes = encoder.encode(text);
        cur.lastModified = clock;
      }
    },
    setPermission(p: 'granted' | 'prompt' | 'denied') {
      permState = p;
    }
  };
  (window as any).showDirectoryPicker = async () => handle;
};

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.addInitScript(MOCK_FS_INIT_SCRIPT);
  await page.goto('/tests/browser/fixtures/');
  await expect(page.locator('.codelab-workbench')).toBeVisible();
});

test('opens a local folder from the File menu, edits & saves to disk, and handles conflict prompt', async ({
  page
}) => {
  // Open Application Menu -> File -> Open Local Folder...
  await page.locator('#cl-app-menu-btn').click();
  await page.locator('.codelab-menubar__trigger[data-cl-menu="file"]').click();
  const openLocalItem = page.locator('[data-cl-menu-cmd="file:open-local-folder"]');
  await expect(openLocalItem).toBeVisible();
  await openLocalItem.click();

  // Status bar shows mounted folder name & Synced
  const statusBadge = page.locator('#cl-status-local-folder');
  await expect(statusBadge).toBeVisible();
  await expect(statusBadge).toContainText('demo-local-project');
  await expect(statusBadge).toContainText('Synced');

  // Explorer shows files from the mounted folder
  await expect(page.locator('.codelab-file-item[data-cl-file="index.js"]')).toBeVisible();

  if (process.env.CAPTURE_LOCAL_FS_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/local-folder-mounted.png' });
  }

  // Edit index.js and save -> verifies write-through to mock disk
  await page.evaluate(async () => {
    const wb = (window as any).__codelabTest.ide;
    wb.files['index.js'] = 'console.log("updated from CodeLab");\n';
    wb.saveFile('index.js');
    await wb.flushLocalFolderWrites();
  });

  const diskContent = await page.evaluate(() => (window as any).__mockLocalFs.readFile('index.js'));
  expect(diskContent).toBe('console.log("updated from CodeLab");\n');

  // Simulate external disk modification and trigger conflict modal
  await page.evaluate(() => {
    (window as any).__mockLocalFs.externalModify('index.js', 'console.log("external edit");\n');
    const wb = (window as any).__codelabTest.ide;
    wb.files['index.js'] = 'console.log("my unsaved edit");\n';
    wb.saveFile('index.js');
  });

  const conflictModal = page.locator('#local-conflict-modal');
  await expect(conflictModal).toBeVisible();
  await expect(conflictModal).toContainText('External Change Detected');

  if (process.env.CAPTURE_LOCAL_FS_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/local-folder-conflict.png' });
  }

  // Click Reload from Disk
  await page.locator('[data-cl-action="local-conflict-reload"]').click();
  await expect(conflictModal).toBeHidden();
  const reloadedText = await page.evaluate(
    () => (window as any).__codelabTest.ide.files['index.js']
  );
  expect(reloadedText).toBe('console.log("external edit");\n');
});

test('shows reconnect banner when persisted handle has prompt permission and resumes on one click', async ({
  page
}) => {
  await page.evaluate(async () => {
    const wb = (window as any).__codelabTest.ide;
    const mock = (window as any).__mockLocalFs;
    mock.setPermission('prompt');
    const storage = wb._getOrCreateIdbStorage();
    await storage.saveDirectoryHandle(wb.labId, mock.handle, 'demo-local-project');
    await wb._restorePersistedLocalFolder();
  });

  const banner = page.locator('#cl-local-folder-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('demo-local-project');

  if (process.env.CAPTURE_LOCAL_FS_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/local-folder-reconnect.png' });
  }

  await page.locator('[data-cl-action="local-folder-reconnect"]').click();
  await expect(banner).toBeHidden();
  await expect(page.locator('#cl-status-local-folder')).toContainText('Synced');
});

test('shows graceful fallback modal when showDirectoryPicker is unavailable', async ({ page }) => {
  await page.evaluate(() => {
    delete (window as any).showDirectoryPicker;
  });

  await page.locator('#cl-app-menu-btn').click();
  await page.locator('.codelab-menubar__trigger[data-cl-menu="file"]').click();
  await page.locator('[data-cl-menu-cmd="file:open-local-folder"]').click();

  const modal = page.locator('#local-folder-unsupported-modal');
  await expect(modal).toBeVisible();
  await expect(modal).toContainText('Live Disk Sync Unavailable');
  await expect(page.locator('[data-cl-action="use-import-folder-fallback"]')).toBeVisible();
  await page.locator('[data-cl-action="cancel-local-fallback"]').click();
  await expect(modal).toBeHidden();
});
