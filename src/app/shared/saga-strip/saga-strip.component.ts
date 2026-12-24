import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { combineLatest, distinctUntilChanged, filter, map, of, startWith, switchMap } from 'rxjs';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { activeFilterCount } from '../../core/utils/character-filter.utils';
import {
  buildSagaStrip, SagaStripChapter, SagaStripFollow, SagaStripGroup,
  SagaStripSelection, sagaStripFollow,
} from '../../core/utils/saga-strip.utils';

interface OpenBookLine {
  bookId: string | null;
  line: number | null;
}

function parseOpenBookLine(url: string): OpenBookLine {
  const [path, query = ''] = url.split('#')[0].split('?');
  const segments = path.split('/').filter(Boolean);
  if (segments[0] !== 'book' || !segments[1]) return { bookId: null, line: null };
  let bookId = segments[1];
  try {
    bookId = decodeURIComponent(bookId);
  } catch {
    // Keep the raw segment.
  }
  const raw = new URLSearchParams(query).get('line');
  const line = raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
  return { bookId, line };
}

@Component({
  selector: 'app-saga-strip',
  imports: [RouterLink],
  templateUrl: './saga-strip.component.html',
  styleUrls: ['./saga-strip.component.scss'],
})
export class SagaStripComponent {
  private readonly projects = inject(ProjectService);
  private readonly mentions = inject(ChapterMentionsService);
  private readonly selection = inject(RecordSelectionService);
  private readonly characterFilters = inject(CharacterFilterService);
  private readonly characters = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly houses = inject(HouseService);
  private readonly navigation = inject(NavigationScopeService);
  private readonly preferences = inject(PreferencesService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);

  groups: SagaStripGroup[] = [];
  flatChapters: SagaStripChapter[] = [];
  selectedRecord: (SagaStripSelection & { name: string }) | null = null;
  follow: SagaStripFollow = { previous: null, next: null };
  openBookId: string | null = null;
  openLine: number | null = null;
  openKey: string | null = null;
  focusedKey = '';
  collapsed = this.preferences.getSagaStripCollapsed();
  private lastScrolledBook: string | null | undefined = undefined;

  private readonly openRoute$ = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => parseOpenBookLine(event.urlAfterRedirects)),
    startWith(parseOpenBookLine(this.router.url)),
    distinctUntilChanged((a, b) => a.bookId === b.bookId && a.line === b.line),
  );

  private readonly selectedRecord$ = combineLatest([
    this.selection.selected$,
    this.characters.getReferenceCharacters(),
    this.locations.getLocations(),
    this.houses.houses$,
  ]).pipe(
    map(([selected, characters, locations, houses]) => {
      if (!selected || selected.kind === 'knowledge') return null;
      const records = selected.kind === 'character' ? characters
        : selected.kind === 'location' ? locations : houses;
      const name = records.find(record => record.id === selected.id)?.name.trim();
      return { kind: selected.kind, id: selected.id, name: name || selected.id };
    }),
  );

  private readonly matchingCharacters$ = this.characterFilters.filters$('characters').pipe(
    map(filters => activeFilterCount(filters) > 0),
    distinctUntilChanged(),
    switchMap(active => active
      ? this.characterFilters.matchingIds$(this.characters.getReferenceCharacters(), 'characters')
      : of<ReadonlySet<string> | null>(null)),
  );

  constructor() {
    combineLatest([
      this.projects.currentProject$,
      this.mentions.mentions$,
      this.selectedRecord$,
      this.matchingCharacters$,
      this.navigation.scope$,
      this.openRoute$,
    ]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([project, mentions, selected, matching, scope, openRoute]) => {
      this.groups = buildSagaStrip(
        project?.metadata.books ?? [],
        project?.metadata.series ?? [],
        project?.metadata.sagas ?? [],
        mentions,
        selected,
        matching,
      );
      this.flatChapters = this.groups.flatMap(group => group.chapters);
      this.selectedRecord = selected;
      this.openBookId = scope.kind === 'book' ? scope.bookId : null;
      this.openLine = openRoute.bookId !== null && openRoute.bookId === this.openBookId ? openRoute.line : null;
      const previousOpenKey = this.openKey;
      this.openKey = this.openBookId !== null && this.openLine !== null ? `${this.openBookId}:${this.openLine}` : null;
      this.follow = sagaStripFollow(this.groups, selected, { bookId: this.openBookId, line: this.openLine });
      this.ensureFocusedKey(previousOpenKey !== this.openKey);
      this.scrollBookIntoViewWhenChanged();
      this.cdr.markForCheck();
    });
  }

  toggleCollapsed(): void {
    this.collapsed = !this.collapsed;
    this.preferences.setSagaStripCollapsed(this.collapsed);
    this.cdr.markForCheck();
  }

  onBarFocus(chapter: SagaStripChapter): void {
    this.focusedKey = chapter.key;
    this.cdr.markForCheck();
  }

  onBarKeydown(event: KeyboardEvent, chapter: SagaStripChapter): void {
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        this.focusChapterAt(chapter.index - 1);
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.focusChapterAt(chapter.index + 1);
        break;
      case 'Home':
        event.preventDefault();
        this.focusChapterAt(0);
        break;
      case 'End':
        event.preventDefault();
        this.focusChapterAt(this.flatChapters.length - 1);
        break;
      case 'Enter':
        event.preventDefault();
        this.openChapter(chapter);
        break;
    }
  }

  openTarget(target: SagaStripChapter | null): void {
    if (!target) return;
    this.openChapter(target);
  }

  private openChapter(chapter: SagaStripChapter): void {
    void this.router.navigate(['/book', chapter.bookId], { queryParams: { line: chapter.line } });
  }

  private focusChapterAt(index: number): void {
    const chapter = this.flatChapters[index];
    if (!chapter) return;
    this.focusedKey = chapter.key;
    this.element.nativeElement.querySelectorAll<HTMLElement>('.bar')[chapter.index]?.focus();
  }

  private ensureFocusedKey(openChanged: boolean): void {
    if (!this.flatChapters.length) {
      this.focusedKey = '';
      return;
    }
    const openChapter = this.openKey ? this.flatChapters.find(chapter => chapter.key === this.openKey) : undefined;
    if (openChanged && openChapter) {
      this.focusedKey = openChapter.key;
      return;
    }
    if (this.flatChapters.some(chapter => chapter.key === this.focusedKey)) return;
    this.focusedKey = (openChapter ?? this.flatChapters[0]).key;
  }

  private scrollBookIntoViewWhenChanged(): void {
    const bookId = this.openBookId;
    if (bookId === this.lastScrolledBook) return;
    if (!bookId) {
      this.lastScrolledBook = null;
      return;
    }
    if (!this.groups.length) return;
    this.lastScrolledBook = bookId;
    setTimeout(() => {
      if (this.destroyRef.destroyed) return;
      const group = Array.from(this.element.nativeElement.querySelectorAll<HTMLElement>('.saga-group'))
        .find(element => element.dataset['bookId'] === bookId);
      const behavior: ScrollBehavior = this.prefersReducedMotion() ? 'auto' : 'smooth';
      group?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior });
    });
  }

  private prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }
}
