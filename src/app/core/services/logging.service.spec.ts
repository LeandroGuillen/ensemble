import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';

describe('LoggingService.error toast text', () => {
  it('formats error messages for toasts and logs to console', () => {
    const notifications = jasmine.createSpyObj<NotificationService>('NotificationService', ['showError']);
    const service = new LoggingService(notifications);
    spyOn(console, 'error');
    const toastFor = (message: string, error?: unknown) => {
      service.error(message, error);
      return notifications.showError.calls.mostRecent().args[0];
    };

    expect(toastFor('Failed to save book:', new Error('Code taken'))).toBe('Failed to save book: Code taken');
    expect(toastFor('Failed to save book', 'Code taken')).toBe('Failed to save book: Code taken');
    expect(toastFor('Failed to save book:', new Error('Failed to save book: Code taken'))).toBe('Failed to save book: Code taken');
    expect(toastFor('Failed to save book:', 'Error: Code taken')).toBe('Failed to save book: Code taken');
    expect(toastFor('Failed to load locations:')).toBe('Failed to load locations');
    expect(toastFor('Failed to load locations:', { code: 'EIO' })).toBe('Failed to load locations');
    expect(toastFor('', undefined)).toBe('Something went wrong');

    const err = new Error('x');
    service.error('Failed:', err);
    expect(console.error).toHaveBeenCalledWith('Failed:', err);
  });
});
