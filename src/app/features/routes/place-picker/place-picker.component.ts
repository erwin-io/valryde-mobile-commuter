import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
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
import { nearestRoadPin, RoadPin } from './road-pin';

/** A temporary pick-only map. It never loads a vehicle feed or updates the main map. */
@Component({
  selector: 'app-place-picker',
  imports: [IonButton, IonNote, IonIcon, IonFab, IonFabButton, IonSpinner],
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
  private adjusting = false;
  private pendingSnap = true;
  readonly hasMap = signal(false);
  readonly mapError = signal(false);
  readonly locating = signal(false);
  private readonly moving = signal(false);
  readonly locationError = signal('');
  private readonly gpsPreview = signal(false);
  private readonly previewPoint = signal<SelectedPlace | null>(null);
  private readonly road = signal<RoadPin | null>(null);
  private readonly checking = signal(true);
  readonly position = computed(() => this.road()?.position ?? null);
  readonly pinLabel = computed(() => {
    const road = this.road();
    if (!road) return this.checking() ? 'Finding a nearby road…' : 'Choose a road or path';
    if (this.gpsPreview()) return road.label + ' · Near your current location';
    const preview = this.previewPoint();
    return preview && !preview.label.startsWith('Map pin ·') && preview.label !== 'Selected location' ? preview.label : road.label;
  });
  readonly pinDescription = computed(() => this.moving() ? 'Move the map to adjust your pin.' :
    this.checking() ? 'Checking the map for nearby roads.' :
    !this.road() ? 'Move closer to a mapped road or path, or zoom in.' :
    this.previewPoint() && this.pinLabel() !== this.road()?.label ? 'Road access: ' + this.road()!.label :
    'Pin placed on a mapped road or path.');
  readonly canConfirm = computed(() => !this.locating() && !this.moving() && !this.checking() && !!this.road());

  constructor() {
    addIcons({ locateOutline, location, locationOutline });
    afterNextRender(() => this.init());
    inject(DestroyRef).onDestroy(() => { this.cancelLocation(); this.resizeObserver?.disconnect(); this.map?.remove(); });
  }

  private init(): void {
    const initial = this.initial();
    const start = initial?.position ?? this.config.defaultCenter;
    this.previewPoint.set(initial);
    this.gpsPreview.set(!!initial?.currentLocation || ['Your current location', 'Near your current location'].includes(initial?.label ?? ''));
    try {
      setWorkerUrl(new URL('maplibre/maplibre-gl-worker.mjs', document.baseURI).href);
      this.map = new MapLibreMap({
        container: this.container().nativeElement,
        style: this.config.mapStyleUrl,
        center: start,
        zoom: 16,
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
      this.map.on('error', () => { if (!this.hasMap()) { this.mapError.set(true); this.checking.set(false); } });
      this.map.on('movestart', event => {
        if (this.adjusting) return;
        if (event.originalEvent) {
          this.moving.set(true);
          this.invalidateRoad();
          this.cancelLocation();
          this.gpsPreview.set(false);
          this.previewPoint.set(null);
          this.locationError.set('');
          this.mapInteracted.emit();
        }
      });
      this.map.on('moveend', () => {
        if (this.adjusting) return;
        this.moving.set(false);
        // ResizeObserver causes movement events too. Keep an already validated
        // center stable when the footer changes size instead of resnapping.
        const road = this.road();
        const center = this.map?.getCenter();
        if (road && center && (Math.abs(center.lng-road.position[0]) > 0.000002 || Math.abs(center.lat-road.position[1]) > 0.000002 || this.map!.getZoom() < 14)) {
          this.invalidateRoad();
        }
      });
      // Idle waits until the local tiles are ready. One projection per settled selection.
      this.map.on('idle', () => this.settleRoad());
      const bounds = initial?.viewport;
      if (bounds && validViewport(bounds)) {
        const dx = Math.max(start[0] - bounds[0], bounds[2] - start[0]);
        const dy = Math.max(start[1] - bounds[1], bounds[3] - start[1]);
        this.map.fitBounds([[start[0]-dx, start[1]-dy], [start[0]+dx, start[1]+dy]], { padding: 20, maxZoom: 16, duration: 0 });
      }
    } catch {
      this.mapError.set(true);
      this.checking.set(false);
    }
  }

  private invalidateRoad(): void {
    this.road.set(null);
    this.pendingSnap = true;
    this.checking.set(true);
  }

  private settleRoad(): void {
    if (!this.map || !this.hasMap() || !this.pendingSnap || this.moving() || this.locating()) return;
    this.pendingSnap = false;
    const center = this.map.getCenter();
    let road: RoadPin | null = null;
    try { road = nearestRoadPin(this.map, [center.lng, center.lat]); } catch { /* Fail closed if map data is unavailable. */ }
    if (road && isPhilippinePosition(road.position)) {
      this.adjusting = true;
      try {
        this.map.jumpTo({ center: road.position });
        const actual = this.map.getCenter();
        if (Math.abs(actual.lng - road.position[0]) > 0.000002 || Math.abs(actual.lat - road.position[1]) > 0.000002) road = null;
      } finally { this.adjusting = false; }
    } else road = null;
    this.road.set(road);
    this.checking.set(false);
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
      this.gpsPreview.set(true);
      this.previewPoint.set(null);
      this.centerOn(result.position);
    } else {
      this.locationError.set(result.kind === 'denied' ? 'Location permission was denied.' : 'Your location is unavailable. Move the pin or search instead.');
      this.map?.triggerRepaint();
    }
  }

  preview(place: SelectedPlace): void {
    if (!isPhilippinePosition(place.position)) return;
    this.cancelLocation();
    this.locationError.set('');
    this.gpsPreview.set(!!place.currentLocation);
    this.previewPoint.set(place);
    this.centerOn(place.position);
  }

  private centerOn(point: LngLat): void {
    this.invalidateRoad();
    this.map?.jumpTo({ center: point, zoom: Math.max(this.map.getZoom(), 16) });
    this.map?.triggerRepaint();
  }

  confirm(): void {
    if (!this.canConfirm()) return;
    const road = this.road();
    if (!road || !this.map) return;
    const center = this.map.getCenter();
    if (Math.abs(center.lng - road.position[0]) > 0.000002 || Math.abs(center.lat - road.position[1]) > 0.000002) return;
    const currentLocation = this.gpsPreview();
    const preview = this.previewPoint();
    const place = { ...pinPlace(road.position, this.pinLabel()), ...(preview?.name ? {name: preview.name} : {}), ...(preview?.attribution ? {attribution:preview.attribution} : {}), ...(currentLocation ? {currentLocation: true} : {}) };
    this.confirmed.emit({ place, currentLocation });
  }
}
