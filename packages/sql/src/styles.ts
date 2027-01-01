export const SQL_EDITOR_CSS = `/* @innovatorved/code-lab/sql — Lightweight SQL Editor & Playground Styles (Design System v1.2) */
.cl-sql-root {
  --cl-bg: var(--code-bg, var(--ds-canvas, var(--bg, #121213)));
  --cl-canvas: var(--ds-canvas, var(--bg, #0f0f10));
  --cl-fg: var(--code-fg, var(--ds-ink, var(--fg, #f4f4f5)));
  --cl-fg-muted: var(--ds-ink-muted, var(--fg-muted, #a1a1aa));
  --cl-accent: var(--brand-accent, var(--accent, #f4f4f5));
  --cl-accent-hover: #ffffff;
  --cl-accent-fg: var(--brand-accent-ink, var(--accent-fg, #0f0f10));
  --cl-focus-ring: var(--focus-ring, #f4f4f5);
  --cl-border: var(--ds-border, var(--border, #686870));
  --cl-border-strong: var(--ds-border-strong, var(--border-strong, #82828c));
  --cl-surface: var(--ds-surface, var(--surface, #18181a));
  --cl-surface-hover: var(--ds-surface-hover, var(--surface-hover, #1f1f22));
  --cl-font-sans: var(--ds-font-sans, var(--font-sans, "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif));
  --cl-font-mono: var(--ds-font-mono, var(--font-mono, "Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace));
  --cl-text-2xs: var(--ds-text-2xs, 0.6875rem);
  --cl-text-xs: var(--ds-text-xs, 0.75rem);
  --cl-text-sm: var(--ds-text-sm, 0.8125rem);
  --cl-sql-gutter-bg: var(--ds-canvas-subtle, var(--bg-alt, #141415));
  --cl-sql-gutter-fg: var(--ds-ink-faint, #8e8e97);
  --cl-sql-popup-bg: var(--ds-surface, #18181a);
  --cl-sql-popup-hover: var(--ds-surface-active, #28282b);
  --cl-sql-popup-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  --cl-sql-selection: rgba(244, 244, 245, 0.18);
  --cl-sql-kw: #c084fc;
  --cl-sql-fn: #fcd34d;
  --cl-sql-type: #2dd4bf;
  --cl-sql-str: #86efac;
  --cl-sql-num: #fb923c;
  --cl-sql-op: #a1a1aa;
  --cl-sql-param: #fbbf24;
  --cl-sql-qident: #e4e4e7;
  --cl-sql-comment: #8e8e98;
  --cl-sql-success: #34d399;
  --cl-sql-success-bg: rgba(16, 185, 129, 0.11);
  --cl-sql-success-border: rgba(52, 211, 153, 0.30);
  --cl-sql-error: #f87171;
  --cl-sql-error-bg: rgba(239, 68, 68, 0.11);
  --cl-sql-error-border: rgba(248, 113, 113, 0.32);
  --cl-sql-warn: #fbbf24;
  --cl-sql-warn-bg: rgba(245, 158, 11, 0.11);
  --cl-sql-warn-border: rgba(251, 191, 36, 0.30);
  --cl-sql-info: #e4e4e7;
  --cl-sql-info-bg: #1d1d20;
  --cl-sql-info-border: #686870;
  --cl-sql-font-size: 0.8125rem;
  --cl-sql-line-height: 1.55;

  color-scheme: dark;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--cl-border);
  border-radius: 8px;
  background: var(--cl-bg);
  color: var(--cl-fg);
  accent-color: var(--cl-accent);
  box-shadow: none;
  font-family: var(--cl-font-sans);
  font-feature-settings: "calt", "kern", "liga";
  -webkit-font-smoothing: antialiased;
  container-type: inline-size;
}

.cl-sql-root[data-cl-sql-theme="light"],
:root[data-theme="light"] .cl-sql-root:not([data-cl-sql-theme="dark"]) {
  --cl-bg: var(--code-bg, #fafaf8);
  --cl-canvas: var(--ds-canvas, var(--bg, #f7f7f5));
  --cl-fg: var(--code-fg, var(--ds-ink, var(--fg, #18181b)));
  --cl-fg-muted: var(--ds-ink-muted, var(--fg-muted, #52525b));
  --cl-accent: var(--brand-accent, var(--accent, #18181b));
  --cl-accent-hover: #27272a;
  --cl-accent-fg: var(--brand-accent-ink, var(--accent-fg, #ffffff));
  --cl-focus-ring: var(--focus-ring, #171717);
  --cl-border: var(--ds-border, var(--border, #8a8a8a));
  --cl-border-strong: var(--ds-border-strong, var(--border-strong, #737373));
  --cl-surface: var(--ds-surface, var(--surface, #ffffff));
  --cl-surface-hover: var(--ds-surface-hover, var(--surface-hover, #f5f5f2));
  --cl-sql-gutter-bg: var(--ds-canvas, var(--bg, #f7f7f5));
  --cl-sql-gutter-fg: var(--ds-ink-faint, #6e6a64);
  --cl-sql-popup-bg: #ffffff;
  --cl-sql-popup-hover: #ecebe7;
  --cl-sql-popup-shadow: 0 12px 32px -4px rgba(24, 24, 27, 0.12);
  --cl-sql-selection: rgba(24, 24, 27, 0.14);
  --cl-sql-kw: #7e22ce;
  --cl-sql-fn: #854d0e;
  --cl-sql-type: #0f766e;
  --cl-sql-str: #15803d;
  --cl-sql-num: #c2410c;
  --cl-sql-op: #52525b;
  --cl-sql-param: #b54708;
  --cl-sql-qident: #18181b;
  --cl-sql-comment: #6e6a64;
  --cl-sql-success: #067647;
  --cl-sql-success-bg: #ecfdf3;
  --cl-sql-success-border: #abefc6;
  --cl-sql-error: #b42318;
  --cl-sql-error-bg: #fef3f2;
  --cl-sql-error-border: #fecdca;
  --cl-sql-warn: #b54708;
  --cl-sql-warn-bg: #fffaeb;
  --cl-sql-warn-border: #fedf89;
  --cl-sql-info: #18181b;
  --cl-sql-info-bg: #f3f3f0;
  --cl-sql-info-border: #8a8a8a;
  color-scheme: light;
  background: var(--cl-bg);
  color: var(--cl-fg);
  accent-color: var(--cl-accent);
}

.cl-sql-root *,
.cl-sql-root *::before,
.cl-sql-root *::after {
  box-sizing: border-box;
}

.cl-sql-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--cl-border);
  font-size: var(--cl-text-xs);
  background: var(--cl-sql-gutter-bg);
  border-radius: 7px 7px 0 0;
}

.cl-sql-toolbar-left,
.cl-sql-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cl-sql-dialect-pill,
.cl-sql-root .eco-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  border: 1px solid var(--cl-sql-info-border);
  background: var(--cl-sql-info-bg);
  color: var(--cl-sql-info);
}

.cl-sql-root .eco-pill--success {
  border-color: var(--cl-sql-success-border);
  background: var(--cl-sql-success-bg);
  color: var(--cl-sql-success);
}

.cl-sql-root .eco-pill--warning {
  border-color: var(--cl-sql-warn-border);
  background: var(--cl-sql-warn-bg);
  color: var(--cl-sql-warn);
}

.cl-sql-root .eco-pill--danger {
  border-color: var(--cl-sql-error-border);
  background: var(--cl-sql-error-bg);
  color: var(--cl-sql-error);
}

.cl-sql-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--cl-border);
  background: var(--cl-surface);
  color: var(--cl-fg);
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-xs);
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow: none;
  transition: border-color 120ms cubic-bezier(0.16, 1, 0.3, 1), background 120ms cubic-bezier(0.16, 1, 0.3, 1), color 120ms cubic-bezier(0.16, 1, 0.3, 1);
}

.cl-sql-btn:hover {
  background: var(--cl-surface-hover);
  border-color: var(--cl-border-strong);
}

.cl-sql-btn-primary {
  background: var(--cl-accent);
  border-color: var(--cl-accent);
  color: var(--cl-accent-fg);
  font-weight: 600;
}

.cl-sql-btn-primary:hover {
  background: var(--cl-accent-hover);
  border-color: var(--cl-accent-hover);
}

.cl-sql-btn:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent));
  outline-offset: 2px;
}

.cl-sql-playground-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  min-height: 240px;
}

@container (max-width: 767px) {
  .cl-sql-playground-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .cl-sql-results-slot {
    border-left: none !important;
    border-top: 1px solid var(--cl-border);
  }
}

@media (max-width: 767px) {
  .cl-sql-playground-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .cl-sql-results-slot {
    border-left: none !important;
    border-top: 1px solid var(--cl-border);
  }
}

.cl-sql-results-slot {
  border-left: 1px solid var(--cl-border);
  padding: 10px 12px;
  overflow: auto;
  font-size: var(--cl-text-sm);
  font-variant-numeric: tabular-nums;
}

.cl-sql-ResultsEmpty {
  color: var(--cl-sql-gutter-fg);
  font-size: var(--cl-text-xs);
}

.cl-sql-surface {
  position: relative;
  display: flex;
  width: 100%;
  overflow: hidden;
}

.cl-sql-gutter {
  flex: 0 0 auto;
  min-width: 38px;
  padding: 10px 8px 10px 6px;
  text-align: right;
  user-select: none;
  background: var(--cl-sql-gutter-bg);
  border-right: 1px solid var(--cl-border);
  color: var(--cl-sql-gutter-fg);
  font-family: var(--cl-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--cl-sql-font-size);
  line-height: var(--cl-sql-line-height);
  overflow: hidden;
}

.cl-sql-gutter-line {
  position: relative;
  padding-left: 10px;
}

.cl-sql-gutter-line[data-diag="error"] {
  color: var(--cl-sql-error);
  font-weight: 700;
}

.cl-sql-gutter-line[data-diag="error"]::before,
.cl-sql-gutter-line[data-diag="warning"]::before {
  content: "";
  position: absolute;
  left: 1px;
  top: 50%;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  transform: translateY(-50%);
  background: var(--cl-sql-error);
}

.cl-sql-gutter-line[data-diag="warning"]::before {
  background: var(--cl-sql-warn);
}

.cl-sql-editor-wrap {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}

.cl-sql-backdrop,
.cl-sql-textarea {
  margin: 0;
  padding: 10px 12px;
  width: 100%;
  height: 100%;
  border: 0;
  font-family: var(--cl-font-mono);
  font-size: var(--cl-sql-font-size);
  line-height: var(--cl-sql-line-height);
  tab-size: 2;
  white-space: pre;
  overflow: auto;
  letter-spacing: normal;
  font-variant-ligatures: none;
}

@media (pointer: coarse) {
  .cl-sql-root {
    --cl-sql-font-size: 16px;
  }
  .cl-sql-textarea,
  .cl-sql-backdrop,
  .cl-sql-gutter {
    font-size: max(16px, var(--cl-sql-font-size));
  }
}

.cl-sql-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  color: var(--cl-fg);
  background: transparent;
  z-index: 1;
}

.cl-sql-textarea {
  position: relative;
  display: block;
  z-index: 2;
  resize: none;
  color: transparent;
  caret-color: var(--cl-fg);
  background: transparent;
  -webkit-text-fill-color: transparent;
}

.cl-sql-textarea::placeholder {
  color: var(--cl-sql-gutter-fg);
  -webkit-text-fill-color: var(--cl-sql-gutter-fg);
}

.cl-sql-textarea::selection {
  background: var(--cl-sql-selection);
}

.cl-sql-textarea:focus:not(:focus-visible) {
  outline: none;
}

.cl-sql-textarea:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent));
  outline-offset: -2px;
}

@media (forced-colors: active) {
  .cl-sql-btn:focus-visible,
  .cl-sql-textarea:focus-visible {
    outline: 2px solid CanvasText;
    outline-color: Highlight;
  }
  .cl-sql-textarea:focus-visible {
    outline-offset: -2px;
  }
}

/* Token highlight colors */
.cl-sql-tok-kw { color: var(--cl-sql-kw); font-weight: 600; }
.cl-sql-tok-fn { color: var(--cl-sql-fn); }
.cl-sql-tok-type { color: var(--cl-sql-type); }
.cl-sql-tok-str { color: var(--cl-sql-str); }
.cl-sql-tok-num { color: var(--cl-sql-num); }
.cl-sql-tok-op { color: var(--cl-sql-op); }
.cl-sql-tok-param { color: var(--cl-sql-param); font-weight: 600; }
.cl-sql-tok-qident { color: var(--cl-sql-qident); }
.cl-sql-tok-comment { color: var(--cl-sql-comment); font-style: italic; }

/* Inline wavy diagnostic underlines */
.cl-sql-diag-error {
  text-decoration-line: underline;
  text-decoration-style: wavy;
  text-decoration-color: var(--cl-sql-error);
  text-underline-offset: 3px;
  background: var(--cl-sql-error-bg);
  border-radius: 2px;
}

.cl-sql-diag-warning {
  text-decoration-line: underline;
  text-decoration-style: wavy;
  text-decoration-color: var(--cl-sql-warn);
  text-underline-offset: 3px;
  background: var(--cl-sql-warn-bg);
  border-radius: 2px;
}

.cl-sql-diag-info {
  text-decoration-line: underline;
  text-decoration-style: dotted;
  text-decoration-color: var(--cl-accent);
}

.cl-sql-diagnostics {
  display: block;
  padding: 8px 12px;
  border-top: 1px solid var(--cl-border);
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-xs);
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  background: var(--cl-sql-error-bg);
  color: var(--cl-fg);
}

.cl-sql-diagnostics:not([data-visible="true"]) {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.cl-sql-diagnostics[data-visible="true"] {
  position: static;
  width: auto;
  height: auto;
  margin: 0;
  overflow: visible;
  clip: auto;
  clip-path: none;
  white-space: normal;
}

.cl-sql-diag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
}

.cl-sql-diag-badge {
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--cl-sql-error-border);
  background: var(--cl-sql-error-bg);
  color: var(--cl-sql-error);
}

.cl-sql-diag-badge[data-severity="warning"] {
  border-color: var(--cl-sql-warn-border);
  background: var(--cl-sql-warn-bg);
  color: var(--cl-sql-warn);
}

.cl-sql-diag-badge[data-severity="info"] {
  border-color: var(--cl-sql-info-border);
  background: var(--cl-sql-info-bg);
  color: var(--cl-sql-info);
}

.cl-sql-diag-hint {
  width: 100%;
  margin-top: 2px;
  color: var(--cl-sql-gutter-fg);
  font-size: var(--cl-text-xs);
}

/* Schema-aware completion popup (viewport-anchored fixed portal) */
.cl-sql-completions {
  --cl-fg: var(--code-fg, var(--ds-ink, var(--fg, #f4f4f5)));
  --cl-border: var(--ds-border, var(--border, #686870));
  --cl-font-sans: var(--ds-font-sans, var(--font-sans, "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif));
  --cl-font-mono: var(--ds-font-mono, var(--font-mono, "Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace));
  --cl-text-2xs: var(--ds-text-2xs, 0.6875rem);
  --cl-text-xs: var(--ds-text-xs, 0.75rem);
  --cl-sql-gutter-bg: var(--ds-canvas-subtle, var(--bg-alt, #141415));
  --cl-sql-gutter-fg: var(--ds-ink-faint, #8e8e97);
  --cl-sql-popup-bg: var(--ds-surface, #18181a);
  --cl-sql-popup-hover: var(--ds-surface-active, #28282b);
  --cl-sql-popup-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);

  display: none;
  position: fixed;
  left: 0;
  top: 0;
  z-index: 10000;
  box-sizing: border-box;
  width: min(380px, calc(100vw - 16px));
  max-height: 210px;
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--cl-border);
  border-radius: 8px;
  background: var(--cl-sql-popup-bg);
  color: var(--cl-fg);
  box-shadow: var(--cl-sql-popup-shadow);
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-xs);
}

.cl-sql-completions *,
.cl-sql-completions *::before,
.cl-sql-completions *::after {
  box-sizing: border-box;
}

.cl-sql-completions[data-cl-sql-theme="light"],
:root[data-theme="light"] .cl-sql-completions:not([data-cl-sql-theme="dark"]) {
  --cl-fg: var(--code-fg, var(--ds-ink, var(--fg, #18181b)));
  --cl-border: var(--ds-border, var(--border, #8a8a8a));
  --cl-sql-gutter-bg: var(--ds-canvas, var(--bg, #f7f7f5));
  --cl-sql-gutter-fg: var(--ds-ink-faint, #6e6a64);
  --cl-sql-popup-bg: #ffffff;
  --cl-sql-popup-hover: #ecebe7;
  --cl-sql-popup-shadow: 0 12px 32px -4px rgba(24, 24, 27, 0.12);
}

.cl-sql-completions[data-open="true"] {
  display: block;
}

.cl-sql-tab-pill {
  display: none;
  position: absolute;
  top: 6px;
  right: 8px;
  z-index: 5;
  pointer-events: none;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--cl-sql-info-border);
  background: var(--cl-sql-info-bg);
  color: var(--cl-sql-info);
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.cl-sql-tab-pill[data-visible="true"] {
  display: inline-flex;
}

.cl-sql-completion-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  touch-action: manipulation;
}

.cl-sql-completion-item[aria-selected="true"],
.cl-sql-completion-item:hover {
  background: var(--cl-sql-popup-hover);
}

.cl-sql-comp-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.cl-sql-comp-kind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  font-family: var(--cl-font-mono);
  font-size: 10px;
  font-weight: 700;
  border: 1px solid var(--cl-border);
  background: var(--cl-sql-gutter-bg);
  color: var(--cl-fg);
  flex-shrink: 0;
}

.cl-sql-comp-label {
  font-family: var(--cl-font-mono);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-sql-comp-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  font-size: var(--cl-text-2xs);
  font-variant-numeric: tabular-nums;
  color: var(--cl-sql-gutter-fg);
}

.cl-sql-comp-badge {
  font-family: var(--cl-font-mono);
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--cl-border);
  font-size: 10px;
}

.cl-sql-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 10px;
  border-top: 1px solid var(--cl-border);
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-2xs);
  font-variant-numeric: tabular-nums;
  color: var(--cl-sql-gutter-fg);
}

.cl-sql-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .cl-sql-root,
  .cl-sql-root * {
    transition: none !important;
    animation: none !important;
  }
}
`;

export const SQL_STUDIO_CSS = `/* SQL Studio (Schema Explorer, History & Drawer) */
.cl-sql-schema-body,
.cl-sql-schema-table,
.cl-sql-drawer-root,
.cl-sql-history-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.cl-sql-schema-body,
.cl-sql-history-panel,
.cl-sql-history-detail {
  gap: 8px;
}
.cl-sql-drawer-root,
.cl-sql-history-panel {
  height: 100%;
}
.cl-sql-history-panel {
  padding: 10px;
}
.cl-sql-schema-tree,
.cl-sql-drawer-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.cl-sql-schema-tree {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 12px;
}
.cl-sql-schema-summary,
.cl-sql-history-banner,
.cl-sql-history-detail__header,
.cl-sql-schema-col,
.cl-sql-schema-index {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.cl-sql-schema-summary {
  padding: 2px 4px 6px;
  font-size: 11px;
  color: var(--cl-fg-muted);
  border-bottom: 1px solid var(--cl-border-subtle);
}
.cl-sql-schema-source,
.cl-sql-schema-rowcount,
.cl-sql-drawer-subtab__count {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
  color: var(--cl-fg-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.cl-sql-schema-rowcount,
.cl-sql-drawer-subtab__count,
.cl-sql-schema-table__name,
.cl-sql-schema-col__name,
.cl-sql-schema-index__name,
.cl-sql-schema-col__type,
.cl-sql-schema-index__cols,
.cl-sql-badge,
.cl-sql-history-item__sql {
  font-family: var(--cl-font-mono);
}
.cl-sql-schema-table__row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border-radius: 5px;
  cursor: pointer;
  color: var(--cl-fg);
  font-size: 12px;
  font-weight: 500;
  user-select: none;
}
.cl-sql-schema-table__row:hover,
.cl-sql-schema-table__row:focus-visible,
.cl-sql-schema-col:hover,
.cl-sql-schema-index:hover,
.cl-sql-drawer-subtab:hover {
  background: var(--cl-bg-hover);
}
.cl-sql-schema-table__row:focus-visible,
.cl-sql-schema-col:focus-visible,
.cl-sql-schema-index:focus-visible,
.cl-sql-schema-action-btn:focus-visible {
  outline: 1.5px solid var(--cl-focus-border, var(--cl-accent));
  outline-offset: -1.5px;
}
.cl-sql-schema-chevron {
  width: 12px;
  flex-shrink: 0;
  font-size: 11px;
  color: var(--cl-fg-muted);
  text-align: center;
}
.cl-sql-schema-table__name,
.cl-sql-schema-col__name,
.cl-sql-schema-index__name,
.cl-sql-schema-col__type,
.cl-sql-schema-index__cols,
.cl-sql-badge--fk,
.cl-sql-history-item__sql {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cl-sql-schema-table__name {
  flex: 1 1 auto;
  min-width: 0;
}
.cl-sql-schema-table__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0.75;
}
.cl-sql-schema-table__row:hover .cl-sql-schema-table__actions,
.cl-sql-schema-table__row:focus-within .cl-sql-schema-table__actions {
  opacity: 1;
}
.cl-sql-schema-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--cl-fg-muted);
  font-size: 11px;
  cursor: pointer;
}
.cl-sql-schema-action-btn:hover,
.cl-sql-schema-action-btn:focus-visible {
  background: var(--cl-bg-panel);
  border-color: var(--cl-border);
  color: var(--cl-fg);
}
.cl-sql-schema-table__children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 16px;
  margin: 2px 0 0 10px;
  border-left: 1px solid var(--cl-border-subtle);
}
.cl-sql-schema-table__children[hidden] {
  display: none;
}
.cl-sql-schema-col,
.cl-sql-schema-index {
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  color: var(--cl-fg);
}
.cl-sql-schema-col__main {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}
.cl-sql-schema-col__name,
.cl-sql-schema-index__name,
.cl-sql-history-item__sql {
  font-size: 11.5px;
}
.cl-sql-schema-col__type,
.cl-sql-schema-index__cols {
  font-size: 10.5px;
  color: var(--cl-fg-muted);
}
.cl-sql-schema-col__badges,
.cl-sql-history-status-filters,
.cl-sql-history-detail__actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  flex-wrap: wrap;
}
.cl-sql-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 9.5px;
  font-weight: 600;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
  color: var(--cl-fg-muted);
}
.cl-sql-badge--pk {
  border-color: var(--cl-warning, #eab308);
  color: var(--cl-warning, #eab308);
}
.cl-sql-badge--fk {
  border-color: var(--cl-accent);
  color: var(--cl-fg);
  max-width: 120px;
}
.cl-sql-badge--notnull {
  color: var(--cl-fg);
}
.cl-sql-badge--unique,
.cl-sql-history-status--ok {
  color: var(--cl-success, #22c55e);
}
.cl-sql-badge--unique {
  border-color: var(--cl-success, #22c55e);
}
.cl-sql-schema-indexes {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px dashed var(--cl-border-subtle);
}
.cl-sql-schema-sublabel {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  color: var(--cl-fg-muted);
  padding: 2px 6px;
}
.cl-sql-drawer-subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
  flex-shrink: 0;
}
.cl-sql-drawer-subtabs {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.cl-sql-drawer-subtab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--cl-fg-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.cl-sql-drawer-subtab:hover,
.cl-sql-drawer-subtab.active,
.cl-sql-subtab-chip.active {
  color: var(--cl-fg);
}
.cl-sql-drawer-subtab.active {
  background: var(--cl-bg-elevated);
  border-color: var(--cl-border);
}
.cl-sql-history-banner {
  padding: 6px 10px;
  margin-bottom: 10px;
  border-radius: 6px;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
  font-size: 12px;
  color: var(--cl-fg);
}
.cl-sql-history-panel {
  height: 100%;
  padding: 8px 10px;
  overflow: hidden;
  box-sizing: border-box;
}
.cl-sql-history-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  flex-wrap: nowrap;
}
.cl-sql-history-item__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.cl-sql-history-detail__meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: nowrap;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.cl-sql-history-filter-input {
  flex: 1 1 180px;
  min-width: 120px;
  max-width: 280px;
  height: 26px;
}
.cl-sql-history-clear-btn {
  flex-shrink: 0;
  height: 26px;
  padding: 0 8px;
  font-size: 11px;
}
.cl-sql-subtab-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
  color: var(--cl-fg-muted);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.cl-sql-subtab-chip.active,
.cl-sql-history-item.active {
  border-color: var(--cl-accent);
}
.cl-sql-subtab-chip.active {
  background: var(--cl-bg-elevated);
}
.cl-sql-history-split {
  display: grid;
  grid-template-columns: minmax(200px, 0.72fr) minmax(320px, 1.45fr);
  grid-template-rows: minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
  flex: 1 1 auto;
  overflow: hidden;
}
.cl-sql-history-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
}
.cl-sql-history-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  flex-shrink: 0;
  width: 100%;
  padding: 7px 9px;
  border-radius: 6px;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-elevated);
  color: var(--cl-fg);
  text-align: left;
  cursor: pointer;
}
.cl-sql-history-item:hover,
.cl-sql-history-item.active {
  background: var(--cl-bg-panel);
}
.cl-sql-history-item__sql {
  width: 100%;
}
.cl-sql-history-item__meta,
.cl-sql-history-detail__meta {
  font-size: 11px;
  color: var(--cl-fg-muted);
}
.cl-sql-history-status {
  font-weight: 600;
}
.cl-sql-history-status--error {
  color: var(--cl-danger, #ef4444);
}
.cl-sql-history-detail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 100%;
  min-height: 0;
  min-width: 0;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--cl-border);
  background: var(--cl-bg-elevated);
  overflow: hidden;
  box-sizing: border-box;
}
.cl-sql-history-detail__header {
  flex-wrap: nowrap;
  flex-shrink: 0;
  min-width: 0;
  gap: 8px;
}
.cl-sql-history-detail__actions {
  flex-wrap: nowrap;
}
.cl-sql-history-detail__actions .codelab-btn {
  height: 24px;
  padding: 0 7px;
  font-size: 11px;
  white-space: nowrap;
}
.cl-sql-history-detail__sql {
  margin: 0;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 5px 8px;
  font-size: 11.5px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}
.cl-sql-history-detail__error {
  margin: 0;
  flex-shrink: 0;
  max-height: 44px;
  overflow-y: auto;
  padding: 4px 8px;
  font-size: 11px;
}
@media (max-width: 720px) {
  .cl-sql-drawer-subbar {
    flex-wrap: wrap;
  }
  .cl-sql-history-toolbar {
    flex-wrap: wrap;
    flex-basis: 100%;
    justify-content: flex-start;
  }
  .cl-sql-history-panel {
    height: auto;
    overflow: visible;
  }
  .cl-sql-history-split {
    grid-template-columns: 1fr;
    grid-template-rows: auto;
    overflow: visible;
  }
  .cl-sql-history-list {
    height: auto;
    max-height: 180px;
  }
  .cl-sql-history-detail {
    height: auto;
    overflow: visible;
  }
  .cl-sql-history-detail__header {
    flex-wrap: wrap;
  }
  .cl-sql-history-detail__actions {
    flex-wrap: wrap;
  }
  .cl-sql-history-detail__sql {
    max-height: 200px;
  }
}`;

export const SQL_STYLE_TAG_ID = 'codelab-sql-inline-styles';

function hasExternalSqlStylesheet(targetDoc: Document): boolean {
  if (typeof targetDoc.querySelector !== 'function') return false;
  return Boolean(targetDoc.querySelector('link[rel="stylesheet"][href*="code-lab-sql.css"]'));
}

function findExistingSqlStyleTag(targetDoc: Document): Element | null {
  if (typeof targetDoc.getElementById === 'function') {
    return targetDoc.getElementById(SQL_STYLE_TAG_ID);
  }
  if (targetDoc.head && typeof targetDoc.head.querySelector === 'function') {
    return targetDoc.head.querySelector(`#${SQL_STYLE_TAG_ID}`);
  }
  return null;
}

export function ensureSqlStylesInjected(doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head) return;
  const css = SQL_EDITOR_CSS.trim();
  if (!css || hasExternalSqlStylesheet(targetDoc)) return;
  if (findExistingSqlStyleTag(targetDoc)) return;
  const styleEl = targetDoc.createElement('style');
  styleEl.id = SQL_STYLE_TAG_ID;
  styleEl.textContent = css;
  targetDoc.head.appendChild(styleEl);
}
