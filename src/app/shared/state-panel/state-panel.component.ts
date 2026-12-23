import { Component, input, output } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  busOutline,
  checkmarkCircleOutline,
  cloudOfflineOutline,
  constructOutline,
  lockClosedOutline,
  mailOutline,
  personCircleOutline,
  searchOutline,
  starOutline,
} from 'ionicons/icons';

/** Standard loading/empty/error/offline explanation with at most one recovery action. */
@Component({
  selector: 'app-state-panel',
  imports: [IonButton, IonIcon],
  templateUrl: './state-panel.component.html',
  styleUrl: './state-panel.component.scss',
})
export class StatePanelComponent {
  readonly icon = input('alert-circle-outline');
  readonly title = input.required<string>();
  readonly body = input('');
  readonly actionLabel = input<string>();
  readonly action = output<void>();

  constructor() {
    addIcons({
      alertCircleOutline,
      busOutline,
      checkmarkCircleOutline,
      cloudOfflineOutline,
      constructOutline,
      lockClosedOutline,
      mailOutline,
      personCircleOutline,
      searchOutline,
      starOutline,
    });
  }
}
