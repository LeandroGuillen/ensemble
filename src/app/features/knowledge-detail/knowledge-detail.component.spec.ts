import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import {
  KnowledgeConflictError,
  KnowledgeNote,
  KnowledgeService,
} from '../../core/services/knowledge.service';
import { ModalService } from '../../core/services/modal.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { KnowledgeDetailComponent } from './knowledge-detail.component';

describe('KnowledgeDetailComponent', () => {
  let fixture: ComponentFixture<KnowledgeDetailComponent>;
  let component: KnowledgeDetailComponent;
  let notes$: BehaviorSubject<KnowledgeNote[]>;
  let params$: BehaviorSubject<any>;
  let knowledgeSpy: jasmine.SpyObj<KnowledgeService>;
  let modalSpy: jasmine.SpyObj<ModalService>;
  let router: Router;

  const initialNote: KnowledgeNote = {
    id: 'magic/wick-binding.md',
    filePath: '/fiction/worldbuilding/magic/wick-binding.md',
    name: 'Wick Binding',
    type: 'Magic',
    typeFolder: 'magic',
    subPath: '',
    folderPath: 'magic',
    body: '# Wick Binding\n\nCosts a memory.\n',
    books: [],
    raw: '# Wick Binding\n\nCosts a memory.\n',
    hasFrontmatter: false,
    nameSource: 'heading',
  };

  beforeEach(async () => {
    notes$ = new BehaviorSubject<KnowledgeNote[]>([initialNote]);
    params$ = new BehaviorSubject(convertToParamMap({ path: initialNote.id }));

    knowledgeSpy = jasmine.createSpyObj<KnowledgeService>('KnowledgeService', [
      'load',
      'getById',
      'getExistingTypes',
      'saveChanges',
      'moveToType',
      'deleteNote',
    ]);
    knowledgeSpy.load.and.resolveTo();
    knowledgeSpy.getById.and.callFake((id: string) => notes$.value.find((n) => n.id === id));
    knowledgeSpy.getExistingTypes.and.returnValue(['Magic', 'Religion']);
    (knowledgeSpy as any).notes$ = notes$.asObservable();

    modalSpy = jasmine.createSpyObj<ModalService>('ModalService', ['confirm']);
    modalSpy.confirm.and.resolveTo(true);

    await TestBed.configureTestingModule({
      imports: [KnowledgeDetailComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: params$.asObservable(),
            snapshot: { queryParamMap: convertToParamMap({ path: initialNote.id }) },
          },
        },
        { provide: KnowledgeService, useValue: knowledgeSpy },
        { provide: ModalService, useValue: modalSpy },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        {
          provide: ProjectService,
          useValue: {
            currentProject$: new BehaviorSubject({
              path: '/fiction',
              metadata: {
                books: [{ id: 'b1', name: 'First Keeper', code: 'fk1', color: '#4488cc' }],
              },
            }),
            getCurrentProject: () => ({ path: '/fiction', metadata: { books: [] } }),
          },
        },
        {
          provide: WikiLinkTargetsService,
          useValue: { targets$: () => of({ resolve: () => null, suggestions: [] }) },
        },
      ],
    }).compileComponents();

    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null;
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(KnowledgeDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('loads the note and saves edits via Ctrl+Enter', async () => {
    const saved: KnowledgeNote = {
      ...initialNote,
      body: '# Wick Binding\n\nUpdated.\n',
      books: ['b1'],
      raw: '---\nbooks: [b1]\n---\n\n# Wick Binding\n\nUpdated.\n',
      hasFrontmatter: true,
    };
    knowledgeSpy.saveChanges.and.resolveTo(saved);

    component.bodyModel = '# Wick Binding\n\nUpdated.\n';
    component.toggleBook('b1');
    expect(component.dirty).toBeTrue();

    const event = {
      key: 'Enter',
      ctrlKey: true,
      metaKey: false,
      defaultPrevented: false,
      preventDefault: jasmine.createSpy('preventDefault'),
    } as unknown as KeyboardEvent;
    component.onKey(event);
    await fixture.whenStable();

    expect(knowledgeSpy.saveChanges).toHaveBeenCalledWith(
      initialNote.id,
      { body: '# Wick Binding\n\nUpdated.\n', books: ['b1'], name: 'Wick Binding' },
      initialNote.raw,
      { force: false }
    );
    expect(component.dirty).toBeFalse();
  });

  it('reloads silently on external change when clean, and offers Reload or Keep mine when dirty', async () => {
    const external: KnowledgeNote = {
      ...initialNote,
      body: '# Wick Binding\n\nFrom Obsidian.\n',
      raw: '# Wick Binding\n\nFrom Obsidian.\n',
    };
    notes$.next([external]);
    fixture.detectChanges();
    expect(component.bodyModel).toBe('# Wick Binding\n\nFrom Obsidian.\n');
    expect(component.conflict).toBeFalse();

    // Now edit locally, then receive another external change
    component.bodyModel = '# Wick Binding\n\nMy local edit.\n';
    component.changed();
    const external2: KnowledgeNote = {
      ...external,
      body: '# Wick Binding\n\nSecond external edit.\n',
      raw: '# Wick Binding\n\nSecond external edit.\n',
    };
    notes$.next([external2]);
    fixture.detectChanges();
    expect(component.conflict).toBeTrue();
    expect(component.bodyModel).toBe('# Wick Binding\n\nMy local edit.\n');

    // Keep mine writes with force: true
    knowledgeSpy.saveChanges.and.resolveTo({ ...external2, body: component.bodyModel, raw: component.bodyModel });
    await component.keepMine();
    expect(knowledgeSpy.saveChanges).toHaveBeenCalledWith(
      initialNote.id,
      jasmine.objectContaining({ body: '# Wick Binding\n\nMy local edit.\n' }),
      external.raw,
      { force: true }
    );
  });

  it('handles save conflict error without losing edits', async () => {
    knowledgeSpy.saveChanges.and.rejectWith(new KnowledgeConflictError('Changed elsewhere'));
    component.bodyModel = 'Edited';
    component.changed();

    await component.save();
    expect(component.conflict).toBeTrue();
    expect(component.dirty).toBeTrue();
  });

  it('moves note to another type and updates the route', async () => {
    const moved: KnowledgeNote = {
      ...initialNote,
      id: 'Religion/wick-binding.md',
      type: 'Religion',
      typeFolder: 'Religion',
      folderPath: 'Religion',
    };
    knowledgeSpy.moveToType.and.resolveTo(moved);
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    component.moveTargetType = 'Religion';
    await component.moveToType();

    expect(knowledgeSpy.moveToType).toHaveBeenCalledWith('magic/wick-binding.md', 'Religion');
    expect(navSpy).toHaveBeenCalledWith(['/knowledge/note'], {
      queryParams: { path: 'Religion/wick-binding.md' },
      replaceUrl: true,
    });
  });

  it('confirms before deleting and navigates back to /knowledge', async () => {
    knowledgeSpy.deleteNote.and.resolveTo();
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    await component.confirmDelete();
    expect(modalSpy.confirm).toHaveBeenCalled();
    expect(knowledgeSpy.deleteNote).toHaveBeenCalledWith(initialNote.id, initialNote.raw);
    expect(navSpy).toHaveBeenCalledWith(['/knowledge'], { queryParams: {} });
  });

  it('guards unsaved changes on leave and cancels on Escape', async () => {
    expect(component.canLeave()).toBeTrue();
    component.changed();
    modalSpy.confirm.and.resolveTo(false);
    expect(await component.canLeave()).toBeFalse();

    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);
    component.onKey({
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      defaultPrevented: false,
      preventDefault: jasmine.createSpy('preventDefault'),
    } as unknown as KeyboardEvent);
    expect(navSpy).toHaveBeenCalledWith(['/knowledge'], { queryParams: {} });
  });
});
