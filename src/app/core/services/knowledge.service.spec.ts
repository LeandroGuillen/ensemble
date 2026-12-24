import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { Command, CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { KnowledgeCommandService } from './knowledge-command.service';
import { KnowledgeConflictError, KnowledgeService } from './knowledge.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ProjectService } from './project.service';
import { ProjectWriteProtectionService } from './project-write-protection.service';
import { UndoDeleteService } from './undo-delete.service';

describe('KnowledgeService & KnowledgeCommandService', () => {
  let service: KnowledgeService;
  let electron: jasmine.SpyObj<ElectronService>;
  let fileChanges$: Subject<FileChangeEvent>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;
  let router: jasmine.SpyObj<Router>;
  const root = '/fiction/worldbuilding';

  beforeEach(() => {
    const project$ = new BehaviorSubject<any>({ path: '/fiction', metadata: { settings: { knowledgeFolder: 'worldbuilding', chronicleFile: 'chronicle.md' }, books: [] } });
    fileChanges$ = new Subject<FileChangeEvent>();
    electron = jasmine.createSpyObj<ElectronService>('ElectronService', [
      'fileExists', 'readDirectoryRecursive', 'readFile', 'writeFileAtomic', 'createDirectory', 'moveFile', 'stageForTrash', 'restoreFromTrash',
    ]);
    electron.fileExists.and.resolveTo(true);
    electron.createDirectory.and.resolveTo({ success: true });
    electron.writeFileAtomic.and.resolveTo({ success: true });
    electron.moveFile.and.resolveTo({ success: true });
    electron.stageForTrash.and.resolveTo({ success: true, token: 'tok-1', expiresAt: Date.now() + 15000 });
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [] });
    undoDelete = jasmine.createSpyObj<UndoDeleteService>('UndoDeleteService', ['register']);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);

    TestBed.configureTestingModule({ providers: [
      KnowledgeService, KnowledgeCommandService,
      { provide: Router, useValue: router },
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: {
        currentProject$: project$.asObservable(), getCurrentProject: () => project$.value,
        getKnowledgeFolderPath: () => root, getLocationsFolderPath: () => '/fiction/locations',
        getHousesFolderPath: () => '/fiction/houses', getPromptsFolderPath: () => '/fiction/prompts',
        getCharactersFolderPath: () => '/fiction/characters', getCastsFolderPath: () => '/fiction/characters/casts',
      } },
      { provide: FileWatcherService, useValue: { fileChanges$: fileChanges$.asObservable() } },
      { provide: LoggingService, useValue: { warn: () => undefined, error: () => undefined } },
      { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError', 'showSuccess']) },
      { provide: UndoDeleteService, useValue: undoDelete },
    ] });
    service = TestBed.inject(KnowledgeService);
  });

  it('loads recursively skipping dotfiles/plotboards, creates/saves notes, updates books, and enforces disk conflicts', async () => {
    const orig = '---\r\ncustom: keep\r\n---\r\n\r\nOld.\r\n';
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [
      { relativePath: 'magic/wick.md', absolutePath: `${root}/magic/wick.md` },
      { relativePath: '.obsidian/c.md', absolutePath: `${root}/.obsidian/c.md` },
      { relativePath: 'plot.pinboard.md', absolutePath: `${root}/plot.pinboard.md` },
      { relativePath: 'root.md', absolutePath: `${root}/root.md` },
    ] });
    electron.readFile.and.callFake(async (p: string) => ({ success: true, content: p.endsWith('wick.md') ? orig : 'Plain.\r\n' }));
    await service.load();
    expect(electron.createDirectory).not.toHaveBeenCalled();
    expect(service.getSnapshot().map(n => [n.id, n.type])).toEqual([['root.md', 'Other'], ['magic/wick.md', 'Magic']]);

    const linked = await service.setBooks('root.md', ['b1'], 'Plain.\r\n');
    electron.readFile.and.resolveTo({ success: true, content: linked.raw });
    expect((await service.setBooks('root.md', [], linked.raw)).hasFrontmatter).toBeFalse();

    electron.readFile.and.resolveTo({ success: true, content: orig });
    const saved = await service.saveBody('magic/wick.md', 'New.\n', orig);
    expect(saved.raw).toContain('custom: keep');
    electron.readFile.and.resolveTo({ success: true, content: 'External\n' });
    await expectAsync(service.saveBody('magic/wick.md', 'Mine\n', saved.raw)).toBeRejectedWithError(KnowledgeConflictError);
    expect((await service.saveBody('magic/wick.md', 'Mine\n', saved.raw, { force: true })).raw).toContain('Mine');

    electron.fileExists.and.callFake(async (p: string) => p === root);
    const created = await service.createNote('Códice del Alba', 'religión');
    expect(created.id).toBe('religión/Códice del Alba.md');
    expect(electron.writeFileAtomic).toHaveBeenCalledWith(`${root}/religión/Códice del Alba.md`, '# Códice del Alba\n');
  });

  it('moves without rewriting, stages deletes with Undo, syncs watcher events, and publishes commands', async () => {
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [{ relativePath: 'magic/wick.md', absolutePath: `${root}/magic/wick.md` }] });
    electron.readFile.and.resolveTo({ success: true, content: '# Wick\n' });
    await service.load();

    // Command palette activation, read-only filtering, deactivate
    const palette = TestBed.inject(CommandPaletteService);
    const cmds = TestBed.inject(KnowledgeCommandService);
    let list: Command[] = [];
    const sub = palette.commands$.subscribe(v => (list = v));
    cmds.activate();
    expect(list.map(c => c.label)).toEqual(['Go to Knowledge', 'New knowledge note', 'Wick']);
    list.find(c => c.id === 'knowledge-magic/wick.md')!.action();
    expect(router.navigate).toHaveBeenCalledWith(['/knowledge/note'], { queryParams: { path: 'magic/wick.md' } });
    cmds.deactivate();
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/ro';
    cmds.activate();
    expect(list.map(c => c.id)).not.toContain('new-knowledge-note');
    cmds.deactivate();
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null;
    expect(list).toEqual([]);
    sub.unsubscribe();

    // Move, delete + Undo, watcher add/unlink
    electron.fileExists.and.resolveTo(false);
    const moved = await service.moveToType('magic/wick.md', 'Religion');
    expect(moved.id).toBe('Religion/wick.md');
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    await service.deleteNote('Religion/wick.md', '# Wick\n');
    expect(undoDelete.register).toHaveBeenCalledWith('tok-1', jasmine.objectContaining({ kind: 'note', recordId: 'Religion/wick.md' }));
    expect(service.getById('Religion/wick.md')).toBeUndefined();

    electron.readFile.and.resolveTo({ success: true, content: '# Ext\n' });
    fileChanges$.next({ type: 'add', path: `${root}/lore/ext.md`, filename: 'ext.md' });
    await new Promise(r => setTimeout(r, 0));
    expect(service.getById('lore/ext.md')?.name).toBe('Ext');
    fileChanges$.next({ type: 'unlink', path: `${root}/lore/ext.md`, filename: 'ext.md' });
    await new Promise(r => setTimeout(r, 0));
    expect(service.getById('lore/ext.md')).toBeUndefined();
  });
});
