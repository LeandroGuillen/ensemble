import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterService } from '../../core/services/character.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { ChapterPeopleComponent } from './chapter-people.component';

describe('People in this chapter', () => {
  it('shows main characters first, expands the overflow and holds the row while typing', async () => {
    const characters = Array.from({ length: 13 }, (_, index) => ({
      id: `c${index}`, name: `Person ${index}`, category: index === 12 ? 'main-character' : 'supporting',
    }));
    const chapter = new BehaviorSubject<ChapterMentions | undefined>({
      bookId: 'b', line: 0, order: 1, code: '1', title: 'The arrival', ambiguous: [],
      mentions: characters.map(({ id }) => ({ kind: 'character', id, count: 1, line: 1, source: 'name' })),
    });
    TestBed.configureTestingModule({ providers: [
      { provide: ChapterMentionsService, useValue: { chapter$: () => chapter } },
      { provide: CharacterService, useValue: {
        getReferenceCharacters: () => of(characters), loadThumbnailForCharacter: () => Promise.resolve(null),
      } },
      { provide: ProjectService, useValue: { currentProject$: of(null) } },
    ] });
    const fixture = TestBed.createComponent(ChapterPeopleComponent);
    const host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('bookId', 'b');
    fixture.componentRef.setInput('line', 0);
    async function render() {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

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
});
