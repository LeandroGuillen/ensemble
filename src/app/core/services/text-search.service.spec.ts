import { CharacterGridViewComponent } from '../../features/character-list/views/character-grid-view/character-grid-view.component';
import { CharacterListViewComponent } from '../../features/character-list/views/character-list-view/character-list-view.component';
import { CharacterRenderScheduler } from '../../features/character-list/views/character-render-scheduler.service';
import { MetadataHelperService } from './metadata-helper.service';
import { PromptService } from './prompt.service';
import { provideRouter } from '@angular/router';
import { of, BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { ChangeDetectorRef } from '@angular/core';
import { ExcerptPipe, WikiTextPipe } from '../../shared/pipes/excerpt.pipe';
import { TestBed } from '@angular/core/testing';
import { TextSearchService } from './text-search.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { ProjectService } from './project.service';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { PlotBoardService } from './plot-board.service';
import { LoggingService } from './logging.service';

describe('TextSearchService', () => {
  let service: TextSearchService;
  let project$: BehaviorSubject<any>;
  let characters$: BehaviorSubject<any[]>;
  let lore$: BehaviorSubject<any[]>;
  let drafts$: BehaviorSubject<any[]>;
  let writes$: Subject<string>;
  let watcher$: Subject<any>;
  let files: Map<string, string>;
  let readFile: jasmine.Spy;
  const record = (id: string, text: string) => ({ id, name: id, filePath: `/p/${id}.md`, relativePath: `${id}.md`, content: text, books: ['b'] });

  beforeEach(() => {
    project$ = new BehaviorSubject<any>({ path: '/p', metadata: { books: [{ id: 'b', name: 'Winter' }] } });
    characters$ = new BehaviorSubject<any[]>([record('Mara', 'Scar on her left hand')]);
    lore$ = new BehaviorSubject<any[]>([{ ...record('Ancestor', 'Ancient scar'), lore: true }]);
    drafts$ = new BehaviorSubject<any[]>([{ ...record('Draft', 'Unfinished scar'), draft: true }]);
    writes$ = new Subject();
    watcher$ = new Subject();
    files = new Map([
      ['/p/Mara.b.md', 'José saw the scar'],
      ['/p/characters/concepts.md', '# Secret\nA magical scar'],
      ['/p/names.md', '## Sailors\n- José\n  - scarred sailor'],
      ['/p/board.pinboard.md', 'board'],
    ]);
    readFile = jasmine.createSpy('readFile').and.callFake(async (path: string) =>
      ({ success: files.has(path), content: files.get(path) }));
    TestBed.configureTestingModule({ imports: [CharacterGridViewComponent, CharacterListViewComponent], providers: [
      provideRouter([]),
      { provide: MetadataHelperService, useValue: { getCategoryName: () => 'Main', getCategoryColor: () => '#123456' } },
      { provide: PromptService, useValue: { prompts$: of([]) } },
      TextSearchService,
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
      { provide: ProjectService, useValue: { currentProject$: project$, getCurrentProject: () => project$.value,
        getCharactersFolderPath: () => '/p/characters', getNamesFilePath: () => '/p/names.md' } },
      { provide: CharacterService, useValue: { characters$, lore$, drafts$,
        getReferenceCharacters: () => characters$, getDrafts: () => drafts$,
        getReferenceCharactersSnapshot: () => [...characters$.value, ...lore$.value], getDraftsSnapshot: () => drafts$.value,
        getBookPageFilePath: (r: any, book: string) => `/p/${r.id}.${book}.md` } },
      { provide: LocationService, useValue: { locations$: new BehaviorSubject([]), getLocations: () => new BehaviorSubject([]), loadLocations: async () => {}, getLocationsSnapshot: () => [record('Harbor', 'Scar in the cliffs')] } },
      { provide: HouseService, useValue: { houses$: new BehaviorSubject([]), loadHouses: async () => {}, getSnapshot: () => [{ ...record('House', 'History of the scar'), motto: 'Endure', leadership: [] }] } },
      { provide: ElectronService, useValue: { readFile, filesWritten$: writes$ } },
      { provide: FileWatcherService, useValue: { fileChanges$: watcher$ } },
      { provide: PlotBoardService, useValue: { discoverPlotboardFiles: async () => ['board.pinboard.md', '.ensemble-trash/old.pinboard.md'],
        parseFile: () => ({ threads: [{ id: 't', name: 'Mystery' }], cells: { Scene: { t: 'Reveal the scar' } } }) } },
      { provide: LoggingService, useValue: { error: jasmine.createSpy('error') } },
    ] });
    service = TestBed.inject(TextSearchService);
  });

  const waitChange = async (action: () => void) => { const c = firstValueFrom(service.changed$); action(); await c; };

  it('indexes all record/file types excluding trash and refreshes incrementally on saves, collection edits, and watcher events', async () => {
    await service.rebuild();
    const results = service.index.search('scar');
    expect(new Set(results.map(r => r.type)).size).toBe(8);
    expect(results.find(r => r.book)).toEqual(jasmine.objectContaining({ book: 'Winter', queryParams: { book: 'b' } }));
    expect(results.find(r => r.type === 'Plot boards')?.route).toEqual(['/plot-board', 'board.pinboard.md']);
    expect(readFile).not.toHaveBeenCalledWith('/p/.ensemble-trash/old.pinboard.md');
    const reads = readFile.calls.count();
    service.index.search('jose');
    expect(readFile.calls.count()).toBe(reads);

    // Incremental book page save reads only that file
    readFile.calls.reset();
    await waitChange(() => { files.set('/p/Mara.b.md', 'Incremental revision'); writes$.next('/p/Mara.b.md'); });
    expect(readFile.calls.allArgs()).toEqual([['/p/Mara.b.md']]);
    expect(service.index.search('incremental revision')[0].book).toBe('Winter');
    expect(service.index.search('magical scar')[0].type).toBe('Concepts');

    // Windows watcher separator normalized; external/trash paths ignored
    readFile.calls.reset();
    await waitChange(() => {
      files.set('/p/Mara.b.md', 'Windows revision');
      watcher$.next({ type: 'change', path: '\\p\\Mara.b.md' });
      watcher$.next({ type: 'change', path: '/other/private.md' });
      watcher$.next({ type: 'change', path: '/p/.ensemble-trash/old.pinboard.md' });
    });
    expect(readFile.calls.allArgs()).toEqual([['/p/Mara.b.md']]);
    expect(service.index.search('windows revision').length).toBe(1);

    // External edit replaces sections; plot board add & file unlinks update incrementally
    readFile.calls.reset();
    await waitChange(() => { files.set('/p/names.md', '## New\nUpdated sailor'); watcher$.next({ type: 'change', path: '/p/names.md' }); });
    expect(readFile.calls.allArgs()).toEqual([['/p/names.md']]);
    expect(service.index.search('scarred sailor')).toEqual([]);
    expect(service.index.search('updated sailor').length).toBe(1);

    await waitChange(() => { files.set('/p/new.pinboard.md', 'new'); watcher$.next({ type: 'add', path: '/p/new.pinboard.md' }); });
    expect(service.index.search('scar').filter(h => h.type === 'Plot boards').length).toBe(2);

    await waitChange(() => {
      files.delete('/p/new.pinboard.md'); files.delete('/p/names.md');
      watcher$.next({ type: 'unlink', path: '/p/new.pinboard.md' });
      watcher$.next({ type: 'unlink', path: '/p/names.md' });
    });
    expect(service.index.search('scar').filter(h => h.type === 'Plot boards').length).toBe(1);
    expect(service.index.search('updated sailor')).toEqual([]);

    // Collection edit removes book page without rereading disk
    readFile.calls.reset();
    await waitChange(() => characters$.next([{ ...record('Mara', 'Reconciled description'), books: [] }]));
    expect(readFile).not.toHaveBeenCalled();
    expect(service.index.search('reconciled description').length).toBe(1);
    expect(service.index.search('windows revision')).toEqual([]);
  });

  it('preserves mid-read invalidations, discards in-flight reads on project close, and reopens cleanly', async () => {
    await service.rebuild();
    let release!: (result: any) => void;
    readFile.and.callFake((path: string) => path === '/p/Mara.b.md'
      ? new Promise(r => (release = r))
      : Promise.resolve({ success: files.has(path), content: files.get(path) }));
    writes$.next('/p/Mara.b.md');
    const pending = service.rebuild();
    await Promise.resolve();
    writes$.next('/p/Mara.b.md');
    release({ success: true, content: 'Older revision' });
    await pending;

    readFile.and.callFake(async (path: string) => ({ success: files.has(path), content: files.get(path) }));
    files.set('/p/Mara.b.md', 'Newest revision');
    await firstValueFrom(service.changed$);
    expect(service.index.search('newest revision').length).toBe(1);
    expect(service.index.search('older revision')).toEqual([]);

    // Project close during reconcile does not republish; reopen reads fresh content
    const changed = jasmine.createSpy('changed');
    const sub = service.changed$.subscribe(changed);
    const reconcile = service.index.reconcile.bind(service.index);
    const spy = spyOn(service.index, 'reconcile').and.callFake(async (docs, cur) => {
      const res = await reconcile(docs, cur);
      project$.next(null);
      return res;
    });
    await service.rebuild();
    expect(service.index.search('scar')).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
    sub.unsubscribe();
    spy.and.callThrough();

    // Closing while a read is in flight discards late results
    files.set('/p/Mara.b.md', 'Reopened revision');
    project$.next({ path: '/p', metadata: { books: [{ id: 'b', name: 'Winter' }] } });
    await service.rebuild();
    expect(service.index.search('reopened revision').length).toBe(1);

    let lateResolve!: (v: any) => void;
    readFile.and.callFake((path: string) => path === '/p/Mara.b.md'
      ? new Promise(r => (lateResolve = r))
      : Promise.resolve({ success: files.has(path), content: files.get(path) }));
    writes$.next('/p/Mara.b.md');
    const closing = service.rebuild();
    await Promise.resolve();
    project$.next(null);
    expect(service.index.search('scar')).toEqual([]);
    lateResolve({ success: true, content: 'Late scar' });
    await closing;
    expect(service.index.search('scar')).toEqual([]);
    expect(service.loading$.value).toBeFalse();
  });

  // Shared CI hosts and coverage instrumentation cannot provide stable timing budgets.
  const performanceTest = (window as any).__karma__?.config?.args?.includes('--performance') ? it : xit;
  performanceTest('benchmarks previews and search on saves/outside edits with 2,000 characters and 4,000 book pages', async () => {
    const prose = 'Jose\u0301 travelled through the northern mountains. '.repeat(60)
      + ' [[Person 1999#Heading]] [[Alias#1999]] [[Person 1|Display name]]'.repeat(4);
    const records = Array.from({ length: 2000 }, (_, i) => ({
      ...record(`Person ${i}`, `${i} ${prose}`), tags: [], category: 'main', aliases: [`Alias#${i}`], books: ['b', 'c'],
    }));
    for (const person of records) for (const book of person.books) {
      files.set(`/p/${person.id}.${book}.md`, `${person.id} ${book} ${prose}`);
    }
    let changed = firstValueFrom(service.changed$);
    characters$.next(records);
    await changed;
    expect(service.index.search('northern mountains').length).toBe(6000);
    const pipes = TestBed.runInInjectionContext(() => records.map(() => ({
      excerpt: new ExcerptPipe(), wiki: new WikiTextPipe(),
    })));
    const render = () => records.forEach((person, i) => {
      pipes[i].excerpt.transform(person.content);
      pipes[i].wiki.transform(person.content);
    });
    render();
    const markForCheck = spyOn(TestBed.inject(ChangeDetectorRef), 'markForCheck');
    expect(PerformanceObserver.supportedEntryTypes).toContain('longtask');
    const tasks: PerformanceEntry[] = [];
    const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
    observer.observe({ entryTypes: ['longtask'] });
    const measurements: { edit: string; latency: number; previewTask: number; longestTask: number }[] = [];
    const scheduler = TestBed.inject(CharacterRenderScheduler);
    let fixture: ReturnType<typeof TestBed.createComponent<CharacterGridViewComponent>> | undefined;
    try {
      for (const edit of ['save', 'description', 'outside edit']) {
        fixture?.destroy();
        fixture = TestBed.createComponent((edit === 'description' ? CharacterListViewComponent : CharacterGridViewComponent) as typeof CharacterGridViewComponent);
        readFile.calls.reset();
        changed = firstValueFrom(service.changed$);
        const start = performance.now();
        const term = `uniquely searchable ${edit}`;
        if (edit === 'description') {
          records[0] = { ...records[0], content: term };
          characters$.next([...records]);
        } else {
          files.set('/p/Person 0.b.md', term);
          if (edit === 'save') writes$.next('/p/Person 0.b.md');
          else watcher$.next({ type: 'change', path: '/p/Person 0.b.md' });
        }
        if (edit !== 'description') characters$.next(records.map(person => ({ ...person })));
        fixture.componentRef.setInput('characters', records);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelectorAll('.character-item').length).toBeLessThanOrEqual(24);
        render();
        const previewTask = performance.now() - start;
        expect(previewTask).withContext(`${edit} synchronous preview task`).toBeLessThan(100);
        expect(markForCheck).not.toHaveBeenCalled();
        await changed;
        expect(service.index.search(term).length).toBe(1);
        const finish = performance.now();
        expect(finish - start).withContext(`${edit} searchable latency`).toBeLessThan(500);
        expect(readFile.calls.count()).toBe(edit === 'description' ? 0 : 1);
        await new Promise<void>(resolve => {
          const subscription = scheduler.rendered$.subscribe(() => {
            if (fixture!.nativeElement.querySelectorAll('.character-item').length === records.length) {
              subscription.unsubscribe();
              resolve();
            }
          });
        });
        await new Promise(resolve => setTimeout(resolve, 30));
        tasks.push(...observer.takeRecords());
        const longestTask = Math.max(0, ...tasks.filter(task => task.startTime >= start && task.startTime < performance.now())
          .map(task => task.duration));
        expect(longestTask).withContext(`${edit} indexing task duration`).toBeLessThan(100);
        measurements.push({ edit, latency: finish - start, previewTask, longestTask });
      }
      console.info('Text search + previews 2000/4000 benchmark (ms)', JSON.stringify(measurements));
    } finally {
      for (const pipe of pipes) { pipe.excerpt.ngOnDestroy(); pipe.wiki.ngOnDestroy(); }
      observer.disconnect();
      fixture?.destroy();
    }
  }, 30000);
});
