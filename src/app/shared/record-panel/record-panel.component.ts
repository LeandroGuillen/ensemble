import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { AsyncPipe } from '@angular/common';
import { Component, HostListener, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, combineLatest, distinctUntilChanged, from, map, of, startWith, switchMap, tap } from 'rxjs';
import { Character } from '../../core/interfaces/character.interface';
import { House } from '../../core/interfaces/house.interface';
import { Location, getLocationPlaceholderIcon, getLocationTypeLabel } from '../../core/interfaces/location.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordKind, RecordRef, RecordSelectionService, sameRecord } from '../../core/services/record-selection.service';
import { WorldMapService } from '../../core/services/world-map.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { resolveEffectiveCategory, resolveEffectiveTags } from '../../core/utils/character-category.utils';
import { isBlockingDialogOpen, isEditableKeyboardTarget } from '../../core/utils/list-keyboard.utils';
import { mapMembership } from '../../core/utils/world-map.utils';
import { ExcerptPipe } from '../pipes/excerpt.pipe';

interface NamedRef extends RecordRef { name: string; }

function namedRef(kind: RecordKind, record: { id: string; name: string }): NamedRef {
  return { kind, id: record.id, name: record.name };
}

type PanelRecord =
  | { kind: 'character'; record: Character }
  | { kind: 'location'; record: Location }
  | { kind: 'house'; record: House };

@Component({
  selector: 'app-record-panel',
  imports: [AsyncPipe, ExcerptPipe, RouterLink],
  templateUrl: './record-panel.component.html',
  styleUrl: './record-panel.component.scss',
})
export class RecordPanelComponent {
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

  readonly vm$ = this.selection.selected$.pipe(switchMap(ref => {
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
      map(({ people, locations, houses, project, scope, maps }) => {
        const bookId = scope.kind === 'book' ? scope.bookId : undefined;
        const metadata = project?.metadata;
        const placeRef = (id?: string) => {
          const place = locations.find(location => location.id === id);
          return place && namedRef('location', place);
        };
        const person = people.find(record => record.id === ref.id);
        const location = locations.find(record => record.id === ref.id);
        const house = houses.find(record => record.id === ref.id);
        let selected: PanelRecord;
        let labels: string[] = [];
        let subheading: string | undefined;
        let related: NamedRef[] = [];
        let relatedLabel: string;
        let place: NamedRef | undefined;
        let placeLabel: string | undefined;
        let icon = 'assets/ui-icons.svg#user';

        if (kind === 'character' && person) {
          selected = { kind, record: person };
          const category = resolveEffectiveCategory(person, bookId);
          const tags = resolveEffectiveTags(person, bookId);
          if (category) labels.push(metadata?.categories.find(item => item.id === category)?.name ?? category);
          labels.push(...tags.map(id => metadata?.tags.find(item => item.id === id)?.name ?? id));
          subheading = person.aliases?.join(' · ');
          related = houses.filter(item => item.characterIds.includes(person.id)).map(item => namedRef('house', item));
          relatedLabel = 'Houses';
        } else if (kind === 'location' && location) {
          selected = { kind, record: location };
          labels = [getLocationTypeLabel(location.type)];
          icon = getLocationPlaceholderIcon(location.type);
          related = people.filter(person => person.residence?.some(stay => stay.place === location.id))
            .map(person => namedRef('character', person));
          relatedLabel = 'Residents';
          // A place can sit inside a map opened from another place.
          const parents = locations.filter(parent => parent.id !== location.id && parent.destinationMapId &&
            maps?.maps?.some(map => map.id === parent.destinationMapId && mapMembership(map.map).include.includes(location.id)));
          if (parents.length === 1) place = namedRef('location', parents[0]);
          placeLabel = 'Parent';
        } else if (kind === 'house' && house) {
          selected = { kind, record: house };
          icon = 'assets/ui-icons.svg#shield';
          subheading = house.motto;
          related = people.filter(person => house.characterIds.includes(person.id)).map(person => namedRef('character', person));
          relatedLabel = 'Members';
          place = placeRef(house.seatId);
          placeLabel = 'Seat';
        } else {
          return null;
        }
        return { selected, bookId, labels, subheading, related, relatedLabel, place, placeLabel, icon, books: metadata?.books ?? [] };
      }),
      tap(details => {
        if (!details && sameRecord(ref, this.selection.selected)) this.selection.clear();
      }),
      switchMap(details => {
        if (!details) return of(null);
        const assignedBooks = details.selected.kind === 'house' ? [] : details.selected.record.books;
        const books$ = this.mentions.chaptersFor(kind, ref.id).pipe(startWith([]), map(chapters =>
          details.books.flatMap(book => {
            const entries = chapters.filter(chapter => chapter.bookId === book.id);
            return entries.length || assignedBooks.includes(book.id)
              ? [{ id: book.id, name: getBookDisplayName(book), chapters: entries }] : [];
          })));
        return combineLatest({
          image: this.image$(details.selected, details.bookId),
          books: books$,
          list: this.selection.list$,
        }).pipe(map(({ image, books, list }) => ({
          ...details, ref, image, books, length: list.length, index: list.findIndex(item => sameRecord(item, ref)),
        })));
      }),
      startWith(null),
    );
  }));

  private image$(selected: PanelRecord, bookId?: string) {
    const promise = selected.kind === 'character'
      ? this.people.loadThumbnailForCharacter(selected.record, undefined, bookId)
      : selected.kind === 'location'
        ? this.locations.loadThumbnailForLocation(selected.record)
        : this.houses.loadCrest(selected.record);
    return from(promise).pipe(catchError(() => of(null)), startWith(null), distinctUntilChanged());
  }

  // Window receives the key after the focused editor and document handlers.
  @HostListener('window:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.sagaZoom.canUseEscape(event as KeyboardEvent)) return;
    const selected = this.selection.selected;
    if (!selected || selected.kind === 'knowledge' || event.defaultPrevented || isBlockingDialogOpen()) return;
    if (isEditableKeyboardTarget(event.target) || isEditableKeyboardTarget(document.activeElement)) return;
    const dialogOrEditor = '[role="dialog"], dialog, .cm-editor';
    if ([event.target, document.activeElement].some(target => target instanceof Element && target.closest(dialogOrEditor))) return;
    event.preventDefault();
    this.selection.clear();
  }
}
