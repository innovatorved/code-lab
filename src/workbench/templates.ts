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
      'cluster.js':
        'const http=require("node:http");\nconst ports=[3001,3002,3003];\nports.forEach(p=>http.createServer((_,r)=>{r.writeHead(200);r.end(JSON.stringify({worker:p}));}).listen(p));\nlet i=0;http.createServer((_,r)=>{const t=ports[i++%ports.length];http.get(`http://localhost:${t}/`,u=>{let b="";u.on("data",c=>b+=c);u.on("end",()=>{r.writeHead(200);r.end(b);});});}).listen(3000,()=>console.log("LB :3000 ->",ports));\n'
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
      'server.js':
        'const http=require("node:http");\nconst db=new Map([["codelab","https://code-lab.vedgupta.in/"]]);\nconst cache=new Map();\nhttp.createServer((req,res)=>{\n  const c=(req.url||"").replace(/^\\/r\\//,"");\n  const hit=cache.has(c);const url=hit?cache.get(c):db.get(c);\n  if(url)cache.set(c,url);\n  res.writeHead(url?200:404,{"Content-Type":"application/json"});\n  res.end(JSON.stringify(url?{code:c,url,hit}:{error:"Not found"}));\n}).listen(3000,()=>console.log("Shortener :3000"));\n'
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
      'schema.sql':
        'CREATE TABLE customers(id INTEGER PRIMARY KEY,name TEXT,tier TEXT);\nCREATE TABLE orders(id INTEGER PRIMARY KEY,customer_id INTEGER,total_cents INTEGER,status TEXT);\n',
      'seed.sql':
        "INSERT INTO customers VALUES(1,'Ada','enterprise'),(2,'Grace','pro');\nINSERT INTO orders VALUES(101,1,24000,'paid'),(102,2,9900,'paid');\n",
      'query.sql':
        "SELECT c.name,SUM(o.total_cents)/100.0 AS usd FROM customers c JOIN orders o ON o.customer_id=c.id WHERE o.status='paid' GROUP BY c.id ORDER BY usd DESC;\n"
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
      'index.html':
        '<!doctype html><html><head><meta charset="utf-8"><title>Vanilla</title><link rel="stylesheet" href="./styles.css"></head><body><main><h1 id="out">Clicks: 0</h1><button id="btn">Click</button></main><script type="module" src="./app.js"></script></body></html>\n',
      'styles.css': 'body{font-family:system-ui;padding:24px;background:#0b0e14;color:#e6e6e6}\n',
      'app.js':
        'let n=0;const o=document.getElementById("out");document.getElementById("btn")?.addEventListener("click",()=>{if(o)o.textContent=`Clicks: ${++n}`;});\n'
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
      'index.html':
        '<!doctype html><html><head><meta charset="utf-8"><title>React</title></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>\n',
      'main.tsx':
        'import React,{useState} from "react";\nimport {createRoot} from "react-dom/client";\nfunction App(){const[n,setN]=useState(0);return <main><h1>React 19 + TS</h1><p>Count: {n}</p><button onClick={()=>setN(n+1)}>+1</button></main>;}\ncreateRoot(document.getElementById("root")!).render(<App/>);\n',
      'package.json': '{"name":"react-ts","dependencies":{"react":"19.3.1","react-dom":"19.3.1"}}\n'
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
      'index.ts':
        'interface Task{id:number;title:string;done:boolean}\nconst tasks:Task[]=[{id:1,title:"Setup TS",done:true},{id:2,title:"Ship",done:false}];\nconsole.log(`${tasks.filter(t=>t.done).length}/${tasks.length} done`);\n',
      'tsconfig.json': '{"compilerOptions":{"target":"ES2022","strict":true}}\n'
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
      'index.html':
        '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n',
      'src/store.js': 'export const inc = (n = 0) => n + 1;\n',
      'src/main.js':
        'import {inc} from "./store.js";\nconst v=inc(1);const el=document.getElementById("app");if(el)el.textContent=`Vite ESM: ${v}`;console.log("ESM",v);\n',
      'package.json': '{"name":"vite-esm","type":"module","scripts":{"dev":"vite"}}\n'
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
      'server.js':
        'const http=require("node:http");\nconst items=[{id:1,name:"Keyboard"},{id:2,name:"Monitor"}];\nhttp.createServer((req,res)=>{\n  res.writeHead(req.url==="/api/items"||req.url==="/health"?200:404,{"Content-Type":"application/json"});\n  res.end(JSON.stringify(req.url==="/health"?{ok:true}:req.url==="/api/items"?{items}:{error:"Not found"}));\n}).listen(3000,()=>console.log("REST API on :3000"));\n',
      'package.json': '{"name":"node-api","scripts":{"start":"node server.js"}}\n'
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
      'analytics.sql':
        "WITH s(day,region,amt) AS (VALUES('2026-01-01','us',120),('2026-01-02','us',180),('2026-01-01','eu',95))\nSELECT day,region,amt,SUM(amt) OVER (PARTITION BY region ORDER BY day) AS running_total FROM s;\n"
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
      'main.py':
        'import json,sys\nrep={"python":sys.version.split()[0],"burst":[True,True,False]}\nopen("report.json","w").write(json.dumps(rep,indent=2))\nprint(json.dumps(rep))\n'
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
      'metrics.csv': 'svc,ms\nauth,24\nbilling,68\nauth,31\n',
      'pipeline.py':
        'import csv\nfrom collections import defaultdict\ng=defaultdict(list)\nfor r in csv.DictReader(open("metrics.csv")): g[r["svc"]].append(int(r["ms"]))\nfor k,v in sorted(g.items()): print(k,round(sum(v)/len(v),1),max(v))\n'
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
      'main.cpp':
        '#include <iostream>\n#include <vector>\nint main(){std::vector<const char*> n={"alpha","beta","gamma"};for(size_t i=0;i<n.size();++i)std::cout<<i<<":"<<n[i]<<"\\n";return 0;}\n'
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
