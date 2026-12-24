import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { ScopeTabsComponent } from './scope-tabs.component';

describe('ScopeTabsComponent', () => {
  it('renders real links, marks the active record tab, and exposes the world Houses switch', async () => {
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'world' });
    await TestBed.configureTestingModule({ imports: [ScopeTabsComponent], providers: [
      provideRouter([]), { provide: NavigationScopeService, useValue: { scope$, book: null } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(ScopeTabsComponent);
    fixture.componentInstance.url = '/hierarchies';
    fixture.componentRef.location.nativeElement.style.width = '760px';
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.scope-tab.active')?.textContent).toBe('Houses');
    expect(el.querySelector('.scope-tab.active')?.getAttribute('aria-current')).toBe('page');
    expect(el.querySelector('.house-switch a.selected')?.textContent).toBe('Hierarchies');
    expect(el.querySelector('a[href="/timeline"]')).not.toBeNull();
    const row = el.querySelector('.scope-tabs') as HTMLElement;
    const links = Array.from(row.querySelectorAll<HTMLElement>('.scope-tab'));
    expect(row.getBoundingClientRect().height).toBe(44);
    expect(links.every(link => link.getBoundingClientRect().top === links[0].getBoundingClientRect().top)).toBeTrue();
    expect(getComputedStyle(row).overflowX).toBe('auto');
    fixture.componentRef.location.nativeElement.style.width = '320px';
    expect(row.scrollWidth).toBeGreaterThan(row.clientWidth);
  });
});
