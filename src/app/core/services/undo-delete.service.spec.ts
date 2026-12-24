import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { createNamesakeConflictCheck, UndoDeleteService } from './undo-delete.service';
import { ElectronService } from './electron.service';
import { NotificationService } from './notification.service';
import { LoggingService } from './logging.service';
import { UNDO_WINDOW_MS } from '../trash/trash-constants';
import { CharacterReferenceSnapshot, ReferenceRestoreResult } from '../interfaces/reference-snapshot.interface';

describe('UndoDeleteService', () => {
  let service: UndoDeleteService;
  let electron: jasmine.SpyObj<ElectronService>;
  let notifications: jasmine.SpyObj<NotificationService>;
  let commitFailed: ((e: unknown, data: { token: string; name: string; stagedPath: string; error: string }) => void) | null;
  let toastSeq = 0;
  const emptySnap = (characterId: string): CharacterReferenceSnapshot => ({
    characterId, bookPovs: { characterId, removals: [] }, casts: { characterId, removals: [] },
    houses: { characterId, removals: [] }, pinboards: { characterId, removals: [] }, plotThreads: { characterId, removals: [] },
  });

  beforeEach(() => {
    commitFailed = null; toastSeq = 0;
    electron = jasmine.createSpyObj('ElectronService', ['restoreFromTrash', 'onTrashCommitFailed']);
    electron.onTrashCommitFailed.and.callFake((cb: typeof commitFailed) => { commitFailed = cb; });
    electron.restoreFromTrash.and.resolveTo({ success: true });
    notifications = jasmine.createSpyObj('NotificationService', ['showUndo', 'showSuccess', 'showError', 'dismiss', 'dismissAll']);
    notifications.showUndo.and.callFake(() => `toast-${++toastSeq}`);

    TestBed.configureTestingModule({ providers: [
      UndoDeleteService,
      { provide: ElectronService, useValue: electron },
      { provide: NotificationService, useValue: notifications },
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
    ] });
    service = TestBed.inject(UndoDeleteService);
  });

  afterEach(() => service.dismissAll());

  function reg(token: string, opts: { hasConflict?: () => boolean; restoreResult?: ReferenceRestoreResult; callOrder?: string[] } = {}) {
    const callOrder = opts.callOrder || [];
    electron.restoreFromTrash.and.callFake(async () => { callOrder.push('restoreFromTrash'); return { success: true }; });
    service.register(token, {
      kind: 'character', recordId: 'id1', name: 'Ada', referenceSnapshot: emptySnap('id1'),
      hasConflict: opts.hasConflict || (() => false),
      reload: async () => { callOrder.push('reload'); },
      restoreReferences: async () => { callOrder.push('restoreReferences'); return opts.restoreResult || { restored: 0, skipped: [] }; },
    } as any);
    return { callOrder, onUndo: notifications.showUndo.calls.mostRecent().args[1] as () => Promise<void> };
  }

  it('restores in order, reports skipped refs, keeps conflicts pending, and drops committed/expired/failed tokens', fakeAsync(() => {
    const happy = reg('tok-happy');
    expect(notifications.showUndo).toHaveBeenCalledWith('Character "Ada" moved to Trash.', jasmine.any(Function), UNDO_WINDOW_MS);
    happy.onUndo(); tick();
    expect(happy.callOrder).toEqual(['restoreFromTrash', 'reload', 'restoreReferences']);
    expect(notifications.showSuccess).toHaveBeenCalledWith('Restored "Ada".');
    expect(service.hasPending('tok-happy')).toBeFalse();

    reg('tok-skip', { restoreResult: { restored: 2, skipped: [{ kind: 'house', id: 'h1', label: 'House Stark' }, { kind: 'pinboard', id: 'p1', label: 'Main Board' }] } }).onUndo();
    tick();
    expect(notifications.showSuccess).toHaveBeenCalledWith('Restored "Ada". 2 reference(s) couldn\'t be restored: House Stark, Main Board.');

    electron.restoreFromTrash.calls.reset();
    reg('tok-c1', { hasConflict: () => true }).onUndo(); tick();
    expect(electron.restoreFromTrash).not.toHaveBeenCalled();
    expect(service.hasPending('tok-c1')).toBeTrue();

    const c2 = reg('tok-c2');
    electron.restoreFromTrash.and.resolveTo({ success: false, error: 'Original path already exists' });
    c2.onUndo(); tick();
    expect(service.hasPending('tok-c2')).toBeTrue();

    for (const err of ['Unknown trash token', 'Trash entry already committed', 'Trash entry commit already in progress']) {
      const committed = reg(`tok-${err}`);
      electron.restoreFromTrash.and.resolveTo({ success: false, error: err });
      committed.onUndo(); tick();
      expect(service.hasPending(`tok-${err}`)).toBeFalse();
      expect(notifications.showError).toHaveBeenCalledWith(jasmine.stringMatching(/already moved to the system Trash/));
    }

    // Commit failure, dismissAll isolation, and window expiry
    reg('tok-fail'); reg('tok-keep');
    commitFailed!({}, { token: 'tok-fail', name: 'Ada', stagedPath: '/p/.ensemble-trash/e/a.md', error: 'no trash' });
    expect(service.hasPending('tok-fail')).toBeFalse();
    expect(notifications.showError).toHaveBeenCalledWith(jasmine.stringMatching(/Couldn't move "Ada".*\.ensemble-trash\//), 0);
    commitFailed!({}, { token: 'unknown', name: 'Ghost', stagedPath: '/o/.ensemble-trash/e/g.md', error: 'boom' });
    expect(service.hasPending('tok-keep')).toBeTrue();

    service.dismissAll();
    expect(notifications.dismissAll).not.toHaveBeenCalled();
    expect(service.hasPending('tok-keep')).toBeFalse();

    reg('tok-exp');
    tick(UNDO_WINDOW_MS + 500);
    expect(service.hasPending('tok-exp')).toBeFalse();
  }));

  it('createNamesakeConflictCheck allows pre-existing namesakes and blocks live ids or newly created namesakes', () => {
    let live = [{ id: 'father', name: 'Juan Guillen' }, { id: 'son', name: 'Juan Guillen' }];
    const check = createNamesakeConflictCheck('son', 'Juan Guillen', () => live, () => live.some(r => r.id === 'son'));
    expect(check()).toBeTrue();
    live = live.filter(r => r.id !== 'son');
    expect(check()).toBeFalse();
    live = [...live, { id: 'new', name: '  juan guillen ' }];
    expect(check()).toBeTrue();
    expect(createNamesakeConflictCheck('d', '', () => [{ id: 'x', name: '' }], () => false)()).toBeFalse();
  });
});
