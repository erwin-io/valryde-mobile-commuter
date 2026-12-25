import { Injectable } from '@angular/core';
import { SelectedPlace } from './place-selection';
import { ExploreScope } from './transit-explore.service';

/** A one-shot, in-memory handoff between tabs. No coordinates/address labels in router URLs,
 * browser history, persistent storage or authentication continuation. */
@Injectable({ providedIn: 'root' })
export class TransitNavigationIntentService {
  private place?: { value: SelectedPlace; expires: number };
  private scope?: { value: ExploreScope; expires: number };

  focusPlace(place: SelectedPlace): void { this.place = { value: place, expires: Date.now() + 30_000 }; }
  takePlace(): SelectedPlace | null {
    const entry = this.place;
    this.place = undefined;
    return entry && entry.expires > Date.now() ? entry.value : null;
  }

  explore(scope: ExploreScope): void { this.scope = { value: scope, expires: Date.now() + 30_000 }; }
  takeScope(): ExploreScope | null {
    const entry = this.scope;
    this.scope = undefined;
    return entry && entry.expires > Date.now() ? entry.value : null;
  }
}
