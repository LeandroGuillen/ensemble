import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NotificationService } from '../../core/services/notification.service';
import { NotificationComponent } from './notification.component';

describe('NotificationComponent', () => {
  it('renders showUndo with single-run double-click guard, auto-dismisses, keeps sticky errors, and supports dismissAll', fakeAsync(() => {
    TestBed.configureTestingModule({ imports: [NotificationComponent], providers: [NotificationService] });
    const fixture = TestBed.createComponent(NotificationComponent);
    const notifications = TestBed.inject(NotificationService);
    const el: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();

    let runs = 0;
    notifications.showUndo('Draft "X" moved to Trash.', () => { runs += 1; }, 15000);
    tick(0);
    fixture.detectChanges();
    const btn = el.querySelector<HTMLButtonElement>('button.notification-action')!;
    expect(btn.textContent?.trim()).toBe('Undo');
    btn.click();
    btn.click();
    tick();
    fixture.detectChanges();
    expect(runs).toBe(1);
    expect(el.querySelector('.notification')).toBeNull();

    // Auto-dismiss vs sticky error
    notifications.showUndo('Temp', () => undefined, 1000);
    notifications.showError('Sticky failure', 0);
    tick(0);
    fixture.detectChanges();
    expect(fixture.componentInstance.notifications.length).toBe(2);
    tick(1000);
    fixture.detectChanges();
    expect(fixture.componentInstance.notifications.length).toBe(1);
    expect(el.querySelector('.notification-error')).toBeTruthy();

    notifications.dismissAll();
    tick(0);
    fixture.detectChanges();
    expect(fixture.componentInstance.notifications.length).toBe(0);
  }));
});
