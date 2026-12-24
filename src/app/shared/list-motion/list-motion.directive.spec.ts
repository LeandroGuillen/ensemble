import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ListMotionDirective, ListMotionRender } from './list-motion.directive';

@Component({ selector: 'app-motion-picture', template: '<i></i>', styles: 'i { display: block; width: 12px; height: 12px; }' })
class MotionPicture {}

@Component({
  imports: [ListMotionDirective, MotionPicture],
  template: `
    <div [appListMotion]="items" [appListMotionMode]="mode" [appListMotionKind]="kind"
      style="display: grid; grid-template-columns: repeat(3, 80px); gap: 4px">
      @for (item of items; track item.id) {
        <button [attr.data-list-motion-key]="item.id" [attr.data-nav-index]="$index"
          style="height: 30px">{{ item.label }}@if (pictures) {<app-motion-picture />}</button>
      }
    </div>
  `,
})
class MotionHost {
  @Input() items = ['a', 'b', 'c'].map(id => ({ id, label: id }));
  @Input() pictures = false;
  @Input() mode = 'grid';
  @Input() kind: 'cards' | 'groups' | 'empty' = 'cards';
}

describe(ListMotionDirective.name, () => {
  let fixture: ComponentFixture<MotionHost>;
  let host: HTMLElement;
  let reduced: boolean;
  let animate: jasmine.Spy<typeof HTMLElement.prototype.animate>;

  const update = async (...ids: string[]) => { fixture.componentRef.setInput('items', ids.map(id => ({ id, label: id }))); fixture.detectChanges(); await fixture.whenStable(); };
  const item = (id: string) => host.querySelector<HTMLElement>(`[data-list-motion-key="${id}"]`)!;
  const copy = () => host.querySelector<HTMLElement>('.list-motion-leaving button');
  const finishAll = () => { for (const c of animate.calls.all()) c.returnValue.onfinish?.call(c.returnValue, {} as AnimationPlaybackEvent); };

  beforeEach(async () => {
    const matchMedia = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake(q => {
      const p = matchMedia(q);
      if (q === '(prefers-reduced-motion: reduce)') Object.defineProperty(p, 'matches', { get: () => reduced });
      return p;
    });
    reduced = false;
    animate = spyOn(HTMLElement.prototype, 'animate').and.callThrough();
    fixture = TestBed.createComponent(MotionHost);
    fixture.detectChanges();
    await fixture.whenStable();
    host = fixture.nativeElement.firstElementChild;
  });

  it('animates retained/entering/leaving cards, restarts mid-flight, preserves styles, reflows, and cleans up', async () => {
    const retained = item('c');
    const left0 = retained.getBoundingClientRect().left;
    await update('c', 'a', 'd');
    retained.getAnimations()[0].currentTime = 0;
    expect(retained.getBoundingClientRect().left).toBeCloseTo(left0, 0);
    const leaving = copy()!;
    expect(leaving.inert).toBeTrue();

    retained.getAnimations()[0].currentTime = 90;
    const midLeft = retained.getBoundingClientRect().left;
    leaving.getAnimations()[0].currentTime = 90;
    const ghostLeft = leaving.getBoundingClientRect().left;
    await update('a', 'b', 'c');
    retained.getAnimations()[0].currentTime = 0;
    item('b').getAnimations()[0].currentTime = 0;
    expect(retained.getBoundingClientRect().left).toBeCloseTo(midLeft, 0);
    expect(item('b').getBoundingClientRect().left).toBeCloseTo(ghostLeft, 0);
    finishAll();
    expect(copy()).toBeNull();

    // Preserves leaving styles and reflows on layout shift
    fixture.componentRef.setInput('pictures', true);
    await update('a', 'b', 'c');
    await update();
    expect(getComputedStyle(copy()!.querySelector('i')!).width).toBe('12px');
    finishAll();

    await update('a', 'b', 'c');
    finishAll();
    host.style.overflow = 'auto';
    const lastLeft = item('c').getBoundingClientRect().left;
    TestBed.inject(ListMotionRender).reflow();
    host.style.width = '170px'; host.style.gridTemplateColumns = 'repeat(2, 80px)';
    TestBed.tick(); await fixture.whenStable();
    const [motion] = item('c').getAnimations();
    motion.pause(); motion.currentTime = 0;
    expect(item('c').getBoundingClientRect().left).toBeCloseTo(lastLeft, 0);
    finishAll();
    expect(host.style.overflowX).toBe('auto');

    await update('c', 'a', 'd');
    fixture.destroy();
    expect(copy()).toBeNull();
  });

  it('skips content-only, reduced-motion, mode-change, and >60 dense updates, and handles groups/empty kinds', async () => {
    fixture.componentRef.setInput('items', [{ id: 'a', label: 'Updated' }, ...fixture.componentInstance.items.slice(1)]);
    fixture.detectChanges(); await fixture.whenStable();
    expect(animate).not.toHaveBeenCalled();

    reduced = true; await update('c', 'd'); expect(animate).not.toHaveBeenCalled();
    reduced = false; fixture.componentRef.setInput('mode', 'list'); await update('d', 'b'); expect(animate).not.toHaveBeenCalled();

    fixture.componentRef.setInput('kind', 'groups'); await update('b', 'e');
    expect(animate.calls.allArgs().every(([frames]) => (frames as Keyframe[]).every(f => !('transform' in f)))).toBeTrue();

    fixture.componentRef.setInput('kind', 'empty'); await update('empty');
    expect(item('empty').getAnimations()[0].effect?.getTiming()).toEqual(jasmine.objectContaining({ delay: 240, duration: 120 }));

    fixture.componentRef.setInput('kind', 'cards');
    host.style.gridTemplateColumns = 'repeat(16, 30px)';
    const ids = Array.from({ length: 64 }, (_, i) => String(i));
    await update(...ids);
    animate.calls.reset();
    await update(...ids.reverse());
    expect(animate).not.toHaveBeenCalled();
  });
});
