import { Injectable, Injector, inject } from '@angular/core';
import { combineLatest, defer, distinctUntilChanged, map, of, shareReplay, switchMap } from 'rxjs';
import type { Character } from '../../core/interfaces/character.interface';
import type { House } from '../../core/interfaces/house.interface';
import type { CharacterFilters } from '../../core/interfaces/project.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { activeFilterCount } from '../../core/utils/character-filter.utils';

export function countScopeFilters(filters: CharacterFilters, bookId: string | null): number {
  return activeFilterCount(bookId ? { ...filters, selectedBook: '' } : filters);
}

export function matchingHouses(houses: readonly House[], people: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(houses.filter(house => house.characterIds.some(id => people.has(id))).map(house => house.id));
}

export function matchingChapters(chapters: readonly ChapterMentions[], people: ReadonlySet<string>): ChapterMentions[] {
  return chapters.filter(chapter => chapter.mentions.some(mention => mention.kind === 'character' && people.has(mention.id)));
}

export function matchingLocations(
  characters: readonly Character[], chapters: readonly ChapterMentions[], people: ReadonlySet<string>,
): ReadonlySet<string> {
  const residences = characters.filter(person => people.has(person.id))
    .flatMap(person => person.residence?.map(stay => stay.place) ?? []);
  const mentioned = matchingChapters(chapters, people).flatMap(chapter =>
    chapter.mentions.filter(mention => mention.kind === 'location').map(mention => mention.id));
  return new Set([...residences, ...mentioned]);
}

@Injectable({ providedIn: 'root' })
export class ScopeFilterMatchesService {
  private readonly injector = inject(Injector);
  private readonly layout = inject(NavigationLayoutService);
  private readonly bookId$ = defer(() => this.injector.get(NavigationScopeService).scope$).pipe(
    map(scope => scope.kind === 'book' ? scope.bookId : null),
    distinctUntilChanged(),
  );

  readonly people$ = this.layout.layout$.pipe(
    switchMap(layout => layout === 'shelf' ? this.filteredPeople() : of(null)),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  readonly houses$ = this.people$.pipe(switchMap(people => people
    ? this.injector.get(HouseService).houses$.pipe(map(houses => matchingHouses(houses, people)))
    : of(null)));

  readonly chapters$ = this.people$.pipe(switchMap(people => people
    ? this.injector.get(ChapterMentionsService).mentions$.pipe(map(byBook => new Map(
      [...byBook].map(([bookId, chapters]) => [bookId, new Set(matchingChapters(chapters, people).map(chapter => chapter.line))]),
    )))
    : of(null)), shareReplay({ bufferSize: 1, refCount: true }));

  readonly locations$ = this.people$.pipe(switchMap(people => people
    ? combineLatest([
      this.injector.get(CharacterService).getCharacters(),
      this.injector.get(ChapterMentionsService).mentions$,
      this.bookId$,
    ]).pipe(map(([characters, byBook, bookId]) =>
      matchingLocations(characters, bookId ? byBook.get(bookId) ?? [] : [...byBook.values()].flat(), people)))
    : of(null)));

  clear(): void {
    this.injector.get(CharacterFilterService).clear('characters');
  }

  private filteredPeople() {
    const filters = this.injector.get(CharacterFilterService);
    return combineLatest([filters.filters$('characters'), this.bookId$]).pipe(
      map(([saved, bookId]) => countScopeFilters(saved, bookId) > 0),
      distinctUntilChanged(),
      switchMap(active => active
        ? filters.matchingIds$(this.injector.get(CharacterService).getCharacters(), 'characters', this.bookId$)
        : of(null)),
    );
  }
}
