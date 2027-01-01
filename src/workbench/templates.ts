/**
 * @innovatorved/code-lab — Built-in Starter Templates Catalog
 */

export type WelcomeTemplateCategory = 'Web' | 'Backend' | 'Data & SQL' | 'Python' | 'Systems';

export interface WelcomeTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly badge: string;
  readonly category: WelcomeTemplateCategory | string;
  readonly language: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
}

export const WELCOME_TEMPLATE_CATEGORIES: readonly WelcomeTemplateCategory[] = [
  'Web',
  'Backend',
  'Data & SQL',
  'Python',
  'Systems'
];

export const DEFAULT_WELCOME_TEMPLATES: readonly WelcomeTemplate[] = [
  {
    id: 'sd-cluster',
    title: 'Distributed Cluster Lab',
    description: 'L7 load balancer, workers & chaos failover',
    badge: 'SYS',
    category: 'Backend',
    language: 'js',
    entry: 'cluster.js',
    files: {
      'cluster.js': [
        'const http = require("node:http");',
        '',
        'const workerPorts = [3001, 3002, 3003];',
        '',
        'for (const port of workerPorts) {',
        '  http',
        '    .createServer((_req, res) => {',
        '      res.writeHead(200, { "Content-Type": "application/json" });',
        '      res.end(JSON.stringify({ worker: port }));',
        '    })',
        '    .listen(port);',
        '}',
        '',
        'let nextWorkerIndex = 0;',
        '',
        'http',
        '  .createServer((_req, res) => {',
        '    const targetPort = workerPorts[nextWorkerIndex % workerPorts.length];',
        '    nextWorkerIndex += 1;',
        '    http.get(`http://localhost:${targetPort}/`, (upstream) => {',
        '      let body = "";',
        '      upstream.on("data", (chunk) => {',
        '        body += chunk;',
        '      });',
        '      upstream.on("end", () => {',
        '        res.writeHead(200, { "Content-Type": "application/json" });',
        '        res.end(body);',
        '      });',
        '    });',
        '  })',
        '  .listen(3000, () => {',
        '    console.log("Load balancer listening on :3000 ->", workerPorts);',
        '  });',
        ''
      ].join('\n')
    }
  },
  {
    id: 'sd-shortener',
    title: 'URL Shortener Architecture',
    description: 'Cache-aside & singleflight backed by SQLite',
    badge: 'SYS',
    category: 'Backend',
    language: 'js',
    entry: 'server.js',
    files: {
      'server.js': [
        'const http = require("node:http");',
        '',
        'const urlStore = new Map([',
        '  ["codelab", "https://code-lab.vedgupta.in/"]',
        ']);',
        'const urlCache = new Map();',
        '',
        'http',
        '  .createServer((req, res) => {',
        '    const code = (req.url || "").replace(/^\\/r\\//, "");',
        '    const cacheHit = urlCache.has(code);',
        '    const targetUrl = cacheHit ? urlCache.get(code) : urlStore.get(code);',
        '',
        '    if (targetUrl) {',
        '      urlCache.set(code, targetUrl);',
        '    }',
        '',
        '    res.writeHead(targetUrl ? 200 : 404, {',
        '      "Content-Type": "application/json"',
        '    });',
        '    const payload = targetUrl',
        '      ? { code, url: targetUrl, cacheHit }',
        '      : { error: "Not found" };',
        '    res.end(JSON.stringify(payload));',
        '  })',
        '  .listen(3000, () => {',
        '    console.log("URL shortener listening on :3000");',
        '  });',
        ''
      ].join('\n')
    }
  },
  {
    id: 'sql',
    title: 'SQL Studio (SQLite WASM)',
    description: 'Schema browser, EXPLAIN plan & guided lab',
    badge: 'SQL',
    category: 'Data & SQL',
    language: 'sql',
    entry: 'query.sql',
    files: {
      'schema.sql': [
        'CREATE TABLE customers (',
        '  id INTEGER PRIMARY KEY,',
        '  name TEXT NOT NULL,',
        '  tier TEXT NOT NULL',
        ');',
        '',
        'CREATE TABLE orders (',
        '  id INTEGER PRIMARY KEY,',
        '  customer_id INTEGER NOT NULL,',
        '  total_cents INTEGER NOT NULL,',
        '  status TEXT NOT NULL',
        ');',
        ''
      ].join('\n'),
      'seed.sql': [
        'INSERT INTO customers (id, name, tier) VALUES',
        "  (1, 'Ada', 'enterprise'),",
        "  (2, 'Grace', 'pro');",
        '',
        'INSERT INTO orders (id, customer_id, total_cents, status) VALUES',
        "  (101, 1, 24000, 'paid'),",
        "  (102, 2, 9900, 'paid');",
        ''
      ].join('\n'),
      'query.sql': [
        'SELECT',
        '  c.name,',
        '  SUM(o.total_cents) / 100.0 AS revenue_usd',
        'FROM customers c',
        'JOIN orders o ON o.customer_id = c.id',
        "WHERE o.status = 'paid'",
        'GROUP BY c.id, c.name',
        'ORDER BY revenue_usd DESC;',
        ''
      ].join('\n')
    }
  },
  {
    id: 'vanilla-web',
    title: 'Vanilla HTML / CSS / JS',
    description: 'Zero-build interactive web page with DOM state',
    badge: 'HTML/JS',
    category: 'Web',
    language: 'js',
    entry: 'index.html',
    files: {
      'index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="utf-8" />',
        '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
        '    <title>Vanilla Web Starter</title>',
        '    <link rel="stylesheet" href="./styles.css" />',
        '  </head>',
        '  <body>',
        '    <main class="card">',
        '      <h1 id="click-output">Clicks: 0</h1>',
        '      <button id="increment-btn" type="button">Click me</button>',
        '    </main>',
        '    <script type="module" src="./app.js"></script>',
        '  </body>',
        '</html>',
        ''
      ].join('\n'),
      'styles.css': [
        'body {',
        '  font-family: system-ui, sans-serif;',
        '  padding: 24px;',
        '  background: #0b0e14;',
        '  color: #e6e6e6;',
        '}',
        '',
        '.card {',
        '  max-width: 420px;',
        '}',
        ''
      ].join('\n'),
      'app.js': [
        'let clickCount = 0;',
        'const outputEl = document.getElementById("click-output");',
        'const buttonEl = document.getElementById("increment-btn");',
        '',
        'buttonEl?.addEventListener("click", () => {',
        '  clickCount += 1;',
        '  if (outputEl) {',
        '    outputEl.textContent = `Clicks: ${clickCount}`;',
        '  }',
        '});',
        ''
      ].join('\n')
    }
  },
  {
    id: 'react',
    title: 'React 19 + TypeScript',
    description: 'Interactive counter & state app with TSX preview',
    badge: 'JSX / TS',
    category: 'Web',
    language: 'ts',
    entry: 'main.tsx',
    files: {
      'index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="utf-8" />',
        '    <title>React 19 + TypeScript</title>',
        '  </head>',
        '  <body>',
        '    <div id="root"></div>',
        '    <script type="module" src="/main.tsx"></script>',
        '  </body>',
        '</html>',
        ''
      ].join('\n'),
      'main.tsx': [
        'import React, { useState } from "react";',
        'import { createRoot } from "react-dom/client";',
        '',
        'function App() {',
        '  const [count, setCount] = useState(0);',
        '',
        '  return (',
        '    <main>',
        '      <h1>React 19 + TypeScript</h1>',
        '      <p>Count: {count}</p>',
        '      <button type="button" onClick={() => setCount(count + 1)}>',
        '        Increment',
        '      </button>',
        '    </main>',
        '  );',
        '}',
        '',
        'createRoot(document.getElementById("root")!).render(<App />);',
        ''
      ].join('\n'),
      'package.json': [
        '{',
        '  "name": "react-ts",',
        '  "dependencies": {',
        '    "react": "19.3.1",',
        '    "react-dom": "19.3.1"',
        '  }',
        '}',
        ''
      ].join('\n')
    }
  },
  {
    id: 'typescript',
    title: 'TypeScript 5 Starter',
    description: 'Typed interfaces, generics & strict checks',
    badge: 'TS',
    category: 'Web',
    language: 'ts',
    entry: 'index.ts',
    files: {
      'index.ts': [
        'interface Task {',
        '  id: number;',
        '  title: string;',
        '  done: boolean;',
        '}',
        '',
        'const tasks: Task[] = [',
        '  { id: 1, title: "Setup TypeScript", done: true },',
        '  { id: 2, title: "Ship feature", done: false }',
        '];',
        '',
        'const completedCount = tasks.filter((task) => task.done).length;',
        'console.log(`${completedCount}/${tasks.length} tasks done`);',
        ''
      ].join('\n'),
      'tsconfig.json': [
        '{',
        '  "compilerOptions": {',
        '    "target": "ES2022",',
        '    "strict": true',
        '  }',
        '}',
        ''
      ].join('\n')
    }
  },
  {
    id: 'vite-esm',
    title: 'Vite / Browser ESM App',
    description: 'Modular ES imports with live browser preview',
    badge: 'ESM',
    category: 'Web',
    language: 'js',
    entry: 'src/main.js',
    files: {
      'index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="utf-8" />',
        '    <title>Vite ESM App</title>',
        '  </head>',
        '  <body>',
        '    <div id="app"></div>',
        '    <script type="module" src="/src/main.js"></script>',
        '  </body>',
        '</html>',
        ''
      ].join('\n'),
      'src/store.js': [
        'export function increment(value = 0) {',
        '  return value + 1;',
        '}',
        ''
      ].join('\n'),
      'src/main.js': [
        'import { increment } from "./store.js";',
        '',
        'const nextValue = increment(1);',
        'const appRoot = document.getElementById("app");',
        '',
        'if (appRoot) {',
        '  appRoot.textContent = `Vite ESM: ${nextValue}`;',
        '}',
        '',
        'console.log("ESM counter:", nextValue);',
        ''
      ].join('\n'),
      'package.json': [
        '{',
        '  "name": "vite-esm",',
        '  "type": "module",',
        '  "scripts": {',
        '    "dev": "vite"',
        '  }',
        '}',
        ''
      ].join('\n')
    }
  },
  {
    id: 'node-api',
    title: 'Node.js REST API',
    description: 'In-browser HTTP JSON API with health endpoint',
    badge: 'Node',
    category: 'Backend',
    language: 'js',
    entry: 'server.js',
    files: {
      'server.js': [
        'const http = require("node:http");',
        '',
        'const items = [',
        '  { id: 1, name: "Keyboard" },',
        '  { id: 2, name: "Monitor" }',
        '];',
        '',
        'const server = http.createServer((req, res) => {',
        '  if (req.url === "/health") {',
        '    res.writeHead(200, { "Content-Type": "application/json" });',
        '    return res.end(JSON.stringify({ ok: true }));',
        '  }',
        '  if (req.url === "/api/items") {',
        '    res.writeHead(200, { "Content-Type": "application/json" });',
        '    return res.end(JSON.stringify({ items }));',
        '  }',
        '  res.writeHead(404, { "Content-Type": "application/json" });',
        '  res.end(JSON.stringify({ error: "Not found" }));',
        '});',
        '',
        'server.listen(3000, () => {',
        '  console.log("REST API listening on :3000");',
        '});',
        ''
      ].join('\n'),
      'package.json': [
        '{',
        '  "name": "node-api",',
        '  "scripts": {',
        '    "start": "node server.js"',
        '  }',
        '}',
        ''
      ].join('\n')
    }
  },
  {
    id: 'sql-analytics',
    title: 'SQL Window Functions & CTEs',
    description: 'Running totals & cohort rollups in SQLite',
    badge: 'SQL',
    category: 'Data & SQL',
    language: 'sql',
    entry: 'analytics.sql',
    files: {
      'analytics.sql': [
        'WITH daily_sales(day, region, amount) AS (',
        '  VALUES',
        "    ('2026-01-01', 'us', 120),",
        "    ('2026-01-02', 'us', 180),",
        "    ('2026-01-01', 'eu', 95)",
        ')',
        'SELECT',
        '  day,',
        '  region,',
        '  amount,',
        '  SUM(amount) OVER (',
        '    PARTITION BY region',
        '    ORDER BY day',
        '  ) AS running_total',
        'FROM daily_sales;',
        ''
      ].join('\n')
    }
  },
  {
    id: 'python',
    title: 'Python 3 Data & Algorithms',
    description: 'Pyodide WASM with VFS read/write & stdio',
    badge: 'PY',
    category: 'Python',
    language: 'py',
    entry: 'main.py',
    files: {
      'main.py': [
        'import json',
        'import sys',
        '',
        'report = {',
        '    "python": sys.version.split()[0],',
        '    "burst": [True, True, False],',
        '}',
        '',
        'with open("report.json", "w", encoding="utf-8") as handle:',
        '    json.dump(report, handle, indent=2)',
        '',
        'print(json.dumps(report, indent=2))',
        ''
      ].join('\n')
    }
  },
  {
    id: 'python-data',
    title: 'Python Data & CSV Pipeline',
    description: 'CSV parsing, grouping & latency summary stats',
    badge: 'PY',
    category: 'Python',
    language: 'py',
    entry: 'pipeline.py',
    files: {
      'metrics.csv': ['service,latency_ms', 'auth,24', 'billing,68', 'auth,31', ''].join('\n'),
      'pipeline.py': [
        'import csv',
        'from collections import defaultdict',
        '',
        'latencies_by_service = defaultdict(list)',
        '',
        'with open("metrics.csv", encoding="utf-8") as handle:',
        '    for row in csv.DictReader(handle):',
        '        latencies_by_service[row["service"]].append(',
        '            int(row["latency_ms"])',
        '        )',
        '',
        'for service, values in sorted(latencies_by_service.items()):',
        '    avg_ms = round(sum(values) / len(values), 1)',
        '    print(service, avg_ms, max(values))',
        ''
      ].join('\n')
    }
  },
  {
    id: 'cpp',
    title: 'C++20 Systems Playground',
    description: 'Clang/WASI compiler & binary execution',
    badge: 'C++20',
    category: 'Systems',
    language: 'cpp',
    entry: 'main.cpp',
    files: {
      'main.cpp': [
        '#include <iostream>',
        '#include <vector>',
        '',
        'int main() {',
        '  std::vector<const char*> nodes = {"alpha", "beta", "gamma"};',
        '',
        '  for (size_t index = 0; index < nodes.size(); ++index) {',
        '    std::cout << index << ":" << nodes[index] << "\\n";',
        '  }',
        '',
        '  return 0;',
        '}',
        ''
      ].join('\n')
    }
  }
];

export interface FilterableWelcomeTemplate {
  readonly id?: string;
  readonly title?: string;
  readonly description?: string;
  readonly badge?: string;
  readonly category?: string;
}

export function filterWelcomeTemplates<T extends FilterableWelcomeTemplate>(
  templates: readonly T[],
  query = '',
  category = 'All'
): T[] {
  if (!Array.isArray(templates) || templates.length === 0) return [];
  const q = String(query || '')
    .trim()
    .toLowerCase();
  const cat = String(category || 'All').trim();
  const byCat = cat !== '' && cat.toLowerCase() !== 'all';

  return templates.filter((tpl) => {
    if (!tpl || typeof tpl !== 'object') return false;
    if (
      byCat &&
      String(tpl.category || '')
        .trim()
        .toLowerCase() !== cat.toLowerCase()
    ) {
      return false;
    }
    if (!q) return true;
    return [tpl.title, tpl.description, tpl.badge, tpl.category, tpl.id]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}
