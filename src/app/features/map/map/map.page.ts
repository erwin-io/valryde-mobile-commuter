import { ReplaySubject, Subscription } from 'rxjs';
import { adaptiveTrackingView, type AdaptiveTrackingView, type Center } from '../../../core/adaptive-tracking';
import { Capacitor } from '@capacitor/core';
import { NativeRootBack } from '../../../core/native-root-back';
import { HttpClient, HttpContext } from '@angular/common/http';
import { REQUIRES_AUTH } from '../../../core/auth/auth-api.service';
import { SessionService } from '../../../core/auth/session.service';
import { scopedTracking, type TrackingView, type Vehicle } from '../../../core/scoped-mobile-tracking';
import { ChangeDetectorRef, Component, DestroyRef, ElementRef, NgZone, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertController } from '@ionic/angular/alert-controller';
import { IonButton } from '@ionic/angular/ion-button';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonNote } from '@ionic/angular/ion-note';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { IonTitle } from '@ionic/angular/ion-title';
import { RouteBadgeComponent } from '../../routes/route-badge/route-badge.component';
import { ExploreQuery, ExploreRoute, TransitExploreService } from '../../routes/transit-explore.service';
import { TransitNavigationIntentService } from '../../routes/transit-navigation-intent.service';
import { isPhilippinePosition, validViewport } from '../../routes/place-selection';
import { AuthContinuationService } from '../../account/auth-continuation.service';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonModal } from '@ionic/angular/ion-modal';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { ToastController } from '@ionic/angular/toast-controller';
import { addIcons } from 'ionicons';
import { closeOutline, layersOutline, locateOutline, navigate, searchOutline, chevronForwardOutline, mapOutline, busOutline } from 'ionicons/icons';
import { APP_CONFIG } from '../../../core/app-config';
import { RouteDetailComponent } from '../../routes/route-detail/route-detail.component';
import { RouteSelectionService } from '../../routes/route-selection.service';
import { LngLat, LocationService, locationFailureMessage } from '../location.service';
import { MapPlace, MapViewport, TransitMapComponent } from '../transit-map/transit-map.component';
import { followSheetControls } from './sheet-controls-layout';
import { fixLabel, headingLabel, mapSnapshot, sortVisibleVehicles, vehicleStatus, type MapVehicle } from '../../tracking/vehicle-map';

@Component({
  selector: 'app-map-page',
  imports: [
    IonContent,
    IonHeader,
    IonToolbar,
    IonTitle,
    RouteBadgeComponent,
    IonBadge,
    IonItem,
    IonLabel,
    IonList,
    IonNote,
    IonButton,
    IonFab,
    IonFabButton,
    IonIcon,
    IonModal,
    IonSpinner,
    TransitMapComponent,
    RouteDetailComponent,
  ],
  providers: [RouteSelectionService],
  templateUrl: './map.page.html',
  styleUrl: './map.page.scss',
})
export class MapPage {
  protected readonly config = inject(APP_CONFIG);
  private readonly location = inject(LocationService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly map = viewChild<TransitMapComponent>('map');
  private readonly router = inject(Router);
  private readonly explore = inject(TransitExploreService);
  private readonly navigationIntent = inject(TransitNavigationIntentService);
  private readonly continuation = inject(AuthContinuationService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly selection = inject(RouteSelectionService);
  private readonly session = inject(SessionService, { optional: true });
  protected readonly signedIn = computed(() => this.session?.status() === 'signed-in' && this.session.user()?.roles.includes('COMMUTER') === true);
  protected readonly sheetFraction = signal(0.36);
  private readonly viewportHeight = signal(window.innerHeight);
  protected readonly sheetInset = computed(() => Math.round(Math.max(0, this.viewportHeight() - 56) * this.sheetFraction()));
  protected readonly selectedPlace = signal<MapPlace | null>(null);
  protected readonly nearbyScope = signal<ExploreQuery>({ mode: 'nearby', lng: this.config.defaultCenter[0], lat: this.config.defaultCenter[1], radiusM: 1500 });
  protected readonly nearbyLabel = signal('Near the starting map area');
  protected readonly nearbyRoutes = signal<ExploreRoute[]>([]);
  protected readonly nearbyTotal = signal(0);
  protected readonly nearbyState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  protected readonly searchingNearMe = signal(false);
  private nearbyRequest?: Subscription;


  readonly userLocation = signal<LngLat | null>(null);
  readonly locating = signal(false);
  /** Follow mode: the camera tracks foreground position updates until the user pans or taps again. */
  readonly following = signal(false);
  /** Optional camera pitch only; it does not change route or vehicle data. */
  readonly perspective = signal(false);
  /** The route sheet is an app-level overlay; present it only while the Map tab is the active page. */
  readonly active = signal(true);
  readonly shareNearby = signal(false);
  readonly adaptive = signal<AdaptiveTrackingView>({ status: 'connecting', vehicles: [] });
  readonly enablingNearby = signal(false);
  readonly selectedVehicleId = signal<string | null>(null);
  protected readonly routeFitRequest = signal(0);
  private readonly routeModal = viewChild(IonModal);
  private readonly mapSheet = viewChild('mapSheet', { read: ElementRef<HTMLElement> });
  private readonly mapControls = viewChild('mapControls', { read: ElementRef<HTMLElement> });
  private readonly mapSearch = viewChild('mapSearch', { read: ElementRef<HTMLElement> });
  protected readonly listLimit = signal(25);
  private readonly trackingUserId = computed(() => this.signedIn() ? this.session?.user()?.id ?? null : null);
  private readonly adaptiveScope = signal<string | null>(null);
  private readonly fallbackScope = signal<string | null>(null);
  private readonly fallbackMode = computed(() => ['connecting', 'unavailable'].includes(this.adaptive().status));
  protected readonly routeCode = computed(() => {
    const state = this.selection.state();
    return state?.status === 'ready' ? state.route.routeCode : '';
  });
  protected readonly currentRoute = computed(() => { const state = this.selection.state(); return state?.status === 'ready' && state.savedAt === undefined; });
  protected readonly trackingRouteId = computed(() => {
    const state = this.selection.state();
    return state?.status === 'ready' && state.route.directions.some(d => d.status === 'ACTIVE') ? state.route.id : null;
  });
  private readonly trackingScope = computed(() => {
    const id = this.trackingRouteId(), user = this.trackingUserId();
    return id && user && this.currentRoute() && this.active() && this.foreground()
      ? `${user}:${id}:${this.shareNearby()}` : null;
  });
  protected directionLabel(row: Vehicle): string {
    const state = this.selection.state();
    if (state?.status !== 'ready' || !row.directionId) return 'Direction unconfirmed';
    return state.route.directions.find(d => d.id === row.directionId && d.status === 'ACTIVE')?.directionLabel ?? 'Direction unconfirmed';
  }
  private eligibleRouteVehicle(row: Vehicle): boolean {
    const state = this.selection.state();
    return state?.status === 'ready' && row.routeId === state.route.id && (row.directionId === null
      ? row.routeCompliance === 'UNKNOWN'
      : row.routeCompliance === 'ON_ROUTE' && state.route.directions.some(d => d.id === row.directionId && d.status === 'ACTIVE'));
  }
  readonly mapVehicles = computed(() => {
    const id = this.trackingRouteId();
    if (!this.active() || !this.foreground() || !this.signedIn() || !this.currentRoute() || !id) return [];
    const view = this.adaptive();
    if (view.status === 'available' || view.status === 'reconnecting') {
      if (this.adaptiveScope() !== this.trackingScope()) return [];
      // The mode change and stream teardown are asynchronous; never display a
      // previous geographic scope after switching the consent control.
      const rows = view.vehicles.filter(row => this.eligibleRouteVehicle(row) &&
        (this.shareNearby() === (row.distanceMeters !== undefined)));
      return sortVisibleVehicles(view.status === 'reconnecting'
        ? rows.filter(row => row.tier === 'live').map(row => ({ ...row, tier: 'reconnecting' as const }))
        : rows);
    }
    if (view.status === 'scope-lost' || (this.shareNearby() && !this.userLocation())) return [];
    const fallback = this.tracking();
    if (this.fallbackScope() !== this.trackingScope()) return [];
    return fallback?.status === 'available' ? sortVisibleVehicles(mapSnapshot(fallback.vehicles.filter(row => this.eligibleRouteVehicle(row)), this.shareNearby() ? this.userLocation() : null)) : [];
  });
  protected readonly selectedVehicle = computed(() => this.mapVehicles().find(row => row.jeepneyId === this.selectedVehicleId()) ?? null);
  protected readonly viewAvailable = computed(() => this.adaptive().status === 'available' || this.adaptive().status === 'reconnecting' ||
    this.fallbackMode() && this.tracking()?.status === 'available');
  protected readonly trackingMessage = computed(() => {
    if (this.adaptive().status === 'scope-lost' || this.tracking()?.status === 'scope-lost')
      return 'Tracking access changed. Sign in again or choose another route.';
    if (this.adaptive().status === 'reconnecting') return 'Reconnecting live GPS; only recent measured positions are shown.';
    const count = this.mapVehicles().length;
    const live = this.adaptive().status === 'available';
    if (this.viewAvailable()) {
      if (!count) return this.shareNearby() ? 'No current jeepneys within 5 km. Choose Entire route to see farther vehicles.' : 'No current jeepneys on this route.';
      return live ? 'Map updates live. Tap a jeepney or choose one below.' :
        (this.shareNearby() ? 'Live connection interrupted; automatically refreshing recent nearby GPS.' : (this.config.trackingPreviewWsEndpoint ? 'Live connection interrupted; automatically refreshing recent GPS.' : 'Automatically refreshing recent GPS for this route.'));
    }
    if (!this.tracking() && this.adaptive().status === 'connecting') return 'Finding current jeepneys…';
    return 'Vehicle positions are unavailable right now. Route details still work.';
  });
  private readonly estimatedMarkers = signal<ReadonlySet<string>>(new Set());
  protected readonly hasPredictedMarkers = computed(() => this.mapVehicles().some(row =>
    row.tier === 'live' && this.estimatedMarkers().has(row.jeepneyId)));
  protected markerEstimateChange(ids: string[]): void { this.estimatedMarkers.set(new Set(ids)); }
  protected vehicleStatus(row: MapVehicle): string {
    return row.tier === 'live' && this.estimatedMarkers().has(row.jeepneyId)
      ? 'Estimated marker · recent GPS' : vehicleStatus(row);
  }
  protected readonly headingLabel = headingLabel;
  protected readonly fixLabel = fixLabel;
  protected distanceLabel(meters: number): string { return meters < 1000 ? meters + ' m' : (meters / 1000).toFixed(1) + ' km'; }
  protected readonly foreground = signal(!document.hidden);
  private readonly centers = new ReplaySubject<Center>(1);
  private explained = false;
  private stopWatch?: () => void;
  private locateRequest = 0;
  private watchGeneration = 0;
  private sharingUserId: string | null = null;
  private nearbyIntent = 0;
  private nearbyLocateRequest?: number;

  protected readonly tracking = signal<TrackingView | null>(null);

  constructor() {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      inject(DestroyRef).onDestroy(inject(NativeRootBack).registerMapContext(() => this.handleNativeBack()));
    }
    if (document.hidden) this.selection.deactivate();
    const zone = inject(NgZone);
    effect(onCleanup => {
      const sheet = this.mapSheet()?.nativeElement;
      const search = this.mapSearch()?.nativeElement;
      const controls = this.mapControls()?.nativeElement;
      if (this.active() && sheet && search && controls) {
        onCleanup(zone.runOutsideAngular(() => followSheetControls(sheet, search, controls)));
      }
    });
    const http = inject(HttpClient, { optional: true });
    const session = this.session;
    effect(onCleanup => {
      const id = this.trackingRouteId();
      const scope = this.trackingScope();
      const fallback = this.fallbackMode();
      this.tracking.set(null); this.fallbackScope.set(scope);
      if (!http || !scope || !fallback || !id) return;
      const path = `${this.config.apiBaseUrl}/tracking/routes/${encodeURIComponent(id)}/vehicles`;
      const subscription = scopedTracking(() => http.get<unknown>(path, {
        context: new HttpContext().set(REQUIRES_AUTH, true),
      }), 'route', id).subscribe(result => this.tracking.set(result));
      onCleanup(() => subscription.unsubscribe());
    });
    effect(() => {
      const location = this.userLocation();
      if (this.shareNearby() && this.foreground() && this.active() && location)
        this.centers.next({ longitude: location[0], latitude: location[1] });
    });
    effect(onCleanup => {
      const id = this.trackingRouteId();
      const scope = this.trackingScope();
      this.adaptive.set({ status: 'connecting', vehicles: [] }); this.adaptiveScope.set(scope);
      const nearby = this.shareNearby();
      if (!scope || !id || !session || !this.config.trackingPreviewWsEndpoint) return;
      const subscription = adaptiveTrackingView({
        endpoint: this.config.trackingPreviewWsEndpoint, trustedPreviewOrigin: this.config.trackingPreviewWsTrustedOrigin,
        apiBase: this.config.apiBaseUrl, pageUrl: window.location.href, token: () => session.validAccessToken(),
      }, id, nearby ? this.centers : undefined, 'route').subscribe(view => this.adaptive.set(view));
      onCleanup(() => subscription.unsubscribe());
    });
    // New route/account/hide never carries a selected jeepney or consent to a different account.
    let displayedScope = '';
    effect(() => {
      const key = (session?.user()?.id ?? '') + ':' + (this.trackingRouteId() ?? '');
      if (displayedScope !== key) {
        displayedScope = key;
        untracked(() => { this.selectedVehicleId.set(null); this.listLimit.set(25); });
      }
    });
    effect(() => {
      const user = session?.user();
      if (session && this.sharingUserId && this.shareNearby() && ((!this.currentRoute() && this.selection.state()?.status !== 'loading') || !user?.roles.includes('COMMUTER') || user.id !== this.sharingUserId))
        untracked(() => this.revokeNearby());
    });
    const resize = () => this.viewportHeight.set(window.innerHeight);
    window.addEventListener('resize', resize);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', resize));
    const visibility = () => {
      this.foreground.set(!document.hidden);
      if (document.hidden) { this.selection.deactivate(); this.revokeNearby(); this.locateRequest++; this.locating.set(false); this.stopFollowing(); this.nearbyRequest?.unsubscribe(); if (this.nearbyState() === 'loading') this.nearbyState.set('idle'); }
      else if (this.active()) {
        this.selection.activate();
        if (!this.selection.state() && this.nearbyState() === 'idle') this.loadNearby();
      }
    };
    document.addEventListener('visibilitychange', visibility);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', visibility));
    addIcons({ closeOutline, layersOutline, locateOutline, navigate, searchOutline, chevronForwardOutline, mapOutline, busOutline });
    inject(DestroyRef).onDestroy(() => {
      this.locateRequest++;
      this.nearbyIntent++;
      this.shareNearby.set(false);
      this.stopFollowing();
      this.nearbyRequest?.unsubscribe();
    });
    // ?route=<id>&direction=<id> keeps the selection deep-linkable and back-navigable.
    let selectedRouteId: string | null = null;
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        const routeId = params.get('route');
        // Proximity is an explicit filter for this route visit, never a global
        // preference. A new route (including a search/deep link) starts unfiltered.
        if (selectedRouteId !== routeId) {
          this.revokeNearby();
          selectedRouteId = routeId;
        }
        // Fitting a selected route and following the user would fight over the camera.
        if (routeId) this.stopFollowing();
        this.selection.select(routeId, params.get('direction'));
        if (routeId) this.selectedPlace.set(null);
        else this.consumePlace();
        if (!routeId && this.nearbyState() === 'idle') this.loadNearby();
        if (routeId && this.sheetFraction() < 0.36) this.changeSheet(0.36);
      });
  }

  private revokeNearby(): void {
    const wasSharing = this.shareNearby();
    this.nearbyIntent++;
    // Cancel an outstanding permission/location operation without interrupting
    // an unrelated recenter request or an already active All-route stream.
    if (this.nearbyLocateRequest !== undefined && this.nearbyLocateRequest === this.locateRequest) {
      this.locateRequest++;
      this.locating.set(false);
    }
    this.nearbyLocateRequest = undefined;
    this.enablingNearby.set(false);
    this.shareNearby.set(false);
    this.sharingUserId = null;
    if (wasSharing) this.adaptive.set({ status: 'connecting', vehicles: [] });
    if (!this.following()) this.stopFollowing();
  }

  showAllRoute(): void {
    const wasSharing = this.shareNearby();
    if (wasSharing || this.enablingNearby()) this.revokeNearby();
    if (wasSharing) {
      // Nearby may have centered the map on a distant user. Return to the
      // selected route's official geometry, not a predicted vehicle location.
      this.stopFollowing();
      if (this.sheetFraction() > 0.36) this.changeSheet(0.36);
      this.routeFitRequest.update(value => value + 1);
    }
  }

  async enableNearby(): Promise<void> {
    const routeId = this.trackingRouteId();
    if (this.shareNearby() || this.enablingNearby() || !this.signedIn() || !this.active() ||
        !this.foreground() || !this.currentRoute() || !routeId || !this.config.trackingPreviewWsEndpoint) return;
    const intent = ++this.nearbyIntent;
    const userId = this.session?.user()?.id;
    const sessionGeneration = this.session?.sessionGeneration();
    const current = () => this.nearbyIntent === intent && this.signedIn() && this.active() &&
      this.foreground() && this.currentRoute() && this.trackingRouteId() === routeId &&
      this.session?.user()?.id === userId && this.session?.sessionGeneration() === sessionGeneration;
    this.enablingNearby.set(true);
    try {
      const alert = await this.alerts.create({
        header: 'Show only nearby jeepneys?',
        message: 'Nearby only limits this selected route to vehicles within 5 km. Your current foreground location is sent securely to VALRYDE, not shared with riders. Entire route needs no location permission and is always available.',
        buttons: [{ text: 'Not now', role: 'cancel' }, { text: 'Enable', role: 'confirm' }],
      });
      if (!current()) return;
      await alert.present();
      if ((await alert.onDidDismiss()).role !== 'confirm' || !current()) return;
      const request = ++this.locateRequest;
      this.nearbyLocateRequest = request;
      if (!(await this.showMyLocation(request)) || request !== this.locateRequest || !current()) return;
      this.nearbyLocateRequest = undefined;
      this.sharingUserId = userId ?? null;
      this.shareNearby.set(true);
      if (!this.stopWatch) await this.startFollowing(this.following());
    } finally {
      if (this.nearbyIntent === intent) {
        this.nearbyLocateRequest = undefined;
        this.enablingNearby.set(false);
      }
    }
  }

  protected showMoreVehicles(): void { this.listLimit.update(limit => limit + 25); }

  selectVehicle(id: string | null): void {
    if (id === null || this.mapVehicles().some(row => row.jeepneyId === id)) {
      this.selectedVehicleId.set(id);
      const breakpoint = this.viewportHeight() < 600 ? 0.9 : 0.65;
      if (id && this.sheetFraction() < breakpoint) void this.routeModal()?.setCurrentBreakpoint(breakpoint).catch(() => undefined);
    }
  }

  sheetBreakpoint(event: Event): void {
    const fraction = (event as CustomEvent<{ breakpoint?: number }>).detail?.breakpoint;
    if (typeof fraction === 'number' && fraction > 0) this.sheetFraction.set(fraction);
  }

  openSearch(): void {
    void this.router.navigate(['/tabs/routes'], { queryParams: { focus: 'search' } });
  }

  protected browseNearby(): void {
    const query = this.nearbyScope();
    this.navigationIntent.explore(query);
    void this.router.navigate(['/tabs/routes']);
  }

  protected searchMapArea(): void {
    const bounds = this.map()?.viewport();
    if (!bounds || bounds.east - bounds.west > 2 || bounds.north - bounds.south > 2 || !isPhilippinePosition([bounds.west,bounds.south]) || !isPhilippinePosition([bounds.east,bounds.north])) {
      void this.toast('Zoom into a city or neighborhood in the Philippines, then search this area.');
      return;
    }
    this.nearbyScope.set({ mode: 'viewport', ...bounds });
    this.nearbyLabel.set('In the selected map area');
    this.loadNearby();
  }

  protected async searchNearMe(): Promise<void> {
    if (this.searchingNearMe() || this.locating() || !this.active() || !this.foreground()) return;
    this.searchingNearMe.set(true);
    const request = ++this.locateRequest;
    try {
      // One explicit foreground coordinate for official routes, never an ongoing tracking feed.
      const alert = await this.alerts.create({ header: 'Find transit near you?',
        message: 'Send your current location once to VALRYDE to find nearby official routes. This does not enable live vehicle tracking.',
        buttons: [{ text: 'Not now', role: 'cancel' }, { text: 'Continue', role: 'confirm' }] });
      if (request !== this.locateRequest || !this.active() || !this.foreground()) return;
      await alert.present();
      if ((await alert.onDidDismiss()).role !== 'confirm' || request !== this.locateRequest || !this.active() || !this.foreground()) return;
      if (!(await this.showMyLocation(request)) || request !== this.locateRequest || !this.active() || !this.foreground()) return;
      const position = this.userLocation();
      if (!position) return;
      if (!isPhilippinePosition(position)) { void this.toast('Nearby transit discovery is available in the Philippines.'); return; }
      this.nearbyScope.set({ mode: 'nearby', lng: position[0], lat: position[1], radiusM: 1500 });
      this.nearbyLabel.set('Near your selected location');
      this.loadNearby();
    } finally { this.searchingNearMe.set(false); }
  }

  protected selectNearby(route: ExploreRoute): void {
    this.stopFollowing();
    void this.router.navigate([], { queryParams: { route: route.id }, replaceUrl: true });
  }

  protected loadNearby(): void {
    this.nearbyRequest?.unsubscribe();
    if (!this.active() || !this.foreground()) return;
    this.nearbyRoutes.set([]);
    this.nearbyTotal.set(0);
    this.nearbyState.set('loading');
    this.nearbyRequest = this.explore.explore({ ...this.nearbyScope(), page: 1, pageSize: 6 }).subscribe({
      next: page => { this.nearbyRoutes.set(page.routes); this.nearbyTotal.set(page.pagination.total); this.nearbyState.set('ready'); },
      error: () => this.nearbyState.set('error'),
    });
  }

  protected clearPlace(): void { this.selectedPlace.set(null); }

  /** Address, saved-place and pin coordinates are transient view context, never URL history. */
  private consumePlace(): void {
    if (this.selection.state()) return;
    const place = this.navigationIntent.takePlace();
    if (!place || !isPhilippinePosition(place.position)) return;
    let bounds: MapViewport | undefined;
    if (place.viewport && validViewport(place.viewport)) {
      const [west, south, east, north] = place.viewport;
      bounds = { west, south, east, north };
    }
    this.selectedPlace.set({ position: place.position, label: place.label.slice(0, 200), bounds });
  }

  private changeSheet(fraction: number): void {
    this.sheetFraction.set(fraction);
    void this.routeModal()?.setCurrentBreakpoint(fraction).catch(() => undefined);
  }

  togglePerspective(): void {
    this.perspective.update((enabled) => !enabled);
  }

  chooseDirection(directionId: string): void {
    void this.router.navigate([], {
      queryParams: { direction: directionId },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** The map's persistent sheet is a main-page UI, not a dismissible overlay.
   * Clear its nested vehicle, route or place context before opening the app exit sheet. */
  handleNativeBack(): boolean {
    if (!this.active()) return false;
    if (this.selectedVehicleId()) { this.selectVehicle(null); return true; }
    if (this.selection.state()) { this.closeRoute(); return true; }
    if (this.selectedPlace()) { this.clearPlace(); return true; }
    return false;
  }

  closeRoute(): void {
    // didDismiss also fires when the sheet is hidden for a tab change; keep the selection then.
    if (!this.active() || this.selection.state() === null) return;
    this.revokeNearby();
    this.changeSheet(0.36);
    this.selectedVehicleId.set(null);
    void this.router.navigate([], { queryParams: { route: null, direction: null }, replaceUrl: true });
  }

  /** Ionic lifecycle: the Map tab is (again) the visible page. */
  ionViewWillEnter(): void {
    this.active.set(true);
    if (!document.hidden) this.selection.activate();
    // The restored route query drives authorized fetching; consume the one-shot UI
    // continuation without enabling nearby share or another location operation.
    this.continuation.take('map');
    this.consumePlace();
    if (!this.selection.state() && this.nearbyState() === 'idle') this.loadNearby();
  }

  /** Ionic lifecycle: hide the route sheet before another tab shows. */
  ionViewWillLeave(): void {
    this.active.set(false);
    this.selection.deactivate();
    this.nearbyRequest?.unsubscribe();
    if (this.nearbyState() === 'loading') this.nearbyState.set('idle');
    this.revokeNearby();
    this.stopFollowing();
    this.locateRequest++;
    this.locating.set(false);
    // Ionic detaches change detection from pages that leave, so apply [isOpen]=false now.
    this.changeDetector.detectChanges();
  }

  /** Ionic lifecycle: stop GPS updates while the Map tab is not visible. */
  ionViewDidLeave(): void {
    this.stopFollowing();
  }

  stopFollowing(): void {
    this.following.set(false);
    // Camera following and foreground proximity consent are separate. A map pan does
    // not revoke the separately consented location feed while this page is visible.
    if (this.shareNearby() && this.foreground() && this.active()) return;
    this.watchGeneration++;
    this.stopWatch?.();
    this.stopWatch = undefined;
  }

  async recenter(): Promise<void> {
    if (this.locating()) return;
    const request = ++this.locateRequest;
    if (this.following()) {
      this.stopFollowing();
      return;
    }
    if (!this.explained) {
      const granted = await this.location.isGranted();
      if (request !== this.locateRequest || !this.active()) return;
      if (!granted) {
        const allowed = await this.explainLocation(request);
        if (request !== this.locateRequest || !this.active()) return;
        this.explained = true;
        if (!allowed) return;
      }
    }
    if ((await this.showMyLocation(request)) && request === this.locateRequest && this.active()) {
      if (this.stopWatch) this.following.set(true);
      else await this.startFollowing();
    }
  }

  private async startFollowing(followCamera = true): Promise<void> {
    if (followCamera) this.following.set(true);
    const generation = ++this.watchGeneration;
    const stop = await this.location.watch(
      (position) => {
        if (generation !== this.watchGeneration || !this.active() || !this.foreground()) return;
        this.userLocation.set(position);
        if (this.following()) this.map()?.focus(position, true);
      },
      (result) => {
        if (generation !== this.watchGeneration) return;
        this.revokeNearby();
        this.stopFollowing();
        void this.toast(
          result.kind === 'denied'
            ? 'Location access was turned off, so VALRYDE stopped following you. The map still works.'
            : 'We lost your location, so VALRYDE stopped following you.',
        );
      },
    );
    // Following may have ended (pan, tab change, error) while the watch was starting.
    if (generation === this.watchGeneration && (this.following() || (this.shareNearby() && this.active() && this.foreground()))) this.stopWatch = stop;
    else stop();
  }

  /** Locates once and centers the map. Returns true when a position was found. */
  private async showMyLocation(request: number): Promise<boolean> {
    this.locating.set(true);
    try {
      const result = await this.location.locate();
      if (request !== this.locateRequest || !this.active()) return false;
      switch (result.kind) {
        case 'located':
          this.userLocation.set(result.position);
          this.map()?.focus(result.position);
          return true;
        case 'denied':
          await this.toast(
            'Location is off for VALRYDE. You can still browse the map, or turn location on in your device settings.',
          );
          break;
        case 'unavailable':
          await this.toast(locationFailureMessage(result));
          break;
      }
    } finally {
      if (request === this.locateRequest) this.locating.set(false);
    }
    return false;
  }

  private async explainLocation(request: number): Promise<boolean> {
    const alert = await this.alerts.create({
      header: 'Show where you are?',
      message: this.signedIn()
        ? 'VALRYDE can center the map using location on your device. Nearby live tracking requires separate permission to send your foreground map location to VALRYDE.'
        : 'VALRYDE can center the map using location on your device.',
      buttons: [
        { text: 'Not now', role: 'cancel' },
        { text: 'Allow', role: 'confirm' },
      ],
    });
    if (request !== this.locateRequest || !this.active()) return false;
    await alert.present();
    return (await alert.onDidDismiss()).role === 'confirm';
  }

  private async toast(message: string): Promise<void> {
    const toast = await this.toasts.create({ message, duration: 4000, position: 'top' });
    await toast.present();
  }
}
