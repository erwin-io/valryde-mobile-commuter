import { Component, computed, DestroyRef, inject, input, output } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { ToastController } from '@ionic/angular/toast-controller';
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
  private readonly toasts = inject(ToastController);
  private toast?: HTMLIonToastElement;
  private toastGeneration = 0;
  private destroyed = false;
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
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.toastGeneration++;
      void this.dismissToast(this.toast);
    });
  }

  async savePreferredDirection(): Promise<void> {
    const route = this.route(), direction = this.direction();
    if (!route || !direction || !this.canUpdateFavoriteDirection()) return;
    try {
      await this.favorites.save(route.id, direction.id);
      await this.notifyFavorite('Preferred direction updated.');
    } catch { await this.notifyFavorite('Couldn’t save preferred direction. Please try again.'); }
  }

  private async dismissToast(toast?: HTMLIonToastElement): Promise<void> {
    if (!toast) return;
    if (this.toast === toast) this.toast = undefined;
    try {
      if (!(await toast.dismiss())) toast.remove();
    } catch { toast.remove(); }
  }

  private async notifyFavorite(message: string): Promise<void> {
    if (this.destroyed) return;
    const generation = ++this.toastGeneration;
    let toast: HTMLIonToastElement | undefined;
    try {
      await this.dismissToast(this.toast);
      if (this.destroyed || generation !== this.toastGeneration) return;
      toast = await this.toasts.create({ message, duration: 2400, position: 'top' });
      if (this.destroyed || generation !== this.toastGeneration) { toast.remove(); return; }
      this.toast = toast;
      const displayed = toast;
      void displayed.onDidDismiss().then(() => {
        if (this.toast === displayed) this.toast = undefined;
      }).catch(() => undefined);
      await displayed.present();
      if (this.destroyed || generation !== this.toastGeneration) await this.dismissToast(displayed);
    } catch {
      // Feedback must not change the outcome of a saved favorite.
      await this.dismissToast(toast);
    }
  }

  /** Saves the route with the direction currently shown, or removes it. Device-local only. */
  async toggleFavorite(): Promise<void> {
    const route = this.route();
    if (!route) return;
    try {
      if (this.isFavorite()) {
        await this.favorites.remove(route.id);
        await this.notifyFavorite('Removed from favorites.');
        return;
      }
      const result = await this.favorites.save(route.id, this.direction()?.id ?? null);
      await this.notifyFavorite(
        result === 'full'
          ? `You can save up to ${MAX_FAVORITES} favorite routes. Remove one to add this route.`
          : 'Saved to favorites on this device.',
      );
    } catch {
      await this.notifyFavorite('Couldn’t update favorites on this device. Please try again.');
    }
  }
}
