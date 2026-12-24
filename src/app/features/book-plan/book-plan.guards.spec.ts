import { BookPlanComponent } from './book-plan.component';
import { bookPlanEditorGuard } from '../../core/guards/book-plan-editor.guard';

describe('BookPlanComponent leave guards', () => {
  let component: BookPlanComponent;
  let bookPlan: {
    prepareToLeave: jasmine.Spy;
    hasPendingWork: jasmine.Spy;
  };

  beforeEach(() => {
    bookPlan = {
      prepareToLeave: jasmine.createSpy('prepareToLeave').and.returnValue(true),
      hasPendingWork: jasmine.createSpy('hasPendingWork').and.returnValue(false),
    };
    component = Object.create(BookPlanComponent.prototype);
    (component as any).bookPlan = bookPlan;
  });

  it('canLeave delegates to BookPlanService.prepareToLeave', async () => {
    bookPlan.prepareToLeave.and.resolveTo(true);
    expect(await component.canLeave()).toBeTrue();
    expect(bookPlan.prepareToLeave).toHaveBeenCalled();
  });

  it('canLeave respects a cancelled conflict prompt', async () => {
    bookPlan.prepareToLeave.and.resolveTo(false);
    expect(await component.canLeave()).toBeFalse();
  });

  it('bookPlanEditorGuard calls component.canLeave', async () => {
    bookPlan.prepareToLeave.and.resolveTo(true);
    const result = await bookPlanEditorGuard(component as any, {} as any, {} as any, {} as any);
    expect(result).toBeTrue();
    expect(bookPlan.prepareToLeave).toHaveBeenCalled();
  });

  it('does not use a beforeunload preventDefault (Electron would silently block quit)', () => {
    expect((component as any).beforeUnload).toBeUndefined();
    expect(BookPlanComponent.prototype.hasOwnProperty('beforeUnload')).toBeFalse();
  });

  it('never uses the native confirm (it breaks keyboard focus in Electron)', async () => {
    const native = spyOn(window, 'confirm');
    bookPlan.prepareToLeave.and.resolveTo(true);
    await component.canLeave();
    expect(native).not.toHaveBeenCalled();
  });
});

describe('BookPlanComponent Escape in the editor', () => {
  let editor: HTMLElement;
  let layout: string;

  const press = (init: KeyboardEventInit = {}): KeyboardEvent => {
    const component = Object.create(BookPlanComponent.prototype);
    Object.assign(component, { state: {}, view: 'plan', commandPalette: { isOpen: false }, bookEditDialog: { bookId: () => null }, navigationLayout: { layout } });
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...init });
    component.onKeydown(event);
    return event;
  };

  beforeEach(() => {
    layout = 'shelf';
    editor = document.createElement('div');
    editor.className = 'cm-content';
    editor.tabIndex = 0;
    document.body.append(editor);
    editor.focus();
  });
  afterEach(() => editor.remove());

  it('steps out of the editor once, then leaves Escape to the side panel and zoom', () => {
    expect(press().defaultPrevented).toBeTrue();
    expect(document.activeElement).not.toBe(editor);
    expect(press().defaultPrevented).toBeFalse();
  });

  it('keeps the cursor in the editor on a key repeat and in the classic layout', () => {
    expect(press({ repeat: true }).defaultPrevented).toBeFalse();
    layout = 'classic';
    expect(press().defaultPrevented).toBeFalse();
    expect(document.activeElement).toBe(editor);
  });
});
