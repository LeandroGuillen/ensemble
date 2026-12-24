import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { ChapterMentions } from '../utils/chapter-mentions.utils';
import { CharacterService } from './character.service';
import { CHAPTER_MENTIONS_DEBOUNCE_MS, ChapterMentionsService } from './chapter-mentions.service';
import { HouseService } from './house.service';
import { LocationService } from './location.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

const project = (path: string, books: string[], extra: object = {}) => ({
  path,
  metadata: { projectName: 'T', version: '1', categories: [], tags: [], books: books.map(id => ({ id, name: id, color: '', plan: { path: `${id}.plan.md` } })), settings: { defaultCategory: '', ...extra } },
});
const char = (id: string, name: string, books: string[] = [], extra: object = {}) => ({ id, name, aliases: [], books, relativePath: `${id}/${id}.md`, ...extra });
const plan = (text: string) => `## 10 - Day\n${text}\n`;

describe('ChapterMentionsService', () => {
  let project$: BehaviorSubject<any>;
  let plans$: BehaviorSubject<ReadonlyMap<string, string>>;
  let characters$: BehaviorSubject<any[]>;
  let ensureLoaded: jasmine.Spy;
  let getDrafts: jasmine.Spy;
  let service: ChapterMentionsService;

  beforeEach(() => {
    project$ = new BehaviorSubject(project('/p', ['b1', 'b2'], { housesFolder: 'dynasties' }));
    plans$ = new BehaviorSubject<ReadonlyMap<string, string>>(new Map([
      ['b1', plan('Mara Vell meets [[Vell Harbor]] at [[dynasties/hv/hv|feast]].')],
      ['b2', plan('Mara Vell rests with Venerable Sage.')],
    ]));
    characters$ = new BehaviorSubject([char('m', 'Mara Vell', ['b1', 'b2']), char('lore', 'Old Sage', ['b1'], { lore: true })]);
    ensureLoaded = jasmine.createSpy('ensureLoaded').and.resolveTo();
    getDrafts = jasmine.createSpy('getDrafts').and.returnValue(new BehaviorSubject([]));

    TestBed.configureTestingModule({ providers: [
      { provide: ProjectService, useValue: { currentProject$: project$, getCurrentProject: () => project$.value } },
      { provide: TimelineService, useValue: { planTexts$: plans$, ensureLoaded } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => characters$, getDrafts } },
      { provide: LocationService, useValue: { getLocations: () => new BehaviorSubject([{ id: 'harbor', name: 'Vell Harbor', aliases: [], books: ['b1'], relativePath: '_h.md' }]) } },
      { provide: HouseService, useValue: { houses$: new BehaviorSubject([{ id: 'hv', name: 'House Vell', aliases: [], relativePath: 'hv/hv.md' }]) } },
    ] });
    service = TestBed.inject(ChapterMentionsService);
  });

  it('loads lazily, debounces per-book plan edits, reacts to record changes, and cancels pending work on project switch/unsubscribe', fakeAsync(() => {
    expect(ensureLoaded).not.toHaveBeenCalled();
    const emissions: ReadonlyMap<string, ChapterMentions[]>[] = [];
    let byMara: ChapterMentions[] = [];
    let ch: ChapterMentions | undefined;
    const s1 = service.mentions$.subscribe(v => emissions.push(v));
    const s2 = service.chaptersFor('character', 'm').subscribe(v => (byMara = v));
    const s3 = service.chapter$('b2', 0).subscribe(v => (ch = v));
    expect(ensureLoaded).toHaveBeenCalled();
    expect(getDrafts).not.toHaveBeenCalled();
    tick();

    expect(emissions[0].get('b1')![0].mentions.map(m => m.id)).toEqual(['m', 'harbor', 'hv']);
    expect(byMara.map(i => i.bookId)).toEqual(['b1', 'b2']);
    expect(ch).toEqual(jasmine.objectContaining({ bookId: 'b2', line: 0 }));

    // Debounced edit recomputes only the edited book
    const oldB2 = emissions[0].get('b2');
    plans$.next(new Map([...plans$.value, ['b1', plan('Old Sage arrives.')]]));
    tick(CHAPTER_MENTIONS_DEBOUNCE_MS - 1);
    expect(emissions.length).toBe(1);
    tick(1);
    expect(emissions.length).toBe(2);
    expect(emissions[1].get('b2')).toBe(oldB2);
    expect(emissions[1].get('b1')![0].mentions[0].id).toBe('lore');

    // Record change recomputes immediately; body-only save does not
    characters$.next([...characters$.value, char('lore2', 'Venerable Sage', ['b1', 'b2'], { lore: true })]);
    expect(emissions.length).toBe(3);
    characters$.next(characters$.value.map(i => ({ ...i, content: 'Body' })));
    expect(emissions.length).toBe(3);

    // Project switch reloads and unsubscribe drops pending debounce
    project$.next(project('/q', ['b3']));
    plans$.next(new Map([['b3', plan('Old Sage visits.')]]));
    expect(ensureLoaded).toHaveBeenCalledTimes(2);
    expect([...emissions[emissions.length - 1].keys()]).toEqual(['b3']);
    plans$.next(new Map([['b3', plan('Mara Vell visits.')]]));
    s1.unsubscribe(); s2.unsubscribe(); s3.unsubscribe();
    const after = emissions.length;
    tick(CHAPTER_MENTIONS_DEBOUNCE_MS + 10);
    expect(emissions.length).toBe(after);
  }));
});
