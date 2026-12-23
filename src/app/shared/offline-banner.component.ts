import { Component, inject } from '@angular/core';
import { ConnectivityService } from '../core/connectivity.service';

@Component({
  selector: 'app-offline-banner',
  template: `
    @if (!connectivity.online()) {
      <div class="offline-banner" role="status">
        You’re offline. Live vehicles and place search are unavailable.
      </div>
    }
  `,
  styles: `
    .offline-banner {
      box-sizing: border-box;
      padding: calc(var(--ion-safe-area-top, 0px) + 8px) 16px 8px;
      background: var(--valryde-warning);
      color: #fff;
      font-size: 14px;
      line-height: 20px;
      text-align: center;
    }
  `,
})
export class OfflineBannerComponent {
  protected readonly connectivity = inject(ConnectivityService);
}
