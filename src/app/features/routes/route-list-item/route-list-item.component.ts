import { Component, computed, input, output } from '@angular/core';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { RouteBadgeComponent } from '../route-badge/route-badge.component';
import { TransitRoute } from '../transit-routes.service';

@Component({
  selector: 'app-route-list-item',
  imports: [IonItem, IonLabel, RouteBadgeComponent],
  templateUrl: './route-list-item.component.html',
  styleUrl: './route-list-item.component.scss',
})
export class RouteListItemComponent {
  readonly route = input.required<TransitRoute>();
  readonly selected = output<TransitRoute>();

  protected readonly endpoints = computed(() => {
    const [first, ...rest] = this.route().directions;
    if (!first) return null;
    const summary = `${first.originName} – ${first.destinationName}`;
    return rest.length ? `${summary} · ${this.route().directions.length} directions` : summary;
  });
}
