import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { KnowledgeConflictError, KnowledgeNote, KnowledgeService } from '../../core/services/knowledge.service';
import { ModalService } from '../../core/services/modal.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { KnowledgeDetailComponent } from './knowledge-detail.component';

describe('KnowledgeDetailComponent', () => {
  it('saves via Ctrl+Enter, handles external changes/conflicts/keepMine, moves type, deletes, and guards leave', async () => {
    const initial: KnowledgeNote = {
      id: 'magic/wick.md', filePath: '/f/magic/wick.md', name: 'Wick Binding', type: 'Magic',
      typeFolder: 'magic', subPath: '', folderPath: 'magic', body: 'Initial', books: [], raw: 'Initial',
      hasFrontmatter: false, nameSource: 'heading',
    };
    const notes$ = new BehaviorSubject<KnowledgeNote[]>([initial]);
    const ks = jasmine.createSpyObj<KnowledgeService>('KnowledgeService', ['load', 'getById', 'getExistingTypes', 'saveChanges', 'moveToType', 'deleteNote']);
    ks.load.and.resolveTo();
    ks.getById.and.callFake(id => notes$.value.find(n => n.id === id));
    ks.getExistingTypes.and.returnValue(['Magic', 'Religion']);
    (ks as any).notes$ = notes$.asObservable();
    const modal = jasmine.createSpyObj<ModalService>('ModalService', ['confirm']);
    modal.confirm.and.resolveTo(true);

    await TestBed.configureTestingModule({ imports: [KnowledgeDetailComponent], providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ path: initial.id })), snapshot: { queryParamMap: convertToParamMap({ path: initial.id }) } } },
      { provide: KnowledgeService, useValue: ks }, { provide: ModalService, useValue: modal },
      { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
      { provide: ProjectService, useValue: { currentProject$: new BehaviorSubject({ path: '/f', metadata: { books: [{ id: 'b1', name: 'B1', code: 'b1', color: '#48c' }] } }), getCurrentProject: () => ({ path: '/f', metadata: { books: [] } }) } },
      { provide: WikiLinkTargetsService, useValue: { targets$: () => of({ resolve: () => null, suggestions: [] }) } },
    ] }).compileComponents();
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null;
    const fixture = TestBed.createComponent(KnowledgeDetailComponent);
    const cmp = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();

    // Ctrl+Enter save
    const saved: KnowledgeNote = { ...initial, body: 'Updated', books: ['b1'], raw: 'saved', hasFrontmatter: true };
    ks.saveChanges.and.resolveTo(saved);
    cmp.bodyModel = 'Updated';
    cmp.toggleBook('b1');
    cmp.onKey({ key: 'Enter', ctrlKey: true, metaKey: false, defaultPrevented: false, preventDefault: jasmine.createSpy() } as unknown as KeyboardEvent);
    await fixture.whenStable();
    expect(ks.saveChanges).toHaveBeenCalledWith(initial.id, { body: 'Updated', books: ['b1'], name: 'Wick Binding' }, initial.raw, { force: false });
    expect(cmp.dirty).toBeFalse();

    // Clean external reload -> dirty external conflict -> keepMine force save -> KnowledgeConflictError
    const ext1: KnowledgeNote = { ...saved, body: 'Ext1', raw: 'ext1' };
    notes$.next([ext1]);
    expect(cmp.bodyModel).toBe('Ext1');
    cmp.bodyModel = 'Local'; cmp.changed();
    notes$.next([{ ...ext1, body: 'Ext2', raw: 'ext2' }]);
    expect(cmp.conflict).toBeTrue();
    ks.saveChanges.and.resolveTo({ ...ext1, body: 'Local', raw: 'forced' });
    await cmp.keepMine();
    expect(ks.saveChanges.calls.mostRecent().args[3]).toEqual({ force: true });
    ks.saveChanges.and.rejectWith(new KnowledgeConflictError('Changed'));
    cmp.changed();
    await cmp.save();
    expect(cmp.conflict).toBeTrue();

    // Move type, leave guard, Escape, delete
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    cmp.conflict = false;
    cmp.dirty = false;
    ks.moveToType.and.resolveTo({ ...saved, id: 'Religion/wick.md', type: 'Religion' });
    cmp.moveTargetType = 'Religion';
    await cmp.moveToType();
    expect(nav).toHaveBeenCalledWith(['/knowledge/note'], { queryParams: { path: 'Religion/wick.md' }, replaceUrl: true });
    cmp.changed();
    modal.confirm.and.resolveTo(false);
    expect(await cmp.canLeave()).toBeFalse();
    cmp.onKey({ key: 'Escape', ctrlKey: false, metaKey: false, defaultPrevented: false, preventDefault: jasmine.createSpy() } as unknown as KeyboardEvent);
    expect(nav).toHaveBeenCalledWith(['/knowledge'], { queryParams: {} });
    modal.confirm.and.resolveTo(true);
    ks.deleteNote.and.resolveTo();
    await cmp.confirmDelete();
    expect(nav).toHaveBeenCalledWith(['/knowledge'], { queryParams: {} });
  });
});
