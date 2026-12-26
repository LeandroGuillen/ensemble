import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { lifelinesLink } from '../../core/utils/scope-tabs.utils';
import { ViewTabDirective, ViewTabsComponent } from '../../shared/view-tabs/view-tabs.component';

/** A book's two timelines: its chapters in story time (book page) and its characters' Lifelines (Timeline page). */
@Component({
  selector: 'app-book-timeline-tabs',
  imports: [RouterLink, ViewTabsComponent, ViewTabDirective],
  template: `
    @let lifelines = lifelinesLink(bookId());
    <app-view-tabs label="Timeline view">
      <a [appViewTab]="active() === 'chapters'" [routerLink]="['/book', bookId()]" [queryParams]="{ view: 'timeline' }" [replaceUrl]="true">Chapters</a>
      <a [appViewTab]="active() === 'lifelines'" [routerLink]="lifelines.path" [queryParams]="lifelines.queryParams" [replaceUrl]="true">Lifelines</a>
    </app-view-tabs>
  `,
})
export class BookTimelineTabsComponent {
  readonly bookId = input.required<string>();
  readonly active = input.required<'chapters' | 'lifelines'>();
  protected readonly lifelinesLink = lifelinesLink;
}
