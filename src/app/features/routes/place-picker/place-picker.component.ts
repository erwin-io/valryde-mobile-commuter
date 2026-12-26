import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonInput } from '@ionic/angular/ion-input';
import { IonNote } from '@ionic/angular/ion-note';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { addIcons } from 'ionicons';
import { locateOutline, location, locationOutline } from 'ionicons/icons';
import { AttributionControl, Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import { APP_CONFIG } from '../../../core/app-config';
import { LngLat, LocationService } from '../../map/location.service';
import { SelectedPlace, isPhilippinePosition, pinPlace, validViewport } from '../place-selection';

/** A temporary pick-only map. It never loads a vehicle feed or updates the main map. */
@Component({
  selector: 'app-place-picker',
  imports: [IonButton, IonInput, IonNote, IonIcon, IonFab, IonFabButton, IonSpinner],
  templateUrl: './place-picker.component.html',
  styleUrl: './place-picker.component.scss',
})
export class PlacePickerComponent {
  readonly initial = input<SelectedPlace | null>(null);
  readonly confirmed = output<{ place: SelectedPlace; currentLocation: boolean }>();
  readonly mapInteracted = output<void>();
  private readonly config = inject(APP_CONFIG);
  private readonly locationService = inject(LocationService);
  private locationGeneration = 0;
  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private map?: MapLibreMap;
  private resizeObserver?: ResizeObserver;
  readonly latitude = signal('');
  readonly longitude = signal('');
  readonly hasMap = signal(false);
  readonly mapError = signal(false);
  readonly manualCoordinates = signal(false);
  readonly locating = signal(false);
  private readonly moving = signal(false);
  readonly locationError = signal('');
  private readonly locationCandidate = signal<LngLat | null>(null);
  private readonly gpsPreview = signal(false);
  private readonly previewPoint = signal<SelectedPlace | null>(null);
  private readonly manualEdited = signal(false);
  readonly position = computed<LngLat | null>(() => {
    const lat = this.latitude().trim(), lng = this.longitude().trim();
    if (!lat || !lng) return null;
    const point: LngLat = [Number(lng), Number(lat)];
    return isPhilippinePosition(point) ? point : null;
  });

  readonly pinLabel = computed(() => this.matches(this.locationCandidate()) ? 'Your current location' :
    this.gpsPreview() ? 'Near your current location' :
    this.matches(this.previewPoint()?.position) ? this.previewPoint()!.label :
    this.matches(this.initial()?.position) ? this.initial()!.label : 'Selected map pin');
  readonly canConfirm = computed(() => !this.locating() && !this.moving() && !!this.position() &&
    (this.hasMap() || this.manualEdited() || this.gpsPreview() || this.matches(this.initial()?.position) || this.matches(this.locationCandidate()) || this.matches(this.previewPoint()?.position)));

  constructor() {
    addIcons({ locateOutline, location, locationOutline });
    afterNextRender(() => this.init());
    inject(DestroyRef).onDestroy(() => { this.cancelLocation(); this.resizeObserver?.disconnect(); this.map?.remove(); });
  }

  private init(): void {
    const start = this.initial()?.position ?? this.config.defaultCenter;
    this.setPosition(start);
    try {
      setWorkerUrl(new URL('maplibre/maplibre-gl-worker.mjs', document.baseURI).href);
      this.map = new MapLibreMap({
        container: this.container().nativeElement,
        style: this.config.mapStyleUrl,
        center: start,
        zoom: 15,
        minZoom: 5,
        maxZoom: 19,
        maxBounds: [[116, 4], [127, 21.5]],
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      this.map.addControl(new AttributionControl({ compact: true }), 'bottom-right');
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.map?.resize());
        this.resizeObserver.observe(this.container().nativeElement);
      }
      this.map.on('load', () => {
        this.hasMap.set(true); this.mapError.set(false);
        if (!this.manualCoordinates()) this.syncVisibleCenter();
      });
      this.map.on('error', () => { if (!this.hasMap()) this.mapError.set(true); });
      this.map.on('movestart', event => { if (event.originalEvent) { this.moving.set(true); this.cancelLocation(); this.mapInteracted.emit(); } });
      this.map.on('moveend', event => {
        this.moving.set(false);
        if (event.originalEvent) {
          this.cancelLocation();
          this.locationError.set('');
          this.syncVisibleCenter();
          // An intentionally moved pin is a manual selection rather than an implicit GPS record.
          if (!this.matches(this.locationCandidate())) { this.gpsPreview.set(false); this.locationCandidate.set(null); }
        } else if (this.hasMap() && !this.manualCoordinates()) {
          this.syncVisibleCenter();
        }
      });
      const bounds = this.initial()?.viewport;
      if (bounds && validViewport(bounds)) {
        // Keep the confirmed point at the crosshair while fitting the provider's entire extent.
        const dx = Math.max(start[0] - bounds[0], bounds[2] - start[0]);
        const dy = Math.max(start[1] - bounds[1], bounds[3] - start[1]);
        this.map.fitBounds([[start[0]-dx, start[1]-dy], [start[0]+dx, start[1]+dy]], { padding: 20, maxZoom: 16, duration: 0 });
      }
    } catch {
      this.mapError.set(true);
    }
  }

  private matches(candidate: LngLat | undefined | null): boolean {
    const point = this.position();
    return !!candidate && !!point && Math.abs(candidate[0] - point[0]) < 0.000002 && Math.abs(candidate[1] - point[1]) < 0.000002;
  }

  private cancelLocation(): void { this.locationGeneration++; this.locating.set(false); }

  async recenterOnLocation(): Promise<void> {
    if (this.locating()) return;
    this.mapInteracted.emit();
    const generation = ++this.locationGeneration;
    this.locating.set(true);
    this.locationError.set('');
    const result = await this.locationService.locate().catch(() => ({ kind: 'unavailable' } as const));
    if (generation !== this.locationGeneration) return;
    this.locating.set(false);
    if (result.kind === 'located' && isPhilippinePosition(result.position)) {
      this.locationCandidate.set(result.position);
      this.gpsPreview.set(true);
      this.previewPoint.set(null);
      this.setPosition(result.position);
      this.centerCoordinates();
    } else {
      this.locationError.set(result.kind === 'denied' ? 'Location permission was denied.' : 'Your location is unavailable. Move the pin or search instead.');
    }
  }

  preview(place: SelectedPlace): void {
    if (!isPhilippinePosition(place.position)) return;
    this.cancelLocation();
    this.locationError.set('');
    this.locationCandidate.set(null);
    this.gpsPreview.set(false);
    this.previewPoint.set(place);
    this.setPosition(place.position);
    this.centerCoordinates();
  }

  private setPosition(point: LngLat): void {
    this.longitude.set(point[0].toFixed(6));
    this.latitude.set(point[1].toFixed(6));
  }

  editCoordinate(axis: 'lat' | 'lng', value: string | number | null | undefined): void {
    this.cancelLocation();
    this.gpsPreview.set(false);
    this.locationCandidate.set(null);
    this.manualEdited.set(true);
    this.manualCoordinates.set(true);
    (axis === 'lat' ? this.latitude : this.longitude).set(String(value ?? ''));
  }

  centerCoordinates(): void {
    const point = this.position();
    if (point && this.map) {
      this.map.jumpTo({ center: point });
      this.syncVisibleCenter();
    }
  }

  private syncVisibleCenter(): void {
    const center = this.map?.getCenter();
    if (center) this.setPosition([center.lng, center.lat]);
  }

  toggleManualCoordinates(): void {
    if (this.manualCoordinates()) {
      if (!this.position()) return;
      // Reconcile typed coordinates with the visible pin before hiding the fields.
      this.centerCoordinates();
    }
    this.manualCoordinates.update(open => !open);
  }

  confirm(): void {
    if (!this.canConfirm()) return;
    if (this.hasMap()) {
      if (this.manualCoordinates()) this.centerCoordinates();
      else this.syncVisibleCenter();
    }
    const point = this.position();
    if (!point) return;
    const matchingInitial = this.matches(this.initial()?.position);
    const currentLocation = this.gpsPreview() || (matchingInitial && ['Your current location','Near your current location'].includes(this.initial()?.label ?? ''));
    const place = currentLocation ? { label: this.pinLabel(), position: point } :
      this.matches(this.previewPoint()?.position) ? this.previewPoint()! :
      this.matches(this.initial()?.position) ? this.initial()! : pinPlace(point);
    this.confirmed.emit({ place, currentLocation });
  }
}
