import { ElementRef } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { bookPlanEditorGuard } from '../../core/guards/book-plan-editor.guard';
import { BookPlanState } from '../../core/services/book-plan.service';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { TimelineContext } from '../../core/services/timeline.service';
import { parseBookPlan } from '../../core/utils/book-plan.utils';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { StoryChapter } from '../../core/utils/timeline.utils';
import { buildWikiLinkTargets } from '../../core/utils/wiki-links.utils';
import { DEFAULT_CALENDAR } from '../../core/utils/world-date.utils';
import { BookPlanComponent } from './book-plan.component';
import { ChapterPeopleComponent } from './chapter-people.component';
import { OVERSCROLL_DECAY, OVERSCROLL_EDGE_GRACE_MS, OVERSCROLL_THRESHOLD, OverscrollTracker } from './overscroll';
import { StoryTimeComponent } from './story-time/story-time.component';

describe('BookPlan feature', () => {
  it('previews, confirms, handles ambiguous suggestions, refuses stale state, and jumps to mentions', () => {
    const component: BookPlanComponent = Object.create(BookPlanComponent.prototype);
    const ben = [{ id: 'b', name: 'Ben', aliases: ['Benny'], relativePath: 'ben/ben.md' }];
    const targets = buildWikiLinkTargets([{ targets: ben, folder: 'characters', route: 'character', singular: 'Character' }]);
    const editor = { applyUndoableChanges: jasmine.createSpy(), focus: jasmine.createSpy() };
    const notifications = { showWarning: jasmine.createSpy() };
    const mkState = (text: string): BookPlanState => ({
      bookId: 'book1', relativePath: 'one.plan.md', text, parsed: parseBookPlan(text),
      drafts: {}, dirty: false, conflict: null, revision: 1, error: null,
    });
    Object.assign(component, {
      bookId: 'book1', characters: ben, linkSuggestions: targets.suggestions, linkResolver: targets.resolve,
      state: mkState('Ben meets Benny.'), editor, notifications,
    });

    component.previewCharacterLinks();
    expect(component.linkPreview?.count).toBe(2);
    component.confirmCharacterLinks();
    expect(editor.applyUndoableChanges).toHaveBeenCalledOnceWith([
      { from: 0, to: 3, insert: '[[Ben]]' }, { from: 10, to: 15, insert: '[[Ben|Benny]]' },
    ]);
    expect(component.linkReport?.count).toBe(2);

    // Refuses stale confirmation across mutations
    for (const mutate of [
      () => { component.state!.text = 'Edited'; },
      () => { component.state!.bookId = 'book2'; },
      () => { component.state!.revision++; },
      () => { component.state!.conflict = 'external'; },
      () => { component.linkSuggestions = []; },
    ]) {
      editor.applyUndoableChanges.calls.reset();
      notifications.showWarning.calls.reset();
      component.state = mkState('Ben meets Benny.');
      component.linkSuggestions = targets.suggestions;
      component.previewCharacterLinks();
      mutate();
      component.confirmCharacterLinks();
      expect(editor.applyUndoableChanges).not.toHaveBeenCalled();
      expect(notifications.showWarning).toHaveBeenCalled();
    }

    // Ambiguous first-name suggestion linked only when checked
    const mara = [{ id: 'm', name: 'Mara Vell', relativePath: 'mara/mara.md' }];
    const mt = buildWikiLinkTargets([{ targets: mara, folder: 'characters', route: 'character', singular: 'Character' }]);
    Object.assign(component, { characters: mara, linkSuggestions: mt.suggestions, linkResolver: mt.resolve });
    for (const selected of [false, true]) {
      component.state = mkState('Mara meets Mara Vell.');
      component.previewCharacterLinks();
      component.linkPreview!.ambiguous[0].selected = selected;
      expect(component.characterLinkCount).toBe(selected ? 2 : 1);
      component.confirmCharacterLinks();
      expect(component.linkReport!.text).toBe(selected ? '[[Mara Vell|Mara]] meets [[Mara Vell]].' : 'Mara meets [[Mara Vell]].');
    }

    const jump = spyOn(component, 'jumpToLine');
    component.jumpToLinkMention(42);
    expect(jump).toHaveBeenCalledWith(42);
    expect(editor.focus).toHaveBeenCalled();
  });

  it('delegates leave guards and steps out of editor on Escape in shelf layout only', async () => {
    const bookPlan = { prepareToLeave: jasmine.createSpy().and.resolveTo(false) };
    const component: BookPlanComponent = Object.create(BookPlanComponent.prototype);
    (component as any).bookPlan = bookPlan;
    const nativeConfirm = spyOn(window, 'confirm');
    expect(await component.canLeave()).toBeFalse();
    bookPlan.prepareToLeave.and.resolveTo(true);
    expect(await bookPlanEditorGuard(component as any, {} as any, {} as any, {} as any)).toBeTrue();
    expect(BookPlanComponent.prototype.hasOwnProperty('beforeUnload')).toBeFalse();
    expect(nativeConfirm).not.toHaveBeenCalled();

    const ed = document.body.appendChild(document.createElement('div'));
    ed.className = 'cm-content';
    ed.tabIndex = 0;
    let layout = 'shelf';
    const press = (init: KeyboardEventInit = {}) => {
      const c = Object.assign(Object.create(BookPlanComponent.prototype), {
        state: {}, view: 'plan', commandPalette: { isOpen: false }, bookEditDialog: { bookId: () => null }, navigationLayout: { layout },
      });
      const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...init });
      c.onKeydown(e);
      return e;
    };
    try {
      ed.focus();
      expect(press({ repeat: true }).defaultPrevented).toBeFalse();
      expect(press().defaultPrevented).toBeTrue();
      expect(document.activeElement).not.toBe(ed);
      ed.focus();
      layout = 'classic';
      expect(press().defaultPrevented).toBeFalse();
    } finally {
      ed.remove();
    }
  });

  it('restores remembered/linked chapter, keeps old plan during switch, and tracks saveStatus', fakeAsync(() => {
    const text = '# Phase\n\n## 01 - First\nNotes\n## 02 - Last viewed\nNotes\n';
    const state: BookPlanState = {
      bookId: 'book', relativePath: 'book.plan.md', text, parsed: parseBookPlan(text), drafts: {},
      dirty: false, conflict: null, revision: 1, error: null,
    };
    const setup = (line: number | null = null, savedCode = '02') => {
      const c = Object.create(BookPlanComponent.prototype) as BookPlanComponent;
      const revealLine = jasmine.createSpy();
      const bookPlan = { getViewState: () => null, getLastChapterCode: () => savedCode, open: async () => state, refreshDrafts: async () => {}, rememberChapter: jasmine.createSpy() };
      Object.assign(c, {
        navigationLayout: { layout: 'shelf' }, loadRequest: 0, bookId: 'book', view: 'plan', cursorLine: 0,
        hiddenLines: [], pendingLine: line, editor: { revealLine }, bookPlan, destroyRef: { destroyed: false },
        projectService: { getBooks: () => [] }, recordSelection: { setOpenChapter: () => {} },
        route: { snapshot: { queryParamMap: convertToParamMap(line === null ? {} : { line }) } },
        router: { navigate: jasmine.createSpy() },
      });
      spyOn<any>(c, 'syncPlanErrorToast');
      spyOn<any>(c, 'loadPovThumbnails');
      void (c as any).load();
      flushMicrotasks();
      tick(0);
      return { c, revealLine, bookPlan };
    };

    const { c, revealLine, bookPlan } = setup();
    const [first, remembered] = state.parsed.chapters;
    expect(c.current?.heading).toBe(remembered);
    expect(revealLine).toHaveBeenCalledOnceWith(remembered.line, { from: remembered.from, to: remembered.to }, undefined);
    c.openHeading(first);
    expect(bookPlan.rememberChapter).toHaveBeenCalledWith('book', '01');
    expect(setup(first.line).c.current?.heading).toBe(first);
    expect(setup(null, '03').c.cursorLine).toBe(0);

    let finish!: (v: BookPlanState) => void;
    const next = { ...state, bookId: 'second', revision: 2 };
    spyOn(bookPlan, 'open').and.returnValue(new Promise(r => (finish = r)));
    c.bookId = 'second';
    void (c as any).load();
    expect(c.switchingBook).toBeTrue();
    finish(next);
    flushMicrotasks();
    tick(0);
    expect(c.switchingBook).toBeFalse();

    const emit = (s: BookPlanState) => (c as any).onState(s);
    emit({ ...next, dirty: true });
    expect(c.saveStatus).toBe('Saving…');
    emit(next);
    expect(c.saveStatus).toBe('Saved');
    tick(2000);
    emit({ ...next, drafts: { '01': 'first.md' } });
    tick(1000);
    expect(c.saveStatus).toBe('');
    emit({ ...next, dirty: true, conflict: 'External' });
    tick(3000);
    expect(c.saveStatus).toBe('Not saved');
  }));

  it('ChapterPeopleComponent prioritizes main characters, expands overflow, selects records, and holds while locked', async () => {
    const characters = Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, name: `Person ${i}`, category: i === 12 ? 'main-character' : 'supporting' }));
    const chapter = new BehaviorSubject<ChapterMentions | undefined>({
      bookId: 'b', line: 0, order: 1, code: '1', title: 'Arrival', ambiguous: [],
      mentions: characters.map(({ id }) => ({ kind: 'character', id, count: 1, line: 1, source: 'name' })),
    });
    TestBed.configureTestingModule({ providers: [
      { provide: ChapterMentionsService, useValue: { chapter$: () => chapter } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => of(characters), loadThumbnailForCharacter: () => Promise.resolve(null) } },
      { provide: ProjectService, useValue: { currentProject$: of(null) } },
    ] });
    const fixture = TestBed.createComponent(ChapterPeopleComponent);
    const host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('bookId', 'b');
    fixture.componentRef.setInput('line', 0);
    const render = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };

    await render();
    expect(host.querySelectorAll('.person').length).toBe(12);
    const lead = host.querySelector<HTMLButtonElement>('.person')!;
    expect(lead.textContent).toContain('Person 12');
    lead.click();
    expect(TestBed.inject(RecordSelectionService).selected).toEqual({ kind: 'character', id: 'c12' });
    host.querySelector<HTMLButtonElement>('[aria-label="Show 1 more people"]')!.click();
    await render();
    expect(host.querySelectorAll('.person').length).toBe(13);

    fixture.componentRef.setInput('locked', true);
    await render();
    chapter.next(undefined);
    await render();
    expect(host.querySelectorAll('.person').length).toBe(13);
    fixture.componentRef.setInput('locked', false);
    await render();
    expect(host.querySelector('.chapter-people')).toBeNull();
  });

  it('OverscrollTracker and StoryTimeComponent handle overscroll, stacking, wheel zoom, drag pan, and book labels', () => {
    const tracker = new OverscrollTracker();
    expect(tracker.feed(100, 0, 1000).progress).toBe(0);
    tracker.feed(100, 1, 1000);
    expect(tracker.feed(100, 1, 1050).progress).toBe(0);
    const t = 1000 + OVERSCROLL_EDGE_GRACE_MS;
    expect(tracker.feed(OVERSCROLL_THRESHOLD / 2, 1, t).progress).toBeCloseTo(0.5);
    expect(tracker.feed(OVERSCROLL_THRESHOLD / 2 + 1, 1, t + 1).fired).toBeTrue();
    tracker.feed(-10, -1, 5000);
    expect(tracker.feed(-200, -1, 5000 + OVERSCROLL_EDGE_GRACE_MS).direction).toBe(-1);
    expect(tracker.tick(5100 + OVERSCROLL_EDGE_GRACE_MS).progress).toBeCloseTo((200 - 100 * OVERSCROLL_DECAY) / OVERSCROLL_THRESHOLD);

    const ch = (key: string, start: number, end = start, pov = 'a'): StoryChapter => ({
      key, bookId: 'book', code: key, title: key, line: 0, order: 0, whenText: '',
      date: null, invalid: false, range: { start, end }, pov: [pov], place: null, placeLabel: null, people: [pov],
    });
    const st = Object.create(StoryTimeComponent.prototype) as StoryTimeComponent;
    Object.assign(st, {
      ctx: { calendar: DEFAULT_CALENDAR, charactersById: new Map(), books: [{ id: 'n26', code: 'b2', name: 'Nueva Alascar', color: '#111' }] } satisfies Partial<TimelineContext>,
      chapters: [ch('1', 100, 103), ch('2', 102, 104), ch('3', 100, 100, 'b')], issues: [], mode: 'story', laneBy: 'pov', zoom: 60,
    });
    spyOn<any>(st, 'schedulePath').and.stub();
    st.layout();
    expect([st.blocks[0].w, st.blocks[1].w]).toEqual([238, 178]);
    expect(st.blocks[2].y).toBeGreaterThan(st.blocks[1].y + 38);
    expect(st.bookName('n26')).toBe('b2 — Nueva Alascar');

    const wDown = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    st.onWheel(wDown);
    expect(wDown.defaultPrevented).toBeTrue();
    st.setMode('reading');
    const wRead = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    st.onWheel(wRead);
    expect(wRead.defaultPrevented).toBeFalse();

    const vp = { scrollLeft: 10, scrollTop: 15, setPointerCapture: jasmine.createSpy() };
    st.canvasWrap = new ElementRef(vp as unknown as HTMLElement);
    const pe = (type: string, opts: PointerEventInit = {}) => new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', buttons: 1, ...opts });
    st.startPan(pe('pointerdown', { clientX: 100, clientY: 100 }));
    st.movePan(pe('pointermove', { clientX: 60, clientY: 70 }));
    st.endPan(pe('pointerup', { buttons: 0 }));
    expect(vp.setPointerCapture).toHaveBeenCalledOnceWith(1);
    expect([vp.scrollLeft, vp.scrollTop]).toEqual([50, 45]);
  });
});
