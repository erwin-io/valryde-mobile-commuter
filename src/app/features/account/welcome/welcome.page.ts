import { Component, InjectionToken, effect, inject, signal, untracked } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { addIcons } from 'ionicons';
import { busOutline, locationOutline, mapOutline } from 'ionicons/icons';
import { SessionService } from '../../../core/auth/session.service';
import { AuthContinuationService } from '../auth-continuation.service';

const WELCOME_KEY = 'valryde.commuter.welcome-seen';
export const WELCOME_PREFERENCES = new InjectionToken<Pick<typeof Preferences, 'get' | 'set'>>(
  'Welcome preferences',
  { providedIn: 'root', factory: () => Preferences },
);

@Component({
  selector: 'app-welcome-page',
  imports: [IonButton, IonContent, IonIcon, IonSpinner],
  templateUrl: './welcome.page.html',
  styleUrl: './welcome.page.scss',
})
export class WelcomePage {
  protected readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly continuation = inject(AuthContinuationService);
  private readonly preferences = inject(WELCOME_PREFERENCES);
  protected readonly leaving = signal(false);
  private readonly seen = signal<boolean | null>(null);
  private autoAttempted = false;

  constructor() {
    addIcons({ busOutline, locationOutline, mapOutline });
    void this.preferences
      .get({ key: WELCOME_KEY })
      .then(({ value }) => this.seen.set(value === 'yes'))
      .catch(() => this.seen.set(false));
    effect(() => {
      if (
        !this.autoAttempted &&
        !this.leaving() &&
        (this.seen() === true || this.session.status() === 'signed-in')
      ) {
        this.autoAttempted = true;
        untracked(() => void this.explore());
      }
    });
  }

  async explore(): Promise<void> {
    if (!this.beginDeparture()) return;
    this.continuation.cancel();
    await this.depart(() => this.router.navigate(['/tabs/map'], { replaceUrl: true }));
  }

  async authenticate(screen: 'sign-in' | 'register'): Promise<void> {
    if (this.session.status() === 'restoring' || !this.beginDeparture()) return;
    const intent = { target: 'map', action: 'welcome' } as const;
    await this.depart(() =>
      screen === 'sign-in'
        ? this.continuation.requestSignIn(intent)
        : this.continuation.requestRegistration(intent),
    );
  }

  private beginDeparture(): boolean {
    if (this.leaving()) return false;
    this.leaving.set(true);
    // This flag is not session or personal data; a storage failure must not block exploring.
    void this.preferences.set({ key: WELCOME_KEY, value: 'yes' }).catch(() => undefined);
    return true;
  }

  private async depart(navigate: () => Promise<boolean>): Promise<void> {
    try {
      if (await navigate()) return;
    } catch {
      // Remain on the welcome screen and allow another attempt.
    }
    this.leaving.set(false);
  }
}
