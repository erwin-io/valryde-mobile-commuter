import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthApiService, AuthUser, TokenBundle } from './auth-api.service';
import { REFRESH_TOKEN_STORE } from './refresh-token-store';

export type SessionStatus = 'restoring' | 'signed-out' | 'signed-in' | 'restore-failed';

/** Refresh this long before the access token's stated expiry to absorb clock skew and latency. */
const EXPIRY_MARGIN_MS = 30_000;

/**
 * The commuter's session. The server stays authoritative for roles and account state;
 * this only holds tokens and the last user payload the API returned.
 *
 * Every sign-in, refresh and restore captures the current `generation`. Signing out (or any local
 * clear) bumps it synchronously, so results that arrive later are discarded instead of signing the
 * user back in. Storage operations run strictly in order, so a clear is never overtaken by a slow write.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly api = inject(AuthApiService);
  private readonly store = inject(REFRESH_TOKEN_STORE);

  readonly status = signal<SessionStatus>('restoring');
  readonly user = signal<AuthUser | null>(null);
  /** True when the server ended the session (revoked/expired refresh token), not the user. */
  readonly endedByServer = signal(false);

  private accessToken: string | null = null;
  private accessExpiresAt = 0;
  private rotation?: Promise<void>;
  private googleInFlight = false;
  private generation = 0;
  private storage: Promise<unknown> = Promise.resolve();

  /** Called once at launch: rotate a stored refresh token into a fresh session, if any. */
  async restore(): Promise<void> {
    const generation = this.generation;
    this.status.set('restoring');
    let token: string | null;
    try {
      token = await this.queue(() => this.store.read());
    } catch {
      // Native secure storage can be temporarily unavailable (for example while the device is
      // locked). Keep the session recoverable and never leave the account page stuck restoring.
      if (generation === this.generation) this.status.set('restore-failed');
      return;
    }
    if (generation !== this.generation) return;
    if (!token) {
      this.status.set('signed-out');
      return;
    }
    try {
      await this.refresh();
    } catch {
      // A dead token already signed us out; otherwise (offline, server down) keep it and let the user retry.
      if (generation === this.generation && this.status() !== 'signed-out')
        this.status.set('restore-failed');
    }
  }

  async signIn(
    email: string,
    password: string,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    const generation = this.generation;
    if (!isCurrent()) return;
    await this.apply(await firstValueFrom(this.api.login(email, password)), generation, isCurrent);
  }

  async signInWithGoogle(
    requestIdToken: () => Promise<string | null>,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> {
    if (this.googleInFlight || !isCurrent()) return false;
    this.googleInFlight = true;
    const generation = this.generation;
    try {
      const idToken = await requestIdToken();
      if (idToken === null || generation !== this.generation || !isCurrent()) return false;
      await this.apply(await firstValueFrom(this.api.googleLogin(idToken)), generation, isCurrent);
      return generation === this.generation && isCurrent() && this.status() === 'signed-in';
    } finally {
      this.googleInFlight = false;
    }
  }

  /**
   * Rotates the refresh token. Serialized so concurrent callers share one rotation: reusing a
   * rotated token is answered with 401 SESSION_REVOKED and revokes the whole token family.
   */
  refresh(): Promise<void> {
    if (!this.rotation) {
      const rotation = this.rotate(this.generation).finally(() => {
        if (this.rotation === rotation) this.rotation = undefined;
      });
      this.rotation = rotation;
    }
    return this.rotation;
  }

  /** A usable access token for a protected call, refreshing first when it is (nearly) expired. */
  async validAccessToken(): Promise<string | null> {
    if (this.accessToken && Date.now() < this.accessExpiresAt - EXPIRY_MARGIN_MS)
      return this.accessToken;
    if (this.status() !== 'signed-in') return null;
    await this.refresh();
    return this.accessToken;
  }

  /** Ends the session on this device. Local state is cleared at once, whatever the network outcome. */
  async signOut(): Promise<void> {
    this.invalidate(false);
    // Queued behind any pending write, so this reads (and revokes) the token that was actually
    // stored. Both operations are best-effort: the in-memory session always ends, while a readable
    // token is still revoked even if native removal fails.
    const token = await this.queue(async () => {
      let existing: string | null = null;
      try {
        existing = await this.store.read();
      } catch {
        // Still attempt removal below.
      }
      // Read and clear are one ordered storage operation: a newer login cannot write between them.
      await this.store.clear().catch(() => undefined);
      return existing;
    });
    if (token) await this.revoke(token);
  }

  /** Snapshot the session identity epoch before asynchronous challenge requests. */
  sessionGeneration(): number {
    return this.generation;
  }

  /** Accepts a newer user payload only for the account that is still signed in. */
  setUser(user: AuthUser): void {
    if (this.status() === 'signed-in' && this.user()?.id === user.id) this.user.set(user);
  }

  /** Forget tokens locally, e.g. after a password change revoked every session server-side. */
  async clearLocal(endedByServer = false): Promise<void> {
    this.invalidate(endedByServer);
    await this.queue(() => this.store.clear()).catch(() => undefined);
  }

  /** Synchronously ends the current generation: later results from it are ignored. */
  private invalidate(endedByServer: boolean): void {
    this.generation++;
    this.endedByServer.set(endedByServer);
    this.rotation = undefined;
    this.accessToken = null;
    this.accessExpiresAt = 0;
    this.user.set(null);
    this.status.set('signed-out');
  }

  private async rotate(generation: number): Promise<void> {
    const token = await this.queue(() => this.store.read());
    if (generation !== this.generation) return;
    if (!token) {
      await this.clearLocal();
      throw new Error('No stored session');
    }
    let bundle: TokenBundle;
    try {
      bundle = await firstValueFrom(this.api.refresh(token));
    } catch (error) {
      // 400/401/403: the refresh token is invalid, revoked or the account is blocked. Network errors,
      // 5xx and rate limits (429, or 500 under defect D1) keep the token so a later retry can succeed.
      const dead = error instanceof HttpErrorResponse && [400, 401, 403].includes(error.status);
      if (dead && generation === this.generation) await this.clearLocal(true);
      throw error;
    }
    await this.apply(bundle, generation);
  }

  private async apply(
    bundle: TokenBundle,
    generation: number,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    if (generation !== this.generation || !isCurrent()) {
      // An invalidated session or abandoned login must not store the token the server issued.
      await this.revoke(bundle.refreshToken);
      return;
    }
    let persisted: boolean;
    try {
      persisted = await this.queue(async () => {
        if (generation !== this.generation || !isCurrent()) return false;
        await this.store.write(bundle.refreshToken);
        if (generation === this.generation && !isCurrent()) {
          // Cancelled during a slow secure-store write: clear before a newer queued write can run.
          await this.store.clear().catch(() => undefined);
          return false;
        }
        return true;
      });
    } catch (error) {
      // A refresh is already rotated by the server at this point. Never claim a durable session
      // when its replacement token could not be stored, and revoke the newly issued token so it
      // cannot be stranded outside client control.
      await this.revoke(bundle.refreshToken);
      if (generation === this.generation && isCurrent()) {
        this.invalidate(false);
        await this.queue(() => this.store.clear()).catch(() => undefined);
      }
      throw error;
    }
    if (!persisted) {
      await this.revoke(bundle.refreshToken);
      return;
    }
    // Signed out during the write: the queued sign-out read, revoked and cleared this token.
    if (generation !== this.generation) return;
    if (!isCurrent()) {
      // Cancellation may land after the queued operation. Do not clear a newer session's token.
      await this.queue(async () => {
        if ((await this.store.read()) === bundle.refreshToken) await this.store.clear();
      }).catch(() => undefined);
      await this.revoke(bundle.refreshToken);
      return;
    }
    this.accessToken = bundle.accessToken;
    this.accessExpiresAt = Date.now() + bundle.accessTokenExpiresIn * 1000;
    this.user.set(bundle.user);
    this.endedByServer.set(false);
    this.status.set('signed-in');
  }

  /** Best-effort server-side revocation; local state never depends on it. */
  private async revoke(refreshToken: string): Promise<void> {
    await firstValueFrom(this.api.logout(refreshToken)).catch(() => undefined);
  }

  /** Runs refresh-token storage operations one at a time, in call order. */
  private queue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.storage.then(operation, operation);
    this.storage = result.catch(() => undefined);
    return result;
  }
}
