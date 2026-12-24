import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { NgZone } from '@angular/core';
import { RecordSelectionService } from './core/services/record-selection.service';
import { RecordPanelComponent } from './shared/record-panel/record-panel.component';
import { ScopeFilterComponent } from './shared/scope-filter/scope-filter.component';
import { WorldMapComponent } from './features/world-map/world-map.component';
import { Title } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { of } from 'rxjs';
import { AppComponent } from './app.component';
import { BookPlanService } from './core/services/book-plan.service';
import { ModalService } from './core/services/modal.service';
import {
  AddConceptCommandService,
  AddNameCommandService,
  CharacterCommandService,
  CharacterService,
  ElectronService,
  FileWatcherService,
  LocationCommandService,
  LocationService,
  LoggingService,
  ProjectService,
  SkinService,
  ThemeService,
  ZoomService,
} from './core/services';
import { HouseCommandService } from './core/services/house-command.service';
import { HouseService } from './core/services/house.service';
import { PromptService } from './core/services/prompt.service';
import { CommandPaletteService } from './shared/command-palette/command-palette.service';
import { ConfirmationDialogComponent } from './shared/confirmation-dialog/confirmation-dialog.component';
import { KeyboardShortcutsService } from './shared/keyboard-shortcuts-dialog/keyboard-shortcuts.service';

/**
 * Regression: ipcRenderer.on fires outside NgZone. Without zone.run the
 * conflict dialog state is never change-detected until a click/key.
 */
describe('AppComponent prepare-to-leave zone', () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  let ngZone: NgZone;
  let modal: ModalService;
  let electron: jasmine.SpyObj<ElectronService>;

  beforeEach(async () => {
    electron = jasmine.createSpyObj('ElectronService', [
      'getVersion',
      'onPrepareToLeaveRequest',
      'removePrepareToLeaveRequestListener',
      'replyPrepareToLeaveAck',
      'replyPrepareToLeaveResult',
    ]);
    electron.getVersion.and.resolveTo('test');

    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        ModalService,
        { provide: ElectronService, useValue: electron },
        {
          provide: ProjectService,
          useValue: {
            getMostRecentProject: () => null,
            currentProject$: of(null),
            getLastRoute: () => null,
            saveLastRoute: () => undefined,
          },
        },
        {
          provide: Router,
          useValue: {
            url: '/characters',
            events: of(new NavigationEnd(1, '/', '/')),
            navigate: jasmine.createSpy(),
          },
        },
        {
          provide: CommandPaletteService,
          useValue: { open: () => undefined, replaceGroup: () => undefined },
        },
        { provide: KeyboardShortcutsService, useValue: { open: () => undefined } },
        { provide: Title, useValue: { setTitle: () => undefined } },
        {
          provide: ThemeService,
          useValue: { initialize: () => undefined, getAvailableThemes: () => [] },
        },
        {
          provide: SkinService,
          useValue: { initialize: () => undefined, getAvailableSkins: () => [] },
        },
        {
          provide: LoggingService,
          useValue: { error: jasmine.createSpy('error'), log: () => undefined },
        },
        { provide: ZoomService, useValue: {} },
        { provide: AddNameCommandService, useValue: { register: () => undefined } },
        { provide: AddConceptCommandService, useValue: { register: () => undefined } },
        {
          provide: CharacterCommandService,
          useValue: { activate: () => undefined, deactivate: () => undefined },
        },
        {
          provide: CharacterService,
          useValue: {
            loadCharacters: () => Promise.resolve(),
            getCharacterById: () => null,
          },
        },
        {
          provide: LocationCommandService,
          useValue: { activate: () => undefined, deactivate: () => undefined },
        },
        { provide: LocationService, useValue: { loadLocations: () => Promise.resolve() } },
        { provide: HouseService, useValue: { loadHouses: () => Promise.resolve() } },
        { provide: PromptService, useValue: { ensureLoaded: () => Promise.resolve() } },
        {
          provide: HouseCommandService,
          useValue: { activate: () => undefined, deactivate: () => undefined },
        },
        {
          provide: FileWatcherService,
          useValue: {
            startWatching: () => Promise.resolve(),
            stopWatching: () => Promise.resolve(),
          },
        },
        {
          provide: BookPlanService,
          useValue: { prepareToLeave: () => Promise.resolve(true) },
        },
      ],
    })
      .overrideComponent(AppComponent, {
        set: {
          imports: [ConfirmationDialogComponent],
          template: `
            <app-confirmation-dialog
              [visible]="confirmationVisible"
              [title]="currentConfirmation?.title || 'Confirm'"
              [message]="currentConfirmation?.message || ''"
              [confirmText]="currentConfirmation?.confirmText || 'Confirm'"
              [cancelText]="currentConfirmation?.cancelText || 'Cancel'"
              [secondaryText]="currentConfirmation?.secondaryText || ''"
              (confirm)="onConfirmationConfirm()"
              (secondary)="onConfirmationSecondary()"
              (cancel)="onConfirmationCancel()"
            ></app-confirmation-dialog>
          `,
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

  it('asks the active detail guard before closing and respects Cancel', async () => {
    component.readOnlyProject = true;
    const canLeave = jasmine.createSpy('canLeave').and.resolveTo(false);
    (component as any).outlet = { isActivated: true, component: { canLeave } };
    await (component as any).handlePrepareToLeaveRequest();
    expect(canLeave).toHaveBeenCalledWith(component.readOnlyProject);
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(false);
  });

  it('closes after the active editor discards pending changes', async () => {
    const canLeave = jasmine.createSpy('canLeave').and.resolveTo(true);
    (component as any).outlet = { isActivated: true, component: { canLeave } };
    await (component as any).handlePrepareToLeaveRequest();
    expect(canLeave).toHaveBeenCalledWith(component.readOnlyProject);
    expect(electron.replyPrepareToLeaveResult).toHaveBeenCalledWith(true);
  });

  it('routes the IPC prepare-to-leave callback through NgZone.run', () => {
    const runSpy = spyOn(ngZone, 'run').and.callThrough();
    ngZone.runOutsideAngular(() => {
      (component as any).prepareToLeaveHandler();
    });
    expect(runSpy).toHaveBeenCalled();
  });

  it('updates dialog state via NgZone.run when choose() is invoked outside the zone', fakeAsync(() => {
    const runSpy = spyOn(ngZone, 'run').and.callThrough();

    ngZone.runOutsideAngular(() => {
      void modal.choose(
        'This plan changed on disk while you had unsaved edits. What do you want to do with your version?',
        'Plan changed on disk',
        {
          confirmText: 'Keep mine',
          secondaryText: 'Reload from disk',
          cancelText: 'Cancel',
        }
      );
    });

    tick();

    expect(runSpy).toHaveBeenCalled();
    expect(component.confirmationVisible).toBeTrue();
    expect(component.currentConfirmation?.title).toBe('Plan changed on disk');
    expect(component.currentConfirmation?.confirmText).toBe('Keep mine');
    expect(component.currentConfirmation?.secondaryText).toBe('Reload from disk');

    // Dismiss so the pending choose() promise settles.
    component.onConfirmationCancel();
    tick();
  }));

  describe('shelf Escape priority', () => {
    let root: HTMLElement;
    let keyTarget: HTMLButtonElement;
    let selection: RecordSelectionService;
    let panelEscape: (event: KeyboardEvent) => void;

    const escape = (target: HTMLElement = keyTarget, options: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...options }));

    beforeEach(() => {
      component.hasProject = true;
      component.isWelcomeScreen = false;
      (TestBed.inject(Router) as unknown as { url: string }).url = '/characters';
      component.navigationLayout.setLayout('shelf');
      root = document.createElement('div');
      document.body.append(root);
      keyTarget = root.appendChild(document.createElement('button'));
      keyTarget.focus();
      selection = TestBed.inject(RecordSelectionService);
      const panel = Object.assign(Object.create(RecordPanelComponent.prototype), { selection, sagaZoom: component.sagaZoom, isOwnPage: () => false });
      panelEscape = event => { if (event.key === 'Escape') panel.onEscape(event); };
      window.addEventListener('keydown', panelEscape);
    });

    afterEach(() => {
      window.removeEventListener('keydown', panelEscape);
      root.remove();
    });

    it('closes the panel first, then zooms out and returns on the next Escape', () => {
      selection.select({ kind: 'character', id: 'Arden' });
      escape();
      expect(selection.selected).toBeNull();
      expect(component.sagaZoom.zoomed()).toBeFalse();
      escape();
      expect(component.sagaZoom.zoomed()).toBeTrue();
      escape();
      expect(component.sagaZoom.zoomed()).toBeFalse();
    });

    it('leaves the filter popover in charge, then closes the panel and zooms in', () => {
      escape();
      selection.select({ kind: 'house', id: 'Bay' });
      const filter = root.appendChild(document.createElement('section'));
      filter.className = 'filter-popover';
      filter.setAttribute('role', 'dialog');
      filter.setAttribute('aria-modal', 'true');
      const field = filter.appendChild(document.createElement('input'));
      const filterState = { open: { set: () => filter.remove() }, trigger: () => ({ nativeElement: keyTarget }) };
      field.addEventListener('keydown', event => ScopeFilterComponent.prototype.dismiss.call(filterState as unknown as ScopeFilterComponent, event));
      field.focus();
      escape(field);
      expect(filter.isConnected).toBeFalse();
      expect(selection.selected?.id).toBe('Bay');
      expect(component.sagaZoom.zoomed()).toBeTrue();
      escape();
      expect(selection.selected).toBeNull();
      expect(component.sagaZoom.zoomed()).toBeTrue();
      escape();
      expect(component.sagaZoom.zoomed()).toBeFalse();
    });

    it('remembers menus, popovers and dialogs that close during the same keypress', () => {
      selection.select({ kind: 'character', id: 'Arden' });
      for (const role of ['menu', 'dialog', 'popover']) {
        const overlay = root.appendChild(document.createElement('div'));
        if (role === 'popover') {
          overlay.setAttribute('popover', 'manual');
          overlay.showPopover();
        } else {
          overlay.setAttribute('role', role);
        }
        overlay.textContent = 'Open control';
        overlay.addEventListener('keydown', () => overlay.remove());
        escape(overlay);
        expect(overlay.isConnected).withContext(role).toBeFalse();
        expect(selection.selected?.id).withContext(role).toBe('Arden');
        expect(component.sagaZoom.zoomed()).withContext(role).toBeFalse();
      }
    });

    it('leaves Escape alone in editable controls and during repeats, modifiers or composition', () => {
      for (const type of ['input', 'select', 'contenteditable', 'cm-editor']) {
        const field = root.appendChild(document.createElement(type === 'input' || type === 'select' ? type : 'div'));
        if (type === 'contenteditable') field.contentEditable = 'plaintext-only';
        if (type === 'cm-editor') field.classList.add('cm-editor');
        expect(escape(field)).withContext(type).toBeTrue();
        expect(component.sagaZoom.zoomed()).withContext(type).toBeFalse();
        field.remove();
      }
      for (const options of [{ repeat: true }, { shiftKey: true }, { ctrlKey: true }, { isComposing: true }]) {
        expect(escape(keyTarget, options)).toBeTrue();
        expect(component.sagaZoom.zoomed()).toBeFalse();
      }
    });

    it('cancels road drawing first and ignores hidden map shortcuts', () => {
      const map = Object.assign(Object.create(WorldMapComponent.prototype), {
        sagaZoom: component.sagaZoom, roadMode: true,
        dismissRoadPanel: jasmine.createSpy().and.callFake(() => { map.roadMode = false; }),
        openQuickAdd: jasmine.createSpy(),
      });
      const onKeydown = (event: KeyboardEvent) => map.onKeydown(event);
      document.addEventListener('keydown', onKeydown);
      try {
        escape();
        expect(map.dismissRoadPanel).toHaveBeenCalledTimes(1);
        expect(component.sagaZoom.zoomed()).toBeFalse();
        escape();
        expect(component.sagaZoom.zoomed()).toBeTrue();
        keyTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }));
        expect(map.openQuickAdd).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', onKeydown);
      }
    });

    it('reserves Escape in full-page editors and leaves classic navigation alone', () => {
      for (const url of ['/character/arden', '/location/bay', '/house/crest', '/knowledge/note?path=vale']) {
        (TestBed.inject(Router) as unknown as { url: string }).url = url;
        expect(escape()).withContext(url).toBeTrue();
        expect(component.sagaZoom.zoomed()).withContext(url).toBeFalse();
      }
      (TestBed.inject(Router) as unknown as { url: string }).url = '/characters';
      component.navigationLayout.setLayout('classic');
      expect(escape()).toBeTrue();
      expect(component.sagaZoom.zoomed()).toBeFalse();
      component.navigationLayout.setLayout('shelf');
    });
  });

});
