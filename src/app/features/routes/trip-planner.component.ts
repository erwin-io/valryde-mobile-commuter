import { Component, DestroyRef, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { addIcons } from 'ionicons';
import { flagOutline, locateOutline, locationOutline, radioButtonOnOutline, searchOutline } from 'ionicons/icons';
import { Subscription } from 'rxjs';
import { failureCopy, toApiFailure } from '../../core/api-failure';
import { SessionService } from '../../core/auth/session.service';
import { LngLat, LocationService } from '../map/location.service';
import { StatePanelComponent } from '../../shared/state-panel.component';
import { RouteBadgeComponent } from './route-badge.component';
import { DirectRouteCandidate, Place, TripPlannerService } from './trip-planner.service';

type Endpoint = 'origin' | 'destination';
type Selection = { label: string; position: LngLat; attribution?: string };

@Component({
  selector: 'app-trip-planner',
  imports: [
    IonButton, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote, IonSearchbar, IonSpinner,
    RouteBadgeComponent, StatePanelComponent,
  ],
  template: `
    <section class="planner" aria-label="Direct jeepney trip planner">
      <header class="intro">
        <h1>Where are you going?</h1>
        <p>Find a jeepney that passes near both your start and destination. Direct rides only.</p>
      </header>

      @if (session.status() === 'restoring') {
        <div class="pending" role="status"><ion-spinner name="crescent" /> Restoring your account.</div>
      } @else if (session.status() !== 'signed-in') {
        <app-state-panel
          icon="search-outline"
          title="Sign in to search places"
          body="Place search uses your VALRYDE account. You can still browse official routes without signing in."
          actionLabel="Sign in"
          (action)="signIn()"
        />
        <ion-button expand="block" fill="outline" (click)="browse.emit()">Browse routes instead</ion-button>
      } @else {
        <ion-list inset class="endpoint-list" lines="full">
          <ion-item [button]="true" [detail]="true" (click)="chooseField('origin')" [attr.aria-pressed]="field() === 'origin'">
            <ion-icon slot="start" name="radio-button-on-outline" color="primary" aria-hidden="true" />
            <ion-label><p>From</p><h2>{{ origin()?.label ?? 'Choose starting point' }}</h2></ion-label>
          </ion-item>
          <ion-item [button]="true" [detail]="true" (click)="chooseField('destination')" [attr.aria-pressed]="field() === 'destination'">
            <ion-icon slot="start" name="flag-outline" color="primary" aria-hidden="true" />
            <ion-label><p>To</p><h2>{{ destination()?.label ?? 'Choose destination' }}</h2></ion-label>
          </ion-item>
        </ion-list>

        @if (field(); as active) {
          <div class="field-search">
            @if (active === 'origin') {
              <ion-button fill="outline" expand="block" (click)="useCurrentLocation()" [disabled]="locating()">
                @if (locating()) { <ion-spinner slot="start" name="crescent" /> }
                @else { <ion-icon slot="start" name="locate-outline" aria-hidden="true" /> }
                {{ locating() ? 'Getting your location' : 'Use my current location' }}
              </ion-button>
              @if (locationError(); as message) {
                <ion-note class="note" color="warning" role="status">{{ message }}</ion-note>
              }
            }
            <ion-searchbar
              [value]="query()"
              [placeholder]="active === 'origin' ? 'Search a starting place' : 'Search a destination'"
              [attr.aria-label]="active === 'origin' ? 'Search a starting place' : 'Search a destination'"
              inputmode="search"
              [debounce]="0"
              (ionInput)="updateQuery($any($event.detail.value))"
              (keyup.enter)="searchPlaces()"
              showClearButton="always"
            />
            <ion-button fill="solid" expand="block" (click)="searchPlaces()" [disabled]="!canSearch()">
              @if (searching()) { <ion-spinner slot="start" name="crescent" /> }
              @else { <ion-icon slot="start" name="search-outline" aria-hidden="true" /> }
              {{ searching() ? 'Searching places' : 'Search places' }}
            </ion-button>
            @if (searchError(); as message) {
              <ion-note class="note" color="danger" role="alert">{{ message }}</ion-note>
              <ion-button fill="clear" expand="block" (click)="browse.emit()">Browse routes instead</ion-button>
            }
            @if (searchFinished()) {
              @if (places().length) {
                <ion-list inset aria-label="Place results">
                  <ion-list-header><ion-label>Choose a place</ion-label></ion-list-header>
                  @for (place of places(); track place.id) {
                    <ion-item [button]="true" [detail]="true" (click)="selectPlace(place)">
                      <ion-icon slot="start" name="location-outline" color="medium" aria-hidden="true" />
                      <ion-label><h2>{{ place.name }}</h2><p>{{ place.label }}</p></ion-label>
                    </ion-item>
                  }
                </ion-list>
              } @else {
                <app-state-panel
                  icon="search-outline"
                  title="No matching places"
                  body="Try a different name or a nearby landmark in the Philippines."
                />
              }
            }
          </div>
        }

        @if (attribution(); as source) {
          <ion-note class="note attribution">{{ source }}</ion-note>
        }
        <div class="discover-action">
          <ion-note class="note">When you find routes, VALRYDE uses your chosen start and destination to match official route directions.</ion-note>
          <ion-button expand="block" (click)="findRoutes()" [disabled]="!canDiscover()">
            @if (discovering()) { <ion-spinner slot="start" name="crescent" /> }
            {{ discovering() ? 'Finding direct rides' : 'Find direct rides' }}
          </ion-button>
        </div>
        @if (discoveryError(); as message) {
          <ion-note class="note" color="danger" role="alert">{{ message }}</ion-note>
          <ion-button fill="clear" expand="block" (click)="browse.emit()">Browse routes instead</ion-button>
        }
        @if (discoveryFinished()) {
          @if (candidates().length) {
            <ion-list inset aria-label="Direct ride results">
              <ion-list-header><ion-label>Direct jeepney rides</ion-label></ion-list-header>
              @for (candidate of candidates(); track candidate.direction.id) {
                <ion-item [button]="true" [detail]="true" (click)="open(candidate)">
                  <app-route-badge slot="start" [code]="candidate.route.routeCode" [color]="candidate.route.routeColorHex" />
                  <ion-label>
                    <h2>{{ candidate.route.publicName }}</h2>
                    <p>{{ candidate.direction.originName }} → {{ candidate.direction.destinationName }}</p>
                    <p>{{ distance(candidate.originDistanceM) }} from start · {{ distance(candidate.destinationDistanceM) }} from destination</p>
                  </ion-label>
                </ion-item>
              }
            </ion-list>
            <ion-note class="note">Distances are approximate distances to the route, not walking directions or arrival times.</ion-note>
          } @else {
            <app-state-panel
              icon="search-outline"
              title="No direct route found"
              body="No official jeepney direction passes within 500 m of both places in travel order. Try nearby landmarks or browse routes."
              actionLabel="Browse routes"
              (action)="browse.emit()"
            />
          }
        }
      }
    </section>
  `,
  styles: `
    .planner { padding: 16px; max-width: 560px; margin-inline: auto; }
    .intro h1 { margin: 4px 0 8px; font-size: 24px; line-height: 1.25; font-weight: 700; }
    .intro p { margin: 0 0 16px; line-height: 1.5; color: var(--valryde-muted); }
    ion-list[inset] { margin: 12px 0; }
    ion-item { --min-height: 56px; }
    ion-label h2 { font-weight: 600; white-space: normal; }
    ion-label p { white-space: normal; }
    ion-list-header { padding-inline: 16px; }
    ion-searchbar { padding-inline: 0; }
    ion-button { min-height: 44px; margin: 8px 0; }
    .field-search { margin: 16px 0; }
    .note { display: block; margin: 12px 0; line-height: 1.45; font-size: 13px; }
    .attribution { text-align: end; }
    .pending { display: flex; align-items: center; gap: 8px; padding: 16px 0; }
    .discover-action { margin-top: 18px; }
  `,
})
export class TripPlannerComponent {
  protected readonly session = inject(SessionService);
  private readonly service = inject(TripPlannerService);
  private readonly location = inject(LocationService);
  private readonly router = inject(Router);

  readonly browse = output<void>();
  readonly field = signal<Endpoint | null>('origin');
  readonly origin = signal<Selection | null>(null);
  readonly destination = signal<Selection | null>(null);
  readonly query = signal('');
  readonly places = signal<Place[]>([]);
  readonly placeAttribution = signal('');
  readonly searching = signal(false);
  readonly searchFinished = signal(false);
  readonly searchError = signal('');
  readonly locating = signal(false);
  readonly locationError = signal('');
  readonly discovering = signal(false);
  readonly discoveryFinished = signal(false);
  readonly discoveryError = signal('');
  readonly candidates = signal<DirectRouteCandidate[]>([]);
  readonly canSearch = computed(() =>
    !!this.field() && this.session.status() === 'signed-in' && this.query().trim().length >= 2 && !this.searching(),
  );
  readonly canDiscover = computed(() =>
    this.session.status() === 'signed-in' && !!this.origin() && !!this.destination() &&
    !this.discovering() && !this.locating(),
  );
  readonly attribution = computed(() =>
    this.placeAttribution() || this.origin()?.attribution || this.destination()?.attribution || '',
  );

  private searchRequest?: Subscription;
  private discoveryRequest?: Subscription;
  private locationGeneration = 0;

  constructor() {
    addIcons({ flagOutline, locateOutline, locationOutline, radioButtonOnOutline, searchOutline });
    inject(DestroyRef).onDestroy(() => this.cancelPending());
    // A tab can be retained by Ionic. Never leave previous account's trip state visible on sign-out.
    effect(() => {
      if (this.session.status() !== 'signed-in') untracked(() => this.reset());
    });
  }

  chooseField(field: Endpoint): void {
    this.clearSearch();
    this.cancelLocation();
    this.clearDiscovery();
    this.query.set('');
    this.field.set(field);
    this.locationError.set('');
  }

  updateQuery(value: string | null | undefined): void {
    this.clearSearch();
    this.cancelLocation();
    this.query.set((value ?? '').slice(0, 120));
  }

  searchPlaces(): void {
    if (!this.canSearch()) return;
    const query = this.query().trim();
    this.cancelLocation();
    this.clearSearch();
    this.query.set(query);
    this.searching.set(true);
    this.searchRequest = this.service.search(query).subscribe({
      next: result => {
        this.places.set(result.places.filter(isPhilippinePlace));
        this.placeAttribution.set(result.attribution);
        this.searchFinished.set(true);
        this.searching.set(false);
      },
      error: error => {
        this.searching.set(false);
        const failure = toApiFailure(error);
        this.searchError.set(failure.kind === 'unavailable'
          ? 'Place search is temporarily unavailable. Try again later or browse official routes.'
          : failureCopy(failure).body);
      },
    });
  }

  selectPlace(place: Place): void {
    const field = this.field();
    if (!field || !isPhilippinePlace(place)) return;
    this.select(field, { label: place.label, position: [place.lng, place.lat], attribution: this.placeAttribution() });
    this.chooseNextField();
  }

  async useCurrentLocation(): Promise<void> {
    if (this.field() !== 'origin' || this.locating() || this.session.status() !== 'signed-in') return;
    this.clearSearch();
    const generation = ++this.locationGeneration;
    this.locating.set(true);
    this.locationError.set('');
    const result = await this.location.locate().catch(() => ({ kind: 'unavailable' } as const));
    if (generation !== this.locationGeneration || this.session.status() !== 'signed-in') return;
    this.locating.set(false);
    if (result.kind === 'located' && isPhilippinePosition(result.position)) {
      this.select('origin', { label: 'Your current location', position: result.position });
      this.chooseNextField();
    } else {
      this.locationError.set(result.kind === 'denied'
        ? 'Location permission was denied. Search for a starting place instead.'
        : 'Your location is unavailable or outside the supported area. Search for a starting place instead.');
    }
  }

  findRoutes(): void {
    const origin = this.origin();
    const destination = this.destination();
    if (!origin || !destination || !this.canDiscover()) return;
    this.clearDiscovery();
    this.clearSearch();
    this.field.set(null);
    this.discovering.set(true);
    this.discoveryRequest = this.service.discover(origin.position, destination.position).subscribe({
      next: result => {
        this.candidates.set(result.directRouteFound ? result.candidates : []);
        this.discoveryFinished.set(true);
        this.discovering.set(false);
      },
      error: error => {
        this.discovering.set(false);
        this.discoveryError.set(failureCopy(toApiFailure(error)).body);
      },
    });
  }

  open(candidate: DirectRouteCandidate): void {
    void this.router.navigate(['/tabs/map'], {
      queryParams: { route: candidate.route.id, direction: candidate.direction.id },
    });
  }

  signIn(): void { void this.router.navigate(['/tabs/account/sign-in']); }

  /** Distances describe proximity to the official route, not a routing engine's walking path. */
  protected distance(meters: number): string {
    return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
  }

  private select(field: Endpoint, selection: Selection): void {
    this.clearDiscovery();
    (field === 'origin' ? this.origin : this.destination).set(selection);
  }

  private chooseNextField(): void {
    this.clearSearch();
    this.query.set('');
    this.field.set(!this.origin() ? 'origin' : !this.destination() ? 'destination' : null);
  }

  private clearSearch(): void {
    this.searchRequest?.unsubscribe();
    this.searching.set(false);
    this.searchFinished.set(false);
    this.searchError.set('');
    this.places.set([]);
    this.placeAttribution.set('');
  }

  private clearDiscovery(): void {
    this.discoveryRequest?.unsubscribe();
    this.discovering.set(false);
    this.discoveryFinished.set(false);
    this.discoveryError.set('');
    this.candidates.set([]);
  }

  private cancelLocation(): void {
    this.locationGeneration++;
    this.locating.set(false);
  }

  cancelPending(): void {
    this.clearSearch();
    this.clearDiscovery();
    this.cancelLocation();
  }

  private reset(): void {
    this.cancelPending();
    this.origin.set(null);
    this.destination.set(null);
    this.query.set('');
    this.locationError.set('');
    this.field.set('origin');
  }
}

function isPhilippinePosition([lng, lat]: LngLat): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= 116 && lng <= 127 && lat >= 4 && lat <= 21.5;
}

function isPhilippinePlace(place: Place): boolean {
  return typeof place.id === 'string' && typeof place.label === 'string' && typeof place.name === 'string' &&
    isPhilippinePosition([place.lng, place.lat]);
}
