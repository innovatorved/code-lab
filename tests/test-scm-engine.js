#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Git SCM Engine Verification Suite
 * Covers R4: Interactive Source Control, status, staging, unstaging, commits.
 * Follows 4-Tier Opaque-Box Methodology:
 *   - Tier 1: Feature Coverage (computeGitStatus, stageFile, unstageFile, commitChanges)
 *   - Tier 2: Boundary & Corner Cases (empty commits, nothing staged, non-existent files)
 *   - Tier 3: Cross-Feature Interactions (VFS file edits through commit lifecycle)
 *   - Tier 4: Real-World Scenarios (complete feature branch development workflow)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { getScmEngine } = require('./helpers/modules.js');
const { runtime, shell: shellBundle } = require('./helpers/load.js');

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

// ── In-Memory Reference Git SCM Controller ────────────────────────────────────
// Conforms to SCM interface in PROJECT.md
function createReferenceGitState(initialFiles = {}) {
  const headFiles = { ...initialFiles };
  return {
    branch: 'main',
    headCommit: 'init-commit-hash-001',
    headFiles,
    staged: new Map(), // relativePath -> content
    commits: [
      {
        hash: 'init-commit-hash-001',
        message: 'Initial commit',
        timestamp: Date.now() - 10000,
        files: { ...initialFiles }
      }
    ]
  };
}

function referenceComputeGitStatus(vfsFiles, repoRoot, gitState) {
  const untracked = [];
  const modified = [];
  const deleted = [];
  const staged = [];

  const headFiles = gitState.headFiles || {};
  const currentStaged = gitState.staged || new Map();

  // Find staged
  for (const [path, content] of currentStaged.entries()) {
    const isNew = !(path in headFiles);
    staged.push({
      path,
      status: isNew ? 'added' : 'modified',
      staged: true
    });
  }

  // Check working tree against staged / HEAD
  for (const [filePath, content] of Object.entries(vfsFiles)) {
    if (currentStaged.has(filePath)) {
      if (currentStaged.get(filePath) !== content) {
        modified.push({ path: filePath, status: 'modified', staged: false });
      }
    } else if (filePath in headFiles) {
      if (headFiles[filePath] !== content) {
        modified.push({ path: filePath, status: 'modified', staged: false });
      }
    } else {
      untracked.push({ path: filePath, status: 'untracked', staged: false });
    }
  }

  // Check for deleted
  for (const filePath of Object.keys(headFiles)) {
    if (!(filePath in vfsFiles) && !currentStaged.has(filePath)) {
      deleted.push({ path: filePath, status: 'deleted', staged: false });
    }
  }

  const isClean =
    untracked.length === 0 && modified.length === 0 && deleted.length === 0 && staged.length === 0;

  return {
    branch: gitState.branch,
    headCommit: gitState.headCommit,
    untracked,
    modified,
    deleted,
    staged,
    isClean
  };
}

function referenceStageFile(gitState, relativePath, currentContent) {
  if (!gitState.staged) gitState.staged = new Map();
  gitState.staged.set(relativePath, currentContent);
}

function referenceUnstageFile(gitState, relativePath) {
  if (gitState.staged) {
    gitState.staged.delete(relativePath);
  }
}

function referenceCommitChanges(gitState, message) {
  if (!message || !message.trim()) {
    throw new Error('Commit message cannot be empty');
  }
  if (!gitState.staged || gitState.staged.size === 0) {
    throw new Error('Nothing to commit (staging area is empty)');
  }

  const newHeadFiles = { ...gitState.headFiles };
  for (const [path, content] of gitState.staged.entries()) {
    if (content === null) {
      delete newHeadFiles[path];
    } else {
      newHeadFiles[path] = content;
    }
  }

  const commitHash = `commit-${Math.random().toString(36).slice(2, 9)}`;
  const commit = {
    hash: commitHash,
    message: message.trim(),
    timestamp: Date.now(),
    files: newHeadFiles
  };

  gitState.commits.push(commit);
  gitState.headCommit = commitHash;
  gitState.headFiles = newHeadFiles;
  gitState.staged.clear();

  return commitHash;
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Git SCM Engine Verification Suite (R4: Source Control)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  const scmMod = getScmEngine();
  const computeGitStatus =
    scmMod && scmMod.computeGitStatus ? scmMod.computeGitStatus : referenceComputeGitStatus;
  const stageFile = scmMod && scmMod.stageFile ? scmMod.stageFile : referenceStageFile;
  const unstageFile = scmMod && scmMod.unstageFile ? scmMod.unstageFile : referenceUnstageFile;
  const commitChanges =
    scmMod && scmMod.commitChanges ? scmMod.commitChanges : referenceCommitChanges;

  // ── Tier 1: Feature Coverage ──────────────────────────────────────────────
  console.log('── Tier 1: Feature Coverage ──');

  await test('T1.1: computeGitStatus reports isClean: true when VFS matches HEAD', async () => {
    const gitState = createReferenceGitState({
      'index.js': 'console.log("hello");',
      'README.md': '# Project'
    });
    const vfs = {
      'index.js': 'console.log("hello");',
      'README.md': '# Project'
    };

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.isClean, true);
    assert.equal(status.untracked.length, 0);
    assert.equal(status.modified.length, 0);
    assert.equal(status.staged.length, 0);
  });

  await test('T1.2: Detects untracked new files created in VFS', async () => {
    const gitState = createReferenceGitState({ 'index.js': 'console.log("hello");' });
    const vfs = {
      'index.js': 'console.log("hello");',
      'new-file.ts': 'export const x = 1;'
    };

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.isClean, false);
    assert.equal(status.untracked.length, 1);
    assert.equal(status.untracked[0].path, 'new-file.ts');
  });

  await test('T1.3: Detects modified unstaged files when content changes', async () => {
    const gitState = createReferenceGitState({ 'index.js': 'console.log("hello");' });
    const vfs = { 'index.js': 'console.log("hello world v2");' };

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.modified.length, 1);
    assert.equal(status.modified[0].path, 'index.js');
  });

  await test('T1.4: stageFile moves file into staged collection', async () => {
    const gitState = createReferenceGitState({ 'index.js': 'console.log("hello");' });
    const vfs = { 'index.js': 'console.log("hello v2");' };

    stageFile(gitState, 'index.js', vfs['index.js']);
    const status = computeGitStatus(vfs, '/workspace', gitState);

    assert.equal(status.staged.length, 1);
    assert.equal(status.staged[0].path, 'index.js');
    assert.equal(status.modified.length, 0);
  });

  await test('T1.5: unstageFile moves file out of staged collection', async () => {
    const gitState = createReferenceGitState({ 'index.js': 'console.log("hello");' });
    const vfs = { 'index.js': 'console.log("hello v2");' };

    stageFile(gitState, 'index.js', vfs['index.js']);
    unstageFile(gitState, 'index.js');

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.staged.length, 0);
    assert.equal(status.modified.length, 1);
  });

  await test('T1.6: commitChanges creates commit, advances HEAD, and clears staging', async () => {
    const gitState = createReferenceGitState({ 'index.js': 'console.log("hello");' });
    const vfs = { 'index.js': 'console.log("hello v2");' };

    stageFile(gitState, 'index.js', vfs['index.js']);
    const hash = commitChanges(gitState, 'feat: update index');

    assert.ok(hash);
    assert.equal(gitState.headCommit, hash);
    assert.equal(gitState.staged.size, 0);

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.isClean, true);
  });

  // ── Tier 2: Boundary & Corner Cases ───────────────────────────────────────
  console.log('── Tier 2: Boundary & Corner Cases ──');

  await test('T2.1: Committing with empty message throws error', async () => {
    const gitState = createReferenceGitState({ 'a.js': '1' });
    stageFile(gitState, 'a.js', '2');

    let threw = false;
    try {
      commitChanges(gitState, '');
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('empty'));
    }
    assert.ok(threw, 'Empty commit message must be rejected');
  });

  await test('T2.2: Committing with nothing staged throws error', async () => {
    const gitState = createReferenceGitState({ 'a.js': '1' });

    let threw = false;
    try {
      commitChanges(gitState, 'feat: empty stage');
    } catch (err) {
      threw = true;
      assert.ok(err.message.includes('Nothing to commit') || err.message.includes('empty'));
    }
    assert.ok(threw, 'Commit with nothing staged must be rejected');
  });

  await test('T2.3: Deleted file in working tree is detected', async () => {
    const gitState = createReferenceGitState({
      'index.js': 'code',
      'to-delete.js': 'legacy'
    });
    const vfs = { 'index.js': 'code' }; // to-delete.js removed

    const status = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status.deleted.length, 1);
    assert.equal(status.deleted[0].path, 'to-delete.js');
  });

  // ── Tier 3: Cross-Feature Interactions ───────────────────────────────────
  console.log('── Tier 3: Cross-Feature Interactions ──');

  await test('T3.1: Partial staging: stage file A while leaving file B unstaged', async () => {
    const gitState = createReferenceGitState({
      'fileA.js': 'original A',
      'fileB.js': 'original B'
    });
    const vfs = {
      'fileA.js': 'modified A',
      'fileB.js': 'modified B'
    };

    // Stage only fileA
    stageFile(gitState, 'fileA.js', vfs['fileA.js']);

    const status1 = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status1.staged.length, 1);
    assert.equal(status1.staged[0].path, 'fileA.js');
    assert.equal(status1.modified.length, 1);
    assert.equal(status1.modified[0].path, 'fileB.js');

    // Commit fileA
    commitChanges(gitState, 'fix: update file A only');

    // fileB should STILL be unstaged modified
    const status2 = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(status2.staged.length, 0);
    assert.equal(status2.modified.length, 1);
    assert.equal(status2.modified[0].path, 'fileB.js');
  });

  // ── Tier 4: Real-World Scenarios ──────────────────────────────────────────
  console.log('── Tier 4: Real-World Scenarios ──');

  await test('T4.1: Complete developer feature commit lifecycle', async () => {
    const gitState = createReferenceGitState({
      'src/app.ts': 'export const app = 1;',
      'package.json': '{"name": "test"}'
    });

    const vfs = {
      'src/app.ts': 'export const app = 2;',
      'src/feature.ts': 'export const newFeature = () => true;',
      'package.json': '{"name": "test", "version": "1.1.0"}'
    };

    // 1. Initial status: 1 modified, 1 untracked, 1 modified
    const s1 = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(s1.modified.length, 2);
    assert.equal(s1.untracked.length, 1);

    // 2. Stage all
    stageFile(gitState, 'src/app.ts', vfs['src/app.ts']);
    stageFile(gitState, 'src/feature.ts', vfs['src/feature.ts']);
    stageFile(gitState, 'package.json', vfs['package.json']);

    const s2 = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(s2.staged.length, 3);
    assert.equal(s2.modified.length, 0);
    assert.equal(s2.untracked.length, 0);

    // 3. Commit
    const hash = commitChanges(gitState, 'feat: implement newFeature with version bump');
    assert.ok(hash);

    // 4. Verify clean state
    const s3 = computeGitStatus(vfs, '/workspace', gitState);
    assert.equal(s3.isClean, true);
    assert.equal(gitState.commits.length, 2);
  });

  // ── Tier 5: Myers Diff Correctness & Performance Benchmark ──────────────────
  console.log('── Tier 5: Myers Diff Correctness & Performance ──');

  assert.ok(
    scmMod && typeof scmMod.computeMyersDiffOps === 'function',
    'Expected computeMyersDiffOps to be exported by SCM engine'
  );
  const { computeMyersDiffOps, computeUnifiedHunkDiff, computeGitGutterChanges } = scmMod;

  await test('T5.1: computeMyersDiffOps handles empty files (both empty, old empty, new empty)', async () => {
    assert.deepEqual(computeMyersDiffOps('', ''), []);

    assert.deepEqual(computeMyersDiffOps('', 'alpha\nbeta\n'), [
      { type: 'added', line: 'alpha', newLineNumber: 1 },
      { type: 'added', line: 'beta', newLineNumber: 2 }
    ]);

    assert.deepEqual(computeMyersDiffOps('alpha\nbeta\n', ''), [
      { type: 'removed', line: 'alpha', oldLineNumber: 1 },
      { type: 'removed', line: 'beta', oldLineNumber: 2 }
    ]);
  });

  await test('T5.2: computeMyersDiffOps handles identical files with 1-based common line numbers', async () => {
    const text = 'line1\nline2\nline3\n';
    assert.deepEqual(computeMyersDiffOps(text, text), [
      { type: 'common', line: 'line1', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'common', line: 'line2', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'common', line: 'line3', oldLineNumber: 3, newLineNumber: 3 }
    ]);

    assert.deepEqual(computeMyersDiffOps('\n', '\n'), [
      { type: 'common', line: '', oldLineNumber: 1, newLineNumber: 1 }
    ]);
  });

  await test('T5.3: computeMyersDiffOps handles prefix-only edits preserving suffix line numbers', async () => {
    // Prefix replacement
    assert.deepEqual(computeMyersDiffOps('old1\nold2\nsame1\nsame2\n', 'new1\nsame1\nsame2\n'), [
      { type: 'removed', line: 'old1', oldLineNumber: 1 },
      { type: 'removed', line: 'old2', oldLineNumber: 2 },
      { type: 'added', line: 'new1', newLineNumber: 1 },
      { type: 'common', line: 'same1', oldLineNumber: 3, newLineNumber: 2 },
      { type: 'common', line: 'same2', oldLineNumber: 4, newLineNumber: 3 }
    ]);

    // Pure prefix insertion
    assert.deepEqual(computeMyersDiffOps('same1\nsame2\n', 'inserted\nsame1\nsame2\n'), [
      { type: 'added', line: 'inserted', newLineNumber: 1 },
      { type: 'common', line: 'same1', oldLineNumber: 1, newLineNumber: 2 },
      { type: 'common', line: 'same2', oldLineNumber: 2, newLineNumber: 3 }
    ]);

    // Pure prefix deletion
    assert.deepEqual(computeMyersDiffOps('removed\nsame1\nsame2\n', 'same1\nsame2\n'), [
      { type: 'removed', line: 'removed', oldLineNumber: 1 },
      { type: 'common', line: 'same1', oldLineNumber: 2, newLineNumber: 1 },
      { type: 'common', line: 'same2', oldLineNumber: 3, newLineNumber: 2 }
    ]);
  });

  await test('T5.4: computeMyersDiffOps handles suffix-only edits preserving prefix line numbers', async () => {
    // Suffix replacement
    assert.deepEqual(
      computeMyersDiffOps('same1\nsame2\noldEnd\n', 'same1\nsame2\nnewEnd1\nnewEnd2\n'),
      [
        { type: 'common', line: 'same1', oldLineNumber: 1, newLineNumber: 1 },
        { type: 'common', line: 'same2', oldLineNumber: 2, newLineNumber: 2 },
        { type: 'removed', line: 'oldEnd', oldLineNumber: 3 },
        { type: 'added', line: 'newEnd1', newLineNumber: 3 },
        { type: 'added', line: 'newEnd2', newLineNumber: 4 }
      ]
    );

    // Pure suffix insertion
    assert.deepEqual(computeMyersDiffOps('same1\nsame2\n', 'same1\nsame2\nappended\n'), [
      { type: 'common', line: 'same1', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'common', line: 'same2', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'added', line: 'appended', newLineNumber: 3 }
    ]);

    // Pure suffix deletion
    assert.deepEqual(computeMyersDiffOps('same1\nsame2\ntrailing\n', 'same1\nsame2\n'), [
      { type: 'common', line: 'same1', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'common', line: 'same2', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'removed', line: 'trailing', oldLineNumber: 3 }
    ]);
  });

  await test('T5.5: computeMyersDiffOps handles middle-only edits (insert, delete, replace)', async () => {
    // Pure middle insertion
    assert.deepEqual(computeMyersDiffOps('a\nd\n', 'a\nb\nc\nd\n'), [
      { type: 'common', line: 'a', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'added', line: 'b', newLineNumber: 2 },
      { type: 'added', line: 'c', newLineNumber: 3 },
      { type: 'common', line: 'd', oldLineNumber: 2, newLineNumber: 4 }
    ]);

    // Pure middle deletion
    assert.deepEqual(computeMyersDiffOps('a\nb\nc\nd\n', 'a\nd\n'), [
      { type: 'common', line: 'a', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'removed', line: 'b', oldLineNumber: 2 },
      { type: 'removed', line: 'c', oldLineNumber: 3 },
      { type: 'common', line: 'd', oldLineNumber: 4, newLineNumber: 2 }
    ]);

    // Middle replacement with internal common line
    assert.deepEqual(computeMyersDiffOps('h1\na\nmid\nb\nf1\n', 'h1\nA\nmid\nB\nf1\n'), [
      { type: 'common', line: 'h1', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'removed', line: 'a', oldLineNumber: 2 },
      { type: 'added', line: 'A', newLineNumber: 2 },
      { type: 'common', line: 'mid', oldLineNumber: 3, newLineNumber: 3 },
      { type: 'removed', line: 'b', oldLineNumber: 4 },
      { type: 'added', line: 'B', newLineNumber: 4 },
      { type: 'common', line: 'f1', oldLineNumber: 5, newLineNumber: 5 }
    ]);
  });

  await test('T5.6: computeMyersDiffOps handles CRLF endings and trailing newlines', async () => {
    const oldCrlf = 'one\r\ntwo\r\nthree\r\n';
    const newCrlf = 'one\r\nTWO\r\nthree\r\n';
    assert.deepEqual(computeMyersDiffOps(oldCrlf, newCrlf), [
      { type: 'common', line: 'one', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'removed', line: 'two', oldLineNumber: 2 },
      { type: 'added', line: 'TWO', newLineNumber: 2 },
      { type: 'common', line: 'three', oldLineNumber: 3, newLineNumber: 3 }
    ]);

    // Mixed CRLF vs LF with identical normalized content
    assert.deepEqual(computeMyersDiffOps('x\r\ny\r\n', 'x\ny\n'), [
      { type: 'common', line: 'x', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'common', line: 'y', oldLineNumber: 2, newLineNumber: 2 }
    ]);

    // Without trailing newline
    assert.deepEqual(computeMyersDiffOps('x\r\ny', 'x\ny\nz'), [
      { type: 'common', line: 'x', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'common', line: 'y', oldLineNumber: 2, newLineNumber: 2 },
      { type: 'added', line: 'z', newLineNumber: 3 }
    ]);
  });

  await test('T5.7: computeMyersDiffOps handles full rewrites with no shared prefix or suffix', async () => {
    assert.deepEqual(computeMyersDiffOps('oldA\noldB\n', 'newX\nnewY\nnewZ\n'), [
      { type: 'removed', line: 'oldA', oldLineNumber: 1 },
      { type: 'removed', line: 'oldB', oldLineNumber: 2 },
      { type: 'added', line: 'newX', newLineNumber: 1 },
      { type: 'added', line: 'newY', newLineNumber: 2 },
      { type: 'added', line: 'newZ', newLineNumber: 3 }
    ]);
  });

  await test('T5.8: computeUnifiedHunkDiff and computeGitGutterChanges preserve exact output', async () => {
    const oldDoc = 'l1\nl2\nl3\nl4\nl5\n';
    const newDoc = 'l1\nl2\nL3\nl4\nl5\nl6\n';

    const hunk = computeUnifiedHunkDiff('a/file.txt', 'b/file.txt', oldDoc, newDoc, 1);
    assert.ok(hunk.includes('--- a/file.txt\n+++ b/file.txt\n'));
    assert.ok(hunk.includes('@@ -2,4 +2,5 @@\n'));
    assert.ok(hunk.includes('-l3\n+L3\n'));
    assert.ok(hunk.includes('+l6\n'));

    const gutter = computeGitGutterChanges(oldDoc, newDoc);
    assert.deepEqual(gutter, [
      { line: 3, endLine: 3, kind: 'modified' },
      { line: 6, endLine: 6, kind: 'added' }
    ]);
  });

  await test('T5.9: computeMyersDiffOps performance & heap benchmark vs commit ebf3d46 baseline', async () => {
    const buildFile = (count, mutateEvery, tag) => {
      const lines = new Array(count);
      for (let i = 0; i < count; i++) {
        lines[i] =
          mutateEvery > 0 && i % mutateEvery === 0
            ? `line_${i}_${tag}`
            : `line_${i}_shared_content_payload`;
      }
      return lines.join('\n') + '\n';
    };

    const verifyReconstruct = (oldText, newText, ops) => {
      const reconOld =
        ops
          .filter((op) => op.type !== 'added')
          .map((op) => op.line)
          .join('\n') + '\n';
      const reconNew =
        ops
          .filter((op) => op.type !== 'removed')
          .map((op) => op.line)
          .join('\n') + '\n';
      assert.equal(reconOld, oldText);
      assert.equal(reconNew, newText);
    };

    // Scenario 1: 2,000-line file with 25% edit (baseline ebf3d46: 52.71 ms, +31.79 MB heap)
    const old2k = buildFile(2000, 0, 'a');
    const new2k = buildFile(2000, 4, 'b');
    const heapBefore2k = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const ops2k = computeMyersDiffOps(old2k, new2k);
    const ms2k = performance.now() - t0;
    const heapDelta2kMb = Math.max(
      0,
      (process.memoryUsage().heapUsed - heapBefore2k) / (1024 * 1024)
    );
    verifyReconstruct(old2k, new2k, ops2k);

    // Scenario 2: 3,000-line file with 50% edit (baseline ebf3d46: 183.89 ms diff, 211.13 ms gutter)
    const old3k = buildFile(3000, 0, 'a');
    const new3k = buildFile(3000, 2, 'b');
    const t1 = performance.now();
    const ops3k = computeMyersDiffOps(old3k, new3k);
    const ms3k = performance.now() - t1;
    verifyReconstruct(old3k, new3k, ops3k);

    const t2 = performance.now();
    const gutter3k = computeGitGutterChanges(old3k, new3k);
    const msGutter3k = performance.now() - t2;
    assert.ok(gutter3k.length > 0);

    // Scenario 3: 2,000-line file with 1 middle-line edit (prefix/suffix fast path)
    const linesSingle = old2k.split('\n');
    linesSingle[1000] = 'line_1000_single_edit';
    const newSingle = linesSingle.join('\n');
    const t3 = performance.now();
    const opsSingle = computeMyersDiffOps(old2k, newSingle);
    const msSingle = performance.now() - t3;
    verifyReconstruct(old2k, newSingle, opsSingle);

    console.log(
      `    [bench] 2k/25%: ${ms2k.toFixed(2)} ms (+${heapDelta2kMb.toFixed(2)} MB) [ebf3d46 baseline: 52.71 ms, +31.79 MB]`
    );
    console.log(
      `    [bench] 3k/50%: diff=${ms3k.toFixed(2)} ms, gutter=${msGutter3k.toFixed(2)} ms [ebf3d46 baseline: 183.89 ms / 211.13 ms]`
    );
    console.log(`    [bench] 2k/1-line edit: ${msSingle.toFixed(2)} ms`);

    assert.ok(
      msSingle < 100,
      `Expected 2k 1-line edit to be fast (<100ms), got ${msSingle.toFixed(2)}ms`
    );
    assert.ok(
      ms2k < 1000,
      `Expected 2k/25% diff to stay well under 1000ms, got ${ms2k.toFixed(2)}ms`
    );
    assert.ok(
      ms3k < 2000,
      `Expected 3k/50% diff to stay well under 2000ms, got ${ms3k.toFixed(2)}ms`
    );
  });

  await test('T4.2: checkoutBranch syncs options.workspaceFiles and preserves dirty edits', async () => {
    assert.ok(
      scmMod && typeof scmMod.checkoutBranch === 'function',
      'scmMod.checkoutBranch must exist'
    );
    const workspaceFiles = {
      'index.js': 'console.log("main");',
      'shared.js': 'export const v = 1;'
    };
    const gitState = createReferenceGitState(workspaceFiles);
    gitState.branches = new Set(['main']);
    gitState.branchHeads = {
      main: {
        headCommit: gitState.headCommit,
        headFiles: { ...workspaceFiles },
        commits: gitState.commits.slice()
      }
    };

    // Create and switch to feature branch
    const createRes = scmMod.checkoutBranch(gitState, 'feature', { create: true, workspaceFiles });
    assert.equal(createRes.ok, true);
    assert.equal(gitState.branch, 'feature');

    // Modify index.js and add feature.js, then commit on feature
    workspaceFiles['index.js'] = 'console.log("feature");';
    workspaceFiles['feature.js'] = 'export const feat = true;';
    stageFile(gitState, 'index.js', workspaceFiles['index.js']);
    stageFile(gitState, 'feature.js', workspaceFiles['feature.js']);
    const featHash = commitChanges(gitState, 'feat: add feature.js');
    assert.ok(featHash);

    // Dirty edit to shared.js (unstaged) should carry over across non-forced switch
    workspaceFiles['shared.js'] = 'export const v = 999;';

    // Switch back to main
    const backRes = scmMod.checkoutBranch(gitState, 'main', { workspaceFiles });
    assert.equal(backRes.ok, true);
    assert.equal(gitState.branch, 'main');
    assert.equal(
      workspaceFiles['index.js'],
      'console.log("main");',
      'Clean tracked file should sync to main'
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(workspaceFiles, 'feature.js'),
      false,
      'Feature-only file should be removed on main'
    );
    assert.equal(
      workspaceFiles['shared.js'],
      'export const v = 999;',
      'Dirty working-tree edit must carry over'
    );

    // Clean shared.js and switch back to feature
    workspaceFiles['shared.js'] = 'export const v = 1;';
    const fwdRes = scmMod.checkoutBranch(gitState, 'feature', { workspaceFiles });
    assert.equal(fwdRes.ok, true);
    assert.equal(workspaceFiles['index.js'], 'console.log("feature");');
    assert.equal(workspaceFiles['feature.js'], 'export const feat = true;');
    const st = computeGitStatus(workspaceFiles, '/workspace', gitState);
    assert.equal(
      st.isClean,
      true,
      'Working tree should remain clean after switching back to feature'
    );
  });

  await test('T4.3: checkoutBranch falls back to legacy tip.headSnapshot without wiping HEAD', async () => {
    assert.ok(
      scmMod && typeof scmMod.checkoutBranch === 'function',
      'scmMod.checkoutBranch must exist'
    );
    const workspaceFiles = { 'app.js': 'const branch = "main";' };
    const gitState = createReferenceGitState(workspaceFiles);
    gitState.branches = new Set(['main', 'legacy']);
    gitState.branchHeads = {
      main: {
        headCommit: gitState.headCommit,
        headFiles: { 'app.js': 'const branch = "main";' },
        commits: gitState.commits.slice()
      },
      // Legacy saved tip containing only headSnapshot (no headFiles)
      legacy: {
        headCommit: 'legacy-hash-001',
        headSnapshot: { 'app.js': 'const branch = "legacy";', 'legacy.txt': 'ok' },
        commits: [{ hash: 'legacy-hash-001', message: 'legacy commit', timestamp: Date.now() }]
      }
    };

    const res = scmMod.checkoutBranch(gitState, 'legacy', { workspaceFiles });
    assert.equal(res.ok, true);
    assert.equal(gitState.branch, 'legacy');
    assert.equal(workspaceFiles['app.js'], 'const branch = "legacy";');
    assert.equal(workspaceFiles['legacy.txt'], 'ok');
    assert.deepEqual(gitState.headFiles, {
      'app.js': 'const branch = "legacy";',
      'legacy.txt': 'ok'
    });
    const st = computeGitStatus(workspaceFiles, '/workspace', gitState);
    assert.equal(
      st.isClean,
      true,
      'Legacy headSnapshot fallback must not wipe HEAD or mark files untracked'
    );
  });

  // ── Tier 6: Typed SCM Contract, --no-ff, Line-Level 3-Way Merge & CLI Git ──
  console.log('── Tier 6: Typed SCM Contract, 3-Way Merge & CLI Git ──');

  await test('T6.1: CLI git merge fast-forward prints Updating <old>..<new> and Fast-forward', async () => {
    const vfs = runtime.createVirtualFs({
      '/workspace/app.js': 'const v = 1;\n'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });
    const oldHead = sh.gitState.headCommit;

    let res = await sh.execute('git checkout -b feature');
    assert.equal(res.code, 0);

    vfs.writeFileSync('/workspace/app.js', 'const v = 2;\n');
    vfs.writeFileSync('/workspace/feature.js', 'export const f = true;\n');
    assert.equal((await sh.execute('git add .')).code, 0);
    assert.equal((await sh.execute('git commit -m "feat: add feature"')).code, 0);
    const featureHead = sh.gitState.headCommit;
    assert.notEqual(featureHead, oldHead);

    assert.equal((await sh.execute('git checkout main')).code, 0);
    assert.equal(sh.gitState.headCommit, oldHead);

    const mergeRes = await sh.execute('git merge feature');
    assert.equal(mergeRes.code, 0);
    assert.ok(
      !mergeRes.stdout.includes('Already up to date.'),
      `Fast-forward merge must not print Already up to date, got: ${mergeRes.stdout}`
    );
    assert.ok(
      mergeRes.stdout.includes(`Updating ${oldHead}..${featureHead}`),
      `Expected Updating ${oldHead}..${featureHead}, got: ${mergeRes.stdout}`
    );
    assert.ok(
      mergeRes.stdout.includes('Fast-forward'),
      `Expected Fast-forward in output, got: ${mergeRes.stdout}`
    );
    assert.equal(sh.gitState.headCommit, featureHead);
    assert.equal(vfs.readFileSync('/workspace/app.js', 'utf8'), 'const v = 2;\n');
    assert.equal(vfs.readFileSync('/workspace/feature.js', 'utf8'), 'export const f = true;\n');

    // Merging again when already up to date prints "Already up to date."
    const upToDateRes = await sh.execute('git merge feature');
    assert.equal(upToDateRes.code, 0);
    assert.equal(upToDateRes.stdout.trim(), 'Already up to date.');
  });

  await test('T6.2: CLI git merge --no-ff creates two-parent merge commit and prints strategy summary', async () => {
    const vfs = runtime.createVirtualFs({
      '/workspace/index.ts': 'export const x = 1;\n'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });
    const mainHead = sh.gitState.headCommit;

    assert.equal((await sh.execute('git checkout -b feat-noff')).code, 0);
    vfs.writeFileSync('/workspace/index.ts', 'export const x = 2;\n');
    assert.equal((await sh.execute('git add index.ts')).code, 0);
    assert.equal((await sh.execute('git commit -m "feat: bump x"')).code, 0);
    const featHead = sh.gitState.headCommit;

    assert.equal((await sh.execute('git checkout main')).code, 0);
    const mergeRes = await sh.execute('git merge --no-ff feat-noff');
    assert.equal(mergeRes.code, 0);
    assert.ok(
      mergeRes.stdout.includes("Merge made by the 'ort' strategy."),
      `Expected ort strategy summary, got: ${mergeRes.stdout}`
    );
    const mergeCommit = sh.gitState.commits[0];
    assert.notEqual(mergeCommit.hash, featHead, '--no-ff must create a new merge commit');
    assert.deepEqual(
      mergeCommit.parents,
      [mainHead, featHead],
      '--no-ff merge commit must record both parent hashes'
    );
    assert.ok(
      mergeRes.stdout.includes(mergeCommit.hash),
      `Expected merge commit hash in stdout, got: ${mergeRes.stdout}`
    );
    assert.ok(
      mergeRes.stdout.includes(mergeCommit.message),
      `Expected merge commit message in stdout, got: ${mergeRes.stdout}`
    );
    assert.equal(vfs.readFileSync('/workspace/index.ts', 'utf8'), 'export const x = 2;\n');
  });

  await test('T6.3: 3-way line-level merge cleanly combines non-overlapping edits in the same file', async () => {
    const baseText = 'line 1\nline 2\nline 3\nline 4\nline 5\n';
    const vfs = runtime.createVirtualFs({
      '/workspace/shared.txt': baseText,
      '/workspace/crlf.txt': 'a\r\nb\r\nc\r\nd'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });

    // Create feature branch editing line 5 and last line of crlf.txt
    assert.equal((await sh.execute('git checkout -b feature-lines')).code, 0);
    vfs.writeFileSync('/workspace/shared.txt', 'line 1\nline 2\nline 3\nline 4\nLINE FIVE\n');
    vfs.writeFileSync('/workspace/crlf.txt', 'a\r\nb\r\nc\r\nD');
    assert.equal((await sh.execute('git add .')).code, 0);
    assert.equal((await sh.execute('git commit -m "feat: edit bottom lines"')).code, 0);

    // Switch back to main and edit line 1 and first line of crlf.txt
    assert.equal((await sh.execute('git checkout main')).code, 0);
    vfs.writeFileSync('/workspace/shared.txt', 'LINE ONE\nline 2\nline 3\nline 4\nline 5\n');
    vfs.writeFileSync('/workspace/crlf.txt', 'A\r\nb\r\nc\r\nd');
    assert.equal((await sh.execute('git add .')).code, 0);
    assert.equal((await sh.execute('git commit -m "main: edit top lines"')).code, 0);

    const mergeRes = await sh.execute('git merge feature-lines');
    assert.equal(
      mergeRes.code,
      0,
      `Expected clean 3-way merge, got: ${mergeRes.stdout} ${mergeRes.stderr}`
    );
    assert.ok(mergeRes.stdout.includes("Merge made by the 'ort' strategy."));

    const mergedShared = vfs.readFileSync('/workspace/shared.txt', 'utf8');
    assert.equal(mergedShared, 'LINE ONE\nline 2\nline 3\nline 4\nLINE FIVE\n');
    assert.ok(!mergedShared.includes('<<<<<<<'), 'Clean merge must have zero conflict markers');

    const mergedCrlf = vfs.readFileSync('/workspace/crlf.txt', 'utf8');
    assert.equal(mergedCrlf, 'A\nb\nc\nD', 'CRLF normalized and no-trailing-newline preserved');
  });

  await test('T6.4: 3-way line-level merge emits hunk-level conflict markers only around overlapping lines', async () => {
    const baseText = 'header\nkeep-a\ntarget-line\nkeep-b\nfooter\n';
    const vfs = runtime.createVirtualFs({
      '/workspace/conflict.txt': baseText
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });

    assert.equal((await sh.execute('git checkout -b branch-b')).code, 0);
    vfs.writeFileSync('/workspace/conflict.txt', 'header\nkeep-a\ntheirs-change\nkeep-b\nfooter\n');
    assert.equal((await sh.execute('git add conflict.txt')).code, 0);
    assert.equal((await sh.execute('git commit -m "branch-b: edit line 3"')).code, 0);

    assert.equal((await sh.execute('git checkout main')).code, 0);
    vfs.writeFileSync('/workspace/conflict.txt', 'header\nkeep-a\nours-change\nkeep-b\nfooter\n');
    assert.equal((await sh.execute('git add conflict.txt')).code, 0);
    assert.equal((await sh.execute('git commit -m "main: edit line 3"')).code, 0);

    const mergeRes = await sh.execute('git merge branch-b');
    assert.equal(mergeRes.code, 1, 'Conflicting merge must exit with code 1');
    assert.ok(
      mergeRes.stdout.includes('CONFLICT (content): Merge conflict in conflict.txt'),
      `Expected conflicted file listing, got: ${mergeRes.stdout}`
    );

    const conflicted = vfs.readFileSync('/workspace/conflict.txt', 'utf8');
    assert.equal(
      conflicted,
      'header\nkeep-a\n<<<<<<< HEAD\nours-change\n=======\ntheirs-change\n>>>>>>> branch-b\nkeep-b\nfooter\n',
      'Only the conflicting hunk should be wrapped in conflict markers'
    );
  });

  await test('T6.5: CLI git reset --hard <ref> prints HEAD confirmation and git reset <file> unstages cleanly', async () => {
    const vfs = runtime.createVirtualFs({
      '/workspace/src/app.ts': 'export const v = 1;\n',
      '/workspace/src/other.ts': 'export const o = 1;\n'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });
    const firstCommit = sh.gitState.commits[0];

    // Stage two files and test single-file unstage with `git reset src/app.ts`
    vfs.writeFileSync('/workspace/src/app.ts', 'export const v = 2;\n');
    vfs.writeFileSync('/workspace/src/other.ts', 'export const o = 2;\n');
    assert.equal((await sh.execute('git add src/app.ts src/other.ts')).code, 0);
    assert.equal(sh.gitState.staged.has('src/app.ts'), true);
    assert.equal(sh.gitState.staged.has('src/other.ts'), true);

    const unstageRes = await sh.execute('git reset src/app.ts');
    assert.equal(unstageRes.code, 0, `git reset <file> must exit 0, stderr: ${unstageRes.stderr}`);
    assert.equal(sh.gitState.staged.has('src/app.ts'), false, 'src/app.ts must be unstaged');
    assert.equal(sh.gitState.staged.has('src/other.ts'), true, 'src/other.ts must remain staged');

    // Commit and then `git reset --hard HEAD~1`
    assert.equal((await sh.execute('git add src/app.ts')).code, 0);
    assert.equal((await sh.execute('git commit -m "feat: v2"')).code, 0);
    assert.equal(sh.gitState.commits.length, 2);

    const hardRes = await sh.execute('git reset --hard HEAD~1');
    assert.equal(hardRes.code, 0);
    assert.equal(
      hardRes.stdout.trim(),
      `HEAD is now at ${firstCommit.hash} ${firstCommit.message}`,
      `Expected HEAD confirmation message, got: ${hardRes.stdout}`
    );
    assert.equal(vfs.readFileSync('/workspace/src/app.ts', 'utf8'), 'export const v = 1;\n');
  });

  await test('T6.6: CLI git show, git blame, and git checkout -f honor typed SCM contracts', async () => {
    const vfs = runtime.createVirtualFs({
      '/workspace/file.ts': 'const a = 1;\n'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });

    // Create branch and switch back
    assert.equal((await sh.execute('git checkout -b other')).code, 0);
    vfs.writeFileSync('/workspace/file.ts', 'const a = 1;\nconst b = 2;\n');
    assert.equal((await sh.execute('git add file.ts')).code, 0);
    assert.equal((await sh.execute('git commit -m "feat: add b"')).code, 0);

    // git show HEAD returns formatted commit string (not [object Object])
    const showRes = await sh.execute('git show HEAD');
    assert.equal(showRes.code, 0);
    assert.equal(typeof showRes.stdout, 'string');
    assert.ok(
      showRes.stdout.includes('feat: add b'),
      `Expected commit message in git show, got: ${showRes.stdout}`
    );
    assert.ok(
      showRes.stdout.includes('+const b = 2;'),
      `Expected diff line in git show, got: ${showRes.stdout}`
    );

    // git show bad-ref fails with exit code 128
    const badShow = await sh.execute('git show nonexistent-ref');
    assert.equal(badShow.code, 128);
    assert.ok(badShow.stderr.includes('bad object'));

    // git blame file.ts returns formatted blame string (not [object Object])
    const blameRes = await sh.execute('git blame file.ts');
    assert.equal(blameRes.code, 0);
    assert.equal(typeof blameRes.stdout, 'string');
    assert.ok(
      blameRes.stdout.includes('const b = 2;'),
      `Expected file line in git blame, got: ${blameRes.stdout}`
    );

    // Dirty edit + `git checkout -f main` overwrites dirty file (proving { force: true } reaches checkoutBranch)
    vfs.writeFileSync('/workspace/file.ts', 'DIRTY UNSTAGED\n');
    const forceCheckoutRes = await sh.execute('git checkout -f main');
    assert.equal(forceCheckoutRes.code, 0);
    assert.equal(vfs.readFileSync('/workspace/file.ts', 'utf8'), 'const a = 1;\n');
  });

  // ── Tier 7: .gitignore Linear Glob Matching & ReDoS Protection ────────────
  console.log('── Tier 7: .gitignore Linear Glob Matching & ReDoS Protection ──');

  assert.ok(
    scmMod &&
      typeof scmMod.parseGitignoreRules === 'function' &&
      typeof scmMod.isIgnoredByRules === 'function',
    'Expected parseGitignoreRules and isIgnoredByRules to be exported by SCM engine'
  );
  const { parseGitignoreRules, isIgnoredByRules } = scmMod;

  await test('T7.1: .gitignore handles anchored, unanchored, dirOnly, **/, ?, literals, and negation rules', async () => {
    const gitignore = [
      '# Comment line',
      '',
      '*.log',
      '/root-only.txt',
      'dist/',
      '!dist/keep.js',
      '/out/',
      '**/cache/**',
      'src/**/gen.ts',
      'file?.tmp',
      'special[1]+(a).txt'
    ].join('\n');

    const rules = parseGitignoreRules(gitignore);
    assert.ok(rules.length >= 9);

    // Unanchored wildcard matches at root and nested paths
    assert.equal(isIgnoredByRules('debug.log', rules), true);
    assert.equal(isIgnoredByRules('logs/nested/debug.log', rules), true);
    assert.equal(isIgnoredByRules('logs/debug.log.bak', rules), false);

    // Anchored pattern only matches at repository root
    assert.equal(isIgnoredByRules('root-only.txt', rules), true);
    assert.equal(isIgnoredByRules('sub/root-only.txt', rules), false);

    // dirOnly unanchored matches directory itself and nested files, with negation override
    assert.equal(isIgnoredByRules('dist', rules), true);
    assert.equal(isIgnoredByRules('dist/bundle.js', rules), true);
    assert.equal(isIgnoredByRules('packages/a/dist/bundle.js', rules), true);
    assert.equal(isIgnoredByRules('dist/keep.js', rules), false);
    assert.equal(isIgnoredByRules('dist-old/bundle.js', rules), false);

    // dirOnly anchored only matches root directory
    assert.equal(isIgnoredByRules('out', rules), true);
    assert.equal(isIgnoredByRules('out/app.js', rules), true);
    assert.equal(isIgnoredByRules('sub/out/app.js', rules), false);

    // Globstar rules
    assert.equal(isIgnoredByRules('cache/item.json', rules), true);
    assert.equal(isIgnoredByRules('a/b/cache/item.json', rules), true);
    assert.equal(isIgnoredByRules('src/gen.ts', rules), true);
    assert.equal(isIgnoredByRules('src/a/b/gen.ts', rules), true);
    assert.equal(isIgnoredByRules('lib/a/gen.ts', rules), false);

    // Single-character `?` wildcard does not cross `/`
    assert.equal(isIgnoredByRules('file1.tmp', rules), true);
    assert.equal(isIgnoredByRules('sub/fileA.tmp', rules), true);
    assert.equal(isIgnoredByRules('file/.tmp', rules), false);

    // Regex metacharacters matched literally
    assert.equal(isIgnoredByRules('special[1]+(a).txt', rules), true);
    assert.equal(isIgnoredByRules('special1a.txt', rules), false);

    // Tracked files remain visible in computeGitStatus even if matched by .gitignore
    const gitState = createReferenceGitState({ 'tracked.log': 'v1' });
    const status = computeGitStatus(
      {
        '.gitignore': '*.log\ndist/\n!dist/keep.js\n',
        'tracked.log': 'v2',
        'untracked.log': 'ignored',
        'dist/bundle.js': 'ignored',
        'dist/keep.js': 'kept'
      },
      '/workspace',
      gitState
    );
    assert.deepEqual(
      status.modified.map((f) => f.path),
      ['tracked.log']
    );
    assert.deepEqual(status.untracked.map((f) => f.path).sort(), ['.gitignore', 'dist/keep.js']);
  });

  await test('T7.2: Pathological multi-wildcard .gitignore patterns complete in linear time (<50ms)', async () => {
    const evilPattern = 'a*'.repeat(16) + 'b';
    const evilTarget = 'a'.repeat(40) + 'c';
    const multiGlobstar = '**/'.repeat(20) + 'a*'.repeat(15) + 'z';
    const deepTarget = 'x/'.repeat(25) + 'a'.repeat(40) + 'y';

    const t0 = performance.now();
    const rules = parseGitignoreRules(`${evilPattern}\n${multiGlobstar}\n`);
    assert.equal(isIgnoredByRules(evilTarget, rules), false);
    assert.equal(isIgnoredByRules(deepTarget, rules), false);

    const status = computeGitStatus({
      '.gitignore': `${evilPattern}\n${multiGlobstar}\n`,
      [evilTarget]: 'payload',
      [deepTarget]: 'payload'
    });
    const elapsedMs = performance.now() - t0;

    assert.ok(
      elapsedMs < 50,
      `Expected pathological .gitignore evaluation in <50ms, got ${elapsedMs.toFixed(2)}ms`
    );
    assert.ok(status.untracked.some((f) => f.path === evilTarget));
    assert.ok(status.untracked.some((f) => f.path === deepTarget));
  });

  await test('T7.3: Oversized .gitignore files skip over-limit lines safely and stay compatible with shell git status', async () => {
    const hugeLine = 'a*'.repeat(1500) + 'b';
    const manyLines = Array.from({ length: 5000 }, (_, i) => `ignored-${i}.tmp`).join('\n');
    const gitignore = `${hugeLine}\n*.secret\n${manyLines}\n`;

    const t0 = performance.now();
    const rules = parseGitignoreRules(gitignore);
    assert.equal(isIgnoredByRules('app.secret', rules), true);
    assert.equal(isIgnoredByRules('app.ts', rules), false);
    const elapsedMs = performance.now() - t0;
    assert.ok(
      elapsedMs < 50,
      `Expected oversized .gitignore parsing/matching in <50ms, got ${elapsedMs.toFixed(2)}ms`
    );

    // Verify shell `git status` (buildIgnoreChecker) remains compatible
    const vfs = runtime.createVirtualFs({
      '/workspace/.gitignore': '*.log\ndist/\n!dist/keep.js\n',
      '/workspace/index.js': 'console.log(1);\n'
    });
    const sh = shellBundle.createPosixShell({ vfs, gitInitialized: true });
    vfs.mkdirSync('/workspace/dist', { recursive: true });
    vfs.writeFileSync('/workspace/debug.log', 'ignored');
    vfs.writeFileSync('/workspace/dist/out.js', 'ignored');
    vfs.writeFileSync('/workspace/dist/keep.js', 'kept');
    const stRes = await sh.execute('git status --short');
    assert.equal(stRes.code, 0);
    assert.ok(stRes.stdout.includes('dist/keep.js'), `Expected dist/keep.js in: ${stRes.stdout}`);
    assert.ok(!stRes.stdout.includes('debug.log'), `Did not expect debug.log in: ${stRes.stdout}`);
    assert.ok(
      !stRes.stdout.includes('dist/out.js'),
      `Did not expect dist/out.js in: ${stRes.stdout}`
    );
  });

  await test('T6.7: Historical commit.files stay frozen and shared across saveBranchTip, checkoutBranch, and mergeBranch', async () => {
    const scm = getScmEngine();
    const gs = scm.createGitState({ 'a.txt': 'v1\n', 'b.txt': 'b1\n' }, 'main');
    const initCommit = gs.commits[0];

    assert.equal(Object.isFrozen(initCommit.files), true, 'initial commit.files must be frozen');
    assert.strictEqual(
      gs.branchHeads.main.commits[0],
      initCommit,
      'initial branch tip must share commit record reference'
    );
    assert.strictEqual(
      gs.branchHeads.main.commits[0].files,
      initCommit.files,
      'initial branch tip must share commit.files reference'
    );
    assert.notStrictEqual(
      gs.branchHeads.main.commits,
      gs.commits,
      'branch tip commits array container must be distinct'
    );
    assert.notStrictEqual(
      gs.branchHeads.main.headFiles,
      gs.headFiles,
      'branch tip headFiles must remain cloned and isolated'
    );

    // Commit on main and verify saveBranchTip shares commit + files references
    scm.stageFile(gs, 'a.txt', 'v2\n');
    scm.commitChanges(gs, 'feat: v2 on main');
    const c1 = gs.commits[0];
    assert.equal(Object.isFrozen(c1.files), true, 'commitChanges must freeze commit.files');
    scm.saveBranchTip(gs, 'main');
    assert.strictEqual(gs.branchHeads.main.commits[0], c1);
    assert.strictEqual(gs.branchHeads.main.commits[0].files, c1.files);
    assert.strictEqual(gs.branchHeads.main.commits[1], initCommit);
    assert.strictEqual(gs.branchHeads.main.commits[1].files, initCommit.files);

    // Branch off to feature, commit on feature, and verify shared historical references + isolated headFiles
    assert.equal(scm.checkoutBranch(gs, 'feature', { create: true }).ok, true);
    scm.stageFile(gs, 'b.txt', 'b2\n');
    scm.commitChanges(gs, 'feat: b2 on feature');
    const featCommit = gs.commits[0];
    assert.equal(Object.isFrozen(featCommit.files), true);
    assert.strictEqual(gs.branchHeads.feature.commits[1], c1);
    assert.strictEqual(gs.branchHeads.feature.commits[1].files, c1.files);
    assert.strictEqual(gs.branchHeads.feature.commits[2].files, initCommit.files);
    assert.equal(
      gs.branchHeads.main.headFiles['b.txt'],
      'b1\n',
      'main headFiles must stay isolated'
    );
    assert.equal(gs.branchHeads.feature.headFiles['b.txt'], 'b2\n');

    // Switch back to main via checkoutBranch and verify commit references are preserved
    assert.equal(scm.checkoutBranch(gs, 'main').ok, true);
    assert.strictEqual(gs.commits[0], c1);
    assert.strictEqual(gs.commits[0].files, c1.files);
    assert.strictEqual(gs.commits[1].files, initCommit.files);
    assert.notStrictEqual(gs.commits, gs.branchHeads.main.commits);

    // Fast-forward merge feature into main
    const shellLike = { gitState: gs, cwd: '/workspace', vfs: null };
    const ffRes = scm.mergeBranch(shellLike, 'feature');
    assert.equal(ffRes.ok, true);
    assert.equal(ffRes.fastForward, true);
    assert.strictEqual(gs.commits[0], featCommit);
    assert.strictEqual(gs.commits[0].files, featCommit.files);
    assert.strictEqual(gs.commits[1].files, c1.files);
    assert.strictEqual(gs.branchHeads.main.commits[0].files, featCommit.files);

    // Diverge main and feature, then perform a 3-way merge
    scm.stageFile(gs, 'a.txt', 'v3-main\n');
    scm.commitChanges(gs, 'feat: v3 on main');
    const mainDiverge = gs.commits[0];

    assert.equal(scm.checkoutBranch(gs, 'feature').ok, true);
    scm.stageFile(gs, 'b.txt', 'b3-feature\n');
    scm.commitChanges(gs, 'feat: b3 on feature');

    assert.equal(scm.checkoutBranch(gs, 'main').ok, true);
    const mergeRes = scm.mergeBranch(shellLike, 'feature');
    assert.equal(mergeRes.ok, true);
    assert.equal(mergeRes.fastForward, false);
    const mergeCommit = gs.commits[0];
    assert.equal(
      Object.isFrozen(mergeCommit.files),
      true,
      '3-way merge commit.files must be frozen'
    );
    assert.strictEqual(gs.branchHeads.main.commits[0], mergeCommit);
    assert.strictEqual(gs.branchHeads.main.commits[0].files, mergeCommit.files);
    assert.strictEqual(gs.commits[1], mainDiverge);
    assert.strictEqual(gs.commits[1].files, mainDiverge.files);
    assert.strictEqual(gs.commits[2].files, featCommit.files);
  });

  await test('T6.8: merge3WayFileSnapshots merges non-overlapping edits, deletions, and conflicts', async () => {
    const { merge3WayFileSnapshots } = getScmEngine();
    assert.equal(typeof merge3WayFileSnapshots, 'function');

    const base = {
      'shared.txt': 'line1\nline2\nline3\nline4\n',
      'keep-local.txt': 'base\n',
      'delete-remote.txt': 'bye\n',
      'mod-del.txt': 'orig\n'
    };
    const ours = {
      'shared.txt': 'line1-ours\nline2\nline3\nline4\n',
      'keep-local.txt': 'ours-only\n',
      'delete-remote.txt': 'bye\n',
      'mod-del.txt': 'ours-modified\n',
      'added-ours.txt': 'new-local\n'
    };
    const theirs = {
      'shared.txt': 'line1\nline2\nline3\nline4-theirs\n',
      'keep-local.txt': 'base\n',
      'added-theirs.txt': 'new-remote\n'
    };

    const res = merge3WayFileSnapshots(base, ours, theirs, 'origin/main');
    assert.equal(res.mergedFiles['shared.txt'], 'line1-ours\nline2\nline3\nline4-theirs\n');
    assert.equal(res.mergedFiles['keep-local.txt'], 'ours-only\n');
    assert.equal(res.mergedFiles['added-ours.txt'], 'new-local\n');
    assert.equal(res.mergedFiles['added-theirs.txt'], 'new-remote\n');
    assert.equal(Object.prototype.hasOwnProperty.call(res.mergedFiles, 'delete-remote.txt'), false);
    assert.deepEqual(res.conflicts, ['mod-del.txt']);
    assert.ok(res.mergedFiles['mod-del.txt'].includes('<<<<<<< HEAD'));
    assert.ok(res.mergedFiles['mod-del.txt'].includes('ours-modified'));
    assert.ok(res.mergedFiles['mod-del.txt'].includes('>>>>>>> origin/main'));
  });

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Git SCM Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
  });
}

module.exports = { run };
