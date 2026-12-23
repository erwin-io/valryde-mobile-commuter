import { ReplaySubject } from 'rxjs';
import { adaptiveTrackingView, type AdaptiveTrackingView, type Center } from '../../core/adaptive-tracking';
import { HttpClient, HttpContext } from '@angular/common/http';
import { REQUIRES_AUTH } from '../../core/auth/auth-api.service';
import { SessionService } from '../../core/auth/session.service';
import { scopedTracking, type TrackingView } from '../../core/scoped-mobile-tracking';
import { ChangeDetectorRef, Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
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
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonModal } from '@ionic/angular/ion-modal';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { ToastController } from '@ionic/angular/toast-controller';
import { addIcons } from 'ionicons';
import { busOutline, closeOutline, layersOutline, locateOutline, navigate, searchOutline } from 'ionicons/icons';
import { APP_CONFIG } from '../../core/app-config';
import { RouteDetailComponent } from '../routes/route-detail.component';
import { RouteSelectionService } from '../routes/route-selection.service';
import { LngLat, LocationService } from './location.service';
import { TransitMapComponent } from './transit-map.component';
import { fixLabel, headingLabel, mapSnapshot, sortVisibleVehicles, vehicleStatus } from '../tracking/vehicle-map';

@Component({
  selector: 'app-map-page',
  imports: [
    IonContent,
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
  template: `
    <ion-content [fullscreen]="true" [scrollY]="false">
      <app-transit-map
        #map
        [styleUrl]="config.mapStyleUrl"
        [center]="config.defaultCenter"
        [zoom]="config.defaultZoom"
        [userLocation]="userLocation()"
        [routeLine]="selection.line()"
        [vehicles]="mapVehicles()"
        [routeCode]="routeCode()"
        [selectedVehicleId]="selectedVehicleId()"
        [bottomInset]="sheetInset()"
        [active]="active()"
        [perspective]="perspective()"
        (userPanned)="stopFollowing()"
        (vehicleSelected)="selectVehicle($event)"
      />
      <div class="map-search">
        <ion-button expand="block" color="light" (click)="openSearch()">
          <ion-icon slot="start" name="search-outline" aria-hidden="true" />
          Find a jeepney route
        </ion-button>
      </div>
      <ion-fab slot="fixed" vertical="top" horizontal="end" class="recenter">
        <!-- ion-fab-button copies aria-* into its shadow button only once, so each state gets its own button. -->
        @if (following()) {
          <ion-fab-button color="primary" aria-label="Stop following my location" aria-pressed="true" (click)="recenter()">
            <ion-icon name="navigate" aria-hidden="true" />
          </ion-fab-button>
        } @else {
          <ion-fab-button
            color="light"
            aria-label="Show and follow my location"
            aria-pressed="false"
            [disabled]="locating()"
            (click)="recenter()"
          >
            @if (locating()) {
              <ion-spinner aria-hidden="true" />
            } @else {
              <ion-icon name="locate-outline" aria-hidden="true" />
            }
          </ion-fab-button>
        }
      </ion-fab>
      <ion-fab slot="fixed" vertical="top" horizontal="end" class="perspective">
        @if (perspective()) {
          <ion-fab-button color="primary" aria-label="Use 2D map" aria-pressed="true" (click)="togglePerspective()">
            <ion-icon name="layers-outline" aria-hidden="true" />
          </ion-fab-button>
        } @else {
          <ion-fab-button color="light" aria-label="Tilt map" aria-pressed="false" (click)="togglePerspective()">
            <ion-icon name="layers-outline" aria-hidden="true" />
          </ion-fab-button>
        }
      </ion-fab>

      <ion-modal
        [isOpen]="active() && selection.state() !== null"
        [breakpoints]="[0, 0.4, 0.65, 0.9]"
        [initialBreakpoint]="0.4"
        [backdropBreakpoint]="0.9"
        (ionBreakpointDidChange)="sheetBreakpoint($event)"
        (didDismiss)="closeRoute()"
      >
        <ng-template>
          @if (selection.state(); as state) {
            <app-route-detail
              [state]="state"
              [direction]="selection.direction()"
              [lineDrawable]="selection.line() !== null"
              (directionChange)="chooseDirection($event)"
              (retry)="selection.retry()"
              (closed)="closeRoute()"
            >
            @if (state.status === 'ready' && selection.direction()) {
              <section class="tracking-card" aria-label="Jeepney tracking">
                <div class="tracking-title">
                  <h2>Jeepneys on this route</h2>
                  @if (viewAvailable()) {
                    <ion-badge color="primary" aria-label="Current displayed vehicles">{{ mapVehicles().length }}</ion-badge>
                  }
                </div>
                @if (!signedIn()) {
                  <ion-note>Sign in to see current vehicles. You can still browse routes without an account.</ion-note>
                  <ion-button expand="block" fill="outline" (click)="openSignIn()">Sign in</ion-button>
                } @else {
                  @if (config.trackingPreviewWsEndpoint) {
                    <ion-button expand="block" [fill]="shareNearby() ? 'clear' : 'outline'" [disabled]="locating() || enablingNearby()" (click)="toggleNearby()">
                      <ion-icon slot="start" name="locate-outline" aria-hidden="true" />
                      @if (enablingNearby()) { <ion-spinner name="crescent" aria-hidden="true" /> }
                      {{ shareNearby() ? 'Stop sharing nearby location' : 'Enable nearby live tracking' }}
                    </ion-button>
                    @if (shareNearby()) {
                      <ion-note>Live GPS within range; estimated samples farther away. Vehicles beyond 5 km are hidden.</ion-note>
                    }
                  }
                  <ion-note role="status">{{ trackingMessage() }}</ion-note>
                  @if (selectedVehicle(); as selected) {
                    <ion-list lines="none" class="selected-details" aria-label="Selected jeepney">
                      <ion-item>
                        <ion-icon name="bus-outline" slot="start" aria-hidden="true" />
                        <ion-label class="ion-text-wrap">
                          <h3>{{ selected.plateNo || 'Plate not provided' }}</h3>
                          <p>{{ routeCode() }} · {{ selection.direction()?.directionLabel }}</p>
                        </ion-label>
                        <ion-button slot="end" fill="clear" aria-label="Close jeepney details" (click)="selectVehicle(null)">
                          <ion-icon slot="icon-only" name="close-outline" aria-hidden="true" />
                        </ion-button>
                      </ion-item>
                      <ion-item>
                        <ion-label class="ion-text-wrap">
                          <p><strong>{{ vehicleStatus(selected) }}</strong> · Heading {{ headingLabel(selected.position.heading) }}</p>
                          <p>Last GPS fix: {{ fixLabel(selected) }} (local time)</p>
                          @if (selected.distanceMeters !== undefined) {
                            <p>{{ distanceLabel(selected.distanceMeters) }} away</p>
                          }
                          @if (selected.colorHex) {
                            <p><span class="vehicle-swatch" [style.background]="selected.colorHex" aria-hidden="true"></span> Registered color {{ selected.colorHex }}</p>
                          } @else { <p>Registered color not provided.</p> }
                        </ion-label>
                      </ion-item>
                    </ion-list>
                  } @else if (selectedVehicleId()) {
                    <ion-note role="status">This jeepney is no longer current on the selected route.</ion-note>
                    <ion-button fill="clear" (click)="selectVehicle(null)">Dismiss</ion-button>
                  }
                  @if (mapVehicles().length > 0) {
                    <ion-button expand="block" fill="clear" (click)="toggleVehicleList()">
                      {{ showVehicles() ? 'Hide vehicle list' : 'Show vehicle list' }}
                    </ion-button>
                    @if (showVehicles()) {
                      <ion-list aria-label="Current jeepneys">
                        @for (vehicle of mapVehicles().slice(0, listLimit()); track vehicle.jeepneyId) {
                          <ion-item button detail (click)="selectVehicle(vehicle.jeepneyId)">
                            <span slot="start" class="vehicle-swatch" [style.background]="vehicle.colorHex || '#5E6B65'" aria-hidden="true"></span>
                            <ion-label>
                              <h3>{{ vehicle.plateNo || 'Jeepney · plate unavailable' }}</h3>
                              <p>{{ vehicleStatus(vehicle) }} · {{ headingLabel(vehicle.position.heading) }}</p>
                            </ion-label>
                            @if (vehicle.distanceMeters !== undefined) {
                              <ion-note slot="end">{{ distanceLabel(vehicle.distanceMeters) }}</ion-note>
                            }
                          </ion-item>
                        }
                      </ion-list>
                      @if (mapVehicles().length > listLimit()) {
                        <ion-button expand="block" fill="clear" (click)="showMoreVehicles()">Show more</ion-button>
                      }
                    }
                  }
                }
              </section>
            }
            </app-route-detail>
          }
        </ng-template>
      </ion-modal>
    </ion-content>
  `,
  styles: `
    .recenter {
      top: calc(var(--ion-safe-area-top, 0px) + 72px);
      right: 16px;
    }
    .perspective {
      top: calc(var(--ion-safe-area-top, 0px) + 132px);
      right: 16px;
    }
    ion-fab-button { --box-shadow: 0 2px 10px #17211d26; }
    .tracking-card { margin: 6px 16px 20px; padding: 12px; border: 1px solid var(--valryde-border); border-radius: 12px; background: var(--valryde-surface); }
    .tracking-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .tracking-title h2 { margin: 0; font-size: 17px; font-weight: 600; }
    .tracking-card ion-note { display: block; padding-block: 8px; color: var(--valryde-muted); }
    .tracking-card ion-button { min-height: 44px; text-transform: none; }
    .tracking-card ion-list { background: transparent; }
    .selected-details { background: var(--valryde-background) !important; border-radius: 8px; }
    .selected-details ion-item { --background: transparent; --padding-start: 10px; --inner-padding-end: 8px; }
    .selected-details ion-item ion-icon[slot='start'] { margin-inline-end: 10px; }
    .selected-details ion-button { min-width: 44px; }
    .vehicle-swatch { display: inline-block; width: 16px; height: 16px; border-radius: 50%; border: 1px solid var(--valryde-muted); flex-shrink: 0; vertical-align: middle; }

    .map-search {
      position: absolute;
      z-index: 2;
      top: calc(var(--ion-safe-area-top, 0px) + 12px);
      left: 16px;
      right: 16px;
    }
    .map-search ion-button {
      --background: var(--valryde-surface);
      --color: var(--valryde-text);
      --box-shadow: 0 2px 12px #17211d1a;
      min-height: 48px;
      --border-radius: 12px;
      margin: 0;
      text-transform: none;
      font-weight: 500;
    }
  `,
})
export class MapPage {
  protected readonly config = inject(APP_CONFIG);
  private readonly location = inject(LocationService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly map = viewChild<TransitMapComponent>('map');
  private readonly router = inject(Router);
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly selection = inject(RouteSelectionService);
  private readonly session = inject(SessionService, { optional: true });
  protected readonly signedIn = computed(() => this.session?.user()?.roles.includes('COMMUTER') === true);
  private readonly sheetFraction = signal(0.4);
  private readonly viewportHeight = signal(window.innerHeight);
  protected readonly sheetInset = computed(() => Math.round(this.viewportHeight() * this.sheetFraction()));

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
  private readonly routeModal = viewChild(IonModal);
  protected readonly showVehicles = signal(false);
  protected readonly listLimit = signal(25);
  private readonly fallbackMode = computed(() => this.shareNearby() && ['connecting', 'unavailable'].includes(this.adaptive().status));
  protected readonly routeCode = computed(() => {
    const state = this.selection.state();
    return state?.status === 'ready' ? state.route.routeCode : '';
  });
  readonly mapVehicles = computed(() => {
    const id = this.selection.direction()?.id;
    if (!this.active() || !this.foreground() || !this.signedIn() || !id) return [];
    if (this.shareNearby()) {
      const view = this.adaptive();
      if (view.status === 'available') return sortVisibleVehicles(view.vehicles.filter(row => row.directionId === id));
      if (view.status === 'scope-lost' || !this.userLocation()) return [];
    }
    const view = this.tracking();
    return view?.status === 'available' ? sortVisibleVehicles(mapSnapshot(view.vehicles.filter(row => row.directionId === id), this.shareNearby() ? this.userLocation() : null)) : [];
  });
  protected readonly selectedVehicle = computed(() => this.mapVehicles().find(row => row.jeepneyId === this.selectedVehicleId()) ?? null);
  protected readonly viewAvailable = computed(() => this.shareNearby() && this.adaptive().status === 'available' ||
    (!this.shareNearby() || this.fallbackMode()) && this.tracking()?.status === 'available');
  protected readonly trackingMessage = computed(() => {
    if (this.shareNearby() && this.adaptive().status === 'scope-lost' || this.tracking()?.status === 'scope-lost')
      return 'Tracking access changed. Sign in again or choose another route.';
    const count = this.mapVehicles().length;
    const live = this.shareNearby() && this.adaptive().status === 'available';
    if (this.viewAvailable()) {
      if (!count) return this.shareNearby() ? 'No current jeepneys within range.' : 'No current jeepneys on this direction.';
      return live ? 'Map updates live. Tap a marker or show the list for details.' :
        (this.shareNearby() ? 'Live connection interrupted; showing recent nearby GPS via refresh.' : (this.config.trackingPreviewWsEndpoint ? 'Showing recent GPS reports. Enable nearby mode for live updates.' : 'Showing recent GPS reports for this direction.'));
    }
    if (!this.tracking() && (!this.shareNearby() || this.adaptive().status === 'connecting')) return 'Finding current jeepneys…';
    return 'Vehicle positions are unavailable right now. Route details still work.';
  });
  protected readonly vehicleStatus = vehicleStatus;
  protected readonly headingLabel = headingLabel;
  protected readonly fixLabel = fixLabel;
  protected distanceLabel(meters: number): string { return meters < 1000 ? meters + ' m' : (meters / 1000).toFixed(1) + ' km'; }
  private readonly foreground = signal(!document.hidden);
  private readonly centers = new ReplaySubject<Center>(1);
  private explained = false;
  private stopWatch?: () => void;
  private locateRequest = 0;
  private watchGeneration = 0;
  private sharingUserId: string | null = null;

  protected readonly tracking = signal<TrackingView | null>(null);

  constructor() {
    const http = inject(HttpClient, { optional: true });
    const session = this.session;
    effect(onCleanup => {
      const id = this.selection.direction()?.id;
      const user = session?.user();
      const nearby = this.shareNearby();
      const fallback = this.fallbackMode();
      this.tracking.set(null);
      if (!http || !this.active() || !this.foreground() || (nearby && !fallback) || !id || !user?.roles.includes('COMMUTER')) return;
      const path = `${this.config.apiBaseUrl}/tracking/route-directions/${encodeURIComponent(id)}/vehicles`;
      const subscription = scopedTracking(() => http.get<unknown>(path, {
        context: new HttpContext().set(REQUIRES_AUTH, true),
      }), 'route-direction', id, !nearby && this.config.trackingPreviewWsEndpoint && session ? {
        endpoint: this.config.trackingPreviewWsEndpoint, trustedPreviewOrigin: this.config.trackingPreviewWsTrustedOrigin, apiBase: this.config.apiBaseUrl,
        pageUrl: window.location.href, token: () => session.validAccessToken(),
      } : undefined).subscribe(result => this.tracking.set(result));
      onCleanup(() => subscription.unsubscribe());
    });
    effect(() => {
      const location = this.userLocation();
      if (this.shareNearby() && this.foreground() && this.active() && location)
        this.centers.next({ longitude: location[0], latitude: location[1] });
    });
    effect(onCleanup => {
      const id = this.selection.direction()?.id;
      const user = session?.user();
      this.adaptive.set({ status: 'connecting', vehicles: [] });
      if (!this.shareNearby() || !this.foreground() || !this.active() || !id || !session ||
          !user?.roles.includes('COMMUTER') || !this.config.trackingPreviewWsEndpoint) return;
      const subscription = adaptiveTrackingView({
        endpoint: this.config.trackingPreviewWsEndpoint, trustedPreviewOrigin: this.config.trackingPreviewWsTrustedOrigin,
        apiBase: this.config.apiBaseUrl, pageUrl: window.location.href, token: () => session.validAccessToken(),
      }, id, this.centers).subscribe(view => this.adaptive.set(view));
      onCleanup(() => subscription.unsubscribe());
    });
    // New direction/account/hide never carries a selected jeepney or consent to a different account.
    let displayedScope = '';
    effect(() => {
      const key = (session?.user()?.id ?? '') + ':' + (this.selection.direction()?.id ?? '');
      if (displayedScope !== key) {
        displayedScope = key;
        untracked(() => { this.selectedVehicleId.set(null); this.showVehicles.set(false); this.listLimit.set(25); });
      }
    });
    effect(() => {
      const user = session?.user();
      if (session && this.sharingUserId && this.shareNearby() && (!user?.roles.includes('COMMUTER') || user.id !== this.sharingUserId))
        untracked(() => this.revokeNearby());
    });
    const resize = () => this.viewportHeight.set(window.innerHeight);
    window.addEventListener('resize', resize);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', resize));
    const visibility = () => {
      this.foreground.set(!document.hidden);
      if (document.hidden) { this.revokeNearby(); this.locateRequest++; this.locating.set(false); this.stopFollowing(); }
    };
    document.addEventListener('visibilitychange', visibility);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', visibility));
    addIcons({ busOutline, closeOutline, layersOutline, locateOutline, navigate, searchOutline });
    inject(DestroyRef).onDestroy(() => {
      this.locateRequest++;
      this.shareNearby.set(false);
      this.stopFollowing();
    });
    // ?route=<id>&direction=<id> keeps the selection deep-linkable and back-navigable.
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed())
      .subscribe((params) => {
        // Fitting a selected route and following the user would fight over the camera.
        if (params.get('route')) this.stopFollowing();
        this.selection.select(params.get('route'), params.get('direction'));
      });
    // Use location silently only when already granted; otherwise wait for an explicit tap.
    void this.locateIfGranted();
  }

  private revokeNearby(): void {
    this.shareNearby.set(false);
    this.sharingUserId = null;
    this.adaptive.set({ status: 'connecting', vehicles: [] });
    if (!this.following()) this.stopFollowing();
  }

  async toggleNearby(): Promise<void> {
    if (this.shareNearby()) { this.revokeNearby(); return; }
    if (this.enablingNearby() || !this.signedIn() || !this.active() || !this.foreground() || !this.selection.direction()) return;
    this.enablingNearby.set(true);
    try {
      const userId = this.session?.user()?.id;
      const alert = await this.alerts.create({
        header: 'Enable nearby live tracking?',
        message: 'While this map is open, your current foreground location is sent securely to VALRYDE to find nearby jeepneys. It is not shared with riders. You can stop this at any time.',
        buttons: [{ text: 'Not now', role: 'cancel' }, { text: 'Enable', role: 'confirm' }],
      });
      await alert.present();
      if ((await alert.onDidDismiss()).role !== 'confirm' || !this.active() || !this.foreground() || !this.selection.direction() || this.session?.user()?.id !== userId) return;
      const request = ++this.locateRequest;
      if (!(await this.showMyLocation(request)) || !this.active() || !this.foreground() || !this.selection.direction() || this.session?.user()?.id !== userId) return;
      this.sharingUserId = userId ?? null;
      this.shareNearby.set(true);
      if (!this.stopWatch) await this.startFollowing(this.following());
    } finally { this.enablingNearby.set(false); }
  }

  protected toggleVehicleList(): void { this.showVehicles.update(shown => !shown); }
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

  openSignIn(): void { void this.router.navigate(['/tabs/account/sign-in']); }

  openSearch(): void {
    void this.router.navigate(['/tabs/routes']);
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

  closeRoute(): void {
    // didDismiss also fires when the sheet is hidden for a tab change; keep the selection then.
    if (!this.active() || this.selection.state() === null) return;
    this.revokeNearby();
    this.sheetFraction.set(0.4);
    this.selectedVehicleId.set(null);
    void this.router.navigate([], { queryParams: { route: null, direction: null }, replaceUrl: true });
  }

  /** Ionic lifecycle: the Map tab is (again) the visible page. */
  ionViewWillEnter(): void {
    this.sheetFraction.set(0.4);
    this.active.set(true);
  }

  /** Ionic lifecycle: hide the route sheet before another tab shows. */
  ionViewWillLeave(): void {
    this.active.set(false);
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

  private async locateIfGranted(): Promise<void> {
    const request = ++this.locateRequest;
    const granted = await this.location.isGranted();
    if (granted && request === this.locateRequest && this.active()) await this.showMyLocation(request);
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
          await this.toast('We couldn’t find your location. Please try again.');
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
      message:
        'VALRYDE can center the map using location on your device. Nearby live tracking requires separate permission to send your foreground map location to VALRYDE.',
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
