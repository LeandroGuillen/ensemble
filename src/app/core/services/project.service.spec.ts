import { TestBed } from '@angular/core/testing';
import { ProjectService } from './project.service';
import { ElectronService } from './electron.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ProjectWriteProtectionService } from './project-write-protection.service';
import { PendingEditsService } from './pending-edits.service';
import { ProjectMetadata } from '../interfaces/project.interface';

describe('ProjectService', () => {
  let service: ProjectService;
  let electron: jasmine.SpyObj<ElectronService>;
  let notifications: jasmine.SpyObj<NotificationService>;

  const createMeta = (over: Partial<ProjectMetadata> = {}): ProjectMetadata => ({
    projectName: 'Test Project',
    version: '1.0.0',
    categories: [{ id: 'main-character', name: 'Main Character', color: '#FF0000' }],
    tags: [{ id: 'magic-user', name: 'Magic User', color: '#0000FF' }],
    casts: [],
    books: [],
    settings: { defaultCategory: 'main-character' },
    ...over,
  });

  function stubProjectOnDisk(projectPath = '/test/project', meta: ProjectMetadata = createMeta(), file: 'ensemble.json' | 'metadata.json' | null = 'ensemble.json') {
    electron.isDirectory.and.resolveTo(true);
    electron.fileExists.and.callFake(async p => file !== null && p === `${projectPath}/${file}`);
    electron.readFile.and.resolveTo({ success: true, content: JSON.stringify(meta) });
    electron.createDirectory.and.resolveTo({ success: true });
    electron.writeFileAtomic.and.resolveTo({ success: true });
    electron.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });
  }

  beforeEach(() => {
    electron = jasmine.createSpyObj('ElectronService', [
      'isElectron', 'isDirectory', 'isWritable', 'fileExists', 'readFile', 'writeFile',
      'writeFileAtomic', 'createDirectory', 'setWorkFolder', 'resolveProjectFolder',
      'getRecentProjects', 'saveRecentProjects', 'deleteFile', 'readDirectoryFiles', 'copyDirectoryRecursive',
    ]);
    electron.isElectron.and.returnValue(true);
    electron.isWritable.and.resolveTo(true);
    electron.setWorkFolder.and.resolveTo({ success: true });
    electron.resolveProjectFolder.and.callFake(async folderPath => ({ success: true, path: folderPath, demoCopy: false }));
    electron.getRecentProjects.and.resolveTo([]);
    electron.saveRecentProjects.and.resolveTo({ success: true });
    electron.deleteFile.and.resolveTo({ success: true });
    notifications = jasmine.createSpyObj('NotificationService', ['showError', 'showInfo']);

    TestBed.configureTestingModule({
      providers: [
        ProjectService,
        { provide: ElectronService, useValue: electron },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error']) },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    service = TestBed.inject(ProjectService);
  });

  describe('loadProject', () => {
    it('loads ensemble.json, preserves legacy category folder keys on save, and ensures directories', async () => {
      expect(service.getCurrentProject()).toBeNull();
      const meta = createMeta({
        categories: [
          { id: 'main-character', name: 'Main Character', color: '#F00', folderMode: 'specify', folderPath: 'heroes' },
          { id: 'support', name: 'Support', color: '#0F0', folderMode: 'flat' },
          { id: 'other', name: 'Other', color: '#00F', folderMode: 'auto' },
        ],
      });
      stubProjectOnDisk('/test/project', meta);

      const project = await service.loadProject('/test/project');
      expect(project?.path).toBe('/test/project');
      expect(service.getCurrentProject()?.metadata.categories).toEqual(meta.categories);
      expect(electron.createDirectory).toHaveBeenCalled();

      await service.updateMetadata({ projectName: 'Renamed' });
      const [savedPath, content] = electron.writeFileAtomic.calls.mostRecent().args;
      expect(savedPath).toBe('/test/project/ensemble.json');
      expect(JSON.parse(content).categories).toEqual(meta.categories);
    });

    it('creates default metadata when missing, migrates from metadata.json, and rejects non-dirs or bad JSON', async () => {
      stubProjectOnDisk('/test/project', createMeta(), null);
      const created = await service.loadProject('/test/project');
      expect(created?.metadata.projectName).toBe('project');
      expect(electron.writeFileAtomic).toHaveBeenCalled();

      electron.writeFileAtomic.calls.reset();
      stubProjectOnDisk('/test/project', createMeta(), 'metadata.json');
      const migrated = await service.loadProject('/test/project');
      expect(migrated?.metadata.projectName).toBe('Test Project');
      expect(electron.writeFileAtomic).toHaveBeenCalled();

      electron.isDirectory.and.resolveTo(false);
      await expectAsync(service.loadProject('/test/file')).toBeRejected();

      electron.isDirectory.and.resolveTo(true);
      electron.fileExists.and.resolveTo(true);
      electron.readFile.and.resolveTo({ success: true, content: 'invalid json' });
      await expectAsync(service.loadProject('/test/project')).toBeRejected();
    });

    it('flushes PendingEditsService before switching work folder', async () => {
      const calls: string[] = [];
      TestBed.inject(PendingEditsService).register(async () => { await Promise.resolve(); calls.push('flush'); });
      electron.setWorkFolder.and.callFake(async () => { calls.push('setWorkFolder'); return { success: true }; });
      electron.isDirectory.and.resolveTo(false);

      await expectAsync(service.loadProject('/other/project')).toBeRejected();
      expect(calls).toEqual(['flush', 'setWorkFolder']);
    });

    it('opens read-only folders (ensemble.json, metadata.json, or empty) without writing, and clears protection on writable load', async () => {
      for (const source of ['ensemble.json', 'metadata.json', null] as const) {
        electron.writeFileAtomic.calls.reset();
        electron.createDirectory.calls.reset();
        electron.deleteFile.calls.reset();
        electron.isDirectory.and.resolveTo(true);
        electron.isWritable.and.resolveTo(false);
        electron.fileExists.and.callFake(async p => source !== null && p.endsWith('/' + source));
        electron.readFile.and.resolveTo({ success: true, content: JSON.stringify(createMeta()) });
        electron.writeFileAtomic.and.resolveTo({ success: false, error: 'EACCES' });
        electron.createDirectory.and.resolveTo({ success: false, error: 'EACCES' });

        const project = await service.loadProject('/archive');
        expect(project?.readOnly).toBeTrue();
        expect(project?.metadata.settings.characterStyles?.length).toBeGreaterThan(0);
        await service.saveLastRoute('/world-map');
        await service.saveLastCharacterListStyle('default');
        await service.savePlotBoardZoom(2);
        await service.saveLastPlotboardPath('story.pinboard.md');
        await expectAsync(service.updateMetadata({ projectName: 'Changed' })).toBeRejectedWithError(/read-only/i);
        expect(electron.writeFileAtomic).not.toHaveBeenCalled();
        expect(electron.createDirectory).not.toHaveBeenCalled();
        expect(electron.deleteFile).not.toHaveBeenCalled();
      }

      // Opening a writable project clears read-only protection.
      electron.isWritable.and.resolveTo(true);
      TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/test/project';
      stubProjectOnDisk('/test/project');
      const writable = await service.loadProject('/test/project');
      expect(writable?.readOnly).toBeFalse();
      await service.updateMetadata({ projectName: 'Writable' });
      expect(service.getCurrentProject()?.metadata.projectName).toBe('Writable');
      expect(TestBed.inject(ProjectWriteProtectionService).readOnlyPath).toBeNull();
    });

    it('opens the resolved writable copy for committed demo projects and aborts if resolution fails', async () => {
      const checkoutDemo = '/repo/examples/demo-project';
      const copy = '/user-data/demo-projects/demo-project';
      electron.resolveProjectFolder.and.resolveTo({ success: true, path: copy, demoCopy: true });
      stubProjectOnDisk(copy);

      const project = await service.loadProject(checkoutDemo);
      expect(electron.resolveProjectFolder).toHaveBeenCalledWith(checkoutDemo);
      expect(project?.path).toBe(copy);
      expect(electron.setWorkFolder).toHaveBeenCalledWith(copy);
      const touched = [
        ...electron.writeFileAtomic.calls.allArgs().map(a => a[0] as string),
        ...electron.createDirectory.calls.allArgs().map(a => a[0] as string),
        ...electron.readFile.calls.allArgs().map(a => a[0] as string),
      ];
      expect(touched.length).toBeGreaterThan(0);
      expect(touched.filter(p => p.startsWith(checkoutDemo))).toEqual([]);
      expect(notifications.showInfo).toHaveBeenCalledWith(jasmine.stringContaining(copy), jasmine.any(Number));

      electron.setWorkFolder.calls.reset();
      electron.resolveProjectFolder.and.resolveTo({ success: false, error: 'EACCES: copy failed' });
      await expectAsync(service.loadProject(checkoutDemo)).toBeRejectedWithError(/EACCES: copy failed/);
      expect(electron.setWorkFolder).not.toHaveBeenCalled();
    });
  });

  it('createProject creates the 3 base folders and rejects existing projects or files', async () => {
    electron.fileExists.and.resolveTo(false);
    electron.createDirectory.and.resolveTo({ success: true });
    electron.writeFileAtomic.and.resolveTo({ success: true });

    const created = await service.createProject('/test/new-project', 'New Project');
    expect(created?.path).toBe('/test/new-project');
    expect(created?.metadata.projectName).toBe('New Project');
    expect(electron.createDirectory).toHaveBeenCalledTimes(3);
    expect(electron.createDirectory).toHaveBeenCalledWith('/test/new-project/locations');

    electron.fileExists.and.callFake(async p => p === '/test/existing' || p.includes('metadata.json'));
    electron.isDirectory.and.resolveTo(true);
    await expectAsync(service.createProject('/test/existing', 'P')).toBeRejected();

    electron.fileExists.and.resolveTo(true);
    electron.isDirectory.and.resolveTo(false);
    await expectAsync(service.createProject('/test/file', 'P')).toBeRejected();
  });

  it('manages metadata, filter presets across projects/copies, and category/tag accessors', async () => {
    expect(service.getCategories()).toEqual([]);
    await expectAsync(service.updateMetadata({})).toBeRejected();
    await expectAsync(service.addCategory({ name: 'Test', color: '#F00' })).toBeRejected();

    const files = new Map(['/original', '/unrelated'].map(p => [`${p}/ensemble.json`, JSON.stringify(createMeta())]));
    electron.isDirectory.and.resolveTo(true);
    electron.fileExists.and.callFake(async p => files.has(p));
    electron.createDirectory.and.resolveTo({ success: true });
    electron.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });
    electron.readFile.and.callFake(async p => ({ success: files.has(p), content: files.get(p) }));
    electron.writeFileAtomic.and.callFake(async (p, content) => { files.set(p, content); return { success: true }; });

    await service.loadProject('/original');
    expect(service.getCategories().map(c => c.id)).toEqual(['main-character']);
    expect(service.getTags().map(t => t.id)).toEqual(['magic-user']);

    const added = await service.addCategory({ name: 'Supporting', color: '#0F0' });
    expect(added?.name).toBe('Supporting');
    await service.removeCategory(added!.id);
    expect(service.getCategories().find(c => c.id === added!.id)).toBeUndefined();

    const presets = [{
      id: 'preset', name: 'Magic users', filters: {
        searchTerm: '', disabledCategoryIds: [], selectedTags: ['magic-user'], selectedCast: '',
        selectedHouse: '', selectedBook: '', selectedPictureFilter: '', selectedPromptFilter: '', povOnly: false,
      },
    }] satisfies NonNullable<ProjectMetadata['characterFilterPresets']>;
    await service.updateMetadata({ characterFilterPresets: presets });

    await service.loadProject('/unrelated');
    expect(service.getCurrentProject()?.metadata.characterFilterPresets ?? []).toEqual([]);
    await service.loadProject('/original');
    expect(service.getCurrentProject()?.metadata.characterFilterPresets).toEqual(presets);
    files.set('/copy/ensemble.json', files.get('/original/ensemble.json')!);
    await service.loadProject('/copy');
    expect(service.getCurrentProject()?.metadata.characterFilterPresets).toEqual(presets);
  });

  describe('duplicateProject', () => {
    const stubSource = (src: string) => {
      electron.isDirectory.and.callFake(async p => p === src);
      electron.fileExists.and.callFake(async p => p === src || p === `${src}/ensemble.json`);
    };

    it('refuses copying into itself or a nested subfolder and surfaces short copy errors', async () => {
      const src = '/vault/mybook';
      stubSource(src);
      electron.copyDirectoryRecursive.and.resolveTo({ success: true });

      await expectAsync(service.duplicateProject(src, '/vault', 'mybook')).toBeRejectedWithError(/into itself/i);
      await expectAsync(service.duplicateProject(src, src, 'nested-copy')).toBeRejectedWithError(/into itself/i);
      expect(electron.copyDirectoryRecursive).not.toHaveBeenCalled();

      electron.copyDirectoryRecursive.and.resolveTo({ success: false, error: 'Destination is not empty: /vault/other/copy' });
      await expectAsync(service.duplicateProject(src, '/vault/other', 'copy')).toBeRejectedWithError(
        'Failed to duplicate project: Destination is not empty: /vault/other/copy'
      );
    });

    it('allows prefix-sharing siblings and drops .ensemble-demo only from the duplicate', async () => {
      const src = '/vault/mybook';
      const dest = '/vault/mybook-copy';
      let copied = false;
      electron.copyDirectoryRecursive.and.callFake(async () => { copied = true; return { success: true }; });
      electron.fileExists.and.callFake(async p =>
        p === src || p === `${src}/ensemble.json` || (copied && (p === dest || p === `${dest}/ensemble.json` || p === `${dest}/.ensemble-demo`))
      );
      electron.isDirectory.and.callFake(async p => p === src || (copied && p === dest));
      electron.readFile.and.resolveTo({ success: true, content: JSON.stringify(createMeta()) });
      electron.writeFileAtomic.and.resolveTo({ success: true });
      electron.createDirectory.and.resolveTo({ success: true });
      electron.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });

      const project = await service.duplicateProject(src, '/vault', 'mybook-copy');
      expect(electron.copyDirectoryRecursive).toHaveBeenCalledWith(src, dest);
      expect(electron.deleteFile).toHaveBeenCalledWith(`${dest}/.ensemble-demo`);
      expect(electron.deleteFile).not.toHaveBeenCalledWith(`${src}/.ensemble-demo`);
      expect(project?.path).toBe(dest);
    });
  });

  it('resolves default, normalized custom, and blank fallback base folders', async () => {
    const open = async (settings: Partial<ProjectMetadata['settings']> = {}) => {
      const meta = createMeta();
      meta.settings = { ...meta.settings, ...settings };
      stubProjectOnDisk('/p', meta);
      await service.loadProject('/p');
    };

    await open();
    expect([service.getHousesFolder(), service.getHousesFolderPath(), service.getWorkflowsFolderPath(), service.getKnowledgeFolderPath()])
      .toEqual(['houses', '/p/houses', '/p/comfyui-workflows', '/p/worldbuilding']);

    await open({ housesFolder: ' //Noble//Houses/ ', workflowsFolder: ' //flows//comfy/ ', knowledgeFolder: ' //notes//world/ ' });
    expect([service.getHousesFolder(), service.getHousesFolderPath(), service.getWorkflowsFolderPath(), service.getKnowledgeFolderPath()])
      .toEqual(['Noble/Houses', '/p/Noble/Houses', '/p/flows/comfy', '/p/notes/world']);

    await open({ housesFolder: '  ', workflowsFolder: ' ', knowledgeFolder: '' });
    expect([service.getHousesFolder(), service.getWorkflowsFolderPath(), service.getKnowledgeFolderPath()])
      .toEqual(['houses', '/p/comfyui-workflows', '/p/worldbuilding']);
  });
});
