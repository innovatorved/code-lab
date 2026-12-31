#!/usr/bin/env node
/**
 * Zero-dependency architectural & quality linter for @innovatorved/code-lab.
 *
 * Uses the already-installed TypeScript compiler AST + source checks to enforce:
 *   1. Zero empty or comment-only `catch` blocks across `src/`, `packages/`, `examples/cloud-ide/src/`, and `tools/`.
 *   2. `@ts-nocheck` is restricted to the legacy allowlist (forbidden outside allowlisted `src/` files).
 *   3. Strict modules (`src/` and `packages/` `.ts` files not in `tsconfig.strict.json` `exclude`) must not use `any`.
 *   4. 4-layer one-way package DAG, `index.ts` encapsulation, 0 cycles, and 0 DOM globals in `core`.
 *   5. Prefer `Object.hasOwn()` over legacy `hasOwnProperty.call()` across scanned directories.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { checkBoundaries } = require('./check-boundaries');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = [
  path.join(ROOT, 'src'),
  path.join(ROOT, 'packages'),
  path.join(ROOT, 'examples', 'cloud-ide', 'src'),
  path.join(ROOT, 'tools')
];

const TS_NOCHECK_ALLOWLIST = new Set();

const TS_NOCHECK_RE = /^\s*\/\/\/?\s*@ts-nocheck\b/m;

const EMPTY_CATCH_RE =
  /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*\}/g;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(?:ts|js|astro)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

function lineAndCol(sourceFile, pos) {
  const lc = sourceFile.getLineAndCharacterOfPosition(pos);
  return `${lc.line + 1}:${lc.character + 1}`;
}

function isObjectPrototypeHasOwnPropertyCall(node) {
  if (!ts.isCallExpression(node)) return false;
  const callExpr = node.expression;
  if (!ts.isPropertyAccessExpression(callExpr) || callExpr.name.text !== 'call') return false;
  const hasOwnExpr = callExpr.expression;
  if (!ts.isPropertyAccessExpression(hasOwnExpr) || hasOwnExpr.name.text !== 'hasOwnProperty') {
    return false;
  }
  const protoExpr = hasOwnExpr.expression;
  if (!ts.isPropertyAccessExpression(protoExpr) || protoExpr.name.text !== 'prototype') {
    return false;
  }
  return ts.isIdentifier(protoExpr.expression) && protoExpr.expression.text === 'Object';
}

const strictConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'tsconfig.strict.json'), 'utf8'));
const strictExcluded = new Set(Array.isArray(strictConfig.exclude) ? strictConfig.exclude : []);

const violations = [];
const files = [];
for (const dir of SCAN_DIRS) {
  walk(dir, files);
}
files.sort();

let strictCheckedCount = 0;

for (const absPath of files) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
  const source = fs.readFileSync(absPath, 'utf8');

  // 1. @ts-nocheck allowlist check (comment directives only)
  if (TS_NOCHECK_RE.test(source) && !TS_NOCHECK_ALLOWLIST.has(rel)) {
    violations.push(
      `${rel}:1:1: [no-ts-nocheck] @ts-nocheck is forbidden outside the legacy allowlist`
    );
  }

  // 2. Regex check for empty or comment-only catch blocks
  EMPTY_CATCH_RE.lastIndex = 0;
  let match;
  while ((match = EMPTY_CATCH_RE.exec(source)) !== null) {
    const before = source.slice(0, match.index);
    const line = before.split('\n').length;
    violations.push(`${rel}:${line}:1: [no-empty-catch] Empty or comment-only catch block`);
  }

  if (rel.endsWith('.astro')) {
    continue;
  }

  // 3. TypeScript AST checks
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  );

  const isStrictModule =
    rel.endsWith('.ts') &&
    (rel.startsWith('src/') || rel.startsWith('packages/')) &&
    !strictExcluded.has(rel);
  if (isStrictModule) strictCheckedCount++;

  function visit(node) {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      violations.push(
        `${rel}:${lineAndCol(sf, node.getStart(sf))}: [no-empty-catch] Catch block has 0 statements`
      );
    }
    if (isStrictModule && node.kind === ts.SyntaxKind.AnyKeyword) {
      violations.push(
        `${rel}:${lineAndCol(sf, node.getStart(sf))}: [no-explicit-any] 'any' is forbidden in strict module ${rel}`
      );
    }
    if (isObjectPrototypeHasOwnPropertyCall(node)) {
      violations.push(
        `${rel}:${lineAndCol(sf, node.getStart(sf))}: [prefer-object-has-own] Use Object.hasOwn() instead of legacy hasOwnProperty.call()`
      );
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
}

const boundaryResult = checkBoundaries(ROOT);
if (!boundaryResult.ok) {
  violations.push(...boundaryResult.violations);
}

if (violations.length > 0) {
  console.error(`✗ Lint failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `✓ Lint passed (${files.length} source files checked, 0 empty catches, ${strictCheckedCount} strict modules verified, ${boundaryResult.packageCount} workspace boundaries clean)`
);
