import { Injectable, inject } from '@angular/core';
import {
  Observable, combineLatest, debounce, defer, distinctUntilChanged, finalize, map, of, shareReplay, switchMap, timer,
} from 'rxjs';
import { ChapterMentions, MentionKind, MentionRecord, detectChapterMentions } from '../utils/chapter-mentions.utils';
import { WikiLinkCollection, WikiLinkTarget, resolveWikiLinkTarget } from '../utils/wiki-links.utils';
import { DEFAULT_HOUSES_FOLDER } from '../constants/project.constants';
import { CharacterService } from './character.service';
import { HouseService } from './house.service';
import { LocationService } from './location.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

export const CHAPTER_MENTIONS_DEBOUNCE_MS = 300;

type NamedRecord = WikiLinkTarget & { books?: string[] };

/** Everything but the plan texts: the names to look for, and the books to look in. */
interface MentionInputs {
  bookIds: string[];
  records: MentionRecord[];
  collections: WikiLinkCollection[];
  /** Changes only when the mentions could. */
  key: string;
}

/**
 * Who and what appears in every chapter of every book plan, found by name (see
 * `detectChapterMentions`). Works only while someone is subscribed.
 */
@Injectable({ providedIn: 'root' })
export class ChapterMentionsService {
  private readonly projects = inject(ProjectService);
  private readonly timeline = inject(TimelineService);
  private readonly characters = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly houses = inject(HouseService);

  private readonly inputs$: Observable<MentionInputs> = combineLatest([
    this.projects.currentProject$,
    this.characters.getReferenceCharacters(),
    this.locations.getLocations(),
    this.houses.houses$,
  ]).pipe(
    map(([project, characters, locations, houses]) => {
      const settings = project?.metadata.settings;
      const collections: WikiLinkCollection[] = [
        { targets: characters, folder: settings?.charactersFolder || 'characters', route: 'character', singular: 'Character' },
        { targets: locations, folder: settings?.locationsFolder || 'locations', route: 'location', singular: 'Location' },
        { targets: houses, folder: settings?.housesFolder || DEFAULT_HOUSES_FOLDER, route: 'house', singular: 'House' },
      ];
      const records = collections.flatMap(({ targets, route }) => (targets as NamedRecord[])
        .map(({ id, name, aliases, books }) => ({ kind: route as MentionKind, id, name, aliases, books })));
      const bookIds = (project?.metadata.books ?? []).map((book) => book.id);
      const paths = collections.map(({ folder, targets }) => [folder, targets.map((target) => target.relativePath)]);
      return { bookIds, records, collections, key: JSON.stringify([project?.path, bookIds, records, paths]) };
    }),
    distinctUntilChanged((a, b) => a.key === b.key)
  );

  /** Mentions per chapter, by book id in project order, for every book with a plan. */
  readonly mentions$: Observable<ReadonlyMap<string, ChapterMentions[]>> = defer(() => {
    const loading = this.projects.currentProject$
      .pipe(map((project) => project?.path), distinctUntilChanged())
      .subscribe(() => void this.timeline.ensureLoaded());
    return this.inputs$.pipe(
      switchMap((inputs) => this.mentionsFor(inputs)),
      finalize(() => loading.unsubscribe())
    );
  }).pipe(shareReplay({ bufferSize: 1, refCount: true }));

  /** Chapters that mention a record, across all books in book order. */
  chaptersFor(kind: MentionKind, id: string): Observable<ChapterMentions[]> {
    return this.mentions$.pipe(
      map((byBook) => [...byBook.values()].flat()
        .filter((chapter) => chapter.mentions.some((mention) => mention.kind === kind && mention.id === id))),
      distinctUntilChanged((a, b) => a.length === b.length && a.every((chapter, index) => chapter === b[index]))
    );
  }

  /** One chapter's mentions by its 0-based heading line in the plan. */
  chapter$(bookId: string, line: number): Observable<ChapterMentions | undefined> {
    return this.mentions$.pipe(
      map((byBook) => byBook.get(bookId)?.find((chapter) => chapter.line === line)),
      distinctUntilChanged()
    );
  }

  /** Follows the plan texts for one set of names, rescanning only the books whose text changed. */
  private mentionsFor({ bookIds, records, collections }: MentionInputs): Observable<ReadonlyMap<string, ChapterMentions[]>> {
    const resolveLink = (target: string) => {
      const link = resolveWikiLinkTarget(target, collections);
      return link.state === 'resolved' && link.id ? { kind: link.route as MentionKind, id: link.id } : null;
    };
    const scanned = new Map<string, { text: string; chapters: ChapterMentions[] }>();
    return this.timeline.planTexts$.pipe(
      // Typing waits for a pause; plans that appear or go away (first load, project switch) do not.
      debounce((plans) => bookIds.some((id) => plans.has(id) !== scanned.has(id)) || !scanned.size
        ? of(0) : timer(CHAPTER_MENTIONS_DEBOUNCE_MS)),
      map((plans) => {
        let changed = false;
        for (const id of bookIds) {
          const text = plans.get(id);
          if (scanned.get(id)?.text === text) continue;
          changed = true;
          if (text === undefined) scanned.delete(id);
          else scanned.set(id, { text, chapters: detectChapterMentions(id, text, records, resolveLink) });
        }
        return changed;
      }),
      // The first result counts even when no book has a plan.
      distinctUntilChanged((_, changed) => !changed),
      map(() => new Map(bookIds.flatMap((id) => {
        const scan = scanned.get(id);
        return scan ? [[id, scan.chapters] as const] : [];
      })))
    );
  }
}
