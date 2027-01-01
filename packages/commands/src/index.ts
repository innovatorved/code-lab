import {
  CodeLabError,
  createServiceId,
  Emitter,
  type Event,
  type IDisposable,
  toDisposable
} from '@code-lab/core';

export type ContextValue = string | number | boolean | null | undefined;

export interface IContextKeyService extends IDisposable {
  readonly onDidChangeContext: Event<string>;
  setContext(key: string, value: ContextValue): void;
  getContext(key: string): ContextValue;
  deleteContext(key: string): void;
  evaluateWhen(expression: string | undefined): boolean;
}

export const IContextKeyServiceId = createServiceId<IContextKeyService>('code-lab.contextKeys');

interface WhenToken {
  type: 'ident' | 'str' | 'num' | 'op' | 'lparen' | 'rparen';
  value: string;
}

function tokenizeWhen(expr: string): WhenToken[] {
  const tokens: WhenToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=' || two === '=~') {
      const three = expr.slice(i, i + 3);
      if (three === '===' || three === '!==') {
        tokens.push({ type: 'op', value: three.slice(0, 2) });
        i += 3;
      } else {
        tokens.push({ type: 'op', value: two });
        i += 2;
      }
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'op', value: '!' });
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let val = '';
      i++;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          val += expr[i + 1];
          i += 2;
        } else {
          val += expr[i];
          i++;
        }
      }
      if (i < expr.length) i++;
      tokens.push({ type: 'str', value: val });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i++];
      }
      tokens.push({ type: 'num', value: num });
      continue;
    }
    let ident = '';
    while (i < expr.length && !/[\s()!&|=]/.test(expr[i])) {
      ident += expr[i++];
    }
    if (ident) {
      tokens.push({ type: 'ident', value: ident });
    } else {
      i++;
    }
  }
  return tokens;
}

export const MAX_WHEN_EXPRESSION_LENGTH = 512;
export const MAX_WHEN_REGEX_LENGTH = 128;
export const MAX_WHEN_REGEX_INPUT_LENGTH = 1024;
export const MAX_WHEN_REGEX_CACHE_SIZE = 256;
export const MAX_WHEN_REGEX_QUANTIFIER_BOUND = 1000;

export interface WhenValidationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

interface ParsedQuantifier {
  readonly nextIndex: number;
  readonly isRepeating: boolean;
  readonly isUnbounded: boolean;
  readonly exceedsBound: boolean;
}

interface RegexBranchInfo {
  length: number;
  firstLiteral: string | null;
  complexFirst: boolean;
}

interface RegexGroupFrame {
  hasQuantifier: boolean;
  hasInnerAlternation: boolean;
  branches: RegexBranchInfo[];
}

function parseRegexQuantifier(pattern: string, start: number): ParsedQuantifier | null {
  if (start >= pattern.length) return null;
  const ch = pattern[start];
  if (ch === '+' || ch === '*' || ch === '?') {
    let next = start + 1;
    if (next < pattern.length && pattern[next] === '?') next++;
    return {
      nextIndex: next,
      isRepeating: ch === '+' || ch === '*',
      isUnbounded: ch === '+' || ch === '*',
      exceedsBound: false
    };
  }
  if (ch === '{') {
    const match = pattern.slice(start).match(/^\{(\d+)(?:,(\d*))?\}/);
    if (!match) return null;
    const min = Number(match[1]);
    const hasComma = match[2] !== undefined;
    const max = !hasComma ? min : match[2] === '' ? Infinity : Number(match[2]);
    let next = start + match[0].length;
    if (next < pattern.length && pattern[next] === '?') next++;
    const exceedsBound =
      min > MAX_WHEN_REGEX_QUANTIFIER_BOUND ||
      (Number.isFinite(max) && max > MAX_WHEN_REGEX_QUANTIFIER_BOUND);
    return {
      nextIndex: next,
      isRepeating: max >= 2,
      isUnbounded: !Number.isFinite(max),
      exceedsBound
    };
  }
  return null;
}

function hasOverlappingAlternation(
  branches: readonly RegexBranchInfo[],
  ignoreCase: boolean
): boolean {
  if (branches.length <= 1) return false;
  const seenLiterals = new Set<string>();
  for (const branch of branches) {
    if (branch.length === 0 || branch.complexFirst || branch.firstLiteral === null) {
      return true;
    }
    const key = ignoreCase ? branch.firstLiteral.toLowerCase() : branch.firstLiteral;
    if (seenLiterals.has(key)) {
      return true;
    }
    seenLiterals.add(key);
  }
  return false;
}

export function validateWhenRegex(pattern: string, flags = ''): WhenValidationResult {
  if (typeof pattern !== 'string') {
    return { valid: false, reason: 'Regex pattern must be a string' };
  }
  if (pattern.length > MAX_WHEN_REGEX_LENGTH) {
    return {
      valid: false,
      reason: `Regex pattern exceeds maximum length of ${MAX_WHEN_REGEX_LENGTH} characters`
    };
  }
  if (typeof flags !== 'string' || !/^[gimsuy]*$/.test(flags)) {
    return { valid: false, reason: 'Invalid regex flags' };
  }
  const flagSet = new Set<string>();
  for (const f of flags) {
    if (flagSet.has(f)) {
      return { valid: false, reason: `Duplicate regex flag '${f}'` };
    }
    flagSet.add(f);
  }

  const ignoreCase = flagSet.has('i');
  const rootFrame: RegexGroupFrame = {
    hasQuantifier: false,
    hasInnerAlternation: false,
    branches: [{ length: 0, firstLiteral: null, complexFirst: false }]
  };
  const stack: RegexGroupFrame[] = [rootFrame];
  let unboundedWildcardCount = 0;

  const recordAtom = (
    frame: RegexGroupFrame,
    literal: string | null,
    isWildcard: boolean,
    quantifier: ParsedQuantifier | null
  ): void => {
    const branch = frame.branches[frame.branches.length - 1];
    if (branch.length === 0) {
      if (literal !== null) {
        branch.firstLiteral = literal;
      } else {
        branch.complexFirst = true;
      }
    }
    branch.length++;
    if (quantifier) {
      frame.hasQuantifier = true;
      if (isWildcard && quantifier.isUnbounded) {
        unboundedWildcardCount++;
      }
    }
  };

  let i = 0;
  while (i < pattern.length) {
    const frame = stack[stack.length - 1];
    const ch = pattern[i];

    if (ch === '\\') {
      if (i + 1 >= pattern.length) {
        return { valid: false, reason: 'Trailing backslash in regex pattern' };
      }
      const esc = pattern[i + 1];
      if (esc >= '1' && esc <= '9') {
        return { valid: false, reason: 'Backreferences are not allowed in when-clause regexes' };
      }
      if (esc === 'k') {
        return {
          valid: false,
          reason: 'Named backreferences are not allowed in when-clause regexes'
        };
      }
      const isComplexEscape =
        esc === 'd' ||
        esc === 'D' ||
        esc === 'w' ||
        esc === 'W' ||
        esc === 's' ||
        esc === 'S' ||
        esc === 'b' ||
        esc === 'B' ||
        esc === 'p' ||
        esc === 'P';
      let nextIdx = i + 2;
      if ((esc === 'x' || esc === 'u') && nextIdx < pattern.length) {
        if (esc === 'x' && /^[0-9a-fA-F]{2}/.test(pattern.slice(nextIdx))) {
          nextIdx += 2;
        } else if (esc === 'u') {
          const braceMatch = pattern.slice(nextIdx).match(/^\{[0-9a-fA-F]+\}/);
          if (braceMatch) {
            nextIdx += braceMatch[0].length;
          } else if (/^[0-9a-fA-F]{4}/.test(pattern.slice(nextIdx))) {
            nextIdx += 4;
          }
        }
      } else if ((esc === 'p' || esc === 'P') && pattern[nextIdx] === '{') {
        const closeBrace = pattern.indexOf('}', nextIdx + 1);
        if (closeBrace !== -1) nextIdx = closeBrace + 1;
      }
      const q = parseRegexQuantifier(pattern, nextIdx);
      if (q && q.exceedsBound) {
        return { valid: false, reason: 'Regex quantifier bound is too large' };
      }
      recordAtom(frame, isComplexEscape ? null : esc, false, q);
      i = q ? q.nextIndex : nextIdx;
      continue;
    }

    if (ch === '[') {
      let j = i + 1;
      let closed = false;
      while (j < pattern.length) {
        if (pattern[j] === '\\') {
          j += 2;
          continue;
        }
        if (pattern[j] === ']') {
          closed = true;
          j++;
          break;
        }
        j++;
      }
      if (!closed) {
        return { valid: false, reason: 'Unterminated character class in regex pattern' };
      }
      const q = parseRegexQuantifier(pattern, j);
      if (q && q.exceedsBound) {
        return { valid: false, reason: 'Regex quantifier bound is too large' };
      }
      const classBody = pattern.slice(i, j);
      const isWildcardClass = classBody === '[\\s\\S]' || classBody === '[\\S\\s]';
      recordAtom(frame, null, isWildcardClass, q);
      i = q ? q.nextIndex : j;
      continue;
    }

    if (ch === '(') {
      let nextIdx = i + 1;
      if (pattern[nextIdx] === '?') {
        nextIdx++;
        if (pattern[nextIdx] === ':' || pattern[nextIdx] === '=' || pattern[nextIdx] === '!') {
          nextIdx++;
        } else if (pattern[nextIdx] === '<') {
          nextIdx++;
          if (pattern[nextIdx] === '=' || pattern[nextIdx] === '!') {
            nextIdx++;
          } else {
            const closeName = pattern.indexOf('>', nextIdx);
            if (closeName !== -1) nextIdx = closeName + 1;
          }
        }
      }
      stack.push({
        hasQuantifier: false,
        hasInnerAlternation: false,
        branches: [{ length: 0, firstLiteral: null, complexFirst: false }]
      });
      i = nextIdx;
      continue;
    }

    if (ch === ')') {
      if (stack.length <= 1) {
        return { valid: false, reason: 'Unmatched closing parenthesis in regex pattern' };
      }
      const closedFrame = stack.pop()!;
      const parent = stack[stack.length - 1];
      const q = parseRegexQuantifier(pattern, i + 1);
      if (q && q.exceedsBound) {
        return { valid: false, reason: 'Regex quantifier bound is too large' };
      }
      if (q && q.isRepeating) {
        if (closedFrame.hasQuantifier) {
          return {
            valid: false,
            reason: 'Nested quantifiers are not allowed in when-clause regexes'
          };
        }
        if (closedFrame.hasInnerAlternation) {
          return {
            valid: false,
            reason: 'Nested alternations inside quantified groups are not allowed'
          };
        }
        if (hasOverlappingAlternation(closedFrame.branches, ignoreCase)) {
          return {
            valid: false,
            reason: 'Overlapping alternation inside quantified group is not allowed'
          };
        }
      }
      if (closedFrame.hasQuantifier || q !== null) {
        parent.hasQuantifier = true;
      }
      if (closedFrame.branches.length > 1 || closedFrame.hasInnerAlternation) {
        parent.hasInnerAlternation = true;
      }
      const parentBranch = parent.branches[parent.branches.length - 1];
      if (parentBranch.length === 0) {
        parentBranch.complexFirst = true;
      }
      parentBranch.length++;
      i = q ? q.nextIndex : i + 1;
      continue;
    }

    if (ch === '|') {
      frame.branches.push({ length: 0, firstLiteral: null, complexFirst: false });
      i++;
      continue;
    }

    if (ch === '^' || ch === '$') {
      const branch = frame.branches[frame.branches.length - 1];
      if (branch.length === 0) {
        branch.complexFirst = true;
      }
      i++;
      continue;
    }

    const q = parseRegexQuantifier(pattern, i + 1);
    if (q && q.exceedsBound) {
      return { valid: false, reason: 'Regex quantifier bound is too large' };
    }
    const isDot = ch === '.';
    recordAtom(frame, isDot ? null : ch, isDot, q);
    i = q ? q.nextIndex : i + 1;
  }

  if (stack.length !== 1) {
    return { valid: false, reason: 'Unterminated group in regex pattern' };
  }
  if (unboundedWildcardCount >= 3) {
    return {
      valid: false,
      reason: 'Too many unbounded wildcard quantifiers in when-clause regex'
    };
  }

  return { valid: true };
}

export function isSafeWhenRegex(pattern: string, flags = ''): boolean {
  return validateWhenRegex(pattern, flags).valid;
}

const compiledWhenRegexCache = new Map<string, RegExp | null>();

function parseWhenRegexLiteral(raw: string): { patternRaw: string; flags: string } {
  const reMatch = raw.match(/^\/([\s\S]*)\/([gimsuy]*)$/);
  return {
    patternRaw: reMatch ? reMatch[1] : raw,
    flags: reMatch ? reMatch[2] : ''
  };
}

function compileSafeWhenRegex(patternRaw: string, flags: string): RegExp | null {
  const cacheKey = `${flags}\0${patternRaw}`;
  if (compiledWhenRegexCache.has(cacheKey)) {
    return compiledWhenRegexCache.get(cacheKey) ?? null;
  }

  let compiled: RegExp | null = null;
  if (validateWhenRegex(patternRaw, flags).valid) {
    try {
      compiled = new RegExp(patternRaw, flags);
    } catch {
      compiled = null;
    }
  }

  if (compiledWhenRegexCache.size >= MAX_WHEN_REGEX_CACHE_SIZE) {
    const oldestKey = compiledWhenRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      compiledWhenRegexCache.delete(oldestKey);
    }
  }
  compiledWhenRegexCache.set(cacheKey, compiled);
  return compiled;
}

export function validateWhenExpression(expression: unknown): WhenValidationResult {
  if (expression === undefined) {
    return { valid: true };
  }
  if (typeof expression !== 'string') {
    return { valid: false, reason: '"when" expression must be a string' };
  }
  const trimmed = expression.trim();
  if (!trimmed) {
    return { valid: true };
  }
  if (trimmed.length > MAX_WHEN_EXPRESSION_LENGTH) {
    return {
      valid: false,
      reason: `"when" expression exceeds maximum length of ${MAX_WHEN_EXPRESSION_LENGTH} characters`
    };
  }

  const tokens = tokenizeWhen(trimmed);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'op' && tok.value === '=~') {
      const rhsTok = tokens[i + 1];
      if (!rhsTok) {
        return { valid: false, reason: 'Missing regex pattern after "=~" operator' };
      }
      const { patternRaw, flags } = parseWhenRegexLiteral(rhsTok.value);
      const regexCheck = validateWhenRegex(patternRaw, flags);
      if (!regexCheck.valid) {
        return regexCheck;
      }
      if (!compileSafeWhenRegex(patternRaw, flags)) {
        return { valid: false, reason: 'Invalid regular expression in "when" clause' };
      }
    }
  }
  return { valid: true };
}

export class ContextKeyService implements IContextKeyService {
  private readonly store = new Map<string, ContextValue>();
  private readonly changeEmitter = new Emitter<string>({ name: 'context.change' });

  public get onDidChangeContext(): Event<string> {
    return this.changeEmitter.event;
  }

  public setContext(key: string, value: ContextValue): void {
    if (this.store.get(key) === value) return;
    this.store.set(key, value);
    this.changeEmitter.fire(key);
  }

  public getContext(key: string): ContextValue {
    return this.store.get(key);
  }

  public deleteContext(key: string): void {
    if (this.store.delete(key)) {
      this.changeEmitter.fire(key);
    }
  }

  public evaluateWhen(expression: string | undefined): boolean {
    if (expression === undefined || expression === null) return true;
    if (typeof expression !== 'string') return false;
    const trimmed = expression.trim();
    if (!trimmed) return true;
    if (trimmed.length > MAX_WHEN_EXPRESSION_LENGTH) return false;
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;

    const tokens = tokenizeWhen(trimmed);
    let pos = 0;

    const resolveScalar = (tok: WhenToken | undefined): ContextValue => {
      if (!tok) return undefined;
      if (tok.type === 'str') return tok.value;
      if (tok.type === 'num') return Number(tok.value);
      if (tok.value === 'true') return true;
      if (tok.value === 'false') return false;
      if (tok.value === 'null') return null;
      return this.store.get(tok.value);
    };

    const parseOr = (): boolean => {
      let left = parseAnd();
      while (pos < tokens.length && tokens[pos].type === 'op' && tokens[pos].value === '||') {
        pos++;
        const right = parseAnd();
        left = left || right;
      }
      return left;
    };

    const parseAnd = (): boolean => {
      let left = parseUnary();
      while (pos < tokens.length && tokens[pos].type === 'op' && tokens[pos].value === '&&') {
        pos++;
        const right = parseUnary();
        left = left && right;
      }
      return left;
    };

    const parseUnary = (): boolean => {
      if (pos < tokens.length && tokens[pos].type === 'op' && tokens[pos].value === '!') {
        pos++;
        return !parseUnary();
      }
      return parsePrimary();
    };

    const parsePrimary = (): boolean => {
      const tok = tokens[pos];
      if (!tok) return false;
      if (tok.type === 'lparen') {
        pos++;
        const val = parseOr();
        if (pos < tokens.length && tokens[pos].type === 'rparen') pos++;
        return val;
      }
      pos++;
      const next = tokens[pos];
      if (
        next &&
        next.type === 'op' &&
        (next.value === '==' || next.value === '!=' || next.value === '=~')
      ) {
        pos++;
        const rhsTok = tokens[pos++];
        const lhsVal = resolveScalar(tok);
        if (next.value === '=~' && rhsTok) {
          const input = String(lhsVal ?? '');
          if (input.length > MAX_WHEN_REGEX_INPUT_LENGTH) {
            return false;
          }
          const { patternRaw, flags } = parseWhenRegexLiteral(rhsTok.value);
          const compiled = compileSafeWhenRegex(patternRaw, flags);
          if (!compiled) {
            return false;
          }
          compiled.lastIndex = 0;
          return compiled.test(input);
        }
        const rhsVal = resolveScalar(rhsTok);
        const eq =
          lhsVal === undefined || rhsVal === undefined
            ? lhsVal === rhsVal
            : String(lhsVal) === String(rhsVal);
        return next.value === '==' ? eq : !eq;
      }
      return Boolean(resolveScalar(tok));
    };

    return parseOr();
  }

  public dispose(): void {
    this.store.clear();
    this.changeEmitter.dispose();
  }
}

export type CommandHandler<Args extends unknown[] = unknown[], Result = unknown> = (
  ...args: Args
) => Result | Promise<Result>;

export interface CommandDescriptor {
  readonly id: string;
  readonly title: string;
  readonly category?: string;
  readonly when?: string;
  readonly icon?: string;
  readonly handler: CommandHandler;
}

export interface CommandExecutionEvent {
  readonly id: string;
  readonly args: readonly unknown[];
}

export interface ICommandRegistry extends IDisposable {
  readonly onDidChangeCommands: Event<string>;
  readonly onDidExecuteCommand: Event<CommandExecutionEvent>;
  registerCommand(descriptor: CommandDescriptor): IDisposable;
  hasCommand(id: string): boolean;
  getCommand(id: string): CommandDescriptor | undefined;
  getCommands(contextKeys?: IContextKeyService): CommandDescriptor[];
  executeCommand<T = unknown>(id: string, ...args: unknown[]): Promise<T>;
}

export const ICommandRegistryId = createServiceId<ICommandRegistry>('code-lab.commands');

export class CommandRegistry implements ICommandRegistry {
  private readonly commands = new Map<string, CommandDescriptor>();
  private readonly changeEmitter = new Emitter<string>({ name: 'commands.change' });
  private readonly execEmitter = new Emitter<CommandExecutionEvent>({ name: 'commands.exec' });

  public get onDidChangeCommands(): Event<string> {
    return this.changeEmitter.event;
  }

  public get onDidExecuteCommand(): Event<CommandExecutionEvent> {
    return this.execEmitter.event;
  }

  public registerCommand(descriptor: CommandDescriptor): IDisposable {
    if (!descriptor.id) {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'Command id must be non-empty');
    }
    this.commands.set(descriptor.id, descriptor);
    this.changeEmitter.fire(descriptor.id);
    return toDisposable(() => {
      if (this.commands.get(descriptor.id) === descriptor) {
        this.commands.delete(descriptor.id);
        this.changeEmitter.fire(descriptor.id);
      }
    });
  }

  public hasCommand(id: string): boolean {
    return this.commands.has(id);
  }

  public getCommand(id: string): CommandDescriptor | undefined {
    return this.commands.get(id);
  }

  public getCommands(contextKeys?: IContextKeyService): CommandDescriptor[] {
    const all = Array.from(this.commands.values());
    if (!contextKeys) return all;
    return all.filter((cmd) => contextKeys.evaluateWhen(cmd.when));
  }

  public async executeCommand<T = unknown>(id: string, ...args: unknown[]): Promise<T> {
    const cmd = this.commands.get(id);
    if (!cmd) {
      throw new CodeLabError('ERR_COMMAND_NOT_FOUND', `Command '${id}' is not registered`, {
        context: { id }
      });
    }
    this.execEmitter.fire({ id, args });
    return (await cmd.handler(...args)) as T;
  }

  public dispose(): void {
    this.commands.clear();
    this.changeEmitter.dispose();
    this.execEmitter.dispose();
  }
}

export interface KeybindingRule {
  readonly key: string;
  readonly command: string;
  readonly when?: string;
  readonly args?: unknown;
  readonly source?: 'default' | 'user' | 'plugin';
}

export interface KeyboardEventLike {
  readonly key: string;
  readonly code?: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
}

export interface IKeybindingService extends IDisposable {
  readonly onDidChangeKeybindings: Event<void>;
  registerKeybinding(rule: KeybindingRule): IDisposable;
  setUserKeybindings(rules: readonly KeybindingRule[]): void;
  resolve(event: KeyboardEventLike): KeybindingRule | undefined;
  hasPendingChord?(): boolean;
  clearPendingChord?(): void;
  lookupKeybinding(commandId: string): string | undefined;
  getEffectiveRules(): KeybindingRule[];
}

export const IKeybindingServiceId = createServiceId<IKeybindingService>('code-lab.keybindings');

function normalizeSingleKeyChord(raw: string): string {
  const parts = raw
    .split('+')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  let mod = false;
  let alt = false;
  let shift = false;
  let key = '';
  for (const p of parts) {
    if (
      p === 'mod' ||
      p === 'cmd' ||
      p === 'meta' ||
      p === 'ctrl' ||
      p === 'control' ||
      p === 'cmdorctrl'
    ) {
      mod = true;
    } else if (p === 'alt' || p === 'option' || p === 'opt') {
      alt = true;
    } else if (p === 'shift') {
      shift = true;
    } else if (p === 'esc') {
      key = 'escape';
    } else if (p === 'space') {
      key = ' ';
    } else if (p === '~' || p === 'backquote') {
      key = '`';
    } else if (p === '>' || p === 'period') {
      key = '.';
    } else if (p === ':' || p === 'semicolon') {
      key = ';';
    } else if (p === 'left') {
      key = 'arrowleft';
    } else if (p === 'right') {
      key = 'arrowright';
    } else if (p === 'up') {
      key = 'arrowup';
    } else if (p === 'down') {
      key = 'arrowdown';
    } else if (p === 'minus' || p === '_') {
      key = '-';
    } else {
      key = p;
    }
  }
  const mods: string[] = [];
  if (mod) mods.push('mod');
  if (alt) mods.push('alt');
  if (shift) mods.push('shift');
  mods.push(key);
  return mods.join('+');
}

export function normalizeKeyChord(raw: string): string {
  const segments = String(raw || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (segments.length <= 1) {
    return normalizeSingleKeyChord(segments[0] ?? '');
  }
  return segments.map((seg) => normalizeSingleKeyChord(seg)).join(' ');
}

export function eventToChord(event: KeyboardEventLike): string {
  const mod = Boolean(event.metaKey || event.ctrlKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);
  const rawKey = (event.key || '').toLowerCase();
  const key =
    rawKey === 'esc'
      ? 'escape'
      : rawKey === 'left'
        ? 'arrowleft'
        : rawKey === 'right'
          ? 'arrowright'
          : rawKey === 'up'
            ? 'arrowup'
            : rawKey === 'down'
              ? 'arrowdown'
              : rawKey === '~' || event.code === 'Backquote'
                ? '`'
                : rawKey === '>' || event.code === 'Period'
                  ? '.'
                  : rawKey === ':' || event.code === 'Semicolon'
                    ? ';'
                    : event.code === 'Minus' || (shift && rawKey === '_')
                      ? '-'
                      : rawKey;
  const mods: string[] = [];
  if (mod) mods.push('mod');
  if (alt) mods.push('alt');
  if (shift) mods.push('shift');
  mods.push(key);
  return mods.join('+');
}

function formatSingleShortcutBadge(norm: string, isMac: boolean): string {
  const parts = norm.split('+').filter(Boolean);
  return parts
    .map((p) => {
      if (p === 'mod') return isMac ? '⌘' : 'Ctrl';
      if (p === 'alt') return isMac ? '⌥' : 'Alt';
      if (p === 'shift') return isMac ? '⇧' : 'Shift';
      if (p === 'enter') return '↵';
      if (p === 'escape') return 'Esc';
      if (p === 'arrowleft') return isMac ? '←' : 'Left';
      if (p === 'arrowright') return isMac ? '→' : 'Right';
      if (p === 'arrowup') return isMac ? '↑' : 'Up';
      if (p === 'arrowdown') return isMac ? '↓' : 'Down';
      return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
    })
    .join(isMac ? '' : '+');
}

export function formatShortcutBadge(rawKey: string, isMac = false): string {
  const norm = normalizeKeyChord(rawKey);
  if (!norm) return '';
  const segments = norm.split(' ').filter(Boolean);
  return segments.map((seg) => formatSingleShortcutBadge(seg, isMac)).join(' ');
}

const MODIFIER_ONLY_KEYS = new Set(['control', 'meta', 'shift', 'alt', 'altgraph']);
const CHORD_TIMEOUT_MS = 2000;

export class KeybindingService implements IKeybindingService {
  private readonly baseRules: KeybindingRule[] = [];
  private userRules: KeybindingRule[] = [];
  private readonly contextKeys: IContextKeyService;
  private readonly changeEmitter = new Emitter<void>({ name: 'keybindings.change' });
  private pendingChord: string | null = null;
  private pendingChordAt = 0;

  public constructor(contextKeys: IContextKeyService) {
    this.contextKeys = contextKeys;
  }

  public get onDidChangeKeybindings(): Event<void> {
    return this.changeEmitter.event;
  }

  public hasPendingChord(): boolean {
    if (!this.pendingChord) return false;
    if (Date.now() - this.pendingChordAt > CHORD_TIMEOUT_MS) {
      this.pendingChord = null;
      this.pendingChordAt = 0;
      return false;
    }
    return true;
  }

  public clearPendingChord(): void {
    this.pendingChord = null;
    this.pendingChordAt = 0;
  }

  public registerKeybinding(rule: KeybindingRule): IDisposable {
    const entry: KeybindingRule = { ...rule, source: rule.source ?? 'default' };
    this.baseRules.push(entry);
    this.changeEmitter.fire();
    return toDisposable(() => {
      const idx = this.baseRules.indexOf(entry);
      if (idx !== -1) {
        this.baseRules.splice(idx, 1);
        this.changeEmitter.fire();
      }
    });
  }

  public setUserKeybindings(rules: readonly KeybindingRule[]): void {
    this.userRules = rules.map((r) => ({ ...r, source: 'user' as const }));
    this.changeEmitter.fire();
  }

  public getEffectiveRules(): KeybindingRule[] {
    const disabled = new Set<string>();
    for (const r of this.userRules) {
      if (r.command.startsWith('-')) {
        disabled.add(`${normalizeKeyChord(r.key)}::${r.command.slice(1)}`);
      }
    }
    const merged: KeybindingRule[] = [];
    for (const r of this.baseRules) {
      const sig = `${normalizeKeyChord(r.key)}::${r.command}`;
      if (!disabled.has(sig)) merged.push(r);
    }
    for (const r of this.userRules) {
      if (!r.command.startsWith('-')) merged.push(r);
    }
    return merged;
  }

  public resolve(event: KeyboardEventLike): KeybindingRule | undefined {
    const rawKeyLower = (event.key || '').toLowerCase();
    if (MODIFIER_ONLY_KEYS.has(rawKeyLower)) {
      return undefined;
    }
    const chord = eventToChord(event);
    const rules = this.getEffectiveRules();

    if (this.hasPendingChord() && this.pendingChord) {
      const combined = `${this.pendingChord} ${chord}`;
      this.clearPendingChord();
      for (let i = rules.length - 1; i >= 0; i--) {
        const rule = rules[i];
        if (normalizeKeyChord(rule.key) !== combined) continue;
        if (this.contextKeys.evaluateWhen(rule.when)) {
          return rule;
        }
      }
      if (rawKeyLower === 'escape') {
        return undefined;
      }
    }

    // Check if this chord is a prefix of any active two-key chord rule
    const prefix = `${chord} `;
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      if (
        normalizeKeyChord(rule.key).startsWith(prefix) &&
        this.contextKeys.evaluateWhen(rule.when)
      ) {
        this.pendingChord = chord;
        this.pendingChordAt = Date.now();
        return undefined;
      }
    }

    // VS Code precedence: later rules override earlier rules when `when` matches
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      if (normalizeKeyChord(rule.key) !== chord) continue;
      if (this.contextKeys.evaluateWhen(rule.when)) {
        return rule;
      }
    }
    return undefined;
  }

  public lookupKeybinding(commandId: string): string | undefined {
    const rules = this.getEffectiveRules();
    for (let i = rules.length - 1; i >= 0; i--) {
      if (rules[i].command === commandId) {
        return rules[i].key;
      }
    }
    return undefined;
  }

  public dispose(): void {
    this.baseRules.length = 0;
    this.userRules.length = 0;
    this.changeEmitter.dispose();
  }
}
