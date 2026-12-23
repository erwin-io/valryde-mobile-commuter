import {
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  NgZone,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import type { MapVehicle } from '../tracking/vehicle-map';
import { VehicleMotion } from '../tracking/vehicle-motion';
import type { FeatureCollection } from 'geojson';
import { AttributionControl, GeoJSONSource, Map as MapLibreMap, MapOptions, setWorkerUrl } from 'maplibre-gl';
import { StatePanelComponent } from '../../shared/state-panel.component';
import { LngLat } from './location.service';

export type MapState = 'initializing' | 'ready' | 'style-error';

export type MapLike = Pick<
  MapLibreMap,
  | 'on'
  | 'remove'
  | 'resize'
  | 'stop'
  | 'easeTo'
  | 'fitBounds'
  | 'addSource'
  | 'addControl'
  | 'addLayer'
  | 'getSource'
  | 'setPaintProperty'
  | 'queryRenderedFeatures'
>;

/** A validated official route-direction line to draw (Admin-owned geometry and color). */
export interface RouteLine {
  id: string;
  coordinates: LngLat[];
  color: string;
}

export const MAP_FACTORY = new InjectionToken<(options: MapOptions) => MapLike>('MAP_FACTORY', {
  providedIn: 'root',
  factory: () => {
    // MapLibre resolves its worker relative to its own module URL, which bundling breaks;
    // angular.json copies the worker next to the app instead.
    setWorkerUrl(new URL('maplibre/maplibre-gl-worker.mjs', document.baseURI).href);
    return (options) => new MapLibreMap(options);
  },
});

const USER_LOCATION_SOURCE = 'valryde-user-location';
const VEHICLE_SOURCE = 'valryde-adaptive-vehicles';
const VEHICLE_LABEL_LAYER = 'valryde-vehicle-label';
const ROUTE_SOURCE = 'valryde-route';
const ROUTE_CASING_LAYER = 'valryde-route-casing';
const ROUTE_LINE_LAYER = 'valryde-route-line';

/** Owns the MapLibre instance, its lifecycle, and declarative layer updates. No HTTP or business rules. */
@Component({
  selector: 'app-transit-map',
  imports: [IonSpinner, StatePanelComponent],
  template: `
    <div #container class="map-canvas" role="region" aria-label="Transit map"></div>
    @switch (state()) {
      @case ('initializing') {
        <div class="map-overlay" role="status">
          <ion-spinner aria-hidden="true" />
          <span>Loading map…</span>
        </div>
      }
      @case ('style-error') {
        <div class="map-overlay">
          <app-state-panel
            icon="cloud-offline-outline"
            title="The map couldn’t load"
            body="Check your connection and try again. The other tabs still work."
            actionLabel="Retry"
            (action)="retry()"
          />
        </div>
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      width: 100%;
      height: 100%;
    }
    .map-canvas {
      position: absolute;
      inset: 0;
    }
    :host ::ng-deep .maplibregl-ctrl-top-left { top: calc(var(--ion-safe-area-top, 0px) + 68px); max-width: calc(100% - 84px); }
    :host ::ng-deep .maplibregl-ctrl-attrib.maplibregl-compact-show { box-sizing: border-box; max-width: calc(100vw - 100px); white-space: normal; overflow-wrap: anywhere; }
    .map-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      background: var(--valryde-background);
      color: var(--valryde-muted);
    }
  `,
})
export class TransitMapComponent {
  readonly styleUrl = input.required<string>();
  readonly center = input.required<LngLat>();
  readonly zoom = input.required<number>();
  readonly userLocation = input<LngLat | null>(null);
  readonly vehicles = input<MapVehicle[]>([]);
  readonly routeCode = input('');
  readonly selectedVehicleId = input<string | null>(null);
  readonly vehicleSelected = output<string>();
  readonly routeLine = input<RouteLine | null>(null);
  /** Pixels hidden by overlays at the bottom (e.g. a sheet), used when fitting a route. */
  readonly bottomInset = input(0);
  /** Whether the Ionic Map tab is visible. Hidden tabs stop camera work until re-entry. */
  readonly active = input(true);
  /** Optional 3D-style camera only; route geometry remains the same authoritative 2D line. */
  readonly perspective = input(false);
  /** Emits when the user pans the map by gesture (used to leave follow mode). */
  readonly userPanned = output<void>();

  readonly state = signal<MapState>('initializing');

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private readonly createMap = inject(MAP_FACTORY);
  private readonly zone = inject(NgZone);
  private readonly motion = new VehicleMotion();
  private animationFrame?: number;
  private map?: MapLike;
  private fittedRouteId?: string;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.init();
      const observer = new ResizeObserver(() => {
        if (!this.active()) return;
        this.map?.resize();
        // A route chosen while this tab was hidden is fitted once the map becomes visible.
        if (this.state() === 'ready') this.fitRouteIfNeeded();
      });
      observer.observe(this.container().nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    destroyRef.onDestroy(() => this.dispose());

    effect(() => {
      const position = this.userLocation();
      if (this.state() === 'ready') this.renderUserLocation(position);
    });

    effect(() => {
      const vehicles = this.vehicles();
      const active = this.active();
      const routeCode = this.routeCode();
      const selected = this.selectedVehicleId();
      if (this.state() !== 'ready') return;
      this.cancelVehicleAnimation();
      const now = performance.now();
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      if (!active) {
        this.motion.clear();
        this.map?.getSource<GeoJSONSource>(VEHICLE_SOURCE)?.setData(emptyCollection());
        return;
      }
      this.motion.update(vehicles, now, !reduceMotion);
      this.zone.runOutsideAngular(() => this.renderVehicles(routeCode, selected, now));
    });

    effect(() => {
      const line = this.routeLine();
      if (this.state() === 'ready') this.renderRoute(line);
    });

    effect(() => {
      const active = this.active();
      if (this.state() !== 'ready' || !this.map) return;
      if (!active) {
        this.map.stop();
        return;
      }
      this.map.resize();
      this.fitRouteIfNeeded();
    });

    effect(() => {
      const perspective = this.perspective();
      const active = this.active();
      if (!active || this.state() !== 'ready' || !this.map) return;
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      this.map.easeTo({ pitch: perspective ? 45 : 0, bearing: 0, duration: reduceMotion ? 0 : 400 });
    });
  }

  retry(): void {
    this.dispose();
    this.init();
  }

  /** Moves the camera only; no animation when the user prefers reduced motion. */
  focus(position: LngLat, keepZoom = false): void {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.map?.easeTo({ center: position, ...(keepZoom ? {} : { zoom: 15 }), duration: reduceMotion ? 0 : 600 });
  }

  private init(): void {
    this.state.set('initializing');
    this.fittedRouteId = undefined;
    const map = this.createMap({
      container: this.container().nativeElement,
      style: this.styleUrl(),
      center: this.center(),
      zoom: this.zoom(),
      attributionControl: false,
    });
    this.map = map;
    // The route sheet covers the bottom of the map; keep required attribution above it.
    map.addControl(new AttributionControl({ compact: true }), 'top-left');

    map.on('load', () => {
      if (this.map !== map) return;
      // Route layers first so the user-location dot stays on top. Casing keeps the line legible on any route color.
      map.addSource(ROUTE_SOURCE, { type: 'geojson', data: emptyCollection() });
      map.addLayer({
        id: ROUTE_CASING_LAYER,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#FFFFFF', 'line-width': 9 },
      });
      map.addLayer({
        id: ROUTE_LINE_LAYER,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0B6E4F', 'line-width': 5 },
      });
      map.addSource(VEHICLE_SOURCE, { type: 'geojson', data: emptyCollection() });
      map.addLayer({
        id: VEHICLE_SOURCE, source: VEHICLE_SOURCE, type: 'circle',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 11, 8],
          'circle-color': ['get', 'color'],
          'circle-opacity': ['match', ['get', 'tier'], 'estimated', 0.6, 'snapshot', 0.85, 1],
          'circle-stroke-color': ['match', ['get', 'tier'], 'estimated', '#5E6B65', 'snapshot', '#175CD3', '#FFFFFF'],
          'circle-stroke-width': ['case', ['get', 'selected'], 4, 2],
        },
      });
      map.addLayer({
        id: VEHICLE_LABEL_LAYER, source: VEHICLE_SOURCE, type: 'symbol',
        layout: { 'text-field': ['get', 'label'], 'text-size': 11, 'text-offset': [0, 1.15],
          'text-anchor': 'top', 'text-font': ['Noto Sans Regular'], 'text-allow-overlap': false },
        paint: { 'text-color': '#17211D', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 },
      });
      map.addSource(USER_LOCATION_SOURCE, { type: 'geojson', data: emptyCollection() });
      map.addLayer({
        id: USER_LOCATION_SOURCE,
        type: 'circle',
        source: USER_LOCATION_SOURCE,
        paint: {
          'circle-radius': 7,
          'circle-color': '#175CD3',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#FFFFFF',
        },
      });
      this.state.set('ready');
    });

    // Feature selection uses the same authorized renderer source; an accessible list mirrors these markers.
    map.on('click', event => {
      if (this.map !== map || !this.active() || this.state() !== 'ready') return;
      const feature = map.queryRenderedFeatures(event.point, { layers: [VEHICLE_SOURCE, VEHICLE_LABEL_LAYER] })[0];
      const id: unknown = feature?.properties?.['jeepneyId'];
      if (typeof id === 'string' && this.vehicles().some(row => row.jeepneyId === id)) this.vehicleSelected.emit(id);
    });

    // Only gesture pans carry an originalEvent; programmatic easeTo/fitBounds do not.
    map.on('dragstart', (event: { originalEvent?: unknown }) => {
      if (this.map !== map) return;
      if (event.originalEvent) this.userPanned.emit();
    });

    // Tile/glyph errors after load are recoverable by MapLibre; only a failed initial style is fatal.
    map.on('error', () => {
      if (this.map !== map) return;
      if (this.state() === 'initializing') {
        this.state.set('style-error');
        this.dispose();
      }
    });
  }

  private renderUserLocation(position: LngLat | null): void {
    this.map?.getSource<GeoJSONSource>(USER_LOCATION_SOURCE)?.setData(
      position
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: position } },
            ],
          }
        : emptyCollection(),
    );
  }

  private renderRoute(line: RouteLine | null): void {
    const map = this.map;
    if (!map) return;
    map.getSource<GeoJSONSource>(ROUTE_SOURCE)?.setData(
      line
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.coordinates } },
            ],
          }
        : emptyCollection(),
    );
    if (!line) {
      this.fittedRouteId = undefined;
      return;
    }
    map.setPaintProperty(ROUTE_LINE_LAYER, 'line-color', line.color);
    this.fitRouteIfNeeded();
  }

  /** Fits once per direction so the user's own panning is not undone by unrelated updates. */
  private fitRouteIfNeeded(): void {
    const line = this.routeLine();
    if (!this.active() || !this.map || !line || this.fittedRouteId === line.id) return;
    const padding = { top: 88, left: 32, right: 32, bottom: this.bottomInset() + 32 };
    const { clientWidth, clientHeight } = this.container().nativeElement;
    // A hidden or mid-transition tab has no usable size; MapLibre would silently skip the fit.
    if (clientHeight <= padding.top + padding.bottom || clientWidth <= padding.left + padding.right) return;
    this.fittedRouteId = line.id;
    // The route can arrive before the ResizeObserver runs for a tab that just became visible; MapLibre
    // still has the hidden (0×0) canvas size then, and fitBounds would silently do nothing.
    this.map.resize();
    // Jump, don't animate: MapLibre's resize() (fired by Ionic tab transitions) stops camera animations,
    // and hidden or backgrounded WebViews pause animation frames, both of which left the fit abandoned.
    this.map.fitBounds(lineBounds(line.coordinates), { padding, maxZoom: 16, duration: 0 });
  }

  private renderVehicles(routeCode: string, selected: string | null, now: number): void {
    const sample = this.motion.sample(now);
    this.map?.getSource<GeoJSONSource>(VEHICLE_SOURCE)?.setData({
      type: 'FeatureCollection', features: sample.vehicles.map(({ row, position }) => ({
        type: 'Feature',
        properties: {
          jeepneyId: row.jeepneyId, tier: row.tier, color: row.colorHex ?? '#5E6B65',
          selected: row.jeepneyId === selected, label: routeCode,
        },
        geometry: { type: 'Point', coordinates: position },
      })),
    });
    if (sample.moving && this.active()) {
      this.animationFrame = window.requestAnimationFrame(next => this.renderVehicles(routeCode, selected, next));
    } else this.animationFrame = undefined;
  }

  private cancelVehicleAnimation(): void {
    if (this.animationFrame !== undefined) window.cancelAnimationFrame(this.animationFrame);
    this.animationFrame = undefined;
  }

  private dispose(): void {
    this.cancelVehicleAnimation();
    this.motion.clear();
    this.map?.remove();
    this.map = undefined;
  }
}

function lineBounds(coordinates: LngLat[]): [LngLat, LngLat] {
  const lngs = coordinates.map((c) => c[0]);
  const lats = coordinates.map((c) => c[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

function emptyCollection(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}
