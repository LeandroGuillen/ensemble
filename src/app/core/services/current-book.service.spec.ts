import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { Book, Project } from '../interfaces/project.interface';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { CurrentBookService } from './current-book.service';
import { NavigationScopeService } from './navigation-scope.service';
import { NavigationScope } from '../utils/navigation-scope.utils';
import { ProjectService } from './project.service';

describe('CurrentBookService', () => {
  const books: Book[] = [
    { id: 'a', name: 'Ashes', code: 'sr2', color: '#111', plan: { path: 'plans/ashes.md', manuscriptDir: 'ms' } },
    { id: 'b', name: 'Lantern', color: '#222' },
    { id: 'c', name: 'Crown', color: '#333', plan: { path: 'plans/crown.md' } },
  ];
  const plan = ['# Part', '## 1010 - One', '## 1020 - Two', '### 1. Scene', '## 1030 - Three'].join('\n');
  let project$: BehaviorSubject<Project | null>;
  let scope$: BehaviorSubject<NavigationScope>;
  let changes$: Subject<FileChangeEvent>;
  let electron: { readFile: jasmine.Spy; readDirectoryRecursive: jasmine.Spy };
  let service: CurrentBookService;
  const project = (path = '/p', list = books) => ({ path, name: 'P', metadata: { books: list } }) as unknown as Project;
  const open = (bookId: string) => scope$.next({ kind: 'book', bookId });
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  beforeEach(() => {
    localStorage.removeItem('ensemble:last-book:/p'); localStorage.removeItem('ensemble:last-book:/q');
    scope$ = new BehaviorSubject<NavigationScope>({ kind: 'world' });
    project$ = new BehaviorSubject<Project | null>(project());
    changes$ = new Subject<FileChangeEvent>();
    electron = {
      readFile: jasmine.createSpy('readFile').and.resolveTo({ success: true, content: plan }),
      readDirectoryRecursive: jasmine.createSpy('readDirectoryRecursive').and.resolveTo({
        success: true, files: [{ relativePath: '1010-one.typ' }, { relativePath: 'sub/1030_three.typ' }, { relativePath: 'notes.txt' }],
      }),
    };
    TestBed.configureTestingModule({ providers: [
      { provide: ProjectService, useValue: { currentProject$: project$.asObservable(), getCurrentProject: () => project$.value } },
      { provide: NavigationScopeService, useValue: { scope$ } },
      { provide: ElectronService, useValue: electron },
      { provide: FileWatcherService, useValue: { fileChanges$: changes$.asObservable() } },
    ] });
    service = TestBed.inject(CurrentBookService);
  });

  it('tracks last-opened book across projects/deletions, computes progress with refresh, and debounces watcher reloads', async () => {
    service.refresh(); await settle();
    expect(electron.readFile).not.toHaveBeenCalled();

    open('b'); await settle();
    expect(await firstValueFrom(service.progress$)).toBeNull();
    scope$.next({ kind: 'world' });
    expect((await firstValueFrom(service.book$))?.id).toBe('b');

    open('c'); await settle();
    expect(await firstValueFrom(service.progress$)).toEqual({ total: 3, drafted: null });

    open('a'); await settle();
    expect(await firstValueFrom(service.progress$)).toEqual({ total: 3, drafted: 2 });
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [{ relativePath: '1010-one.typ' }] });
    service.refresh(); await settle();
    expect(await firstValueFrom(service.progress$)).toEqual({ total: 3, drafted: 1 });

    // Watcher debounce ignores unrelated paths and batches plan/manuscript changes
    jasmine.clock().install();
    try {
      electron.readFile.calls.reset();
      changes$.next({ type: 'change', path: '/p/characters/x/x.md', filename: 'x.md' });
      jasmine.clock().tick(500);
      expect(electron.readFile).not.toHaveBeenCalled();
      changes$.next({ type: 'add', path: '/p/ms/1020-two.typ', filename: '1020-two.typ' });
      changes$.next({ type: 'change', path: '/p/plans/ashes.md', filename: 'ashes.md' });
      jasmine.clock().tick(500);
      expect(electron.readFile).toHaveBeenCalledTimes(1);
    } finally { jasmine.clock().uninstall(); }

    project$.next(project('/q', [books[2]]));
    expect(await firstValueFrom(service.book$)).toBeNull();
    scope$.next({ kind: 'world' }); project$.next(project());
    expect((await firstValueFrom(service.book$))?.id).toBe('a');
    open('b'); project$.next(project('/p', [books[0]]));
    expect(await firstValueFrom(service.book$)).toBeNull();
  });
});
