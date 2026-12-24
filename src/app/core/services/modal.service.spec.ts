import { TestBed } from '@angular/core/testing';
import { ConfirmationRequest, ModalService } from './modal.service';

describe('ModalService', () => {
  it('queues sequential confirm dialogs until the active promise settles', async () => {
    TestBed.configureTestingModule({ providers: [ModalService] });
    const modal = TestBed.inject(ModalService);
    const shown: string[] = [];
    let active: ConfirmationRequest | undefined;
    modal.confirmation$.subscribe((r) => { shown.push(r.message); active = r; });

    const first = modal.confirm('first message');
    await Promise.resolve();
    const second = modal.confirm('second message');
    await Promise.resolve();
    expect(shown).toEqual(['first message']);

    active!.resolve(true);
    expect(await first).toBeTrue();
    await Promise.resolve();
    expect(shown).toEqual(['first message', 'second message']);

    active!.resolve(false);
    expect(await second).toBeFalse();
  });
});
