import { PendingEditsService } from './pending-edits.service';

describe('PendingEditsService', () => {
  it('runs registered flushers until unregistered and waits for tracked saves despite failures', async () => {
    const service = new PendingEditsService();
    const flush = jasmine.createSpy('flush').and.resolveTo();
    const unregister = service.register(flush);
    await service.flushAll();
    unregister();
    await service.flushAll();
    expect(flush).toHaveBeenCalledTimes(1);

    let finish!: () => void;
    let flushed = false;
    service.track(new Promise<void>((resolve) => (finish = resolve)));
    service.track(Promise.reject(new Error('disk full')));
    service.register(() => Promise.reject(new Error('also failed')));

    const done = service.flushAll().then(() => (flushed = true));
    await new Promise((resolve) => setTimeout(resolve));
    expect(flushed).toBeFalse();
    finish();
    await done;
    expect(flushed).toBeTrue();
  });
});
