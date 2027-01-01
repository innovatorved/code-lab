import { DisposableStore, type IDisposable } from '@code-lab/core';
import {
  eventToChord,
  formatShortcutBadge,
  normalizeKeyChord,
  type CommandDescriptor,
  type ICommandRegistry,
  type IKeybindingService,
  type KeybindingRule
} from '@code-lab/commands';
import { parseJsonc } from '@code-lab/settings';
import { escapeHtml } from './html';
import { getFocusableElements, ModalDialogController } from './modal-dialog';

export type KeybindingRowSource = 'default' | 'user' | 'plugin' | 'unbound';

export interface KeybindingRow {
  readonly rowId: string;
  readonly commandId: string;
  readonly title: string;
  readonly category: string;
  readonly key: string;
  readonly normalizedKey: string;
  readonly badge: string;
  readonly when: string;
  readonly source: KeybindingRowSource;
  readonly hasUserOverride: boolean;
  readonly isUnbound: boolean;
}

export interface KeybindingConflict {
  readonly commandId: string;
  readonly title: string;
  readonly key: string;
  readonly badge: string;
  readonly when: string;
  readonly source: 'default' | 'user' | 'plugin';
}

export interface ParsedKeybindingsFile {
  readonly rules: KeybindingRule[];
  readonly hasSyntaxError: boolean;
  readonly errorMessage: string | null;
  readonly headerComment: string;
}

export interface KeybindingsEditorOptions {
  readonly keybindings: IKeybindingService;
  readonly commands: ICommandRegistry;
  readonly isMac?: boolean;
  readonly readKeybindingsJsonc: () => string;
  readonly writeKeybindingsJsonc: (jsoncContent: string, nextUserRules: KeybindingRule[]) => void;
  readonly onOpenJson: () => void;
  readonly onClose: () => void;
  readonly onRecordingChange?: (recording: boolean) => void;
}

const KEYBINDINGS_STYLE_ID = 'codelab-ui-keybindings-styles';

export const KEYBINDINGS_COMPONENT_CSS = `/* @innovatorved/code-lab/ui — Interactive Keyboard Shortcuts Editor */
dialog.codelab-dialog.codelab-dialog--keybindings {
  width: min(880px, 94vw);
  max-width: min(880px, 94vw);
  max-height: 86vh;
  overflow: visible;
}

dialog.codelab-dialog.codelab-dialog--keybindings .cl-kb-modal {
  width: 100%;
  max-width: none;
  max-height: 84vh;
  border-radius: 12px;
}

.cl-kb-modal {
  position: relative;
  width: min(880px, 94vw);
  max-width: 94vw;
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cl-kb-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cl-kb-header__title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.cl-kb-header__title {
  font-weight: 600;
}

.cl-kb-header__count {
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs, 0.6875rem);
  color: var(--cl-fg-muted);
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--cl-bg-hover);
}

.cl-kb-header__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cl-kb-json-btn__short {
  display: none;
}

.cl-kb-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--cl-border);
  background: var(--cl-bg-panel);
}

.cl-kb-search {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--cl-radius-md, 6px);
  border: 1px solid var(--cl-input-border, var(--cl-border-strong));
  background: var(--cl-input-bg, var(--cl-bg));
  color: var(--cl-fg);
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-sm, 0.8125rem);
}

.cl-kb-search:focus-visible {
  border-color: var(--cl-focus-border);
  outline: 2px solid var(--cl-focus-ring);
  outline-offset: -1px;
}

.cl-kb-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cl-kb-chip.is-active {
  color: var(--cl-fg);
  background: var(--cl-bg-hover);
  border-color: var(--cl-accent);
}

.cl-kb-warning {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  background: rgba(245, 158, 11, 0.14);
  border-bottom: 1px solid rgba(245, 158, 11, 0.4);
  color: var(--cl-fg);
  font-size: var(--cl-text-xs, 0.75rem);
}

.cl-kb-warning__text {
  line-height: 1.45;
}

.cl-kb-body {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 220px;
}

.cl-kb-table-wrap {
  overflow: auto;
  flex: 1 1 auto;
}

.cl-kb-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--cl-font-sans);
  font-size: var(--cl-text-xs, 0.75rem);
}

.cl-kb-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  text-align: left;
  padding: 8px 12px;
  background: var(--cl-bg-panel);
  color: var(--cl-fg-muted);
  font-weight: 600;
  font-size: var(--cl-text-2xs, 0.6875rem);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  border-bottom: 1px solid var(--cl-border);
}

.cl-kb-table tbody td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--cl-border);
  vertical-align: middle;
}

.cl-kb-row:hover {
  background: var(--cl-bg-hover);
}

.cl-kb-row.is-selected {
  background: var(--cl-bg-selected, var(--cl-bg-hover));
}

.cl-kb-cmd-title {
  color: var(--cl-fg);
  font-weight: 500;
  line-height: 1.35;
}

.cl-kb-cmd-id {
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs, 0.6875rem);
  color: var(--cl-fg-muted);
}

.cl-kb-when {
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs, 0.6875rem);
  color: var(--cl-fg-muted);
  background: var(--cl-bg-panel);
  padding: 2px 5px;
  border-radius: var(--cl-radius-sm, 4px);
}

.cl-kb-muted {
  color: var(--cl-fg-muted);
}

.cl-kb-source {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 999px;
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs, 0.6875rem);
  text-transform: lowercase;
  border: 1px solid var(--cl-border);
  color: var(--cl-fg-muted);
  background: var(--cl-bg-panel);
}

.cl-kb-source--user {
  border-color: var(--cl-accent);
  color: var(--cl-fg);
}

.cl-kb-source--plugin {
  border-color: var(--cl-border-strong);
  color: var(--cl-fg);
}

.cl-kb-col-actions,
.cl-kb-cell-actions {
  text-align: right;
  white-space: nowrap;
}

.cl-kb-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.cl-kb-action-btn {
  padding: 3px 8px;
  font-size: var(--cl-text-2xs, 0.6875rem);
}

.cl-kb-empty-row td {
  text-align: center;
  padding: 28px 16px;
  color: var(--cl-fg-muted);
}

@media (max-width: 680px) {
  dialog.codelab-dialog.codelab-dialog--keybindings {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: 92vh;
  }

  dialog.codelab-dialog.codelab-dialog--keybindings .cl-kb-modal,
  .cl-kb-modal {
    width: 100%;
    max-width: 100%;
    max-height: 92vh;
  }

  .cl-kb-header {
    flex-wrap: nowrap;
    padding: 10px 12px;
    gap: 8px;
  }

  .cl-kb-header__title-group {
    min-width: 0;
    gap: 6px;
    flex: 1 1 auto;
  }

  .cl-kb-header__title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cl-kb-header__count {
    flex-shrink: 0;
    white-space: nowrap;
  }

  .cl-kb-header__actions {
    flex-shrink: 0;
    flex-wrap: nowrap;
  }

  .cl-kb-json-btn__full {
    display: none;
  }

  .cl-kb-json-btn__short {
    display: inline;
  }

  .cl-kb-json-btn,
  .cl-kb-header .codelab-modal__close {
    min-height: 36px;
    min-width: 36px;
  }

  .cl-kb-json-btn {
    padding: 0 10px;
  }

  .cl-kb-toolbar {
    padding: 10px 12px;
    gap: 8px;
  }

  .cl-kb-search {
    min-height: 36px;
    height: 36px;
  }

  .cl-kb-chip {
    min-height: 36px;
    padding: 6px 10px;
  }

  .cl-kb-table-wrap {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .cl-kb-table,
  .cl-kb-table tbody {
    display: block;
    width: 100%;
  }

  .cl-kb-table thead {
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

  .cl-kb-row {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto;
    column-gap: 8px;
    row-gap: 8px;
    align-items: start;
    padding: 12px;
    border-bottom: 1px solid var(--cl-border);
  }

  .cl-kb-row--no-when {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .cl-kb-table tbody td {
    display: block;
    padding: 0;
    border-bottom: none;
    min-width: 0;
  }

  .cl-kb-cell-cmd {
    grid-column: 1 / 3;
    grid-row: 1;
  }

  .cl-kb-row--no-when .cl-kb-cell-cmd {
    grid-column: 1;
  }

  .cl-kb-cmd-title {
    overflow-wrap: anywhere;
  }

  .cl-kb-cmd-id {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cl-kb-cell-kbd {
    grid-column: 3;
    grid-row: 1;
    justify-self: end;
    align-self: start;
  }

  .cl-kb-row--no-when .cl-kb-cell-kbd {
    grid-column: 2;
  }

  .cl-kb-kbd {
    white-space: nowrap;
  }

  .cl-kb-cell-when {
    grid-column: 1;
    grid-row: 2;
    align-self: center;
  }

  .cl-kb-when {
    display: inline-block;
    max-width: 100%;
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .cl-kb-row--no-when .cl-kb-cell-when,
  .cl-kb-cell-when.is-empty {
    display: none;
  }

  .cl-kb-cell-source {
    grid-column: 2 / 4;
    grid-row: 2;
    justify-self: start;
    align-self: center;
  }

  .cl-kb-row--no-when .cl-kb-cell-source {
    grid-column: 1 / -1;
  }

  .cl-kb-cell-actions {
    grid-column: 1 / -1;
    grid-row: 3;
    text-align: left;
    white-space: normal;
    margin-top: 2px;
  }

  .cl-kb-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: 8px;
  }

  .cl-kb-action-btn {
    min-height: 36px;
    padding: 6px 12px;
  }

  .cl-kb-empty-row,
  .cl-kb-empty-row td {
    display: block;
    width: 100%;
  }
}

.cl-kb-recorder-backdrop {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  padding: 16px;
}

.cl-kb-recorder {
  width: min(460px, 100%);
  max-height: calc(100% - 16px);
  overflow-y: auto;
  background: var(--cl-bg-panel);
  border: 1px solid var(--cl-border-strong);
  border-radius: var(--cl-radius-lg, 10px);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cl-kb-recorder__title {
  font-size: var(--cl-text-sm, 0.8125rem);
  font-weight: 600;
  color: var(--cl-fg);
}

.cl-kb-recorder__target {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--cl-text-xs, 0.75rem);
  color: var(--cl-fg);
}

.cl-kb-recorder__capture {
  min-height: 48px;
  padding: 10px 12px;
  border-radius: var(--cl-radius-md, 6px);
  border: 2px solid var(--cl-accent);
  background: var(--cl-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.cl-kb-recorder__kbd {
  font-size: var(--cl-text-sm, 0.8125rem);
  padding: 4px 10px;
}

.cl-kb-recorder__raw {
  font-family: var(--cl-font-mono);
  font-size: var(--cl-text-2xs, 0.6875rem);
  color: var(--cl-fg-muted);
}

.cl-kb-recorder__placeholder {
  font-size: var(--cl-text-xs, 0.75rem);
  color: var(--cl-fg-muted);
}

.cl-kb-conflicts {
  padding: 10px 12px;
  border-radius: var(--cl-radius-md, 6px);
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.45);
  font-size: var(--cl-text-xs, 0.75rem);
  color: var(--cl-fg);
}

.cl-kb-conflicts__summary {
  font-weight: 600;
  margin-bottom: 4px;
}

.cl-kb-conflicts__list {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cl-kb-conflicts__list li {
  overflow-wrap: anywhere;
  word-break: break-word;
}

.cl-kb-recorder__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
`;

export function ensureKeybindingsStylesInjected(doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head) return;
  const existing =
    typeof targetDoc.getElementById === 'function'
      ? targetDoc.getElementById(KEYBINDINGS_STYLE_ID)
      : typeof targetDoc.head.querySelector === 'function'
        ? targetDoc.head.querySelector(`#${KEYBINDINGS_STYLE_ID}`)
        : null;
  if (existing) return;
  if (typeof targetDoc.createElement !== 'function') return;
  const styleEl = targetDoc.createElement('style');
  styleEl.id = KEYBINDINGS_STYLE_ID;
  styleEl.textContent = KEYBINDINGS_COMPONENT_CSS;
  targetDoc.head.appendChild(styleEl);
}

const LONE_MODIFIER_KEYS = new Set([
  'control',
  'ctrl',
  'meta',
  'cmd',
  'command',
  'alt',
  'option',
  'altgraph',
  'shift',
  'os',
  'super',
  'hyper',
  'dead'
]);

export function isLoneModifierKey(key: string): boolean {
  const norm = (key || '').trim().toLowerCase();
  return !norm || LONE_MODIFIER_KEYS.has(norm);
}

export function formatPortableChord(rawChord: string): string {
  const safeRaw = rawChord === ' ' ? 'space' : rawChord.replace(/\+ $/, '+space');
  const norm = normalizeKeyChord(safeRaw);
  if (!norm) return '';
  const parts = norm.split('+').filter(Boolean);
  return parts
    .map((part) => {
      if (part === 'mod') return 'Mod';
      if (part === 'alt') return 'Alt';
      if (part === 'shift') return 'Shift';
      if (part === 'enter') return 'Enter';
      if (part === 'escape') return 'Escape';
      if (part === ' ') return 'Space';
      if (/^f\d+$/i.test(part)) return part.toUpperCase();
      if (part.length === 1) return part.toLowerCase();
      return part[0].toUpperCase() + part.slice(1);
    })
    .join('+');
}

function extractLeadingHeaderComment(raw: string): string {
  if (!raw) return '';
  const lines = raw.split(/\r?\n/);
  const headerLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (headerLines.length > 0) headerLines.push('');
      continue;
    }
    if (trimmed.startsWith('//')) {
      headerLines.push(line);
      continue;
    }
    break;
  }
  while (headerLines.length > 0 && headerLines[headerLines.length - 1].trim() === '') {
    headerLines.pop();
  }
  return headerLines.length > 0 ? `${headerLines.join('\n')}\n` : '';
}

export function parseKeybindingsJsonc(raw: string): ParsedKeybindingsFile {
  const text = typeof raw === 'string' ? raw : '';
  const headerComment = extractLeadingHeaderComment(text);
  if (!text.trim()) {
    return {
      rules: [],
      hasSyntaxError: false,
      errorMessage: null,
      headerComment
    };
  }
  const parsed = parseJsonc<unknown>(text);
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    return {
      rules: [],
      hasSyntaxError: true,
      errorMessage: `Syntax error at line ${first.line}, column ${first.column}: ${first.message}`,
      headerComment
    };
  }
  if (!Array.isArray(parsed.value)) {
    return {
      rules: [],
      hasSyntaxError: true,
      errorMessage:
        'Expected .codelab/keybindings.json to contain a JSON array of keybinding rules.',
      headerComment
    };
  }
  const rules: KeybindingRule[] = [];
  for (const item of parsed.value) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (typeof rec.key === 'string' && typeof rec.command === 'string') {
        const rule: KeybindingRule = {
          key: rec.key,
          command: rec.command,
          ...(typeof rec.when === 'string' && rec.when.trim() ? { when: rec.when.trim() } : {}),
          ...(rec.args !== undefined ? { args: rec.args } : {})
        };
        rules.push(rule);
      }
    }
  }
  return {
    rules,
    hasSyntaxError: false,
    errorMessage: null,
    headerComment
  };
}

export function serializeKeybindingsJsonc(
  rules: readonly KeybindingRule[],
  headerComment = '',
  tabSize = 2
): string {
  const clean = rules.map((r) => {
    const obj: Record<string, unknown> = {
      key: r.key,
      command: r.command
    };
    if (r.when && r.when.trim()) {
      obj.when = r.when.trim();
    }
    if (r.args !== undefined) {
      obj.args = r.args;
    }
    return obj;
  });
  const body = `${JSON.stringify(clean, null, tabSize)}\n`;
  if (headerComment && headerComment.trim()) {
    const normalizedHeader = headerComment.endsWith('\n') ? headerComment : `${headerComment}\n`;
    return `${normalizedHeader}${body}`;
  }
  return body;
}

function extractSimpleEqualityGuard(expr: string): { key: string; value: string } | null {
  const m = /^\s*([a-zA-Z0-9_.-]+)\s*===?\s*['"]([^'"]+)['"]\s*$/.exec(expr);
  if (!m) return null;
  return { key: m[1], value: m[2] };
}

export function doWhenClausesOverlap(whenA?: string, whenB?: string): boolean {
  const a = (whenA || '').trim();
  const b = (whenB || '').trim();
  if (!a || !b) return true;
  if (a === b) return true;
  if (a === `!${b}` || b === `!${a}`) return false;
  const eqA = extractSimpleEqualityGuard(a);
  const eqB = extractSimpleEqualityGuard(b);
  if (eqA && eqB && eqA.key === eqB.key && eqA.value !== eqB.value) {
    return false;
  }
  return true;
}

export function findKeybindingConflicts(
  effectiveRules: readonly KeybindingRule[],
  commandsById: ReadonlyMap<string, CommandDescriptor>,
  targetCommandId: string,
  targetWhen: string | undefined,
  candidateChord: string,
  isMac = false
): KeybindingConflict[] {
  const normCandidate = normalizeKeyChord(candidateChord);
  if (!normCandidate) return [];
  const conflicts: KeybindingConflict[] = [];
  const seen = new Set<string>();

  for (const rule of effectiveRules) {
    if (rule.command === targetCommandId) continue;
    if (normalizeKeyChord(rule.key) !== normCandidate) continue;
    if (!doWhenClausesOverlap(targetWhen, rule.when)) continue;
    const dedupeKey = `${rule.command}::${rule.when || ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const cmd = commandsById.get(rule.command);
    conflicts.push({
      commandId: rule.command,
      title: cmd ? cmd.title : rule.command,
      key: rule.key,
      badge: formatShortcutBadge(rule.key, isMac),
      when: rule.when || '',
      source: rule.source ?? 'default'
    });
  }

  return conflicts;
}

export function buildKeybindingRows(
  effectiveRules: readonly KeybindingRule[],
  commands: readonly CommandDescriptor[],
  userRules: readonly KeybindingRule[],
  isMac = false
): KeybindingRow[] {
  const commandMap = new Map<string, CommandDescriptor>();
  for (const cmd of commands) {
    commandMap.set(cmd.id, cmd);
  }

  const commandsWithUserOverride = new Set<string>();
  for (const r of userRules) {
    const baseCmd = r.command.startsWith('-') ? r.command.slice(1) : r.command;
    if (baseCmd) commandsWithUserOverride.add(baseCmd);
  }

  const boundCommands = new Set<string>();
  const rows: KeybindingRow[] = [];

  for (let i = 0; i < effectiveRules.length; i++) {
    const rule = effectiveRules[i];
    boundCommands.add(rule.command);
    const cmd = commandMap.get(rule.command);
    const normKey = normalizeKeyChord(rule.key);
    rows.push({
      rowId: `rule:${i}:${rule.command}:${normKey}`,
      commandId: rule.command,
      title: cmd ? cmd.title : rule.command,
      category: cmd?.category || '',
      key: rule.key,
      normalizedKey: normKey,
      badge: formatShortcutBadge(rule.key, isMac),
      when: rule.when || '',
      source: rule.source ?? 'default',
      hasUserOverride: commandsWithUserOverride.has(rule.command),
      isUnbound: false
    });
  }

  for (const cmd of commands) {
    if (boundCommands.has(cmd.id)) continue;
    rows.push({
      rowId: `cmd:${cmd.id}`,
      commandId: cmd.id,
      title: cmd.title,
      category: cmd.category || '',
      key: '',
      normalizedKey: '',
      badge: '',
      when: cmd.when || '',
      source: 'unbound',
      hasUserOverride: commandsWithUserOverride.has(cmd.id),
      isUnbound: true
    });
  }

  rows.sort((a, b) => {
    if (a.isUnbound !== b.isUnbound) return a.isUnbound ? 1 : -1;
    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.commandId.localeCompare(b.commandId);
  });

  return rows;
}

export function filterKeybindingRows(
  rows: readonly KeybindingRow[],
  rawQuery: string
): KeybindingRow[] {
  const trimmed = (rawQuery || '').trim();
  if (!trimmed) return [...rows];

  const sourceFilters: string[] = [];
  const textTokens: string[] = [];

  for (const token of trimmed.split(/\s+/)) {
    const lower = token.toLowerCase();
    if (lower.startsWith('@source:')) {
      const val = lower.slice('@source:'.length).trim();
      if (val) sourceFilters.push(val);
    } else if (lower) {
      textTokens.push(lower);
    }
  }

  return rows.filter((row) => {
    if (sourceFilters.length > 0) {
      const matchesSource = sourceFilters.some((sf) => {
        if (sf === 'user') return row.source === 'user' || (row.isUnbound && row.hasUserOverride);
        return row.source === sf;
      });
      if (!matchesSource) return false;
    }

    if (textTokens.length === 0) return true;

    const haystack = [
      row.title,
      row.commandId,
      row.category,
      row.key,
      row.normalizedKey,
      row.badge,
      row.when,
      row.source
    ]
      .join(' ')
      .toLowerCase();

    return textTokens.every((tok) => haystack.includes(tok));
  });
}

export function applyKeybindingRebind(
  existingUserRules: readonly KeybindingRule[],
  target: KeybindingRow,
  newChordRaw: string
): KeybindingRule[] {
  const portableNewKey = formatPortableChord(newChordRaw);
  const normNewKey = normalizeKeyChord(portableNewKey);
  if (!normNewKey) return [...existingUserRules];

  const targetWhen = target.when.trim();
  const next: KeybindingRule[] = [];

  for (const r of existingUserRules) {
    // Drop a removal rule for the new chord on this same command
    if (r.command === `-${target.commandId}` && normalizeKeyChord(r.key) === normNewKey) {
      continue;
    }
    // Replace prior user binding on the same command & row key/when
    if (
      r.command === target.commandId &&
      target.source === 'user' &&
      normalizeKeyChord(r.key) === target.normalizedKey &&
      (r.when || '').trim() === targetWhen
    ) {
      continue;
    }
    next.push({ ...r });
  }

  // If rebinding a default or plugin binding to a different key, add a -command unbind for the old key
  if (
    !target.isUnbound &&
    (target.source === 'default' || target.source === 'plugin') &&
    target.normalizedKey &&
    target.normalizedKey !== normNewKey
  ) {
    const alreadyUnbound = next.some(
      (r) =>
        r.command === `-${target.commandId}` && normalizeKeyChord(r.key) === target.normalizedKey
    );
    if (!alreadyUnbound) {
      next.push({
        key: target.key,
        command: `-${target.commandId}`,
        ...(targetWhen ? { when: targetWhen } : {})
      });
    }
  }

  // Avoid duplicate identical positive user rule
  const alreadyHasNew = next.some(
    (r) =>
      r.command === target.commandId &&
      normalizeKeyChord(r.key) === normNewKey &&
      (r.when || '').trim() === targetWhen
  );
  if (!alreadyHasNew) {
    next.push({
      key: portableNewKey,
      command: target.commandId,
      ...(targetWhen ? { when: targetWhen } : {})
    });
  }

  return next;
}

export function applyKeybindingUnbind(
  existingUserRules: readonly KeybindingRule[],
  target: KeybindingRow
): KeybindingRule[] {
  if (target.isUnbound || !target.normalizedKey) {
    return [...existingUserRules];
  }

  const targetWhen = target.when.trim();

  if (target.source === 'user') {
    return existingUserRules.filter(
      (r) =>
        !(
          r.command === target.commandId &&
          normalizeKeyChord(r.key) === target.normalizedKey &&
          (r.when || '').trim() === targetWhen
        )
    );
  }

  const next = existingUserRules.map((r) => ({ ...r }));
  const alreadyUnbound = next.some(
    (r) => r.command === `-${target.commandId}` && normalizeKeyChord(r.key) === target.normalizedKey
  );
  if (!alreadyUnbound) {
    next.push({
      key: target.key,
      command: `-${target.commandId}`,
      ...(targetWhen ? { when: targetWhen } : {})
    });
  }
  return next;
}

export function applyKeybindingReset(
  existingUserRules: readonly KeybindingRule[],
  commandId: string
): KeybindingRule[] {
  return existingUserRules.filter((r) => r.command !== commandId && r.command !== `-${commandId}`);
}

export class KeybindingsEditorController implements IDisposable {
  private readonly opts: KeybindingsEditorOptions;
  private readonly isMac: boolean;
  private readonly disposables = new DisposableStore();
  private host: HTMLElement | null = null;
  private searchQuery = '';
  private selectedRowId: string | null = null;
  private allRows: KeybindingRow[] = [];
  private filteredRows: KeybindingRow[] = [];
  private parsedFile: ParsedKeybindingsFile = {
    rules: [],
    hasSyntaxError: false,
    errorMessage: null,
    headerComment: ''
  };
  private recordingRow: KeybindingRow | null = null;
  private recordedChord = '';
  private recordedConflicts: KeybindingConflict[] = [];
  private recorderModal: ModalDialogController | null = null;
  private recorderKeydownListener: ((e: KeyboardEvent) => void) | null = null;
  private modalKeydownListener: ((e: KeyboardEvent) => void) | null = null;
  private disposed = false;

  public constructor(opts: KeybindingsEditorOptions) {
    this.opts = opts;
    this.isMac = Boolean(opts.isMac);
  }

  public get isRecording(): boolean {
    return this.recordingRow !== null;
  }

  public mount(host: HTMLElement): void {
    ensureKeybindingsStylesInjected(host?.ownerDocument ?? undefined);
    this.host = host;
    this.disposables.add(
      this.opts.keybindings.onDidChangeKeybindings(() => {
        if (!this.disposed) {
          this.refresh();
        }
      })
    );
    this.disposables.add(
      this.opts.commands.onDidChangeCommands(() => {
        if (!this.disposed) {
          this.refresh();
        }
      })
    );

    this.renderShell();
    this.bindHostEvents();
    this.refresh();

    const searchInput = this.host.querySelector<HTMLInputElement>('[data-cl-kb-role="search"]');
    if (searchInput && typeof searchInput.focus === 'function') {
      searchInput.focus();
    }
  }

  public refresh(): void {
    if (this.disposed || !this.host) return;
    const rawJsonc = this.opts.readKeybindingsJsonc();
    this.parsedFile = parseKeybindingsJsonc(rawJsonc);
    const effective = this.opts.keybindings.getEffectiveRules();
    const commands = this.opts.commands.getCommands();
    this.allRows = buildKeybindingRows(effective, commands, this.parsedFile.rules, this.isMac);
    this.filteredRows = filterKeybindingRows(this.allRows, this.searchQuery);
    this.renderWarningBanner();
    this.renderRows();
    this.updateCountAndChips();
  }

  private renderShell(): void {
    if (!this.host) return;
    this.host.innerHTML = `
      <dialog class="codelab-dialog codelab-dialog--keybindings" closedby="any" aria-modal="true" aria-labelledby="cl-kb-dialog-title">
        <div class="codelab-modal cl-kb-modal" data-cl-kb-dialog="true">
          <div class="codelab-modal__header cl-kb-header">
            <div class="cl-kb-header__title-group">
              <h2 id="cl-kb-dialog-title" class="cl-kb-header__title">Keyboard Shortcuts</h2>
              <span class="cl-kb-header__count" data-cl-kb-role="count" role="status" aria-live="polite"></span>
            </div>
            <div class="cl-kb-header__actions">
              <button type="button" class="codelab-btn cl-kb-json-btn" data-cl-kb-action="open-json" aria-label="Open Keyboard Shortcuts (JSON)" title="Open Keyboard Shortcuts (JSON) (.codelab/keybindings.json)"><span class="cl-kb-json-btn__full">Open Keyboard Shortcuts (JSON)</span><span class="cl-kb-json-btn__short" aria-hidden="true">JSON</span></button>
              <button type="button" class="codelab-modal__close" data-cl-action="close-modal" aria-label="Close" title="Close (Esc)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>
            </div>
          </div>
          <div class="cl-kb-toolbar">
            <input
              type="search"
              class="cl-kb-search"
              data-cl-kb-role="search"
              placeholder="Search keybindings by command, ID, key chord, when, or @source:user / @source:default"
              aria-label="Search keyboard shortcuts"
              autocomplete="off"
              spellcheck="false"
            />
            <div class="cl-kb-chips" role="group" aria-label="Filter by source">
              <button type="button" class="cl-ui-chip cl-kb-chip" data-cl-kb-filter="">All</button>
              <button type="button" class="cl-ui-chip cl-kb-chip" data-cl-kb-filter="@source:user">User</button>
              <button type="button" class="cl-ui-chip cl-kb-chip" data-cl-kb-filter="@source:default">Default</button>
              <button type="button" class="cl-ui-chip cl-kb-chip" data-cl-kb-filter="@source:plugin">Plugin</button>
            </div>
          </div>
          <div class="cl-kb-warning-slot" data-cl-kb-role="warning-slot"></div>
          <div class="codelab-modal__body cl-kb-body">
            <div class="cl-kb-table-wrap">
              <table class="cl-kb-table" aria-label="Keyboard shortcuts list">
                <thead>
                  <tr>
                    <th scope="col">Command</th>
                    <th scope="col">Keybinding</th>
                    <th scope="col">When</th>
                    <th scope="col">Source</th>
                    <th scope="col" class="cl-kb-col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody data-cl-kb-role="tbody"></tbody>
              </table>
            </div>
          </div>
          <div class="cl-kb-recorder-slot" data-cl-kb-role="recorder-slot"></div>
        </div>
      </dialog>
    `;
  }

  private renderWarningBanner(): void {
    if (!this.host) return;
    const slot = this.host.querySelector<HTMLElement>('[data-cl-kb-role="warning-slot"]');
    if (!slot) return;
    if (!this.parsedFile.hasSyntaxError) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="cl-kb-warning" role="alert" data-cl-kb-role="syntax-warning">
        <span class="cl-kb-warning__text">
          <strong>.codelab/keybindings.json has syntax errors:</strong>
          ${escapeHtml(this.parsedFile.errorMessage || 'Invalid JSONC')} — fix the file before saving shortcut changes so existing rules are not overwritten.
        </span>
        <button type="button" class="codelab-btn cl-kb-warning__btn" data-cl-kb-action="open-json">Open keybindings.json</button>
      </div>
    `;
  }

  private updateCountAndChips(): void {
    if (!this.host) return;
    const countEl = this.host.querySelector<HTMLElement>('[data-cl-kb-role="count"]');
    if (countEl) {
      countEl.textContent =
        this.filteredRows.length === this.allRows.length
          ? `${this.allRows.length} commands`
          : `${this.filteredRows.length} of ${this.allRows.length}`;
    }
    const lowerQ = this.searchQuery.trim().toLowerCase();
    const chips = this.host.querySelectorAll<HTMLButtonElement>('[data-cl-kb-filter]');
    chips.forEach((chip) => {
      const f = (chip.getAttribute('data-cl-kb-filter') || '').toLowerCase();
      const active = f === '' ? !lowerQ.includes('@source:') : lowerQ.includes(f);
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  private renderRows(): void {
    if (!this.host) return;
    const tbody = this.host.querySelector<HTMLElement>('[data-cl-kb-role="tbody"]');
    if (!tbody) return;

    if (this.filteredRows.length === 0) {
      tbody.innerHTML = `
        <tr class="cl-kb-empty-row">
          <td colspan="5">No keyboard shortcuts match "${escapeHtml(this.searchQuery)}".</td>
        </tr>
      `;
      return;
    }

    const disableWrites = this.parsedFile.hasSyntaxError;
    tbody.innerHTML = this.filteredRows
      .map((row) => {
        const isSelected = row.rowId === this.selectedRowId;
        const kbdHtml = row.badge
          ? `<kbd class="cl-ui-kbd cl-kb-kbd">${escapeHtml(row.badge)}</kbd>`
          : `<span class="cl-kb-muted">—</span>`;
        const whenHtml = row.when
          ? `<code class="cl-kb-when">${escapeHtml(row.when)}</code>`
          : `<span class="cl-kb-muted">—</span>`;
        const sourceLabel = row.source === 'unbound' ? '—' : row.source;
        const sourceClass = `cl-kb-source cl-kb-source--${escapeHtml(row.source)}`;
        const disabledAttr = disableWrites ? ' disabled' : '';

        const hasWhen = Boolean(row.when);
        const rowClasses = [
          'cl-kb-row',
          isSelected ? 'is-selected' : '',
          !hasWhen ? 'cl-kb-row--no-when' : ''
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <tr class="${rowClasses}" data-cl-kb-row-id="${escapeHtml(row.rowId)}" data-cl-kb-command="${escapeHtml(row.commandId)}">
            <td class="cl-kb-cell-cmd" data-label="Command">
              <div class="cl-kb-cmd-title">${escapeHtml(row.title)}</div>
              <div class="cl-kb-cmd-id">${escapeHtml(row.commandId)}</div>
            </td>
            <td class="cl-kb-cell-kbd" data-label="Keybinding">${kbdHtml}</td>
            <td class="cl-kb-cell-when${hasWhen ? '' : ' is-empty'}" data-label="When">${whenHtml}</td>
            <td class="cl-kb-cell-source" data-label="Source"><span class="${sourceClass}">${escapeHtml(sourceLabel)}</span></td>
            <td class="cl-kb-cell-actions" data-label="Actions">
              <div class="cl-kb-actions">
                <button type="button" class="codelab-btn cl-kb-action-btn" data-cl-kb-action="edit" data-cl-kb-row-id="${escapeHtml(row.rowId)}" aria-label="Edit keybinding for ${escapeHtml(row.title)}"${disabledAttr}>Edit</button>
                ${
                  !row.isUnbound
                    ? `<button type="button" class="codelab-btn cl-kb-action-btn" data-cl-kb-action="unbind" data-cl-kb-row-id="${escapeHtml(row.rowId)}" aria-label="Unbind keybinding for ${escapeHtml(row.title)}"${disabledAttr}>Unbind</button>`
                    : ''
                }
                ${
                  row.hasUserOverride
                    ? `<button type="button" class="codelab-btn cl-kb-action-btn" data-cl-kb-action="reset" data-cl-kb-row-id="${escapeHtml(row.rowId)}" aria-label="Reset keybinding for ${escapeHtml(row.title)}"${disabledAttr}>Reset</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  private bindHostEvents(): void {
    if (!this.host) return;

    const onInput = (e: Event): void => {
      const target = e.target as HTMLElement | null;
      if (target && target.getAttribute('data-cl-kb-role') === 'search') {
        const input = target as HTMLInputElement;
        this.searchQuery = input.value || '';
        this.filteredRows = filterKeybindingRows(this.allRows, this.searchQuery);
        this.renderRows();
        this.updateCountAndChips();
      }
    };

    const onClick = (e: Event): void => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;

      const filterBtn = target.closest<HTMLElement>('[data-cl-kb-filter]');
      if (filterBtn) {
        const filterVal = filterBtn.getAttribute('data-cl-kb-filter') || '';
        const cleaned = this.searchQuery.replace(/@source:\S+/gi, '').trim();
        this.searchQuery = filterVal ? (cleaned ? `${filterVal} ${cleaned}` : filterVal) : cleaned;
        const searchInput = this.host?.querySelector<HTMLInputElement>(
          '[data-cl-kb-role="search"]'
        );
        if (searchInput) {
          searchInput.value = this.searchQuery;
          searchInput.focus();
        }
        this.filteredRows = filterKeybindingRows(this.allRows, this.searchQuery);
        this.renderRows();
        this.updateCountAndChips();
        return;
      }

      const actionBtn = target.closest<HTMLElement>('[data-cl-kb-action]');
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-cl-kb-action');
        if (action === 'open-json') {
          this.cancelRecording();
          this.opts.onOpenJson();
          return;
        }
        if (action === 'recorder-cancel') {
          this.cancelRecording();
          return;
        }
        if (action === 'recorder-confirm') {
          this.confirmRecording();
          return;
        }
        const rowId = actionBtn.getAttribute('data-cl-kb-row-id');
        const row = rowId ? this.allRows.find((r) => r.rowId === rowId) : undefined;
        if (!row) return;
        this.selectedRowId = row.rowId;
        if (action === 'edit') {
          this.startRecording(row);
        } else if (action === 'unbind') {
          this.handleUnbind(row);
        } else if (action === 'reset') {
          this.handleReset(row);
        }
        return;
      }

      const rowEl = target.closest<HTMLElement>('tr[data-cl-kb-row-id]');
      if (rowEl) {
        const rowId = rowEl.getAttribute('data-cl-kb-row-id');
        if (rowId && rowId !== this.selectedRowId) {
          this.selectedRowId = rowId;
          this.updateSelectedRowClass();
        }
      }
    };

    const onDblClick = (e: Event): void => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('button')) return;
      const rowEl = target.closest<HTMLElement>('tr[data-cl-kb-row-id]');
      if (!rowEl) return;
      const rowId = rowEl.getAttribute('data-cl-kb-row-id');
      const row = rowId ? this.allRows.find((r) => r.rowId === rowId) : undefined;
      if (row && !this.parsedFile.hasSyntaxError) {
        this.selectedRowId = row.rowId;
        this.startRecording(row);
      }
    };

    const onModalKeydown = (e: KeyboardEvent): void => {
      if (this.disposed || !this.host) return;
      if (this.recordingRow) return;
      if (e.key === 'Tab') {
        const dialog = this.host.querySelector<HTMLElement>('[data-cl-kb-dialog="true"]');
        if (!dialog) return;
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) return;
        const active =
          typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
        const idx = active ? focusables.indexOf(active) : -1;
        if (e.shiftKey) {
          if (idx <= 0) {
            e.preventDefault();
            focusables[focusables.length - 1].focus();
          }
        } else if (idx === -1 || idx >= focusables.length - 1) {
          e.preventDefault();
          focusables[0].focus();
        }
      }
    };

    this.modalKeydownListener = onModalKeydown;
    this.host.addEventListener('input', onInput);
    this.host.addEventListener('click', onClick);
    this.host.addEventListener('dblclick', onDblClick);
    this.host.addEventListener('keydown', onModalKeydown);

    this.disposables.add({
      dispose: () => {
        if (this.host) {
          this.host.removeEventListener('input', onInput);
          this.host.removeEventListener('click', onClick);
          this.host.removeEventListener('dblclick', onDblClick);
          if (this.modalKeydownListener) {
            this.host.removeEventListener('keydown', this.modalKeydownListener);
          }
        }
      }
    });
  }

  private updateSelectedRowClass(): void {
    if (!this.host) return;
    const rows = this.host.querySelectorAll<HTMLElement>('tr[data-cl-kb-row-id]');
    rows.forEach((tr) => {
      tr.classList.toggle(
        'is-selected',
        tr.getAttribute('data-cl-kb-row-id') === this.selectedRowId
      );
    });
  }

  private getFilteredRowIndex(rowId: string): number {
    return this.filteredRows.findIndex((r) => r.rowId === rowId);
  }

  private escapeAttrValue(value: string): string {
    return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(value)
      : value.replace(/["\\]/g, '\\$&');
  }

  private restoreRowFocus(commandId: string, fallbackIndex: number, preferredRowId?: string): void {
    if (!this.host || this.disposed) return;

    if (preferredRowId) {
      const preferredEditBtn = this.host.querySelector<HTMLElement>(
        `[data-cl-kb-action="edit"][data-cl-kb-row-id="${this.escapeAttrValue(preferredRowId)}"]`
      );
      if (preferredEditBtn && typeof preferredEditBtn.focus === 'function') {
        preferredEditBtn.focus();
        return;
      }
    }

    const matchingRow = this.host.querySelector<HTMLElement>(
      `tr[data-cl-kb-command="${this.escapeAttrValue(commandId)}"]`
    );
    const matchingEditBtn = matchingRow?.querySelector<HTMLElement>('[data-cl-kb-action="edit"]');
    if (matchingEditBtn && typeof matchingEditBtn.focus === 'function') {
      matchingEditBtn.focus();
      return;
    }

    const rowEls = Array.from(this.host.querySelectorAll<HTMLElement>('tr[data-cl-kb-row-id]'));
    if (rowEls.length > 0) {
      const clampedIdx = Math.max(0, Math.min(fallbackIndex, rowEls.length - 1));
      const fallbackEditBtn = rowEls[clampedIdx]?.querySelector<HTMLElement>(
        '[data-cl-kb-action="edit"]'
      );
      if (fallbackEditBtn && typeof fallbackEditBtn.focus === 'function') {
        fallbackEditBtn.focus();
        return;
      }
    }

    const searchInput = this.host.querySelector<HTMLInputElement>('[data-cl-kb-role="search"]');
    if (searchInput && typeof searchInput.focus === 'function') {
      searchInput.focus();
    }
  }

  private teardownRecorder(): void {
    this.detachRecorderListener();
    if (this.recorderModal) {
      const modal = this.recorderModal;
      this.recorderModal = null;
      modal.close({ restoreFocus: false });
      modal.dispose();
    }
    const slot = this.host?.querySelector<HTMLElement>('[data-cl-kb-role="recorder-slot"]');
    if (slot) {
      slot.innerHTML = '';
    }
  }

  private startRecording(row: KeybindingRow): void {
    if (this.parsedFile.hasSyntaxError || !this.host) return;
    this.teardownRecorder();
    this.recordingRow = row;
    this.recordedChord = '';
    this.recordedConflicts = [];
    this.opts.onRecordingChange?.(true);
    this.mountRecorderShell(row);

    const recorderEl = this.host.querySelector<HTMLElement>('[data-cl-kb-recorder="active"]');
    const modalRoot = this.host.querySelector<HTMLElement>('[data-cl-kb-dialog="true"]');
    if (recorderEl) {
      this.recorderModal = new ModalDialogController(recorderEl as unknown as HTMLDialogElement, {
        inertScopeRoot: modalRoot,
        closeOnBackdropClick: false,
        closeOnEscape: true,
        onRequestClose: (reason) => {
          if (reason === 'escape') {
            this.cancelRecording();
          }
          return false;
        }
      });
      this.recorderModal.open({ initialFocus: '[data-cl-kb-role="capture-box"]' });
    } else {
      const captureBox = this.host.querySelector<HTMLElement>('[data-cl-kb-role="capture-box"]');
      if (captureBox && typeof captureBox.focus === 'function') {
        captureBox.focus();
      }
    }

    this.attachRecorderListener();
  }

  private cancelRecording(): void {
    if (!this.recordingRow) return;
    const prevRow = this.recordingRow;
    const fallbackIndex = this.getFilteredRowIndex(prevRow.rowId);
    this.recordingRow = null;
    this.recordedChord = '';
    this.recordedConflicts = [];
    this.teardownRecorder();
    this.opts.onRecordingChange?.(false);
    this.restoreRowFocus(prevRow.commandId, fallbackIndex, prevRow.rowId);
  }

  private confirmRecording(): void {
    if (!this.recordingRow || !this.recordedChord) return;
    const latest = parseKeybindingsJsonc(this.opts.readKeybindingsJsonc());
    if (latest.hasSyntaxError) {
      this.parsedFile = latest;
      this.renderWarningBanner();
      this.cancelRecording();
      return;
    }

    const targetRow = this.recordingRow;
    const fallbackIndex = this.getFilteredRowIndex(targetRow.rowId);
    const nextRules = applyKeybindingRebind(latest.rules, targetRow, this.recordedChord);
    const serialized = serializeKeybindingsJsonc(nextRules, latest.headerComment);
    this.recordingRow = null;
    this.recordedChord = '';
    this.recordedConflicts = [];
    this.teardownRecorder();
    this.opts.onRecordingChange?.(false);

    this.opts.writeKeybindingsJsonc(serialized, nextRules);
    this.refresh();
    this.restoreRowFocus(targetRow.commandId, fallbackIndex);
  }

  private handleUnbind(row: KeybindingRow): void {
    const latest = parseKeybindingsJsonc(this.opts.readKeybindingsJsonc());
    if (latest.hasSyntaxError) {
      this.parsedFile = latest;
      this.renderWarningBanner();
      return;
    }
    const fallbackIndex = this.getFilteredRowIndex(row.rowId);
    const nextRules = applyKeybindingUnbind(latest.rules, row);
    const serialized = serializeKeybindingsJsonc(nextRules, latest.headerComment);
    this.opts.writeKeybindingsJsonc(serialized, nextRules);
    this.refresh();
    this.restoreRowFocus(row.commandId, fallbackIndex);
  }

  private handleReset(row: KeybindingRow): void {
    const latest = parseKeybindingsJsonc(this.opts.readKeybindingsJsonc());
    if (latest.hasSyntaxError) {
      this.parsedFile = latest;
      this.renderWarningBanner();
      return;
    }
    const fallbackIndex = this.getFilteredRowIndex(row.rowId);
    const nextRules = applyKeybindingReset(latest.rules, row.commandId);
    const serialized = serializeKeybindingsJsonc(nextRules, latest.headerComment);
    this.opts.writeKeybindingsJsonc(serialized, nextRules);
    this.refresh();
    this.restoreRowFocus(row.commandId, fallbackIndex);
  }

  private attachRecorderListener(): void {
    this.detachRecorderListener();
    if (typeof document === 'undefined') return;

    const listener = (e: KeyboardEvent): void => {
      if (!this.recordingRow || this.disposed) return;

      const noMods = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;

      if (e.key === 'Escape' && noMods) {
        e.preventDefault();
        e.stopPropagation();
        this.cancelRecording();
        return;
      }

      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const recorderEl = this.host?.querySelector<HTMLElement>('[data-cl-kb-recorder="active"]');
      const activeActionBtn =
        activeEl &&
        recorderEl &&
        typeof recorderEl.contains === 'function' &&
        recorderEl.contains(activeEl) &&
        typeof activeEl.closest === 'function'
          ? activeEl.closest<HTMLButtonElement>('button[data-cl-kb-action]')
          : null;
      const isSpace = e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space';

      if (activeActionBtn) {
        if (noMods && (e.key === 'Enter' || isSpace)) {
          // Allow native keyboard activation of the focused recorder button
          return;
        }
        // Suppress global workbench shortcuts without recording chords while a button has focus
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const captureBox = this.host?.querySelector<HTMLElement>('[data-cl-kb-role="capture-box"]');
      const captureBoxFocused = Boolean(captureBox && activeEl === captureBox);

      if (e.key === 'Enter' && noMods) {
        e.preventDefault();
        e.stopPropagation();
        if (captureBoxFocused && this.recordedChord) {
          this.confirmRecording();
        }
        return;
      }

      // Suppress global workbench shortcuts for all other key presses while recording
      e.preventDefault();
      e.stopPropagation();

      if (isLoneModifierKey(e.key)) {
        return;
      }

      const rawChord = eventToChord(e);
      if (!rawChord) return;
      this.recordedChord = formatPortableChord(rawChord);

      const commandsById = new Map<string, CommandDescriptor>();
      for (const cmd of this.opts.commands.getCommands()) {
        commandsById.set(cmd.id, cmd);
      }
      this.recordedConflicts = findKeybindingConflicts(
        this.opts.keybindings.getEffectiveRules(),
        commandsById,
        this.recordingRow.commandId,
        this.recordingRow.when,
        rawChord,
        this.isMac
      );

      this.updateRecorderContent();
      if (captureBox && activeEl !== captureBox && typeof captureBox.focus === 'function') {
        captureBox.focus();
      }
    };

    this.recorderKeydownListener = listener;
    document.addEventListener('keydown', listener, true);
  }

  private detachRecorderListener(): void {
    if (this.recorderKeydownListener && typeof document !== 'undefined') {
      document.removeEventListener('keydown', this.recorderKeydownListener, true);
    }
    this.recorderKeydownListener = null;
  }

  private mountRecorderShell(row: KeybindingRow): void {
    if (!this.host) return;
    const slot = this.host.querySelector<HTMLElement>('[data-cl-kb-role="recorder-slot"]');
    if (!slot) return;

    slot.innerHTML = `
      <div class="cl-kb-recorder-backdrop">
        <div class="cl-kb-recorder" role="dialog" aria-modal="true" aria-labelledby="cl-kb-recorder-title" data-cl-kb-recorder="active">
          <h3 id="cl-kb-recorder-title" class="cl-kb-recorder__title">Press desired key combination and then press ENTER</h3>
          <div class="cl-kb-recorder__target">
            <span>${escapeHtml(row.title)}</span>
            <span class="cl-kb-cmd-id">${escapeHtml(row.commandId)}</span>
          </div>
          <div class="cl-kb-recorder__capture" tabindex="0" role="textbox" aria-readonly="true" aria-label="Keybinding input for ${escapeHtml(row.title)}" data-cl-kb-role="capture-box">
            <span class="cl-kb-recorder__placeholder">Listening for key chord… (Esc to cancel)</span>
          </div>
          <div class="codelab-sr-only" role="status" aria-live="polite" aria-atomic="true" data-cl-kb-role="recorder-status"></div>
          <div data-cl-kb-role="conflicts-slot"></div>
          <div class="cl-kb-recorder__actions">
            <button type="button" class="codelab-btn" data-cl-kb-action="recorder-cancel">Cancel (Esc)</button>
            <button type="button" class="codelab-btn codelab-btn--primary" data-cl-kb-action="recorder-confirm" disabled>Save Keybinding (Enter)</button>
          </div>
        </div>
      </div>
    `;
  }

  private updateRecorderContent(): void {
    if (!this.host || !this.recordingRow) return;
    const badge = this.recordedChord ? formatShortcutBadge(this.recordedChord, this.isMac) : '';
    const captureBox = this.host.querySelector<HTMLElement>('[data-cl-kb-role="capture-box"]');
    if (captureBox) {
      captureBox.innerHTML = badge
        ? `<kbd class="cl-ui-kbd cl-kb-recorder__kbd">${escapeHtml(badge)}</kbd><span class="cl-kb-recorder__raw">${escapeHtml(this.recordedChord)}</span>`
        : `<span class="cl-kb-recorder__placeholder">Listening for key chord… (Esc to cancel)</span>`;
    }

    const conflictCount = this.recordedConflicts.length;
    const conflictsSlot = this.host.querySelector<HTMLElement>(
      '[data-cl-kb-role="conflicts-slot"]'
    );
    if (conflictsSlot) {
      conflictsSlot.innerHTML =
        conflictCount > 0
          ? `
            <div class="cl-kb-conflicts" role="alert" data-cl-kb-role="conflicts">
              <div class="cl-kb-conflicts__summary">
                ${conflictCount} existing ${conflictCount === 1 ? 'command has' : 'commands have'} this keybinding:
              </div>
              <ul class="cl-kb-conflicts__list">
                ${this.recordedConflicts
                  .map(
                    (c) =>
                      `<li><strong>${escapeHtml(c.title)}</strong> <span class="cl-kb-cmd-id">(${escapeHtml(c.commandId)})</span>${c.when ? ` <code class="cl-kb-when">${escapeHtml(c.when)}</code>` : ''}</li>`
                  )
                  .join('')}
              </ul>
            </div>
          `
          : '';
    }

    const statusEl = this.host.querySelector<HTMLElement>('[data-cl-kb-role="recorder-status"]');
    if (statusEl) {
      if (!this.recordedChord) {
        statusEl.textContent = '';
      } else if (conflictCount > 0) {
        statusEl.textContent = `Recorded ${badge} (${this.recordedChord}). ${conflictCount} existing ${conflictCount === 1 ? 'command has' : 'commands have'} this keybinding. Press Enter to save or Escape to cancel.`;
      } else {
        statusEl.textContent = `Recorded ${badge} (${this.recordedChord}). Press Enter to save or Escape to cancel.`;
      }
    }

    const confirmBtn = this.host.querySelector<HTMLButtonElement>(
      '[data-cl-kb-action="recorder-confirm"]'
    );
    if (confirmBtn) {
      confirmBtn.disabled = !this.recordedChord;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const wasRecording = this.recordingRow !== null;
    this.recordingRow = null;
    this.teardownRecorder();
    if (wasRecording) {
      this.opts.onRecordingChange?.(false);
    }
    this.disposables.dispose();
    this.host = null;
  }
}
