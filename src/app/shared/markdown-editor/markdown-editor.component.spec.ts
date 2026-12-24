import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { undo } from '@codemirror/commands';
import { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { By } from '@angular/platform-browser';
import { toggleInlineMarker, wrapWikiLink } from './formatting-commands';
import { MarkdownEditorComponent } from './markdown-editor.component';
import { findTables, renderCell, splitTableRow } from './tables';
import { wikiLinkCompletion } from './wikilink-completion';

@Component({
  standalone: true,
  imports: [MarkdownEditorComponent, ReactiveFormsModule],
  template: `<app-markdown-editor [formControl]="control" [linkResolver]="resolver" (linkOpen)="opened = $event" />`,
})
class HostComponent {
  control = new FormControl('# Title\n\nSee [[Ben|my friend]] and [[Nobody]].');
  opened = '';
  resolver = (target: string) => target === 'Ben'
    ? { state: 'resolved' as const, href: '#/character/ben', route: 'character', title: 'Ben' }
    : { state: 'missing' as const, href: '#/character?name=Nobody&fromLink=1', route: 'character', title: 'New' };
}

describe('MarkdownEditorComponent and Markdown helpers', () => {
  it('renders live preview, syncs form values, opens Ctrl+click links, isolates undoable changes, and tolerates edge Markdown', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const host = fixture.componentInstance;
    const view = EditorView.findFromDOM(root.querySelector('.cm-editor') as HTMLElement)!;

    // Live preview + Ctrl+click link opening
    expect(root.querySelector('.cm-md-h1')?.textContent).toBe('Title');
    const links = Array.from(root.querySelectorAll<HTMLElement>('.cm-wikilink'));
    expect(links.map(l => l.textContent)).toEqual(['my friend', 'Nobody']);
    links[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(host.opened).toBe('');
    links[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: true }));
    expect(host.opened).toBe('#/character/ben');

    // Undoable batch stays separate from prior typing
    const original = view.state.doc.toString();
    view.dispatch({ changes: { from: view.state.doc.length, insert: ' Ben' }, userEvent: 'input' });
    const beforeBatch = view.state.doc.toString();
    const editor = fixture.debugElement.query(By.directive(MarkdownEditorComponent)).componentInstance as MarkdownEditorComponent;
    editor.applyUndoableChanges([{ from: original.length + 1, to: original.length + 4, insert: '[[Ben]]' }]);
    expect(host.control.value).toContain(' [[Ben]]');
    expect(undo(view)).toBeTrue();
    expect(host.control.value).toBe(beforeBatch);
    expect(undo(view)).toBeTrue();
    expect(host.control.value).toBe(original);

    // External form updates & edge Markdown without console errors
    const errors = spyOn(console, 'error').and.callThrough();
    for (const doc of ['[[[Ben]]](https://x)', '```\n[[Ben]]\n```', '[[Ben|]] [[|x]]', '| a | b |\n|---|---|\n| [[Ben]] | 2 |']) {
      host.control.setValue(doc);
      fixture.detectChanges();
      view.dispatch({ selection: { anchor: Math.floor(doc.length / 2) } });
      view.dispatch({ changes: { from: view.state.doc.length, insert: 'Z' }, userEvent: 'input' });
      expect(host.control.value).toBe(doc + 'Z');
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('toggles inline markers, wraps/completes wikilinks, and parses/renders Markdown tables', () => {
    let state = EditorState.create({ doc: 'word', selection: { anchor: 0, head: 4 } });
    const run = (cmd: typeof wrapWikiLink) => cmd({ state, dispatch: tr => { state = tr.state; } });
    run(toggleInlineMarker('**'));
    expect(state.doc.toString()).toBe('**word**');
    run(toggleInlineMarker('**'));
    run(wrapWikiLink);
    expect(state.doc.toString()).toBe('[[word]]');

    const source = wikiLinkCompletion(() => [{ label: 'Ben', target: 'Ben' }, { label: 'Benny', target: 'Ben' }]);
    const view = new EditorView({ parent: document.createElement('div'), state: EditorState.create({ doc: 'Hi [[Be]]', selection: { anchor: 7 } }) });
    const result = source(new CompletionContext(view.state, 7, true)) as CompletionResult;
    (result.options[1].apply as Function)(view, result.options[1], result.from, 7);
    expect(view.state.doc.toString()).toBe('Hi [[Ben|Benny]]');
    expect(source(new CompletionContext(EditorState.create({ doc: '![[Be' }), 5, true))).toBeNull();
    view.destroy();

    expect(splitTableRow('a | b \\| c')).toEqual(['a', 'b | c']);
    const [table] = findTables(Text.of(['| | Estrellanzas | Pav |', '| --- | :---: | ---: |', '| Presión | Sí | Sí |']));
    expect(table.align).toEqual([null, 'center', 'right']);
    expect(table.rows).toEqual([['Presión', 'Sí', 'Sí']]);
    expect(findTables(Text.of(['```', '| a |', '| - |', '```']))).toEqual([]);
    expect(renderCell('**Sí** <x> [[Reúl Bardez|Reúl]]')).toBe('<strong>Sí</strong> &lt;x&gt; Reúl');
  });
});
