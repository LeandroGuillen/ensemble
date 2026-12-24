import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { NavigationScope, WORLD_SCOPE } from '../utils/navigation-scope.utils';
import { NavigationScopeService } from './navigation-scope.service';
import { ProjectService } from './project.service';

describe('NavigationScopeService', () => {
  it('tracks URL book scope across record pages and resets when leaving or deleting the book', () => {
    const events = new Subject<unknown>();
    const project = (...ids: string[]) => ({ path: '/p', metadata: { books: ids.map(id => ({ id, name: id })) } });
    const project$ = new BehaviorSubject<unknown>(project('b1', 'b2'));
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { events, url: '/' } },
        { provide: ProjectService, useValue: { currentProject$: project$, getCurrentProject: () => project$.value } },
      ],
    });
    const service = TestBed.inject(NavigationScopeService);
    const go = (url: string) => events.next(new NavigationEnd(1, url, url));
    const seen: NavigationScope[] = [];
    service.scope$.subscribe(scope => seen.push(scope));

    go('/book/b1');
    go('/characters?book=b1');
    go('/character/c1');
    expect(service.book?.id).toBe('b1');
    go('/characters');
    expect(service.book).toBeNull();
    expect(seen).toEqual([WORLD_SCOPE, { kind: 'book', bookId: 'b1' }, WORLD_SCOPE]);

    go('/book/b2');
    expect(service.scope).toEqual({ kind: 'book', bookId: 'b2' });
    project$.next(project('b1'));
    expect(service.scope).toEqual(WORLD_SCOPE);
  });
});
