/**
 * @innovatorved/code-lab — Inline Monaco Side-by-Side Diff Editor & Fallback Unified Diff
 */

import { escapeHtml } from '../html';
import { CL_ICONS } from './icons';
import {
  getMonacoLanguageForFile,
  getMonacoThemeName,
  type MonacoNamespaceLike
} from './intellisense';

export interface DiffMonacoDisposableLike {
  dispose: () => void;
}

export interface DiffMonacoTextModelLike {
  getValue: () => string;
  setValue?: (value: string) => void;
  onDidChangeContent: (cb: () => void) => DiffMonacoDisposableLike | void;
  dispose: () => void;
}

export interface DiffMonacoLineChangeLike {
  originalStartLineNumber: number;
  originalEndLineNumber: number;
  modifiedStartLineNumber: number;
  modifiedEndLineNumber: number;
}

export interface DiffMonacoModifiedEditorLike {
  getPosition?: () => { lineNumber: number; column?: number } | null;
  setPosition?: (pos: { lineNumber: number; column: number }) => void;
  revealLineInCenter?: (lineNumber: number) => void;
  focus?: () => void;
}

export interface DiffMonacoEditorLike {
  setModel: (model: {
    original: DiffMonacoTextModelLike;
    modified: DiffMonacoTextModelLike;
  }) => void;
  updateOptions?: (options: Record<string, unknown>) => void;
  goToDiff?: (target: 'previous' | 'next') => void;
  getLineChanges?: () => DiffMonacoLineChangeLike[] | null;
  getModifiedEditor?: () => DiffMonacoModifiedEditorLike | null;
  dispose: () => void;
}

export interface DiffMonacoNamespaceLike extends MonacoNamespaceLike {
  editor?: NonNullable<MonacoNamespaceLike['editor']> & {
    createDiffEditor?: (
      container: HTMLElement,
      options: Record<string, unknown>
    ) => DiffMonacoEditorLike;
    createModel?: (value: string, language?: string) => DiffMonacoTextModelLike;
  };
}

export interface DiffWorkbenchModelLike {
  getValue?: () => string;
  setValue: (value: string) => void;
}

export interface DiffWorkbenchHost {
  container?: ParentNode | null;
  monaco?: DiffMonacoNamespaceLike | null;
  theme?: string;
  lang?: string;
  _editorFontSize?: number | string;
  activeFile?: string;
  files: Record<string, string>;
  starterFiles?: Record<string, string>;
  solutionFiles?: Record<string, string>;
  models?: Map<string, DiffWorkbenchModelLike>;
  shell?: { vfs?: { writeFileSync?: (path: string, content: string) => void } } | null;
  logger?: { debug?: (msg: string, err?: unknown) => void } | null;
  _resolvedTheme?: () => string;
  _getBaseFilesForModeAndLang?: (
    mode: 'guided' | 'sandbox',
    lang?: string
  ) => Record<string, string>;
  showDiffModalFallback?: (file: string, target: 'starter' | 'solution') => void;
  setFile?: (file: string, content: string) => void;
  openFile?: (file: string) => void;
  applyReferenceSolution?: (targetFile?: string | null) => void | boolean;
  _saveState?: () => void;
  _markDirty?: (file: string) => void;
  _refreshGitDecorations?: () => void;
  _syncActiveFileToView?: () => void;
  _openConfirmDialog?: (options: {
    title: string;
    description: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    idPrefix?: string;
    triggerEl?: HTMLElement | null;
    restoreFocusOnConfirm?: boolean;
    focusAfterConfirm?: () => void;
    onConfirm: () => void | Promise<void>;
  }) => void;
}

interface WindowWithMonaco {
  monaco?: DiffMonacoNamespaceLike | null;
}

function getGlobalMonaco(): DiffMonacoNamespaceLike | null {
  return typeof window !== 'undefined'
    ? ((window as unknown as WindowWithMonaco).monaco ?? null)
    : null;
}

export interface DiffComputeResult {
  hunks: Array<{
    type: 'context' | 'add' | 'del';
    text: string;
    oldLine: number | null;
    newLine: number | null;
  }>;
  added: number;
  removed: number;
}

export const DIFF_SIDE_BY_SIDE_STORAGE_KEY = 'codelab:diff:renderSideBySide';

let _fallbackRenderSideBySide = true;

export function getDiffRenderSideBySidePreference(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && localStorage !== null) {
      const raw = localStorage.getItem(DIFF_SIDE_BY_SIDE_STORAGE_KEY);
      if (raw !== null && raw !== undefined) {
        const normalized = String(raw).trim().toLowerCase();
        if (normalized === 'false' || normalized === '0' || normalized === 'inline') {
          _fallbackRenderSideBySide = false;
          return false;
        }
        if (normalized === 'true' || normalized === '1' || normalized === 'side-by-side') {
          _fallbackRenderSideBySide = true;
          return true;
        }
      }
    }
  } catch (_err) {
    void _err;
  }
  return _fallbackRenderSideBySide;
}

export function setDiffRenderSideBySidePreference(sideBySide: boolean): boolean {
  const next = Boolean(sideBySide);
  _fallbackRenderSideBySide = next;
  try {
    if (typeof localStorage !== 'undefined' && localStorage !== null) {
      localStorage.setItem(DIFF_SIDE_BY_SIDE_STORAGE_KEY, next ? 'true' : 'false');
    }
  } catch (_err) {
    void _err;
  }
  return next;
}

export interface GitDiffOpenOptions {
  staged?: boolean;
  originalText: string;
  modifiedText: string;
  label?: string;
  onStage?: () => void | Promise<void>;
  onUnstage?: () => void | Promise<void>;
  onDiscard?: () => void | Promise<void>;
}

export interface CustomDiffOpenOptions {
  originalLabel: string;
  modifiedLabel: string;
  originalText: string;
  modifiedText: string;
  modifiedFile?: string | null;
  languageFile?: string;
  title?: string;
}

export function computeSimpleDiff(oldText: string, newText: string): DiffComputeResult {
  const oldLines = String(oldText || '').split('\n');
  const newLines = String(newText || '').split('\n');
  const hunks: Array<{
    type: 'context' | 'add' | 'del';
    text: string;
    oldLine: number | null;
    newLine: number | null;
  }> = [];
  let added = 0;
  let removed = 0;

  const m = oldLines.length;
  const n = newLines.length;
  let i = 0;
  let j = 0;
  let oldLineNum = 1;
  let newLineNum = 1;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      hunks.push({
        type: 'context',
        text: oldLines[i],
        oldLine: oldLineNum++,
        newLine: newLineNum++
      });
      i++;
      j++;
    } else {
      let matchIdx = -1;
      for (let k = j + 1; k < Math.min(n, j + 5); k++) {
        if (newLines[k] === oldLines[i]) {
          matchIdx = k;
          break;
        }
      }
      if (matchIdx !== -1) {
        while (j < matchIdx) {
          hunks.push({ type: 'add', text: newLines[j++], oldLine: null, newLine: newLineNum++ });
          added++;
        }
      } else {
        hunks.push({ type: 'del', text: oldLines[i++], oldLine: oldLineNum++, newLine: null });
        removed++;
      }
    }
  }

  while (i < m) {
    hunks.push({ type: 'del', text: oldLines[i++], oldLine: oldLineNum++, newLine: null });
    removed++;
  }
  while (j < n) {
    hunks.push({ type: 'add', text: newLines[j++], oldLine: null, newLine: newLineNum++ });
    added++;
  }

  return { hunks, added, removed };
}

function renderFallbackUnifiedDiffHtml(oldText: string, newText: string): string {
  const diff = computeSimpleDiff(oldText, newText);
  if (diff.added === 0 && diff.removed === 0) {
    return `<div class="codelab-diff-empty">No textual changes between versions.</div>`;
  }
  const rows = diff.hunks
    .map((h) => {
      const cls = h.type === 'add' ? 'is-add' : h.type === 'del' ? 'is-del' : 'is-ctx';
      const prefix = h.type === 'add' ? '+' : h.type === 'del' ? '-' : ' ';
      const oldNum = h.oldLine !== null ? String(h.oldLine) : '';
      const newNum = h.newLine !== null ? String(h.newLine) : '';
      return (
        `<div class="codelab-diff-fallback-row ${cls}">` +
        `<span class="codelab-diff-ln">${oldNum}</span>` +
        `<span class="codelab-diff-ln">${newNum}</span>` +
        `<span class="codelab-diff-sign">${prefix}</span>` +
        `<span class="codelab-diff-code">${escapeHtml(h.text)}</span>` +
        `</div>`
      );
    })
    .join('');
  return `<div class="codelab-diff-fallback" role="region" aria-label="Unified diff view">${rows}</div>`;
}

export class CodeLabDiffEditorManager {
  private workbench: DiffWorkbenchHost;
  private diffEditor: DiffMonacoEditorLike | null = null;
  private originalModel: DiffMonacoTextModelLike | null = null;
  private modifiedModel: DiffMonacoTextModelLike | null = null;
  public isActive = false;
  public activeFile = '';
  public currentTarget: 'starter' | 'solution' | 'git' | 'custom' = 'solution';
  public renderSideBySide: boolean;

  constructor(workbench: DiffWorkbenchHost) {
    this.workbench = workbench;
    this.renderSideBySide = getDiffRenderSideBySidePreference();
  }

  private _renderDiffNavAndLayoutControls(hasMonaco: boolean): string {
    const disabledAttr = hasMonaco ? '' : ' disabled';
    const layoutLabel = this.renderSideBySide ? 'Inline' : 'Side-by-Side';
    const isInline = !this.renderSideBySide;
    return `
      <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-prev-btn" title="Previous Change" aria-label="Previous Change"${disabledAttr}>${CL_ICONS.chevronUp}</button>
      <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-next-btn" title="Next Change" aria-label="Next Change"${disabledAttr}>${CL_ICONS.chevronDown}</button>
      <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-layout-toggle-btn" title="Toggle Side-by-Side / Inline Diff" aria-pressed="${String(isInline)}"${disabledAttr}>${layoutLabel}</button>
    `;
  }

  private _bindDiffNavAndLayoutControls(diffContainer: HTMLElement): void {
    diffContainer.querySelector('#cl-diff-prev-btn')?.addEventListener('click', () => {
      this.navigateDiff('previous');
    });
    diffContainer.querySelector('#cl-diff-next-btn')?.addEventListener('click', () => {
      this.navigateDiff('next');
    });
    diffContainer.querySelector('#cl-diff-layout-toggle-btn')?.addEventListener('click', () => {
      this.toggleDiffLayout();
    });
  }

  public toggleDiffLayout(nextSideBySide?: boolean): boolean {
    const next = typeof nextSideBySide === 'boolean' ? nextSideBySide : !this.renderSideBySide;
    this.renderSideBySide = setDiffRenderSideBySidePreference(next);
    if (this.diffEditor && typeof this.diffEditor.updateOptions === 'function') {
      try {
        this.diffEditor.updateOptions({ renderSideBySide: this.renderSideBySide });
      } catch (_err) {
        void _err;
      }
    }
    const toggleBtn = this.workbench.container?.querySelector<HTMLElement>(
      '#cl-diff-layout-toggle-btn'
    );
    if (toggleBtn) {
      toggleBtn.textContent = this.renderSideBySide ? 'Inline' : 'Side-by-Side';
      toggleBtn.setAttribute('aria-pressed', String(!this.renderSideBySide));
    }
    return this.renderSideBySide;
  }

  public navigateDiff(direction: 'previous' | 'next'): boolean {
    if (!this.diffEditor) return false;

    const lineChanges =
      typeof this.diffEditor.getLineChanges === 'function'
        ? this.diffEditor.getLineChanges()
        : null;

    if (Array.isArray(lineChanges) && lineChanges.length === 0) {
      return false;
    }

    if (typeof this.diffEditor.goToDiff === 'function') {
      try {
        this.diffEditor.goToDiff(direction);
        return true;
      } catch (_err) {
        void _err;
      }
    }

    if (!Array.isArray(lineChanges) || lineChanges.length === 0) {
      return false;
    }

    const getChangeLine = (change: DiffMonacoLineChangeLike): number => {
      if (change.modifiedStartLineNumber > 0) return change.modifiedStartLineNumber;
      if (change.modifiedEndLineNumber > 0) return change.modifiedEndLineNumber;
      if (change.originalStartLineNumber > 0) return change.originalStartLineNumber;
      return 1;
    };

    const modifiedEditor =
      typeof this.diffEditor.getModifiedEditor === 'function'
        ? this.diffEditor.getModifiedEditor()
        : null;
    const currentLine =
      modifiedEditor && typeof modifiedEditor.getPosition === 'function'
        ? (modifiedEditor.getPosition()?.lineNumber ?? 0)
        : 0;

    let targetChange: DiffMonacoLineChangeLike | undefined;
    if (direction === 'next') {
      targetChange = lineChanges.find((c) => getChangeLine(c) > currentLine) || lineChanges[0];
    } else {
      for (let idx = lineChanges.length - 1; idx >= 0; idx--) {
        if (getChangeLine(lineChanges[idx]) < currentLine) {
          targetChange = lineChanges[idx];
          break;
        }
      }
      if (!targetChange) {
        targetChange = lineChanges[lineChanges.length - 1];
      }
    }

    if (!targetChange) return false;
    const targetLine = getChangeLine(targetChange);
    if (modifiedEditor) {
      try {
        modifiedEditor.setPosition?.({ lineNumber: targetLine, column: 1 });
        modifiedEditor.revealLineInCenter?.(targetLine);
        modifiedEditor.focus?.();
      } catch (_err) {
        void _err;
      }
    }
    return true;
  }

  private _ensureDiffContainer(): {
    diffContainer: HTMLElement;
    editorHost: HTMLElement;
    fallbackTextarea: HTMLTextAreaElement | null;
  } | null {
    const editorHost =
      this.workbench.container?.querySelector<HTMLElement>('#cl-editor-host') ||
      this.workbench.container?.querySelector<HTMLElement>('#cl-monaco-host');
    const fallbackTextarea =
      this.workbench.container?.querySelector<HTMLTextAreaElement>('#cl-fallback-editor') || null;
    if (!editorHost) return null;

    let diffContainer =
      this.workbench.container?.querySelector<HTMLElement>('#cl-inline-diff-container') || null;
    if (!diffContainer) {
      diffContainer = document.createElement('div');
      diffContainer.id = 'cl-inline-diff-container';
      diffContainer.className = 'codelab-diff-container';
      editorHost.parentElement?.appendChild(diffContainer);
    }

    const welcomeHost = this.workbench.container?.querySelector<HTMLElement>('#cl-welcome-host');
    if (welcomeHost) welcomeHost.style.display = 'none';

    const imagePreview =
      this.workbench.container?.querySelector<HTMLElement>('#cl-image-preview') || null;
    if (imagePreview) imagePreview.style.display = 'none';

    const fallbackWrap =
      this.workbench.container?.querySelector<HTMLElement>('#cl-fallback-wrap') || null;
    diffContainer.hidden = false;
    diffContainer.style.display = 'flex';
    editorHost.style.display = 'none';
    if (fallbackWrap) fallbackWrap.style.display = 'none';
    if (fallbackTextarea) fallbackTextarea.style.display = 'none';

    this._disposeEditorModels();
    return { diffContainer, editorHost, fallbackTextarea };
  }

  private _disposeEditorModels(): void {
    if (this.diffEditor) {
      try {
        this.diffEditor.dispose();
      } catch (_err) {
        void _err;
      }
      this.diffEditor = null;
    }
    if (this.originalModel) {
      try {
        this.originalModel.dispose();
      } catch (_err) {
        void _err;
      }
      this.originalModel = null;
    }
    if (this.modifiedModel) {
      try {
        this.modifiedModel.dispose();
      } catch (_err) {
        void _err;
      }
      this.modifiedModel = null;
    }
  }

  /**
   * Opens a VS Code Source Control side-by-side (or inline) diff (`Working Tree` or `Index` vs `HEAD`).
   */
  public openGitDiff(file: string, opts: GitDiffOpenOptions): boolean {
    const monaco = this.workbench?.monaco || getGlobalMonaco();
    const hosts = this._ensureDiffContainer();
    if (!hosts) return false;

    const { diffContainer } = hosts;
    this.isActive = true;
    this.activeFile = file;
    this.currentTarget = 'git';
    this.renderSideBySide = getDiffRenderSideBySidePreference();

    const staged = Boolean(opts.staged);
    const titleLabel = opts.label || (staged ? `${file} (Index ↔ HEAD)` : `${file} (Working Tree)`);
    const safeTitle = escapeHtml(titleLabel);
    const hasMonaco = Boolean(
      monaco?.editor &&
      typeof monaco.editor.createDiffEditor === 'function' &&
      typeof monaco.editor.createModel === 'function'
    );

    diffContainer.innerHTML = `
      <div class="codelab-diff-toolbar">
        <span class="codelab-diff-toolbar__title">
          ${CL_ICONS.diff}
          <span>${safeTitle}</span>
        </span>
        <div class="codelab-diff-toolbar__actions">
          ${this._renderDiffNavAndLayoutControls(hasMonaco)}
          ${
            staged
              ? opts.onUnstage
                ? `<button type="button" class="codelab-btn codelab-btn--sm" id="cl-git-diff-unstage-btn" title="Unstage Changes">${CL_ICONS.minus || '−'} Unstage</button>`
                : ''
              : `${opts.onDiscard ? `<button type="button" class="codelab-btn codelab-btn--sm" id="cl-git-diff-discard-btn" title="Discard Changes">${CL_ICONS.discard || CL_ICONS.refresh} Discard</button>` : ''}
               ${opts.onStage ? `<button type="button" class="codelab-btn codelab-btn--sm codelab-btn--primary" id="cl-git-diff-stage-btn" title="Stage Changes">${CL_ICONS.plus || '+'} Stage</button>` : ''}`
          }
          <button type="button" class="codelab-btn codelab-btn--sm" id="cl-git-diff-open-file-btn" title="Open File">Open File</button>
          <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-close-btn" title="Close Diff (Esc)" aria-label="Close Diff">${CL_ICONS.x}</button>
        </div>
      </div>
      <div class="codelab-diff-host" id="cl-diff-editor-slot"></div>
    `;

    const slot = diffContainer.querySelector<HTMLElement>('#cl-diff-editor-slot');
    if (
      hasMonaco &&
      monaco?.editor &&
      typeof monaco.editor.createDiffEditor === 'function' &&
      typeof monaco.editor.createModel === 'function' &&
      slot
    ) {
      const resolvedTheme =
        typeof this.workbench._resolvedTheme === 'function'
          ? this.workbench._resolvedTheme()
          : this.workbench.theme || 'dark';
      const monacoTheme = getMonacoThemeName(resolvedTheme, monaco);
      const lang = getMonacoLanguageForFile(file, this.workbench.lang);

      this.diffEditor = monaco.editor.createDiffEditor(slot, {
        readOnly: staged,
        originalEditable: false,
        theme: monacoTheme,
        renderSideBySide: this.renderSideBySide,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily:
          '"Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
        fontSize: Number(this.workbench._editorFontSize) || 13
      });

      const originalModel = monaco.editor.createModel(String(opts.originalText ?? ''), lang);
      const modifiedModel = monaco.editor.createModel(String(opts.modifiedText ?? ''), lang);
      this.originalModel = originalModel;
      this.modifiedModel = modifiedModel;
      this.diffEditor.setModel({
        original: originalModel,
        modified: modifiedModel
      });

      if (!staged) {
        modifiedModel.onDidChangeContent(() => {
          this.syncFileToWorkbench(file, modifiedModel.getValue());
        });
      }
    } else if (slot) {
      slot.innerHTML = renderFallbackUnifiedDiffHtml(opts.originalText, opts.modifiedText);
    }

    this._bindDiffNavAndLayoutControls(diffContainer);

    diffContainer.querySelector('#cl-git-diff-stage-btn')?.addEventListener('click', async () => {
      await opts.onStage?.();
      this.closeInlineDiff();
    });
    diffContainer.querySelector('#cl-git-diff-unstage-btn')?.addEventListener('click', async () => {
      await opts.onUnstage?.();
      this.closeInlineDiff();
    });
    diffContainer.querySelector('#cl-git-diff-discard-btn')?.addEventListener('click', async () => {
      await opts.onDiscard?.();
      this.closeInlineDiff();
    });
    diffContainer.querySelector('#cl-git-diff-open-file-btn')?.addEventListener('click', () => {
      this.closeInlineDiff();
      if (typeof this.workbench.openFile === 'function') {
        this.workbench.openFile(file);
      }
    });
    diffContainer.querySelector('#cl-diff-close-btn')?.addEventListener('click', () => {
      this.closeInlineDiff();
    });

    return true;
  }

  /**
   * Opens an arbitrary diff comparing two workspace files or a workspace file against clipboard text.
   * Keeps the right-hand file editable when `modifiedFile` belongs to `this.workbench.files`.
   */
  public openCustomDiff(opts: CustomDiffOpenOptions): boolean {
    const monaco = this.workbench?.monaco || getGlobalMonaco();
    const hosts = this._ensureDiffContainer();
    if (!hosts) return false;

    const { diffContainer } = hosts;
    const editableFile =
      opts.modifiedFile &&
      this.workbench.files &&
      Object.prototype.hasOwnProperty.call(this.workbench.files, opts.modifiedFile)
        ? opts.modifiedFile
        : null;

    this.isActive = true;
    this.activeFile = editableFile || opts.languageFile || opts.modifiedLabel || '';
    this.currentTarget = 'custom';
    this.renderSideBySide = getDiffRenderSideBySidePreference();

    const titleLabel =
      opts.title || `${opts.originalLabel || 'Original'} ↔ ${opts.modifiedLabel || 'Modified'}`;
    const safeTitle = escapeHtml(titleLabel);
    const hasMonaco = Boolean(
      monaco?.editor &&
      typeof monaco.editor.createDiffEditor === 'function' &&
      typeof monaco.editor.createModel === 'function'
    );

    diffContainer.innerHTML = `
      <div class="codelab-diff-toolbar">
        <span class="codelab-diff-toolbar__title">
          ${CL_ICONS.diff}
          <span>${safeTitle}</span>
        </span>
        <div class="codelab-diff-toolbar__actions">
          ${this._renderDiffNavAndLayoutControls(hasMonaco)}
          ${
            editableFile
              ? `<button type="button" class="codelab-btn codelab-btn--sm" id="cl-custom-diff-open-file-btn" title="Open File">Open File</button>`
              : ''
          }
          <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-close-btn" title="Close Diff (Esc)" aria-label="Close Diff">${CL_ICONS.x} Close Diff</button>
        </div>
      </div>
      <div class="codelab-diff-host" id="cl-diff-editor-slot"></div>
    `;

    const slot = diffContainer.querySelector<HTMLElement>('#cl-diff-editor-slot');
    if (
      hasMonaco &&
      monaco?.editor &&
      typeof monaco.editor.createDiffEditor === 'function' &&
      typeof monaco.editor.createModel === 'function' &&
      slot
    ) {
      const resolvedTheme =
        typeof this.workbench._resolvedTheme === 'function'
          ? this.workbench._resolvedTheme()
          : this.workbench.theme || 'dark';
      const monacoTheme = getMonacoThemeName(resolvedTheme, monaco);
      const langFile = opts.languageFile || editableFile || opts.modifiedLabel || '';
      const lang = getMonacoLanguageForFile(langFile, this.workbench.lang);

      this.diffEditor = monaco.editor.createDiffEditor(slot, {
        readOnly: !editableFile,
        originalEditable: false,
        theme: monacoTheme,
        renderSideBySide: this.renderSideBySide,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily:
          '"Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
        fontSize: Number(this.workbench._editorFontSize) || 13
      });

      const originalModel = monaco.editor.createModel(String(opts.originalText ?? ''), lang);
      const modifiedModel = monaco.editor.createModel(String(opts.modifiedText ?? ''), lang);
      this.originalModel = originalModel;
      this.modifiedModel = modifiedModel;
      this.diffEditor.setModel({
        original: originalModel,
        modified: modifiedModel
      });

      if (editableFile) {
        modifiedModel.onDidChangeContent(() => {
          this.syncFileToWorkbench(editableFile, modifiedModel.getValue());
        });
      }
    } else if (slot) {
      slot.innerHTML = renderFallbackUnifiedDiffHtml(opts.originalText, opts.modifiedText);
    }

    this._bindDiffNavAndLayoutControls(diffContainer);

    if (editableFile) {
      diffContainer
        .querySelector('#cl-custom-diff-open-file-btn')
        ?.addEventListener('click', () => {
          this.closeInlineDiff();
          if (typeof this.workbench.openFile === 'function') {
            this.workbench.openFile(editableFile);
          }
        });
    }
    diffContainer.querySelector('#cl-diff-close-btn')?.addEventListener('click', () => {
      this.closeInlineDiff();
    });

    return true;
  }

  /**
   * Mounts a side-by-side (or inline) Monaco DiffEditor directly into an existing slot element
   * without overwriting the surrounding `.codelab-scm-diff-header` toolbar.
   */
  public mountMonacoDiffIntoSlot(
    slotEl: HTMLElement,
    opts: {
      relPath: string;
      originalContent: string;
      modifiedContent: string;
      sideBySide?: boolean;
      readOnly?: boolean;
    }
  ): boolean {
    const monaco = this.workbench?.monaco || getGlobalMonaco();
    if (
      !slotEl ||
      !monaco?.editor ||
      typeof monaco.editor.createDiffEditor !== 'function' ||
      typeof monaco.editor.createModel !== 'function'
    ) {
      return false;
    }
    this._disposeEditorModels();
    this.isActive = true;
    this.activeFile = opts.relPath;
    this.currentTarget = 'git';
    this.renderSideBySide =
      typeof opts.sideBySide === 'boolean' ? opts.sideBySide : getDiffRenderSideBySidePreference();

    const resolvedTheme =
      typeof this.workbench?._resolvedTheme === 'function'
        ? this.workbench._resolvedTheme()
        : this.workbench?.theme || 'dark';
    const monacoTheme = getMonacoThemeName(resolvedTheme, monaco);
    const lang = getMonacoLanguageForFile(opts.relPath, this.workbench?.lang);

    slotEl.innerHTML = '';
    this.diffEditor = monaco.editor.createDiffEditor(slotEl, {
      readOnly: opts.readOnly !== false,
      originalEditable: false,
      theme: monacoTheme,
      renderSideBySide: this.renderSideBySide,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily:
        '"Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
      fontSize: Number(this.workbench?._editorFontSize) || 13
    });

    this.originalModel = monaco.editor.createModel(String(opts.originalContent ?? ''), lang);
    this.modifiedModel = monaco.editor.createModel(String(opts.modifiedContent ?? ''), lang);
    this.diffEditor.setModel({
      original: this.originalModel,
      modified: this.modifiedModel
    });
    return true;
  }

  public openInlineDiff(file: string, target: 'starter' | 'solution' = 'solution'): boolean {
    const monaco = this.workbench?.monaco || getGlobalMonaco();
    this.activeFile = file;
    this.currentTarget = target;
    this.renderSideBySide = getDiffRenderSideBySidePreference();

    const isStarter = target === 'starter';
    const baseFiles = this.workbench._getBaseFilesForModeAndLang
      ? this.workbench._getBaseFilesForModeAndLang(
          isStarter ? 'guided' : 'sandbox',
          this.workbench.lang
        )
      : isStarter
        ? this.workbench.starterFiles || {}
        : this.workbench.solutionFiles || {};

    const refCode = baseFiles[file] !== undefined ? baseFiles[file] : '';
    const currentCode = this.workbench.files[file] !== undefined ? this.workbench.files[file] : '';

    if (
      !monaco ||
      !monaco.editor ||
      typeof monaco.editor.createDiffEditor !== 'function' ||
      typeof monaco.editor.createModel !== 'function'
    ) {
      if (typeof this.workbench.showDiffModalFallback === 'function') {
        this.workbench.showDiffModalFallback(file, target);
      }
      return false;
    }

    const hosts = this._ensureDiffContainer();
    if (!hosts) return false;
    const { diffContainer } = hosts;
    this.isActive = true;

    const safeFile = escapeHtml(file);
    const starterMap =
      this.workbench.starterFiles ||
      (typeof this.workbench._getBaseFilesForModeAndLang === 'function'
        ? this.workbench._getBaseFilesForModeAndLang('guided', this.workbench.lang)
        : {});
    const hasStarterSnapshot = Boolean(
      starterMap && Object.prototype.hasOwnProperty.call(starterMap, file)
    );
    const revertTitle = hasStarterSnapshot
      ? 'Revert file to its original starter version'
      : 'No starter snapshot is available for this file';
    const solutionMap =
      this.workbench.solutionFiles ||
      (typeof this.workbench._getBaseFilesForModeAndLang === 'function'
        ? this.workbench._getBaseFilesForModeAndLang('sandbox', this.workbench.lang)
        : {});
    const hasSolutionSnapshot = Boolean(
      solutionMap && Object.prototype.hasOwnProperty.call(solutionMap, file)
    );
    const applyTitle = hasSolutionSnapshot
      ? 'Apply reference solution to this file'
      : 'No reference solution snapshot is available for this file';
    diffContainer.innerHTML = `
      <div class="codelab-diff-toolbar">
        <span class="codelab-diff-toolbar__title">
          ${CL_ICONS.diff}
          <span>Diff: <code>${safeFile}</code> (${isStarter ? 'Current vs Starter' : 'Current vs Solution'})</span>
        </span>
        <div class="codelab-segmented" style="margin-left:12px;">
          <button type="button" class="codelab-segmented__btn ${target === 'starter' ? 'active' : ''}" id="cl-diff-toggle-starter">Starter</button>
          <button type="button" class="codelab-segmented__btn ${target === 'solution' ? 'active' : ''}" id="cl-diff-toggle-solution">Solution</button>
        </div>
        <div class="codelab-diff-toolbar__actions">
          ${this._renderDiffNavAndLayoutControls(true)}
          <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-revert-btn" title="${escapeHtml(revertTitle)}"${hasStarterSnapshot ? '' : ' disabled'}>${CL_ICONS.refresh} Revert File</button>
          <button type="button" class="codelab-btn codelab-btn--sm codelab-btn--primary" id="cl-diff-apply-btn" title="${escapeHtml(applyTitle)}"${hasSolutionSnapshot ? '' : ' disabled'}>${CL_ICONS.check} Apply Solution</button>
          <button type="button" class="codelab-btn codelab-btn--sm" id="cl-diff-close-btn">${CL_ICONS.x} Close Diff</button>
        </div>
      </div>
      <div class="codelab-diff-host" id="cl-diff-editor-slot"></div>
    `;

    const slot = diffContainer.querySelector<HTMLElement>('#cl-diff-editor-slot');
    if (!slot) return false;
    const resolvedTheme =
      typeof this.workbench._resolvedTheme === 'function'
        ? this.workbench._resolvedTheme()
        : this.workbench.theme || 'dark';
    const monacoTheme = getMonacoThemeName(resolvedTheme, monaco);
    this.diffEditor = monaco.editor.createDiffEditor(slot, {
      readOnly: false,
      originalEditable: false,
      theme: monacoTheme,
      renderSideBySide: this.renderSideBySide,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontFamily:
        '"Geist Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, monospace',
      fontSize: Number(this.workbench._editorFontSize) || 13
    });

    const lang = getMonacoLanguageForFile(file, this.workbench.lang);
    const originalModel = monaco.editor.createModel(refCode, lang);
    const modifiedModel = monaco.editor.createModel(currentCode, lang);
    this.originalModel = originalModel;
    this.modifiedModel = modifiedModel;

    this.diffEditor.setModel({
      original: originalModel,
      modified: modifiedModel
    });

    modifiedModel.onDidChangeContent(() => {
      this.syncFileToWorkbench(file, modifiedModel.getValue());
    });

    this._bindDiffNavAndLayoutControls(diffContainer);

    diffContainer.querySelector('#cl-diff-toggle-starter')?.addEventListener('click', () => {
      this.openInlineDiff(file, 'starter');
    });
    diffContainer.querySelector('#cl-diff-toggle-solution')?.addEventListener('click', () => {
      this.openInlineDiff(file, 'solution');
    });
    const revertBtn = diffContainer.querySelector(
      '#cl-diff-revert-btn'
    ) as HTMLButtonElement | null;
    revertBtn?.addEventListener('click', () => {
      const currentStarterMap =
        this.workbench.starterFiles ||
        (typeof this.workbench._getBaseFilesForModeAndLang === 'function'
          ? this.workbench._getBaseFilesForModeAndLang('guided', this.workbench.lang)
          : {});
      if (!currentStarterMap || !Object.prototype.hasOwnProperty.call(currentStarterMap, file)) {
        return;
      }
      const starterCode = currentStarterMap[file];
      const performRevert = () => {
        if (typeof this.workbench.setFile === 'function') {
          this.workbench.setFile(file, starterCode);
        } else {
          this.syncFileToWorkbench(file, starterCode);
        }
        this.closeInlineDiff();
        this.workbench.openFile?.(file);
      };
      if (typeof this.workbench._openConfirmDialog === 'function') {
        this.workbench._openConfirmDialog({
          title: 'Revert File',
          description: `Are you sure you want to revert "${file}" to its original starter version? Any changes you made to this file will be lost.`,
          confirmLabel: 'Revert File',
          idPrefix: 'cl-diff-revert',
          triggerEl: revertBtn,
          restoreFocusOnConfirm: false,
          onConfirm: performRevert
        });
      }
    });
    diffContainer.querySelector('#cl-diff-apply-btn')?.addEventListener('click', () => {
      const currentSolutionMap =
        this.workbench.solutionFiles ||
        (typeof this.workbench._getBaseFilesForModeAndLang === 'function'
          ? this.workbench._getBaseFilesForModeAndLang('sandbox', this.workbench.lang)
          : {});
      if (!currentSolutionMap || !Object.prototype.hasOwnProperty.call(currentSolutionMap, file)) {
        return;
      }
      if (typeof this.workbench.applyReferenceSolution === 'function') {
        this.closeInlineDiff();
        this.workbench.applyReferenceSolution(file);
        return;
      }
      const solutionCode = currentSolutionMap[file];
      if (typeof this.workbench.setFile === 'function') {
        this.workbench.setFile(file, solutionCode);
      } else {
        this.syncFileToWorkbench(file, solutionCode);
      }
      this.closeInlineDiff();
      this.workbench.openFile?.(file);
    });
    diffContainer.querySelector('#cl-diff-close-btn')?.addEventListener('click', () => {
      this.closeInlineDiff();
    });

    return true;
  }

  public syncFileToWorkbench(file: string, nextVal: string): void {
    this.workbench.files[file] = nextVal;
    const mainModel = this.workbench.models instanceof Map ? this.workbench.models.get(file) : null;
    if (mainModel && typeof mainModel.getValue === 'function' && mainModel.getValue() !== nextVal) {
      mainModel.setValue(nextVal);
    }
    const fallbackEl =
      this.workbench.container?.querySelector<HTMLTextAreaElement>('#cl-fallback-editor');
    if (fallbackEl && this.workbench.activeFile === file) {
      fallbackEl.value = nextVal;
    }
    if (this.workbench.shell?.vfs && typeof this.workbench.shell.vfs.writeFileSync === 'function') {
      try {
        this.workbench.shell.vfs.writeFileSync(
          '/workspace/' + String(file).replace(/^\/+/, ''),
          nextVal
        );
      } catch (err) {
        if (this.workbench.logger && typeof this.workbench.logger.debug === 'function') {
          this.workbench.logger.debug('Diff VFS sync skipped.', err);
        }
      }
    }
    if (typeof this.workbench._saveState === 'function') {
      this.workbench._saveState();
    }
    if (typeof this.workbench._markDirty === 'function') {
      this.workbench._markDirty(file);
    }
    if (typeof this.workbench._refreshGitDecorations === 'function') {
      this.workbench._refreshGitDecorations();
    }
  }

  public closeInlineDiff(opts?: { skipSync?: boolean }): void {
    const wasActive = this.isActive;
    this.isActive = false;
    const diffContainer = this.workbench.container?.querySelector<HTMLElement>(
      '#cl-inline-diff-container'
    );
    if (diffContainer) {
      diffContainer.hidden = true;
      diffContainer.style.display = 'none';
    }
    this._disposeEditorModels();
    const isWelcomeActive = this.workbench.activeFile === '__welcome__';
    const welcomeHost = this.workbench.container?.querySelector<HTMLElement>('#cl-welcome-host');
    const editorHost =
      this.workbench.container?.querySelector<HTMLElement>('#cl-editor-host') ||
      this.workbench.container?.querySelector<HTMLElement>('#cl-monaco-host');
    const fallbackTextarea =
      this.workbench.container?.querySelector<HTMLElement>('#cl-fallback-editor');
    if (isWelcomeActive && welcomeHost) {
      welcomeHost.style.display = 'flex';
    } else {
      if (editorHost) {
        editorHost.style.display = '';
      }
      if (fallbackTextarea) {
        fallbackTextarea.style.display = '';
      }
    }
    if (
      wasActive &&
      !(opts && opts.skipSync) &&
      !isWelcomeActive &&
      typeof this.workbench._syncActiveFileToView === 'function'
    ) {
      this.workbench._syncActiveFileToView();
    }
  }
}
