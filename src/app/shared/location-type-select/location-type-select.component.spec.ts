import { OverlayContainer } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { LocationTypeSelectComponent } from './location-type-select.component';

@Component({
  imports: [ReactiveFormsModule, LocationTypeSelectComponent],
  template: `<app-location-type-select [formControl]="type" />
    <app-location-type-select mode="icon" [locationType]="type.value || ''" [formControl]="icon" />`,
})
class SelectHost {
  type = new FormControl<'settlement' | 'country' | 'other'>('settlement');
  icon = new FormControl('');
}

describe('LocationTypeSelectComponent', () => {
  it('supports click/keyboard selection, Escape, Ctrl+Enter passthrough, disabling, and independent icon mode', () => {
    const fixture = TestBed.createComponent(SelectHost);
    fixture.detectChanges();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const [typeTrigger, iconTrigger] = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];

    // Click option on type select
    typeTrigger.click();
    fixture.detectChanges();
    const options = overlay.querySelectorAll('[role="option"]');
    expect(options.length).toBe(10);
    (options[1] as HTMLElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.type.value).toBe('country');
    expect(fixture.componentInstance.type.dirty).toBeTrue();
    expect(iconTrigger.querySelector('use')!.getAttribute('href')).toBe('assets/ui-icons.svg#flag');
    expect(fixture.componentInstance.icon.pristine).toBeTrue();

    // Keyboard selection + Escape + Ctrl+Enter passthrough
    const press = (target: HTMLElement, key: string, extra: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
      target.dispatchEvent(e);
      fixture.detectChanges();
      return e;
    };
    press(typeTrigger, 'ArrowDown');
    press(typeTrigger, 'End');
    press(typeTrigger, 'Enter');
    expect(fixture.componentInstance.type.value).toBe('other');

    typeTrigger.click();
    fixture.detectChanges();
    expect(press(typeTrigger, 'Escape').defaultPrevented).toBeTrue();
    expect(typeTrigger.getAttribute('aria-expanded')).toBe('false');

    let reachedDoc = false;
    const onDoc = () => { reachedDoc = true; };
    document.addEventListener('keydown', onDoc);
    try {
      expect(press(typeTrigger, 'Enter', { ctrlKey: true }).defaultPrevented).toBeFalse();
      expect(reachedDoc).toBeTrue();
    } finally {
      document.removeEventListener('keydown', onDoc);
    }

    // Independent IDs and icon choice overrides type default
    typeTrigger.click();
    fixture.detectChanges();
    const typeControls = typeTrigger.getAttribute('aria-controls');
    iconTrigger.click();
    fixture.detectChanges();
    expect(iconTrigger.getAttribute('aria-controls')).not.toBe(typeControls);
    const iconOptions = Array.from(overlay.querySelectorAll<HTMLElement>('[role="option"]'));
    iconOptions.find(o => o.textContent?.trim() === 'Crown')!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.icon.value).toBe('crown');
    fixture.componentInstance.type.setValue('settlement');
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(iconTrigger.querySelector('use')!.getAttribute('href')).toBe('assets/ui-icons.svg#crown');

    fixture.componentInstance.type.disable();
    fixture.componentInstance.icon.disable();
    fixture.detectChanges();
    expect(typeTrigger.disabled).toBeTrue();
    expect(iconTrigger.disabled).toBeTrue();
  });
});
