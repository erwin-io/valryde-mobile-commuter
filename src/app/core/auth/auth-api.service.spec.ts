import { Capacitor } from '@capacitor/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, TimeoutError } from 'rxjs';
import { APP_CONFIG } from '../app-config';
import { AUTH_REQUEST_TIMEOUT_MS, AuthApiService } from './auth-api.service';

describe('AuthApiService', () => {
  let api: AuthApiService;
  let backend: HttpTestingController;
  let config: { apiBaseUrl: string; mapStyleUrl: string; verifiedNativeEmailLinks: boolean };

  beforeEach(() => {
    config = { apiBaseUrl: '/api', mapStyleUrl: '/style.json', verifiedNativeEmailLinks: false };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: APP_CONFIG, useValue: config },
      ],
    });
    api = TestBed.inject(AuthApiService);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend.verify();
  });

  it('sends credentials in the login body, never in the URL', async () => {
    const result = firstValueFrom(api.login('username', 'x'));
    const request = backend.expectOne('/api/auth/login');

    expect(request.request.params.keys()).toEqual([]);
    expect(request.request.body).toEqual({
      email: 'username',
      password: 'x',
    });
    request.flush({});
    await result;
  });

  it('exchanges the Google token in the request body for a commuter session', async () => {
    const result = firstValueFrom(api.googleLogin('fixture-id-token'));
    const request = backend.expectOne('/api/auth/google');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ idToken: 'fixture-id-token', role: 'COMMUTER' });
    expect(request.request.params.keys()).toEqual([]);
    request.flush({});
    await result;
  });

  it('only opts four native email requests into native delivery when Android gate is enabled', async () => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
    config.verifiedNativeEmailLinks = true;
    const reg = firstValueFrom(
      api.register({ email: 'rider@example.test', password: 'fixture-123', displayName: 'Rider' }),
    );
    const request = backend.expectOne('/api/auth/register');
    expect(request.request.body).toMatchObject({ role: 'COMMUTER', client: 'COMMUTER_NATIVE' });
    request.flush({ user: {} });
    await reg;
    for (const [path, request] of [
      ['resend-verification', () => api.resendVerification('rider@example.test')],
      ['forgot-password', () => api.forgotPassword('rider@example.test')],
      ['me/change-email', () => api.requestEmailChange('rider@example.test')],
    ] as const) {
      const result = firstValueFrom(request());
      const call = backend.expectOne('/api/auth/' + path);
      expect(call.request.body).toEqual({ email: 'rider@example.test', client: 'COMMUTER_NATIVE' });
      call.flush({});
      await result;
    }
  });
  it('preserves legacy email request in disabled and browser contexts', async () => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
    for (const isEnabled of [false, true]) {
      config.verifiedNativeEmailLinks = isEnabled;
      if (isEnabled) native.mockReturnValue(false);
      const result = firstValueFrom(api.forgotPassword('rider@example.test'));
      const request = backend.expectOne('/api/auth/forgot-password');
      expect(request.request.body).toEqual({ email: 'rider@example.test' });
      request.flush({});
      await result;
    }
  });
  it('times out an authentication request on a half-open connection', async () => {
    vi.useFakeTimers();
    const result = firstValueFrom(api.forgotPassword('rider@example.test'));
    backend.expectOne('/api/auth/forgot-password');

    await vi.advanceTimersByTimeAsync(AUTH_REQUEST_TIMEOUT_MS);

    await expect(result).rejects.toBeInstanceOf(TimeoutError);
  });
});
