import type { SocialLoginPlugin } from '@capgo/capacitor-social-login';
import { createGoogleSignInProvider } from './google-sign-in';
const config = {
  webClientId: 'fake.apps.googleusercontent.com',
  iosClientId: 'fake-ios.apps.googleusercontent.com',
};
const token = 'fixture-not-a-real-token';
function fixture(platform = 'android', enabled = true) {
  const initialize = vi.fn().mockResolvedValue(undefined);
  const login = vi.fn().mockResolvedValue({ result: { responseType: 'online', idToken: token } });
  const logout = vi.fn().mockResolvedValue(undefined);
  const native = { initialize, login, logout };
  const load = vi.fn(
    async () => native as unknown as Pick<SocialLoginPlugin, 'initialize' | 'login' | 'logout'>,
  );
  const provider = createGoogleSignInProvider(config, platform, enabled, load);
  return { ...native, load, provider };
}
describe('native Google sign-in', () => {
  it('does not support web or unavailable plugin', () => {
    expect(fixture('web').provider.available).toBe(false);
    expect(fixture('android', false).provider.available).toBe(false);
  });
  it('requires a public web client ID and iOS ID on iOS', () => {
    expect(
      createGoogleSignInProvider({ webClientId: '' }, 'android', true, fixture().load).available,
    ).toBe(false);
    expect(
      createGoogleSignInProvider({ webClientId: config.webClientId }, 'ios', true, fixture().load)
        .available,
    ).toBe(false);
  });
  it('initializes once, returns an ID token, clears native credential state', async () => {
    const f = fixture();
    expect(await f.provider.requestIdToken()).toBe(token);
    expect(await f.provider.requestIdToken()).toBe(token);
    expect(f.initialize).toHaveBeenCalledOnce();
    expect(f.initialize).toHaveBeenCalledWith({
      google: {
        webClientId: config.webClientId,
        mode: 'online',
        skipAuthOnlyAuthorizationAfterSignIn: true,
      },
    });
    expect(f.login).toHaveBeenCalledWith({ provider: 'google', options: { style: 'standard' } });
    expect(f.logout).toHaveBeenCalledTimes(2);
  });
  it('uses both native iOS and server IDs and prompts', async () => {
    const f = fixture('ios');
    await f.provider.requestIdToken();
    expect(f.initialize).toHaveBeenCalledWith({
      google: {
        webClientId: config.webClientId,
        iOSClientId: config.iosClientId,
        iOSServerClientId: config.webClientId,
        mode: 'online',
        skipAuthOnlyAuthorizationAfterSignIn: true,
      },
    });
    expect(f.login).toHaveBeenCalledWith({ provider: 'google', options: { forcePrompt: true } });
  });
  it('cancels without an ID token', async () => {
    const f = fixture();
    f.login.mockRejectedValue({ code: 'USER_CANCELLED' });
    expect(await f.provider.requestIdToken()).toBeNull();
  });
  it('fails closed if cleanup or token is missing', async () => {
    const f = fixture();
    f.logout.mockRejectedValueOnce(new Error('fixture'));
    await expect(f.provider.requestIdToken()).rejects.toThrow('securely');
    f.login.mockResolvedValue({ result: { responseType: 'online', idToken: '' } });
    await expect(f.provider.requestIdToken()).rejects.toThrow('identity token');
  });
  it('retries initialization after a failure', async () => {
    const f = fixture();
    f.initialize.mockRejectedValueOnce(new Error('fixture'));
    await expect(f.provider.requestIdToken()).rejects.toThrow('temporarily unavailable');
    expect(await f.provider.requestIdToken()).toBe(token);
  });
});
