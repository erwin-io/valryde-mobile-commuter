import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, PRIMARY_OUTLET, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonTabBar } from '@ionic/angular/ion-tab-bar';
import { IonTabButton } from '@ionic/angular/ion-tab-button';
import { IonTabs } from '@ionic/angular/ion-tabs';
import { addIcons } from 'ionicons';
import { busOutline, mapOutline, personCircleOutline, starOutline } from 'ionicons/icons';

@Component({
  selector: 'app-tabs',
  imports: [IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel],
  templateUrl: './tabs.page.html',
})
export class TabsPage {
  private readonly router = inject(Router);
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  // Keep the real tabs/outlet mounted to preserve Ionic navigation stacks and Back behavior.
  // display:none also removes it from the accessibility tree; Ionic owns its ARIA attributes.
  // Only the account task page hides the bar; query parameters never affect the shell.
  protected readonly hideTabs = computed(() => {
    const segments = this.router.parseUrl(this.currentUrl()).root.children[PRIMARY_OUTLET]?.segments ?? [];
    return segments[0]?.path === 'tabs' && segments[1]?.path === 'account' && segments.length > 2;
  });

  constructor() {
    addIcons({ mapOutline, busOutline, starOutline, personCircleOutline });
  }
}
