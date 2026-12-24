import { Component, ElementRef, Injector, afterNextRender, effect, inject, untracked } from '@angular/core';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { FilterDockService } from './filter-dock.service';
import { FilterPanelComponent } from './filter-panel.component';
import { ScopeFilterStateService } from './scope-filter-state.service';

/**
 * The pinned filter at the right of the page. A selected record's side panel slides
 * over it, leaving a shaded strip that brings the filter back.
 */
@Component({
  selector: 'app-filter-dock',
  imports: [FilterPanelComponent],
  template: `
    <aside class="filter-dock" aria-label="Filter">
      <div class="dock-panel" [class.covered]="dock.covered()" [inert]="dock.covered()"><app-filter-panel /></div>
      <button type="button" class="dock-shade" [class.covered]="dock.covered()" [inert]="!dock.covered()"
        (click)="selection.clear()" title="Back to the filter" [attr.aria-label]="'Back to the filter' + (state.count() ? ', ' + state.count() + ' active' : '')">
        <span class="dock-tab" aria-hidden="true">
          <svg class="ui-icon"><use href="assets/ui-icons.svg#filter" /></svg>
          @if (state.count()) { <span>{{ state.count() }}</span> }
        </span>
      </button>
    </aside>
  `,
  styleUrl: './filter-dock.component.scss',
})
export class FilterDockComponent {
  readonly dock = inject(FilterDockService);
  readonly state = inject(ScopeFilterStateService);
  readonly selection = inject(RecordSelectionService);

  constructor() {
    const injector = inject(Injector);
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let handled = untracked(this.dock.focusRequests);
    effect(() => {
      const request = this.dock.focusRequests();
      if (request === handled) return;
      handled = request;
      // After the panel over it is gone and it takes focus again.
      afterNextRender(() => element.querySelector<HTMLInputElement>('input.search-input')?.focus(), { injector });
    });
  }
}
