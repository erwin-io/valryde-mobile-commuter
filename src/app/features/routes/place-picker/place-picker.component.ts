import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonInput } from '@ionic/angular/ion-input';
import { IonNote } from '@ionic/angular/ion-note';
import { AttributionControl, Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import { APP_CONFIG } from '../../../core/app-config';
import { LngLat } from '../../map/location.service';
import { SelectedPlace, isPhilippinePosition, pinPlace, validViewport } from '../place-selection';

/** A temporary pick-only map. It never loads a vehicle feed or updates the main map. */
@Component({
  selector: 'app-place-picker',
  imports: [IonButton, IonInput, IonNote],
  templateUrl: './place-picker.component.html',
  styleUrl: './place-picker.component.scss',
})
export class PlacePickerComponent {
  readonly initial = input<SelectedPlace | null>(null);
  readonly confirmed = output<SelectedPlace>();
  readonly cancelled = output<void>();
  private readonly config = inject(APP_CONFIG);
  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private map?: MapLibreMap;
  private resizeObserver?: ResizeObserver;
  readonly latitude = signal('');
  readonly longitude = signal('');
  readonly hasMap = signal(false);
  readonly mapError = signal(false);
  readonly manualCoordinates = signal(false);
  private readonly manualEdited = signal(false);
  readonly position = computed<LngLat | null>(() => {
    const lat = this.latitude().trim(), lng = this.longitude().trim();
    if (!lat || !lng) return null;
    const point: LngLat = [Number(lng), Number(lat)];
    return isPhilippinePosition(point) ? point : null;
  });

  readonly canConfirm = computed(() => !!this.position() && (this.hasMap() || this.manualEdited() || !!this.initial()));

  constructor() {
    afterNextRender(() => this.init());
    inject(DestroyRef).onDestroy(() => { this.resizeObserver?.disconnect(); this.map?.remove(); });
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
      this.map.on('load', () => { this.hasMap.set(true); this.mapError.set(false); });
      this.map.on('error', () => { if (!this.hasMap()) this.mapError.set(true); });
      this.map.on('moveend', event => {
        if (!event.originalEvent) return;
        const center = this.map?.getCenter();
        if (center) this.setPosition([center.lng, center.lat]);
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

  private setPosition(point: LngLat): void {
    this.longitude.set(point[0].toFixed(6));
    this.latitude.set(point[1].toFixed(6));
  }

  editCoordinate(axis: 'lat' | 'lng', value: string | number | null | undefined): void {
    this.manualEdited.set(true);
    (axis === 'lat' ? this.latitude : this.longitude).set(String(value ?? ''));
  }

  centerCoordinates(): void {
    const point = this.position();
    if (point && this.map && this.hasMap()) {
      this.map.jumpTo({ center: point });
      const center = this.map.getCenter();
      this.setPosition([center.lng, center.lat]);
    }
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
    if (this.manualCoordinates() && this.hasMap()) this.centerCoordinates();
    const point = this.position();
    if (!point) return;
    const initial = this.initial();
    if (initial && Math.abs(initial.position[0] - point[0]) < 0.000002 && Math.abs(initial.position[1] - point[1]) < 0.000002) {
      this.confirmed.emit(initial);
    } else {
      this.confirmed.emit(pinPlace(point));
    }
  }
}
