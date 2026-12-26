import { Component, DestroyRef, computed, effect, inject, output, signal, untracked, viewChild } from '@angular/core';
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
import { bookmarkOutline, closeOutline, flagOutline, homeOutline, locationOutline, radioButtonOnOutline, searchOutline, timeOutline, briefcaseOutline } from 'ionicons/icons';
import { Subscription } from 'rxjs';
import { failureCopy, toApiFailure } from '../../../core/api-failure';
import { SessionService } from '../../../core/auth/session.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { RouteBadgeComponent } from '../route-badge/route-badge.component';
import { DirectRouteCandidate, Place, TripPlannerService } from '../trip-planner.service';

import { AuthContinuationIntent } from '../../account/auth-continuation.service';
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
  private readonly draft = inject(JourneyDraftService);
  private readonly autocomplete = inject(PlaceAutocompleteService);
  protected readonly saved = inject(SavedPlacesService);
  readonly picking = signal(false);
  protected readonly pinInitial = signal<Selection | null>(null);
  private readonly picker = viewChild(PlacePickerComponent);
  private readonly searchbar = viewChild(IonSearchbar);
  protected readonly showChoices = signal(false);

  readonly browse = output<void>();
  readonly routeSelected = output<DirectRouteCandidate>();
  readonly signInRequested = output<AuthContinuationIntent>();
  readonly field = signal<Endpoint | null>(!this.draft.origin() ? 'origin' : !this.draft.destination() ? 'destination' : null);
  readonly recentPlaces = computed(() => this.saved.recent().flatMap(entry => entry.type === 'place' ? [entry.place] : []));
  readonly origin = this.draft.origin;
  readonly destination = this.draft.destination;
  readonly query = signal('');
  readonly places = this.autocomplete.results;
  readonly placeAttribution = this.autocomplete.attribution;
  readonly searching = this.autocomplete.busy;
  readonly searchFinished = this.autocomplete.finished;
  readonly searchError = this.autocomplete.error;
  readonly discovering = signal(false);
  readonly discoveryFinished = signal(false);
  readonly discoveryError = signal('');
  readonly candidates = signal<DirectRouteCandidate[]>([]);
  readonly canSearch = computed(() =>
    !!this.field() && this.session.status() === 'signed-in' && this.query().trim().length >= 2 && !this.searching(),
  );
  readonly canDiscover = computed(() =>
    !!this.origin() && !!this.destination() &&
    !this.discovering(),
  );
  readonly attribution = computed(() =>
    this.placeAttribution() || this.origin()?.attribution || this.destination()?.attribution || '',
  );

  private discoveryRequest?: Subscription;

  constructor() {
    addIcons({ bookmarkOutline, closeOutline, flagOutline, homeOutline, locationOutline, radioButtonOnOutline, searchOutline, timeOutline, briefcaseOutline });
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
    this.clearSearch();
    if (this.discovering()) this.clearDiscovery();
    this.query.set('');
    this.field.set(field);
    this.pinInitial.set(this[field]());
    this.picking.set(true);
    this.showChoices.set(false);
  }

  updateQuery(value: string | null | undefined): void {
    this.clearSearch();
    this.query.set((value ?? '').slice(0, 120));
    this.showChoices.set(true);
    this.autocomplete.schedule(this.query(), this.session.status() === 'signed-in');
  }

  searchPlaces(): void {
    if (!this.canSearch()) return;
    this.autocomplete.search(this.query(), this.session.status() === 'signed-in');
  }

  selectPlace(place: Place): void {
    if (!this.field() || !isPhilippinePlace(place)) return;
    this.previewPlace(selectedPlace(place, this.placeAttribution()));
  }

  protected previewPlace(place: Selection): void {
    this.picker()?.preview(place);
    this.closeChoices();
    this.clearSearch();
    this.query.set('');
  }

  protected closeChoices(): void {
    this.showChoices.set(false);
    void this.searchbar()?.getInputElement().then(input => input.blur()).catch(() => undefined);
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

  open(candidate: DirectRouteCandidate): void { this.routeSelected.emit(candidate); }

  signIn(): void {
    this.signInRequested.emit({ target: 'routes', action: 'trip-address', field: this.field() ?? 'origin', query: this.query() });
  }

  swap(): void {
    this.cancelPending();
    const origin = this.origin();
    this.origin.set(this.destination());
    this.destination.set(origin);
    this.chooseNextField();
  }

  confirmPin(place: Selection, currentLocation = false): void {
    const field = this.field();
    if (!field || !isPhilippinePosition(place.position)) return;
    this.select(field, place);
    if (!currentLocation) void this.saved.rememberPlace(place).catch(() => undefined);
    this.picking.set(false);
    this.chooseNextField();
  }

  cancelPicker(): void {
    this.picking.set(false);
    this.showChoices.set(false);
    this.clearSearch();
    this.query.set('');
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
    this.picking.set(false);
    this.showChoices.set(false);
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

  /** Stop in-flight work if the Ionic tab is retained while another screen is visible. */
  suspend(): void {
    this.picking.set(false);
    this.showChoices.set(false);
    this.clearSearch();
    if (this.discovering()) this.clearDiscovery();
  }

  cancelPending(): void {
    this.picking.set(false);
    this.showChoices.set(false);
    this.clearSearch();
    this.clearDiscovery();
  }

  private reset(): void {
    this.cancelPending();
    this.origin.set(null);
    this.destination.set(null);
    this.query.set('');
    this.field.set('origin');
  }
}
