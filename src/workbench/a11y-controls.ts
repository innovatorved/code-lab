/**
 * @innovatorved/code-lab — Shared Accessible Button & Toggle Control Helpers
 * ============================================================================
 * Strict TypeScript helpers enforcing WCAG 2.2 SC 2.5.3 (Label in Name) and
 * SC 4.1.2 (Name, Role, Value) while reusing existing `.codelab-btn` and
 * `.codelab-preview-btn` base classes and `escapeHtml` from `src/html.ts`.
 */

import { escapeHtml } from '../html';

export type A11yButtonVariant = 'btn' | 'preview' | 'custom';

export interface A11yBaseButtonOptions {
  variant?: A11yButtonVariant;
  className?: string;
  id?: string;
  action?: string;
  dataset?: Record<string, string | number | boolean | null | undefined>;
  title?: string;
  disabled?: boolean;
  ariaHaspopup?: string;
  ariaExpanded?: boolean;
  ariaControls?: string;
}

export interface A11yIconButtonOptions extends A11yBaseButtonOptions {
  ariaLabel: string;
  iconHtml: string;
  suffixHtml?: string;
}

export interface A11yToggleButtonOptions extends A11yBaseButtonOptions {
  pressed: boolean;
  ariaLabel?: string;
  iconHtml?: string;
  label?: string;
  labelClassName?: string;
  contentHtml?: string;
}

export interface A11yLabeledButtonOptions extends A11yBaseButtonOptions {
  label: string;
  ariaLabel?: string;
  iconHtml?: string;
  labelClassName?: string;
  pressed?: boolean;
}

export interface SyncToggleButtonStateOptions {
  ariaLabel?: string;
  title?: string;
}

export interface PreviewConsoleCountSummary {
  total: number;
  errors?: number;
  warnings?: number;
}

export function ensureDecorativeSvgAriaHidden(iconHtml: string): string {
  const raw = String(iconHtml ?? '');
  if (!raw) return '';
  return raw.replace(/<svg\b(?![^>]*\baria-hidden\s*=)/gi, '<svg aria-hidden="true"');
}

function resolveButtonClassList(
  variant: A11yButtonVariant | undefined,
  isIconOnly: boolean,
  className?: string,
  active?: boolean
): string {
  const classes: string[] = [];
  if (variant === 'preview') {
    classes.push('codelab-preview-btn');
  } else if (variant !== 'custom') {
    classes.push('codelab-btn');
    if (isIconOnly) classes.push('codelab-btn--icon');
  }
  if (className) {
    for (const token of className.split(/\s+/)) {
      if (token) classes.push(token);
    }
  }
  if (active && !classes.includes('active')) {
    classes.push('active');
  }
  return classes.join(' ');
}

function ensureLabelInAccessibleName(visibleLabel: string, ariaLabel?: string): string | undefined {
  const trimmedVisible = visibleLabel.trim();
  const trimmedAria = typeof ariaLabel === 'string' ? ariaLabel.trim() : '';
  if (!trimmedAria) return undefined;
  if (!trimmedVisible) return trimmedAria;
  if (trimmedAria.toLowerCase().includes(trimmedVisible.toLowerCase())) {
    return trimmedAria;
  }
  return `${trimmedVisible}, ${trimmedAria}`;
}

function buildButtonOpenTag(
  classList: string,
  options: A11yBaseButtonOptions,
  extra: { ariaLabel?: string; ariaPressed?: boolean }
): string {
  const attrs: string[] = ['type="button"'];
  if (classList) attrs.push(`class="${escapeHtml(classList)}"`);
  if (options.id) attrs.push(`id="${escapeHtml(options.id)}"`);
  if (options.action) attrs.push(`data-cl-action="${escapeHtml(options.action)}"`);
  if (options.dataset) {
    for (const key of Object.keys(options.dataset)) {
      if (!Object.hasOwn(options.dataset, key)) continue;
      const val = options.dataset[key];
      if (val === undefined || val === null || val === false) continue;
      const attrName = key.replace(/([A-Z])/g, '-$1').toLowerCase();
      attrs.push(`data-${escapeHtml(attrName)}="${escapeHtml(String(val))}"`);
    }
  }
  if (options.title) attrs.push(`title="${escapeHtml(options.title)}"`);
  if (extra.ariaLabel) attrs.push(`aria-label="${escapeHtml(extra.ariaLabel)}"`);
  if (typeof extra.ariaPressed === 'boolean') {
    attrs.push(`aria-pressed="${extra.ariaPressed ? 'true' : 'false'}"`);
  }
  if (options.ariaHaspopup) attrs.push(`aria-haspopup="${escapeHtml(options.ariaHaspopup)}"`);
  if (typeof options.ariaExpanded === 'boolean') {
    attrs.push(`aria-expanded="${options.ariaExpanded ? 'true' : 'false'}"`);
  }
  if (options.ariaControls) attrs.push(`aria-controls="${escapeHtml(options.ariaControls)}"`);
  if (options.disabled) attrs.push('disabled');
  return `<button ${attrs.join(' ')}>`;
}

/**
 * Renders an icon-only button that requires a non-empty `ariaLabel` (SC 4.1.2,
 * Technique ARIA14) and marks any decorative `<svg>` with `aria-hidden="true"`.
 */
export function renderIconButton(options: A11yIconButtonOptions): string {
  const ariaLabel = String(options.ariaLabel ?? '').trim();
  if (!ariaLabel) {
    throw new Error('renderIconButton requires a non-empty ariaLabel');
  }
  const classList = resolveButtonClassList(options.variant, true, options.className, false);
  const title = options.title ?? ariaLabel;
  const openTag = buildButtonOpenTag(classList, { ...options, title }, { ariaLabel });
  const icon = ensureDecorativeSvgAriaHidden(options.iconHtml);
  const suffix = options.suffixHtml ? String(options.suffixHtml) : '';
  return `${openTag}${icon}${suffix}</button>`;
}

/**
 * Renders a toggle button that keeps `.active` and `aria-pressed` synchronized
 * (SC 4.1.2, Technique G108).
 */
export function renderToggleButton(options: A11yToggleButtonOptions): string {
  const pressed = Boolean(options.pressed);
  const hasVisibleLabel = Boolean(options.label && options.label.trim());
  const hasContentHtml = Boolean(options.contentHtml && options.contentHtml.trim());
  const isIconOnly = !hasVisibleLabel && !hasContentHtml;

  let resolvedAriaLabel: string | undefined;
  if (hasVisibleLabel) {
    resolvedAriaLabel = ensureLabelInAccessibleName(options.label as string, options.ariaLabel);
  } else {
    const trimmedAria = typeof options.ariaLabel === 'string' ? options.ariaLabel.trim() : '';
    if (isIconOnly && !trimmedAria) {
      throw new Error('renderToggleButton requires ariaLabel when rendered without visible text');
    }
    resolvedAriaLabel = trimmedAria || undefined;
  }

  const classList = resolveButtonClassList(options.variant, isIconOnly, options.className, pressed);
  const openTag = buildButtonOpenTag(classList, options, {
    ariaLabel: resolvedAriaLabel,
    ariaPressed: pressed
  });

  if (hasContentHtml) {
    return `${openTag}${ensureDecorativeSvgAriaHidden(options.contentHtml as string)}</button>`;
  }

  const icon = options.iconHtml ? ensureDecorativeSvgAriaHidden(options.iconHtml) : '';
  const labelHtml = hasVisibleLabel
    ? options.labelClassName
      ? `<span class="${escapeHtml(options.labelClassName)}">${escapeHtml(options.label)}</span>`
      : icon
        ? `<span>${escapeHtml(options.label)}</span>`
        : escapeHtml(options.label)
    : '';
  return `${openTag}${icon}${labelHtml}</button>`;
}

/**
 * Synchronizes both `.active` and `aria-pressed` on a toggle button element
 * (SC 4.1.2, Technique G108), optionally updating `aria-label` and `title`.
 */
export function syncToggleButtonState(
  el: Element | null | undefined,
  pressed: boolean,
  options?: SyncToggleButtonStateOptions
): void {
  if (!el) return;
  const active = Boolean(pressed);
  if (el.classList && typeof el.classList.toggle === 'function') {
    el.classList.toggle('active', active);
  }
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (options && typeof options.ariaLabel === 'string' && options.ariaLabel.trim()) {
      el.setAttribute('aria-label', options.ariaLabel.trim());
    }
    if (options && typeof options.title === 'string' && options.title.trim()) {
      el.setAttribute('title', options.title.trim());
    }
  }
}

/**
 * Renders a button with visible text while guaranteeing that any explicit
 * `aria-label` contains the visible label (SC 2.5.3, Techniques G208 & G211)
 * and any decorative `<svg>` has `aria-hidden="true"`.
 */
export function renderLabeledButton(options: A11yLabeledButtonOptions): string {
  const visibleLabel = String(options.label ?? '').trim();
  if (!visibleLabel) {
    throw new Error('renderLabeledButton requires a non-empty visible label');
  }
  const resolvedAriaLabel = ensureLabelInAccessibleName(visibleLabel, options.ariaLabel);
  const classList = resolveButtonClassList(
    options.variant,
    false,
    options.className,
    Boolean(options.pressed)
  );
  const openTag = buildButtonOpenTag(classList, options, {
    ariaLabel: resolvedAriaLabel,
    ariaPressed: typeof options.pressed === 'boolean' ? options.pressed : undefined
  });
  const icon = options.iconHtml ? ensureDecorativeSvgAriaHidden(options.iconHtml) : '';
  const labelSpan = options.labelClassName
    ? `<span class="${escapeHtml(options.labelClassName)}">${escapeHtml(visibleLabel)}</span>`
    : `<span>${escapeHtml(visibleLabel)}</span>`;
  return `${openTag}${icon}${labelSpan}</button>`;
}

/**
 * Formats an accessible name for the Web Preview console toggle button that
 * includes "Preview Console" plus the log, error, and warning counts.
 */
export function formatPreviewConsoleAriaLabel(counts: PreviewConsoleCountSummary): string {
  const total = Math.max(0, Number(counts.total) || 0);
  const errors = Math.max(0, Number(counts.errors) || 0);
  const warnings = Math.max(0, Number(counts.warnings) || 0);
  const parts: string[] = [`${total} ${total === 1 ? 'log' : 'logs'}`];
  if (errors > 0) parts.push(`${errors} ${errors === 1 ? 'error' : 'errors'}`);
  if (warnings > 0) parts.push(`${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`);
  return `Preview Console (${parts.join(', ')})`;
}
