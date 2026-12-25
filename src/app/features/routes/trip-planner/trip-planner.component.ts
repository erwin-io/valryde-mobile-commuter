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
import { failureCopy, toApiFailure } from '../../../core/api-failure';
import { SessionService } from '../../../core/auth/session.service';
import { LocationService } from '../../map/location.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { RouteBadgeComponent } from '../route-badge/route-badge.component';
import { DirectRouteCandidate, Place, TripPlannerService } from '../trip-planner.service';

import { AuthContinuationService } from '../../account/auth-continuation.service';
import { JourneyDraftService, JourneyEndpoint as Endpoint } from '../journey-draft.service';
import { PlaceAutocompleteService } from '../place-autocomplete.service';
import { SelectedPlace as Selection, selectedPlace, isPhilippinePlace, isPhilippinePosition } from '../place-selection';
import { PlacePickerComponent } from '../place-picker/place-picker.component';
import { SavedPlacesService } from '../../favorites/saved-places.service';

@Component({
  selector: 'app-trip-planner',
  imports: [
    IonButton, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote, IonSearchbar, IonSpinner,
    RouteBadgeComponent, StatePanelComponent, PlacePickerComponent,
  ],
  providers: [PlaceAutocompleteService],
  templateUrl: './trip-planner.component.html',
  styleUrl: './trip-planner.component.scss',
})
export class TripPlannerComponent {
  protected readonly session = inject(SessionService);
  private readonly service = inject(TripPlannerService);
  private readonly location = inject(LocationService);
  private readonly router = inject(Router);
  private readonly draft = inject(JourneyDraftService);
  private readonly autocomplete = inject(PlaceAutocompleteService);
  private readonly continuation = inject(AuthContinuationService);
  protected readonly saved = inject(SavedPlacesService);
  protected readonly picking = signal(false);
  protected readonly pinInitial = signal<Selection | null>(null);

  readonly browse = output<void>();
  readonly field = signal<Endpoint | null>(!this.draft.origin() ? 'origin' : !this.draft.destination() ? 'destination' : null);
  readonly origin = this.draft.origin;
  readonly destination = this.draft.destination;
  readonly query = signal('');
  readonly places = this.autocomplete.results;
  readonly placeAttribution = this.autocomplete.attribution;
  readonly searching = this.autocomplete.busy;
  readonly searchFinished = this.autocomplete.finished;
  readonly searchError = this.autocomplete.error;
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
    !!this.origin() && !!this.destination() &&
    !this.discovering() && !this.locating(),
  );
  readonly attribution = computed(() =>
    this.placeAttribution() || this.origin()?.attribution || this.destination()?.attribution || '',
  );

  private discoveryRequest?: Subscription;
  private locationGeneration = 0;

  constructor() {
    addIcons({ flagOutline, locateOutline, locationOutline, radioButtonOnOutline, searchOutline });
    inject(DestroyRef).onDestroy(() => this.cancelPending());
    void this.saved.load();
    // Guest coordinate planning is public; an actual sign-out still clears previous account state.
    let previous = this.session.status();
    let previousUser = this.session.user?.()?.id;
    effect(() => {
      const status = this.session.status();
      const user = this.session.user?.()?.id;
      if (previous === 'signed-in' && (status !== 'signed-in' || previousUser !== user)) untracked(() => this.reset());
      previous = status;
      previousUser = user;
      const resume = this.draft.resumeAddress();
      if (resume && status === 'signed-in') untracked(() => {
        this.draft.resumeAddress.set(null);
        this.chooseField(resume.field);
        this.updateQuery(resume.query);
      });
    });
  }

  chooseField(field: Endpoint): void {
    this.picking.set(false);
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
    this.autocomplete.schedule(this.query(), this.session.status() === 'signed-in');
  }

  searchPlaces(): void {
    if (!this.canSearch()) return;
    this.cancelLocation();
    this.autocomplete.search(this.query(), this.session.status() === 'signed-in');
  }

  selectPlace(place: Place): void {
    const field = this.field();
    if (!field || !isPhilippinePlace(place)) return;
    const selected = selectedPlace(place, this.placeAttribution());
    void this.saved.rememberPlace(selected).catch(() => undefined);
    this.select(field, selected);
    this.chooseNextField();
  }

  async useCurrentLocation(): Promise<void> {
    if (this.field() !== 'origin' || this.locating()) return;
    this.clearSearch();
    const generation = ++this.locationGeneration;
    this.locating.set(true);
    this.locationError.set('');
    const result = await this.location.locate().catch(() => ({ kind: 'unavailable' } as const));
    if (generation !== this.locationGeneration) return;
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
    this.picking.set(false);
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

  signIn(): void {
    void this.continuation.requestSignIn({ target: 'routes', action: 'trip-address', field: this.field() ?? 'origin', query: this.query() });
  }

  swap(): void {
    this.cancelPending();
    const origin = this.origin();
    this.origin.set(this.destination());
    this.destination.set(origin);
    this.chooseNextField();
  }

  openPicker(): void {
    const field = this.field();
    if (!field) return;
    this.clearSearch();
    this.cancelLocation();
    this.pinInitial.set(this[field]());
    this.picking.set(true);
  }

  confirmPin(place: Selection): void {
    const field = this.field();
    if (!field || !isPhilippinePosition(place.position)) return;
    this.select(field, place);
    void this.saved.rememberPlace(place).catch(() => undefined);
    this.picking.set(false);
    this.chooseNextField();
  }

  cancelPicker(): void { this.picking.set(false); }

  useSaved(place: Selection): void {
    const field = this.field();
    if (!field) return;
    this.select(field, place);
    this.chooseNextField();
  }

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

  private clearSearch(): void { this.autocomplete.clear(); }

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

  /** Stop in-flight work if the Ionic tab is retained while another screen is visible. */
  suspend(): void {
    this.picking.set(false);
    this.clearSearch();
    this.cancelLocation();
    if (this.discovering()) this.clearDiscovery();
  }

  cancelPending(): void {
    this.picking.set(false);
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
