#!/usr/bin/env node
'use strict';

/**
 * Emmet 2.0 + Built-In & Workspace `.vscode/*.code-snippets` Test Suite
 *
 * Verifies:
 * 1. Official browser-safe `emmet` adapter bundled strictly in `dist/chunks/intellisense.js`
 * 2. HTML Emmet 2.0 expansion (nesting > 3, siblings, attributes, text, numbering, grouping, tab stops)
 * 3. JSX/TSX Emmet expansion (`className`, `htmlFor`, self-closing void elements) gated by `.jsx`/`.tsx` URI
 * 4. Guardrails rejecting comments, string literals, imports, member expressions, and plain `.js`/`.ts` files
 * 5. CSS/SCSS/Less Emmet expansion (`df`, `fdc`, `jcc`, `m10-20`, `p16-24`) coexisting with `--var` completions
 * 6. Built-in snippets for HTML, CSS, SCSS, Less, JS, TS, and JSX/TSX with `InsertAsSnippet`
 * 7. Workspace `.vscode/*.code-snippets` JSONC parsing, `scope`, `prefix`/`body` arrays, caching, live updates, and malformed-file resilience
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DIST, loadCodeLab } = require('./helpers/load');

loadCodeLab();
const intel = require(path.join(DIST, 'chunks', 'intellisense.js'));

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

function createMockMonaco() {
  const completionProviders = new Map();
  const hoverProviders = new Map();

  const monaco = {
    Uri: {
      file: (p) => ({ path: p, toString: () => `file://${p}` }),
      parse: (u) => ({ path: u.replace(/^file:\/\//, ''), toString: () => u })
    },
    editor: {
      defineTheme: () => {}
    },
    languages: {
      CompletionItemKind: {
        Snippet: 27,
        Variable: 5,
        Keyword: 17,
        Function: 1,
        Field: 4,
        Struct: 6
      },
      CompletionItemInsertTextRule: {
        InsertAsSnippet: 4
      },
      registerCompletionItemProvider(lang, provider) {
        if (!completionProviders.has(lang)) completionProviders.set(lang, []);
        completionProviders.get(lang).push(provider);
        return { dispose: () => {} };
      },
      registerHoverProvider(lang, provider) {
        if (!hoverProviders.has(lang)) hoverProviders.set(lang, []);
        hoverProviders.get(lang).push(provider);
        return { dispose: () => {} };
      }
    }
  };

  function provideAllCompletions(lang, model, position) {
    const providers = completionProviders.get(lang) || [];
    const out = [];
    for (const p of providers) {
      const res = p.provideCompletionItems(model, position);
      if (res && Array.isArray(res.suggestions)) {
        out.push(...res.suggestions);
      }
    }
    return out;
  }

  return { monaco, completionProviders, hoverProviders, provideAllCompletions };
}

function createMockModel(content, relPath, langId) {
  const lines = String(content).split('\n');
  return {
    uri: relPath
      ? { path: `/workspace/${relPath}`, toString: () => `file:///workspace/${relPath}` }
      : undefined,
    getLineCount: () => lines.length,
    getLineContent: (lineNumber) => lines[lineNumber - 1] || '',
    getValue: () => content,
    getLanguageId: () => langId || 'plaintext',
    getWordUntilPosition(pos) {
      const line = lines[pos.lineNumber - 1] || '';
      const prefix = line.slice(0, Math.max(0, pos.column - 1));
      const m = prefix.match(/([a-zA-Z0-9_-]+)$/);
      const word = m ? m[1] : '';
      return {
        word,
        startColumn: pos.column - word.length,
        endColumn: pos.column
      };
    },
    getWordAtPosition(pos) {
      const w = this.getWordUntilPosition(pos);
      return w.word ? w : null;
    }
  };
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Emmet 2.0 + Built-In & Workspace Snippets Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('dist/chunks/intellisense.js exports Emmet and snippet helpers; dist/code-lab.js stays free of emmet', () => {
    assert.equal(typeof intel.initializeMonacoIntelligence, 'function');
    assert.equal(typeof intel.expandEmmetAbbreviation, 'function');
    assert.equal(typeof intel.parseWorkspaceCodeSnippets, 'function');
    assert.equal(typeof intel.getBuiltinSnippetsForLanguage, 'function');
    assert.equal(typeof intel.createWorkspaceSnippetLoader, 'function');

    const coreBundle = fs.readFileSync(path.join(DIST, 'code-lab.js'), 'utf8');
    assert.ok(
      !coreBundle.includes('@emmetio/abbreviation') &&
        !coreBundle.includes('STYLESHEET_EXTRA_SNIPPETS'),
      'emmet and snippet tables must stay inside dist/chunks/intellisense.js'
    );
  });

  let workspaceFiles = {
    'styles/theme.css': ':root {\n  --primary: #3b82f6;\n  --surface-bg: #111827;\n}\n'
  };
  const { monaco, provideAllCompletions } = createMockMonaco();
  intel.initializeMonacoIntelligence(monaco, () => workspaceFiles);

  await test('HTML Emmet expands ul.list>li.item*3>a[href="#"]{Item $} with numbered links, tab stops, and clean preview', () => {
    const abbr = 'ul.list>li.item*3>a[href="#"]{Item $}';
    const model = createMockModel(`  ${abbr}`, 'index.html', 'html');
    const suggestions = provideAllCompletions('html', model, {
      lineNumber: 1,
      column: 3 + abbr.length
    });
    const emmetItem = suggestions.find((s) => s.detail === 'Emmet Abbreviation');
    assert.ok(emmetItem, 'expected an Emmet Abbreviation suggestion');
    assert.equal(emmetItem.insertTextRules, 4, 'must use InsertAsSnippet');
    assert.ok(emmetItem.insertText.includes('<ul class="list">'));
    assert.ok(emmetItem.insertText.includes('<li class="item"><a href="#">Item 1</a></li>'));
    assert.ok(emmetItem.insertText.includes('<li class="item"><a href="#">Item 2</a></li>'));
    assert.ok(emmetItem.insertText.includes('<li class="item"><a href="#">Item 3</a></li>'));
    assert.ok(
      /\$\{\d+(?::[^}]*)?\}|\$0/.test(emmetItem.insertText),
      'expanded HTML Emmet must include Monaco tab stop syntax'
    );
    assert.ok(
      emmetItem.documentation &&
        emmetItem.documentation.value.includes('```html\n') &&
        !emmetItem.documentation.value.includes('$0'),
      'documentation preview must be clean markdown without raw snippet markers'
    );
  });

  await test('HTML Emmet supports depth > 3, grouping, siblings, and ! boilerplate with sequential tab stops', () => {
    const deep = intel.expandEmmetAbbreviation(
      '(header>nav>ul>li>a{Home})+(main>section>p)',
      'html'
    );
    assert.ok(deep);
    assert.ok(deep.expanded.includes('<header>'));
    assert.ok(deep.expanded.includes('<nav>'));
    assert.ok(deep.expanded.includes('<main>'));
    assert.ok(deep.expanded.includes('<p>${1}</p>') || deep.expanded.includes('<p>$0</p>'));

    const bang = intel.expandEmmetAbbreviation('!', 'html');
    assert.ok(bang);
    assert.ok(bang.expanded.includes('<!DOCTYPE html>'));
    assert.ok(bang.expanded.includes('${1:'));
    assert.ok(bang.expanded.includes('$0'));
    assert.ok(!bang.preview.includes('${'));
  });

  await test('HTML Emmet escapes literal $ in text and skips HTML comments, open tags, and script/style blocks', () => {
    const price = intel.expandEmmetAbbreviation('span{Price \\$100}', 'html');
    assert.ok(price);
    assert.ok(price.expanded.includes('\\$100'), 'literal $ must be escaped for Monaco snippets');
    assert.ok(price.preview.includes('Price $100'), 'preview must unescape literal $');

    const commentModel = createMockModel('<!-- div.card', 'index.html', 'html');
    assert.equal(
      provideAllCompletions('html', commentModel, { lineNumber: 1, column: 14 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger Emmet inside HTML comments'
    );

    const openTagModel = createMockModel('<div class="card', 'index.html', 'html');
    assert.equal(
      provideAllCompletions('html', openTagModel, { lineNumber: 1, column: 17 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger Emmet inside open HTML tag attributes'
    );

    const scriptModel = createMockModel('<script>\ndiv.card\n</script>', 'index.html', 'html');
    assert.equal(
      provideAllCompletions('html', scriptModel, { lineNumber: 2, column: 9 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger HTML Emmet inside <script> blocks'
    );
  });

  await test('JSX/TSX Emmet expands div.card>h2{Title}+p.body with className, htmlFor, and self-closing void elements', () => {
    const tsxCode = 'export function App() {\n  return (\n    div.card>h2{Title}+p.body\n  );\n}';
    const tsxModel = createMockModel(tsxCode, 'src/App.tsx', 'typescript');
    const tsxSuggestions = provideAllCompletions('typescript', tsxModel, {
      lineNumber: 3,
      column: 4 + 'div.card>h2{Title}+p.body'.length + 1
    });
    const tsxEmmet = tsxSuggestions.find((s) => s.detail === 'Emmet Abbreviation');
    assert.ok(tsxEmmet, 'expected Emmet completion in .tsx file');
    assert.ok(tsxEmmet.insertText.includes('className="card"'));
    assert.ok(tsxEmmet.insertText.includes('className="body"'));
    assert.ok(tsxEmmet.insertText.includes('<h2>Title</h2>'));
    assert.ok(!tsxEmmet.insertText.includes(' class="'));

    const jsxCode = 'export function Form() {\n  return (\n    label[for=email]+input\n  );\n}';
    const jsxModel = createMockModel(jsxCode, 'src/Form.jsx', 'javascript');
    const jsxSuggestions = provideAllCompletions('javascript', jsxModel, {
      lineNumber: 3,
      column: 4 + 'label[for=email]+input'.length + 1
    });
    const jsxEmmet = jsxSuggestions.find((s) => s.detail === 'Emmet Abbreviation');
    assert.ok(jsxEmmet, 'expected Emmet completion in .jsx file');
    assert.ok(jsxEmmet.insertText.includes('htmlFor="email"'), 'must map for -> htmlFor in JSX');
    assert.ok(/<input[^>]*\/>/.test(jsxEmmet.insertText), 'void elements must self-close in JSX');
  });

  await test('Plain .ts/.js files and JSX comments/strings/imports/member access do NOT trigger markup Emmet', () => {
    const plainTs = createMockModel(
      'export function run() {\n  return (\n    div.card>h2{Title}+p.body\n  );\n}',
      'src/index.ts',
      'typescript'
    );
    assert.equal(
      provideAllCompletions('typescript', plainTs, { lineNumber: 3, column: 30 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'plain .ts file must not trigger markup Emmet'
    );

    const plainJs = createMockModel('div.card>h2{Title}+p.body', 'src/index.js', 'javascript');
    assert.equal(
      provideAllCompletions('javascript', plainJs, { lineNumber: 1, column: 26 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'plain .js file must not trigger markup Emmet'
    );

    const guardCases = [
      { label: 'line comment', code: '// div.card>h2{Title}', col: 22 },
      { label: 'block comment', code: '/* div.card>h2{Title}', col: 22 },
      { label: 'string literal', code: 'const s = "div.card>h2{Title}', col: 30 },
      { label: 'import statement', code: "import React from 'react'", col: 13 },
      { label: 'JS member expression', code: 'console.log', col: 12 }
    ];
    for (const c of guardCases) {
      const m = createMockModel(c.code, 'src/App.tsx', 'typescript');
      const hasEmmet = provideAllCompletions('typescript', m, {
        lineNumber: 1,
        column: c.col
      }).some((s) => s.detail === 'Emmet Abbreviation');
      assert.equal(hasEmmet, false, `must not trigger JSX Emmet inside ${c.label}`);
    }
  });

  await test('CSS/SCSS/Less Emmet expands df, fdc, jcc, m10-20, p16-24 inside blocks and coexists with --var completions', () => {
    const cases = [
      ['df', 'display: flex;'],
      ['fdc', 'flex-direction: column;'],
      ['jcc', 'justify-content: center;'],
      ['m10-20', 'margin: 10px 20px;'],
      ['p16-24', 'padding: 16px 24px;']
    ];
    for (const lang of ['css', 'scss', 'less']) {
      for (const [abbr, expected] of cases) {
        const model = createMockModel(`.card {\n  ${abbr}\n}`, `styles/app.${lang}`, lang);
        const suggestions = provideAllCompletions(lang, model, {
          lineNumber: 2,
          column: 3 + abbr.length
        });
        const emmetItem = suggestions.find((s) => s.detail === 'Emmet Abbreviation');
        assert.ok(emmetItem, `expected Emmet suggestion for "${abbr}" in ${lang}`);
        assert.equal(emmetItem.insertText, expected);
      }

      // Verify --var coexistence
      const varModel = createMockModel('.card {\n  color: var(--\n}', `styles/app.${lang}`, lang);
      const varSuggestions = provideAllCompletions(lang, varModel, { lineNumber: 2, column: 16 });
      assert.ok(
        varSuggestions.some((s) => s.label === '--primary'),
        `--var completions must still work in ${lang}`
      );
      assert.equal(
        varSuggestions.some((s) => s.detail === 'Emmet Abbreviation'),
        false,
        `Emmet must not trigger on --var prefix in ${lang}`
      );
    }
  });

  await test('Stylesheet Emmet skips selector lines, nested selectors, comments, and unknown identifiers', () => {
    const selectorModel = createMockModel('df', 'styles/app.css', 'css');
    assert.equal(
      provideAllCompletions('css', selectorModel, { lineNumber: 1, column: 3 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger stylesheet Emmet outside declaration blocks'
    );

    const nestedSelectorModel = createMockModel(
      '.parent {\n  .child\n}',
      'styles/app.scss',
      'scss'
    );
    assert.equal(
      provideAllCompletions('scss', nestedSelectorModel, { lineNumber: 2, column: 9 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger stylesheet Emmet on nested SCSS selector lines'
    );

    const commentModel = createMockModel('.card {\n  /* df\n}', 'styles/app.css', 'css');
    assert.equal(
      provideAllCompletions('css', commentModel, { lineNumber: 2, column: 8 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not trigger stylesheet Emmet inside comments'
    );

    const unknownModel = createMockModel('.card {\n  notarealprop\n}', 'styles/app.css', 'css');
    assert.equal(
      provideAllCompletions('css', unknownModel, { lineNumber: 2, column: 15 }).some(
        (s) => s.detail === 'Emmet Abbreviation'
      ),
      false,
      'must not fabricate bogus CSS properties for unknown words'
    );
  });

  await test('Built-in snippets appear with InsertAsSnippet across HTML, CSS, JS, TS, and JSX/TSX', () => {
    const checkSnippet = (lang, file, prefix) => {
      const m = createMockModel(prefix, file, lang);
      const list = provideAllCompletions(lang, m, { lineNumber: 1, column: prefix.length + 1 });
      const found = list.find((s) => s.label === prefix && s.insertTextRules === 4);
      assert.ok(found, `expected built-in snippet "${prefix}" in ${file} (${lang})`);
      assert.ok(
        /\$\{\d+(?::[^}]*)?\}|\$0/.test(found.insertText),
        `snippet "${prefix}" must include interactive placeholders`
      );
      return found;
    };

    checkSnippet('html', 'index.html', 'html5');
    checkSnippet('css', 'styles.css', 'flexcenter');
    checkSnippet('javascript', 'main.js', 'trycatch');
    checkSnippet('typescript', 'main.ts', 'iface');
    const rfcTsx = checkSnippet('typescript', 'App.tsx', 'rfc');
    assert.ok(rfcTsx.insertText.includes('Props'), 'TSX rfc snippet should include typed Props');
    checkSnippet('javascript', 'App.jsx', 'rfc');

    // `rfc` should not pollute plain `.ts` files
    const plainTs = createMockModel('rfc', 'main.ts', 'typescript');
    assert.equal(
      provideAllCompletions('typescript', plainTs, { lineNumber: 1, column: 4 }).some(
        (s) => s.label === 'rfc'
      ),
      false,
      'React JSX/TSX rfc snippet should not appear in plain .ts files'
    );
  });

  await test('Workspace .vscode/*.code-snippets honors JSONC comments, scope, prefix/body arrays, live updates, caching, and malformed files', () => {
    workspaceFiles = {
      ...workspaceFiles,
      '.vscode/team.code-snippets': `{
        // Team custom snippets with JSONC comments & trailing commas
        "Team API Handler": {
          "scope": "typescript, typescriptreact",
          "prefix": ["apihandler", "teamapi"],
          "body": [
            "export async function \${1:handler}(req: Request) {",
            "  return Response.json({ ok: true });$0",
            "}"
          ],
          "description": "Scaffold a team API route handler",
        },
        /* Global banner snippet (no scope) */
        "License Header": {
          "prefix": "lichead",
          "body": "// Copyright \${1:2026} Team$0",
        },
      }`,
      '.vscode/broken.code-snippets': '{ this is not valid jsonc !!!'
    };

    const tsModel = createMockModel('apihandler', 'src/api.ts', 'typescript');
    const tsSuggestions = provideAllCompletions('typescript', tsModel, {
      lineNumber: 1,
      column: 11
    });
    const apiSnip = tsSuggestions.find((s) => s.label === 'apihandler');
    const aliasSnip = tsSuggestions.find((s) => s.label === 'teamapi');
    const globalSnip = tsSuggestions.find((s) => s.label === 'lichead');
    assert.ok(apiSnip, 'expected apihandler workspace snippet in .ts');
    assert.ok(aliasSnip, 'expected second prefix alias teamapi in .ts');
    assert.ok(globalSnip, 'expected unscoped workspace snippet in .ts');
    assert.ok(apiSnip.detail.includes('Scaffold a team API route handler'));
    assert.equal(apiSnip.insertTextRules, 4);

    // Scope filtering: apihandler must NOT appear in HTML, while global lichead DOES appear
    const htmlModel = createMockModel('apihandler', 'index.html', 'html');
    const htmlSuggestions = provideAllCompletions('html', htmlModel, {
      lineNumber: 1,
      column: 11
    });
    assert.equal(
      htmlSuggestions.some((s) => s.label === 'apihandler'),
      false,
      'scoped typescript snippet must not appear in HTML'
    );
    assert.ok(
      htmlSuggestions.some((s) => s.label === 'lichead'),
      'unscoped workspace snippet must appear in HTML'
    );

    // Live update: modifying `.vscode/team.code-snippets` updates completions automatically
    workspaceFiles = {
      ...workspaceFiles,
      '.vscode/team.code-snippets': JSON.stringify({
        'Updated Snippet': {
          scope: 'typescript',
          prefix: 'updatedsnip',
          body: 'const updated = ${1:true};$0',
          description: 'Updated live'
        }
      })
    };
    const updatedSuggestions = provideAllCompletions('typescript', tsModel, {
      lineNumber: 1,
      column: 11
    });
    assert.ok(
      updatedSuggestions.some((s) => s.label === 'updatedsnip'),
      'updated workspace snippet must appear immediately'
    );
    assert.equal(
      updatedSuggestions.some((s) => s.label === 'apihandler'),
      false,
      'removed snippet must disappear after file edit'
    );

    // Content-based caching verification
    let parseCount = 0;
    const countingLoader = intel.createWorkspaceSnippetLoader((raw) => {
      parseCount++;
      return intel.parseJsoncSafe(raw);
    });
    const sampleFiles = {
      '.vscode/cached.code-snippets': '{"Test":{"prefix":"t1","body":"ok$0"}}'
    };
    countingLoader.getSnippets(sampleFiles);
    countingLoader.getSnippets(sampleFiles);
    assert.equal(parseCount, 1, 'unchanged snippet file must be served from cache');
    countingLoader.getSnippets({
      '.vscode/cached.code-snippets': '{"Test":{"prefix":"t2","body":"changed$0"}}'
    });
    assert.equal(parseCount, 2, 'modified snippet file must invalidate cache and re-parse');
  });

  console.log(`\n${'─'.repeat(78)}`);
  console.log(`Emmet & Snippets Suite: ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    process.exit(1);
  }
})();
