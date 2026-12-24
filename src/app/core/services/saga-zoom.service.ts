import { Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BehaviorSubject } from 'rxjs';
import { BLOCKING_DIALOG_SELECTOR, isEditableKeyboardTarget } from '../utils/list-keyboard.utils';

const OVERLAY_SELECTOR = [
  BLOCKING_DIALOG_SELECTOR, 'dialog[open]', ':popover-open', '[role="menu"]',
  '[role="dialog"]', '.cdk-overlay-pane', '.cell-edit-popover', '.icon-picker-dropdown',
].join(', ');

@Injectable({ providedIn: 'root' })
export class SagaZoomService {
  private readonly state = new BehaviorSubject(false);
  readonly zoomed$ = this.state.asObservable();
  readonly zoomed = toSignal(this.zoomed$, { requireSync: true });

  private readonly overlayEscapes = new WeakMap<Event, Element[]>();
  private readonly externalOverlayEscapes = new WeakSet<Event>();
  private readonly fieldEscapes = new WeakSet<Event>();

  toggle(): void { this.state.next(!this.zoomed()); }

  close(): void {
    if (this.zoomed()) this.state.next(false);
  }

  // Snapshot before a focused control or overlay can close itself and move focus.
  captureEscape(event: KeyboardEvent, root: Document): void {
    if (event.key !== 'Escape') return;
    if ([event.target, root.activeElement].some(target => isEditableKeyboardTarget(target) ||
      (target instanceof Element && !!target.closest('[contenteditable]:not([contenteditable="false"]), .cm-editor')))) {
      this.fieldEscapes.add(event);
    }
    const overlays = this.openOverlays(root);
    if (overlays.length) this.overlayEscapes.set(event, overlays);
    if (overlays.some(overlay => overlay.matches('.filter-popover') || !overlay.closest('.routed-page, .cdk-overlay-pane'))) {
      this.externalOverlayEscapes.add(event);
    }
  }

  openOverlays(root: Document): Element[] {
    return Array.from(root.querySelectorAll(OVERLAY_SELECTOR)).filter(overlay => {
      if (overlay.closest('[inert]') || !overlay.checkVisibility({ visibilityProperty: true })) return false;
      const { width, height } = overlay.getBoundingClientRect();
      return width > 0 && height > 0;
    });
  }

  blocksPageShortcut(event: Event): boolean {
    return this.zoomed() || this.externalOverlayEscapes.has(event);
  }

  /** Another dialog was open over this one when Escape was pressed; that one closes. */
  escapeIsForOtherDialog(event: Event, dialog: Element): boolean {
    return !!this.overlayEscapes.get(event)?.some(overlay => !dialog.contains(overlay));
  }

  canUseEscape(event: KeyboardEvent): boolean {
    return !event.defaultPrevented && !event.repeat && !event.isComposing && event.keyCode !== 229 &&
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !this.overlayEscapes.has(event) && !this.fieldEscapes.has(event);
  }
}
