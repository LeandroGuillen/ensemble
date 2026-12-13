import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PageHeaderComponent } from './page-header/page-header.component';

@Component({
  standalone: true,
  imports: [PageHeaderComponent],
  template: `
    <div class="test-shell" [style.width.px]="shellWidth">
      <app-page-header title="Characters">
        <a pageHeaderPrefix class="header-back-link" href="javascript:void(0)">Back</a>
        <div class="page-actions">
          <button type="button" class="icon-btn" aria-label="Refresh">R</button>
          <div class="view-toggle view-toggle-text">
            <button type="button" class="toggle-option active">Grid</button>
            <button type="button" class="toggle-option">List</button>
          </div>
          <input type="search" class="form-control header-input" placeholder="Search" />
          <select class="form-control header-select"><option>All</option></select>
          <button type="button" class="btn btn-secondary">Secondary</button>
          <button type="button" class="btn btn-ghost">Ghost</button>
          <button type="button" class="btn btn-danger">Danger</button>
          <button type="button" class="btn btn-primary">Primary</button>
        </div>
      </app-page-header>

      <div class="body-controls">
        <button type="button" class="btn btn-primary body-btn-primary">Primary</button>
        <button type="button" class="btn btn-secondary body-btn-secondary">Secondary</button>
        <button type="button" class="btn btn-ghost body-btn-ghost">Ghost</button>
        <button type="button" class="btn btn-danger body-btn-danger">Danger</button>
        <button type="button" class="btn btn-primary btn-sm body-sm-primary">Small Primary</button>
        <button type="button" class="btn btn-secondary btn-sm body-sm-secondary">Small Secondary</button>
        <button type="button" class="btn btn-ghost btn-sm body-sm-ghost">Small Ghost</button>
        <button type="button" class="btn btn-danger btn-sm body-sm-danger">Small Danger</button>
        <input type="text" class="form-control body-input" />
        <select class="form-control body-select"><option>One</option></select>
        <select multiple class="form-control body-multi-select"><option>One</option><option>Two</option></select>
        <label class="checkbox-label"><input type="checkbox" class="body-checkbox" /> Check</label>
        <input type="radio" class="body-radio" name="r" />
        <div class="hidden-flex" style="display: flex;" hidden>Hidden</div>
        <div class="miss-grid settings-search-miss" style="display: grid;">Miss</div>
      </div>

      <div class="modal-overlay test-modal-overlay">
        <div class="modal-dialog">
          <div class="modal-header">
            <h3>A very long modal title that should wrap cleanly on narrow viewports without crushing close</h3>
            <button type="button" class="close-btn" aria-label="Close">×</button>
          </div>
          <div class="modal-body">
            <div class="modal-actions">
              <button type="button" class="btn btn-secondary">Cancel</button>
              <button type="button" class="btn btn-primary">Confirm</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
})
class UiConsistencyHostComponent {
  shellWidth = 1280;
}

describe('Global UI design system consistency', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [UiConsistencyHostComponent],
    }).compileComponents();
  });

  it('locks all page-header controls to a uniform 36px baseline', () => {
    const fixture = TestBed.createComponent(UiConsistencyHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const selectors = [
      '.header-back-link',
      '.page-header .icon-btn',
      '.page-header .view-toggle',
      '.page-header .header-input',
      '.page-header .header-select',
      '.page-header .btn-secondary',
      '.page-header .btn-ghost',
      '.page-header .btn-danger',
      '.page-header .btn-primary',
    ];

    for (const sel of selectors) {
      const node = el.querySelector<HTMLElement>(sel);
      expect(node).withContext(sel).not.toBeNull();
      expect(Math.round(node!.getBoundingClientRect().height)).withContext(sel).toBe(36);
    }
  });

  it('gives all standard body buttons and single-line inputs equal 36px height and btn-sm equal 30px height', () => {
    const fixture = TestBed.createComponent(UiConsistencyHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    for (const sel of ['.body-btn-primary', '.body-btn-secondary', '.body-btn-ghost', '.body-btn-danger', '.body-input', '.body-select']) {
      const node = el.querySelector<HTMLElement>(sel)!;
      expect(Math.round(node.getBoundingClientRect().height)).withContext(sel).toBe(36);
    }

    for (const sel of ['.body-sm-primary', '.body-sm-secondary', '.body-sm-ghost', '.body-sm-danger']) {
      const node = el.querySelector<HTMLElement>(sel)!;
      expect(Math.round(node.getBoundingClientRect().height)).withContext(sel).toBe(30);
    }
  });

  it('styles checkboxes and radios consistently and keeps chevron off multi-selects', () => {
    const fixture = TestBed.createComponent(UiConsistencyHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const checkbox = el.querySelector<HTMLElement>('.body-checkbox')!;
    const radio = el.querySelector<HTMLElement>('.body-radio')!;
    expect(Math.round(checkbox.getBoundingClientRect().width)).toBe(16);
    expect(Math.round(checkbox.getBoundingClientRect().height)).toBe(16);
    expect(Math.round(radio.getBoundingClientRect().width)).toBe(16);
    expect(Math.round(radio.getBoundingClientRect().height)).toBe(16);

    const singleSelect = el.querySelector<HTMLElement>('.body-select')!;
    const multiSelect = el.querySelector<HTMLElement>('.body-multi-select')!;
    expect(getComputedStyle(singleSelect).backgroundImage).not.toBe('none');
    expect(getComputedStyle(multiSelect).backgroundImage).toBe('none');
  });

  it('hides [hidden] and .settings-search-miss even on flex/grid containers and keeps modals above sidebar overlay', () => {
    const fixture = TestBed.createComponent(UiConsistencyHostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(getComputedStyle(el.querySelector('.hidden-flex')!).display).toBe('none');
    expect(getComputedStyle(el.querySelector('.miss-grid')!).display).toBe('none');

    const overlay = el.querySelector<HTMLElement>('.test-modal-overlay')!;
    expect(Number(getComputedStyle(overlay).zIndex)).toBeGreaterThan(1100);
  });

  it('wraps page-header cleanly without horizontal overflow at narrow widths', () => {
    const fixture = TestBed.createComponent(UiConsistencyHostComponent);
    fixture.componentInstance.shellWidth = 480;
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const header = el.querySelector<HTMLElement>('.page-header')!;
    expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth + 1);
  });
});
