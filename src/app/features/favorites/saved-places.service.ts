import { Injectable, inject, signal } from '@angular/core';
import { FAVORITES_STORE } from './favorites.service';
import { SelectedPlace, isPhilippinePosition } from '../routes/place-selection';

export type SavedPlaceKind = 'home' | 'work' | 'place';
export type SavedPlace = { id: string; kind: SavedPlaceKind; place: SelectedPlace; savedAt: number };
export type RecentSelection =
  | { type: 'route'; routeId: string; label: string; at: number }
  | { type: 'place'; place: SelectedPlace; at: number };

interface PlacesData { saved: SavedPlace[]; recent: RecentSelection[] }
const KEY = 'valryde.savedPlaces.v1';
const MAX_SAVED = 30;
const MAX_RECENT = 12;

/** Device-only data. Only explicitly selected locations or route IDs, never background GPS or raw query logs. */
@Injectable({ providedIn: 'root' })
export class SavedPlacesService {
  private readonly store = inject(FAVORITES_STORE);
  private operations: Promise<unknown> = Promise.resolve();
  private loading?: Promise<void>;
  private readonly data = signal<PlacesData>({ saved: [], recent: [] });
  readonly loaded = signal(false);
  readonly loadFailed = signal(false);
  readonly saved = () => this.data().saved;
  readonly recent = () => this.data().recent;

  load(): Promise<void> {
    if (this.loaded() && !this.loadFailed()) return Promise.resolve();
    if (!this.loading) {
      this.loading = (async () => {
        try {
          const { value } = await this.store.get({ key: KEY });
          this.data.set(parse(value));
          this.loadFailed.set(false);
        } catch { this.loadFailed.set(true); }
        this.loaded.set(true);
      })().finally(() => this.loading = undefined);
    }
    return this.loading;
  }

  async save(place: SelectedPlace, kind: SavedPlaceKind): Promise<void> {
    if (!validPlace(place)) throw new Error('Invalid place');
    await this.mutate(data => {
      const existing = kind === 'place' ? data.saved.find(entry => entry.kind === kind && entry.place.position.join(',') === place.position.join(',')) : data.saved.find(entry => entry.kind === kind);
      // Public navigation only gets an opaque key, not the saved location's coordinates.
      const id = existing?.id ?? (kind === 'place' ? crypto.randomUUID() : kind);
      const remaining = data.saved.filter(entry => entry.id !== id);
      if (remaining.length >= MAX_SAVED) throw new Error('Saved places limit reached');
      return { ...data, saved: [{ id, kind, place: copyPlace(place), savedAt: Date.now() }, ...remaining] };
    });
  }

  remove(id: string): Promise<void> {
    return this.mutate(data => ({ ...data, saved: data.saved.filter(entry => entry.id !== id) }));
  }

  rememberPlace(place: SelectedPlace): Promise<void> {
    if (!validPlace(place) || place.currentLocation) return Promise.resolve();
    const recent: RecentSelection = { type: 'place', place: copyPlace(place), at: Date.now() };
    return this.mutate(data => ({ ...data, recent: [recent, ...data.recent.filter(entry =>
      entry.type !== 'place' || entry.place.position.join(',') !== place.position.join(','))].slice(0, MAX_RECENT) }));
  }

  rememberRoute(routeId: string, label: string): Promise<void> {
    if (!validText(routeId, 64) || !validText(label, 240)) return Promise.resolve();
    const recent: RecentSelection = { type: 'route', routeId, label, at: Date.now() };
    return this.mutate(data => ({ ...data, recent: [recent, ...data.recent.filter(entry =>
      entry.type !== 'route' || entry.routeId !== routeId)].slice(0, MAX_RECENT) }));
  }

  clearHistory(): Promise<void> { return this.mutate(data => ({ ...data, recent: [] })); }

  private async mutate(change: (data: PlacesData) => PlacesData): Promise<void> {
    await this.load();
    if (this.loadFailed()) throw new Error('Saved places storage is unavailable');
    const operation = this.operations.then(async () => {
      const next = change(this.data());
      await this.store.set({ key: KEY, value: JSON.stringify(next) });
      this.data.set(next);
    });
    this.operations = operation.catch(() => undefined);
    await operation;
  }
}

function validText(text: unknown, max: number): text is string {
  return typeof text === 'string' && text.length > 0 && text.length <= max;
}

function validPlace(place: unknown): place is SelectedPlace {
  if (!place || typeof place !== 'object') return false;
  const p = place as SelectedPlace;
  return validText(p.label, 300) && Array.isArray(p.position) && p.position.length === 2 && isPhilippinePosition(p.position);
}

function copyPlace(place: SelectedPlace): SelectedPlace {
  // Persist the minimum public place data and attribution, not provider payloads or session identity.
  return { label: place.label.startsWith('Map pin ·') ? 'Selected location' : place.label, position: [...place.position], ...(validText(place.name, 180) ? { name: place.name } : {}),
    ...(validText(place.attribution, 180) ? { attribution: place.attribution } : {}) };
}

function parse(value: string | null): PlacesData {
  try {
    const raw = JSON.parse(value ?? '{}') as Partial<PlacesData>;
    const saved = Array.isArray(raw.saved) ? raw.saved.filter(entry =>
      validText(entry?.id, 100) && ['place','home','work'].includes(entry.kind) && validPlace(entry.place) &&
      Number.isFinite(entry.savedAt) && entry.savedAt >= 0).slice(0, MAX_SAVED).map(entry => ({ id: entry.id, kind: entry.kind, savedAt: entry.savedAt, place: copyPlace(entry.place) })) : [];
    const recent = Array.isArray(raw.recent) ? raw.recent.filter(entry =>
      Number.isFinite(entry?.at) && entry.at >= 0 && (entry.type === 'route' ? validText(entry.routeId, 64) && validText(entry.label, 240) :
        entry.type === 'place' && validPlace(entry.place))).slice(0, MAX_RECENT).map(entry =>
          entry.type === 'place' ? { type: 'place' as const, place: copyPlace(entry.place), at: entry.at } :
            { type: 'route' as const, routeId: entry.routeId, label: entry.label, at: entry.at }) : [];
    return { saved, recent };
  } catch { return { saved: [], recent: [] }; }
}
