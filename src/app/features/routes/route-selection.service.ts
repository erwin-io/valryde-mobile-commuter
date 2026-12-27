import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subscription, take } from 'rxjs';
import { toApiFailure } from '../../core/api-failure';
import { ConnectivityService } from '../../core/connectivity.service';
import { RouteLine } from '../map/transit-map/transit-map.component';
import { RouteDetailState } from './route-detail/route-detail.component';
import { RouteCacheService } from './route-cache.service';
import { drawableCoordinates, routeColor } from './route-geometry';
import { TransitRoutesService } from './transit-routes.service';

/** Page-scoped state for the route shown over the map: detail request, chosen direction, drawable line. */
@Injectable()
export class RouteSelectionService {
  private readonly routes = inject(TransitRoutesService);
  private readonly cache = inject(RouteCacheService);
  private readonly connectivity = inject(ConnectivityService);
  private request?: Subscription;
  private routeId: string | null = null;
  private visible = true;
  private running = false;
  private epoch = 0;
  readonly revalidating = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
    let wasOnline = this.connectivity.online();
    effect(() => {
      const online = this.connectivity.online();
      const recovered = online && !wasOnline;
      wasOnline = online;
      if (!recovered) return;
      // React only to a real offline -> online transition. Reading request state as a dependency
      // would cause a retry loop when navigator is online but the API still cannot be reached.
      untracked(() => this.revalidate());
    });
  }

  readonly state = signal<RouteDetailState | null>(null);
  private readonly directionId = signal<string | null>(null);

  /** The explicitly requested direction, or the first active one. */
  readonly direction = computed(() => {
    const s = this.state();
    if (s?.status !== 'ready') return null;
    const directions = s.route.directions.filter((d) => d.status === 'ACTIVE');
    // An explicitly picked stable slot may not be active in the applied operating plan.
    // Do not silently subscribe to a different direction.
    const selected = this.directionId();
    return selected ? directions.find((d) => d.id === selected) ?? null : directions[0] ?? null;
  });

  readonly line = computed<RouteLine | null>(() => {
    const s = this.state();
    const direction = this.direction();
    if (s?.status !== 'ready' || !direction) return null;
    const coordinates = drawableCoordinates(direction.geometry);
    return coordinates
      ? { id: direction.id, revision: direction.updatedAt, coordinates, color: routeColor(s.route.routeColorHex) }
      : null;
  });

  readonly lines = computed<RouteLine[]>(() => {
    const s = this.state();
    if (s?.status !== 'ready') return [];
    return s.route.directions.filter(d => d.status === 'ACTIVE').flatMap(d => {
      const coordinates = drawableCoordinates(d.geometry);
      return coordinates ? [{ id: d.id, revision: d.updatedAt, coordinates, color: routeColor(s.route.routeColorHex) }] : [];
    });
  });

  select(routeId: string | null, directionId: string | null): void {
    this.directionId.set(directionId);
    if (routeId === this.routeId) return;
    this.cancel();
    this.routeId = routeId;
    this.revalidating.set(false);
    if (!routeId) {
      this.state.set(null);
      return;
    }
    this.state.set({ status: 'loading' });
    if (this.visible) this.load(routeId);
  }

  /** Called only for a real page/foreground transition. Never poll on telemetry. */
  activate(): void {
    if (this.visible) return;
    this.visible = true;
    this.revalidate();
  }

  deactivate(): void {
    if (!this.visible) return;
    this.visible = false;
    this.cancel();
  }

  revalidate(): void {
    if (!this.visible || !this.routeId || this.running) return;
    // The implicit first direction becomes the current stable slot once shown, so a plan
    // changing labels/order does not switch the viewer to another direction on refresh.
    if (!this.directionId()) this.directionId.set(this.direction()?.id ?? null);
    this.revalidating.set(true);
    this.state.set({ status: 'loading' });
    this.load(this.routeId);
  }

  retry(): void {
    this.revalidate();
  }

  private cancel(): void {
    this.epoch++;
    this.running = false;
    this.request?.unsubscribe();
    this.request = undefined;
  }

  private load(routeId: string): void {
    const epoch = ++this.epoch;
    this.running = true;
    this.request = this.routes.get(routeId).pipe(take(1)).subscribe({
      next: (route) => {
        if (epoch !== this.epoch) return;
        this.running = false;
        this.state.set({ status: 'ready', route });
        this.revalidating.set(false);
      },
      error: (error) => {
        if (epoch !== this.epoch) return;
        this.running = false;
        const failure = toApiFailure(error);
        if (error instanceof HttpErrorResponse && error.status === 400) failure.kind = 'not-found';
        // A saved geometry is display-only and labeled offline. It never authorizes live tracking.
        const saved = failure.kind === 'network' ? this.cache.detail(routeId) : null;
        this.state.set(saved
          ? { status: 'ready', route: saved.value, savedAt: saved.savedAt }
          : { status: 'error', failure });
        this.revalidating.set(false);
      },
    });
  }
}
