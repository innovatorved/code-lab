import { DisposableStore, type IDisposable } from '@code-lab/core';
import type { IConfigurationService, SettingCategory, SettingDescriptor } from '@code-lab/settings';
import { escapeHtml } from './html';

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
  readonly scope?: SettingsScope;
  readonly onOpenSettingsJson?: () => void;
  readonly onOpenJson?: () => void;
  readonly onExportSettings?: (json: string) => void;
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
  border: 1px solid var(--cl-input-border, var(--cl-border, #27272a));
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  color: var(--cl-fg, #f4f4f5);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-sm);
  outline: none;
  transition: border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-settings-search::placeholder {
  color: var(--cl-fg-faint, var(--cl-fg-muted, #8e8e97));
}

.cl-settings-search:hover {
  border-color: var(--cl-border-strong, #3a3a3e);
}

.cl-settings-search:focus {
  border-color: var(--cl-focus-border, #a1a1aa);
}

.cl-settings-search:focus-visible {
  outline: 2px solid var(--cl-accent, #f4f4f5);
  outline-offset: 2px;
}

.cl-settings-scopes {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
}

.cl-settings-scope-tab {
  flex: none;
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
  outline: 2px solid var(--cl-accent, #f4f4f5);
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
  outline: 2px solid var(--cl-accent, #f4f4f5);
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

.cl-ui-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--cl-radius-md, 6px);
  border: 1px solid var(--cl-input-border, var(--cl-border, #27272a));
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
  border-color: var(--cl-border-strong, #3a3a3e);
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
  outline: 2px solid var(--cl-accent, #f4f4f5);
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
  border: 1px solid var(--cl-input-border, var(--cl-border, #27272a));
  background: var(--cl-input-bg, var(--cl-bg, #0f0f10));
  color: var(--cl-fg, #f4f4f5);
  font-family: var(--cl-ui-sans);
  font-size: var(--cl-ui-text-sm);
  outline: none;
  transition: border-color var(--cl-ui-dur-fast) var(--cl-ui-ease);
}

.cl-ui-control:hover {
  border-color: var(--cl-border-strong, #3a3a3e);
}

.cl-ui-control:focus {
  border-color: var(--cl-focus-border, #a1a1aa);
}

.cl-ui-control:focus-visible {
  outline: 2px solid var(--cl-accent, #f4f4f5);
  outline-offset: 2px;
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
  width: 16px;
  height: 16px;
  accent-color: var(--cl-accent, #f4f4f5);
  cursor: pointer;
}

.cl-ui-checkbox:focus-visible {
  outline: 2px solid var(--cl-accent, #f4f4f5);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .cl-settings-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .cl-settings-categories {
    flex-direction: row;
    border-right: none;
    border-bottom: 1px solid var(--cl-border, #27272a);
    overflow-x: auto;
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

export class SettingsDialogController implements IDisposable {
  private readonly dialogDisposables = new DisposableStore();
  private readonly inlineDisposables = new DisposableStore();
  private readonly confirmDisposables = new DisposableStore();
  private readonly config: IConfigurationService;
  private readonly options: SettingsDialogOptions;
  private hostRoot: HTMLElement | null = null;
  private dialogEl: HTMLDialogElement | null = null;
  private inlineRootEl: HTMLElement | null = null;
  private confirmDialogEl: HTMLDialogElement | null = null;
  private confirmReturnFocusEl: HTMLElement | null = null;
  private runtimeCallbacks: SettingsOpenOptions | undefined;
  private inlineCallbacks: SettingsInlineMountOptions | undefined;
  private activeScope: SettingsScope;
  private activeCategory: 'All' | SettingCategory = 'All';
  private searchQuery = '';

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
    const bodyModeClass = mode === 'dialog' ? 'cl-settings-body--dialog' : 'cl-settings-body--inline';
    const closeBtnHtml =
      mode === 'dialog'
        ? `<button type="button" class="codelab-btn cl-ui-btn" data-settings-action="close" aria-label="Close Settings">✕</button>`
        : '';

    return (
      `<div class="cl-settings-header">` +
      `<h2 id="${titleId}" class="cl-settings-title">Settings</h2>` +
      `<div class="cl-settings-actions">` +
      `<button type="button" class="codelab-btn cl-ui-btn" data-settings-action="open-json" aria-label="Open Settings (JSON)" title="Open .codelab/settings.json">Open Settings (JSON)</button>` +
      `<button type="button" class="codelab-btn cl-ui-btn" data-settings-action="export" title="Export Settings JSON">Export</button>` +
      `<span class="cl-settings-actions__sep" aria-hidden="true"></span>` +
      `<button type="button" class="codelab-btn cl-ui-btn cl-ui-btn--danger-subtle" data-settings-action="reset-all" aria-label="Reset All Settings" title="Reset all settings to defaults">Reset All Settings</button>` +
      closeBtnHtml +
      `</div>` +
      `</div>` +
      `<div class="cl-settings-toolbar">` +
      `<input type="search" class="cl-settings-search" data-role="settings-search" aria-label="Search settings" value="${escapeHtml(this.searchQuery)}" placeholder="Search settings…" />` +
      `<div role="tablist" aria-label="Settings scope" class="cl-settings-scopes" data-role="settings-scopes"></div>` +
      `</div>` +
      `<div class="cl-settings-body ${bodyModeClass}">` +
      `<nav class="cl-settings-categories" data-role="settings-categories" aria-label="Setting categories"></nav>` +
      `<div class="cl-settings-list" data-role="settings-list"></div>` +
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

  private openResetAllConfirmDialog(mode: 'dialog' | 'inline', triggerEl: HTMLElement | null): void {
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
    const doc = surface?.ownerDocument ?? this.hostRoot?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    const host = this.hostRoot ?? surface?.parentElement ?? doc.body;
    if (!host) return;

    this.confirmReturnFocusEl = triggerEl;
    const dlg = doc.createElement('dialog') as HTMLDialogElement;
    dlg.className = 'codelab-dialog';
    dlg.setAttribute('closedby', 'any');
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
    const cancelBtn = dlg.querySelector('#cl-settings-reset-cancel-btn') as HTMLButtonElement | null;
    const confirmBtn = dlg.querySelector('#cl-settings-reset-confirm-btn') as HTMLButtonElement | null;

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
    const searchInput = surfaceEl.querySelector('[data-role="settings-search"]') as HTMLInputElement | null;
    if (searchInput) {
      const onInput = (): void => {
        this.searchQuery = searchInput.value.trim().toLowerCase();
        this.renderAllActiveSurfaces('items');
      };
      searchInput.addEventListener('input', onInput);
      store.addFn(() => searchInput.removeEventListener('input', onInput));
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
      const key = el.getAttribute('data-setting-key');
      if (!key) return;
      const desc = this.config.getDescriptors().find((d) => d.key === key);
      if (!desc) return;

      let nextValue: unknown;
      let hasValidValue = true;

      if (desc.schema.type === 'boolean' && el.getAttribute('type') === 'checkbox') {
        nextValue = Boolean((el as HTMLInputElement).checked);
      } else if (desc.schema.type === 'integer' || desc.schema.type === 'number') {
        const num = Number(el.value);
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
        if (this.activeScope === 'workspace') {
          applied = this.config.setWorkspaceSetting(key, nextValue);
          if (applied) {
            this.notifyWorkspaceMutated(mode);
          }
        } else {
          const hadWorkspaceOverride = this.config.inspect(key).workspaceValue !== undefined;
          applied = this.config.setUserSetting(key, nextValue);
          if (applied && hadWorkspaceOverride) {
            this.config.setWorkspaceSetting(key, nextValue);
            this.notifyWorkspaceMutated(mode);
          }
        }
      }
      if (!applied) {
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
        if ('setCustomValidity' in el && typeof (el as HTMLInputElement).setCustomValidity === 'function') {
          (el as HTMLInputElement).setCustomValidity(rangeHint);
          if (typeof (el as HTMLInputElement).reportValidity === 'function') {
            (el as HTMLInputElement).reportValidity();
          }
          (el as HTMLInputElement).setCustomValidity('');
        }
      }
      this.renderAllActiveSurfaces('items');
    };
    surfaceEl.addEventListener('change', onChange);
    store.addFn(() => surfaceEl.removeEventListener('change', onChange));

    store.add(
      this.config.onDidChangeConfiguration(() => {
        if (mode === 'dialog' && this.isOpen && this.dialogEl) {
          this.renderItems(this.dialogEl);
        } else if (mode === 'inline' && this.isInlineMounted && this.inlineRootEl) {
          this.renderItems(this.inlineRootEl);
        }
      })
    );
  }

  private mountDialog(hostRoot: HTMLElement): void {
    this.dialogDisposables.clear();
    this.dialogEl?.remove();
    const doc = hostRoot.ownerDocument ?? document;
    ensureSettingsStylesInjected(doc);
    const dialog = doc.createElement('dialog');
    dialog.className = 'codelab-dialog cl-settings-dialog';
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-labelledby', 'cl-settings-dialog-title');
    dialog.innerHTML = this.buildSurfaceInnerHtml('dialog');

    hostRoot.appendChild(dialog);
    this.dialogEl = dialog;

    const onClose = (): void => {
      dialog.returnValue = '';
    };
    dialog.addEventListener('close', onClose);
    this.dialogDisposables.addFn(() => dialog.removeEventListener('close', onClose));

    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      const onBackdropClick = (evt: MouseEvent): void => {
        if (evt.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const outside =
          evt.clientX < rect.left ||
          evt.clientX > rect.right ||
          evt.clientY < rect.top ||
          evt.clientY > rect.bottom;
        if (outside) dialog.close();
      };
      dialog.addEventListener('click', onBackdropClick);
      this.dialogDisposables.addFn(() => dialog.removeEventListener('click', onBackdropClick));
    }

    this.bindSurfaceEvents(dialog, 'dialog', this.dialogDisposables);
  }

  public get isOpen(): boolean {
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
    if (!this.dialogEl) return;
    this.renderScopes(this.dialogEl);
    this.renderCategories(this.dialogEl);
    this.renderItems(this.dialogEl);
    if (typeof this.dialogEl.showModal === 'function') {
      if (!this.dialogEl.open) this.dialogEl.showModal();
    } else {
      this.dialogEl.setAttribute('open', '');
    }
    const searchInput = this.dialogEl.querySelector('[data-role="settings-search"]') as HTMLInputElement | null;
    searchInput?.focus();
  }

  public close(): void {
    if (!this.dialogEl) return;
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
    this.renderItems(root);
  }

  public unmountInline(): void {
    this.inlineDisposables.clear();
    this.inlineRootEl?.remove();
    this.inlineRootEl = null;
  }

  private renderAllActiveSurfaces(kind: 'all' | 'categories-and-items' | 'items'): void {
    const surfaces: HTMLElement[] = [];
    if (this.dialogEl) surfaces.push(this.dialogEl);
    if (this.inlineRootEl) surfaces.push(this.inlineRootEl);
    for (const root of surfaces) {
      if (kind === 'all') {
        this.renderScopes(root);
        this.renderCategories(root);
        this.renderItems(root);
      } else if (kind === 'categories-and-items') {
        this.renderCategories(root);
        this.renderItems(root);
      } else {
        this.renderItems(root);
      }
    }
  }

  private renderScopes(root: HTMLElement): void {
    const scopesEl = root.querySelector('[data-role="settings-scopes"]');
    if (!scopesEl) return;
    const tabs: ReadonlyArray<{ readonly id: SettingsScope; readonly label: string }> = [
      { id: 'user', label: 'User' },
      { id: 'workspace', label: 'Workspace (.codelab/settings.json)' }
    ];
    scopesEl.innerHTML = tabs
      .map((tab) => {
        const selected = this.activeScope === tab.id;
        return (
          `<button type="button" role="tab" class="cl-settings-scope-tab" data-settings-scope="${tab.id}" aria-selected="${selected ? 'true' : 'false'}">` +
          `${escapeHtml(tab.label)}` +
          `</button>`
        );
      })
      .join('');
  }

  private renderCategories(root: HTMLElement): void {
    const nav = root.querySelector('[data-role="settings-categories"]');
    if (!nav) return;
    nav.innerHTML = ALL_CATEGORIES.map((cat) => {
      const selected = cat === this.activeCategory;
      return (
        `<button type="button" class="cl-settings-cat-btn" data-settings-cat="${cat}" aria-current="${selected ? 'true' : 'false'}">` +
        `${escapeHtml(cat)}` +
        `</button>`
      );
    }).join('');
  }

  private renderControl(desc: SettingDescriptor, currentVal: unknown): string {
    const keyAttr = escapeHtml(desc.key);
    if (desc.schema.enum && desc.schema.enum.length > 0) {
      const opts = desc.schema.enum
        .map((opt) => {
          const str = String(opt);
          const sel = String(currentVal) === str ? ' selected' : '';
          return `<option value="${escapeHtml(str)}"${sel}>${escapeHtml(str)}</option>`;
        })
        .join('');
      return `<select class="cl-ui-control" data-setting-key="${keyAttr}" aria-label="${escapeHtml(desc.title)}">${opts}</select>`;
    }
    if (desc.schema.type === 'boolean') {
      const checked = Boolean(currentVal) ? ' checked' : '';
      return `<input type="checkbox" class="cl-ui-checkbox" data-setting-key="${keyAttr}" aria-label="${escapeHtml(desc.title)}"${checked} />`;
    }
    if (desc.schema.type === 'integer' || desc.schema.type === 'number') {
      const min = desc.schema.minimum !== undefined ? ` min="${desc.schema.minimum}"` : '';
      const max = desc.schema.maximum !== undefined ? ` max="${desc.schema.maximum}"` : '';
      return `<input type="number" class="cl-ui-control cl-ui-control--num" data-setting-key="${keyAttr}" aria-label="${escapeHtml(desc.title)}" value="${escapeHtml(String(currentVal ?? ''))}"${min}${max} />`;
    }
    if (desc.schema.type === 'array') {
      const joined = Array.isArray(currentVal) ? currentVal.join(', ') : '';
      return `<input type="text" class="cl-ui-control cl-ui-control--array" data-setting-key="${keyAttr}" aria-label="${escapeHtml(desc.title)}" value="${escapeHtml(joined)}" />`;
    }
    return `<input type="text" class="cl-ui-control cl-ui-control--text" data-setting-key="${keyAttr}" aria-label="${escapeHtml(desc.title)}" value="${escapeHtml(String(currentVal ?? ''))}" />`;
  }

  private renderItems(root: HTMLElement): void {
    const listEl = root.querySelector('[data-role="settings-list"]');
    if (!listEl) return;
    const descriptors = this.config.getDescriptors().filter((d) => {
      if (this.activeCategory !== 'All' && d.category !== this.activeCategory) return false;
      if (!this.searchQuery) return true;
      const hay = `${d.key} ${d.title} ${d.description} ${d.category}`.toLowerCase();
      return hay.includes(this.searchQuery);
    });

    if (descriptors.length === 0) {
      listEl.innerHTML = `<div class="cl-settings-empty">No matching settings found.</div>`;
      return;
    }

    listEl.innerHTML = descriptors
      .map((desc) => {
        const insp = this.config.inspect(desc.key);
        const displayedVal =
          this.activeScope === 'workspace'
            ? (insp.workspaceValue !== undefined ? insp.workspaceValue : insp.effectiveValue)
            : insp.effectiveValue;
        const canReset =
          this.activeScope === 'workspace'
            ? insp.workspaceValue !== undefined
            : insp.effectiveSource !== 'default' || insp.userValue !== undefined;
        const badgeLabel =
          this.activeScope === 'workspace'
            ? (insp.workspaceValue !== undefined ? 'workspace' : '')
            : (insp.effectiveSource !== 'default' ? insp.effectiveSource : '');

        const hasWorkspaceOverrideNotice =
          this.activeScope === 'user' && insp.workspaceValue !== undefined;

        const modClass = canReset ? ' cl-setting-item--modified' : '';

        return (
          `<div class="cl-setting-item${modClass}" data-setting-row="${escapeHtml(desc.key)}">` +
          `<div class="cl-setting-item__top">` +
          `<div class="cl-setting-item__heading">` +
          `<span class="cl-setting-item__cat">${escapeHtml(desc.category)}:</span>` +
          `<strong class="cl-setting-item__title">${escapeHtml(desc.title)}</strong>` +
          `<code class="cl-setting-item__key">${escapeHtml(desc.key)}</code>` +
          (badgeLabel
            ? `<span class="cl-setting-badge" data-role="setting-badge">${escapeHtml(badgeLabel)}</span>`
            : '') +
          (hasWorkspaceOverrideNotice
            ? `<span class="cl-setting-badge" data-role="setting-workspace-override" title="Overridden in .codelab/settings.json">Modified in Workspace</span>`
            : '') +
          `</div>` +
          (canReset
            ? `<button type="button" class="codelab-btn cl-ui-btn" data-reset-key="${escapeHtml(desc.key)}" title="Reset to Default (${escapeHtml(JSON.stringify(desc.defaultValue))})">Reset</button>`
            : '') +
          `</div>` +
          `<div class="cl-setting-item__desc">${escapeHtml(desc.description)}</div>` +
          `<div class="cl-setting-item__control">` +
          this.renderControl(desc, displayedVal) +
          `</div>` +
          `</div>`
        );
      })
      .join('');
  }

  public dispose(): void {
    this.closeConfirmDialog(false);
    this.close();
    this.unmountInline();
    this.confirmDisposables.dispose();
    this.dialogDisposables.dispose();
    this.inlineDisposables.dispose();
    this.dialogEl?.remove();
    this.dialogEl = null;
    this.hostRoot = null;
  }
}
