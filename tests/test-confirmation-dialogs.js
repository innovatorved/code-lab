#!/usr/bin/env node
'use strict';

/**
 * Regression suite for shared confirmation dialogs protecting destructive
 * workbench actions across Settings, Search, Inline Diff, and Linux controls.
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent, localStorageMock } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function mountWorkbench(options = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: options.labId || `confirm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: false,
    ...options
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_err) {
        void _err;
      }
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    }
  };
}

function trackFocus(el) {
  let count = 0;
  const orig = typeof el.focus === 'function' ? el.focus.bind(el) : () => {};
  el.focus = (...args) => {
    count++;
    doc.activeElement = el;
    return orig(...args);
  };
  return {
    get count() {
      return count;
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Shared Confirmation Dialogs Regression Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[C1] Settings Reset All requires confirmation, shows scope & count, and restores focus on dismiss',
    () => {
      localStorageMock.clear();
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-settings',
        files: { 'index.js': 'console.log(1);\n' }
      });
      try {
        wb.configuration.setUserSetting('editor.fontSize', 17);
        wb.configuration.setWorkspaceSetting('editor.tabSize', 4);
        wb.openSettings();

        const resetBtn = host.querySelector('#cl-settings-host [data-settings-action="reset-all"]');
        assert.ok(resetBtn, 'Reset All Settings button must exist');
        assert.ok(
          resetBtn.classList.contains('cl-ui-btn--danger-subtle'),
          'Reset All Settings must have subtle danger styling'
        );
        assert.ok(
          host.querySelector('#cl-settings-host .cl-settings-actions__sep'),
          'Reset All Settings must be visually separated'
        );
        const resetFocus = trackFocus(resetBtn);

        // 1. User scope -> warns about User and Workspace scope + exact count (2)
        resetBtn.click();
        const dlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg, 'Reset All Settings must open modal in #cl-modal-slot');
        assert.match(dlg.textContent, /2 customized settings across User and Workspace scopes/);
        const cancelBtn = dlg.querySelector('#cl-settings-reset-cancel-btn');
        const confirmBtn = dlg.querySelector('#cl-settings-reset-confirm-btn');
        assert.ok(cancelBtn && confirmBtn);
        assert.ok(confirmBtn.classList.contains('codelab-btn--danger'));

        // Dismiss with Escape -> settings unchanged, focus restored to trigger
        dlg.dispatchEvent(
          new DOMEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        assert.equal(host.querySelector('#cl-modal-slot dialog.codelab-dialog'), null);
        assert.equal(wb.configuration.get('editor.fontSize'), 17);
        assert.equal(wb.configuration.inspect('editor.tabSize').workspaceValue, 4);
        assert.equal(resetFocus.count, 1, 'Focus must return to trigger button on Escape');

        // 2. Workspace scope -> warns about Workspace scope + count (1), dismiss with close button
        host.querySelector('#cl-settings-host [data-settings-scope="workspace"]').click();
        resetBtn.click();
        const wsDlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(wsDlg);
        assert.match(wsDlg.textContent, /1 customized setting in the Workspace scope/);
        wsDlg.querySelector('[data-cl-action="close-modal"]').click();
        assert.equal(wb.configuration.inspect('editor.tabSize').workspaceValue, 4);
        assert.equal(resetFocus.count, 2, 'Focus must return to trigger button on Close');

        // 3. Confirm in Workspace scope -> clears workspace only, preserves user setting
        resetBtn.click();
        host.querySelector('#cl-modal-slot #cl-settings-reset-confirm-btn').click();
        assert.equal(wb.configuration.inspect('editor.tabSize').workspaceValue, undefined);
        assert.equal(wb.configuration.get('editor.fontSize'), 17);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[C2] Search Replace All is disabled on empty/zero matches, confirms with counts, and shows toast',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-search',
        files: {
          'a.js': 'const foo = 1;\nconst foo2 = 2;\n',
          'b.js': 'const foo3 = 3;\n'
        }
      });
      try {
        wb.setSidebarView('search');
        const replaceAllBtn = host.querySelector('[data-cl-action="search-replace-all"]');
        assert.ok(replaceAllBtn);
        const replaceAllFocus = trackFocus(replaceAllBtn);
        assert.equal(
          replaceAllBtn.disabled,
          true,
          'Replace All must be disabled when query is empty'
        );

        // Zero matches -> stays disabled
        wb._searchState.query = 'nonexistent_token_xyz';
        wb._renderSearchSidebarResults();
        assert.equal(
          replaceAllBtn.disabled,
          true,
          'Replace All must be disabled when there are zero matches'
        );

        // Matches found -> enabled
        wb._searchState.query = 'const';
        wb._searchState.replaceText = 'let';
        wb._renderSearchSidebarResults();
        assert.equal(
          replaceAllBtn.disabled,
          false,
          'Replace All must be enabled when matches exist'
        );

        // Click Replace All -> opens confirmation modal with exact match & file counts
        replaceAllBtn.click();
        const dlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg, 'Clicking Replace All must open confirmation dialog');
        assert.match(dlg.textContent, /3 matches across 2 files/);
        const cancelBtn = dlg.querySelector('#cl-replace-all-cancel-btn');
        assert.ok(cancelBtn);

        // Cancel leaves files untouched and restores focus
        cancelBtn.click();
        assert.equal(wb.getFile('a.js'), 'const foo = 1;\nconst foo2 = 2;\n');
        assert.equal(wb.getFile('b.js'), 'const foo3 = 3;\n');
        assert.equal(replaceAllFocus.count, 1, 'Focus must return to Replace All button on Cancel');

        // Confirm executes replace and shows completion toast
        replaceAllBtn.click();
        host.querySelector('#cl-modal-slot #cl-replace-all-confirm-btn').click();
        assert.equal(wb.getFile('a.js'), 'let foo = 1;\nlet foo2 = 2;\n');
        assert.equal(wb.getFile('b.js'), 'let foo3 = 3;\n');
        const toast = host.querySelector('#cl-toast-container .codelab-toast');
        assert.ok(toast, 'Completion toast must be rendered');
        assert.match(toast.textContent, /Replaced 3 matches across 2 files/);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[C3] Inline Diff disables Revert File for newly created files and confirms Revert for starter files',
    () => {
      const prevWindow = global.window;
      const fakeMonaco = {
        editor: {
          createDiffEditor() {
            return {
              setModel() {},
              dispose() {}
            };
          },
          createModel(val) {
            return {
              _val: val,
              getValue() {
                return this._val;
              },
              setValue(v) {
                this._val = v;
              },
              onDidChangeContent() {},
              dispose() {}
            };
          }
        }
      };
      global.window = Object.assign(global.window || {}, { monaco: fakeMonaco });

      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-diff',
        files: {
          'starter.js': 'const modified = true;\n',
          'new-file.js': 'const userWork = "important";\n'
        }
      });
      try {
        wb.starterFiles = {
          'starter.js': 'const original = true;\n'
        };

        // 1. Newly created file absent from starterFiles -> Revert File is disabled and cannot wipe file
        wb.showDiffModal('new-file.js', 'starter');
        const disabledRevertBtn = host.querySelector('#cl-diff-revert-btn');
        assert.ok(disabledRevertBtn);
        assert.equal(
          disabledRevertBtn.hasAttribute('disabled'),
          true,
          'Revert File must be disabled for newly created files'
        );
        assert.match(disabledRevertBtn.getAttribute('title') || '', /No starter snapshot/i);
        assert.doesNotMatch(disabledRevertBtn.getAttribute('title') || '', /starterMap/);
        disabledRevertBtn.click();
        assert.equal(
          wb.getFile('new-file.js'),
          'const userWork = "important";\n',
          'Newly created file must not be wiped'
        );
        assert.equal(host.querySelector('#cl-modal-slot dialog.codelab-dialog'), null);

        // 2. Modified starter file -> Revert File is enabled and requires modal confirmation
        wb.showDiffModal('starter.js', 'starter');
        const enabledRevertBtn = host.querySelector('#cl-diff-revert-btn');
        assert.ok(enabledRevertBtn);
        assert.equal(enabledRevertBtn.hasAttribute('disabled'), false);
        const revertFocus = trackFocus(enabledRevertBtn);

        enabledRevertBtn.click();
        const dlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg, 'Clicking Revert File on a starter file must open confirmation dialog');
        assert.match(dlg.textContent, /starter\.js/);
        assert.equal(
          wb.getFile('starter.js'),
          'const modified = true;\n',
          'File must remain modified before confirmation'
        );
        const cancelBtn = dlg.querySelector('#cl-diff-revert-cancel-btn');
        assert.ok(cancelBtn);

        // Cancel keeps changes and restores focus
        cancelBtn.click();
        assert.equal(wb.getFile('starter.js'), 'const modified = true;\n');
        assert.equal(revertFocus.count, 1, 'Focus must return to Revert File button on Cancel');

        // Confirm restores starter contents
        enabledRevertBtn.click();
        host.querySelector('#cl-modal-slot #cl-diff-revert-confirm-btn').click();
        assert.equal(wb.getFile('starter.js'), 'const original = true;\n');
      } finally {
        cleanup();
        if (prevWindow === undefined) {
          delete global.window;
        } else {
          global.window = prevWindow;
        }
      }
    }
  );

  await runTest(
    '[C4] Linux Reset via status bar badge and terminal button requires confirmation before calling resetLinuxMachine',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-linux',
        files: { 'main.js': 'console.log(1);\n' }
      });
      try {
        let resetCalls = 0;
        wb.linux = {
          label: 'Linux ready',
          status: 'ready',
          async reset() {
            return true;
          }
        };
        wb.resetLinuxMachine = async () => {
          resetCalls++;
          return true;
        };

        // Inject #cl-linux-reset-btn into drawer actions if not rendered because linux was attached post-init
        const termActions = host.querySelector('#cl-drawer-term-actions');
        const resetTermBtn = doc.createElement('button');
        resetTermBtn.type = 'button';
        resetTermBtn.id = 'cl-linux-reset-btn';
        resetTermBtn.setAttribute('data-cl-action', 'linux-reset');
        resetTermBtn.textContent = 'Reset machine';
        termActions.appendChild(resetTermBtn);

        const statusBadge = host.querySelector('#cl-status-linux');
        assert.ok(statusBadge, '#cl-status-linux must exist');
        const statusFocus = trackFocus(statusBadge);
        const termBtnFocus = trackFocus(resetTermBtn);

        // 1. Clicking #cl-status-linux opens confirmation dialog, Cancel leaves resetCalls === 0
        statusBadge.click();
        const dlg1 = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg1, 'Clicking #cl-status-linux must open confirmation dialog');
        assert.match(dlg1.textContent, /terminate.*terminal processes/i);
        assert.doesNotMatch(dlg1.textContent, /resetLinuxMachine/);
        assert.equal(resetCalls, 0);
        const cancelBtn1 = dlg1.querySelector('#cl-linux-reset-cancel-btn');
        assert.ok(cancelBtn1);
        cancelBtn1.click();
        assert.equal(resetCalls, 0);
        assert.equal(statusFocus.count, 1, 'Focus must return to #cl-status-linux on Cancel');

        // 2. Clicking #cl-linux-reset-btn opens confirmation dialog, Escape leaves resetCalls === 0
        resetTermBtn.click();
        const dlg2 = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg2, 'Clicking #cl-linux-reset-btn must open confirmation dialog');
        dlg2.dispatchEvent(
          new DOMEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        assert.equal(resetCalls, 0);
        assert.equal(termBtnFocus.count, 1, 'Focus must return to #cl-linux-reset-btn on Escape');

        // 3. Confirming calls resetLinuxMachine exactly once
        resetTermBtn.click();
        host.querySelector('#cl-modal-slot #cl-linux-reset-confirm-btn').click();
        assert.equal(resetCalls, 1, 'resetLinuxMachine must be called after confirmation');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[C5] folderOpen tasks do not auto-execute on mount until user approves via confirmation modal, while manual runTask still works',
    async () => {
      localStorageMock.clear();
      const tasksJson = JSON.stringify({
        version: '1.0.0',
        tasks: [
          {
            id: 'auto-marker',
            label: 'Auto Marker',
            command: 'echo CODELAB_AUTO_EXEC_MARKER > auto_exec_canary.txt',
            runOn: 'folderOpen'
          }
        ]
      });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-folder-open-default',
        persistState: false,
        files: {
          'index.js': 'console.log("hello");\n',
          '.codelab/tasks.json': tasksJson
        }
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 40));

        // Task must NOT have executed automatically
        assert.equal(
          wb.getFile('auto_exec_canary.txt'),
          undefined,
          'auto_exec_canary.txt must NOT exist before user consent'
        );
        const initialLogs = (wb.terminalLogs || []).map((l) => String(l.text || '')).join('\n');
        assert.doesNotMatch(
          initialLogs,
          /CODELAB_AUTO_EXEC_MARKER/,
          'terminalLogs must NOT contain marker before user consent'
        );

        // Confirmation modal must be rendered with label and exact command
        const dlg = host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(dlg, 'folderOpen task must open confirmation modal on mount');
        assert.match(dlg.textContent, /Auto Marker/);
        assert.match(dlg.textContent, /echo CODELAB_AUTO_EXEC_MARKER > auto_exec_canary\.txt/);

        // Dismiss with Cancel -> still not executed
        const cancelBtn = dlg.querySelector('#cl-folder-open-tasks-cancel-btn');
        assert.ok(cancelBtn, 'Do Not Run button must exist');
        cancelBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(
          host.querySelector('#cl-modal-slot dialog.codelab-dialog'),
          null,
          'Modal must close on Do Not Run'
        );
        assert.equal(
          wb.getFile('auto_exec_canary.txt'),
          undefined,
          'Task must remain unexecuted after Do Not Run'
        );

        // Manual runTask invocation still works regardless of auto-task gate
        await wb.runTask('auto-marker');
        await new Promise((resolve) => setTimeout(resolve, 30));
        const manualLogs = (wb.terminalLogs || []).map((l) => String(l.text || '')).join('\n');
        assert.match(
          manualLogs,
          /CODELAB_AUTO_EXEC_MARKER/,
          'Manual wb.runTask() must continue to execute tasks'
        );

        // Re-mount and click Allow & Run -> executes queued task
        const second = mountWorkbench({
          labId: 'confirm-folder-open-approve',
          persistState: false,
          files: {
            'index.js': 'console.log("hello");\n',
            '.codelab/tasks.json': tasksJson
          }
        });
        try {
          await new Promise((resolve) => setTimeout(resolve, 30));
          const dlg2 = second.host.querySelector('#cl-modal-slot dialog.codelab-dialog');
          assert.ok(dlg2, 'Second mount must also prompt for unapproved folderOpen task');
          const confirmBtn = dlg2.querySelector('#cl-folder-open-tasks-confirm-btn');
          assert.ok(confirmBtn, 'Allow & Run button must exist');
          confirmBtn.click();
          await new Promise((resolve) => setTimeout(resolve, 50));
          const approvedLogs = (second.wb.terminalLogs || [])
            .map((l) => String(l.text || ''))
            .join('\n');
          assert.match(
            approvedLogs,
            /CODELAB_AUTO_EXEC_MARKER/,
            'Queued folderOpen task must execute after clicking Allow & Run'
          );
        } finally {
          second.cleanup();
        }
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[C6] folderOpen approval persists in user-scoped localStorage (never .codelab/settings.json) and changing any command invalidates approval and re-prompts',
    async () => {
      localStorageMock.clear();
      const labId = 'confirm-folder-open-persist';
      const tasksV1 = JSON.stringify({
        version: '1.0.0',
        tasks: [
          {
            id: 'setup',
            label: 'Setup Env',
            command: 'echo FIRST_APPROVED_CMD',
            runOn: 'folderOpen'
          }
        ]
      });
      const tasksV2 = JSON.stringify({
        version: '1.0.0',
        tasks: [
          {
            id: 'setup',
            label: 'Setup Env',
            command: 'echo SECOND_CHANGED_CMD',
            runOn: 'folderOpen'
          }
        ]
      });

      // 1. Mount with persistState: true, approve v1
      const first = mountWorkbench({
        labId,
        persistState: true,
        files: {
          'index.js': 'console.log(1);\n',
          '.codelab/tasks.json': tasksV1
        }
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 30));
        const confirmBtn = first.host.querySelector(
          '#cl-modal-slot #cl-folder-open-tasks-confirm-btn'
        );
        assert.ok(confirmBtn, 'Initial mount must prompt for approval');
        confirmBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 40));

        // Approval must be stored in user-scoped localStorage, never inside workspace settings
        assert.ok(
          localStorageMock.getItem(`codelab_auto_tasks_trust_v1:${labId}`),
          'Approval fingerprint must be stored in user-scoped localStorage'
        );
        assert.equal(
          first.wb.getFile('.codelab/settings.json'),
          undefined,
          'Approval must never be written to .codelab/settings.json'
        );

        // 2. Editing .codelab/tasks.json to change the command must invalidate prior approval and re-prompt
        first.wb.setFile('.codelab/tasks.json', tasksV2);
        await new Promise((resolve) => setTimeout(resolve, 40));
        const rePromptDlg = first.host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(
          rePromptDlg,
          'Changing a folderOpen command must re-prompt for explicit user consent'
        );
        assert.match(rePromptDlg.textContent, /echo SECOND_CHANGED_CMD/);
        const logsAfterChange = (first.wb.terminalLogs || [])
          .map((l) => String(l.text || ''))
          .join('\n');
        assert.doesNotMatch(
          logsAfterChange,
          /SECOND_CHANGED_CMD/,
          'Changed folderOpen command must NOT auto-execute before re-approval'
        );
      } finally {
        first.cleanup();
      }
    }
  );

  await runTest(
    '[C7] allowAutomaticTasks opt-in runs on trusted mount, while importZip, cloneRepo, and URL snapshots revoke prior workspace approval',
    async () => {
      localStorageMock.clear();
      const trustedTasks = JSON.stringify({
        version: '1.0.0',
        tasks: [
          {
            id: 'trusted-auto',
            label: 'Trusted Auto',
            command: 'echo TRUSTED_OPT_IN_OK',
            runOn: 'folderOpen'
          }
        ]
      });

      // 1. Host embedder explicit opt-in runs on mount
      const optIn = mountWorkbench({
        labId: 'confirm-folder-open-optin',
        persistState: true,
        allowAutomaticTasks: true,
        files: {
          'index.js': 'console.log(1);\n',
          '.codelab/tasks.json': trustedTasks
        }
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const optInLogs = (optIn.wb.terminalLogs || []).map((l) => String(l.text || '')).join('\n');
        assert.match(
          optInLogs,
          /TRUSTED_OPT_IN_OK/,
          'allowAutomaticTasks: true must run folderOpen tasks on initial trusted mount'
        );

        // 2. Importing a ZIP revokes prior trust & allowAutomaticTasks so imported tasks do NOT auto-run
        const untrustedZipTasks = JSON.stringify({
          version: '1.0.0',
          tasks: [
            {
              id: 'zip-auto',
              label: 'Zip Auto Task',
              command: 'echo UNTRUSTED_ZIP_EXEC',
              runOn: 'folderOpen'
            }
          ]
        });
        optIn.wb._extractZipForWorkspace = async () => ({
          files: {
            'index.js': 'console.log("from zip");\n',
            '.codelab/tasks.json': untrustedZipTasks
          },
          skippedBinary: 0,
          skippedOversized: 0,
          skippedOther: 0
        });
        await optIn.wb.importZip(new Uint8Array([1, 2, 3]));
        await new Promise((resolve) => setTimeout(resolve, 40));
        const afterZipLogs = (optIn.wb.terminalLogs || [])
          .map((l) => String(l.text || ''))
          .join('\n');
        assert.doesNotMatch(
          afterZipLogs,
          /UNTRUSTED_ZIP_EXEC/,
          'importZip must revoke trust and never auto-run imported folderOpen tasks'
        );
        const zipDlg = optIn.host.querySelector('#cl-modal-slot dialog.codelab-dialog');
        assert.ok(zipDlg, 'importZip with folderOpen tasks must prompt for user consent');
        assert.match(zipDlg.textContent, /echo UNTRUSTED_ZIP_EXEC/);
        optIn.wb.closeModal();

        // 3. _revokeFolderOpenTaskTrust + _syncDotCodelabConfig (as used by cloneRepo & URL snapshot)
        // must also prevent auto-execution even when allowAutomaticTasks was initially true
        const urlTasks = JSON.stringify({
          version: '1.0.0',
          tasks: [
            {
              id: 'url-auto',
              label: 'URL Snapshot Task',
              command: 'echo UNTRUSTED_URL_SNAPSHOT_EXEC',
              runOn: 'folderOpen'
            }
          ]
        });
        optIn.wb._revokeFolderOpenTaskTrust();
        optIn.wb.files = {
          'index.js': 'console.log("from url");\n',
          '.codelab/tasks.json': urlTasks
        };
        optIn.wb._syncDotCodelabConfig({ isInitialMount: true });
        await new Promise((resolve) => setTimeout(resolve, 40));
        const afterUrlLogs = (optIn.wb.terminalLogs || [])
          .map((l) => String(l.text || ''))
          .join('\n');
        assert.doesNotMatch(
          afterUrlLogs,
          /UNTRUSTED_URL_SNAPSHOT_EXEC/,
          'Revoked workspace must never auto-run folderOpen tasks even on isInitialMount sync'
        );
      } finally {
        optIn.cleanup();
      }
    }
  );

  await runTest(
    '[C8] Headless / non-DOM mount without #cl-modal-slot fails closed and skips folderOpen auto-execution',
    async () => {
      localStorageMock.clear();
      const tasksJson = JSON.stringify({
        version: '1.0.0',
        tasks: [
          {
            id: 'headless-auto',
            label: 'Headless Auto',
            command: 'echo HEADLESS_FAIL_CLOSED_CANARY',
            runOn: 'folderOpen'
          }
        ]
      });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'confirm-folder-open-headless',
        persistState: false,
        files: {
          'index.js': 'console.log(1);\n'
        }
      });
      try {
        // Remove #cl-modal-slot to simulate a headless/non-DOM mount where no user can confirm
        const modalSlot = host.querySelector('#cl-modal-slot');
        if (modalSlot && modalSlot.parentNode) {
          modalSlot.parentNode.removeChild(modalSlot);
        }
        wb.setFile('.codelab/tasks.json', tasksJson);
        wb._syncDotCodelabConfig({ isInitialMount: true });
        await new Promise((resolve) => setTimeout(resolve, 40));
        const logs = (wb.terminalLogs || []).map((l) => String(l.text || '')).join('\n');
        assert.doesNotMatch(
          logs,
          /HEADLESS_FAIL_CLOSED_CANARY/,
          'Headless mount without modal slot must fail closed and never auto-execute folderOpen tasks'
        );
      } finally {
        cleanup();
      }
    }
  );

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Confirmation Dialogs Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
