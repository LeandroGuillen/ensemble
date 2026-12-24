import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NgZone } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { of } from 'rxjs';
import { AppComponent } from './app.component';
import { BookPlanService } from './core/services/book-plan.service';
import { ModalService } from './core/services/modal.service';
import { PendingEditsService } from './core/services/pending-edits.service';
import { RecordSelectionService } from './core/services/record-selection.service';
import {
  AddConceptCommandService, AddNameCommandService, CharacterCommandService, CharacterService,
  ElectronService, FileWatcherService, LocationCommandService, LocationService, LoggingService,
  ProjectService, SkinService, ThemeService, ZoomService,
} from './core/services';
import { HouseCommandService } from './core/services/house-command.service';
import { HouseService } from './core/services/house.service';
import { PromptService } from './core/services/prompt.service';
import { CommandPaletteService } from './shared/command-palette/command-palette.service';
import { ConfirmationDialogComponent } from './shared/confirmation-dialog/confirmation-dialog.component';
import { KeyboardShortcutsService } from './shared/keyboard-shortcuts-dialog/keyboard-shortcuts.service';
import { RecordPanelComponent } from './shared/record-panel/record-panel.component';
import { ScopeFilterComponent } from './shared/scope-filter/scope-filter.component';
import { WorldMapComponent } from './features/world-map/world-map.component';

describe('AppComponent prepare-to-leave and shelf Escape', () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  let ngZone: NgZone;
  let modal: ModalService;
  let electron: jasmine.SpyObj<ElectronService>;
  let bookPlan: { prepareToLeave: jasmine.Spy };
  let logger: { error: jasmine.Spy; log: () => void };

  beforeEach(async () => {
    const noop = () => undefined;
    const resolved = () => Promise.resolve();
    electron = jasmine.createSpyObj('ElectronService', [
      'getVersion', 'onPrepareToLeaveRequest', 'removePrepareToLeaveRequestListener',
      'replyPrepareToLeaveAck', 'replyPrepareToLeaveResult',
    ]);
    electron.getVersion.and.resolveTo('test');
    bookPlan = { prepareToLeave: jasmine.createSpy().and.resolveTo(true) };
    logger = { error: jasmine.createSpy(), log: noop };

    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        ModalService,
        { provide: ElectronService, useValue: electron },
        { provide: BookPlanService, useValue: bookPlan },
        { provide: LoggingService, useValue: logger },
        { provide: ProjectService, useValue: { getMostRecentProject: () => null, currentProject$: of(null), getLastRoute: () => null, saveLastRoute: noop } },
        { provide: Router, useValue: { url: '/characters', events: of(new NavigationEnd(1, '/', '/')), navigate: jasmine.createSpy() } },
        { provide: CommandPaletteService, useValue: { open: noop, replaceGroup: noop } },
        { provide: KeyboardShortcutsService, useValue: { open: noop } },
        { provide: Title, useValue: { setTitle: noop } },
        { provide: ThemeService, useValue: { initialize: noop, getAvailableThemes: () => [] } },
        { provide: SkinService, useValue: { initialize: noop, getAvailableSkins: () => [] } },
        { provide: ZoomService, useValue: {} },
        ...[AddNameCommandService, AddConceptCommandService].map(provide => ({ provide, useValue: { register: noop } })),
        ...[CharacterCommandService, LocationCommandService, HouseCommandService].map(provide => ({ provide, useValue: { activate: noop, deactivate: noop } })),
        { provide: CharacterService, useValue: { loadCharacters: resolved, getCharacterById: () => null } },
        { provide: LocationService, useValue: { loadLocations: resolved } },
        { provide: HouseService, useValue: { loadHouses: resolved } },
        { provide: PromptService, useValue: { ensureLoaded: resolved } },
        { provide: FileWatcherService, useValue: { startWatching: resolved, stopWatching: resolved } },
      ],
    })
      .overrideComponent(AppComponent, {
        set: {
          imports: [ConfirmationDialogComponent],
          template: `<app-confirmation-dialog [visible]="confirmationVisible" [title]="currentConfirmation?.title || 'Confirm'"
            [message]="currentConfirmation?.message || ''" [confirmText]="currentConfirmation?.confirmText || 'Confirm'"
            [cancelText]="currentConfirmation?.cancelText || 'Cancel'" [secondaryText]="currentConfirmation?.secondaryText || ''"
            (confirm)="onConfirmationConfirm()" (secondary)="onConfirmationSecondary()" (cancel)="onConfirmationCancel()"></app-confirmation-dialog>`,
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
    ngZone = TestBed.inject(NgZone);
    modal = TestBed.inject(ModalService);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('acks, flushes pending edits before bookPlan, checks active guard, and fail-opens on error', async () => {
    const order: string[] = [];
    let finishSave!: () => void;
    const unregister = TestBed.inject(PendingEditsService).register(() => new Promise<void>(r => {
      order.push('flush');
      finishSave = () => { order.push('flushed'); r(); };
    }));
    bookPlan.prepareToLeave.and.callFake(() => { order.push('plan'); return false; });
    electron.replyPrepareToLeaveResult.and.callFake(() => order.push('reply'));

    const pending = (component as any).handlePrepareToLeaveRequest();
    await new Promise(r => setTimeout(r));
    expect(order).toEqual(['flush']);
    finishSave();
    await pending;
    unregister();
    expect(order).toEqual(['flush', 'flushed', 'plan', 'reply']);
    expect(electron.replyPrepareToLeaveAck).toHaveBeenCalled();
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(false);

    component.readOnlyProject = true;
    const canLeave = jasmine.createSpy().and.resolveTo(false);
    (component as any).outlet = { isActivated: true, component: { canLeave } };
    bookPlan.prepareToLeave.and.resolveTo(true);
    await (component as any).handlePrepareToLeaveRequest();
    expect(canLeave).toHaveBeenCalledWith(true);
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(false);

    canLeave.and.resolveTo(true);
    await (component as any).handlePrepareToLeaveRequest();
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(true);

    bookPlan.prepareToLeave.and.rejectWith(new Error('boom'));
    await (component as any).handlePrepareToLeaveRequest();
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(true);
    expect(logger.error).toHaveBeenCalled();
  });

  it('routes out-of-zone IPC and modal.choose callbacks through NgZone.run', fakeAsync(() => {
    const runSpy = spyOn(ngZone, 'run').and.callThrough();
    ngZone.runOutsideAngular(() => {
      (component as any).prepareToLeaveHandler();
      void modal.choose('Changed on disk', 'Plan changed', { confirmText: 'Keep mine', secondaryText: 'Reload', cancelText: 'Cancel' });
    });
    tick();
    expect(runSpy).toHaveBeenCalled();
    expect(component.confirmationVisible).toBeTrue();
    expect(component.currentConfirmation?.confirmText).toBe('Keep mine');
    component.onConfirmationCancel();
    tick();
  }));

  it('enforces shelf Escape priority across overlays, road mode, filter popover, panel, zoom, and ignored contexts', () => {
    component.hasProject = true;
    component.isWelcomeScreen = false;
    const router = TestBed.inject(Router) as unknown as { url: string };
    router.url = '/characters';
    component.navigationLayout.setLayout('shelf');
    const root = document.body.appendChild(document.createElement('div'));
    const keyTarget = root.appendChild(document.createElement('button'));
    keyTarget.focus();
    const selection = TestBed.inject(RecordSelectionService);
    const panel = Object.assign(Object.create(RecordPanelComponent.prototype), { selection, sagaZoom: component.sagaZoom, isOwnPage: () => false });
    const panelEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') panel.onEscape(e); };
    const map = Object.assign(Object.create(WorldMapComponent.prototype), {
      sagaZoom: component.sagaZoom, roadMode: true,
      dismissRoadPanel: jasmine.createSpy().and.callFake(() => { map.roadMode = false; }),
      openQuickAdd: jasmine.createSpy(),
    });
    const mapKey = (e: KeyboardEvent) => map.onKeydown(e);
    window.addEventListener('keydown', panelEscape);
    document.addEventListener('keydown', mapKey);
    const esc = (target: HTMLElement = keyTarget, init: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
    try {
      selection.select({ kind: 'character', id: 'Arden' });
      // Menu/dialog/popover overlay closes before panel or zoom
      const menu = root.appendChild(document.createElement('div'));
      menu.setAttribute('role', 'menu');
      menu.textContent = 'Menu';
      menu.addEventListener('keydown', () => menu.remove());
      esc(menu);
      expect(menu.isConnected).toBeFalse();
      expect(selection.selected?.id).toBe('Arden');

      // Road mode -> panel -> zoom out (and hidden map shortcuts ignored)
      esc();
      expect(map.dismissRoadPanel).toHaveBeenCalledTimes(1);
      esc();
      expect(selection.selected).toBeNull();
      esc();
      expect(component.sagaZoom.zoomed()).toBeTrue();
      keyTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
      expect(map.openQuickAdd).not.toHaveBeenCalled();

      // Filter popover closes before panel and zoom-in
      selection.select({ kind: 'house', id: 'Bay' });
      const filter = root.appendChild(document.createElement('section'));
      filter.className = 'filter-popover';
      filter.setAttribute('role', 'dialog');
      filter.textContent = 'Filter';
      const field = filter.appendChild(document.createElement('input'));
      const fState = { open: { set: () => filter.remove() }, trigger: () => ({ nativeElement: keyTarget }) };
      field.addEventListener('keydown', e => ScopeFilterComponent.prototype.dismiss.call(fState as unknown as ScopeFilterComponent, e));
      field.focus();
      esc(field);
      expect(filter.isConnected).toBeFalse();
      expect(selection.selected?.id).toBe('Bay');
      esc();
      expect(selection.selected).toBeNull();
      esc();
      expect(component.sagaZoom.zoomed()).toBeFalse();

      // Ignored in editable fields, modifiers, full-page editors, and classic layout
      const input = root.appendChild(document.createElement('input'));
      expect(esc(input)).toBeTrue();
      expect(esc(keyTarget, { repeat: true })).toBeTrue();
      expect(esc(keyTarget, { ctrlKey: true })).toBeTrue();
      router.url = '/character/arden';
      expect(esc()).toBeTrue();
      router.url = '/characters';
      component.navigationLayout.setLayout('classic');
      expect(esc()).toBeTrue();
      expect(component.sagaZoom.zoomed()).toBeFalse();
    } finally {
      window.removeEventListener('keydown', panelEscape);
      document.removeEventListener('keydown', mapKey);
      root.remove();
      component.navigationLayout.setLayout('shelf');
    }
  });
});
