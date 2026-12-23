import { Component } from '@angular/core';
import { IonApp } from '@ionic/angular/ion-app';
import { IonRouterOutlet } from '@ionic/angular/ion-router-outlet';
import { OfflineBannerComponent } from './shared/offline-banner.component';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet, OfflineBannerComponent],
  styles: "ion-app { display: flex; flex-direction: column; } app-offline-banner { flex: 0 0 auto; } ion-router-outlet { position: relative; inset: auto; flex: 1 1 0; min-height: 0; }",
  template: `
    <ion-app>
      <app-offline-banner />
      <ion-router-outlet />
    </ion-app>
  `,
})
export class App {}
