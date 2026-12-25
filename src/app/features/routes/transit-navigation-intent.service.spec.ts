import { TransitNavigationIntentService } from './transit-navigation-intent.service';

describe('Private one-shot transit navigation', () => {
  it('consumes exact selected location and scope once, without persistence', () => {
    const intent = new TransitNavigationIntentService();
    const place = { label: 'Private place', position: [123.9, 10.3] as [number, number] };
    intent.focusPlace(place);
    expect(intent.takePlace()).toEqual(place);
    expect(intent.takePlace()).toBeNull();
    intent.explore({ mode:'nearby', lat:10.3,lng:123.9 });
    expect(intent.takeScope()).toEqual({ mode:'nearby', lat:10.3,lng:123.9 });
    expect(intent.takeScope()).toBeNull();
  });
  it('drops old intents rather than replaying a location later', () => {
    vi.useFakeTimers();
    try {
      const intent = new TransitNavigationIntentService();
      intent.focusPlace({ label:'Private place', position:[123.9,10.3] });
      vi.advanceTimersByTime(31_000);
      expect(intent.takePlace()).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
