import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { KnowledgeNote, KnowledgeService } from '../../core/services/knowledge.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { ScopeSearchService } from '../../shared/scope-filter/scope-search.service';
import { KnowledgeListComponent } from './knowledge-list.component';

const makeNote = (p: Partial<KnowledgeNote> & { id: string; name: string; type: string }): KnowledgeNote => {
  const folder = p.id.includes('/') ? p.id.slice(0, p.id.lastIndexOf('/')) : '';
  return { filePath: `/f/${p.id}`, typeFolder: folder.split('/')[0] || '', subPath: folder.includes('/') ? folder.split('/').join(' / ') : '', folderPath: folder ? folder.split('/').join(' / ') : '', body: '', books: [], raw: '', hasFrontmatter: false, nameSource: 'heading', ...p };
};

describe('KnowledgeListComponent', () => {
  it('groups, searches (local & scope), filters by book, collapses >8 types, creates notes, and handles keys', async () => {
    const notes$ = new BehaviorSubject<KnowledgeNote[]>([
      makeNote({ id: 'magic/wick.md', name: 'Wick', type: 'Magic', body: 'Memory', books: ['b1'] }),
      makeNote({ id: 'magic/rituals/oath.md', name: 'Oath', type: 'Magic', body: 'Salt', books: [] }),
      makeNote({ id: 'factions/guild.md', name: 'Guild', type: 'Factions', body: 'Tariffs', books: ['b1', 'b2'] }),
    ]);
    const params$ = new BehaviorSubject(convertToParamMap({}));
    const scopeSearch = { active: false, term$: new BehaviorSubject<string | null>(null), clear: jasmine.createSpy() };
    const ks = jasmine.createSpyObj<KnowledgeService>('KnowledgeService', ['load', 'createNote', 'getExistingTypes']);
    ks.load.and.resolveTo();
    ks.getExistingTypes.and.callFake((n = notes$.value) => [...new Set(n.map(x => x.type))].sort());
    (ks as any).notes$ = notes$.asObservable();

    await TestBed.configureTestingModule({ imports: [KnowledgeListComponent], providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: params$, snapshot: { queryParams: {} } } },
      { provide: KnowledgeService, useValue: ks },
      { provide: ProjectService, useValue: { currentProject$: new BehaviorSubject({ path: '/f', metadata: { books: [{ id: 'b1', name: 'B1', code: 'b1', color: '#48c' }, { id: 'b2', name: 'B2', code: 'b2', color: '#c64' }] } }) } },
      { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
      { provide: ScopeSearchService, useValue: scopeSearch },
      { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(undefined) } },
    ] }).compileComponents();
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null;
    const fixture = TestBed.createComponent(KnowledgeListComponent);
    const cmp = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.knowledge-card').length).toBe(3);
    cmp.onSearchChange('tariffs');
    expect(cmp.flatNotes.map(n => n.id)).toEqual(['factions/guild.md']);
    cmp.clearSearch();
    cmp.onGroupByChange('az');
    expect(cmp.flatNotes.map(n => n.name)).toEqual(['Guild', 'Oath', 'Wick']);

    scopeSearch.active = true; scopeSearch.term$.next('tariffs');
    fixture.componentRef.changeDetectorRef.markForCheck(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.search-box')).toBeNull();
    cmp.clearSearch();
    expect(scopeSearch.clear).toHaveBeenCalled();

    scopeSearch.active = false;
    scopeSearch.term$.next('');
    cmp.clearSearch();
    params$.next(convertToParamMap({ book: 'b2' }));
    fixture.detectChanges();
    expect(cmp.flatNotes.map(n => n.id)).toEqual(['factions/guild.md']);
    params$.next(convertToParamMap({}));

    cmp.onGroupByChange('type');
    notes$.next(Array.from({ length: 9 }, (_, i) => makeNote({ id: `t${i}/n${i}.md`, name: `Note ${i}`, type: `Type${i}` })));
    fixture.detectChanges();
    expect(cmp.collapsible).toBeTrue();
    cmp.toggleGroup('Type0');
    expect(cmp.flatNotes.length).toBe(8);

    ks.createNote.and.resolveTo(makeNote({ id: 'religion/oath.md', name: 'Oath', type: 'Religion' }));
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    cmp.openCreateForm(); cmp.newNoteName = 'Oath'; cmp.newNoteType = 'Religion';
    await cmp.submitNewNote();
    expect(nav).toHaveBeenCalledWith(['/knowledge/note'], { queryParams: { path: 'religion/oath.md' } });

    const openSpy = spyOn(cmp, 'openNote');
    const key = (k: string) => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, preventDefault: jasmine.createSpy(), target: document.createElement('div') }) as unknown as KeyboardEvent;
    cmp.handleKeyboardEvent(key('ArrowDown'));
    cmp.handleKeyboardEvent(key('Enter'));
    expect(openSpy).toHaveBeenCalledWith(cmp.flatNotes[0]);
    cmp.handleKeyboardEvent(key('n'));
    expect(cmp.creating).toBeTrue();
    cmp.handleKeyboardEvent(key('Escape'));
    expect(cmp.creating).toBeFalse();
  });
});
