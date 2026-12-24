import { DestroyRef, Directive, ElementRef, input, output, inject } from '@angular/core';
import { isPlainRecordClick } from './record-click';

/** A shelf link selects on pointer click while retaining its native link shortcuts. */
@Directive({ selector: 'a[appRecordLink]' })
export class RecordLinkDirective {
  readonly appRecordLink = input(false);
  readonly recordPick = output<void>();

  constructor() {
    const link = inject<ElementRef<HTMLAnchorElement>>(ElementRef).nativeElement;
    const pick = (event: MouseEvent) => {
      if (!this.appRecordLink() || event.defaultPrevented || event.detail === 0 || !isPlainRecordClick(event)) return;
      // Intercept before RouterLink's click handler.
      event.preventDefault();
      event.stopImmediatePropagation();
      this.recordPick.emit();
    };
    link.addEventListener('click', pick, true);
    inject(DestroyRef).onDestroy(() => link.removeEventListener('click', pick, true));
  }
}
