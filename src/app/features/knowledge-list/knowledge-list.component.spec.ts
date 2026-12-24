import { ScopeSearchService } from '../../shared/scope-filter/scope-search.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { KnowledgeNote, KnowledgeService } from '../../core/services/knowledge.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { KnowledgeListComponent } from './knowledge-list.component';

function makeNote(partial: Partial<KnowledgeNote> & { id: string; name: string; type: string }): KnowledgeNote {
  const folder = partial.id.includes('/') ? partial.id.slice(0, partial.id.lastIndexOf('/')) : '';
  return {
    filePath: `/fiction/worldbuilding/${partial.id}`,
    typeFolder: folder.split('/')[0] || '',
    subPath: folder.includes('/') ? folder.split('/').join(' / ') : '',
    folderPath: folder ? folder.split('/').join(' / ') : '',
    body: '',
    books: [],
    raw: '',
    hasFrontmatter: false,
    nameSource: 'heading',
    ...partial,
  };
}

describe('KnowledgeListComponent', () => {
  let fixture: ComponentFixture<KnowledgeListComponent>;
  let component: KnowledgeListComponent;
  let notes$: BehaviorSubject<KnowledgeNote[]>;
  let params$: BehaviorSubject<any>;
  let knowledgeSpy: jasmine.SpyObj<KnowledgeService>;
  let router: Router;
  let protection: ProjectWriteProtectionService;
  let scopeSearch: { active: boolean; term$: BehaviorSubject<string | null>; clear: jasmine.Spy };

  const baseNotes: KnowledgeNote[] = [
    makeNote({
      id: 'magic/wick-binding.md',
      name: 'Wick Binding',
      type: 'Magic',
      body: 'Every wick holds a borrowed memory.',
      books: ['b1'],
    }),
    makeNote({
      id: 'magic/rituals/candle-oath.md',
      name: 'Candle Oath',
      type: 'Magic',
      body: 'Sworn over salt tallow.',
      books: [],
    }),
    makeNote({
      id: 'factions/salt-guild.md',
      name: 'Salt Guild',
      type: 'Factions',
      body: 'Controls the harbor tariffs.',
      books: ['b1', 'b2'],
    }),
  ];

  beforeEach(async () => {
    notes$ = new BehaviorSubject<KnowledgeNote[]>(baseNotes);
    params$ = new BehaviorSubject(convertToParamMap({}));
    scopeSearch = { active: false, term$: new BehaviorSubject<string | null>(null), clear: jasmine.createSpy('clear') };

    knowledgeSpy = jasmine.createSpyObj<KnowledgeService>('KnowledgeService', [
      'load',
      'createNote',
      'getExistingTypes',
    ]);
    knowledgeSpy.load.and.resolveTo();
    knowledgeSpy.getExistingTypes.and.callFake((notes = notes$.value) =>
      [...new Set(notes.map((n) => n.type))].sort()
    );
    (knowledgeSpy as any).notes$ = notes$.asObservable();

    await TestBed.configureTestingModule({
      imports: [KnowledgeListComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: params$.asObservable(), snapshot: { queryParams: {} } } },
        { provide: KnowledgeService, useValue: knowledgeSpy },
        {
          provide: ProjectService,
          useValue: {
            currentProject$: new BehaviorSubject({
              path: '/fiction',
              metadata: {
                books: [
                  { id: 'b1', name: 'First Keeper', code: 'fk1', color: '#4488cc' },
                  { id: 'b2', name: 'Tidebreak', code: 'tb2', color: '#cc6644' },
                ],
              },
            }),
          },
        },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        { provide: ScopeSearchService, useValue: scopeSearch },
        { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(undefined) } },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    protection = TestBed.inject(ProjectWriteProtectionService);
    protection.readOnlyPath = null;
    fixture = TestBed.createComponent(KnowledgeListComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('groups notes by type with counts, sub-paths, excerpts, and book marks', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Factions');
    expect(text).toContain('Magic');
    expect(text).toContain('magic / rituals');
    expect(text).toContain('Not in any book');
    expect(fixture.nativeElement.querySelectorAll('.knowledge-card').length).toBe(3);
  });

  it('searches by name and body text and switches between Type and A to Z', () => {
    component.onSearchChange('tariffs');
    fixture.detectChanges();
    expect(component.flatNotes.map((n) => n.id)).toEqual(['factions/salt-guild.md']);

    component.clearSearch();
    component.onGroupByChange('az');
    fixture.detectChanges();
    expect(component.groups.length).toBe(1);
    expect(component.flatNotes.map((n) => n.name)).toEqual(['Candle Oath', 'Salt Guild', 'Wick Binding']);
  });

  it('follows the top bar filter and has no search box of its own in the shelf', () => {
    scopeSearch.active = true;
    scopeSearch.term$.next('tariffs');
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(component.flatNotes.map((n) => n.id)).toEqual(['factions/salt-guild.md']);
    expect(fixture.nativeElement.querySelector('.search-box')).toBeNull();
    component.clearSearch();
    expect(scopeSearch.clear).toHaveBeenCalled();
  });

  it('makes type sections foldable when there are more than 8 types', () => {
    const manyTypes = Array.from({ length: 9 }, (_, i) =>
      makeNote({ id: `type${i}/note-${i}.md`, name: `Note ${i}`, type: `Type${i}` })
    );
    notes$.next(manyTypes);
    fixture.detectChanges();

    expect(component.collapsible).toBeTrue();
    const toggles = fixture.nativeElement.querySelectorAll('button.section-toggle');
    expect(toggles.length).toBe(9);

    component.toggleGroup('Type0');
    fixture.detectChanges();
    expect(component.groups[0].collapsed).toBeTrue();
    expect(component.flatNotes.length).toBe(8);
  });

  it('filters by ?book=<id> and offers All knowledge when empty', () => {
    params$.next(convertToParamMap({ book: 'b2' }));
    fixture.detectChanges();
    expect(component.flatNotes.map((n) => n.id)).toEqual(['factions/salt-guild.md']);

    params$.next(convertToParamMap({ book: 'b-none' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No knowledge in this book');
    expect(fixture.nativeElement.querySelector('a[href="/knowledge"]')?.textContent).toContain('All knowledge');
  });

  it('creates a new note with name and type and navigates to it', async () => {
    const created = makeNote({ id: 'religion/oath.md', name: 'Oath', type: 'Religion' });
    knowledgeSpy.createNote.and.resolveTo(created);
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    component.openCreateForm();
    component.newNoteName = 'Oath';
    component.newNoteType = 'Religion';
    await component.submitNewNote();

    expect(knowledgeSpy.createNote).toHaveBeenCalledWith('Oath', 'Religion', []);
    expect(navSpy).toHaveBeenCalledWith(['/knowledge/note'], {
      queryParams: { path: 'religion/oath.md' },
    });
  });

  it('supports arrow navigation, Enter to open, and N for new note', () => {
    const openSpy = spyOn(component, 'openNote');
    const makeKey = (key: string, opts: Partial<KeyboardEvent> = {}) =>
      ({
        key,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        preventDefault: jasmine.createSpy('preventDefault'),
        target: document.createElement('div'),
        ...opts,
      }) as unknown as KeyboardEvent;

    component.handleKeyboardEvent(makeKey('ArrowDown'));
    expect(component.selectedIndex).toBe(0);
    component.handleKeyboardEvent(makeKey('Enter'));
    expect(openSpy).toHaveBeenCalledWith(component.flatNotes[0]);

    component.handleKeyboardEvent(makeKey('n'));
    expect(component.creating).toBeTrue();
    component.handleKeyboardEvent(makeKey('Escape'));
    expect(component.creating).toBeFalse();
  });
});
