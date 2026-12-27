import { Component, DestroyRef, InjectionToken, inject, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonAlert } from '@ionic/angular/ion-alert';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonModal } from '@ionic/angular/ion-modal';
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
import { App, type AppInfo } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { firstValueFrom } from 'rxjs';
import { AuthApiService } from '../../../core/auth/auth-api.service';
import { authErrorMessage } from '../../../core/auth/auth-errors';
import { SessionService } from '../../../core/auth/session.service';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { displayNameValidators, trimmed } from '../auth-form';

// Local native metadata only; browser sessions do not pretend to be an Android build.
export const ACCOUNT_BUILD_INFO = new InjectionToken<() => Promise<AppInfo | null>>('Account build info', {
  providedIn: 'root',
  factory: () => async () => Capacitor.isNativePlatform() ? App.getInfo() : null,
});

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
    IonButtons,
    IonModal,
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
  private readonly readBuildInfo = inject(ACCOUNT_BUILD_INFO);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly nativeBuild = signal<AppInfo | null>(null);

  constructor() {
    void this.readBuildInfo().then(info => {
      if (!this.destroyRef.destroyed && info?.version && info.build) this.nativeBuild.set(info);
    }).catch(() => { /* Metadata is optional and must never block Account. */ });
  }

  readonly name = new FormControl('', { nonNullable: true, validators: displayNameValidators });
  // [formGroup] makes Angular own the submit; a bare <form> would do a native GET and reload the app.
  protected readonly nameForm = new FormGroup({ name: this.name });
  readonly editingName = signal(false);
  readonly busy = signal(false);
  readonly message = signal<string | null>(null);
  readonly nameError = signal<string | null>(null);
  private readonly nameModal = viewChild(IonModal);
  private readonly active = signal(true);
  private viewGeneration = 0;
  protected readonly canDismissName = () => !this.active() || !this.busy() || this.session.status() !== 'signed-in';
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
    if (!this.active() || this.busy()) return;
    this.name.reset(current);
    this.message.set(null);
    this.nameError.set(null);
    this.editingName.set(true);
  }

  closeName(): void {
    if (!this.canDismissName()) return;
    this.editingName.set(false);
  }

  nameDismissed(): void {
    this.editingName.set(false);
    this.name.reset();
    this.nameError.set(null);
  }

  async saveName(): Promise<void> {
    const value = trimmed(this.name.value);
    if (!value || this.name.invalid || this.busy()) {
      this.name.markAsTouched();
      return;
    }
    const generation = this.session.sessionGeneration();
    const view = this.viewGeneration;
    if (!this.active() || this.session.status() !== 'signed-in') return;
    this.busy.set(true);
    this.nameError.set(null);
    try {
      const updated = await firstValueFrom(this.api.updateProfile(value));
      if (generation !== this.session.sessionGeneration() || this.session.status() !== 'signed-in')
        return;
      this.session.setUser(updated);
      if (view === this.viewGeneration && this.active()) {
        this.editingName.set(false);
        this.message.set('Name updated.');
      }
    } catch (error) {
      if (generation === this.session.sessionGeneration() && view === this.viewGeneration && this.active() && this.session.status() === 'signed-in')
        this.nameError.set(authErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  ionViewWillEnter(): void { this.active.set(true); }

  ionViewWillLeave(): void {
    this.active.set(false);
    this.viewGeneration++;
    this.editingName.set(false);
    this.confirmSignOut.set(false);
    this.name.reset();
    this.nameError.set(null);
    void this.nameModal()?.dismiss(undefined, 'view-leave').catch(() => undefined);
  }

  async signOut(): Promise<void> {
    this.message.set(null);
    this.editingName.set(false);
    this.name.reset();
    await this.session.signOut();
  }
}
