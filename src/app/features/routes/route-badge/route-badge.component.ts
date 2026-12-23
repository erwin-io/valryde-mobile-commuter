import { Component, computed, input } from '@angular/core';
import { badgeTextColor, routeColor } from '../route-geometry';

/** Route code on the Admin-defined route color; color is never the only cue (the code is always shown). */
@Component({
  selector: 'app-route-badge',
  templateUrl: './route-badge.component.html',
  styleUrl: './route-badge.component.scss',
})
export class RouteBadgeComponent {
  readonly code = input.required<string>();
  readonly color = input.required<string>();
  protected readonly background = computed(() => routeColor(this.color()));
  protected readonly textColor = computed(() => badgeTextColor(this.background()));
}
