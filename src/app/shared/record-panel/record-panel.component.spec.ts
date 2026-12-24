import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
import { RecordPanelComponent } from './record-panel.component';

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
      provideRouter([]),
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

  it('shows a character with the scoped portrait, category and tags and links to the zero-based chapter line', async () => {
    selection.select({ kind: 'character', id: 'ari' });
    await render();
    for (const text of ['Ari Marlow', 'Brisk', 'Lead', 'Sailing', 'House Heron', 'Raised at the harbor.', 'A blue tide']) {
      expect(host.textContent).toContain(text);
    }
    expect(portrait).toHaveBeenCalledWith(ari, undefined, 'b');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(image);
    expect(host.querySelector('a[href^="/character/ari"]')).not.toBeNull();
    expect(host.querySelector('a[href="/book/b?line=0"]')?.getAttribute('title')).toBe('Arrival');
  });

  it('shows a location and lets the writer select a resident or its parent', async () => {
    selection.select({ kind: 'location', id: 'harbor' });
    await render();
    for (const text of ['Bright Harbor', 'Settlement', 'Aster Coast', 'A busy quay.', 'Ari Marlow']) {
      expect(host.textContent).toContain(text);
    }
    expect(host.querySelector('img')?.getAttribute('src')).toBe(image);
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
