import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { KnowledgeConflictError, KnowledgeService } from './knowledge.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ProjectService } from './project.service';
import { UndoDeleteService } from './undo-delete.service';

describe('KnowledgeService', () => {
  let service: KnowledgeService;
  let electron: jasmine.SpyObj<ElectronService>;
  let project$: BehaviorSubject<any>;
  let fileChanges$: Subject<FileChangeEvent>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;
  let notifications: jasmine.SpyObj<NotificationService>;

  const projectRoot = '/fiction';
  const knowledgeRoot = '/fiction/worldbuilding';

  beforeEach(() => {
    project$ = new BehaviorSubject<any>({
      path: projectRoot,
      metadata: { settings: { knowledgeFolder: 'worldbuilding', chronicleFile: 'chronicle.md' }, books: [] },
    });
    fileChanges$ = new Subject<FileChangeEvent>();

    electron = jasmine.createSpyObj<ElectronService>('ElectronService', [
      'fileExists',
      'readDirectoryRecursive',
      'readFile',
      'writeFileAtomic',
      'createDirectory',
      'moveFile',
      'stageForTrash',
      'restoreFromTrash',
    ]);
    electron.fileExists.and.resolveTo(true);
    electron.createDirectory.and.resolveTo({ success: true });
    electron.writeFileAtomic.and.resolveTo({ success: true });
    electron.moveFile.and.resolveTo({ success: true });
    electron.stageForTrash.and.resolveTo({ success: true, token: 'tok-1', expiresAt: Date.now() + 15000 });
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [] });

    undoDelete = jasmine.createSpyObj<UndoDeleteService>('UndoDeleteService', ['register']);
    notifications = jasmine.createSpyObj<NotificationService>('NotificationService', ['showError', 'showSuccess']);

    TestBed.configureTestingModule({
      providers: [
        KnowledgeService,
        { provide: ElectronService, useValue: electron },
        {
          provide: ProjectService,
          useValue: {
            currentProject$: project$.asObservable(),
            getCurrentProject: () => project$.value,
            getKnowledgeFolderPath: () => knowledgeRoot,
            getLocationsFolderPath: () => '/fiction/locations',
            getHousesFolderPath: () => '/fiction/houses',
            getPromptsFolderPath: () => '/fiction/prompts',
            getCharactersFolderPath: () => '/fiction/characters',
            getCastsFolderPath: () => '/fiction/characters/casts',
          },
        },
        { provide: FileWatcherService, useValue: { fileChanges$: fileChanges$.asObservable() } },
        { provide: LoggingService, useValue: { warn: () => undefined, error: () => undefined } },
        { provide: NotificationService, useValue: notifications },
        { provide: UndoDeleteService, useValue: undoDelete },
      ],
    });

    service = TestBed.inject(KnowledgeService);
  });

  it('loads notes recursively and skips dotfiles, plot boards, and owned files without creating folders', async () => {
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [
        { relativePath: 'magic/wick-binding.md', absolutePath: `${knowledgeRoot}/magic/wick-binding.md` },
        { relativePath: '.obsidian/config.md', absolutePath: `${knowledgeRoot}/.obsidian/config.md` },
        { relativePath: 'plot.pinboard.md', absolutePath: `${knowledgeRoot}/plot.pinboard.md` },
        { relativePath: 'root-note.md', absolutePath: `${knowledgeRoot}/root-note.md` },
      ],
    });
    electron.readFile.and.callFake(async (filePath: string) => {
      if (filePath.endsWith('wick-binding.md')) {
        return { success: true, content: '# Wick Binding\n\nFire magic.\n' };
      }
      return { success: true, content: 'Plain root note.\n' };
    });

    await service.load();

    expect(electron.createDirectory).not.toHaveBeenCalled();
    expect(service.getSnapshot().map((n) => n.id)).toEqual(['root-note.md', 'magic/wick-binding.md']);
    expect(service.getById('magic/wick-binding.md')?.type).toBe('Magic');
    expect(service.getById('root-note.md')?.type).toBe('Other');
  });

  it('creates plain Markdown without frontmatter by default and supports non-ASCII names', async () => {
    electron.fileExists.and.callFake(async (p: string) => p === knowledgeRoot);
    const created = await service.createNote('Códice del Alba', 'religión');

    expect(created.id).toBe('religión/Códice del Alba.md');
    expect(created.hasFrontmatter).toBeFalse();
    expect(electron.writeFileAtomic).toHaveBeenCalledWith(
      `${knowledgeRoot}/religión/Códice del Alba.md`,
      '# Códice del Alba\n'
    );
  });

  it('writes books frontmatter only when linked and removes block when last book is cleared', async () => {
    const raw = 'Body text.\r\n';
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [{ relativePath: 'magic/wick.md', absolutePath: `${knowledgeRoot}/magic/wick.md` }],
    });
    electron.readFile.and.resolveTo({ success: true, content: raw });
    await service.load();

    const linked = await service.setBooks('magic/wick.md', ['b1'], raw);
    expect(linked.raw).toBe('---\r\nbooks: [b1]\r\n---\r\n\r\nBody text.\r\n');

    electron.readFile.and.resolveTo({ success: true, content: linked.raw });
    const unlinked = await service.setBooks('magic/wick.md', [], linked.raw);
    expect(unlinked.raw).toBe(raw);
    expect(unlinked.hasFrontmatter).toBeFalse();
  });

  it('preserves unknown frontmatter byte-for-byte on saveBody and detects disk conflicts', async () => {
    const original = '---\r\n# note\r\ncustom: keep\r\n---\r\n\r\nOld body.\r\n';
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [{ relativePath: 'magic/wick.md', absolutePath: `${knowledgeRoot}/magic/wick.md` }],
    });
    electron.readFile.and.resolveTo({ success: true, content: original });
    await service.load();

    const saved = await service.saveBody('magic/wick.md', 'New body.\n', original);
    expect(saved.raw).toBe('---\r\n# note\r\ncustom: keep\r\n---\r\n\r\nNew body.\r\n');

    // Simulate external disk edit before next save
    electron.readFile.and.resolveTo({ success: true, content: 'External edit\n' });
    await expectAsync(service.saveBody('magic/wick.md', 'Mine\n', saved.raw)).toBeRejectedWithError(
      KnowledgeConflictError
    );

    // Keep mine (force: true) succeeds
    const forced = await service.saveBody('magic/wick.md', 'Mine\n', saved.raw, { force: true });
    expect(forced.raw).toBe('---\r\n# note\r\ncustom: keep\r\n---\r\n\r\nMine\r\n');
  });

  it('moves a note to another type without altering file contents', async () => {
    const raw = 'Plain text.\n';
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [{ relativePath: 'magic/wick.md', absolutePath: `${knowledgeRoot}/magic/wick.md` }],
    });
    electron.readFile.and.resolveTo({ success: true, content: raw });
    await service.load();

    electron.fileExists.and.resolveTo(false);
    const moved = await service.moveToType('magic/wick.md', 'Religion');
    expect(moved.id).toBe('Religion/wick.md');
    expect(moved.raw).toBe(raw);
    expect(electron.moveFile).toHaveBeenCalledWith(
      `${knowledgeRoot}/magic/wick.md`,
      `${knowledgeRoot}/Religion/wick.md`
    );
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });

  it('deletes only the markdown file via staged trash + UndoDeleteService', async () => {
    const raw = '# Wick\n';
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [{ relativePath: 'magic/wick.md', absolutePath: `${knowledgeRoot}/magic/wick.md` }],
    });
    electron.readFile.and.resolveTo({ success: true, content: raw });
    await service.load();

    await service.deleteNote('magic/wick.md', raw);

    expect(electron.stageForTrash).toHaveBeenCalledWith(
      projectRoot,
      `${knowledgeRoot}/magic/wick.md`,
      jasmine.objectContaining({ kind: 'note', name: 'Wick' })
    );
    expect(undoDelete.register).toHaveBeenCalledWith('tok-1', jasmine.objectContaining({ kind: 'note', recordId: 'magic/wick.md' }));
    expect(service.getById('magic/wick.md')).toBeUndefined();
  });

  it('reloads changed notes and removes unlinked notes from FileWatcherService', async () => {
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [] });
    await service.load();

    electron.readFile.and.resolveTo({ success: true, content: '# Added externally\n' });
    fileChanges$.next({
      type: 'add',
      path: `${knowledgeRoot}/lore/ext.md`,
      filename: 'ext.md',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(service.getById('lore/ext.md')?.name).toBe('Added externally');

    fileChanges$.next({
      type: 'unlink',
      path: `${knowledgeRoot}/lore/ext.md`,
      filename: 'ext.md',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(service.getById('lore/ext.md')).toBeUndefined();
  });
});
