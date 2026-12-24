import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { Component, DestroyRef, HostListener, computed, effect, inject, linkedSignal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { BehaviorSubject, catchError, combineLatest, distinctUntilChanged, filter, from, map, of, switchMap, tap } from 'rxjs';
import { DEFAULT_CHARACTER_STYLES, DEFAULT_CHARACTER_STYLE_ID } from '../../core/constants/project.constants';
import { Character } from '../../core/interfaces/character.interface';
import { House } from '../../core/interfaces/house.interface';
import { Location, getLocationPlaceholderIcon, getLocationTypeLabel } from '../../core/interfaces/location.interface';
import { Book, ProjectMetadata } from '../../core/interfaces/project.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordKind, RecordRef, RecordSelectionService, sameRecord } from '../../core/services/record-selection.service';
import { WorldMapService, WorldMapState } from '../../core/services/world-map.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { resolveEffectiveCategory, resolveEffectiveTags } from '../../core/utils/character-category.utils';
import { isBlockingDialogOpen, isEditableKeyboardTarget } from '../../core/utils/list-keyboard.utils';
import { groupShelfBooks } from '../../core/utils/shelf-nav.utils';
import { resolveThumbnailForBookStyle } from '../../core/utils/thumbnail.utils';
import { formatWorldDate, parseWorldDate, resolveCalendar } from '../../core/utils/world-date.utils';
import { mapMembership } from '../../core/utils/world-map.utils';
import { FilterDockService } from '../scope-filter/filter-dock.service';
import { ListMotionRender } from '../list-motion/list-motion.directive';
import { ExcerptPipe } from '../pipes/excerpt.pipe';

interface NamedRef extends RecordRef { name: string; }

function namedRef(kind: RecordKind, record: { id: string; name: string }): NamedRef {
  return { kind, id: record.id, name: record.name };
}

type PanelRecord =
  | { kind: 'character'; record: Character }
  | { kind: 'location'; record: Location }
  | { kind: 'house'; record: House };

interface PanelStyle { id: string; name: string; }

interface PanelResidence {
  ref: NamedRef;
  name: string;
  from: string;
  note?: string;
}

interface PanelFact {
  label: string;
  text?: string;
  links?: NamedRef[];
  residences?: PanelResidence[];
}

interface PanelBook {
  id: string;
  name: string;
  color: string;
  current: boolean;
}

interface PanelDetails {
  selected: PanelRecord;
  bookId?: string;
  labels: string[];
  subheading?: string;
  facts: PanelFact[];
  icon: string;
  shelfBooks: Book[];
  styles: PanelStyle[];
  canSwitchStyle: boolean;
  pressedStyleId: string | null;
  imageStyleId?: string;
}

@Component({
  selector: 'app-record-panel',
  imports: [ExcerptPipe, RouterLink],
  templateUrl: './record-panel.component.html',
  styleUrl: './record-panel.component.scss',
  host: { '[class.over-filter]': 'filterDock.docked()' },
})
export class RecordPanelComponent {
  readonly filterDock = inject(FilterDockService);
  private readonly sagaZoom = inject(SagaZoomService);
  readonly sagaZoomed = this.sagaZoom.zoomed;
  readonly selection = inject(RecordSelectionService);
  private readonly people = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly houses = inject(HouseService);
  private readonly mentions = inject(ChapterMentionsService);
  private readonly projects = inject(ProjectService);
  private readonly navigation = inject(NavigationScopeService);
  private readonly worldMap = inject(WorldMapService);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd), map(event => event.urlAfterRedirects),
  ), { initialValue: this.router.url });
  /** A style picked in the panel only changes this portrait, never the project or list. */
  private readonly preferredStyle$ = new BehaviorSubject<string | null>(null);

  readonly vm$ = combineLatest([
    this.selection.selected$,
    this.preferredStyle$.pipe(distinctUntilChanged()),
  ]).pipe(
    switchMap(([ref, preferredStyleId]) => {
      if (!ref || ref.kind === 'knowledge') return of(null);
      const kind = ref.kind;
      if (kind === 'location') void this.worldMap.load();
      return combineLatest({
        people: this.people.getReferenceCharacters(),
        locations: this.locations.getLocations(),
        houses: this.houses.houses$,
        project: this.projects.currentProject$,
        scope: this.navigation.scope$,
        maps: kind === 'location' ? this.worldMap.state$ : of(null),
      }).pipe(
        map(({ people, locations, houses, project, scope, maps }) =>
          this.buildDetails(ref, kind, preferredStyleId, people, locations, houses, project?.metadata, scope, maps)),
        tap(details => {
          if (!details && sameRecord(ref, this.selection.selected)) this.selection.clear();
        }),
        switchMap(details => {
          if (!details) return of(null);
          const assignedBooks = details.selected.kind === 'house' ? [] : details.selected.record.books ?? [];
          const books$ = this.mentions.chaptersFor(kind, ref.id).pipe(map(chapters => {
            const mentioned = new Set(chapters.map(chapter => chapter.bookId));
            return details.shelfBooks
              .filter(book => assignedBooks.includes(book.id) || mentioned.has(book.id))
              .map(book => ({
                id: book.id, name: getBookDisplayName(book), color: book.color,
                current: book.id === details.bookId,
              }));
          }));
          return combineLatest({
            image: this.image$(details.selected, details.bookId, details.imageStyleId),
            books: books$,
            list: this.selection.list$,
          }).pipe(map(({ image, books, list }) => ({
            ...details, ref, image, books, length: list.length, index: list.findIndex(item => sameRecord(item, ref)),
          })));
        }),
      );
    }),
  );

  private readonly vm = toSignal(this.vm$, { initialValue: null });
  /** What the panel shows; null while nothing is selected or the record's own page is open. */
  readonly shown = computed(() => {
    const vm = this.vm();
    return vm && !this.isOwnPage(vm.ref) ? vm : null;
  });

  private readonly shownRef = computed(() => this.shown()?.ref ?? null, { equal: sameRecord });
  /**
   * One record gave way to another, later ('on') or earlier ('back') in the list.
   * Opening and closing move the whole panel instead.
   */
  readonly swapped = linkedSignal<RecordRef | null, 'on' | 'back' | null>({
    source: this.shownRef,
    computation: (ref, previous) => {
      if (!ref || !previous?.source) return null;
      const from = this.selection.indexOf(previous.source), to = this.selection.indexOf(ref);
      return to >= 0 && to < from ? 'back' : 'on';
    },
  });

  constructor() {
    const motion = inject(ListMotionRender);
    // Runs before the panel takes or gives back its room beside the page.
    let open = false;
    effect(() => {
      const shown = !!this.shown();
      this.filterDock.covered.set(shown);
      // Read on every change, or the signal would miss a close between two records.
      this.swapped();
      if (shown === open) return;
      open = shown;
      if (!untracked(this.filterDock.docked)) motion.reflow();
    });
    inject(DestroyRef).onDestroy(() => this.filterDock.covered.set(false));
  }

  keyOf(ref: RecordRef): string { return `${ref.kind}:${ref.id}`; }

  private buildDetails(
    ref: RecordRef, kind: RecordKind, preferredStyleId: string | null,
    people: Character[], locations: Location[], houses: House[], metadata: ProjectMetadata | undefined,
    scope: { kind: 'world' } | { kind: 'book'; bookId: string },
    maps: WorldMapState | null,
  ): PanelDetails | null {
    const bookId = scope.kind === 'book' ? scope.bookId : undefined;
    const calendar = resolveCalendar(metadata?.settings?.calendar);
    const formatDate = (raw: string | undefined): string => {
      const text = (raw ?? '').trim();
      if (!text) return '';
      const date = parseWorldDate(text, calendar);
      return date ? formatWorldDate(date, calendar, { suffix: true, longMonth: true }) : text;
    };
    const placeRef = (id?: string): NamedRef | undefined => {
      const place = locations.find(location => location.id === id);
      return place && namedRef('location', place);
    };
    const shelfBooks = groupShelfBooks(metadata?.books ?? [], metadata?.series ?? [], metadata?.sagas ?? [])
      .flatMap(group => group.books.map(entry => entry.book));
    const person = people.find(record => record.id === ref.id);
    const location = locations.find(record => record.id === ref.id);
    const house = houses.find(record => record.id === ref.id);
    const labels: string[] = [];
    const facts: PanelFact[] = [];
    let selected: PanelRecord;
    let subheading: string | undefined;
    let icon = 'assets/ui-icons.svg#user';
    let styles: PanelStyle[] = [];
    let canSwitchStyle = false;
    let pressedStyleId: string | null = null;
    let imageStyleId: string | undefined;

    if (kind === 'character' && person) {
      selected = { kind, record: person };
      const category = resolveEffectiveCategory(person, bookId);
      const tags = resolveEffectiveTags(person, bookId);
      if (category) labels.push(metadata?.categories.find(item => item.id === category)?.name ?? category);
      labels.push(...tags.map(id => metadata?.tags.find(item => item.id === id)?.name ?? id));
      subheading = person.aliases?.join(' · ');

      const born = formatDate(person.born);
      if (born) facts.push({ label: 'Born', text: born });
      const died = formatDate(person.died);
      if (died) facts.push({ label: 'Died', text: died });
      const residences: PanelResidence[] = [];
      for (const stay of person.residence ?? []) {
        const place = locations.find(item => item.id === stay.place);
        if (!place) continue;
        const from = formatDate(stay.from);
        residences.push({ ref: namedRef('location', place), name: place.name, from, ...(stay.note ? { note: stay.note } : {}) });
      }
      if (residences.length) facts.push({ label: 'Lived in', residences });
      const houseLinks = houses.filter(item => item.characterIds.includes(person.id)).map(item => namedRef('house', item));
      if (houseLinks.length) facts.push({ label: houseLinks.length === 1 ? 'House' : 'Houses', links: houseLinks });

      const styleDefinitions = metadata?.settings?.characterStyles?.length
        ? metadata.settings.characterStyles
        : DEFAULT_CHARACTER_STYLES.map(style => ({ ...style }));
      const configuredDefault = metadata?.settings?.defaultCharacterStyle?.trim();
      const defaultStyleId = configuredDefault && styleDefinitions.some(style => style.id === configuredDefault)
        ? configuredDefault : styleDefinitions[0]?.id ?? DEFAULT_CHARACTER_STYLE_ID;
      const available = styleDefinitions
        .filter(style => !!resolveThumbnailForBookStyle(person.thumbnails, person.bookThumbnails, bookId, style.id))
        .map(style => ({ id: style.id, name: style.name }));
      const preferredAvailable = !!preferredStyleId && available.some(style => style.id === preferredStyleId);
      if (preferredAvailable) imageStyleId = preferredStyleId!;
      pressedStyleId = preferredAvailable ? preferredStyleId
        : available.some(style => style.id === defaultStyleId) ? defaultStyleId : null;
      styles = available;
      canSwitchStyle = available.length > 1;
    } else if (kind === 'location' && location) {
      selected = { kind, record: location };
      labels.push(getLocationTypeLabel(location.type));
      icon = getLocationPlaceholderIcon(location.type);
      const parents = locations.filter(parent => parent.id !== location.id && parent.destinationMapId &&
        maps?.maps?.some(map => map.id === parent.destinationMapId && mapMembership(map.map).include.includes(location.id)));
      const parent = parents.length === 1 ? namedRef('location', parents[0]) : undefined;
      if (parent) facts.push({ label: 'Parent', links: [parent] });
      const residents = people.filter(person => person.residence?.some(stay => stay.place === location.id))
        .map(person => namedRef('character', person));
      if (residents.length) facts.push({ label: 'Residents', links: residents });
    } else if (kind === 'house' && house) {
      selected = { kind, record: house };
      icon = 'assets/ui-icons.svg#shield';
      subheading = house.motto;
      const seat = placeRef(house.seatId);
      if (seat) facts.push({ label: 'Seat', links: [seat] });
      const members = people.filter(person => house.characterIds.includes(person.id)).map(person => namedRef('character', person));
      if (members.length) facts.push({ label: 'Members', links: members });
    } else {
      return null;
    }

    return {
      selected, bookId, labels, subheading, facts, icon, shelfBooks,
      styles, canSwitchStyle, pressedStyleId, imageStyleId,
    };
  }

  private image$(selected: PanelRecord, bookId: string | undefined, styleId: string | undefined) {
    const promise = selected.kind === 'character'
      ? this.people.loadThumbnailForCharacter(selected.record, styleId, bookId)
      : selected.kind === 'location'
        ? this.locations.loadThumbnailForLocation(selected.record)
        : this.houses.loadCrest(selected.record);
    return from(promise).pipe(catchError(() => of(null)));
  }

  /** The record's own page already shows all of this, unless the whole saga covers it. */
  isOwnPage(ref: RecordRef): boolean {
    if (this.sagaZoomed()) return false;
    const [, page, id] = this.url().split(/[?#]/)[0].split('/');
    return (page === ref.kind || (page === 'character-draft' && ref.kind === 'character')) && decodeURIComponent(id ?? '') === ref.id;
  }

  selectStyle(styleId: string): void {
    this.preferredStyle$.next(styleId);
  }

  // Window receives the key after the focused editor and document handlers.
  @HostListener('window:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.sagaZoom.canUseEscape(event as KeyboardEvent)) return;
    const selected = this.selection.selected;
    if (!selected || selected.kind === 'knowledge' || this.isOwnPage(selected) || event.defaultPrevented || isBlockingDialogOpen()) return;
    if (isEditableKeyboardTarget(event.target) || isEditableKeyboardTarget(document.activeElement)) return;
    const dialogOrEditor = '[role="dialog"], dialog, .cm-editor';
    if ([event.target, document.activeElement].some(target => target instanceof Element && target.closest(dialogOrEditor))) return;
    event.preventDefault();
    this.selection.clear();
  }
}
