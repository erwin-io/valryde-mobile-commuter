import { Location } from '@angular/common';
import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { firstValueFrom } from 'rxjs';
import { AuthApiService, AuthUser } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { NativeEmailLinks } from '../../../core/auth/native-email-links';
import { SessionService } from '../../../core/auth/session.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { isPlausibleToken, scrubChallengeQuery } from '../auth-form';

export type EmailLinkKind = 'verify-email' | 'confirm-email-change';

/** Landing page for emailed one-time links: posts `?token=` once and reports the outcome. */
@Component({
  selector: 'app-email-link-page',
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonSpinner,
    IonButton,
    RouterLink,
    StatePanelComponent,
  ],
  templateUrl: './email-link.page.html',
  styleUrl: '../account-layout.scss',
})
export class EmailLinkPage implements OnInit {
  private readonly api = inject(AuthApiService);
  private readonly session = inject(SessionService);
  private readonly location = inject(Location);
  private readonly nativeLinks = inject(NativeEmailLinks);
  readonly attempt = input<string>();

  readonly kind = input.required<EmailLinkKind>();
  /** Bound from `?token=`. */
  readonly token = input<string>();

  readonly state = signal<'working' | 'done' | 'failed'>('working');
  readonly user = signal<AuthUser | null>(null);
  readonly error = signal<string | null>(null);
  protected readonly continueLink = computed(() =>
    this.session.status() === 'signed-in' ? '/tabs/account' : '/tabs/account/sign-in',
  );

  async ngOnInit(): Promise<void> {
    const attempt = this.attempt();
    const token = attempt ? this.nativeLinks.take(attempt, this.kind()) : this.token();
    const generation = this.session.sessionGeneration();
    if (!attempt && token !== undefined) scrubChallengeQuery(this.location);
    // Rejected locally: a truncated or damaged link is never sent to the API.
    if (!isPlausibleToken(token)) {
      this.error.set('The link is incomplete or damaged. Open it again from your email.');
      this.state.set('failed');
      return;
    }
    try {
      const user = await firstValueFrom(
        this.kind() === 'verify-email'
          ? this.api.verifyEmail(token)
          : this.api.confirmEmailChange(token),
      );
      this.user.set(user);
      // The API revokes every session when an email change is confirmed (credentials_version bump).
      if (generation === this.session.sessionGeneration() && this.session.user()?.id === user.id) {
        if (this.kind() === 'confirm-email-change') await this.session.clearLocal();
        else this.session.setUser(user);
      }
      this.state.set('done');
    } catch (error) {
      this.error.set(authErrorMessage(error));
      this.state.set('failed');
    }
  }
}
