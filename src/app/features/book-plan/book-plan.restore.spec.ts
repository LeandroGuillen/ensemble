import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { BookPlanState } from '../../core/services/book-plan.service';
import { parseBookPlan } from '../../core/utils/book-plan.utils';
import { BookPlanComponent } from './book-plan.component';

describe('Book plan chapter restoration', () => {
  const text = '# Phase\nExtra lines added above the chapters\n\n## 01 - First\nNotes\n## 02 - Last viewed\nNotes\n';
  const state: BookPlanState = {
    bookId: 'book', relativePath: 'book.plan.md', text, parsed: parseBookPlan(text), drafts: {},
    dirty: false, conflict: null, revision: 1, error: null,
  };

  function setup(requestedLine: number | null = null, savedCode = '02') {
    const component = Object.create(BookPlanComponent.prototype) as BookPlanComponent;
    const revealLine = jasmine.createSpy('revealLine');
    const bookPlan = {
      getViewState: () => null,
      getLastChapterCode: () => savedCode,
      open: async () => state,
      refreshDrafts: async () => {},
      rememberChapter: jasmine.createSpy('rememberChapter'),
    };
    Object.assign(component, {
      navigationLayout: { layout: 'shelf' }, loadRequest: 0,
      bookId: 'book', view: 'plan', cursorLine: 0, hiddenLines: [], pendingLine: requestedLine,
      editor: { revealLine }, bookPlan, destroyRef: { destroyed: false },
      projectService: { getBooks: () => [] }, recordSelection: { setOpenChapter: () => {} },
      route: { snapshot: { queryParamMap: convertToParamMap(requestedLine === null ? {} : { line: requestedLine }) } },
      router: { navigate: jasmine.createSpy('navigate') },
    });
    spyOn<any>(component, 'syncPlanErrorToast');
    spyOn<any>(component, 'registerPaletteCommands');
    spyOn<any>(component, 'loadPovThumbnails');
    void (component as any).load();
    flushMicrotasks();
    tick(0);
    return { component, revealLine, bookPlan };
  }

  it('reveals the remembered chapter at its current line and remembers outline navigation', fakeAsync(() => {
    const { component, revealLine, bookPlan } = setup();
    const [first, remembered] = state.parsed.chapters;
    expect(component.current?.heading).toBe(remembered);
    expect(revealLine).toHaveBeenCalledOnceWith(remembered.line, { from: remembered.from, to: remembered.to }, undefined);

    component.openHeading(first);
    expect(bookPlan.rememberChapter).toHaveBeenCalledWith('book', '01');
  }));

  it('uses an explicit chapter link ahead of the remembered chapter', fakeAsync(() => {
    const first = state.parsed.chapters[0];
    const { component } = setup(first.line);
    expect(component.current?.heading).toBe(first);
  }));

  it('opens at the start if the remembered chapter was removed', fakeAsync(() => {
    const { component, bookPlan } = setup(null, '03');
    expect(component.cursorLine).toBe(0);
    expect(bookPlan.rememberChapter).not.toHaveBeenCalled();
  }));

  it('keeps the previous plan visible while waiting for the current book', fakeAsync(() => {
    const { component, bookPlan } = setup();
    const next = { ...state, bookId: 'second', revision: 2 };
    let finish!: (value: BookPlanState) => void;
    spyOn(bookPlan, 'open').and.returnValue(new Promise(resolve => finish = resolve));

    component.bookId = 'second';
    void (component as any).load();
    expect(component.switchingBook).toBeTrue();
    expect(component.state).toBe(state);

    finish(next);
    flushMicrotasks();
    tick(0);
    expect(component.switchingBook).toBeFalse();
    expect(component.state).toBe(next);
  }));

  it('clears Saved even when the service emits another clean state', fakeAsync(() => {
    const { component } = setup();
    const emitState = (next: BookPlanState) => (component as any).onState(next);

    expect(component.saveStatus).toBe('');
    emitState({ ...state, dirty: true });
    expect(component.saveStatus).toBe('Saving…');
    emitState(state);
    expect(component.saveStatus).toBe('Saved');

    tick(2000);
    emitState({ ...state, drafts: { '01': 'first.md' } });
    tick(1000);
    expect(component.saveStatus).toBe('');

    emitState({ ...state, dirty: true, conflict: 'External edit' });
    tick(3000);
    expect(component.saveStatus).toBe('Not saved');
  }));
});
