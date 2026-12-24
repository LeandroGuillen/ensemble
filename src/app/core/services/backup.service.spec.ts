import { TestBed } from '@angular/core/testing';
import { BackupDestinationReadOnlyError, BackupService } from './backup.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';

describe('BackupService', () => {
  let service: BackupService;
  let electron: jasmine.SpyObj<ElectronService>;
  let projectService: jasmine.SpyObj<ProjectService>;
  const makeProject = (settings: Record<string, unknown> = {}, path = '/w/lantern-coast') =>
    ({ path, metadata: { settings: { backup: settings } } }) as any;

  beforeEach(() => {
    electron = jasmine.createSpyObj('ElectronService', [
      'createBackupSnapshot', 'restoreBackupSnapshot', 'listBackupSnapshots', 'pruneBackupSnapshots',
    ]);
    projectService = jasmine.createSpyObj('ProjectService', ['getCurrentProject', 'updateMetadata', 'loadProject']);
    projectService.getCurrentProject.and.returnValue(makeProject());
    projectService.updateMetadata.and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
      ],
    });
    service = TestBed.inject(BackupService);
  });

  it('resolves backup settings/folders and updates metadata', async () => {
    expect(service.backupDir).toBe('/w/lantern-coast/.ensemble-backup/snapshots');
    projectService.getCurrentProject.and.returnValue(makeProject({ keepAutomatic: 3, backupFolder: '/w/backups' }));
    expect(service.settings).toEqual({ keepAutomatic: 3, backupFolder: '/w/backups' });
    expect(service.backupDir).toBe('/w/backups');

    projectService.getCurrentProject.and.returnValue(makeProject({ keepAutomatic: 3 }));
    await service.updateSettings({ backupFolder: '/w/backups' });
    expect((projectService.updateMetadata.calls.mostRecent().args[0] as any).settings.backup)
      .toEqual({ keepAutomatic: 3, backupFolder: '/w/backups' });
  });

  it('creates, lists, prunes, restores snapshots and surfaces read-only/IPC errors', async () => {
    const snap = { path: '/b/a.zip', name: 'a.zip', size: 10, fileCount: 2, createdAt: 'x', automatic: false };
    electron.createBackupSnapshot.and.resolveTo({ success: true, snapshot: snap });
    expect((await service.createSnapshot()).name).toBe('a.zip');
    expect(electron.createBackupSnapshot).toHaveBeenCalledWith('/w/lantern-coast', '/w/lantern-coast/.ensemble-backup/snapshots');

    await service.createSnapshot('/b');
    expect(electron.createBackupSnapshot).toHaveBeenCalledWith('/w/lantern-coast', '/b');
    expect(projectService.updateMetadata).not.toHaveBeenCalled();

    electron.createBackupSnapshot.and.resolveTo({ success: false, error: 'boom' });
    await expectAsync(service.createSnapshot()).toBeRejectedWithError(/boom/);

    electron.createBackupSnapshot.and.resolveTo({ success: false, error: 'read-only', errorCode: 'BACKUP_DESTINATION_READ_ONLY' });
    await expectAsync(service.createSnapshot()).toBeRejectedWithError(BackupDestinationReadOnlyError, 'read-only');

    electron.restoreBackupSnapshot.and.resolveTo({ success: true, folderPath: '/w/x-restored', entryCount: 4, name: 'x-restored' });
    expect((await service.restoreSnapshot('/b/a.zip')).folderPath).toBe('/w/x-restored');
    expect(electron.restoreBackupSnapshot).toHaveBeenCalledWith('/b/a.zip', '/w', undefined);

    electron.listBackupSnapshots.and.resolveTo({ success: true, snapshots: [] });
    await expectAsync(service.listSnapshots()).toBeResolvedTo([]);
    expect(electron.listBackupSnapshots).toHaveBeenCalledWith('/w/lantern-coast/.ensemble-backup/snapshots', '/w/lantern-coast');

    electron.pruneBackupSnapshots.and.resolveTo({ success: true, removed: ['a'], kept: ['b'] });
    expect(await service.prune('/b', 1)).toEqual({ removed: ['a'], kept: ['b'] });
    expect(electron.pruneBackupSnapshots).toHaveBeenCalledWith('/b', 1, '/w/lantern-coast');
  });
});
