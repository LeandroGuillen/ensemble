import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToolbarFitDirective, controlsThatFit } from './toolbar-fit.directive';

@Component({
  imports: [ToolbarFitDirective],
  template: `
    <div class="app-page" style="display: flex; width: 1000px">
      <div class="page-header" style="flex: 1; min-width: 0; display: flex; column-gap: 10px; padding: 0">
        <div #fit="toolbarFit" [appToolbarFit]="[200, 200, 200]"></div>
        <div class="header-right" style="flex: none; width: 90px"></div>
      </div>
      <div class="side" style="flex: none; width: 0"></div>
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

  it('gives the same answer with the side panel open or closed', async () => {
    spyOnProperty(window, 'innerWidth', 'get').and.returnValue(1200);
    const fixture = TestBed.createComponent(ToolbarHostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    // 1000 - 100 for the actions - 300 for the panel.
    expect(fixture.componentInstance.fit().count()).toBe(2);
    (fixture.nativeElement.querySelector('.side') as HTMLElement).style.width = '300px';
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(fixture.componentInstance.fit().count()).toBe(2);
  });
});
