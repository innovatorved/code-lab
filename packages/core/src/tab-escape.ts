/**
 * Pure headless `Escape`-then-`Tab` keyboard focus-escape state machine.
 *
 * Lives in Layer 0 (`@code-lab/core`) with zero browser DOM globals so every
 * Tab-intercepting editor, REPL, and terminal adapter shares identical
 * WCAG 2.2 SC 2.1.2 / SC 3.3.2 / SC 4.1.3 behavior.
 */

export interface TabEscapeKeyEventLike {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
}

export type TabEscapeTrigger = 'escape' | 'shift-escape';

export type TabEscapeChangeReason = 'toggle' | 'input' | 'blur' | 'reset';

export type TabEscapeAction = 'toggle' | 'allow-tab' | 'intercept-tab' | 'none';

export interface TabEscapeKeyOptions {
  /** When true, `Tab` always falls through to browser focus navigation. */
  readonly readOnly?: boolean;
  /** When true, `Escape` is left alone so an open completion/popup menu can close first. */
  readonly hasOpenPopup?: boolean;
}

export interface TabEscapeOptions {
  /** Which key sequence toggles focus-exit mode (`'escape'` default, `'shift-escape'` for raw PTY). */
  readonly trigger?: TabEscapeTrigger;
  /** Called whenever `tabMovesFocus` transitions between `true` and `false`. */
  readonly onModeChange?: (tabMovesFocus: boolean, reason: TabEscapeChangeReason) => void;
}

export interface TabEscapeController {
  readonly tabMovesFocus: boolean;
  readonly trigger: TabEscapeTrigger;
  readonly instructionText: string;
  setTrigger(trigger: TabEscapeTrigger): void;
  setTabMovesFocus(enabled: boolean, reason?: TabEscapeChangeReason): void;
  handleKeyDown(event: TabEscapeKeyEventLike, options?: TabEscapeKeyOptions): TabEscapeAction;
  handleInput(): void;
  handleBlur(): void;
  reset(): void;
}

const ESCAPE_INSTRUCTION = 'Press Escape then Tab to move focus';
const SHIFT_ESCAPE_INSTRUCTION = 'Press Shift+Escape then Tab to move focus';

export function getTabEscapeInstruction(trigger: TabEscapeTrigger = 'escape'): string {
  return trigger === 'shift-escape' ? SHIFT_ESCAPE_INSTRUCTION : ESCAPE_INSTRUCTION;
}

export function isImeComposingEvent(event: TabEscapeKeyEventLike): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229;
}

/**
 * Pure space-delimited `aria-describedby` token-list updater.
 * Preserves unrelated IDs while adding `addIds` and removing `removeIds`.
 */
export function updateAriaDescribedByTokens(
  current: string | null | undefined,
  addIds: readonly string[] = [],
  removeIds: readonly string[] = []
): string {
  const removeSet = new Set(removeIds.filter((id) => id.length > 0));
  const tokens: string[] = [];
  const seen = new Set<string>();

  if (current) {
    for (const raw of current.split(/\s+/)) {
      const token = raw.trim();
      if (!token || removeSet.has(token) || seen.has(token)) continue;
      seen.add(token);
      tokens.push(token);
    }
  }

  for (const raw of addIds) {
    const token = raw.trim();
    if (!token || removeSet.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }

  return tokens.join(' ');
}

export function createTabEscapeController(options: TabEscapeOptions = {}): TabEscapeController {
  let active = false;
  let trigger: TabEscapeTrigger = options.trigger === 'shift-escape' ? 'shift-escape' : 'escape';
  const onModeChange = options.onModeChange;

  const setActive = (next: boolean, reason: TabEscapeChangeReason): void => {
    if (active === next) return;
    active = next;
    onModeChange?.(active, reason);
  };

  return {
    get tabMovesFocus(): boolean {
      return active;
    },

    get trigger(): TabEscapeTrigger {
      return trigger;
    },

    get instructionText(): string {
      return getTabEscapeInstruction(trigger);
    },

    setTrigger(nextTrigger: TabEscapeTrigger): void {
      const normalized: TabEscapeTrigger =
        nextTrigger === 'shift-escape' ? 'shift-escape' : 'escape';
      if (normalized === trigger) return;
      trigger = normalized;
      setActive(false, 'reset');
    },

    setTabMovesFocus(enabled: boolean, reason: TabEscapeChangeReason = 'toggle'): void {
      setActive(Boolean(enabled), reason);
    },

    handleKeyDown(event: TabEscapeKeyEventLike, keyOptions?: TabEscapeKeyOptions): TabEscapeAction {
      if (isImeComposingEvent(event)) {
        return 'none';
      }

      const hasPrimaryModifier = Boolean(event.ctrlKey || event.metaKey || event.altKey);

      if (event.key === 'Escape' && !hasPrimaryModifier) {
        if (keyOptions?.hasOpenPopup) {
          return 'none';
        }
        const matchesTrigger =
          trigger === 'shift-escape' ? Boolean(event.shiftKey) : !event.shiftKey;
        if (matchesTrigger) {
          setActive(!active, 'toggle');
          return 'toggle';
        }
        return 'none';
      }

      if (event.key === 'Tab' && !hasPrimaryModifier) {
        if (active || keyOptions?.readOnly) {
          return 'allow-tab';
        }
        return 'intercept-tab';
      }

      if (active && !hasPrimaryModifier && event.key.length === 1) {
        setActive(false, 'input');
      }

      return 'none';
    },

    handleInput(): void {
      setActive(false, 'input');
    },

    handleBlur(): void {
      setActive(false, 'blur');
    },

    reset(): void {
      setActive(false, 'reset');
    }
  };
}
