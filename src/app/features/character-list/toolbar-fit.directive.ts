import { Directive, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, input, signal } from '@angular/core';

const GAP = 8;
const MORE_WIDTH = 82;

/** How many controls, from the first, fit in a row; when not all do, one place goes to the button for the rest. */
export function controlsThatFit(available: number, widths: readonly number[]): number {
  const row = (count: number) => widths.slice(0, count).reduce((sum, width) => sum + width + GAP, 0);
  if (row(widths.length) - GAP <= available) return widths.length;
  let count = widths.length - 1;
  while (count > 0 && row(count) + MORE_WIDTH > available) count--;
  return count;
}

/** Measures a page header's free space for controls of fixed widths. */
@Directive({ selector: '[appToolbarFit]', exportAs: 'toolbarFit' })
export class ToolbarFitDirective implements OnDestroy {
  readonly widths = input.required<readonly number[]>({ alias: 'appToolbarFit' });
  private readonly available = signal(0);
  readonly count = computed(() => controlsThatFit(this.available(), this.widths()));
  private observer?: ResizeObserver;

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      const header = element.closest<HTMLElement>('.page-header');
      const others = [...header?.querySelectorAll<HTMLElement>('app-view-tabs, .header-right') ?? []];
      if (!header) return;
      const measure = () => {
        const style = getComputedStyle(header);
        const taken = others.reduce((sum, other) => sum + other.offsetWidth + parseFloat(style.columnGap || '0'), 0);
        this.available.set(Math.floor(header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - taken));
      };
      measure();
      this.observer = new ResizeObserver(measure);
      for (const observed of [header, ...others]) this.observer.observe(observed);
    }, { injector: inject(Injector) });
  }

  ngOnDestroy(): void { this.observer?.disconnect(); }
}
