#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { getScmEngine } = require('./helpers/modules.js');
const { runtime, shell: shellBundle } = require('./helpers/load.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.stack ? err.stack : err}`);
  }
}

function makeShellWithFiles(files) {
  const vfsMap = {};
  for (const [rel, content] of Object.entries(files)) {
    vfsMap['/workspace/' + rel] = content;
  }
  const vfs = runtime.createVirtualFs(vfsMap);
  const sh = shellBundle.createPosixShell({ vfs, cwd: '/workspace' });
  return { vfs, sh };
}

async function main() {
  console.log('\n── SCM Workflows Unit Suite (Commit Diffs, Stashes, Branches, Conflicts) ──');
  const scm = getScmEngine();
  assert.ok(scm, 'CodeLabScm should be exported');

  await test('getCommitDetails computes A/M/D file changes and parent snapshots', () => {
    const { sh } = makeShellWithFiles({ 'a.txt': 'v1\n', 'b.txt': 'keep\n' });
    scm.initRepository(sh, { snapshotExisting: false });
    const gs = sh.gitState;
    scm.stageFile(gs, 'a.txt', 'v1\n');
    scm.stageFile(gs, 'b.txt', 'keep\n');
    const initHash = scm.commitChanges(gs, 'Initial commit');
    assert.ok(initHash);

    const initDetails = scm.getCommitDetails(gs, initHash);
    assert.equal(initDetails.ok, true);
    assert.equal(initDetails.parentHash, null);
    assert.deepEqual(
      initDetails.files.map((f) => `${f.status}:${f.path}`),
      ['A:a.txt', 'A:b.txt']
    );

    // Modify a.txt, delete b.txt, add c.txt
    scm.stageFile(gs, 'a.txt', 'v2\n');
    scm.stageFile(gs, 'b.txt', null);
    scm.stageFile(gs, 'c.txt', 'new\n');
    const secondHash = scm.commitChanges(gs, 'Update a, delete b, add c');
    assert.ok(secondHash);

    const secondDetails = scm.getCommitDetails(gs, secondHash);
    assert.equal(secondDetails.ok, true);
    assert.equal(secondDetails.parentHash, initHash);
    assert.deepEqual(
      secondDetails.files.map((f) => `${f.status}:${f.path}`),
      ['M:a.txt', 'D:b.txt', 'A:c.txt']
    );
    const modA = secondDetails.files.find((f) => f.path === 'a.txt');
    assert.equal(modA.oldText, 'v1\n');
    assert.equal(modA.newText, 'v2\n');

    const bad = scm.getCommitDetails(gs, 'nonexistent');
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.files, []);
  });

  await test('stashPush, stashApply, and stashDrop manage tracked and untracked edits cleanly', () => {
    const workspaceFiles = { 'app.js': 'const x = 1;\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });

    // Edit tracked file and add untracked file
    vfs.writeFileSync('/workspace/app.js', 'const x = 2;\n');
    vfs.writeFileSync('/workspace/notes.txt', 'draft\n');
    workspaceFiles['app.js'] = 'const x = 2;\n';
    workspaceFiles['notes.txt'] = 'draft\n';

    const pushed = scm.stashPush(sh, 'WIP feature', true, workspaceFiles);
    assert.equal(pushed.ok, true);
    assert.equal(pushed.created, true);
    assert.equal(sh.gitState.stashes.length, 1);
    assert.equal(vfs.readFileSync('/workspace/app.js', 'utf8'), 'const x = 1;\n');
    assert.equal(workspaceFiles['app.js'], 'const x = 1;\n');
    assert.equal('notes.txt' in workspaceFiles, false);

    // Apply without dropping
    const applied = scm.stashApply(sh, 0, false, workspaceFiles);
    assert.equal(applied.ok, true);
    assert.equal(sh.gitState.stashes.length, 1);
    assert.equal(vfs.readFileSync('/workspace/app.js', 'utf8'), 'const x = 2;\n');
    assert.equal(workspaceFiles['notes.txt'], 'draft\n');

    // Drop stash
    const dropped = scm.stashDrop(sh, 0);
    assert.equal(dropped.ok, true);
    assert.equal(sh.gitState.stashes.length, 0);

    // Dropping again fails cleanly
    const badDrop = scm.stashDrop(sh, 0);
    assert.equal(badDrop.ok, false);
  });

  await test('deleteBranch protects active branch and removes non-active branches (and shell delegates)', async () => {
    const { sh } = makeShellWithFiles({ 'index.js': 'export const a = 1;\n' });
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;
    gs.branches.add('feature');
    scm.saveBranchTip(gs, 'feature');

    // Cannot delete active branch
    const activeRes = scm.deleteBranch(sh, 'main');
    assert.equal(activeRes.ok, false);
    assert.match(activeRes.error, /Cannot delete branch 'main'/);
    assert.equal(gs.branches.has('main'), true);

    // Can delete non-active branch
    const delRes = scm.deleteBranch(sh, 'feature');
    assert.equal(delRes.ok, true);
    assert.equal(gs.branches.has('feature'), false);

    // Shell git branch -d also enforces active-branch guard
    gs.branches.add('temp');
    scm.saveBranchTip(gs, 'temp');
    const shellActive = await sh.execute('git branch -d main');
    assert.equal(shellActive.code, 1);
    assert.match(shellActive.stderr, /Cannot delete branch 'main'/);

    const shellDel = await sh.execute('git branch -d temp');
    assert.equal(shellDel.code, 0);
    assert.equal(gs.branches.has('temp'), false);
  });

  await test('mergeBranch conflicts are parsed and cleanly resolved by parseMergeConflicts & resolveMergeConflictBlock', () => {
    const workspaceFiles = { 'config.js': 'const mode = "base";\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    // Create feature branch and commit conflicting edit
    gs.branches.add('feature');
    scm.saveBranchTip(gs, 'feature');
    scm.checkoutBranch(sh, 'feature', { workspaceFiles });
    vfs.writeFileSync('/workspace/config.js', 'const mode = "feature";\n');
    workspaceFiles['config.js'] = 'const mode = "feature";\n';
    scm.stageFile(gs, 'config.js', workspaceFiles['config.js']);
    scm.commitChanges(gs, 'feature mode');
    scm.saveBranchTip(gs, 'feature');

    // Switch back to main and commit conflicting edit
    scm.checkoutBranch(sh, 'main', { workspaceFiles });
    vfs.writeFileSync('/workspace/config.js', 'const mode = "main";\n');
    workspaceFiles['config.js'] = 'const mode = "main";\n';
    scm.stageFile(gs, 'config.js', workspaceFiles['config.js']);
    scm.commitChanges(gs, 'main mode');
    scm.saveBranchTip(gs, 'main');

    // Merge feature into main -> conflict
    const mergeRes = scm.mergeBranch(sh, 'feature', workspaceFiles);
    assert.equal(mergeRes.ok, false);
    assert.deepEqual(mergeRes.conflicts, ['config.js']);

    const conflicted = workspaceFiles['config.js'];
    assert.equal(scm.hasMergeConflictMarkers(conflicted), true);
    const blocks = scm.parseMergeConflicts(conflicted);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].currentLabel, 'HEAD');
    assert.equal(blocks[0].incomingLabel, 'feature');
    assert.equal(blocks[0].currentText, 'const mode = "main";');
    assert.equal(blocks[0].incomingText, 'const mode = "feature";');

    const resolvedCurrent = scm.resolveMergeConflictBlock(conflicted, 0, 'current');
    assert.equal(scm.hasMergeConflictMarkers(resolvedCurrent), false);
    assert.equal(resolvedCurrent, 'const mode = "main";\n');

    const resolvedIncoming = scm.resolveMergeConflictBlock(conflicted, 0, 'incoming');
    assert.equal(scm.hasMergeConflictMarkers(resolvedIncoming), false);
    assert.equal(resolvedIncoming, 'const mode = "feature";\n');

    const resolvedBoth = scm.resolveMergeConflictBlock(conflicted, 0, 'both');
    assert.equal(scm.hasMergeConflictMarkers(resolvedBoth), false);
    assert.equal(resolvedBoth, 'const mode = "main";\nconst mode = "feature";\n');

    const multi = [
      'top',
      '<<<<<<< HEAD',
      'a1',
      '=======',
      'b1',
      '>>>>>>> feat',
      'mid',
      '<<<<<<< HEAD',
      'a2',
      '=======',
      'b2',
      '>>>>>>> feat',
      'bot'
    ].join('\n');
    assert.equal(scm.parseMergeConflicts(multi).length, 2);
    const allIncoming = scm.resolveAllMergeConflicts(multi, 'incoming');
    assert.equal(allIncoming, 'top\nb1\nmid\nb2\nbot');
    assert.equal(scm.hasMergeConflictMarkers(allIncoming), false);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
