import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { testUser } from '../../core/auth/auth.test-helpers';
import { SessionService, SessionStatus } from '../../core/auth/session.service';
import { AuthContinuationService } from './auth-continuation.service';

describe('AuthContinuationService', () => {
  let status: ReturnType<typeof signal<SessionStatus>>;
  let user: ReturnType<typeof signal<typeof testUser | null>>;
  let generation: number;
  let events: Subject<NavigationEnd>;
  let router: { navigate: ReturnType<typeof vi.fn>; events: Subject<NavigationEnd>; url: string };
  let service: AuthContinuationService;

  beforeEach(() => {
    status = signal<SessionStatus>('signed-out');
    user = signal<typeof testUser | null>(null);
    generation = 0;
    events = new Subject();
    router = { navigate: vi.fn(async () => true), events, url: '/tabs/map' };
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        {
          provide: SessionService,
          useValue: { status, user, sessionGeneration: () => generation },
        },
      ],
    });
    service = TestBed.inject(AuthContinuationService);
  });

  function visit(url: string): void {
    router.url = url;
    events.next(new NavigationEnd(1, url, url));
  }

  function authenticate(): void {
    status.set('signed-in');
    user.set(testUser);
  }

  it('returns to the exact selected map route/direction, only after authentication', async () => {
    const intent = {
      target: 'map',
      action: 'route-vehicles',
      routeId: 'r1',
      directionId: 'd2',
    } as const;
    await service.requestSignIn(intent);
    expect(router.navigate).toHaveBeenCalledWith(['/tabs/account', 'sign-in'], {
      replaceUrl: false,
    });
    visit('/tabs/account/sign-in');
    const attempt = service.beginAttempt()!;
    expect(await service.completeSignIn(attempt)).toBe(false);
    expect(service.take('map')).toBeNull();
    authenticate();
    expect(await service.completeSignIn(attempt)).toBe(true);
    expect(router.navigate).toHaveBeenLastCalledWith(['/tabs', 'map'], {
      queryParams: { route: 'r1', direction: 'd2' },
      replaceUrl: true,
    });
    expect(service.resumed()).toMatchObject(intent);
    expect(service.take('routes')).toBeNull();
    expect(service.take('map')).toMatchObject(intent);
    expect(service.take('map')).toBeNull();
    expect(service.resumed()).toBeNull();
  });

  it('keeps a trip search intention through registration, verification and sign in', async () => {
    const intent = {
      target: 'routes',
      action: 'trip-address',
      field: 'destination',
      query: 'Urgello',
    } as const;
    await service.requestSignIn(intent);
    visit('/tabs/account/register');
    visit('/native-email/verify/ephemeral-id');
    visit('/tabs/account/sign-in');
    const attempt = service.beginAttempt()!;
    authenticate();
    await service.completeSignIn(attempt);
    expect(router.navigate).toHaveBeenLastCalledWith(['/tabs', 'routes'], {
      queryParams: undefined,
      replaceUrl: true,
    });
    expect(service.take('routes')).toMatchObject(intent);
  });

  it('clears the intention when the user abandons auth; a late result cannot hijack another tab', async () => {
    await service.requestSignIn({ target: 'map', action: 'route-vehicles', routeId: 'r' });
    visit('/tabs/account/sign-in');
    const attempt = service.beginAttempt()!;
    visit('/tabs/favorites');
    const calls = router.navigate.mock.calls.length;
    authenticate();
    expect(await service.completeSignIn(attempt)).toBe(false);
    expect(router.navigate).toHaveBeenCalledTimes(calls);
    expect(service.resumed()).toBeNull();
    expect(service.take('map')).toBeNull();
  });

  it('binds the completion to its submit attempt rather than a later requested intention', async () => {
    await service.requestSignIn({ target: 'map', action: 'route-vehicles', routeId: 'old' });
    visit('/tabs/account/sign-in');
    const oldAttempt = service.beginAttempt()!;
    visit('/tabs/map');
    await service.requestSignIn({ target: 'routes', action: 'trip-address', query: 'new place' });
    visit('/tabs/account/sign-in');
    const newAttempt = service.beginAttempt()!;
    expect(service.isAttemptCurrent(oldAttempt)).toBe(false);
    expect(service.isAttemptCurrent(newAttempt)).toBe(true);
    authenticate();
    expect(await service.completeSignIn(oldAttempt)).toBe(false);
    expect(service.resumed()).toBeNull();
    expect(await service.completeSignIn(newAttempt)).toBe(true);
    expect(service.take('routes')).toMatchObject({ query: 'new place' });
  });

  it('guest exit restores the selected route but never marks a protected action resumed', async () => {
    const intent = {
      target: 'map',
      action: 'live-tracking',
      routeId: 'r',
      directionId: 'd',
    } as const;
    await service.requestSignIn(intent);
    visit('/tabs/account/sign-in');
    await service.exploreWithoutSignIn();
    expect(router.navigate).toHaveBeenLastCalledWith(['/tabs', 'map'], {
      queryParams: { route: 'r', direction: 'd' },
      replaceUrl: true,
    });
    expect(service.resumed()).toBeNull();
    expect(service.take('map')).toBeNull();
  });

  it('cannot consume a ready continuation after session invalidation', async () => {
    await service.requestSignIn({ target: 'routes', action: 'place-search', query: 'Parkmall' });
    visit('/tabs/account/sign-in');
    const attempt = service.beginAttempt()!;
    authenticate();
    await service.completeSignIn(attempt);
    status.set('signed-out');
    user.set(null);
    generation++;
    expect(service.resumed()).toBeNull();
    expect(service.take('routes')).toBeNull();
  });

  it('expires an old pending intention instead of reopening an unrelated trip', async () => {
    vi.useFakeTimers();
    try {
      await service.requestSignIn({ target: 'routes', action: 'place-search' });
      visit('/tabs/account/sign-in');
      const attempt = service.beginAttempt()!;
      vi.advanceTimersByTime(30 * 60_000 + 1);
      authenticate();
      await service.completeSignIn(attempt);
      expect(router.navigate).toHaveBeenLastCalledWith(['/tabs/account'], { replaceUrl: true });
      expect(service.resumed()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
