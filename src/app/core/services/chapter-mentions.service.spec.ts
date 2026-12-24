import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { ChapterMentions } from '../utils/chapter-mentions.utils';
import { CharacterService } from './character.service';
import { CHAPTER_MENTIONS_DEBOUNCE_MS, ChapterMentionsService } from './chapter-mentions.service';
import { HouseService } from './house.service';
import { LocationService } from './location.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

const book = (id: string) => ({ id, name: id, color: '', plan: { path: `${id}.plan.md` } });
const project = (path: string, books: string[]) => ({
  path,
  metadata: {
    projectName: 'Test',
    version: '1',
    categories: [],
    tags: [],
    books: books.map(book),
    settings: { defaultCategory: '' },
  },
});
const character = (id: string, name: string, books: string[] = [], extra: object = {}) => ({
  id,
  name,
  aliases: [],
  books,
  relativePath: `${id}/${id}.md`,
  ...extra,
});
const location = (id: string, name: string, books: string[] = []) => ({
  id,
  name,
  aliases: [],
  books,
  relativePath: `_${id}.md`,
});
const house = (id: string, name: string) => ({
  id,
  name,
  aliases: [],
  relativePath: `${id}/${id}.md`,
});
const plan = (text: string) => `## 10 - Day\n${text}\n`;

describe('ChapterMentionsService', () => {
  let project$: BehaviorSubject<any>;
  let plans$: BehaviorSubject<ReadonlyMap<string, string>>;
  let characters$: BehaviorSubject<any[]>;
  let locations$: BehaviorSubject<any[]>;
  let houses$: BehaviorSubject<any[]>;
  let ensureLoaded: jasmine.Spy;
  let getDrafts: jasmine.Spy;
  let service: ChapterMentionsService;

  beforeEach(() => {
    project$ = new BehaviorSubject(project('/p', ['b1', 'b2']));
    plans$ = new BehaviorSubject<ReadonlyMap<string, string>>(new Map([
      ['b1', plan('Mara Vell meets [[Vell Harbor]]. Venerable Sage watches.')],
      ['b2', plan('Mara Vell rests with Venerable Sage.')],
    ]));
    characters$ = new BehaviorSubject([
      character('m', 'Mara Vell', ['b1', 'b2']),
      character('lore', 'Old Sage', ['b1'], { lore: true }),
    ]);
    locations$ = new BehaviorSubject([location('harbor', 'Vell Harbor', ['b1'])]);
    houses$ = new BehaviorSubject([house('hv', 'House Vell')]);
    ensureLoaded = jasmine.createSpy('ensureLoaded').and.resolveTo();
    getDrafts = jasmine.createSpy('getDrafts').and.returnValue(new BehaviorSubject([]));

    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectService, useValue: { currentProject$: project$, getCurrentProject: () => project$.value } },
        { provide: TimelineService, useValue: { planTexts$: plans$, ensureLoaded } },
        { provide: CharacterService, useValue: { getReferenceCharacters: () => characters$, getDrafts } },
        { provide: LocationService, useValue: { getLocations: () => locations$ } },
        { provide: HouseService, useValue: { houses$: houses$ } },
      ],
    });
    service = TestBed.inject(ChapterMentionsService);
  });

  it('starts nothing until subscribed, then maps every book with a plan', fakeAsync(() => {
    expect(ensureLoaded).not.toHaveBeenCalled();

    let latest: ReadonlyMap<string, ChapterMentions[]> | undefined;
    const subscription = service.mentions$.subscribe((value) => (latest = value));
    expect(ensureLoaded).toHaveBeenCalled();
    expect(getDrafts).not.toHaveBeenCalled();
    tick();

    expect([...latest!.keys()]).toEqual(['b1', 'b2']);
    expect(latest!.get('b1')![0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'name' }),
      jasmine.objectContaining({ kind: 'location', id: 'harbor', source: 'link' }),
    ]);
    expect(latest!.get('b2')![0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'name' }),
    ]);
    subscription.unsubscribe();
  }));

  it('debounces plan edits and recomputes only the book whose text changed', fakeAsync(() => {
    const emissions: (ReadonlyMap<string, ChapterMentions[]>)[] = [];
    const subscription = service.mentions$.subscribe((value) => emissions.push(value));
    tick();
    expect(emissions.length).toBe(1);
    const initial = emissions[0];
    const oldB1 = initial.get('b1');
    const oldB2 = initial.get('b2');

    const changed = new Map(plans$.value);

    changed.set('b1', plan('Old Sage arrives.'));
    plans$.next(changed);
    tick(CHAPTER_MENTIONS_DEBOUNCE_MS - 1);
    expect(emissions.length).toBe(1);

    tick(1);
    expect(emissions.length).toBe(2);
    const next = emissions[1];
    expect(next.get('b1')).not.toBe(oldB1);
    expect(next.get('b1')![0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'lore', source: 'name' }),
    ]);
    expect(next.get('b2')).toBe(oldB2);
    subscription.unsubscribe();
  }));

  it('resolves links through the configured Houses folder', fakeAsync(() => {
    const custom = project('/p', ['b1']);
    project$.next({ ...custom, metadata: { ...custom.metadata, settings: { ...custom.metadata.settings, housesFolder: 'dynasties' } } });
    plans$.next(new Map([['b1', plan('Seen at [[dynasties/hv/hv|the feast]].')]]));
    let latest: ReadonlyMap<string, ChapterMentions[]> | undefined;
    const subscription = service.mentions$.subscribe((value) => (latest = value));
    tick();
    expect(latest!.get('b1')![0].mentions).toEqual([jasmine.objectContaining({ kind: 'house', id: 'hv', source: 'link' })]);
    subscription.unsubscribe();
  }));

  it('recomputes every book immediately when records change, including Lore', fakeAsync(() => {
    const emissions: (ReadonlyMap<string, ChapterMentions[]>)[] = [];
    const subscription = service.mentions$.subscribe((value) => emissions.push(value));
    tick();
    const oldB1 = emissions[0].get('b1');
    const oldB2 = emissions[0].get('b2');

    characters$.next([...characters$.value, character('lore2', 'Venerable Sage', ['b1', 'b2'], { lore: true })]);
    expect(emissions.length).toBe(2);
    expect(emissions[1].get('b1')).not.toBe(oldB1);
    expect(emissions[1].get('b2')).not.toBe(oldB2);
    expect(emissions[1].get('b1')![0].mentions).toContain(jasmine.objectContaining({ id: 'lore2', source: 'name' }));
    expect(emissions[1].get('b2')![0].mentions).toContain(jasmine.objectContaining({ id: 'lore2', source: 'name' }));

    // A save that changes unrelated fields is not a records change.
    characters$.next(characters$.value.map((item) => ({ ...item, content: 'New body' })));
    expect(emissions.length).toBe(2);
    subscription.unsubscribe();
  }));

  it('offers chaptersFor across books in order and chapter$ by book and line', fakeAsync(() => {
    plans$.next(new Map([
      ['b1', plan('Mara Vell meets [[Vell Harbor]].')],
      ['b2', plan('Mara Vell rests.')],
    ]));
    let byMara: ChapterMentions[] = [];
    let chapter: ChapterMentions | undefined;
    const a = service.chaptersFor('character', 'm').subscribe((value) => (byMara = value));
    const b = service.chapter$('b2', 0).subscribe((value) => (chapter = value));
    tick();
    expect(byMara.map((item) => item.bookId)).toEqual(['b1', 'b2']);
    expect(chapter).toEqual(jasmine.objectContaining({ bookId: 'b2', line: 0 }));
    a.unsubscribe();
    b.unsubscribe();
  }));

  it('switches projects, replaces books and drops pending work on unsubscribe', fakeAsync(() => {
    const emissions: (ReadonlyMap<string, ChapterMentions[]>)[] = [];
    const subscription = service.mentions$.subscribe((value) => emissions.push(value));
    tick();
    const count = emissions.length;

    project$.next(project('/q', ['b3']));
    plans$.next(new Map([['b3', plan('Old Sage visits.')]]));
    expect(ensureLoaded.calls.count()).toBe(2);
    expect([...emissions[emissions.length - 1].keys()]).toEqual(['b3']);
    expect(emissions[emissions.length - 1].get('b3')![0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'lore', source: 'name' }),
    ]);

    const edited = new Map(plans$.value);
    edited.set('b3', plan('Mara Vell visits.'));
    plans$.next(edited);
    subscription.unsubscribe();
    const afterUnsubscribe = emissions.length;
    tick(CHAPTER_MENTIONS_DEBOUNCE_MS + 10);
    expect(emissions.length).toBe(afterUnsubscribe);
    expect(count).toBeGreaterThan(0);
  }));
});
