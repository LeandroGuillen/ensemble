import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { PromptService, sanitizePromptPath } from './prompt.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { CharacterService } from './character.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { UndoDeleteService } from './undo-delete.service';
import { Character } from '../interfaces/character.interface';
import { parsePromptFile } from '../utils/prompt-file.utils';

describe('PromptService', () => {
  const root = '/vault/prompts';
  let files: Map<string, string>;
  let electron: jasmine.SpyObj<ElectronService>;
  let characters$: BehaviorSubject<Character[]>;
  let characterService: jasmine.SpyObj<CharacterService>;
  let service: PromptService;
  const char = (over: Partial<Character>): Character => ({
    id: 'c1', name: 'Dessir', category: 'main', tags: [], books: [], prompts: [], content: '',
    created: new Date(), modified: new Date(), relativePath: 'dessir/dessir.md', filePath: '/vault/characters/dessir/dessir.md', ...over,
  });

  beforeEach(() => {
    files = new Map();
    electron = jasmine.createSpyObj<ElectronService>('ElectronService', [
      'fileExists', 'readDirectoryRecursive', 'readFile', 'writeFileAtomic', 'createDirectory', 'moveFile', 'stageForTrash', 'copyFile', 'getImageAsDataUrl',
    ]);
    electron.fileExists.and.callFake(async p => p === root || files.has(p));
    electron.createDirectory.and.resolveTo({ success: true });
    electron.readDirectoryRecursive.and.callFake(async () => ({
      success: true, files: [...files.keys()].filter(p => p.startsWith(`${root}/`)).map(absolutePath => ({ absolutePath, relativePath: absolutePath.slice(root.length + 1) })),
    }));
    electron.readFile.and.callFake(async p => files.has(p) ? { success: true, content: files.get(p)! } : { success: false, error: 'missing' });
    electron.writeFileAtomic.and.callFake(async (p, c) => { files.set(p, c); return { success: true }; });
    electron.moveFile.and.callFake(async (f, t) => { files.set(t, files.get(f)!); files.delete(f); return { success: true }; });

    const project = { path: '/vault', metadata: { settings: {} } } as any;
    const projectService = jasmine.createSpyObj<ProjectService>('ProjectService', ['getCurrentProject', 'getPromptsFolderPath'], { currentProject$: new BehaviorSubject(project) });
    projectService.getCurrentProject.and.returnValue(project);
    projectService.getPromptsFolderPath.and.returnValue(root);
    characters$ = new BehaviorSubject<Character[]>([]);
    characterService = jasmine.createSpyObj<CharacterService>('CharacterService', ['clearLegacyPrompts'], {
      characters$: characters$.asObservable(), lore$: new BehaviorSubject<Character[]>([]).asObservable(), drafts$: new BehaviorSubject<Character[]>([]).asObservable(),
    });
    characterService.clearLegacyPrompts.and.resolveTo();

    TestBed.configureTestingModule({ providers: [
      PromptService,
      { provide: ElectronService, useValue: electron }, { provide: ProjectService, useValue: projectService },
      { provide: CharacterService, useValue: characterService }, { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'warn', 'error']) },
      { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showSuccess', 'showError', 'showWarning']) },
      { provide: UndoDeleteService, useValue: jasmine.createSpyObj('UndoDeleteService', ['register']) },
    ] });
    service = TestBed.inject(PromptService);
  });

  it('sanitizes paths, scans/creates/links/moves prompts, and migrates legacy prompts once (skipping read-only)', async () => {
    expect([sanitizePromptPath('places/Academia'), sanitizePromptPath(' ../secret/ Madre.md '), sanitizePromptPath('a\\b:c*?'), sanitizePromptPath('.hidden/x'), sanitizePromptPath('  /  ')])
      .toEqual(['places/Academia', 'secret/Madre', 'a/bc', 'hidden/x', '']);

    files.set(`${root}/places/Academia.md`, '```prompt\nhall\n```\n');
    await service.ensureLoaded();
    expect(service.getPromptsSnapshot().map(f => [f.relativePath, f.folder])).toEqual([['places/Academia.md', 'places']]);

    const first = await service.createPromptForCharacter({ id: 'c1', name: 'Dessir' });
    const second = await service.createPromptForCharacter({ id: 'c1', name: 'Dessir' });
    expect([first.relativePath, second.relativePath]).toEqual(['characters/Dessir.md', 'characters/Dessir-2.md']);
    await service.setCharacterLink(second.relativePath, 'c1', false);
    expect(service.promptsForCharacter('c1').map(f => f.relativePath)).toEqual(['characters/Dessir.md']);

    const moved = await service.movePrompt((await service.createPrompt('Note')).relativePath, 'places/Note');
    expect(moved.relativePath).toBe('places/Note.md');
    expect(files.has(`${root}/Note.md`)).toBeFalse();

    // Legacy migration: skipped when read-only, deduplicated if interrupted
    TestBed.inject(ProjectService).getCurrentProject()!.readOnly = true;
    await (service as any).migrateLegacyCharacterPrompts([char({ prompts: [{ positive: 'p', negative: '' }] as any })]);
    expect(characterService.clearLegacyPrompts).not.toHaveBeenCalled();
    TestBed.inject(ProjectService).getCurrentProject()!.readOnly = false;

    files.delete(first.filePath); files.delete(second.filePath); await service.forceReload();
    characters$.next([char({ prompts: [{ name: '', positive: '1woman', negative: 'child' }, { name: 'alt', positive: 'shirt', negative: '' }] })]);
    await new Promise(r => setTimeout(r)); await service.ensureLoaded(); await new Promise(r => setTimeout(r));
    expect(parsePromptFile(files.get(`${root}/characters/Dessir.md`)!).sections.length).toBe(2);
    expect(characterService.clearLegacyPrompts).toHaveBeenCalledWith('c1');

    await (service as any).migrateLegacyCharacterPrompts([char({ prompts: [{ name: '', positive: '1woman', negative: '' }] })]);
    expect([...files.keys()].filter(p => p.includes('Dessir'))).toEqual([`${root}/characters/Dessir.md`]);
  });

  it('counts, unlinks, restores (including skipped deleted prompts), and rolls back failed unlink writes', async () => {
    const mara = `${root}/characters/Mara Vell.md`, harbor = `${root}/places/Grey Harbor.md`;
    files.set(mara, '---\ncharacters:\n  - other\n  - mara-vell\n  - third\n---\n```prompt\nmara\n```\n');
    files.set(harbor, '---\ncharacters:\n  - mara-vell\nlocations:\n  - harbor\n  - lighthouse\n---\nnotes\n');

    expect(await service.countLinks('characters', 'mara-vell')).toEqual([
      { id: 'characters/Mara Vell.md', name: 'Mara Vell' }, { id: 'places/Grey Harbor.md', name: 'Grey Harbor' },
    ]);
    const cSnap = await service.removeLinks('characters', 'mara-vell');
    expect(parsePromptFile(files.get(mara)!).characters).toEqual(['other', 'third']);
    expect(await service.restoreLinks(cSnap)).toEqual({ restored: 2, skipped: [] });
    expect(parsePromptFile(files.get(mara)!).characters).toEqual(['other', 'mara-vell', 'third']);

    const lSnap = await service.removeLinks('locations', 'harbor');
    await service.restoreLinks(lSnap);
    expect(parsePromptFile(files.get(harbor)!).locations).toEqual(['harbor', 'lighthouse']);

    // Partial write failure rolls back earlier unlinked file
    electron.writeFileAtomic.and.callFake(async (p, c) => p === harbor ? { success: false, error: 'ro' } : (files.set(p, c), { success: true }));
    await expectAsync(service.removeLinks('characters', 'mara-vell')).toBeRejectedWith(jasmine.objectContaining({ name: 'PromptUnlinkError' }));
    expect(parsePromptFile(files.get(mara)!).characters).toEqual(['other', 'mara-vell', 'third']);

    // Deleted prompt before Undo is reported skipped
    electron.writeFileAtomic.and.callFake(async (p, c) => { files.set(p, c); return { success: true }; });
    const snap2 = await service.removeLinks('characters', 'mara-vell');
    files.delete(harbor); await service.forceReload();
    expect(await service.restoreLinks(snap2)).toEqual({ restored: 1, skipped: [{ kind: 'prompt', id: 'places/Grey Harbor.md', label: 'Grey Harbor' }] });
  });
});
