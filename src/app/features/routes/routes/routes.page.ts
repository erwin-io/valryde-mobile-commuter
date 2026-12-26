import { Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonModal } from '@ionic/angular/ion-modal';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInfiniteScroll } from '@ionic/angular/ion-infinite-scroll';
import { IonInfiniteScrollContent } from '@ionic/angular/ion-infinite-scroll-content';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { addIcons } from 'ionicons';
import { arrowBackOutline, closeOutline, busOutline, chevronForwardOutline, locationOutline, mapOutline, navigateOutline } from 'ionicons/icons';
import { Subject, debounceTime, firstValueFrom, map, takeUntil } from 'rxjs';
import { ApiFailure, failureCopy, toApiFailure } from '../../../core/api-failure';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { RouteCacheService, savedAtLabel } from '../route-cache.service';
import { RouteListItemComponent } from '../route-list-item/route-list-item.component';
import { ExploreCity, ExploreRoute, ExploreScope, TransitExploreService } from '../transit-explore.service';
import { SessionService } from '../../../core/auth/session.service';
import { LocationService } from '../../map/location.service';
import { AuthContinuationIntent, AuthContinuationService } from '../../account/auth-continuation.service';
import { TransitNavigationIntentService } from '../transit-navigation-intent.service';
import { JourneyDraftService, JourneyEndpoint } from '../journey-draft.service';
import { PlaceAutocompleteService } from '../place-autocomplete.service';
import { DirectRouteCandidate, Place } from '../trip-planner.service';
import { SelectedPlace, isPhilippinePosition, selectedPlace, validViewport } from '../place-selection';
import { SavedPlacesService, SavedPlaceKind } from '../../favorites/saved-places.service';
import { PlacePickerComponent } from '../place-picker/place-picker.component';
import { TripPlannerComponent } from '../trip-planner/trip-planner.component';

const PAGE_SIZE = 20;

type ListStatus = 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-routes-page',
  imports: [
    ReactiveFormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    IonSearchbar, IonSelect, IonSelectOption, IonNote, IonSpinner, PlacePickerComponent,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    IonList,
    IonItem,
    IonIcon,
    IonSkeletonText,
    IonInfiniteScroll,
    IonInfiniteScrollContent,
    IonButton,
    IonButtons,
    IonModal,
    RouteListItemComponent,
    StatePanelComponent,
    TripPlannerComponent,
  ],
  providers: [PlaceAutocompleteService],
  templateUrl: './routes.page.html',
  styleUrl: './routes.page.scss',
})
export class RoutesPage {
  private readonly service = inject(TransitExploreService);
  private readonly router = inject(Router);
  private readonly activated = inject(ActivatedRoute);
  private readonly location = inject(LocationService);
  private readonly session = inject(SessionService);
  private readonly continuation = inject(AuthContinuationService);
  private readonly draft = inject(JourneyDraftService);
  private readonly navigationIntent = inject(TransitNavigationIntentService);
  protected readonly saved = inject(SavedPlacesService);
  protected readonly placeSearch = inject(PlaceAutocompleteService);
  protected readonly signedIn = computed(() => this.session.status() === 'signed-in');
  protected readonly scope = signal<ExploreScope>({ mode: 'all' });
  protected readonly cityOptions = signal<ExploreCity[]>([]);
  protected readonly citySource = signal('');
  protected readonly cityError = signal('');
  protected readonly cityLoading = signal(false);
  protected readonly locating = signal(false);
  protected readonly locationError = signal('');
  protected readonly chosenPlace = signal<SelectedPlace | null>(null);
  protected readonly pickingPlace = signal(false);
  protected readonly notice = signal('');
  protected readonly tripOpen = signal(false);
  private locationGeneration = 0;
  private initialized = false;
  private readonly searchbar = viewChild(IonSearchbar);
  private readonly planner = viewChild(TripPlannerComponent);
  private readonly modal = viewChild(IonModal);
  protected readonly taskOpen = computed(() => this.tripOpen() || !!this.chosenPlace() || this.pickingPlace());
  protected readonly taskClosing = signal(false);
  private pendingTrip = false;
  private dismissalGeneration = 0;
  private savedPlaceGeneration = 0;
  private pendingSavedId: string | null = null;
  protected readonly pickerTask = computed(() => this.tripOpen() ? !!this.planner()?.picking() : this.pickingPlace());
  protected readonly nestedTask = computed(() => this.tripOpen() ? !!this.planner()?.picking() : this.pickingPlace() && !!this.chosenPlace());
  protected readonly taskTitle = computed(() => this.tripOpen()
    ? this.planner()?.picking() ? this.planner()?.field() === 'destination' ? 'Choose destination' : 'Choose starting point' : 'Plan a direct trip'
    : this.pickingPlace() ? 'Choose location' : 'Place details');
  private active = true;
  private dirty = false;
  private focusSearch = false;
  private readonly cache = inject(RouteCacheService);

  readonly search = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(160)] });
  readonly query = signal('');
  readonly status = signal<ListStatus>('loading');
  readonly routes = signal<ExploreRoute[]>([]);
  protected readonly queryIsRouteCode = computed(() => /^[0-9]{1,3}[a-z]$/i.test(this.query().trim()));
  protected readonly exactMatch = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.routes().find(route => route.routeCode.toLowerCase() === q) ?? null : null;
  });
  protected readonly otherRoutes = computed(() => this.routes().filter(route => route.id !== this.exactMatch()?.id));
  readonly failure = signal<ApiFailure | null>(null);
  readonly loadMoreFailed = signal(false);
  readonly loadingMore = signal(false);
  /** Set when the list shows the offline copy (unfiltered first page only) instead of live data. */
  readonly offlineSavedAt = signal<number | null>(null);
  protected readonly savedLabel = savedAtLabel;
  private readonly page = signal(0);
  private readonly totalPages = signal(0);
  private readonly total = signal(0);
  private requestSeq = 0;
  private requestCancel?: Subject<void>;

  protected readonly skeletonRows = [1, 2, 3, 4, 5, 6];
  readonly hasMore = computed(() => this.page() < this.totalPages());
  protected readonly failureText = computed(() => failureCopy(this.failure() ?? { kind: 'unavailable' }));
  protected readonly supportSuffix = computed(() => {
    const id = this.failure()?.requestId;
    return id ? ` (Reference: ${id})` : '';
  });
  protected readonly countLabel = computed(() =>
    this.total() === 1 ? '1 route' : `${this.total()} routes`,
  );

  constructor() {
    addIcons({ arrowBackOutline, closeOutline, busOutline, chevronForwardOutline, locationOutline, mapOutline, navigateOutline });
    const destroyRef = inject(DestroyRef);
    this.search.valueChanges
      .pipe(
        debounceTime(300),
        map((value) => value.trim()),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((q) => {
        if (q !== this.search.value.trim() || q === this.query()) return;
        this.query.set(q);
        if (this.active && !this.tripOpen()) void this.load(true);
        else this.dirty = true;
      });
    this.search.valueChanges.pipe(takeUntilDestroyed()).subscribe(value => {
      this.invalidateSavedPlace();
      this.chosenPlace.set(null);
      this.pickingPlace.set(false);
      this.notice.set('');
      this.placeSearch.schedule(value, this.active && this.signedIn() && !/^[0-9]{1,3}[a-z]$/i.test(value.trim()));
    });
    let previousStatus = this.session.status();
    let previousUser = this.session.user?.()?.id;
    effect(() => {
      const status = this.session.status();
      const user = this.session.user?.()?.id;
      if (previousStatus === 'signed-in' && (status !== 'signed-in' || previousUser !== user)) untracked(() => {
        this.dismissalGeneration++;
        this.invalidateSavedPlace();
        this.pendingTrip = false;
        this.placeSearch.clear();
        this.clearTask();
        this.draft.clear();
      });
      previousStatus = status;
      previousUser = user;
      if (this.continuation.resumed()?.target === 'routes' && this.active && status === 'signed-in')
        untracked(() => this.resumeAuth());
    });
    this.activated.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => this.applyScope(params));
    destroyRef.onDestroy(() => {
      this.active = false;
      this.dismissalGeneration++;
      this.invalidateSavedPlace();
      this.locationGeneration++;
      this.requestSeq++;
      this.cancelActiveRequest();
    });
    void this.saved.load();
    if (!this.initialized) void this.load(true);
  }

  /** Loads page 1 (reset) or the next page. Superseded HTTP requests are cancelled. */
  async load(reset: boolean): Promise<void> {
    if (!this.scopeReady() || !reset && (this.loadingMore() || !this.hasMore())) return;
    const seq = ++this.requestSeq;
    this.cancelActiveRequest();
    const cancel = new Subject<void>();
    this.requestCancel = cancel;
    const nextPage = reset ? 1 : this.page() + 1;
    if (reset) {
      this.status.set('loading');
      this.loadMoreFailed.set(false);
      this.loadingMore.set(false);
    } else {
      this.loadingMore.set(true);
    }
    try {
      const result = await firstValueFrom(
        this.service
          .explore({ ...this.scope(), q: this.query(), page: nextPage, pageSize: PAGE_SIZE })
          .pipe(takeUntil(cancel)),
      );
      if (seq !== this.requestSeq) return;
      this.routes.set(reset ? result.routes : mergeUniqueRoutes(this.routes(), result.routes));
      this.page.set(result.pagination.page);
      this.totalPages.set(result.pagination.totalPages);
      this.total.set(result.pagination.total);
      this.offlineSavedAt.set(null);
      this.status.set('ready');
    } catch (error) {
      if (seq !== this.requestSeq) return;
      if (reset) {
        const failure = toApiFailure(error);
        // Only the unfiltered list has an offline copy; offline search is deliberately unsupported.
        const saved = failure.kind === 'network' && !this.query() && this.scope().mode === 'all' ? this.cache.list() : null;
        if (saved) {
          this.routes.set(saved.value.routes);
          this.page.set(1);
          this.totalPages.set(1); // no paging while offline
          this.total.set(saved.value.routes.length);
          this.offlineSavedAt.set(saved.savedAt);
          this.status.set('ready');
          return;
        }
        this.failure.set(failure);
        this.status.set('error');
      } else {
        this.loadMoreFailed.set(true);
      }
    } finally {
      if (seq === this.requestSeq) {
        this.loadingMore.set(false);
        this.requestCancel = undefined;
      }
    }
  }

  async loadMore(infinite?: { complete(): Promise<void> }): Promise<void> {
    this.loadMoreFailed.set(false);
    await this.load(false);
    await infinite?.complete();
  }

  async refresh(refresher: { complete(): Promise<void> }): Promise<void> {
    await this.load(true);
    await refresher.complete();
  }

  open(route: Pick<ExploreRoute, 'id' | 'routeCode' | 'publicName'>): void {
    void this.saved.rememberRoute(route.id, this.recentRouteLabel(`${route.routeCode} · ${route.publicName}`)).catch(() => this.notice.set('Recent searches could not be saved.'));
    void this.router.navigate(['/tabs/map'], { queryParams: { route: route.id } });
  }

  protected selectMode(mode: string | number | null | undefined): void {
    if (mode === this.scope().mode) return;
    this.locationGeneration++;
    this.locating.set(false);
    this.locationError.set('');
    if (mode === 'all') {
      this.changeScope({ mode: 'all' });
    } else if (mode === 'nearby') {
      this.scope.set({ mode: 'nearby', lat: NaN, lng: NaN });
      this.cancelList();
    } else if (mode === 'city') {
      this.scope.set({ mode: 'city', cityId: '' });
      this.cancelList();
      void this.loadCities();
    } else if (mode === 'viewport') {
      // As with Nearby/City, wait for an explicit valid selection before issuing a query.
      this.scope.set({ mode: 'viewport', west: NaN, south: NaN, east: NaN, north: NaN });
      this.cancelList();
    }
  }

  protected chooseMapArea(): void {
    void this.router.navigate(['/tabs/map']);
  }

  protected async useLocation(): Promise<void> {
    if (this.locating()) return;
    this.locationError.set('');
    this.locating.set(true);
    const generation = ++this.locationGeneration;
    const result = await this.location.locate().catch(() => ({ kind: 'unavailable' } as const));
    if (generation !== this.locationGeneration) return;
    this.locating.set(false);
    if (result.kind === 'located' && isPhilippinePosition(result.position)) {
      this.changeScope({ mode: 'nearby', lng: result.position[0], lat: result.position[1] });
    } else {
      this.locationError.set('Location unavailable or not permitted. Choose a city or place instead.');
    }
  }

  protected readonly scopeReady = computed(() => {
    const scope = this.scope();
    return scope.mode === 'nearby' ? Number.isFinite(scope.lat) && Number.isFinite(scope.lng) :
      scope.mode === 'city' ? !!scope.cityId :
      scope.mode === 'viewport' ? validViewport([scope.west, scope.south, scope.east, scope.north]) &&
        scope.east - scope.west <= 2 && scope.north - scope.south <= 2 : true;
  });
  protected readonly cityId = computed(() => {
    const scope = this.scope();
    return scope.mode === 'city' ? scope.cityId : '';
  });

  protected chooseCity(id: string): void {
    if (!this.cityOptions().some(city => city.id === id)) return;
    this.changeScope({ mode: 'city', cityId: id });
  }

  protected viewCity(): void {
    const city = this.cityOptions().find(item => item.id === this.cityId());
    if (!city) return;
    const [west, south, east, north] = city.bounds;
    this.navigationIntent.focusPlace({ label: city.name, position: [(west + east) / 2, (south + north) / 2], viewport: city.bounds });
    void this.router.navigate(['/tabs/map']);
  }

  protected async loadCities(): Promise<void> {
    if (this.cityOptions().length || this.cityLoading()) return;
    this.cityError.set('');
    this.cityLoading.set(true);
    try {
      const response = await firstValueFrom(this.service.cities());
      this.cityOptions.set(response.cities);
      this.citySource.set([response.source.attribution, response.source.license].filter(Boolean).join(' · '));
    } catch (error) { this.cityError.set(failureCopy(toApiFailure(error)).body); }
    finally { this.cityLoading.set(false); }
  }

  protected choosePlace(place: Place): void {
    this.openPlace(selectedPlace(place, this.placeSearch.attribution()));
  }

  protected openPlace(place: SelectedPlace, remember = true): void {
    if (this.taskClosing()) return;
    this.invalidateSavedPlace();
    this.placeSearch.clear();
    this.chosenPlace.set(place);
    this.pickingPlace.set(false);
    if (remember) void this.saved.rememberPlace(place).catch(() => this.notice.set('Recent searches could not be saved.'));
  }

  protected async viewPlace(place: SelectedPlace): Promise<void> {
    if (!await this.dismissTask(false)) return;
    this.navigationIntent.focusPlace(place);
    void this.router.navigate(['/tabs/map']);
  }

  protected planPlace(place: SelectedPlace, endpoint: JourneyEndpoint): void {
    this.draft.set(endpoint, place);
    this.chosenPlace.set(null);
    this.openTrip();
  }

  protected openTrip(): void {
    this.invalidateSavedPlace();
    if (this.taskClosing()) {
      this.pendingTrip = true;
      return;
    }
    this.chosenPlace.set(null);
    this.pickingPlace.set(false);
    this.placeSearch.clear();
    if (this.requestCancel) {
      this.dirty = true;
      this.requestSeq++;
      this.cancelActiveRequest();
      this.loadingMore.set(false);
    }
    this.tripOpen.set(true);
  }

  protected closeTrip(): void { void this.dismissTask(true); }

  protected openExplorePicker(): void {
    if (!this.taskClosing()) {
      this.invalidateSavedPlace();
      this.placeSearch.clear();
      this.pickingPlace.set(true);
    }
  }

  protected taskBack(): void {
    if (this.taskClosing()) return;
    if (this.tripOpen() && this.planner()?.picking()) this.planner()?.cancelPicker();
    else if (this.pickingPlace() && this.chosenPlace()) this.pickingPlace.set(false);
    else void this.dismissTask(true);
  }

  protected taskDismissed(event: CustomEvent<{ role?: string }>): void {
    if (event.detail.role === 'task-close' || this.taskClosing() || !this.taskOpen()) return;
    this.clearTask();
    if (this.active) this.resumeBrowse();
  }

  private clearTask(): void {
    this.planner()?.suspend();
    this.tripOpen.set(false);
    this.chosenPlace.set(null);
    this.pickingPlace.set(false);
  }

  private async dismissTask(resume: boolean): Promise<boolean> {
    if (this.taskClosing() || !this.active) return false;
    const generation = this.dismissalGeneration;
    if (!this.taskOpen()) {
      if (resume && this.active) this.resumeBrowse();
      return true;
    }
    this.taskClosing.set(true);
    try {
      // Keep the task content mounted during the native close animation.
      this.planner()?.suspend();
      try {
        await this.modal()?.dismiss(undefined, 'task-close');
      } catch {
        // If the overlay is still presenting, the isOpen transition below closes it.
      }
      if (!this.active || generation !== this.dismissalGeneration) return false;
      this.clearTask();
      if (resume) this.resumeBrowse();
      return true;
    } finally {
      this.taskClosing.set(false);
      if (this.pendingTrip) {
        this.pendingTrip = false;
        if (this.active && (resume || generation !== this.dismissalGeneration)) this.openTrip();
      }
    }
  }

  private resumeBrowse(): void {
    if (this.dirty || this.status() === 'loading') {
      this.dirty = false;
      void this.load(true);
    }
    const query = this.search.value.trim();
    if (query && this.signedIn() && !/^[0-9]{1,3}[a-z]$/i.test(query)) this.placeSearch.schedule(query, true);
  }

  protected async openTripRoute(candidate: DirectRouteCandidate): Promise<void> {
    if (!await this.dismissTask(false)) return;
    void this.router.navigate(['/tabs/map'], {
      queryParams: { route: candidate.route.id, direction: candidate.direction.id },
    });
  }

  protected async signInForTrip(intent: AuthContinuationIntent): Promise<void> {
    if (!await this.dismissTask(false)) return;
    void this.continuation.requestSignIn(intent);
  }

  protected readonly nearbyRadius = computed(() => {
    const scope = this.scope();
    return scope.mode === 'nearby' ? (scope.radiusM ?? 1000) / 1000 : 1;
  });

  protected async nearbyPlace(place: SelectedPlace): Promise<void> {
    if (!await this.dismissTask(false)) return;
    this.search.setValue('', { emitEvent: false });
    this.query.set('');
    this.changeScope({ mode: 'nearby', lat: place.position[1], lng: place.position[0] });
  }

  protected async savePlace(place: SelectedPlace, kind: SavedPlaceKind): Promise<void> {
    try { await this.saved.save(place, kind); this.notice.set('Saved on this device.'); }
    catch { this.notice.set('Could not save this place. Your saved places remain unchanged.'); }
  }

  protected signInForSearch(): void {
    void this.continuation.requestSignIn({ target: 'routes', action: 'place-search', query: this.search.value.trim() });
  }

  protected recentRouteLabel(label: string): string {
    const separator = label.indexOf(' · ');
    if (separator < 0) return label;
    const code = label.slice(0, separator).trim();
    const name = label.slice(separator + 3).trim();
    return name.toLowerCase() === code.toLowerCase() ? code : label;
  }

  protected openRecentRoute(routeId: string): void {
    void this.router.navigate(['/tabs/map'], { queryParams: { route: routeId } });
  }

  protected async clearHistory(): Promise<void> {
    try { await this.saved.clearHistory(); this.notice.set('Recent searches cleared.'); }
    catch { this.notice.set('Could not clear searches. Try again.'); }
  }

  private cancelList(): void {
    this.requestSeq++;
    this.cancelActiveRequest();
    this.routes.set([]);
    this.status.set('ready');
    this.loadingMore.set(false);
    this.totalPages.set(0);
    this.total.set(0);
  }

  private consumeScopeIntent(scope: ExploreScope): void {
    this.invalidateSavedPlace();
    this.clearTask();
    this.placeSearch.clear();
    this.search.setValue('', { emitEvent: false });
    this.query.set('');
    this.dirty = false;
    this.changeScope(scope);
  }

  private changeScope(scope: ExploreScope): void {
    this.chosenPlace.set(null);
    this.scope.set(scope);
    if (this.active && !this.tripOpen()) void this.load(true);
    else this.dirty = true;
  }

  private applyScope(params: ParamMap): void {
    this.dismissalGeneration++;
    this.invalidateSavedPlace();
    const alreadyInitialized = this.initialized;
    this.initialized = true;
    if (params.get('focus') === 'trip') this.openTrip();
    if (params.get('focus') === 'search') {
      this.clearTask();
      this.focusSearch = true;
    }
    const intent = this.navigationIntent.takeScope();
    if (intent) { this.consumeScopeIntent(intent); return; }
    if (!alreadyInitialized) this.changeScope({ mode: 'all' });
    this.pendingSavedId = params.get('savedPlace');
    this.resolveSavedPlace();
  }

  private invalidateSavedPlace(): void {
    this.savedPlaceGeneration++;
    this.pendingSavedId = null;
  }

  private resolveSavedPlace(): void {
    const savedId = this.pendingSavedId;
    if (!savedId || !this.active) return;
    this.pendingSavedId = null;
    const generation = ++this.savedPlaceGeneration;
    void this.saved.load().then(() => {
      if (!this.active || generation !== this.savedPlaceGeneration || this.taskClosing()) return;
      const item = this.saved.saved().find(value => value.id === savedId);
      if (item) { this.tripOpen.set(false); this.openPlace(item.place); }
    });
  }

  private resumeAuth(): void {
    if (!this.active || !this.signedIn() || this.continuation.resumed()?.target !== 'routes') return;
    const resumed = this.continuation.take('routes');
    if (resumed?.action === 'place-search' && resumed.query) this.search.setValue(resumed.query);
    else if (resumed?.action === 'trip-address') {
      this.draft.resumeAddress.set({ field: resumed.field ?? 'origin', query: resumed.query ?? '' });
      this.openTrip();
    }
  }

  ionViewWillEnter(): void {
    this.active = true;
    this.resumeAuth();
    const intent = this.navigationIntent.takeScope();
    if (intent) { this.consumeScopeIntent(intent); }
    else if (!this.tripOpen() && (this.dirty || this.status() === 'loading')) {
      this.dirty = false;
      void this.load(true);
    }
    this.resolveSavedPlace();
    const query = this.search.value.trim();
    if (!this.tripOpen() && !this.chosenPlace() && query && this.signedIn() && !/^[0-9]{1,3}[a-z]$/i.test(query))
      this.placeSearch.schedule(query, true);
  }

  ionViewDidEnter(): void {
    if (this.focusSearch) {
      this.focusSearch = false;
      void this.searchbar()?.setFocus();
    }
  }

  ionViewWillLeave(): void {
    this.active = false;
    this.dismissalGeneration++;
    this.invalidateSavedPlace();
    this.locationGeneration++;
    this.locating.set(false);
    this.placeSearch.clear();
    this.pendingTrip = false;
    this.clearTask();
    void this.modal()?.dismiss(undefined, 'task-close').catch(() => undefined);
    if (this.requestCancel) {
      this.dirty = true;
      this.requestSeq++;
      this.cancelActiveRequest();
      this.loadingMore.set(false);
    }
  }

  private cancelActiveRequest(): void {
    this.requestCancel?.next();
    this.requestCancel?.complete();
    this.requestCancel = undefined;
  }
}

/** Keep a stable route row when pagination shifts while an Admin updates the public catalogue. */
function mergeUniqueRoutes(current: ExploreRoute[], incoming: ExploreRoute[]): ExploreRoute[] {
  const routes = new Map(current.map((route) => [route.id, route]));
  for (const route of incoming) routes.set(route.id, route);
  return [...routes.values()];
}
