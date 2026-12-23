import { Component, inject } from '@angular/core';
import { ConnectivityService } from '../../core/connectivity.service';

@Component({
  selector: 'app-offline-banner',
  templateUrl: './offline-banner.component.html',
  styleUrl: './offline-banner.component.scss',
})
export class OfflineBannerComponent {
  protected readonly connectivity = inject(ConnectivityService);
}
