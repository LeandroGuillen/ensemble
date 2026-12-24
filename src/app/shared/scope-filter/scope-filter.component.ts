import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { FilterDockService } from './filter-dock.service';
import { FilterPanelComponent } from './filter-panel.component';
import { ScopeFilterStateService } from './scope-filter-state.service';

/** The top bar's Filter button and the panel it opens, unless the panel is pinned at the side. */
@Component({
  selector: 'app-scope-filter',
  imports: [FilterPanelComponent, CdkTrapFocus, OverlayModule],
  templateUrl: './scope-filter.component.html',
  styleUrl: './scope-filter.component.scss',
})
export class ScopeFilterComponent {
  private readonly state = inject(ScopeFilterStateService);
  private readonly selection = inject(RecordSelectionService);
  readonly dock = inject(FilterDockService);
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  readonly count = this.state.count;
  readonly open = signal(false);
  readonly positions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ];

  constructor() {
    effect(() => { if (this.dock.docked()) this.open.set(false); });
  }

  toggle(): void {
    if (!this.dock.docked()) {
      this.open.set(!this.open());
      return;
    }
    if (this.dock.covered()) this.selection.clear();
    this.dock.focus();
  }

  clear(): void { this.state.clear(); }

  dismiss(event?: KeyboardEvent): void {
    const owner = event?.target instanceof Element ? event.target.closest('[role="dialog"], [role="menu"]') : null;
    if (event?.defaultPrevented || (owner && !owner.matches('.filter-popover'))) return;
    event?.preventDefault();
    this.open.set(false);
    this.trigger()?.nativeElement.focus();
  }
}
