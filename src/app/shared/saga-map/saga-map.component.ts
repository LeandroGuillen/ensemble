import { AsyncPipe } from '@angular/common';
import { afterNextRender, ChangeDetectorRef, Component, DestroyRef, ElementRef, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { combineLatest, distinctUntilChanged, map } from 'rxjs';
import { Category } from '../../core/interfaces/project.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordRef, RecordSelectionService, sameRecord } from '../../core/services/record-selection.service';
import { SkinService } from '../../core/services/skin.service';
import { ThemeService } from '../../core/services/theme.service';
import { resolveEffectiveCategory } from '../../core/utils/character-category.utils';
import { buildSagaStrip, SagaStripChapter } from '../../core/utils/saga-strip.utils';
import {
  groupSagaRows, layoutSaga, moveSagaCursor, sagaCellAt, SagaCursor, SagaPerson, SagaRow, SAGA_THUMBNAIL_HEIGHT,
} from '../../core/utils/saga-zoom.utils';
import { ScopeFilterMatchesService } from '../scope-filter/scope-filter-matches.service';

const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

@Component({
  selector: 'app-saga-map',
  imports: [RouterLink, AsyncPipe],
  templateUrl: './saga-map.component.html',
  styleUrl: './saga-map.component.scss',
})
export class SagaMapComponent {
  private readonly projects = inject(ProjectService);
  private readonly people = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly houses = inject(HouseService);
  private readonly filter = inject(CharacterFilterService);
  private readonly selection = inject(RecordSelectionService);
  private readonly scope = inject(NavigationScopeService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroy = inject(DestroyRef);
  private readonly theme = inject(ThemeService);
  private readonly skin = inject(SkinService);

  @ViewChild('picture', { static: true }) private picture!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private canvas!: ElementRef<HTMLCanvasElement>;

  private readonly chapters$ = combineLatest([
    this.projects.currentProject$, inject(ChapterMentionsService).mentions$,
  ]).pipe(map(([project, mentions]) => buildSagaStrip(
    project?.metadata.books ?? [], project?.metadata.series ?? [], project?.metadata.sagas ?? [], mentions,
  )));

  private readonly extra$ = combineLatest([
    this.selection.selected$.pipe(
      map(record => record?.kind === 'location' || record?.kind === 'house' ? record : null),
      distinctUntilChanged(sameRecord),
    ),
    this.locations.getLocations(), this.houses.houses$,
  ]).pipe(map(([selected, locations, houses]): SagaPerson | null => {
    if (!selected) return null;
    const records = selected.kind === 'location' ? locations : houses;
    const record = records.find(({ id }) => id === selected.id);
    return record ? { ...selected, name: record.name, category: '' } : null;
  }));

  private readonly matches$ = combineLatest([
    this.people.getCharacters(), inject(ScopeFilterMatchesService).people$,
    this.scope.scope$, this.filter.filters$('characters'),
  ]).pipe(map(([people, matches, scope, filters]) => {
    const bookId = scope.kind === 'book' ? scope.bookId : filters.selectedBook;
    return people.filter(person => !matches || matches.has(person.id)).map(person => ({
      kind: 'character' as const, id: person.id, name: person.name, category: resolveEffectiveCategory(person, bookId),
    }));
  }));

  private readonly model$ = combineLatest([
    this.chapters$, this.matches$, this.extra$, this.projects.currentProject$,
  ]).pipe(map(([books, people, extra, project]) => ({
    books, ...groupSagaRows(books, people, project?.metadata.categories ?? [], extra),
    bookCount: project?.metadata.books.length ?? 0,
  })));

  private model?: { books: Parameters<typeof layoutSaga>[2]; groups: Parameters<typeof layoutSaga>[3] };
  private frame: number | undefined;
  private cursor: SagaCursor = { row: 0, column: null };
  private hover: SagaCursor | null = null;
  private selected: RecordRef | null = null;
  highlightedRow = -1;
  private showCursor = true;

  layout = layoutSaga(0, 0, [], []);
  ready = false;
  bookId: string | null = null;
  bookCount = 0;
  personCount = 0;
  missing = 0;
  announcement = '';
  tooltip: { row: SagaRow; chapter: SagaStripChapter | undefined; x: number; y: number } | null = null;
  readonly thumbnails = new Map<string, Promise<string | null>>();

  constructor() { afterNextRender(() => this.connect()); }

  refreshFocus(): void { this.schedulePaint(); }

  private connect(): void {
    const picture = this.picture.nativeElement;
    this.selected = this.selection.selected;
    const resize = new ResizeObserver(() => this.relayout());
    resize.observe(picture);
    this.destroy.onDestroy(() => {
      resize.disconnect();
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    });
    this.model$.pipe(takeUntilDestroyed(this.destroy)).subscribe(model => {
      this.model = model;
      this.ready = true;
      this.bookCount = model.bookCount;
      this.missing = model.missing;
      this.personCount = model.groups.reduce((count, group) => count + group.rows.filter(row => row.kind === 'character').length, 0);
      this.relayout();
    });
    this.selection.selected$.pipe(takeUntilDestroyed(this.destroy)).subscribe(selected => {
      this.selected = selected;
      this.updateHighlight();
      this.cdr.markForCheck();
      this.schedulePaint();
    });
    this.scope.scope$.pipe(takeUntilDestroyed(this.destroy)).subscribe(scope => {
      this.bookId = scope.kind === 'book' ? scope.bookId : null;
      this.cdr.markForCheck();
      this.schedulePaint();
    });
    combineLatest([this.theme.currentTheme$, this.skin.currentSkin$])
      .pipe(takeUntilDestroyed(this.destroy)).subscribe(() => this.schedulePaint());
    picture.focus({ preventScroll: true });
  }

  rowKey(row: SagaPerson): string { return `${row.kind}:${row.id}`; }

  filterCategory(category: Category): void {
    const categories = this.projects.getCurrentProject()?.metadata.categories ?? [];
    this.filter.patch('characters', { disabledCategoryIds: categories.filter(other => other.id !== category.id).map(other => other.id) });
  }

  select(row: SagaRow): void {
    this.selection.select({ kind: row.kind, id: row.id });
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.target !== event.currentTarget || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !this.layout.rows.length) return;
    if (MOVE_KEYS.has(event.key)) {
      this.cursor = moveSagaCursor(this.layout.rows, this.cursor, event.key);
      this.showCursor = true;
      this.clearHover();
      this.announce();
    } else if (event.key === 'Enter' || event.key === ' ') {
      this.activate(this.cursor, event.key === 'Enter');
    } else {
      return;
    }
    event.preventDefault();
  }

  onPointerMove(event: PointerEvent): void {
    const hit = event.target instanceof Element && event.target.closest('.category-label, .book-header') ? null : this.hit(event);
    if (!hit) {
      this.clearHover();
      return;
    }
    const row = this.layout.rows[hit.row];
    const chapter = hit.column === null ? undefined : row.marks.get(hit.column)?.chapter;
    this.hover = hit;
    this.tooltip = {
      row, chapter,
      x: Math.max(8, Math.min(this.layout.width - 232, event.clientX - this.picture.nativeElement.getBoundingClientRect().left + 14)),
      y: Math.min(this.layout.height - 52, row.y + this.layout.rowHeight + 7),
    };
    this.schedulePaint();
  }

  clearHover(): void {
    this.hover = null;
    this.tooltip = null;
    this.schedulePaint();
  }

  onClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('button, a')) return;
    const hit = this.hit(event);
    if (!hit) return;
    this.cursor = hit;
    this.showCursor = false;
    this.activate(hit, true);
    this.announce();
  }

  private hit(event: MouseEvent): SagaCursor | null {
    const rect = this.picture.nativeElement.getBoundingClientRect();
    return sagaCellAt(this.layout, event.clientX - rect.left, event.clientY - rect.top);
  }

  private activate(cell: SagaCursor, open: boolean): void {
    const row = this.layout.rows[cell.row];
    if (!row) return;
    this.select(row);
    const chapter = cell.column === null ? undefined : row.marks.get(cell.column)?.chapter;
    if (open && chapter) {
      void this.router.navigate(['/book', chapter.bookId], { queryParams: { line: chapter.line } });
    }
  }

  private announce(): void {
    const row = this.layout.rows[this.cursor.row];
    const chapter = this.cursor.column === null ? undefined : row?.marks.get(this.cursor.column)?.chapter;
    this.announcement = row ? [row.name, chapter?.bookName, chapter?.title || chapter?.code].filter(Boolean).join(', ') : '';
  }

  private relayout(): void {
    if (!this.model) return;
    const picture = this.picture.nativeElement;
    const current = this.layout.rows[this.cursor.row] ?? this.selected;
    this.layout = layoutSaga(picture.clientWidth, picture.clientHeight, this.model.books, this.model.groups);
    const row = this.layout.rows.findIndex(candidate => sameRecord(candidate, current));
    this.cursor = moveSagaCursor(this.layout.rows, { row: Math.max(0, row), column: this.cursor.column }, '');
    this.updateHighlight();
    if (this.layout.rowHeight >= SAGA_THUMBNAIL_HEIGHT) this.loadThumbnails();
    this.clearHover();
    this.announce();
    this.cdr.markForCheck();
  }

  private updateHighlight(): void {
    this.highlightedRow = this.layout.rows.findIndex(row => sameRecord(row, this.selected));
  }

  private loadThumbnails(): void {
    for (const row of this.layout.rows) {
      const key = this.rowKey(row);
      if (this.thumbnails.has(key)) continue;
      const character = row.kind === 'character' ? this.people.getCharacterById(row.id) : undefined;
      const place = row.kind === 'location' ? this.locations.getLocationById(row.id) : undefined;
      const house = row.kind === 'house' ? this.houses.getById(row.id) : undefined;
      const image = character ? this.people.loadThumbnailForCharacter(character, undefined, this.bookId ?? undefined)
        : place ? this.locations.loadThumbnailForLocation(place)
        : house ? this.houses.loadCrest(house) : Promise.resolve(null);
      this.thumbnails.set(key, image.catch(() => null));
    }
  }

  private schedulePaint(): void {
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.paint();
    });
  }

  private paint(): void {
    const canvas = this.canvas.nativeElement;
    const ctx = canvas.getContext('2d');
    const { width, height, headers, columns, top, rowHeight, rows, gutter, chapterWidth } = this.layout;
    if (!ctx || !width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const surface = this.picture.nativeElement;
    const style = getComputedStyle(surface);
    const ink = style.color;
    const muted = style.getPropertyValue('--color-text-muted').trim() || ink;
    const accent = style.getPropertyValue('--color-accent-primary').trim() || ink;
    const colors = new Map(Array.from(surface.querySelectorAll<HTMLElement>('.book-header')).map(
      element => [element.dataset['bookId'], getComputedStyle(element).borderTopColor],
    ));
    for (const header of headers) {
      ctx.globalAlpha = header.book.id === this.bookId ? .14 : .055;
      ctx.fillStyle = colors.get(header.book.id) || accent;
      ctx.fillRect(header.x, top, header.width, height - top - 8);
    }
    const selected = this.highlightedRow;
    const active = this.hover ?? (this.showCursor && surface === document.activeElement ? this.cursor : null);
    for (const [index, row] of rows.entries()) {
      const dim = selected >= 0 && selected !== index;
      const center = row.y + rowHeight / 2;
      if (index === selected || index === active?.row) {
        ctx.globalAlpha = index === selected ? .18 : .09;
        ctx.fillStyle = index === selected ? accent : ink;
        ctx.fillRect(0, row.y, width, rowHeight);
      }
      const first = row.appearances[0];
      const last = row.appearances.at(-1);
      if (first && last && first !== last) {
        const x = columns[first.chapter.index];
        ctx.globalAlpha = dim ? .13 : .38;
        ctx.fillStyle = muted;
        const line = Math.min(1, rowHeight / 5);
        ctx.fillRect(x, center - line / 2, columns[last.chapter.index] - x, line);
      }
      for (const { chapter, pov } of row.appearances) {
        ctx.globalAlpha = (dim ? .35 : 1) * (pov ? 1 : .8);
        ctx.fillStyle = colors.get(chapter.bookId) || accent;
        const markHeight = rowHeight * (pov ? .92 : .52);
        const markWidth = chapterWidth * (pov ? 1 : .78);
        const x = columns[chapter.index] + (chapterWidth - markWidth) / 2;
        ctx.beginPath();
        ctx.roundRect(x, center - markHeight / 2, markWidth, markHeight, Math.min(3, markWidth / 2, markHeight / 2));
        ctx.fill();
        if (pov && markWidth >= 7 && markHeight >= 8) {
          ctx.fillStyle = style.backgroundColor;
          ctx.beginPath();
          ctx.arc(x + markWidth / 2, center, Math.min(2.5, markWidth / 4), 0, 2 * Math.PI);
          ctx.fill();
        }
      }
      if (index === active?.row) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1;
        const column = active.column;
        const x = column === null ? gutter : columns[column];
        ctx.strokeRect(x, row.y, column === null ? width - gutter - 8 : chapterWidth, Math.max(rowHeight, 1));
      }
    }
    ctx.globalAlpha = 1;
  }
}
