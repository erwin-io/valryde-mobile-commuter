import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, firstValueFrom, of, throwError } from 'rxjs';
import { APP_CONFIG } from '../../core/app-config';
import { REQUIRES_AUTH } from '../../core/auth/auth-api.service';
import { SessionService, SessionStatus } from '../../core/auth/session.service';
import { LocationService } from '../map/location.service';
import { selectedPlace } from './place-selection';
import { TripPlannerComponent } from './trip-planner/trip-planner.component';
import { DirectRouteCandidate, DirectRouteDiscovery, Place, PlaceSearchResult, TripPlannerService } from './trip-planner.service';

const carbon: Place = { id:'osm:N:1', name:'Carbon Market', label:'Carbon Market, Cebu City', lat:10.293, lng:123.901 };
const park: Place = { id:'osm:N:2', name:'IT Park', label:'IT Park, Cebu City', lat:10.33, lng:123.907 };
const result: DirectRouteCandidate = {
  route: { id:'r1', routeCode:'17B', publicName:'Carbon - IT Park', routeColorHex:'#006b67' },
  direction: { id:'d1', directionLabel:'Northbound', originName:'Carbon', destinationName:'IT Park' },
  originDistanceM:120, destinationDistanceM:340,
};
const attribution = '© OpenStreetMap contributors';

describe('TripPlannerService', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), { provide: APP_CONFIG, useValue: { apiBaseUrl:'/api' } }],
  }));
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('calls authenticated VALRYDE geocoding, without sending coordinates or contacting Photon directly', async () => {
    const pending = firstValueFrom(TestBed.inject(TripPlannerService).search(' IT Park '));
    const request = TestBed.inject(HttpTestingController).expectOne(r => r.url === '/api/places/search');
    expect(request.request.method).toBe('GET');
    expect(request.request.context.get(REQUIRES_AUTH)).toBe(true);
    expect(request.request.params.keys().sort()).toEqual(['includeViewport', 'limit', 'q']);
    expect(request.request.params.get('q')).toBe('IT Park');
    request.flush({ places:[park], attribution });
    expect(await pending).toEqual({ places:[park], attribution });
  });

  it('calls the public direct discovery endpoint with explicit selected coordinates and 500 m bound', async () => {
    const pending = firstValueFrom(TestBed.inject(TripPlannerService).discover([carbon.lng, carbon.lat], [park.lng, park.lat]));
    const request = TestBed.inject(HttpTestingController).expectOne(r => r.url === '/api/transit-routes/discover');
    expect(request.request.context.get(REQUIRES_AUTH)).toBe(false);
    const params = request.request.params;
    expect(params.get('lng')).toBe(String(carbon.lng));
    expect(params.get('lat')).toBe(String(carbon.lat));
    expect(params.get('destinationLng')).toBe(String(park.lng));
    expect(params.get('destinationLat')).toBe(String(park.lat));
    expect(params.get('maxWalkM')).toBe('500');
    expect(params.get('limit')).toBe('5');
    request.flush({ candidates:[result], directRouteFound:true });
    expect(await pending).toEqual({ candidates:[result], directRouteFound:true });
  });
});

describe('TripPlannerComponent', () => {
  const search = vi.fn();
  const discover = vi.fn();
  const locate = vi.fn();
  const status = signal<SessionStatus>('signed-in');

  async function setup(initial: SessionStatus = 'signed-in') {
    status.set(initial);
    search.mockReset();
    discover.mockReset();
    locate.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SessionService, useValue: { status } },
        { provide: TripPlannerService, useValue: { search, discover } },
        { provide: LocationService, useValue: { locate } },
        { provide: APP_CONFIG, useValue: { defaultCenter: [123.9, 10.3], defaultZoom: 13, mapStyleUrl: 'https://example.invalid/style.json' } },
      ],
    });
    const fixture = TestBed.createComponent(TripPlannerComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, component: fixture.componentInstance, text: () => fixture.nativeElement.textContent as string };
  }

  function chooseDestination(component: TripPlannerComponent) {
    search.mockReturnValueOnce(of({ places:[park], attribution }));
    component.chooseField('destination');
    component.updateQuery('IT Park');
    component.searchPlaces();
    component.selectPlace(park);
    component.confirmPin(selectedPlace(park, attribution));
  }

  function chooseOrigin(component: TripPlannerComponent) {
    search.mockReturnValueOnce(of({ places:[carbon], attribution }));
    component.chooseField('origin');
    component.updateQuery('Carbon');
    component.searchPlaces();
    component.selectPlace(carbon);
    component.confirmPin(selectedPlace(carbon, attribution));
  }

  it('requires a signed-in account for place search and leaves public route browsing available', async () => {
    const { fixture, component, text } = await setup('signed-out');
    component.chooseField('origin');
    component.updateQuery('Carbon');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.picking()).toBe(true);
    expect(text()).not.toContain('Sign in for address search');
    expect(fixture.nativeElement.querySelector('ion-searchbar')).toBeNull();
    component.searchPlaces();
    expect(search).not.toHaveBeenCalled();
    const browse = vi.fn();
    component.browse.subscribe(browse);
    component.browse.emit();
    expect(browse).toHaveBeenCalled();
  });

  it('shows authenticated address search and keeps it hidden in restoring/failed states', async () => {
    const { fixture, component } = await setup('signed-in');
    component.chooseField('origin');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ion-searchbar')).not.toBeNull();
    status.set('restore-failed');
    await fixture.whenStable();
    component.chooseField('origin');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ion-searchbar')).toBeNull();
  });

  it('supports guest coordinate-only direct planning and swap without geocoding', async () => {
    const { component } = await setup('signed-out');
    component.confirmPin({ label: 'Manual origin', position: [carbon.lng, carbon.lat] });
    component.confirmPin({ label: 'Manual destination', position: [park.lng, park.lat] });
    expect(component.canDiscover()).toBe(true);
    component.swap();
    discover.mockReturnValueOnce(of({ candidates: [result], directRouteFound: true }));
    component.findRoutes();
    expect(discover).toHaveBeenCalledWith([park.lng,park.lat], [carbon.lng,carbon.lat]);
    expect(search).not.toHaveBeenCalled();
  });

  it('canceling a picker keeps the previous confirmed place', async () => {
    const { component } = await setup();
    chooseOrigin(component);
    component.chooseField('origin');
    expect(component.picking()).toBe(true);
    component.cancelPicker();
    expect(component.picking()).toBe(false);
    expect(component.origin()?.label).toBe(carbon.label);
  });

  it('discovers direct rides only after confirmed selections and explicit action', async () => {
    const { fixture, component, text } = await setup();
    expect(locate).not.toHaveBeenCalled();
    component.chooseField('origin');
    component.confirmPin({ label:'Your current location', position:[carbon.lng, carbon.lat] }, true);
    expect(component.field()).toBe('destination');
    chooseDestination(component);
    expect(discover).not.toHaveBeenCalled();
    discover.mockReturnValueOnce(of({ candidates:[result], directRouteFound:true }));
    component.findRoutes();
    await fixture.whenStable();
    expect(discover).toHaveBeenCalledWith([carbon.lng, carbon.lat], [park.lng, park.lat]);
    expect(text()).toContain('Direct jeepney rides');
    expect(text()).toContain('17B');
    expect(text()).toContain('120 m from start');
    expect(text()).toContain('340 m from destination');
    expect(text()).toContain(attribution);
    const selected = vi.fn();
    component.routeSelected.subscribe(selected);
    component.open(result);
    expect(selected).toHaveBeenCalledWith(result);
  });

  it('permits manual origin and reports no direct route found', async () => {
    const { fixture, component, text } = await setup();
    chooseOrigin(component);
    chooseDestination(component);
    discover.mockReturnValueOnce(of({ candidates:[], directRouteFound:false }));
    component.findRoutes();
    await fixture.whenStable();
    expect(text()).toContain('No direct route found');
    expect(text()).toContain('within 500 m');
  });

  it('shows a 503 provider-disabled fallback and no raw server error or fake results', async () => {
    const { fixture, component, text } = await setup();
    component.chooseField('origin');
    search.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status:503, error:{ error:{ code:'GEOCODER_UNAVAILABLE', message:'internal details' } } })));
    component.updateQuery('Carbon');
    component.searchPlaces();
    await fixture.whenStable();
    expect(text()).toContain('Place search is temporarily unavailable');
    expect(text()).not.toContain('internal details');
    expect(component.places()).toEqual([]);
  });

  it('does not issue tiny or duplicate queries; cancels stale requests and ignores outside-Philippines results', async () => {
    const { component } = await setup();
    const pending = new Subject<PlaceSearchResult>();
    search.mockReturnValueOnce(pending);
    component.updateQuery('C');
    component.searchPlaces();
    expect(search).not.toHaveBeenCalled();
    component.updateQuery('Carbon');
    component.searchPlaces();
    component.searchPlaces();
    expect(search).toHaveBeenCalledTimes(1);
    component.updateQuery('IT Park');
    expect(pending.observed).toBe(false);
    pending.next({ places:[carbon], attribution });
    search.mockReturnValueOnce(of({ places:[park, {...carbon, id:'outside', lat:0}], attribution }));
    component.searchPlaces();
    expect(component.places()).toEqual([park]);
  });

  it('cancels discovery when changing a confirmed endpoint', async () => {
    const { component } = await setup();
    chooseOrigin(component);
    chooseDestination(component);
    const pending = new Subject<DirectRouteDiscovery>();
    discover.mockReturnValueOnce(pending);
    component.findRoutes();
    expect(pending.observed).toBe(true);
    component.chooseField('origin');
    expect(pending.observed).toBe(false);
    pending.next({ candidates:[result], directRouteFound:true });
    expect(component.candidates()).toEqual([]);
  });

  it('clears account-bound trip selections and cancels requests at sign-out', async () => {
    const { fixture, component } = await setup();
    chooseOrigin(component);
    const pending = new Subject<PlaceSearchResult>();
    search.mockReturnValueOnce(pending);
    component.updateQuery('IT Park');
    component.searchPlaces();
    expect(pending.observed).toBe(true);
    status.set('signed-out');
    await fixture.whenStable();
    expect(component.origin()).toBeNull();
    expect(component.destination()).toBeNull();
    expect(pending.observed).toBe(false);
  });
  it('opens the location picker directly from each guest endpoint without private search', async () => {
    const { component } = await setup('signed-out');
    expect(component.picking()).toBe(false);
    component.chooseField('origin');
    expect(component.picking()).toBe(true);
    component.confirmPin({ label: 'Manual origin', position: [carbon.lng, carbon.lat] });
    expect(component.picking()).toBe(false);
    component.chooseField('destination');
    expect(component.picking()).toBe(true);
    component.updateQuery('IT Park');
    expect(component.query()).toBe('');
    expect(search).not.toHaveBeenCalled();
    component.cancelPicker();
    expect(component.origin()?.label).toBe('Manual origin');
    expect(component.destination()).toBeNull();
  });

  it('previews a search result on the map before confirming the endpoint', async () => {
    const { fixture, component } = await setup();
    component.chooseField('origin');
    fixture.detectChanges();
    await fixture.whenStable();
    component.selectPlace(carbon);
    expect(component.origin()).toBeNull();
    expect(component.picking()).toBe(true);
    component.confirmPin(selectedPlace(carbon, attribution));
    expect(component.origin()?.label).toBe(carbon.label);
    expect(component.picking()).toBe(false);
  });

});
