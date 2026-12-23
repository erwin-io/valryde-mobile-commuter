import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonInputPasswordToggle } from '@ionic/angular/ion-input-password-toggle';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { firstValueFrom } from 'rxjs';
import { GOOGLE_SIGN_IN, googleSignInError } from '../../../core/auth/google-sign-in';
import { GoogleSignInButton } from '../google-sign-in-button/google-sign-in-button';
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { apiErrorCode, authErrorMessage } from '../../../core/auth/auth-errors';
import { SessionService } from '../../../core/auth/session.service';
import { trimmed } from '../auth-form';

@Component({
  selector: 'app-sign-in-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonInput,
    IonInputPasswordToggle,
    IonButton,
    IonNote,
    IonSpinner,
    GoogleSignInButton,
  ],
  templateUrl: './sign-in.page.html',
  styleUrl: '../account-layout.scss',
})
export class SignInPage {
  private readonly session = inject(SessionService);
  private readonly api = inject(AuthApiService);
  private readonly router = inject(Router);

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [(control) => (trimmed(control.value) ? null : { required: true })],
    }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });
  protected readonly google = inject(GOOGLE_SIGN_IN);
  readonly googleBusy = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly unverified = signal(false);
  private unverifiedEmail: string | null = null;

  async continueWithGoogle(): Promise<void> {
    if (!this.google.available || this.busy()) return;
    this.busy.set(true);
    this.googleBusy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      if (await this.session.signInWithGoogle(() => this.google.requestIdToken())) {
        this.form.reset();
        await this.router.navigate(['/tabs/account'], { replaceUrl: true });
      }
    } catch (error) {
      this.error.set(googleSignInError(error));
    } finally {
      this.googleBusy.set(false);
      this.busy.set(false);
    }
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.busy()) {
      this.form.markAllAsTouched();
      return;
    }
    const { email, password } = this.form.getRawValue();
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    this.unverified.set(false);
    this.unverifiedEmail = null;
    try {
      await this.session.signIn(trimmed(email), password);
      this.form.reset();
      await this.router.navigate(['/tabs/account'], { replaceUrl: true });
    } catch (error) {
      const code = apiErrorCode(error);
      this.unverified.set(code === 'EMAIL_NOT_VERIFIED');
      this.unverifiedEmail = this.unverified() ? trimmed(email) : null;
      // On login, Agent A returns 403 FORBIDDEN only when the account is not ACTIVE.
      this.error.set(
        code === 'FORBIDDEN'
          ? 'This account is disabled and can’t sign in.'
          : authErrorMessage(error),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected pendingAddressMatches(): boolean {
    return (
      this.unverifiedEmail !== null &&
      trimmed(this.form.controls.email.value) === this.unverifiedEmail
    );
  }

  async resend(): Promise<void> {
    if (this.busy() || !this.unverifiedEmail || !this.pendingAddressMatches()) return;
    const email = this.unverifiedEmail;
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await firstValueFrom(this.api.resendVerification(email));
      // The API answers generically (enumeration-resistant); so do we.
      this.notice.set('If the address needs verifying, a new email is on its way.');
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
