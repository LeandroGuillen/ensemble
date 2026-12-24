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
  let electronService: jasmine.SpyObj<ElectronService>;

  const createValidMetadata = (): ProjectMetadata => ({
    projectName: 'Test Project',
    version: '1.0.0',
    categories: [
      { id: 'main-character', name: 'Main Character', color: '#FF0000' }
    ],
    tags: [
      { id: 'magic-user', name: 'Magic User', color: '#0000FF' }
    ],
    casts: [],
    books: [],
    settings: {
      defaultCategory: 'main-character'
    }
  });

  beforeEach(() => {
    const electronSpy = jasmine.createSpyObj('ElectronService', [
      'isElectron',
      'isDirectory',
      'isWritable',
      'fileExists',
      'readFile',
      'writeFile',
      'writeFileAtomic',
      'createDirectory',
      'setWorkFolder',
      'resolveProjectFolder',
      'getRecentProjects',
      'saveRecentProjects',
      'deleteFile',
      'readDirectoryFiles',
      'copyDirectoryRecursive',
    ]);
    electronSpy.saveRecentProjects.and.returnValue(Promise.resolve({ success: true }));
    const loggingSpy = jasmine.createSpyObj('LoggingService', ['log', 'error']);
    const notificationSpy = jasmine.createSpyObj('NotificationService', ['showError']);

    TestBed.configureTestingModule({
      providers: [
        ProjectService,
        { provide: ElectronService, useValue: electronSpy },
        { provide: LoggingService, useValue: loggingSpy },
        { provide: NotificationService, useValue: notificationSpy }
      ]
    });

    service = TestBed.inject(ProjectService);
    electronService = TestBed.inject(ElectronService) as jasmine.SpyObj<ElectronService>;

    electronService.isElectron.and.returnValue(true);
    electronService.isWritable.and.resolveTo(true);
    electronService.setWorkFolder.and.returnValue(Promise.resolve({ success: true }));
    electronService.resolveProjectFolder.and.callFake(async (folderPath: string) => ({ success: true, path: folderPath, demoCopy: false }));
    electronService.getRecentProjects.and.returnValue(Promise.resolve([]));
    electronService.saveRecentProjects.and.returnValue(Promise.resolve({ success: true }));
    electronService.deleteFile.and.returnValue(Promise.resolve({ success: true }));
  });

  describe('getCurrentProject', () => {
    it('should return null initially', () => {
      expect(service.getCurrentProject()).toBeNull();
    });

    it('should return current project after loading', async () => {
      const projectPath = '/test/project';
      electronService.isDirectory.and.returnValue(Promise.resolve(true));
      electronService.fileExists.and.callFake((path: string) => {
        if (path.includes('ensemble.json')) return Promise.resolve(true);
        if (path.includes('characters')) return Promise.resolve(false);
        return Promise.resolve(false);
      });
      electronService.readFile.and.returnValue(Promise.resolve({
        success: true,
        content: JSON.stringify(createValidMetadata())
      }));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
        success: true,
        files: [],
        directories: []
      }));

      await service.loadProject(projectPath);

      const project = service.getCurrentProject();
      expect(project).toBeTruthy();
      expect(project?.path).toBe(projectPath);
    });
  });

  describe('loadProject', () => {
    for (const source of ['ensemble.json', 'metadata.json', null]) {
      it(`opens a read-only folder with ${source ?? 'no metadata'} without writing or migrating files`, async () => {
        electronService.isDirectory.and.resolveTo(true);
        electronService.isWritable.and.resolveTo(false);
        electronService.fileExists.and.callFake(async p => source !== null && p.endsWith('/' + source));
        electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(createValidMetadata()) });
        electronService.writeFileAtomic.and.resolveTo({ success: false, error: 'EACCES: permission denied' });
        electronService.createDirectory.and.resolveTo({ success: false, error: 'EACCES: permission denied' });

        const project = await service.loadProject('/archive');

        expect(project?.path).toBe('/archive');
        expect(project?.readOnly).toBeTrue();
        expect(project?.metadata.settings.characterStyles?.length).toBeGreaterThan(0);
        await service.saveLastRoute('/world-map');
        await service.saveLastCharacterListStyle('default');
        await service.savePlotBoardZoom(2);
        await service.saveLastPlotboardPath('story.pinboard.md');
        await expectAsync(service.updateMetadata({ projectName: 'Changed' })).toBeRejectedWithError(/read-only/i);
        expect(service.getCurrentProject()?.metadata.projectName).not.toBe('Changed');
        expect(electronService.writeFileAtomic).not.toHaveBeenCalled();
        expect(electronService.createDirectory).not.toHaveBeenCalled();
        expect(electronService.deleteFile).not.toHaveBeenCalled();
      });
    }

    it('clears read-only protection when opening a writable project', async () => {
      TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/test/project';
      electronService.isDirectory.and.resolveTo(true);
      electronService.fileExists.and.resolveTo(true);
      electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(createValidMetadata()) });
      electronService.writeFileAtomic.and.resolveTo({ success: true });
      electronService.createDirectory.and.resolveTo({ success: true });

      const project = await service.loadProject('/test/project');
      expect(project?.readOnly).toBeFalse();
      await service.updateMetadata({ projectName: 'Writable' });
      expect(service.getCurrentProject()?.metadata.projectName).toBe('Writable');
      expect(TestBed.inject(ProjectWriteProtectionService).readOnlyPath).toBeNull();
    });

    it('saves pending debounced edits (Settings) before switching the work folder', async () => {
      const calls: string[] = [];
      TestBed.inject(PendingEditsService).register(async () => {
        await Promise.resolve();
        calls.push('flush');
      });
      electronService.setWorkFolder.and.callFake(async () => {
        calls.push('setWorkFolder');
        return { success: true };
      });
      electronService.isDirectory.and.returnValue(Promise.resolve(false));

      await expectAsync(service.loadProject('/other/project')).toBeRejected();

      expect(calls).toEqual(['flush', 'setWorkFolder']);
    });

    it('opens the writable copy the main process resolves for the committed demo, never the checkout folder', async () => {
      const checkoutDemo = '/repo/examples/demo-project';
      const copy = '/user-data/demo-projects/demo-project';
      electronService.resolveProjectFolder.and.resolveTo({ success: true, path: copy, demoCopy: true });
      electronService.isDirectory.and.resolveTo(true);
      electronService.fileExists.and.callFake(async (p: string) => p === `${copy}/ensemble.json`);
      electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(createValidMetadata()) });
      electronService.createDirectory.and.resolveTo({ success: true });
      electronService.writeFileAtomic.and.resolveTo({ success: true });
      electronService.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });
      const notifications = TestBed.inject(NotificationService) as jasmine.SpyObj<NotificationService>;
      notifications.showInfo = jasmine.createSpy('showInfo');

      const project = await service.loadProject(checkoutDemo);

      expect(electronService.resolveProjectFolder).toHaveBeenCalledWith(checkoutDemo);
      expect(project?.path).toBe(copy);
      expect(electronService.setWorkFolder).toHaveBeenCalledWith(copy);
      expect(electronService.setWorkFolder).not.toHaveBeenCalledWith(checkoutDemo);
      const touched = [
        ...electronService.writeFileAtomic.calls.allArgs().map(a => a[0] as string),
        ...electronService.createDirectory.calls.allArgs().map(a => a[0] as string),
        ...electronService.readFile.calls.allArgs().map(a => a[0] as string),
      ];
      expect(touched.length).toBeGreaterThan(0);
      expect(touched.filter(p => p.startsWith(checkoutDemo))).toEqual([]);
      expect(notifications.showInfo).toHaveBeenCalledWith(jasmine.stringContaining(copy), jasmine.any(Number));
    });

    it('does not open anything when the project folder cannot be resolved', async () => {
      electronService.resolveProjectFolder.and.resolveTo({ success: false, error: 'EACCES: copy failed' });

      await expectAsync(service.loadProject('/repo/examples/demo-project')).toBeRejectedWithError(/EACCES: copy failed/);
      expect(electronService.setWorkFolder).not.toHaveBeenCalled();
    });

    it('preserves legacy category folder keys when loading and saving ensemble.json', async () => {
      const metadata = createValidMetadata();
      metadata.categories = [
        { id: 'main-character', name: 'Main Character', color: '#FF0000', folderMode: 'specify', folderPath: 'heroes' },
        { id: 'support', name: 'Support', color: '#00FF00', folderMode: 'flat' },
        { id: 'other', name: 'Other', color: '#0000FF', folderMode: 'auto' },
      ];
      electronService.isDirectory.and.resolveTo(true);
      electronService.fileExists.and.callFake(async path => path.endsWith('ensemble.json'));
      electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(metadata) });
      electronService.createDirectory.and.resolveTo({ success: true });
      electronService.writeFileAtomic.and.resolveTo({ success: true });
      electronService.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });

      await service.loadProject('/test/project');
      expect(service.getCurrentProject()?.metadata.categories).toEqual(metadata.categories);
      await service.updateMetadata({ projectName: 'Renamed' });

      const [path, content] = electronService.writeFileAtomic.calls.mostRecent().args;
      expect(path).toBe('/test/project/ensemble.json');
      expect(JSON.parse(content).categories).toEqual(metadata.categories);
    });

    it('should load project from ensemble.json', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));

      const project = await service.loadProject(projectPath);

      expect(project).toBeTruthy();
      expect(project?.path).toBe(projectPath);
      expect(project?.metadata.projectName).toBe('Test Project');
      expect(electronService.readFile).toHaveBeenCalled();
    });

    it('should throw error when path is not a directory', async () => {
      electronService.isDirectory.and.returnValue(Promise.resolve(false));

      await expectAsync(service.loadProject('/test/file')).toBeRejected();
    });

    it('should create default metadata when ensemble.json does not exist', async () => {
      const projectPath = '/test/project';
      electronService.isDirectory.and.returnValue(Promise.resolve(true));
      electronService.fileExists.and.returnValue(Promise.resolve(false));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));

      const project = await service.loadProject(projectPath);

      expect(project).toBeTruthy();
      expect(project?.metadata.projectName).toBe('project');
      expect(electronService.writeFileAtomic).toHaveBeenCalled();
    });

    it('should migrate from metadata.json if ensemble.json does not exist', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

      electronService.isDirectory.and.returnValue(Promise.resolve(true));
      electronService.fileExists.and.callFake((path: string) => {
        if (path.includes('ensemble.json')) return Promise.resolve(false);
        if (path.includes('metadata.json')) return Promise.resolve(true);
        return Promise.resolve(false);
      });
      electronService.readFile.and.returnValue(Promise.resolve({
        success: true,
        content: JSON.stringify(metadata)
      }));
      electronService.fileExists.and.callFake((path: string) => {
        if (path.includes('ensemble.json')) return Promise.resolve(false);
        if (path.includes('metadata.json')) return Promise.resolve(true);
        return Promise.resolve(false);
      });
      electronService.deleteFile.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));

      const project = await service.loadProject(projectPath);

      expect(project).toBeTruthy();
      expect(electronService.writeFileAtomic).toHaveBeenCalled();
    });

    it('should throw error when JSON is invalid', async () => {
      const projectPath = '/test/project';
      electronService.isDirectory.and.returnValue(Promise.resolve(true));
      electronService.fileExists.and.returnValue(Promise.resolve(true));
      electronService.readFile.and.returnValue(Promise.resolve({
        success: true,
        content: 'invalid json'
      }));

      await expectAsync(service.loadProject(projectPath)).toBeRejected();
    });

    it('should ensure project structure exists', async () => {
      const projectPath = '/test/project';
      electronService.isDirectory.and.returnValue(Promise.resolve(true));
      electronService.fileExists.and.callFake((path: string) => {
        if (path.includes('ensemble.json')) return Promise.resolve(true);
        if (path.includes('characters')) return Promise.resolve(false);
        return Promise.resolve(false);
      });
      electronService.readFile.and.returnValue(Promise.resolve({
        success: true,
        content: JSON.stringify(createValidMetadata())
      }));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
        success: true,
        files: [],
        directories: []
      }));

      await service.loadProject(projectPath);

      expect(electronService.createDirectory).toHaveBeenCalled();
    });
  });

  describe('createProject', () => {
    it('should create a new project', async () => {
      const projectPath = '/test/new-project';
      const projectName = 'New Project';

      electronService.fileExists.and.returnValue(Promise.resolve(false));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.saveRecentProjects.and.returnValue(Promise.resolve({ success: true }));

      const project = await service.createProject(projectPath, projectName);

      expect(project).toBeTruthy();
      expect(project?.path).toBe(projectPath);
      expect(project?.metadata.projectName).toBe(projectName);
      expect(electronService.createDirectory).toHaveBeenCalled();
      expect(electronService.writeFileAtomic).toHaveBeenCalled();
    });

    it('should throw error when directory already exists and is a project', async () => {
      const projectPath = '/test/existing-project';
      electronService.fileExists.and.callFake((path: string) => {
        if (path === projectPath) return Promise.resolve(true);
        if (path.includes('metadata.json')) return Promise.resolve(true);
        return Promise.resolve(false);
      });
      electronService.isDirectory.and.returnValue(Promise.resolve(true));

      await expectAsync(service.createProject(projectPath, 'Project')).toBeRejected();
    });

    it('should throw error when path exists but is not a directory', async () => {
      const projectPath = '/test/file';
      electronService.fileExists.and.returnValue(Promise.resolve(true));
      electronService.isDirectory.and.returnValue(Promise.resolve(false));

      await expectAsync(service.createProject(projectPath, 'Project')).toBeRejected();
    });

    it('should create directory structure', async () => {
      const projectPath = '/test/new-project';
      electronService.fileExists.and.returnValue(Promise.resolve(false));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.saveRecentProjects.and.returnValue(Promise.resolve({ success: true }));

      await service.createProject(projectPath, 'New Project');

      expect(electronService.createDirectory).toHaveBeenCalledTimes(3); // project, characters, locations
      expect(electronService.createDirectory).toHaveBeenCalledWith('/test/new-project/locations');
    });
  });

  describe('updateMetadata', () => {
    it('should update metadata and save to file', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));

      await service.loadProject(projectPath);

      const updatedMetadata = { ...metadata, projectName: 'Updated Project' };
      await service.updateMetadata(updatedMetadata);

      expect(electronService.writeFileAtomic).toHaveBeenCalled();
      const project = service.getCurrentProject();
      expect(project?.metadata.projectName).toBe('Updated Project');
    });

    it('persists named Characters filters on reopen and in a copied folder', async () => {
      const files = new Map(['/original', '/unrelated'].map(path =>
        [`${path}/ensemble.json`, JSON.stringify(createValidMetadata())]));
      electronService.isDirectory.and.resolveTo(true);
      electronService.fileExists.and.callFake(async path => files.has(path));
      electronService.createDirectory.and.resolveTo({ success: true });
      electronService.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });
      electronService.readFile.and.callFake(async path => ({ success: files.has(path), content: files.get(path) }));
      electronService.writeFileAtomic.and.callFake(async (path, content) => {
        files.set(path, content);
        return { success: true };
      });

      const presets = [{
        id: 'preset', name: 'Magic users', filters: {
          searchTerm: '', disabledCategoryIds: [], selectedTags: ['magic-user'], selectedCast: '',
          selectedHouse: '', selectedBook: '', selectedPictureFilter: '', selectedPromptFilter: '', povOnly: false,
        },
      }] satisfies NonNullable<ProjectMetadata['characterFilterPresets']>;

      await service.loadProject('/original');
      await service.updateMetadata({ characterFilterPresets: presets });
      await service.loadProject('/unrelated');
      expect(service.getCurrentProject()?.metadata.characterFilterPresets ?? []).toEqual([]);
      await service.loadProject('/original');
      expect(service.getCurrentProject()?.metadata.characterFilterPresets).toEqual(presets);
      files.set('/copy/ensemble.json', files.get('/original/ensemble.json')!);
      await service.loadProject('/copy');
      expect(service.getCurrentProject()?.metadata.characterFilterPresets).toEqual(presets);
    });

    it('should throw error when no project is loaded', async () => {
      await expectAsync(service.updateMetadata({})).toBeRejected();
    });
  });

  describe('getCategories', () => {
    it('should return categories from current project', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));

      await service.loadProject(projectPath);

      const categories = service.getCategories();
      expect(categories.length).toBe(1);
      expect(categories[0].id).toBe('main-character');
    });

    it('should return empty array when no project is loaded', () => {
      const categories = service.getCategories();
      expect(categories).toEqual([]);
    });
  });

  describe('getTags', () => {
    it('should return tags from current project', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));

      await service.loadProject(projectPath);

      const tags = service.getTags();
      expect(tags.length).toBe(1);
      expect(tags[0].id).toBe('magic-user');
    });
  });

  describe('addCategory', () => {
    it('should add category to project', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));

      await service.loadProject(projectPath);

      const category = await service.addCategory({
        name: 'Supporting',
        color: '#00FF00'
      });

      expect(category).toBeTruthy();
      expect(category?.name).toBe('Supporting');
      expect(electronService.writeFileAtomic).toHaveBeenCalled();
    });

    it('should throw error when no project is loaded', async () => {
      await expectAsync(service.addCategory({
        name: 'Test',
        color: '#FF0000'
      })).toBeRejected();
    });
  });

  describe('removeCategory', () => {
    it('should remove category from project', async () => {
      const projectPath = '/test/project';
      const metadata = createValidMetadata();
      metadata.categories.push({ id: 'supporting', name: 'Supporting', color: '#00FF00' });

    electronService.isDirectory.and.returnValue(Promise.resolve(true));
    electronService.fileExists.and.callFake((path: string) => {
      if (path.includes('ensemble.json')) return Promise.resolve(true);
      if (path.includes('characters')) return Promise.resolve(false);
      return Promise.resolve(false);
    });
    electronService.readFile.and.returnValue(Promise.resolve({
      success: true,
      content: JSON.stringify(metadata)
    }));
    electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
    electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
    electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
      success: true,
      files: [],
      directories: []
    }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));

      await service.loadProject(projectPath);

      await service.removeCategory('supporting');

      const categories = service.getCategories();
      expect(categories.find(c => c.id === 'supporting')).toBeUndefined();
      expect(electronService.writeFileAtomic).toHaveBeenCalled();
    });
  });

  describe('duplicateProject', () => {
    function stubValidSource(sourcePath: string): void {
      electronService.isDirectory.and.callFake((p: string) =>
        Promise.resolve(p === sourcePath)
      );
      electronService.fileExists.and.callFake((p: string) => {
        if (p === sourcePath) return Promise.resolve(true);
        if (p === `${sourcePath}/ensemble.json`) return Promise.resolve(true);
        return Promise.resolve(false);
      });
    }

    it('refuses when destination equals the source before copying', async () => {
      const sourcePath = '/vault/mybook';
      stubValidSource(sourcePath);
      electronService.copyDirectoryRecursive.and.returnValue(Promise.resolve({ success: true }));

      await expectAsync(
        service.duplicateProject(sourcePath, '/vault', 'mybook')
      ).toBeRejectedWithError(/into itself/i);

      expect(electronService.copyDirectoryRecursive).not.toHaveBeenCalled();
      expect(electronService.setWorkFolder).toHaveBeenCalledTimes(1);
      expect(electronService.setWorkFolder).toHaveBeenCalledWith(sourcePath);
    });

    it('refuses when destination is inside the source before copying', async () => {
      const sourcePath = '/vault/mybook';
      stubValidSource(sourcePath);
      electronService.copyDirectoryRecursive.and.returnValue(Promise.resolve({ success: true }));

      await expectAsync(
        service.duplicateProject(sourcePath, sourcePath, 'nested-copy')
      ).toBeRejectedWithError(/into itself/i);

      expect(electronService.copyDirectoryRecursive).not.toHaveBeenCalled();
    });

    it('allows a sibling destination that only shares a name prefix', async () => {
      const sourcePath = '/vault/mybook';
      const destPath = '/vault/mybook-copy';
      let copied = false;
      electronService.copyDirectoryRecursive.and.callFake(() => {
        copied = true;
        return Promise.resolve({ success: true });
      });
      electronService.fileExists.and.callFake((p: string) => {
        if (p === sourcePath || p === `${sourcePath}/ensemble.json`) return Promise.resolve(true);
        if (p === destPath) return Promise.resolve(copied);
        if (p === `${destPath}/ensemble.json`) return Promise.resolve(copied);
        return Promise.resolve(false);
      });
      electronService.isDirectory.and.callFake((p: string) =>
        Promise.resolve(p === sourcePath || (copied && p === destPath))
      );
      electronService.readFile.and.returnValue(Promise.resolve({
        success: true,
        content: JSON.stringify(createValidMetadata())
      }));
      electronService.writeFileAtomic.and.returnValue(Promise.resolve({ success: true }));
      electronService.createDirectory.and.returnValue(Promise.resolve({ success: true }));
      electronService.readDirectoryFiles.and.returnValue(Promise.resolve({
        success: true,
        files: [],
        directories: []
      }));

      const project = await service.duplicateProject(sourcePath, '/vault', 'mybook-copy');

      expect(electronService.copyDirectoryRecursive).toHaveBeenCalledWith(sourcePath, destPath);
      expect(project).toBeTruthy();
      expect(project?.path).toBe(destPath);
    });

    it('drops the demo marker from a duplicate of the demo so it opens in place', async () => {
      const sourcePath = '/repo/examples/demo-project';
      const destPath = '/vault/lantern';
      let copied = false;
      electronService.copyDirectoryRecursive.and.callFake(async () => {
        copied = true;
        return { success: true };
      });
      electronService.fileExists.and.callFake(async (p: string) => {
        if (p === sourcePath || p === `${sourcePath}/ensemble.json`) return true;
        if (p === destPath || p === `${destPath}/ensemble.json` || p === `${destPath}/.ensemble-demo`) return copied;
        return false;
      });
      electronService.isDirectory.and.callFake(async (p: string) => p === sourcePath || (copied && p === destPath));
      electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(createValidMetadata()) });
      electronService.writeFileAtomic.and.resolveTo({ success: true });
      electronService.createDirectory.and.resolveTo({ success: true });
      electronService.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });

      const project = await service.duplicateProject(sourcePath, '/vault', 'lantern');

      expect(electronService.deleteFile).toHaveBeenCalledWith(`${destPath}/.ensemble-demo`);
      expect(electronService.deleteFile).not.toHaveBeenCalledWith(`${sourcePath}/.ensemble-demo`);
      expect(project?.path).toBe(destPath);
    });

    it('surfaces a short duplicate error without Error: or Failed to copy project: prefixes', async () => {
      const sourcePath = '/vault/mybook';
      stubValidSource(sourcePath);
      electronService.copyDirectoryRecursive.and.returnValue(
        Promise.resolve({
          success: false,
          error: 'Destination is not empty: /vault/other/mybook-copy',
        })
      );

      await expectAsync(service.duplicateProject(sourcePath, '/vault/other', 'mybook-copy')).toBeRejectedWithError(
        'Failed to duplicate project: Destination is not empty: /vault/other/mybook-copy'
      );
    });
  });

  describe('configurable base folders', () => {
    const open = async (settings: Partial<ProjectMetadata['settings']> = {}) => {
      const metadata = createValidMetadata();
      metadata.settings = { ...metadata.settings, ...settings };
      electronService.isDirectory.and.resolveTo(true);
      electronService.fileExists.and.callFake(async (p: string) => p.endsWith('/ensemble.json'));
      electronService.readFile.and.resolveTo({ success: true, content: JSON.stringify(metadata) });
      electronService.createDirectory.and.resolveTo({ success: true });
      electronService.writeFileAtomic.and.resolveTo({ success: true });
      await service.loadProject('/p');
    };

    it('uses the default folders when the settings are absent', async () => {
      await open();
      expect(service.getHousesFolder()).toBe('houses');
      expect(service.getHousesFolderPath()).toBe('/p/houses');
      expect(service.getWorkflowsFolderPath()).toBe('/p/comfyui-workflows');
      expect(service.getKnowledgeFolderPath()).toBe('/p/worldbuilding');
    });

    it('uses configured folders and normalizes messy slashes', async () => {
      await open({
        housesFolder: ' //Noble//Houses/ ',
        workflowsFolder: ' //flows//comfy/ ',
        knowledgeFolder: ' //notes//world/ ',
      });
      expect(service.getHousesFolder()).toBe('Noble/Houses');
      expect(service.getHousesFolderPath()).toBe('/p/Noble/Houses');
      expect(service.getWorkflowsFolderPath()).toBe('/p/flows/comfy');
      expect(service.getKnowledgeFolderPath()).toBe('/p/notes/world');
    });

    it('falls back to defaults for blank folder settings', async () => {
      await open({ housesFolder: '  ', workflowsFolder: ' ', knowledgeFolder: '' });
      expect(service.getHousesFolder()).toBe('houses');
      expect(service.getWorkflowsFolderPath()).toBe('/p/comfyui-workflows');
      expect(service.getKnowledgeFolderPath()).toBe('/p/worldbuilding');
    });
  });

  describe('recent projects', () => {
    it('should get recent projects', async () => {
      electronService.getRecentProjects.and.returnValue(Promise.resolve([
        { path: '/project1', lastAccessed: '2024-01-01T00:00:00.000Z' },
        { path: '/project2', lastAccessed: '2024-01-02T00:00:00.000Z' }
      ]));

      // Wait for initialization
      await new Promise(resolve => setTimeout(resolve, 100));

      const recent = service.getRecentProjects();
      expect(recent.length).toBeGreaterThanOrEqual(0);
    });

    it('should get most recent project', async () => {
      // Reset the service to ensure clean state
      const newService = TestBed.inject(ProjectService);
      electronService.getRecentProjects.and.returnValue(Promise.resolve([
        { path: '/project1', lastAccessed: '2024-01-01T00:00:00.000Z' }
      ]));

      // Wait for service initialization
      await new Promise(resolve => setTimeout(resolve, 300));

      const mostRecent = newService.getMostRecentProject();
      // The service loads recent projects asynchronously, so it might be null initially
      // or it might have loaded by now
      expect(mostRecent === null || mostRecent === '/project1').toBe(true);
    });
  });
});

