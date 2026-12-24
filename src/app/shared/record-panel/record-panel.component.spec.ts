import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
import { RecordPanelComponent } from './record-panel.component';

@Component({ template: '' })
class EmptyPageComponent {}

describe('RecordPanelComponent', () => {
  const image = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  const ari: Character = {
    id: 'ari', name: 'Ari Marlow', aliases: ['Brisk'], content: '**Raised** at the harbor.',
    category: 'guest', tags: ['quiet'], books: ['b'], bookCategories: { b: 'lead' }, bookTags: { b: ['sailing'] },
    residence: [{ from: '300', place: 'harbor' }], prompts: [], created: new Date(0), modified: new Date(0),
    filePath: '/fiction/characters/ari/ari.md', relativePath: 'ari/ari.md',
  };
  let people: BehaviorSubject<Character[]>;
  let selection: RecordSelectionService;
  let fixture: ComponentFixture<RecordPanelComponent>;
  let host: HTMLElement;
  let portrait: jasmine.Spy;

  beforeEach(() => {
    people = new BehaviorSubject([ari]);
    portrait = jasmine.createSpy('portrait').and.resolveTo(image);
    TestBed.configureTestingModule({ imports: [RecordPanelComponent], providers: [
      provideRouter([{ path: '**', component: EmptyPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: of({ path: '/fiction', metadata: {
        books: [{ id: 'b', name: 'A blue tide' }], categories: [{ id: 'lead', name: 'Lead' }], tags: [{ id: 'sailing', name: 'Sailing' }],
      } }) } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => people, loadThumbnailForCharacter: portrait } },
      { provide: HouseService, useValue: {
        houses$: of([{ id: 'heron', name: 'House Heron', characterIds: ['ari'], seatId: 'harbor', motto: 'Follow the tide' }]),
        loadCrest: () => Promise.resolve(image),
      } },
      { provide: LocationService, useValue: {
        getLocations: () => of([
          { id: 'harbor', name: 'Bright Harbor', books: ['b'], type: 'settlement', content: 'A busy quay.' },
          { id: 'coast', name: 'Aster Coast', books: [], destinationMapId: 'coast-map' },
        ]), loadThumbnailForLocation: () => Promise.resolve(image),
      } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'book', bookId: 'b' }) } },
      { provide: WorldMapService, useValue: {
        load: () => Promise.resolve(),
        state$: of({ maps: [{ id: 'coast-map', map: { pins: [{ locationId: 'harbor' }] } }] }),
      } },
      { provide: ChapterMentionsService, useValue: {
        chaptersFor: () => of([{ bookId: 'b', line: 0, title: 'Arrival', code: '01' }]),
      } },
      { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(() => undefined) } },
    ] });
    fixture = TestBed.createComponent(RecordPanelComponent);
    selection = TestBed.inject(RecordSelectionService);
    host = fixture.nativeElement;
  });

  async function render() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('hides on the page of the record it shows and comes back afterwards', async () => {
    const router = TestBed.inject(Router);
    const panel = () => host.querySelector('.record-panel');
    selection.select({ kind: 'character', id: 'ari' });
    await router.navigateByUrl('/character/ari?book=b');
    await render();
    expect(panel()).toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(selection.selected?.id).toBe('ari');

    await router.navigateByUrl('/character/someone-else');
    await render();
    expect(panel()).not.toBeNull();
    await router.navigateByUrl('/characters');
    await render();
    expect(panel()).not.toBeNull();
  });

  it('shows a character with the scoped portrait, category and tags and links to the zero-based chapter line', async () => {
    selection.select({ kind: 'character', id: 'ari' });
    await render();
    for (const text of ['Ari Marlow', 'Brisk', 'Lead', 'Sailing', 'House Heron', 'Raised at the harbor.', 'A blue tide']) {
      expect(host.textContent).toContain(text);
    }
    expect(portrait).toHaveBeenCalledWith(ari, undefined, 'b');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(image);
    expect(host.querySelector('a[href^="/character/ari"]')).not.toBeNull();
    expect(host.querySelector('a[href="/book/b"]')?.textContent).toContain('A blue tide');
    expect(host.querySelector('.record-book-row.current')?.textContent).toContain('A blue tide');
    expect(host.querySelector('a[href*="line="]')).toBeNull();
    expect(host.textContent).not.toContain('Arrival');
  });

  it('shows a location and lets the writer select a resident or its parent', async () => {
    selection.select({ kind: 'location', id: 'harbor' });
    await render();
    for (const text of ['Bright Harbor', 'Settlement', 'Aster Coast', 'A busy quay.', 'Ari Marlow']) {
      expect(host.textContent).toContain(text);
    }
    expect(host.querySelector('img')?.getAttribute('src')).toBe(image);
    expect(host.querySelector('a[href*="line="]')).toBeNull();
    const buttons = Array.from(host.querySelectorAll('button'));
    buttons.find(button => button.textContent === 'Ari Marlow')!.click();
    expect(selection.selected).toEqual(jasmine.objectContaining({ kind: 'character', id: 'ari' }));
  });

  it('shows a House with crest, motto, members and seat', async () => {
    selection.select({ kind: 'house', id: 'heron' });
    await render();
    for (const text of ['House Heron', 'Follow the tide', 'Members', 'Ari Marlow', 'Seat', 'Bright Harbor']) {
      expect(host.textContent).toContain(text);
    }
    expect(host.querySelector('img')?.getAttribute('src')).toBe(image);
    expect(host.querySelector('a[href^="/house/heron"]')).not.toBeNull();
    expect(host.querySelector('a[href*="line="]')).toBeNull();
  });

  it('steps within the visible list, hides stepping outside it and closes on request', async () => {
    selection.setList([{ kind: 'house', id: 'heron' }, { kind: 'character', id: 'ari' }]);
    selection.select({ kind: 'house', id: 'heron' });
    await render();
    expect(host.textContent).toContain('1 of 2');
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Previous record"]')?.disabled).toBeTrue();
    host.querySelector<HTMLButtonElement>('[aria-label="Next record"]')!.click();
    await render();
    expect(host.textContent).toContain('2 of 2');
    selection.setList([]);
    await render();
    expect(host.querySelector('[aria-label="Previous record"]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[aria-label="Close record panel"]')!.click();
    await render();
    expect(host.querySelector('aside')).toBeNull();
  });

  it('announces that the page makes room, and changes only the sheet for another record', async () => {
    const reflow = spyOn(TestBed.inject(ListMotionRender), 'reflow');
    await render();
    expect(reflow).not.toHaveBeenCalled();
    selection.setList([{ kind: 'house', id: 'heron' }, { kind: 'character', id: 'ari' }]);
    selection.select({ kind: 'house', id: 'heron' });
    await render();
    const next = host.querySelector('[aria-label="Next record"]');
    const sheet = host.querySelector('.record-scroll');
    expect(fixture.componentInstance.swapped()).toBeNull();
    selection.step(1);
    await render();
    expect(fixture.componentInstance.swapped()).toBe('on');
    expect(host.querySelector('.from-start')).toBeNull();
    expect(host.querySelector('[aria-label="Next record"]')).toBe(next);
    expect(host.querySelector('.record-scroll')).not.toBe(sheet);
    selection.step(-1);
    await render();
    expect(fixture.componentInstance.swapped()).toBe('back');
    expect(host.querySelector('.from-start')).not.toBeNull();
    expect(reflow).toHaveBeenCalledTimes(1);
    selection.clear();
    await render();
    expect(reflow).toHaveBeenCalledTimes(2);
    selection.select({ kind: 'house', id: 'heron' });
    await render();
    expect(fixture.componentInstance.swapped()).toBeNull();
  });

  it('leaves handled or editable Escape alone and closes on an unhandled Escape', async () => {
    selection.select({ kind: 'character', id: 'ari' });
    await render();
    const input = document.createElement('input');
    host.appendChild(input);
    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(escape());
    expect(selection.selected?.id).toBe('ari');
    const handled = escape();
    handled.preventDefault();
    window.dispatchEvent(handled);
    expect(selection.selected?.id).toBe('ari');
    window.dispatchEvent(escape());
    expect(selection.selected).toBeNull();
    input.remove();
  });

  it('clears a deleted character and skips Knowledge selections', async () => {
    selection.select({ kind: 'character', id: 'ari' });
    await render();
    people.next([]);
    await render();
    expect(selection.selected).toBeNull();
    selection.select({ kind: 'knowledge', id: 'fiction.md' });
    await render();
    expect(host.querySelector('aside')).toBeNull();
    expect(selection.selected?.kind).toBe('knowledge');
  });
});

describe('RecordPanelComponent facts, books and portrait styles', () => {
  const image = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  const paintImage = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E%23paint';
  const project = {
    path: '/fiction',
    metadata: {
      books: [
        { id: 'late', name: 'Late story', color: '#222222', seriesId: 'second' },
        { id: 'early', name: 'Early story', color: '#111111', seriesId: 'first' },
        { id: 'loose', name: 'Loose story', color: '#333333' },
      ],
      series: [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }],
      sagas: [],
      categories: [{ id: 'lead', name: 'Lead' }],
      tags: [{ id: 'sailing', name: 'Sailing' }],
      settings: {
        defaultCategory: 'lead',
        calendar: {
          name: 'Coast Reckoning', suffix: 'CR',
          months: [{ name: 'Thaw', days: 30 }, { name: 'Gale', days: 30 }, { name: 'Salt', days: 40 }],
        },
        characterStyles: [{ id: 'ink', name: 'Ink' }, { id: 'paint', name: 'Paint' }],
        defaultCharacterStyle: 'ink',
      },
    },
  };
  const baseCharacter = {
    category: 'lead', tags: ['sailing'], content: '**Raised** at the harbor.', prompts: [],
    created: new Date(0), modified: new Date(0), filePath: '/fiction/characters/x/x.md', relativePath: 'x/x.md',
  };
  const mira: Character = {
    ...baseCharacter, id: 'mira', name: 'Mira Salt', aliases: ['Salt'],
    books: ['early', 'late', 'loose'],
    born: '330-03-09', died: '331',
    residence: [
      { from: '330-03-09', place: 'harbor', note: 'lost at sea' },
      { from: '331', place: 'coast' },
    ],
    thumbnails: { ink: '[[img/mira-ink.png]]', paint: '[[img/mira-paint.png]]' },
  };
  const other: Character = {
    ...baseCharacter, id: 'other', name: 'Other Person', books: ['late'],
    thumbnails: { ink: '[[img/other-ink.png]]' },
  };
  let people: BehaviorSubject<Character[]>;
  let selection: RecordSelectionService;
  let fixture: ComponentFixture<RecordPanelComponent>;
  let host: HTMLElement;
  let portrait: jasmine.Spy;

  beforeEach(() => {
    people = new BehaviorSubject([mira, other]);
    portrait = jasmine.createSpy('portrait').and.callFake(async (_character: Character, styleId?: string) =>
      styleId === 'paint' ? paintImage : image);
    TestBed.configureTestingModule({ imports: [RecordPanelComponent], providers: [
      provideRouter([{ path: '**', component: EmptyPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: of(project) } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => people, loadThumbnailForCharacter: portrait } },
      { provide: HouseService, useValue: {
        houses$: of([{ id: 'heron', name: 'House Heron', characterIds: ['mira'], seatId: 'harbor', motto: 'Follow the tide' }]),
        loadCrest: () => Promise.resolve(image),
      } },
      { provide: LocationService, useValue: {
        getLocations: () => of([
          { id: 'harbor', name: 'Bright Harbor', books: ['late'], type: 'settlement', content: 'A busy quay.' },
          { id: 'coast', name: 'Aster Coast', books: [], destinationMapId: 'coast-map' },
        ]), loadThumbnailForLocation: () => Promise.resolve(image),
      } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'book', bookId: 'late' }) } },
      { provide: WorldMapService, useValue: {
        load: () => Promise.resolve(),
        state$: of({ maps: [{ id: 'coast-map', map: { pins: [{ locationId: 'harbor' }] } }] }),
      } },
      { provide: ChapterMentionsService, useValue: { chaptersFor: () => of([]) } },
      { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(() => undefined) } },
    ] });
    fixture = TestBed.createComponent(RecordPanelComponent);
    selection = TestBed.inject(RecordSelectionService);
    host = fixture.nativeElement;
  });

  async function render() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows calendar-formatted life facts, linked places and Houses, and books in shelf order with the current one marked', async () => {
    selection.setList([{ kind: 'character', id: 'mira' }]);
    selection.select({ kind: 'character', id: 'mira' });
    await render();

    for (const text of ['Mira Salt', 'Salt', 'Lead', 'Sailing', 'Born', '9 Salt 330 CR', 'Died', '331 CR', 'Lived in', 'House', 'House Heron', 'Books']) {
      expect(host.textContent).toContain(text);
    }
    const residenceNames = Array.from(host.querySelectorAll<HTMLButtonElement>('.record-residence .record-fact-link'))
      .map(button => button.textContent?.trim());
    expect(residenceNames).toEqual(['Bright Harbor', 'Aster Coast']);
    expect(host.querySelector('.record-residence-detail')?.textContent).toContain('9 Salt 330 CR');
    expect(host.textContent).toContain('lost at sea');

    const bookNames = Array.from(host.querySelectorAll<HTMLElement>('.record-book-name')).map(link => link.textContent?.trim());
    expect(bookNames).toEqual(['Early story', 'Late story', 'Loose story']);
    const current = host.querySelector<HTMLElement>('.record-book-row.current');
    expect(current?.textContent).toContain('Late story');
    expect(current?.querySelector('a')?.getAttribute('aria-current')).toBe('page');
    expect(host.querySelectorAll('.record-book-row.current').length).toBe(1);

    // The excerpt comes after the facts and the books.
    const text = host.querySelector('.record-body')!.textContent || '';
    expect(text.indexOf('Raised at the harbor.')).toBeGreaterThan(text.indexOf('Loose story'));

    Array.from(host.querySelectorAll<HTMLButtonElement>('.record-residence .record-fact-link'))
      .find(button => button.textContent?.trim() === 'Bright Harbor')!.click();
    expect(selection.selected).toEqual(jasmine.objectContaining({ kind: 'location', id: 'harbor' }));
    await render();
    expect(host.textContent).toContain('Bright Harbor');
    expect(host.textContent).toContain('Settlement');
    expect(host.textContent).toContain('Residents');
  });

  it('switches the portrait style without writing, remembers it while stepping, and falls back when a style is missing', async () => {
    selection.setList([{ kind: 'character', id: 'mira' }, { kind: 'character', id: 'other' }]);
    selection.select({ kind: 'character', id: 'mira' });
    await render();

    expect(portrait).toHaveBeenCalledWith(mira, undefined, 'late');
    const styles = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.record-style'));
    expect(styles().map(button => button.textContent?.trim())).toEqual(['Ink', 'Paint']);
    expect(styles().find(button => button.textContent?.trim() === 'Ink')?.getAttribute('aria-pressed')).toBe('true');

    styles().find(button => button.textContent?.trim() === 'Paint')!.click();
    await render();
    expect(portrait).toHaveBeenCalledWith(mira, 'paint', 'late');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(paintImage);
    expect(styles().find(button => button.textContent?.trim() === 'Paint')?.getAttribute('aria-pressed')).toBe('true');

    host.querySelector<HTMLButtonElement>('[aria-label="Next record"]')!.click();
    await render();
    expect(host.textContent).toContain('Other Person');
    expect(host.querySelector('.record-styles')).toBeNull();
    expect(portrait).toHaveBeenCalledWith(other, undefined, 'late');

    host.querySelector<HTMLButtonElement>('[aria-label="Previous record"]')!.click();
    await render();
    expect(portrait).toHaveBeenCalledWith(mira, 'paint', 'late');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(paintImage);
  });

  it('keeps facts for places and Houses and lists their books simply', async () => {
    selection.select({ kind: 'location', id: 'harbor' });
    await render();
    for (const text of ['Bright Harbor', 'Settlement', 'Residents', 'Mira Salt', 'A busy quay.']) {
      expect(host.textContent).toContain(text);
    }
    expect(host.querySelectorAll('.record-book-name').length).toBe(1);
    expect(host.querySelector('a[href="/book/late"]')).not.toBeNull();
    expect(host.querySelector('a[href*="line="]')).toBeNull();

    selection.select({ kind: 'house', id: 'heron' });
    await render();
    for (const text of ['House Heron', 'Follow the tide', 'Seat', 'Bright Harbor', 'Members', 'Mira Salt']) {
      expect(host.textContent).toContain(text);
    }
    expect(host.querySelector('a[href*="line="]')).toBeNull();
  });
});
