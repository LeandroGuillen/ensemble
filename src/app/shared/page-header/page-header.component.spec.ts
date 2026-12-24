import { signal } from '@angular/core';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { ViewTabDirective, ViewTabsComponent } from '../view-tabs/view-tabs.component';
import { PageHeaderComponent } from './page-header.component';

@Component({
  imports: [PageHeaderComponent, ViewTabsComponent, ViewTabDirective],
  template: `
    <app-page-header title="People" />
    <app-page-header title="Books" shelfLabel="All books" />
    <app-page-header title="Timeline">
      <app-view-tabs pageHeaderTabs label="Timeline view">
        <a href="#chronicle" [appViewTab]="!lifelines">Chronicle</a>
        <button type="button" [appViewTab]="lifelines" (click)="lifelines = true">Lifelines</button>
      </app-view-tabs>
    </app-page-header>
  `,
})
class HeaderHostComponent {
  lifelines = false;
}

describe('PageHeaderComponent', () => {
  it('keeps the heading accessible, collapses an empty shelf row and keeps the classic titles', () => {
    const layout = signal('shelf');
    const navigationLayout = { get layout() { return layout(); } };
    TestBed.configureTestingModule({ providers: [{ provide: NavigationLayoutService, useValue: navigationLayout }] });
    const fixture = TestBed.createComponent(HeaderHostComponent);
    fixture.detectChanges();
    const headers = fixture.nativeElement.querySelectorAll('header');
    const heading = headers[0].querySelector('h1');
    expect(heading.textContent).toBe('People');
    expect(getComputedStyle(heading).position).toBe('absolute');
    expect(headers[0].getBoundingClientRect().height).toBe(0);
    expect(headers[1].querySelector('h1').textContent).toBe('All books');
    expect(getComputedStyle(headers[1].querySelector('h1')).position).toBe('static');

    layout.set('classic');
    fixture.detectChanges();
    expect(getComputedStyle(heading).position).toBe('static');
    expect(headers[0].getBoundingClientRect().height).toBeGreaterThan(0);
    expect(headers[1].querySelector('h1').textContent).toBe('Books');
  });

  it('projects links and buttons with stable widths and native active states', () => {
    const fixture = TestBed.createComponent(HeaderHostComponent);
    fixture.detectChanges();
    const tablist = fixture.nativeElement.querySelector('[aria-label="Timeline view"]');
    const link = tablist.querySelector('a');
    const button = tablist.querySelector('button');
    const width = tablist.getBoundingClientRect().width;
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    fixture.detectChanges();
    expect(link.getAttribute('aria-current')).toBeNull();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(tablist.getBoundingClientRect().width).toBe(width);
  });
});
