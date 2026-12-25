import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { failureCopy, toApiFailure } from '../../core/api-failure';
import { isPhilippinePlace } from './place-selection';
import { Place, TripPlannerService } from './trip-planner.service';

/** Component-scoped authenticated lookups. One cancellation path and no stale result emission. */
@Injectable()
export class PlaceAutocompleteService {
  private readonly service = inject(TripPlannerService);
  private request?: Subscription;
  private scheduled?: ReturnType<typeof setTimeout>;
  readonly results = signal<Place[]>([]);
  readonly attribution = signal('');
  readonly busy = signal(false);
  readonly finished = signal(false);
  readonly error = signal('');

  constructor() { inject(DestroyRef).onDestroy(() => this.clear()); }

  schedule(query: string, authenticated: boolean): void {
    this.clear();
    if (!authenticated || query.trim().length < 2) return;
    this.scheduled = setTimeout(() => this.search(query, authenticated), 600);
  }

  search(query: string, authenticated: boolean): void {
    if (!authenticated || query.trim().length < 2 || this.busy()) return;
    this.clear();
    this.busy.set(true);
    this.request = this.service.search(query.trim()).subscribe({
      next: result => {
        this.results.set(result.places.filter(isPhilippinePlace));
        this.attribution.set(result.attribution);
        this.finished.set(true);
        this.busy.set(false);
      },
      error: error => {
        this.busy.set(false);
        const failure = toApiFailure(error);
        this.error.set(failure.kind === 'unavailable'
          ? 'Place search is temporarily unavailable. Try again later or choose a map pin.'
          : failureCopy(failure).body);
      },
    });
  }

  clear(): void {
    clearTimeout(this.scheduled);
    this.request?.unsubscribe();
    this.results.set([]);
    this.attribution.set('');
    this.busy.set(false);
    this.finished.set(false);
    this.error.set('');
  }
}
