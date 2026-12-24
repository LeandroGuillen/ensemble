import { Injectable, inject, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { NavigationLayout, PreferencesService } from './preferences.service';

@Injectable({ providedIn: 'root' })
export class NavigationLayoutService {
  private readonly preferences = inject(PreferencesService);
  private readonly current = signal<NavigationLayout>(this.preferences.getNavigationLayout());
  private readonly subject = new BehaviorSubject<NavigationLayout>(this.current());
  readonly layout$ = this.subject.asObservable();

  get layout(): NavigationLayout { return this.current(); }

  setLayout(layout: NavigationLayout): void {
    if (layout === this.subject.value) return;
    this.preferences.setNavigationLayout(layout);
    this.current.set(layout);
    this.subject.next(layout);
  }
}
