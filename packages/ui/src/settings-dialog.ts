import { DisposableStore, type IDisposable } from '@code-lab/core';
import type { IConfigurationService, SettingCategory, SettingDescriptor } from '@code-lab/settings';
import { escapeHtml } from './html';
import { TablistController, syncTablistAria } from './tablist-controller';
import { getFocusableElements, ModalDialogController } from './modal-dialog';
import type { IThemeService } from './themes';

export type SettingsScope = 'user' | 'workspace';

export interface SettingsInlineMountOptions {
  readonly scope?: SettingsScope;
  readonly onOpenJson?: () => void;
  readonly onOpenSettingsJson?: () => void;
  readonly onWorkspaceSettingsMutated?: (nextWorkspaceSettings: Record<string, unknown>) => void;
}

export type SettingsOpenOptions = SettingsInlineMountOptions;

export interface SettingsResetAllConfirmationInfo {
  readonly scope: SettingsScope;
  readonly scopeLabel: string;
  readonly affectedCount: number;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly triggerEl: HTMLElement | null;
  readonly confirm: () => void;
}

export interface SettingsDialogOptions {
  readonly configuration: IConfigurationService;
  readonly themes?: IThemeService;
  readonly scope?: SettingsScope;
  readonly onOpenSettingsJson?: () => void;
  readonly onOpenJson?: () => void;
  readonly onExportSettings?: (json: string) => void | Promise<void>;
  readonly onWorkspaceSettingsMutated?: (nextWorkspaceSettings: Record<string, unknown>) => void;
  readonly onConfirmResetAll?: (info: SettingsResetAllConfirmationInfo) => void;
}

const ALL_CATEGORIES: ReadonlyArray<'All' | SettingCategory> = [
  'All',
  'Editor',
  'Workbench',
  'Files',
  'Terminal',
  'Preview',
  'Runtime',
  'SQL'
];

const SETTINGS_STYLE_ID = 'codelab-ui-settings-styles';

export const SETTINGS_COMPONENT_CSS = `/* @innovatorved/code-lab/ui — Tokenized Settings & Control Components (Design System v1.2) */
.cl-settings-dialog,
.cl-settings-editor {
  --cl-ui-sans: var(--cl-font-sans, var(--ds-font-sans, var(--font-sans, "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif)));
  --cl-ui-mono: var(--cl-font-mono, var(--ds-font-mono, var(--font-mono, "Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace)));
  --cl-ui-text-2xs: var(--cl-text-2xs, var(--ds-text-2xs, 0.6875rem));
  --cl-ui-text-xs: var(--cl-text-xs, var(--ds-text-xs, 0.75rem));
  --cl-ui-text-sm: var(--cl-text-sm, var(--ds-text-sm, 0.8125rem));
  --cl-ui-text-base: var(--cl-text-base, var(--ds-text-base, 0.9375rem));
  --cl-ui-dur-fast: var(--dur-fast, 120ms);
  --cl-ui-ease: var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1));
  --cl-target-min: 24px;
  font-family: var(--cl-ui-sans);
  font-feature-settings: "calt", "kern", "liga";
  -webkit-font-smoothing: antialiased;
  color: var(--cl-fg, #f4f4f5);
}

.cl-settings-dialog {
  padding: 0;
  border: 1px solid var(--cl-border, #27272a);
  border-radius: var(--cl-radius-xl, 12px);
  background: var(--cl-bg, #0f0f10);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}

.cl-theme-light .cl-settings-dialog,
[data-theme="light"] .cl-settings-dialog,
[data-cl-theme="light"] .cl-settings-dialog {
  box-shadow: 0 12px 32px -4px rgba(24, 24, 27, 0.12);
}

.cl-settings-editor.cl-settings-inline {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--cl-bg, #0f0f10);
}

.cl-settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--cl-border, #27272a);
  background: var(--cl-surface, var(--cl-bg-elevated, #141415));
  flex-wrap: wrap;
}

.cl-settings-title {
  margin: 0;
  font-size: var(--cl-ui-text-base);
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--cl-fg-active, var(--cl-fg, #f4f4f5));
}

.cl-settings-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cl-settings-toolbar {
  padding: 12px 20px 0 20px;
  border-bottom: 1px solid var(--cl-border, #27272a);
  background: var(--cl-surface, var(--cl-bg-elevated, #141415));
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cl-settings-search {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--cl-radius-md, 6px);
  border: 1px solid var(--cl-input-border, var(--cl-border, #686870));
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  color: var(--cl-fg, #f4f4f5);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-sm);
  transition: border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-settings-search::placeholder {
  color: var(--cl-fg-faint, var(--cl-fg-muted, #8e8e97));
}

.cl-settings-search:hover {
  border-color: var(--cl-border-strong, #82828c);
}

.cl-settings-search:focus {
  border-color: var(--cl-focus-border, #a1a1aa);
}

.cl-settings-search:focus:not(:focus-visible) {
  outline: none;
}

.cl-settings-search:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: 2px;
}

.cl-settings-scopes {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
}

.cl-settings-status {
  font-size: var(--cl-ui-text-xs);
  color: var(--cl-fg-muted, #a1a1aa);
  line-height: 1.4;
}

.cl-settings-scope-tab {
  flex: none;
  min-width: var(--cl-target-min);
  min-height: var(--cl-target-min);
  padding: 6px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--cl-fg-muted, #a1a1aa);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: color var(--cl-ui-dur-fast) var(--cl-ui-ease), border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-settings-scope-tab:hover {
  color: var(--cl-fg, #f4f4f5);
}

.cl-settings-scope-tab[aria-selected="true"] {
  color: var(--cl-fg-active, var(--cl-fg, #f4f4f5));
  font-weight: 600;
  border-bottom-color: var(--cl-accent, #f4f4f5);
}

.cl-settings-scope-tab:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: -2px;
  border-radius: var(--cl-radius-sm, 4px);
}

.cl-settings-body {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
}

.cl-settings-body--dialog {
  min-height: 320px;
  max-height: 62vh;
}

.cl-settings-body--inline {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.cl-settings-categories {
  border-right: 1px solid var(--cl-border, #27272a);
  background: var(--cl-surface, var(--cl-bg-elevated, #141415));
  padding: 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--cl-border-strong, #3a3a3e) transparent;
}

.cl-settings-cat-btn {
  text-align: left;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: var(--cl-radius-md, 6px);
  background: transparent;
  color: var(--cl-fg-muted, #a1a1aa);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-sm);
  font-weight: 500;
  line-height: 1.35;
  cursor: pointer;
  transition: background var(--cl-ui-dur-fast) var(--cl-ui-ease), color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-settings-cat-btn:hover {
  background: var(--cl-list-hover, var(--cl-bg-hover, #1f1f22));
  color: var(--cl-fg, #f4f4f5);
}

.cl-settings-cat-btn[aria-current="true"] {
  background: var(--cl-list-active, var(--cl-bg-active, #28282b));
  color: var(--cl-list-active-fg, var(--cl-fg, #f4f4f5));
  font-weight: 600;
}

.cl-settings-cat-btn:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: 1px;
}

.cl-settings-list {
  padding: 14px 24px 28px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  scrollbar-width: thin;
  scrollbar-color: var(--cl-border-strong, #3a3a3e) transparent;
}

.cl-settings-categories::-webkit-scrollbar,
.cl-settings-list::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.cl-settings-categories::-webkit-scrollbar-track,
.cl-settings-list::-webkit-scrollbar-track {
  background: transparent;
}

.cl-settings-categories::-webkit-scrollbar-thumb,
.cl-settings-list::-webkit-scrollbar-thumb {
  background: var(--cl-border-strong, #3a3a3e);
  border-radius: 999px;
}

.cl-settings-empty {
  padding: 16px 4px;
  color: var(--cl-fg-muted, #a1a1aa);
  font-size: var(--cl-ui-text-sm);
}

.cl-settings-group-heading {
  font-size: var(--cl-ui-text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--cl-fg-muted, #a1a1aa);
  padding: 8px 2px 2px 2px;
}

.cl-settings-group-heading:first-child {
  padding-top: 0;
}

.cl-setting-item {
  padding: 14px 16px;
  border: 1px solid var(--cl-border, #27272a);
  border-radius: var(--cl-radius-lg, 8px);
  background: var(--cl-widget-bg, var(--cl-bg-panel, #18181a));
  box-shadow: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-setting-item:hover,
.cl-setting-item--modified {
  border-color: var(--cl-border-strong, #3a3a3e);
}

.cl-setting-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cl-setting-item__heading {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

.cl-setting-item__cat {
  font-size: var(--cl-ui-text-xs);
  color: var(--cl-fg-muted, #a1a1aa);
  font-weight: 500;
}

.cl-setting-item__title {
  font-size: var(--cl-ui-text-sm);
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--cl-fg-active, var(--cl-fg, #f4f4f5));
}

.cl-setting-item__key {
  font-family: var(--cl-ui-mono);
  font-size: var(--cl-ui-text-2xs);
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: var(--cl-radius-sm, 4px);
  border: 1px solid var(--cl-border, #27272a);
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  color: var(--cl-fg-muted, #a1a1aa);
}

.cl-setting-badge {
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-2xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--cl-accent-border, rgba(244, 244, 245, 0.24));
  background: var(--cl-btn-primary-bg, var(--cl-accent, #f4f4f5));
  color: var(--cl-btn-primary-fg, var(--cl-accent-fg, #0f0f10));
}

.cl-setting-item__desc {
  font-size: var(--cl-ui-text-xs);
  line-height: 1.5;
  color: var(--cl-fg-muted, #a1a1aa);
}

.cl-setting-item__control {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.cl-setting-item__error {
  font-size: var(--cl-ui-text-xs);
  line-height: 1.4;
  color: var(--cl-error, #f87171);
}

.cl-setting-item__error[hidden] {
  display: none;
}

.cl-ui-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: var(--cl-target-min);
  min-height: var(--cl-target-min);
  height: 28px;
  padding: 0 10px;
  border-radius: var(--cl-radius-md, 6px);
  border: 1px solid var(--cl-input-border, var(--cl-border, #686870));
  background: var(--cl-widget-bg, var(--cl-input-bg, #18181a));
  color: var(--cl-fg, #f4f4f5);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-xs);
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  box-shadow: none;
  transition: background var(--cl-ui-dur-fast) var(--cl-ui-ease), border-color var(--cl-ui-dur-fast) var(--cl-ui-ease), color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-ui-btn:hover {
  background: var(--cl-list-hover, var(--cl-bg-hover, #1f1f22));
  border-color: var(--cl-border-strong, #82828c);
}

.cl-ui-btn--primary {
  background: var(--cl-btn-primary-bg, var(--cl-accent, #f4f4f5));
  border-color: var(--cl-btn-primary-bg, var(--cl-accent, #f4f4f5));
  color: var(--cl-btn-primary-fg, var(--cl-accent-fg, #0f0f10));
  font-weight: 600;
}

.cl-ui-btn--primary:hover {
  background: var(--cl-btn-primary-hover, var(--cl-accent-hover, #ffffff));
  border-color: var(--cl-btn-primary-hover, var(--cl-accent-hover, #ffffff));
}

.cl-ui-btn:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: 2px;
}

.cl-settings-actions__sep {
  width: 1px;
  height: 16px;
  background: var(--cl-border, #27272a);
  margin: 0 2px;
}

.cl-ui-btn--danger-subtle {
  border-color: rgba(185, 28, 28, 0.45);
  color: #f8a4a8;
}

.cl-ui-btn--danger-subtle:hover {
  background: rgba(185, 28, 28, 0.18);
  border-color: rgba(220, 38, 38, 0.72);
  color: #fecaca;
}

.cl-theme-light .cl-ui-btn--danger-subtle,
[data-theme="light"] .cl-ui-btn--danger-subtle,
[data-cl-theme="light"] .cl-ui-btn--danger-subtle {
  border-color: rgba(185, 28, 28, 0.35);
  color: #b91c1c;
}

.cl-theme-light .cl-ui-btn--danger-subtle:hover,
[data-theme="light"] .cl-ui-btn--danger-subtle:hover,
[data-cl-theme="light"] .cl-ui-btn--danger-subtle:hover {
  background: rgba(185, 28, 28, 0.08);
  border-color: rgba(185, 28, 28, 0.65);
  color: #991b1b;
}

.cl-ui-control {
  height: 30px;
  padding: 0 9px;
  border-radius: var(--cl-radius-md, 6px);
  border: 1px solid var(--cl-input-border, var(--cl-border, #686870));
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  color: var(--cl-fg, #f4f4f5);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-sm);
  transition: border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-ui-control:hover {
  border-color: var(--cl-border-strong, #82828c);
}

.cl-ui-control:focus {
  border-color: var(--cl-focus-border, #a1a1aa);
}

.cl-ui-control:focus:not(:focus-visible) {
  outline: none;
}

.cl-ui-control:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: 2px;
}

.cl-ui-control[aria-invalid="true"] {
  border-color: var(--cl-error, #f87171);
}

.cl-ui-control--num {
  width: 104px;
  font-family: var(--cl-ui-mono);
  font-variant-numeric: tabular-nums;
}

.cl-ui-control--array {
  width: min(280px, 100%);
  font-family: var(--cl-ui-mono);
  font-size: var(--cl-ui-text-xs);
  font-variant-numeric: tabular-nums;
}

.cl-ui-control--text {
  width: min(200px, 100%);
}

.cl-ui-checkbox {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  display: inline-grid;
  place-items: center;
  margin: 0;
  padding: 0;
  min-width: var(--cl-target-min);
  min-height: var(--cl-target-min);
  width: var(--cl-target-min);
  height: var(--cl-target-min);
  border: none;
  border-radius: var(--cl-radius-sm, 4px);
  background: transparent;
  cursor: pointer;
  flex-shrink: 0;
}

.cl-ui-checkbox::before {
  content: "";
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border-radius: var(--cl-radius-sm, 4px);
  border: 1px solid var(--cl-border-strong, #3a3a3e);
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  transition: background var(--cl-ui-dur-fast) var(--cl-ui-ease), border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-ui-checkbox:hover::before {
  border-color: var(--cl-fg-muted, #a1a1aa);
}

.cl-ui-checkbox:checked::before {
  background: var(--cl-accent, #f4f4f5);
  border-color: var(--cl-accent, #f4f4f5);
}

.cl-ui-checkbox:checked::after {
  content: "";
  position: absolute;
  width: 9px;
  height: 5px;
  border-left: 2px solid var(--cl-accent-fg, #0f0f10);
  border-bottom: 2px solid var(--cl-accent-fg, #0f0f10);
  transform: rotate(-45deg) translate(0.5px, -1px);
}

.cl-ui-checkbox:focus-visible {
  outline: 2px solid var(--cl-focus-ring, var(--cl-accent, #f4f4f5));
  outline-offset: 2px;
}

@media (forced-colors: active) {
  .cl-settings-search:focus-visible,
  .cl-settings-scope-tab:focus-visible,
  .cl-settings-cat-btn:focus-visible,
  .cl-ui-btn:focus-visible,
  .cl-ui-control:focus-visible,
  .cl-ui-checkbox:focus-visible {
    outline: 2px solid CanvasText;
    outline-color: Highlight;
  }
}

.cl-settings-btn-label--short,
.cl-settings-category-select {
  display: none;
}

@media (max-width: 680px) {
  .cl-settings-dialog {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: 92vh;
  }
  .cl-settings-header {
    flex-wrap: nowrap;
    padding: 4px 10px;
    gap: 6px;
  }
  .cl-settings-title {
    font-size: var(--cl-ui-text-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cl-settings-actions {
    flex-wrap: nowrap;
    gap: 4px;
    flex-shrink: 0;
  }
  .cl-settings-actions__sep,
  .cl-settings-btn-label--full,
  .cl-settings-scope-tab__path {
    display: none;
  }
  .cl-settings-btn-label--short {
    display: inline;
  }
  .cl-settings-actions .cl-ui-btn {
    min-height: 36px;
    height: 36px;
    padding: 0 8px;
    white-space: nowrap;
  }
  .cl-settings-toolbar {
    padding: 6px 10px;
    gap: 6px;
  }
  .cl-settings-search {
    min-height: 36px;
    height: 36px;
  }
  .cl-settings-status {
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
  .cl-settings-scopes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    padding: 2px;
    border-radius: var(--cl-radius-md, 6px);
    border: 1px solid var(--cl-border, #27272a);
    background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
    overflow-x: hidden;
  }
  .cl-settings-scope-tab {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    padding: 4px 8px;
    border-bottom: none;
    border-radius: calc(var(--cl-radius-md, 6px) - 2px);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    white-space: nowrap;
  }
  .cl-settings-scope-tab[aria-selected="true"] {
    background: var(--cl-list-active, var(--cl-bg-active, #28282b));
    color: var(--cl-list-active-fg, var(--cl-fg-active, #f4f4f5));
    border-bottom-color: transparent;
  }
  .cl-settings-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .cl-settings-categories {
    flex-direction: row;
    align-items: center;
    padding: 4px 10px;
    border-right: none;
    border-bottom: 1px solid var(--cl-border, #27272a);
    overflow-x: hidden;
  }
  .cl-settings-cat-btn {
    display: none;
  }
  .cl-settings-category-select {
    display: block;
    width: 100%;
    min-height: 36px;
    height: 36px;
  }
  .cl-settings-list {
    padding: 10px 10px 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cl-settings-dialog,
  .cl-settings-dialog *,
  .cl-settings-editor,
  .cl-settings-editor * {
    transition: none !important;
    animation: none !important;
  }
}
`;

export function ensureSettingsStylesInjected(doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head) return;
  const existing =
    typeof targetDoc.getElementById === 'function'
      ? targetDoc.getElementById(SETTINGS_STYLE_ID)
      : typeof targetDoc.head.querySelector === 'function'
        ? targetDoc.head.querySelector(`#${SETTINGS_STYLE_ID}`)
        : null;
  if (existing) return;
  if (typeof targetDoc.createElement !== 'function') return;
  const styleEl = targetDoc.createElement('style');
  styleEl.id = SETTINGS_STYLE_ID;
  styleEl.textContent = SETTINGS_COMPONENT_CSS;
  targetDoc.head.appendChild(styleEl);
}

function isDomHostElement(candidate: unknown): candidate is HTMLElement {
  return Boolean(
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as HTMLElement).appendChild === 'function'
  );
}

interface SettingElementIds {
  readonly controlId: string;
  readonly descId: string;
  readonly errorId: string;
}

function makeSettingElementIds(mode: 'dialog' | 'inline', key: string): SettingElementIds {
  const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '-');
  const prefix = `cl-setting-${mode}-${safeKey}`;
  return {
    controlId: `${prefix}-control`,
    descId: `${prefix}-desc`,
    errorId: `${prefix}-error`
  };
}

export class SettingsDialogController implements IDisposable {
  private readonly dialogDisposables = new DisposableStore();
  private readonly inlineDisposables = new DisposableStore();
  private readonly confirmDisposables = new DisposableStore();
  private readonly config: IConfigurationService;
  private readonly options: SettingsDialogOptions;
  private hostRoot: HTMLElement | null = null;
  private dialogEl: HTMLDialogElement | null = null;
  private modalController: ModalDialogController | null = null;
  private inlineRootEl: HTMLElement | null = null;
  private confirmDialogEl: HTMLDialogElement | null = null;
  private confirmReturnFocusEl: HTMLElement | null = null;
  private runtimeCallbacks: SettingsOpenOptions | undefined;
  private inlineCallbacks: SettingsInlineMountOptions | undefined;
  private activeScope: SettingsScope;
  private activeCategory: 'All' | SettingCategory = 'All';
  private searchQuery = '';
  private readonly validationErrors = new Map<string, string>();

  public constructor(hostRoot: HTMLElement, options: SettingsDialogOptions);
  public constructor(options: SettingsDialogOptions);
  public constructor(
    hostRootOrOptions: HTMLElement | SettingsDialogOptions,
    maybeOptions?: SettingsDialogOptions
  ) {
    if (isDomHostElement(hostRootOrOptions) && maybeOptions) {
      this.hostRoot = hostRootOrOptions;
      this.options = maybeOptions;
      this.config = maybeOptions.configuration;
      this.activeScope = maybeOptions.scope ?? 'user';
      this.mountDialog(hostRootOrOptions);
    } else {
      const opts = hostRootOrOptions as SettingsDialogOptions;
      this.options = opts;
      this.config = opts.configuration;
      this.activeScope = opts.scope ?? 'user';
    }
  }

  private buildSurfaceInnerHtml(mode: 'dialog' | 'inline'): string {
    const titleId = mode === 'dialog' ? 'cl-settings-dialog-title' : 'cl-settings-inline-title';
    const bodyModeClass =
      mode === 'dialog' ? 'cl-settings-body--dialog' : 'cl-settings-body--inline';
    const closeBtnHtml =
      mode === 'dialog'
        ? `<button type="button" class="codelab-btn codelab-btn--icon codelab-modal__close cl-ui-btn" data-settings-action="close" aria-label="Close" title="Close (Esc)"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="12" y1="4" x2="4" y2="12"/><line x1="4" y1="4" x2="12" y2="12"/></svg></button>`
        : '';

    return (
      `<div class="cl-settings-header">` +
      `<h2 id="${titleId}" class="cl-settings-title">Settings</h2>` +
      `<div class="cl-settings-actions">` +
      `<button type="button" class="codelab-btn cl-ui-btn" data-settings-action="open-json" aria-label="Open Settings (JSON)" title="Open .codelab/settings.json"><span class="cl-settings-btn-label--full">Open Settings (JSON)</span><span class="cl-settings-btn-label--short" aria-hidden="true">JSON</span></button>` +
      `<button type="button" class="codelab-btn cl-ui-btn" data-settings-action="export" title="Export Settings JSON">Export</button>` +
      `<span class="cl-settings-actions__sep" aria-hidden="true"></span>` +
      `<button type="button" class="codelab-btn cl-ui-btn cl-ui-btn--danger-subtle" data-settings-action="reset-all" aria-label="Reset All Settings" title="Reset all settings to defaults"><span class="cl-settings-btn-label--full">Reset All Settings</span><span class="cl-settings-btn-label--short" aria-hidden="true">Reset</span></button>` +
      closeBtnHtml +
      `</div>` +
      `</div>` +
      `<div class="cl-settings-toolbar">` +
      `<input type="search" class="cl-settings-search" data-role="settings-search" aria-label="Search settings" value="${escapeHtml(this.searchQuery)}" placeholder="Search settings…" />` +
      `<div class="cl-settings-status" data-role="settings-status" role="status" aria-live="polite"></div>` +
      `<div role="tablist" aria-label="Settings scope" class="cl-settings-scopes" data-role="settings-scopes" data-settings-mode="${mode}"></div>` +
      `</div>` +
      `<div class="cl-settings-body ${bodyModeClass}">` +
      `<nav class="cl-settings-categories" data-role="settings-categories" aria-label="Setting categories"></nav>` +
      `<div id="cl-settings-${mode}-panel" role="tabpanel" class="cl-settings-list" data-role="settings-list"></div>` +
      `</div>`
    );
  }

  private getWorkspaceSnapshot(): Record<string, unknown> {
    if (typeof this.config.getWorkspaceSettings === 'function') {
      return this.config.getWorkspaceSettings();
    }
    try {
      const parsed = JSON.parse(this.config.toWorkspaceJsonString()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
    return {};
  }

  private notifyWorkspaceMutated(mode: 'dialog' | 'inline'): void {
    const snapshot = this.getWorkspaceSnapshot();
    const cb =
      mode === 'inline'
        ? (this.inlineCallbacks?.onWorkspaceSettingsMutated ??
          this.runtimeCallbacks?.onWorkspaceSettingsMutated ??
          this.options.onWorkspaceSettingsMutated)
        : (this.runtimeCallbacks?.onWorkspaceSettingsMutated ??
          this.inlineCallbacks?.onWorkspaceSettingsMutated ??
          this.options.onWorkspaceSettingsMutated);
    cb?.(snapshot);
  }

  private invokeOpenJsonCallback(mode: 'dialog' | 'inline'): void {
    const cb =
      mode === 'inline'
        ? (this.inlineCallbacks?.onOpenJson ??
          this.inlineCallbacks?.onOpenSettingsJson ??
          this.runtimeCallbacks?.onOpenJson ??
          this.runtimeCallbacks?.onOpenSettingsJson ??
          this.options.onOpenJson ??
          this.options.onOpenSettingsJson)
        : (this.runtimeCallbacks?.onOpenJson ??
          this.runtimeCallbacks?.onOpenSettingsJson ??
          this.inlineCallbacks?.onOpenJson ??
          this.inlineCallbacks?.onOpenSettingsJson ??
          this.options.onOpenJson ??
          this.options.onOpenSettingsJson);
    cb?.();
  }

  private countOverriddenSettings(scope: SettingsScope): number {
    const wsKeys = Object.keys(this.getWorkspaceSnapshot());
    if (scope === 'workspace') {
      return wsKeys.length;
    }
    const overridden = new Set<string>(wsKeys);
    for (const desc of this.config.getDescriptors()) {
      const insp = this.config.inspect(desc.key);
      if (
        insp.userValue !== undefined ||
        insp.workspaceValue !== undefined ||
        insp.overrideValue !== undefined ||
        insp.effectiveSource !== 'default'
      ) {
        overridden.add(desc.key);
      }
    }
    return overridden.size;
  }

  private performResetAll(mode: 'dialog' | 'inline'): void {
    this.validationErrors.clear();
    const hadWs = Object.keys(this.getWorkspaceSnapshot()).length > 0;
    if (this.activeScope === 'workspace') {
      void this.config.resetAllSettings('workspace');
      this.notifyWorkspaceMutated(mode);
    } else {
      void this.config.resetAllSettings('all');
      if (hadWs) {
        this.notifyWorkspaceMutated(mode);
      }
    }
    this.renderAllActiveSurfaces('items');
  }

  private closeConfirmDialog(restoreFocus = true): void {
    this.confirmDisposables.clear();
    const dlg = this.confirmDialogEl;
    const prior = this.confirmReturnFocusEl;
    this.confirmDialogEl = null;
    this.confirmReturnFocusEl = null;
    if (dlg) {
      if (typeof dlg.close === 'function' && dlg.open) {
        try {
          dlg.close();
        } catch (err) {
          const _ignored = err;
          void _ignored;
        }
      } else {
        dlg.removeAttribute('open');
      }
      dlg.remove();
    }
    if (restoreFocus && prior && typeof prior.focus === 'function') {
      try {
        prior.focus();
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }
    }
  }

  private openResetAllConfirmDialog(
    mode: 'dialog' | 'inline',
    triggerEl: HTMLElement | null
  ): void {
    const scope = this.activeScope;
    const scopeLabel = scope === 'workspace' ? 'Workspace' : 'User and Workspace';
    const affectedCount = this.countOverriddenSettings(scope);
    const settingWord = affectedCount === 1 ? 'setting' : 'settings';
    const description =
      scope === 'workspace'
        ? `This will reset ${affectedCount} customized ${settingWord} in the Workspace scope to their default values. This action cannot be undone.`
        : `This will reset ${affectedCount} customized ${settingWord} across User and Workspace scopes to their default values. This action cannot be undone.`;
    const info: SettingsResetAllConfirmationInfo = {
      scope,
      scopeLabel,
      affectedCount,
      title: 'Reset All Settings',
      description,
      confirmLabel: 'Reset Settings',
      triggerEl,
      confirm: () => {
        this.performResetAll(mode);
      }
    };

    if (typeof this.options.onConfirmResetAll === 'function') {
      this.options.onConfirmResetAll(info);
      return;
    }

    this.closeConfirmDialog(false);
    const surface = mode === 'dialog' ? this.dialogEl : this.inlineRootEl;
    const doc =
      surface?.ownerDocument ??
      this.hostRoot?.ownerDocument ??
      (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    const host = this.hostRoot ?? surface?.parentElement ?? doc.body;
    if (!host) return;

    this.confirmReturnFocusEl = triggerEl;
    const dlg = doc.createElement('dialog') as HTMLDialogElement;
    dlg.className = 'codelab-dialog';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('data-cl-theme', this.resolveTheme());
    dlg.setAttribute('aria-labelledby', 'cl-settings-reset-modal-title');
    dlg.setAttribute('aria-describedby', 'cl-settings-reset-modal-desc');
    dlg.setAttribute('style', 'max-width:420px;');
    dlg.innerHTML =
      `<div class="codelab-modal" role="document">` +
      `<div class="codelab-modal__header">` +
      `<span id="cl-settings-reset-modal-title">${escapeHtml(info.title)}</span>` +
      `<button type="button" class="codelab-btn codelab-btn--icon" id="cl-settings-reset-close-btn" data-cl-action="close-modal" title="Close" aria-label="Close">&times;</button>` +
      `</div>` +
      `<div class="codelab-modal__body">` +
      `<p id="cl-settings-reset-modal-desc" class="cl-ui-modal-desc">${escapeHtml(info.description)}</p>` +
      `<div class="codelab-confirm-modal__actions" style="display:flex;justify-content:flex-end;gap:8px;">` +
      `<button type="button" class="codelab-btn" id="cl-settings-reset-cancel-btn" data-cl-action="close-modal">Cancel</button>` +
      `<button type="button" class="codelab-btn codelab-btn--danger" id="cl-settings-reset-confirm-btn">${escapeHtml(info.confirmLabel)}</button>` +
      `</div>` +
      `</div>` +
      `</div>`;

    host.appendChild(dlg);
    this.confirmDialogEl = dlg;

    const onCancelEvent = (ev: Event): void => {
      ev.preventDefault();
      this.closeConfirmDialog(true);
    };
    dlg.addEventListener('cancel', onCancelEvent);
    this.confirmDisposables.addFn(() => dlg.removeEventListener('cancel', onCancelEvent));

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.closeConfirmDialog(true);
      }
    };
    dlg.addEventListener('keydown', onKeyDown);
    this.confirmDisposables.addFn(() => dlg.removeEventListener('keydown', onKeyDown));

    const closeBtn = dlg.querySelector('#cl-settings-reset-close-btn') as HTMLButtonElement | null;
    const cancelBtn = dlg.querySelector(
      '#cl-settings-reset-cancel-btn'
    ) as HTMLButtonElement | null;
    const confirmBtn = dlg.querySelector(
      '#cl-settings-reset-confirm-btn'
    ) as HTMLButtonElement | null;

    const onDismiss = (): void => {
      this.closeConfirmDialog(true);
    };
    if (closeBtn) {
      closeBtn.addEventListener('click', onDismiss);
      this.confirmDisposables.addFn(() => closeBtn.removeEventListener('click', onDismiss));
    }
    if (cancelBtn) {
      cancelBtn.addEventListener('click', onDismiss);
      this.confirmDisposables.addFn(() => cancelBtn.removeEventListener('click', onDismiss));
    }
    if (confirmBtn) {
      const onConfirmClick = (): void => {
        this.closeConfirmDialog(true);
        info.confirm();
      };
      confirmBtn.addEventListener('click', onConfirmClick);
      this.confirmDisposables.addFn(() => confirmBtn.removeEventListener('click', onConfirmClick));
    }

    if (typeof dlg.showModal === 'function') {
      try {
        if (!dlg.open) dlg.showModal();
      } catch (err) {
        const _ignored = err;
        void _ignored;
        dlg.setAttribute('open', '');
      }
    } else {
      dlg.setAttribute('open', '');
    }

    if (cancelBtn && typeof cancelBtn.focus === 'function') {
      cancelBtn.focus();
    }
  }

  private bindSurfaceEvents(
    surfaceEl: HTMLElement,
    mode: 'dialog' | 'inline',
    store: DisposableStore
  ): void {
    const searchInput = surfaceEl.querySelector(
      '[data-role="settings-search"]'
    ) as HTMLInputElement | null;
    if (searchInput) {
      const onInput = (): void => {
        this.searchQuery = searchInput.value.trim().toLowerCase();
        this.renderAllActiveSurfaces('items');
      };
      searchInput.addEventListener('input', onInput);
      store.addFn(() => searchInput.removeEventListener('input', onInput));
    }

    const scopesEl = surfaceEl.querySelector('[data-role="settings-scopes"]') as HTMLElement | null;
    if (scopesEl) {
      const scopeTablist = new TablistController({
        container: scopesEl,
        panel: () => surfaceEl.querySelector('[data-role="settings-list"]') as HTMLElement | null,
        idPrefix: `cl-settings-${mode}-scope`,
        onActivate: (tab) => {
          const scopeAttr = tab.getAttribute('data-settings-scope');
          if (
            (scopeAttr === 'user' || scopeAttr === 'workspace') &&
            this.activeScope !== scopeAttr
          ) {
            this.activeScope = scopeAttr;
            this.renderAllActiveSurfaces('all');
          }
        }
      });
      store.add(scopeTablist);
    }

    const onClick = (evt: Event): void => {
      const target = (evt.target as HTMLElement | null)?.closest?.(
        '[data-settings-action],[data-settings-cat],[data-settings-scope],[data-reset-key]'
      );
      if (!target) return;

      const scopeAttr = target.getAttribute('data-settings-scope');
      if (scopeAttr === 'user' || scopeAttr === 'workspace') {
        if (this.activeScope !== scopeAttr) {
          this.activeScope = scopeAttr;
          this.validationErrors.clear();
          this.renderAllActiveSurfaces('all');
        }
        return;
      }

      const action = target.getAttribute('data-settings-action');
      if (action === 'close') {
        this.close();
        return;
      }
      if (action === 'open-json') {
        if (mode === 'dialog') {
          this.close();
        }
        this.invokeOpenJsonCallback(mode);
        return;
      }
      if (action === 'export') {
        this.options.onExportSettings?.(this.config.exportProfile());
        return;
      }
      if (action === 'reset-all') {
        this.openResetAllConfirmDialog(mode, target as HTMLElement);
        return;
      }

      const cat = target.getAttribute('data-settings-cat') as ('All' | SettingCategory) | null;
      if (cat) {
        this.activeCategory = cat;
        this.renderAllActiveSurfaces('categories-and-items');
        return;
      }

      const resetKey = target.getAttribute('data-reset-key');
      if (resetKey) {
        this.validationErrors.delete(resetKey);
        const hadWs = this.config.inspect(resetKey).workspaceValue !== undefined;
        if (this.activeScope === 'workspace') {
          void this.config.resetScopedSetting(resetKey, 'workspace');
          if (hadWs) {
            this.notifyWorkspaceMutated(mode);
          }
        } else {
          void this.config.resetScopedSetting(resetKey, 'all');
          if (hadWs) {
            this.notifyWorkspaceMutated(mode);
          }
        }
        this.renderAllActiveSurfaces('items');
      }
    };
    surfaceEl.addEventListener('click', onClick);
    store.addFn(() => surfaceEl.removeEventListener('click', onClick));

    const onChange = (evt: Event): void => {
      const el = evt.target as HTMLInputElement | HTMLSelectElement | null;
      if (!el || typeof el.getAttribute !== 'function') return;
      if (el.getAttribute('data-role') === 'settings-category-select') {
        const nextCat = el.value as 'All' | SettingCategory;
        if (ALL_CATEGORIES.includes(nextCat) && this.activeCategory !== nextCat) {
          this.activeCategory = nextCat;
          this.renderAllActiveSurfaces('categories-and-items');
        }
        return;
      }
      const key = el.getAttribute('data-setting-key');
      if (!key) return;
      const desc = this.config.getDescriptors().find((d) => d.key === key);
      if (!desc) return;

      let nextValue: unknown;
      let hasValidValue = true;

      if (desc.schema.type === 'boolean' && el.getAttribute('type') === 'checkbox') {
        nextValue = Boolean((el as HTMLInputElement).checked);
      } else if (desc.schema.type === 'integer' || desc.schema.type === 'number') {
        const trimmed = el.value.trim();
        const num = trimmed === '' ? Number.NaN : Number(trimmed);
        if (Number.isFinite(num)) {
          nextValue = desc.schema.type === 'integer' ? Math.trunc(num) : num;
        } else {
          hasValidValue = false;
        }
      } else if (desc.schema.type === 'array') {
        nextValue = el.value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        nextValue = el.value;
      }

      let applied = false;
      if (hasValidValue) {
        const prevWorkspaceVal = this.config.inspect(key).workspaceValue;
        const workspaceValueUnchanged =
          Array.isArray(prevWorkspaceVal) && Array.isArray(nextValue)
            ? prevWorkspaceVal.length === nextValue.length &&
              prevWorkspaceVal.every((v, i) => Object.is(v, nextValue[i]))
            : Object.is(prevWorkspaceVal, nextValue);
        if (this.activeScope === 'workspace') {
          applied = this.config.setWorkspaceSetting(key, nextValue);
          if (applied && !workspaceValueUnchanged) {
            this.notifyWorkspaceMutated(mode);
          }
        } else {
          const hadWorkspaceOverride = prevWorkspaceVal !== undefined;
          applied = this.config.setUserSetting(key, nextValue);
          if (applied && hadWorkspaceOverride) {
            this.config.setWorkspaceSetting(key, nextValue);
            if (!workspaceValueUnchanged) {
              this.notifyWorkspaceMutated(mode);
            }
          }
        }
      }
      if (applied) {
        this.validationErrors.delete(key);
      } else {
        const min = desc.schema.minimum;
        const max = desc.schema.maximum;
        const rangeHint =
          min !== undefined && max !== undefined
            ? `Value must be between ${min} and ${max}.`
            : min !== undefined
              ? `Value must be at least ${min}.`
              : max !== undefined
                ? `Value must be at most ${max}.`
                : 'Invalid setting value.';
        this.validationErrors.set(key, rangeHint);
      }
      this.renderAllActiveSurfaces('items');
    };
    surfaceEl.addEventListener('change', onChange);
    store.addFn(() => surfaceEl.removeEventListener('change', onChange));

    store.add(
      this.config.onDidChangeConfiguration((evt) => {
        if (evt && evt.affectedKeys) {
          for (const k of evt.affectedKeys) {
            this.validationErrors.delete(k);
          }
        }
        if (
          mode === 'dialog' &&
          this.dialogEl &&
          (!evt || evt.affectsConfiguration('workbench.colorTheme'))
        ) {
          this.syncTheme();
        }
        if (mode === 'dialog' && this.isOpen && this.dialogEl) {
          this.renderItems(this.dialogEl, 'dialog');
        } else if (mode === 'inline' && this.isInlineMounted && this.inlineRootEl) {
          this.renderItems(this.inlineRootEl, 'inline');
        }
      })
    );

    if (this.options.themes?.onDidChangeThemes) {
      store.add(
        this.options.themes.onDidChangeThemes(() => {
          if (mode === 'dialog' && this.isOpen && this.dialogEl) {
            this.renderItems(this.dialogEl, 'dialog');
          } else if (mode === 'inline' && this.isInlineMounted && this.inlineRootEl) {
            this.renderItems(this.inlineRootEl, 'inline');
          }
        })
      );
    }
  }

  private resolveTheme(explicitTheme?: string): 'light' | 'dark' | 'high-contrast' {
    if (
      explicitTheme === 'light' ||
      explicitTheme === 'dark' ||
      explicitTheme === 'high-contrast'
    ) {
      return explicitTheme;
    }
    const cfgTheme = this.config.get<string>('workbench.colorTheme');
    if (cfgTheme === 'light' || cfgTheme === 'dark' || cfgTheme === 'high-contrast') {
      return cfgTheme;
    }
    const host = this.hostRoot;
    if (host) {
      const themedHost =
        typeof host.closest === 'function' ? host.closest('[data-cl-theme], [data-theme]') : null;
      const hostAttr =
        host.getAttribute?.('data-cl-theme') ??
        host.getAttribute?.('data-theme') ??
        themedHost?.getAttribute?.('data-cl-theme') ??
        themedHost?.getAttribute?.('data-theme');
      if (hostAttr === 'light' || hostAttr === 'dark' || hostAttr === 'high-contrast') {
        return hostAttr;
      }
      const docEl = host.ownerDocument?.documentElement;
      const docTheme =
        docEl?.getAttribute?.('data-cl-theme') ?? docEl?.getAttribute?.('data-theme');
      if (docTheme === 'light' || docTheme === 'dark' || docTheme === 'high-contrast') {
        return docTheme;
      }
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      const docTheme =
        document.documentElement.getAttribute('data-cl-theme') ??
        document.documentElement.getAttribute('data-theme');
      if (docTheme === 'light' || docTheme === 'dark' || docTheme === 'high-contrast') {
        return docTheme;
      }
    }
    return 'dark';
  }

  public syncTheme(theme?: string): void {
    const resolved = this.resolveTheme(theme);
    if (this.dialogEl) {
      this.dialogEl.setAttribute('data-cl-theme', resolved);
    }
    if (this.confirmDialogEl) {
      this.confirmDialogEl.setAttribute('data-cl-theme', resolved);
    }
  }

  private mountDialog(hostRoot: HTMLElement): void {
    this.dialogDisposables.clear();
    this.modalController?.dispose();
    this.modalController = null;
    this.dialogEl?.remove();
    const doc = hostRoot.ownerDocument ?? document;
    ensureSettingsStylesInjected(doc);
    const dialog = doc.createElement('dialog');
    dialog.className = 'codelab-dialog cl-settings-dialog';
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('data-cl-theme', this.resolveTheme());
    dialog.setAttribute('aria-labelledby', 'cl-settings-dialog-title');
    dialog.innerHTML = this.buildSurfaceInnerHtml('dialog');

    hostRoot.appendChild(dialog);
    this.dialogEl = dialog;

    const controller = new ModalDialogController(dialog, {
      onAfterClose: () => {
        dialog.returnValue = '';
      },
      onRestoreFocus: (previousFocus) => {
        if (
          previousFocus &&
          (typeof previousFocus.isConnected !== 'boolean' || previousFocus.isConnected) &&
          typeof previousFocus.focus === 'function'
        ) {
          try {
            previousFocus.focus();
            return true;
          } catch (err) {
            void err;
          }
        }
        const fallbackContainer = this.inlineRootEl ?? this.hostRoot;
        if (fallbackContainer) {
          const candidates = getFocusableElements(fallbackContainer).filter(
            (el) => el !== dialog && (typeof dialog.contains !== 'function' || !dialog.contains(el))
          );
          if (candidates.length > 0) {
            try {
              candidates[0].focus();
              return true;
            } catch (err) {
              void err;
            }
          }
          if (typeof fallbackContainer.focus === 'function') {
            try {
              fallbackContainer.focus();
              return true;
            } catch (err) {
              void err;
            }
          }
        }
        return false;
      }
    });
    this.modalController = controller;
    this.dialogDisposables.add(controller);

    this.bindSurfaceEvents(dialog, 'dialog', this.dialogDisposables);
  }

  public get isOpen(): boolean {
    if (this.modalController) {
      return this.modalController.isOpen;
    }
    return Boolean(this.dialogEl && (this.dialogEl.open || this.dialogEl.hasAttribute('open')));
  }

  public get isInlineMounted(): boolean {
    return Boolean(this.inlineRootEl && this.inlineRootEl.parentNode);
  }

  public open(options?: SettingsOpenOptions): void {
    if (options?.scope) {
      this.activeScope = options.scope;
    }
    if (options) {
      this.runtimeCallbacks = options;
    }
    if (!this.dialogEl) {
      const fallbackHost =
        this.hostRoot ?? (typeof document !== 'undefined' ? document.body : null);
      if (!fallbackHost) return;
      this.hostRoot = fallbackHost;
      this.mountDialog(fallbackHost);
    }
    if (!this.dialogEl || !this.modalController) return;
    this.syncTheme();
    this.renderScopes(this.dialogEl);
    this.renderCategories(this.dialogEl);
    this.renderItems(this.dialogEl, 'dialog');
    this.modalController.open({ initialFocus: '[data-role="settings-search"]' });
  }

  public close(): void {
    if (!this.dialogEl) return;
    if (this.modalController) {
      this.modalController.close();
      return;
    }
    if (typeof this.dialogEl.close === 'function' && this.dialogEl.open) {
      this.dialogEl.close();
    } else {
      this.dialogEl.removeAttribute('open');
    }
  }

  public mountInline(container: HTMLElement, options?: SettingsInlineMountOptions): void {
    this.unmountInline();
    if (options?.scope) {
      this.activeScope = options.scope;
    }
    this.inlineCallbacks = options;

    const doc = container.ownerDocument ?? document;
    ensureSettingsStylesInjected(doc);
    const root = doc.createElement('div');
    root.className = 'cl-settings-editor cl-settings-inline';
    root.setAttribute('data-role', 'settings-inline-root');
    root.innerHTML = this.buildSurfaceInnerHtml('inline');

    container.appendChild(root);
    this.inlineRootEl = root;

    this.bindSurfaceEvents(root, 'inline', this.inlineDisposables);
    this.renderScopes(root);
    this.renderCategories(root);
    this.renderItems(root, 'inline');
  }

  public unmountInline(): void {
    this.inlineDisposables.clear();
    this.inlineRootEl?.remove();
    this.inlineRootEl = null;
  }

  private renderAllActiveSurfaces(kind: 'all' | 'categories-and-items' | 'items'): void {
    const surfaces: Array<{ readonly root: HTMLElement; readonly mode: 'dialog' | 'inline' }> = [];
    if (this.dialogEl) surfaces.push({ root: this.dialogEl, mode: 'dialog' });
    if (this.inlineRootEl) surfaces.push({ root: this.inlineRootEl, mode: 'inline' });
    for (const { root, mode } of surfaces) {
      if (kind === 'all') {
        this.renderScopes(root);
        this.renderCategories(root);
        this.renderItems(root, mode);
      } else if (kind === 'categories-and-items') {
        this.renderCategories(root);
        this.renderItems(root, mode);
      } else {
        this.renderItems(root, mode);
      }
    }
  }

  private renderScopes(root: HTMLElement): void {
    const scopesEl = root.querySelector('[data-role="settings-scopes"]') as HTMLElement | null;
    if (!scopesEl) return;
    const doc = root.ownerDocument ?? document;
    const mode = scopesEl.getAttribute('data-settings-mode') === 'dialog' ? 'dialog' : 'inline';
    const panelId = `cl-settings-${mode}-panel`;
    const tabs: ReadonlyArray<{
      readonly id: SettingsScope;
      readonly label: string;
      readonly pathSuffix?: string;
      readonly title: string;
    }> = [
      { id: 'user', label: 'User', title: 'User settings' },
      {
        id: 'workspace',
        label: 'Workspace',
        pathSuffix: ' (.codelab/settings.json)',
        title: 'Workspace (.codelab/settings.json)'
      }
    ];
    let existing = Array.from(scopesEl.querySelectorAll('[data-settings-scope]')) as HTMLElement[];
    if (existing.length === 0) {
      for (const tab of tabs) {
        const btn = doc.createElement('button');
        btn.setAttribute('type', 'button');
        btn.setAttribute('role', 'tab');
        btn.id = `cl-settings-${mode}-scope-${tab.id}`;
        btn.className = 'cl-settings-scope-tab';
        btn.setAttribute('data-settings-scope', tab.id);
        btn.setAttribute('aria-controls', panelId);
        btn.setAttribute('title', tab.title);
        const labelSpan = doc.createElement('span');
        labelSpan.className = 'cl-settings-scope-tab__label';
        labelSpan.textContent = tab.label;
        btn.appendChild(labelSpan);
        if (tab.pathSuffix) {
          const pathSpan = doc.createElement('span');
          pathSpan.className = 'cl-settings-scope-tab__path';
          pathSpan.textContent = tab.pathSuffix;
          btn.appendChild(pathSpan);
        }
        scopesEl.appendChild(btn);
      }
      existing = Array.from(scopesEl.querySelectorAll('[data-settings-scope]')) as HTMLElement[];
    }
    for (const btn of existing) {
      const id = btn.getAttribute('data-settings-scope');
      const selected = this.activeScope === id;
      btn.setAttribute('tabindex', selected ? '0' : '-1');
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      btn.setAttribute('aria-controls', panelId);
    }
    const panelEl = root.querySelector('[data-role="settings-list"]') as HTMLElement | null;
    const activeTabEl = scopesEl.querySelector(
      `[data-settings-scope="${this.activeScope}"]`
    ) as HTMLElement | null;
    syncTablistAria({
      container: scopesEl,
      activeTab: activeTabEl,
      panel: panelEl,
      idPrefix: `cl-settings-${mode}-scope`
    });
  }

  private renderCategories(root: HTMLElement): void {
    const nav = root.querySelector('[data-role="settings-categories"]');
    if (!nav) return;
    const doc = root.ownerDocument ?? document;
    let existing = Array.from(nav.querySelectorAll('[data-settings-cat]'));
    if (existing.length === 0) {
      for (const cat of ALL_CATEGORIES) {
        const btn = doc.createElement('button');
        btn.setAttribute('type', 'button');
        btn.className = 'cl-settings-cat-btn';
        btn.setAttribute('data-settings-cat', cat);
        btn.textContent = cat;
        nav.appendChild(btn);
      }
      existing = Array.from(nav.querySelectorAll('[data-settings-cat]'));
    }
    for (const btn of existing) {
      const cat = btn.getAttribute('data-settings-cat');
      const selected = cat === this.activeCategory;
      btn.setAttribute('aria-current', selected ? 'true' : 'false');
    }

    let selectEl = nav.querySelector(
      '[data-role="settings-category-select"]'
    ) as HTMLSelectElement | null;
    if (!selectEl) {
      selectEl = doc.createElement('select') as HTMLSelectElement;
      selectEl.className = 'cl-ui-control cl-settings-category-select';
      selectEl.setAttribute('data-role', 'settings-category-select');
      selectEl.setAttribute('aria-label', 'Setting category');
      for (const cat of ALL_CATEGORIES) {
        const opt = doc.createElement('option');
        opt.setAttribute('value', cat);
        opt.textContent = cat;
        selectEl.appendChild(opt);
      }
      nav.appendChild(selectEl);
    }
    selectEl.value = this.activeCategory;
    for (const opt of Array.from(selectEl.querySelectorAll('option'))) {
      const isSelected = (opt.getAttribute('value') ?? '') === this.activeCategory;
      (opt as HTMLOptionElement).selected = isSelected;
      if (isSelected) {
        opt.setAttribute('selected', '');
      } else {
        opt.removeAttribute('selected');
      }
    }
  }

  private getSelectOptions(desc: SettingDescriptor): Array<{ value: string; label: string }> {
    if (desc.key === 'workbench.colorTheme' && this.options.themes) {
      const registeredThemes = this.options.themes.getThemes();
      if (registeredThemes.length > 0) {
        return registeredThemes.map((theme) => ({
          value: theme.id,
          label: desc.enumLabels?.[theme.id] || theme.label || theme.id
        }));
      }
    }
    if (desc.schema.enum && desc.schema.enum.length > 0) {
      return desc.schema.enum.map((opt) => {
        const str = String(opt);
        return { value: str, label: desc.enumLabels?.[str] ?? str };
      });
    }
    return [];
  }

  private createControlElement(
    doc: Document,
    desc: SettingDescriptor,
    currentVal: unknown,
    ids: SettingElementIds
  ): HTMLElement {
    let control: HTMLElement;
    const selectOptions = this.getSelectOptions(desc);
    if (selectOptions.length > 0) {
      const select = doc.createElement('select');
      select.className = 'cl-ui-control';
      select.setAttribute('data-setting-key', desc.key);
      select.setAttribute('id', ids.controlId);
      select.setAttribute('aria-describedby', ids.descId);
      for (const opt of selectOptions) {
        const optionEl = doc.createElement('option');
        optionEl.setAttribute('value', opt.value);
        optionEl.textContent = opt.label;
        select.appendChild(optionEl);
      }
      control = select;
    } else if (desc.schema.type === 'boolean') {
      const input = doc.createElement('input');
      input.setAttribute('type', 'checkbox');
      input.className = 'cl-ui-checkbox';
      input.setAttribute('data-setting-key', desc.key);
      input.setAttribute('id', ids.controlId);
      input.setAttribute('aria-describedby', ids.descId);
      control = input;
    } else if (desc.schema.type === 'integer' || desc.schema.type === 'number') {
      const input = doc.createElement('input');
      input.setAttribute('type', 'number');
      input.className = 'cl-ui-control cl-ui-control--num';
      input.setAttribute('data-setting-key', desc.key);
      input.setAttribute('id', ids.controlId);
      input.setAttribute('aria-describedby', ids.descId);
      if (desc.schema.minimum !== undefined) {
        input.setAttribute('min', String(desc.schema.minimum));
      }
      if (desc.schema.maximum !== undefined) {
        input.setAttribute('max', String(desc.schema.maximum));
      }
      control = input;
    } else if (desc.schema.type === 'array') {
      const input = doc.createElement('input');
      input.setAttribute('type', 'text');
      input.className = 'cl-ui-control cl-ui-control--array';
      input.setAttribute('data-setting-key', desc.key);
      input.setAttribute('id', ids.controlId);
      input.setAttribute('aria-describedby', ids.descId);
      control = input;
    } else {
      const input = doc.createElement('input');
      input.setAttribute('type', 'text');
      input.className = 'cl-ui-control cl-ui-control--text';
      input.setAttribute('data-setting-key', desc.key);
      input.setAttribute('id', ids.controlId);
      input.setAttribute('aria-describedby', ids.descId);
      control = input;
    }

    this.syncControlValue(control, desc, currentVal);
    return control;
  }

  private syncControlValue(
    control: HTMLElement,
    desc: SettingDescriptor,
    currentVal: unknown
  ): void {
    const selectOptions = this.getSelectOptions(desc);
    if (selectOptions.length > 0) {
      const doc = control.ownerDocument ?? document;
      const existingOpts = Array.from(control.querySelectorAll('option'));
      const needsRebuild =
        existingOpts.length !== selectOptions.length ||
        selectOptions.some(
          (opt, idx) =>
            (existingOpts[idx]?.getAttribute('value') ?? '') !== opt.value ||
            existingOpts[idx]?.textContent !== opt.label
        );
      if (needsRebuild) {
        for (const el of existingOpts) {
          el.remove();
        }
        for (const opt of selectOptions) {
          const optionEl = doc.createElement('option');
          optionEl.setAttribute('value', opt.value);
          optionEl.textContent = opt.label;
          control.appendChild(optionEl);
        }
      }
      const str = String(currentVal ?? '');
      (control as HTMLSelectElement).value = str;
      const options = Array.from(control.querySelectorAll('option'));
      for (const opt of options) {
        const isSelected = (opt.getAttribute('value') ?? '') === str;
        (opt as HTMLOptionElement).selected = isSelected;
        if (isSelected) {
          opt.setAttribute('selected', '');
        } else {
          opt.removeAttribute('selected');
        }
      }
      return;
    }
    if (desc.schema.type === 'boolean') {
      const isChecked = Boolean(currentVal);
      (control as HTMLInputElement).checked = isChecked;
      if (isChecked) {
        control.setAttribute('checked', '');
      } else {
        control.removeAttribute('checked');
      }
      return;
    }
    const nextStr =
      desc.schema.type === 'array'
        ? Array.isArray(currentVal)
          ? currentVal.join(', ')
          : ''
        : String(currentVal ?? '');
    control.setAttribute('value', nextStr);
    (control as HTMLInputElement).value = nextStr;
  }

  private createSettingRow(
    doc: Document,
    desc: SettingDescriptor,
    displayedVal: unknown,
    ids: SettingElementIds
  ): HTMLElement {
    const row = doc.createElement('div');
    row.className = 'cl-setting-item';
    row.setAttribute('data-setting-row', desc.key);

    const top = doc.createElement('div');
    top.className = 'cl-setting-item__top';

    const heading = doc.createElement('div');
    heading.className = 'cl-setting-item__heading';

    const titleLabel = doc.createElement('label');
    titleLabel.className = 'cl-setting-item__title';
    titleLabel.setAttribute('for', ids.controlId);
    titleLabel.setAttribute('title', `Setting key: ${desc.key}`);
    titleLabel.textContent = desc.title;
    heading.appendChild(titleLabel);

    top.appendChild(heading);
    row.appendChild(top);

    const descEl = doc.createElement('div');
    descEl.className = 'cl-setting-item__desc';
    descEl.setAttribute('id', ids.descId);
    descEl.textContent = desc.description;
    row.appendChild(descEl);

    const controlWrap = doc.createElement('div');
    controlWrap.className = 'cl-setting-item__control';
    controlWrap.appendChild(this.createControlElement(doc, desc, displayedVal, ids));
    row.appendChild(controlWrap);

    const errorEl = doc.createElement('div');
    errorEl.className = 'cl-setting-item__error';
    errorEl.setAttribute('id', ids.errorId);
    errorEl.setAttribute('role', 'alert');
    errorEl.setAttribute('data-role', 'setting-error');
    errorEl.setAttribute('hidden', '');
    row.appendChild(errorEl);

    return row;
  }

  private updateSettingRow(
    doc: Document,
    row: HTMLElement,
    desc: SettingDescriptor,
    ids: SettingElementIds
  ): void {
    const insp = this.config.inspect(desc.key);
    const displayedVal =
      this.activeScope === 'workspace'
        ? insp.workspaceValue !== undefined
          ? insp.workspaceValue
          : insp.effectiveValue
        : insp.effectiveValue;
    const canReset =
      this.activeScope === 'workspace'
        ? insp.workspaceValue !== undefined
        : insp.effectiveSource !== 'default' || insp.userValue !== undefined;
    const badgeLabel =
      this.activeScope === 'workspace'
        ? insp.workspaceValue !== undefined
          ? 'workspace'
          : ''
        : insp.effectiveSource !== 'default'
          ? insp.effectiveSource
          : '';
    const hasWorkspaceOverrideNotice =
      this.activeScope === 'user' && insp.workspaceValue !== undefined;

    row.classList.toggle('cl-setting-item--modified', canReset);

    const heading = row.querySelector('.cl-setting-item__heading');
    if (heading) {
      let badgeEl = heading.querySelector('[data-role="setting-badge"]');
      if (badgeLabel) {
        if (!badgeEl) {
          badgeEl = doc.createElement('span');
          badgeEl.className = 'cl-setting-badge';
          badgeEl.setAttribute('data-role', 'setting-badge');
          const wsNotice = heading.querySelector('[data-role="setting-workspace-override"]');
          heading.insertBefore(badgeEl, wsNotice);
        }
        badgeEl.textContent = badgeLabel;
      } else if (badgeEl) {
        badgeEl.remove();
      }

      let wsNoticeEl = heading.querySelector('[data-role="setting-workspace-override"]');
      if (hasWorkspaceOverrideNotice) {
        if (!wsNoticeEl) {
          wsNoticeEl = doc.createElement('span');
          wsNoticeEl.className = 'cl-setting-badge';
          wsNoticeEl.setAttribute('data-role', 'setting-workspace-override');
          wsNoticeEl.setAttribute('title', 'Overridden in .codelab/settings.json');
          wsNoticeEl.textContent = 'Modified in Workspace';
          heading.appendChild(wsNoticeEl);
        }
      } else if (wsNoticeEl) {
        wsNoticeEl.remove();
      }
    }

    const controlEl = row.querySelector('[data-setting-key]') as HTMLElement | null;
    const topEl = row.querySelector('.cl-setting-item__top');
    if (topEl) {
      let resetBtn = topEl.querySelector('[data-reset-key]') as HTMLElement | null;
      if (canReset) {
        if (!resetBtn) {
          resetBtn = doc.createElement('button');
          resetBtn.setAttribute('type', 'button');
          resetBtn.className = 'codelab-btn cl-ui-btn';
          resetBtn.setAttribute('data-reset-key', desc.key);
          resetBtn.setAttribute('aria-label', `Reset ${desc.title} to default`);
          resetBtn.setAttribute('title', `Reset to Default (${JSON.stringify(desc.defaultValue)})`);
          resetBtn.textContent = 'Reset';
          topEl.appendChild(resetBtn);
        }
      } else if (resetBtn) {
        const hadFocus = doc.activeElement === resetBtn;
        resetBtn.remove();
        if (hadFocus && controlEl && typeof controlEl.focus === 'function') {
          controlEl.focus();
        }
      }
    }

    const errorMsg = this.validationErrors.get(desc.key);
    const errorEl = row.querySelector('[data-role="setting-error"]') as HTMLElement | null;
    if (controlEl) {
      if (!errorMsg) {
        this.syncControlValue(controlEl, desc, displayedVal);
      }
      if (errorMsg) {
        controlEl.setAttribute('aria-invalid', 'true');
        controlEl.setAttribute('aria-describedby', `${ids.descId} ${ids.errorId}`);
      } else {
        controlEl.removeAttribute('aria-invalid');
        controlEl.setAttribute('aria-describedby', ids.descId);
      }
    }
    if (errorEl) {
      if (errorMsg) {
        errorEl.textContent = errorMsg;
        errorEl.removeAttribute('hidden');
      } else {
        errorEl.textContent = '';
        errorEl.setAttribute('hidden', '');
      }
    }
  }

  private renderItems(root: HTMLElement, mode: 'dialog' | 'inline'): void {
    const listEl = root.querySelector('[data-role="settings-list"]');
    if (!listEl) return;
    const doc = root.ownerDocument ?? document;
    const descriptors = this.config.getDescriptors().filter((d) => {
      if (this.activeCategory !== 'All' && d.category !== this.activeCategory) return false;
      if (!this.searchQuery) return true;
      const hay = `${d.key} ${d.title} ${d.description} ${d.category}`.toLowerCase();
      return hay.includes(this.searchQuery);
    });

    const statusEl = root.querySelector('[data-role="settings-status"]');
    if (statusEl) {
      const statusText =
        descriptors.length === 0
          ? 'No matching settings found.'
          : descriptors.length === 1
            ? '1 setting found.'
            : `${descriptors.length} settings found.`;
      if (statusEl.textContent !== statusText) {
        statusEl.textContent = statusText;
      }
    }

    const existingRows = new Map<string, HTMLElement>();
    for (const row of Array.from(listEl.querySelectorAll('[data-setting-row]'))) {
      const key = row.getAttribute('data-setting-row');
      if (key) existingRows.set(key, row as HTMLElement);
    }

    const existingHeadings = new Map<string, HTMLElement>();
    for (const h of Array.from(listEl.querySelectorAll('[data-role="settings-group-heading"]'))) {
      const cat = h.getAttribute('data-settings-group-cat') || h.textContent || '';
      if (cat) existingHeadings.set(cat, h as HTMLElement);
    }

    if (descriptors.length === 0) {
      for (const row of existingRows.values()) {
        row.remove();
      }
      for (const h of existingHeadings.values()) {
        h.remove();
      }
      let emptyEl = listEl.querySelector('.cl-settings-empty');
      if (!emptyEl) {
        emptyEl = doc.createElement('div');
        emptyEl.className = 'cl-settings-empty';
        emptyEl.textContent = 'No matching settings found.';
        listEl.appendChild(emptyEl);
      }
      return;
    }

    const emptyEl = listEl.querySelector('.cl-settings-empty');
    if (emptyEl) emptyEl.remove();

    const activeKeys = new Set(descriptors.map((d) => d.key));
    for (const [key, row] of existingRows) {
      if (!activeKeys.has(key)) {
        row.remove();
        existingRows.delete(key);
      }
    }

    const showCategoryGroups = this.activeCategory === 'All';
    const activeCategories = new Set<string>();
    const desiredNodes: HTMLElement[] = [];
    let lastCategory: string | null = null;

    for (const desc of descriptors) {
      if (showCategoryGroups && desc.category !== lastCategory) {
        lastCategory = desc.category;
        activeCategories.add(desc.category);
        let groupEl = existingHeadings.get(desc.category);
        if (!groupEl) {
          groupEl = doc.createElement('div');
          groupEl.className = 'cl-settings-group-heading';
          groupEl.setAttribute('data-role', 'settings-group-heading');
          groupEl.setAttribute('data-settings-group-cat', desc.category);
          groupEl.textContent = desc.category;
          existingHeadings.set(desc.category, groupEl);
        }
        desiredNodes.push(groupEl);
      }
      const ids = makeSettingElementIds(mode, desc.key);
      let row = existingRows.get(desc.key);
      if (!row) {
        const insp = this.config.inspect(desc.key);
        const displayedVal =
          this.activeScope === 'workspace'
            ? insp.workspaceValue !== undefined
              ? insp.workspaceValue
              : insp.effectiveValue
            : insp.effectiveValue;
        row = this.createSettingRow(doc, desc, displayedVal, ids);
        existingRows.set(desc.key, row);
      }
      this.updateSettingRow(doc, row, desc, ids);
      desiredNodes.push(row);
    }

    for (const [cat, h] of existingHeadings) {
      if (!activeCategories.has(cat)) {
        h.remove();
      }
    }

    for (let i = 0; i < desiredNodes.length; i++) {
      const node = desiredNodes[i]!;
      const currentAtIndex = listEl.children[i] ?? null;
      if (currentAtIndex !== node) {
        listEl.insertBefore(node, currentAtIndex);
      }
    }
  }

  public dispose(): void {
    this.closeConfirmDialog(false);
    this.close();
    this.unmountInline();
    this.modalController?.dispose();
    this.modalController = null;
    this.confirmDisposables.dispose();
    this.dialogDisposables.dispose();
    this.inlineDisposables.dispose();
    this.dialogEl?.remove();
    this.dialogEl = null;
    this.hostRoot = null;
  }
}
