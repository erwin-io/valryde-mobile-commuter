import { DestroyRef, Injectable, Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import type { ActionSheetController } from '@ionic/angular/action-sheet-controller';
import type { AlertController } from '@ionic/angular/alert-controller';
import type { LoadingController } from '@ionic/angular/loading-controller';
import type { ModalController } from '@ionic/angular/modal-controller';
import { Platform } from '@ionic/angular/platform';
import type { PopoverController } from '@ionic/angular/popover-controller';
import { SessionService } from './auth/session.service';

type BackOverlays = {
  sheets: ActionSheetController;
  modals: ModalController;
  alerts: AlertController;
  loading: LoadingController;
  popovers: PopoverController;
};

const ROOT_PATHS = new Set(['/tabs/map', '/tabs/routes', '/tabs/favorites', '/tabs/account']);

/** Exact root pages only, ignoring query strings and fragments. */
export function mainScreenPath(url: string): string | null {
  const path = url.split(/[?#]/, 1)[0];
  return ROOT_PATHS.has(path) ? path : null;
}

/** A single native Android Back owner; Ionic normally handles overlays (100) and navigation (0). */
@Injectable({ providedIn: 'root' })
export class NativeRootBack {
  private readonly platform = inject(Platform);
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly injector = inject(Injector);
  private controllers?: Promise<BackOverlays>;
  private readonly destroy = inject(DestroyRef);
  private started = false;
  private pending = false;
  private disposed = false;
  private sheet?: HTMLIonActionSheetElement;
  private mapContext?: () => boolean;

  start(): void {
    if (this.started || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
    this.started = true;
    // Do not return the async promise: hardware Back must remain responsive while
    // the action sheet is presented, so Ionic's higher-priority handler can cancel it.
    const subscription = this.platform.backButton.subscribeWithPriority(10, next => { void this.onBack(next); });
    this.destroy.onDestroy(() => {
      this.disposed = true;
      subscription.unsubscribe();
      void this.dismissSheet(this.sheet);
      this.mapContext = undefined;
    });
  }

  registerMapContext(handler: () => boolean): () => void {
    this.mapContext = handler;
    return () => { if (this.mapContext === handler) this.mapContext = undefined; };
  }

  /** Defer overlay custom elements until Android actually presses Back. Web startup
   * and normal tab navigation must not pay for an otherwise unused action sheet. */
  private overlays(): Promise<BackOverlays> {
    return this.controllers ??= Promise.all([
      import('@ionic/angular/action-sheet-controller'), import('@ionic/angular/modal-controller'),
      import('@ionic/angular/alert-controller'), import('@ionic/angular/loading-controller'),
      import('@ionic/angular/popover-controller'),
    ]).then(([sheets, modals, alerts, loading, popovers]) => ({
      sheets: this.injector.get(sheets.ActionSheetController),
      modals: this.injector.get(modals.ModalController),
      alerts: this.injector.get(alerts.AlertController),
      loading: this.injector.get(loading.LoadingController),
      popovers: this.injector.get(popovers.PopoverController),
    })).catch(error => { this.controllers = undefined; throw error; });
  }

  private async blockedByOverlay(path: string, overlays: BackOverlays): Promise<boolean> {
    // Dismissible overlays already consume Back at Ionic priority 100. A deliberately
    // non-dismissible modal/loading dialog must not fall through to the root exit menu.
    const [modal, alert, loading, popover, sheet] = await Promise.all([
      overlays.modals.getTop(), overlays.alerts.getTop(), overlays.loading.getTop(), overlays.popovers.getTop(), overlays.sheets.getTop(),
    ]);
    return !!(alert || loading || popover || sheet || (modal && !(path === '/tabs/map' && modal.classList.contains('map-sheet'))));
  }

  private async onBack(next: () => void): Promise<void> {
    const path = mainScreenPath(this.router.url);
    if (!path) { next(); return; }
    if (this.pending || this.disposed) return;
    this.pending = true;
    const initialUrl = this.router.url;
    try {
      const overlays = await this.overlays();
      if (await this.blockedByOverlay(path, overlays) || this.disposed || this.router.url !== initialUrl) return;
      if (path === '/tabs/map') {
        if (this.mapContext?.()) return;
        // Route deep-link in transition: never treat nested route context as the app root.
        if (this.router.parseUrl(initialUrl).queryParams['route']) return;
      }
      const signedIn = this.session.status() === 'signed-in' && !!this.session.user();
      const generation = this.session.sessionGeneration();
      const sheet = await overlays.sheets.create({
        header: 'Leave VALRYDE?',
        buttons: [
          ...(signedIn ? [{ text: 'Logout', role: 'logout' }] : []),
          { text: 'Close app', role: 'destructive' },
          { text: 'Cancel', role: 'cancel' },
        ],
      });
      this.sheet = sheet;
      if (await this.blockedByOverlay(path, overlays) || this.disposed || this.router.url !== initialUrl) {
        await this.dismissSheet(sheet);
        return;
      }
      const dismissed = sheet.onDidDismiss();
      await sheet.present();
      const result = await dismissed;
      if (this.sheet === sheet) this.sheet = undefined;
      if (this.disposed || this.router.url !== initialUrl) return;
      if (result.role === 'destructive') {
        // Closing is not logging out; stored credentials remain untouched.
        const { App } = await import('@capacitor/app');
        if (!this.disposed && this.router.url === initialUrl) await App.exitApp();
      } else if (result.role === 'logout' && signedIn && this.session.status() === 'signed-in' &&
                 this.session.sessionGeneration() === generation) {
        // Canonical sign-out invalidates the current session and revokes/clears tokens.
        await this.session.signOut();
      }
    } catch {
      // Native bridge/overlay failures must never mutate session or leave a stuck overlay.
      await this.dismissSheet(this.sheet);
    } finally { this.pending = false; }
  }

  private async dismissSheet(sheet?: HTMLIonActionSheetElement): Promise<void> {
    if (!sheet) return;
    if (this.sheet === sheet) this.sheet = undefined;
    try { if (!(await sheet.dismiss(undefined, 'cancel'))) sheet.remove(); }
    catch { sheet.remove(); }
  }
}
