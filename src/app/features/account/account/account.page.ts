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
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { SessionService } from '../../../core/auth/session.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { displayNameValidators, trimmed } from '../auth-form';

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
  templateUrl: './account.page.html',
  styleUrl: '../account-layout.scss',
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
    const generation = this.session.sessionGeneration();
    this.busy.set(true);
    try {
      const updated = await firstValueFrom(this.api.updateProfile(value));
      if (generation !== this.session.sessionGeneration() || this.session.status() !== 'signed-in')
        return;
      this.session.setUser(updated);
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
    this.editingName.set(false);
    this.name.reset();
    await this.session.signOut();
  }
}
