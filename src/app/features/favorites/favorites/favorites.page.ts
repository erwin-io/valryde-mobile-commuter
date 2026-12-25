import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { addIcons } from 'ionicons';
import { trashOutline } from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { RouteBadgeComponent } from '../../routes/route-badge/route-badge.component';
import { TransitRoute, TransitRoutesService } from '../../routes/transit-routes.service';
import { SavedPlacesService } from '../saved-places.service';
import { FavoriteRoute, FavoritesService } from '../favorites.service';

const REFRESH_INTERVAL_MS = 60_000;

type Resolved =
  | { status: 'loading' }
  | { status: 'ready'; route: TransitRoute }
  /** 404/400: deleted, deactivated (no longer public) or malformed id. */
  | { status: 'missing' }
  | { status: 'error' };

@Component({
  selector: 'app-favorites-page',
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonButton,
    IonIcon,
    IonNote,
    IonRefresher,
    IonRefresherContent,
    IonSkeletonText,
    RouteBadgeComponent,
    StatePanelComponent,
  ],
  templateUrl: './favorites.page.html',
  styleUrl: './favorites.page.scss',
})
export class FavoritesPage {
  protected readonly favorites = inject(FavoritesService);
  protected readonly places = inject(SavedPlacesService);
  protected readonly placeStorageError = signal(false);
  private readonly routes = inject(TransitRoutesService);
  private readonly router = inject(Router);

  private readonly states = signal<Partial<Record<string, Resolved>>>({});
  private readonly resolvedAt = new Map<string, number>();
  protected readonly resolved = computed(() => this.states());
  protected readonly storageError = signal(false);

  constructor() {
    addIcons({ trashOutline });
    void this.refresh();
  }

  /** Ionic lifecycle: favorites may have changed on the map while this tab was hidden. */
  ionViewWillEnter(): void {
    void this.refresh();
  }

  async refresh(force = false): Promise<void> {
    await Promise.all([this.favorites.load(), this.places.load()]);
    const favorites = this.favorites.favorites();
    const ids = new Set(favorites.map(item => item.routeId));
    // Forget removed routes; a later re-save should check the official catalogue again.
    this.states.update(states => Object.fromEntries(Object.entries(states).filter(([id]) => ids.has(id))));
    for (const id of this.resolvedAt.keys()) if (!ids.has(id)) this.resolvedAt.delete(id);
    await Promise.all(
      favorites.filter((f) => {
        const state = this.states()[f.routeId]?.status;
        if (state === 'loading') return false;
        return force || state !== 'ready' || Date.now() - (this.resolvedAt.get(f.routeId) ?? 0) >= REFRESH_INTERVAL_MS;
      }).map((f) => this.resolve(f.routeId)),
    );
  }

  async pullToRefresh(refresher: { complete(): Promise<void> }): Promise<void> {
    try { await this.refresh(true); }
    finally { await refresher.complete(); }
  }

  retry(routeId: string, event: Event): void {
    event.stopPropagation();
    void this.resolve(routeId);
  }

  async remove(routeId: string, event: Event): Promise<void> {
    event.stopPropagation();
    this.storageError.set(false);
    try {
      await this.favorites.remove(routeId);
      this.states.update(states => Object.fromEntries(Object.entries(states).filter(([id]) => id !== routeId)));
      this.resolvedAt.delete(routeId);
    } catch {
      this.storageError.set(true);
    }
  }

  open(favorite: FavoriteRoute, item: Resolved): void {
    if (item.status !== 'ready') return;
    const queryParams: Record<string, string> = { route: favorite.routeId };
    // Only reopen a direction the route still has; otherwise the map picks the first active one.
    if (favorite.directionId && item.route.directions.some((d) => d.id === favorite.directionId)) {
      queryParams['direction'] = favorite.directionId;
    }
    void this.router.navigate(['/tabs/map'], { queryParams });
  }

  protected endpoints(route: TransitRoute, directionId: string | null): string {
    const direction = route.directions.find((d) => d.id === directionId) ?? route.directions[0];
    return direction ? `${direction.originName} → ${direction.destinationName}` : 'No active direction right now';
  }

  protected openPlace(id: string): void {
    void this.router.navigate(['/tabs/routes'], { queryParams: { savedPlace: id } });
  }

  protected findPlace(): void {
    void this.router.navigate(['/tabs/routes'], { queryParams: { focus: 'search' } });
  }

  protected async removePlace(id: string, event: Event): Promise<void> {
    event.stopPropagation();
    try { await this.places.remove(id); this.placeStorageError.set(false); }
    catch { this.placeStorageError.set(true); }
  }

  private async resolve(routeId: string): Promise<void> {
    this.setState(routeId, { status: 'loading' });
    try {
      this.setState(routeId, { status: 'ready', route: await firstValueFrom(this.routes.get(routeId)) });
      if (this.favorites.isFavorite(routeId)) this.resolvedAt.set(routeId, Date.now());
    } catch (error) {
      const missing = error instanceof HttpErrorResponse && [400, 404].includes(error.status);
      this.setState(routeId, missing ? { status: 'missing' } : { status: 'error' });
    }
  }

  private setState(routeId: string, state: Resolved): void {
    if (this.favorites.isFavorite(routeId)) this.states.update((all) => ({ ...all, [routeId]: state }));
  }
}
