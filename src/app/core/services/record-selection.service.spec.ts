import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { ProjectService } from './project.service';
import { RecordRef, RecordSelectionService } from './record-selection.service';

describe('RecordSelectionService', () => {
  const project$ = new BehaviorSubject<{ path: string } | null>({ path: '/a' });
  const list: RecordRef[] = [{ kind: 'character', id: '1' }, { kind: 'character', id: '2' }];
  let service: RecordSelectionService;

  beforeEach(() => {
    project$.next({ path: '/a' });
    TestBed.configureTestingModule({ providers: [{ provide: ProjectService, useValue: { currentProject$: project$ } }] });
    service = TestBed.inject(RecordSelectionService);
  });

  it('steps through the listed records and stops at both ends', () => {
    service.setList(list);
    service.step(1);
    expect(service.selected).toEqual(list[0]);
    service.step(-1);
    expect(service.selected).toEqual(list[0]);
    service.step(1);
    service.step(1);
    expect(service.selected).toEqual(list[1]);
  });

  it('keeps the selection while the project is saved and drops it with another project', () => {
    service.select(list[0]);
    project$.next({ path: '/a' });
    expect(service.selected).toEqual(list[0]);
    project$.next({ path: '/b' });
    expect(service.selected).toBeNull();
  });
});
