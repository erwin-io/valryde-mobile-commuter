import { LngLat } from '../map/location.service';
import { Place } from './trip-planner.service';

export interface SelectedPlace {
  label: string;
  position: LngLat;
  name?: string;
  /** In-memory only; prevents GPS-derived selections being added to recent history. */
  currentLocation?: boolean;
  attribution?: string;
  viewport?: [number, number, number, number];
}

export function isPhilippinePosition([lng, lat]: LngLat): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && lng >= 116 && lng <= 127 && lat >= 4 && lat <= 21.5;
}

export function isPhilippinePlace(place: Place): boolean {
  return typeof place?.id === 'string' && typeof place.label === 'string' && typeof place.name === 'string' &&
    isPhilippinePosition([place.lng, place.lat]);
}

export function selectedPlace(place: Place, attribution?: string): SelectedPlace {
  return { name: place.name, label: place.label, position: [place.lng, place.lat], attribution, viewport: validViewport(place.viewport?.bounds) ? place.viewport?.bounds : undefined };
}

export function pinPlace(position: LngLat, label = 'Selected location'): SelectedPlace {
  return { label, position };
}

export function validViewport(bounds: [number, number, number, number] | undefined): boolean {
  if (!Array.isArray(bounds) || bounds.length !== 4) return false;
  const [w,s,e,n] = bounds;
  return w < e && s < n && isPhilippinePosition([w,s]) && isPhilippinePosition([e,n]);
}
