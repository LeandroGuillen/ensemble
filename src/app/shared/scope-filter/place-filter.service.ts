import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface PlaceFilters {
  /** A location type, or '' for every type. */
  type: string;
  picture: '' | 'with' | 'without';
}

const EMPTY: PlaceFilters = { type: '', picture: '' };

/** Which places the map shows, set in the top bar's Filter while Places is open. */
@Injectable({ providedIn: 'root' })
export class PlaceFilterService {
  private readonly state = new BehaviorSubject<PlaceFilters>(EMPTY);
  readonly filters$ = this.state.asObservable();

  patch(changes: Partial<PlaceFilters>): void { this.state.next({ ...this.state.value, ...changes }); }
  clear(): void { this.state.next(EMPTY); }
}
