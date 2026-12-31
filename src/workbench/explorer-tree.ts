/**
 * @innovatorved/code-lab — Explorer Tree Controller
 *
 * Headless, strictly-typed state machine for the Explorer tree view:
 * - Normalized multi-selection (`selectedPaths`, `anchorPath`, `focusedPath`)
 * - Explorer clipboard state (`copy` / `cut`)
 * - Visible-row ordering & roving tabindex target resolution
 * - Ancestor-path pruning & drop-target validation
 * - W3C ARIA Tree View Pattern keyboard transitions
 */

export type ExplorerNodeKind = 'file' | 'folder';

export type ExplorerClipboardMode = 'copy' | 'cut';

export interface ExplorerTreeRow {
  path: string;
  kind: ExplorerNodeKind;
  depth: number;
  parentPath: string;
  expanded?: boolean;
}

export interface ExplorerClipboardState {
  mode: ExplorerClipboardMode;
  paths: string[];
}

export interface ExplorerSelectionClickModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface ExplorerPointerSelectResult {
  selected: string[];
  focusedPath: string | null;
  anchorPath: string | null;
  isMultiModifier: boolean;
}

export interface ExplorerKeyEventLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export type ExplorerKeyAction =
  | 'none'
  | 'focus'
  | 'expand'
  | 'collapse'
  | 'activate'
  | 'toggle-select'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'delete'
  | 'rename'
  | 'clear-clipboard';

export interface ExplorerKeyTransition {
  handled: boolean;
  preventDefault: boolean;
  action: ExplorerKeyAction;
  targetPath?: string;
  targetKind?: ExplorerNodeKind;
  selectionChanged?: boolean;
}

export function normalizeExplorerPath(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export function isProtectedExplorerPath(raw: string): boolean {
  const clean = normalizeExplorerPath(raw);
  return clean === '.git' || clean.startsWith('.git/');
}

export function isDescendantPath(ancestor: string, candidate: string): boolean {
  const cleanAncestor = normalizeExplorerPath(ancestor);
  const cleanCandidate = normalizeExplorerPath(candidate);
  if (!cleanAncestor || !cleanCandidate) return false;
  return cleanCandidate.startsWith(`${cleanAncestor}/`);
}

export function getParentFolderPath(raw: string): string {
  const clean = normalizeExplorerPath(raw);
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : '';
}

/**
 * Normalizes, deduplicates, and removes any path whose ancestor folder is also
 * present in the input set so batch move/copy/delete never processes nested
 * descendants twice.
 */
export function pruneDescendantPaths(paths: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const raw of paths) {
    const clean = normalizeExplorerPath(raw);
    if (clean) unique.add(clean);
  }
  const sorted = Array.from(unique).sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length;
    if (depthDiff !== 0) return depthDiff;
    return a.localeCompare(b);
  });

  const pruned: string[] = [];
  for (const candidate of sorted) {
    let hasSelectedAncestor = false;
    for (const existing of pruned) {
      if (isDescendantPath(existing, candidate)) {
        hasSelectedAncestor = true;
        break;
      }
    }
    if (!hasSelectedAncestor) {
      pruned.push(candidate);
    }
  }
  return pruned;
}

/**
 * Validates whether a set of dragged/moved paths can be dropped into `targetFolder`.
 * Rejects protected `.git` paths, drops of a folder onto itself or its own descendants,
 * and no-op drops where every item already resides directly inside `targetFolder`.
 */
export function canDropPathsIntoTarget(
  sourcePaths: Iterable<string>,
  targetFolder: string
): boolean {
  const cleanTarget = normalizeExplorerPath(targetFolder);
  if (cleanTarget && isProtectedExplorerPath(cleanTarget)) {
    return false;
  }
  const pruned = pruneDescendantPaths(sourcePaths);
  if (pruned.length === 0) return false;

  let hasMovableItem = false;
  for (const src of pruned) {
    if (isProtectedExplorerPath(src)) return false;
    if (cleanTarget === src || isDescendantPath(src, cleanTarget)) {
      return false;
    }
    if (getParentFolderPath(src) !== cleanTarget) {
      hasMovableItem = true;
    }
  }
  return hasMovableItem;
}

export class ExplorerTreeController {
  private _rows: ExplorerTreeRow[] = [];
  private _rowMap: Map<string, ExplorerTreeRow> = new Map();
  private _selectedPaths: Set<string> = new Set();
  private _anchorPath: string | null = null;
  private _focusedPath: string | null = null;
  private _clipboard: ExplorerClipboardState | null = null;

  setVisibleRows(rows: ExplorerTreeRow[]): void {
    const normalizedRows: ExplorerTreeRow[] = [];
    const nextMap = new Map<string, ExplorerTreeRow>();
    for (const row of rows) {
      const cleanPath = normalizeExplorerPath(row.path);
      if (!cleanPath || nextMap.has(cleanPath)) continue;
      const entry: ExplorerTreeRow = {
        path: cleanPath,
        kind: row.kind === 'folder' ? 'folder' : 'file',
        depth: Number.isFinite(row.depth) && row.depth >= 0 ? row.depth : 0,
        parentPath: normalizeExplorerPath(row.parentPath || getParentFolderPath(cleanPath)),
        expanded: row.kind === 'folder' ? Boolean(row.expanded) : undefined
      };
      normalizedRows.push(entry);
      nextMap.set(cleanPath, entry);
    }
    this._rows = normalizedRows;
    this._rowMap = nextMap;

    if (this._focusedPath && !this._rowMap.has(this._focusedPath)) {
      let ancestor = getParentFolderPath(this._focusedPath);
      let resolved: string | null = null;
      while (ancestor) {
        if (this._rowMap.has(ancestor)) {
          resolved = ancestor;
          break;
        }
        ancestor = getParentFolderPath(ancestor);
      }
      this._focusedPath = resolved || (this._rows.length > 0 ? this._rows[0].path : null);
    }
  }

  pruneMissingPaths(validPaths: Iterable<string>): void {
    const valid = new Set<string>();
    for (const p of validPaths) {
      const clean = normalizeExplorerPath(p);
      if (clean) valid.add(clean);
    }
    for (const sel of Array.from(this._selectedPaths)) {
      if (!valid.has(sel)) {
        this._selectedPaths.delete(sel);
      }
    }
    if (this._anchorPath && !valid.has(this._anchorPath)) {
      this._anchorPath = null;
    }
    if (this._focusedPath && !valid.has(this._focusedPath)) {
      this._focusedPath = this._rows.length > 0 ? this._rows[0].path : null;
    }
    if (this._clipboard) {
      const remaining = this._clipboard.paths.filter((p) => valid.has(p));
      this._clipboard =
        remaining.length > 0 ? { mode: this._clipboard.mode, paths: remaining } : null;
    }
  }

  getVisibleRows(): ExplorerTreeRow[] {
    return this._rows.slice();
  }

  getRow(path: string): ExplorerTreeRow | null {
    const clean = normalizeExplorerPath(path);
    return clean ? this._rowMap.get(clean) || null : null;
  }

  getSelectedPaths(): string[] {
    if (this._selectedPaths.size === 0) return [];
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const row of this._rows) {
      if (this._selectedPaths.has(row.path)) {
        ordered.push(row.path);
        seen.add(row.path);
      }
    }
    for (const p of this._selectedPaths) {
      if (!seen.has(p)) ordered.push(p);
    }
    return ordered;
  }

  getPrunedSelection(): string[] {
    return pruneDescendantPaths(this.getSelectedPaths());
  }

  isSelected(path: string): boolean {
    const clean = normalizeExplorerPath(path);
    return Boolean(clean && this._selectedPaths.has(clean));
  }

  getAnchorPath(): string | null {
    return this._anchorPath;
  }

  getFocusedPath(): string | null {
    return this._focusedPath;
  }

  setFocusedPath(path: string | null): void {
    if (!path) {
      this._focusedPath = null;
      return;
    }
    const clean = normalizeExplorerPath(path);
    this._focusedPath = clean || null;
  }

  getRovingTabTarget(fallbackPath?: string | null): string | null {
    if (this._focusedPath && this._rowMap.has(this._focusedPath)) {
      return this._focusedPath;
    }
    if (fallbackPath) {
      const cleanFallback = normalizeExplorerPath(fallbackPath);
      if (cleanFallback && this._rowMap.has(cleanFallback)) {
        return cleanFallback;
      }
    }
    return this._rows.length > 0 ? this._rows[0].path : null;
  }

  clearSelection(): void {
    this._selectedPaths.clear();
    this._anchorPath = null;
  }

  selectSingle(path: string): string[] {
    const clean = normalizeExplorerPath(path);
    this._selectedPaths.clear();
    if (clean) {
      this._selectedPaths.add(clean);
      this._anchorPath = clean;
      this._focusedPath = clean;
    } else {
      this._anchorPath = null;
    }
    return this.getSelectedPaths();
  }

  toggleSelect(path: string): string[] {
    const clean = normalizeExplorerPath(path);
    if (!clean) return this.getSelectedPaths();
    if (this._selectedPaths.has(clean)) {
      this._selectedPaths.delete(clean);
    } else {
      this._selectedPaths.add(clean);
    }
    this._anchorPath = clean;
    this._focusedPath = clean;
    return this.getSelectedPaths();
  }

  selectRange(toPath: string, additive = false): string[] {
    const cleanTarget = normalizeExplorerPath(toPath);
    if (!cleanTarget) return this.getSelectedPaths();

    const targetIdx = this._rows.findIndex((r) => r.path === cleanTarget);
    if (targetIdx === -1) {
      if (!additive) this._selectedPaths.clear();
      this._selectedPaths.add(cleanTarget);
      if (!this._anchorPath) this._anchorPath = cleanTarget;
      this._focusedPath = cleanTarget;
      return this.getSelectedPaths();
    }

    const anchorCandidate = this._anchorPath || this._focusedPath || cleanTarget;
    const anchorIdx = this._rows.findIndex((r) => r.path === anchorCandidate);
    const start = anchorIdx === -1 ? targetIdx : Math.min(anchorIdx, targetIdx);
    const end = anchorIdx === -1 ? targetIdx : Math.max(anchorIdx, targetIdx);

    if (!additive) {
      this._selectedPaths.clear();
    }
    for (let i = start; i <= end; i++) {
      this._selectedPaths.add(this._rows[i].path);
    }
    if (!this._anchorPath || anchorIdx === -1) {
      this._anchorPath = this._rows[start].path;
    }
    this._focusedPath = cleanTarget;
    return this.getSelectedPaths();
  }

  handlePointerSelect(
    path: string,
    modifiers?: ExplorerSelectionClickModifiers
  ): ExplorerPointerSelectResult {
    const ctrlOrMeta = Boolean(modifiers && (modifiers.ctrlKey || modifiers.metaKey));
    const shift = Boolean(modifiers && modifiers.shiftKey);
    let selected: string[];
    if (shift) {
      selected = this.selectRange(path, ctrlOrMeta);
    } else if (ctrlOrMeta) {
      selected = this.toggleSelect(path);
    } else {
      selected = this.selectSingle(path);
    }
    return {
      selected,
      focusedPath: this._focusedPath,
      anchorPath: this._anchorPath,
      isMultiModifier: ctrlOrMeta || shift
    };
  }

  getDragPaths(initiatedPath: string): string[] {
    const clean = normalizeExplorerPath(initiatedPath);
    if (!clean) return [];
    if (this._selectedPaths.has(clean) && this._selectedPaths.size > 1) {
      return pruneDescendantPaths(this.getSelectedPaths()).filter(
        (p) => !isProtectedExplorerPath(p)
      );
    }
    return isProtectedExplorerPath(clean) ? [] : [clean];
  }

  getContextTargetPaths(targetPath: string): string[] {
    const clean = normalizeExplorerPath(targetPath);
    if (!clean) return [];
    if (this._selectedPaths.has(clean) && this._selectedPaths.size > 1) {
      return pruneDescendantPaths(this.getSelectedPaths());
    }
    return [clean];
  }

  setClipboard(
    mode: ExplorerClipboardMode,
    paths: Iterable<string>
  ): ExplorerClipboardState | null {
    const pruned = pruneDescendantPaths(paths).filter((p) => !isProtectedExplorerPath(p));
    if (pruned.length === 0) {
      return null;
    }
    this._clipboard = {
      mode: mode === 'cut' ? 'cut' : 'copy',
      paths: pruned
    };
    return this.getClipboard();
  }

  cut(paths?: Iterable<string>): ExplorerClipboardState | null {
    const source = paths ? paths : this.getPrunedSelection();
    return this.setClipboard('cut', source);
  }

  copy(paths?: Iterable<string>): ExplorerClipboardState | null {
    const source = paths ? paths : this.getPrunedSelection();
    return this.setClipboard('copy', source);
  }

  getClipboard(): ExplorerClipboardState | null {
    if (!this._clipboard || this._clipboard.paths.length === 0) return null;
    return {
      mode: this._clipboard.mode,
      paths: this._clipboard.paths.slice()
    };
  }

  hasClipboard(): boolean {
    return Boolean(this._clipboard && this._clipboard.paths.length > 0);
  }

  isCutPath(path: string): boolean {
    if (!this._clipboard || this._clipboard.mode !== 'cut') return false;
    const clean = normalizeExplorerPath(path);
    if (!clean) return false;
    for (const p of this._clipboard.paths) {
      if (p === clean || isDescendantPath(p, clean)) {
        return true;
      }
    }
    return false;
  }

  clearClipboard(): boolean {
    if (!this._clipboard) return false;
    this._clipboard = null;
    return true;
  }

  remapPath(oldPath: string, newPath: string): void {
    const cleanOld = normalizeExplorerPath(oldPath);
    const cleanNew = normalizeExplorerPath(newPath);
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;

    const rewrite = (p: string): string => {
      if (p === cleanOld) return cleanNew;
      if (isDescendantPath(cleanOld, p)) {
        return cleanNew + p.slice(cleanOld.length);
      }
      return p;
    };

    const nextSelected = new Set<string>();
    for (const sel of this._selectedPaths) {
      nextSelected.add(rewrite(sel));
    }
    this._selectedPaths = nextSelected;
    if (this._anchorPath) this._anchorPath = rewrite(this._anchorPath);
    if (this._focusedPath) this._focusedPath = rewrite(this._focusedPath);
    if (this._clipboard) {
      this._clipboard = {
        mode: this._clipboard.mode,
        paths: pruneDescendantPaths(this._clipboard.paths.map(rewrite))
      };
    }
  }

  removePaths(paths: Iterable<string>): void {
    const removed = pruneDescendantPaths(paths);
    if (removed.length === 0) return;

    const isRemoved = (p: string): boolean => {
      for (const r of removed) {
        if (p === r || isDescendantPath(r, p)) return true;
      }
      return false;
    };

    for (const sel of Array.from(this._selectedPaths)) {
      if (isRemoved(sel)) this._selectedPaths.delete(sel);
    }
    if (this._anchorPath && isRemoved(this._anchorPath)) {
      this._anchorPath = null;
    }
    if (this._focusedPath && isRemoved(this._focusedPath)) {
      this._focusedPath = null;
    }
    if (this._clipboard) {
      const remaining = this._clipboard.paths.filter((p) => !isRemoved(p));
      this._clipboard =
        remaining.length > 0 ? { mode: this._clipboard.mode, paths: remaining } : null;
    }
  }

  handleKeyDown(ev: ExplorerKeyEventLike): ExplorerKeyTransition {
    const key = typeof ev.key === 'string' ? ev.key : '';
    const keyLower = key.toLowerCase();
    const ctrlOrMeta = Boolean(ev.ctrlKey || ev.metaKey);
    const shift = Boolean(ev.shiftKey);
    const alt = Boolean(ev.altKey);

    if (key === 'Escape' && !ctrlOrMeta && !alt) {
      if (this._clipboard && this._clipboard.mode === 'cut') {
        this._clipboard = null;
        return { handled: true, preventDefault: true, action: 'clear-clipboard' };
      }
      return { handled: false, preventDefault: false, action: 'none' };
    }

    if (ctrlOrMeta && !alt && !shift) {
      if (keyLower === 'x') {
        return { handled: true, preventDefault: true, action: 'cut' };
      }
      if (keyLower === 'c') {
        return { handled: true, preventDefault: true, action: 'copy' };
      }
      if (keyLower === 'v') {
        const cur = this._resolveFocusedRow();
        return {
          handled: true,
          preventDefault: true,
          action: 'paste',
          targetPath: cur ? cur.path : '',
          targetKind: cur ? cur.kind : undefined
        };
      }
    }

    if (this._rows.length === 0) {
      return { handled: false, preventDefault: false, action: 'none' };
    }

    const currentRow = this._resolveFocusedRow();
    const currentIdx = currentRow ? this._rows.findIndex((r) => r.path === currentRow.path) : 0;
    const activeRow = this._rows[currentIdx >= 0 ? currentIdx : 0];

    if (key === 'ArrowDown' && !ctrlOrMeta && !alt) {
      const nextIdx = Math.min(this._rows.length - 1, Math.max(0, currentIdx) + 1);
      const nextRow = this._rows[nextIdx];
      let selectionChanged = false;
      if (shift) {
        if (!this._anchorPath) this._anchorPath = activeRow.path;
        this.selectRange(nextRow.path, false);
        selectionChanged = true;
      } else {
        this._focusedPath = nextRow.path;
      }
      return {
        handled: true,
        preventDefault: true,
        action: 'focus',
        targetPath: nextRow.path,
        targetKind: nextRow.kind,
        selectionChanged
      };
    }

    if (key === 'ArrowUp' && !ctrlOrMeta && !alt) {
      const prevIdx = Math.max(0, Math.max(0, currentIdx) - 1);
      const prevRow = this._rows[prevIdx];
      let selectionChanged = false;
      if (shift) {
        if (!this._anchorPath) this._anchorPath = activeRow.path;
        this.selectRange(prevRow.path, false);
        selectionChanged = true;
      } else {
        this._focusedPath = prevRow.path;
      }
      return {
        handled: true,
        preventDefault: true,
        action: 'focus',
        targetPath: prevRow.path,
        targetKind: prevRow.kind,
        selectionChanged
      };
    }

    if (key === 'Home' && !ctrlOrMeta && !alt) {
      const firstRow = this._rows[0];
      let selectionChanged = false;
      if (shift) {
        if (!this._anchorPath) this._anchorPath = activeRow.path;
        this.selectRange(firstRow.path, false);
        selectionChanged = true;
      } else {
        this._focusedPath = firstRow.path;
      }
      return {
        handled: true,
        preventDefault: true,
        action: 'focus',
        targetPath: firstRow.path,
        targetKind: firstRow.kind,
        selectionChanged
      };
    }

    if (key === 'End' && !ctrlOrMeta && !alt) {
      const lastRow = this._rows[this._rows.length - 1];
      let selectionChanged = false;
      if (shift) {
        if (!this._anchorPath) this._anchorPath = activeRow.path;
        this.selectRange(lastRow.path, false);
        selectionChanged = true;
      } else {
        this._focusedPath = lastRow.path;
      }
      return {
        handled: true,
        preventDefault: true,
        action: 'focus',
        targetPath: lastRow.path,
        targetKind: lastRow.kind,
        selectionChanged
      };
    }

    if (key === 'ArrowRight' && !ctrlOrMeta && !alt && !shift) {
      if (activeRow.kind === 'folder') {
        if (!activeRow.expanded) {
          this._focusedPath = activeRow.path;
          return {
            handled: true,
            preventDefault: true,
            action: 'expand',
            targetPath: activeRow.path,
            targetKind: 'folder'
          };
        }
        const nextRow = this._rows[currentIdx + 1];
        if (nextRow && nextRow.parentPath === activeRow.path) {
          this._focusedPath = nextRow.path;
          return {
            handled: true,
            preventDefault: true,
            action: 'focus',
            targetPath: nextRow.path,
            targetKind: nextRow.kind
          };
        }
      }
      return { handled: true, preventDefault: true, action: 'none' };
    }

    if (key === 'ArrowLeft' && !ctrlOrMeta && !alt && !shift) {
      if (activeRow.kind === 'folder' && activeRow.expanded) {
        this._focusedPath = activeRow.path;
        return {
          handled: true,
          preventDefault: true,
          action: 'collapse',
          targetPath: activeRow.path,
          targetKind: 'folder'
        };
      }
      if (activeRow.parentPath && this._rowMap.has(activeRow.parentPath)) {
        const parentRow = this._rowMap.get(activeRow.parentPath);
        if (parentRow) {
          this._focusedPath = parentRow.path;
          return {
            handled: true,
            preventDefault: true,
            action: 'focus',
            targetPath: parentRow.path,
            targetKind: parentRow.kind
          };
        }
      }
      return { handled: true, preventDefault: true, action: 'none' };
    }

    if (key === 'Enter' && !ctrlOrMeta && !alt && !shift) {
      this._focusedPath = activeRow.path;
      return {
        handled: true,
        preventDefault: true,
        action: 'activate',
        targetPath: activeRow.path,
        targetKind: activeRow.kind
      };
    }

    if ((key === ' ' || key === 'Spacebar') && !ctrlOrMeta && !alt) {
      this.toggleSelect(activeRow.path);
      return {
        handled: true,
        preventDefault: true,
        action: 'toggle-select',
        targetPath: activeRow.path,
        targetKind: activeRow.kind,
        selectionChanged: true
      };
    }

    if (key === 'F2' && !ctrlOrMeta && !alt && !shift) {
      return {
        handled: true,
        preventDefault: true,
        action: 'rename',
        targetPath: activeRow.path,
        targetKind: activeRow.kind
      };
    }

    if ((key === 'Delete' || (key === 'Backspace' && Boolean(ev.metaKey))) && !alt) {
      return {
        handled: true,
        preventDefault: true,
        action: 'delete',
        targetPath: activeRow.path,
        targetKind: activeRow.kind
      };
    }

    return { handled: false, preventDefault: false, action: 'none' };
  }

  private _resolveFocusedRow(): ExplorerTreeRow | null {
    if (this._focusedPath && this._rowMap.has(this._focusedPath)) {
      return this._rowMap.get(this._focusedPath) || null;
    }
    return this._rows.length > 0 ? this._rows[0] : null;
  }
}
