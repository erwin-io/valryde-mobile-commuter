import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { SessionService } from '../../core/auth/session.service';

/** Only known app screens can be resumed. No arbitrary redirect URLs or credentials. */
export interface AuthContinuationIntent {
  target: 'map' | 'routes';
  action: 'welcome' | 'route-vehicles' | 'place-search' | 'live-tracking' | 'trip-address';
  routeId?: string;
  directionId?: string;
  field?: 'origin' | 'destination';
  query?: string;
}

interface PendingIntent {
  intent: AuthContinuationIntent;
  expiresAt: number;
}

/** Long enough to verify email on the same app session; never persisted or placed in auth URLs. */
const INTENT_LIFETIME_MS = 30 * 60_000;

@Injectable({ providedIn: 'root' })
export class AuthContinuationService {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private pending: PendingIntent | null = null;
  private ready: PendingIntent | null = null;
  private readyGeneration: number | null = null;
  private attemptSequence = 0;
  private activeAttempt: { id: number; path: string } | null = null;
  private readonly resumedState = signal<AuthContinuationIntent | null>(null);
  readonly resumed = computed(() =>
    this.session.status() === 'signed-in' &&
    this.session.user()?.roles.includes('COMMUTER') &&
    this.readyGeneration === this.session.sessionGeneration()
      ? this.resumedState()
      : null,
  );

  constructor() {
    this.router.events.subscribe((event) => {
      if (
        event instanceof NavigationStart &&
        this.activeAttempt &&
        this.activeAttempt.path !== event.url.split('?')[0]
      ) {
        this.activeAttempt = null;
      }
      if (!(event instanceof NavigationEnd)) return;
      const path = event.urlAfterRedirects.split('?')[0];
      // Recovery, registration and native verification are all part of the same auth flow.
      const authPath =
        path.startsWith('/tabs/account/') ||
        path.startsWith('/auth/') ||
        path.startsWith('/native-email/') ||
        path.startsWith('/account/');
      if (this.pending && !authPath) this.pending = null;
      if (this.activeAttempt && this.activeAttempt.path !== path) this.activeAttempt = null;
      if (this.ready && path !== '/tabs/' + this.ready.intent.target) this.clearReady();
    });
  }

  requestSignIn(intent: AuthContinuationIntent): Promise<boolean> {
    return this.request(intent, 'sign-in');
  }

  requestRegistration(intent: AuthContinuationIntent): Promise<boolean> {
    return this.request(intent, 'register');
  }

  /** A form submit owns this attempt; a fresh intent or leaving its page invalidates it. */
  beginAttempt(): number | null {
    const path = this.router.url.split('?')[0];
    if (path !== '/tabs/account/sign-in' && path !== '/tabs/account/register') return null;
    if (this.activeAttempt) return null;
    const id = ++this.attemptSequence;
    this.activeAttempt = { id, path };
    return id;
  }

  isAttemptCurrent(id: number): boolean {
    return (
      this.activeAttempt?.id === id && this.activeAttempt.path === this.router.url.split('?')[0]
    );
  }

  endAttempt(id: number): void {
    if (this.activeAttempt?.id === id) this.activeAttempt = null;
  }

  /** Call only after a successful, verified session mutation by SessionService. */
  async completeSignIn(id: number): Promise<boolean> {
    if (this.session.status() !== 'signed-in' || !this.isAttemptCurrent(id)) return false;
    this.endAttempt(id);
    const pending = this.currentPending();
    this.pending = null;
    this.clearReady();
    if (!pending || !this.session.user()?.roles.includes('COMMUTER')) {
      return this.router.navigate(['/tabs/account'], { replaceUrl: true });
    }
    this.ready = pending;
    this.readyGeneration = this.session.sessionGeneration();
    this.resumedState.set(pending.intent);
    try {
      const navigated = await this.navigateTo(pending.intent);
      if (!navigated) this.clearReady();
      return navigated;
    } catch (error) {
      this.clearReady();
      throw error;
    }
  }

  /** One-shot UI instruction. It cannot grant authentication or location-sharing consent. */
  take(target: AuthContinuationIntent['target']): AuthContinuationIntent | null {
    const ready = this.ready;
    if (
      !ready ||
      ready.expiresAt <= Date.now() ||
      this.session.status() !== 'signed-in' ||
      !this.session.user()?.roles.includes('COMMUTER') ||
      this.readyGeneration !== this.session.sessionGeneration()
    ) {
      this.clearReady();
      return null;
    }
    if (ready.intent.target !== target) return null;
    this.clearReady();
    return ready.intent;
  }

  async exploreWithoutSignIn(): Promise<boolean> {
    const intent = this.currentPending()?.intent ?? { target: 'map', action: 'welcome' };
    this.cancel();
    return this.navigateTo(intent);
  }

  cancel(): void {
    this.activeAttempt = null;
    this.pending = null;
    this.clearReady();
  }

  private async request(
    intent: AuthContinuationIntent,
    screen: 'sign-in' | 'register',
  ): Promise<boolean> {
    this.clearReady();
    this.activeAttempt = null;
    const pending: PendingIntent = {
      intent: { ...intent, query: intent.query?.slice(0, 120) },
      expiresAt: Date.now() + INTENT_LIFETIME_MS,
    };
    this.pending = pending;
    try {
      const navigated = await this.router.navigate(['/tabs/account', screen], {
        replaceUrl: intent.action === 'welcome',
      });
      if (!navigated && this.pending === pending) this.pending = null;
      return navigated;
    } catch (error) {
      if (this.pending === pending) this.pending = null;
      throw error;
    }
  }

  private currentPending(): PendingIntent | null {
    if (this.pending && this.pending.expiresAt <= Date.now()) this.pending = null;
    return this.pending;
  }

  private clearReady(): void {
    this.ready = null;
    this.readyGeneration = null;
    this.resumedState.set(null);
  }

  private navigateTo(intent: AuthContinuationIntent): Promise<boolean> {
    const queryParams =
      intent.target === 'map' && intent.routeId
        ? { route: intent.routeId, direction: intent.directionId }
        : undefined;
    return this.router.navigate(['/tabs', intent.target], { queryParams, replaceUrl: true });
  }
}
