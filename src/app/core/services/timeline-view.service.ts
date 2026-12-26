import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { activeScopeTab, isLifelinesUrl } from '../utils/scope-tabs.utils';
import { NavigationLayoutService } from './navigation-layout.service';
import { ProjectService } from './project.service';

export type LifelinesColorBy = 'house' | 'place';
export type LifelinesGroupBy = 'house' | 'age';
export type LifelinesPreset = 'all' | 'living' | 'books';

/** The part of the Lifelines chart in view. */
export interface LifelinesWindow {
  /** The Range button in use; null after zooming or dragging, when `range` applies. */
  preset: LifelinesPreset | null;
  range: [number, number];
  pin: number | null;
  /** The book that was open, or null for the whole world. */
  bookId: string | null;
}

export interface TimelineViewState {
  /** Lifelines was the last timeline seen (not the Chronicle or a book's chapters). */
  lifelines: boolean;
  colorBy: LifelinesColorBy;
  groupBy: LifelinesGroupBy;
  window: LifelinesWindow | null;
}

const STORAGE_KEY = 'ensemble:timeline-view:';
const DEFAULT_STATE: TimelineViewState = { lifelines: false, colorBy: 'place', groupBy: 'house', window: null };

/** Reads a saved state, replacing anything missing or malformed with its default. */
export function readTimelineViewState(raw: string | null): TimelineViewState {
  let saved: Partial<TimelineViewState> | null = null;
  try { saved = JSON.parse(raw ?? 'null'); } catch { /* Ignore invalid preferences. */ }
  if (!saved || typeof saved !== 'object') return DEFAULT_STATE;
  const view = saved.window;
  const range = view?.range;
  const validRange = Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) && range[0] < range[1];
  return {
    lifelines: saved.lifelines === true,
    colorBy: saved.colorBy === 'house' ? 'house' : 'place',
    groupBy: saved.groupBy === 'age' ? 'age' : 'house',
    window: view && validRange ? {
      preset: view.preset === 'all' || view.preset === 'living' || view.preset === 'books' ? view.preset : null,
      range,
      pin: Number.isFinite(view.pin) ? view.pin : null,
      bookId: typeof view.bookId === 'string' ? view.bookId : null,
    } : null,
  };
}

/**
 * Which timeline was seen last and how Lifelines was set up, per project (localStorage),
 * so the Timeline tab returns to it from any page.
 */
@Injectable({ providedIn: 'root' })
export class TimelineViewService {
  private readonly layout = inject(NavigationLayoutService);
  private projectPath: string | null = null;
  private saved = '';
  private current: TimelineViewState = DEFAULT_STATE;

  constructor() {
    const router = inject(Router);
    inject(ProjectService).currentProject$.pipe(takeUntilDestroyed()).subscribe((project) => {
      const path = project?.path ?? null;
      if (path === this.projectPath) return;
      this.projectPath = path;
      this.saved = this.read();
      this.current = readTimelineViewState(this.saved);
    });
    this.follow(router.url);
    router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((event) => this.follow(event.urlAfterRedirects));
  }

  get state(): TimelineViewState {
    return this.current;
  }

  update(changes: Partial<TimelineViewState>): void {
    if (!this.projectPath) return;
    this.current = { ...this.current, ...changes };
    const text = JSON.stringify(this.current);
    if (text === this.saved) return;
    this.saved = text;
    try { localStorage.setItem(STORAGE_KEY + this.projectPath, text); } catch { /* Kept for this session only. */ }
  }

  private follow(url: string): void {
    if (activeScopeTab(url) !== 'timeline') return;
    // In the classic sidebar a book's chapters are a view of the book, not of the Timeline page.
    if (this.layout.layout === 'classic' && url.startsWith('/book/')) return;
    this.update({ lifelines: isLifelinesUrl(url) });
  }

  private read(): string {
    if (!this.projectPath) return '';
    try { return localStorage.getItem(STORAGE_KEY + this.projectPath) ?? ''; } catch { return ''; }
  }
}
