import { TestBed } from '@angular/core/testing';
import { ElectronService } from './electron.service';
import { LoggingService } from './logging.service';
import { ProjectWriteProtectionService } from './project-write-protection.service';
import { IpcChannels } from '../ipc/ipc-channels';

describe('ElectronService', () => {
  let service: ElectronService;
  let ipcRenderer: { invoke: jasmine.Spy; on: jasmine.Spy; removeListener: jasmine.Spy; send: jasmine.Spy };

  beforeEach(() => {
    ipcRenderer = {
      invoke: jasmine.createSpy('invoke').and.resolveTo({ success: true }),
      on: jasmine.createSpy('on'), removeListener: jasmine.createSpy('removeListener'), send: jasmine.createSpy('send'),
    };
    (window as any).require = jasmine.createSpy('require').and.returnValue({ ipcRenderer });
    TestBed.configureTestingModule({ providers: [
      ElectronService,
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
    ] });
    service = TestBed.inject(ElectronService);
  });

  afterEach(() => { delete (window as any).require; });

  it('enforces read-only protection, emits filesWritten$ only on success, and forwards trash/image IPC channels', async () => {
    const protection = TestBed.inject(ProjectWriteProtectionService);
    protection.readOnlyPath = '/archive';
    const blocked = await Promise.all([
      service.writeFile('/archive/notes.md', 'x'), service.writeFileAtomic('/archive/ensemble.json', '{}'),
      service.createDirectory('/archive/new'), service.deleteFile('/archive/notes.md'),
      service.moveFile('/archive/notes.md', '/elsewhere/notes.md'), service.moveDirectory('/archive/c', '/elsewhere/c'),
      service.copyFile('/elsewhere/i.jpg', '/archive/i.jpg'), service.copyDirectoryRecursive('/elsewhere', '/archive/new'),
      service.stageForTrash('/archive', '/archive/c/ada', { kind: 'character', recordId: 'ada', name: 'Ada' }),
      service.downloadImage('https://e.com/i.jpg', '/archive/i.jpg'), service.saveBase64Image('d', '/archive/i.jpg'),
      service.rewriteWikiLinks([{ path: '/archive/notes.md', expected: '', content: 'new' }]),
      service.deleteDirectoryRecursive('/archive/new'),
    ]);
    expect(blocked.every(r => !r.success && r.error?.includes('read-only'))).toBeTrue();
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();

    await service.readFile('/archive/notes.md');
    await service.copyDirectoryRecursive('/archive', '/writable-copy');
    await service.writeFileAtomic('/archive-copy/notes.md', 'ok');
    protection.readOnlyPath = null;
    await service.writeFileAtomic('/archive/notes.md', 'ok');
    expect(ipcRenderer.invoke).toHaveBeenCalledTimes(4);

    // filesWritten$ emits only after successful writes
    const changed = jasmine.createSpy('changed');
    const sub = service.filesWritten$.subscribe(changed);
    await service.writeFile('/p/a.md', 'A');
    await service.writeFileAtomic('/p/b.md', 'B');
    await service.rewriteWikiLinks([{ path: '/p/a.md', expected: 'A', content: 'C' }]);
    ipcRenderer.invoke.and.resolveTo({ success: false, error: 'ro' });
    await service.writeFile('/p/a.md', 'Fail');
    expect(changed.calls.allArgs()).toEqual([['/p/a.md'], ['/p/b.md'], ['/p/a.md']]);
    sub.unsubscribe();

    // Trash & portrait IPC wrappers
    const meta = { kind: 'character', recordId: 'id1', name: 'Ada' };
    ipcRenderer.invoke.and.resolveTo({ success: true, token: 'tok', stagedPath: '/p/.ensemble-trash/tok/ada', expiresAt: 1 });
    expect((await service.stageForTrash('/p', '/p/c/ada', meta)).token).toBe('tok');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannels.trashStage, '/p', '/p/c/ada', meta);
    await service.restoreFromTrash('tok-1');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannels.trashRestore, 'tok-1');
    const cb = jasmine.createSpy('cb');
    service.onTrashCommitFailed(cb);
    expect(ipcRenderer.on).toHaveBeenCalledWith(IpcChannels.trashCommitFailed, cb);

    const bytes = new Uint8Array([1, 2, 3]);
    ipcRenderer.invoke.and.resolveTo({ success: true, key: 'k', small: true, bytes });
    expect(await service.readPortrait('/p/p.png')).toEqual({ key: 'k', small: true, bytes });
    ipcRenderer.invoke.and.resolveTo({ success: false, error: 'missing' });
    expect(await service.readPortrait('/p/p.png')).toBeNull();
    await service.storePortrait('k', bytes);
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannels.storePortrait, 'k', bytes);
  });
});
