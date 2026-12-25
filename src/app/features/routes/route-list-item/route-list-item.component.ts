import { Component, computed, input, output } from '@angular/core';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { RouteBadgeComponent } from '../route-badge/route-badge.component';
import { ExploreRoute } from '../transit-explore.service';

@Component({
  selector: 'app-route-list-item',
  imports: [IonItem, IonLabel, RouteBadgeComponent],
  templateUrl: './route-list-item.component.html',
  styleUrl: './route-list-item.component.scss',
})
export class RouteListItemComponent {
  readonly route = input.required<ExploreRoute>();
  readonly selected = output<ExploreRoute>();

  protected readonly endpoints = computed(() => {
    const [first] = this.route().directions;
    return first ? `${first.originName} – ${first.destinationName}` : null;
  });

  protected readonly nameIsCode = computed(() =>
    this.route().publicName.trim().toLowerCase() === this.route().routeCode.trim().toLowerCase());
}
