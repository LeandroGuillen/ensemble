import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ProjectWriteProtectionService } from '../core/services/project-write-protection.service';
import { PinboardToolbarComponent } from '../features/pinboard-view/components/pinboard-toolbar/pinboard-toolbar.component';
import { MarkdownEditorComponent } from './markdown-editor/markdown-editor.component';
import { ProjectReadOnlyDirective } from './project-read-only.directive';

@Component({
  imports: [FormsModule, ReactiveFormsModule, MarkdownEditorComponent, ProjectReadOnlyDirective],
  template: `
    <input appProjectReadOnly [formControl]="name">
    <textarea appProjectReadOnly [(ngModel)]="description"></textarea>
    <select appProjectReadOnly [(ngModel)]="category"><option value="main">Main</option></select>
    <app-markdown-editor appProjectReadOnly [formControl]="content" />
    <input type="search" [(ngModel)]="search">
    <button appProjectReadOnly title="Delete member" (click)="removed = true">Remove</button>
  `,
})
class EditorHost {
  name = new FormControl('Name');
  content = new FormControl('Description');
  description = 'Description';
  category = 'main';
  search = '';
  removed = false;
}

describe('ProjectReadOnlyDirective', () => {
  it('disables form controls, CodeMirror, and actions with read-only tooltip, then restores them', async () => {
    const fixture = TestBed.createComponent(EditorHost);
    const protection = TestBed.inject(ProjectWriteProtectionService);
    const root: HTMLElement = fixture.nativeElement;
    protection.readOnlyPath = '/project';
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    for (const f of root.querySelectorAll<HTMLInputElement>('input:not([type=search]), textarea, select')) expect(f.disabled).toBeTrue();
    expect(root.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    expect(root.querySelector<HTMLInputElement>('input[type=search]')!.disabled).toBeFalse();
    const action = root.querySelector<HTMLButtonElement>('button[appProjectReadOnly]')!;
    expect(action.disabled).toBeTrue();
    expect(action.title).toContain('read-only');
    action.click();
    expect(fixture.componentInstance.removed).toBeFalse();

    // PinboardToolbar uses the directive on Add Member while leaving zoom enabled
    const toolbar = TestBed.createComponent(PinboardToolbarComponent);
    toolbar.detectChanges();
    const zoom = spyOn(toolbar.componentInstance.zoomOut, 'emit');
    expect(toolbar.nativeElement.querySelector('.pin-character-btn').disabled).toBeTrue();
    toolbar.nativeElement.querySelector('.zoom-controls button').click();
    expect(zoom).toHaveBeenCalled();

    protection.readOnlyPath = null;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(action.disabled).toBeFalse();
    expect(action.title).toBe('Delete member');
    expect(root.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('true');
    action.click();
    expect(fixture.componentInstance.removed).toBeTrue();
  });
});
