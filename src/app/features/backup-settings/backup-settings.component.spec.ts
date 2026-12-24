import { TestBed } from '@angular/core/testing';
import { BackupDestinationReadOnlyError, BackupService } from '../../core/services/backup.service';
import { ElectronService } from '../../core/services/electron.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService, READ_ONLY_PROJECT_MESSAGE } from '../../core/services/project-write-protection.service';
import { BackupSettingsComponent } from './backup-settings.component';

describe('BackupSettingsComponent', () => {
  const snapshot = { path: '/b/snap-1.zip', name: 'snap-1.zip', size: 2048, fileCount: 5, createdAt: '2026-11-01T00:00:00.000Z', automatic: false };

  it('lists/restores snapshots, reports skipped items, and handles read-only projects, destinations, and errors', async () => {
    const backup = jasmine.createSpyObj<BackupService>('BackupService', ['createSnapshot', 'restoreSnapshot', 'listSnapshots', 'prune', 'updateSettings']);
    Object.defineProperties(backup, { settings: { get: () => ({ keepAutomatic: 5 }) }, backupDir: { get: () => '/w/ensemble-backups' } });
    backup.listSnapshots.and.resolveTo([snapshot]);
    backup.createSnapshot.and.resolveTo(snapshot);
    backup.restoreSnapshot.and.resolveTo({ folderPath: '/w/restored', entryCount: 5, name: 'restored' });
    const electron = jasmine.createSpyObj<ElectronService>('ElectronService', ['selectFolder']);
    const notifications = jasmine.createSpyObj<NotificationService>('NotificationService', ['showSuccess', 'showError', 'showWarning']);
    const project = jasmine.createSpyObj<ProjectService>('ProjectService', ['loadProject']);
    project.loadProject.and.resolveTo(null as any);

    await TestBed.configureTestingModule({ imports: [BackupSettingsComponent], providers: [
      { provide: BackupService, useValue: backup }, { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: project }, { provide: NotificationService, useValue: notifications },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(BackupSettingsComponent);
    const root: HTMLElement = fixture.nativeElement;
    const settle = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await new Promise(r => setTimeout(r, 0)); await fixture.whenStable(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
    await settle();

    // Create normal + skipped items + legacy snapshot restore
    root.querySelector<HTMLButtonElement>('.form-section button')!.click();
    await settle();
    expect(root.querySelector('.snapshot-result')?.textContent).toContain('2.0 KB');
    expect(notifications.showSuccess).toHaveBeenCalled();

    backup.createSnapshot.and.resolveTo({ ...snapshot, skipped: [{ path: 'characters/ilse', reason: 'Broken link' }] });
    root.querySelector<HTMLButtonElement>('.form-section button')!.click();
    await settle();
    expect(root.querySelector('.snapshot-result [role="alert"]')?.textContent?.trim()).toBe('1 item skipped');
    expect(notifications.showWarning).toHaveBeenCalled();

    const older = { ...snapshot, path: '/old/legacy.zip', name: 'legacy.zip', legacy: true, legacyProjectName: 'Old Novel' };
    backup.listSnapshots.and.resolveTo([snapshot, older]);
    await fixture.componentInstance.refresh();
    await settle();
    root.querySelector<HTMLButtonElement>('.older-snapshots button')!.click();
    await settle();
    expect(backup.restoreSnapshot).toHaveBeenCalledWith(older.path);
    expect(project.loadProject).toHaveBeenCalledWith('/w/restored');

    // Read-only project disables auto fields while keeping manual snapshot enabled
    const protection = TestBed.inject(ProjectWriteProtectionService);
    protection.readOnlyPath = '/w';
    await settle();
    const fields = Array.from(root.querySelectorAll<HTMLInputElement>('input'));
    expect(fields.every(f => f.disabled && f.title === READ_ONLY_PROJECT_MESSAGE)).toBeTrue();
    protection.readOnlyPath = null;
    await settle();
    fields[0].click();
    await settle();
    expect(backup.updateSettings).toHaveBeenCalledWith({ autoBeforeMigration: false });
    backup.updateSettings.calls.reset();

    // Read-only destination -> cancel picker -> retry in chosen folder -> ordinary error toast
    backup.createSnapshot.and.rejectWith(new BackupDestinationReadOnlyError('Read-only folder'));
    root.querySelector<HTMLButtonElement>('.form-section button')!.click();
    await settle();
    expect(root.querySelector('.snapshot-destination-error')?.textContent).toContain('Read-only folder');
    electron.selectFolder.and.resolveTo(null);
    root.querySelector<HTMLButtonElement>('.snapshot-destination-error button')!.click();
    await settle();
    electron.selectFolder.and.resolveTo('/w/writable');
    backup.createSnapshot.and.resolveTo({ ...snapshot, path: '/w/writable/a.zip' });
    root.querySelector<HTMLButtonElement>('.snapshot-destination-error button')!.click();
    await settle();
    expect(backup.createSnapshot).toHaveBeenCalledWith('/w/writable');
    expect(backup.updateSettings).not.toHaveBeenCalled();

    backup.createSnapshot.and.rejectWith(new Error('Disk full'));
    root.querySelector<HTMLButtonElement>('.form-section button')!.click();
    await settle();
    expect(notifications.showError).toHaveBeenCalledOnceWith("Couldn't create the snapshot: Disk full");
  });
});
