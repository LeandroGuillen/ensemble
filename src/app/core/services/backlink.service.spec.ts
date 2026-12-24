import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { MentionedInComponent } from '../../shared/mentioned-in/mentioned-in.component';
import { BacklinkService } from './backlink.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { ProjectService } from './project.service';
import { FileWatcherService } from './file-watcher.service';
import { ElectronService } from './electron.service';
import { LoggingService } from './logging.service';

describe('BacklinkService', () => {
  const mara = { id: 'c-mara', name: 'Mara Vell', lore: false, draft: false, content: 'Keeper of [[Port Saltmere]], [[Secret Heir]], [[Ghost]].', books: ['lc1'], relativePath: 'mara-vell.md' };
  const port = { id: 'l-port', name: 'Port Saltmere', content: 'Harbor.', books: [], relativePath: '_port-saltmere.md' };
  const project = { path: '/w', metadata: { settings: {}, books: [] } };

  const fileChanges$ = new Subject<{ type: string; path: string }>();

  function makeService(chars: Record<string, unknown> = {}): BacklinkService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [MentionedInComponent],
      providers: [
        provideRouter([{ path: 'character-draft/:id', component: MentionedInComponent }]),
        { provide: CharacterService, useValue: {
          getReferenceCharacters: () => of([mara]), getDrafts: () => of([]),
          getReferenceCharactersSnapshot: () => [mara], getDraftsSnapshot: () => [],
          getBookPageContent: async () => 'Mentions [[Port Saltmere]].', ...chars,
        } },
        { provide: LocationService, useValue: { getLocations: () => of([port]), getLocationsSnapshot: () => [port], loadLocations: async () => {} } },
        { provide: HouseService, useValue: { houses$: of([]), getSnapshot: () => [], loadHouses: async () => {} } },
        { provide: ProjectService, useValue: { currentProject$: of(project), getCurrentProject: () => project, getHousesFolder: () => 'houses' } },
        { provide: FileWatcherService, useValue: { fileChanges$ } },
        { provide: ElectronService, useValue: { readFile: async () => '' } },
        { provide: LoggingService, useValue: { error: () => {} } },
      ],
    });
    return TestBed.inject(BacklinkService);
  }

  it('indexes descriptions, book pages, draft targets/flags, excluded counts, and same-name draft/character links', async () => {
    const heir = { id: 'd-heir', name: 'Secret Heir', draft: true, content: 'Heir of [[Port Saltmere]].', books: ['lc1'], relativePath: '@drafts/secret-heir/secret-heir.md' };
    let svc = makeService({ getDraftsSnapshot: () => [heir] });
    await svc.rebuild();
    expect(svc.backlinksFor('c-mara')).toEqual([]);
    expect(svc.excludedCountFor('Ghost')).toBe(1);
    expect(svc.backlinksFor('d-heir').map((b) => b.sourceName)).toEqual(['Mara Vell']);
    const pages = svc.backlinksFor('l-port').filter((b) => b.sourceType === 'book');
    expect((pages.find((b) => b.sourceId === 'd-heir') as any).sourceDraft).toBe(true);
    expect(pages.find((b) => b.sourceId === 'd-heir')?.href).toBe('#/character-draft/d-heir');
    expect((pages.find((b) => b.sourceId === 'c-mara') as any).sourceDraft).toBeFalsy();
    expect(pages.find((b) => b.sourceId === 'c-mara')?.href).toBe('#/character/c-mara');

    // Same-name character & draft attribution
    const maraDraft = { id: 'd-mara', name: 'Mara Vell', draft: true, content: '', books: [], relativePath: '@drafts/mara-vell/mara-vell.md' };
    const ben = { id: 'c-ben', name: 'Ben', lore: false, draft: false, books: [], relativePath: 'ben/ben.md',
      content: '[[Mara Vell]] and [[characters/@drafts/mara-vell/mara-vell]] and [[@drafts/mara-vell/mara-vell|Mara]].' };
    svc = makeService({ getReferenceCharactersSnapshot: () => [{ ...mara, content: '' }, ben], getDraftsSnapshot: () => [maraDraft], getBookPageContent: async () => null });
    await svc.rebuild();
    expect(svc.backlinksFor('c-mara').length).toBe(1);
    expect(svc.backlinksFor('d-mara').length).toBe(2);
    expect(svc.excludedCountFor('Mara Vell')).toBe(0);
  });

  it('rebuilds once for a burst of record and Markdown changes, never for pictures, and picks up edits', async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 120));
    const records$ = new BehaviorSubject([mara]);
    let page = 'Mentions [[Port Saltmere]].';
    const getBookPageContent = jasmine.createSpy('getBookPageContent').and.callFake(async () => page);
    const svc = makeService({ getReferenceCharacters: () => records$, getReferenceCharactersSnapshot: () => records$.value, getBookPageContent });
    const pages = () => svc.backlinksFor('l-port').filter((b) => b.sourceType === 'book').map((b) => b.snippet);
    await wait();
    expect(getBookPageContent).toHaveBeenCalledTimes(1);

    for (const file of ['mara.png', 'mara.webp']) fileChanges$.next({ type: 'change', path: `/w/img/${file}` });
    await wait();
    expect(getBookPageContent).toHaveBeenCalledTimes(1);

    // The watcher reports the file, then the record list follows.
    page = 'She left [[Port Saltmere]] behind.';
    fileChanges$.next({ type: 'change', path: '/w/characters/mara-vell/mara-vell.lc1.md' });
    records$.next([{ ...mara, content: 'No links now.' }]);
    await wait();
    expect(getBookPageContent).toHaveBeenCalledTimes(2);
    expect(pages()).toEqual(['She left [Port Saltmere] behind.']);
    expect(svc.backlinksFor('l-port').length).toBe(1);

    // A second build with the same texts gives the same index.
    const before = svc.index;
    await svc.rebuild();
    expect(svc.index).not.toBe(before);
    expect(svc.index).toEqual(before);
  });

  it('labels unnamed drafts from path or fallback and navigates from MentionedInComponent', async () => {
    for (const [name, relativePath, expected] of [
      ['', '@drafts/secret-heir/secret-heir.md', 'secret-heir.md'],
      ['  ', '@drafts\\secret-heir\\secret-heir.md', 'secret-heir.md'],
      ['', '', 'Untitled draft'],
    ]) {
      const svc = makeService({ getReferenceCharactersSnapshot: () => [], getDraftsSnapshot: () => [{ id: 'd-heir', name, draft: true, relativePath, content: '[[Port Saltmere]]', books: ['lc1'] }] });
      await svc.rebuild();
      expect(svc.backlinksFor('l-port').map((b) => [b.sourceName, b.href])).toEqual([[expected, '#/character-draft/d-heir'], [expected, '#/character-draft/d-heir']]);
    }
    const svc = makeService({ getReferenceCharactersSnapshot: () => [], getDraftsSnapshot: () => [{ id: 'd-heir', name: '', draft: true, relativePath: '@drafts/secret-heir/secret-heir.md', content: '[[Port Saltmere]]', books: [] }] });
    await svc.rebuild();
    const fixture = TestBed.createComponent(MentionedInComponent);
    fixture.componentInstance.targetId = 'l-port';
    fixture.detectChanges();
    const link = fixture.nativeElement.querySelector('.mention-link') as HTMLAnchorElement;
    expect(link.querySelector('.mention-source')?.textContent).toBe('secret-heir.md');
    link.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/character-draft/d-heir');
  });
});
