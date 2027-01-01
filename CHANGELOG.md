# Changelog

All notable changes to `@innovatorved/code-lab` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.12.0] - 2027-01-01

### Added

- **SQL Table Editor & CSV/JSON Import Wizard (#257)**: Added direct SQL Table Editor with batched DML and an interactive CSV/JSON Import Wizard.
- **Persistent Python REPL & Variables Drawer (#255)**: Added persistent Python REPL sessions, multi-line buffering, and a **Variables** drawer tab.
- **Official Emmet 2.0 & Snippets (#230)**: Bundled official Emmet 2.0 with built-in and workspace snippets.
- **Per-File Git Timeline & Local History (#240)**: Added per-file Git timeline and IndexedDB Local History with diff and restore support.
- **URL Embed Mode & Share Configurator (#242)**: Added URL embed mode and an interactive Share & Embed configurator.
- **Editor Navigation History & Breadcrumb Pickers (#226, #252)**: Added bounded editor navigation history with shortcuts and Go menu entries, plus inline breadcrumb dropdown pickers with keyboard navigation.
- **Workspace Fork, Rename & Terminal History (#200, #214)**: Added workspace fork, inline rename, shared snapshot branching, and persisted bounded terminal command history.
- **SCM Amendments, Blame & Stash Merge (#216, #229)**: Added 3-way stash merge with dirty-worktree merge guards, merge state tracking, commit amend, undo last commit, inline and status bar blame, and history search.
- **Live Preview Hot-Swap & Error Overlay (#210, #227)**: Added in-place CSS hot-swap over the preview `postMessage` bridge, source-mapped modules, and an interactive error overlay.
- **Shared Accessibility & UI Controllers (#205, #207, #208, #221, #243, #246, #248)**: Added `InlineFocusLifecycleController`, `SplitterController`, `PanelFocusGuard`, `LiveLogController`, `TreeController`, shared overlay focus/menu controllers, 24px target sizing helpers, Explorer action toolbar, Problems tree, and Guided Lab ARIA semantics.

### Changed

- **Lazy Chunks & Bundle Optimization (#201, #232, #254, #258)**: Split SQL Studio, Web Preview, SCM panel, Python runtime, and keybindings CSS into lazy runtime chunks; deferred IntelliSense; externalized umbrella globals; and split UI dialogs.
- **Performance (#191, #206, #220, #222, #224, #225, #241)**: Indexed SQLite primary keys for O(1) inserts, debounced SQL schema refresh and decoupled seed execution, switched terminal stream parsing to sticky ANSI regexes with bulk slicing, cached per-file symbols/CSS variables/SQL tables, added whole-file search pre-checks with hoisted regexes, and tracked trailing token state in O(1) with transpiled module caching.
- **Refactoring & Cleanup (#190, #192, #193, #213, #219, #231, #233, #235, #244, #245, #247, #249)**: Extracted shared helpers (`_spawnBackgroundJob`, blank workspace reset, VFS batch mutation, streaming fetch, `RingScrollbackBuffer`, `formatPrintfArgs`), migrated decorations to `createDecorationsCollection`, modernized ES5 idioms in `src/csp.ts`, and removed dead code and obsolete `AbortController` guards.
- **SQL & Template UX (#199, #203, #204, #236)**: Kept compact Run Query and Explain Plan buttons in SQL toolbar, contained split history panes with inline subbar filters, unified starter titles with formatted built-in templates, and prompted to confirm or isolate workspace before loading starter templates.
- **CI, Governance & Release Hardening (#198, #212, #228, #234, #238, #253, #256)**: Added Playwright/Bun caching, main branch ruleset config and PR workflow docs, SHA-pinned release workflow actions, Cloud IDE dependency auditing and Dependabot coverage, verified tarball promotion to publish, release verify CI gates, and main branch release policy docs.

### Security

- **Worker VFS Containment & Redirect Hardening (#194, #250)**: Enforced canonical `/workspace` containment on worker VFS sync-back and validated same-origin prefix in the Cloud IDE 404 fallback router.
- **CSV Export & Package Fetch Hardening (#196, #209)**: Sanitized formula-prefixed SQL column headers during CSV export and resolved npm package paths via CDN file manifest with a bounded fetch pool.
- **Binary Image Guards (#237)**: Guarded binary raster images across save, local disk sync, and ZIP export.

### Fixed

- **Accessibility & Focus Management (#195, #197, #215, #223, #239)**: Restored keyboard focus and ARIA semantics in Ports panel and keybindings editor, wired Escape-then-Tab exit with `aria-describedby` hints in Monaco editors, consolidated border tokens and split Cloud IDE alert regions, and migrated modals to `_openModalDialog` with focus restoration.
- **Runtime, Shell, Search & Workbench Fixes (#189, #202, #211, #217, #218, #251)**: Passed resolved `pyCompiler` explicitly into `runPy`, evaluated regex replacements in line context with grouped whole-word patterns, scoped auto-close tags to markup/JSX, shared Cloud IDE GitHub routing with saved isolated workspace priority, enforced SQLite relational and NULL semantics, and centralized inline diff dismissal during workbench navigation.

## [0.11.0] - 2026-12-31

### Added

- **Pyodide Blob Web Worker & Matplotlib Plots (#182, #185)**: Run browser Pyodide inside a dedicated Blob Web Worker with `SharedArrayBuffer` and Service Worker stdin support, plus a **Plots** drawer tab with Agg PNG figure capture.
- **SQL Result-Set Viewer, Exporters, Schema Explorer & History (#175, #184)**: Added shared SQL result-set model, exporters, and viewer along with the SQL Schema Explorer sidebar and Query History drawer.
- **SCM Commit Diffs, Stashes, Branch Actions & Conflict CodeLens (#169, #174)**: Wired commit diffs, stashes, branch actions, inline conflict CodeLens, and 3-way merge on diverged pulls with full open-editor model sync.
- **Static `/github/` Fallback Routing & Starter Catalog (#176)**: Added static `/github/` fallback routing (`404.astro`, `_redirects`) and built-in starter templates.
- **Workbench Productivity (#146, #154, #159, #165, #181)**: Added Quick Open line jumps/symbol shortcuts/MRU ordering, deletion undo stack with toast restore, `ExplorerTreeController` (drag, clipboard, multi-select, ARIA keys), isolated workspace snapshot hydration, and interactive status bar quick pickers for indentation, language, and EOL.
- **Preview & Terminal UX (#162, #173, #179, #183)**: Added scaled viewport stage (zoom, custom size, rotation), compact single-row preview toolbar with More popover and resizable console, allowlisted raster image ingestion and unified preview surfaces, and responsive terminal overflow menu.

### Changed

- **Performance & Lazy Loading (#139, #140, #142, #149, #160, #161, #163, #166, #168, #171, #172, #178)**: Offloaded workspace search to a cancellable Web Worker, split deferred workbench subsystems and `xterm.css` into lazy chunks, deferred C++/Python chunks until language activation, batched Pyodide installs, bounded-parallelized `scanWorkspace` and GitHub blob transfers, switched `SqliteDatabase._executeSelect` to hash join, deferred SQLite VFS persistence, shared immutable commit records, filtered YoWASP C++ compile trees, and cached document symbols with debounced UI updates.
- **Refactoring & Cleanup (#130, #131, #132, #134, #138, #144, #145, #147, #150, #152)**: Extracted `createLazyChunkLoader`, `tokenizeShell` expansion scanner, strict `js-runtime-dispatch` module, and `_runWithExecutionHarness`; migrated to `Object.hasOwn` with a `prefer-object-has-own` lint rule; and removed unused `openGitDiff`, obsolete polyfill guards, and dead terminal DOM helpers.
- **Dependencies (#188)**: Bumped `isomorphic-git` from `1.44.14` to `1.46.0`.

### Security

- **npm Spec Validation & CDN Boundary Checks (#133, #186)**: Added shared npm spec validation and CDN URL boundary checks; validated CDN type origins and confined jsDelivr type paths.
- **DOM Allowlist SVG Sanitizer & URL Hardening (#151, #177)**: Replaced regex SVG sanitizer with DOM allowlist parser and rejected protocol-relative URLs in `sanitizeUrl`.
- **Path Traversal & Containment (#136, #158)**: Rejected traversal segments before normalization, used null-prototype `textFiles`, and enforced directory containment in package installer.
- **ReDoS Prevention (#137, #155, #156, #157, #170)**: Replaced backtracking `.gitignore`, shell wildcard, and SQL `LIKE` regexes with linear/two-pointer matchers; guarded shell regex builtins and bounded keybinding `when`-clause regexes.

### Fixed

- **Cloud IDE, Search & Chunk Loading (#135, #141, #143, #148, #153, #164, #167, #180)**: Synced URL/session metadata/title on cached repo switches, added narrow-pane breadcrumb/toolbar container rules, prevented search result flex shrinking, kept REPL entries visible across console filters, unified dirty-file disk sync with in-place re-authorization, bound package version picker with abort/staleness guards, fixed lazy chunk eviction/retry UX, and centralized Git repo guards.
- **Tests**: Aligned standalone SQL bundle gzip budget assertion with the 38 KB limit.

## [0.10.0] - 2026-12-30

### Added

- **Python `micropip` & `pip`/`pip3` CLI (#101)**: Added Pyodide `micropip` package management backend with full `pip`/`pip3` CLI support.
- **Browser-Native GitHub Push, Sync, Pull & PR Workflow (#93, #127)**: Typed SCM contract in shell, line-level 3-way merge, and browser-native GitHub push, sync, pull, and PR creation workflow.
- **Integrated Terminal Output Search (#105)**: Added `@xterm/addon-search` with interactive Find bar in the terminal drawer.
- **Image & SVG Preview Pane (#110)**: Added built-in image and SVG preview pane with tab bar toggle.
- **Arbitrary File Compare & Inline Diff Controls (#111)**: Added file-to-file comparison, inline diff toggle, and hunk navigation.
- **Tab Reordering, Pinning & Context Menus (#112)**: Added same-group tab drag reordering, pinning, and tab context menu actions.
- **Multi-File Undo & Inline Replace Previews (#116)**: Added transactional multi-file undo with inline replace previews in workspace search.
- **Live Local Folder Mounting (#117)**: Added File System Access API local folder mounting with cached status bar refs.
- **Preview DevTools Console Filters & JS REPL (#121)**: Added console severity filters, jump links, clear-on-reload, and an interactive JS REPL.
- **Packages Modal Registry Search & Version Picker (#125)**: Added npm registry search, version picker, and shell VFS install directly from the Packages modal.
- **Web, Markdown & YAML Formatters (#89)**: Preserved editor undo state on format and added web, Markdown, and YAML formatters.
- **Help Menu, About Diagnostics & Port Badges (#90, #108, #98)**: Added Help menu links, copyable About diagnostics, coalesced concurrent port toasts with status bar badge, and responsive stacked shortcut cards/compact Settings below 680px.

### Changed

- **Keybindings, Menu Gating & Tab Bar Collapse (#114, #115, #118, #120, #123, #124)**: Serialized boot hydration, split cursor status bar updates, deduplicated SCM badge refreshes, routed shortcuts through `KeybindingService` with OS-aware formatter, unified menu gating, routed commands to focused split group, and added container-query progressive collapse to the editor tab bar.
- **C++20 `@yowasp/clang` ESM Migration (#100, #119)**: Migrated C++20 toolchain to pinned `@yowasp/clang` ESM bundle with structured load errors while keeping parallel asset fetches, shared IndexedDB, and pipelined WASM compilation on the legacy WASI path.
- **Performance & Bundling (#91, #95, #97, #99, #102, #106, #107, #109, #113, #126)**: Added lazy-loaded optional feature chunks and minified inline CSS, deferred umbrella script and removed duplicate SQL CSS, delta-tracked mirror sync, bounded clone worker pool with overlapped commits, Python VFS revision delta sync and selective write-back, ATA shared IDB + TTL negative cache + parallel CDN probes, indexed `DiagnosticsStore`, prefix-pruned segment walker for `expandGlob`, bounded concurrent DEFLATE ZIP pool, and batched xterm mirror DOM ring buffers.
- **CI Dependencies (#86)**: Bumped `actions/cache` from v4 to v6.1.0.

### Security

- **SQL `--col-label` CSS Injection (#88)**: Replaced inline `--col-label` style with `data-col-label` attribute.
- **SQLite `EXPLAIN QUERY PLAN` ReDoS (#92)**: Eliminated regex injection and ReDoS in `EXPLAIN QUERY PLAN`.
- **Share URL & VFS Path Traversal (#96)**: Validated share URL file paths and enforced VFS `loadRecord` containment.
- **Task Execution Consent (#103)**: Gated `folderOpen` tasks behind explicit user consent.
- **Virtual Port Table Worker RPC (#122)**: Proxied virtual port table over Web Worker RPC and failed closed.

### Fixed

- **Python Runner CWD, Module Cache & UTF-8 Stdin (#128)**: Honored `cwd`, evicted workspace module cache on edits, encoded UTF-8 stdin, and reported `vfsChanges`.
- **Cloud IDE Clone Isolate Flag & Preview ArrayBuffer (#94, #104)**: Forwarded `isolate` flag and preserved workspace URL on clone; transported raw `ArrayBuffer` bodies across preview bridge.

## [0.9.0] - 2026-12-25

### Added

- **Dual-Pane Split Editor Groups (`src/workbench.ts`, `src/code-lab.css`, `tests/test-split-editor-groups.js`)**: Side-by-side and stacked dual-pane editor groups with independent tab strips, drag-and-drop tab movement, split resize handle, and layout persistence (#85).
- **Shared Confirmation Dialogs & Unified Native `<dialog>` Modal Controller (`packages/core/src/modal-dialog-controller.ts`, `packages/ui/src/settings-dialog.ts`, `src/workbench.ts`)**: Unified all workbench modals and Settings dialogs on `ModalDialogController` with theme synchronization, focus trapping, and shared confirmation dialogs for destructive actions (#80, #82, #83).
- **Beforeunload Guard & Storage Save Recovery (`src/storage.ts`, `src/workbench.ts`)**: Added unsaved-changes `beforeunload` protection, durable backend restoration, and status-bar save recovery popover (#67).
- **DEFLATE ZIP & Folder Import (`src/zip.ts`, `src/workbench.ts`)**: Added DEFLATE ZIP extraction and drag-and-drop / picker folder import into workspaces (#72).
- **Mobile Drawers & Editor Toolbar Overflow (`src/workbench.ts`, `src/code-lab.css`)**: Added responsive mobile drawer overlay and compact editor toolbar overflow menu for narrow viewports (#78).
- **SQL Editor Undo/Redo History & Menubar Dispatch (`packages/sql/src/sql-editor.ts`, `src/workbench.ts`)**: Added bounded undo/redo history in the inline SQL editor and direct `edit:undo`/`edit:redo` menubar dispatch without `execCommand` (#79).
- **Share URL Budgets, Fallback & Snapshot Banner (`src/workbench/share.ts`, `src/workbench.ts`)**: Added share snapshot URL size budgets, JSON download fallback, and dismissible loaded-snapshot banner (#52).
- **Welcome Tab, Terminal Hints & Command Palette Filtering (`src/workbench.ts`)**: Auto-opened Welcome starter templates on blank workspaces, added terminal quick-hints, and improved command palette filtering (#62).
- **Prettier Formatting, Native Git Hooks & CI Format Check (`.githooks/pre-commit`, `.github/workflows/ci.yml`, `AGENTS.md`, `package.json`)**: Added Prettier (`format` / `format:check`), native pre-commit hooks, and CI formatting enforcement (#69).
- **Accessibility & Keyboard Parity (`packages/core/src/`, `packages/ui/src/`, `packages/sql/src/`, `src/workbench.ts`, `src/workbench/xterm-adapter.ts`)**: Added WCAG 2.2 AA theme contrast checks (`test:contrast`), skip links, live regions, `TabEscapeController` for SQL/xterm, `ComboboxAriaController`, WAI-ARIA `TablistController` across tabs/settings, keyboard splitter resizing, keyboard context menus, screen-reader mode for xterm, and Settings focus/label/error polish (#53, #56, #57, #59, #60, #66, #68, #70, #74, #76, #81).

### Changed

- **Workspace Packages, Modular Refactors & Strict TypeScript (`packages/*/package.json`, `src/extensions/_language-extension-base.ts`, `src/terminal-line-controller.ts`, `tsconfig.strict.json`)**: Synchronized workspace package versions to `0.9.0` (#54), extracted shared language extension base and `TerminalLineController` (#45, #55), expanded default-strict `tsconfig.strict.json` and linter scope (#58, #63), and hardened CI/release/test infrastructure (#41, #42, #43, #44, #46, #47, #48, #50, #84).

### Fixed

- **Unified Runtime Progress, Cancellation & Recovery (`src/extensions/cpp.ts`, `src/extensions/python.ts`, `src/workbench.ts`)**: Added `AbortSignal` cancellation, unified progress reporting, and fail-fast retry recovery (#61).
- **GitHub Clone Parser, Error Handling & Cancellation (`src/shell.ts`, `examples/cloud-ide/src/pages/index.astro`)**: Added typed `GitHubCloneError`, truncation warnings, and clone cancellation (#71).
- **Xterm Prompt Redraw, Reverse Search & SQL Navigation (`src/workbench/xterm-adapter.ts`, `src/workbench.ts`)**: Fixed multi-row wrapped prompt redraws, Ctrl+R failed-search indicator, Ctrl+C multi-line paste abort, terminal file link normalization, and SQL Problems jump (#75).
- **Guided SQL Lab & Editor Overlays (`packages/sql/src/sql-editor.ts`, `src/workbench.ts`, `examples/cloud-ide/src/pages/index.astro`)**: Fixed Explain Plan toolbar action, non-verify step completion, portaled SQL completion list, and input diagnostic clearing (#77).
- **Workbench & Cloud IDE Fixes**: Pinned React ESM versions and guarded port toasts (#49), fixed diff exit and share toast variants (#51), fixed SCM checkout sync and error feedback (#64), unified workspace URL/header/deletion sync in Cloud IDE (#65), and guarded split preview reload/popout (#73).

### Security

- **Service Worker Referrer & CSP Config Hardening (`src/preview-sw.js`, `src/workbench.ts`)**: Validated same-origin preview referrers and `/__preview/:port/` pathnames before intercepting sub-resources or redirects (#22), and required authenticated workbench handshakes so unauthenticated, null, URL-less, cross-origin, or preview-tab sources fail closed on `codelab:config` messages (#31).
- **Unconditional Preview CSP Enforcement (`src/csp.ts`, `src/preview-sw.js`, `src/workbench.ts`)**: Enforced workbench CSP unconditionally in both `srcdoc` and Service Worker head injection, escaping non-HTML responses inside `<pre>` with CSP headers/meta tags and ignoring commented/attacker-supplied markers (#28).
- **Loopback-Only `preview-navigate` Restriction (`src/workbench.ts`)**: Restricted `codelab:preview-navigate` postMessage payloads strictly to valid loopback targets, blocking external, bare-domain, protocol-relative, and userinfo URLs while preserving `noopener,noreferrer` for user-initiated external navigation (#23).
- **Network Panel Method Allowlist & Trace Escaping (`src/workbench.ts`, `src/runtime.ts`)**: Allowlisted standard HTTP method badge classes and HTML-escaped trace fields (`port`, `fromPort`, `status`, `size`) to prevent attribute/HTML injection (#24).
- **Linear-Time Glob Matching (`packages/core/src/path.ts`, `src/search.ts`, `src/workbench.ts`)**: Replaced backtracking regex glob matchers with linear-time DP matching to eliminate ReDoS vectors (#32).

### Performance

- **Lazy-Loaded Engine Chunks & Zod-Free Extensions (`src/chunks/*`, `src/extension-options.ts`, `src/scm.ts`, `src/workbench/xterm-adapter.ts`, `src/extensions/*`, `tools/bundle.js`)**: Split `xterm` and `isomorphic-git` into lazy runtime chunks and replaced Zod validation in extension bundles with lightweight hand-written validators, significantly reducing core and extension bundle sizes (#37).
- **Incremental Persistent Worker VFS Deltas (`src/runtime.ts`, `src/shell.ts`, `src/workbench.ts`)**: Synced persistent worker VFS state using revision-tracked incremental deltas and lazy snapshots instead of full VFS copies on every run (#38).
- **VFS Parent-to-Children Adjacency Index (`src/runtime.ts`, `src/shell.ts`)**: Added an O(1) `childrenByDir` adjacency index across runtime and shell VFS operations (#30).
- **Deferred Snapshots, Batched Git Saves & Indexed Project Metadata (`src/storage.ts`, `src/workbench.ts`)**: Deferred full workspace snapshot builds, batched Git metadata persistence, and indexed project metadata for faster saves and loads (#39).
- **Batched Terminal DOM Updates & Ring Scrollback Buffer (`src/terminal.ts`)**: Coalesced terminal DOM writes per animation frame and backed scrollback with a fixed-capacity ring buffer (#34).
- **Single-Pass SQL Token Pipeline (`packages/sql/src/{tokenizer,completions,sql-editor}.ts`)**: Unified SQL tokenization into a single-pass pipeline with lazy completions and dirty-line gutter updates (#36).
- **Linux Extension Batched Stat Manifest & Delta Pull (`src/extensions/linux.ts`)**: Replaced per-file stat round-trips with a single-exec stat manifest, batched delta pulls, and batched guest writes (#35).
- **Bounded Worker Pools & Batched Manifests (`src/shell.ts`, `src/runtime.ts`)**: Added bounded concurrency worker pools and batched manifest writes to the package installer (#33).
- **C++ Extension WASM Module Caching (`src/extensions/cpp.ts`)**: Cached compiled Clang/LLD WebAssembly modules across compilations and deduplicated sysroot header seeding (#29).
- **Myers Diff Optimization & Debounced Git Gutter (`src/scm.ts`, `src/workbench.ts`)**: Trimmed common prefix/suffix in Myers diff, sliced trace windows, and debounced Git gutter updates (#27).
- **Workbench & Shell Micro-Optimizations (`src/workbench.ts`, `src/shell.ts`)**: Hoisted Git status lookup out of per-row file tree rendering (#25) and omitted redundant initial file copies when spawning child `PosixShell` instances (#26).

## [0.8.0] - 2026-12-05

### Added

- **Real Linux Terminal Extension (`src/extensions/linux.ts`, `@innovatorved/code-lab/extensions/linux`)**: Opt-in extension that boots a real Linux kernel compiled to WebAssembly ([unkernel](https://github.com/pithings/unkernel) `0.3.0-261202-b033dc7`) in a Web Worker. Every terminal tab gets its own guest pty (full-screen programs like `vi`, `top` and `less` work, and `Ctrl+C` sends `SIGINT` to the guest). The unkernel SDK is loaded lazily from a pinned jsDelivr URL (or a self-hosted `sdkUrl`), so the extension itself is ~5 KB gzipped and no COOP/COEP headers are needed. Browsers without WebAssembly JSPI (Chrome/Edge < 137, Firefox < 153, Safari < 27) report `status: 'unsupported'` and keep the simulated POSIX shell.
- **`language: 'sh'` Guided Steps (`src/schemas.ts`, `src/workbench.ts`)**: Steps accept `setup` (runs as root when the step opens, then snapshots the machine) and `check` (runs as root on Verify; exit status 0 passes) plus `timeoutMs`. Results appear in the Test Suite tab and drive step completion like JS/TS tests. New `shFiles` / `shStarterFiles` / `shSolutionFiles` options and an `SH` language button.
- **Reset Machine (`src/workbench.ts`)**: "Linux: Reset Machine" in the command palette, a Reset machine button in the terminal drawer and a clickable Linux status bar item restore the current step's snapshot (or the fresh-boot state).
- **Raw Terminal Mode (`src/workbench/xterm-adapter.ts`)**: `XtermTerminalEngine` gains `mode: 'raw'` with `onData` / `writeRaw` for byte-exact pty passthrough (streaming UTF-8 decoding and a capped replay buffer for remounts).
- **`tools/fetch-unkernel.js`**: Downloads the pinned unkernel SDK and `alpine.erofs` with sha512/sha256 verification for self-hosting and CI fixtures. `tests/browser/server.js` now serves HTTP Range requests.
- **Tests**: `tests/test-linux-extension.js` (stubbed kernel: option validation, path traversal, check/timeout, snapshot/reset, ptys, workbench integration, raw mode) and `tests/browser/linux.spec.ts` (real kernel: boot, guided chmod step, reset, `vi`, `Ctrl+C`, cross-browser fallback smoke).
- **Docs & Examples**: ADR-008, `ARCHITECTURE.md` §7, `docs/PLUGINS.md` shell-lab and CSP notes, GPL-2.0 notes in `docs/licenses.md`, `examples/linux-lab-embed.html`.

### Changed

- **No top navbar; VS Code compact layout (`src/workbench.ts`, `src/code-lab.css`)**: The 35px titlebar is gone and the editor gets that height back. File, Edit, Selection, View, Go, Run, Terminal and Help moved behind a ☰ button at the top of the Activity Bar, like VS Code's compact menu bar. The menu is a vertical WAI-ARIA menubar: Up/Down move between menus, Right/Enter open one, Left/Escape step back. The Guided/Sandbox switch, language switch, Run/Verify/Stop, Preview, Share and Exit Lab now sit on the right of the editor tab row, and they collapse to icons when the editor is narrow. Fullscreen moved to the bottom of the Activity Bar. The panel toggle stays in the status bar, and the Guided Lab Steps Activity Bar item now carries `#cl-toggle-guide-btn`. The lab title appears in the ☰ button's tooltip. The command palette is still on `⌘P` / `⇧⌘P` and under View.
- **Cursor Light theme (`packages/ui/src/themes.ts`, `src/code-lab.css`, Monaco and xterm light themes)**: The light theme moves from Warm Paper to cool neutral grays: a white editor and active tab, `#f7f7f7` chrome, `#e5e5e5` hairlines and a cool-tinted editor selection. Light terminal `blue`/`brightBlue` are real blues again, so `ls --color` directories are readable.
- **Light is the default theme**: With `theme: 'auto'` (the default), the workbench follows the host page's `data-theme`, then an explicit OS dark preference, and otherwise uses light. The `workbench.colorTheme` setting now defaults to `light`. Pass `theme: 'dark'` to keep the previous default.
- **Smoother interactions (`src/code-lab.css`)**: A shared ease-out transition for buttons, tabs, list rows and inputs. The workbench also gets thin theme-aware scrollbars, themed text selection and caret, and a lighter scrim with no blur behind the command palette and modals. The palette sits on the panel surface, and keyboard navigation through its results is instant.

### Fixed

- **Host design tokens are respected again**: When the host page defines `--ds-canvas` or `--ds-surface`, the built-in themes no longer write inline `--cl-*` colors over them. Sites like dsa-in-depth, system-design-in-depth and sql-in-depth therefore keep their own palette (for example Warm Paper) in both light and dark.
- **Focus restore after closing a menu** now prefers the active editor tab and never targets a hidden menu trigger.
- **Linux status bar button had no accessible name before boot**: `#cl-status-linux` now has an `aria-label` that starts with its visible status text.

## [0.7.4] - 2026-11-29

### Fixed

- **Warm Paper Light Theme Parity Test (`tests/browser/vscode-deep-parity.spec.ts`)**: Aligned Playwright light-theme token assertions with the updated Warm Paper v1.2 palette (`--cl-bg: #f7f7f5`, `--cl-bg-elevated: #f1f1ee`, `--cl-bg-panel: #ffffff`).

## [0.7.3] - 2026-11-29

### Changed

- **Monochrome Design System & Geist Typography Alignment (`src/code-lab.css`, `packages/ui/src/themes.ts`, `packages/ui/src/settings-dialog.ts`, `packages/sql/src/styles.ts`, `src/workbench/intellisense.ts`, `src/workbench/xterm-adapter.ts`)**: Aligned dark (Charcoal Ink) and light (Warm Paper) surfaces, borders, semantic status tokens, and Monaco/xterm themes with the shared In-Depth Engineering design system, restoring crisp `Geist` sans UI chrome and `Geist Mono` code/terminal/keycap hierarchy.
- **Workbench & Cloud IDE Visual Polish (`src/code-lab.css`, `examples/cloud-ide/src/pages/index.astro`, `examples/index.html`, `src/sample.html`)**: Added `2px` rounded left active pill indicators on Activity Bar and Explorer rows, unified bordered `<kbd>` keycaps, upgraded dialogs and command palette with `12px` radius, frosted scrims, elevated header bands, and reduced-motion-safe entrance animations, and polished the Cloud IDE home screen with a `40×40` subtle grid backdrop, bordered brand tile, and live status badge.

## [0.7.2] - 2026-11-29

### Fixed

- **UI Density & Bottom Drawer Overflow (`src/code-lab.css`, `src/workbench.ts`, `src/workbench/*`)**: Resolved bottom drawer tab overflow/clipping and tightened workbench visual density and alignment across viewports.
- **Python Extension `testFilter` & Runtime Hardening (`src/extensions/python.ts`, `src/runtime.ts`, `src/shell.ts`, `src/scm.ts`, `src/storage.ts`, `src/search.ts`)**: Added `testFilter` support in the Python 3.12 extension and resolved audit findings across runtime, shell, storage, search, and SCM layers.

### Changed & Removed

- **Monorepo Simplification (`apps/web`, `packages/*`, `tools/check-boundaries.js`)**: Folded `apps/web` kernel bootstrap into `@code-lab/ui` (`packages/ui/src/kernel.ts`), removed redundant per-package `tsconfig.json` files, and cleaned up dead VFS/UI code.
- **Playwright Test Consolidation (`playwright.config.ts`, `tests/browser/*`, `tests/vscode-e2e/*`)**: Consolidated duplicate Playwright configs and test servers into a single unified browser test harness.

## [0.7.1] - 2026-11-24

### Fixed

- **SQL Studio `JOIN`, Table Alias, Multi-Column `GROUP BY` & `ROUND` Engine (`src/runtime.ts`)**: Fixed `createSqliteDatabase._executeSelect` falling through to literal-echo mode on aliased `FROM`/`JOIN` queries; SQL Studio now evaluates `INNER`/`LEFT JOIN`, qualified columns (`c.name`), multi-column `GROUP BY`, and `ROUND(SUM(...) / ...)` expressions.
- **Workbench UI Bugs & Memory Leaks (`src/workbench.ts`, `src/workbench/diff-editor.ts`, `src/workbench/icons.ts`, `src/workbench/intellisense.ts`)**:
  - Fixed Inline Diff Editor staying hidden (`#cl-inline-diff-container[hidden]`).
  - Fixed breadcrumb symbol detection (`extractDocumentSymbols` before `findEnclosingSymbolAtLine`), IndexedDB Git hydration (`hydrateFromIsoGitRepo`), and `kernel.fs.writeFile` sync.
  - Restored diagonal fullscreen icon, uniform `24×24` Activity Bar icons, and Status Bar info-diagnostic count parity with the `PROBLEMS` badge.
  - Tracked and removed all 13 `this.container` listeners and `_diagnosticsStore` subscription on `destroy()`, added a `disposed` guard to `WorkspaceAtaController`, and replaced the stale Monaco IntelliSense closure with a `WeakMap` lookup.
- **Runtime, Shell, Terminal & Extension Fixes (`src/runtime.ts`, `src/shell.ts`, `src/terminal.ts`, `src/extensions/*`, `packages/*`)**:
  - Fixed worker post-abort `postMessage`, `timer.ref()` event-loop hang, Python double-counted test results & missing `onRequestStdin`/`headlessMock`/`indexUrl`, C++ offline fallback double-stdout, missing `ansi256ToColor` ESM/CJS export, macOS `Cmd+A` hijack, shell subshell full-VFS snapshot perf bug, and function positional args wiped on `cd`/`export`.
  - Fixed `IndexedDbBackend` `tx.onabort` hang, `FileSystemService` ancestor-file and `rename` guards, multi-kernel `setGlobalEventMonitor`, SQL `readOnly` completion early return & `X'...'` hex literal escaping, `CommandRegistry` regex flags & empty shortcut badges, and plugin activation failure cleanup.
- **Examples & Cloud IDE (`examples/cloud-ide/src/pages/index.astro`, `examples/guided-lab-embed.html`, `examples/index.html`, `examples/react-embed.tsx`)**: Fixed Cloud IDE close-button blank-screen trap, grouped landing modal chips into Interactive Sandboxes vs Sample GitHub Repositories, fixed Guided Lab embed step schema, and removed redundant `<script>` tags.

### Changed & Removed

- **UI Hierarchy & Density (`src/workbench.ts`, `src/code-lab.css`)**: Removed duplicate topbar Settings gear and duplicate breadcrumb Command Palette button; tightened bottom drawer tab labels/padding so tabs fit cleanly at `1440px` without clipping.
- **Bundle & Workspace Cleanup (`tools/bundle.js`, `package.json`, `packages/*`, `src/workbench/*`)**:
  - Deleted 4 unused workspace packages (`packages/{editor,runtime,terminal,preview}`), 5 orphaned `src/workbench/*.ts` files, ~500 lines of overridden legacy CSS, 324 lines of duplicate `NODE_AMBIENT_DTS`, ~300 lines of dead `.app-header` code, hardcoded C++ demo fixture, and stale root/research scratchpads (4,000+ net lines removed).
  - Eliminated duplicate 2.15 MB `dist/code-lab.umd.js` copy, minified `dist/extensions/*` and `dist/schemas.*` (~50% smaller), and synced only the 4 runtime assets Cloud IDE serves.

## [0.7.0] - 2026-11-19

### Added

- **Drag-and-Drop Local OS File Upload into Explorer (`src/workbench.ts`, `src/code-lab.css`)**:
  - Drop local files from the OS onto the Explorer root or any folder to import them into the workspace and shell VFS (`importDroppedFiles`), with visual `.drag-over` drop highlights, copy cursor feedback, 2 MB per-file guard, and reserved-path (`.git`, `node_modules`) protection.
- **Zen / Focus Mode (`src/workbench.ts`, `src/code-lab.css`)**:
  - Added `toggleZenMode()` (also exposed on `<code-lab>` and `dist/code-lab.d.ts`), wired into the **View → Zen Mode** menu and Command Palette (`View: Toggle Zen Mode`), hiding the sidebar, bottom panel, status bar, and activity bar and restoring prior layout state on exit.
- **Customizable Initialization Settings & Embed Examples (`src/workbench.ts`, `packages/ui/src/settings-dialog.ts`, `examples/`)**:
  - Seed editable user defaults via `options.settings` / `options.userSettings` / `options.config` and lock specific settings via `options.overrides` / `lockSettings: true`, with inline Settings UI validation and workspace override badges.
  - Added standalone embed examples (`examples/react-embed.html`, `examples/nextjs-embed.tsx`, `examples/web-component.html`, `examples/sql-only.html`) and Cloud IDE CI verification.

### Fixed

- **Terminal Foreground Server Lifecycle & Multi-Session Isolation (`src/workbench.ts`, `src/shell.ts`)**:
  - Prevented auto-running projects on `git clone`; held foreground servers (`serve`, `npm run dev`, `vite`, `node server.js`, `bun run server.ts`, `python3 -m http.server`) in the terminal until `Ctrl+C` while keeping sibling terminal sessions isolated with per-session running, abort, output, and environment state.

## [0.6.1] - 2026-11-16

### Changed

- **Unified Geist Monochrome Design System (`src/code-lab.css`, `packages/ui/src/themes.ts`, `packages/ui/src/settings-dialog.ts`, `packages/sql/src/styles.ts`, `src/workbench/`)**:
  - Replaced all copied VS Code blue tokens (`#0078d4`, `#005fb8`, `#04395e`) with the unified **Charcoal Ink** (`#0f0f10` canvas, `#141415` chrome, `#18181a` surface, `#27272a` hairline border, `#f4f4f5` primary ink/CTA) and **Warm Paper** (`#ffffff` canvas, `#f7f7f5` chrome, `#f1f1ee` surface, `#e6e4df` hairline border, `#18181b` primary ink/CTA) design system shared across `system-design-in-depth`, `dsa-in-depth`, and `interview-copilot-admin`, with seamless `--ds-*` / `--*` host CSS custom-property inheritance.
  - Standardized typography on **Geist** (`--cl-font-sans`) for UI chrome and **Geist Mono** (`--cl-font-mono`) for code editors, Monaco `DiffEditor`, `@xterm/xterm` terminal, and standalone SQL editor, backed by a tokenized type scale (`--cl-text-2xs` through `--cl-text-xl`).
  - Refactored ad-hoc inline `style="..."` font sizes and colors across Settings UI (`@code-lab/ui`), Observability, modals, and workbench panels into reusable `.cl-ui-*` and `.cl-settings-*` component classes.

## [0.6.0] - 2026-11-15

### Added

- **Authentic VS Code Dark Modern & Light Modern Design System (`packages/ui/src/themes.ts`, `packages/ui/src/settings-dialog.ts`, `src/workbench/icons.ts`, `src/code-lab.css`)**:
  - Upgraded built-in themes to authentic `vscode.dev` Dark Modern (`#1f1f1f` editor, `#181818` chrome, `#0078d4` accent) and Light Modern (`#ffffff` editor, `#f8f8f8` chrome, `#005fb8` accent) tokens, aligned Settings UI (`Cmd+,`) and all secondary panels, added uniform `24x24` Activity Bar Codicons and colored Seti file-type icons, added Explorer `OUTLINE` & `TIMELINE` sections, and strictly scoped all CSS rules under `.codelab` / `.cl-` with zero host-page style leakage.
  - Added complete `0px` bottom-panel collapse (`display: none`) across Close (`×`), `Cmd+J` / `Ctrl+J` / `Ctrl+\``, Titlebar toggle, Status Bar toggle, and horizontal splitter drag-down (`< 56px` snap-to-collapse) while keeping right-side terminal actions pinned.
  - Removed the `JS | TS | PY | C++` topbar switcher in IDE/Workbench mode (retaining it strictly in Guided Lab mode) and surfaced the active file's language mode dynamically in the `22px` Status Bar (`#cl-status-lang`).
- **Real `@xterm/xterm` PTY Terminal, Side-by-Side Split Panes & Worker `Ctrl+C` (`src/workbench/xterm-adapter.ts`, `src/terminal.ts`, `src/shell.ts`, `src/runtime.ts`)**:
  - Integrated `@xterm/xterm`, `@xterm/addon-fit`, and `@xterm/addon-web-links` with clickable `file:line:col` diagnostic links, full `\x1b[2J` / `\x1b[3J` / `\x1bc` screen clearing, reverse-i-search (`Ctrl+R`), bracketed multiline paste, side-by-side Split Terminal (`[bash-1 | bash-2]`), and deferred headless evaluation so Node/Bun CLI imports stay zero-overhead.
  - Propagated per-instance `instanceId` and interactive `onRequestStdin` hooks into `executeInWorker` and `createPosixShell` so `Ctrl+C` (`interruptTerminal()`) terminates infinite Worker loops in `< 200ms` (`exitCode: 130`) without affecting sibling instances, and POSIX `read` / Node `readline` / Python `input()` prompt interactively inside the terminal.
- **Real In-Browser Git (`isomorphic-git`) & Monaco Side-by-Side `DiffEditor` (`src/scm.ts`, `src/shell.ts`, `src/storage.ts`, `src/workbench/diff-editor.ts`)**:
  - Integrated `isomorphic-git` with durable IndexedDB `/workspace/.git/**` binary persistence, `.gitignore` filtering, Myers 3-line context unified hunk diffs, real working-tree branch switching (`checkout` / `switch`), `stash push/pop/list/drop`, `reset --soft/--mixed/--hard`, `blame`, `tag`, `show`, live Monaco Git gutter decorations, Explorer `M/U/A/D` badges, and an interactive Monaco Side-by-Side / Inline `DiffEditor`.
- **100% Browser-Native Cross-File Language Intelligence (`src/workbench/intellisense.ts`, `src/extensions/python.ts`, `src/extensions/cpp.ts`, `src/workbench/command-palette.ts`)**:
  - Enabled eager multi-file TypeScript/JavaScript worker sync (`file:///workspace/*` URIs), live `tsconfig.json` compiler-option sync, cross-file Go-to-Definition (`F12` / `Cmd+Click`), Automatic Type Acquisition (`.d.ts` caching), JSON schemas (`package.json`, `tsconfig.json`), HTML/JSX tag auto-closing, CSS custom-property completion, SQL schema completion, and fuzzy Command Palette (`Cmd+P`, `:line`, `@symbol`, `#workspaceSymbol`, `>`).

## [0.5.0] - 2026-11-14

### Added

- **VS Code 5-Region Layout Architecture (`src/workbench.ts`, `src/code-lab.css`)**:
  - Implemented full VS Code 5-region workbench topology:
    - **Top Menu Bar & Title Bar**: Accessible top menu bar featuring File, Edit, Selection, View, Go, Run, Terminal, and Help menus with keyboard navigation, accelerators, and click-outside dismissal.
    - **Activity Bar**: Left-aligned primary activity navigation bar housing icons for Explorer (`Cmd+Shift+E`), Search (`Cmd+Shift+F`), Source Control (`Ctrl+Shift+G`), Run & Debug (`Cmd+Shift+D`), Extensions (`Cmd+Shift+X`), Settings (`Cmd+,`), and Account.
    - **Primary Side Bar**: Dedicated collapsible, resizable side panel hosting file tree explorer, multi-file search, and visual git SCM view with active tab state preservation.
    - **Editor Group Area**: Tabbed document container with dirty indicators, breadcrumb navigation, split layouts, and in-editor diagnostics.
    - **Bottom Panel / Drawer (`#cl-drawer`)**: Multi-tab drawer housing Terminal, Output, Problems, Debug Console, and Ports with collapsible height and toggle shortcuts (`Cmd+J`).
    - **Status Bar**: Bottom status indicator displaying active git branch, error/warning problem counts, language mode, line/col position, encoding, and drawer/sidebar toggle controls.
- **Strict Terminal & REPL Drawer Isolation**:
  - POSIX shell and interactive PTY terminal emulator instances are strictly isolated to the bottom drawer (`#cl-drawer`), preventing clutter in the file explorer sidebar.
- **Non-Destructive Workspaces & Confirmation Guards**:
  - Re-architected settings, search, git SCM, and problems dialogs to run as overlays on the active workspace without wiping open buffers, dirty VFS changes, or terminal session logs.
  - Added safe workspace confirmation guards (`_showWorkspaceConfirmModal`) that detect dirty/uncommitted modifications before performing new blank workspace creations or repository clones.
  - Added URL workspace parameter persistence (`?workspace=`) and Recent Workspaces dialog for seamless switching between lab sessions without data loss.
- **Cross-Browser Test Hardening (Playwright Chromium, Firefox, WebKit)**:
  - Hardened real-browser Playwright suites against stream controller exceptions during mid-body HTTP rollbacks on Gecko (Firefox).
  - 160/160 E2E VS Code parity tests, 12/12 workbench feature groups, 49/49 monorepo test suites, and 46 Playwright browser tests (138 cross-browser executions) green.

## [0.4.0] - 2026-11-13

### Added

- **4-Layer Modular Workspace Monorepo (`packages/*`, `apps/web`, `tools/check-boundaries.js`)**:
  - Split core capabilities into 11 strict-TypeScript Bun workspaces: `@code-lab/core` (DI `ServiceContainer` with cycle detection, `DisposableStore`, `Emitter`, typed `CodeLabError`, structured `Logger`), `@code-lab/fs` (pluggable `MemoryBackend`, `IndexedDbBackend`, `OpfsBackend`), `@code-lab/settings` (JSONC parser, JSON Schema validator, 4-scope `ConfigurationService`), `@code-lab/commands` (`ContextKeyService` `when`-expression evaluator, `CommandRegistry`, `KeybindingService` with `-command` unbinding), `@code-lab/sql`, `@code-lab/editor`, `@code-lab/runtime`, `@code-lab/terminal`, `@code-lab/preview`, `@code-lab/ui`, and `apps/web` (`createCodeLabKernel`).
  - Added `tools/check-boundaries.js` (`bun run check:boundaries`) enforcing one-way layer imports, public `src/index.ts` encapsulation, zero circular dependencies (Tarjan SCC), and zero DOM globals in `@code-lab/core`.
- **First-Class SQL Playground & Inline Editor (`@innovatorved/code-lab/sql`)**:
  - New lightweight standalone entrypoint (`dist/code-lab-sql.{umd.js,esm.js,css,d.ts}`) at **`~16.5 KB` gzipped** (JS + CSS combined, `< 35 KB` budget enforced by `bun run check:size`) with zero WASM boot of its own.
  - Full `PostgreSQL 18` (`::type`, `$1`, `$$` dollar strings, `ILIKE`, `LATERAL`, `RETURNING`, `FILTER (WHERE ...)`, JSONB `->`/`->>`/`@>`) and `SQLite 3` (`PRAGMA`, `WITHOUT ROWID`, `ON CONFLICT DO UPDATE`, `GLOB`, backtick/`[bracket]` identifiers) tokenizer and syntax highlighter.
  - Zero-dependency SQL formatter (`formatSql`), schema-aware table-alias & CTE autocomplete (`completeSql`, resolving `SELECT o.` to `orders` columns with `PK`/`FK` badges), engine error parser (`parseSqlEngineError`), WCAG 2.1 AA keyboard escape (`Esc` → `Tab`), and 3 mount modes (`inline`, `playground`, and Guided Lab `workbench` with pluggable `sqlRunner` + built-in SQLite fallback).
- **VS Code-Style Settings UI, `.codelab/*` Workspace Protocol, Themes & Plugins (`src/workbench.ts`, `@code-lab/ui`)**:
  - Searchable native `<dialog closedby="any">` Settings modal (`openSettings()` / `Cmd+,`) with category navigation, Reset to Default, Profile Export/Import, URL `?settings=` sharing, and live bidirectional sync with `.codelab/{settings,keybindings,tasks,extensions}.json`.
  - Built-in Dark, Light, and High-Contrast themes plus custom JSON theme registration (`ThemeService`).
  - Declarative `PluginRegistry` (`CodeLab.use(manifest)`, `workbench.registerPlugin(manifest)`) supporting lazy `activationEvents` and `contributes.{commands,settings,keybindings,themes,panels,languages}`, plus a live **Observability** drawer tab and `WorkbenchErrorBoundary`.

### Fixed

- **All 26 Phase 1 Self-Audit Findings (`6 P0`, `14 P1`, `6 P2`)**:
  - Patched all root and `examples/cloud-ide` dependency CVEs (`zod@4.6.7`, `esbuild@0.28.2`, `astro@7.4.11` — `bun audit` 0 vulnerabilities).
  - Hardened `preview-sw.js` CSP/nosniff/302-navigate isolation, removed `allow-same-origin` from HTTP client response previews, fixed Worker VFS binary sync & timeout stream preservation, fixed inline Explorer create/rename (`F2`), and added comprehensive unit, regression, and Playwright Chromium E2E suites (47 Node/Bun suites + 30 Playwright Chromium tests).

## [0.3.2] - 2026-10-26

### Added

- **Terminal Foreground Command Locking & Background Job Isolation (`src/terminal.ts`, `src/workbench.ts`, `src/shell.ts`)**:
  - `PTYTerminalEngine` and `CodeLabWorkbench._handleReplCommand()` now lock the terminal while a foreground command is running (`isBusy` / `isCommandRunning()`), immediately echoing the command, hiding the active prompt line and blinking cursor (`data-busy="true"`), and blocking concurrent command submission until the active command completes or is interrupted via `Ctrl+C`.
  - Background shell jobs (`cmd &`) now run with an independent per-job `AbortController` registered in the shell job table, surviving foreground `Ctrl+C` (`SIGINT`) interrupts while remaining controllable via `jobs`, `fg`, `bg`, and `kill %1`.
- **Interactive Modals & Multi-Session Terminal Switcher (`src/workbench.ts`, `src/code-lab.css`)**:
  - **Workspace Search & Replace Modal**: Added live search-as-you-type, a **Replace All** button wired to `replaceInWorkspace()`, dark-theme input styling, and 1-click jump to matched `file:line:column`.
  - **Interactive Git Source Control Modal**: Added **Stage**, **Unstage**, **Stage All**, and **Commit** controls (`stageGitFile`, `unstageGitFile`, `stageAllGitFiles`, `commitGitChanges`) plus click-to-open file navigation.
  - **Multi-Session Terminal Bar**: Added a session switcher pill bar (`bash-1`, `+`, `×`) in the terminal drawer header and fixed terminal clearing (`Ctrl+L`, `clear`, Clear button) so session log arrays remain bound across session switches.

### Fixed

- **UI & Workbench Polish**:
  - Fixed Split-Run dropdown menu (`#cl-split-run-menu`) not opening on click due to `.open` vs `.active` CSS class mismatch.
  - Fixed terminal visual cursor synchronization on `ArrowLeft`, `ArrowRight`, `Home`, `End`, and mouse click.
  - Fixed uncaught `ReferenceError: testTab is not defined` in `_refreshDrawerTabs()` when dynamically inserting the `stdin` drawer tab.
  - Fixed `showProblemsModal()` and `problems` drawer tab click/keyboard navigation and column attribute normalization.
  - Fixed `#cl-diff-apply-btn` and `#cl-diff-revert-btn` in `src/workbench/diff-editor.ts` to properly apply reference solutions and starter files.
- **Security, Runtime & Infrastructure Hardening**:
  - Enforced origin and controlled-client (`self.clients.get`) verification in `src/preview-sw.js` and decoded binary (`Uint8Array` / `ArrayBuffer`) HTML bodies before CSP injection.
  - Sanitized custom CSP policies against newline/`"`/`<`/`>` injection in `src/csp.ts`.
  - Added 5 MB decompression stream limit for `#codelab=` URL snapshots, 100 MB / 10,000-entry ZIP bomb caps in `src/zip.ts`, and prototype-pollution path filtering across `src/zip.ts`, `src/search.ts`, `src/scm.ts`, and `src/workbench.ts`.
  - Hardened Python (`src/extensions/python.ts`) and C++ (`src/extensions/cpp.ts`) extensions with singleton Pyodide loading locks, `json.dumps` safe path injection, `sys.stdin` restoration in `finally`, bounded AST regex checks, and `IndexedDB` connection closing on transaction completion.
  - Added `src/workbench/*.ts` modular controllers to `tsconfig.strict.json` (12 strict TypeScript modules).

## [0.3.1] - 2026-10-26

### Added

- **C++ WASI Toolchain Resilient Fallback (`@innovatorved/code-lab/extensions/cpp`)**:
  - Offline and network-resilient compilation fallback when remote WASI assets or sysroot (`sysroot.tar`) return HTTP 404 or cannot be downloaded.
  - Exported `buildWasiPrintWasm(stdoutText, exitCode, stderrText)` generating minimal, deterministic WASI binaries for immediate execution without remote toolchain dependencies.
  - Virtual syntax simulation compiler (`_compileVirtualFallback`) in `CppToolchainManager` for AST checks and standard competitive programming DSA solutions.
  - Added `'error'` stage support in `CppToolchainProgressSchema`.

### Fixed

- **Node 20 Runtime Compatibility**: Guarded `navigator.clipboard` access in `shareSnapshot()` against environments where `navigator` global is undefined.
- **Workbench Drawer Navigation**: Stabilized drawer tabs so primary panels (`tests`, `preview`, `terminal`, `stdin`, `ports`, `network`, `inspector`) remain consistently accessible during user navigation.

## [0.3.0] - 2026-10-24

### Added

- **Core Codebase Modularization (`src/workbench/`, `src/runtime/`, `src/shell/`)**:
  - Refactored monolithic files into clean, single-responsibility submodules while keeping all package entrypoints (`src/index.ts`, `dist/code-lab.{js,esm.js,d.ts}`, `dist/extensions/*`) 100% backwards-compatible.
  - Safe, idempotent `.use()` extension chaining that refreshes toolbar and language switcher controls without destroying an already mounted Monaco instance or leaking DOM listeners.
- **Contextual Execution UI & Smooth Workbench UX**:
  - **Guided Lab Mode**: Features prominent `[▶ Run Demo (⇧⌘↵)]` and primary `[✓ Verify Step (⌘↵)]` actions in the topbar with the `Test Suite` drawer tab open by default.
  - **Normal / Sandbox Mode**: Features a VS Code-style split button `[▶ Run Code (⌘↵) | ▾]` with dropdown options (`Run Entry`, `Run Active File`, `Run Tests`, `Configure Stdin`), with the drawer defaulting to `Terminal & REPL` and the `Test Suite` tab neatly hidden until tests are executed.
  - **Contextual Web Preview**: Topbar globe button and drawer tab are automatically hidden on pure DSA / C++ / Python workspaces and dynamically reveal only when HTML files exist or an HTTP/Bun server listens on a port.
- **Six High-Impact IDE Power Features**:
  - **First-Class Problems Drawer Tab**: Dedicated `⚠ Problems (N)` tab aggregating JS/TS, C++, and Python diagnostics with live badges and 1-click cursor navigation to error line and column.
  - **Execution Time & Peak Memory HUD Badge**: High-resolution performance badge (`⏱ 12.4 ms · 🧠 1.8 MB`) in the drawer header and status bar across Node, Bun, WASI C++, and Pyodide.
  - **Collapsible Stdin / Custom Input Panel**: Monospace textarea in the drawer for passing DSA / competitive-programming input directly into `std::cin`, `sys.stdin`, and `process.stdin`.
  - **Native Monaco Side-by-Side Diff Editor**: Inline Monaco diff editor (`monaco.editor.createDiffEditor`) with segmented toggles for `Starter ↔ Current` and `Current ↔ Solution` with 1-click revert and solution apply.
  - **Visible Command Palette Pill & Format Document**: Clickable topbar `🔍 Command Palette (⇧⌘P)` pill trigger + `Format Document` (`⇧⌥F`) across all languages.
  - **Zero-Backend URL Workspace Snapshot**: URL hash snapshot compression (`#codelab=<base64url>`) powered by `CompressionStream('deflate-raw')` for instant zero-server workspace sharing.
- **Built-in VS Code-Style C++20 Intelligence (`@innovatorved/code-lab/extensions/cpp`)**:
  - Rich Monaco completions for STL containers, algorithms, types, and standard library headers with detailed hover documentation.
  - Debounced static AST linter (`analyzeCppSource`) and live Clang compiler stderr error-squiggles (`applyClangStderrDiagnostics`).
- **Python 3.12 WebAssembly Extension (`@innovatorved/code-lab/extensions/python`)**:
  - Pure CPython 3.12 WebAssembly execution via Pyodide with lazy-loaded CDN binaries and IndexedDB caching.
  - Seeded `/usr/lib/python/` standard DSA helpers (`codelab_dsa.py` with `ListNode`, `TreeNode`, `MinHeap`, `MaxHeap`) and structured test framework (`codelab_test.py` with `describe`, `it`, `assert_equal`, `__CODELAB_TEST__` telemetry).
  - Shell CLI commands: `python`, `python3`, `pytest`, `pip` (expanding POSIX coreutils to 71).
  - 4-way language switcher (`JS | TS | C++ | PY`).
  - Traceback and static linting (`applyPythonTracebackDiagnostics`, `analyzePythonSource`) and PEP-8 formatting (`formatPythonSource`).

## [0.2.0] - 2026-10-24

### Added

- **Real C++20 in WebAssembly Extension (`@innovatorved/code-lab/extensions/cpp`, `src/extensions/cpp.ts`)**:
  - Real ~35 MB Clang/LLVM + LLD (`wasm-ld`) + WASI C++20 Sysroot (`libc` + `libc++`) toolchain downloaded on demand only when `cppExtension` is used and cached persistently in `IndexedDB` (`codelab_cpp_toolchain_v1`).
  - Built-in Competitive Programming & DSA headers seeded into `/usr/include`: `<bits/stdc++.h>`, `<codelab/dsa.hpp>` (`ListNode`, `TreeNode`, `buildLinkedList`, `buildBinaryTree`, `printMatrix`, `BenchmarkTimer`), and `<codelab/test.hpp>` (`DESCRIBE`, `TEST`, `IT`, `ASSERT_EQ`, `ASSERT_NE`, `ASSERT_TRUE`, `ASSERT_FALSE`) emitting structured `__CODELAB_TEST__:{json}` markers to `code-lab`'s Test Suite drawer and Guided Lab `Verify Step`.
  - Pure TypeScript POSIX UStar `.tar` extractor and generator (`extractTarToVfs`, `createTarArchive`).
- **WASI Preview 1 Syscall Layer (`src/runtime.ts`)**:
  - Added `createVirtualWasi` (`wasi_snapshot_preview1`) and `executeWasiModule` backed by `VirtualFS` (`fd_read`, `fd_write`, `fd_seek`, `fd_close`, `path_open`, `path_create_directory`, `path_unlink_file`, `args_get`, `environ_get`, `clock_time_get`, `random_get`, `proc_exit` via `WasiExitSignal`).
  - `executeInVirtualRuntime` now supports `.wasm` and `.cpp` entrypoints directly and parses `__CODELAB_TEST__:{json}` lines into `testResults`.
- **POSIX Shell C++ Compiler & WASI Binary Execution (`src/shell.ts`)**:
  - Added `g++`, `clang++`, and `c++` commands (`67` total POSIX coreutils) plus direct `./<binary>` (`.wasm` magic byte `0x00 0x61 0x73 0x6d`) execution with `< input.txt` stdin and `> output.txt` / `>>` stdout redirection.
- **Modular Language Extensions (`@innovatorved/code-lab/extensions/{javascript,typescript,cpp}`)**:
  - **JavaScript (`javascriptExtension`)**: Enabled **by default out-of-the-box** using the browser's native JS engine and `code-lab`'s zero-dependency `node` & `bun` virtual runtime.
  - **TypeScript (`typescriptExtension`)**: Opt-in zero-dependency browser extension using `code-lab`'s built-in `transpileTS` + virtual `node`/`bun` runtime.
  - **C++ (`cppExtension`)**: Opt-in WebAssembly Clang/LLVM + WASI C++20 extension.
- **3-Way Language Switcher (`JS | TS | C++`) & Multi-Language Guided Labs (`src/workbench.ts`, `src/schemas.ts`)**:
  - Added `cppStarterFiles`, `cppSolutionFiles`, and `cppFiles` to `GuidedLabExtensionOptionsSchema` and `WorkbenchOptionsSchema`.
  - Workbench language switcher dynamically renders pills for the enabled languages (`wb.enabledLanguages`).

### Breaking Changes & Migration Guide (`v0.1.x` $\rightarrow$ `v0.2.0`)

1. **Default Workbench Language Surface (`['js']` by default)**:
   - **Before (`v0.1.x`)**: Mounting a standalone workbench without language extensions exposed only JavaScript unless `guidedLabExtension` was configured with `ts*` files.
   - **Now (`v0.2.0`)**: JavaScript (`javascriptExtension`) + zero-dependency virtual `node` and `bun` remains enabled by default (`0 MB` extra download). To enable TypeScript or C++ in the workbench toolbar switcher (`JS | TS | C++`), register `typescriptExtension` and/or `cppExtension` via `.use()` or `extensions: [...]`:
     ```ts
     import CodeLab, {
       typescriptExtension,
       cppExtension,
       guidedLabExtension
     } from '@innovatorved/code-lab';

     const lab = CodeLab.mount('#editor', {
       id: 'dsa-binary-search',
       title: 'Binary Search in Depth',
       language: 'cpp'
     })
       .use(typescriptExtension)
       .use((wb) => cppExtension(wb, { std: 'c++20' }))
       .use((wb) =>
         guidedLabExtension(wb, {
           starterFiles: { 'src/solution.js': '...' },
           tsStarterFiles: { 'src/solution.ts': '...' },
           cppStarterFiles: { 'src/solution.cpp': '...' },
           steps: [...]
         })
       );
     ```
   - **Backward Compatibility**: Existing `guidedLabExtension(wb, { tsStarterFiles })` or `cppStarterFiles` configs automatically add `'ts'` / `'cpp'` to `wb.enabledLanguages`.
2. **`LanguageIdSchema` Enum Widened**:
   - `LanguageIdSchema` (`@innovatorved/code-lab/schemas`) is now `z.enum(['js', 'ts', 'cpp'])` (previously `z.enum(['js', 'ts'])`). TypeScript consumers switching exhaustively on `LanguageId` should handle `'cpp'`.

## [0.1.13] - 2026-10-23

### Added

- **System Design Chaos Engine & Port Telemetry (`src/runtime.ts`)**: Extended `VirtualPortTable` with per-port fault injection (`setChaos`, `getChaos`, `clearChaos`: latency/jitter injection, HTTP 503 error rate, and partitioned/down nodes) and rolling 60-second SLO telemetry (`recordMetric`, `getMetrics`, `getAllMetrics`: live RPS, `p50`/`p95`/`p99` latency, error rate, and upstream call graph edges).
- **4 System Design POSIX Coreutils (`src/shell.ts`)**: Added `hey` / `ab` / `wrk` (concurrent HTTP load generator with ASCII latency histograms and `p50`/`p90`/`p95`/`p99` percentiles), `chaos` (CLI fault injector for port latency, error rate, and partitions), `sqlite3` (interactive CLI with `.tables`, `.schema`, and `EXPLAIN QUERY PLAN`), and `redis-cli` (in-memory + VFS-persisted Redis server/CLI supporting strings, TTLs, atomic counters, lists, hashes, sets, and sorted sets).
- **VFS-Persisted SQLite with Secondary Indexes & Query Planner (`src/runtime.ts`)**: Added file-backed persistence (`/workspace/*.db`), `CREATE INDEX` / `DROP INDEX`, `PRAGMA index_list`, and `EXPLAIN QUERY PLAN` (`SCAN TABLE` vs `SEARCH TABLE ... USING INDEX`) to `bun:sqlite`.
- **Workbench SLO Telemetry Bar, Live Topology Graph & 1-Click Chaos Pills (`src/workbench.ts`, `src/code-lab.css`)**: Added live RPS/`p50`/`p95`/`p99`/Error% telemetry bar, interactive ASCII/SVG topology trace (`Client -> LB :3000 -> Worker :3001`), and 1-click Chaos pills (`+200ms Latency`, `25% HTTP 503`, `Kill Node`, `Run hey Load Test`) to the Ports & Networking panel.
- **Distributed System Cluster Presets (`examples/cloud-ide/src/pages/index.astro`)**: Added `Distributed Cluster & Chaos Lab` (`sd-cluster`) and `High-Scale URL Shortener` (`sd-shortener`) templates to the Cloud IDE.

## [0.1.10] - 2026-10-22

### Fixed

- **Live Browser Preview CSP & React ESM Deduplication (`src/csp.ts`, `src/shell.ts`)**: Added `data:` to `script-src` in `buildPreviewPolicy` so local `.ts`/`.tsx` modules mapped via import maps execute under the preview CSP, and deduplicated the React ESM URL in `buildHtmlPreviewResponse` so `react-dom/client` and local TSX modules share a single React instance.
- **Right Split-Pane Preview Grid & Drawer Layout Polish (`src/code-lab.css`, `src/workbench.ts`)**: Added `.codelab-workspace.has-preview-split` 5-column grid layout, preserved preview toolbar visibility in the bottom drawer (`min-height: 0` + scroll reset), widened the split-pane URL input, and refined the `.codelab-ports-panel` column ratios.

## [0.1.9] - 2026-10-22

### Added

- **StackBlitz-Grade Web Preview Engine & Split-Pane Dock (`src/csp.ts`, `src/shell.ts`, `src/workbench.ts`, `src/code-lab.css`)**: Right-hand split-pane preview dock (`#cl-preview-split`, `#cl-splitter-preview`), maximize toggle, inline collapsible preview console, dynamic HTML/React/TSX bundler and local asset inliner, and sandboxed iframe loopback bridge (`fetch()`, relative `<a href>` navigation, SPA `history.pushState`/`replaceState` URL sync).
- **Ports Manager, Mini HTTP Client & Network Inspector UI (`src/code-lab.css`, `src/workbench.ts`)**: Complete 2-column grid layout and styling for `.codelab-ports-panel`, `.codelab-http-client`, and `.codelab-network-panel`, plus fixed event handlers for HTTP header editing and network request filtering/selection.
- **Durable Browser Auto-Save & Page-Refresh State Persistence (`src/workbench.ts`, `examples/cloud-ide/src/pages/index.astro`)**: Added `hasSnapshot` tracking and IndexedDB mirroring so user edits, newly created files, and deleted default files persist across page reloads, with immediate state flushing on `visibilitychange`.

## [0.1.8] - 2026-10-22

### Added

- **Project ZIP Export & Import (`src/zip.ts`)**: Pure TypeScript IEEE 802.3 CRC-32 + PKWARE ZIP v2.0 archive generator/extractor (`createZip`, `extractZip`, `wb.exportProjectZip()`, `wb.importProjectZip()`) with Zip-Slip path sanitization.
- **Cascading Workspace Storage (`src/storage.ts`)**: Durable multi-project workspace persistence cascading `IndexedDB` $\rightarrow$ `localStorage` $\rightarrow$ in-memory fallback (`WorkspaceStorage`, `createWorkspaceStorage`) with automatic quota-exceeded recovery.
- **Workspace-Wide Search & Replace (`src/search.ts`)**: Regex, case-sensitive, whole-word, and glob-filtered search/replace (`searchInFiles`, `replaceInFiles`, `wb.searchWorkspace()`, `wb.replaceInWorkspace()`, `wb.showSearchModal()`, `⇧⌘F`).
- **Diagnostics & Problems Panel (`src/diagnostics.ts`)**: Structured workspace diagnostics store (`DiagnosticsStore`, `createDiagnosticsStore`, `wb.getDiagnostics()`, `wb.showProblemsModal()`).
- **Source Control (SCM) Engine (`src/scm.ts`)**: Porcelain Git status, staging, unstaging, and commit creation (`createGitState`, `computeGitStatus`, `stageFile`, `unstageFile`, `commitChanges`, `wb.getGitStatus()`, `wb.showScmModal()`).
- **Live Preview Console Bridge, Error Overlay & Debounced Auto-Reload**: In-preview runtime error overlay (`#codelab-preview-error-overlay`), console/error `postMessage` bridge (`codelab:preview-console`, `codelab:preview-error`), 300ms debounced preview reload on editor edits, and multi-port server selector.
- **Multi-Session Terminal & Multi-CDN Package Fallback**: Multi-session terminal management (`createTerminalSession`, `switchTerminalSession`, `closeTerminalSession`, `listTerminalSessions`), cascading npm CDN resolution (`jsDelivr` $\rightarrow$ `unpkg` $\rightarrow$ `esm.sh`), and deterministic `/workspace/package-lock.json` v3 generation.
- **Shared Preview CSP Builder (`src/csp.ts`)**: Added `buildPreviewCsp`, `injectCspMeta`, `resolvePreviewCspMode`, and the `previewCsp` workbench option / `preview-csp` HTML attribute supporting `'strict'`, `'balanced'` (new default), `'permissive'`, or a custom CSP policy string across both the embedded `srcdoc` iframe and `preview-sw.js`.
- **Preview CSP Violation Reporting**: Injected a `securitypolicyviolation` listener into the preview bridge that forwards blocked resource details (`blockedURI`, `violatedDirective`, `effectiveDirective`, `sourceFile`, `lineNumber`) to the host workbench (`csp-violation` event and structured logger warning).
- **Structured Diagnostics & Error Taxonomy (`src/logger.ts`)**: Added `CodeLabError` (`code`, `context`, `cause`), `isCodeLabError`, `createLogger`, and the `logLevel` workbench option (`'silent' | 'error' | 'warn' | 'info' | 'debug'`).
- **Save-State Events & Quota Indicator**: Emits `save-state` (`{ state: 'saving' | 'saved' | 'failed', status, labId, error }`) and `error` (`CodeLabError('E_SAVE', ...)`) when `localStorage` persistence fails, updating `#cl-status-save` to `⚠ Save failed (session-only)` instead of falsely displaying `Saved`.
- **Strict SafeHtml Template Tag (`src/html.ts`)**: Added `SafeHtml`, `html`, `raw`, `isSafeHtml`, and `escapeHtml` with `Symbol.for('codelab.SafeHtml')` branding to prevent accidental unescaped DOM interpolation.
- **Strict TypeScript Ratchet & Empty-Catch Lint Gate**: Added `tsconfig.strict.json` (`bun run typecheck:strict`) covering all 8 strict leaf modules (`src/csp.ts`, `src/logger.ts`, `src/html.ts`, `src/zip.ts`, `src/storage.ts`, `src/search.ts`, `src/diagnostics.ts`, `src/scm.ts`), plus `tools/lint.js` (`bun run lint`) enforcing zero empty `catch` blocks and strict module coverage in CI.
- **Repository Governance**: Added `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `.github/dependabot.yml`, and `.github/workflows/release.yml` (tag-triggered npm provenance publishing).

### Fixed

- **Markdown Balanced-Parenthesis Link Parsing**: `renderInlineFormatting` in `src/workbench.ts` now parses balanced parentheses inside Markdown `[text](url)` destinations (e.g., Wikipedia URLs like `https://en.wikipedia.org/wiki/B-tree_(data_structure)`) and blocks `javascript:alert(1)` links without leaving trailing `)` characters in the output.
- **Portable Bundle-First Test Suites**: All 39 test suites now load built artifacts from `dist/` via `tests/helpers/load.js` (`assertFresh()`) and run identically under Bun and Node 20/22/24.
- **Documentation Capability Counts**: Synchronized `README.md` and `ARCHITECTURE.md` counts (`58` POSIX coreutils, `50` Node.js built-in modules, `39` test suites, `6-Tab Bottom Drawer`) with automated regression checks in `tests/test-version-sync.js`.

## [0.1.7] - 2026-04-19

### Added

- Consolidated TypeScript source tree under `src/*.ts` with deterministic single-source version injection from `package.json` (`tools/bundle.js`).
- Added headless runtime, POSIX shell (58 coreutils, streaming `git clone`), PTY terminal engine, and 6-tab IDE workbench with embedded and Service Worker pop-out Web Preview.
