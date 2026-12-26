import { Component, inject, OnInit } from '@angular/core';
import { NativeRootBack } from './core/native-root-back';
import { NativeEmailLinks } from './core/auth/native-email-links';
import { IonApp } from '@ionic/angular/ion-app';
import { IonRouterOutlet } from '@ionic/angular/ion-router-outlet';
import { OfflineBannerComponent } from './shared/offline-banner/offline-banner.component';

@Component({
  selector: 'app-root',
  imports: [IonApp, IonRouterOutlet, OfflineBannerComponent],
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App implements OnInit {
  private readonly emailLinks = inject(NativeEmailLinks);
  private readonly rootBack = inject(NativeRootBack);
  ngOnInit(): void {
    void this.emailLinks.start();
    this.rootBack.start();
  }
}
