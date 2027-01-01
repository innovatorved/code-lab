# `@innovatorved/code-lab` Architecture (v0.11.0)

`@innovatorved/code-lab` is an embeddable, browser-native Node.js v22 + Bun v1.1 + WASI C++20 + Python 3.12 IDE, first-class SQL playground (`@innovatorved/code-lab/sql`), POSIX shell, PTY terminal, and virtual execution sandbox with self-contained browser bundles (zero runtime dependencies in `dist/*`; Zod schemas available under `@innovatorved/code-lab/schemas`; modular extensions under `@innovatorved/code-lab/extensions/{guided-lab,javascript,typescript,cpp,python,linux}`).

> **Modular Workspace DAG**: `@code-lab/core` → `@code-lab/{fs,settings,commands}` → `@code-lab/sql` → `@code-lab/ui`. See [`docs/PLUGINS.md`](./docs/PLUGINS.md) for the declarative plugin system.

It is designed around two strictly decoupled layers that can be used together (`dist/code-lab.js`) or independently (`dist/runtime.js`, `dist/shell.js`, `dist/terminal.js` for headless or modular execution):

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        Host Application / Web Page                          │
│         (<code-lab> Web Component  |  CodeLab.mount()  |  Plugin API)       │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
┌──────────────────────────────────────▼──────────────────────────────────────┐
│                     UI Layer: CodeLabWorkbench (src/workbench.ts)           │
│  ┌────────────────────┐  ┌─────────────────────────┐  ┌──────────────────┐  │
│  │ Guided Walkthrough │  │ Multi-File Explorer &   │  │ Monaco / Native  │  │
│  │ & Step Verification│  │ Solution Diff Viewer    │  │ Code Editor      │  │
│  └────────────────────┘  └─────────────────────────┘  └──────────────────┘  │
│  ┌────────────────────────────────────────────────────────────────────────┐ │
│  │ 6-Tab Bottom Drawer:                                                   │ │
│  │ [Test Suite] [Terminal] [Ports] [Web Preview] [Network] [VFS]          │ │
│  └───────────────────┬────────────────────────────────────┬───────────────┘ │
└──────────────────────┼────────────────────────────────────┼─────────────────┘
                       │                                    │
┌──────────────────────▼────────────────┐  ┌────────────────▼─────────────────┐
│  POSIX Shell & PTY (src/shell.ts,     │  │  Virtual Runtime Engine          │
│                     src/terminal.ts)  │  │  (src/runtime.ts)                │
│  • Recursive-descent AST parser       │  │  • Web Worker pool + preemption  │
│  • Pipes (|), redirects (>, >>, 2>&1) │  │  • In-memory POSIX VFS (/tmp, …) │
│  • 74 POSIX coreutils + git + jq      │  │  • Node.js v22 (50 built-in mods)│
│  • Interactive PTY ANSI/256-color     │  │  • Bun v1.1 (serve, sqlite, test)│
│  • Job table (ps, jobs, fg, bg, kill) │  │  • WASI Preview 1 + C++20 Clang  │
└───────────────────────────────────────┘  └──────────────────────────────────┘
```

---

## 1. Virtual Runtime Engine (`src/runtime.ts`)

`CodeLabRuntime` is a self-contained browser execution engine that requires **zero server infrastructure** and **zero COOP/COEP headers**.

### 1.1 Web Worker Isolation & Preemption

- **Warm Worker Pool**: `executeInWorker(options)` maintains a warm `Blob`-backed Web Worker for sub-millisecond cold starts and spawns isolated workers for concurrent runs.
- **Hard Preemption**: Infinite `while(true)` loops or hung timers are terminated cleanly via `worker.terminate()` after `timeoutMs` (default `15000ms`) or immediately when `cancelWorkerExecution()` is invoked.
- **Automatic Resource Cleanup**: All timers (`setTimeout`, `setInterval`, `setImmediate`), virtual sockets, and pending test promises are tracked in a `resourceTracker` and cleaned up on exit.

### 1.2 In-Memory POSIX Virtual File System (`createVirtualFs`)

- Hierarchical inode tree pre-populated with `/workspace`, `/tmp`, `/etc`, `/home`, and `/home/user`.
- Full `node:fs` and `node:fs/promises` APIs: `readFileSync`, `writeFileSync`, `appendFileSync`, `mkdirSync`, `readdirSync`, `statSync`, `unlinkSync`, `renameSync`, `copyFileSync`, `cpSync`, `symlinkSync`, `readlinkSync`, `openSync`, `writeSync`, `readSync`, `fsyncSync`, `closeSync`, `createReadStream`, and `createWriteStream`.
- Real-time byte size, UTF-8 preview, and 16-byte hex dump snapshots (`vfs.getSnapshot()`) for inspecting binary WAL logs, SSTables, and SQLite tables.

### 1.3 Node.js v22 & Bun v1.1 Shims

- **50 Built-in Node.js Modules**: `fs`, `fs/promises`, `path`, `crypto`, `events`, `stream`, `stream/promises`, `stream/web`, `stream/consumers`, `http`, `https`, `http2`, `net`, `tls`, `dgram`, `zlib`, `util`, `util/types`, `assert`, `assert/strict`, `buffer`, `url`, `querystring`, `timers`, `timers/promises`, `perf_hooks`, `string_decoder`, `dns`, `dns/promises`, `os`, `child_process`, `worker_threads`, `vm`, `readline`, `readline/promises`, `async_hooks`, `diagnostics_channel`, `v8`, `domain`, `cluster`, `repl`, `inspector`, `trace_events`, `wasi`, `tty`, `constants`, `console`, `module`, `process`, and `node:test`.
- **Bun v1.1 API (`Bun`, `'bun'`, `'bun:test'`, `'bun:sqlite'`)**:
  - `Bun.serve({ port, fetch, error })` binds directly to the shared `VirtualPortTable`.
  - `Bun.file(path)` and `Bun.write(dest, data)` read and write directly to the POSIX VFS.
  - `bun:sqlite` (`new Database(':memory:' | '/workspace/app.db')`) provides an in-memory relational SQL engine supporting `CREATE TABLE`, `DROP TABLE`, `INSERT`, `UPDATE`, `DELETE`, `SELECT`, `WHERE`, `GROUP BY`, `ORDER BY`, `LIMIT`, `OFFSET`, `COUNT/SUM/AVG/MIN/MAX`, parameterized queries, and `db.transaction(fn)`.
  - `bun:test` provides Jest-compatible `expect()` matchers (`toBe`, `toEqual`, `toContain`, `toThrow`, `toHaveLength`, etc.) plus `describe`, `test`, `it`, `beforeAll`, `afterAll`, `beforeEach`, `afterEach`, and `mock()`.

### 1.4 Virtual Port Table & Loopback Networking (`createVirtualPortTable`)

- `VirtualPortTable` coordinates active listeners across `http.createServer().listen(port)`, `net.createServer().listen(port)`, and `Bun.serve({ port })`.
- Loopback requests from `fetch('http://localhost:PORT/...')`, `http.request()`, `curl`, and the Workbench's Mini HTTP Client are routed in-memory with zero network latency and recorded in the HTTP/TCP trace log.
- Emits `listen` / `close` lifecycle events via `on(event, fn)`, `off(event, fn)`, and `emit(event, ...args)`, letting the Workbench react instantly when a script binds or releases a port.
- Exposes `unregister(port)` as an alias of `unregisterServer(port)` for the drawer "Stop" control.

---

## 2. POSIX Shell & Coreutils (`src/shell.ts`)

`createPosixShell` implements a complete POSIX shell interpreter inside the browser:

- **Lexer & Recursive-Descent AST Parser**: Supports single/double quotes, escape sequences, pipelines (`cmd1 | cmd2 | cmd3`), logical operators (`&&`, `||`, `;`), background execution (`&`), I/O redirection (`>`, `>>`, `<`, `<<<`, `2>`, `2>&1`, `&>`), environment variable expansion (`$VAR`, `${VAR:-default}`, `${VAR:=default}`, `${#VAR}`, `$?`, `$$`), command substitution (`$(...)`), arithmetic expansion (`$((...))`), brace expansion (`{a,b,c}`, `{1..5}`), and globbing (`*`, `?`, `**`).
- **74 Built-in Coreutils**:
  - File & Directory: `ls`, `cat`, `head`, `tail`, `wc`, `cp`, `mv`, `rm`, `mkdir`, `rmdir`, `touch`, `ln`, `pwd`, `cd`, `find`, `tree`, `stat`, `file`, `du`, `df`, `chmod`, `chown`, `mktemp`, `basename`, `dirname`, `realpath`.
  - Text & Data Processing: `grep`, `sed`, `awk`, `sort`, `uniq`, `cut`, `tr`, `tee`, `xargs`, `diff`, `jq`, `xxd`, `hexdump`, `base64`, `md5sum`, `sha256sum`.
  - Networking, Load Testing, Chaos & Databases: `curl`, `hey` (`ab`, `wrk`), `chaos`, `sqlite3`, `redis-cli`, `nc`, `ping`, `dig`, `nslookup`, `lsof`, `netstat`, `ss`, `ps`, `top`, `kill`, `jobs`, `fg`, `bg`, `tar`, `gzip`, `gunzip`.
  - Developer Toolchains: `node`, `bun`, `npm`, `pnpm`, `npx`, `bunx`, `tsc`, `g++`, `clang++`, `c++`, `python`, `python3`, `pytest`, `pip`, `pip3`, `git` (`init`, `status`, `add`, `commit`, `log`, `diff`, `branch`, `checkout`, `clone`).
  - Web Preview: `serve` (built-in static dev server that transpiles TS/TSX/JSX to browser-native ESM and injects a jsDelivr `+esm` import map for bare specifiers).

---

## 3. PTY Terminal Engine (`src/terminal.ts`)

`PTYTerminalEngine` provides an interactive terminal UI and ANSI/VT100 escape sequence parser:

- **Foreground Command Execution Lock**: Tracks `isBusy` / `isCommandRunning()` across synchronous and asynchronous `onCommand` promises plus external `isRunning()` callbacks. While a foreground command is running, the active prompt line (`#cl-pty-active-line`) is hidden (`data-busy="true"`), the submitted command is echoed immediately before output streams, and new keystrokes/submissions are blocked until completion (while `Ctrl+C` remains active to dispatch `SIGINT`).
- **Background Job Isolation (`&`)**: Background jobs spawned via `cmd &` in `PosixShell` receive an independent per-job `AbortController` linked to the job table (`jobs`, `fg`, `bg`, `kill %1`), ensuring foreground `Ctrl+C` interrupts only the foreground pipeline without killing background servers or jobs.
- Supports SGR 16-color, 256-color (`38;5;n`), and 24-bit TrueColor (`38;2;r;g;b`) foreground/background attributes, bold, dim, italic, underline, and partial SGR resets (`22`, `23`, `24`, `39`, `49`).
- Supports readline shortcuts (`Ctrl+A`, `Ctrl+E`, `Ctrl+U`, `Ctrl+K`, `Ctrl+L`, `Ctrl+C`, `Ctrl+D`, `Ctrl+R` reverse-i-search), cursor movement (`ArrowLeft`, `ArrowRight`, `Home`, `End`), command history (`ArrowUp`/`ArrowDown`), interactive `readLine()` stdin prompts, and context-aware `Tab` autocompletion for commands and VFS file paths.

---

## 4. IDE Workbench (`src/workbench.ts`)

`CodeLabWorkbench` and `<code-lab>` provide the full visual IDE experience:

- **Guided Challenge & Reference Sandbox Modes**: Step-by-step verification (`Verify Step`), AST/symbol jump-to-TODO, hints, and unified/split diff comparison against starter or solution files.
- **Monaco Editor + Zero-Dependency Fallback**: Automatic TypeScript/JavaScript IntelliSense with full ambient declarations for Node.js v22 and Bun v1.1 (`NODE_AMBIENT_DTS`).
- **6-Tab Bottom Drawer**:
  1. **Test Suite** (`tests`): Structured pass/fail assertions, duration badges, and failure stack traces.
  2. **Terminal & REPL** (`terminal`): Interactive POSIX shell (`sh`) and Node.js REPL (`node`).
  3. **Ports** (`ports`): Live listener table (`VirtualPortTable`) + interactive **Mini HTTP Client** (Method, URL, Headers, Body, and Preview/Raw/Headers response viewer), with a **Preview** action per listening port.
  4. **Web Preview** (`preview`): Embedded browser chrome (URL bar, back/forward, reload, desktop/tablet/mobile frame modes) rendering virtual HTTP/Bun servers in an iframe, plus a **Pop Out** button that opens `/__preview/:port/*` in a dedicated tab.
  5. **Network** (`network`): HTTP & TCP loopback trace waterfall with status/method/latency breakdown and detail inspector.
  6. **Virtual Disk & HTTP** (`inspector`): In-memory POSIX VFS file/inode browser with UTF-8 and 16-byte hex dump previews.
- **Port Toast Notifications**: When a virtual server binds a port, a floating toast offers an **Open Web Preview** action (auto-dismissing after 8s).

---

## 5. Build & Distribution Pipeline (`tools/bundle.js`)

Running `bun run build` (`bun run tools/bundle.js`) produces:

- `dist/code-lab.js` & `dist/code-lab.esm.js` (complete runtime + shell + terminal + workbench bundle)
- `dist/runtime.js` & `dist/runtime.esm.js` (headless virtual runtime)
- `dist/shell.js` & `dist/shell.esm.js` (standalone POSIX shell & coreutils)
- `dist/terminal.js` & `dist/terminal.esm.js` (standalone PTY terminal engine)
- `dist/extensions/guided-lab.js`, `dist/extensions/guided-lab.esm.js` & `dist/extensions/guided-lab.d.ts` (opt-in Guided Lab stepper, hints, and multi-language challenge verification)
- `dist/extensions/javascript.js`, `dist/extensions/javascript.esm.js` & `dist/extensions/javascript.d.ts` (zero-dependency JavaScript language extension)
- `dist/extensions/typescript.js`, `dist/extensions/typescript.esm.js` & `dist/extensions/typescript.d.ts` (opt-in TypeScript language extension)
- `dist/extensions/cpp.js`, `dist/extensions/cpp.esm.js` & `dist/extensions/cpp.d.ts` (opt-in Real C++20 in WebAssembly Clang/LLVM + LLD + WASI Preview 1 toolchain extension)
- `dist/extensions/python.js`, `dist/extensions/python.esm.js` & `dist/extensions/python.d.ts` (opt-in Real Python 3.12 in WebAssembly CPython WASI / Pyodide extension)
- `dist/extensions/linux.js`, `dist/extensions/linux.esm.js` & `dist/extensions/linux.d.ts` (opt-in Real Linux terminal powered by unkernel; ~5 KB gzipped, the kernel SDK is loaded lazily — see §7)
- `dist/code-lab.css` (standalone dark/light CSS variables & workbench styles)
- `dist/preview-sw.js` (Web Preview virtual-loopback Service Worker for pop-out tabs; also copied to `examples/cloud-ide/public/preview-sw.js` for root scope)
- `dist/code-lab.d.ts` (TypeScript definitions for `CodeLab`, `CodeLabWorkbench`, `CodeLabElement`, `CodeLabRuntime`, `CodeLabShell`, `CodeLabTerminal`, and the strict leaf modules `zip`, `storage`, `search`, `diagnostics`, and `scm`)

---

## 6. Strict Browser-IDE Modules & Competitor Gap Analysis

`@innovatorved/code-lab` includes five strict, zero-`@ts-nocheck` leaf modules (`tsconfig.strict.json`) that close key usability gaps compared to **StackBlitz WebContainers**, **CodeSandbox Sandpack**, and **VS Code for the Web (`vscode.dev`)** while preserving zero server dependencies and zero COOP/COEP header requirements:

| Capability                          | StackBlitz / CodeSandbox / VS Code Web                      | `@innovatorved/code-lab` Implementation                                                                                                                                                                                                          |
| :---------------------------------- | :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Project Archive Export / Import** | Download/upload project as `.zip` archive                   | `src/zip.ts` (`createZip`, `extractZip`, `computeCrc32`, `sanitizeZipPath`) — RFC-compliant PKZIP STORE (`0x04034b50`) encoder/decoder with zip-slip path traversal protection and workbench `exportProjectZip()` / `importProjectZip()` helpers |
| **Durable Workspace Persistence**   | IndexedDB workspace storage with fallback                   | `src/storage.ts` (`WorkspaceStorage`, `createWorkspaceStorage`) — Cascading 3-tier persistence (`IndexedDB` → `localStorage` → in-memory `Map`) with quota-exceeded self-healing fallback                                                        |
| **Workspace Search & Replace**      | Multi-file regex/glob search & replace (`Cmd+Shift+F`)      | `src/search.ts` (`searchInFiles`, `replaceInFiles`, `matchesGlob`) — Cross-file search & replace supporting case sensitivity, whole-word matching, regular expressions, and include/exclude globs                                                |
| **Unified Diagnostics & Problems**  | Problems panel aggregating compiler & test markers          | `src/diagnostics.ts` (`DiagnosticsStore`, `createDiagnosticsStore`) — Structured diagnostic store (`error`, `warning`, `info`) with stack-trace parser (`parseRuntimeError`) and node:test failure ingestion                                     |
| **Visual Source Control (SCM)**     | Staging, unstaging, diffing, and commit history             | `src/scm.ts` (`createGitState`, `computeGitStatus`, `stageFile`, `unstageFile`, `commitChanges`, `computeShortCommitHash`) — Pure TypeScript SCM state machine synced with the POSIX shell `git` command                                         |
| **Live Preview & Error Overlay**    | Hot/debounced reload, console bridge, runtime error overlay | `src/csp.ts` (`buildPreviewShims`) + `src/workbench.ts` — 300ms debounced VFS-synced auto-reload, `codelab:preview-console` forwarding to terminal logs, and `codelab:preview-error` in-frame overlay                                            |

All 96 test suites (`bun run test:all` and `node tests/run-all.js`) and the Playwright Chromium E2E suite (`bun run test:browser`) verify these modules and end-to-end workbench flows against the built `dist/*` artifacts.

---

## 7. Real Linux Terminal (`src/extensions/linux.ts`)

The opt-in Linux extension runs a real Linux kernel compiled to WebAssembly ([unkernel](https://github.com/pithings/unkernel)) next to the workbench. The simulated POSIX shell (§2) stays the default and the fallback; the extension never enters `dist/code-lab.js` (ADR-008).

```
┌──────────────────────── CodeLabWorkbench (main thread) ───────────────────────┐
│ Terminal tab 1 ── XtermTerminalEngine mode:'raw' ─┐                           │
│ Terminal tab 2 ── XtermTerminalEngine mode:'raw' ─┤  onData / writeRaw        │
│ verifyCurrentStep (lang 'sh') ── check() ─────────┤                           │
│ Reset machine ── reset() ─────────────────────────┤                           │
│                                   LinuxController (extensions/linux.js, 5 KB) │
└──────────────────────────────────────────┬────────────────────────────────────┘
                     import(sdkUrl) lazily  │  exec / spawn / snapshot
┌───────────────────────────────────────────▼───────────────────────────────────┐
│ unkernel SDK (web.mjs, pinned on jsDelivr or self-hosted) → Web Workers       │
│ Linux 7.x kernel (unkernel.wasm, JSPI) ── Alpine root (alpine.erofs, Range)   │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Boot**: `checkSupport()` first. Without WebAssembly JSPI (Chrome/Edge < 137, Firefox < 153, Safari < 27) the status becomes `unsupported` and terminals stay on the simulated shell. Otherwise `createKernel({ distro, memoryMiB, worker: true })` boots Alpine, `/workspace` is created and owned by uid 1000, `lessonMounts` are written as root, and a base snapshot is taken.
- **Terminals**: every terminal tab switches its `XtermTerminalEngine` to `mode: 'raw'` and gets its own `vm.spawn()` pty. Keystrokes go straight to the guest (so `vi`, `less`, `top`, tab completion and `Ctrl+C` are the guest's), and resize events become `pty.resize()`. Pty output is decoded as streaming UTF-8 into xterm.js and a 256 KB replay buffer used when the drawer remounts.
- **Files**: editor files are pushed into `/workspace` before every Verify and Run with `cat > "$1"` (path as a positional argument, validated by `isSafeWorkspacePath`); unchanged files are skipped; `.git/`, `.codelab/` and `node_modules/` are never synced.
- **Guided steps**: `language: 'sh'` steps carry `setup` (root, on step open, followed by a snapshot) and `check` (root, on Verify, exit 0 = pass, `timeoutMs` enforced with an `AbortController`). The result is rendered in the Test Suite tab and drives `completedSteps`, `onStepComplete` and auto-advance exactly like JS/TS test results.
- **Reset**: `reset()` recreates the kernel from the step snapshot (or the fresh-boot snapshot) with `createKernel({ distro, restore })`, then reopens every pty. All guest-mutating operations go through one queue, so a reset never interleaves with a check.
- **Teardown**: `workbench.destroy()` → `dispose()` closes ptys, runs `poweroff` and stops the workers.
- **Hosting**: unkernel reads the distro image only through HTTP Range requests (it rejects any non-`206` response). Static hosts that ignore `Range`, such as Cloudflare Pages, can serve it through a small page-scoped service worker that downloads the image once into Cache Storage and answers each Range request from memory; [`examples/cloud-ide/public/linux-lab/sw.js`](./examples/cloud-ide/public/linux-lab/sw.js) is the reference. The page must wait until that worker controls it before mounting, because the kernel's Web Workers inherit the page's service worker. `node tools/fetch-unkernel.js --out public/linux` downloads the pinned SDK and image with sha512/sha256 verification for fully self-hosted, same-origin deployments.
