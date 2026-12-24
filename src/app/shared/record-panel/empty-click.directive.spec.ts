import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { FilterDockService } from '../scope-filter/filter-dock.service';
import { EmptyClickDirective } from './empty-click.directive';

@Component({
  imports: [EmptyClickDirective],
  template: `<div appEmptyClick>
    <div class="card" style="cursor: pointer"><b class="name">Mara</b></div>
    <button type="button">New</button>
    <p class="gap">.</p>
  </div>`,
})
class PageComponent {}

describe(EmptyClickDirective.name, () => {
  const clear = jasmine.createSpy('clear');
  const covered = signal(true);
  let router: { url: string };
  let host: HTMLElement;

  const click = (selector: string, moved = 0) => {
    const target = host.querySelector(selector)!;
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10 + moved, clientY: 10 }));
  };

  beforeEach(() => {
    clear.calls.reset();
    covered.set(true);
    router = { url: '/characters?book=b' };
    TestBed.configureTestingModule({ providers: [
      { provide: Router, useValue: router },
      { provide: RecordSelectionService, useValue: { clear } },
      { provide: FilterDockService, useValue: { covered } },
    ] });
    const fixture = TestBed.createComponent(PageComponent);
    fixture.detectChanges();
    host = fixture.nativeElement;
  });

  it('closes the open record on a click in an empty space only', () => {
    click('.name');
    click('button');
    click('.gap', 40);
    expect(clear).not.toHaveBeenCalled();
    click('.gap');
    expect(clear).toHaveBeenCalledTimes(1);
    covered.set(false);
    click('.gap');
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('leaves the record open while a menu closes and on editing pages', () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.textContent = 'Menu';
    document.body.append(menu);
    click('.gap');
    menu.remove();
    router.url = '/character/mara';
    click('.gap');
    expect(clear).not.toHaveBeenCalled();
  });
});
