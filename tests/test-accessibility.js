#!/usr/bin/env node
'use strict';

/**
 * Accessibility Remediation Regression Suite
 *
 * Verifies:
 *   1. Statusbar footer landmark semantics & dedicated polite status announcer
 *   2. Statusbar button Label-in-Name synchronization (WCAG 2.2 SC 2.5.3)
 *   3. Programmatic accessible names on task checkboxes, split run trigger,
 *      Explorer folder actions, stdin textarea, package input, and diff close button
 *   4. Main landmark assignment & ancestor <main> deduplication + standalone skip link
 *   5. SQL diagnostics persistent live region (no display: none toggling)
 *   6. xterm screenReaderMode default-on & mirror aria-hidden="true"
 *   7. Example host pages and Cloud IDE landmarks, skip links, log region, and reflow CSS
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CodeLab = require(path.resolve(ROOT, 'dist/code-lab.js'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✘ ${name}`);
    console.error('   ', err && err.stack ? err.stack : err);
    failed++;
  }
}

console.log('\n════════════════════════════════════════════════════════════════════════════');
console.log('   Accessibility Semantics, Live Regions, Landmarks & Reflow Regression Suite');
console.log('════════════════════════════════════════════════════════════════════════════\n');

test('A1: Markdown task checkboxes expose programmatic aria-label from task text', () => {
  const html = CodeLab.renderMarkdown(
    '- [ ] Write **unit** tests\n- [x] Run `npm test`\n- [ ] `onlycode`'
  );
  assert.match(
    html,
    /class="codelab-task-checkbox" data-cl-task-idx="0" aria-label="Write unit tests"/
  );
  assert.match(html, /class="codelab-task-checkbox" data-cl-task-idx="1" checked aria-label="Run"/);
  assert.match(html, /class="codelab-task-checkbox" data-cl-task-idx="2" aria-label="Task 3"/);
});

test('A2: Statusbar footer omits role="status"/aria-live and workbench mounts #cl-status-announcer', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'workbench.ts'), 'utf8');
  assert.ok(
    src.includes('<footer class="codelab-statusbar" id="cl-statusbar">'),
    'footer#cl-statusbar should not override contentinfo role with role="status"'
  );
  assert.ok(
    !src.includes('<footer class="codelab-statusbar" id="cl-statusbar" role="status"'),
    'footer#cl-statusbar must not carry role="status"'
  );
  assert.ok(
    src.includes('id="cl-status-announcer" role="status" aria-live="polite" aria-atomic="true"'),
    'dedicated visually hidden #cl-status-announcer live region must be mounted'
  );
  assert.ok(
    src.includes('this._announceStatus(this.runtimeStatusText)'),
    '_setRuntimeStatus must route announcements to _announceStatus'
  );
});

test('A3: Statusbar SCM and Problems buttons match visible text in aria-label', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'workbench.ts'), 'utf8');
  assert.ok(
    src.includes(
      'data-cl-action="statusbar-scm" title="${escapeHtml(this._formatTitleWithShortcut(\'Source Control\', \'workbench.view.scm\'))}" aria-label="${escapeHtml(scmAriaLabel)}"${hasActiveRepo ? \'\' : \' hidden style="display:none"\'}'
    ),
    'statusbar-scm button must default to hidden when no Git repository is active'
  );
  assert.ok(
    src.includes(
      "const scmAriaLabel = hasActiveRepo\n                  ? `${gitBranch} — Source Control`\n                  : 'Source Control';"
    ) || src.includes('? `${gitBranch} — Source Control`'),
    'statusbar-scm initial aria-label must match active branch text when initialized'
  );
  assert.ok(
    src.includes(
      'data-cl-action="statusbar-problems" title="${escapeHtml(this._formatTitleWithShortcut(\'Problems\', \'workbench.actions.view.problems\'))}" aria-label="⊗ 0 ⚠ 0 — Problems"'
    )
  );
  assert.ok(src.includes("scmBtn.setAttribute('aria-label', `${gitBranch} — Source Control`)"));
  assert.ok(src.includes("scmBtn.setAttribute('aria-label', 'Source Control')"));
  assert.ok(src.includes("probsBtn.setAttribute('aria-label', `${probsText} — Problems`)"));
});

test('A4: Unnamed workbench and diff-editor controls have explicit accessible names', () => {
  const wbSrc = fs.readFileSync(path.join(ROOT, 'src', 'workbench.ts'), 'utf8');
  const diffSrc = fs.readFileSync(path.join(ROOT, 'src', 'workbench', 'diff-editor.ts'), 'utf8');

  assert.ok(
    wbSrc.includes(
      'id="cl-split-run-trigger" title="More Execution Options" aria-label="More Execution Options"'
    ),
    '#cl-split-run-trigger must have aria-label="More Execution Options"'
  );
  assert.ok(
    wbSrc.includes(
      '<div class="codelab-explorer__actions" role="toolbar" aria-label="Explorer actions">'
    ),
    'Explorer sibling actions toolbar must expose role="toolbar" and aria-label'
  );
  assert.ok(
    wbSrc.includes('data-cl-action="new-file-root" title="New File" aria-label="New File"'),
    'Explorer new-file-root toolbar button must have aria-label'
  );
  assert.ok(
    wbSrc.includes('data-cl-action="new-folder-root" title="New Folder" aria-label="New Folder"'),
    'Explorer new-folder-root toolbar button must have aria-label'
  );
  assert.ok(
    !wbSrc.includes('<div class="codelab-node-actions">'),
    'Explorer folder rows must not render non-treeitem .codelab-node-actions inside role="tree"'
  );
  assert.ok(
    wbSrc.includes(
      '<label for="cl-stdin-textarea">Standard Input (std::cin / sys.stdin / process.stdin)</label>'
    ),
    '#cl-stdin-textarea must have associated <label>'
  );
  assert.ok(
    wbSrc.includes(
      'id="cl-pkg-input" class="cl-ui-input cl-ui-input--mono" type="text" aria-label="Add npm package"'
    ),
    '#cl-pkg-input must have aria-label'
  );
  assert.ok(
    diffSrc.includes('id="cl-diff-close-btn" title="Close Diff (Esc)" aria-label="Close Diff"'),
    '#cl-diff-close-btn must have aria-label="Close Diff"'
  );
});

test('A5: xterm adapter enables screenReaderMode by default while keeping mirror aria-hidden', () => {
  const xtermSrc = fs.readFileSync(path.join(ROOT, 'src', 'workbench', 'xterm-adapter.ts'), 'utf8');
  assert.ok(
    xtermSrc.includes('screenReaderMode: this.options.screenReaderMode !== false'),
    'XtermTerminal must enable screenReaderMode by default with opt-out option'
  );
  assert.ok(
    xtermSrc.includes('<div class="codelab-terminal__mirror" aria-hidden="true">'),
    '.codelab-terminal__mirror must stay aria-hidden="true"'
  );
});

test('A6: SQL diagnostics live region stays mounted without display: none', () => {
  const sqlStyles = fs.readFileSync(path.join(ROOT, 'packages', 'sql', 'src', 'styles.ts'), 'utf8');
  const diagBlock = sqlStyles.slice(
    sqlStyles.indexOf('.cl-sql-diagnostics {'),
    sqlStyles.indexOf('.cl-sql-diag-row {')
  );
  assert.ok(
    !diagBlock.includes('display: none'),
    '.cl-sql-diagnostics must not toggle display: none'
  );
  assert.ok(
    diagBlock.includes('.cl-sql-diagnostics:not([data-visible="true"])'),
    'hidden state should use visually hidden CSS'
  );
});

test('A7: Cloud IDE landing overlay reflow CSS, skip link, and persistent log live region', () => {
  const astro = fs.readFileSync(
    path.join(ROOT, 'examples', 'cloud-ide', 'src', 'pages', 'index.astro'),
    'utf8'
  );
  const overlayBlock = astro.slice(
    astro.indexOf('.landing-overlay {'),
    astro.indexOf('.landing-overlay.hidden {')
  );
  assert.ok(
    overlayBlock.includes('align-items: flex-start;'),
    '.landing-overlay must use align-items: flex-start'
  );
  const cardBlock = astro.slice(
    astro.indexOf('.landing-card {'),
    astro.indexOf('.landing-topbar {')
  );
  assert.ok(cardBlock.includes('margin: auto;'), '.landing-card must use margin: auto');
  assert.ok(astro.includes('<a class="skip-link" href="#main-content">Skip to main content</a>'));
  assert.ok(astro.includes('id="progress-box" role="log" aria-live="polite" aria-atomic="false"'));
  const progressCss = astro.slice(
    astro.indexOf('.progress-box {'),
    astro.indexOf('.progress-line {')
  );
  assert.ok(
    !progressCss.includes('display: none'),
    '.progress-box must remain mounted instead of display: none'
  );
});

test('A8: All example host pages provide <main> landmarks and skip links', () => {
  const exampleFiles = [
    'examples/index.html',
    'examples/guided-lab-embed.html',
    'examples/linux-lab-embed.html',
    'examples/sql-playground-embed.html',
    'examples/vanilla-embed.html'
  ];
  for (const rel of exampleFiles) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(html.includes('<main '), `${rel} must define a <main> landmark`);
    assert.ok(
      html.includes('Skip to main content</a>'),
      `${rel} must include a Skip to main content link`
    );
  }
});

test('A9: Shared CSS utility classes exist in src/code-lab.css', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src', 'code-lab.css'), 'utf8');
  assert.ok(css.includes('.codelab-sr-only {'));
  assert.ok(css.includes('.codelab-skip-link {'));
  assert.ok(css.includes('.codelab-skip-link:not(:focus):not(:focus-visible) {'));
});

test('A10: Share snapshot and delete workspace modals use native <dialog> via _openModalDialog and Cloud IDE keeps persistent <h1>', () => {
  const wbSrc = fs.readFileSync(path.join(ROOT, 'src', 'workbench.ts'), 'utf8');
  assert.ok(
    wbSrc.includes('<dialog class="codelab-dialog" id="share-snapshot-modal"'),
    '#share-snapshot-modal must render as <dialog class="codelab-dialog">'
  );
  assert.ok(
    wbSrc.includes('<dialog class="codelab-dialog" id="delete-workspace-confirm-modal"'),
    '#delete-workspace-confirm-modal must render as <dialog class="codelab-dialog">'
  );
  assert.ok(
    !wbSrc.includes('class="codelab-modal-backdrop"'),
    'src/workbench.ts must not render legacy .codelab-modal-backdrop wrappers'
  );

  const astro = fs.readFileSync(
    path.join(ROOT, 'examples', 'cloud-ide', 'src', 'pages', 'index.astro'),
    'utf8'
  );
  assert.ok(
    astro.includes('<h1 class="cloud-topbar__workspace" id="cloud-topbar-workspace"'),
    '#cloud-topbar must contain persistent <h1>#cloud-topbar-workspace'
  );
  assert.ok(
    astro.includes('<h2 id="landing-title" class="landing-title">'),
    '#landing-title inside #landing-overlay must use <h2>'
  );
});

test('A11: Guided Lab pane exposes progressbar, headings, check list statuses, hint disclosure, and separate tabpanel', () => {
  const wbSrc = fs.readFileSync(path.join(ROOT, 'src', 'workbench.ts'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'src', 'code-lab.css'), 'utf8');
  assert.ok(wbSrc.includes('<div class="codelab-guide__body" id="cl-guide-panel" role="tabpanel"'));
  assert.ok(wbSrc.includes('aria-controls="cl-guide-panel"'));
  assert.ok(
    wbSrc.includes(
      'class="codelab-step-progress-bar" role="progressbar" aria-label="Lab completion progress"'
    )
  );
  assert.ok(wbSrc.includes('<div class="codelab-step-progress-bar__fill" aria-hidden="true"'));
  assert.ok(wbSrc.includes('<h2 class="codelab-step-title">'));
  assert.ok(wbSrc.includes('<h3 class="codelab-step-concept__label">Architecture Concept</h3>'));
  assert.ok(wbSrc.includes('<h3 class="codelab-step-checks__title">'));
  assert.ok(wbSrc.includes('<ul class="codelab-step-checks__list">'));
  assert.ok(wbSrc.includes('<span class="codelab-check-icon" aria-hidden="true">'));
  assert.ok(wbSrc.includes('<span class="codelab-sr-only">${statusLabel}</span>'));
  assert.ok(
    wbSrc.includes(
      'class="codelab-hint-toggle" data-cl-action="toggle-hint" aria-expanded="false" aria-controls="${escapeHtml(hintBodyId)}"'
    )
  );
  assert.ok(
    wbSrc.includes(
      'class="codelab-hint-body codelab-guide-prose" id="${escapeHtml(hintBodyId)}" hidden>'
    )
  );
  assert.ok(css.includes('.codelab-guide__body {'));
  assert.ok(css.includes('.codelab-step-checks__list {'));
});

console.log(`\nAccessibility Suite Complete: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
