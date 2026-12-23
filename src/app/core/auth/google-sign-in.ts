import { HttpErrorResponse } from '@angular/common/http';
import { InjectionToken, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import type { SocialLoginPlugin } from '@capgo/capacitor-social-login';
import { APP_CONFIG, AppConfig } from '../app-config';
import { apiErrorCode, authErrorMessage } from './auth-errors';

export interface GoogleSignInProvider {
  readonly available: boolean;
  requestIdToken(): Promise<string | null>;
}
type NativeLogin = Pick<SocialLoginPlugin, 'initialize' | 'login' | 'logout'>;
const GOOGLE_CLIENT_ID = /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;
class NativeGoogleError extends Error {}
function cancelled(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'USER_CANCELLED'
  );
}

export function createGoogleSignInProvider(
  config: AppConfig['googleSignIn'],
  platform: string,
  pluginAvailable: boolean,
  load: () => Promise<NativeLogin>,
): GoogleSignInProvider {
  const webClientId = config?.webClientId.trim() ?? '';
  const iosClientId = config?.iosClientId?.trim() ?? '';
  const available =
    pluginAvailable &&
    GOOGLE_CLIENT_ID.test(webClientId) &&
    (platform === 'android' || (platform === 'ios' && GOOGLE_CLIENT_ID.test(iosClientId)));
  let initialized: Promise<NativeLogin> | undefined;
  let pending = false;
  const initialize = () => {
    initialized ??= load()
      .then(async (plugin) => {
        await plugin.initialize({
          google: {
            webClientId,
            ...(platform === 'ios'
              ? { iOSClientId: iosClientId, iOSServerClientId: webClientId }
              : {}),
            mode: 'online',
            skipAuthOnlyAuthorizationAfterSignIn: true,
          },
        });
        return plugin;
      })
      .catch(() => {
        initialized = undefined;
        throw new NativeGoogleError(
          'Google sign-in is temporarily unavailable. Try again or use email.',
        );
      });
    return initialized;
  };
  return {
    available,
    async requestIdToken() {
      if (!available) throw new NativeGoogleError('Google sign-in is not configured for this app.');
      if (pending) return null;
      pending = true;
      try {
        const plugin = await initialize();
        let result;
        try {
          result = await plugin.login({
            provider: 'google',
            options: platform === 'android' ? { style: 'standard' } : { forcePrompt: true },
          });
        } catch (error) {
          if (cancelled(error)) return null;
          throw new NativeGoogleError('Google sign-in did not finish. Try again or use email.');
        }
        try {
          await plugin.logout({ provider: 'google' });
        } catch {
          throw new NativeGoogleError('Google sign-in could not finish securely. Try again.');
        }
        if (
          result.result.responseType !== 'online' ||
          typeof result.result.idToken !== 'string' ||
          result.result.idToken.length < 20
        )
          throw new NativeGoogleError('Google sign-in returned no identity token. Try again.');
        return result.result.idToken;
      } finally {
        pending = false;
      }
    },
  };
}
export const GOOGLE_SIGN_IN = new InjectionToken<GoogleSignInProvider>('GOOGLE_SIGN_IN', {
  providedIn: 'root',
  factory: () =>
    createGoogleSignInProvider(
      inject(APP_CONFIG, { optional: true })?.googleSignIn,
      Capacitor.getPlatform(),
      Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SocialLogin'),
      async () => (await import('@capgo/capacitor-social-login')).SocialLogin,
    ),
});
export function googleSignInError(error: unknown): string {
  if (error instanceof NativeGoogleError) return error.message;
  if (error instanceof HttpErrorResponse) {
    if (apiErrorCode(error) === 'INVALID_CREDENTIALS')
      return 'VALRYDE could not verify your Google sign-in. Try again or use email.';
    return authErrorMessage(error);
  }
  return 'Google sign-in is temporarily unavailable. Try again or use email.';
}
