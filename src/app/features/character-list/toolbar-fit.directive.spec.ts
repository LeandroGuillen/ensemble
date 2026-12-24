import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToolbarFitDirective, controlsThatFit } from './toolbar-fit.directive';

@Component({
  imports: [ToolbarFitDirective],
  template: `
    <div class="page-header" style="width: 1000px; display: flex; column-gap: 10px; padding: 0">
      <div #fit="toolbarFit" [appToolbarFit]="[200, 200, 200]"></div>
      <div class="header-right" style="flex: none; width: 90px"></div>
    </div>`,
})
class ToolbarHostComponent { readonly fit = viewChild.required<ToolbarFitDirective>('fit'); }

describe('toolbar fit', () => {
  it('shows all controls when they fit, else keeps room for the button', () => {
    expect(controlsThatFit(616, [200, 200, 200])).toBe(3);
    expect(controlsThatFit(615, [200, 200, 200])).toBe(2);
    expect(controlsThatFit(498, [200, 200, 200])).toBe(2);
    expect(controlsThatFit(497, [200, 200, 200])).toBe(1);
    expect(controlsThatFit(100, [200, 200, 200])).toBe(0);
  });

  it('counts the room the other parts of the header leave', async () => {
    const fixture = TestBed.createComponent(ToolbarHostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    // 1000 - 100 for the actions.
    expect(fixture.componentInstance.fit().count()).toBe(3);
    (fixture.nativeElement.querySelector('.page-header') as HTMLElement).style.width = '600px';
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fixture.componentInstance.fit().count()).toBe(2);
  });
});
