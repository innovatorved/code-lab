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

  await test('stashApply performs 3-way merge after pull, preserving newly added files and merging non-overlapping edits', () => {
    const workspaceFiles = { 'app.ts': 'line1\nline2\nline3\nline4\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    // Local edit to bottom of app.ts, then stash
    vfs.writeFileSync('/workspace/app.ts', 'line1\nline2\nline3\nline4-local\n');
    workspaceFiles['app.ts'] = 'line1\nline2\nline3\nline4-local\n';
    const pushed = scm.stashPush(sh, 'local bottom edit', false, workspaceFiles);
    assert.equal(pushed.ok, true);
    assert.equal(pushed.created, true);
    assert.deepEqual(gs.stashes[0].baseFiles, { 'app.ts': 'line1\nline2\nline3\nline4\n' });

    // Simulate pulling a remote commit that adds remote-feature.ts and updates top of app.ts
    vfs.writeFileSync('/workspace/app.ts', 'line1-remote\nline2\nline3\nline4\n');
    vfs.writeFileSync('/workspace/remote-feature.ts', 'export const feature = true;\n');
    workspaceFiles['app.ts'] = 'line1-remote\nline2\nline3\nline4\n';
    workspaceFiles['remote-feature.ts'] = 'export const feature = true;\n';
    scm.stageFile(gs, 'app.ts', workspaceFiles['app.ts']);
    scm.stageFile(gs, 'remote-feature.ts', workspaceFiles['remote-feature.ts']);
    scm.commitChanges(gs, 'remote pull commit');

    // Pop stash: remote-feature.ts must survive and app.ts must contain both edits
    const popped = scm.stashApply(sh, 0, true, workspaceFiles);
    assert.equal(popped.ok, true);
    assert.deepEqual(popped.conflicts, []);
    assert.equal(gs.stashes.length, 0);
    assert.equal(
      vfs.readFileSync('/workspace/remote-feature.ts', 'utf8'),
      'export const feature = true;\n'
    );
    assert.equal(workspaceFiles['remote-feature.ts'], 'export const feature = true;\n');
    assert.equal(
      vfs.readFileSync('/workspace/app.ts', 'utf8'),
      'line1-remote\nline2\nline3\nline4-local\n'
    );
    assert.equal(workspaceFiles['app.ts'], 'line1-remote\nline2\nline3\nline4-local\n');
  });

  await test('stashApply falls back to entry.headCommit in gs.commits for legacy stashes without baseFiles', () => {
    const workspaceFiles = { 'app.ts': 'top\nmid\nend\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: false });
    const gs = sh.gitState;
    scm.stageFile(gs, 'app.ts', workspaceFiles['app.ts']);
    const baseHash = scm.commitChanges(gs, 'initial commit');
    assert.ok(baseHash);

    vfs.writeFileSync('/workspace/app.ts', 'top\nmid\nend-stashed\n');
    workspaceFiles['app.ts'] = 'top\nmid\nend-stashed\n';
    scm.stashPush(sh, 'legacy stash', false, workspaceFiles);
    assert.equal(gs.stashes[0].headCommit, baseHash);
    // Simulate older persisted stash lacking baseFiles
    delete gs.stashes[0].baseFiles;

    // Pull new commit adding remote.ts and editing top of app.ts
    vfs.writeFileSync('/workspace/app.ts', 'top-remote\nmid\nend\n');
    vfs.writeFileSync('/workspace/remote.ts', 'export const r = 1;\n');
    workspaceFiles['app.ts'] = 'top-remote\nmid\nend\n';
    workspaceFiles['remote.ts'] = 'export const r = 1;\n';
    scm.stageFile(gs, 'app.ts', workspaceFiles['app.ts']);
    scm.stageFile(gs, 'remote.ts', workspaceFiles['remote.ts']);
    scm.commitChanges(gs, 'pull remote');

    const res = scm.stashApply(sh, 0, true, workspaceFiles);
    assert.equal(res.ok, true);
    assert.equal(vfs.readFileSync('/workspace/remote.ts', 'utf8'), 'export const r = 1;\n');
    assert.equal(vfs.readFileSync('/workspace/app.ts', 'utf8'), 'top-remote\nmid\nend-stashed\n');
  });

  await test('stashApply writes conflict markers, reports conflicts, and retains stash even when dropAfter is true', () => {
    const workspaceFiles = { 'app.ts': 'const v = "base";\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    vfs.writeFileSync('/workspace/app.ts', 'const v = "local-stash";\n');
    workspaceFiles['app.ts'] = 'const v = "local-stash";\n';
    scm.stashPush(sh, 'conflicting stash', false, workspaceFiles);

    // Remote commit modifies same line
    vfs.writeFileSync('/workspace/app.ts', 'const v = "remote-pull";\n');
    workspaceFiles['app.ts'] = 'const v = "remote-pull";\n';
    scm.stageFile(gs, 'app.ts', workspaceFiles['app.ts']);
    scm.commitChanges(gs, 'remote edit');

    const popRes = scm.stashApply(sh, 0, true, workspaceFiles);
    assert.equal(popRes.ok, false);
    assert.deepEqual(popRes.conflicts, ['app.ts']);
    assert.equal(gs.stashes.length, 1, 'stash entry must be retained on conflict');
    const content = vfs.readFileSync('/workspace/app.ts', 'utf8');
    assert.equal(scm.hasMergeConflictMarkers(content), true);
    assert.equal(workspaceFiles['app.ts'], content);
  });

  await test('stashApply refuses to overwrite an existing untracked file that differs from the stashed copy', () => {
    const workspaceFiles = { 'app.ts': 'const a = 1;\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    vfs.writeFileSync('/workspace/notes.txt', 'stashed draft\n');
    workspaceFiles['notes.txt'] = 'stashed draft\n';
    scm.stashPush(sh, 'with untracked', true, workspaceFiles);
    assert.equal(vfs.existsSync('/workspace/notes.txt'), false);

    // Create a different untracked notes.txt in worktree
    vfs.writeFileSync('/workspace/notes.txt', 'new local notes\n');
    workspaceFiles['notes.txt'] = 'new local notes\n';

    const res = scm.stashApply(sh, 0, true, workspaceFiles);
    assert.equal(res.ok, false);
    assert.match(res.error, /notes\.txt/);
    assert.equal(gs.stashes.length, 1, 'stash must remain when untracked file blocks apply');
    assert.equal(vfs.readFileSync('/workspace/notes.txt', 'utf8'), 'new local notes\n');
    assert.equal(workspaceFiles['notes.txt'], 'new local notes\n');
  });

  await test('mergeBranch blocks dirty worktree edits on both fast-forward and 3-way merges', () => {
    const workspaceFiles = { 'index.ts': 'const x = 1;\n', 'other.ts': 'const o = 1;\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    // Create feature branch modifying index.ts
    gs.branches.add('feature');
    scm.saveBranchTip(gs, 'feature');
    scm.checkoutBranch(sh, 'feature', { workspaceFiles });
    vfs.writeFileSync('/workspace/index.ts', 'const x = 2;\n');
    workspaceFiles['index.ts'] = 'const x = 2;\n';
    scm.stageFile(gs, 'index.ts', workspaceFiles['index.ts']);
    scm.commitChanges(gs, 'feature update index');
    scm.saveBranchTip(gs, 'feature');

    // Switch to main and make uncommitted local edit in index.ts -> FF must block
    scm.checkoutBranch(sh, 'main', { workspaceFiles });
    vfs.writeFileSync('/workspace/index.ts', 'const x = 999;\n');
    workspaceFiles['index.ts'] = 'const x = 999;\n';

    const ffBlocked = scm.mergeBranch(sh, 'feature', workspaceFiles);
    assert.equal(ffBlocked.ok, false);
    assert.match(ffBlocked.message, /index\.ts/);
    assert.equal(vfs.readFileSync('/workspace/index.ts', 'utf8'), 'const x = 999;\n');
    assert.equal(workspaceFiles['index.ts'], 'const x = 999;\n');

    // Commit a separate file on main so feature merge becomes a 3-way merge, keep index.ts dirty -> 3-way must block
    vfs.writeFileSync('/workspace/other.ts', 'const o = 2;\n');
    workspaceFiles['other.ts'] = 'const o = 2;\n';
    scm.stageFile(gs, 'other.ts', workspaceFiles['other.ts']);
    scm.commitChanges(gs, 'main update other');
    scm.saveBranchTip(gs, 'main');

    const threeWayBlocked = scm.mergeBranch(sh, 'feature', workspaceFiles);
    assert.equal(threeWayBlocked.ok, false);
    assert.match(threeWayBlocked.message, /index\.ts/);
    assert.equal(vfs.readFileSync('/workspace/index.ts', 'utf8'), 'const x = 999;\n');
    assert.equal(workspaceFiles['index.ts'], 'const x = 999;\n');
    assert.equal(gs.mergeHead, null);
  });

  await test('conflicted mergeBranch records mergeHead, commitChanges attaches both parents, and git merge --abort restores worktree', async () => {
    const workspaceFiles = { 'config.js': 'const mode = "base";\n' };
    const { vfs, sh } = makeShellWithFiles(workspaceFiles);
    scm.initRepository(sh, { snapshotExisting: true });
    const gs = sh.gitState;

    // Create feature branch with conflicting edit + new file
    gs.branches.add('feature');
    scm.saveBranchTip(gs, 'feature');
    scm.checkoutBranch(sh, 'feature', { workspaceFiles });
    vfs.writeFileSync('/workspace/config.js', 'const mode = "feature";\n');
    vfs.writeFileSync('/workspace/feat-only.js', 'export const f = 1;\n');
    workspaceFiles['config.js'] = 'const mode = "feature";\n';
    workspaceFiles['feat-only.js'] = 'export const f = 1;\n';
    scm.stageFile(gs, 'config.js', workspaceFiles['config.js']);
    scm.stageFile(gs, 'feat-only.js', workspaceFiles['feat-only.js']);
    const featureHash = scm.commitChanges(gs, 'feature commit');
    scm.saveBranchTip(gs, 'feature');

    // Back on main, commit conflicting edit
    scm.checkoutBranch(sh, 'main', { workspaceFiles });
    vfs.writeFileSync('/workspace/config.js', 'const mode = "main";\n');
    workspaceFiles['config.js'] = 'const mode = "main";\n';
    scm.stageFile(gs, 'config.js', workspaceFiles['config.js']);
    const mainHash = scm.commitChanges(gs, 'main commit');
    scm.saveBranchTip(gs, 'main');

    // Start conflicted merge
    const mergeRes = scm.mergeBranch(sh, 'feature', workspaceFiles);
    assert.equal(mergeRes.ok, false);
    assert.deepEqual(mergeRes.conflicts, ['config.js']);
    assert.equal(gs.mergeHead, featureHash);
    assert.equal(gs.mergeSource, 'feature');
    assert.ok(gs.mergePreState);

    // Abort via shell `git merge --abort`
    const abortRes = await sh.execute('git merge --abort');
    assert.equal(abortRes.code, 0);
    assert.equal(gs.mergeHead, null);
    assert.equal(gs.mergeSource, null);
    assert.equal(gs.mergePreState, null);
    assert.equal(vfs.readFileSync('/workspace/config.js', 'utf8'), 'const mode = "main";\n');
    assert.equal(vfs.existsSync('/workspace/feat-only.js'), false);

    // Aborting again fails cleanly
    const abortAgain = await sh.execute('git merge --abort');
    assert.equal(abortAgain.code, 1);

    // Re-run merge, resolve conflict, and commit via commitChanges
    workspaceFiles['config.js'] = 'const mode = "main";\n';
    delete workspaceFiles['feat-only.js'];
    const mergeRes2 = scm.mergeBranch(sh, 'feature', workspaceFiles);
    assert.equal(mergeRes2.ok, false);
    assert.equal(gs.mergeHead, featureHash);

    const resolved = 'const mode = "resolved";\n';
    vfs.writeFileSync('/workspace/config.js', resolved);
    workspaceFiles['config.js'] = resolved;
    scm.stageFile(gs, 'config.js', resolved);
    scm.stageFile(gs, 'feat-only.js', 'export const f = 1;\n');
    const mergeCommitHash = scm.commitChanges(gs, "Merge branch 'feature' into main");
    assert.ok(mergeCommitHash);
    assert.equal(gs.mergeHead, null);
    assert.equal(gs.mergeSource, null);
    assert.equal(gs.mergePreState, null);
    assert.deepEqual(gs.commits[0].parents, [mainHash, featureHash]);
  });

  await test('commitChanges amend replaces HEAD in place, preserves parents, and allows message-only amends', () => {
    const { sh } = makeShellWithFiles({ 'a.txt': 'v1\n' });
    scm.initRepository(sh, { snapshotExisting: false });
    const gs = sh.gitState;

    assert.throws(
      () => scm.commitChanges(gs, 'No commits yet', undefined, { amend: true }),
      /Nothing to amend/
    );

    scm.stageFile(gs, 'a.txt', 'v1\n');
    const firstHash = scm.commitChanges(gs, 'Initial commit');
    assert.equal(gs.commits.length, 1);

    scm.stageFile(gs, 'a.txt', 'v2\n');
    const secondHash = scm.commitChanges(gs, 'Typo in mesage');
    assert.equal(gs.commits.length, 2);
    assert.deepEqual(gs.commits[0].parents, [firstHash]);

    // Message-only amend with empty staging area
    const amendedHash = scm.commitChanges(gs, 'Fixed commit message', undefined, { amend: true });
    assert.ok(amendedHash);
    assert.notEqual(amendedHash, secondHash);
    assert.equal(gs.commits.length, 2);
    assert.equal(gs.headCommit, amendedHash);
    assert.equal(gs.commits[0].message, 'Fixed commit message');
    assert.deepEqual(gs.commits[0].parents, [firstHash]);
    assert.equal(gs.commits[0].files['a.txt'], 'v2\n');

    // Amend with additional staged changes
    scm.stageFile(gs, 'a.txt', 'v3\n');
    const amendedWithEdit = scm.commitChanges(gs, 'Fixed commit message + edit', undefined, {
      amend: true
    });
    assert.equal(gs.commits.length, 2);
    assert.equal(gs.headCommit, amendedWithEdit);
    assert.equal(gs.commits[0].files['a.txt'], 'v3\n');
    assert.deepEqual(gs.commits[0].parents, [firstHash]);
  });

  await test('shell git commit --amend -m and --no-edit update HEAD in place without growing commit count', async () => {
    const { vfs, sh } = makeShellWithFiles({ 'app.js': 'const a = 1;\n' });
    scm.initRepository(sh, { snapshotExisting: false });

    // Amend before any commits fails cleanly
    const earlyAmend = await sh.execute('git commit --amend -m "nope"');
    assert.equal(earlyAmend.code, 1);
    assert.match(earlyAmend.stderr, /nothing to amend/i);

    await sh.execute('git add app.js');
    const c1 = await sh.execute('git commit -m "First commit"');
    assert.equal(c1.code, 0);
    assert.equal(sh.gitState.commits.length, 1);
    const firstHash = sh.gitState.headCommit;

    vfs.writeFileSync('/workspace/app.js', 'const a = 2;\n');
    await sh.execute('git add app.js');
    const c2 = await sh.execute('git commit -m "Second comit"');
    assert.equal(c2.code, 0);
    assert.equal(sh.gitState.commits.length, 2);

    // Message-only amend via --amend -m
    const amendMsg = await sh.execute('git commit --amend -m "Second commit"');
    assert.equal(amendMsg.code, 0);
    assert.equal(sh.gitState.commits.length, 2);
    assert.equal(sh.gitState.commits[0].message, 'Second commit');
    assert.deepEqual(sh.gitState.commits[0].parents, [firstHash]);

    // Staged edit amend via --amend --no-edit
    vfs.writeFileSync('/workspace/app.js', 'const a = 3;\n');
    await sh.execute('git add app.js');
    const amendNoEdit = await sh.execute('git commit --amend --no-edit');
    assert.equal(amendNoEdit.code, 0);
    assert.equal(sh.gitState.commits.length, 2);
    assert.equal(sh.gitState.commits[0].message, 'Second commit');
    assert.equal(sh.gitState.headFiles['app.js'], 'const a = 3;\n');
    assert.deepEqual(sh.gitState.commits[0].parents, [firstHash]);
  });

  await test('workbench SCM amend, undo, blame caching/skipping, and history pagination/filter work end-to-end', () => {
    const { doc } = require('./helpers/mock-dom.js');
    const { loadCodeLab } = require('./helpers/load.js');
    const root = doc.createElement('div');
    doc.body.appendChild(root);
    try {
      const { CodeLabWorkbench } = loadCodeLab();

      let decorationSets = 0;
      let lastDecorations = [];
      let cursorListener = null;
      const fakeEditor = {
        getValue: () => '',
        setValue: () => {},
        getModel: () => ({ getVersionId: () => 1, getLineMaxColumn: () => 20 }),
        setModel: () => {},
        getPosition: () => ({ lineNumber: 1, column: 1 }),
        onDidChangeCursorPosition: (fn) => {
          cursorListener = fn;
        },
        createDecorationsCollection: (initial) => {
          decorationSets++;
          lastDecorations = initial || [];
          return {
            set: (next) => {
              decorationSets++;
              lastDecorations = next || [];
            },
            clear: () => {
              lastDecorations = [];
            }
          };
        }
      };

      const wb = new CodeLabWorkbench(root, {
        lang: 'js',
        files: { 'main.js': 'const x = 1;\nconst y = 2;\n' },
        persist: false
      });
      wb.editor = fakeEditor;
      wb.monaco = {
        Range: function Range(sl, sc, el, ec) {
          this.startLineNumber = sl;
          this.startColumn = sc;
          this.endLineNumber = el;
          this.endColumn = ec;
        }
      };
      scm.initRepository(wb.shell, { snapshotExisting: false });
      wb.openScmView();

      // With 0 commits: Amend and Undo buttons are disabled
      assert.equal(root.querySelector('#cl-scm-amend-btn').disabled, true);
      assert.equal(root.querySelector('#cl-scm-undo-commit-btn').disabled, true);

      // First commit
      wb.stageAllGitFiles();
      const h1 = wb.commitGitChanges('Initial commit');
      assert.ok(h1);
      wb._renderScmSidebar();
      assert.equal(root.querySelector('#cl-scm-amend-btn').disabled, false);
      assert.equal(root.querySelector('#cl-scm-undo-commit-btn').disabled, true);

      // Second commit
      wb.setFile('main.js', 'const x = 1;\nconst y = 20;\n');
      wb.stageAllGitFiles();
      const h2 = wb.commitGitChanges('Update y value');
      assert.ok(h2);
      wb._renderScmSidebar();
      assert.equal(root.querySelector('#cl-scm-undo-commit-btn').disabled, false);

      // Conflict marker guardrail blocks amend
      const conflictedText = '<<<<<<< HEAD\nconst y = 20;\n=======\nconst y = 30;\n>>>>>>> feat\n';
      wb.setFile('main.js', conflictedText);
      scm.stageFile(wb._getGitState(), 'main.js', conflictedText);
      assert.equal(wb.commitGitChanges('Should block', { amend: true }), null);

      // Clean edit + amend updates HEAD without growing commit count
      wb.unstageAllGitFiles();
      wb.setFile('main.js', 'const x = 1;\nconst y = 25;\n');
      wb.stageAllGitFiles();
      const h2Amended = wb.commitGitChanges('Update y to 25', { amend: true });
      assert.ok(h2Amended);
      assert.equal(wb._getGitState().commits.length, 2);
      assert.equal(wb._getGitState().commits[0].message, 'Update y to 25');

      // Undo Last Commit resets to HEAD~1 softly, keeps staged changes, restores message
      const undoRes = wb.undoLastGitCommit();
      assert.equal(undoRes.ok, true);
      assert.equal(wb._getGitState().commits.length, 1);
      assert.equal(wb._getGitState().headCommit, h1);
      assert.equal(
        wb.getGitStatus().some((e) => e.path === 'main.js' && e.staged),
        true
      );
      const commitInput = root.querySelector('#cl-scm-commit-input');
      assert.equal(commitInput.value, 'Update y to 25');

      // Re-commit and verify Git Blame toggle, inline decoration, Status Bar, and cache reuse
      wb.commitGitChanges('Update y to 25');
      wb.activeFile = 'main.js';
      wb.cursorPos = { lineNumber: 2, column: 1, ln: 2, col: 1 };
      assert.equal(wb.toggleGitBlame(true), true);
      const blameText = root.querySelector('#cl-status-git-blame-text').textContent;
      assert.match(blameText, /CodeLab Developer/);
      assert.equal(lastDecorations.length, 1);
      assert.match(lastDecorations[0].options.after.content, /Update y to 25/);

      // Cursor movement reads from cache without recomputing blameFile
      const cachedBefore = wb._gitBlameCache;
      wb.cursorPos = { lineNumber: 1, column: 1, ln: 1, col: 1 };
      wb._updateEditorGitBlame();
      assert.equal(wb._gitBlameCache, cachedBefore);
      assert.match(lastDecorations[0].options.after.content, /Initial commit/);

      // Untracked files and special tabs skip blame computation
      wb.setFile('untracked.js', 'console.log(1);\n');
      assert.equal(wb._getCachedFileBlame('untracked.js'), null);
      assert.equal(wb._getCachedFileBlame('__settings__'), null);
      assert.equal(wb._getCachedFileBlame('__welcome__'), null);

      // Pagination & History search beyond 10 commits
      for (let i = 1; i <= 12; i++) {
        wb.setFile('main.js', `const x = ${i};\n`);
        wb.stageAllGitFiles();
        wb.commitGitChanges(`Milestone commit #${i}`);
      }
      wb._renderScmSidebar();
      assert.equal(root.querySelectorAll('.codelab-scm-commit-item').length, 10);
      assert.ok(root.querySelector('#cl-scm-history-load-more'));

      wb._scmHistoryLimit += 10;
      wb._renderScmSidebar();
      assert.equal(root.querySelectorAll('.codelab-scm-commit-item').length, 14);
      assert.equal(root.querySelector('#cl-scm-history-load-more'), null);

      // Filter by message, hash, and author
      const targetCommit = wb
        ._getGitState()
        .commits.find((c) => c.message === 'Milestone commit #3');
      wb._scmHistoryQuery = 'Milestone commit #3';
      wb._renderScmSidebar();
      assert.equal(root.querySelectorAll('.codelab-scm-commit-item').length, 1);

      wb._scmHistoryQuery = targetCommit.hash.slice(0, 5);
      wb._renderScmSidebar();
      assert.equal(root.querySelectorAll('.codelab-scm-commit-item').length, 1);

      wb._scmHistoryQuery = 'CodeLab Developer';
      wb._renderScmSidebar();
      assert.equal(root.querySelectorAll('.codelab-scm-commit-item').length, 14);

      wb.destroy();
      assert.equal(cursorListener !== null || decorationSets >= 1, true);
    } finally {
      if (root.parentNode) root.parentNode.removeChild(root);
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
