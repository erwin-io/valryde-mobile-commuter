import { ReplaySubject } from 'rxjs';
import { adaptiveTracking, type AdaptiveVehicle, type Center } from '../../core/adaptive-tracking';
import { HttpClient, HttpContext } from '@angular/common/http';
import { REQUIRES_AUTH } from '../../core/auth/auth-api.service';
import { SessionService } from '../../core/auth/session.service';
import { scopedTracking, type TrackingView } from '../../core/scoped-mobile-tracking';
import { ChangeDetectorRef, Component, DestroyRef, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertController } from '@ionic/angular/alert-controller';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonModal } from '@ionic/angular/ion-modal';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { ToastController } from '@ionic/angular/toast-controller';
import { addIcons } from 'ionicons';
import { layersOutline, locateOutline, navigate, searchOutline } from 'ionicons/icons';
import { APP_CONFIG } from '../../core/app-config';
import { RouteDetailComponent } from '../routes/route-detail.component';
import { RouteSelectionService } from '../routes/route-selection.service';
import { LngLat, LocationService } from './location.service';
import { TransitMapComponent } from './transit-map.component';

@Component({
  selector: 'app-map-page',
  imports: [
    IonContent,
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
        [vehicles]="adaptiveVehicles()"
        [bottomInset]="sheetInset"
        [active]="active()"
        [perspective]="perspective()"
        (userPanned)="stopFollowing()"
      />
      <div class="map-search">
        <ion-button expand="block" color="light" (click)="openSearch()">
          <ion-icon slot="start" name="search-outline" aria-hidden="true" />
          Search jeepney routes
        </ion-button>
      </div>
      <ion-fab slot="fixed" vertical="bottom" horizontal="end" class="recenter">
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
      <ion-fab slot="fixed" vertical="bottom" horizontal="end" class="perspective">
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
        [breakpoints]="[0, 0.3, 0.5, 0.9]"
        [initialBreakpoint]="0.5"
        [backdropBreakpoint]="0.9"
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
            @if (config.trackingPreviewWsEndpoint && userLocation()) {
              <ion-button fill="outline" (click)="toggleNearby()">{{ shareNearby() ? 'Stop nearby live sharing' : 'Enable nearby live tracking' }}</ion-button>
              @if (shareNearby()) { <p role="status">{{ adaptiveVehicles().length }} nearby or estimated jeepneys · Green live / Gray estimated</p> }
            }
            @if (tracking(); as live) { <p role="status"> {{ live.status === 'available' ? live.vehicles.length + ' current jeepneys' : 'Live tracking unavailable' }} </p> }
            </app-route-detail>
          }
        </ng-template>
      </ion-modal>
    </ion-content>
  `,
  styles: `
    /* Clear the MapLibre attribution, which wraps to two lines at 320px, so it stays visible. */
    .recenter {
      bottom: 64px;
    }
    .perspective {
      bottom: 124px;
    }
    .map-search {
      position: absolute;
      z-index: 2;
      top: calc(var(--ion-safe-area-top, 0px) + 12px);
      left: 16px;
      right: 16px;
    }
    .map-search ion-button {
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
  /** Map area hidden by the route sheet at its initial 0.5 breakpoint. */
  protected readonly sheetInset = Math.round(window.innerHeight * 0.5);

  readonly userLocation = signal<LngLat | null>(null);
  readonly locating = signal(false);
  /** Follow mode: the camera tracks foreground position updates until the user pans or taps again. */
  readonly following = signal(false);
  /** Optional camera pitch only; it does not change route or vehicle data. */
  readonly perspective = signal(false);
  /** The route sheet is an app-level overlay; present it only while the Map tab is the active page. */
  readonly active = signal(true);
  readonly shareNearby = signal(false);
  readonly adaptiveVehicles = signal<AdaptiveVehicle[]>([]);
  private readonly foreground = signal(!document.hidden);
  private readonly centers = new ReplaySubject<Center>(1);
  private explained = false;
  private stopWatch?: () => void;
  private locateRequest = 0;

  protected readonly tracking = signal<TrackingView | null>(null);

  constructor() {
    const http = inject(HttpClient, { optional: true });
    const session = inject(SessionService, { optional: true });
    effect(onCleanup => {
      const id = this.selection.direction()?.id;
      const user = session?.user();
      this.tracking.set(null);
      if (!http || !this.active() || this.shareNearby() || !id || !user?.roles.includes('COMMUTER')) return;
      const path = `${this.config.apiBaseUrl}/tracking/route-directions/${encodeURIComponent(id)}/vehicles`;
      const subscription = scopedTracking(() => http.get<unknown>(path, {
        context: new HttpContext().set(REQUIRES_AUTH, true),
      }), 'route-direction', id, this.config.trackingPreviewWsEndpoint && session ? {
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
      this.adaptiveVehicles.set([]);
      if (!this.shareNearby() || !this.foreground() || !this.active() || !id || !session ||
          !user?.roles.includes('COMMUTER') || !this.config.trackingPreviewWsEndpoint) return;
      const subscription = adaptiveTracking({
        endpoint: this.config.trackingPreviewWsEndpoint, trustedPreviewOrigin: this.config.trackingPreviewWsTrustedOrigin,
        apiBase: this.config.apiBaseUrl, pageUrl: window.location.href, token: () => session.validAccessToken(),
      }, id, this.centers).subscribe(rows => this.adaptiveVehicles.set(rows));
      onCleanup(() => subscription.unsubscribe());
    });
    const visibility = () => {
      this.foreground.set(!document.hidden);
      if (document.hidden) { this.shareNearby.set(false); this.adaptiveVehicles.set([]); this.stopFollowing(); }
    };
    document.addEventListener('visibilitychange', visibility);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', visibility));
    addIcons({ layersOutline, locateOutline, navigate, searchOutline });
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

  async toggleNearby(): Promise<void> {
    if (this.shareNearby()) { this.shareNearby.set(false); this.adaptiveVehicles.set([]); if (!this.following()) this.stopFollowing(); return; }
    if (!this.active() || !this.foreground() || !this.userLocation()) return;
    const alert = await this.alerts.create({
      header: 'Enable nearby live tracking?',
      message: 'While this map is open, your selected current GPS location is sent securely to VALRYDE to find nearby jeepneys. It is not shared with riders. You can stop this at any time.',
      buttons: [{ text: 'Not now', role: 'cancel' }, { text: 'Enable', role: 'confirm' }],
    });
    await alert.present();
    if ((await alert.onDidDismiss()).role !== 'confirm' || !this.active() || !this.foreground()) return;
    const request = ++this.locateRequest;
    if (!(await this.showMyLocation(request)) || !this.active() || !this.foreground()) return;
    this.shareNearby.set(true);
    if (!this.following() && !this.stopWatch) await this.startFollowing();
  }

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
    this.shareNearby.set(false);
    this.adaptiveVehicles.set([]);
    if (!this.following()) this.stopFollowing();
    void this.router.navigate([], { queryParams: { route: null, direction: null }, replaceUrl: true });
  }

  /** Ionic lifecycle: the Map tab is (again) the visible page. */
  ionViewWillEnter(): void {
    this.active.set(true);
  }

  /** Ionic lifecycle: hide the route sheet before another tab shows. */
  ionViewWillLeave(): void {
    this.active.set(false);
    this.shareNearby.set(false);
    this.adaptiveVehicles.set([]);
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

  private async startFollowing(): Promise<void> {
    this.following.set(true);
    const stop = await this.location.watch(
      (position) => {
        this.userLocation.set(position);
        if (this.following()) this.map()?.focus(position, true);
      },
      (result) => {
        this.shareNearby.set(false);
        this.adaptiveVehicles.set([]);
        this.stopFollowing();
        void this.toast(
          result.kind === 'denied'
            ? 'Location access was turned off, so VALRYDE stopped following you. The map still works.'
            : 'We lost your location, so VALRYDE stopped following you.',
        );
      },
    );
    // Following may have ended (pan, tab change, error) while the watch was starting.
    if (this.following() || (this.shareNearby() && this.active() && this.foreground())) this.stopWatch = stop;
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
