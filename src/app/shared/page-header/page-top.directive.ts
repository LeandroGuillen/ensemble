import { Directive, ElementRef, Injectable, OnDestroy, inject, signal } from '@angular/core';

/** Height of the open page's toolbar. The side panels start below it, so it keeps its width when they open. */
@Injectable({ providedIn: 'root' })
export class PageTopService {
  private owner: PageTopDirective | null = null;
  private readonly measured = signal(0);
  readonly height = this.measured.asReadonly();

  set(owner: PageTopDirective, height: number): void {
    this.owner = owner;
    this.measured.set(height);
  }

  /** The next page may bring its own toolbar; the old height stays until it had the time to. */
  release(owner: PageTopDirective): void {
    if (this.owner !== owner) return;
    this.owner = null;
    setTimeout(() => { if (!this.owner) this.measured.set(0); }, 50);
  }
}

@Directive({ selector: '[appPageTop]', host: { '[class.page-top]': 'true' } })
export class PageTopDirective implements OnDestroy {
  private readonly pageTop = inject(PageTopService);
  private readonly observer: ResizeObserver;

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    this.observer = new ResizeObserver(() => { if (element.isConnected) this.pageTop.set(this, element.offsetHeight); });
    this.observer.observe(element, { box: 'border-box' });
  }

  ngOnDestroy(): void {
    this.observer.disconnect();
    this.pageTop.release(this);
  }
}
