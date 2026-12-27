import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AlertController } from '@ionic/angular/alert-controller';
import { BehaviorSubject, of } from 'rxjs';
import { SessionService } from '../../../core/auth/session.service';
import { TransitRoutesService, type TransitRoute } from '../../routes/transit-routes.service';
import type { SelectedPlace } from '../../routes/place-selection';
import { TransitNavigationIntentService } from '../../routes/transit-navigation-intent.service';
import { TransitExploreService } from '../../routes/transit-explore.service';
import { AuthContinuationService } from '../../account/auth-continuation.service';
import { ToastController } from '@ionic/angular/toast-controller';
import { APP_CONFIG } from '../../../core/app-config';
import { LocationResult, LocationService } from '../location.service';
import { MapPage } from './map.page';
import { TransitMapComponent } from '../transit-map/transit-map.component';

@Component({ selector: 'app-transit-map', template: '' })
class FakeTransitMap {
  readonly styleUrl = input<string>();
  readonly center = input<[number, number]>();
  readonly zoom = input<number>();
  readonly userLocation = input<[number, number] | null>(null);
  readonly vehicles = input<unknown[]>([]);
  readonly routeCode = input('');
  readonly selectedVehicleId = input<string | null>(null);
  readonly vehicleSelected = output<string>();
  readonly markerEstimates = output<string[]>();
  readonly routeLine = input<unknown>(null);
  readonly routeLines = input<unknown>([]);
  readonly routeRevalidating = input(false);
  readonly routeFitRequest = input(0);
  readonly selectedPlace = input<unknown>(null);
  viewport = vi.fn(() => ({ west:123.8,south:10.2,east:123.95,north:10.4 }));
  readonly bottomInset = input(0);
  readonly active = input(true);
  readonly perspective = input(false);
  readonly userPanned = output<void>();
  focus = vi.fn();
}

describe('MapPage recenter', () => {
  async function setup(opts: { granted: boolean; result: LocationResult; alertRole?: string; signedIn?: boolean }) {
    const watcher: {
      onPosition?: (p: [number, number]) => void;
      onError?: (r: LocationResult) => void;
      stop: ReturnType<typeof vi.fn>;
    } = { stop: vi.fn() };
    const location = {
      isGranted: vi.fn().mockResolvedValue(opts.granted),
      locate: vi.fn().mockResolvedValue(opts.result),
      watch: vi.fn(async (onPosition: (p: [number, number]) => void, onError: (r: LocationResult) => void) => {
        watcher.onPosition = onPosition;
        watcher.onError = onError;
        return watcher.stop;
      }),
    };
    const alert = {
      present: vi.fn(),
      onDidDismiss: vi.fn().mockResolvedValue({ role: opts.alertRole }),
    };
    const toast = { present: vi.fn() };
    const alerts = { create: vi.fn().mockResolvedValue(alert) };
    const toasts = { create: vi.fn().mockResolvedValue(toast) };

    const explore = { explore: vi.fn(() => of({ routes: [], pagination: { page: 1, pageSize: 6, total: 0,totalPages: 0 } })) };
    const continuation = { requestSignIn: vi.fn(), take: vi.fn() };
    const navigationIntent = { takePlace: vi.fn<() => SelectedPlace | null>(() => null), explore: vi.fn() };
    const query = new BehaviorSubject(convertToParamMap({}));
    const now = new Date().toISOString();
    const makeRoute = (id: string): TransitRoute => ({
      id, routeCode: id, publicName: id, description: null, routeColorHex: '#124578',
      status: 'ACTIVE', createdAt: now, updatedAt: now, directions: [{
        id: id + '-direction', routeId: id, directionLabel: 'Outbound', originName: 'Parkmall', destinationName: 'Urgello',
        geometry: { type: 'LineString', coordinates: [[123.93,10.32],[123.89,10.30]] }, corridorM: 100,
        status: 'ACTIVE', createdAt: now, updatedAt: now,
      }],
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
        ...(opts.signedIn ? [
          { provide: SessionService, useValue: { status: signal('signed-in'), user: signal({ id: 'commuter-1', roles: ['COMMUTER'] }), sessionGeneration: () => 1, validAccessToken: vi.fn().mockResolvedValue(null) } },
          { provide: TransitRoutesService, useValue: { get: (id: string) => of(makeRoute(id)) } },
        ] : []),
        { provide: TransitExploreService, useValue: explore },
        { provide: AuthContinuationService, useValue: continuation },
        { provide: TransitNavigationIntentService, useValue: navigationIntent },
        { provide: LocationService, useValue: location },
        { provide: AlertController, useValue: alerts },
        { provide: ToastController, useValue: toasts },
        {
          provide: APP_CONFIG,
          useValue: { apiBaseUrl: '/api', mapStyleUrl: 'https://example.test/style.json', defaultCenter: [121, 14.6], defaultZoom: 11, ...(opts.signedIn ? { trackingPreviewWsEndpoint: 'wss://example.test/api/ws' } : {}) },
        },
      ],
    });
    TestBed.overrideComponent(MapPage, {
      remove: { imports: [TransitMapComponent] },
      add: { imports: [FakeTransitMap] },
    });
    const fixture = TestBed.createComponent(MapPage);
    fixture.autoDetectChanges();
    // jsdom cannot model Ionic sheet focus trapping across tab visibility
    // changes; competing focus restoration can recurse indefinitely. Disable
    // that native overlay behavior in this unit fixture only. The real sheet
    // remains rendered, and open/close, route and location assertions are intact.
    const sheet = fixture.nativeElement.querySelector('ion-modal') as HTMLElement & { focusTrap: boolean };
    sheet.focusTrap = false;
    await fixture.whenStable();
    location.locate.mockClear();
    const map = () => fixture.debugElement.query(By.directive(FakeTransitMap)).componentInstance as FakeTransitMap;
    return { fixture, page: fixture.componentInstance, location, alerts, toasts, watcher, map, explore, continuation, navigationIntent, query };
  }

  it('opens routes with Entire route selected even when location permission is denied or absent', async () => {
    const { fixture, page, query, location, alerts } = await setup({ signedIn: true, granted: false, result: { kind: 'denied' }, alertRole: 'confirm' });
    query.next(convertToParamMap({ route: 'route-a' }));
    await fixture.whenStable();
    expect(page.shareNearby()).toBe(false);
    expect(location.locate).not.toHaveBeenCalled();
    expect(location.watch).not.toHaveBeenCalled();
    const all = page.adaptive();
    page.showAllRoute();
    expect(page.adaptive()).toBe(all); // selecting the default does not restart the stream
    await page.enableNearby();
    expect(alerts.create).toHaveBeenCalledOnce();
    expect(location.locate).toHaveBeenCalledOnce();
    expect(page.shareNearby()).toBe(false);
    expect(location.watch).not.toHaveBeenCalled();
  });

  it('resets Nearby only on a new route, but not on a same-route direction change', async () => {
    const { fixture, page, query, location, watcher, map } = await setup({ signedIn: true, granted: true, result: { kind: 'located', position: [121,14.6] }, alertRole: 'confirm' });
    query.next(convertToParamMap({ route: 'route-a' }));
    await fixture.whenStable();
    await page.enableNearby();
    expect(page.shareNearby()).toBe(true);
    expect(location.watch).toHaveBeenCalledOnce();
    page.showAllRoute();
    await fixture.whenStable();
    expect(map().routeFitRequest()).toBe(1);
    await page.enableNearby();
    query.next(convertToParamMap({ route: 'route-a', direction: 'route-a-direction' }));
    expect(page.shareNearby()).toBe(true);
    query.next(convertToParamMap({ route: 'route-b' }));
    expect(page.shareNearby()).toBe(false);
    expect(page.enablingNearby()).toBe(false);
    expect(watcher.stop).toHaveBeenCalledTimes(2);
    expect(location.locate).toHaveBeenCalledTimes(2);
    await fixture.whenStable();
  });

  it('ignores a pending nearby confirmation after route selection changes', async () => {
    const { fixture, page, query, alerts, location } = await setup({ signedIn: true, granted: true, result: { kind: 'located', position: [121,14.6] } });
    query.next(convertToParamMap({ route: 'route-a' }));
    await fixture.whenStable();
    let complete!: (value: { role: string }) => void;
    const presented = vi.fn();
    alerts.create.mockResolvedValueOnce({ present: presented, onDidDismiss: () => new Promise(resolve => { complete = resolve; }) } as unknown as Awaited<ReturnType<typeof alerts.create>>);
    const enabling = page.enableNearby();
    await vi.waitFor(() => expect(complete).toBeDefined());
    query.next(convertToParamMap({ route: 'route-b' }));
    complete({ role: 'confirm' });
    await enabling;
    expect(page.shareNearby()).toBe(false);
    expect(page.enablingNearby()).toBe(false);
    expect(location.locate).not.toHaveBeenCalled();
    expect(location.watch).not.toHaveBeenCalled();
  });

  it('ignores a delayed location result after Entire route is selected while enabling Nearby', async () => {
    const { fixture, page, query, location } = await setup({ signedIn: true, granted: true, result: { kind: 'located', position: [121,14.6] }, alertRole: 'confirm' });
    query.next(convertToParamMap({ route: 'route-a' }));
    await fixture.whenStable();
    let complete!: (value: LocationResult) => void;
    location.locate.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const enabling = page.enableNearby();
    await vi.waitFor(() => expect(complete).toBeDefined());
    page.showAllRoute();
    complete({ kind: 'located', position: [121,14.6] });
    await enabling;
    expect(page.shareNearby()).toBe(false);
    expect(page.enablingNearby()).toBe(false);
    expect(page.userLocation()).toBeNull();
    expect(location.watch).not.toHaveBeenCalled();
  });

  it('explains before prompting and does not locate when the user declines', async () => {
    const { page, location, alerts } = await setup({
      granted: false,
      result: { kind: 'denied' },
      alertRole: 'cancel',
    });
    await page.recenter();
    expect(alerts.create).toHaveBeenCalledOnce();
    expect(location.locate).not.toHaveBeenCalled();
  });

  it('shows the location and focuses the map after the user allows', async () => {
    const { fixture, page } = await setup({
      granted: false,
      result: { kind: 'located', position: [121.05, 14.55] },
      alertRole: 'confirm',
    });
    await page.recenter();
    expect(page.userLocation()).toEqual([121.05, 14.55]);
    const map = fixture.debugElement.query(By.directive(FakeTransitMap));
    expect((map.componentInstance as FakeTransitMap).focus).toHaveBeenCalledWith([121.05, 14.55]);
  });

  it('keeps the map browsable and explains how to enable location after denial', async () => {
    const { page, toasts } = await setup({
      granted: false,
      result: { kind: 'denied' },
      alertRole: 'confirm',
    });
    await page.recenter();
    expect(page.userLocation()).toBeNull();
    expect(toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('You can still browse the map') }),
    );
  });

  it('explains disabled device location without starting a watch or hiding the route', async () => {
    const { page, location, toasts, fixture, query } = await setup({
      granted: false, result: { kind: 'unavailable', reason: 'disabled' }, alertRole: 'confirm',
    });
    query.next(convertToParamMap({ route: 'route-a' }));
    await fixture.whenStable();
    await page.recenter();
    expect(toasts.create).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Turn on Location') }));
    expect(location.watch).not.toHaveBeenCalled();
    expect(page.userLocation()).toBeNull();
    expect(page.shareNearby()).toBe(false);
  });

  it('skips the explanation when permission is already granted', async () => {
    const { page, alerts, location } = await setup({
      granted: true,
      result: { kind: 'located', position: [121, 14.6] },
    });
    await page.recenter();
    expect(alerts.create).not.toHaveBeenCalled();
    expect(location.locate).toHaveBeenCalledOnce();
  });

  it('does not request GPS after a pending permission check finishes on a hidden tab', async () => {
    const { page, location, alerts } = await setup({
      granted: false,
      result: { kind: 'located', position: [121, 14.6] },
    });
    let finishPermission!: (granted: boolean) => void;
    location.isGranted.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finishPermission = resolve)),
    );
    const pending = page.recenter();
    page.ionViewWillLeave();
    finishPermission(false);
    await pending;
    expect(alerts.create).not.toHaveBeenCalled();
    expect(location.locate).not.toHaveBeenCalled();
    expect(location.watch).not.toHaveBeenCalled();
  });

  it('does not request GPS after the location explanation resolves on a hidden tab', async () => {
    const { page, location, alerts } = await setup({
      granted: false,
      result: { kind: 'located', position: [121, 14.6] },
    });
    let finishExplanation!: (result: { role: string }) => void;
    const alert = {
      present: vi.fn(),
      onDidDismiss: vi.fn(
        () => new Promise<{ role: string }>((resolve) => (finishExplanation = resolve)),
      ),
    };
    alerts.create.mockResolvedValueOnce(alert);
    const pending = page.recenter();
    await vi.waitFor(() => expect(alert.onDidDismiss).toHaveBeenCalledOnce());
    page.ionViewWillLeave();
    finishExplanation({ role: 'confirm' });
    await pending;
    expect(alert.present).toHaveBeenCalledOnce();
    expect(location.locate).not.toHaveBeenCalled();
    expect(location.watch).not.toHaveBeenCalled();
  });

  describe('follow mode', () => {
    const located = { granted: true, result: { kind: 'located', position: [123.89, 10.31] } as LocationResult };

    it('does not locate or start a watch on launch even with prior permission', async () => {
      const { page, location } = await setup(located);
      expect(page.following()).toBe(false);
      expect(location.locate).not.toHaveBeenCalled();
      expect(location.watch).not.toHaveBeenCalled();
    });

    it('an explicit tap follows position updates without changing the zoom', async () => {
      const { page, watcher, map } = await setup(located);
      await page.recenter();
      expect(page.following()).toBe(true);
      watcher.onPosition?.([123.9, 10.32]);
      expect(page.userLocation()).toEqual([123.9, 10.32]);
      expect(map().focus).toHaveBeenLastCalledWith([123.9, 10.32], true);
    });

    it('a second tap stops following and releases the GPS watch', async () => {
      const { page, watcher } = await setup(located);
      await page.recenter();
      await page.recenter();
      expect(page.following()).toBe(false);
      expect(watcher.stop).toHaveBeenCalled();
    });

    it('panning the map by hand leaves follow mode', async () => {
      const { page, watcher, map } = await setup(located);
      await page.recenter();
      map().userPanned.emit();
      expect(page.following()).toBe(false);
      expect(watcher.stop).toHaveBeenCalled();
      map().focus.mockClear();
      watcher.onPosition?.([123.95, 10.4]);
      expect(map().focus).not.toHaveBeenCalled();
    });

    it('keeps separately consented nearby location active after a camera pan, then stops on tab leave', async () => {
      const { page, watcher, map } = await setup(located);
      await page.recenter();
      page.shareNearby.set(true);
      map().userPanned.emit();
      expect(page.following()).toBe(false);
      expect(page.shareNearby()).toBe(true);
      expect(watcher.stop).not.toHaveBeenCalled();
      watcher.onPosition?.([123.93, 10.35]);
      expect(page.userLocation()).toEqual([123.93, 10.35]);
      page.ionViewWillLeave();
      page.ionViewDidLeave();
      expect(page.shareNearby()).toBe(false);
      expect(watcher.stop).toHaveBeenCalled();
    });

    it('leaving the Map tab stops following', async () => {
      const { page, watcher } = await setup(located);
      await page.recenter();
      page.ionViewDidLeave();
      expect(page.following()).toBe(false);
      expect(watcher.stop).toHaveBeenCalled();
    });

    it('does not start a delayed watch after the Map tab has left', async () => {
      let finishLocate: ((result: LocationResult) => void) | undefined;
      const pending = new Promise<LocationResult>((resolve) => (finishLocate = resolve));
      const context = await setup(located);
      const locationBeforeRequest = context.page.userLocation();
      const focusCallsBeforeRequest = context.map().focus.mock.calls.length;
      context.location.locate.mockReturnValueOnce(pending);
      const recentering = context.page.recenter();
      context.page.ionViewWillLeave();
      context.page.ionViewDidLeave();
      finishLocate?.({ kind: 'located', position: [123.9, 10.32] });
      await recentering;
      expect(context.location.watch).not.toHaveBeenCalled();
      expect(context.page.following()).toBe(false);
      expect(context.page.userLocation()).toEqual(locationBeforeRequest);
      expect(context.map().focus).toHaveBeenCalledTimes(focusCallsBeforeRequest);
    });

    it('permission revoked during follow stops following and explains the map still works', async () => {
      const { page, watcher, toasts } = await setup(located);
      await page.recenter();
      watcher.onError?.({ kind: 'denied' });
      expect(page.following()).toBe(false);
      expect(toasts.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: expect.stringContaining('The map still works') }),
      );
    });

    it('exposes the follow state to assistive technology', async () => {
      const { fixture, page } = await setup(located);
      await page.recenter();
      await fixture.whenStable();
      // Ionic copies aria-* into the shadow button (what screen readers read) once; read it there when present.
      const aria = (name: string) => {
        const host = fixture.nativeElement.querySelector('ion-fab-button') as HTMLElement;
        return host.shadowRoot?.querySelector('button')?.getAttribute(name) ?? host.getAttribute(name);
      };
      expect(aria('aria-pressed')).toBe('true');
      expect(aria('aria-label')).toBe('Stop following my location');
      await page.recenter();
      await fixture.whenStable();
      expect(aria('aria-pressed')).toBe('false');
      expect(aria('aria-label')).toBe('Show and follow my location');
    });
  });

  it('exposes an accessible optional map-pitch control', async () => {
    const { fixture, page, map } = await setup({ granted: false, result: { kind: 'denied' } });
    const buttons = () => Array.from(fixture.nativeElement.querySelectorAll('ion-fab-button')) as HTMLElement[];
    const pitchAria = (name: string) => {
      const host = buttons().at(-1);
      return host?.shadowRoot?.querySelector('button')?.getAttribute(name) ?? host?.getAttribute(name);
    };
    expect(map().perspective()).toBe(false);
    expect(pitchAria('aria-label')).toBe('Tilt map');
    expect(pitchAria('aria-pressed')).toBe('false');
    page.togglePerspective();
    await fixture.whenStable();
    expect(map().perspective()).toBe(true);
    expect(pitchAria('aria-label')).toBe('Use 2D map');
    expect(pitchAria('aria-pressed')).toBe('true');
  });

  it('uses default map-center public summaries, not GPS, and queries viewport only on explicit action', async () => {
    const { page, explore, map } = await setup({ granted: false, result: {kind:'denied'} });
    expect(explore.explore).toHaveBeenCalledWith({ mode:'nearby',lng:121,lat:14.6,radiusM:1500,page:1,pageSize:6 });
    map().userPanned.emit();
    expect(explore.explore).toHaveBeenCalledTimes(1);
    (page as unknown as {searchMapArea():void}).searchMapArea();
    expect(explore.explore).toHaveBeenLastCalledWith({mode:'viewport',west:123.8,south:10.2,east:123.95,north:10.4,page:1,pageSize:6});
  });

  it('does not fetch current-position summaries if user declines one-time location sharing', async () => {
    const {page, location, explore} = await setup({granted:false,result:{kind:'denied'},alertRole:'cancel'});
    await (page as unknown as {searchNearMe():Promise<void>}).searchNearMe();
    expect(location.locate).not.toHaveBeenCalled();
    expect(explore.explore).toHaveBeenCalledTimes(1);
  });

  it('queries official nearby routes once after explicit foreground consent without starting live tracking', async () => {
    const {page, location, explore} = await setup({granted:false,result:{kind:'located',position:[123.91,10.31]},alertRole:'confirm'});
    await (page as unknown as {searchNearMe():Promise<void>}).searchNearMe();
    expect(explore.explore).toHaveBeenLastCalledWith({mode:'nearby',lng:123.91,lat:10.31,radiusM:1500,page:1,pageSize:6});
    expect(explore.explore).toHaveBeenCalledTimes(2);
    expect(location.locate).toHaveBeenCalledOnce();
    expect(location.watch).not.toHaveBeenCalled();
    expect(page.shareNearby()).toBe(false);
  });

  it('moves public nearby scope between tabs in memory without coordinate query parameters', async () => {
    const {page, navigationIntent} = await setup({granted:false,result:{kind:'denied'}});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (page as unknown as {browseNearby():void}).browseNearby();
    expect(navigationIntent.explore).toHaveBeenCalledWith({mode:'nearby',lng:121,lat:14.6,radiusM:1500});
    expect(navigate).toHaveBeenCalledWith(['/tabs/routes']);
  });

  it('consumes selected place and viewport only from an in-memory navigation handoff', async () => {
    const {page, navigationIntent, map, fixture} = await setup({granted:false,result:{kind:'denied'}});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    navigationIntent.takePlace.mockReturnValueOnce({position:[123.92,10.32],label:'Saved place',viewport:[123.91,10.31,123.93,10.33]});
    page.ionViewWillEnter();
    await fixture.whenStable();
    expect(map().selectedPlace()).toEqual({position:[123.92,10.32],label:'Saved place',bounds:{west:123.91,south:10.31,east:123.93,north:10.33}});
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not create overlapping consent prompts or honor a stale prompt after leaving the tab', async () => {
    const {page, alerts, location, explore} = await setup({granted:false,result:{kind:'located',position:[123.91,10.31]}});
    let finish!: (value: {role:string}) => void;
    alerts.create.mockResolvedValueOnce({present:vi.fn(),onDidDismiss:()=>new Promise(resolve=>finish=resolve)});
    const near=page as unknown as {searchNearMe():Promise<void>};
    const pending=near.searchNearMe();
    await vi.waitFor(()=>expect(typeof finish).toBe('function'));
    await near.searchNearMe();
    expect(alerts.create).toHaveBeenCalledOnce();
    page.ionViewWillLeave();
    page.ionViewWillEnter();
    finish({role:'confirm'});
    await pending;
    expect(location.locate).not.toHaveBeenCalled();
    expect(explore.explore).toHaveBeenCalledTimes(1);
  });

  describe('route sheet across tabs', () => {
    it('clears nested native-Back map context before treating the persistent sheet as a root', async () => {
      const { page } = await setup({ granted: false, result: { kind: 'denied' } });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const context = page as unknown as {
        selection: { state: { set(v: unknown): void } };
        selectedPlace: { set(v: unknown): void; (): unknown };
      };
      context.selection.state.set({ status: 'loading' });
      page.selectedVehicleId.set('selected');
      expect(page.handleNativeBack()).toBe(true);
      expect(page.selectedVehicleId()).toBeNull();
      expect(navigate).not.toHaveBeenCalled();
      expect(page.handleNativeBack()).toBe(true);
      expect(navigate).toHaveBeenCalledWith([], { queryParams: { route: null, direction: null }, replaceUrl: true });
      context.selection.state.set(null);
      context.selectedPlace.set({ position: [123.92, 10.32], label: 'Fixture place' });
      expect(page.handleNativeBack()).toBe(true);
      expect(context.selectedPlace()).toBeNull();
      expect(page.handleNativeBack()).toBe(false);
      page.ionViewWillLeave();
      expect(page.handleNativeBack()).toBe(false);
    });

    it('hides the sheet while another tab is shown and keeps the selection for when the user returns', async () => {
      const { fixture, page } = await setup({ granted: false, result: { kind: 'denied' } });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      (page as unknown as { selection: { state: { set(v: unknown): void } } }).selection.state.set({ status: 'loading' });
      await fixture.whenStable();
      const modal = fixture.nativeElement.querySelector('ion-modal') as HTMLElement & { isOpen: boolean };
      expect(modal.isOpen).toBe(true);
      // Ionic detaches change detection from a page as it leaves; the sheet must still close.
      fixture.autoDetectChanges(false);
      fixture.changeDetectorRef.detach();
      page.ionViewWillLeave();
      expect(modal.isOpen).toBe(false);
      fixture.changeDetectorRef.reattach();
      fixture.autoDetectChanges();
      await fixture.whenStable();
      expect(page.active()).toBe(false);
      page.closeRoute(); // didDismiss from the hide must not clear ?route=
      expect(navigate).not.toHaveBeenCalled();
      page.ionViewWillEnter();
      expect(page.active()).toBe(true);
      page.closeRoute(); // a real dismiss on the Map tab clears the selection
      expect(navigate).toHaveBeenCalledWith([], { queryParams: { route: null, direction: null }, replaceUrl: true });
    });
  });
});
