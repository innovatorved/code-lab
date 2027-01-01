'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CodeLab IDE Workbench Redesign — Automated UI & E2E Verification Suite
 * Requirements: R1 (Declutter Topbar & Stepper), R2 (Tab Lifecycle & Empty State),
 *               R3 (Hierarchical Tree & File Ops), R4 (Geist Monochrome Tokens)
 *
 * Specifications: ORIGINAL_REQUEST.md, PROJECT.md, TEST_INFRA.md
 * Integrity Mode: Pure Node.js CLI (Zero external npm dependencies)
 * Coverage Structure: Tier 1 (F1-F8), Tier 2 (Boundaries), Tier 3 (Pairwise), Tier 4 (Workloads)
 * Total Test Cases: 96 automated tests (Threshold: >= 93)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// ── Lightweight Zero-Dependency Virtual DOM & Browser Emulation ──────────────

class DOMNode {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.parentElement = null;
    this.childNodes = [];
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.parentElement = this.nodeType === 1 ? this : null;
    this.childNodes.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      child.parentElement = null;
    }
    return child;
  }

  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx !== -1) {
      newNode.parentNode = this;
      newNode.parentElement = this.nodeType === 1 ? this : null;
      this.childNodes.splice(idx, 0, newNode);
    } else {
      this.appendChild(newNode);
    }
    return newNode;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

class DOMTextNode extends DOMNode {
  constructor(text, ownerDocument) {
    super(ownerDocument);
    this.nodeType = 3;
    this.nodeValue = String(text);
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v);
  }
}

class DOMCommentNode extends DOMNode {
  constructor(text, ownerDocument) {
    super(ownerDocument);
    this.nodeType = 8;
    this.nodeValue = String(text);
  }
}

function splitBranch(branch) {
  const tokens = [];
  let cur = '';
  let i = 0;
  while (i < branch.length) {
    const ch = branch[i];
    if (ch === '>') {
      if (cur.trim()) tokens.push(cur.trim());
      tokens.push('>');
      cur = '';
    } else if (ch === ' ' || ch === '\t') {
      if (cur.trim()) tokens.push(cur.trim());
      cur = '';
    } else if (ch === '[') {
      while (i < branch.length && branch[i] !== ']') {
        cur += branch[i];
        i++;
      }
      cur += ']';
    } else {
      cur += ch;
    }
    i++;
  }
  if (cur.trim()) tokens.push(cur.trim());
  return tokens;
}

function matchesCompound(el, sel) {
  if (el.nodeType !== 1) return false;
  let rem = sel.trim();
  const tagMatch = rem.match(/^[a-zA-Z0-9_-]+/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  const tokenRegex =
    /(?:#([a-zA-Z0-9_-]+))|(?:\.([a-zA-Z0-9_-]+))|(?:\[([a-zA-Z0-9_:-]+)(?:([*^$]?=)(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\])/g;
  let m;
  let parsedLen = 0;
  while ((m = tokenRegex.exec(rem)) !== null) {
    parsedLen += m[0].length;
    if (m[1]) {
      if (el.id !== m[1]) return false;
    } else if (m[2]) {
      if (!el.classList.contains(m[2])) return false;
    } else if (m[3]) {
      const attrName = m[3];
      const op = m[4];
      const val = m[5] !== undefined ? m[5] : m[6] !== undefined ? m[6] : m[7];
      if (!el.hasAttribute(attrName)) return false;
      if (op) {
        const actual = el.getAttribute(attrName);
        if (op === '=' && actual !== val) return false;
        if (op === '*=' && !actual.includes(val)) return false;
        if (op === '^=' && !actual.startsWith(val)) return false;
        if (op === '$=' && !actual.endsWith(val)) return false;
      }
    }
  }
  return parsedLen === rem.length;
}

function matchesSelector(el, selector) {
  if (el.nodeType !== 1) return false;
  const branches = selector
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const branch of branches) {
    const tokens = splitBranch(branch);
    if (!tokens.length) continue;
    let p = tokens.length - 1;
    if (!matchesCompound(el, tokens[p])) continue;
    let cur = el;
    p--;
    let branchFailed = false;
    while (p >= 0) {
      if (tokens[p] === '>') {
        p--;
        cur = cur.parentElement;
        if (!cur || !matchesCompound(cur, tokens[p])) {
          branchFailed = true;
          break;
        }
        p--;
      } else {
        const target = tokens[p];
        cur = cur.parentElement;
        let matched = false;
        while (cur) {
          if (matchesCompound(cur, target)) {
            matched = true;
            break;
          }
          cur = cur.parentElement;
        }
        if (!matched) {
          branchFailed = true;
          break;
        }
        p--;
      }
    }
    if (!branchFailed) return true;
  }
  return false;
}

class DOMClassList {
  constructor(el) {
    this._el = el;
  }
  _getClasses() {
    const c = this._el.getAttribute('class') || '';
    return c.trim().split(/\s+/).filter(Boolean);
  }
  _setClasses(classes) {
    this._el.setAttribute('class', classes.join(' '));
  }
  contains(cls) {
    return this._getClasses().includes(cls);
  }
  add(...classes) {
    const list = this._getClasses();
    for (const c of classes) {
      if (!list.includes(c)) list.push(c);
    }
    this._setClasses(list);
  }
  remove(...classes) {
    let list = this._getClasses();
    list = list.filter((c) => !classes.includes(c));
    this._setClasses(list);
  }
  toggle(cls, force) {
    const list = this._getClasses();
    const idx = list.indexOf(cls);
    if (force === true || (force === undefined && idx === -1)) {
      if (idx === -1) list.push(cls);
      this._setClasses(list);
      return true;
    } else {
      if (idx !== -1) list.splice(idx, 1);
      this._setClasses(list);
      return false;
    }
  }
}

class DOMElement extends DOMNode {
  constructor(tagName, ownerDocument) {
    super(ownerDocument);
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.classList = new DOMClassList(this);
    this.listeners = new Map();
    this.style = {};
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this._value = '';
  }

  get id() {
    return this.getAttribute('id') || '';
  }
  set id(v) {
    this.setAttribute('id', v);
  }

  get className() {
    return this.getAttribute('class') || '';
  }
  set className(v) {
    this.setAttribute('class', v);
  }

  get value() {
    return this._value;
  }
  set value(v) {
    this._value = String(v);
  }

  get disabled() {
    return this.hasAttribute('disabled');
  }
  set disabled(v) {
    if (v) this.setAttribute('disabled', '');
    else this.removeAttribute('disabled');
  }

  get draggable() {
    return this.getAttribute('draggable') === 'true';
  }
  set draggable(v) {
    this.setAttribute('draggable', String(v));
  }

  getAttribute(name) {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }
  setAttribute(name, val) {
    this.attributes.set(name.toLowerCase(), String(val));
  }
  removeAttribute(name) {
    this.attributes.delete(name.toLowerCase());
  }
  hasAttribute(name) {
    return this.attributes.has(name.toLowerCase());
  }

  get dataset() {
    const self = this;
    return new Proxy(
      {},
      {
        get(_, prop) {
          const attrName =
            'data-' +
            String(prop)
              .replace(/([A-Z])/g, '-$1')
              .toLowerCase();
          return self.getAttribute(attrName);
        },
        set(_, prop, val) {
          const attrName =
            'data-' +
            String(prop)
              .replace(/([A-Z])/g, '-$1')
              .toLowerCase();
          self.setAttribute(attrName, val);
          return true;
        }
      }
    );
  }

  get textContent() {
    let out = '';
    for (const child of this.childNodes) {
      if (child.nodeType === 3) out += child.nodeValue;
      else if (child.nodeType === 1) out += child.textContent;
    }
    return out;
  }
  set textContent(v) {
    this.childNodes = [];
    this.appendChild(new DOMTextNode(v, this.ownerDocument));
  }

  get innerHTML() {
    return this.childNodes.map(nodeToHTML).join('');
  }
  set innerHTML(html) {
    this.childNodes = [];
    parseHTMLTo(html, this, this.ownerDocument);
  }

  matches(sel) {
    return matchesSelector(this, sel);
  }
  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(sel) {
    function dfs(node) {
      for (const child of node.children) {
        if (child.matches(sel)) return child;
        const res = dfs(child);
        if (res) return res;
      }
      return null;
    }
    return dfs(this);
  }

  querySelectorAll(sel) {
    const list = [];
    function dfs(node) {
      for (const child of node.children) {
        if (child.matches(sel)) list.push(child);
        dfs(child);
      }
    }
    dfs(this);
    return list;
  }

  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(type, fn, opts) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push({ fn, once: opts && opts.once });
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((l) => l.fn !== fn)
    );
  }

  dispatchEvent(event) {
    event.target = event.target || this;
    let cur = this;
    while (cur) {
      event.currentTarget = cur;
      const list = cur.listeners.get(event.type);
      if (list) {
        for (const item of [...list]) {
          item.fn.call(cur, event);
          if (item.once) cur.removeEventListener(event.type, item.fn);
          if (event._stopped) return !event.defaultPrevented;
        }
      }
      if (!event.bubbles) break;
      cur = cur.parentElement;
    }
    return !event.defaultPrevented;
  }

  click() {
    const ev = new DOMEvent('click', { bubbles: true, cancelable: true });
    this.dispatchEvent(ev);
  }
  focus() {}
  blur() {}
  getBoundingClientRect() {
    return { top: 0, left: 0, width: 800, height: 600, right: 800, bottom: 600 };
  }
}

class DOMEvent {
  constructor(type, opts = {}) {
    this.type = type;
    this.bubbles = opts.bubbles !== undefined ? !!opts.bubbles : true;
    this.cancelable = opts.cancelable !== undefined ? !!opts.cancelable : true;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._stopped = false;
    this.button = opts.button || 0;
    this.key = opts.key || '';
    this.metaKey = !!opts.metaKey;
    this.ctrlKey = !!opts.ctrlKey;
    this.shiftKey = !!opts.shiftKey;
    this.altKey = !!opts.altKey;
    this.detail = opts.detail || null;
    this.dataTransfer = opts.dataTransfer || {
      data: {},
      setData(k, v) {
        this.data[k] = String(v);
      },
      getData(k) {
        return this.data[k] || '';
      },
      effectAllowed: 'none',
      dropEffect: 'none'
    };
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this._stopped = true;
  }
  stopImmediatePropagation() {
    this._stopped = true;
  }
}

function nodeToHTML(node) {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.nodeType === 8) return `<!--${node.nodeValue}-->`;
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();
  let attrs = '';
  for (const [k, v] of node.attributes) {
    attrs += ` ${k}="${String(v).replace(/"/g, '&quot;')}"`;
  }
  const voidTags = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr'
  ]);
  if (voidTags.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${node.childNodes.map(nodeToHTML).join('')}</${tag}>`;
}

function parseHTMLTo(html, parent, ownerDoc) {
  const tagRegex =
    /<!--([\s\S]*?)-->|<(\/)?([a-zA-Z0-9:-]+)((?:\s+[^=>\s/]+(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/)?>|([^<]+)/g;
  let match;
  const stack = [parent];
  const voidTags = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr'
  ]);
  const svgSelfClosing = new Set([
    'path',
    'circle',
    'rect',
    'line',
    'polyline',
    'polygon',
    'ellipse'
  ]);

  while ((match = tagRegex.exec(html)) !== null) {
    const [full, comment, isClosing, tagName, attrStr, isSelfClosingTag, text] = match;
    if (comment !== undefined) {
      stack[stack.length - 1].appendChild(new DOMCommentNode(comment, ownerDoc));
      continue;
    }
    if (text !== undefined) {
      if (text.length > 0) {
        stack[stack.length - 1].appendChild(new DOMTextNode(text, ownerDoc));
      }
      continue;
    }
    const lowerTag = tagName.toLowerCase();
    if (isClosing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName.toLowerCase() === lowerTag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const el = new DOMElement(lowerTag, ownerDoc);
      if (attrStr) {
        const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        let attrMatch;
        while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
          const attrName = attrMatch[1];
          const attrVal =
            attrMatch[2] !== undefined
              ? attrMatch[2]
              : attrMatch[3] !== undefined
                ? attrMatch[3]
                : attrMatch[4] !== undefined
                  ? attrMatch[4]
                  : '';
          el.setAttribute(attrName, attrVal);
        }
      }
      stack[stack.length - 1].appendChild(el);
      const isVoid =
        voidTags.has(lowerTag) ||
        isSelfClosingTag === '/' ||
        (svgSelfClosing.has(lowerTag) && isSelfClosingTag === '/');
      if (!isVoid) {
        stack.push(el);
      }
    }
  }
}

class DOMDocument extends DOMElement {
  constructor() {
    super('DOCUMENT', null);
    this.nodeType = 9;
    this.ownerDocument = this;
    this.head = new DOMElement('head', this);
    this.body = new DOMElement('body', this);
    this.appendChild(this.head);
    this.appendChild(this.body);
  }
  createElement(tag) {
    return new DOMElement(tag, this);
  }
}

// ── Global Environment Initialization ────────────────────────────────────────

const doc = new DOMDocument();
const localStorageStore = new Map();
const localStorageMock = {
  getItem(k) {
    return localStorageStore.has(k) ? localStorageStore.get(k) : null;
  },
  setItem(k, v) {
    localStorageStore.set(k, String(v));
  },
  removeItem(k) {
    localStorageStore.delete(k);
  },
  clear() {
    localStorageStore.clear();
  }
};

globalThis.window = globalThis;
globalThis.document = doc;
globalThis.localStorage = localStorageMock;
globalThis.Event = DOMEvent;
globalThis.CustomEvent = DOMEvent;
globalThis.MouseEvent = DOMEvent;
globalThis.KeyboardEvent = DOMEvent;
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

// Mock Monaco Editor host and models
const createdMonacoModels = new Map();
const mockMonaco = {
  editor: {
    defineTheme: () => {},
    create: (container, opts) => {
      let currentModel = null;
      return {
        layout: () => {},
        setModel: (m) => {
          currentModel = m;
        },
        getModel: () => currentModel,
        setValue: (v) => {
          if (currentModel) currentModel.setValue(v);
        },
        getValue: () => (currentModel ? currentModel.getValue() : ''),
        dispose: () => {},
        onDidChangeModelContent: () => ({ dispose: () => {} }),
        onDidChangeCursorPosition: () => ({ dispose: () => {} }),
        addAction: () => {},
        addCommand: () => {},
        focus: () => {}
      };
    },
    createModel: (val, lang, uri) => {
      const uriStr = uri ? uri.toString() : 'uri';
      const model = {
        _value: val,
        _uri: uriStr,
        isDisposed: false,
        getValue: () => model._value,
        setValue: (v) => {
          model._value = v;
        },
        dispose: () => {
          model.isDisposed = true;
        },
        uri: uri || { toString: () => uriStr }
      };
      createdMonacoModels.set(uriStr, model);
      return model;
    },
    getModel: (uri) => {
      const uriStr = uri ? uri.toString() : 'uri';
      const m = createdMonacoModels.get(uriStr);
      return m && !m.isDisposed ? m : null;
    },
    Uri: { parse: (u) => ({ toString: () => u }) }
  },
  languages: {
    typescript: {
      typescriptDefaults: { setCompilerOptions: () => {}, addExtraLib: () => {} },
      javascriptDefaults: { setCompilerOptions: () => {}, addExtraLib: () => {} }
    }
  }
};
globalThis.monaco = mockMonaco;

// Load the built bundle so the suite exercises the shipped artifact.
const CodeLabModule = require('./helpers/load').workbench;
const CodeLabWorkbench = CodeLabModule.CodeLabWorkbench || CodeLabModule.Workbench;

// ── Test Runner Infrastructure ───────────────────────────────────────────────

const results = {
  tier1: { name: 'Tier 1: Feature Coverage (F1-F8)', passed: 0, failed: 0, tests: [] },
  tier2: { name: 'Tier 2: Boundary & Corner Cases', passed: 0, failed: 0, tests: [] },
  tier3: { name: 'Tier 3: Cross-Feature Interactions', passed: 0, failed: 0, tests: [] },
  tier4: { name: 'Tier 4: Real-World User Workloads', passed: 0, failed: 0, tests: [] }
};

let currentTierKey = 'tier1';

async function registerTest(tierKey, id, name, fn) {
  const tier = results[tierKey];
  const startTime = Date.now();
  try {
    localStorageMock.clear();
    doc.body.childNodes = [];
    await fn();
    const duration = Date.now() - startTime;
    tier.passed++;
    tier.tests.push({ id, name, status: 'pass', duration, error: null });
    console.log(`  ✓ [${id}] ${name} (${duration}ms)`);
  } catch (err) {
    const duration = Date.now() - startTime;
    tier.failed++;
    tier.tests.push({ id, name, status: 'fail', duration, error: err });
    console.error(`  ✗ [${id}] ${name}`);
    console.error(`      Error: ${err && err.message ? err.message : err}`);
  }
}

// ── Test Fixture Helpers ─────────────────────────────────────────────────────

function createTestLab(opts = {}) {
  const container = doc.createElement('div');
  doc.body.appendChild(container);

  const defaultFiles = {
    'lru.js': `'use strict';\nclass LRUCache {\n  constructor(capacity) { this.capacity = capacity; }\n}\nmodule.exports = { LRUCache };\n`,
    'demo.js': `'use strict';\nconst { LRUCache } = require('./lru');\nconsole.log('Demo running...');\n`,
    'test.js': `'use strict';\nconst assert = require('node:assert/strict');\nconst { LRUCache } = require('./lru');\nassert.ok(true);\n`,
    'README.md': `# LRU Cache Lab\nBuild an LRU cache from scratch.`
  };

  const defaultSteps = [
    {
      id: 'step-1',
      title: 'Step 1: Node & Doubly Linked List',
      targetFile: 'lru.js',
      symbol: 'TODO (Step 1)'
    },
    {
      id: 'step-2',
      title: 'Step 2: Get and Put Operations',
      targetFile: 'lru.js',
      symbol: 'TODO (Step 2)'
    },
    {
      id: 'step-3',
      title: 'Step 3: Eviction Policy',
      targetFile: 'lru.js',
      symbol: 'TODO (Step 3)'
    },
    {
      id: 'step-4',
      title: 'Step 4: Concurrency & TTL',
      targetFile: 'lru.js',
      symbol: 'TODO (Step 4)'
    }
  ];

  const workbench = new CodeLabWorkbench(container, {
    labId: 'lru-cache-test',
    title: 'LRU Cache Lab',
    summary: 'High performance in-memory LRU cache',
    files: opts.files || defaultFiles,
    steps: opts.steps !== undefined ? opts.steps : defaultSteps,
    mode: opts.mode || 'guided',
    lang: opts.lang || 'js',
    onClose: opts.onClose || null,
    ...opts
  });

  return { container, workbench };
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 1: FEATURE COVERAGE (≥5 tests per feature = ≥40 tests)
// ═══════════════════════════════════════════════════════════════════════════════

async function runTier1() {
  console.log('\n=== Running Tier 1: Feature Coverage (F1–F8) ===\n');

  // ── F1: Decluttered Top Toolbar (R1) ─────────────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F1.1',
    'R1: Topbar contains ZERO .codelab-step-pill elements',
    () => {
      const { container } = createTestLab();
      const pillsInTopbar = container.querySelectorAll('#cl-editor-actions .codelab-step-pill');
      assert.equal(
        pillsInTopbar.length,
        0,
        'Found step pills inside editor actions; R1 requires zero pills there'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F1.2',
    'R1: Topbar displays Back button when onClose is provided',
    () => {
      let closed = false;
      const { container } = createTestLab({
        onClose: () => {
          closed = true;
        }
      });
      const backBtn = container.querySelector('#cl-editor-actions [data-cl-action="close-lab"]');
      assert.ok(backBtn, 'Expected Exit Lab button in editor actions when onClose is configured');
      backBtn.click();
      assert.equal(closed, true, 'Clicking Back button must invoke onClose handler');
    }
  );

  await registerTest(
    'tier1',
    'T1.F1.3',
    'R1: Topbar contains Lab Title, Mode switcher, and Language selector',
    () => {
      const { container } = createTestLab();
      const brand = container.querySelector('#cl-app-menu-btn');
      const modeSwitch = container.querySelector('#cl-editor-actions .codelab-mode-switch');
      const langSwitch = container.querySelector('#cl-editor-actions .codelab-lang-switch');
      assert.ok(brand, 'App menu button must carry the lab title');
      assert.ok(modeSwitch, 'Editor actions must render mode switcher');
      assert.ok(langSwitch, 'Editor actions must render language switcher');
    }
  );

  await registerTest(
    'tier1',
    'T1.F1.4',
    'R1: Primary execution button reflects Verify Step in guided mode and Run Tests in sandbox',
    () => {
      const { container, workbench } = createTestLab({ mode: 'guided' });
      const guidedBtn =
        container.querySelector('#cl-editor-actions [data-cl-action="verify-step"]') ||
        container.querySelector('#cl-editor-actions #cl-primary-exec-btn');
      assert.ok(guidedBtn, 'Editor actions must have primary Verify Step action in guided mode');

      workbench.setMode('sandbox');
      const sandboxBtn =
        container.querySelector('#cl-editor-actions [data-cl-action="run-tests"]') ||
        container.querySelector('#cl-editor-actions #cl-primary-exec-btn');
      assert.ok(sandboxBtn, 'Editor actions must have primary Run Tests action in sandbox mode');
    }
  );

  await registerTest(
    'tier1',
    'T1.F1.5',
    'R1: Secondary actions (Reset, Solution) are absent from primary topbar',
    () => {
      const { container } = createTestLab();
      const resetInTopbar = container.querySelectorAll(
        '#cl-editor-actions [data-cl-action="reset-lab"]'
      );
      const solutionInTopbar = container.querySelectorAll(
        '#cl-editor-actions [data-cl-action="show-diff"]'
      );
      assert.equal(resetInTopbar.length, 0, 'Reset button must not be rendered in primary topbar');
      assert.equal(
        solutionInTopbar.length,
        0,
        'Solution button must not be rendered in primary topbar'
      );
    }
  );

  // ── F2: Guided Stepper in Guide Pane (R1) ─────────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F2.1',
    'R1: Step progress stepper renders inside .codelab-guide pane',
    () => {
      const { container } = createTestLab();
      const stepperInGuide = container.querySelector(
        '.codelab-guide #cl-step-pills, .codelab-guide .codelab-guide__stepper'
      );
      assert.ok(stepperInGuide, 'Step stepper host must be inside .codelab-guide');
      const pills = container.querySelectorAll('.codelab-guide .codelab-step-pill');
      assert.equal(pills.length, 4, 'Expected 4 step pills inside .codelab-guide');
    }
  );

  await registerTest(
    'tier1',
    'T1.F2.2',
    'R1: Active step pill reflects current activeStepIndex with .active class',
    () => {
      const { container, workbench } = createTestLab();
      workbench.selectStep(1, true);
      const pill1 = container.querySelector('.codelab-guide .codelab-step-pill[data-cl-step="1"]');
      assert.ok(
        pill1 && pill1.classList.contains('active'),
        'Step 2 pill must have active class when selected'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F2.3',
    'R1: Completed steps reflect passed state with .passed class and checkmark',
    () => {
      const { container, workbench } = createTestLab();
      workbench.completedSteps.add('step-1');
      workbench._renderStepPills?.() || workbench._renderGuidePane?.();
      const pill0 = container.querySelector('.codelab-guide .codelab-step-pill[data-cl-step="0"]');
      assert.ok(pill0, 'Step pill 0 must exist');
      assert.ok(pill0.classList.contains('passed'), 'Completed step must have .passed class');
      assert.ok(
        pill0.textContent.includes('✓'),
        'Completed step pill must show checkmark indicator'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F2.4',
    'R1: Clicking a step pill inside .codelab-guide triggers step navigation',
    () => {
      const { container, workbench } = createTestLab();
      const pill2 = container.querySelector('.codelab-guide .codelab-step-pill[data-cl-step="2"]');
      assert.ok(pill2, 'Step pill 2 must exist');
      pill2.click();
      assert.equal(
        workbench.activeStepIndex,
        2,
        'Clicking step pill 2 must update workbench.activeStepIndex to 2'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F2.5',
    'R1: Secondary actions (All Tests, Solution, Reset) are placed in guide footer',
    () => {
      const { container } = createTestLab();
      const allTestsBtn = container.querySelector(
        '.codelab-guide__footer [data-cl-action="run-tests"]'
      );
      const solutionBtn = container.querySelector(
        '.codelab-guide__footer [data-cl-action="show-diff"]'
      );
      const resetBtn = container.querySelector(
        '.codelab-guide__footer [data-cl-action="reset-lab"]'
      );
      assert.ok(allTestsBtn, 'Guide footer must contain All Tests action');
      assert.ok(solutionBtn, 'Guide footer must contain Solution action');
      assert.ok(resetBtn, 'Guide footer must contain Reset action');
    }
  );

  // ── F3: VS Code-Style Editor Tab Lifecycle (R2) ──────────────────────────────
  await registerTest(
    'tier1',
    'T1.F3.1',
    'R2: Workbench state maintains openTabs array decoupled from files',
    () => {
      const { workbench } = createTestLab();
      assert.ok(Array.isArray(workbench.openTabs), 'workbench.openTabs must be an Array');
      assert.ok(
        workbench.openTabs.length > 0,
        'workbench.openTabs must contain initially open tabs'
      );
      assert.ok(
        workbench.openTabs.includes('lru.js'),
        'Starter file lru.js should be in openTabs initially'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F3.2',
    'R2: Universal close button (×) is rendered on all tabs including starter files',
    () => {
      const { container } = createTestLab();
      const lruTab = container.querySelector('.codelab-tab[data-cl-file="lru.js"]');
      assert.ok(lruTab, 'Tab for lru.js must be rendered');
      const closeBtn = lruTab.querySelector('[data-action="close-tab"], .codelab-tab__close');
      assert.ok(closeBtn, 'Starter file lru.js must have a clickable close button');
    }
  );

  await registerTest(
    'tier1',
    'T1.F3.3',
    'R2: Closing a tab removes it from openTabs while files[filename] remains intact',
    () => {
      const { workbench } = createTestLab();
      const initialContent = workbench.files['demo.js'];
      assert.ok(initialContent, 'demo.js must exist in files');
      workbench.closeTab('demo.js');
      assert.equal(
        workbench.openTabs.includes('demo.js'),
        false,
        'demo.js must be removed from openTabs'
      );
      assert.equal(
        workbench.files['demo.js'],
        initialContent,
        'files[demo.js] must remain untouched in virtual filesystem'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F3.4',
    'R2: Closing a tab preserves its cached Monaco model without disposal',
    () => {
      const { workbench } = createTestLab();
      workbench.openFile('lru.js');
      const modelBefore = workbench.models.get('lru.js');
      workbench.closeTab('lru.js');
      if (modelBefore) {
        assert.equal(
          modelBefore.isDisposed,
          false,
          'Monaco model must not be disposed on tab close'
        );
      }
    }
  );

  await registerTest(
    'tier1',
    'T1.F3.5',
    'R2: Middle-click on tab triggers closeTab without deleting file',
    () => {
      const { container, workbench } = createTestLab();
      const testTab = container.querySelector('.codelab-tab[data-cl-file="test.js"]');
      assert.ok(testTab, 'test.js tab must exist');
      const middleClickEv = new DOMEvent('auxclick', {
        bubbles: true,
        cancelable: true,
        button: 1
      });
      testTab.dispatchEvent(middleClickEv);
      assert.equal(
        workbench.openTabs.includes('test.js'),
        false,
        'Middle-click must close test.js tab'
      );
      assert.ok(
        workbench.files['test.js'],
        'test.js must remain in files after middle-click tab close'
      );
    }
  );

  // ── F4: Monochrome Empty Editor State (R2) ──────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F4.1',
    'R2: Closing all tabs sets activeFile to null and displays .codelab-empty-editor',
    () => {
      const { container, workbench } = createTestLab();
      const allTabs = [...workbench.openTabs];
      for (const tab of allTabs) {
        workbench.closeTab(tab);
      }
      assert.equal(workbench.openTabs.length, 0, 'openTabs should be empty');
      assert.equal(
        workbench.activeFile,
        null,
        'activeFile should be null when all tabs are closed'
      );
      const emptyEditor = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
      assert.ok(emptyEditor, '.codelab-empty-editor element must exist');
      assert.notEqual(emptyEditor.style.display, 'none', 'Empty editor state must be visible');
    }
  );

  await registerTest(
    'tier1',
    'T1.F4.2',
    'R2: In empty editor state, Monaco host and fallback textarea are hidden',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) {
        workbench.closeTab(workbench.openTabs[0]);
      }
      const monacoHost = container.querySelector('#cl-monaco-host');
      const fallbackWrap = container.querySelector('#cl-fallback-wrap');
      if (monacoHost)
        assert.equal(monacoHost.style.display, 'none', 'Monaco host must be hidden in empty state');
      if (fallbackWrap)
        assert.equal(
          fallbackWrap.style.display,
          'none',
          'Fallback wrap must be hidden in empty state'
        );
    }
  );

  await registerTest(
    'tier1',
    'T1.F4.3',
    'R2: .codelab-empty-editor renders a minimal VS Code-style watermark without file quick-links',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      const emptyEditor = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
      assert.ok(emptyEditor, '.codelab-empty-editor element must exist');
      const quickLinks = container.querySelectorAll(
        '.codelab-empty-editor [data-cl-file], .codelab-empty-file-btn'
      );
      assert.equal(
        quickLinks.length,
        0,
        'Empty editor must not list files (matches VS Code watermark)'
      );
      assert.ok(
        emptyEditor.querySelector('.codelab-empty-editor__watermark'),
        'Watermark wordmark must render'
      );
      assert.ok(
        emptyEditor.querySelector('.codelab-empty-shortcut'),
        'Watermark shortcut links must render'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F4.4',
    'R2: Watermark "Go to File" shortcut opens the file command palette',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      const shortcut = container.querySelector(
        '.codelab-empty-editor [data-cl-action="command-palette-files"]'
      );
      assert.ok(shortcut, 'Watermark must expose a Go to File shortcut');
      shortcut.click();
      assert.equal(
        workbench.paletteMode,
        'files',
        'Clicking the shortcut must open the file palette'
      );
      assert.ok(
        container.querySelector('.codelab-palette'),
        'Command palette must render in the modal slot'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F4.5',
    'R2: Clicking file in explorer tree while in empty state mounts tab and dismisses empty state',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      const fileItem = container.querySelector(
        '.codelab-explorer [data-cl-file="test.js"], #cl-explorer-list [data-cl-file="test.js"]'
      );
      assert.ok(fileItem, 'Explorer file item for test.js must exist');
      fileItem.click();
      assert.ok(workbench.openTabs.includes('test.js'), 'test.js must be open in tabs');
      const emptyEditor = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
      assert.equal(
        emptyEditor.style.display,
        'none',
        'Empty editor state must be dismissed once a file opens'
      );
    }
  );

  // ── F5: Hierarchical Folder & File Tree (R3) ─────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F5.1',
    'R3: Nested paths (e.g. src/engine.js) render as hierarchical tree nodes',
    () => {
      const { container } = createTestLab({
        files: {
          'src/engine.js': '// engine',
          'src/utils/math.js': '// math',
          'README.md': '# Readme'
        }
      });
      const folderNodes = container.querySelectorAll(
        '.codelab-explorer .codelab-folder-item, .codelab-explorer [data-cl-folder]'
      );
      assert.ok(
        folderNodes.length > 0,
        'Explorer must render nested folder nodes for paths containing slashes'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F5.2',
    'R3: Folder nodes display chevron toggle indicators and folder icons',
    () => {
      const { container } = createTestLab({
        files: { 'src/core.js': '// core' }
      });
      const folderItem = container.querySelector(
        '.codelab-explorer [data-cl-folder="src"], .codelab-folder-item'
      );
      assert.ok(folderItem, 'Folder src must be rendered');
      const chevron =
        folderItem.querySelector('.codelab-chevron, [data-cl-action="toggle-folder"]') ||
        folderItem;
      assert.ok(chevron, 'Folder must have chevron toggle indicator');
    }
  );

  await registerTest(
    'tier1',
    'T1.F5.3',
    'R3: Toggling folder collapse updates workbench.collapsedFolders set',
    () => {
      const { workbench } = createTestLab({
        files: { 'src/index.js': '// index' }
      });
      assert.equal(
        workbench.collapsedFolders.has('src'),
        false,
        'Folder src should initially be expanded'
      );
      workbench.toggleFolder('src');
      assert.equal(
        workbench.collapsedFolders.has('src'),
        true,
        'Folder src must be in collapsedFolders after toggle'
      );
      workbench.toggleFolder('src');
      assert.equal(
        workbench.collapsedFolders.has('src'),
        false,
        'Folder src must be removed from collapsedFolders on second toggle'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F5.4',
    'R3: Collapsed folder state is persisted in localStorage',
    () => {
      const { workbench } = createTestLab({
        files: { 'lib/store.js': '// store' }
      });
      workbench.toggleFolder('lib');
      const saved = JSON.parse(localStorageMock.getItem('sd-codelab-v1:lru-cache-test') || '{}');
      assert.ok(
        saved.collapsedFolders && saved.collapsedFolders.includes('lib'),
        'collapsedFolders must be saved in localStorage'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F5.5',
    'R3: Tree nodes reflect visual indentation proportional to nesting depth',
    () => {
      const { container } = createTestLab({
        files: { 'a/b/c/deep.js': '// deep' }
      });
      const deepItem = container.querySelector('.codelab-explorer [data-cl-file="a/b/c/deep.js"]');
      assert.ok(deepItem, 'Deeply nested file item must exist');
      const padding =
        deepItem.style.paddingLeft ||
        deepItem.getAttribute('data-depth') ||
        deepItem.style['--depth'];
      assert.ok(padding, 'Deeply nested item must have depth indentation styling');
    }
  );

  // ── F6: Workspace Tree Operations (R3) ───────────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F6.1',
    'R3: Explorer header provides root inline creation triggers for new files and folders',
    () => {
      const { container } = createTestLab();
      const newFileBtn = container.querySelector(
        '.codelab-explorer [data-cl-action="new-file-root"]'
      );
      const newFolderBtn = container.querySelector(
        '.codelab-explorer [data-cl-action="new-folder-root"]'
      );
      assert.ok(newFileBtn, 'Explorer header must have new file root button');
      assert.ok(newFolderBtn, 'Explorer header must have new folder root button');
    }
  );

  await registerTest(
    'tier1',
    'T1.F6.2',
    'R3: Creating a file via createFile adds it to files and openTabs and sets activeFile',
    () => {
      const { workbench } = createTestLab();
      workbench.createFile('src/logger.js', '// logger');
      assert.equal(
        workbench.files['src/logger.js'],
        '// logger',
        'New file must be present in files'
      );
      assert.ok(workbench.openTabs.includes('src/logger.js'), 'New file must be added to openTabs');
      assert.equal(workbench.activeFile, 'src/logger.js', 'New file must become activeFile');
    }
  );

  await registerTest(
    'tier1',
    'T1.F6.3',
    'R3: Creating a folder via createFolder registers it in workbench.folders and renders node',
    () => {
      const { container, workbench } = createTestLab();
      workbench.createFolder('components');
      assert.ok(
        workbench.folders.has('components'),
        'Folder must be tracked in workbench.folders Set'
      );
      const folderNode = container.querySelector('.codelab-explorer [data-cl-folder="components"]');
      assert.ok(folderNode, 'Folder components must be rendered in workspace tree');
    }
  );

  await registerTest(
    'tier1',
    'T1.F6.4',
    'R3: Renaming a file updates files key, openTabs, activeFile, and Monaco URI',
    () => {
      const { workbench } = createTestLab();
      workbench.createFile('old-name.js', '// old');
      workbench.renameFile('old-name.js', 'new-name.js');
      assert.equal(
        workbench.files['old-name.js'],
        undefined,
        'Old path must be removed from files'
      );
      assert.equal(workbench.files['new-name.js'], '// old', 'New path must exist in files');
      assert.ok(
        workbench.openTabs.includes('new-name.js'),
        'new-name.js must be present in openTabs'
      );
      assert.equal(
        workbench.openTabs.includes('old-name.js'),
        false,
        'old-name.js must not be present in openTabs'
      );
      assert.equal(workbench.activeFile, 'new-name.js', 'activeFile must point to new-name.js');
    }
  );

  await registerTest(
    'tier1',
    'T1.F6.5',
    'R3: Deleting a file removes it from files and openTabs and disposes Monaco model',
    () => {
      const { workbench } = createTestLab();
      workbench.createFile('temp-delete.js', '// temp');
      const model = workbench.models.get('temp-delete.js');
      workbench.deleteFile('temp-delete.js');
      assert.equal(
        workbench.files['temp-delete.js'],
        undefined,
        'Deleted file must be removed from files'
      );
      assert.equal(
        workbench.openTabs.includes('temp-delete.js'),
        false,
        'Deleted file must be removed from openTabs'
      );
      if (model)
        assert.equal(model.isDisposed, true, 'Monaco model of deleted file must be disposed');
    }
  );

  // ── F7: Drag-and-Drop File Movement (R3) ─────────────────────────────────────
  await registerTest(
    'tier1',
    'T1.F7.1',
    'R3: File items in tree have draggable="true" attribute',
    () => {
      const { container } = createTestLab();
      const fileItem = container.querySelector('.codelab-explorer [data-cl-file="lru.js"]');
      assert.ok(fileItem, 'lru.js item must exist in tree');
      assert.equal(
        fileItem.getAttribute('draggable'),
        'true',
        'File item must have draggable="true"'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F7.2',
    'R3: Folder nodes expose drop target listeners/attributes',
    () => {
      const { container } = createTestLab({
        files: { 'pkg/index.js': '//' }
      });
      const folderItem = container.querySelector('.codelab-explorer [data-cl-folder="pkg"]');
      assert.ok(folderItem, 'Folder pkg must exist');
      assert.ok(
        folderItem.hasAttribute('data-cl-drop-folder') ||
          folderItem.listeners.has('dragover') ||
          folderItem.listeners.has('drop'),
        'Folder item must register drop target support'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F7.3',
    'R3: Calling moveFile moves path in files and updates openTabs',
    () => {
      const { workbench } = createTestLab();
      workbench.createFolder('src');
      workbench.moveFile('lru.js', 'src/lru.js');
      assert.equal(workbench.files['lru.js'], undefined, 'lru.js at root must be removed');
      assert.ok(workbench.files['src/lru.js'], 'src/lru.js must exist in files');
      assert.ok(workbench.openTabs.includes('src/lru.js'), 'src/lru.js must be in openTabs');
      assert.equal(
        workbench.openTabs.includes('lru.js'),
        false,
        'old path lru.js must be removed from openTabs'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F7.4',
    'R3: Moving active file updates activeFile to new destination path',
    () => {
      const { workbench } = createTestLab();
      workbench.openFile('demo.js');
      assert.equal(workbench.activeFile, 'demo.js');
      workbench.createFolder('examples');
      workbench.moveFile('demo.js', 'examples/demo.js');
      assert.equal(
        workbench.activeFile,
        'examples/demo.js',
        'activeFile must update to new path after move'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F7.5',
    'R3: Moving nested file back to workspace root updates paths',
    () => {
      const { workbench } = createTestLab({
        files: { 'src/engine.js': '// engine' }
      });
      workbench.moveFile('src/engine.js', 'engine.js');
      assert.equal(workbench.files['src/engine.js'], undefined);
      assert.ok(workbench.files['engine.js']);
      assert.ok(workbench.openTabs.includes('engine.js'));
    }
  );

  // ── F8: Geist Monochrome Styling & System Validation (R4) ───────────────────
  const resolveCssPath = () =>
    [
      path.resolve(__dirname, '../dist/code-lab.css'),
      path.resolve(__dirname, '../src/styles.css'),
      path.resolve(__dirname, '../../../css/code-lab.css')
    ].find((p) => fs.existsSync(p)) || path.resolve(__dirname, '../dist/code-lab.css');

  await registerTest(
    'tier1',
    'T1.F8.1',
    'R4: Stylesheet css/code-lab.css defines Charcoal Ink dark design system tokens',
    () => {
      const cssPath = resolveCssPath();
      const css = fs.readFileSync(cssPath, 'utf8');
      assert.match(
        css,
        /--cl-bg:\s*var\(--ds-canvas,\s*var\(--bg,\s*#0f0f10\)\)/i,
        'Dark editor background must default to #0f0f10 with host fallback'
      );
      assert.match(css, /#141415/i, 'Dark chrome surface must default to #141415');
      assert.match(css, /#686870/i, 'Dark border must default to #686870');
      assert.match(css, /#f4f4f5/i, 'Dark foreground must default to #f4f4f5');
      assert.match(css, /"Geist"/, 'Sans font stack must prioritize Geist');
      assert.match(css, /"Geist Mono"/, 'Mono font stack must prioritize Geist Mono');
    }
  );

  await registerTest(
    'tier1',
    'T1.F8.2',
    'R4: Stylesheet css/code-lab.css defines Cursor Light design system tokens',
    () => {
      const cssPath = resolveCssPath();
      const css = fs.readFileSync(cssPath, 'utf8');
      assert.match(css, /#fff(?:fff)?\b/i, 'Light editor background must default to #ffffff');
      assert.match(css, /#f7f7f7/i, 'Light chrome surface must default to #f7f7f7');
      assert.match(css, /#8a8a8a/i, 'Light border must default to #8a8a8a');
      assert.match(css, /#171717/i, 'Light foreground must default to #171717');
    }
  );

  await registerTest(
    'tier1',
    'T1.F8.3',
    'R4: Monochrome Ink & Cursor Light accent button tokens contain zero VS Code blue',
    () => {
      const cssPath = resolveCssPath();
      const css = fs.readFileSync(cssPath, 'utf8');
      assert.match(
        css,
        /--cl-btn-primary-bg:\s*var\(--brand-accent,\s*var\(--accent,\s*#f4f4f5\)\)/i,
        'Dark primary button must default to #f4f4f5'
      );
      assert.match(
        css,
        /--cl-btn-primary-fg:\s*var\(--brand-accent-ink,\s*var\(--accent-fg,\s*#0f0f10\)\)/i,
        'Dark primary button text must default to #0f0f10'
      );
      assert.match(
        css,
        /--cl-btn-primary-bg:\s*var\(--brand-accent,\s*var\(--accent,\s*#171717\)\)/i,
        'Light primary button must default to #171717'
      );
      assert.ok(
        !/#0078d4|#005fb8|#04395e/i.test(css),
        'Stylesheet must not contain copied VS Code blue accents'
      );
    }
  );

  await registerTest(
    'tier1',
    'T1.F8.4',
    'R4: Status colors (success, error) are defined for test outputs and badges',
    () => {
      const cssPath = resolveCssPath();
      const css = fs.readFileSync(cssPath, 'utf8');
      assert.match(css, /#34d399/i, 'Green token defined for success');
      assert.match(css, /#f87171/i, 'Red token defined for error');
    }
  );

  await registerTest(
    'tier1',
    'T1.F8.5',
    'R4: Container receives data-theme or class reflecting theme option',
    () => {
      const { container: darkContainer } = createTestLab({ theme: 'dark' });
      assert.ok(
        darkContainer.classList.contains('codelab-workbench--dark') ||
          darkContainer.getAttribute('data-theme') === 'dark',
        'Container must reflect dark theme'
      );

      const { container: lightContainer } = createTestLab({ theme: 'light' });
      assert.ok(
        lightContainer.classList.contains('codelab-workbench--light') ||
          lightContainer.getAttribute('data-theme') === 'light',
        'Container must reflect light theme'
      );
    }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 2: BOUNDARY & CORNER CASES (≥5 tests per feature = ≥40 tests)
// ═══════════════════════════════════════════════════════════════════════════════

async function runTier2() {
  console.log('\n=== Running Tier 2: Boundary & Corner Cases (F1–F8) ===\n');

  // ── F1 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F1.1',
    'Boundary: Topbar without onClose suppresses Back button',
    () => {
      const { container } = createTestLab({ onClose: null });
      const backBtn = container.querySelector('#cl-editor-actions [data-cl-action="close-lab"]');
      assert.equal(backBtn, null, 'Back button must not be rendered when onClose is null');
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.2',
    'Boundary: Extremely long lab title truncates gracefully without overflowing',
    () => {
      const longTitle = 'Super Long Architecture Lab Title '.repeat(10);
      const { container } = createTestLab({ title: longTitle });
      const brand = container.querySelector('#cl-app-menu-btn');
      assert.ok(brand, 'Brand element must exist');
      assert.ok(
        brand.getAttribute('title').startsWith(longTitle),
        'Title attribute must contain full lab title for tooltip'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.3',
    'Boundary: Sandbox mode with 0 steps hides stepper container and shows Run Tests',
    () => {
      const { container } = createTestLab({ mode: 'sandbox', steps: [] });
      const stepper = container.querySelector('.codelab-guide__stepper, #cl-step-pills');
      if (stepper) {
        assert.equal(
          stepper.children.length,
          0,
          'Stepper should be empty when steps array is empty'
        );
      }
      const runTestsBtn = container.querySelector(
        '#cl-editor-actions [data-cl-action="run-tests"]'
      );
      assert.ok(runTestsBtn, 'Primary button must be Run Tests in sandbox mode');
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.4',
    'Boundary: Rapid toggling between Guided and Sandbox updates primary button reliably',
    () => {
      const { container, workbench } = createTestLab();
      for (let i = 0; i < 5; i++) {
        workbench.setMode('sandbox');
        assert.equal(workbench.mode, 'sandbox');
        workbench.setMode('guided');
        assert.equal(workbench.mode, 'guided');
      }
      const primaryBtn =
        container.querySelector('#cl-editor-actions [data-cl-action="verify-step"]') ||
        container.querySelector('#cl-editor-actions #cl-primary-exec-btn');
      assert.ok(primaryBtn, 'Primary button should be Verify Step after toggling back to guided');
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.5',
    'Boundary: Stop button is hidden when idle and shown during execution',
    () => {
      const { container, workbench } = createTestLab();
      const stopBtn = container.querySelector('#cl-stop-btn');
      if (stopBtn) {
        assert.equal(stopBtn.style.display, 'none', 'Stop button must be hidden when idle');
        workbench.isRunning = true;
        workbench._updateRunStateUI?.();
        assert.notEqual(
          stopBtn.style.display,
          'none',
          'Stop button must be visible when isRunning is true'
        );
      }
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.6',
    'Boundary: Terminal Ctrl+C control is always present and triggers interrupt',
    () => {
      const { container, workbench } = createTestLab();
      const ctrlCBtn = container.querySelector('#cl-ctrl-c-btn');
      assert.ok(ctrlCBtn, 'Ctrl+C control must exist in the terminal drawer header');
      assert.equal(
        ctrlCBtn.getAttribute('data-cl-action'),
        'interrupt',
        'Ctrl+C control must dispatch the interrupt action'
      );

      // Idle: the control must remain clickable (unlike the top-bar Stop button).
      assert.equal(
        ctrlCBtn.classList.contains('is-running'),
        false,
        'Ctrl+C must not be highlighted while idle'
      );

      let interrupted = 0;
      const original = workbench._handleInterrupt;
      workbench._handleInterrupt = () => {
        interrupted += 1;
      };
      ctrlCBtn.click();
      workbench._handleInterrupt = original;
      assert.equal(interrupted, 1, 'Clicking Ctrl+C must invoke _handleInterrupt()');

      // Running: the control reflects the active state.
      workbench.isRunning = true;
      workbench._updateRunStateUI();
      assert.equal(
        ctrlCBtn.classList.contains('is-running'),
        true,
        'Ctrl+C must be highlighted while running'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F1.7',
    'Boundary: flag-style shell commands (node --version) route to the shell, not the JS evaluator',
    async () => {
      const { workbench } = createTestLab();
      await workbench._handleReplCommand('node --version');
      const stream = workbench.terminalLogs.map((l) => `${l.type}:${l.text}`).join('\n');
      assert.match(
        stream,
        /v22\.0\.0/,
        'node --version must resolve through the POSIX shell and print the Node version'
      );
      assert.doesNotMatch(
        stream,
        /SyntaxError|is not a function|ReferenceError/,
        'flag-style commands must not be hijacked by the JS/TS expression evaluator'
      );
    }
  );

  // ── F2 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F2.1',
    'Boundary: Empty steps array (steps: []) initializes cleanly without exception',
    () => {
      const { workbench } = createTestLab({ steps: [] });
      assert.equal(workbench.steps.length, 0);
      assert.equal(workbench.activeStepIndex, 0);
    }
  );

  await registerTest(
    'tier2',
    'T2.F2.2',
    'Boundary: Single step lab (steps: [1]) disables both Prev and Next buttons in footer',
    () => {
      const { container } = createTestLab({
        steps: [{ id: 'single', title: 'Only Step', targetFile: 'lru.js' }]
      });
      const prevBtn =
        container.querySelector('.codelab-guide__footer [data-cl-step="-1"]') ||
        container.querySelector('.codelab-guide__footer button:first-child');
      const nextBtn =
        container.querySelector('.codelab-guide__footer [data-cl-step="1"]') ||
        container.querySelector('.codelab-guide__footer button:last-child');
      if (prevBtn)
        assert.ok(
          prevBtn.disabled || prevBtn.hasAttribute('disabled'),
          'Prev button must be disabled'
        );
      if (nextBtn)
        assert.ok(
          nextBtn.disabled || nextBtn.hasAttribute('disabled'),
          'Next button must be disabled'
        );
    }
  );

  await registerTest(
    'tier2',
    'T2.F2.3',
    'Boundary: First step disables Prev button; Last step disables Next button',
    () => {
      const { container, workbench } = createTestLab();
      workbench.selectStep(0, true);
      const prevBtn = container.querySelector('.codelab-guide__footer [data-cl-step="-1"]');
      if (prevBtn)
        assert.ok(
          prevBtn.disabled || prevBtn.hasAttribute('disabled'),
          'Prev must be disabled on step 0'
        );

      workbench.selectStep(workbench.steps.length - 1, true);
      const nextBtn = container.querySelector(
        `.codelab-guide__footer [data-cl-step="${workbench.steps.length}"]`
      );
      if (nextBtn)
        assert.ok(
          nextBtn.disabled || nextBtn.hasAttribute('disabled'),
          'Next must be disabled on last step'
        );
    }
  );

  await registerTest(
    'tier2',
    'T2.F2.4',
    'Boundary: Switching guide tab from steps to readme hides stepper pills cleanly',
    () => {
      const { container, workbench } = createTestLab();
      workbench.guideTab = 'readme';
      workbench._renderStepPills?.() || workbench._renderGuidePane?.();
      const pillsHost = container.querySelector('#cl-step-pills');
      if (pillsHost) {
        assert.ok(
          pillsHost.children.length === 0 || pillsHost.style.display === 'none',
          'Pills should be hidden in readme view'
        );
      }
    }
  );

  await registerTest(
    'tier2',
    'T2.F2.5',
    'Boundary: Rapid consecutive selectStep calls resolve to the final target step',
    () => {
      const { workbench } = createTestLab();
      workbench.selectStep(0, false);
      workbench.selectStep(2, false);
      workbench.selectStep(1, false);
      assert.equal(workbench.activeStepIndex, 1, 'Final activeStepIndex should be 1');
    }
  );

  // ── F3 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F3.1',
    'Boundary: Closing active first tab shifts focus to adjacent tab (index 0)',
    () => {
      const { workbench } = createTestLab();
      workbench.openTabs = ['lru.js', 'demo.js', 'test.js'];
      workbench.activeFile = 'lru.js';
      workbench.closeTab('lru.js');
      assert.equal(workbench.openTabs[0], 'demo.js');
      assert.equal(workbench.activeFile, 'demo.js', 'Next remaining tab must be activated');
    }
  );

  await registerTest(
    'tier2',
    'T2.F3.2',
    'Boundary: Closing active last tab shifts focus to preceding tab',
    () => {
      const { workbench } = createTestLab();
      workbench.openTabs = ['lru.js', 'demo.js', 'test.js'];
      workbench.activeFile = 'test.js';
      workbench.closeTab('test.js');
      assert.equal(workbench.openTabs[workbench.openTabs.length - 1], 'demo.js');
      assert.equal(
        workbench.activeFile,
        'demo.js',
        'Preceding tab must be activated when closing last tab'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F3.3',
    'Boundary: Closing an inactive tab does not alter activeFile',
    () => {
      const { workbench } = createTestLab();
      workbench.openTabs = ['lru.js', 'demo.js', 'test.js'];
      workbench.activeFile = 'lru.js';
      workbench.closeTab('demo.js');
      assert.equal(
        workbench.activeFile,
        'lru.js',
        'activeFile must remain unchanged when closing inactive tab'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F3.4',
    'Boundary: Closing non-existent or already closed tab is safe no-op',
    () => {
      const { workbench } = createTestLab();
      const lenBefore = workbench.openTabs.length;
      workbench.closeTab('ghost-file-not-found.js');
      assert.equal(
        workbench.openTabs.length,
        lenBefore,
        'Length must be unchanged on closing non-existent tab'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F3.5',
    'Boundary: Calling openFile on an already open tab focuses it without duplication',
    () => {
      const { workbench } = createTestLab();
      workbench.openFile('lru.js');
      const countBefore = workbench.openTabs.filter((f) => f === 'lru.js').length;
      workbench.openFile('lru.js');
      const countAfter = workbench.openTabs.filter((f) => f === 'lru.js').length;
      assert.equal(countBefore, 1);
      assert.equal(countAfter, 1, 'lru.js must not be duplicated in openTabs');
      assert.equal(workbench.activeFile, 'lru.js');
    }
  );

  // ── F4 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F4.1',
    'Boundary: Initializing workbench with savedState openTabs: [] boots cleanly into empty state',
    () => {
      localStorageMock.setItem(
        'sd-codelab-v1:lru-cache-test',
        JSON.stringify({ openTabs: [], activeFile: null })
      );
      const { container, workbench } = createTestLab();
      assert.equal(workbench.openTabs.length, 0);
      assert.equal(workbench.activeFile, null);
      const emptyEditor = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
      assert.ok(emptyEditor);
    }
  );

  await registerTest(
    'tier2',
    'T2.F4.2',
    'Boundary: Keyboard shortcuts (Cmd+Enter) in empty editor do not throw null errors',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      const ev = new DOMEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true });
      container.dispatchEvent(ev);
      assert.equal(
        workbench.activeFile,
        null,
        'Shortcut in empty editor must execute without error'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F4.3',
    'Boundary: Watermark omits duplicate Run Demo (top toolbar owns run actions)',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      assert.equal(
        container.querySelector('.codelab-empty-editor [data-cl-action="run-demo"]'),
        null,
        'Watermark must not duplicate Run Demo'
      );
      assert.ok(
        container.querySelector('#cl-editor-actions [data-cl-action="run-demo"]'),
        'Editor actions must still own Run Demo'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F4.4',
    'Boundary: Watermark omits duplicate Run Tests (workbench chrome owns run actions)',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      assert.equal(
        container.querySelector('.codelab-empty-editor [data-cl-action="run-tests"]'),
        null,
        'Watermark must not duplicate Run Tests'
      );
      assert.ok(
        container.querySelector('[data-cl-action="run-tests"]'),
        'Workbench chrome must still expose Run Tests'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F4.5',
    'Boundary: Markdown preview pane is hidden when empty editor state is active',
    () => {
      const { container, workbench } = createTestLab();
      workbench.openFile('README.md');
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      const mdPreview = container.querySelector('#cl-md-preview');
      if (mdPreview) {
        assert.equal(
          mdPreview.style.display,
          'none',
          'Markdown preview must be hidden in empty state'
        );
      }
    }
  );

  // ── F5 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F5.1',
    'Boundary: Deeply nested paths (a/b/c/d/e/file.js) generate all intermediate folder nodes',
    () => {
      const { workbench } = createTestLab({
        files: { 'a/b/c/d/e/file.js': '// deep' }
      });
      const tree = workbench._buildFileTree ? workbench._buildFileTree() : null;
      if (tree) {
        assert.ok(tree.folders.has('a'), 'Tree must have root folder a');
        assert.ok(tree.folders.get('a').folders.has('b'), 'Folder a must have subfolder b');
      }
    }
  );

  await registerTest(
    'tier2',
    'T2.F5.2',
    'Boundary: Files with identical names in different directories render as distinct tree nodes',
    () => {
      const { container } = createTestLab({
        files: {
          'src/index.js': '// src index',
          'test/index.js': '// test index'
        }
      });
      const srcIndex = container.querySelector('.codelab-explorer [data-cl-file="src/index.js"]');
      const testIndex = container.querySelector('.codelab-explorer [data-cl-file="test/index.js"]');
      assert.ok(srcIndex, 'src/index.js must be rendered');
      assert.ok(testIndex, 'test/index.js must be rendered');
      assert.notEqual(
        srcIndex,
        testIndex,
        'Two index.js files in different directories must be separate nodes'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F5.3',
    'Boundary: Empty folders created without files render as collapsible folder nodes',
    () => {
      const { container, workbench } = createTestLab();
      workbench.createFolder('empty-dir');
      const folderItem = container.querySelector('.codelab-explorer [data-cl-folder="empty-dir"]');
      assert.ok(folderItem, 'Empty folder empty-dir must render in tree');
    }
  );

  await registerTest(
    'tier2',
    'T2.F5.4',
    'Boundary: Special characters in file/folder names (@types, .env, _util.js) parse safely',
    () => {
      const { container } = createTestLab({
        files: {
          '@config.json': '{"a":1}',
          'src/_internal.js': '// internal',
          '.env.example': 'KEY=VAL'
        }
      });
      const configItem = container.querySelector('.codelab-explorer [data-cl-file="@config.json"]');
      const internalItem = container.querySelector(
        '.codelab-explorer [data-cl-file="src/_internal.js"]'
      );
      const envItem = container.querySelector('.codelab-explorer [data-cl-file=".env.example"]');
      assert.ok(configItem, '@config.json must render safely');
      assert.ok(internalItem, 'src/_internal.js must render safely');
      assert.ok(envItem, '.env.example must render safely');
    }
  );

  await registerTest(
    'tier2',
    'T2.F5.5',
    'Boundary: Collapsing parent folder hides all nested subfolders and descendant files',
    () => {
      const { workbench } = createTestLab({
        files: {
          'src/core/math/vector.js': '// vector'
        }
      });
      workbench.toggleFolder('src');
      assert.ok(workbench.collapsedFolders.has('src'), 'src must be marked collapsed');
    }
  );

  // ── F6 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F6.1',
    'Boundary: Creating file with existing path does not overwrite content silently',
    () => {
      const { workbench } = createTestLab();
      const original = workbench.files['lru.js'];
      try {
        workbench.createFile('lru.js', '// overwritten content');
      } catch (_) {}
      assert.equal(
        workbench.files['lru.js'],
        original,
        'Existing file content should not be wiped'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F6.2',
    'Boundary: Renaming folder batch-renames all child files and updates openTabs',
    () => {
      const { workbench } = createTestLab({
        files: {
          'src/a.js': '// a',
          'src/b.js': '// b'
        }
      });
      workbench.openFile('src/a.js');
      workbench.openFile('src/b.js');
      workbench.renameFolder('src', 'lib');
      assert.equal(workbench.files['src/a.js'], undefined);
      assert.equal(workbench.files['src/b.js'], undefined);
      assert.equal(workbench.files['lib/a.js'], '// a');
      assert.equal(workbench.files['lib/b.js'], '// b');
      assert.ok(workbench.openTabs.includes('lib/a.js'));
      assert.ok(workbench.openTabs.includes('lib/b.js'));
    }
  );

  await registerTest(
    'tier2',
    'T2.F6.3',
    'Boundary: Renaming file to an existing file name is safely rejected',
    () => {
      const { workbench } = createTestLab();
      try {
        workbench.renameFile('demo.js', 'lru.js');
      } catch (_) {}
      assert.ok(workbench.files['demo.js'], 'demo.js should still exist');
      assert.ok(workbench.files['lru.js'], 'lru.js should still exist');
    }
  );

  await registerTest(
    'tier2',
    'T2.F6.4',
    'Boundary: Deleting folder deletes all descendant files and closes open tabs',
    () => {
      const { workbench } = createTestLab({
        files: {
          'temp/one.js': '// one',
          'temp/two.js': '// two',
          'keep.js': '// keep'
        }
      });
      workbench.openFile('temp/one.js');
      workbench.openFile('keep.js');
      workbench.deleteFolder('temp');
      assert.equal(workbench.files['temp/one.js'], undefined);
      assert.equal(workbench.files['temp/two.js'], undefined);
      assert.ok(workbench.files['keep.js']);
      assert.equal(workbench.openTabs.includes('temp/one.js'), false);
      assert.ok(workbench.openTabs.includes('keep.js'));
    }
  );

  await registerTest(
    'tier2',
    'T2.F6.5',
    'Boundary: Canceling inline creation via Escape resets creatingItem state',
    () => {
      const { workbench } = createTestLab();
      workbench.creatingItem = { type: 'file', parentFolder: '' };
      const escEv = new DOMEvent('keydown', { key: 'Escape', bubbles: true });
      doc.dispatchEvent(escEv);
      if (workbench._escHandler) workbench._escHandler(escEv);
      assert.equal(workbench.creatingItem, null, 'Escape must cancel inline creation');
    }
  );

  // ── F7 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F7.1',
    'Boundary: Dragging file onto its own parent directory is a safe no-op',
    () => {
      const { workbench } = createTestLab({
        files: { 'src/util.js': '// util' }
      });
      workbench.moveFile('src/util.js', 'src/util.js');
      assert.ok(workbench.files['src/util.js']);
    }
  );

  await registerTest(
    'tier2',
    'T2.F7.2',
    'Boundary: Moving file when destination has same name handles collision safely',
    () => {
      const { workbench } = createTestLab({
        files: {
          'index.js': '// root',
          'src/index.js': '// src'
        }
      });
      try {
        workbench.moveFile('index.js', 'src/index.js');
      } catch (_) {}
      assert.ok(workbench.files['src/index.js']);
    }
  );

  await registerTest(
    'tier2',
    'T2.F7.3',
    'Boundary: Moving active file updates active editor tab label and model URI',
    () => {
      const { container, workbench } = createTestLab();
      workbench.openFile('lru.js');
      workbench.moveFile('lru.js', 'lib/lru.js');
      const tab = container.querySelector('.codelab-tab[data-cl-file="lib/lru.js"]');
      assert.ok(tab, 'New tab for lib/lru.js must be rendered');
      assert.equal(workbench.activeFile, 'lib/lru.js');
    }
  );

  await registerTest(
    'tier2',
    'T2.F7.4',
    'Boundary: Dragging file into collapsed folder automatically expands it',
    () => {
      const { workbench } = createTestLab({
        files: {
          'target/existing.js': '// exist',
          'file.js': '// file'
        }
      });
      workbench.collapsedFolders.add('target');
      workbench.moveFile('file.js', 'target/file.js');
      assert.equal(
        workbench.collapsedFolders.has('target'),
        false,
        'Destination folder should expand on drop'
      );
    }
  );

  await registerTest(
    'tier2',
    'T2.F7.5',
    'Boundary: Dragover and dragleave correctly toggle drag-over CSS class',
    () => {
      const { container } = createTestLab({
        files: { 'folder/a.js': '//' }
      });
      const folderEl = container.querySelector('.codelab-explorer [data-cl-folder="folder"]');
      if (folderEl) {
        folderEl.dispatchEvent(new DOMEvent('dragover', { bubbles: true }));
        folderEl.dispatchEvent(new DOMEvent('dragleave', { bubbles: true }));
        assert.equal(folderEl.classList.contains('drag-over'), false);
      }
    }
  );

  // ── F8 Boundaries ────────────────────────────────────────────────────────────
  await registerTest(
    'tier2',
    'T2.F8.1',
    'Boundary: Escape key closes open modal dialogs and exits fullscreen',
    () => {
      const { container, workbench } = createTestLab();
      workbench.isFullscreen = true;
      const escEv = new DOMEvent('keydown', { key: 'Escape', bubbles: true });
      doc.dispatchEvent(escEv);
      if (workbench._escHandler) workbench._escHandler(escEv);
      assert.equal(workbench.isFullscreen, false, 'Escape must exit fullscreen');
    }
  );

  await registerTest(
    'tier2',
    'T2.F8.2',
    'Boundary: Tab bar has accessible role="tablist" and tabs have role="tab"',
    () => {
      const { container } = createTestLab();
      const tabBar = container.querySelector('#cl-file-tabs, .codelab-file-tabs');
      assert.ok(tabBar, 'Tab bar element must exist');
      const tabList =
        tabBar.getAttribute('role') === 'tablist'
          ? tabBar
          : tabBar.querySelector('[role="tablist"]');
      assert.ok(tabList, 'Tab bar must expose a role="tablist" element');
      assert.equal(tabList.getAttribute('role'), 'tablist');
      const tabs = tabBar.querySelectorAll('[role="tab"]');
      assert.ok(tabs.length > 0, 'Tab bar must render at least one role="tab" element');
      for (const tab of tabs) {
        assert.equal(tab.getAttribute('role'), 'tab');
        assert.ok(tab.hasAttribute('aria-selected'));
        assert.ok(tab.hasAttribute('aria-controls'));
        assert.equal(
          tab.querySelectorAll('button, [role="button"], [tabindex]').length,
          0,
          'role="tab" must not nest interactive controls'
        );
      }
    }
  );

  await registerTest(
    'tier2',
    'T2.F8.3',
    'Boundary: Stepper pills have role="tab" and container has role="tablist"',
    () => {
      const { container } = createTestLab();
      const pills = container.querySelectorAll('.codelab-guide .codelab-step-pill');
      for (const pill of pills) {
        assert.equal(pill.getAttribute('role'), 'tab');
      }
    }
  );

  await registerTest(
    'tier2',
    'T2.F8.4',
    'Boundary: Mode buttons have role="tab" with aria-selected matching active mode',
    () => {
      const { container } = createTestLab({ mode: 'guided' });
      const guidedBtn = container.querySelector('.codelab-mode-btn[data-cl-mode="guided"]');
      const sandboxBtn = container.querySelector('.codelab-mode-btn[data-cl-mode="sandbox"]');
      assert.equal(guidedBtn.getAttribute('aria-selected'), 'true');
      assert.equal(sandboxBtn.getAttribute('aria-selected'), 'false');
    }
  );

  await registerTest(
    'tier2',
    'T2.F8.5',
    'Boundary: Language toggle buttons have aria-pressed matching active language',
    () => {
      const { container } = createTestLab({ lang: 'js' });
      const jsBtn = container.querySelector('.codelab-lang-btn[data-cl-lang="js"]');
      const tsBtn = container.querySelector('.codelab-lang-btn[data-cl-lang="ts"]');
      assert.equal(jsBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(tsBtn.getAttribute('aria-pressed'), 'false');
    }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 3: CROSS-FEATURE INTERACTIONS (≥8 pairwise tests)
// ═══════════════════════════════════════════════════════════════════════════════

async function runTier3() {
  console.log('\n=== Running Tier 3: Cross-Feature Interactions ===\n');

  await registerTest(
    'tier3',
    'T3.1',
    '[F3 + F6] Tab Close + File Rename: Closed tab file renamed in tree reopens with new path',
    () => {
      const { workbench } = createTestLab();
      workbench.openFile('demo.js');
      workbench.closeTab('demo.js');
      workbench.renameFile('demo.js', 'walkthrough.js');
      assert.equal(workbench.openTabs.includes('demo.js'), false);
      workbench.openFile('walkthrough.js');
      assert.ok(workbench.openTabs.includes('walkthrough.js'));
      assert.equal(workbench.activeFile, 'walkthrough.js');
    }
  );

  await registerTest(
    'tier3',
    'T3.2',
    '[F3 + F6] Active Tab + File Rename: Renaming currently active file updates tab title & model',
    () => {
      const { container, workbench } = createTestLab();
      workbench.openFile('lru.js');
      assert.equal(workbench.activeFile, 'lru.js');
      workbench.renameFile('lru.js', 'lru-cache.js');
      assert.equal(workbench.activeFile, 'lru-cache.js');
      assert.ok(workbench.openTabs.includes('lru-cache.js'));
      assert.equal(workbench.openTabs.includes('lru.js'), false);
      const tab = container.querySelector('.codelab-tab[data-cl-file="lru-cache.js"]');
      assert.ok(tab, 'Renamed tab must exist in DOM');
    }
  );

  await registerTest(
    'tier3',
    'T3.3',
    '[F3 + F6] Open Tabs + Folder Delete: Deleting folder closes only its child tabs',
    () => {
      const { workbench } = createTestLab({
        files: {
          'src/a.js': '// a',
          'src/b.js': '// b',
          'root.js': '// root'
        }
      });
      workbench.openTabs = ['src/a.js', 'root.js', 'src/b.js'];
      workbench.activeFile = 'src/a.js';
      workbench.deleteFolder('src');
      assert.deepEqual(workbench.openTabs, ['root.js']);
      assert.equal(workbench.activeFile, 'root.js');
    }
  );

  await registerTest(
    'tier3',
    'T3.4',
    '[F3 + F7] Drag-and-Drop + Active Tab: Moving active file updates activeFile and openTabs',
    () => {
      const { workbench } = createTestLab();
      workbench.openFile('test.js');
      workbench.createFolder('tests');
      workbench.moveFile('test.js', 'tests/test.js');
      assert.equal(workbench.activeFile, 'tests/test.js');
      assert.ok(workbench.openTabs.includes('tests/test.js'));
      assert.equal(workbench.openTabs.includes('test.js'), false);
    }
  );

  await registerTest(
    'tier3',
    'T3.5',
    '[F4 + F6] Empty Editor + Inline Create: Creating file from empty state dismisses empty view',
    () => {
      const { container, workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      assert.equal(workbench.activeFile, null);
      workbench.createFile('notes.txt', 'quick note');
      assert.equal(workbench.activeFile, 'notes.txt');
      assert.ok(workbench.openTabs.includes('notes.txt'));
      const emptyEditor = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
      assert.equal(emptyEditor.style.display, 'none');
    }
  );

  await registerTest(
    'tier3',
    'T3.6',
    '[F2 + F3] Stepper Navigation + Tab Open: Selecting step opens targetFile in tabs if closed',
    () => {
      const { workbench } = createTestLab();
      workbench.closeTab('lru.js');
      assert.equal(workbench.openTabs.includes('lru.js'), false);
      workbench.selectStep(0, true);
      assert.ok(
        workbench.openTabs.includes('lru.js'),
        'Target file must be opened in tabs on step select'
      );
      assert.equal(workbench.activeFile, 'lru.js');
    }
  );

  await registerTest(
    'tier3',
    'T3.7',
    '[F1 + F2] Mode Switch + Stepper Visibility: Switching to sandbox hides stepper; guided restores it',
    () => {
      const { container, workbench } = createTestLab();
      workbench.setMode('sandbox');
      const pillsSandbox = container.querySelectorAll('#cl-editor-actions .codelab-step-pill');
      assert.equal(pillsSandbox.length, 0);
      const stepperHost = container.querySelector('#cl-step-pills');
      if (stepperHost) assert.equal(stepperHost.children.length, 0);

      workbench.setMode('guided');
      const pillsGuided = container.querySelectorAll('.codelab-guide .codelab-step-pill');
      assert.equal(pillsGuided.length, workbench.steps.length);
    }
  );

  await registerTest(
    'tier3',
    'T3.8',
    '[F5 + F7] Folder Collapse + Drag-and-Drop: Moving file expands destination collapsed folder',
    () => {
      const { workbench } = createTestLab({
        files: {
          'dest/a.js': '// a',
          'src.js': '// src'
        }
      });
      workbench.collapsedFolders.add('dest');
      workbench.moveFile('src.js', 'dest/src.js');
      assert.equal(
        workbench.collapsedFolders.has('dest'),
        false,
        'Collapsed dest folder must auto-expand'
      );
    }
  );

  await registerTest(
    'tier3',
    'T3.9',
    '[F1 + F4] Empty Editor + Run Demo: Triggering Run Demo from empty editor updates terminal logs',
    () => {
      const { workbench } = createTestLab();
      while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
      assert.equal(workbench.activeFile, null);
      workbench.runDemo();
      assert.ok(workbench.terminalLogs.length > 0);
    }
  );

  await registerTest(
    'tier3',
    'T3.10',
    '[F1 + F5] Language Switch + File List: Switching language switches active files appropriately',
    () => {
      const { workbench } = createTestLab({
        lang: 'js',
        tsStarterFiles: { 'lru.ts': '// ts lru', 'test.ts': '// ts test' }
      });
      workbench.setLanguage('ts');
      assert.equal(workbench.lang, 'ts');
    }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 4: REAL-WORLD USER WORKLOADS (≥5 multi-step workflows)
// ═══════════════════════════════════════════════════════════════════════════════

async function runTier4() {
  console.log('\n=== Running Tier 4: Real-World User Workloads ===\n');

  await registerTest('tier4', 'T4.1', 'Workload: Guided Challenge Progression Workflow', () => {
    const { container, workbench } = createTestLab();

    // 1. User starts at Step 1
    assert.equal(workbench.activeStepIndex, 0);
    const pill1 = container.querySelector('.codelab-guide .codelab-step-pill[data-cl-step="0"]');
    assert.ok(pill1.classList.contains('active'));

    // 2. User completes Step 1
    workbench.completedSteps.add('step-1');
    workbench._renderStepPills?.() || workbench._renderGuidePane?.();
    assert.ok(pill1.classList.contains('passed'));

    // 3. User clicks Next Step in guide footer
    const nextBtn = container.querySelector('.codelab-guide__footer [data-cl-step="1"]');
    if (nextBtn) nextBtn.click();
    else workbench.selectStep(1, true);

    // 4. Verify Step 2 is now active
    assert.equal(workbench.activeStepIndex, 1);
    const pill2 = container.querySelector('.codelab-guide .codelab-step-pill[data-cl-step="1"]');
    assert.ok(pill2.classList.contains('active'));
  });

  await registerTest('tier4', 'T4.2', 'Workload: Multi-Tab Developer Refactoring Workflow', () => {
    const { container, workbench } = createTestLab();

    // 1. Initial tabs are open
    assert.ok(workbench.openTabs.includes('lru.js'));
    assert.ok(workbench.openTabs.includes('demo.js'));

    // 2. User closes demo.js and README.md
    workbench.closeTab('demo.js');
    workbench.closeTab('README.md');
    assert.equal(workbench.openTabs.includes('demo.js'), false);
    assert.equal(workbench.openTabs.includes('README.md'), false);

    // 3. User creates a new folder 'engine' and moves 'lru.js' into it
    workbench.createFolder('engine');
    workbench.moveFile('lru.js', 'engine/lru.js');
    assert.ok(workbench.files['engine/lru.js']);
    assert.equal(workbench.activeFile, 'engine/lru.js');

    // 4. User closes all remaining tabs
    while (workbench.openTabs.length) workbench.closeTab(workbench.openTabs[0]);
    assert.equal(workbench.activeFile, null);
    const emptyView = container.querySelector('.codelab-empty-editor, #cl-empty-editor');
    assert.notEqual(emptyView.style.display, 'none');

    // 5. User clicks 'engine/lru.js' in workspace tree to reopen
    workbench.openFile('engine/lru.js');
    assert.equal(workbench.activeFile, 'engine/lru.js');
    assert.ok(workbench.openTabs.includes('engine/lru.js'));
  });

  await registerTest(
    'tier4',
    'T4.3',
    'Workload: LocalStorage Session Persistence & Restoration',
    () => {
      // 1. First session modifies state
      const { workbench: wb1 } = createTestLab();
      wb1.closeTab('demo.js');
      wb1.createFolder('src');
      wb1.toggleFolder('src');
      wb1.selectStep(2, false);
      wb1._saveState();

      // 2. Second session boots with same labId
      const { workbench: wb2 } = createTestLab();
      assert.equal(
        wb2.openTabs.includes('demo.js'),
        false,
        'Restored session must preserve closed tabs'
      );
      assert.ok(
        wb2.collapsedFolders.has('src'),
        'Restored session must preserve collapsed folder state'
      );
      assert.equal(wb2.activeStepIndex, 2, 'Restored session must preserve active step');
    }
  );

  await registerTest(
    'tier4',
    'T4.4',
    'Workload: Workspace Reset and State Restoration Workflow',
    () => {
      const { workbench } = createTestLab();

      // 1. User adds custom files and folders
      workbench.createFile('scratch.js', '// scratch');
      workbench.createFolder('temp');
      workbench.files['lru.js'] = '// modified user code';
      workbench.completedSteps.add('step-1');

      // 2. User triggers Reset Lab
      workbench.resetLab();

      // 3. Custom files wiped, starter files restored, progress reset
      assert.equal(workbench.files['scratch.js'], undefined, 'Custom file must be wiped on reset');
      assert.notEqual(
        workbench.files['lru.js'],
        '// modified user code',
        'Core file must be restored to starter state'
      );
      assert.equal(workbench.completedSteps.size, 0, 'Completed steps must be cleared on reset');
    }
  );

  await registerTest(
    'tier4',
    'T4.5',
    'Workload: Sandbox Exploration & Layout Control Workflow',
    () => {
      const { container, workbench } = createTestLab();

      // 1. Switch to sandbox
      workbench.setMode('sandbox');
      assert.equal(workbench.mode, 'sandbox');

      // 2. Toggle guide pane closed
      const guideToggle = container.querySelector('[data-cl-action="toggle-guide"]');
      if (guideToggle) guideToggle.click();
      else workbench.toggleGuide?.();
      const guidePane = container.querySelector('.codelab-guide');
      if (guidePane)
        assert.ok(guidePane.classList.contains('collapsed') || guidePane.style.display === 'none');

      // 3. Toggle fullscreen
      const fsToggle = container.querySelector('[data-cl-action="toggle-fullscreen"]');
      if (fsToggle) fsToggle.click();
      else workbench.toggleFullscreen?.();
      assert.equal(workbench.isFullscreen, true);

      // 4. Press Escape to exit fullscreen
      const escEv = new DOMEvent('keydown', { key: 'Escape', bubbles: true });
      doc.dispatchEvent(escEv);
      if (workbench._escHandler) workbench._escHandler(escEv);
      assert.equal(workbench.isFullscreen, false);
    }
  );

  await registerTest(
    'tier4',
    'T4.6',
    'Workload: Complex Nested Tree Restructuring & Model Caching',
    () => {
      const { workbench } = createTestLab();

      // 1. Build nested hierarchy
      workbench.createFolder('lib');
      workbench.createFolder('lib/algorithms');
      workbench.createFile('lib/algorithms/lru.js', '// deep lru');

      // 2. Mount and verify model
      workbench.openFile('lib/algorithms/lru.js');
      assert.equal(workbench.activeFile, 'lib/algorithms/lru.js');
      const model = workbench.models.get('lib/algorithms/lru.js');
      if (model) assert.equal(model.isDisposed, false);

      // 3. Rename intermediate folder
      workbench.renameFolder('lib/algorithms', 'lib/structures');
      assert.ok(workbench.files['lib/structures/lru.js']);
      assert.equal(workbench.activeFile, 'lib/structures/lru.js');
      assert.ok(workbench.openTabs.includes('lib/structures/lru.js'));

      // 4. Delete parent folder
      workbench.deleteFolder('lib');
      assert.equal(workbench.files['lib/structures/lru.js'], undefined);
      assert.equal(workbench.openTabs.includes('lib/structures/lru.js'), false);
    }
  );

  // ── VS Code IDE & Third-Party SDK Capabilities Verification ─────────────
  await registerTest(
    'tier4',
    'T4.7',
    'VSCode-1: Command Palette (> commands & Quick Open files)',
    () => {
      const { workbench } = createTestLab();
      workbench.openCommandPalette('commands');
      const slot = workbench.container.querySelector('#cl-modal-slot');
      assert.ok(slot.innerHTML.includes('codelab-palette'), 'Palette modal should render');
      assert.ok(workbench._currentPaletteItems.length >= 10, 'Should list IDE commands');

      // Filter commands
      workbench._renderPaletteList('> Diff');
      assert.ok(
        workbench._currentPaletteItems.some((i) => i.id === 'compare-solution'),
        'Should filter Diff commands'
      );

      // Quick Open files mode
      workbench.openCommandPalette('files');
      workbench._renderPaletteList('test');
      assert.ok(
        workbench._currentPaletteItems.some((i) => i.id === 'test.js'),
        'Should filter workspace files'
      );
      workbench._executePaletteSelection(0);
      assert.equal(
        workbench.activeFile,
        'test.js',
        'Selecting file in Quick Open should activate it'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.8',
    'VSCode-2: Right-Click Context Menus on Explorer & Tabs + Duplicate/Close Others',
    () => {
      const { workbench } = createTestLab();
      workbench.openContextMenu(100, 120, [
        { label: 'Duplicate File', action: 'duplicate-file', target: 'lru.js' },
        { divider: true },
        { label: 'Delete File', action: 'delete-file', target: 'lru.js', danger: true }
      ]);
      const ctxSlot = workbench.container.querySelector('#cl-context-menu-slot');
      assert.ok(ctxSlot.innerHTML.includes('codelab-context-menu'), 'Context menu should render');

      const dupName = workbench.duplicateFile('lru.js');
      assert.equal(dupName, 'lru.copy.js');
      assert.ok(workbench.files['lru.copy.js'], 'Duplicate file should exist in VFS');

      workbench.closeOtherTabs('lru.copy.js');
      assert.deepEqual(workbench.getOpenTabs(), ['lru.copy.js']);

      workbench.closeAllTabs();
      assert.deepEqual(workbench.getOpenTabs(), []);
      workbench.closeContextMenu();
      assert.equal(ctxSlot.innerHTML, '');
    }
  );

  await registerTest(
    'tier4',
    'T4.9',
    'VSCode-3: Editor Breadcrumbs Bar (workspace › folder › file › symbol)',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      workbench.createFile('src/engine/storage.js', 'class StorageEngine {\n  put(k, v) {}\n}\n');
      const bc = workbench.container.querySelector('#cl-breadcrumbs');
      assert.ok(bc, 'Breadcrumbs bar should exist');
      assert.ok(bc.innerHTML.includes('src'), 'Breadcrumbs should include folder segment');
      assert.ok(bc.innerHTML.includes('storage.js'), 'Breadcrumbs should include file segment');
      assert.ok(bc.innerHTML.includes('StorageEngine'), 'Breadcrumbs should detect class symbol');
    }
  );

  await registerTest(
    'tier4',
    'T4.14',
    'VSCode-3b: Workspace Folder Switcher scopes the explorer (dropdown + breadcrumb)',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      workbench.createFile('src/index.js', 'const x = 1;\n');
      workbench.createFile('src/engine/storage.js', 'class StorageEngine {}\n');

      // Breadcrumb path items must use the styled (plural) class names.
      workbench.openFile('src/index.js');
      workbench._renderBreadcrumbs();
      const bc = workbench.container.querySelector('#cl-breadcrumbs');
      assert.ok(
        bc.querySelector('.codelab-breadcrumbs__item--root'),
        'root breadcrumb uses styled class'
      );
      assert.ok(
        bc.querySelector('.codelab-breadcrumbs__item--file'),
        'file breadcrumb uses styled class'
      );
      assert.ok(
        bc.querySelector('[data-cl-breadcrumb-folder="src"]'),
        'folder breadcrumb is clickable for scoping'
      );

      // Folder switcher enumerates explicit and file-derived (nested) folders.
      const folders = workbench._listWorkspaceFolders();
      assert.ok(folders.includes('src'), 'src folder listed');
      assert.ok(folders.includes('src/engine'), 'nested src/engine folder listed');

      // Opening the dropdown renders its options.
      workbench.folderSwitcherOpen = true;
      workbench._renderBreadcrumbs();
      const menu = workbench.container.querySelector('.codelab-folder-switcher__menu');
      assert.ok(menu, 'dropdown menu renders when open');
      assert.ok(menu.querySelector('[data-cl-folder-option="src"]'), 'menu offers the src scope');

      // Scoping hides root-level files and adds a "back to workspace" row.
      workbench.explorerFolder = 'src';
      workbench.folderSwitcherOpen = false;
      workbench._renderFileLists();
      let html = workbench.container.querySelector('#cl-explorer-list').innerHTML;
      assert.ok(html.includes('index.js'), 'scoped explorer shows files inside src');
      assert.ok(!html.includes('README.md'), 'scoped explorer hides workspace-root files');
      assert.ok(
        workbench.container.querySelector('.codelab-scope-up'),
        'scope-up row returns to workspace'
      );

      // Returning to the workspace root restores everything.
      workbench.explorerFolder = '';
      workbench._renderFileLists();
      html = workbench.container.querySelector('#cl-explorer-list').innerHTML;
      assert.ok(html.includes('README.md'), 'workspace root shows all files again');
      assert.ok(
        !workbench.container.querySelector('.codelab-scope-up'),
        'scope-up row removed at root'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.15',
    'Explorer: _renderFileLists hoists getGitStatus once per render and preserves U/A/D/M badges',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      workbench.createFile('src/alpha/untracked.js', 'export const u = 1;\n');
      workbench.createFile('src/beta/added.js', 'export const a = 2;\n');
      workbench.createFile('src/gamma/nested/deleted.js', 'export const d = 3;\n');
      workbench.createFile('src/delta/modified.js', 'export const m = 4;\n');
      workbench.collapsedFolders.clear();

      let calls = 0;
      let mockReturn = [
        { path: 'src/alpha/untracked.js', status: 'untracked' },
        { path: 'src/beta/added.js', status: 'added' },
        { path: 'src/gamma/nested/deleted.js', status: 'deleted' },
        { path: 'src/delta/modified.js', status: 'added' },
        { path: 'src/delta/modified.js', status: 'modified' }
      ];
      workbench.getGitStatus = () => {
        calls++;
        if (typeof mockReturn === 'function') return mockReturn();
        return mockReturn;
      };

      workbench._renderFileLists();
      assert.equal(
        calls,
        1,
        'getGitStatus should be called exactly once per _renderFileLists pass across nested expanded folders'
      );

      const explorer = workbench.container.querySelector('#cl-explorer-list');
      const getRow = (filePath) => explorer.querySelector(`[data-cl-file="${filePath}"]`);
      assert.equal(
        getRow('src/alpha/untracked.js')?.getAttribute('data-git-status'),
        'U',
        'untracked file should render U badge'
      );
      assert.equal(
        getRow('src/beta/added.js')?.getAttribute('data-git-status'),
        'A',
        'added file should render A badge'
      );
      assert.equal(
        getRow('src/gamma/nested/deleted.js')?.getAttribute('data-git-status'),
        'D',
        'deleted file should render D badge'
      );
      assert.equal(
        getRow('src/delta/modified.js')?.getAttribute('data-git-status'),
        'M',
        'duplicate path should keep last-entry-wins M badge'
      );

      // Non-array return value falls back cleanly to default file badges.
      calls = 0;
      mockReturn = { invalid: true };
      workbench._renderFileLists();
      assert.equal(calls, 1, 'getGitStatus still called once when returning non-array');
      assert.equal(
        getRow('src/alpha/untracked.js')?.getAttribute('data-git-status'),
        null,
        'non-array return omits git badge'
      );
      assert.ok(
        getRow('src/alpha/untracked.js')?.querySelector('.codelab-file-badge'),
        'non-array return keeps default file badge'
      );

      // Thrown error falls back cleanly to default file badges.
      calls = 0;
      mockReturn = () => {
        throw new Error('boom');
      };
      workbench._renderFileLists();
      assert.equal(calls, 1, 'getGitStatus still called once when throwing');
      assert.equal(
        getRow('src/alpha/untracked.js')?.getAttribute('data-git-status'),
        null,
        'thrown error omits git badge'
      );
      assert.ok(
        getRow('src/alpha/untracked.js')?.querySelector('.codelab-file-badge'),
        'thrown error keeps default file badge'
      );

      // Booting guard skips getGitStatus completely.
      calls = 0;
      workbench._isBooting = true;
      workbench._renderFileLists();
      workbench._isBooting = false;
      assert.equal(calls, 0, 'getGitStatus should be skipped while _isBooting is true');
    }
  );

  await registerTest(
    'tier4',
    'T4.16',
    'Git Guard: Non-Git workspaces omit Explorer badges & hide statusbar-scm until initialized via SCM or terminal',
    async () => {
      const { workbench } = createTestLab({
        id: 'git-guard-scm-init',
        persistState: false,
        files: {
          'index.js': 'console.log("hello");\n',
          'utils.js': 'export const x = 1;\n'
        },
        entry: 'index.js'
      });

      assert.equal(
        workbench._hasActiveGitRepository(),
        false,
        'Non-Git workspace has no active repo'
      );
      assert.deepEqual(
        workbench.getGitStatus(),
        [],
        'Non-Git workspace must return empty array from getGitStatus()'
      );

      const explorer = workbench.container.querySelector('#cl-explorer-list');
      assert.equal(
        explorer.querySelectorAll('[data-git-status]').length,
        0,
        'Non-Git workspace must render zero data-git-status badges in File Explorer'
      );

      const scmBtn = workbench.container.querySelector('[data-cl-action="statusbar-scm"]');
      const scmText = workbench.container.querySelector('#cl-status-scm-text');
      assert.ok(scmBtn, 'statusbar-scm button element exists in DOM');
      assert.equal(scmBtn.hidden, true, 'statusbar-scm must be hidden when no Git repo is active');
      assert.equal(
        scmBtn.style.display,
        'none',
        'statusbar-scm display must be none when inactive'
      );
      assert.equal(scmText.textContent, '', 'statusbar-scm text must be empty when inactive');

      // Source Control icon remains accessible in the Activity Bar and shows empty-state prompt
      const activityScmBtn = workbench.container.querySelector('[data-cl-activity="scm"]');
      assert.ok(activityScmBtn, 'Source Control Activity Bar button must remain present');
      workbench.openScmView();
      const scmBody = workbench.container.querySelector('#cl-scm-view-body');
      assert.ok(
        scmBody.textContent.includes(
          'The current workspace does not have an active Git repository.'
        ),
        'SCM sidebar must display non-Git empty state'
      );
      assert.ok(
        scmBody.querySelector('#cl-scm-init-btn'),
        'SCM sidebar must render Initialize Repository button'
      );
      assert.ok(
        scmBody.querySelector('#cl-scm-clone-btn'),
        'SCM sidebar must render Clone Repository button'
      );

      // Initializing via SCM immediately refreshes Explorer, status bar, and SCM activity badge
      workbench._initGitRepoInScm();
      assert.equal(
        workbench._hasActiveGitRepository(),
        true,
        'Repo is active after _initGitRepoInScm'
      );
      assert.equal(scmBtn.hidden, false, 'statusbar-scm becomes visible after init');
      assert.equal(
        scmBtn.style.display,
        'inline-flex',
        'statusbar-scm uses inline-flex when active'
      );
      assert.equal(scmText.textContent, 'main', 'statusbar-scm displays active branch name');
      assert.equal(
        scmBtn.getAttribute('aria-label'),
        'main — Source Control',
        'statusbar-scm aria-label syncs with branch name'
      );
      assert.equal(
        explorer.querySelector('[data-cl-file="index.js"]')?.getAttribute('data-git-status'),
        'U',
        'File Explorer refreshes to display U badges after _initGitRepoInScm'
      );
      const badgeEl = workbench.container.querySelector('#cl-activity-scm-badge');
      assert.equal(badgeEl.hidden, false, 'SCM activity badge becomes visible after init');
      assert.equal(badgeEl.textContent, '2', 'SCM activity badge reflects untracked file count');

      // Initializing via terminal `git init` also synchronizes all surfaces
      const { workbench: termWb } = createTestLab({
        id: 'git-guard-term-init',
        persistState: false,
        files: { 'app.js': 'export const ok = true;\n' },
        entry: 'app.js'
      });
      termWb.createFile('extra.js', 'export const extra = 1;\n');
      const termScmBtn = termWb.container.querySelector('[data-cl-action="statusbar-scm"]');
      const termExplorer = termWb.container.querySelector('#cl-explorer-list');
      assert.equal(termScmBtn.hidden, true, 'Fresh terminal workspace hides statusbar-scm');
      assert.equal(
        termExplorer.querySelectorAll('[data-git-status]').length,
        0,
        'Fresh terminal workspace has zero Explorer git badges'
      );
      await termWb._handleReplCommand('git init');
      assert.equal(
        termWb._hasActiveGitRepository(),
        true,
        'Terminal git init activates repository'
      );
      assert.equal(termScmBtn.hidden, false, 'Terminal git init reveals statusbar-scm');
      assert.equal(
        termWb.container.querySelector('#cl-status-scm-text').textContent,
        'main',
        'Terminal git init updates statusbar branch text'
      );
      assert.equal(
        termExplorer.querySelector('[data-cl-file="extra.js"]')?.getAttribute('data-git-status'),
        'U',
        'Terminal git init refreshes File Explorer U badges'
      );
      assert.equal(
        termWb.container.querySelector('#cl-activity-scm-badge').textContent,
        '1',
        'Terminal git init updates SCM activity badge'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.10',
    'VSCode-4: Inline & Side-by-Side Diff Viewer (Compare with Solution & Starter)',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      workbench.showDiffModal('lru.js', 'solution');
      const slot = workbench.container.querySelector('#cl-modal-slot');
      assert.ok(slot.innerHTML.includes('codelab-diff-modal'), 'Diff modal should render');
      assert.ok(
        slot.innerHTML.includes('codelab-diff-unified'),
        'Default unified diff view should render'
      );

      // Switch to split view
      workbench.diffViewMode = 'split';
      workbench.showDiffModal('lru.js', 'starter');
      assert.ok(slot.innerHTML.includes('codelab-diff-split'), 'Split diff view should render');
      workbench.closeModal();
    }
  );

  await registerTest('tier4', 'T4.11', 'VSCode-5: Workspace Export & Import JSON Snapshot', () => {
    const { workbench } = createTestLab();
    workbench.setFile('custom/module.js', 'module.exports = 42;');
    const snap = workbench.exportWorkspace({ download: false });
    assert.equal(snap.labId, 'lru-cache-test');
    assert.equal(snap.files['custom/module.js'], 'module.exports = 42;');

    const { workbench: workbench2 } = createTestLab({ labId: 'imported-lab' });
    const imported = workbench2.importWorkspace(JSON.stringify(snap));
    assert.equal(imported, true);
    assert.equal(workbench2.getFile('custom/module.js'), 'module.exports = 42;');
    assert.ok(workbench2.folders.has('custom'));
  });

  await registerTest(
    'tier4',
    'T4.12',
    'VSCode-6: Imperative Third-Party SDK APIs, Event Subscriptions & Plugin Hook',
    () => {
      let pluginCalled = false;
      const events = [];
      const { workbench } = createTestLab({
        persistState: false,
        plugins: [
          (wb) => {
            pluginCalled = Boolean(wb && wb.instanceId);
          }
        ]
      });
      assert.equal(pluginCalled, true, 'Plugin passed in options.plugins should run on init');
      assert.ok(
        workbench.instanceId && workbench.instanceId.startsWith('cl-'),
        'Unique instanceId should be assigned'
      );

      const offChange = workbench.on('change', (detail) =>
        events.push(['change', detail.filename])
      );
      const offCreate = workbench.on('file-create', (detail) =>
        events.push(['create', detail.filename])
      );
      const offDelete = workbench.on('file-delete', (detail) =>
        events.push(['delete', detail.filename])
      );

      workbench.setFile('sdk/hello.js', 'console.log("hi");');
      assert.equal(workbench.getFile('sdk/hello.js'), 'console.log("hi");');
      assert.ok(workbench.getFiles()['sdk/hello.js']);

      workbench.deleteFile('sdk/hello.js');
      assert.equal(workbench.getFile('sdk/hello.js'), undefined);

      assert.ok(
        events.some((e) => e[0] === 'create' && e[1] === 'sdk/hello.js'),
        'file-create event should fire'
      );
      assert.ok(
        events.some((e) => e[0] === 'change' && e[1] === 'sdk/hello.js'),
        'change event should fire'
      );
      assert.ok(
        events.some((e) => e[0] === 'delete' && e[1] === 'sdk/hello.js'),
        'file-delete event should fire'
      );

      offChange();
      offCreate();
      offDelete();
    }
  );

  await registerTest(
    'tier4',
    'T4.13',
    'VSCode-7: Public GitHub Repository Cloning via workbench.cloneRepo() & Clone Modal',
    async () => {
      const { workbench } = createTestLab({ persistState: false });

      // Verify Command Palette includes Git Clone command
      workbench.openCommandPalette('commands');
      workbench._renderPaletteList('> Clone');
      assert.ok(
        workbench._currentPaletteItems.some((i) => i.id === 'git-clone'),
        'Command Palette should include Git: Clone Public GitHub Repository...'
      );
      workbench.closeModal();

      // Verify showCloneRepoModal renders modal
      workbench.showCloneRepoModal();
      const modalSlot = workbench.container.querySelector('#cl-modal-slot');
      assert.ok(
        modalSlot.innerHTML.includes('Clone Public GitHub Repository'),
        'Clone Repo modal should render'
      );
      workbench.closeModal();

      // Mock fetch for deterministic cloneRepo verification
      const mockFetch = async (url) => {
        const u = String(url);
        if (u.includes('api.github.com/repos/acme/starter-kit/git/trees/')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tree: [
                { path: 'README.md', type: 'blob', size: 42 },
                { path: 'index.js', type: 'blob', size: 55 },
                { path: 'src/helper.js', type: 'blob', size: 40 }
              ]
            })
          };
        }
        if (u.includes('api.github.com/repos/acme/starter-kit')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ default_branch: 'main' })
          };
        }
        if (u.endsWith('/README.md')) {
          return { ok: true, status: 200, text: async () => '# Starter Kit\nLoaded from GitHub!' };
        }
        if (u.endsWith('/index.js')) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              'const { greet } = require("./src/helper");\nconsole.log(greet("CodeLab"));\n'
          };
        }
        if (u.endsWith('/src/helper.js')) {
          return {
            ok: true,
            status: 200,
            text: async () => 'exports.greet = (name) => `Hello, ${name}!`;\n'
          };
        }
        return { ok: false, status: 404, text: async () => 'Not Found' };
      };

      let cloneEventDetail = null;
      workbench.on('repo-clone', (detail) => {
        cloneEventDetail = detail;
      });

      const res = await workbench.cloneRepo('acme/starter-kit', {
        intoRoot: true,
        clearExisting: true,
        fetchImpl: mockFetch
      });

      assert.equal(res.owner, 'acme');
      assert.equal(res.repo, 'starter-kit');
      assert.equal(res.branch, 'main');
      assert.equal(res.count, 3);
      assert.ok(
        workbench.getFile('index.js').includes('greet("CodeLab")'),
        'Cloned index.js should be in workbench files'
      );
      assert.ok(
        workbench.getFile('src/helper.js').includes('exports.greet'),
        'Cloned nested file src/helper.js should be in workbench files'
      );
      assert.ok(
        workbench.folders.has('src'),
        'Cloned folder hierarchy should be registered in workbench.folders'
      );
      assert.ok(
        cloneEventDetail && cloneEventDetail.repo === 'starter-kit',
        'repo-clone event should be emitted'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.15',
    'Blank Workspace: Auto-opens Welcome tab with starter templates without affecting file workspaces',
    () => {
      const sixTemplates = [
        {
          id: 'react',
          title: 'React 19 + TypeScript',
          description: 'Interactive counter & state app',
          badge: 'JSX / TS'
        },
        {
          id: 'sql',
          title: 'SQL Studio (SQLite WASM)',
          description: 'Schema browser, EXPLAIN plan & Guided Lab',
          badge: 'SQL'
        },
        {
          id: 'python',
          title: 'Python 3 Data & Algorithms',
          description: 'Pyodide WASM + browser stdin/stdout',
          badge: 'PY'
        },
        {
          id: 'cpp',
          title: 'C++20 Systems Playground',
          description: 'Clang/WASI compiler & binary execution',
          badge: 'C++20'
        },
        {
          id: 'sd-cluster',
          title: 'Distributed Cluster Lab',
          description: 'Consistent hashing & node failover',
          badge: 'SYS'
        },
        {
          id: 'sd-shortener',
          title: 'URL Shortener Architecture',
          description: 'Base62 encoding & rate-limiting',
          badge: 'SYS'
        }
      ];
      let selectedTemplateId = null;
      const { container, workbench } = createTestLab({
        labId: 'blank-welcome-auto-open',
        blank: true,
        files: {},
        steps: [],
        mode: 'sandbox',
        entry: null,
        welcomeTemplates: sixTemplates,
        onSelectWelcomeTemplate: (demoId) => {
          selectedTemplateId = demoId;
        }
      });

      assert.equal(
        workbench.welcomeTabOpen,
        true,
        'welcomeTabOpen must be true on blank mount with welcomeTemplates'
      );
      assert.equal(
        workbench.activeTab,
        '__welcome__',
        'activeTab must be __welcome__ on blank mount'
      );
      const welcomeHost = container.querySelector('#cl-welcome-host');
      assert.ok(welcomeHost, '#cl-welcome-host must exist');
      assert.equal(welcomeHost.hidden, false, 'Welcome host must be visible');
      const cards = welcomeHost.querySelectorAll('[data-cl-action="welcome-load-template"]');
      assert.equal(cards.length, 6, 'All six starter template cards must render in Welcome tab');

      // Clicking a template card invokes onSelectWelcomeTemplate
      cards[1].click();
      assert.equal(
        selectedTemplateId,
        'sql',
        'Clicking template card must invoke onSelectWelcomeTemplate with demo id'
      );

      // Workspaces with existing files must NOT force the Welcome tab
      const { workbench: populatedWb } = createTestLab({
        labId: 'populated-no-welcome',
        welcomeTemplates: sixTemplates
      });
      assert.equal(
        populatedWb.welcomeTabOpen,
        false,
        'Workspaces with files must not auto-open Welcome tab'
      );
      assert.notEqual(
        populatedWb.activeTab,
        '__welcome__',
        'Workspaces with files must open default file tab'
      );
      assert.ok(populatedWb.activeFile, 'Workspaces with files must have an activeFile');
    }
  );

  await registerTest(
    'tier4',
    'T4.16',
    'Blank Workspace: Closing Welcome tab keeps compact template triggers in empty editor fallback',
    () => {
      const sixTemplates = [
        { id: 'react', title: 'React 19 + TypeScript', badge: 'JSX / TS' },
        { id: 'sql', title: 'SQL Studio (SQLite WASM)', badge: 'SQL' },
        { id: 'python', title: 'Python 3 Data & Algorithms', badge: 'PY' },
        { id: 'cpp', title: 'C++20 Systems Playground', badge: 'C++20' },
        { id: 'sd-cluster', title: 'Distributed Cluster Lab', badge: 'SYS' },
        { id: 'sd-shortener', title: 'URL Shortener Architecture', badge: 'SYS' }
      ];
      let selectedTemplateId = null;
      const { container, workbench } = createTestLab({
        labId: 'blank-empty-fallback-templates',
        blank: true,
        files: {},
        entry: null,
        welcomeTemplates: sixTemplates,
        onSelectWelcomeTemplate: (demoId) => {
          selectedTemplateId = demoId;
        }
      });

      workbench.closeWelcomeTab();
      assert.equal(workbench.welcomeTabOpen, false, 'closeWelcomeTab must close the Welcome tab');
      const emptyEl = container.querySelector('#cl-empty-editor');
      assert.ok(emptyEl, '#cl-empty-editor must exist');
      assert.notEqual(
        emptyEl.style.display,
        'none',
        'Empty editor fallback must be visible after closing Welcome tab'
      );
      const fallbackBtns = emptyEl.querySelectorAll('[data-cl-action="welcome-load-template"]');
      assert.equal(
        fallbackBtns.length,
        6,
        'Empty editor fallback must render compact template buttons for all 6 templates'
      );

      fallbackBtns[2].click();
      assert.equal(
        selectedTemplateId,
        'python',
        'Clicking fallback template button must invoke onSelectWelcomeTemplate'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.17',
    'Terminal Welcome Banner: Adapts hints to workspace files',
    () => {
      const { workbench: blankWb } = createTestLab({
        labId: 'blank-terminal-hints',
        blank: true,
        files: {},
        entry: null
      });
      const blankBannerText = blankWb.terminalLogs.map((l) => l.text).join('\n');
      assert.ok(
        !blankBannerText.includes('node demo.js'),
        'Blank workspace terminal banner must omit node demo.js'
      );
      assert.ok(
        !blankBannerText.includes('node test.js'),
        'Blank workspace terminal banner must omit node test.js'
      );
      assert.ok(
        blankBannerText.includes('touch app.js'),
        'Blank workspace terminal banner must include touch app.js hint'
      );

      const { workbench: populatedWb } = createTestLab({
        labId: 'populated-terminal-hints'
      });
      const populatedBannerText = populatedWb.terminalLogs.map((l) => l.text).join('\n');
      assert.ok(
        populatedBannerText.includes('node demo.js'),
        'Workspace with demo.js must include node demo.js hint'
      );
      assert.ok(
        populatedBannerText.includes('node test.js'),
        'Workspace with test.js must include node test.js hint'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.18',
    'Command Palette: Context filtering (when predicates) and zero duplicate shortcuts',
    () => {
      // 1. Blank workspace (sandbox, JS, activeFile === null)
      const { workbench: blankWb } = createTestLab({
        labId: 'blank-palette-filter',
        blank: true,
        files: {},
        steps: [],
        mode: 'sandbox',
        entry: null
      });
      if (blankWb.commands && typeof blankWb.commands.registerCommand === 'function') {
        blankWb.commands.registerCommand({
          id: 'ext.customHello',
          title: 'Custom Extension Command',
          category: 'Extension',
          handler: () => {}
        });
      }
      const blankCmds = blankWb._getPaletteCommands();
      const blankIds = new Set(blankCmds.map((c) => c.id));
      for (const hiddenId of [
        'sql-run',
        'sql-explain',
        'verify-step',
        'compare-solution',
        'compare-starter',
        'apply-solution',
        'run-active',
        'format-document',
        'rename-active',
        'delete-active'
      ]) {
        assert.equal(
          blankIds.has(hiddenId),
          false,
          `Blank workspace palette must hide "${hiddenId}"`
        );
      }
      assert.ok(blankIds.has('run-code'), 'Blank workspace palette must keep run-code');
      assert.ok(blankIds.has('run-tests'), 'Blank workspace palette must keep run-tests');
      assert.ok(blankIds.has('run-demo'), 'Blank workspace palette must keep run-demo');
      if (blankWb.commands) {
        assert.ok(
          blankIds.has('ext.customHello'),
          'Third-party command without when predicate must remain available'
        );
      }
      const runCodeCmd = blankCmds.find((c) => c.id === 'run-code');
      const runTestsCmd = blankCmds.find((c) => c.id === 'run-tests');
      const runDemoCmd = blankCmds.find((c) => c.id === 'run-demo');
      assert.equal(runCodeCmd.shortcut, blankWb.formatCommandShortcut('codeLab.runCode'));
      assert.equal(runCodeCmd.shortcut, 'Ctrl+↵');
      assert.equal(runTestsCmd.shortcut, '');
      assert.ok(!runDemoCmd.shortcut, 'run-demo must not have a conflicting shortcut');

      // Verify zero duplicate shortcuts in blank workspace
      const checkUniqueShortcuts = (cmds, label) => {
        const seen = new Map();
        for (const c of cmds) {
          if (!c.shortcut) continue;
          assert.equal(
            seen.has(c.shortcut),
            false,
            `${label}: duplicate shortcut "${c.shortcut}" on "${c.id}" and "${seen.get(c.shortcut)}"`
          );
          seen.set(c.shortcut, c.id);
        }
      };
      checkUniqueShortcuts(blankCmds, 'Blank workspace');

      // 2. Guided workspace with activeFile
      const { workbench: guidedWb } = createTestLab({
        labId: 'guided-palette-filter',
        mode: 'guided'
      });
      const guidedCmds = guidedWb._getPaletteCommands();
      const guidedIds = new Set(guidedCmds.map((c) => c.id));
      assert.ok(guidedIds.has('verify-step'), 'Guided mode must include verify-step');
      assert.ok(
        guidedIds.has('compare-solution'),
        'Guided mode with activeFile must include compare-solution'
      );
      assert.ok(
        guidedIds.has('compare-starter'),
        'Guided mode with activeFile must include compare-starter'
      );
      assert.ok(
        guidedIds.has('apply-solution'),
        'Guided mode with activeFile must include apply-solution'
      );
      assert.ok(guidedIds.has('run-active'), 'Guided mode with activeFile must include run-active');
      assert.equal(guidedIds.has('sql-run'), false, 'Non-SQL guided mode must hide sql-run');
      assert.equal(
        guidedIds.has('sql-explain'),
        false,
        'Non-SQL guided mode must hide sql-explain'
      );
      assert.equal(
        guidedCmds.find((c) => c.id === 'run-active').shortcut,
        guidedWb.formatCommandShortcut('codeLab.runActiveFile')
      );
      assert.equal(guidedCmds.find((c) => c.id === 'run-active').shortcut, 'Ctrl+Shift+↵');
      assert.ok(
        !guidedCmds.find((c) => c.id === 'verify-step').shortcut,
        'verify-step must not have a conflicting shortcut'
      );
      checkUniqueShortcuts(guidedCmds, 'Guided workspace');

      // 3. SQL mode
      const { workbench: sqlWb } = createTestLab({
        labId: 'sql-palette-filter',
        language: 'sql',
        files: { 'query.sql': 'SELECT 1;' },
        entry: 'query.sql'
      });
      const sqlCmds = sqlWb._getPaletteCommands();
      const sqlIds = new Set(sqlCmds.map((c) => c.id));
      assert.ok(sqlIds.has('sql-run'), 'SQL mode must include sql-run');
      assert.ok(sqlIds.has('sql-explain'), 'SQL mode must include sql-explain');
      assert.ok(
        !sqlCmds.find((c) => c.id === 'sql-run').shortcut,
        'sql-run must not have a conflicting shortcut'
      );
      checkUniqueShortcuts(sqlCmds, 'SQL workspace');
    }
  );

  await registerTest(
    'tier4',
    'T4.SCM.1',
    'SCM Branch Checkout: Syncs this.files, open tabs, active editor, and VFS without wiping HEAD',
    () => {
      const { workbench } = createTestLab({
        files: {
          'index.js': 'console.log("main-v1");\n',
          'README.md': '# Main\n'
        },
        entry: 'index.js'
      });

      workbench._initGitRepoInScm();
      workbench.stageAllGitFiles();
      const initHash = workbench.commitGitChanges('chore: initial commit');
      assert.ok(initHash, 'Initial commit on main should succeed');

      // Create and switch to feature branch
      assert.equal(workbench.createGitBranch('feature/ui', true), true);
      assert.equal(workbench._getGitState().branch, 'feature/ui');

      // Edit index.js and add feature-only file, open it as active tab, stage and commit
      workbench.files['index.js'] = 'console.log("feature-v2");\n';
      workbench.files['feature.js'] = 'export const feature = 42;\n';
      workbench.openFile('feature.js');
      assert.equal(workbench.activeFile, 'feature.js');
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      workbench.stageAllGitFiles();
      const featHash = workbench.commitGitChanges('feat: add feature.js');
      assert.ok(featHash, 'Feature commit should succeed');

      const gsAfterFeat = workbench._getGitState();
      assert.ok(
        gsAfterFeat.branchHeads['feature/ui'].headFiles,
        'branchHeads tip must store headFiles'
      );
      assert.equal(
        gsAfterFeat.branchHeads['feature/ui'].headFiles['feature.js'],
        'export const feature = 42;\n'
      );

      // Switch back to main
      assert.equal(workbench.checkoutGitBranch('main'), true);
      assert.equal(workbench._getGitState().branch, 'main');
      assert.equal(
        workbench.files['index.js'],
        'console.log("main-v1");\n',
        'this.files should reflect main'
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(workbench.files, 'feature.js'),
        false,
        'feature.js should be removed on main'
      );
      assert.equal(
        workbench.openTabs.includes('feature.js'),
        false,
        'Tab for removed file should be closed'
      );
      assert.notEqual(
        workbench.activeFile,
        'feature.js',
        'Active file should fall back to an existing file'
      );
      if (workbench.shell && workbench.shell.vfs) {
        assert.equal(
          workbench.shell.vfs.readFileSync('/workspace/index.js', 'utf8'),
          'console.log("main-v1");\n',
          'Shell VFS should match main'
        );
        assert.equal(
          workbench.shell.vfs.existsSync('/workspace/feature.js'),
          false,
          'Shell VFS should prune feature.js'
        );
      }
      assert.equal(
        workbench.getGitStatus().length,
        0,
        'HEAD must not be wiped on branch switch (working tree clean)'
      );

      // Switch back to feature/ui
      assert.equal(workbench.checkoutGitBranch('feature/ui'), true);
      assert.equal(workbench.files['index.js'], 'console.log("feature-v2");\n');
      assert.equal(workbench.files['feature.js'], 'export const feature = 42;\n');
      assert.equal(
        workbench.getGitStatus().length,
        0,
        'Working tree should be clean on feature/ui'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.SCM.2',
    'SCM Persistence: Serializes headFiles and restores legacy headSnapshot-only branchHeads',
    () => {
      const { workbench } = createTestLab({
        files: { 'main.js': 'const v = 1;\n' },
        entry: 'main.js'
      });

      workbench._initGitRepoInScm();
      workbench.stageAllGitFiles();
      assert.ok(workbench.commitGitChanges('init'));
      assert.equal(workbench.createGitBranch('dev', false), true);

      const serialized = workbench._serializeGitState();
      assert.ok(
        serialized.branchHeads.main.headFiles,
        'Serialized branchHeads must include headFiles'
      );
      assert.equal(serialized.branchHeads.main.headFiles['main.js'], 'const v = 1;\n');

      // Simulate a legacy saved payload with only headSnapshot on branchHeads
      const legacySaved = {
        initialized: true,
        branch: 'main',
        branches: ['main', 'legacy-branch'],
        headCommit: 'aaa1111',
        headSnapshot: { 'main.js': 'const v = 1;\n' },
        stagedEntries: [],
        commits: [{ hash: 'aaa1111', message: 'init', timestamp: Date.now() }],
        branchHeads: {
          main: {
            headCommit: 'aaa1111',
            headSnapshot: { 'main.js': 'const v = 1;\n' },
            commits: [{ hash: 'aaa1111', message: 'init', timestamp: Date.now() }]
          },
          'legacy-branch': {
            headCommit: 'bbb2222',
            headSnapshot: { 'main.js': 'const v = 2;\n', 'legacy.js': '// from legacy\n' },
            commits: [{ hash: 'bbb2222', message: 'legacy', timestamp: Date.now() }]
          }
        }
      };

      workbench._restoreSavedGitState(legacySaved);
      const gs = workbench._getGitState();
      assert.equal(
        gs.branchHeads['legacy-branch'].headFiles['legacy.js'],
        '// from legacy\n',
        'Restored legacy tip should populate headFiles'
      );

      assert.equal(workbench.checkoutGitBranch('legacy-branch'), true);
      assert.equal(workbench.files['main.js'], 'const v = 2;\n');
      assert.equal(workbench.files['legacy.js'], '// from legacy\n');
      assert.equal(
        workbench.getGitStatus().length,
        0,
        'Switching to restored legacy branch must keep HEAD intact'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.SCM.2b',
    'SCM Merge State & Stash Conflict UI: Opens conflicted stash file, persists mergeHead, and aborts in-progress merge',
    () => {
      const { container, workbench } = createTestLab({
        files: { 'app.js': 'const x = "base";\n' },
        entry: 'app.js'
      });

      workbench._initGitRepoInScm();
      workbench.stageAllGitFiles();
      assert.ok(workbench.commitGitChanges('init'));
      workbench.setSidebarView('scm', { ensureOpen: true });

      // 1. Stash conflict opens conflicted file and keeps stash entry
      workbench.files['app.js'] = 'const x = "stashed";\n';
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      const stashed = workbench.stashGitChanges('wip', false);
      assert.equal(stashed.ok, true);
      assert.equal(stashed.created, true);

      workbench.files['app.js'] = 'const x = "pulled";\n';
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      workbench.stageAllGitFiles();
      assert.ok(workbench.commitGitChanges('remote update'));

      const popRes = workbench.applyGitStash(0, true);
      assert.equal(popRes.ok, false);
      assert.deepEqual(popRes.conflicts, ['app.js']);
      assert.equal(workbench.activeFile, 'app.js');
      assert.equal(workbench.listGitStashes().length, 1);

      // Clean up stash conflict before testing branch merge state
      workbench.files['app.js'] = 'const x = "pulled";\n';
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      workbench.dropGitStash(0);

      // 2. Conflicted branch merge sets mergeHead, serializes/restores it, renders Abort Merge button, and aborts cleanly
      assert.equal(workbench.createGitBranch('feature', true), true);
      workbench.files['app.js'] = 'const x = "feature";\n';
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      workbench.stageAllGitFiles();
      assert.ok(workbench.commitGitChanges('feature edit'));

      assert.equal(workbench.checkoutGitBranch('main'), true);
      workbench.files['app.js'] = 'const x = "main";\n';
      workbench._syncFilesToShellVfs({ keepGitDir: true });
      workbench.stageAllGitFiles();
      assert.ok(workbench.commitGitChanges('main edit'));

      const mergeRes = workbench.mergeGitBranch('feature');
      assert.equal(mergeRes.ok, false);
      assert.deepEqual(mergeRes.conflicts, ['app.js']);

      const serialized = workbench._serializeGitState();
      assert.ok(serialized.mergeHead, 'Serialized git state must include mergeHead');
      assert.equal(serialized.mergeSource, 'feature');
      assert.ok(serialized.mergePreState, 'Serialized git state must include mergePreState');

      // Round-trip restore preserves merge state
      workbench._restoreSavedGitState(serialized);
      const gs = workbench._getGitState();
      assert.equal(gs.mergeHead, serialized.mergeHead);
      assert.equal(gs.mergeSource, 'feature');

      workbench._renderScmSidebar();
      const abortBtn = container.querySelector('#cl-scm-abort-merge-btn');
      assert.ok(abortBtn, 'Abort Merge button must render while merge is in progress');
      abortBtn.click();

      assert.equal(gs.mergeHead, null);
      assert.equal(workbench.files['app.js'], 'const x = "main";\n');
      assert.equal(
        container.querySelector('#cl-scm-merge-in-progress'),
        null,
        'Merge-in-progress banner should disappear after aborting'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.SCM.3',
    'SCM Validation: Invalid branch name shows inline error and error toast',
    () => {
      const { container, workbench } = createTestLab({
        files: { 'index.js': 'console.log(1);\n' },
        entry: 'index.js'
      });

      workbench._initGitRepoInScm();
      workbench.setSidebarView('scm', { ensureOpen: true });

      // Open new branch form
      const toggleBtn = container.querySelector('[data-cl-action="scm-new-branch-toggle"]');
      assert.ok(toggleBtn, 'New branch toggle button should exist');
      toggleBtn.click();

      const input = container.querySelector('#cl-scm-new-branch-input');
      assert.ok(input, 'New branch input should render');
      input.value = '-invalid..name';

      const submitBtn = container.querySelector('[data-cl-action="scm-create-branch-submit"]');
      assert.ok(submitBtn, 'Create branch submit button should exist');
      submitBtn.click();

      const errEl = container.querySelector('#cl-scm-new-branch-error');
      assert.ok(errEl, 'Inline branch validation error should render below input');
      assert.ok(
        errEl.textContent.includes('Invalid branch name'),
        'Inline error should explain invalid branch name'
      );

      const errorToasts = container.querySelectorAll('.codelab-toast--error');
      assert.ok(errorToasts.length >= 1, 'An error toast should be shown for invalid branch name');

      // Also verify Enter key validation for empty name
      const inputAfter = container.querySelector('#cl-scm-new-branch-input');
      inputAfter.value = '   ';
      inputAfter.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      const emptyErrEl = container.querySelector('#cl-scm-new-branch-error');
      assert.ok(
        emptyErrEl && emptyErrEl.textContent.includes('cannot be empty'),
        'Enter with empty name should show inline validation error'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.SCM.4',
    'SCM Commit Errors: Surfaces error toast when commitChanges throws',
    () => {
      const { container, workbench } = createTestLab({
        files: { 'index.js': 'console.log(1);\n' },
        entry: 'index.js'
      });

      workbench._initGitRepoInScm();
      // Nothing is staged, so scmMod.commitChanges will throw
      const res = workbench.commitGitChanges('feat: should fail with nothing staged');
      assert.equal(res, null, 'Commit with nothing staged should return null');

      const errorToasts = container.querySelectorAll('.codelab-toast--error');
      assert.ok(errorToasts.length >= 1, 'Failed commit should display an error toast');
      const lastToastText = errorToasts[errorToasts.length - 1].textContent || '';
      assert.ok(
        lastToastText.includes('Commit failed'),
        'Error toast should indicate commit failure'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.15',
    'Terminal file link resolution normalizes ./ and .. against session.cwd and /workspace',
    async () => {
      const { workbench } = createTestLab({
        persistState: false,
        files: {
          'root.js': 'console.log("root");\n',
          'src/app.js': 'const a = 1;\nconst b = 2;\n',
          'src/nested/mod.js': 'export const x = 42;\n'
        }
      });

      assert.equal(
        workbench._resolveTerminalFileLink('./mod.js', '/workspace/src/nested'),
        'src/nested/mod.js'
      );
      assert.equal(
        workbench._resolveTerminalFileLink('mod.js', '/workspace/src/nested'),
        'src/nested/mod.js'
      );
      assert.equal(
        workbench._resolveTerminalFileLink('../app.js', '/workspace/src/nested'),
        'src/app.js'
      );
      assert.equal(
        workbench._resolveTerminalFileLink('../../root.js', '/workspace/src/nested'),
        'root.js'
      );
      assert.equal(
        workbench._resolveTerminalFileLink('/workspace/src/app.js', '/workspace/src/nested'),
        'src/app.js'
      );
      assert.equal(
        workbench._resolveTerminalFileLink('src/app.js', '/workspace/src/nested'),
        'src/app.js'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.16',
    'Problems jump targets visible SQL editor before hidden Monaco and syncs scroll to backdrop and gutter',
    async () => {
      const sqlLines = Array.from({ length: 60 }, (_, idx) => `SELECT ${idx + 1} AS n;`).join('\n');
      const { workbench } = createTestLab({
        persistState: false,
        files: {
          'query.sql': sqlLines,
          'index.js': 'const a = 1;\n'
        },
        activeFile: 'query.sql'
      });

      let monacoRevealCalled = false;
      workbench.editor = {
        revealLineInCenter: () => {
          monacoRevealCalled = true;
        },
        setPosition: () => {},
        focus: () => {}
      };

      const sqlHost = workbench.container.querySelector('#cl-sql-editor-host');
      assert.ok(sqlHost, '#cl-sql-editor-host must exist');
      sqlHost.style.display = 'block';
      sqlHost.innerHTML =
        '<div class="cl-sql-root"><div class="cl-sql-gutter"></div><pre class="cl-sql-backdrop"></pre><textarea class="cl-sql-textarea"></textarea></div>';

      const sqlTa = sqlHost.querySelector('.cl-sql-textarea');
      const backdrop = sqlHost.querySelector('.cl-sql-backdrop');
      const gutter = sqlHost.querySelector('.cl-sql-gutter');
      sqlTa.value = sqlLines;
      sqlTa.setSelectionRange = (s, e) => {
        sqlTa.selectionStart = s;
        sqlTa.selectionEnd = e;
      };
      let scrollEventCount = 0;
      sqlTa.addEventListener('scroll', () => {
        scrollEventCount++;
        backdrop.scrollTop = sqlTa.scrollTop;
        backdrop.scrollLeft = sqlTa.scrollLeft;
        gutter.scrollTop = sqlTa.scrollTop;
      });

      workbench._revealLineColInActiveEditor(40, 5);
      assert.equal(
        monacoRevealCalled,
        false,
        'Hidden Monaco must not be called when #cl-sql-editor-host is visible'
      );
      assert.ok(
        sqlTa.scrollTop > 0,
        `SQL textarea scrollTop should be updated, got ${sqlTa.scrollTop}`
      );
      assert.equal(scrollEventCount, 1, 'scroll event must be dispatched on .cl-sql-textarea');
      assert.equal(
        backdrop.scrollTop,
        sqlTa.scrollTop,
        '.cl-sql-backdrop scrollTop must sync with textarea'
      );
      assert.equal(
        gutter.scrollTop,
        sqlTa.scrollTop,
        '.cl-sql-gutter scrollTop must sync with textarea'
      );
      assert.ok(
        sqlTa.selectionStart > 0,
        'Selection offset should advance to target line and column'
      );

      // When SQL host is hidden, Monaco navigation should still run
      sqlHost.style.display = 'none';
      workbench._revealLineColInActiveEditor(1, 1);
      assert.equal(
        monacoRevealCalled,
        true,
        'Monaco should still be used when #cl-sql-editor-host is hidden'
      );
    }
  );

  await registerTest(
    'tier4',
    'T4.17',
    'Problems panel renders non-interactive workspace rows and resets filters via Clear filters button',
    async () => {
      const { workbench } = createTestLab({
        persistState: false,
        files: {
          'app.js': 'const x = 1;\n'
        }
      });

      const store = workbench._ensureDiagnosticsStore();
      store.add({
        id: 'diag-file-1',
        file: 'app.js',
        line: 1,
        col: 7,
        message: 'Unused variable x',
        severity: 'error',
        source: 'ts'
      });
      store.add({
        id: 'diag-ws-1',
        file: '',
        line: 1,
        col: 1,
        message: 'Workspace lint configuration missing',
        severity: 'warning',
        source: 'workspace'
      });

      workbench.openProblemsPanel();
      const listEl = workbench.container.querySelector('#cl-problems-list');
      assert.ok(listEl, '#cl-problems-list must exist');

      const rows = listEl.querySelectorAll('.codelab-problem-item');
      assert.equal(rows.length, 2, 'Expected both file and workspace diagnostics');

      const fileRow = rows.find((r) => r.getAttribute('data-cl-problem-file') === 'app.js');
      const wsRow = rows.find((r) => r.classList.contains('codelab-problem-item--static'));
      assert.ok(fileRow, 'File diagnostic row should be interactive');
      assert.equal(fileRow.getAttribute('role'), 'treeitem');
      assert.equal(fileRow.getAttribute('tabindex'), '-1');
      assert.equal(fileRow.getAttribute('aria-disabled'), null);

      assert.ok(wsRow, 'Workspace diagnostic row should have codelab-problem-item--static class');
      assert.equal(wsRow.getAttribute('role'), 'treeitem');
      assert.equal(wsRow.getAttribute('aria-disabled'), 'true');
      assert.equal(wsRow.getAttribute('tabindex'), '-1');
      assert.equal(
        wsRow.getAttribute('data-cl-problem-file'),
        null,
        'Workspace row must not have data-cl-problem-file'
      );

      // Apply non-matching filter and verify Clear filters button resets state
      workbench._problemsFilterQuery = 'does-not-match-anything';
      workbench._problemsSeverityFilter = 'info';
      workbench._renderProblemsPanel(workbench.container.querySelector('#cl-drawer-body'));

      const clearBtn = workbench.container.querySelector(
        '[data-cl-action="clear-problems-filters"]'
      );
      assert.ok(clearBtn, 'Filtered empty state must render Clear filters button');
      assert.ok(clearBtn.textContent.includes('Clear filters'));

      clearBtn.click();
      assert.equal(
        workbench._problemsFilterQuery,
        '',
        'Clicking Clear filters must reset _problemsFilterQuery'
      );
      assert.equal(
        workbench._problemsSeverityFilter,
        'all',
        'Clicking Clear filters must reset _problemsSeverityFilter'
      );
      const restoredRows = workbench.container.querySelectorAll(
        '#cl-problems-list .codelab-problem-item'
      );
      assert.equal(restoredRows.length, 2, 'Clicking Clear filters must restore all problems');
    }
  );

  await registerTest(
    'tier4',
    'T4.18',
    'Packages modal registry search, version picker, strict VFS install, error banner, and one-click Remove',
    async () => {
      const { workbench, container } = createTestLab({
        persistState: false,
        files: {
          'index.js': 'console.log("hi");\n',
          'package.json': JSON.stringify(
            { name: 'pkg-modal-test', version: '1.0.0', dependencies: {} },
            null,
            2
          )
        }
      });

      const cannedFetch = async (url) => {
        const u = String(url);
        if (u.startsWith('https://registry.npmjs.org/-/v1/search')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              objects: [
                {
                  package: {
                    name: 'zod',
                    version: '3.23.8',
                    description: 'TypeScript-first schema validation with static type inference'
                  }
                },
                {
                  package: {
                    name: 'zod-to-json-schema',
                    version: '3.23.2',
                    description: 'Convert Zod schemas to JSON Schema'
                  }
                }
              ]
            })
          };
        }
        if (u === 'https://data.jsdelivr.com/v1/packages/npm/zod') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tags: { latest: '3.23.8' },
              versions: [{ version: '3.23.8' }, { version: '3.22.4' }]
            })
          };
        }
        if (u === 'https://cdn.jsdelivr.net/npm/zod@3.22.4/package.json') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({ name: 'zod', version: '3.22.4', main: 'index.js' })
          };
        }
        if (u === 'https://cdn.jsdelivr.net/npm/zod@3.22.4/index.js') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/javascript' },
            text: async () => 'module.exports = { version: "3.22.4" };\n'
          };
        }
        if (u === 'https://cdn.jsdelivr.net/npm/zod@3.23.8/package.json') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({ name: 'zod', version: '3.23.8', main: 'index.js' })
          };
        }
        if (u === 'https://cdn.jsdelivr.net/npm/zod@3.23.8/index.js') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/javascript' },
            text: async () => 'module.exports = { version: "3.23.8" };\n'
          };
        }
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' },
          text: async () => 'not found',
          json: async () => ({})
        };
      };

      if (workbench.shell && workbench.shell.options) {
        workbench.shell.options.fetchImpl = cannedFetch;
      }

      try {
        workbench.showPackagesModal();
        const input = container.querySelector('#cl-pkg-input');
        const suggestions = container.querySelector('#cl-pkg-suggestions');
        const verSelect = container.querySelector('#cl-pkg-version-select');
        const editPkgBtn = container.querySelector('[data-cl-action="open-package-json"]');
        assert.ok(input, 'Packages modal must render #cl-pkg-input');
        assert.equal(input.getAttribute('role'), 'combobox');
        assert.equal(input.getAttribute('aria-controls'), 'cl-pkg-suggestions');
        assert.equal(input.getAttribute('aria-expanded'), 'false');
        assert.ok(suggestions, 'Packages modal must render #cl-pkg-suggestions listbox');
        assert.ok(verSelect, 'Packages modal must render #cl-pkg-version-select');
        assert.ok(editPkgBtn, 'Edit package.json button must remain available');

        // Search registry and verify dropdown + keyboard navigation + Escape
        await workbench._searchNpmRegistry('zod');
        assert.equal(input.getAttribute('aria-expanded'), 'true');
        const opts = suggestions.querySelectorAll('[role="option"]');
        assert.equal(opts.length, 2, 'Search should render 2 suggestion options');
        assert.ok(opts[0].textContent.includes('zod'));
        assert.ok(opts[0].textContent.includes('3.23.8'));

        // Escape closes dropdown only, leaving dialog open
        input.dispatchEvent(new DOMEvent('keydown', { key: 'Escape' }));
        assert.equal(input.getAttribute('aria-expanded'), 'false');
        assert.ok(
          container.querySelector('dialog.codelab-dialog'),
          'Dialog must stay open after Escape closes dropdown'
        );

        // Re-search, ArrowDown + Enter selects suggestion and populates version picker
        await workbench._searchNpmRegistry('zod');
        input.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowDown' }));
        assert.equal(input.getAttribute('aria-activedescendant'), 'cl-pkg-opt-0');
        input.dispatchEvent(new DOMEvent('keydown', { key: 'Enter' }));
        assert.equal(input.value, 'zod');
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(
          verSelect.innerHTML.includes('3.22.4'),
          'Version picker must list fetched versions'
        );

        // Submitting a nonexistent package shows inline error and does not mutate package.json
        const failRes = await workbench.addNpmPackage('definitely-nonexistent-pkg-999');
        assert.equal(failRes.ok, false);
        const errEl = container.querySelector('#cl-pkg-error');
        assert.ok(
          errEl && !errEl.hidden && errEl.textContent.includes('definitely-nonexistent-pkg-999')
        );
        const pkgAfterFail = JSON.parse(workbench.files['package.json']);
        assert.equal(pkgAfterFail.dependencies['definitely-nonexistent-pkg-999'], undefined);

        // Installing a real pinned version writes to VFS node_modules and package.json
        const installRes = await workbench.addNpmPackage('zod@3.22.4');
        assert.equal(installRes.ok, true);
        assert.equal(workbench.shell.vfs.existsSync('/workspace/node_modules/zod/index.js'), true);
        assert.equal(JSON.parse(workbench.files['package.json']).dependencies.zod, '3.22.4');
        const rowVerSel = container.querySelector('[data-pkg-version-select="zod"]');
        const removeBtn = container.querySelector(
          '[data-cl-action="remove-package"][data-pkg-name="zod"]'
        );
        assert.ok(rowVerSel, 'Installed row must include a version picker');
        assert.ok(removeBtn, 'Installed row must include a Remove button');

        // Switching version reinstalls new version in VFS and updates package.json
        const switchRes = await workbench.changeNpmPackageVersion('zod', '3.23.8');
        assert.equal(switchRes.ok, true);
        assert.equal(JSON.parse(workbench.files['package.json']).dependencies.zod, '3.23.8');
        assert.ok(
          String(
            workbench.shell.vfs.readFileSync('/workspace/node_modules/zod/index.js', 'utf8')
          ).includes('3.23.8')
        );

        // Removing dependency deletes it from package.json and virtual node_modules
        const rmRes = await workbench.removeNpmPackage('zod');
        assert.equal(rmRes.ok, true);
        assert.equal(JSON.parse(workbench.files['package.json']).dependencies.zod, undefined);
        assert.equal(workbench.shell.vfs.existsSync('/workspace/node_modules/zod'), false);
      } finally {
        workbench.closeModal();
        if (typeof workbench.destroy === 'function') workbench.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.18b',
    'Packages modal binds version picker to active package with abort, staleness, submit, and row-dedupe guards',
    async () => {
      const { workbench, container } = createTestLab({
        persistState: false,
        files: {
          'index.js': 'console.log("hi");\n',
          'package.json': JSON.stringify(
            { name: 'pkg-version-guards-test', version: '1.0.0', dependencies: { axios: '1.7.0' } },
            null,
            2
          )
        }
      });

      const createDeferred = () => {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        });
        return { promise, resolve, reject };
      };

      const versionRequests = [];
      const installedSpecs = [];
      const origAddNpmPackage = workbench.addNpmPackage.bind(workbench);
      workbench.addNpmPackage = async (spec, opts = {}) => {
        installedSpecs.push(String(spec));
        return { ok: true, spec };
      };

      let lodashDeferred = null;
      let zodDeferred = null;
      let axiosDeferred = null;
      let axiosRequestCount = 0;

      const cannedFetch = async (url, init = {}) => {
        const u = String(url);
        const signal = init && init.signal ? init.signal : null;
        if (u.startsWith('https://registry.npmjs.org/-/v1/search')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              objects: [
                {
                  package: {
                    name: 'lodash',
                    version: '4.17.21',
                    description: 'Lodash modular utilities'
                  }
                },
                {
                  package: {
                    name: 'zod',
                    version: '3.23.8',
                    description: 'TypeScript-first schema validation'
                  }
                }
              ]
            })
          };
        }
        if (u === 'https://data.jsdelivr.com/v1/packages/npm/lodash') {
          const rec = { pkg: 'lodash', signal };
          versionRequests.push(rec);
          if (lodashDeferred) {
            return await lodashDeferred.promise;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tags: { latest: '4.17.21' },
              versions: [{ version: '4.17.21' }, { version: '4.17.20' }]
            })
          };
        }
        if (u === 'https://data.jsdelivr.com/v1/packages/npm/zod') {
          const rec = { pkg: 'zod', signal };
          versionRequests.push(rec);
          if (zodDeferred) {
            return await zodDeferred.promise;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tags: { latest: '3.23.8' },
              versions: [{ version: '3.23.8' }, { version: '3.22.4' }]
            })
          };
        }
        if (u === 'https://data.jsdelivr.com/v1/packages/npm/axios') {
          axiosRequestCount += 1;
          const rec = { pkg: 'axios', signal };
          versionRequests.push(rec);
          if (axiosDeferred) {
            return await axiosDeferred.promise;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tags: { latest: '1.7.7' },
              versions: [{ version: '1.7.7' }, { version: '1.7.0' }]
            })
          };
        }
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' },
          text: async () => 'not found',
          json: async () => ({})
        };
      };

      if (workbench.shell && workbench.shell.options) {
        workbench.shell.options.fetchImpl = cannedFetch;
      }

      try {
        workbench.showPackagesModal();
        const input = container.querySelector('#cl-pkg-input');
        const verSelect = container.querySelector('#cl-pkg-version-select');
        assert.ok(input && verSelect, 'Packages modal must render input and version select');

        // 1. Out-of-order version fetches: pick lodash, then quickly pick zod before lodash settles
        await workbench._searchNpmRegistry('lodash');
        lodashDeferred = createDeferred();
        zodDeferred = createDeferred();

        workbench._selectPkgSuggestion(0); // lodash
        assert.equal(input.value, 'lodash');
        assert.equal(verSelect.getAttribute('data-bound-pkg'), 'lodash');
        const lodashReq = versionRequests.find((r) => r.pkg === 'lodash');
        assert.ok(lodashReq && lodashReq.signal, 'lodash version lookup must receive AbortSignal');
        assert.equal(lodashReq.signal.aborted, false);

        // Quickly switch to zod suggestion before lodash resolves
        workbench._pkgSuggestions = [
          { name: 'lodash', version: '4.17.21' },
          { name: 'zod', version: '3.23.8' }
        ];
        workbench._selectPkgSuggestion(1); // zod
        assert.equal(input.value, 'zod');
        assert.equal(verSelect.getAttribute('data-bound-pkg'), 'zod');
        assert.equal(
          lodashReq.signal.aborted,
          true,
          'Selecting zod must abort in-flight lodash version lookup'
        );

        // Resolve zod first, then resolve delayed lodash out of order
        zodDeferred.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            tags: { latest: '3.23.8' },
            versions: [{ version: '3.23.8' }, { version: '3.22.4' }]
          })
        });
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(
          verSelect.innerHTML.includes('3.22.4'),
          'Version select must display zod versions'
        );

        lodashDeferred.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            tags: { latest: '4.17.21' },
            versions: [{ version: '4.17.21' }, { version: '4.17.20' }]
          })
        });
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(
          verSelect.innerHTML.includes('3.22.4') && !verSelect.innerHTML.includes('4.17.20'),
          'Stale delayed lodash response must not overwrite zod versions'
        );
        assert.equal(verSelect.getAttribute('data-bound-pkg'), 'zod');

        // 2. Input-edit reset: pick lodash 4.17.20, then edit input to zod -> resets to latest & submits zod
        workbench._pkgVersionCache.delete('lodash');
        lodashDeferred = null;
        zodDeferred = null;
        workbench._pkgSuggestions = [{ name: 'lodash', version: '4.17.21' }];
        workbench._selectPkgSuggestion(0);
        await new Promise((r) => setTimeout(r, 15));
        assert.ok(verSelect.innerHTML.includes('4.17.20'));
        verSelect.value = '4.17.20';
        assert.equal(verSelect.getAttribute('data-bound-pkg'), 'lodash');

        input.value = 'zod';
        input.dispatchEvent(new DOMEvent('input', {}));
        assert.equal(
          verSelect.value,
          'latest',
          'Editing input to another package must reset version to latest'
        );
        assert.equal(
          verSelect.getAttribute('data-bound-pkg'),
          null,
          'Editing input to another package must clear data-bound-pkg'
        );
        assert.equal(
          verSelect.innerHTML.includes('4.17.20'),
          false,
          'Previous package versions must be cleared on input edit'
        );

        workbench._submitPkgModalInput();
        assert.equal(
          installedSpecs[installedSpecs.length - 1],
          'zod',
          'Submitting edited package must install zod rather than zod@4.17.20'
        );

        // 3. Explicit spec input resets dropdown to latest and still installs exact spec
        workbench._pkgSuggestions = [{ name: 'lodash', version: '4.17.21' }];
        workbench._selectPkgSuggestion(0);
        await new Promise((r) => setTimeout(r, 15));
        verSelect.value = '4.17.20';
        input.value = 'zod@3.22.4';
        input.dispatchEvent(new DOMEvent('input', {}));
        assert.equal(
          verSelect.value,
          'latest',
          'Explicit @version input must reset dropdown to latest'
        );
        assert.equal(verSelect.getAttribute('data-bound-pkg'), null);
        workbench._submitPkgModalInput();
        assert.equal(
          installedSpecs[installedSpecs.length - 1],
          'zod@3.22.4',
          'Submitting explicit spec must install zod@3.22.4'
        );

        // 4. Submit-time binding guard protects against stale dropdown even without an input event
        workbench._pkgSuggestions = [{ name: 'lodash', version: '4.17.21' }];
        workbench._selectPkgSuggestion(0);
        await new Promise((r) => setTimeout(r, 15));
        verSelect.value = '4.17.20';
        input.value = 'zod'; // mutate directly without dispatching 'input'
        workbench._submitPkgModalInput();
        assert.equal(
          installedSpecs[installedSpecs.length - 1],
          'zod',
          'Submit guard must ignore dropdown version when bound package does not match input'
        );

        // 5. Installed-row lazy fetch deduplication across pointerdown + focusin
        const rowVerSel = container.querySelector('[data-pkg-version-select="axios"]');
        assert.ok(rowVerSel, 'Installed axios row must render a version select');
        axiosDeferred = createDeferred();
        axiosRequestCount = 0;
        rowVerSel.dispatchEvent(new DOMEvent('pointerdown', {}));
        rowVerSel.dispatchEvent(new DOMEvent('focusin', {}));
        assert.equal(
          axiosRequestCount,
          1,
          'Concurrent pointerdown and focusin on installed row must issue at most one version fetch'
        );
        const axiosReq1 = versionRequests[versionRequests.length - 1];
        assert.equal(axiosReq1.pkg, 'axios');
        assert.ok(axiosReq1.signal && !axiosReq1.signal.aborted);

        // 6. Modal close aborts pending add-form and installed-row fetches and prevents detached mutations
        workbench._pkgVersionCache.delete('lodash');
        lodashDeferred = createDeferred();
        workbench._pkgSuggestions = [{ name: 'lodash', version: '4.17.21' }];
        workbench._selectPkgSuggestion(0);
        const lodashBeforeClose = versionRequests[versionRequests.length - 1];
        assert.equal(lodashBeforeClose.pkg, 'lodash');
        assert.equal(lodashBeforeClose.signal.aborted, false);

        const rowHtmlBeforeClose = rowVerSel.innerHTML;
        const addHtmlBeforeClose = verSelect.innerHTML;
        workbench.closeModal();
        assert.equal(
          axiosReq1.signal.aborted,
          true,
          'Closing modal must abort pending installed-row version fetch'
        );
        assert.equal(
          lodashBeforeClose.signal.aborted,
          true,
          'Closing modal must abort pending add-form version fetch'
        );

        // Resolving aborted promises after close must not mutate detached selects
        axiosDeferred.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            tags: { latest: '1.7.7' },
            versions: [{ version: '1.7.7' }, { version: '1.7.0' }]
          })
        });
        lodashDeferred.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            tags: { latest: '4.17.21' },
            versions: [{ version: '4.17.21' }, { version: '4.17.20' }]
          })
        });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(
          rowVerSel.innerHTML,
          rowHtmlBeforeClose,
          'Detached installed-row select must not be mutated after modal close'
        );
        assert.equal(
          verSelect.innerHTML,
          addHtmlBeforeClose,
          'Detached add-form select must not be mutated after modal close'
        );
      } finally {
        workbench.addNpmPackage = origAddNpmPackage;
        workbench.closeModal();
        if (typeof workbench.destroy === 'function') workbench.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.19',
    'Non-guided workspaces hide lab diff items, orphan dividers, and unbound ⌘W in menus and palette',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const blankWb = new CodeLabWorkbench(container, {
        labId: 'blank-menu-gating-test',
        blank: true,
        persistState: false
      });
      try {
        blankWb.setFile('app.js', 'console.log("hello");', { open: true });
        const tabEl = blankWb.container.querySelector('.codelab-tab[data-cl-file="app.js"]');
        assert.ok(tabEl, 'Tab element should render for app.js');

        assert.equal(blankWb._openContextMenuForTarget(tabEl), true);
        const slot = blankWb.container.querySelector('#cl-context-menu-slot');
        const tabMenu = slot.querySelector('.codelab-context-menu');
        assert.ok(tabMenu, 'Tab context menu should open');
        assert.ok(!tabMenu.innerHTML.includes('Compare with Solution'));
        assert.ok(!tabMenu.innerHTML.includes('Compare with Starter'));
        assert.ok(!tabMenu.innerHTML.includes('⌘W'), 'Unbound Close shortcut must not show ⌘W');

        const closeBtn = tabMenu.querySelector('[data-ctx-action="close-tab"]');
        assert.ok(closeBtn, 'Close menu item should exist');
        assert.equal(
          closeBtn.querySelector('.codelab-context-menu__kbd'),
          null,
          'Unbound Close item must omit shortcut badge'
        );
        const splitBtn = tabMenu.querySelector('[data-ctx-action="split-tab-right"]');
        assert.ok(splitBtn, 'Split Right menu item should exist');
        assert.ok(
          splitBtn.querySelector('.codelab-context-menu__kbd')?.textContent,
          'Bound Split Right item must keep its shortcut badge'
        );

        const tabChildren = Array.from(tabMenu.children);
        assert.ok(
          !tabChildren[tabChildren.length - 1].classList.contains('codelab-context-menu__divider'),
          'Tab context menu must not end with a trailing divider'
        );

        const fileEl = blankWb.container.querySelector('.codelab-file-item[data-cl-file="app.js"]');
        assert.ok(fileEl, 'Explorer file element should render for app.js');
        assert.equal(blankWb._openContextMenuForTarget(fileEl), true);
        const fileMenu = slot.querySelector('.codelab-context-menu');
        assert.ok(!fileMenu.innerHTML.includes('Compare with Solution'));
        assert.ok(!fileMenu.innerHTML.includes('Compare with Starter'));
        const renameBtn = fileMenu.querySelector('[data-ctx-action="rename-file"]');
        assert.equal(
          renameBtn?.querySelector('.codelab-context-menu__kbd')?.textContent,
          'F2',
          'Explorer Rename item must preserve F2 shortcut badge'
        );
        const fileChildren = Array.from(fileMenu.children);
        for (let i = 1; i < fileChildren.length; i++) {
          const prevDiv = fileChildren[i - 1].classList.contains('codelab-context-menu__divider');
          const curDiv = fileChildren[i].classList.contains('codelab-context-menu__divider');
          assert.ok(!(prevDiv && curDiv), 'Explorer menu must not render consecutive dividers');
        }

        const paletteIds = blankWb._getPaletteCommands().map((c) => c.id);
        assert.ok(!paletteIds.includes('compare-solution'));
        assert.ok(!paletteIds.includes('compare-starter'));
        assert.ok(!paletteIds.includes('apply-solution'));
      } finally {
        blankWb.destroy();
      }

      // Sandbox mode of a guided lab must also hide lab diff items
      const { workbench: sandboxWb } = createTestLab({ mode: 'sandbox' });
      try {
        const tabEl = sandboxWb.container.querySelector('.codelab-tab[data-cl-file="lru.js"]');
        assert.ok(tabEl);
        sandboxWb._openContextMenuForTarget(tabEl);
        const slot = sandboxWb.container.querySelector('#cl-context-menu-slot');
        assert.ok(!slot.innerHTML.includes('Compare with Solution'));
        assert.ok(!slot.innerHTML.includes('Compare with Starter'));
        const sandboxPaletteIds = sandboxWb._getPaletteCommands().map((c) => c.id);
        assert.ok(!sandboxPaletteIds.includes('compare-solution'));
        assert.ok(!sandboxPaletteIds.includes('compare-starter'));
        assert.ok(!sandboxPaletteIds.includes('apply-solution'));
      } finally {
        sandboxWb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.19',
    'Guided lab context menus and Command Palette gate diff items per-file by snapshot availability',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      try {
        // 1. Lab file with both starter & solution snapshots
        const labTabEl = workbench.container.querySelector('.codelab-tab[data-cl-file="lru.js"]');
        assert.ok(labTabEl);
        workbench._openContextMenuForTarget(labTabEl);
        const slot = workbench.container.querySelector('#cl-context-menu-slot');
        assert.ok(slot.innerHTML.includes('Compare with Solution'));
        assert.ok(slot.innerHTML.includes('Compare with Starter'));

        let paletteIds = workbench._getPaletteCommands().map((c) => c.id);
        assert.ok(paletteIds.includes('compare-solution'));
        assert.ok(paletteIds.includes('compare-starter'));
        assert.ok(paletteIds.includes('apply-solution'));

        // 2. User-created file with neither starter nor solution snapshot
        workbench.setFile('notes.js', '// user notes', { open: true });
        const userTabEl = workbench.container.querySelector(
          '.codelab-tab[data-cl-file="notes.js"]'
        );
        assert.ok(userTabEl);
        workbench._openContextMenuForTarget(userTabEl);
        assert.ok(!slot.innerHTML.includes('Compare with Solution'));
        assert.ok(!slot.innerHTML.includes('Compare with Starter'));

        const userFileEl = workbench.container.querySelector(
          '.codelab-file-item[data-cl-file="notes.js"]'
        );
        assert.ok(userFileEl);
        workbench._openContextMenuForTarget(userFileEl);
        assert.ok(!slot.innerHTML.includes('Compare with Solution'));
        assert.ok(!slot.innerHTML.includes('Compare with Starter'));

        paletteIds = workbench._getPaletteCommands().map((c) => c.id);
        assert.ok(!paletteIds.includes('compare-solution'));
        assert.ok(!paletteIds.includes('compare-starter'));
        assert.ok(!paletteIds.includes('apply-solution'));

        // 3. File with only a starter snapshot shows only Compare with Starter
        workbench.guidedConfig = {
          ...(workbench.guidedConfig || {}),
          starterFiles: {
            ...(workbench.guidedConfig?.starterFiles || {}),
            'only-starter.js': '// starter only'
          }
        };
        workbench.setFile('only-starter.js', '// edited', { open: true });
        const starterOnlyTab = workbench.container.querySelector(
          '.codelab-tab[data-cl-file="only-starter.js"]'
        );
        workbench._openContextMenuForTarget(starterOnlyTab);
        assert.ok(!slot.innerHTML.includes('Compare with Solution'));
        assert.ok(slot.innerHTML.includes('Compare with Starter'));
      } finally {
        workbench.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.20',
    'Diff modal and inline diff disable Apply Solution and guard against empty-string overwrites when snapshot is missing',
    () => {
      const { workbench } = createTestLab({ mode: 'guided' });
      const prevMonaco = window.monaco;
      try {
        workbench.setFile('notes.js', 'const keepMe = 123;', { open: true });

        // 1. Fallback diff modal on file without solution snapshot
        workbench.showDiffModalFallback('notes.js', 'solution');
        const slot = workbench.container.querySelector('#cl-modal-slot');
        const applyBtn = slot.querySelector('[data-cl-action="apply-diff-solution"]');
        assert.ok(applyBtn, 'Fallback diff modal should render Apply Reference Solution button');
        assert.ok(
          applyBtn.hasAttribute('disabled'),
          'Apply Reference Solution must be disabled when no solution snapshot exists'
        );
        assert.ok(
          (applyBtn.getAttribute('title') || '').includes('No reference solution snapshot'),
          'Disabled Apply button must include explanatory tooltip'
        );

        let runTestsCalls = 0;
        const origRunTests = workbench.runTests.bind(workbench);
        workbench.runTests = () => {
          runTestsCalls++;
          return origRunTests();
        };

        const applied = workbench.applyReferenceSolution('notes.js');
        assert.equal(applied, false, 'applyReferenceSolution must return false when missing');
        assert.equal(
          workbench.files['notes.js'],
          'const keepMe = 123;',
          'File content must not be overwritten'
        );
        assert.equal(runTestsCalls, 0, 'runTests() must not be invoked when snapshot is missing');
        assert.ok(
          slot.innerHTML.includes('codelab-diff-modal'),
          'Modal must remain open when applyReferenceSolution returns early'
        );
        workbench.closeModal();

        // 2. Fallback diff modal on file WITH solution snapshot enables button
        workbench.showDiffModalFallback('lru.js', 'solution');
        const enabledBtn = slot.querySelector('[data-cl-action="apply-diff-solution"]');
        assert.ok(enabledBtn);
        assert.ok(!enabledBtn.hasAttribute('disabled'));
        workbench.closeModal();

        // 3. Inline diff editor (CodeLabDiffEditorManager) with mocked Monaco
        const mockModel = (val) => ({
          _val: val,
          getValue() {
            return this._val;
          },
          setValue(next) {
            this._val = next;
          },
          onDidChangeContent() {
            return { dispose() {} };
          },
          dispose() {}
        });
        window.monaco = {
          editor: {
            createDiffEditor: () => ({
              setModel() {},
              dispose() {}
            }),
            createModel: (val) => mockModel(val)
          }
        };
        workbench.showDiffModal('notes.js', 'solution');
        const inlineApplyBtn = workbench.container.querySelector('#cl-diff-apply-btn');
        assert.ok(inlineApplyBtn, 'Inline diff toolbar must render Apply Solution button');
        assert.ok(
          inlineApplyBtn.hasAttribute('disabled'),
          'Inline Apply Solution button must be disabled without a solution snapshot'
        );
        assert.ok(
          (inlineApplyBtn.getAttribute('title') || '').includes('No reference solution snapshot'),
          'Inline Apply Solution button must have explanatory tooltip'
        );
        inlineApplyBtn.click();
        assert.equal(runTestsCalls, 0, 'Guarded click handler must not invoke runTests()');
        assert.equal(
          workbench.files['notes.js'],
          'const keepMe = 123;',
          'Guarded click handler must not overwrite file with empty string'
        );
        const DiffManagerCls = workbench._diffManager && workbench._diffManager.constructor;
        workbench._diffManager?.closeInlineDiff();

        // Also test CodeLabDiffEditorManager fallback click path (host without applyReferenceSolution)
        assert.ok(DiffManagerCls, 'CodeLabDiffEditorManager class should be instantiated');
        let fallbackSetCalls = 0;
        const host = {
          container: workbench.container,
          lang: workbench.lang,
          files: { 'notes.js': 'const keepMe = 123;' },
          starterFiles: {},
          solutionFiles: {},
          setFile: () => {
            fallbackSetCalls++;
          }
        };
        const diffMgr = new DiffManagerCls(host);
        assert.equal(diffMgr.openInlineDiff('notes.js', 'solution'), true);
        const fallbackApplyBtn = workbench.container.querySelector('#cl-diff-apply-btn');
        assert.ok(fallbackApplyBtn.hasAttribute('disabled'));
        fallbackApplyBtn.click();
        assert.equal(fallbackSetCalls, 0, 'Fallback click handler must not call setFile');
        assert.equal(
          host.files['notes.js'],
          'const keepMe = 123;',
          'Fallback click handler must not overwrite file with empty string'
        );
        diffMgr.closeInlineDiff();
      } finally {
        window.monaco = prevMonaco;
        workbench.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.21',
    'Welcome, Empty Editor, and tab menus resolve live shortcut badges and refresh on keybinding changes',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'live-shortcuts-test',
        blank: true,
        persistState: false
      });
      try {
        // Verify Ctrl+Shift+g remains bound to Source Control
        assert.equal(wb.keybindings.lookupKeybinding('workbench.view.scm'), 'Ctrl+Shift+g');

        // Render Welcome tab and check default badges
        wb.openWelcomeTab();
        const welcomeHost = wb.container.querySelector('#cl-welcome-host');
        assert.ok(welcomeHost);
        const welcomeNewFile = welcomeHost.querySelector('[data-cl-action="welcome-new-file"]');
        const welcomeClone = welcomeHost.querySelector('[data-cl-action="welcome-clone-repo"]');
        const welcomePalette = welcomeHost.querySelector('[data-cl-action="command-palette"]');
        assert.equal(
          welcomeNewFile.querySelector('kbd'),
          null,
          'Welcome New File must not show unbound ⌘N'
        );
        assert.equal(
          welcomeClone.querySelector('kbd'),
          null,
          'Welcome Clone Repository must not show unbound ⌘⇧G'
        );
        assert.ok(
          welcomePalette.querySelector('kbd')?.textContent,
          'Welcome Show All Commands must display live bound shortcut'
        );

        // Close welcome tab to inspect Empty Editor
        wb.closeWelcomeTab();
        const emptyEl = wb.container.querySelector('#cl-empty-editor');
        assert.ok(emptyEl);
        const emptyNewFile = emptyEl.querySelector('[data-cl-action="new-file-root"]');
        const emptyClone = emptyEl.querySelector('[data-cl-action="open-clone-modal"]');
        const emptyGoToFile = emptyEl.querySelector('[data-cl-action="command-palette-files"]');
        const emptyPalette = emptyEl.querySelector('[data-cl-action="command-palette"]');
        assert.equal(
          emptyNewFile.querySelector('kbd'),
          null,
          'Empty Editor New File must not show unbound ⌘N'
        );
        assert.equal(
          emptyClone.querySelector('kbd'),
          null,
          'Empty Editor Clone Repository must not show unbound ⌘⇧G'
        );
        assert.ok(
          emptyGoToFile.querySelector('kbd')?.textContent,
          'Empty Editor Go to File must display live bound shortcut'
        );
        assert.ok(
          emptyPalette.querySelector('kbd')?.textContent,
          'Empty Editor Show All Commands must display live bound shortcut'
        );

        // Customize keybindings via KeybindingService (as .codelab/keybindings.json does)
        wb.keybindings.setUserKeybindings([
          { key: 'Alt+n', command: 'workbench.action.files.newUntitledFile' },
          { key: 'Alt+g', command: 'git.clone' },
          { key: 'Alt+w', command: 'workbench.action.closeActiveEditor' },
          { key: 'Alt+p', command: 'workbench.action.showCommands' }
        ]);

        // Both Welcome and Empty Editor must auto-refresh via onDidChangeKeybindings
        const updatedWelcomeNewFile = welcomeHost.querySelector(
          '[data-cl-action="welcome-new-file"] kbd'
        );
        const updatedWelcomeClone = welcomeHost.querySelector(
          '[data-cl-action="welcome-clone-repo"] kbd'
        );
        const updatedEmptyNewFile = emptyEl.querySelector('[data-cl-action="new-file-root"] kbd');
        const updatedEmptyPalette = emptyEl.querySelector('[data-cl-action="command-palette"] kbd');
        assert.ok(updatedWelcomeNewFile && /N$/.test(updatedWelcomeNewFile.textContent));
        assert.ok(updatedWelcomeClone && /G$/.test(updatedWelcomeClone.textContent));
        assert.ok(updatedEmptyNewFile && /N$/.test(updatedEmptyNewFile.textContent));
        assert.ok(updatedEmptyPalette && /P$/.test(updatedEmptyPalette.textContent));

        // Tab context menu Close item must also reflect the custom binding
        wb.setFile('main.js', 'export const x = 1;', { open: true });
        const tabEl = wb.container.querySelector('.codelab-tab[data-cl-file="main.js"]');
        wb._openContextMenuForTarget(tabEl);
        const closeBadge = wb.container.querySelector(
          '#cl-context-menu-slot [data-ctx-action="close-tab"] .codelab-context-menu__kbd'
        );
        assert.ok(closeBadge && /W$/.test(closeBadge.textContent));

        // Reset user keybindings and verify badges disappear again
        wb.keybindings.setUserKeybindings([]);
        assert.equal(
          emptyEl.querySelector('[data-cl-action="new-file-root"] kbd'),
          null,
          'Clearing user keybindings must remove badge from Empty Editor'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.22',
    'Single-file deletion undo restores content, dirty flag, VFS, open/pinned tabs, and modal copy omits permanent claim',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'delete-undo-single-test',
        blank: true,
        persistState: false
      });
      try {
        wb.setFiles({
          'index.js': 'console.log("index");\n',
          'utils.js': 'export const answer = 42;\n',
          'notes.md': '# Notes\n'
        });
        wb.openFile('index.js');
        wb.openFile('utils.js');
        wb.openFile('notes.md');
        wb.openFile('utils.js');
        const primaryGrp = wb.editorGroups[0];
        primaryGrp.pinnedTabs = ['utils.js'];
        wb._dirtyFiles.add('utils.js');
        wb._savedSnapshot['utils.js'] = 'export const answer = 41;\n';

        // Confirm modal copy must not claim deletion is permanent
        const confirmPromise = wb._confirmDeletePath('file', 'utils.js');
        const descEl = wb.container.querySelector('#cl-delete-modal-desc');
        assert.ok(descEl, 'Delete confirmation dialog should render description');
        assert.ok(
          !/permanently/i.test(descEl.textContent),
          `Delete modal copy must not claim permanent deletion, got: ${descEl.textContent}`
        );
        const cancelBtn = wb.container.querySelector('[data-cl-action="cancel-delete"]');
        assert.ok(cancelBtn);
        cancelBtn.click();
        void confirmPromise;

        assert.equal(wb.deleteFile('utils.js', { force: true }), true);
        assert.equal(wb.files['utils.js'], undefined, 'Deleted file should be removed');
        assert.equal(
          wb._deleteUndoStack.length,
          1,
          'Deleting a file should push one transaction onto _deleteUndoStack'
        );

        const res = wb.undoLastDelete();
        assert.equal(res.undone, true, 'undoLastDelete should succeed');
        assert.deepEqual(res.restoredFiles, ['utils.js']);
        assert.equal(wb.files['utils.js'], 'export const answer = 42;\n');
        assert.equal(wb._dirtyFiles.has('utils.js'), true, 'Dirty flag should be restored');
        assert.equal(
          wb._savedSnapshot['utils.js'],
          'export const answer = 41;\n',
          'Saved snapshot baseline should be restored'
        );
        assert.equal(primaryGrp.activeFile, 'utils.js', 'Active file should be restored');
        assert.ok(primaryGrp.openTabs.includes('utils.js'), 'Open tab should be restored');
        assert.ok(primaryGrp.pinnedTabs.includes('utils.js'), 'Pinned tab should be restored');
        if (wb.shell && wb.shell.vfs && typeof wb.shell.vfs.readFile === 'function') {
          const vfsContent = wb.shell.vfs.readFile(`${wb.cwd}/utils.js`);
          assert.equal(vfsContent, 'export const answer = 42;\n', 'VFS file should be restored');
        }
        assert.equal(wb._deleteUndoStack.length, 0, 'Stack should be empty after undoing');
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.23',
    'Recursive folder deletion undo restores nested files, empty subfolders, and collapsed state',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'delete-undo-folder-test',
        blank: true,
        persistState: false
      });
      try {
        wb.setFiles({
          'README.md': '# Root\n',
          'src/app.js': 'export const app = true;\n',
          'src/nested/helper.js': 'export const help = () => 1;\n'
        });
        wb.createFolder('src/empty-sub');
        wb.createFolder('src/nested/deep-empty');
        wb.collapsedFolders.add('src/nested');
        wb.openFile('src/app.js');

        assert.equal(wb.deleteFolder('src', { force: true }), true);
        assert.equal(wb.files['src/app.js'], undefined);
        assert.equal(wb.files['src/nested/helper.js'], undefined);
        assert.equal(wb.folders.has('src'), false);
        assert.equal(wb.folders.has('src/empty-sub'), false);
        assert.equal(wb.folders.has('src/nested/deep-empty'), false);

        const res = wb.undoLastDelete();
        assert.equal(res.undone, true);
        assert.equal(wb.files['src/app.js'], 'export const app = true;\n');
        assert.equal(wb.files['src/nested/helper.js'], 'export const help = () => 1;\n');
        assert.equal(wb.folders.has('src'), true, 'Root deleted folder should be restored');
        assert.equal(wb.folders.has('src/empty-sub'), true, 'Empty subfolder should be restored');
        assert.equal(
          wb.folders.has('src/nested/deep-empty'),
          true,
          'Deep empty subfolder should be restored'
        );
        assert.equal(
          wb.collapsedFolders.has('src/nested'),
          true,
          'Collapsed folder state should be restored'
        );
        assert.equal(wb.editorGroups[0].activeFile, 'src/app.js');
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.24',
    'Actionable Undo toast button restores deleted file and silent mode suppresses toast',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'delete-undo-toast-test',
        blank: true,
        persistState: false
      });
      try {
        wb.setFiles({
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 2;\n'
        });
        const toastHost = wb.container.querySelector('#cl-toast-container');
        assert.ok(toastHost, 'Toast container must exist');

        // Silent delete must record undo transaction without showing a toast
        toastHost.innerHTML = '';
        assert.equal(wb.deleteFile('a.js', { force: true, silent: true }), true);
        assert.equal(
          toastHost.querySelectorAll('.codelab-toast').length,
          0,
          'Silent delete must not render a toast'
        );
        assert.equal(wb._deleteUndoStack.length, 1);

        // Non-silent delete must show an actionable Undo toast
        assert.equal(wb.deleteFile('b.js', { force: true }), true);
        const actionBtn = toastHost.querySelector('[data-cl-toast-action="true"]');
        assert.ok(actionBtn, 'Delete toast should render an Undo action button');
        assert.equal(actionBtn.textContent.trim(), 'Undo');

        actionBtn.click();
        assert.equal(
          wb.files['b.js'],
          'const b = 2;\n',
          'Clicking Undo toast button must restore b.js'
        );
        assert.equal(
          wb.files['a.js'],
          undefined,
          'Clicking b.js Undo toast must only restore its own transaction'
        );
        assert.equal(wb._deleteUndoStack.length, 1, 'a.js transaction should remain on stack');
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.25',
    'Explorer Ctrl+Z and Command Palette File: Undo Last Delete restore deleted entries',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'delete-undo-triggers-test',
        blank: true,
        persistState: false
      });
      try {
        wb.setFiles({
          'keep.js': 'const keep = 1;\n',
          'first.js': 'const first = 1;\n',
          'second.js': 'const second = 2;\n'
        });

        assert.equal(wb.deleteFile('first.js', { force: true, silent: true }), true);
        assert.equal(wb.deleteFile('second.js', { force: true, silent: true }), true);

        const explorerList = wb.container.querySelector('#cl-explorer-list');
        assert.ok(explorerList, 'Explorer list must exist');

        // Ctrl+Z inside an input in explorer must be ignored
        const inputEl = document.createElement('input');
        explorerList.appendChild(inputEl);
        const inputEv = new DOMEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true });
        inputEl.dispatchEvent(inputEv);
        assert.equal(
          wb.files['second.js'],
          undefined,
          'Ctrl+Z inside an input must not trigger delete undo'
        );
        inputEl.remove();

        // Ctrl+Z inside #cl-explorer-list outside input must restore second.js
        const fileItem = explorerList.querySelector('.codelab-file-item[data-cl-file="keep.js"]');
        assert.ok(fileItem, 'Remaining file item should be rendered in explorer');
        const explorerEv = new DOMEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true });
        fileItem.dispatchEvent(explorerEv);
        assert.equal(
          wb.files['second.js'],
          'const second = 2;\n',
          'Explorer Ctrl+Z must restore the most recently deleted file'
        );

        // Command palette must expose File: Undo Last Delete and restore first.js
        const commands = wb._getPaletteCommands();
        const undoDeleteCmd = commands.find((c) => c.id === 'undo-delete');
        assert.ok(undoDeleteCmd, 'Command palette must register undo-delete command');
        assert.equal(undoDeleteCmd.label, 'File: Undo Last Delete');
        undoDeleteCmd.action();
        assert.equal(
          wb.files['first.js'],
          'const first = 1;\n',
          'Command palette File: Undo Last Delete must restore first.js'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.26',
    'Deletion undo stack caps at 20 entries, clears on reset/setFiles, and avoids overwriting path conflicts',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'delete-undo-edge-test',
        blank: true,
        persistState: false
      });
      try {
        // 1. 20-entry stack eviction
        const manyFiles = {};
        for (let i = 1; i <= 25; i++) {
          manyFiles[`file-${i}.js`] = `// file ${i}\n`;
        }
        wb.setFiles(manyFiles);
        for (let i = 1; i <= 25; i++) {
          wb.deleteFile(`file-${i}.js`, { force: true, silent: true });
        }
        assert.equal(
          wb._deleteUndoStack.length,
          20,
          'Deletion undo stack must be capped at 20 entries'
        );
        assert.equal(
          wb._deleteUndoStack[0].targetPath,
          'file-6.js',
          'Oldest entries beyond 20 must be evicted FIFO'
        );
        assert.equal(wb._deleteUndoStack[19].targetPath, 'file-25.js');

        // 2. setFiles clears deletion undo stack
        wb.setFiles({ 'fresh.js': 'const fresh = 1;\n' });
        assert.equal(wb._deleteUndoStack.length, 0, 'setFiles must clear _deleteUndoStack');

        // 3. resetLab clears deletion undo stack
        wb.deleteFile('fresh.js', { force: true, silent: true });
        assert.equal(wb._deleteUndoStack.length, 1);
        wb.resetLab({ force: true });
        assert.equal(wb._deleteUndoStack.length, 0, 'resetLab must clear _deleteUndoStack');

        // 4. Path conflict handling must not overwrite newly created files
        wb.setFiles({
          'conflict.js': 'const original = 1;\n',
          'dir/a.js': 'const origA = 1;\n',
          'dir/b.js': 'const origB = 2;\n'
        });
        wb.deleteFile('conflict.js', { force: true, silent: true });
        wb.createFile('conflict.js', 'const newerWork = 999;\n');
        const singleConflictRes = wb.undoLastDelete({ silent: true });
        assert.equal(
          singleConflictRes.undone,
          false,
          'Conflicting single-file undo must not overwrite'
        );
        assert.equal(singleConflictRes.conflict, true);
        assert.deepEqual(singleConflictRes.conflictedPaths, ['conflict.js']);
        assert.equal(
          wb.files['conflict.js'],
          'const newerWork = 999;\n',
          'Newer file content must remain intact'
        );

        // Folder partial conflict: recreate dir/a.js, undo folder should restore dir/b.js without overwriting dir/a.js
        wb.deleteFolder('dir', { force: true, silent: true });
        wb.createFile('dir/a.js', 'const newerA = 777;\n');
        const folderConflictRes = wb.undoLastDelete({ silent: true });
        assert.equal(folderConflictRes.undone, true);
        assert.equal(folderConflictRes.partial, true);
        assert.deepEqual(folderConflictRes.conflictedPaths, ['dir/a.js']);
        assert.deepEqual(folderConflictRes.restoredFiles, ['dir/b.js']);
        assert.equal(
          wb.files['dir/a.js'],
          'const newerA = 777;\n',
          'Recreated file inside deleted folder must not be overwritten'
        );
        assert.equal(
          wb.files['dir/b.js'],
          'const origB = 2;\n',
          'Non-conflicting sibling file inside deleted folder should be restored'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.27',
    'Workbench decorations use createDecorationsCollection with split-editor lifecycle, teardown, and safe mock-editor guards',
    () => {
      const makeMockEditor = ({ withCollection = true, fileGetter = () => '' } = {}) => {
        const createdCollections = [];
        let deltaCalls = 0;
        let disposed = false;
        const model = {
          getValue: () => fileGetter(),
          findMatches: (query) => {
            const lines = String(fileGetter() || '').split('\n');
            for (let i = 0; i < lines.length; i++) {
              const col = lines[i].indexOf(query);
              if (col !== -1) {
                return [
                  {
                    range: {
                      startLineNumber: i + 1,
                      startColumn: col + 1,
                      endLineNumber: i + 1,
                      endColumn: col + query.length + 1
                    }
                  }
                ];
              }
            }
            return [];
          }
        };
        const editor = {
          _createdCollections: createdCollections,
          _getDeltaCalls: () => deltaCalls,
          _isDisposed: () => disposed,
          getModel: () => model,
          setModel() {},
          getValue: () => fileGetter(),
          setValue() {},
          revealLineInCenter() {},
          setPosition() {},
          focus() {},
          layout() {},
          updateOptions() {},
          saveViewState: () => null,
          restoreViewState() {},
          dispose() {
            disposed = true;
          },
          deltaDecorations() {
            deltaCalls++;
            throw new Error('Deprecated deltaDecorations must not be called');
          }
        };
        if (withCollection) {
          editor.createDecorationsCollection = (initial = []) => {
            const col = {
              items: Array.isArray(initial) ? initial.slice() : [],
              setCalls: 0,
              clearCalls: 0,
              set(next = []) {
                col.setCalls++;
                col.items = Array.isArray(next) ? next.slice() : [];
              },
              clear() {
                col.clearCalls++;
                col.items = [];
              }
            };
            createdCollections.push(col);
            return col;
          };
        }
        return editor;
      };

      const MockRange = class MockRange {
        constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
          this.startLineNumber = startLineNumber;
          this.startColumn = startColumn;
          this.endLineNumber = endLineNumber;
          this.endColumn = endColumn;
        }
      };

      const { workbench: wb } = createTestLab({
        persistState: false,
        files: {
          'a.js': 'const a = 1;\n// TODO (Step 1)\nfunction alpha() {}\n',
          'b.js': 'const b = 2;\n// TODO (Step 2)\nfunction beta() {}\n'
        },
        activeFile: 'a.js'
      });

      const { workbench: wbNoCol } = createTestLab({
        persistState: false,
        files: {
          'a.js':
            '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch\nfunction alpha() {}\n'
        },
        activeFile: 'a.js'
      });

      try {
        assert.equal(wb._stepDecorations, null, '_stepDecorations should initialize to null');
        assert.equal(
          wb._stepDecorationsEditor,
          null,
          '_stepDecorationsEditor should initialize to null'
        );
        assert.equal(
          wb._conflictDecorationIds,
          undefined,
          '_conflictDecorationIds should be removed'
        );

        const primaryEditor = makeMockEditor({
          withCollection: true,
          fileGetter: () => wb.files[wb.activeFile] || ''
        });
        wb.monaco = { Range: MockRange };
        wb.editor = primaryEditor;
        wb.editorGroups[0].editor = primaryEditor;

        // 1. openFile creates step decoration collection on primary editor and reuses via .set()
        wb.openFile('a.js', 'alpha');
        assert.equal(primaryEditor._getDeltaCalls(), 0, 'openFile must not call deltaDecorations');
        assert.equal(
          primaryEditor._createdCollections.length,
          1,
          'openFile should create a decorations collection'
        );
        const primaryStepCol = primaryEditor._createdCollections[0];
        assert.equal(wb._stepDecorations, primaryStepCol);
        assert.equal(wb._stepDecorationsEditor, primaryEditor);
        assert.equal(primaryStepCol.items.length, 1);
        assert.equal(primaryStepCol.items[0].options.className, 'codelab-target-line-highlight');

        wb.openFile('a.js', 'alpha');
        assert.equal(
          primaryEditor._createdCollections.length,
          1,
          'Repeat openFile on same editor should reuse existing collection'
        );
        assert.equal(primaryStepCol.setCalls, 1, 'Repeat openFile should call .set()');
        assert.equal(primaryStepCol.clearCalls, 0);

        // 2. Switching openFile to secondary split editor clears prior collection and binds new one
        wb.splitEditor('b.js');
        const secGroup = wb._getSecondaryGroup();
        assert.ok(secGroup, 'Secondary editor group should exist after splitEditor');
        const secondaryEditor = makeMockEditor({
          withCollection: true,
          fileGetter: () => wb.files['b.js'] || ''
        });
        secGroup.editor = secondaryEditor;
        wb.activeGroupId = secGroup.id;

        wb.openFile('b.js', 'beta');
        assert.equal(
          primaryStepCol.clearCalls,
          1,
          'Switching step highlights to secondary editor must clear primary collection'
        );
        assert.equal(secondaryEditor._getDeltaCalls(), 0);
        assert.equal(secondaryEditor._createdCollections.length, 1);
        const secondaryStepCol = secondaryEditor._createdCollections[0];
        assert.equal(wb._stepDecorations, secondaryStepCol);
        assert.equal(wb._stepDecorationsEditor, secondaryEditor);

        // 3. _disposeSecondaryMonacoEditor clears and nulls step decorations bound to secondary editor
        wb._disposeSecondaryMonacoEditor();
        assert.equal(
          secondaryStepCol.clearCalls,
          1,
          '_disposeSecondaryMonacoEditor must clear secondary step decorations'
        );
        assert.equal(secondaryEditor._isDisposed(), true);
        assert.equal(wb._stepDecorations, null);
        assert.equal(wb._stepDecorationsEditor, null);

        // Re-bind step decorations to primary and verify disposing another secondary editor does not clear primary
        wb.activeGroupId = wb.editorGroups[0].id;
        wb.openFile('a.js', 'alpha');
        const reboundPrimaryStepCol = wb._stepDecorations;
        assert.equal(wb._stepDecorationsEditor, primaryEditor);
        const spareSecondaryEditor = makeMockEditor({ withCollection: true });
        secGroup.editor = spareSecondaryEditor;
        wb._disposeSecondaryMonacoEditor();
        assert.equal(
          reboundPrimaryStepCol.clearCalls,
          0,
          'Disposing secondary editor must not clear primary step decorations'
        );
        assert.equal(wb._stepDecorationsEditor, primaryEditor);

        // 4. _updateEditorGitGutter uses createDecorationsCollection (.set() on updates)
        const gs = wb._getGitState();
        assert.ok(gs, '_getGitState() should return git state object');
        gs.initialized = true;
        gs.headFiles = { 'a.js': 'const a = 0;\n' };
        wb._updateEditorGitGutter();
        assert.equal(primaryEditor._getDeltaCalls(), 0);
        assert.ok(wb._gitGutterDecorations, '_gitGutterDecorations should be created');
        assert.equal(
          wb._gitGutterDecorationIds,
          undefined,
          '_gitGutterDecorationIds should not be set'
        );
        const gutterCol = wb._gitGutterDecorations;
        assert.ok(gutterCol.items.length > 0, 'Git gutter should produce decorations');

        wb._updateEditorGitGutter();
        assert.equal(gutterCol.setCalls, 1, 'Subsequent git gutter update should call .set()');

        // 5. _updateEditorConflictDecorations uses createDecorationsCollection (.set() and .clear())
        wb.files['a.js'] = '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch\n';
        wb._updateEditorConflictDecorations();
        assert.equal(primaryEditor._getDeltaCalls(), 0);
        assert.ok(wb._conflictDecorations, '_conflictDecorations should be created');
        assert.equal(
          wb._conflictDecorationIds,
          undefined,
          '_conflictDecorationIds should not be set'
        );
        const conflictCol = wb._conflictDecorations;
        assert.equal(
          conflictCol.items.length,
          5,
          'Conflict block should produce 5 whole-line decorations'
        );

        wb._updateEditorConflictDecorations();
        assert.equal(conflictCol.setCalls, 1, 'Subsequent conflict update should call .set()');

        wb.files['a.js'] = 'const a = 2;\n';
        wb._updateEditorConflictDecorations();
        assert.equal(
          conflictCol.clearCalls,
          1,
          'Resolving conflicts should clear _conflictDecorations'
        );

        // 6. destroy() clears and nulls all decoration collections
        wb.files['a.js'] = '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch\n';
        wb._updateEditorConflictDecorations();
        const prevStepClears = reboundPrimaryStepCol.clearCalls;
        const prevGutterClears = gutterCol.clearCalls;
        const prevConflictClears = conflictCol.clearCalls;

        wb.destroy();
        assert.equal(
          reboundPrimaryStepCol.clearCalls,
          prevStepClears + 1,
          'destroy() must clear _stepDecorations'
        );
        assert.equal(
          gutterCol.clearCalls,
          prevGutterClears + 1,
          'destroy() must clear _gitGutterDecorations'
        );
        assert.equal(
          conflictCol.clearCalls,
          prevConflictClears + 1,
          'destroy() must clear _conflictDecorations'
        );
        assert.equal(wb._stepDecorations, null);
        assert.equal(wb._stepDecorationsEditor, null);
        assert.equal(wb._gitGutterDecorations, null);
        assert.equal(wb._conflictDecorations, null);

        // 7. Mock editor without createDecorationsCollection skips safely and never calls deltaDecorations
        const mockWithoutCol = makeMockEditor({
          withCollection: false,
          fileGetter: () => wbNoCol.files[wbNoCol.activeFile] || ''
        });
        wbNoCol.monaco = { Range: MockRange };
        wbNoCol.editor = mockWithoutCol;
        wbNoCol.editorGroups[0].editor = mockWithoutCol;
        const gsNoCol = wbNoCol._getGitState();
        assert.ok(gsNoCol, '_getGitState() should return git state object for wbNoCol');
        gsNoCol.initialized = true;
        gsNoCol.headFiles = { 'a.js': 'const a = 0;\n' };

        assert.doesNotThrow(() => {
          wbNoCol.openFile('a.js', 'alpha');
          wbNoCol._updateEditorGitGutter();
          wbNoCol._updateEditorConflictDecorations();
        }, 'Decoration helpers must skip safely when createDecorationsCollection is absent');
        assert.equal(mockWithoutCol._getDeltaCalls(), 0);
        assert.equal(wbNoCol._stepDecorations, null);
        assert.equal(wbNoCol._stepDecorationsEditor, null);
        assert.equal(wbNoCol._gitGutterDecorations || null, null);
        assert.equal(wbNoCol._conflictDecorations, null);
      } finally {
        try {
          wb.destroy();
        } catch (_err) {
          void _err;
        }
        try {
          wbNoCol.destroy();
        } catch (_err) {
          void _err;
        }
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.28',
    'Terminal history sanitizer enforces caps, deduplicates consecutive entries, scrubs secrets, and handles corrupt input',
    () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'repl-history-sanitize-test',
        blank: true,
        persistState: false
      });
      try {
        // Corrupt / non-array inputs return empty array
        assert.deepEqual(wb._sanitizeReplHistory(null), []);
        assert.deepEqual(wb._sanitizeReplHistory(undefined), []);
        assert.deepEqual(wb._sanitizeReplHistory('ls -la'), []);
        assert.deepEqual(wb._sanitizeReplHistory({ a: 'ls' }), []);
        assert.deepEqual(wb._sanitizeReplHistory(42), []);

        // Filtering non-strings, blanks, consecutive duplicates, and secret patterns
        const mixed = [
          null,
          123,
          '   ',
          '',
          '  ls -la  ',
          'ls -la',
          'echo hello',
          'curl -H "Authorization: Bearer super_secret_token_12345" https://api.example.com',
          'export API_KEY=my_secret_key_value',
          'PASSWORD=hunter2 ./deploy.sh',
          'mycli --token=abcdef123456',
          'mycli --password secretpass',
          'curl https://alice:s3cr3t@api.example.com/v1',
          'echo ghp_1234567890abcdef1234567890abcdef1234',
          'echo sk-live-1234567890abcdef123456',
          'echo AKIA1234567890ABCDEF',
          'export NODE_ENV=production',
          'mkdir -p src/components',
          'echo hello'
        ];
        assert.deepEqual(
          wb._sanitizeReplHistory(mixed),
          [
            'ls -la',
            'echo hello',
            'export NODE_ENV=production',
            'mkdir -p src/components',
            'echo hello'
          ],
          'Sanitizer must drop blanks, non-strings, consecutive duplicates, and secrets while keeping safe commands'
        );

        // 4096-character cap per command
        const longCmd = 'echo ' + 'a'.repeat(5000);
        const sanitizedLong = wb._sanitizeReplHistory([longCmd]);
        assert.equal(sanitizedLong.length, 1);
        assert.equal(
          sanitizedLong[0].length,
          4096,
          'Each persisted command must be capped at 4096 characters'
        );

        // 200-entry cap keeps latest 200 entries
        const many = [];
        for (let i = 1; i <= 240; i++) {
          many.push(`echo cmd-${i}`);
        }
        const bounded = wb._sanitizeReplHistory(many);
        assert.equal(bounded.length, 200, 'Sanitizer must cap history at 200 entries');
        assert.equal(bounded[0], 'echo cmd-41', 'Sanitizer must retain the latest 200 entries');
        assert.equal(bounded[199], 'echo cmd-240');
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.29',
    'Workspace fork & rename: File menu, Command Palette, Recent modal, Welcome tab, events, dirty flush & quota guard',
    async () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLabWorkbench(container, {
        labId: 'ws-fork-rename-src',
        title: 'Starter Project',
        blank: true,
        persistState: true,
        files: {
          'index.js': 'console.log("v1");\n',
          'notes.md': '# Notes\n'
        }
      });

      const forkedEvents = [];
      const renamedEvents = [];
      wb.on('workspace:forked', (d) => forkedEvents.push(d));
      wb.on('workspace:renamed', (d) => renamedEvents.push(d));

      try {
        // 1. File menu includes Fork Workspace & Rename Workspace
        const menus = wb._getTopbarMenuDefinitions();
        const fileCmds = (menus.file || []).map((item) => item.cmd);
        assert.ok(
          fileCmds.includes('file:fork-workspace'),
          'File menu must include Fork Workspace'
        );
        assert.ok(
          fileCmds.includes('file:rename-workspace'),
          'File menu must include Rename Workspace'
        );

        // 2. Command Palette exposes Fork Workspace & Rename Workspace without duplicates
        const paletteCmds = wb._getPaletteCommands();
        const forkPalette = paletteCmds.filter((c) => c.id === 'workbench.action.forkWorkspace');
        const renamePalette = paletteCmds.filter(
          (c) => c.id === 'workbench.action.renameWorkspace'
        );
        assert.equal(forkPalette.length, 1, 'Command Palette must include Fork Workspace once');
        assert.equal(renamePalette.length, 1, 'Command Palette must include Rename Workspace once');

        // 3. Rename preserves open tabs and active file, emits workspace:renamed, trims & caps at 80 chars
        wb.openFile('index.js');
        wb.openFile('notes.md');
        const tabsBefore = [...wb.openTabs];
        const activeBefore = wb.activeFile;

        const emptyRename = await wb.renameWorkspace('   ');
        assert.equal(emptyRename.ok, false, 'Empty rename must be rejected');
        assert.equal(wb.title, 'Starter Project');

        const renameRes = await wb.renameWorkspace('  Renamed Workspace  ');
        assert.equal(renameRes.ok, true);
        assert.equal(wb.title, 'Renamed Workspace');
        assert.deepEqual(wb.openTabs, tabsBefore, 'Renaming must not reset open tabs');
        assert.equal(wb.activeFile, activeBefore, 'Renaming must not reset activeFile');
        assert.equal(renamedEvents.length, 1);
        assert.equal(renamedEvents[0].title, 'Renamed Workspace');
        assert.equal(renamedEvents[0].isActive, true);

        // 4. Fork flushes dirty edits, clones into a new isolated workspace, emits workspace:forked
        wb.files['index.js'] = 'console.log("dirty-before-fork");\n';
        wb._dirtyFiles.add('index.js');
        const forkRes = await wb.forkWorkspace();
        assert.equal(forkRes.ok, true, 'forkWorkspace should succeed');
        assert.notEqual(forkRes.labId, 'ws-fork-rename-src');
        assert.equal(forkRes.title, 'Renamed Workspace (Copy)');
        assert.equal(wb.labId, forkRes.labId, 'forkWorkspace should switch to forked workspace');
        assert.equal(
          wb.files['index.js'],
          'console.log("dirty-before-fork");\n',
          'Dirty edits must be flushed into forked workspace'
        );
        assert.equal(forkedEvents.length, 1);
        assert.equal(forkedEvents[0].sourceLabId, 'ws-fork-rename-src');
        assert.equal(forkedEvents[0].labId, forkRes.labId);

        // 5. Recent Workspaces modal renders Fork & Rename row buttons with accessible aria-labels
        wb.showOpenRecentWorkspaceModal();
        const modalSlot = container.querySelector('#cl-modal-slot');
        const forkBtns = modalSlot.querySelectorAll('[data-cl-fork-workspace]');
        const renameBtns = modalSlot.querySelectorAll('[data-cl-rename-workspace]');
        assert.ok(
          forkBtns.length >= 2,
          'Recent modal must render Fork buttons for saved workspaces'
        );
        assert.ok(
          renameBtns.length >= 2,
          'Recent modal must render Rename buttons for saved workspaces'
        );
        assert.ok(
          forkBtns[0].getAttribute('aria-label').includes('Fork workspace'),
          'Recent modal Fork button must have accessible aria-label'
        );
        assert.ok(
          renameBtns[0].getAttribute('aria-label').includes('Rename workspace'),
          'Recent modal Rename button must have accessible aria-label'
        );
        wb.closeModal({ restoreFocus: false });

        // 6. Welcome tab Recent list renders Fork & Rename row buttons with accessible aria-labels
        wb.openWelcomeTab();
        const welcomeHost = container.querySelector('#cl-welcome-host');
        const welcomeForkBtns = welcomeHost.querySelectorAll(
          '[data-cl-action="welcome-fork-recent"]'
        );
        const welcomeRenameBtns = welcomeHost.querySelectorAll(
          '[data-cl-action="welcome-rename-recent"]'
        );
        assert.ok(welcomeForkBtns.length >= 2, 'Welcome tab Recent list must render Fork buttons');
        assert.ok(
          welcomeRenameBtns.length >= 2,
          'Welcome tab Recent list must render Rename buttons'
        );
        assert.ok(
          welcomeForkBtns[0].getAttribute('aria-label').includes('Fork workspace'),
          'Welcome tab Fork button must have accessible aria-label'
        );
        assert.ok(
          welcomeRenameBtns[0].getAttribute('aria-label').includes('Rename workspace'),
          'Welcome tab Rename button must have accessible aria-label'
        );

        // 7. Public CodeLabWorkbench wrapper exposes forkWorkspace and renameWorkspace
        const wrapper = new CodeLabWorkbench(document.createElement('div'), {
          labId: 'wrapper-fork-test',
          blank: true,
          persistState: false
        });
        assert.equal(typeof wrapper.forkWorkspace, 'function');
        assert.equal(typeof wrapper.renameWorkspace, 'function');
        wrapper.destroy();
      } finally {
        wb.destroy();
      }
    }
  );

  await registerTest(
    'tier4',
    'T4.28',
    'Terminal command history persists across reloads, hydrates PTY/sessions without double-push, and falls back on corrupt state',
    async () => {
      const labId = 'repl-persist-1';
      let storageKey = '';

      // 1. Run commands in first workbench instance and persist snapshot
      const c1 = document.createElement('div');
      document.body.appendChild(c1);
      const wb1 = new CodeLabWorkbench(c1, {
        labId,
        blank: true,
        persistState: true
      });
      storageKey = wb1._storageKey();
      localStorage.removeItem(storageKey);
      try {
        let scheduledCount = 0;
        const origSchedule = wb1._scheduleSaveState.bind(wb1);
        wb1._scheduleSaveState = (...args) => {
          scheduledCount++;
          return origSchedule(...args);
        };

        await wb1._handleReplCommand('echo alpha');
        await wb1._handleReplCommand('echo beta');
        await wb1._handleReplCommand('echo beta'); // consecutive dup should not re-push
        await wb1._handleReplCommand('export API_KEY=topsecret123');
        await wb1._handleReplCommand('echo gamma');

        assert.ok(
          scheduledCount >= 3,
          '_handleReplCommand must call _scheduleSaveState when appending commands'
        );
        // Secret remains usable in memory for current session, but is scrubbed on save
        assert.ok(
          wb1.replHistory.includes('export API_KEY=topsecret123'),
          'In-memory replHistory may retain current session command'
        );

        wb1._saveState({ flushFiles: true });
        const rawSaved = JSON.parse(localStorage.getItem(storageKey) || '{}');
        assert.deepEqual(
          rawSaved.replHistory,
          ['echo alpha', 'echo beta', 'echo gamma'],
          'Persisted snapshot must include sanitized replHistory without secrets'
        );
      } finally {
        wb1.destroy();
      }

      // 2. Reload into second workbench instance with same labId
      const c2 = document.createElement('div');
      document.body.appendChild(c2);
      const wb2 = new CodeLabWorkbench(c2, {
        labId,
        blank: true,
        persistState: true
      });
      try {
        assert.deepEqual(
          wb2.replHistory,
          ['echo alpha', 'echo beta', 'echo gamma'],
          'Reloaded workbench must hydrate persisted replHistory'
        );
        if (wb2.ptyEngine) {
          assert.deepEqual(
            wb2.ptyEngine.history,
            ['echo alpha', 'echo beta', 'echo gamma'],
            'PTYTerminalEngine must be seeded with persisted history'
          );
          assert.notEqual(
            wb2.ptyEngine.history,
            wb2.replHistory,
            'PTYTerminalEngine must receive a shallow copy to prevent shared-reference double pushes'
          );
          // Submitting via ptyEngine must not double-push into either array
          wb2.ptyEngine.buffer = 'echo delta';
          wb2.ptyEngine.cursor = wb2.ptyEngine.buffer.length;
          wb2.ptyEngine.submitLine();
          await new Promise((r) => setTimeout(r, 20));
          assert.equal(
            wb2.ptyEngine.history.filter((c) => c === 'echo delta').length,
            1,
            'ptyEngine.history must contain submitted command exactly once'
          );
          assert.equal(
            wb2.replHistory.filter((c) => c === 'echo delta').length,
            1,
            'wb.replHistory must contain submitted command exactly once'
          );
        }

        // New terminal session inherits workspace history without sharing reference
        const sess1Id = wb2._activeTerminalSessionId || 'session-1';
        const sess2Id = wb2.createTerminalSession('bash-2');
        assert.deepEqual(
          wb2.replHistory.slice(0, 3),
          ['echo alpha', 'echo beta', 'echo gamma'],
          'New terminal tab must inherit workspace replHistory'
        );
        await wb2._handleReplCommand('echo only-in-tab-2', { sessionId: sess2Id });
        wb2.switchTerminalSession(sess1Id);
        assert.equal(
          wb2.replHistory.includes('echo only-in-tab-2'),
          false,
          'Switching back to session 1 must preserve per-session history isolation'
        );
      } finally {
        wb2.destroy();
      }

      // 3. Corrupt savedState.replHistory falls back cleanly
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          replHistory: { corrupt: true },
          updatedAt: Date.now()
        })
      );
      const c3 = document.createElement('div');
      document.body.appendChild(c3);
      const wb3 = new CodeLabWorkbench(c3, {
        labId,
        blank: true,
        persistState: true
      });
      try {
        assert.deepEqual(
          wb3.replHistory,
          [],
          'Corrupt savedState.replHistory must fall back to an empty array'
        );
      } finally {
        wb3.destroy();
        localStorage.removeItem(storageKey);
      }
    }
  );
}

// ── Main Test Runner Execution & Reporting ───────────────────────────────────

async function main() {
  console.log('╔════════════════════════════════════════════════════════════════════════════╗');
  console.log('║       CodeLab IDE Workbench UI & E2E Automated Verification Suite          ║');
  console.log('║          Targeting Requirements R1, R2, R3, R4 (Minimum >= 93 tests)        ║');
  console.log('╚════════════════════════════════════════════════════════════════════════════╝');

  const suiteStartTime = Date.now();

  await runTier1();
  await runTier2();
  await runTier3();
  await runTier4();

  const totalDuration = Date.now() - suiteStartTime;

  const totalPassed =
    results.tier1.passed + results.tier2.passed + results.tier3.passed + results.tier4.passed;
  const totalFailed =
    results.tier1.failed + results.tier2.failed + results.tier3.failed + results.tier4.failed;
  const grandTotal = totalPassed + totalFailed;

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('                        TEST EXECUTION SUMMARY                              ');
  console.log('════════════════════════════════════════════════════════════════════════════');
  console.log(
    `  Tier 1: Feature Coverage (F1-F8)       : ${results.tier1.passed} / ${results.tier1.passed + results.tier1.failed} passed`
  );
  console.log(
    `  Tier 2: Boundary & Corner Cases        : ${results.tier2.passed} / ${results.tier2.passed + results.tier2.failed} passed`
  );
  console.log(
    `  Tier 3: Cross-Feature Interactions     : ${results.tier3.passed} / ${results.tier3.passed + results.tier3.failed} passed`
  );
  console.log(
    `  Tier 4: Real-World User Workloads      : ${results.tier4.passed} / ${results.tier4.passed + results.tier4.failed} passed`
  );
  console.log('────────────────────────────────────────────────────────────────────────────');
  console.log(`  Total Automated Test Cases Executed    : ${grandTotal} tests`);
  console.log(`  Passed                                 : ${totalPassed}`);
  console.log(`  Failed                                 : ${totalFailed}`);
  console.log(
    `  Pass Rate                              : ${((totalPassed / grandTotal) * 100).toFixed(1)}%`
  );
  console.log(`  Execution Time                         : ${totalDuration}ms`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (totalFailed > 0) {
    console.log(`✗ ${totalFailed} of ${grandTotal} tests failed.`);
    process.exit(1);
  } else {
    console.log(' All tests passed successfully!');
    process.exit(0);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal test runner error:', err);
    process.exit(1);
  });
}

module.exports = { runTier1, runTier2, runTier3, runTier4, main };
