import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonAlert } from '@ionic/angular/ion-alert';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonNote } from '@ionic/angular/ion-note';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { firstValueFrom } from 'rxjs';
import { AuthApiService } from '../../core/auth/auth-api.service';
import { authErrorMessage } from '../../core/auth/auth-errors';
import { SessionService } from '../../core/auth/session.service';
import { StatePanelComponent } from '../../shared/state-panel.component';
import { displayNameValidators, trimmed } from './auth-form';

@Component({
  selector: 'app-account-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonList,
    IonListHeader,
    IonItem,
    IonLabel,
    IonInput,
    IonNote,
    IonButton,
    IonAlert,
    IonSpinner,
    StatePanelComponent,
  ],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Account</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <div class="account-layout">
        @switch (session.status()) {
          @case ('restoring') {
            <div class="restoring" role="status">
              <ion-spinner aria-hidden="true" />
              <span>Restoring your session…</span>
            </div>
          }
          @case ('restore-failed') {
            <app-state-panel
              icon="cloud-offline-outline"
              title="Can’t restore your session"
              body="Check your connection or unlock your device, then try again. You can still use the map and routes."
              actionLabel="Try again"
              (action)="session.restore()"
            />
          }
          @case ('signed-out') {
            @if (session.endedByServer()) {
              <ion-note class="message" role="alert">
                Your session ended, for example after a password or email change on another device.
                Please sign in again.
              </ion-note>
            }
            <app-state-panel
              icon="person-circle-outline"
              title="Your VALRYDE account"
              body="Routes and the map work without an account. Sign in to keep your profile on this device."
            />
            <div class="account-actions">
              <ion-button class="action" expand="block" routerLink="/tabs/account/sign-in"
                >Sign in</ion-button
              >
              <ion-button
                class="action"
                expand="block"
                fill="outline"
                routerLink="/tabs/account/register"
              >
                Create an account
              </ion-button>
            </div>
          }
          @case ('signed-in') {
            @if (session.user(); as user) {
              <ion-list class="profile-list" inset>
                <ion-list-header><ion-label>Profile</ion-label></ion-list-header>
                @if (editingName()) {
                  <form
                    class="account-form"
                    [attr.aria-busy]="busy()"
                    [formGroup]="nameForm"
                    (ngSubmit)="saveName()"
                  >
                    <ion-input
                      fill="outline"
                      mode="md"
                      [readonly]="busy()"
                      formControlName="name"
                      [class.ion-touched]="name.touched"
                      [class.ion-untouched]="!name.touched"
                      label="Name"
                      labelPlacement="stacked"
                      autocomplete="name"
                      [maxlength]="120"
                      errorText="Enter a name of up to 120 characters."
                    />
                    <div class="inline-actions">
                      <ion-button
                        type="button"
                        fill="clear"
                        [disabled]="busy()"
                        (click)="editingName.set(false)"
                        >Cancel</ion-button
                      >
                      <ion-button type="submit" [disabled]="busy()">
                        @if (busy()) {
                          <ion-spinner aria-hidden="true" />
                        }
                        {{ busy() ? 'Saving...' : 'Save' }}</ion-button
                      >
                    </div>
                  </form>
                } @else {
                  <ion-item button detail (click)="editName(user.displayName)">
                    <ion-label>
                      <p>Name</p>
                      <h2>{{ user.displayName }}</h2>
                    </ion-label>
                  </ion-item>
                }
                <ion-item button detail routerLink="/tabs/account/change-email">
                  <ion-label>
                    <p>Email</p>
                    <h2>{{ user.email }}</h2>
                  </ion-label>
                  <ion-note slot="end">{{
                    user.emailVerified ? 'Verified' : 'Not verified'
                  }}</ion-note>
                </ion-item>
                <ion-item button detail routerLink="/tabs/account/change-password">
                  <ion-label>Change password</ion-label>
                </ion-item>
              </ion-list>
              @if (message(); as text) {
                <ion-note class="message" role="status">{{ text }}</ion-note>
              }
              <ion-button
                class="action"
                expand="block"
                fill="outline"
                color="danger"
                [disabled]="busy()"
                (click)="confirmSignOut.set(true)"
              >
                Sign out
              </ion-button>
              <p class="fine-print">Signing out removes your session from this device only.</p>
              <ion-alert
                [isOpen]="confirmSignOut()"
                header="Sign out?"
                message="You can still browse the map and routes without an account."
                [buttons]="signOutButtons"
                (didDismiss)="confirmSignOut.set(false)"
              />
            }
          }
        }
      </div>
    </ion-content>
  `,
  styleUrl: './account-layout.scss',
})
export class AccountPage {
  protected readonly session = inject(SessionService);
  private readonly api = inject(AuthApiService);

  readonly name = new FormControl('', { nonNullable: true, validators: displayNameValidators });
  // [formGroup] makes Angular own the submit; a bare <form> would do a native GET and reload the app.
  protected readonly nameForm = new FormGroup({ name: this.name });
  readonly editingName = signal(false);
  readonly busy = signal(false);
  readonly message = signal<string | null>(null);
  readonly confirmSignOut = signal(false);
  protected readonly signOutButtons = [
    { text: 'Cancel', role: 'cancel' },
    {
      text: 'Sign out',
      role: 'confirm',
      handler: () => {
        void this.signOut();
      },
    },
  ];

  editName(current: string): void {
    this.name.reset(current);
    this.message.set(null);
    this.editingName.set(true);
  }

  async saveName(): Promise<void> {
    const value = trimmed(this.name.value);
    if (!value || this.name.invalid || this.busy()) {
      this.name.markAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      this.session.setUser(await firstValueFrom(this.api.updateProfile(value)));
      this.editingName.set(false);
      this.message.set('Name updated.');
    } catch (error) {
      this.message.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async signOut(): Promise<void> {
    this.message.set(null);
    await this.session.signOut();
  }
}
