import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { BOOK_PLAN_AUTOSAVE_MS, BookPlanService } from './book-plan.service';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { ModalService } from './modal.service';
import { ProjectService } from './project.service';
import { Book } from '../interfaces/project.interface';

const PROJECT = '/vault';
const PLAN_PATH = `${PROJECT}/libros/b2/b2.plan.md`;
const ORIGINAL = '# Fase 1\n## 2010 - Llegando (T)\nPoV: terom Terom\n- algo\n';

describe('BookPlanService', () => {
  let service: BookPlanService;
  let electron: jasmine.SpyObj<ElectronService>;
  let fileChanges: Subject<FileChangeEvent>;
  let project$: BehaviorSubject<any>;
  let modal: jasmine.SpyObj<ModalService>;
  let disk: string;
  const books: Book[] = [
    { id: 'n26', name: 'Nueva Alascar', color: '#000', code: 'n26', plan: { path: 'libros/b2/b2.plan.md', manuscriptDir: 'libros/b2/n26/content' } },
    { id: 'n27', name: 'Untitled', color: '#000' },
  ];
  const changed = () => fileChanges.next({ type: 'change', path: PLAN_PATH, filename: 'b2.plan.md' });

  beforeEach(() => {
    disk = ORIGINAL;
    fileChanges = new Subject<FileChangeEvent>();
    electron = jasmine.createSpyObj('ElectronService', ['readFile', 'writeFileAtomic', 'readDirectoryRecursive']);
    electron.readFile.and.callFake(async () => ({ success: true, content: disk }));
    electron.writeFileAtomic.and.callFake(async (_p: string, c: string) => { disk = c; return { success: true }; });
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [{ relativePath: '2010-llegando.typ', absolutePath: '' }, { relativePath: 'master.typ', absolutePath: '' }] });
    project$ = new BehaviorSubject<any>({ path: PROJECT, metadata: { books } });
    modal = jasmine.createSpyObj('ModalService', ['confirm', 'choose']);
    modal.choose.and.resolveTo('primary');

    TestBed.configureTestingModule({ providers: [
      BookPlanService,
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { currentProject$: project$, getBooks: () => books } },
      { provide: FileWatcherService, useValue: { fileChanges$: fileChanges.asObservable() } },
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) },
      { provide: ModalService, useValue: modal },
    ] });
    service = TestBed.inject(BookPlanService);
  });

  it('opens plans/drafts, drops stale concurrent opens, and scopes remembered chapters per project', async () => {
    const state = await service.open('n26');
    expect(state?.parsed.chapters.map(c => c.code)).toEqual(['2010']);
    expect(state?.drafts).toEqual({ '2010': 'libros/b2/n26/content/2010-llegando.typ' });
    expect(await service.open('n27')).toBeNull();

    const second: Book = { id: 'marsh', name: 'Marsh', color: '#000', plan: { path: 'marsh.plan.md' } };
    books.push(second);
    try {
      let finish!: (v: any) => void; let started!: () => void;
      const reading = new Promise<void>(r => (started = r));
      electron.readFile.and.callFake(async p => p !== PLAN_PATH ? { success: true, content: '# Marsh' } : (started(), new Promise(r => (finish = r))));
      const earlier = service.open('n26');
      await reading;
      const latest = await service.open(second.id);
      finish({ success: true, content: ORIGINAL });
      expect(await earlier).toBeNull();
      expect(service.snapshot).toBe(latest);
    } finally { books.pop(); }

    const key = `ensemble:last-plan-chapter:${JSON.stringify([PROJECT, 'n26'])}`;
    localStorage.removeItem(key);
    try {
      service.rememberChapter('n26', '2010');
      const reopened = TestBed.runInInjectionContext(() => new BookPlanService(electron, TestBed.inject(ProjectService), TestBed.inject(FileWatcherService), TestBed.inject(LoggingService), modal));
      expect(reopened.getLastChapterCode('n26')).toBe('2010');
      project$.next({ ...project$.value, path: `${PROJECT}-other` });
      expect(reopened.getLastChapterCode('n26')).toBeNull();
    } finally { localStorage.removeItem(key); }
  });

  it('autosaves, ignores own watcher echo, reloads clean external edits, and resolves dirty conflicts (mine & disk)', fakeAsync(() => {
    void service.open('n26'); flushMicrotasks();
    service.update(ORIGINAL + '- uno\n');
    tick(BOOK_PLAN_AUTOSAVE_MS - 1);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    tick(1); flushMicrotasks();
    expect(electron.writeFileAtomic).toHaveBeenCalledOnceWith(PLAN_PATH, ORIGINAL + '- uno\n');

    const rev = service.snapshot!.revision;
    changed(); flushMicrotasks();
    expect(service.snapshot?.revision).toBe(rev);

    disk = '# Obsidian\n'; changed(); flushMicrotasks();
    expect(service.snapshot?.text).toBe('# Obsidian\n');

    electron.writeFileAtomic.calls.reset();
    service.update('# Mío\n'); disk = '# Ext\n'; changed(); flushMicrotasks();
    expect(service.snapshot?.conflict).toBe('# Ext\n');
    tick(BOOK_PLAN_AUTOSAVE_MS * 2); flushMicrotasks();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    void service.resolveConflict('mine'); flushMicrotasks();
    expect(disk).toBe('# Mío\n');

    electron.writeFileAtomic.calls.reset();
    service.update('# Mío 2\n'); disk = '# Ext 2\n'; changed(); flushMicrotasks();
    void service.resolveConflict('disk'); flushMicrotasks();
    expect(service.snapshot?.text).toBe('# Ext 2\n');
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  }));

  it('handles prepareToLeave, hasPendingWork, save failures, and read-only discard without writing', async () => {
    await service.open('n26');
    expect(service.hasPendingWork()).toBeFalse();
    expect(await service.prepareToLeave()).toBeTrue();

    service.update('# Pending\n');
    expect(service.hasPendingWork()).toBeTrue();
    expect(await service.prepareToLeave()).toBeTrue();
    expect(disk).toBe('# Pending\n');

    const conflict = async (mine: string, ext: string) => { service.update(mine); disk = ext; changed(); await new Promise(r => setTimeout(r)); };
    await conflict('# M1\n', '# E1\n');
    modal.choose.and.resolveTo('cancel');
    expect(await service.prepareToLeave()).toBeFalse();
    modal.choose.and.resolveTo('primary');
    expect(await service.prepareToLeave()).toBeTrue();
    expect(disk).toBe('# M1\n');

    await conflict('# M2\n', '# E2\n');
    electron.writeFileAtomic.calls.reset();
    modal.choose.and.resolveTo('secondary');
    expect(await service.prepareToLeave()).toBeTrue();
    expect(service.snapshot?.text).toBe('# E2\n');
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    // Save failure & read-only discard
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'disk full' });
    service.update('# Fail\n');
    await service.flush();
    expect(service.snapshot?.error).toBe('disk full');

    electron.writeFileAtomic.calls.reset();
    project$.next({ ...project$.value, readOnly: true });
    await service.flush();
    modal.confirm.and.resolveTo(false);
    expect(await service.prepareToLeave(true)).toBeFalse();
    modal.confirm.and.resolveTo(true);
    expect(await service.prepareToLeave(true)).toBeTrue();
    expect(service.snapshot?.dirty).toBeFalse();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });
});
