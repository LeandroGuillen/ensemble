import { CdkDrag } from '@angular/cdk/drag-drop';
import { By } from '@angular/platform-browser';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Character } from '../../../core/interfaces';
import { MetadataHelperService } from '../../../core/services/metadata-helper.service';
import { ProjectWriteProtectionService } from '../../../core/services/project-write-protection.service';
import { PromptService } from '../../../core/services/prompt.service';
import { WikiLinkTargetsService } from '../../../core/services/wiki-link-targets.service';
import { buildWikiLinkTargets } from '../../../core/utils/wiki-links.utils';
import { CharacterCompactViewComponent } from './character-compact-view/character-compact-view.component';
import { CharacterGalleryViewComponent } from './character-gallery-view/character-gallery-view.component';
import { CharacterGridViewComponent } from './character-grid-view/character-grid-view.component';
import { CharacterListViewComponent } from './character-list-view/character-list-view.component';
import { CharacterRenderScheduler } from './character-render-scheduler.service';

const makeMany = (count: number): Character[] => Array.from({ length: count }, (_, i) => ({
  id: `person-${i}`, name: `Person ${i}`, category: 'main', tags: [], books: ['a', 'b'],
  content: 'A character with a long biography. '.repeat(80), prompts: [],
  created: new Date(), modified: new Date(), relativePath: `${i}/${i}.md`, filePath: `/throwaway/${i}/${i}.md`,
}));

describe('Character views', () => {
  it('handles CharacterGridView card actions, accessibility, [[C#]] links, and read-only mode', async () => {
    await TestBed.configureTestingModule({
      imports: [CharacterGridViewComponent],
      providers: [
        { provide: MetadataHelperService, useValue: { getCategoryName: () => 'Main', getCategoryColor: () => '#3b82f6' } },
        { provide: WikiLinkTargetsService, useValue: { recordName$: () => of(buildWikiLinkTargets([{
          folder: 'characters', route: 'character', singular: 'Character',
          targets: [{ id: 'c', name: 'C#', relativePath: 'c/c.md' }, { id: 'u', name: 'Unit#7', relativePath: 'u/u.md' }],
        }]).recordName) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CharacterGridViewComponent);
    const component = fixture.componentInstance;
    const root: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput('characters', [{ id: 'mara', name: 'Mara Vell', tags: [], category: 'main', content: 'Writes [[C#]] for [[Unit#7]].' }]);
    fixture.detectChanges();

    expect(root.querySelector('.character-description')?.textContent?.trim()).toBe('Writes C# for Unit#7.');
    const card = root.querySelector<HTMLElement>('.character-card')!;
    expect(card.getAttribute('role')).toBeNull();
    expect(Array.from(card.querySelectorAll('button')).map(b => b.getAttribute('aria-label'))).toEqual(['Edit Mara Vell', 'Duplicate Mara Vell', 'Delete Mara Vell']);

    const picked = spyOn(component.characterPick, 'emit');
    const opened = spyOn(component.characterClick, 'emit');
    const duplicated = spyOn(component.characterDuplicate, 'emit');
    const deleted: string[] = [];
    component.characterDelete.subscribe(e => { e.event.stopPropagation(); deleted.push(e.character.id); });

    root.querySelector<HTMLButtonElement>('.duplicate-btn')!.click();
    root.querySelector<HTMLButtonElement>('.delete-btn')!.click();
    expect(duplicated).toHaveBeenCalledTimes(1);
    expect(deleted).toEqual(['mara']);
    expect(opened).not.toHaveBeenCalled();

    fixture.componentRef.setInput('recordPanel', true);
    fixture.detectChanges();
    card.click();
    expect(picked).toHaveBeenCalledTimes(1);
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    root.querySelector<HTMLButtonElement>('.edit-btn')!.click();
    expect(opened).toHaveBeenCalledTimes(3);

    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/project';
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    duplicated.calls.reset();
    deleted.length = 0;
    for (const sel of ['.duplicate-btn', '.delete-btn']) {
      const btn = root.querySelector<HTMLButtonElement>(sel)!;
      expect(btn.disabled).toBeTrue();
      btn.click();
    }
    expect(duplicated).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
  });

  it('keeps gallery PoV stars visible while truncating long names', async () => {
    await TestBed.configureTestingModule({ imports: [CharacterGalleryViewComponent] }).compileComponents();
    const fixture = TestBed.createComponent(CharacterGalleryViewComponent);
    fixture.componentRef.setInput('characters', [{ id: 'long', name: 'Dessir Galsea with a very long character name', tags: [] }]);
    fixture.componentRef.setInput('povCharacterIds', new Set(['long']));
    fixture.componentRef.setInput('thumbnailSize', 'small');
    fixture.detectChanges();
    for (let i = 0; i < 50 && !fixture.nativeElement.querySelector('.gallery-name'); i++) await new Promise(r => setTimeout(r, 20));
    const grid = fixture.nativeElement.querySelector('.character-gallery-view') as HTMLElement;
    grid.style.width = '100px';
    grid.style.gridTemplateColumns = 'minmax(0, 1fr)';
    const name = fixture.nativeElement.querySelector('.gallery-name') as HTMLElement;
    expect(name.querySelector('.pov-star')!.getBoundingClientRect().right).toBeLessThanOrEqual(name.getBoundingClientRect().right);
    const label = name.querySelector('.character-name-text') as HTMLElement;
    expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
  });

  it('highlights by nav occurrence across views and renders book-specific tags', fakeAsync(() => {
    for (const Ctor of [CharacterGridViewComponent, CharacterListViewComponent, CharacterCompactViewComponent, CharacterGalleryViewComponent]) {
      const view = Object.assign(Object.create(Ctor.prototype), { selectedNavIndex: 3, navIndexOffset: 2 });
      expect(view.isOccurrenceSelected(0)).toBeFalse();
      expect(view.isOccurrenceSelected(1)).toBeTrue();
    }
    const tags = [{ id: 'noble', name: 'Noble', color: '#eee' }, { id: 'tide', name: 'Tide Touched', color: '#088' }, { id: 'main-only', name: 'Main Only', color: '#777' }];
    const base = { category: '', prompts: [], content: '', relativePath: '', filePath: '', created: new Date(0), modified: new Date(0) };
    const ilse: Character = { ...base, id: 'ilse', name: 'Ilse', tags: ['noble', 'main-only'], books: ['tidebreak'], bookTags: { tidebreak: ['tide', 'noble'] } };
    const bookOnly: Character = { ...base, id: 'book-only', name: 'Book Only', tags: [], books: ['tidebreak'], bookTags: { tidebreak: ['noble'] } };
    const metadataHelper = { getCategoryName: () => '', getCategoryColor: () => '#eee', getTagName: (id: string) => tags.find(t => t.id === id)!.name };

    for (const { view, sel } of [
      { view: CharacterGridViewComponent, sel: '.character-tags .tag-chip' },
      { view: CharacterListViewComponent, sel: '.list-item-tags .tag' },
      { view: CharacterCompactViewComponent, sel: '.compact-item-tags .tag' },
    ]) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [view], providers: [provideRouter([]), { provide: MetadataHelperService, useValue: metadataHelper }, { provide: PromptService, useValue: { prompts$: of([]) } }] });
      const fixture = TestBed.createComponent<unknown>(view);
      fixture.componentRef.setInput('characters', [ilse, bookOnly]);
      fixture.componentRef.setInput('tags', tags);
      const chips = (id: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(`[data-character-id="${id}"] ${sel}`), el => el.textContent?.trim());
      fixture.componentRef.setInput('categoryContextBookId', 'tidebreak');
      fixture.detectChanges();
      tick(16);
      expect(chips('ilse')).toEqual(['Noble', 'Tide Touched']);
      expect(chips('book-only')).toEqual(['Noble']);
      fixture.componentRef.setInput('categoryContextBookId', '');
      fixture.detectChanges();
      expect(chips('ilse')).toEqual(['Noble', 'Main Only']);
      expect(chips('book-only')).toEqual([]);
      fixture.destroy();
    }
  }));

  it('bounds progressive rendering across groups, pauses/cancels cleanly, and preserves edits/drag data', fakeAsync(() => {
    const setup = (view: typeof CharacterGridViewComponent | typeof CharacterListViewComponent) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [view],
        providers: [provideRouter([]), { provide: MetadataHelperService, useValue: { getCategoryName: () => 'Main', getCategoryColor: () => '#123' } }, { provide: PromptService, useValue: { prompts$: of([]) } }],
      });
    };
    setup(CharacterGridViewComponent);
    const records = makeMany(200);
    const groups = [0, 1].map(offset => {
      const f = TestBed.createComponent(CharacterGridViewComponent);
      f.componentRef.setInput('characters', records.slice(offset * 60, offset * 60 + 60));
      f.detectChanges();
      return f;
    });
    const countOf = () => groups.reduce((n, f) => n + f.nativeElement.querySelectorAll('.character-item').length, 0);
    const scheduler = TestBed.inject(CharacterRenderScheduler);
    tick(16);
    expect(countOf()).toBeGreaterThan(0);
    expect(countOf()).toBeLessThanOrEqual(12);
    scheduler.pause();
    const paused = countOf();
    tick(100);
    expect(countOf()).toBe(paused);
    scheduler.resume();
    tick(1000);
    expect(countOf()).toBe(120);
    groups.forEach(f => f.destroy());

    const fixture = TestBed.createComponent(CharacterGridViewComponent);
    fixture.componentRef.setInput('characters', records.slice(0, 60));
    fixture.componentRef.setInput('navIndexOffset', 100);
    fixture.componentRef.setInput('dndEnabled', true);
    fixture.detectChanges();
    tick(16);
    const firstCard = fixture.nativeElement.querySelector('.character-item');
    const next = [records[59], { ...records[0], name: 'Edited' }, records[1]];
    fixture.componentRef.setInput('characters', next);
    fixture.componentRef.setInput('selectedNavIndex', 101);
    fixture.detectChanges();
    tick(1000);
    const cards: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.character-item[data-nav-index]'));
    expect(cards.map(c => c.dataset['characterId'])).toEqual(next.map(c => c.id));
    expect(cards[1]).toBe(firstCard);
    expect(cards[1].classList.contains('selected')).toBeTrue();
    expect(fixture.debugElement.queryAll(By.directive(CdkDrag)).map(el => el.injector.get(CdkDrag).data)).toEqual(next);
    fixture.destroy();

    setup(CharacterListViewComponent);
    const list = TestBed.createComponent(CharacterListViewComponent);
    list.componentRef.setInput('characters', makeMany(2000));
    list.detectChanges();
    expect(list.nativeElement.querySelectorAll('.character-item').length).toBeLessThanOrEqual(24);
    const rendered = spyOn(TestBed.inject(CharacterRenderScheduler).rendered$, 'next');
    list.destroy();
    tick(5000);
    expect(rendered).not.toHaveBeenCalled();
  }));
});
