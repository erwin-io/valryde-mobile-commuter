import { Injectable, signal } from '@angular/core';
import { SelectedPlace } from './place-selection';

export type JourneyEndpoint = 'origin' | 'destination';

/** In-memory only, survives navigation through sign-in. Never records current position history. */
@Injectable({ providedIn: 'root' })
export class JourneyDraftService {
  readonly origin = signal<SelectedPlace | null>(null);
  readonly destination = signal<SelectedPlace | null>(null);
  set(endpoint: JourneyEndpoint, place: SelectedPlace): void { this[endpoint].set(place); }
  clear(): void { this.origin.set(null); this.destination.set(null); }
}
