import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { SessionService } from '../../../core/auth/session.service';
import { AuthContinuationService } from '../../account/auth-continuation.service';
import { LocationService } from '../../map/location.service';
import { TripPlannerService } from '../trip-planner.service';
import { TestBed } from '@angular/core/testing';
import { Router, convertToParamMap, provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { RoutesPage } from './routes.page';
import { exploreRoute } from '../explore-test-fixtures';
import { SavedPlacesService } from '../../favorites/saved-places.service';
import { JourneyDraftService } from '../journey-draft.service';
import { TransitNavigationIntentService } from '../transit-navigation-intent.service';
import { DirectRouteCandidate } from '../trip-planner.service';
import { ExplorePage, TransitExploreService } from '../transit-explore.service';

describe('RoutesPage', () => {
  // jsdom has no layout scrolling, while Ionic's scrollable segment brings its selected button into view.
  beforeAll(() => { if (!HTMLElement.prototype.scrollTo) HTMLElement.prototype.scrollTo = () => undefined; });

  let responses: Subject<ExplorePage>[];
  const list = vi.fn();
  const locate = vi.fn();
  const cities = vi.fn();

  const page = (routes = [exploreRoute()], p = 1, totalPages = 1, total = routes.length): ExplorePage => ({
    routes,
    pagination: { page: p, pageSize: 20, total, totalPages },
  });

  async function setup() {
    responses = [];
    locate.mockReset(); cities.mockReset();
    list.mockReset().mockImplementation(() => {
      const s = new Subject<ExplorePage>();
      responses.push(s);
      return s;
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: SessionService, useValue: { status: signal('signed-out') } },
        { provide: TripPlannerService, useValue: {} },
        { provide: LocationService, useValue: { locate } },
        { provide: AuthContinuationService, useValue: { resumed: signal(null), take: () => null } },
        provideRouter([]), { provide: TransitExploreService, useValue: { explore: list, cities } }],
    });
    const fixture = TestBed.createComponent(RoutesPage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, page: fixture.componentInstance, text: () => fixture.nativeElement.textContent as string };
  }

  /** Lets promise chains (firstValueFrom, await) finish, then waits for change detection. */
  async function settle(fixture: { whenStable(): Promise<unknown> }) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }

  function respond(index: number, body: ExplorePage) {
    responses[index].next(body);
    responses[index].complete();
  }

  it('loads page 1 from the real list endpoint and renders route rows', async () => {
    const { fixture, text } = await setup();
    expect(list).toHaveBeenCalledWith({ mode: 'all', q: '', page: 1, pageSize: 20 });
    respond(0, page());
    await settle(fixture);
    expect(text()).toContain('17B');
    expect(text()).toContain('Carbon – IT Park');
    expect(text()).toContain('Carbon Market – IT Park');
    expect(text()).toContain('1 route');
  });

  it('renders a route-only guest search and no protected Places result section', async () => {
    const { fixture, page: p, text } = await setup();
    p.query.set('Parkmall');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ion-searchbar').getAttribute('aria-label')).toBe('Search transit routes');
    expect(fixture.nativeElement.querySelector('section.places')).toBeNull();
    expect(text()).not.toContain('Sign in for place search');
    expect(text()).toContain('Choose a place on map');
  });

  it('distinguishes "nothing published" from "no match for the query"', async () => {
    const { fixture, page: p, text } = await setup();
    respond(0, page([]));
    await settle(fixture);
    expect(text()).toContain('No routes published yet');

    p.query.set('Talamban');
    void p.load(true);
    respond(1, page([]));
    await settle(fixture);
    expect(text()).toContain('No routes match “Talamban”');
  });

  it('debounces typing and sends the trimmed query', async () => {
    vi.useFakeTimers();
    try {
      const { page: p } = await setup();
      p.search.setValue(' 17');
      p.search.setValue(' 17B ');
      vi.advanceTimersByTime(299);
      expect(list).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(list).toHaveBeenLastCalledWith({ mode: 'all', q: '17B', page: 1, pageSize: 20 });
      expect(list).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a slower response for a superseded query', async () => {
    const { fixture, page: p, text } = await setup();
    p.query.set('17B');
    void p.load(true);
    expect(responses[0].observed).toBe(false);
    respond(1, page([exploreRoute({ routeCode: '17B' })]));
    respond(0, page([exploreRoute({ id: 'old', routeCode: '04L' })]));
    await settle(fixture);
    expect(text()).toContain('17B');
    expect(text()).not.toContain('04L');
  });

  it('shows a safe error with the support reference and recovers on retry', async () => {
    const { fixture, page: p, text } = await setup();
    responses[0].error(
      new HttpErrorResponse({ status: 503, error: { error: { code: 'X', message: 'pg down', requestId: 'req-9' } } }),
    );
    await settle(fixture);
    expect(text()).toContain('VALRYDE is temporarily unavailable');
    expect(text()).toContain('req-9');
    expect(text()).not.toContain('pg down');

    void p.load(true);
    respond(1, page());
    await settle(fixture);
    expect(text()).toContain('17B');
  });

  it('appends the next page and keeps rows when loading more fails', async () => {
    const { fixture, page: p, text } = await setup();
    respond(0, page([exploreRoute()], 1, 2, 2));
    await settle(fixture);
    expect(p.hasMore()).toBe(true);

    void p.loadMore();
    expect(list).toHaveBeenLastCalledWith({ mode: 'all', q: '', page: 2, pageSize: 20 });
    responses[1].error(new HttpErrorResponse({ status: 0 }));
    await settle(fixture);
    expect(text()).toContain('Couldn’t load more routes.');
    expect(text()).toContain('17B');

    void p.loadMore();
    respond(2, page([exploreRoute({ id: 'route-2', routeCode: '62C' })], 2, 2, 2));
    await settle(fixture);
    expect(p.routes().map((r) => r.routeCode)).toEqual(['17B', '62C']);
    expect(p.hasMore()).toBe(false);
  });

  it('allows only one page request at a time and de-duplicates a shifted page boundary', async () => {
    const { fixture, page: p } = await setup();
    respond(0, page([exploreRoute()], 1, 2, 2));
    await settle(fixture);

    const first = p.loadMore();
    const duplicate = p.loadMore();
    expect(list).toHaveBeenCalledTimes(2);
    respond(
      1,
      page(
        [
          exploreRoute({ routeCode: '17B updated' }),
          exploreRoute({ id: 'route-2', routeCode: '62C' }),
        ],
        2,
        2,
        2,
      ),
    );
    await Promise.all([first, duplicate]);
    await settle(fixture);

    expect(p.routes().map((route) => route.routeCode)).toEqual(['17B updated', '62C']);
    expect(p.loadingMore()).toBe(false);
  });

  it('does not request location until Nearby and explicit Use my location', async () => {
    const { page: p, fixture } = await setup();
    expect(locate).not.toHaveBeenCalled();
    p['selectMode']('nearby');
    expect(locate).not.toHaveBeenCalled();
    expect(responses[0].observed).toBe(false);
    locate.mockResolvedValue({ kind: 'located', position: [123.9, 10.3] });
    await p['useLocation']();
    expect(list).toHaveBeenLastCalledWith({ mode:'nearby', lng:123.9, lat:10.3, q:'', page:1, pageSize:20 });
    respond(1, page([exploreRoute({ distanceM: 381 })]));
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('381 m to route');
  });

  it('shows all four single-select coverage choices, including an unselected map area', async () => {
    const { page: p, fixture } = await setup();
    const segment = fixture.nativeElement.querySelector('ion-segment');
    expect(segment.getAttribute('mode')).toBe('ios');
    expect(Array.from(segment.querySelectorAll('ion-segment-button')).map(item => (item as HTMLElement).textContent?.trim())).toEqual(['All', 'Nearby', 'City', 'Map area']);
    p['selectMode']('viewport');
    await settle(fixture);
    expect(p['scopeReady']()).toBe(false);
    expect(responses[0].observed).toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).toContain('Choose map area');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    p['chooseMapArea']();
    expect(navigate).toHaveBeenCalledWith(['/tabs/map']);
    TestBed.inject(TransitNavigationIntentService).explore({ mode:'viewport', west:123.8, south:10.2, east:123.95, north:10.4 });
    p.ionViewWillEnter();
    expect(list).toHaveBeenLastCalledWith({ mode:'viewport', west:123.8, south:10.2, east:123.95, north:10.4, q:'', page:1, pageSize:20 });
    respond(1, page());
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('Showing routes within the selected map area.');
  });

  it('uses the iOS searchbar and suppresses duplicate route code titles without losing endpoints or directions', async () => {
    const { page: p, fixture } = await setup();
    expect(fixture.nativeElement.querySelector('ion-searchbar').getAttribute('mode')).toBe('ios');
    respond(0, page([exploreRoute({ publicName:'17B' })]));
    await settle(fixture);
    const card = fixture.nativeElement.querySelector('app-route-list-item');
    expect(card.querySelector('h2').textContent).toContain('Carbon Market – IT Park');
    expect(card.textContent.match(/17B/g)).toHaveLength(1);
    expect(card.textContent).toContain('1 direction');
    expect(p['recentRouteLabel']('01K · 01K')).toBe('01K');
    expect(p['recentRouteLabel']('01K · Parkmall – Urgello')).toBe('01K · Parkmall – Urgello');
  });

  it('uses attributed city boundaries only after city selection', async () => {
    const { page: p, fixture } = await setup();
    cities.mockReturnValue(of({
      cities: [{ id: 'cebu-city', name: 'Cebu City', bounds: [123.8,10.2,123.95,10.4] }],
      source: { name:'geoBoundaries', date:'2020', attribution:'verified boundary credit',license:'CC BY 4.0' }
    }));
    p['selectMode']('city');
    await settle(fixture);
    expect(cities).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
    p['chooseCity']('cebu-city');
    expect(list).toHaveBeenLastCalledWith({ mode:'city', cityId:'cebu-city', q:'', page:1, pageSize:20 });
    respond(1, page());
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('verified boundary credit');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    p['viewCity']();
    expect(navigate).toHaveBeenCalledWith(['/tabs/map']);
    expect(TestBed.inject(TransitNavigationIntentService).takePlace()).toMatchObject({ label: 'Cebu City', viewport: [123.8,10.2,123.95,10.4] });
  });

  it('consumes a map intent from a retained planner tab and keeps the exact nearby radius', async () => {
    const { page: p, fixture } = await setup();
    p['openTrip']();
    p.ionViewWillLeave();
    TestBed.inject(TransitNavigationIntentService).explore({ mode: 'nearby', lat:10.3,lng:123.9,radiusM:1500 });
    p.ionViewWillEnter();
    expect(p['tripOpen']()).toBe(false);
    expect(list).toHaveBeenLastCalledWith({ mode:'nearby', lat:10.3,lng:123.9,radiusM:1500,q:'',page:1,pageSize:20 });
    respond(1, page([exploreRoute({ distanceM: 1431 })]));
    await settle(fixture);
    expect(fixture.nativeElement.textContent).toContain('within 1.5 km');
  });

  it('prioritizes exact transit code without duplicate result cards', async () => {
    const { page: p, fixture } = await setup();
    p.query.set('17b');
    void p.load(true);
    respond(1, page([exploreRoute({ id:'other', routeCode:'17B1' }), exploreRoute()]));
    await settle(fixture);
    const cards = fixture.nativeElement.querySelectorAll('app-route-list-item');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('17B');
    expect(cards[0].textContent).not.toContain('17B1');
  });

  it('cancels an unfinished request when the page is destroyed', async () => {
    const { fixture } = await setup();
    expect(responses[0].observed).toBe(true);
    fixture.destroy();
    expect(responses[0].observed).toBe(false);
  });

  it('opens a route on the map via a deep-linkable query parameter', async () => {
    const { page: p } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    p.open(exploreRoute());
    expect(navigate).toHaveBeenCalledWith(['/tabs/map'], { queryParams: { route: 'route-1' } });
  });
  it('uses one full-screen native task modal and preserves confirmed draft after native dismissal', async () => {
    const { page: p, fixture } = await setup();
    const modal = fixture.nativeElement.querySelector('ion-modal.task-modal') as HTMLElement;
    expect(modal).not.toBeNull();
    const draft = TestBed.inject(JourneyDraftService);
    const origin = { label: 'Parkmall', position: [123.9267, 10.3244] as [number, number] };
    draft.set('origin', origin);
    p['openTrip']();
    expect(p['taskOpen']()).toBe(true);
    p['taskDismissed'](new CustomEvent('didDismiss', { detail: { role: 'backdrop' } }));
    expect(p['taskOpen']()).toBe(false);
    expect(draft.origin()).toEqual(origin);
    p['openTrip']();
    expect(p['taskOpen']()).toBe(true);
  });

  it('awaits the native modal dismissal before opening a selected route', async () => {
    const { page: p } = await setup();
    p['openTrip']();
    const modal = p['modal']();
    expect(modal).toBeDefined();
    let finish!: (value: boolean) => void;
    const dismiss = vi.spyOn(modal!, 'dismiss').mockReturnValue(new Promise<boolean>(resolve => finish = resolve));
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const candidate: DirectRouteCandidate = {
      route: { id: 'r1', routeCode: '01K', publicName: 'Route', routeColorHex: '#FF0000' },
      direction: { id: 'd1', directionLabel: 'To Urgello', originName: 'Parkmall', destinationName: 'Urgello' },
      originDistanceM: 50, destinationDistanceM: 70,
    };
    const pending = p['openTripRoute'](candidate);
    expect(dismiss).toHaveBeenCalledWith(undefined, 'task-close');
    expect(nav).not.toHaveBeenCalled();
    expect(p['tripOpen']()).toBe(true);
    finish(true);
    await pending;
    expect(p['taskOpen']()).toBe(false);
    expect(nav).toHaveBeenCalledWith(['/tabs/map'], { queryParams: { route: 'r1', direction: 'd1' } });
  });

  it('does not open a delayed saved-place overlay after leaving Explorer', async () => {
    const { page: p } = await setup();
    const saved = TestBed.inject(SavedPlacesService);
    let finish!: () => void;
    vi.spyOn(saved, 'load').mockReturnValue(new Promise<void>(resolve => finish = resolve));
    vi.spyOn(saved, 'saved').mockReturnValue([{ id: 'home', kind: 'home', savedAt: 1, place: { label: 'Home', position: [123.9, 10.3] } }]);
    p['applyScope'](convertToParamMap({ savedPlace: 'home' }));
    p.ionViewWillLeave();
    finish();
    await Promise.resolve();
    expect(p['taskOpen']()).toBe(false);
  });

  it('ignores a deferred navigation action after leaving during modal dismissal', async () => {
    const { page: p } = await setup();
    p['openTrip']();
    let finish!: (value: boolean) => void;
    vi.spyOn(p['modal']()!, 'dismiss').mockReturnValueOnce(new Promise<boolean>(resolve => finish = resolve)).mockResolvedValue(true);
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const place = { label: 'Parkmall', position: [123.9267, 10.3244] as [number, number] };
    const pending = p['viewPlace'](place);
    p.ionViewWillLeave();
    finish(true);
    await pending;
    expect(nav).not.toHaveBeenCalled();
    expect(p['taskOpen']()).toBe(false);
  });

});
