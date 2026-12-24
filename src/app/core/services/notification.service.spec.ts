import { DUPLICATE_WINDOW_MS, Notification, NotificationService, normalizeNotificationMessage } from './notification.service';

describe('NotificationService', () => {
  let service: NotificationService;
  let shown: Notification[];
  let dismissed: string[];
  let clock: number;

  beforeEach(() => {
    service = new NotificationService();
    clock = 1_000;
    service.now = () => clock;
    shown = [];
    dismissed = [];
    service.notifications$.subscribe((n) => shown.push(n));
    service.dismiss$.subscribe((id) => dismissed.push(id));
  });

  it('normalizes Error prefixes, deduplicates/upgrades within window, and prioritizes actions', () => {
    expect(normalizeNotificationMessage('Failed to save book: Error: Code taken')).toBe('Failed to save book: Code taken');
    expect(normalizeNotificationMessage('Error: Code taken')).toBe('Code taken');
    expect(normalizeNotificationMessage('Failed: Error: Error: x')).toBe('Failed: x');
    expect(normalizeNotificationMessage('Error handling is fine')).toBe('Error handling is fine');

    // Bare reason upgraded by descriptive context, then duplicate + bare dropped
    service.showError('Code taken');
    service.showError('Failed to save book: Error: Code taken');
    service.showError('Failed to save book: Code taken');
    service.showError('Code taken');
    expect(shown.map((n) => n.message)).toEqual(['Code taken', 'Failed to save book: Code taken']);
    expect(dismissed).toEqual([shown[0].id]);

    // Window expiry and manual dismiss allow re-showing
    clock += DUPLICATE_WINDOW_MS + 1;
    const id = service.showError('Disk full', 0);
    expect(shown[shown.length - 1].duration).toBe(0);
    service.dismiss(id);
    service.showError('Disk full');
    expect(shown.filter((n) => n.message === 'Disk full').length).toBe(2);

    // Retry action wins over plain duplicate in either order
    const retry = { label: 'Retry', run: () => {} };
    service.showError('Load failed', 0, retry);
    service.showError('Load failed');
    expect(shown.filter((n) => n.message === 'Load failed').length).toBe(1);
    expect(shown[shown.length - 1].action?.label).toBe('Retry');

    service.showError('Loc failed');
    const plainId = shown[shown.length - 1].id;
    service.showError('Loc failed', 0, retry);
    expect(dismissed).toContain(plainId);
    expect(shown[shown.length - 1].action?.label).toBe('Retry');
  });

  it('never merges distinct failures, types, successes, Undo toasts, or empty messages', () => {
    service.showError('Failed to save book: Code taken');
    service.showError('Failed to delete saga: In use');
    service.showWarning('Failed to save book: Code taken');
    service.showSuccess('Saved');
    service.showSuccess('Saved');
    service.showUndo('Deleted "Mara".', () => {}, 15000);
    service.showUndo('Deleted "Mara".', () => {}, 15000);
    service.showError('');
    service.showError('');
    expect(shown.length).toBe(9);
  });
});
