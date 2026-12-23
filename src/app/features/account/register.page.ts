import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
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
import { SessionService } from '../../core/auth/session.service';
import { GOOGLE_SIGN_IN, googleSignInError } from '../../core/auth/google-sign-in';
import { GoogleSignInButton } from './google-sign-in-button';
import { AuthApiService } from '../../core/auth/auth-api.service';
import { authErrorMessage } from '../../core/auth/auth-errors';
import { StatePanelComponent } from '../../shared/state-panel.component';
import {
  EMAIL_ERROR,
  PASSWORD_ERROR,
  displayNameValidators,
  emailValidators,
  matching,
  passwordValidators,
  trimmed,
} from './auth-form';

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
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start"><ion-back-button defaultHref="/tabs/account" /></ion-buttons>
        <ion-title>Create account</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="account-layout">
        @if (sentTo(); as email) {
          <app-state-panel
            icon="mail-outline"
            title="Check your email"
            [body]="
              'We sent a verification link to ' +
              email +
              '. Open it to finish creating your account.'
            "
          />
          <div class="account-actions">
            @if (notice(); as text) {
              <ion-note class="message" role="status">{{ text }}</ion-note>
            }
            <ion-button
              class="action"
              fill="outline"
              expand="block"
              [disabled]="busy()"
              (click)="resend(email)"
            >
              Resend email
            </ion-button>
            <ion-button class="action" expand="block" routerLink="/tabs/account/sign-in"
              >Go to sign in</ion-button
            >
          </div>
        } @else {
          <div class="account-intro">
            <h1>Get started</h1>
            <p>Create your VALRYDE account. You can browse the map without signing up.</p>
          </div>
          <form
            class="account-form"
            [attr.aria-busy]="busy()"
            [formGroup]="form"
            (ngSubmit)="submit()"
          >
            <ion-input
              fill="outline"
              mode="md"
              [readonly]="busy()"
              formControlName="displayName"
              [class.ion-touched]="form.controls.displayName.touched"
              [class.ion-untouched]="!form.controls.displayName.touched"
              label="Name"
              labelPlacement="stacked"
              autocomplete="name"
              [maxlength]="120"
              errorText="Enter a name of up to 120 characters."
            />
            <ion-input
              fill="outline"
              mode="md"
              [readonly]="busy()"
              formControlName="email"
              [class.ion-touched]="form.controls.email.touched"
              [class.ion-untouched]="!form.controls.email.touched"
              type="email"
              label="Email"
              labelPlacement="stacked"
              autocomplete="email"
              autocapitalize="off"
              [spellcheck]="false"
              enterkeyhint="next"
              inputmode="email"
              [errorText]="emailError"
            />
            <ion-input
              fill="outline"
              mode="md"
              [readonly]="busy()"
              formControlName="password"
              [class.ion-touched]="form.controls.password.touched"
              [class.ion-untouched]="!form.controls.password.touched"
              type="password"
              label="Password"
              labelPlacement="stacked"
              autocomplete="new-password"
              [clearOnEdit]="false"
              helperText="At least 12 characters."
              [errorText]="passwordError"
            >
              <ion-input-password-toggle slot="end" />
            </ion-input>
            <ion-input
              fill="outline"
              mode="md"
              [readonly]="busy()"
              formControlName="confirm"
              [class.ion-touched]="form.controls.confirm.touched"
              [class.ion-untouched]="!form.controls.confirm.touched"
              type="password"
              label="Confirm password"
              labelPlacement="stacked"
              autocomplete="new-password"
              [clearOnEdit]="false"
            >
              <ion-input-password-toggle slot="end" />
            </ion-input>
            @if (form.hasError('mismatch') && form.controls.confirm.touched) {
              <ion-note class="message" color="danger" role="alert"
                >Passwords don’t match.</ion-note
              >
            }
            @if (error(); as message) {
              <ion-note class="message" color="danger" role="alert">{{ message }}</ion-note>
            }
            <ion-button class="action" type="submit" expand="block" [disabled]="busy()">
              @if (busy()) {
                <ion-spinner name="crescent" aria-hidden="true" />
              }
              {{ busy() ? 'Creating account...' : 'Create account' }}
            </ion-button>
          </form>
          @if (google.available) {
            <app-google-sign-in-button
              [disabled]="busy()"
              [loading]="googleBusy()"
              (selected)="continueWithGoogle()"
            />
          }
          <div class="account-actions">
            <ion-button
              class="secondary-action"
              fill="clear"
              expand="block"
              [disabled]="busy()"
              routerLink="/tabs/account/sign-in"
              >Already have an account? Sign in</ion-button
            >
          </div>
          <p class="fine-print">
            Your name and email are private and never shown to drivers or operators.
          </p>
        }
      </div>
    </ion-content>
  `,
  styleUrl: './account-layout.scss',
})
export class RegisterPage {
  private readonly router = inject(Router);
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
      this.form.reset();
      this.sentTo.set(user.email);
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async resend(email: string): Promise<void> {
    if (this.busy() || this.sentTo() !== email) return;
    this.busy.set(true);
    this.notice.set(null);
    try {
      await firstValueFrom(this.api.resendVerification(email));
      this.notice.set('If the address still needs verifying, a new email is on its way.');
    } catch (error) {
      this.notice.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
