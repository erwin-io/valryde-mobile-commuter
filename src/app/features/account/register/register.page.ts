import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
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
import { SessionService } from '../../../core/auth/session.service';
import { GOOGLE_SIGN_IN, googleSignInError } from '../../../core/auth/google-sign-in';
import { GoogleSignInButton } from '../google-sign-in-button/google-sign-in-button';
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { AuthContinuationService } from '../auth-continuation.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import {
  EMAIL_ERROR,
  PASSWORD_ERROR,
  createResendCooldown,
  displayNameValidators,
  emailValidators,
  matching,
  passwordValidators,
  trimmed,
} from '../auth-form';

@Component({
  selector: 'app-register-page',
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
    StatePanelComponent,
  ],
  templateUrl: './register.page.html',
  styleUrl: '../account-layout.scss',
})
export class RegisterPage {
  protected readonly continuation = inject(AuthContinuationService);
  private readonly session = inject(SessionService);
  private readonly api = inject(AuthApiService);

  readonly form = new FormGroup(
    {
      displayName: new FormControl('', { nonNullable: true, validators: displayNameValidators }),
      email: new FormControl('', { nonNullable: true, validators: emailValidators }),
      password: new FormControl('', { nonNullable: true, validators: passwordValidators }),
      confirm: new FormControl('', { nonNullable: true }),
    },
    { validators: matching('password', 'confirm') },
  );
  protected readonly emailError = EMAIL_ERROR;
  protected readonly passwordError = PASSWORD_ERROR;
  protected readonly google = inject(GOOGLE_SIGN_IN);
  readonly googleBusy = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly sentTo = signal<string | null>(null);
  protected readonly resendCooldown = createResendCooldown();
  private submittedName = '';

  async continueWithGoogle(): Promise<void> {
    if (!this.google.available || this.busy()) return;
    const attempt = this.continuation.beginAttempt();
    if (attempt === null) return;
    const isCurrent = () => this.continuation.isAttemptCurrent(attempt);
    this.busy.set(true);
    this.googleBusy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      if (
        (await this.session.signInWithGoogle(() => this.google.requestIdToken(), isCurrent)) &&
        isCurrent()
      ) {
        this.form.reset();
        await this.continuation.completeSignIn(attempt);
      }
    } catch (error) {
      if (isCurrent()) this.error.set(googleSignInError(error));
    } finally {
      this.continuation.endAttempt(attempt);
      this.googleBusy.set(false);
      this.busy.set(false);
    }
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.busy() || this.sentTo()) {
      this.form.markAllAsTouched();
      return;
    }
    const { displayName, email, password } = this.form.getRawValue();
    this.busy.set(true);
    this.error.set(null);
    try {
      const user = await firstValueFrom(
        this.api.register({ displayName: trimmed(displayName), email: trimmed(email), password }),
      );
      this.submittedName = trimmed(displayName);
      this.form.reset();
      this.sentTo.set(user.email);
      this.resendCooldown.start();
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  editRegistrationAddress(): void {
    const email = this.sentTo();
    if (this.busy() || !email) return;
    // The previous account is unverified; editing starts a fresh registration, not an email change.
    this.form.reset({ displayName: this.submittedName, email, password: '', confirm: '' });
    this.sentTo.set(null);
    this.notice.set(null);
    this.error.set(null);
    this.resendCooldown.reset();
  }

  async resend(email: string): Promise<void> {
    if (this.busy() || this.resendCooldown.remaining() || this.sentTo() !== email) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      await firstValueFrom(this.api.resendVerification(email));
      this.notice.set('If the address still needs verifying, a new email is on its way.');
      this.resendCooldown.start();
    } catch (error) {
      this.notice.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
