import { ViewTabDirective, ViewTabsComponent } from '../../shared/view-tabs/view-tabs.component';
import { AsyncPipe } from '@angular/common';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { combineLatest } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ProjectService } from '../../core/services/project.service';
import { TimelineService } from '../../core/services/timeline.service';
import { validCharacterFilterBook } from '../../core/utils/character-filter.utils';
import { NAVIGATION_SCOPE_PARAM } from '../../core/utils/navigation-scope.utils';
import { WorldCalendar } from '../../core/utils/world-date.utils';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { BookTimelineTabsComponent } from './book-timeline-tabs.component';
import { ChronicleViewComponent } from './chronicle-view/chronicle-view.component';
import { LifelinesViewComponent } from './lifelines-view/lifelines-view.component';

export type TimelineView = 'chronicle' | 'lifelines';

/** Timeline page: the Chronicle (world history) and Lifelines (everyone's life on one chart, or one book's characters with `?book=`). */
@Component({
  selector: 'app-timeline',
  imports: [ViewTabsComponent, ViewTabDirective, AsyncPipe, RouterLink, PageHeaderComponent, BookTimelineTabsComponent, ChronicleViewComponent, LifelinesViewComponent],
  template: `
    <div class="timeline-page">
      <app-page-header title="Timeline">
        <ng-container ngProjectAs="[pageHeaderTabs]">
          @if (bookId) {
            <app-book-timeline-tabs [bookId]="bookId" active="lifelines" />
          } @else {
            <app-view-tabs label="Timeline view">
              <button type="button" [appViewTab]="view === 'chronicle'" (click)="setView('chronicle')">Chronicle</button>
              <button type="button" [appViewTab]="view === 'lifelines'" (click)="setView('lifelines')">Lifelines</button>
            </app-view-tabs>
          }
        </ng-container>
        <div class="page-actions">
          <a class="calendar-link" routerLink="/settings" [queryParams]="{ section: 'timeline' }" title="Calendar and chronicle file settings">
            <svg class="ui-icon" aria-hidden="true"><use href="assets/ui-icons.svg#settings" /></svg>
            {{ calendarLabel }}
          </a>
          <button type="button" class="icon-btn" (click)="refresh()" [disabled]="refreshing" [attr.aria-busy]="refreshing" title="Reload chronicle and chapter dates from disk" aria-label="Refresh timeline">
            <svg class="ui-icon" aria-hidden="true"><use href="assets/ui-icons.svg#refresh" /></svg>
          </button>
        </div>
      </app-page-header>
      @if (view === 'chronicle') {
        <app-chronicle-view [matchingPeople]="chroniclePeople$ | async" />
      } @else {
        <app-lifelines-view [bookId]="bookId" [matchingPeople]="matchingPeople$ | async" />
      }
    </div>
  `,
  styles: `
    :host { display: block; height: 100%; }
    .timeline-page { display: flex; flex-direction: column; height: 100vh; min-height: 0; }
    .calendar-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: var(--control-height);
      padding: 0 12px;
      box-sizing: border-box;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-bg-tertiary);
      font-size: 0.8125rem;
      font-weight: 500;
      color: var(--color-text-primary);
      text-decoration: none;
      white-space: nowrap;
      transition: background var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
      .ui-icon {
        width: 15px;
        height: 15px;
        color: var(--color-text-secondary);
      }
      &:hover {
        background: var(--color-bg-elevated);
        border-color: var(--color-border-light);
        color: var(--color-text-primary);
        .ui-icon {
          color: var(--color-text-primary);
        }
      }
    }
  `,
})
export class TimelineComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly projects = inject(ProjectService);
  private readonly timeline = inject(TimelineService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly filterMatches = inject(ScopeFilterMatchesService);
  readonly matchingPeople$ = this.filterMatches.people$;
  readonly chroniclePeople$ = this.filterMatches.peopleWithoutTerm$;

  view: TimelineView = 'chronicle';
  /** Lifelines of one book's characters; null for everyone. The Chronicle is always the whole world's. */
  bookId: string | null = null;
  refreshing = false;
  private calendar: WorldCalendar | null = null;

  ngOnInit(): void {
    combineLatest([this.route.queryParamMap, this.projects.currentProject$]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([query, project]) => {
      this.view = query.get('view') === 'lifelines' ? 'lifelines' : 'chronicle';
      this.bookId = this.view === 'lifelines'
        ? validCharacterFilterBook(query.get(NAVIGATION_SCOPE_PARAM), project?.metadata.books ?? []) || null
        : null;
    });
    this.timeline.calendar$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((calendar) => (this.calendar = calendar));
  }

  get calendarLabel(): string {
    const cal = this.calendar;
    if (!cal?.name) return `Calendar: ${cal?.months.length ?? 12} months`;
    return `Calendar: ${cal.name}${cal.suffix ? ` (${cal.suffix})` : ''}`;
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      await this.timeline.refresh();
    } finally {
      this.refreshing = false;
    }
  }

  setView(view: TimelineView): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { view: view === 'chronicle' ? null : view }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
