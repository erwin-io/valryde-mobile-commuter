import { Location } from '@angular/common';
import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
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
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { NativeEmailLinks } from '../../../core/auth/native-email-links';
import { SessionService } from '../../../core/auth/session.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import {
  PASSWORD_ERROR,
  isPlausibleToken,
  matching,
  passwordValidators,
  scrubChallengeQuery,
} from '../auth-form';

export type PasswordPageKind = 'reset' | 'change';

/**
 * `reset`: opened from the emailed link (`/auth/reset-password?token=`).
 * `change`: signed in; the API then revokes every session, so the user signs in again.
 */
@Component({
  selector: 'app-password-page',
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
    StatePanelComponent,
  ],
  templateUrl: './password.page.html',
  styleUrl: '../account-layout.scss',
})
export class PasswordPage implements OnInit {
  private readonly api = inject(AuthApiService);
  private readonly session = inject(SessionService);
  private readonly location = inject(Location);
  private readonly nativeLinks = inject(NativeEmailLinks);
  readonly attempt = input<string>();
  private readonly challengeToken = signal<string | undefined>(undefined);

  readonly kind = input.required<PasswordPageKind>();
  /** Bound from `?token=` on the emailed reset link. */
  readonly token = input<string>();

  readonly form = new FormGroup(
    {
      current: new FormControl('', { nonNullable: true }),
      password: new FormControl('', { nonNullable: true, validators: passwordValidators }),
      confirm: new FormControl('', { nonNullable: true }),
    },
    { validators: matching('password', 'confirm') },
  );
  protected readonly passwordError = PASSWORD_ERROR;
  protected readonly missingToken = computed(
    () => this.kind() === 'reset' && !isPlausibleToken(this.challengeToken()),
  );
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly done = signal(false);

  ngOnInit(): void {
    const attempt = this.attempt();
    const token = attempt ? this.nativeLinks.take(attempt, 'reset-password') : this.token();
    this.challengeToken.set(token);
    if (!attempt && token !== undefined) scrubChallengeQuery(this.location);
  }

  ionViewWillLeave(): void {
    if (this.kind() === 'reset' && this.attempt()) {
      this.challengeToken.set(undefined);
      this.form.reset();
    }
  }

  async submit(): Promise<void> {
    if (this.missingToken() || this.done() || this.busy()) return;
    const current = this.form.controls.current;
    current.setValidators(this.kind() === 'change' ? [Validators.required] : []);
    current.updateValueAndValidity({ emitEvent: false });
    if (this.form.invalid || this.busy()) {
      this.form.markAllAsTouched();
      return;
    }
    const { password } = this.form.getRawValue();
    this.busy.set(true);
    this.error.set(null);
    try {
      if (this.kind() === 'reset') {
        await firstValueFrom(this.api.resetPassword(this.challengeToken() ?? '', password));
        this.challengeToken.set(undefined);
      } else {
        await firstValueFrom(this.api.changePassword(current.value, password));
        await this.session.clearLocal();
      }
      this.form.reset();
      this.done.set(true);
    } catch (error) {
      this.error.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
