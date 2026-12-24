import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import type { Character } from '../../core/interfaces/character.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { WorldMapService } from '../../core/services/world-map.service';
import { ListMotionRender } from '../list-motion/list-motion.directive';
import { FilterDockService } from '../scope-filter/filter-dock.service';
import { EmptyClickDirective } from './empty-click.directive';
import { RecordPanelComponent } from './record-panel.component';

@Component({ template: '' })
class EmptyPageComponent {}

@Component({
  imports: [EmptyClickDirective],
  template: `<div appEmptyClick><div class="card" style="cursor: pointer"><b class="name">Mara</b></div><button type="button">New</button><p class="gap">.</p></div>`,
})
class EmptyClickHost {}

describe('RecordPanelComponent and EmptyClickDirective', () => {
  const image = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  const paintImage = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E%23paint';
  const project = {
    path: '/fiction',
    metadata: {
      books: [{ id: 'late', name: 'Late story', color: '#222', seriesId: 's2' }, { id: 'early', name: 'Early story', color: '#111', seriesId: 's1' }, { id: 'loose', name: 'Loose story', color: '#333' }],
      series: [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }], sagas: [],
      categories: [{ id: 'lead', name: 'Lead' }], tags: [{ id: 'sailing', name: 'Sailing' }],
      settings: {
        defaultCategory: 'lead',
        calendar: { name: 'Coast', suffix: 'CR', months: [{ name: 'Thaw', days: 30 }, { name: 'Gale', days: 30 }, { name: 'Salt', days: 40 }] },
        characterStyles: [{ id: 'ink', name: 'Ink' }, { id: 'paint', name: 'Paint' }], defaultCharacterStyle: 'ink',
      },
    },
  };
  const base = { category: 'guest', tags: ['quiet'], content: '**Raised** at the harbor.', prompts: [], created: new Date(0), modified: new Date(0), filePath: '/f/x.md', relativePath: 'x.md' };
  const mira: Character = {
    ...base, id: 'mira', name: 'Mira Salt', aliases: ['Salt'], books: ['early', 'late', 'loose'],
    bookCategories: { late: 'lead' }, bookTags: { late: ['sailing'] }, born: '330-03-09', died: '331',
    residence: [{ from: '330-03-09', place: 'harbor', note: 'lost at sea' }, { from: '331', place: 'coast' }],
    thumbnails: { ink: '[[img/ink.png]]', paint: '[[img/paint.png]]' },
  };
  const other: Character = { ...base, id: 'other', name: 'Other Person', books: ['late'], thumbnails: { ink: '[[img/o.png]]' } };

  it('displays character/location/House details, switches portrait styles, steps with reflow, hides on own page, and handles Escape/deletes', async () => {
    const people = new BehaviorSubject([mira, other]);
    const portrait = jasmine.createSpy().and.callFake(async (_c: Character, styleId?: string) => styleId === 'paint' ? paintImage : image);
    TestBed.configureTestingModule({ imports: [RecordPanelComponent], providers: [
      provideRouter([{ path: '**', component: EmptyPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: of(project) } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => people, loadThumbnailForCharacter: portrait } },
      { provide: HouseService, useValue: { houses$: of([{ id: 'heron', name: 'House Heron', characterIds: ['mira'], seatId: 'harbor', motto: 'Follow the tide' }]), loadCrest: () => Promise.resolve(image) } },
      { provide: LocationService, useValue: { getLocations: () => of([{ id: 'harbor', name: 'Bright Harbor', books: ['late'], type: 'settlement', content: 'A busy quay.' }, { id: 'coast', name: 'Aster Coast', books: [], destinationMapId: 'coast-map' }]), loadThumbnailForLocation: () => Promise.resolve(image) } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'book', bookId: 'late' }) } },
      { provide: WorldMapService, useValue: { load: () => Promise.resolve(), state$: of({ maps: [{ id: 'coast-map', map: { pins: [{ locationId: 'harbor' }] } }] }) } },
      { provide: ChapterMentionsService, useValue: { chaptersFor: () => of([{ bookId: 'late', line: 0, title: 'Arrival', code: '01' }]) } },
      { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(() => undefined) } },
    ] });
    const fixture = TestBed.createComponent(RecordPanelComponent);
    const selection = TestBed.inject(RecordSelectionService);
    const host: HTMLElement = fixture.nativeElement;
    const render = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    const reflow = spyOn(TestBed.inject(ListMotionRender), 'reflow');

    selection.setList([{ kind: 'character', id: 'mira' }, { kind: 'character', id: 'other' }]);
    selection.select({ kind: 'character', id: 'mira' });
    await render();
    for (const t of ['Mira Salt', 'Lead', 'Sailing', '9 Salt 330 CR', 'lost at sea', 'House Heron']) expect(host.textContent).toContain(t);
    expect(Array.from(host.querySelectorAll<HTMLElement>('.record-book-name')).map(e => e.textContent?.trim())).toEqual(['Early story', 'Late story', 'Loose story']);
    expect(reflow).toHaveBeenCalledTimes(1);

    // Style toggle persists across step & falls back when missing
    Array.from(host.querySelectorAll<HTMLButtonElement>('.record-style')).find(b => b.textContent?.trim() === 'Paint')!.click();
    await render();
    expect(host.querySelector('img')?.getAttribute('src')).toBe(paintImage);
    host.querySelector<HTMLButtonElement>('[aria-label="Next record"]')!.click();
    await render();
    expect(fixture.componentInstance.swapped()).toBe('on');
    expect(host.querySelector('.record-styles')).toBeNull();
    host.querySelector<HTMLButtonElement>('[aria-label="Previous record"]')!.click();
    await render();
    expect(fixture.componentInstance.swapped()).toBe('back');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(paintImage);

    // Residence click -> location; select House -> House
    Array.from(host.querySelectorAll<HTMLButtonElement>('.record-residence .record-fact-link')).find(b => b.textContent?.trim() === 'Bright Harbor')!.click();
    await render();
    expect(host.textContent).toContain('Aster Coast');
    selection.select({ kind: 'house', id: 'heron' });
    await render();
    expect(host.textContent).toContain('Follow the tide');

    // Hides on own page; ignores input/handled Escape; closes on unhandled Escape; clears deleted & skips Knowledge
    const router = TestBed.inject(Router);
    selection.select({ kind: 'character', id: 'mira' });
    await router.navigateByUrl('/character/mira?book=late');
    await render();
    expect(host.querySelector('.record-panel')).toBeNull();
    await router.navigateByUrl('/characters');
    await render();
    const input = host.appendChild(document.createElement('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(selection.selected?.id).toBe('mira');
    input.remove();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(selection.selected).toBeNull();

    selection.select({ kind: 'character', id: 'mira' });
    await render();
    people.next([]);
    await render();
    expect(selection.selected).toBeNull();
    selection.select({ kind: 'knowledge', id: 'note.md' });
    await render();
    expect(host.querySelector('aside')).toBeNull();
  });

  it('EmptyClickDirective clears selection only on uncovered empty-space clicks outside menus and editors', () => {
    const clear = jasmine.createSpy();
    const covered = signal(true);
    const router = { url: '/characters?book=b' };
    TestBed.configureTestingModule({ providers: [
      { provide: Router, useValue: router },
      { provide: RecordSelectionService, useValue: { clear } },
      { provide: FilterDockService, useValue: { covered } },
    ] });
    const f = TestBed.createComponent(EmptyClickHost);
    f.detectChanges();
    const click = (sel: string, moved = 0) => {
      const t = (f.nativeElement as HTMLElement).querySelector(sel)!;
      t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
      t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10 + moved, clientY: 10 }));
    };
    click('.name'); click('button'); click('.gap', 40);
    expect(clear).not.toHaveBeenCalled();
    click('.gap');
    expect(clear).toHaveBeenCalledTimes(1);
    covered.set(false); click('.gap');
    covered.set(true);
    const menu = document.body.appendChild(document.createElement('div')); menu.setAttribute('role', 'menu'); menu.textContent = 'Menu';
    click('.gap'); menu.remove();
    router.url = '/character/mara'; click('.gap');
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
