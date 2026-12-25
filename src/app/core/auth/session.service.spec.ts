import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthApiService, TokenBundle } from './auth-api.service';
import { bundle, testUser } from './auth.test-helpers';
import {
  REFRESH_TOKEN_STORE,
  RefreshTokenStore,
  memoryRefreshTokenStore,
} from './refresh-token-store';
import { SessionService } from './session.service';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

/** Lets pending promise chains (await, firstValueFrom, queued storage) run to completion. */
const flush = () => new Promise((resolve) => setTimeout(resolve));

const revoked = () =>
  new HttpErrorResponse({
    status: 401,
    error: { error: { code: 'SESSION_REVOKED', requestId: 'r' } },
  });

describe('SessionService', () => {
  const api = { login: vi.fn(), googleLogin: vi.fn(), refresh: vi.fn(), logout: vi.fn() };
  let store: ReturnType<typeof memoryRefreshTokenStore>;
  let session: SessionService;

  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    store = memoryRefreshTokenStore();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthApiService, useValue: api },
        { provide: REFRESH_TOKEN_STORE, useValue: store },
      ],
    });
    session = TestBed.inject(SessionService);
  });

  it('signs in, keeps the access token in memory and stores only the refresh token', async () => {
    api.login.mockReturnValue(of(bundle(1)));
    await session.signIn('rider@example.test', 'correct horse battery');
    expect(session.status()).toBe('signed-in');
    expect(session.user()?.email).toBe('rider@example.test');
    expect(await store.read()).toBe('refresh-1');
    expect(await session.validAccessToken()).toBe('access-1');
  });

  it('exchanges and stores a VALRYDE session for Google sign-in', async () => {
    api.googleLogin.mockReturnValue(of(bundle(1)));
    expect(await session.signInWithGoogle(async () => 'fixture-token')).toBe(true);
    expect(api.googleLogin).toHaveBeenCalledWith('fixture-token');
    expect(await store.read()).toBe('refresh-1');
  });
  it('does not exchange a cancelled chooser', async () => {
    expect(await session.signInWithGoogle(async () => null)).toBe(false);
    expect(api.googleLogin).not.toHaveBeenCalled();
  });
  it('ignores a chooser resolving after signout and prevents duplicate chooser requests', async () => {
    const chooser = deferred<string>();
    const pending = session.signInWithGoogle(() => chooser.promise);
    expect(await session.signInWithGoogle(async () => 'duplicate')).toBe(false);
    await session.signOut();
    chooser.resolve('late-token');
    expect(await pending).toBe(false);
    expect(api.googleLogin).not.toHaveBeenCalled();
    expect(await store.read()).toBeNull();
  });
  it('revokes a Google exchange resolving after signout', async () => {
    const later = new Subject<TokenBundle>();
    api.googleLogin.mockReturnValue(later);
    api.logout.mockReturnValue(of(null));
    const pending = session.signInWithGoogle(async () => 'token');
    await flush();
    await session.signOut();
    later.next(bundle(1));
    expect(await pending).toBe(false);
    expect(api.logout).toHaveBeenCalledWith('refresh-1');
    expect(await store.read()).toBeNull();
  });
  it('restores a stored session by rotating the refresh token', async () => {
    await store.write('refresh-0');
    api.refresh.mockReturnValue(of(bundle(1)));
    await session.restore();
    expect(api.refresh).toHaveBeenCalledWith('refresh-0');
    expect(session.status()).toBe('signed-in');
    expect(await store.read()).toBe('refresh-1');
  });

  it('is signed out at launch when nothing is stored', async () => {
    await session.restore();
    expect(session.status()).toBe('signed-out');
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it('shares one rotation between concurrent refreshes (rotated tokens must not be reused)', async () => {
    await store.write('refresh-0');
    const response = new Subject<TokenBundle>();
    api.refresh.mockReturnValue(response);
    const first = session.refresh();
    const second = session.refresh();
    await flush(); // the refresh request is now in flight
    response.next(bundle(1));
    response.complete();
    await Promise.all([first, second]);
    expect(api.refresh).toHaveBeenCalledOnce();
    expect(await store.read()).toBe('refresh-1');
  });

  it('signs out locally when the refresh token is revoked, and records that the server ended it', async () => {
    await store.write('refresh-0');
    api.refresh.mockReturnValue(throwError(revoked));
    await session.restore();
    expect(session.status()).toBe('signed-out');
    expect(session.endedByServer()).toBe(true);
    expect(await store.read()).toBeNull();

    api.login.mockReturnValue(of(bundle(1)));
    await session.signIn('rider@example.test', 'correct horse battery');
    expect(session.endedByServer()).toBe(false);
    api.logout.mockReturnValue(of(null));
    await session.signOut();
    expect(session.endedByServer()).toBe(false); // a user sign-out is not a server-ended session
  });

  it('keeps the refresh token when the network or server fails, and reports restore-failed', async () => {
    await store.write('refresh-0');
    api.refresh.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    await session.restore();
    expect(session.status()).toBe('restore-failed');
    expect(await store.read()).toBe('refresh-0');
  });

  it('settles as restore-failed when native secure storage cannot be read', async () => {
    const unavailable: RefreshTokenStore = {
      read: vi.fn().mockRejectedValue(new Error('keystore unavailable')),
      write: vi.fn(),
      clear: vi.fn(),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthApiService, useValue: api },
        { provide: REFRESH_TOKEN_STORE, useValue: unavailable },
      ],
    });
    session = TestBed.inject(SessionService);

    await session.restore();

    expect(session.status()).toBe('restore-failed');
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it('revokes an issued token and remains signed out when secure storage cannot persist it', async () => {
    const unavailable: RefreshTokenStore = {
      read: vi.fn().mockResolvedValue(null),
      write: vi.fn().mockRejectedValue(new Error('keystore full')),
      clear: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthApiService, useValue: api },
        { provide: REFRESH_TOKEN_STORE, useValue: unavailable },
      ],
    });
    session = TestBed.inject(SessionService);
    api.login.mockReturnValue(of(bundle(1)));
    api.logout.mockReturnValue(of(null));

    await expect(session.signIn('rider@example.test', 'correct horse battery')).rejects.toThrow(
      'keystore full',
    );

    expect(session.status()).toBe('signed-out');
    expect(session.user()).toBeNull();
    expect(api.logout).toHaveBeenCalledWith('refresh-1');
    expect(unavailable.clear).toHaveBeenCalled();
  });

  it('revokes a readable token even when native removal fails during sign-out', async () => {
    const failingClear: RefreshTokenStore = {
      read: vi.fn().mockResolvedValue('refresh-1'),
      write: vi.fn(),
      clear: vi.fn().mockRejectedValue(new Error('keystore unavailable')),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthApiService, useValue: api },
        { provide: REFRESH_TOKEN_STORE, useValue: failingClear },
      ],
    });
    session = TestBed.inject(SessionService);
    api.logout.mockReturnValue(of(null));

    await expect(session.signOut()).resolves.toBeUndefined();

    expect(api.logout).toHaveBeenCalledWith('refresh-1');
    expect(session.status()).toBe('signed-out');
  });

  it('refreshes before a protected call when the access token is about to expire', async () => {
    vi.useFakeTimers();
    try {
      api.login.mockReturnValue(of(bundle(1, 60)));
      await session.signIn('rider@example.test', 'correct horse battery');
      vi.advanceTimersByTime(31_000); // inside the 30 s safety margin
      api.refresh.mockReturnValue(of(bundle(2)));
      expect(await session.validAccessToken()).toBe('access-2');
      expect(api.refresh).toHaveBeenCalledWith('refresh-1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a late profile update for a user who already signed out', async () => {
    api.login.mockReturnValue(of(bundle(1)));
    await session.signIn('rider@example.test', 'correct horse battery');
    api.logout.mockReturnValue(of(null));
    await session.signOut();
    session.setUser({ ...testUser, displayName: 'Late' });
    expect(session.user()).toBeNull();
  });

  it('clears local state on sign-out even when the logout call fails', async () => {
    api.login.mockReturnValue(of(bundle(1)));
    await session.signIn('rider@example.test', 'correct horse battery');
    api.logout.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    await session.signOut();
    expect(api.logout).toHaveBeenCalledWith('refresh-1');
    expect(session.status()).toBe('signed-out');
    expect(session.user()).toBeNull();
    expect(await store.read()).toBeNull();
    expect(await session.validAccessToken()).toBeNull();
  });

  // Regression suite for the PR #4 Tech Lead finding: no late auth result may outlive a sign-out.
  describe('session lifecycle races', () => {
    beforeEach(() => api.logout.mockReturnValue(of(null)));

    async function signedIn(expiresIn = 900) {
      api.login.mockReturnValue(of(bundle(1, expiresIn)));
      await session.signIn('rider@example.test', 'correct horse battery');
    }

    async function expectSignedOutAndEmpty() {
      expect(session.status()).toBe('signed-out');
      expect(session.user()).toBeNull();
      expect(await session.validAccessToken()).toBeNull();
      expect(await store.read()).toBeNull();
    }

    it('C-RACE-01: a refresh that resolves after sign-out cannot sign in again or store its token', async () => {
      await signedIn();
      const response = new Subject<TokenBundle>();
      api.refresh.mockReturnValue(response);
      const refreshing = session.refresh();
      await flush(); // the refresh request is now in flight
      await session.signOut();
      response.next(bundle(2));
      await refreshing;
      await flush();
      await expectSignedOutAndEmpty();
      // The orphaned token the server just issued is revoked rather than left valid.
      expect(api.logout).toHaveBeenCalledWith('refresh-2');
    });

    it('C-RACE-02: callers sharing one refresh cannot restore the session after sign-out', async () => {
      await signedIn();
      const response = new Subject<TokenBundle>();
      api.refresh.mockReturnValue(response);
      const callers = [session.refresh(), session.refresh(), session.refresh()];
      await flush();
      expect(api.refresh).toHaveBeenCalledOnce();
      await session.signOut();
      response.next(bundle(2));
      await Promise.allSettled(callers);
      await flush();
      await expectSignedOutAndEmpty();
      // A refresh started after sign-out must not join the stale in-flight one.
      await expect(session.refresh()).rejects.toThrow();
      expect(api.refresh).toHaveBeenCalledOnce();
    });

    it('C-RACE-03: a sign-in that resolves after the session was cancelled cannot authenticate', async () => {
      const response = new Subject<TokenBundle>();
      api.login.mockReturnValue(response);
      const signingIn = session.signIn('rider@example.test', 'correct horse battery');
      await flush();
      await session.signOut();
      response.next(bundle(1));
      await signingIn.catch(() => undefined);
      await flush();
      await expectSignedOutAndEmpty();
      expect(api.logout).toHaveBeenCalledWith('refresh-1');
    });

    it('C-RACE-04: a slow native secure-storage write cannot resurrect a signed-out session', async () => {
      const inner = memoryRefreshTokenStore();
      const gate = deferred();
      const slow: RefreshTokenStore = {
        read: () => inner.read(),
        clear: () => inner.clear(),
        write: async (token) => {
          await gate.promise; // e.g. Keychain/Keystore latency
          await inner.write(token);
        },
      };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: AuthApiService, useValue: api },
          { provide: REFRESH_TOKEN_STORE, useValue: slow },
        ],
      });
      session = TestBed.inject(SessionService);
      store = inner;

      api.login.mockReturnValue(of(bundle(1)));
      const signingIn = session.signIn('rider@example.test', 'correct horse battery');
      await flush(); // the token write is now pending
      const signingOut = session.signOut();
      gate.resolve();
      await Promise.allSettled([signingIn, signingOut]);
      await flush();
      await expectSignedOutAndEmpty();
      // Sign-out waited for the write, so it revoked the token that was actually stored.
      expect(api.logout).toHaveBeenCalledWith('refresh-1');
    });

    it('revokes an abandoned login result instead of overwriting a later accepted login', async () => {
      let active = true;
      const oldResponse = new Subject<TokenBundle>();
      api.login.mockReturnValueOnce(oldResponse).mockReturnValueOnce(of(bundle(2)));
      const signingIn = session.signIn('first@example.test', 'old password', () => active);
      await flush();
      active = false;
      await session.signIn('second@example.test', 'new password');
      oldResponse.next(bundle(1));
      await signingIn;
      expect(await store.read()).toBe('refresh-2');
      expect(await session.validAccessToken()).toBe('access-2');
      expect(api.logout).toHaveBeenCalledWith('refresh-1');
    });

    it('clears a cancelled login during a slow secure-store write without deleting the newer token', async () => {
      const inner = memoryRefreshTokenStore();
      const gate = deferred();
      const slow: RefreshTokenStore = {
        ...inner,
        write: async (token) => {
          if (token === 'refresh-1') await gate.promise;
          await inner.write(token);
        },
      };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: AuthApiService, useValue: api },
          { provide: REFRESH_TOKEN_STORE, useValue: slow },
        ],
      });
      session = TestBed.inject(SessionService);
      let active = true;
      api.login.mockReturnValueOnce(of(bundle(1))).mockReturnValueOnce(of(bundle(2)));
      const first = session.signIn('first@example.test', 'old password', () => active);
      await flush();
      active = false;
      const second = session.signIn('second@example.test', 'new password');
      gate.resolve();
      await Promise.all([first, second]);
      expect(await inner.read()).toBe('refresh-2');
      expect(await session.validAccessToken()).toBe('access-2');
      expect(api.logout).toHaveBeenCalledWith('refresh-1');
    });

    it('does not exchange an abandoned Google chooser', async () => {
      let active = true;
      const chooser = deferred<string>();
      const signingIn = session.signInWithGoogle(
        () => chooser.promise,
        () => active,
      );
      active = false;
      chooser.resolve('late-google-id-token');
      expect(await signingIn).toBe(false);
      expect(api.googleLogin).not.toHaveBeenCalled();
    });

    it('does not clear a later login when signout is waiting on a slow secure-store read', async () => {
      const inner = memoryRefreshTokenStore();
      await inner.write('refresh-old');
      const gate = deferred();
      const slow: RefreshTokenStore = {
        ...inner,
        read: async () => {
          await gate.promise;
          return inner.read();
        },
      };
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: AuthApiService, useValue: api },
          { provide: REFRESH_TOKEN_STORE, useValue: slow },
        ],
      });
      session = TestBed.inject(SessionService);
      api.login.mockReturnValue(of(bundle(2)));
      const signingOut = session.signOut();
      const signingIn = session.signIn('second@example.test', 'new password');
      await flush();
      gate.resolve();
      await Promise.all([signingOut, signingIn]);
      expect(await inner.read()).toBe('refresh-2');
      expect(api.logout).toHaveBeenCalledWith('refresh-old');
      expect(session.status()).toBe('signed-in');
    });

    it('C-RACE-05: a legitimate refresh rotates once for concurrent callers and stays signed in', async () => {
      vi.useFakeTimers();
      try {
        await signedIn(60);
        vi.advanceTimersByTime(31_000);
        const response = new Subject<TokenBundle>();
        api.refresh.mockReturnValue(response);
        const tokens = Promise.all([
          session.validAccessToken(),
          session.validAccessToken(),
          session.validAccessToken(),
        ]);
        await vi.advanceTimersByTimeAsync(0);
        response.next(bundle(2));
        expect(await tokens).toEqual(['access-2', 'access-2', 'access-2']);
        expect(api.refresh).toHaveBeenCalledOnce();
        expect(api.refresh).toHaveBeenCalledWith('refresh-1');
        expect(session.status()).toBe('signed-in');
        expect(await store.read()).toBe('refresh-2');
        expect(api.logout).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('C-RACE-06: a revoked refresh signs out; an outage, server error or rate limit keeps the session recoverable', async () => {
      await signedIn(0);
      api.refresh.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
      await expect(session.refresh()).rejects.toMatchObject({ status: 0 });
      api.refresh.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
      await expect(session.refresh()).rejects.toMatchObject({ status: 503 });
      // Rate limits are 429 RATE_LIMITED since valryde-api 34cc664 (defect D1 fix); still recoverable.
      api.refresh.mockReturnValueOnce(
        throwError(
          () => new HttpErrorResponse({ status: 429, error: { error: { code: 'RATE_LIMITED' } } }),
        ),
      );
      await expect(session.refresh()).rejects.toMatchObject({ status: 429 });
      expect(session.status()).toBe('signed-in');
      expect(await store.read()).toBe('refresh-1');

      api.refresh.mockReturnValueOnce(throwError(revoked));
      await expect(session.refresh()).rejects.toMatchObject({ status: 401 });
      await expectSignedOutAndEmpty();
    });
  });
});
