import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInfiniteScroll } from '@ionic/angular/ion-infinite-scroll';
import { IonInfiniteScrollContent } from '@ionic/angular/ion-infinite-scroll-content';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { Subject, debounceTime, distinctUntilChanged, firstValueFrom, map, takeUntil } from 'rxjs';
import { ApiFailure, failureCopy, toApiFailure } from '../../../core/api-failure';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { RouteCacheService, savedAtLabel } from '../route-cache.service';
import { RouteListItemComponent } from '../route-list-item/route-list-item.component';
import { TransitRoute, TransitRoutesService } from '../transit-routes.service';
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
    IonSearchbar,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    IonList,
    IonItem,
    IonSkeletonText,
    IonInfiniteScroll,
    IonInfiniteScrollContent,
    IonButton,
    RouteListItemComponent,
    StatePanelComponent,
    TripPlannerComponent,
  ],
  templateUrl: './routes.page.html',
  styleUrl: './routes.page.scss',
})
export class RoutesPage {
  private readonly service = inject(TransitRoutesService);
  private readonly router = inject(Router);
  private readonly cache = inject(RouteCacheService);

  readonly search = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(160)] });
  readonly mode = signal<'routes' | 'trip'>('routes');
  readonly query = signal('');
  readonly status = signal<ListStatus>('loading');
  readonly routes = signal<TransitRoute[]>([]);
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
    const destroyRef = inject(DestroyRef);
    this.search.valueChanges
      .pipe(
        debounceTime(300),
        map((value) => value.trim()),
        distinctUntilChanged(),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((q) => {
        this.query.set(q);
        void this.load(true);
      });
    destroyRef.onDestroy(() => {
      this.requestSeq++;
      this.cancelActiveRequest();
    });
    void this.load(true);
  }

  /** Loads page 1 (reset) or the next page. Superseded HTTP requests are cancelled. */
  async load(reset: boolean): Promise<void> {
    if (!reset && (this.loadingMore() || !this.hasMore())) return;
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
          .list({ q: this.query(), page: nextPage, pageSize: PAGE_SIZE })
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
        const saved = failure.kind === 'network' && !this.query() ? this.cache.list() : null;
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

  open(route: TransitRoute): void {
    void this.router.navigate(['/tabs/map'], { queryParams: { route: route.id } });
  }

  private cancelActiveRequest(): void {
    this.requestCancel?.next();
    this.requestCancel?.complete();
    this.requestCancel = undefined;
  }
}

/** Keep a stable route row when pagination shifts while an Admin updates the public catalogue. */
function mergeUniqueRoutes(current: TransitRoute[], incoming: TransitRoute[]): TransitRoute[] {
  const routes = new Map(current.map((route) => [route.id, route]));
  for (const route of incoming) routes.set(route.id, route);
  return [...routes.values()];
}
