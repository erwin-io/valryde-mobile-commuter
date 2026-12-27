import { Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { GOOGLE_SIGN_IN } from '../../core/auth/google-sign-in';
import { AuthApiService } from '../../core/auth/auth-api.service';
import { testUser } from '../../core/auth/auth.test-helpers';
import { SessionService, SessionStatus } from '../../core/auth/session.service';
import { ACCOUNT_BUILD_INFO, AccountPage } from './account/account.page';
import { EmailLinkPage } from './email-link/email-link.page';
import { EmailRequestPage } from './email-request/email-request.page';
import { PasswordPage } from './password/password.page';
import { RegisterPage } from './register/register.page';
import { SignInPage } from './sign-in/sign-in.page';

const apiError = (status: number, code: string) =>
  new HttpErrorResponse({
    status,
    error: { error: { code, message: 'raw server text', requestId: 'req-1' } },
  });

/** Lets promise chains finish, then waits for change detection (Ionic timers make whenStable unreliable alone). */
async function settle(fixture: ComponentFixture<unknown>) {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

describe('Account pages', () => {
  let buildInfo: ReturnType<typeof vi.fn>;
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let session: {
    status: ReturnType<typeof signal<SessionStatus>>;
    endedByServer: ReturnType<typeof signal<boolean>>;
    user: ReturnType<typeof signal<typeof testUser | null>>;
    signIn: ReturnType<typeof vi.fn>;
    signInWithGoogle: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    setUser: ReturnType<typeof vi.fn>;
    clearLocal: ReturnType<typeof vi.fn>;
    sessionGeneration: ReturnType<typeof vi.fn>;
  };

  let google: { available: boolean; requestIdToken: ReturnType<typeof vi.fn> };
  function render<T>(component: Type<T>, inputs: Record<string, unknown> = {}, url?: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthApiService, useValue: api },
        { provide: SessionService, useValue: session },
        { provide: GOOGLE_SIGN_IN, useValue: google },
        { provide: ACCOUNT_BUILD_INFO, useValue: buildInfo },
      ],
    });
    const router = TestBed.inject(Router);
    if (component === SignInPage)
      vi.spyOn(router, 'url', 'get').mockReturnValue('/tabs/account/sign-in');
    if (component === RegisterPage)
      vi.spyOn(router, 'url', 'get').mockReturnValue('/tabs/account/register');
    const location = TestBed.inject(Location);
    if (url) location.go(url);
    const replaceState = vi.spyOn(location, 'replaceState');
    const fixture = TestBed.createComponent(component);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.autoDetectChanges();
    return {
      fixture,
      page: fixture.componentInstance,
      replaceState,
      text: () => fixture.nativeElement.textContent as string,
    };
  }

  beforeEach(() => {
    buildInfo = vi.fn(async () => null);
    api = {
      register: vi.fn(),
      resendVerification: vi.fn(() => of({ message: 'ok' })),
      verifyEmail: vi.fn(),
      confirmEmailChange: vi.fn(),
      resetPassword: vi.fn(),
      changePassword: vi.fn(),
      updateProfile: vi.fn(),
    };
    google = { available: false, requestIdToken: vi.fn() };
    session = {
      status: signal<SessionStatus>('signed-out'),
      endedByServer: signal(false),
      user: signal<typeof testUser | null>(null),
      signIn: vi.fn(),
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(async () => undefined),
      restore: vi.fn(),
      setUser: vi.fn(),
      clearLocal: vi.fn(async () => undefined),
      sessionGeneration: vi.fn(() => 0),
    };
  });

  describe('SignInPage', () => {
    it('hides unconfigured Google and never invokes its session', async () => {
      const { page, fixture } = render(SignInPage);
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('app-google-sign-in-button')).toBeNull();
      await page.continueWithGoogle();
      expect(session.signInWithGoogle).not.toHaveBeenCalled();
    });
    it('shows configured Google and navigates only on success', async () => {
      google.available = true;
      session.signInWithGoogle.mockImplementation(async () => {
        session.status.set('signed-in');
        session.user.set(testUser);
        return true;
      });
      const { page, fixture } = render(SignInPage);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await settle(fixture);
      expect(
        fixture.nativeElement.querySelector('app-google-sign-in-button ion-button.google-action'),
      ).not.toBeNull();
      await page.continueWithGoogle();
      expect(navigate).toHaveBeenCalledWith(['/tabs/account'], { replaceUrl: true });
    });
    it('cancellation stays on sign-in with no error', async () => {
      google.available = true;
      session.signInWithGoogle.mockResolvedValue(false);
      const { page } = render(SignInPage);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await page.continueWithGoogle();
      expect(navigate).not.toHaveBeenCalled();
      expect(page.error()).toBeNull();
    });
    it('does not call the API while the form is invalid', async () => {
      const { page } = render(SignInPage);
      for (const fields of [
        { email: 'not-an-email', password: '' },
        { email: '', password: 'x' },
        { email: '   ', password: 'x' },
      ]) {
        page.form.setValue(fields);
        expect(page.form.invalid).toBe(true);
        await page.submit();
      }
      expect(session.signIn).not.toHaveBeenCalled();
    });

    it.each([
      { email: 'username', password: 'x' },
      { email: 'u'.repeat(300), password: 'p'.repeat(150) },
    ])(
      'passes nonempty credentials to the server without format or length checks',
      async (fields) => {
        session.signIn.mockRejectedValue(apiError(401, 'INVALID_CREDENTIALS'));
        const { page } = render(SignInPage);
        page.form.setValue(fields);
        expect(page.form.valid).toBe(true);
        await page.submit();
        expect(session.signIn).toHaveBeenCalledWith(
          fields.email,
          fields.password,
          expect.any(Function),
        );
      },
    );

    it('signs in with a trimmed email and returns to the account tab', async () => {
      session.signIn.mockImplementation(async () => {
        session.status.set('signed-in');
        session.user.set(testUser);
      });
      const { page } = render(SignInPage);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      page.form.setValue({ email: '  rider@example.test ', password: 'correct horse battery' });
      await page.submit();
      expect(session.signIn).toHaveBeenCalledWith(
        'rider@example.test',
        'correct horse battery',
        expect.any(Function),
      );
      expect(navigate).toHaveBeenCalledWith(['/tabs/account'], { replaceUrl: true });
    });

    it('does not navigate if a sign-in result was overtaken by a session invalidation', async () => {
      session.signIn.mockImplementation(async () => {
        session.sessionGeneration.mockReturnValue(1);
        session.status.set('signed-out');
      });
      const { page } = render(SignInPage);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      page.form.setValue({ email: 'rider@example.test', password: 'x' });
      await page.submit();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('does not resend verification for an edited address or with no failed sign-in', async () => {
      const { page, fixture, text } = render(SignInPage);
      await page.resend();
      expect(api['resendVerification']).not.toHaveBeenCalled();
      session.signIn.mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED'));
      page.form.setValue({ email: 'rider@example.test', password: 'x' });
      await page.submit();
      page.form.controls.email.setValue('other@example.test');
      await settle(fixture);
      expect(text()).not.toContain('Resend verification email');
      await page.resend();
      expect(api['resendVerification']).not.toHaveBeenCalled();
    });

    it('uses standalone Ionic outlined inputs with native password visibility and no nested list items', async () => {
      const { fixture } = render(SignInPage);
      await settle(fixture);
      const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
      expect(form.querySelector('ion-item')).toBeNull();
      expect(form.querySelectorAll('ion-input[fill="outline"]')).toHaveLength(2);
      expect(form.querySelector('ion-input-password-toggle')).not.toBeNull();
    });

    it('offers to resend verification for an unverified email, with generic confirmation', async () => {
      session.signIn.mockRejectedValue(apiError(403, 'EMAIL_NOT_VERIFIED'));
      const { fixture, page, text } = render(SignInPage);
      page.form.setValue({ email: 'rider@example.test', password: 'correct horse battery' });
      await page.submit();
      await settle(fixture);
      expect(text()).toContain('verify your email');
      expect(text()).toContain('Resend verification email');
      expect(text()).not.toContain('raw server text');

      await page.resend();
      await settle(fixture);
      expect(api['resendVerification']).toHaveBeenCalledWith('rider@example.test');
      expect(text()).toContain('a new email is on its way');
      await page.resend();
      expect(api['resendVerification']).toHaveBeenCalledOnce();
    });
  });

  describe('RegisterPage', () => {
    const valid = {
      displayName: ' Rider ',
      email: 'rider@example.test',
      password: 'correct horse battery',
      confirm: 'correct horse battery',
    };

    it('requires at least 8 characters, at most 128, and matching passwords', async () => {
      const { page } = render(RegisterPage);
      page.form.setValue({ ...valid, password: '1234567', confirm: '1234567' });
      expect(page.form.controls.password.hasError('minlength')).toBe(true);
      await page.submit();
      expect(api['register']).not.toHaveBeenCalled();
      page.form.setValue({ ...valid, password: 'x'.repeat(129), confirm: 'x'.repeat(129) });
      expect(page.form.controls.password.hasError('maxlength')).toBe(true);
      await page.submit();
      expect(api['register']).not.toHaveBeenCalled();
      page.form.setValue({ ...valid, password: '😀'.repeat(7), confirm: '😀'.repeat(7) });
      expect(page.form.controls.password.hasError('minlength')).toBe(true);
      page.form.setValue({ ...valid, password: '😀'.repeat(128), confirm: '😀'.repeat(128) });
      expect(page.form.valid).toBe(true);
      page.form.setValue({ ...valid, password: '😀'.repeat(129), confirm: '😀'.repeat(129) });
      expect(page.form.controls.password.hasError('maxlength')).toBe(true);
      page.form.setValue({ ...valid, confirm: 'different password!' });
      expect(page.form.hasError('mismatch')).toBe(true);
      await page.submit();
      expect(api['register']).not.toHaveBeenCalled();
    });

    it('rejects whitespace-only names and emails before submitting', async () => {
      const { page } = render(RegisterPage);
      page.form.setValue({ ...valid, displayName: '   ', email: '   ' });
      expect(page.form.controls.displayName.hasError('required')).toBe(true);
      expect(page.form.controls.email.hasError('required')).toBe(true);
      await page.submit();
      expect(api['register']).not.toHaveBeenCalled();
    });

    it.each(['12345678', '😀'.repeat(8)])('registers a commuter with an eight-character password', async (password) => {
      api['register'].mockReturnValue(of(testUser));
      const { fixture, page, text } = render(RegisterPage);
      page.form.setValue({ ...valid, password, confirm: password });
      await page.submit();
      await settle(fixture);
      expect(api['register']).toHaveBeenCalledWith({
        displayName: 'Rider',
        email: 'rider@example.test',
        password,
      });
      expect(text()).toContain('Check your email');
      expect(text()).toContain('rider@example.test');
    });

    it('allows correcting the email and never pre-fills the password', async () => {
      api['register'].mockReturnValue(of(testUser));
      const { page } = render(RegisterPage);
      page.form.setValue(valid);
      await page.submit();
      await page.resend(testUser.email);
      expect(api['resendVerification']).not.toHaveBeenCalled();
      page.editRegistrationAddress();
      expect(page.sentTo()).toBeNull();
      expect(page.form.getRawValue()).toEqual({
        displayName: 'Rider',
        email: testUser.email,
        password: '',
        confirm: '',
      });
    });

    it('shows safe copy for a conflict', async () => {
      api['register'].mockReturnValue(throwError(() => apiError(409, 'CONFLICT')));
      const { fixture, page, text } = render(RegisterPage);
      page.form.setValue(valid);
      await page.submit();
      await settle(fixture);
      expect(text()).toContain('sign in instead');
    });
  });

  describe('PasswordPage', () => {
    it('reset: explains a missing token instead of showing a form', async () => {
      const { fixture, text } = render(PasswordPage, { kind: 'reset' });
      await settle(fixture);
      expect(text()).toContain('Open the link from your email');
    });

    it('reset: rejects programmatic submission with a missing token', async () => {
      const { page } = render(PasswordPage, { kind: 'reset' });
      page.form.setValue({
        current: '',
        password: 'a brand new password',
        confirm: 'a brand new password',
      });
      await page.submit();
      expect(api['resetPassword']).not.toHaveBeenCalled();
    });

    it('reset: posts the emailed token with the new password', async () => {
      api['resetPassword'].mockReturnValue(of(null));
      const { fixture, page, replaceState, text } = render(
        PasswordPage,
        { kind: 'reset', token: 't'.repeat(32) },
        `/auth/reset-password?token=${'t'.repeat(32)}`,
      );
      page.form.setValue({
        current: '',
        password: '1234567',
        confirm: '1234567',
      });
      await page.submit();
      expect(api['resetPassword']).not.toHaveBeenCalled();
      page.form.setValue({ current: '', password: '12345678', confirm: '12345678' });
      await page.submit();
      await settle(fixture);
      expect(api['resetPassword']).toHaveBeenCalledWith('t'.repeat(32), '12345678');
      expect(replaceState).toHaveBeenCalledWith('/auth/reset-password');
      expect(text()).toContain('Password updated');
    });

    it('change: requires the current password, then ends the local session', async () => {
      api['changePassword'].mockReturnValue(of(null));
      const { page } = render(PasswordPage, { kind: 'change' });
      page.form.setValue({
        current: '',
        password: 'a brand new password',
        confirm: 'a brand new password',
      });
      await page.submit();
      expect(api['changePassword']).not.toHaveBeenCalled();

      page.form.setValue({ current: 'the old password!', password: '1234567', confirm: '1234567' });
      await page.submit();
      expect(api['changePassword']).not.toHaveBeenCalled();
      page.form.setValue({ current: 'the old password!', password: '12345678', confirm: '12345678' });
      await page.submit();
      expect(api['changePassword']).toHaveBeenCalledWith(
        'the old password!',
        '12345678',
      );
      expect(session.clearLocal).toHaveBeenCalled();
      expect(page.done()).toBe(true);
    });
  });

  describe('EmailLinkPage', () => {
    it('verifies the token from the link once', async () => {
      api['verifyEmail'].mockReturnValue(of(testUser));
      const { fixture, replaceState, text } = render(
        EmailLinkPage,
        { kind: 'verify-email', token: 'v'.repeat(32) },
        `/auth/verify-email?token=${'v'.repeat(32)}`,
      );
      await settle(fixture);
      expect(api['verifyEmail']).toHaveBeenCalledOnce();
      expect(replaceState).toHaveBeenCalledWith('/auth/verify-email');
      expect(text()).toContain('Email verified');
    });

    it('explains an expired or used link', async () => {
      api['verifyEmail'].mockReturnValue(throwError(() => apiError(400, 'INVALID_CHALLENGE')));
      const { fixture, text } = render(EmailLinkPage, {
        kind: 'verify-email',
        token: 'v'.repeat(32),
      });
      await settle(fixture);
      expect(text()).toContain('expired or has already been used');
    });

    it('does not clear a new session when email confirmation returns after signout', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const response = new Subject<typeof testUser>();
      api['confirmEmailChange'].mockReturnValue(response);
      const { fixture } = render(EmailLinkPage, {
        kind: 'confirm-email-change',
        token: 'c'.repeat(32),
      });
      session.sessionGeneration.mockReturnValue(1);
      response.next({ ...testUser, email: 'new@example.test' });
      response.complete();
      await settle(fixture);
      expect(session.clearLocal).not.toHaveBeenCalled();
    });
    it('ends the local session after confirming an email change (the API revokes all sessions)', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const changed = { ...testUser, email: 'new@example.test' };
      api['confirmEmailChange'].mockReturnValue(of(changed));
      const { fixture, replaceState, text } = render(
        EmailLinkPage,
        { kind: 'confirm-email-change', token: 'c'.repeat(32) },
        `/account/confirm-email-change?token=${'c'.repeat(32)}`,
      );
      await settle(fixture);
      expect(session.clearLocal).toHaveBeenCalled();
      expect(session.setUser).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledWith('/account/confirm-email-change');
      expect(text()).toContain('new@example.test');
      expect(text()).toContain('Sign in again');
    });
  });

  describe('EmailRequestPage', () => {
    it('forgot password: submits through Angular and shows the generic confirmation', async () => {
      api['forgotPassword'] = vi.fn(() => of({ message: 'ok' }));
      const { fixture, page, text } = render(EmailRequestPage, { kind: 'forgot-password' });
      await settle(fixture);
      page.email.setValue('rider@example.test ');
      const submit = new Event('submit', { cancelable: true });
      (fixture.nativeElement.querySelector('form') as HTMLFormElement).dispatchEvent(submit);
      expect(submit.defaultPrevented).toBe(true);
      await settle(fixture);
      expect(api['forgotPassword']).toHaveBeenCalledWith('rider@example.test');
      expect(text()).toContain('If an account uses that address');
      await page.resend();
      expect(api['forgotPassword']).toHaveBeenCalledOnce();
    });

    it('change email: requests a confirmation link for the new address', async () => {
      api['requestEmailChange'] = vi.fn(() => of({ message: 'ok' }));
      const { fixture, page, text } = render(EmailRequestPage, { kind: 'change-email' });
      page.email.setValue('new@example.test');
      await page.submit();
      await settle(fixture);
      expect(api['requestEmailChange']).toHaveBeenCalledWith('new@example.test');
      expect(text()).toContain('Check the new inbox');
    });
  });

  describe('AccountPage', () => {
    it('shows the installed native version and build on the Account screen without signing in', async () => {
      buildInfo.mockResolvedValue({ name: 'VALRYDE', id: 'com.valryde.commuter', version: '1.0-ci.2-aaaaaaaaaaaa', build: '2' });
      const { fixture, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('Version 1.0-ci.2-aaaaaaaaaaaa · Build 2');
    });

    it('keeps Account usable if native metadata is unavailable', async () => {
      buildInfo.mockRejectedValue(new Error('native metadata unavailable'));
      const { fixture, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('Create an account');
      expect(text()).not.toContain('Installed app build');
    });

    it('offers sign-in and registration when signed out', async () => {
      const { fixture, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('Sign in');
      expect(text()).toContain('Create an account');
    });

    it('shows the profile, saves a trimmed name, and signs out', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      api['updateProfile'].mockReturnValue(of({ ...testUser, displayName: 'New Name' }));
      const { fixture, page, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('rider@example.test');
      expect(text()).toContain('Verified');

      page.editName('Rider');
      page.name.setValue('  New Name ');
      await page.saveName();
      expect(api['updateProfile']).toHaveBeenCalledWith('New Name');
      expect(session.setUser).toHaveBeenCalledWith({ ...testUser, displayName: 'New Name' });

      await page.signOut();
      expect(session.signOut).toHaveBeenCalled();
    });

    it('presents a native name task, cancels without mutation, and clears its draft after dismissal', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const { fixture, page } = render(AccountPage);
      const modal = fixture.nativeElement.querySelector('ion-modal.task-modal') as HTMLElement & {isOpen: boolean};
      expect(modal.isOpen).toBe(false);
      page.editName('Rider');
      fixture.detectChanges();
      expect(modal.isOpen).toBe(true);
      page.name.setValue('Unsubmitted draft');
      page.closeName();
      fixture.detectChanges();
      expect(modal.isOpen).toBe(false);
      page.nameDismissed();
      expect(page.name.value).toBe('');
      expect(api['updateProfile']).not.toHaveBeenCalled();
    });

    it('keeps the name editor open during a pending save, and reports failures inside the task', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const pending = new Subject<typeof testUser>();
      api['updateProfile'].mockReturnValue(pending);
      const { page } = render(AccountPage);
      page.editName('Rider');
      page.name.setValue('   ');
      await page.saveName();
      expect(api['updateProfile']).not.toHaveBeenCalled();
      page.name.setValue('New Name');
      const saving = page.saveName();
      expect(page.busy()).toBe(true);
      page.closeName();
      expect(page.editingName()).toBe(true);
      pending.error(apiError(503, 'SERVICE_UNAVAILABLE'));
      await saving;
      expect(page.busy()).toBe(false);
      expect(page.editingName()).toBe(true);
      expect(page.nameError()).toBeTruthy();
      expect(page.message()).toBeNull();
      expect(session.setUser).not.toHaveBeenCalled();
    });

    it('clears the retained profile editor when navigation leaves the account page', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const pending = new Subject<typeof testUser>();
      api['updateProfile'].mockReturnValue(pending);
      const { page } = render(AccountPage);
      page.editName('Rider');
      page.name.setValue('New Name');
      const saving = page.saveName();
      page.ionViewWillLeave();
      expect(page.editingName()).toBe(false);
      page.ionViewWillEnter();
      pending.error(apiError(503, 'SERVICE_UNAVAILABLE'));
      await saving;
      expect(page.nameError()).toBeNull();
      expect(page.editingName()).toBe(false);
      page.editName('Rider');
      expect(page.editingName()).toBe(true);
    });

    it('ignores a stale profile response after the session changes', async () => {
      session.status.set('signed-in');
      session.user.set(testUser);
      const pending = new Subject<typeof testUser>();
      api['updateProfile'].mockReturnValue(pending);
      const { page } = render(AccountPage);
      page.editName('Rider');
      page.name.setValue('New Name');
      const saving = page.saveName();
      session.sessionGeneration.mockReturnValue(1);
      session.status.set('signed-out');
      pending.next({ ...testUser, displayName: 'New Name' });
      await saving;
      expect(session.setUser).not.toHaveBeenCalled();
      expect(page.message()).toBeNull();
    });

    it('lets the user retry when the session could not be restored', async () => {
      session.status.set('restore-failed');
      const { fixture, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('Can’t restore your session');
      expect(text()).toContain('Check your connection or unlock your device');
    });
  });

  describe('C1 auth completion', () => {
    it('rejects a damaged verification link locally without calling the API, and offers a new email', async () => {
      const { fixture, text } = render(EmailLinkPage, { kind: 'verify-email', token: 'too-short' });
      await settle(fixture);
      expect(api['verifyEmail']).not.toHaveBeenCalled();
      expect(text()).toContain('incomplete or damaged');
      expect(text()).toContain('Send a new verification email');
    });

    it('offers a new verification email when the link has expired', async () => {
      api['verifyEmail'].mockReturnValue(throwError(() => apiError(400, 'INVALID_CHALLENGE')));
      const { fixture, text } = render(EmailLinkPage, {
        kind: 'verify-email',
        token: 'v'.repeat(32),
      });
      await settle(fixture);
      expect(text()).toContain('Send a new verification email');
    });

    it('does not offer verification resend on a failed email-change link', async () => {
      api['confirmEmailChange'].mockReturnValue(
        throwError(() => apiError(400, 'INVALID_CHALLENGE')),
      );
      const { fixture, text } = render(EmailLinkPage, {
        kind: 'confirm-email-change',
        token: 'c'.repeat(32),
      });
      await settle(fixture);
      expect(text()).not.toContain('Send a new verification email');
    });

    it('treats an over-long reset token as a damaged link', async () => {
      const { fixture, text } = render(PasswordPage, { kind: 'reset', token: 'x'.repeat(513) });
      await settle(fixture);
      expect(text()).toContain('Open the link from your email');
    });

    it('resend-verification page sends the trimmed email and answers generically', async () => {
      const { fixture, page, text } = render(EmailRequestPage, { kind: 'resend-verification' });
      page.email.setValue(' rider@example.test ');
      await page.submit();
      await settle(fixture);
      expect(api['resendVerification']).toHaveBeenCalledWith('rider@example.test');
      expect(text()).toContain('If that address still needs verifying');
    });

    it('explains a disabled account at sign-in (403 FORBIDDEN on login)', async () => {
      session.signIn.mockRejectedValue(apiError(403, 'FORBIDDEN'));
      const { fixture, page, text } = render(SignInPage);
      page.form.setValue({ email: 'rider@example.test', password: 'correct horse battery' });
      await page.submit();
      await settle(fixture);
      expect(text()).toContain('This account is disabled');
      expect(text()).not.toContain('Resend verification email');
    });

    it('tells the user when the server ended their session', async () => {
      session.endedByServer.set(true);
      const { fixture, text } = render(AccountPage);
      await settle(fixture);
      expect(text()).toContain('Your session ended');
      expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    });

    it('error messages are exposed to assistive technology with role="alert"', async () => {
      session.signIn.mockRejectedValue(apiError(401, 'INVALID_CREDENTIALS'));
      const { fixture, page } = render(SignInPage);
      page.form.setValue({ email: 'rider@example.test', password: 'wrong password!!' });
      await page.submit();
      await settle(fixture);
      const alerts = [...fixture.nativeElement.querySelectorAll('[role="alert"]')] as HTMLElement[];
      expect(alerts.some((el) => el.textContent?.includes('Email or password is incorrect.'))).toBe(
        true,
      );
    });
  });
});
