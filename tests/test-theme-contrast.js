#!/usr/bin/env node
'use strict';

/**
 * Deterministic WCAG 2.2 Level AA Contrast & Theme Synchronization Suite
 *
 * Verifies:
 * 1. Text contrast >= 4.5:1 (WCAG 2.2 SC 1.4.3 / Technique G18) across dark, light,
 *    and high-contrast tokens in packages/ui/src/themes.ts, src/code-lab.css,
 *    src/workbench.ts, src/workbench/intellisense.ts, and src/workbench/xterm-adapter.ts.
 * 2. Non-text UI border & focus contrast >= 3.0:1 (WCAG 2.2 SC 1.4.11 / Technique G195)
 *    across packages/ui/src/themes.ts, src/code-lab.css, and examples/cloud-ide/src/pages/index.astro.
 * 3. Synchronization of shared dark & light theme defaults between packages/ui/src/themes.ts
 *    and src/code-lab.css so downstream apps inherit compliant tokens without drift.
 * 4. Keyboard focus rules for .codelab-select, .codelab-input, .codelab-textarea, and
 *    .codelab-split-menu__item preserve explicit outline indicators (forced-colors safe).
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');

function parseHexRgb(hex) {
  const clean = String(hex || '')
    .trim()
    .replace(/^#/, '');
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16),
      Number.parseInt(clean[1] + clean[1], 16),
      Number.parseInt(clean[2] + clean[2], 16)
    ];
  }
  if (clean.length === 6 || clean.length === 8) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16)
    ];
  }
  throw new Error(`Unsupported hex color: "${hex}"`);
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexRgb(hex).map((ch) => {
    const s = ch / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(colorA, colorB) {
  const l1 = relativeLuminance(colorA);
  const l2 = relativeLuminance(colorB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Extracts key -> '#hex' entries from a named ThemeDefinition constant in packages/ui/src/themes.ts.
 */
function parseTsThemeBlock(source, exportName) {
  const startRe = new RegExp(
    `export const ${exportName}\\s*:\\s*ThemeDefinition\\s*=\\s*\\{[\\s\\S]*?colors:\\s*\\{`
  );
  const startMatch = startRe.exec(source);
  assert.ok(startMatch, `Could not find ${exportName}.colors in packages/ui/src/themes.ts`);
  const afterOpen = source.slice(startMatch.index + startMatch[0].length);
  const closeIdx = afterOpen.indexOf('}');
  assert.ok(closeIdx > 0, `Could not find closing brace for ${exportName}.colors`);
  const body = afterOpen.slice(0, closeIdx);
  const tokens = {};
  const entryRe = /'(--[a-z0-9-]+)'\s*:\s*'([^']+)'/gi;
  let m;
  while ((m = entryRe.exec(body)) !== null) {
    tokens[m[1]] = m[2].trim().toLowerCase();
  }
  return tokens;
}

/**
 * Extracts CSS custom property fallback hex colors from a CSS rule block in a stylesheet.
 */
function parseCssBlockTokens(css, anchorRegex) {
  const match = anchorRegex.exec(css);
  assert.ok(match, `Could not locate CSS block matching ${anchorRegex}`);
  const openBrace = css.indexOf('{', match.index);
  assert.ok(openBrace >= 0, `Could not find '{' for CSS block ${anchorRegex}`);
  let depth = 1;
  let i = openBrace + 1;
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
    i++;
  }
  const block = css.slice(openBrace + 1, i - 1);
  const tokens = {};
  const declRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = declRe.exec(block)) !== null) {
    const prop = m[1].trim();
    const rawVal = m[2].trim();
    const hexMatch = rawVal.match(/#[0-9a-fA-F]{3,8}\b/g);
    if (hexMatch && hexMatch.length > 0) {
      // Last hex in nested var(--host, var(--fallback, #hex)) is the default fallback
      tokens[prop] = hexMatch[hexMatch.length - 1].toLowerCase();
    } else {
      tokens[prop] = rawVal;
    }
  }
  return tokens;
}

/**
 * Extracts a key: '#hex' map from a Monaco defineTheme('themeName', ...) call.
 */
function parseMonacoThemeColors(source, themeName) {
  const re = new RegExp(
    `defineTheme\\(\\s*['"]${themeName}['"][\\s\\S]*?colors:\\s*\\{([\\s\\S]*?)\\}`
  );
  const match = re.exec(source);
  assert.ok(match, `Could not find Monaco theme '${themeName}'`);
  const body = match[1];
  const colors = {};
  const entryRe = /['"]([^'"]+)['"]\s*:\s*['"](#[0-9a-fA-F]{3,8})['"]/g;
  let m;
  while ((m = entryRe.exec(body)) !== null) {
    colors[m[1]] = m[2].toLowerCase();
  }
  return colors;
}

/**
 * Extracts xterm theme return blocks from getXtermTheme in src/workbench/xterm-adapter.ts.
 */
function parseXtermThemes(source) {
  const fnStart = source.indexOf('export function getXtermTheme');
  assert.ok(fnStart >= 0, 'Could not find getXtermTheme in xterm-adapter.ts');
  const fnEnd = source.indexOf('export function canUseXtermInEnvironment', fnStart);
  const body = source.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 4000);
  const blocks = [];
  const returnRe = /return\s*\{([\s\S]*?)\};/g;
  let m;
  while ((m = returnRe.exec(body)) !== null) {
    const map = {};
    const propRe = /(\w+)\s*:\s*['"](#[0-9a-fA-F]{3,8})['"]/g;
    let p;
    while ((p = propRe.exec(m[1])) !== null) {
      map[p[1]] = p[2].toLowerCase();
    }
    blocks.push(map);
  }
  assert.equal(
    blocks.length,
    3,
    'Expected light, high-contrast, and dark return blocks in getXtermTheme'
  );
  return { light: blocks[0], highContrast: blocks[1], dark: blocks[2] };
}

let passed = 0;
let failed = 0;

function checkContrast(label, fg, bg, minRatio) {
  const ratio = contrastRatio(fg, bg);
  if (ratio < minRatio) {
    failed++;
    console.error(
      `  ✘ FAIL ${label}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1 (min ${minRatio.toFixed(1)}:1)`
    );
  } else {
    passed++;
    console.log(
      `  ✔ PASS ${label}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1 (>= ${minRatio.toFixed(1)}:1)`
    );
  }
}

function checkAssertion(label, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✔ PASS ${label}`);
  } catch (err) {
    failed++;
    console.error(`  ✘ FAIL ${label}: ${err.message}`);
  }
}

function main() {
  console.log('=== WCAG 2.2 Level AA Theme Contrast & Synchronization Audit ===\n');

  const themesTs = fs.readFileSync(path.join(ROOT, 'packages/ui/src/themes.ts'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'src/code-lab.css'), 'utf8');
  const workbenchTs = fs.readFileSync(path.join(ROOT, 'src/workbench.ts'), 'utf8');
  const intellisenseTs = fs.readFileSync(
    path.join(ROOT, 'src/workbench/intellisense-meta.ts'),
    'utf8'
  );
  const xtermTs = fs.readFileSync(path.join(ROOT, 'src/workbench/xterm-adapter.ts'), 'utf8');
  const cloudIdeAstro = fs.readFileSync(
    path.join(ROOT, 'examples/cloud-ide/src/pages/index.astro'),
    'utf8'
  );
  const sqlStylesTs = fs.readFileSync(path.join(ROOT, 'packages/sql/src/styles.ts'), 'utf8');
  const sampleHtml = fs.readFileSync(path.join(ROOT, 'src/sample.html'), 'utf8');

  const tsDark = parseTsThemeBlock(themesTs, 'DARK_THEME');
  const tsLight = parseTsThemeBlock(themesTs, 'LIGHT_THEME');
  const tsHc = parseTsThemeBlock(themesTs, 'HIGH_CONTRAST_THEME');

  const cssDark = parseCssBlockTokens(css, /code-lab,\s*\n\.codelab,\s*\n\.codelab-workbench,/);
  const cssLight = parseCssBlockTokens(
    css,
    /\[data-theme=['"]light['"]\] \.codelab,\s*\n\[data-cl-theme=['"]light['"]\],/
  );
  const cssHc = parseCssBlockTokens(
    css,
    /\[data-theme=['"]high-contrast['"]\],\s*\n\[data-cl-theme=['"]high-contrast['"]\],/
  );
  const sqlDark = parseCssBlockTokens(sqlStylesTs, /\.cl-sql-root\s*\{/);
  const sqlLight = parseCssBlockTokens(sqlStylesTs, /\.cl-sql-root\[data-cl-sql-theme="light"\],/);
  const sqlCompDark = parseCssBlockTokens(sqlStylesTs, /\.cl-sql-completions\s*\{/);
  const sqlCompLight = parseCssBlockTokens(
    sqlStylesTs,
    /\.cl-sql-completions\[data-cl-sql-theme="light"\],/
  );
  const sampleDark = parseCssBlockTokens(sampleHtml, /:root,\s*\n\s*\[data-theme='dark'\]\s*\{/);
  const sampleLight = parseCssBlockTokens(sampleHtml, /\[data-theme='light'\]\s*\{/);

  // 1. Synchronization between packages/ui/src/themes.ts and src/code-lab.css
  console.log('1. Token Synchronization (packages/ui/src/themes.ts <-> src/code-lab.css)');
  const sharedTokens = [
    '--cl-bg',
    '--cl-bg-elevated',
    '--cl-bg-panel',
    '--cl-bg-hover',
    '--cl-bg-active',
    '--cl-input-bg',
    '--cl-input-border',
    '--cl-border',
    '--cl-border-strong',
    '--cl-focus-border',
    '--cl-fg',
    '--cl-fg-active',
    '--cl-fg-prose',
    '--cl-fg-muted',
    '--cl-fg-faint',
    '--cl-accent',
    '--cl-accent-fg',
    '--cl-btn-primary-bg',
    '--cl-btn-primary-fg',
    '--cl-btn-primary-hover',
    '--cl-list-active',
    '--cl-list-active-fg',
    '--cl-git-added',
    '--cl-git-modified',
    '--cl-git-deleted'
  ];

  for (const token of sharedTokens) {
    checkAssertion(`Dark token sync: ${token}`, () => {
      assert.equal(
        tsDark[token],
        cssDark[token],
        `Dark ${token} drift: themes.ts=${tsDark[token]} vs code-lab.css=${cssDark[token]}`
      );
    });
    checkAssertion(`Light token sync: ${token}`, () => {
      assert.equal(
        tsLight[token],
        cssLight[token],
        `Light ${token} drift: themes.ts=${tsLight[token]} vs code-lab.css=${cssLight[token]}`
      );
    });
  }

  // Border token sync across packages/ui/src/themes.ts, packages/sql/src/styles.ts, and src/sample.html
  const crossPackageBorderSync = [
    ['SQL dark .cl-sql-root --cl-border', tsDark['--cl-border'], sqlDark['--cl-border']],
    [
      'SQL dark .cl-sql-root --cl-border-strong',
      tsDark['--cl-border-strong'],
      sqlDark['--cl-border-strong']
    ],
    [
      'SQL dark .cl-sql-root --cl-sql-info-border',
      tsDark['--cl-info-border'],
      sqlDark['--cl-sql-info-border']
    ],
    ['SQL dark .cl-sql-completions --cl-border', tsDark['--cl-border'], sqlCompDark['--cl-border']],
    ['SQL light .cl-sql-root --cl-border', tsLight['--cl-border'], sqlLight['--cl-border']],
    [
      'SQL light .cl-sql-root --cl-border-strong',
      tsLight['--cl-border-strong'],
      sqlLight['--cl-border-strong']
    ],
    [
      'SQL light .cl-sql-root --cl-sql-info-border',
      tsLight['--cl-info-border'],
      sqlLight['--cl-sql-info-border']
    ],
    [
      'SQL light .cl-sql-completions --cl-border',
      tsLight['--cl-border'],
      sqlCompLight['--cl-border']
    ],
    ['sample.html dark --border', tsDark['--cl-border'], sampleDark['--border']],
    [
      'sample.html dark --border-strong',
      tsDark['--cl-border-strong'],
      sampleDark['--border-strong']
    ],
    ['sample.html light --border', tsLight['--cl-border'], sampleLight['--border']],
    [
      'sample.html light --border-strong',
      tsLight['--cl-border-strong'],
      sampleLight['--border-strong']
    ]
  ];
  for (const [label, expected, actual] of crossPackageBorderSync) {
    checkAssertion(`Border token sync: ${label}`, () => {
      assert.equal(actual, expected, `${label} drift: expected=${expected} vs actual=${actual}`);
    });
  }

  // 2. Text Contrast Pairs (WCAG 2.2 SC 1.4.3 — >= 4.5:1)
  console.log('\n2. Text Contrast Pairs (WCAG 2.2 SC 1.4.3 >= 4.5:1)');

  // Dark text pairs
  checkContrast('Dark --cl-fg on --cl-bg', cssDark['--cl-fg'], cssDark['--cl-bg'], 4.5);
  checkContrast('Dark --cl-fg-muted on --cl-bg', cssDark['--cl-fg-muted'], cssDark['--cl-bg'], 4.5);
  checkContrast('Dark --cl-fg-faint on --cl-bg', cssDark['--cl-fg-faint'], cssDark['--cl-bg'], 4.5);
  checkContrast(
    'Dark --cl-fg-faint on --cl-bg-hover',
    cssDark['--cl-fg-faint'],
    cssDark['--cl-bg-hover'],
    4.5
  );
  checkContrast(
    'Dark --cl-accent-fg on --cl-accent',
    cssDark['--cl-accent-fg'],
    cssDark['--cl-accent'],
    4.5
  );
  checkContrast(
    'Dark .codelab-btn--stop:hover (--cl-red-fg on --cl-red)',
    cssDark['--cl-red-fg'],
    cssDark['--cl-red'],
    4.5
  );

  // Light text pairs (including audited --cl-fg-faint, --cl-amber, --cl-tok-string on hover/active)
  checkContrast('Light --cl-fg on --cl-bg', cssLight['--cl-fg'], cssLight['--cl-bg'], 4.5);
  checkContrast(
    'Light --cl-fg-muted on --cl-bg-active',
    cssLight['--cl-fg-muted'],
    cssLight['--cl-bg-active'],
    4.5
  );
  checkContrast(
    'Light --cl-fg-faint on --cl-bg',
    cssLight['--cl-fg-faint'],
    cssLight['--cl-bg'],
    4.5
  );
  checkContrast(
    'Light --cl-fg-faint on --cl-bg-hover',
    cssLight['--cl-fg-faint'],
    cssLight['--cl-bg-hover'],
    4.5
  );
  checkContrast(
    'Light --cl-fg-faint on --cl-bg-active',
    cssLight['--cl-fg-faint'],
    cssLight['--cl-bg-active'],
    4.5
  );
  checkContrast('Light --cl-amber on --cl-bg', cssLight['--cl-amber'], cssLight['--cl-bg'], 4.5);
  checkContrast(
    'Light --cl-amber on --cl-bg-hover',
    cssLight['--cl-amber'],
    cssLight['--cl-bg-hover'],
    4.5
  );
  checkContrast(
    'Light --cl-amber on --cl-bg-active',
    cssLight['--cl-amber'],
    cssLight['--cl-bg-active'],
    4.5
  );
  checkContrast(
    'Light --cl-tok-string on --cl-bg',
    cssLight['--cl-tok-string'],
    cssLight['--cl-bg'],
    4.5
  );
  checkContrast(
    'Light --cl-tok-string on --cl-bg-hover',
    cssLight['--cl-tok-string'],
    cssLight['--cl-bg-hover'],
    4.5
  );
  checkContrast(
    'Light --cl-tok-string on --cl-bg-active',
    cssLight['--cl-tok-string'],
    cssLight['--cl-bg-active'],
    4.5
  );
  checkContrast(
    'Light --cl-tok-comment on --cl-bg-active',
    cssLight['--cl-tok-comment'],
    cssLight['--cl-bg-active'],
    4.5
  );
  checkContrast(
    'Light .codelab-btn--stop:hover (--cl-red-fg on --cl-red)',
    cssLight['--cl-red-fg'],
    cssLight['--cl-red'],
    4.5
  );

  // High-contrast text pairs
  checkContrast('HC --cl-fg on --cl-bg (themes.ts)', tsHc['--cl-fg'], tsHc['--cl-bg'], 4.5);
  checkContrast(
    'HC --cl-fg-faint on --cl-bg-active (themes.ts)',
    tsHc['--cl-fg-faint'],
    tsHc['--cl-bg-active'],
    4.5
  );
  checkContrast(
    'HC .codelab-btn--stop:hover (--cl-red-fg on --cl-red)',
    cssHc['--cl-red-fg'],
    cssHc['--cl-red'],
    4.5
  );

  // Monaco line numbers (src/workbench.ts & src/workbench/intellisense.ts)
  const monacoDark = parseMonacoThemeColors(workbenchTs, 'codelab-dark');
  const monacoLight = parseMonacoThemeColors(workbenchTs, 'codelab-light');
  const monacoDarkMod = parseMonacoThemeColors(intellisenseTs, 'codelab-dark-modern');
  const monacoLightMod = parseMonacoThemeColors(intellisenseTs, 'codelab-light-modern');

  checkContrast(
    'Monaco dark editorLineNumber.foreground',
    monacoDark['editorLineNumber.foreground'],
    monacoDark['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco dark editorLineNumber.dimmedForeground',
    monacoDark['editorLineNumber.dimmedForeground'],
    monacoDark['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco light editorLineNumber.foreground',
    monacoLight['editorLineNumber.foreground'],
    monacoLight['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco light editorLineNumber.dimmedForeground',
    monacoLight['editorLineNumber.dimmedForeground'],
    monacoLight['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco dark-modern editorLineNumber.foreground',
    monacoDarkMod['editorLineNumber.foreground'],
    monacoDarkMod['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco dark-modern editorLineNumber.dimmedForeground',
    monacoDarkMod['editorLineNumber.dimmedForeground'],
    monacoDarkMod['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco light-modern editorLineNumber.foreground',
    monacoLightMod['editorLineNumber.foreground'],
    monacoLightMod['editor.background'],
    4.5
  );
  checkContrast(
    'Monaco light-modern editorLineNumber.dimmedForeground',
    monacoLightMod['editorLineNumber.dimmedForeground'],
    monacoLightMod['editor.background'],
    4.5
  );

  // Xterm ANSI black (src/workbench/xterm-adapter.ts)
  const xterm = parseXtermThemes(xtermTs);
  checkContrast(
    'Xterm dark ANSI black on background',
    xterm.dark.black,
    xterm.dark.background,
    4.5
  );
  checkContrast(
    'Xterm dark ANSI brightBlack on background',
    xterm.dark.brightBlack,
    xterm.dark.background,
    4.5
  );
  checkContrast(
    'Xterm light ANSI black on background',
    xterm.light.black,
    xterm.light.background,
    4.5
  );
  checkContrast(
    'Xterm light ANSI brightBlack on background',
    xterm.light.brightBlack,
    xterm.light.background,
    4.5
  );
  checkContrast(
    'Xterm high-contrast ANSI black on background',
    xterm.highContrast.black,
    xterm.highContrast.background,
    4.5
  );

  // 3. Non-Text UI Border & Focus Contrast Pairs (WCAG 2.2 SC 1.4.11 — >= 3.0:1)
  console.log('\n3. Non-Text Border & Focus Contrast Pairs (WCAG 2.2 SC 1.4.11 >= 3.0:1)');

  // Dark borders & focus
  checkContrast(
    'Dark --cl-input-border on --cl-input-bg (themes.ts)',
    tsDark['--cl-input-border'],
    tsDark['--cl-input-bg'],
    3.0
  );
  checkContrast(
    'Dark --cl-input-border on --cl-bg (themes.ts)',
    tsDark['--cl-input-border'],
    tsDark['--cl-bg'],
    3.0
  );
  checkContrast(
    'Dark --cl-border on --cl-bg (themes.ts)',
    tsDark['--cl-border'],
    tsDark['--cl-bg'],
    3.0
  );
  checkContrast(
    'Dark --cl-border on --cl-bg-panel (themes.ts)',
    tsDark['--cl-border'],
    tsDark['--cl-bg-panel'],
    3.0
  );
  checkContrast(
    'Dark --cl-border-strong on --cl-input-bg (themes.ts)',
    tsDark['--cl-border-strong'],
    tsDark['--cl-input-bg'],
    3.0
  );
  checkContrast(
    'Dark --cl-focus-border on --cl-input-bg (themes.ts)',
    tsDark['--cl-focus-border'],
    tsDark['--cl-input-bg'],
    3.0
  );
  checkContrast(
    'Dark --cl-focus-border on --cl-list-active (themes.ts)',
    tsDark['--cl-focus-border'],
    tsDark['--cl-list-active'],
    3.0
  );

  // Light borders & focus
  checkContrast(
    'Light --cl-input-border on --cl-input-bg (themes.ts)',
    tsLight['--cl-input-border'],
    tsLight['--cl-input-bg'],
    3.0
  );
  checkContrast(
    'Light --cl-border on --cl-bg (themes.ts)',
    tsLight['--cl-border'],
    tsLight['--cl-bg'],
    3.0
  );
  checkContrast(
    'Light --cl-border on --cl-bg-elevated (themes.ts)',
    tsLight['--cl-border'],
    tsLight['--cl-bg-elevated'],
    3.0
  );
  checkContrast(
    'Light --cl-border-strong on --cl-bg (themes.ts)',
    tsLight['--cl-border-strong'],
    tsLight['--cl-bg'],
    3.0
  );
  checkContrast(
    'Light --cl-focus-border on --cl-input-bg (themes.ts)',
    tsLight['--cl-focus-border'],
    tsLight['--cl-input-bg'],
    3.0
  );
  checkContrast(
    'Light --cl-focus-border on --cl-list-active (themes.ts)',
    tsLight['--cl-focus-border'],
    tsLight['--cl-list-active'],
    3.0
  );

  // High-contrast borders & focus
  checkContrast(
    'HC --cl-input-border on --cl-input-bg (themes.ts)',
    tsHc['--cl-input-border'],
    tsHc['--cl-input-bg'],
    3.0
  );
  checkContrast('HC --cl-border on --cl-bg (themes.ts)', tsHc['--cl-border'], tsHc['--cl-bg'], 3.0);
  checkContrast(
    'HC --cl-focus-border on --cl-bg (themes.ts)',
    tsHc['--cl-focus-border'],
    tsHc['--cl-bg'],
    3.0
  );
  checkContrast(
    'HC --cl-border on --cl-bg (code-lab.css)',
    cssHc['--cl-border'],
    cssHc['--cl-bg'],
    3.0
  );
  checkContrast(
    'HC --cl-focus-border on --cl-list-active (code-lab.css)',
    cssHc['--cl-focus-border'],
    cssHc['--cl-list-active'],
    3.0
  );

  // Cloud IDE borders (examples/cloud-ide/src/pages/index.astro)
  const cloudDark = parseCssBlockTokens(cloudIdeAstro, /:root,\s*\n\s*\[data-theme="dark"\]\s*\{/);
  const cloudLight = parseCssBlockTokens(cloudIdeAstro, /\[data-theme="light"\]\s*\{/);
  checkContrast('Cloud IDE dark --border on --bg', cloudDark['--border'], cloudDark['--bg'], 3.0);
  checkContrast(
    'Cloud IDE dark --border on --surface',
    cloudDark['--border'],
    cloudDark['--surface'],
    3.0
  );
  checkContrast(
    'Cloud IDE light --border on --surface',
    cloudLight['--border'],
    cloudLight['--surface'],
    3.0
  );
  checkContrast(
    'Cloud IDE light --border on --bg',
    cloudLight['--border'],
    cloudLight['--bg'],
    3.0
  );
  checkContrast(
    'Cloud IDE light --border-strong on --bg',
    cloudLight['--border-strong'],
    cloudLight['--bg'],
    3.0
  );

  // SQL embed borders (packages/sql/src/styles.ts)
  checkContrast('SQL dark --cl-border on --cl-bg', sqlDark['--cl-border'], sqlDark['--cl-bg'], 3.0);
  checkContrast(
    'SQL dark --cl-border on --cl-surface',
    sqlDark['--cl-border'],
    sqlDark['--cl-surface'],
    3.0
  );
  checkContrast(
    'SQL dark --cl-border on --cl-sql-gutter-bg',
    sqlDark['--cl-border'],
    sqlDark['--cl-sql-gutter-bg'],
    3.0
  );
  checkContrast(
    'SQL dark --cl-border-strong on --cl-surface-hover',
    sqlDark['--cl-border-strong'],
    sqlDark['--cl-surface-hover'],
    3.0
  );
  checkContrast(
    'SQL dark --cl-sql-info-border on --cl-sql-info-bg',
    sqlDark['--cl-sql-info-border'],
    sqlDark['--cl-sql-info-bg'],
    3.0
  );
  checkContrast(
    'SQL dark .cl-sql-completions --cl-border on --cl-sql-popup-bg',
    sqlCompDark['--cl-border'],
    sqlCompDark['--cl-sql-popup-bg'],
    3.0
  );
  checkContrast(
    'SQL light --cl-border on --cl-bg',
    sqlLight['--cl-border'],
    sqlLight['--cl-bg'],
    3.0
  );
  checkContrast(
    'SQL light --cl-border on --cl-surface',
    sqlLight['--cl-border'],
    sqlLight['--cl-surface'],
    3.0
  );
  checkContrast(
    'SQL light --cl-border on --cl-sql-gutter-bg',
    sqlLight['--cl-border'],
    sqlLight['--cl-sql-gutter-bg'],
    3.0
  );
  checkContrast(
    'SQL light --cl-border-strong on --cl-surface-hover',
    sqlLight['--cl-border-strong'],
    sqlLight['--cl-surface-hover'],
    3.0
  );
  checkContrast(
    'SQL light --cl-sql-info-border on --cl-sql-info-bg',
    sqlLight['--cl-sql-info-border'],
    sqlLight['--cl-sql-info-bg'],
    3.0
  );
  checkContrast(
    'SQL light .cl-sql-completions --cl-border on --cl-sql-popup-bg',
    sqlCompLight['--cl-border'],
    sqlCompLight['--cl-sql-popup-bg'],
    3.0
  );

  // Standalone sample borders (src/sample.html)
  checkContrast(
    'sample.html dark --border on --bg',
    sampleDark['--border'],
    sampleDark['--bg'],
    3.0
  );
  checkContrast(
    'sample.html dark --border on --surface',
    sampleDark['--border'],
    sampleDark['--surface'],
    3.0
  );
  checkContrast(
    'sample.html dark --border-strong on --surface',
    sampleDark['--border-strong'],
    sampleDark['--surface'],
    3.0
  );
  checkContrast(
    'sample.html light --border on --bg',
    sampleLight['--border'],
    sampleLight['--bg'],
    3.0
  );
  checkContrast(
    'sample.html light --border on --surface',
    sampleLight['--border'],
    sampleLight['--surface'],
    3.0
  );
  checkContrast(
    'sample.html light --border-strong on --bg',
    sampleLight['--border-strong'],
    sampleLight['--bg'],
    3.0
  );
  checkContrast(
    'sample.html light --border-strong on --surface',
    sampleLight['--border-strong'],
    sampleLight['--surface'],
    3.0
  );

  // 4. Focus Indicator CSS Guardrails (WCAG 2.2 SC 1.4.11 & forced-colors compatibility)
  console.log('\n4. Focus Indicator Guardrails (src/code-lab.css)');

  checkAssertion(
    '.codelab-btn--stop:hover uses var(--cl-red-fg) instead of hardcoded #ffffff',
    () => {
      const m = /\.codelab-btn--stop:hover\s*\{([^}]*)\}/.exec(css);
      assert.ok(m, 'Missing .codelab-btn--stop:hover rule');
      assert.match(
        m[1],
        /color:\s*var\(--cl-red-fg/,
        'Must use var(--cl-red-fg) for stop button hover text'
      );
      assert.doesNotMatch(m[1], /color:\s*#ffffff\b/i, 'Must not hardcode #ffffff on --cl-red');
    }
  );

  checkAssertion(
    '.codelab-select/input/textarea:focus uses --cl-focus-border and explicit outline',
    () => {
      const m =
        /\.codelab-select:focus,\s*\n\.codelab-input:focus,\s*\n\.codelab-textarea:focus\s*\{([^}]*)\}/.exec(
          css
        );
      assert.ok(m, 'Missing .codelab-select/.codelab-input/.codelab-textarea:focus rule');
      assert.match(
        m[1],
        /border-color:\s*var\(--cl-focus-border\)/,
        'Must set border-color to var(--cl-focus-border)'
      );
      assert.match(
        m[1],
        /outline:\s*\d+px\s+solid\s+var\(--cl-focus-border\)/,
        'Must set explicit outline with var(--cl-focus-border)'
      );
      assert.doesNotMatch(m[1], /outline:\s*none\b/i, 'Must not remove outline with outline: none');
    }
  );

  checkAssertion(
    '.codelab-split-menu__item:focus-visible uses explicit outline with --cl-focus-border or --cl-focus-ring',
    () => {
      const m = /\.codelab-split-menu__item:focus-visible\s*\{([^}]*)\}/.exec(css);
      assert.ok(m, 'Missing .codelab-split-menu__item:focus-visible rule');
      assert.match(
        m[1],
        /outline:\s*\d+px\s+solid\s+var\(--cl-focus-(?:border|ring)\)/,
        'Must set explicit outline with var(--cl-focus-border) or var(--cl-focus-ring)'
      );
      assert.doesNotMatch(m[1], /outline:\s*none\b/i, 'Must not remove outline with outline: none');
    }
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main();
