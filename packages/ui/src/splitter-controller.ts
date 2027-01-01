import { type IDisposable } from '@code-lab/core';

export type SplitterOrientation = 'horizontal' | 'vertical';

export interface SplitterBounds {
  readonly min: number;
  readonly max: number;
}

export interface SplitterAriaOptions {
  /** Separator DOM element. */
  readonly element: HTMLElement;
  /** Separator ARIA orientation (`'vertical'` for left/right resize, `'horizontal'` for top/bottom resize). */
  readonly orientation: SplitterOrientation | (() => SplitterOrientation);
  /** Returns the current `{ min, max }` numeric range. */
  readonly getBounds: () => SplitterBounds;
  /** Returns the current numeric value within `[min, max]`. */
  readonly getValue: () => number;
  /** Unit suffix for `aria-valuetext` (defaults to `'px'`). */
  readonly unit?: string;
  /** Optional accessible label applied to `aria-label` when missing or updated. */
  readonly label?: string;
  /** Optional space-separated ID(s) applied to `aria-controls`. */
  readonly controls?: string;
  /** Optional visibility predicate controlling `tabindex` (`'0'` when visible, `'-1'` otherwise). */
  readonly isVisible?: () => boolean;
}

export interface SplitterControllerOptions extends SplitterAriaOptions {
  /** Applies a new numeric value (clamped to `[min, max]`). */
  readonly setValue: (value: number) => void;
  /** Optional reset callback invoked on `Enter` and double-click. */
  readonly resetValue?: () => void;
  /** Keyboard arrow step size (defaults to `16`). */
  readonly step?: number;
  /** Keyboard `Shift` + arrow step size (defaults to `48`). */
  readonly largeStep?: number;
  /** When true, flips the sign of arrow-key adjustments. */
  readonly invertDirection?: boolean | (() => boolean);
  /** Optional CSS class toggled on `resizeContainer` while dragging. */
  readonly resizeClass?: string;
  /** Optional container receiving `resizeClass` during pointer drags. */
  readonly resizeContainer?: HTMLElement | null | (() => HTMLElement | null);
  /** Optional pointer-drag start hook; return `false` to cancel drag initiation. */
  readonly onDragStart?: (event: PointerEvent) => boolean | void;
  /** Optional pointer-drag move handler. */
  readonly onDragMove?: (event: PointerEvent) => void;
  /** Optional pointer-drag end handler. */
  readonly onDragEnd?: (event: PointerEvent | null) => void;
  /** Optional callback invoked after keyboard resize, programmatic `stepBy`, or `reset`. */
  readonly onCommit?: () => void;
  /** Whether double-clicking the separator invokes `resetValue` (defaults to `true`). */
  readonly enableDoubleClickReset?: boolean;
}

function resolveOrientation(
  orientation: SplitterOrientation | (() => SplitterOrientation)
): SplitterOrientation {
  return typeof orientation === 'function' ? orientation() : orientation;
}

function resolveResizeContainer(
  container: SplitterControllerOptions['resizeContainer']
): HTMLElement | null {
  if (!container) return null;
  if (typeof container === 'function') {
    return container();
  }
  return container;
}

function clampRounded(value: number, min: number, max: number): number {
  const safeMin = Math.round(min);
  const safeMax = Math.max(safeMin, Math.round(max));
  return Math.min(safeMax, Math.max(safeMin, Math.round(value)));
}

/**
 * Synchronizes WAI-ARIA Window Splitter attributes (`role`, `aria-orientation`,
 * `aria-label`, `aria-controls`, `aria-valuemin`, `aria-valuemax`, `aria-valuenow`,
 * `aria-valuetext`, and `tabindex`) on a separator element.
 */
export function syncSplitterAria(options: SplitterAriaOptions): number {
  const {
    element,
    orientation,
    getBounds,
    getValue,
    unit = 'px',
    label,
    controls,
    isVisible
  } = options;

  const bounds = getBounds();
  const safeMin = Math.round(bounds.min);
  const safeMax = Math.max(safeMin, Math.round(bounds.max));
  const safeNow = clampRounded(getValue(), safeMin, safeMax);
  const resolvedOrientation = resolveOrientation(orientation);
  const visible = isVisible ? Boolean(isVisible()) : true;

  element.setAttribute('role', 'separator');
  element.setAttribute('aria-orientation', resolvedOrientation);
  if (label && !element.getAttribute('aria-label')) {
    element.setAttribute('aria-label', label);
  }
  if (controls) {
    element.setAttribute('aria-controls', controls);
  }
  element.setAttribute('aria-valuemin', String(safeMin));
  element.setAttribute('aria-valuemax', String(safeMax));
  element.setAttribute('aria-valuenow', String(safeNow));
  element.setAttribute('aria-valuetext', `${safeNow}${unit}`);
  element.setAttribute('tabindex', visible ? '0' : '-1');

  return safeNow;
}

/**
 * Reusable WAI-ARIA Window Splitter controller.
 *
 * Manages pointer drag resizing, keyboard arrow/Home/End/Enter resizing,
 * optional double-click reset, programmatic `stepBy`/`reset` actions, and
 * synchronized ARIA range attributes with clean listener disposal.
 */
export class SplitterController implements IDisposable {
  private readonly options: SplitterControllerOptions;
  private readonly onPointerDownBound: (event: Event) => void;
  private readonly onKeyDownBound: (event: Event) => void;
  private readonly onDblClickBound: (event: Event) => void;
  private activeDragCleanup: ((event: PointerEvent | null) => void) | null = null;
  private disposed = false;

  public constructor(options: SplitterControllerOptions) {
    this.options = options;
    this.onPointerDownBound = (event: Event): void => {
      this.handlePointerDown(event as PointerEvent);
    };
    this.onKeyDownBound = (event: Event): void => {
      this.handleKeyDown(event as KeyboardEvent);
    };
    this.onDblClickBound = (): void => {
      this.handleDoubleClick();
    };

    const el = this.options.element;
    if (typeof el.addEventListener === 'function') {
      if (this.options.onDragMove) {
        el.addEventListener('pointerdown', this.onPointerDownBound);
      }
      el.addEventListener('keydown', this.onKeyDownBound);
      if (this.options.resetValue && this.options.enableDoubleClickReset !== false) {
        el.addEventListener('dblclick', this.onDblClickBound);
      }
    }

    this.sync();
  }

  public sync(): number {
    if (this.disposed) {
      return Math.round(this.options.getValue());
    }
    return syncSplitterAria(this.options);
  }

  public stepBy(delta: number): number {
    if (this.disposed) {
      return Math.round(this.options.getValue());
    }
    const bounds = this.options.getBounds();
    const curVal = Math.round(this.options.getValue());
    const nextVal = clampRounded(curVal + delta, bounds.min, bounds.max);
    this.options.setValue(nextVal);
    this.sync();
    if (this.options.onCommit) {
      this.options.onCommit();
    }
    return nextVal;
  }

  public reset(): void {
    if (this.disposed || !this.options.resetValue) return;
    this.options.resetValue();
    this.sync();
    if (this.options.onCommit) {
      this.options.onCommit();
    }
  }

  private handleDoubleClick(): void {
    if (this.disposed) return;
    this.reset();
  }

  private handlePointerDown(event: PointerEvent): void {
    if (this.disposed || !this.options.onDragMove) return;

    if (this.activeDragCleanup) {
      try {
        this.activeDragCleanup(null);
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }
      this.activeDragCleanup = null;
    }

    if (this.options.onDragStart && this.options.onDragStart(event) === false) {
      return;
    }

    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }

    const el = this.options.element;
    const resizeContainer = resolveResizeContainer(this.options.resizeContainer);
    const resizeClass = this.options.resizeClass;

    if (el.classList && typeof el.classList.add === 'function') {
      el.classList.add('is-dragging');
    }
    if (resizeClass && resizeContainer && resizeContainer.classList) {
      resizeContainer.classList.add(resizeClass);
    }

    try {
      if (typeof el.setPointerCapture === 'function' && event.pointerId !== undefined) {
        el.setPointerCapture(event.pointerId);
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }

    const moveTarget: EventTarget =
      typeof window !== 'undefined' && typeof window.addEventListener === 'function'
        ? window
        : typeof document !== 'undefined' && typeof document.addEventListener === 'function'
          ? document
          : el;

    let ended = false;
    const onDragMove = this.options.onDragMove;
    const onDragEnd = this.options.onDragEnd;

    const handleMove = (ev: Event): void => {
      if (ended || this.disposed) return;
      onDragMove(ev as PointerEvent);
      this.sync();
    };

    const cleanup = (ev: Event | null): void => {
      if (ended) return;
      ended = true;

      if (el.classList && typeof el.classList.remove === 'function') {
        el.classList.remove('is-dragging');
      }
      if (resizeClass && resizeContainer && resizeContainer.classList) {
        resizeContainer.classList.remove(resizeClass);
      }

      const pointerEv = ev as PointerEvent | null;
      try {
        if (
          pointerEv &&
          pointerEv.pointerId !== undefined &&
          typeof el.releasePointerCapture === 'function'
        ) {
          el.releasePointerCapture(pointerEv.pointerId);
        }
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }

      if (typeof moveTarget.removeEventListener === 'function') {
        moveTarget.removeEventListener('pointermove', handleMove);
        moveTarget.removeEventListener('pointerup', cleanup);
        moveTarget.removeEventListener('pointercancel', cleanup);
      }
      if (moveTarget !== el && typeof el.removeEventListener === 'function') {
        el.removeEventListener('pointermove', handleMove);
        el.removeEventListener('pointerup', cleanup);
        el.removeEventListener('pointercancel', cleanup);
      }

      if (this.activeDragCleanup === cleanup) {
        this.activeDragCleanup = null;
      }
      if (!this.disposed) {
        this.sync();
      }
      if (onDragEnd && pointerEv) {
        onDragEnd(pointerEv);
      }
    };

    this.activeDragCleanup = cleanup;

    if (typeof moveTarget.addEventListener === 'function') {
      moveTarget.addEventListener('pointermove', handleMove);
      moveTarget.addEventListener('pointerup', cleanup);
      moveTarget.addEventListener('pointercancel', cleanup);
    }
    if (moveTarget !== el && typeof el.addEventListener === 'function') {
      el.addEventListener('pointermove', handleMove);
      el.addEventListener('pointerup', cleanup);
      el.addEventListener('pointercancel', cleanup);
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.disposed || !event || event.metaKey || event.ctrlKey || event.altKey) return;

    const bounds = this.options.getBounds();
    const minVal = Math.round(bounds.min);
    const maxVal = Math.max(minVal, Math.round(bounds.max));
    const curVal = Math.round(this.options.getValue());
    const step = this.options.step ?? 16;
    const largeStep = this.options.largeStep ?? 48;
    const deltaSize = event.shiftKey ? largeStep : step;
    const inverted =
      typeof this.options.invertDirection === 'function'
        ? Boolean(this.options.invertDirection())
        : Boolean(this.options.invertDirection);
    const orientation = resolveOrientation(this.options.orientation);

    let handled = false;
    if (orientation === 'vertical') {
      if (event.key === 'ArrowRight') {
        const delta = inverted ? -deltaSize : deltaSize;
        this.options.setValue(clampRounded(curVal + delta, minVal, maxVal));
        handled = true;
      } else if (event.key === 'ArrowLeft') {
        const delta = inverted ? deltaSize : -deltaSize;
        this.options.setValue(clampRounded(curVal + delta, minVal, maxVal));
        handled = true;
      }
    } else {
      if (event.key === 'ArrowUp') {
        const delta = inverted ? -deltaSize : deltaSize;
        this.options.setValue(clampRounded(curVal + delta, minVal, maxVal));
        handled = true;
      } else if (event.key === 'ArrowDown') {
        const delta = inverted ? deltaSize : -deltaSize;
        this.options.setValue(clampRounded(curVal + delta, minVal, maxVal));
        handled = true;
      }
    }

    if (!handled && event.key === 'Home') {
      this.options.setValue(minVal);
      handled = true;
    } else if (!handled && event.key === 'End') {
      this.options.setValue(maxVal);
      handled = true;
    } else if (!handled && event.key === 'Enter') {
      if (this.options.resetValue) {
        this.options.resetValue();
      }
      handled = true;
    }

    if (handled) {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      if (typeof event.stopPropagation === 'function') {
        event.stopPropagation();
      }
      this.sync();
      if (this.options.onCommit) {
        this.options.onCommit();
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.activeDragCleanup) {
      try {
        this.activeDragCleanup(null);
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }
      this.activeDragCleanup = null;
    }

    const el = this.options.element;
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('pointerdown', this.onPointerDownBound);
      el.removeEventListener('keydown', this.onKeyDownBound);
      el.removeEventListener('dblclick', this.onDblClickBound);
    }
  }
}
