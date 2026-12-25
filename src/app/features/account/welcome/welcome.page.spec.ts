import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SessionService, SessionStatus } from '../../../core/auth/session.service';
import { AuthContinuationService } from '../auth-continuation.service';
import { WELCOME_PREFERENCES, WelcomePage } from './welcome.page';

describe('WelcomePage', () => {
  let status: ReturnType<typeof signal<SessionStatus>>;
  let navigate: ReturnType<typeof vi.fn>;
  let preferences: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
  let continuation: {
    cancel: ReturnType<typeof vi.fn>;
    requestSignIn: ReturnType<typeof vi.fn>;
    requestRegistration: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    status = signal<SessionStatus>('signed-out');
    navigate = vi.fn(async () => true);
    continuation = {
      cancel: vi.fn(),
      requestSignIn: vi.fn(async () => true),
      requestRegistration: vi.fn(async () => true),
    };
    preferences = { get: vi.fn(async () => ({ value: null })), set: vi.fn(async () => undefined) };
    TestBed.configureTestingModule({
      providers: [
        { provide: SessionService, useValue: { status } },
        { provide: Router, useValue: { navigate } },
        { provide: AuthContinuationService, useValue: continuation },
        { provide: WELCOME_PREFERENCES, useValue: preferences },
      ],
    });
  });

  afterEach(() => vi.clearAllMocks());

  it('renders a guest-first welcome and allows map exploration without an account', async () => {
    const fixture = TestBed.createComponent(WelcomePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Explore transit');
    expect(fixture.nativeElement.textContent).toContain('Create an account');
    await fixture.componentInstance.explore();
    expect(continuation.cancel).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/tabs/map'], { replaceUrl: true });
    expect(preferences.set).toHaveBeenCalledWith({
      key: 'valryde.commuter.welcome-seen',
      value: 'yes',
    });
  });

  it('does not restart authentication for a returning account or remembered guest', async () => {
    preferences.get.mockResolvedValue({ value: 'yes' });
    status.set('restoring');
    const fixture = TestBed.createComponent(WelcomePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/tabs/map'], { replaceUrl: true });
    expect(continuation.requestSignIn).not.toHaveBeenCalled();
  });

  it('redirects an already signed-in first-time visitor to map', async () => {
    status.set('signed-in');
    const fixture = TestBed.createComponent(WelcomePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/tabs/map'], { replaceUrl: true });
  });

  it('starts signup with a map return intention and does not require location permission', async () => {
    const fixture = TestBed.createComponent(WelcomePage);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    await fixture.componentInstance.authenticate('register');
    expect(continuation.requestRegistration).toHaveBeenCalledWith({
      target: 'map',
      action: 'welcome',
    });
    expect(navigate).not.toHaveBeenCalled();
  });
});
