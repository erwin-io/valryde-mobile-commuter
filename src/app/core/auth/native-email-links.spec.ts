import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { APP_CONFIG } from '../app-config';
import {
  NativeEmailLinks,
  attachNativeEmailReceiver,
  parseNativeEmailLink,
} from './native-email-links';
const token = 'A'.repeat(43);
const host = 'https://valryde-api.vercel.app';
const url = host + '/auth/verify-email#token=' + token;

describe('strict native email links', () => {
  it.each([
    ['/auth/verify-email', 'verify-email', '/native-email/verify'],
    ['/auth/reset-password', 'reset-password', '/native-email/reset'],
    ['/account/confirm-email-change', 'confirm-email-change', '/native-email/confirm'],
  ])('accepts exact %s', (path, kind, route) => {
    expect(parseNativeEmailLink(host + path + '#token=' + token)).toEqual({ kind, route, token });
  });
  it.each([
    host + '/auth/verify-email?token=' + token,
    'http://valryde-api.vercel.app/auth/verify-email#token=' + token,
    'https://valryde-api.vercel.app.evil.test/auth/verify-email#token=' + token,
    'https://evil.test@valryde-api.vercel.app/auth/verify-email#token=' + token,
    'https://valryde-api.vercel.app:443/auth/verify-email#token=' + token,
    host + '/auth/verify-email/#token=' + token,
    host + '/auth/%76erify-email#token=' + token,
    host + '/auth/../auth/verify-email#token=' + token,
    host + '/auth/verify-email#token=' + token + '&token=' + token,
    host + '/auth/verify-email#token=' + token + '&other=x',
    host + '/auth/verify-email#token=' + token + '#',
    host + '/auth/verify-email#token=' + token + '%20',
    host + '/auth/verify-email#token=short',
    host + '/auth/verify-email#token=' + token + '\n',
    host + '/api/auth/verify-email#token=' + token,
  ])('rejects noncanonical URL %s', (raw) => expect(parseNativeEmailLink(raw)).toBeUndefined());
  it('registers warm listener before reading cold launch and delivers cold', async () => {
    const accept = vi.fn();
    let callback!: (event: { url: string }) => void;
    await attachNativeEmailReceiver(
      {
        addListener: vi.fn(async (_name, cb) => {
          callback = cb;
        }),
        getLaunchUrl: vi.fn(async () => ({ url })),
      },
      accept,
    );
    callback({ url: host + '/auth/reset-password#token=' + token });
    expect(accept.mock.calls).toEqual([[url], [host + '/auth/reset-password#token=' + token]]);
  });
  it('ignores cold launch once the user has navigated elsewhere', async () => {
    const accept = vi.fn();
    await attachNativeEmailReceiver(
      {
        addListener: vi.fn(async () => undefined),
        getLaunchUrl: vi.fn(async () => ({ url })),
      },
      accept,
      () => false,
    );
    expect(accept).not.toHaveBeenCalled();
  });
  it('does not overwrite warm event with stale cold launch', async () => {
    const accept = vi.fn();
    let callback!: (event: { url: string }) => void;
    const warm = host + '/auth/reset-password#token=' + token;
    await attachNativeEmailReceiver(
      {
        addListener: vi.fn(async (_name, cb) => {
          callback = cb;
        }),
        getLaunchUrl: vi.fn(async () => {
          callback({ url: warm });
          return { url };
        }),
      },
      accept,
    );
    expect(accept.mock.calls).toEqual([[warm]]);
  });
});
describe('memory-only native email challenge handoff', () => {
  let router: {
    navigated: boolean;
    events: Subject<unknown>;
    navigateByUrl: ReturnType<typeof vi.fn>;
  };
  function setup(enabled: boolean) {
    router = { navigated: true, events: new Subject(), navigateByUrl: vi.fn(async () => true) };
    TestBed.configureTestingModule({
      providers: [
        { provide: APP_CONFIG, useValue: { verifiedNativeEmailLinks: enabled } },
        { provide: Router, useValue: router },
      ],
    });
    return TestBed.inject(NativeEmailLinks);
  }
  afterEach(() => vi.useRealTimers());
  it('fails closed when disabled', async () => {
    const service = setup(false);
    await service.receive(url);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
  it('uses no token in URL or router state and consumes only matching handoff once', async () => {
    vi.useFakeTimers();
    const service = setup(true);
    await service.receive(url);
    const [route, options] = router.navigateByUrl.mock.calls[0];
    expect(route).toMatch(/^\/native-email\/verify\//);
    expect(route).not.toContain(token);
    expect(options).toEqual({ replaceUrl: true });
    const attempt = route.split('/').at(-1);
    expect(service.take(attempt, 'reset-password')).toBeUndefined();
    expect(service.take(attempt, 'verify-email')).toBe(token);
    expect(service.take(attempt, 'verify-email')).toBeUndefined();
    await service.receive(url);
    expect(router.navigateByUrl).toHaveBeenCalledOnce();
  });
  it('invalidates old handoff for new navigation; expires unused handoffs', async () => {
    vi.useFakeTimers();
    const service = setup(true);
    await service.receive(url);
    const previous = router.navigateByUrl.mock.calls[0][0].split('/').at(-1);
    await service.receive(host + '/auth/reset-password#token=' + token);
    const latest = router.navigateByUrl.mock.calls[1][0].split('/').at(-1);
    expect(service.take(previous, 'verify-email')).toBeUndefined();
    vi.advanceTimersByTime(10001);
    expect(service.take(latest, 'reset-password')).toBeUndefined();
  });
  it('does not retain handoff when navigation is cancelled', async () => {
    vi.useFakeTimers();
    const service = setup(true);
    router.navigateByUrl.mockResolvedValue(false);
    await service.receive(url);
    const attempt = router.navigateByUrl.mock.calls[0][0].split('/').at(-1);
    expect(service.take(attempt, 'verify-email')).toBeUndefined();
  });
});
