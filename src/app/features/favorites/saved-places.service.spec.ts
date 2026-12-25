import { TestBed } from '@angular/core/testing';
import { FAVORITES_STORE } from './favorites.service';
import { SavedPlacesService } from './saved-places.service';
import { SelectedPlace } from '../routes/place-selection';

const home: SelectedPlace = { label: 'Home place', position: [123.9,10.3] };
const work: SelectedPlace = { label: 'Work place', position: [123.92,10.32] };

describe('SavedPlacesService', () => {
  const data = new Map<string, string>();
  const store = {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: data.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => { data.set(key, value); }),
  };
  function service() {
    TestBed.configureTestingModule({ providers: [{ provide: FAVORITES_STORE, useValue: store }] });
    return TestBed.inject(SavedPlacesService);
  }
  beforeEach(() => { data.clear(); store.get.mockClear(); store.set.mockClear(); });
  it('stores Home and Work independently, replaces a named slot and restores across restart', async () => {
    const saved = service();
    await Promise.all([saved.save(home,'home'), saved.save(work,'work')]);
    await saved.save(work,'home');
    expect(saved.saved()).toHaveLength(2);
    TestBed.resetTestingModule();
    const restored = service();
    await restored.load();
    expect(restored.saved().find(item => item.kind === 'home')?.place.label).toBe(work.label);
  });
  it('deduplicates recent routes/places and clears only history', async () => {
    const saved = service();
    await saved.save(home,'home');
    await saved.rememberPlace(work);
    await saved.rememberRoute('route-1','01K');
    await saved.rememberPlace(work);
    expect(saved.recent()).toHaveLength(2);
    await saved.clearHistory();
    expect(saved.recent()).toEqual([]);
    expect(saved.saved()).toHaveLength(1);
  });
  it('does not overwrite saved entries after a failed read; failed write has no false success', async () => {
    const saved = service();
    store.get.mockRejectedValueOnce(new Error('read'));
    await expect(saved.save(home,'home')).rejects.toThrow('storage is unavailable');
    expect(store.set).not.toHaveBeenCalled();
    store.set.mockRejectedValueOnce(new Error('write'));
    await expect(saved.save(home,'home')).rejects.toThrow('write');
    expect(saved.saved()).toEqual([]);
    await saved.save(home,'home');
    expect(saved.saved()).toHaveLength(1);
  });
  it('rejects outside-coverage or malformed coordinates without saving', async () => {
    const saved = service();
    await expect(saved.save({ label: 'Invalid', position: [0,0] }, 'place')).rejects.toThrow();
    expect(store.set).not.toHaveBeenCalled();
  });
});
