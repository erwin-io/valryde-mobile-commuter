import type { Vehicle } from '../../core/scoped-mobile-tracking';
import type { AdaptiveVehicle } from '../../core/adaptive-tracking';
import type { LngLat } from '../map/location.service';

export type MapVehicle = Vehicle & { tier: 'live' | 'estimated' | 'snapshot' | 'reconnecting'; distanceMeters?: number; predictionUntilMs?: number };
const radians = (value: number) => value * Math.PI / 180;

export function greatCircleMeters(a: LngLat, b: LngLat): number {
  const h = Math.sin(radians(b[1] - a[1]) / 2) ** 2 +
    Math.cos(radians(a[1])) * Math.cos(radians(b[1])) * Math.sin(radians(b[0] - a[0]) / 2) ** 2;
  return 12_742_017.6 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
}

/** REST recovery is route-authorized. When nearby is enabled, filter locally without transmitting location. */
export function mapSnapshot(vehicles: Vehicle[], center: LngLat | null): MapVehicle[] {
  return vehicles.flatMap((row): MapVehicle[] => {
    if (!center) return [{ ...row, tier: 'snapshot' }];
    const distanceMeters = Math.round(greatCircleMeters(center, [row.position.longitude, row.position.latitude]));
    if (distanceMeters > 5000) return [];
    return [{ ...row, tier: 'snapshot', distanceMeters }];
  });
}

export function sortVisibleVehicles(vehicles: MapVehicle[] | AdaptiveVehicle[]): MapVehicle[] {
  return [...vehicles].sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity) ||
    (a.plateNo ?? a.jeepneyId).localeCompare(b.plateNo ?? b.jeepneyId));
}

export function vehicleStatus(vehicle: MapVehicle): string {
  switch (vehicle.tier) {
    case 'live': return 'Live GPS';
    case 'estimated': return 'Estimated · less frequent';
    case 'snapshot': return 'Recent GPS · auto-refresh';
    case 'reconnecting': return 'Recent GPS · reconnecting';
  }
}

export function headingLabel(heading: number): string {
  const labels = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return labels[Math.round(heading / 45) % 8]!;
}

/** The position's measured timestamp is retained, even while the visual marker is interpolating. */
export function fixLabel(vehicle: MapVehicle): string {
  return new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' })
    .format(new Date(vehicle.position.fixTime));
}
