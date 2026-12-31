import { test, expect } from '@playwright/test';

const SESSION_STORAGE_KEY = 'codelab:cloud-ide:session';

test.beforeEach(async ({ page }) => {
  // Keep browser tests hermetic and fast by blocking external CDN requests.
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.route('https://unpkg.com/**', (route) => route.abort());
  await page.route('https://esm.sh/**', (route) => route.abort());
  await page.route('https://api.github.com/**', (route) => route.abort());
});

test('switching from ?demo=sql clears demo param, updates session storage, and survives reload', async ({
  page
}) => {
  await page.goto('/cloud-ide?demo=sql');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe('sql-studio-demo');

  // Switch to a new isolated blank workspace inside the workbench.
  const blankId = await page.evaluate(async () => {
    const ide = (window as any).__codelabIde;
    return ide._createIsolatedBlankWorkspace('Scratch Workspace');
  });
  expect(blankId).toMatch(/^(?:blank-|workspace-)/);

  // URL must drop ?demo=sql and write ?workspace=<blankId>.
  const urlAfterSwitch = new URL(page.url());
  expect(urlAfterSwitch.searchParams.get('demo')).toBeNull();
  expect(urlAfterSwitch.searchParams.get('repo')).toBeNull();
  expect(urlAfterSwitch.searchParams.get('blank')).toBeNull();
  expect(urlAfterSwitch.searchParams.get('empty')).toBeNull();
  expect(urlAfterSwitch.searchParams.get('workspace')).toBe(blankId);

  // SESSION_STORAGE_KEY must sync to the newly active workspace.
  const sessionAfterSwitch = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SESSION_STORAGE_KEY);
  expect(sessionAfterSwitch).not.toBeNull();
  expect(sessionAfterSwitch.labId).toBe(blankId);
  expect(sessionAfterSwitch.mode).toBe('blank');

  // Reloading restores the newly active blank workspace instead of snapping back to SQL Studio.
  await page.reload();
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(blankId);
});

test('reloading ?workspace=sql-studio-demo hydrates SQL Studio with schema browser and guided steps', async ({
  page
}) => {
  await page.goto('/cloud-ide?workspace=sql-studio-demo');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  const hydrated = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    return {
      labId: ide?.labId,
      title: ide?.title,
      lang: ide?.lang,
      sqlDialect: ide?.options?.sqlDialect || ide?.sqlDialect,
      tableNames: (ide?.sqlSchema?.tables || ide?.options?.sqlSchema?.tables || []).map(
        (t: any) => t.name
      ),
      stepIds: (ide?.steps || []).map((s: any) => s.id),
      hasGuidedLab: Boolean(ide?.hasGuidedLab)
    };
  });

  expect(hydrated.labId).toBe('sql-studio-demo');
  expect(hydrated.title).toContain('SQL Studio');
  expect(hydrated.lang).toBe('sql');
  expect(hydrated.sqlDialect).toBe('sqlite');
  expect(hydrated.tableNames).toEqual(['customers', 'orders']);
  expect(hydrated.stepIds).toEqual(['paid-revenue-by-customer', 'enterprise-filter']);
  expect(hydrated.hasGuidedLab).toBe(true);

  // Guided steps pane should be rendered and populated.
  await expect(page.locator('#cl-guide-pane')).toBeVisible();
  await expect(page.locator('#cl-guide-pane')).toContainText('Guided Steps (2)');
});

test('repo:cloned event syncs SESSION_STORAGE_KEY and restores cloned workspace on reload', async ({
  page
}) => {
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  // Simulate an in-workbench repository clone saving files & emitting repo:cloned.
  const clonedLabId = 'repo-acme-demo-app-test1';
  await page.evaluate((labId) => {
    const ide = (window as any).__codelabIde;
    ide.labId = labId;
    ide.storageKey = `sd-codelab-v1:${labId}`;
    ide.repo = 'acme/demo-app';
    ide.title = 'acme/demo-app';
    ide.setFiles({ 'index.js': 'console.log("cloned repo");\n', 'README.md': '# Demo App\n' });
    ide._saveState({ flushFiles: true });
    ide._updateWorkspaceUrlParam(labId);
    ide._emitEvent('repo:cloned', {
      owner: 'acme',
      repo: 'demo-app',
      branch: 'main',
      url: 'https://github.com/acme/demo-app',
      targetDir: '/workspace',
      labId,
      count: 2,
      fileCount: 2,
      totalBytes: 42
    });
  }, clonedLabId);

  const savedSession = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SESSION_STORAGE_KEY);
  expect(savedSession).not.toBeNull();
  expect(savedSession.mode).toBe('repo');
  expect(savedSession.repo).toBe('acme/demo-app');
  expect(savedSession.labId).toBe(clonedLabId);

  // Reloading root /cloud-ide without query params restores the cloned repo workspace via SESSION_STORAGE_KEY.
  await page.goto('/cloud-ide');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(clonedLabId);
  const restoredFile = await page.evaluate(() => (window as any).__codelabIde?.files?.['index.js']);
  expect(restoredFile).toContain('cloned repo');
});

test('persistent Projects button reopens #landing-overlay and Escape/Close dismisses without losing editor state', async ({
  page
}) => {
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('#open-launcher-btn')).toBeVisible();

  // Create and edit a file in the active workspace.
  await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    ide.setFiles({ 'notes.js': 'export const answer = 42;\n' });
    ide.openFile('notes.js');
  });

  // Reopen #landing-overlay using the persistent Projects button.
  await page.click('#open-launcher-btn');
  await expect(page.locator('#landing-overlay')).not.toHaveClass(/hidden/);
  await expect(page.locator('#landing-overlay')).toBeVisible();

  // Press Escape to dismiss without losing editor state.
  await page.keyboard.press('Escape');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);

  const stateAfterEsc = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    return { activeFile: ide?.activeFile, content: ide?.files?.['notes.js'] };
  });
  expect(stateAfterEsc.activeFile).toBe('notes.js');
  expect(stateAfterEsc.content).toBe('export const answer = 42;\n');

  // Reopen again and dismiss with the Close button.
  await page.click('#open-launcher-btn');
  await expect(page.locator('#landing-overlay')).not.toHaveClass(/hidden/);
  await page.click('#landing-close-btn');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);

  const stateAfterClose = await page.evaluate(
    () => (window as any).__codelabIde?.files?.['notes.js']
  );
  expect(stateAfterClose).toBe('export const answer = 42;\n');
});

test('Command Palette finds Welcome and opens the Welcome Tab', async ({ page }) => {
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  await page.evaluate(() => {
    (window as any).__codelabIde.openCommandPalette();
  });
  const paletteInput = page.locator('#cl-palette-input');
  await expect(paletteInput).toBeVisible();
  await paletteInput.fill('>Welcome');

  const welcomeItem = page.locator('.codelab-palette__item', { hasText: 'Help: Welcome' }).first();
  await expect(welcomeItem).toBeVisible();
  await welcomeItem.click();

  await expect(page.locator('#cl-welcome-host')).toBeVisible();
  await expect(page.locator('#cl-welcome-host')).toContainText('CodeLab Studio');
});

test('deleting recent workspaces from modal and Welcome Tab requires confirmation, cleans storage, and avoids reviving deleted pinned workspace', async ({
  page
}) => {
  await page.goto('/cloud-ide?demo=sql');
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  // Create two extra workspaces so we have multiple entries in Recent Workspaces.
  const { wsA, wsB } = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    const a = ide._createIsolatedBlankWorkspace('Temp Alpha');
    ide.setFiles({ 'alpha.js': 'console.log("alpha");\n' });
    ide._saveState({ flushFiles: true });
    const b = ide._createIsolatedBlankWorkspace('Temp Beta');
    ide.setFiles({ 'beta.js': 'console.log("beta");\n' });
    ide._saveState({ flushFiles: true });
    return { wsA: a, wsB: b };
  });

  // 1. Open Recent Workspaces modal and verify delete buttons have accessible aria-labels.
  await page.evaluate(() => (window as any).__codelabIde.showOpenRecentWorkspaceModal());
  await expect(page.locator('[data-cl-modal="recent-workspaces"]')).toBeVisible();

  const deleteAlphaBtn = page.locator(`[data-cl-delete-workspace="${wsA}"]`);
  await expect(deleteAlphaBtn).toBeVisible();
  await expect(deleteAlphaBtn).toHaveAttribute('aria-label', /Delete workspace Temp Alpha/);

  // Click delete -> cancel first to verify confirmation guardrail preserves workspace.
  await deleteAlphaBtn.click();
  await expect(page.locator('[data-cl-modal="delete-workspace-confirm"]')).toBeVisible();
  await page.click('[data-cl-action="cancel-delete-workspace"]');
  await expect(page.locator('[data-cl-modal="recent-workspaces"]')).toBeVisible();
  await expect(page.locator(`[data-cl-workspace="${wsA}"]`)).toBeVisible();

  // Click delete again -> confirm deletion of Temp Alpha.
  await page.locator(`[data-cl-delete-workspace="${wsA}"]`).click();
  await expect(page.locator('[data-cl-modal="delete-workspace-confirm"]')).toBeVisible();
  await page.click('[data-cl-action="confirm-delete-workspace"]');

  // Modal updates in place without wsA, and storage + registry are cleaned.
  await expect(page.locator('[data-cl-modal="recent-workspaces"]')).toBeVisible();
  await expect(page.locator(`[data-cl-workspace="${wsA}"]`)).toHaveCount(0);

  const alphaCleanup = await page.evaluate((id) => {
    const ide = (window as any).__codelabIde;
    const wsMod = ide._getWorkspaceStorageMod();
    return {
      inRegistry: wsMod.listWorkspaces().some((w: any) => w.labId === id),
      inLocalStorage: localStorage.getItem(`sd-codelab-v1:${id}`)
    };
  }, wsA);
  expect(alphaCleanup.inRegistry).toBe(false);
  expect(alphaCleanup.inLocalStorage).toBeNull();

  // Close modal.
  await page.click('[data-cl-action="close-modal"]');

  // 2. Open Welcome Tab and delete the currently active pinned workspace (wsB).
  await page.evaluate(() => (window as any).__codelabIde.openWelcomeTab());
  await expect(page.locator('#cl-welcome-host')).toBeVisible();

  const deleteBetaBtn = page.locator(
    `#cl-welcome-host [data-cl-action="welcome-delete-recent"][data-workspace-id="${wsB}"]`
  );
  await expect(deleteBetaBtn).toBeVisible();
  await expect(deleteBetaBtn).toHaveAttribute('aria-label', /Delete workspace Temp Beta/);

  await deleteBetaBtn.click();
  await expect(page.locator('[data-cl-modal="delete-workspace-confirm"]')).toBeVisible();
  await page.click('[data-cl-action="confirm-delete-workspace"]');

  // Welcome Tab updates in place, wsB is gone, and workbench fell back to a new clean blank workspace.
  await expect(page.locator(`#cl-welcome-host [data-workspace-id="${wsB}"]`)).toHaveCount(0);
  const afterActiveDelete = await page.evaluate(
    ({ deletedId, sessionKey }) => {
      const ide = (window as any).__codelabIde;
      const wsMod = ide._getWorkspaceStorageMod();
      const rawSession = localStorage.getItem(sessionKey);
      return {
        activeLabId: ide.labId,
        deletedInRegistry: wsMod.listWorkspaces().some((w: any) => w.labId === deletedId),
        deletedInLocalStorage: localStorage.getItem(`sd-codelab-v1:${deletedId}`),
        session: rawSession ? JSON.parse(rawSession) : null
      };
    },
    { deletedId: wsB, sessionKey: SESSION_STORAGE_KEY }
  );

  expect(afterActiveDelete.activeLabId).not.toBe(wsB);
  expect(afterActiveDelete.deletedInRegistry).toBe(false);
  expect(afterActiveDelete.deletedInLocalStorage).toBeNull();
  expect(afterActiveDelete.session?.labId).not.toBe(wsB);

  // Reloading root /cloud-ide must NOT revive deleted workspace wsB.
  await page.goto('/cloud-ide');
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .not.toBe(wsB);
});

test('switching from ?demo=sql to a cached repository syncs URL, top bar label, session metadata, and survives reload', async ({
  page
}) => {
  await page.goto('/cloud-ide?demo=sql');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe('sql-studio-demo');

  const cachedRepo = 'mdn/todo-react';
  const cachedLabId = 'repo-mdn-todo-react';

  // Seed saved files for the cached repository so executeClone takes the cached fast path.
  await page.evaluate((labId) => {
    localStorage.setItem(
      `sd-codelab-v1:${labId}`,
      JSON.stringify({
        mode: 'sandbox',
        lang: 'js',
        hasSnapshot: { 'sandbox:js': true },
        customFiles: {
          'sandbox:js': {
            'README.md': '# Cached Todo React\n',
            'src/App.jsx': 'export default function App() { return "cached"; }\n'
          }
        },
        updatedAt: Date.now()
      })
    );
  }, cachedLabId);

  let githubApiRequests = 0;
  await page.route('https://api.github.com/**', (route) => {
    githubApiRequests += 1;
    return route.abort();
  });

  // Open the launcher and click the cached repository chip.
  await page.click('#open-launcher-btn');
  await expect(page.locator('#landing-overlay')).not.toHaveClass(/hidden/);
  await page.click(`.chip-item[data-repo="${cachedRepo}"]`);

  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(cachedLabId);
  expect(githubApiRequests).toBe(0);

  // URL must drop ?demo=sql and reflect the cached repository and workspace.
  const urlAfterSwitch = new URL(page.url());
  expect(urlAfterSwitch.searchParams.get('demo')).toBeNull();
  expect(urlAfterSwitch.searchParams.get('repo')).toBe(cachedRepo);
  expect(urlAfterSwitch.searchParams.get('workspace')).toBe(cachedLabId);

  // Top bar workspace label must display the repository name instead of the raw slug.
  await expect(page.locator('#cloud-topbar-workspace')).toHaveText(cachedRepo);

  // Session metadata must record mode/kind/repo/labId for the cached repository.
  const sessionAfterSwitch = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SESSION_STORAGE_KEY);
  expect(sessionAfterSwitch).not.toBeNull();
  expect(sessionAfterSwitch.mode).toBe('repo');
  expect(sessionAfterSwitch.kind).toBe('repo');
  expect(sessionAfterSwitch.repo).toBe(cachedRepo);
  expect(sessionAfterSwitch.labId).toBe(cachedLabId);

  // Reloading must stay on the cached repository with its readable label instead of reverting to SQL Studio.
  await page.reload();
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(cachedLabId);
  await expect(page.locator('#cloud-topbar-workspace')).toHaveText(cachedRepo);
  const restoredReadme = await page.evaluate(
    () => (window as any).__codelabIde?.files?.['README.md']
  );
  expect(restoredReadme).toContain('Cached Todo React');
  expect(githubApiRequests).toBe(0);
});

test('loading ?workspace=repo-<slug> directly restores readable repository title from saved workspace metadata and falls back safely', async ({
  page
}) => {
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  const repoLabId = 'repo-acme-demo-app';
  const repoSlug = 'acme/demo-app';

  // Seed saved files and WorkspaceStorage registry metadata, then clear session storage.
  await page.evaluate(
    ({ labId, repo, sessionKey }) => {
      localStorage.setItem(
        `sd-codelab-v1:${labId}`,
        JSON.stringify({
          mode: 'sandbox',
          lang: 'js',
          hasSnapshot: { 'sandbox:js': true },
          customFiles: {
            'sandbox:js': {
              'index.js': 'console.log("hydrated repo");\n'
            }
          },
          updatedAt: Date.now()
        })
      );
      const wsStorage = (window as any).CodeLab?.WorkspaceStorage;
      wsStorage.upsertWorkspaceMeta({
        labId,
        title: repo,
        kind: 'repo',
        repo,
        fileCount: 1,
        updatedAt: Date.now()
      });
      localStorage.removeItem(sessionKey);
    },
    { labId: repoLabId, repo: repoSlug, sessionKey: SESSION_STORAGE_KEY }
  );

  // Direct navigation to ?workspace=repo-acme-demo-app must restore the readable title and repo metadata.
  await page.goto(`/cloud-ide?workspace=${repoLabId}`);
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(repoLabId);

  await expect(page.locator('#cloud-topbar-workspace')).toHaveText(repoSlug);
  const hydratedState = await page.evaluate((key) => {
    const ide = (window as any).__codelabIde;
    const rawSession = localStorage.getItem(key);
    return {
      title: ide?.title,
      optionRepo: ide?.options?.repo || ide?.repo || null,
      session: rawSession ? JSON.parse(rawSession) : null
    };
  }, SESSION_STORAGE_KEY);

  expect(hydratedState.title).toBe(repoSlug);
  expect(hydratedState.optionRepo).toBe(repoSlug);
  expect(hydratedState.session).not.toBeNull();
  expect(hydratedState.session.mode).toBe('repo');
  expect(hydratedState.session.kind).toBe('repo');
  expect(hydratedState.session.repo).toBe(repoSlug);
  expect(hydratedState.session.labId).toBe(repoLabId);

  // Direct navigation to an unregistered repo-* slug must fall back safely to the workspace ID without throwing.
  const unregisteredLabId = 'repo-unregistered-slug';
  await page.goto(`/cloud-ide?workspace=${unregisteredLabId}`);
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(unregisteredLabId);
  await expect(page.locator('#cloud-topbar-workspace')).toHaveText(unregisteredLabId);
});

async function createSnapshotToken(
  page: any,
  payload: { lang?: string; activeFile?: string; files: Record<string, string>; stdin?: string }
): Promise<string> {
  await page.goto('/workbench?nomount=1');
  await expect
    .poll(async () =>
      page.evaluate(
        () => typeof (window as any).CodeLabWorkbenchComponents?.compressWorkspaceSnapshot
      )
    )
    .toBe('function');
  return page.evaluate(
    (snap: any) => (window as any).CodeLabWorkbenchComponents.compressWorkspaceSnapshot(snap),
    payload
  );
}

test('first-time visitor opening #codelab= boots directly into an isolated snapshot workspace without overwriting SESSION_STORAGE_KEY', async ({
  page
}) => {
  const token = await createSnapshotToken(page, {
    lang: 'js',
    activeFile: 'hello.js',
    files: {
      'hello.js': 'console.log("hello from shared snapshot");\n',
      'utils/math.js': 'export const add = (a, b) => a + b;\n'
    }
  });

  // Clear all storage to simulate a brand-new first-time visitor.
  await page.evaluate(() => localStorage.clear());

  await page.goto(`/cloud-ide#codelab=${token}`);
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  await expect
    .poll(async () =>
      page.evaluate(() => ({
        labId: (window as any).__codelabIde?.labId || '',
        hello: (window as any).__codelabIde?.files?.['hello.js'] || ''
      }))
    )
    .toEqual({
      labId: expect.stringMatching(/^snapshot-/),
      hello: 'console.log("hello from shared snapshot");\n'
    });

  const sessionMeta = await page.evaluate((key) => localStorage.getItem(key), SESSION_STORAGE_KEY);
  expect(sessionMeta).toBeNull();
});

test('returning visitor opening #codelab= isolates snapshot from saved workspace and switching workspaces clears hash', async ({
  page
}) => {
  const token = await createSnapshotToken(page, {
    lang: 'js',
    activeFile: 'shared.js',
    files: {
      'shared.js': 'console.log("shared link code");\n'
    }
  });

  await page.evaluate(() => localStorage.clear());

  // 1. Returning visitor sets up and saves an existing workspace.
  await page.goto('/cloud-ide?blank=1');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  const savedLabId = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    ide.setFiles({ 'private-work.js': 'export const secret = "keep me";\n' });
    ide.openFile('private-work.js');
    ide._saveState({ flushFiles: true });
    return ide.labId as string;
  });
  expect(savedLabId).toBeTruthy();

  const savedRawBefore = await page.evaluate(
    (labId) => localStorage.getItem(`sd-codelab-v1:${labId}`),
    savedLabId
  );
  expect(savedRawBefore).toContain('keep me');

  // 2. Open a shared #codelab= link in the same browser profile.
  await page.goto(`/cloud-ide#codelab=${token}`);
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  await expect
    .poll(async () =>
      page.evaluate(() => ({
        labId: (window as any).__codelabIde?.labId || '',
        shared: (window as any).__codelabIde?.files?.['shared.js'] || ''
      }))
    )
    .toEqual({
      labId: expect.stringMatching(/^snapshot-/),
      shared: 'console.log("shared link code");\n'
    });

  // Mutate and persist inside the snapshot workspace.
  const snapshotLabId = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    ide.files['shared.js'] = 'console.log("edited in snapshot");\n';
    ide._saveState({ flushFiles: true });
    return ide.labId as string;
  });
  expect(snapshotLabId).not.toBe(savedLabId);

  // Original workspace storage and SESSION_STORAGE_KEY must remain untouched.
  const isolationCheck = await page.evaluate(
    ({ origId, sessionKey }) => {
      const rawSession = localStorage.getItem(sessionKey);
      const rawOrig = localStorage.getItem(`sd-codelab-v1:${origId}`);
      return {
        origParsed: rawOrig ? JSON.parse(rawOrig) : null,
        session: rawSession ? JSON.parse(rawSession) : null
      };
    },
    { origId: savedLabId, sessionKey: SESSION_STORAGE_KEY }
  );
  expect(isolationCheck.origParsed?.customFiles?.['sandbox:js']).toEqual({
    'private-work.js': 'export const secret = "keep me";\n'
  });
  expect(isolationCheck.origParsed?.activeFile).toBe('private-work.js');
  expect(isolationCheck.session?.labId).toBe(savedLabId);

  // Visiting /cloud-ide without a hash still restores the returning user's original workspace.
  await page.goto('/cloud-ide');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(savedLabId);
  const restoredOrigFile = await page.evaluate(
    () => (window as any).__codelabIde?.files?.['private-work.js']
  );
  expect(restoredOrigFile).toContain('keep me');

  // 3. Re-open the snapshot on a fresh page load, then switch to another workspace -> hash must be cleared so reload does not re-apply snapshot.
  await page.goto('about:blank');
  await page.goto(`/cloud-ide#codelab=${token}`);
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.files?.['shared.js']))
    .toContain('shared link code');

  const switchedBlankId = await page.evaluate(() => {
    const ide = (window as any).__codelabIde;
    return ide._createIsolatedBlankWorkspace('After Snapshot') as string;
  });
  expect(switchedBlankId).toMatch(/^(?:blank-|workspace-)/);
  expect(new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).searchParams.get('workspace')).toBe(switchedBlankId);

  await page.reload();
  await expect
    .poll(async () => page.evaluate(() => (window as any).__codelabIde?.labId))
    .toBe(switchedBlankId);
  const leakedSnapshotFile = await page.evaluate(
    () => (window as any).__codelabIde?.files?.['shared.js']
  );
  expect(leakedSnapshotFile).toBeUndefined();
});

test('corrupted #codelab= hash boots workbench with error banner and clears broken hash on dismiss', async ({
  page
}) => {
  await page.goto('/cloud-ide#codelab=corrupted_truncated_payload!!!');
  await expect(page.locator('#landing-overlay')).toHaveClass(/hidden/);
  await expect(page.locator('.codelab-workbench')).toBeVisible();

  const banner = page.locator('#cl-snapshot-error-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('role', 'alert');

  await page.click('[data-cl-action="dismiss-snapshot-banner"]');
  await expect(banner).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
});
