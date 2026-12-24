import { DestroyRef, Directive, ElementRef, NgZone, inject } from '@angular/core';
import { Router } from '@angular/router';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { FilterDockService, canDockFilter } from '../scope-filter/filter-dock.service';

/** Things that answer a click themselves, or that are worked on by clicking (editors, maps and charts). */
const BUSY = 'a, button, input, select, textarea, label, summary, svg, canvas, .cm-editor, [contenteditable], [role="button"], [role="option"], [role="dialog"], [data-character-id]';
const DRAG = 5;

/** True where a click does nothing: between the cards, below them, in the margins. */
export function isEmptySpace(target: EventTarget | null): boolean {
  // The pointer cursor is inherited, so it also tells the parts of a clickable card.
  return target instanceof Element && !target.closest(BUSY) && getComputedStyle(target).cursor !== 'pointer';
}

/** On the pages that list things, clicking an empty space closes the record's side panel, as its × does. */
@Directive({ selector: '[appEmptyClick]' })
export class EmptyClickDirective {
  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const zone = inject(NgZone);
    const router = inject(Router);
    const selection = inject(RecordSelectionService);
    const dock = inject(FilterDockService);
    const overlays = inject(SagaZoomService);
    let start: { x: number; y: number } | null = null;

    // Noted before an open menu or dialog closes itself: that click was meant for it.
    const down = (event: PointerEvent) => {
      start = dock.covered() && event.button === 0 && !overlays.openOverlays(document).length
        ? { x: event.clientX, y: event.clientY } : null;
    };
    const click = (event: MouseEvent) => {
      const from = start;
      start = null;
      if (!from || event.defaultPrevented || !dock.covered() || !isEmptySpace(event.target)) return;
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRAG || getSelection()?.toString()) return;
      if (!canDockFilter(router.url) && !router.url.startsWith('/library')) return;
      zone.run(() => selection.clear());
    };
    zone.runOutsideAngular(() => {
      document.addEventListener('pointerdown', down, true);
      element.addEventListener('click', click);
    });
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('pointerdown', down, true);
      element.removeEventListener('click', click);
    });
  }
}
