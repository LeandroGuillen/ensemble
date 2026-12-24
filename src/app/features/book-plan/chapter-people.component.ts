import { AsyncPipe } from '@angular/common';
import { Component, computed, inject, input, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { combineLatest, distinctUntilChanged, filter, from, map, of, startWith, switchMap } from 'rxjs';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { resolveEffectiveCategory } from '../../core/utils/character-category.utils';
import { PovChipComponent } from './pov-chip.component';

@Component({
  selector: 'app-chapter-people',
  imports: [AsyncPipe, PovChipComponent],
  template: `
    @if (people$ | async; as chapter) {
      @if (chapter.people.length) {
        @let selected = selection.selected$ | async;
        <div class="chapter-people" role="group" aria-label="People in this chapter">
          @for (person of chapter.people.slice(0, expandedKey() === chapter.key ? undefined : limit); track person.id) {
            <button type="button" class="btn btn-secondary btn-sm person"
              [class.selected]="selected?.kind === 'character' && selected?.id === person.id"
              (click)="selection.select({kind: 'character', id: person.id})">
              <app-pov-chip [characterId]="person.id" [name]="person.name" [thumbnail]="person.image" aria-hidden="true" />
              {{ person.name }}
            </button>
          }
          @if (chapter.people.length > limit && expandedKey() !== chapter.key) {
            <button type="button" class="btn btn-secondary btn-sm"
              [attr.aria-label]="'Show ' + (chapter.people.length - limit) + ' more people'"
              (click)="expandedKey.set(chapter.key)">+{{ chapter.people.length - limit }}</button>
          }
        </div>
      }
    }
  `,
  styles: `
    .chapter-people {
      display: flex;
      flex-wrap: wrap;
      gap: var(--spacing-xs);
      padding: var(--spacing-xs) var(--spacing-md);
      border-bottom: 1px solid var(--color-border-subtle);
    }
    .person {
      display: inline-flex;
      align-items: center;
      gap: var(--spacing-xs);
      --pov-chip-size: 20px;
      border-radius: var(--radius-full, 999px);
    }
    .person.selected { box-shadow: inset 0 0 0 2px var(--color-accent-primary); }
  `,
})
export class ChapterPeopleComponent {
  readonly bookId = input.required<string>();
  readonly line = input<number | null>(null);
  readonly locked = input(false);

  readonly selection = inject(RecordSelectionService);
  private readonly mentions = inject(ChapterMentionsService);
  private readonly characters = inject(CharacterService);
  readonly limit = 12;
  readonly expandedKey = signal('');
  private readonly chapterKey = computed(() => ({ bookId: this.bookId(), line: this.line() }));

  private readonly locked$ = toObservable(this.locked);

  readonly people$ = toObservable(this.chapterKey).pipe(
    switchMap(({ bookId, line }) => {
      const key = `${bookId}:${line}`;
      if (line === null) return of({ key, people: [] });
      return combineLatest([this.mentions.chapter$(bookId, line), this.characters.getReferenceCharacters()]).pipe(
        map(([chapter, characters]) => {
          const ids = new Set(chapter?.mentions.filter(mention => mention.kind === 'character').map(mention => mention.id));
          const isMain = (character: typeof characters[number]) => resolveEffectiveCategory(character, bookId) === 'main-character';
          return characters.filter(character => ids.has(character.id))
            .sort((a, b) => Number(isMain(b)) - Number(isMain(a)) || a.name.localeCompare(b.name));
        }),
        distinctUntilChanged((a, b) => a.length === b.length && a.every((person, index) => person === b[index])),
        switchMap(people => from(Promise.all(people.map(async person => ({
          id: person.id, name: person.name,
          image: await this.characters.loadThumbnailForCharacter(person, undefined, bookId).catch(() => null),
        })))).pipe(
          startWith(people.map(({ id, name }) => ({ id, name, image: null }))),
          map(people => ({ key, people })),
        )),
      );
    }),
    // Keep the row and editor geometry stable while the writer is entering text.
    source => combineLatest([source, this.locked$]).pipe(
      filter(([, locked]) => !locked),
      map(([chapter]) => chapter),
    ),
  );
}
