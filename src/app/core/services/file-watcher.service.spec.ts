import { TestBed } from '@angular/core/testing';
import { FileWatcherService, FileChangeEvent } from './file-watcher.service';
import { ElectronService } from './electron.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';

describe('FileWatcherService', () => {
  let service: FileWatcherService;
  let electron: jasmine.SpyObj<ElectronService>;
  let logging: jasmine.SpyObj<LoggingService>;

  beforeEach(() => {
    electron = jasmine.createSpyObj('ElectronService', [
      'isElectron', 'startFileWatcher', 'stopFileWatcher', 'onFileChanged', 'removeFileChangedListener',
    ]);
    logging = jasmine.createSpyObj('LoggingService', ['log', 'error']);
    electron.isElectron.and.returnValue(true);
    electron.startFileWatcher.and.resolveTo({ success: true });
    electron.stopFileWatcher.and.resolveTo({ success: true });

    TestBed.configureTestingModule({
      providers: [
        FileWatcherService,
        { provide: ElectronService, useValue: electron },
        { provide: LoggingService, useValue: logging },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
      ],
    });
    service = TestBed.inject(FileWatcherService);
  });

  it('starts, restarts, stops, and cleans up on start/stop errors', async () => {
    expect(service.isCurrentlyWatching()).toBeFalse();
    await service.stopWatching();
    expect(electron.stopFileWatcher).not.toHaveBeenCalled();

    await service.startWatching('/test/p1');
    expect(service.isCurrentlyWatching()).toBeTrue();
    expect(electron.startFileWatcher).toHaveBeenCalledWith('/test/p1');
    expect(electron.onFileChanged).toHaveBeenCalled();

    await service.startWatching('/test/p2', ['my-chars', 'my-locs']);
    expect(electron.stopFileWatcher).toHaveBeenCalledTimes(1);
    expect(electron.startFileWatcher).toHaveBeenCalledWith('/test/p2', ['my-chars', 'my-locs']);

    await service.stopWatching();
    expect(service.isCurrentlyWatching()).toBeFalse();
    expect(electron.removeFileChangedListener).toHaveBeenCalled();

    electron.startFileWatcher.and.resolveTo({ success: false, error: 'Failed' });
    await expectAsync(service.startWatching('/test/p3')).toBeRejected();
    expect(service.isCurrentlyWatching()).toBeFalse();
    expect(logging.error).toHaveBeenCalled();

    electron.startFileWatcher.and.resolveTo({ success: true });
    electron.stopFileWatcher.and.rejectWith(new Error('Stop failed'));
    await service.startWatching('/test/p4');
    await service.stopWatching();
    expect(service.isCurrentlyWatching()).toBeFalse();
    expect(logging.error).toHaveBeenCalledTimes(2);
  });

  it('emits relevant markdown, metadata, image, unlink, and Windows path events while filtering others', async () => {
    let cb!: (event: unknown, data: { type: string; path: string; filename: string }) => void;
    electron.onFileChanged.and.callFake((fn) => { cb = fn; });
    const events: FileChangeEvent[] = [];
    service.fileChanges$.subscribe((e) => events.push(e));

    await service.startWatching('C:\\project');
    cb({}, { type: 'change', path: 'C:\\project\\characters\\ada.md', filename: 'ada.md' });
    cb({}, { type: 'add', path: '/p/test.md', filename: 'test.md' });
    cb({}, { type: 'change', path: '/p/ensemble.json', filename: 'ensemble.json' });
    cb({}, { type: 'add', path: '/p/image.png', filename: 'image.png' });
    cb({}, { type: 'unlink', path: '/p/deleted.md', filename: 'deleted.md' });
    cb({}, { type: 'change', path: '/p/irrelevant.txt', filename: 'irrelevant.txt' });

    expect(events.map((e) => [e.type, e.filename])).toEqual([
      ['change', 'ada.md'],
      ['add', 'test.md'],
      ['change', 'ensemble.json'],
      ['add', 'image.png'],
      ['unlink', 'deleted.md'],
    ]);
  });
});
