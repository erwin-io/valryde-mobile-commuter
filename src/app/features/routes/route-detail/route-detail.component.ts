import { Component, computed, inject, input, output, signal } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { addIcons } from 'ionicons';
import { closeOutline, flagOutline, radioButtonOnOutline, refreshOutline, star, starOutline } from 'ionicons/icons';
import { ApiFailure, failureCopy } from '../../../core/api-failure';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { FavoritesService, MAX_FAVORITES } from '../../favorites/favorites.service';
import { RouteBadgeComponent } from '../route-badge/route-badge.component';
import { savedAtLabel } from '../route-cache.service';
import { RouteDirection, TransitRoute } from '../transit-routes.service';

export type RouteDetailState =
  | { status: 'loading' }
  | { status: 'error'; failure: ApiFailure }
  /** `savedAt` is set when the route comes from the offline cache instead of the API. */
  | { status: 'ready'; route: TransitRoute; savedAt?: number };

/** Bottom-sheet content for one route: identity, explicit direction choice and endpoints. No HTTP. */
@Component({
  selector: 'app-route-detail',
  // Ionic sizes modal content through the ion-page layout (header + scrollable content).
  host: { class: 'ion-page' },
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    IonList,
    IonItem,
    IonNote,
    IonSkeletonText,
    RouteBadgeComponent,
    StatePanelComponent,
  ],
  templateUrl: './route-detail.component.html',
  styleUrl: './route-detail.component.scss',
})
export class RouteDetailComponent {
  readonly state = input.required<RouteDetailState>();
  readonly direction = input<RouteDirection | null>(null);
  readonly lineDrawable = input(true);
  readonly directionChange = output<string>();
  readonly retry = output<void>();
  readonly closed = output<void>();

  protected readonly route = computed(() => {
    const s = this.state();
    return s.status === 'ready' ? s.route : null;
  });
  protected readonly activeDirections = computed(() => this.route()?.directions.filter(d => d.status === 'ACTIVE') ?? []);
  protected readonly savedLabel = savedAtLabel;
  protected readonly savedAt = computed(() => {
    const s = this.state();
    return s.status === 'ready' ? (s.savedAt ?? null) : null;
  });
  private readonly favorites = inject(FavoritesService);
  protected readonly favoriteNotice = signal<string | null>(null);
  protected readonly isFavorite = computed(() => {
    const route = this.route();
    return !!route && this.favorites.favorites().some((f) => f.routeId === route.id);
  });
  protected readonly canUpdateFavoriteDirection = computed(() => {
    const route = this.route(), direction = this.direction();
    return !!route && !!direction && this.favorites.favorites().some(f => f.routeId === route.id && f.directionId !== direction.id);
  });
  protected readonly errorText = computed(() => {
    const s = this.state();
    return failureCopy(s.status === 'error' ? s.failure : { kind: 'unavailable' });
  });
  protected readonly errorRetryable = computed(() => {
    const s = this.state();
    return s.status === 'error' && s.failure.kind !== 'not-found';
  });

  constructor() {
    addIcons({ closeOutline, flagOutline, radioButtonOnOutline, refreshOutline, star, starOutline });
    void this.favorites.load();
  }

  async savePreferredDirection(): Promise<void> {
    const route = this.route(), direction = this.direction();
    if (!route || !direction || !this.canUpdateFavoriteDirection()) return;
    try {
      await this.favorites.save(route.id, direction.id);
      this.favoriteNotice.set('Preferred direction updated.');
    } catch { this.favoriteNotice.set('Couldn’t save preferred direction. Please try again.'); }
  }

  /** Saves the route with the direction currently shown, or removes it. Device-local only. */
  async toggleFavorite(): Promise<void> {
    const route = this.route();
    if (!route) return;
    try {
      if (this.isFavorite()) {
        await this.favorites.remove(route.id);
        this.favoriteNotice.set('Removed from favorites.');
        return;
      }
      const result = await this.favorites.save(route.id, this.direction()?.id ?? null);
      this.favoriteNotice.set(
        result === 'full'
          ? `You can save up to ${MAX_FAVORITES} favorite routes. Remove one to add this route.`
          : 'Saved to favorites on this device.',
      );
    } catch {
      this.favoriteNotice.set('Couldn’t update favorites on this device. Please try again.');
    }
  }
}
