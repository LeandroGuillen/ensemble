import { Component, Input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ListMotionDirective, ListMotionRender } from './list-motion.directive';

@Component({
  selector: 'app-motion-picture',
  template: '<i></i>',
  styles: 'i { display: block; width: 12px; height: 12px; }',
})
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

  const update = async (...ids: string[]) => {
    fixture.componentRef.setInput('items', ids.map(id => ({ id, label: id })));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const item = (id: string) => host.querySelector<HTMLElement>(`[data-list-motion-key="${id}"]`)!;
  const copy = () => host.querySelector<HTMLElement>('.list-motion-leaving button');
  const finish = (animation: Animation) => animation.onfinish?.call(animation, {} as AnimationPlaybackEvent);

  beforeEach(async () => {
    const matchMedia = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake(query => {
      const preference = matchMedia(query);
      if (query === '(prefers-reduced-motion: reduce)') {
        Object.defineProperty(preference, 'matches', { get: () => reduced });
      }
      return preference;
    });
    reduced = false;
    animate = spyOn(HTMLElement.prototype, 'animate').and.callThrough();
    fixture = TestBed.createComponent(MotionHost);
    fixture.detectChanges();
    await fixture.whenStable();
    host = fixture.nativeElement.firstElementChild;
  });

  it('moves retained cards, enters new ones and hides leaving copies from navigation', async () => {
    expect(animate).not.toHaveBeenCalled();
    const retained = item('c');
    const retainedLeft = retained.getBoundingClientRect().left;
    await update('c', 'a', 'd');

    expect(item('c')).toBe(retained);
    retained.getAnimations()[0].currentTime = 0;
    expect(retained.getBoundingClientRect().left).toBeCloseTo(retainedLeft, 0);
    expect(item('d').getAnimations()[0].effect?.getTiming().duration).toBe(240);
    const leaving = copy()!;
    expect(leaving.textContent).toBe('b');
    expect(leaving.inert).toBeTrue();
    expect(leaving.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(host.querySelectorAll('[data-nav-index]'), node => node.textContent)).toEqual(['c', 'a', 'd']);
    expect(host.scrollHeight).toBe(30);

    for (const call of animate.calls.all()) finish(call.returnValue);
    expect(copy()).toBeNull();
    expect(host.hasAttribute('style')).toBeTrue(); // The fixture's original grid styles.
    expect(host.style.isolation).toBe('');
    expect(retained.style.transform).toBe('');
    expect(retained.getAnimations()).toEqual([]);
  });

  it('restarts retained cards and returning copies from their current visual positions', async () => {
    await update('c', 'a', 'd');
    const retained = item('c');
    const current = retained.getAnimations()[0];
    current.currentTime = 90;
    const left = retained.getBoundingClientRect().left;
    const leaving = copy()!;
    leaving.getAnimations()[0].currentTime = 90;
    const ghostLeft = leaving.getBoundingClientRect().left;

    await update('a', 'b', 'c');
    expect(current.playState).toBe('idle');
    retained.getAnimations()[0].currentTime = 0;
    item('b').getAnimations()[0].currentTime = 0;
    expect(retained.getBoundingClientRect().left).toBeCloseTo(left, 0);
    expect(item('b').getBoundingClientRect().left).toBeCloseTo(ghostLeft, 0);
    expect(host.querySelectorAll('.list-motion-leaving button').length).toBe(1);
    expect(copy()?.textContent).toBe('d');
  });

  it('skips content-only updates, reduced-motion changes and a simultaneous mode change', async () => {
    fixture.componentRef.setInput('items', [{ id: 'a', label: 'Updated portrait' }, ...fixture.componentInstance.items.slice(1)]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(item('a').textContent).toBe('Updated portrait');
    expect(animate).not.toHaveBeenCalled();

    reduced = true;
    await update('c', 'd');
    expect(animate).not.toHaveBeenCalled();
    reduced = false;
    fixture.componentRef.setInput('mode', 'list');
    await update('d', 'b');
    expect(animate).not.toHaveBeenCalled();
  });

  it('only fades groups that are added or removed', async () => {
    fixture.componentRef.setInput('kind', 'groups');
    await update('c', 'a', 'd');
    expect(item('c').getAnimations()).toEqual([]);
    expect(animate.calls.count()).toBe(2);
    expect(animate.calls.allArgs().every(([frames]) => (frames as Keyframe[]).every(frame => !('transform' in frame)))).toBeTrue();
  });

  it('delays the empty message until the leaving interval ends', async () => {
    fixture.componentRef.setInput('kind', 'empty');
    await update('empty');
    const animation = item('empty').getAnimations()[0];
    expect(animation.effect?.getTiming()).toEqual(jasmine.objectContaining({ delay: 240, duration: 120, fill: 'backwards' }));
    expect(copy()).toBeNull();
  });

  it('skips motion when more than sixty cards are in a dense viewport', async () => {
    host.style.gridTemplateColumns = 'repeat(16, 30px)';
    const ids = Array.from({ length: 64 }, (_, index) => String(index));
    await update(...ids);
    expect(animate).not.toHaveBeenCalled();
    await update(...ids.reverse());
    expect(animate).not.toHaveBeenCalled();
  });

  it('keeps the styles of leaving cards when the last one goes', async () => {
    fixture.componentRef.setInput('pictures', true);
    await update('a', 'b', 'c');
    const styles = document.querySelectorAll('style').length;
    await update();
    expect(getComputedStyle(copy()!.querySelector('i')!).width).toBe('12px');
    for (const call of animate.calls.all()) finish(call.returnValue);
    expect(host.children.length).toBe(0);
    expect(document.querySelectorAll('style').length).toBe(styles - 1);
  });

  it('keeps styles that are removed after the copies were made', async () => {
    fixture.componentRef.setInput('pictures', true);
    await update('a', 'b', 'c');
    const style = Array.from(document.head.querySelectorAll('style')).find(node => node.textContent?.includes('width: 12px'))!;
    await update('a', 'b');
    const layer = host.querySelector('.list-motion-leaving')!;
    expect(layer.querySelector('style')).toBeNull();
    style.remove();
    await new Promise(resolve => setTimeout(resolve));
    expect(getComputedStyle(copy()!.querySelector('i')!).width).toBe('12px');
    document.head.append(style);
  });

  it('moves nothing when the list is replaced together with its mode', async () => {
    fixture.componentRef.setInput('mode', 'other');
    await update('c', 'x');
    expect(animate).not.toHaveBeenCalled();
    await update('x');
    expect(animate).toHaveBeenCalled();
  });

  it('keeps moving when only the list itself resizes, as when a scrollbar goes', async () => {
    await update('c', 'a');
    host.style.width = `${host.getBoundingClientRect().width - 12}px`;
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(item('c').getAnimations().length).toBe(1);
  });

  it('moves its cards when an announced change makes the page narrower', async () => {
    host.style.overflow = 'auto';
    const last = item('c').getBoundingClientRect();
    TestBed.inject(ListMotionRender).reflow();
    host.style.width = '170px';
    host.style.gridTemplateColumns = 'repeat(2, 80px)';
    TestBed.tick();
    await fixture.whenStable();
    expect(item('a').getAnimations()).toEqual([]);
    const [motion] = item('c').getAnimations();
    motion.pause();
    motion.currentTime = 0;
    expect(item('c').getBoundingClientRect().left).toBeCloseTo(last.left, 0);
    expect(host.style.overflowX).toBe('hidden');
    for (const call of animate.calls.all()) finish(call.returnValue);
    expect(host.style.overflowX).toBe('auto');
  });

  it('cleans up motion when destroyed', async () => {
    await update('c', 'a', 'd');
    expect(copy()).not.toBeNull();
    fixture.destroy();
    expect(copy()).toBeNull();
    expect(animate.calls.all().every(call => call.returnValue.playState === 'idle')).toBeTrue();
  });
});
