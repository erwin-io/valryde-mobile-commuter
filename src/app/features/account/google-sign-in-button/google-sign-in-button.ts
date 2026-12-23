import { Component, input, output } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
@Component({
  selector: 'app-google-sign-in-button',
  imports: [IonButton, IonSpinner],
  templateUrl: './google-sign-in-button.html',
  styleUrl: './google-sign-in-button.scss',
})
export class GoogleSignInButton {
  readonly disabled = input(false);
  readonly loading = input(false);
  readonly selected = output<void>();
}
