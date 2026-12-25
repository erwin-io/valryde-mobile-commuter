import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { firstValueFrom } from 'rxjs';
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { createResendCooldown, EMAIL_ERROR, emailValidators, trimmed } from '../auth-form';

export type EmailRequestKind = 'forgot-password' | 'change-email' | 'resend-verification';

const COPY: Record<
  EmailRequestKind,
  { title: string; intro: string; label: string; action: string; done: string }
> = {
  'forgot-password': {
    title: 'Reset password',
    intro: 'Enter your account email and we’ll send you a link to choose a new password.',
    label: 'Email',
    action: 'Send reset link',
    // Generic on purpose: the API does not reveal whether an account exists.
    done: 'If an account uses that address, a password reset link is on its way.',
  },
  'resend-verification': {
    title: 'Verify your email',
    intro: 'Enter the email you registered with and we’ll send a new verification link.',
    label: 'Email',
    action: 'Send verification email',
    // Generic on purpose: the API does not reveal whether an account exists or is already verified.
    done: 'If that address still needs verifying, a new link is on its way.',
  },
  'change-email': {
    title: 'Change email',
    intro:
      'We’ll send a confirmation link to the new address. Your email changes only after you open it.',
    label: 'New email',
    action: 'Send confirmation link',
    done: 'Check the new inbox and open the confirmation link to finish changing your email.',
  },
};

/** One email field that triggers an emailed challenge (password reset or email change). */
@Component({
  selector: 'app-email-request-page',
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
    IonButton,
    IonNote,
    IonSpinner,
    StatePanelComponent,
  ],
  templateUrl: './email-request.page.html',
  styleUrl: '../account-layout.scss',
})
export class EmailRequestPage {
  private readonly api = inject(AuthApiService);

  readonly kind = input.required<EmailRequestKind>();
  protected readonly copy = computed(() => COPY[this.kind()]);
  readonly email = new FormControl('', { nonNullable: true, validators: emailValidators });
  // [formGroup] makes Angular own the submit; a bare <form> would do a native GET and reload the app.
  protected readonly form = new FormGroup({ email: this.email });
  protected readonly emailError = EMAIL_ERROR;
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly sent = signal(false);
  readonly sentAddress = signal('');
  protected readonly resendCooldown = createResendCooldown();
  protected readonly notice = signal<string | null>(null);

  async submit(): Promise<void> {
    if (this.email.invalid || this.busy() || this.sent()) {
      this.email.markAsTouched();
      return;
    }
    await this.send(trimmed(this.email.value));
  }

  async resend(): Promise<void> {
    if (
      this.kind() === 'change-email' ||
      !this.sent() ||
      this.busy() ||
      this.resendCooldown.remaining()
    )
      return;
    await this.send(this.sentAddress());
  }

  editAddress(): void {
    if (this.busy()) return;
    this.sent.set(false);
    this.sentAddress.set('');
    this.error.set(null);
    this.notice.set(null);
  }

  private async send(email: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await firstValueFrom(
        this.kind() === 'forgot-password'
          ? this.api.forgotPassword(email)
          : this.kind() === 'resend-verification'
            ? this.api.resendVerification(email)
            : this.api.requestEmailChange(email),
      );
      if (this.sent()) this.notice.set('Your request was received. Check your inbox again.');
      this.sentAddress.set(email);
      this.sent.set(true);
      this.resendCooldown.start();
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
