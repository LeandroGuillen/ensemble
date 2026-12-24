import { Injectable, inject } from '@angular/core';
import { Observable, combineLatest, defer, distinctUntilChanged, map, shareReplay } from 'rxjs';
import { Character } from '../interfaces/character.interface';
import { House } from '../interfaces/house.interface';
import { Location } from '../interfaces/location.interface';
import { Project } from '../interfaces/project.interface';
import {
  ChapterMentions,
  MentionKind,
  MentionRecord,
  detectChapterMentions,
} from '../utils/chapter-mentions.utils';
import {
  WikiLinkCollection,
  WikiLinkTarget,
  resolveWikiLinkTarget,
} from '../utils/wiki-links.utils';
import { CharacterService } from './character.service';
import { HouseService } from './house.service';
import { LocationService } from './location.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

export const CHAPTER_MENTIONS_DEBOUNCE_MS = 300;

type LinkRecord = { kind: MentionKind; id: string };

@Injectable({ providedIn: 'root' })
export class ChapterMentionsService {
  private readonly projects = inject(ProjectService);
  private readonly timeline = inject(TimelineService);
  private readonly characters = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly houses = inject(HouseService);

  /** Mentions per chapter, by book id, for every book with a plan in the current project. */
  readonly mentions$: Observable<ReadonlyMap<string, ChapterMentions[]>> = defer(() => this.buildMentions()).pipe(
    shareReplay({ bufferSize: 1, refCount: true })
  );

  /** Chapters that mention a record, across all books in book order. */
  chaptersFor(kind: MentionKind, id: string): Observable<ChapterMentions[]> {
    return this.mentions$.pipe(
      map((byBook) => {
        const chapters: ChapterMentions[] = [];
        for (const bookChapters of byBook.values()) {
          for (const chapter of bookChapters) {
            if (chapter.mentions.some((mention) => mention.kind === kind && mention.id === id)) {
              chapters.push(chapter);
            }
          }
        }
        return chapters;
      }),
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

  private buildMentions(): Observable<ReadonlyMap<string, ChapterMentions[]>> {
    return new Observable<ReadonlyMap<string, ChapterMentions[]>>((subscriber) => {
      let latestProject: Project | null = null;
      let latestPlans: ReadonlyMap<string, string> = new Map();
      let seenPlans: ReadonlyMap<string, string> = new Map();
      let latestRecords: MentionRecord[] = [];
      let latestResolve: (target: string) => LinkRecord | null = () => null;

      let appliedProjectKey = '';
      let appliedRecordsKey = '';
      let appliedPlans = new Map<string, string>();
      let cache = new Map<string, ChapterMentions[]>();
      let initialized = false;
      let loadedProjectPath: string | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cancelTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      };
      const projectKey = (project: Project | null): string =>
        JSON.stringify([
          project?.path ?? null,
          (project?.metadata.books ?? []).map((book) => [book.id, book.plan?.path ?? '']),
        ]);
      const samePlans = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => {
        if (a.size !== b.size) return false;
        for (const [bookId, text] of a) {
          if (b.get(bookId) !== text) return false;
        }
        return true;
      };
      const relevantBookIds = (project: Project | null, plans: ReadonlyMap<string, string>): string[] => {
        if (!project) return [];
        const ids: string[] = [];
        for (const book of project.metadata.books ?? []) {
          if (plans.has(book.id)) ids.push(book.id);
        }
        return ids;
      };
      const planChangeType = (
        project: Project | null,
        plans: ReadonlyMap<string, string>,
        applied: ReadonlyMap<string, string>
      ): 'none' | 'edit' | 'structure' => {
        const ids = relevantBookIds(project, plans);
        if (ids.length !== applied.size) return 'structure';
        let edited = false;
        for (const bookId of ids) {
          if (!applied.has(bookId)) return 'structure';
          if (applied.get(bookId) !== plans.get(bookId)) edited = true;
        }
        return edited ? 'edit' : 'none';
      };

      const applyPlans = (forceAll: boolean) => {
        const ids = relevantBookIds(latestProject, latestPlans);
        const nextCache = new Map<string, ChapterMentions[]>();
        const nextApplied = new Map<string, string>();
        const out = new Map<string, ChapterMentions[]>();
        let changed = forceAll;
        for (const bookId of ids) {
          const text = latestPlans.get(bookId)!;
          let chapters = forceAll ? undefined : cache.get(bookId);
          if (!chapters || appliedPlans.get(bookId) !== text) {
            chapters = detectChapterMentions(bookId, text, latestRecords, latestResolve);
            changed = true;
          }
          nextCache.set(bookId, chapters);
          nextApplied.set(bookId, text);
          out.set(bookId, chapters);
        }
        if (!forceAll && cache.size !== out.size) changed = true;
        cache = nextCache;
        appliedPlans = nextApplied;
        if (changed) subscriber.next(out);
      };

      const inputs$ = combineLatest([
        this.projects.currentProject$,
        this.timeline.planTexts$,
        this.characters.getReferenceCharacters(),
        this.locations.getLocations(),
        this.houses.houses$,
      ]).pipe(
        map(([project, plans, characters, locations, houses]) => ({
          project,
          plans,
          characters,
          locations,
          houses,
        }))
      );

      const subscription = inputs$.subscribe({
        next: ({ project, plans, characters, locations, houses }) => {
          const path = project?.path ?? null;
          if (path !== loadedProjectPath) {
            loadedProjectPath = path;
            if (project) {
              Promise.resolve(this.timeline.ensureLoaded?.()).catch(() => undefined);
              Promise.resolve(this.locations.loadLocations?.(project.path)).catch(() => undefined);
              Promise.resolve(this.houses.loadHouses?.()).catch(() => undefined);
            }
          }
          const records = buildRecords(characters, locations, houses);
          const recordsKey = JSON.stringify(records);
          const nextProjectKey = projectKey(project);
          latestProject = project;
          latestPlans = plans;
          latestRecords = records;
          latestResolve = buildResolver(project, characters, locations, houses);
          const projectChanged = !initialized || nextProjectKey !== appliedProjectKey;
          const recordsChanged = !initialized || projectChanged || recordsKey !== appliedRecordsKey;

          if (recordsChanged) {
            cancelTimer();
            appliedProjectKey = nextProjectKey;
            appliedRecordsKey = recordsKey;
            seenPlans = plans;
            initialized = true;
            applyPlans(true);
            return;
          }

          if (samePlans(plans, seenPlans)) return;
          seenPlans = plans;
          const change = planChangeType(project, plans, appliedPlans);
          if (change === 'none') {
            cancelTimer();
            return;
          }
          if (change === 'structure') {
            cancelTimer();
            applyPlans(false);
            return;
          }
          cancelTimer();
          timer = setTimeout(() => {
            timer = null;
            if (subscriber.closed) return;
            if (planChangeType(latestProject, latestPlans, appliedPlans) === 'none') return;
            applyPlans(false);
          }, CHAPTER_MENTIONS_DEBOUNCE_MS);
        },
        error: (error) => subscriber.error(error),
        complete: () => subscriber.complete(),
      });

      return () => {
        cancelTimer();
        subscription.unsubscribe();
      };
    });
  }
}

function buildRecords(characters: Character[], locations: Location[], houses: House[]): MentionRecord[] {
  const records: MentionRecord[] = [];
  const add = (kind: MentionKind, record: Character | Location | House) => {
    const entry: MentionRecord = { kind, id: record.id, name: record.name };
    const aliases = record.aliases?.filter((alias) => alias.trim());
    if (aliases?.length) entry.aliases = [...aliases];
    const books = (record as { books?: string[] }).books?.filter((bookId) => bookId.trim());
    if (books?.length) entry.books = [...books];
    records.push(entry);
  };
  for (const character of characters) add('character', character);
  for (const location of locations) add('location', location);
  for (const house of houses) add('house', house);
  return records;
}

function buildResolver(
  project: Project | null,
  characters: Character[],
  locations: Location[],
  houses: House[]
): (target: string) => LinkRecord | null {
  const settings = project?.metadata.settings;
  const collections: WikiLinkCollection[] = [
    {
      targets: characters as WikiLinkTarget[],
      folder: settings?.charactersFolder || 'characters',
      route: 'character',
      singular: 'Character',
    },
    {
      targets: locations as WikiLinkTarget[],
      folder: settings?.locationsFolder || 'locations',
      route: 'location',
      singular: 'Location',
    },
    {
      targets: houses as WikiLinkTarget[],
      folder: 'houses',
      route: 'house',
      singular: 'House',
    },
  ];
  return (target: string): LinkRecord | null => {
    const resolved = resolveWikiLinkTarget(target, collections);
    if (resolved.state !== 'resolved' || !resolved.id) return null;
    if (resolved.route === 'character') return { kind: 'character', id: resolved.id };
    if (resolved.route === 'location') return { kind: 'location', id: resolved.id };
    if (resolved.route === 'house') return { kind: 'house', id: resolved.id };
    return null;
  };
}
