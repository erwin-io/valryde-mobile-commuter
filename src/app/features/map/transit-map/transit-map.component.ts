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
import type { MapVehicle } from '../../tracking/vehicle-map';
import { VehicleMotion } from '../../tracking/vehicle-motion';
import type { FeatureCollection } from 'geojson';
import { AttributionControl, GeoJSONSource, Map as MapLibreMap, MapOptions, setWorkerUrl, type SymbolLayerSpecification } from 'maplibre-gl';
import { StatePanelComponent } from '../../../shared/state-panel/state-panel.component';
import { LngLat } from '../location.service';
import { directionSymbol, jeepneySymbol, jeepneyDetailSymbol } from './map-symbols';

export type MapState = 'initializing' | 'ready' | 'style-error';

export type MapLike = Pick<
  MapLibreMap,
  | 'on'
  | 'remove'
  | 'resize'
  | 'stop'
  | 'easeTo'
  | 'fitBounds'
  | 'getBounds'
  | 'addImage'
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
  /** Canonical direction revision supplied by the existing route endpoint. */
  revision?: string;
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
const VEHICLE_DETAILS_LAYER = 'valryde-jeepney-details';
const VEHICLE_LABEL_LAYER = 'valryde-vehicle-label';
const ROUTE_SOURCE = 'valryde-route';
const ROUTE_CASING_LAYER = 'valryde-route-casing';
const ROUTE_LINE_LAYER = 'valryde-route-line';
const ROUTE_ARROW_LAYER = 'valryde-route-arrows';
const ENDPOINT_SOURCE = 'valryde-route-endpoints';
const PLACE_SOURCE = 'valryde-selected-place';
export interface MapViewport { west: number; south: number; east: number; north: number; }
export interface MapPlace { position: LngLat; label: string; bounds?: MapViewport; }

/** Owns the MapLibre instance, its lifecycle, and declarative layer updates. No HTTP or business rules. */
@Component({
  selector: 'app-transit-map',
  imports: [IonSpinner, StatePanelComponent],
  templateUrl: './transit-map.component.html',
  styleUrl: './transit-map.component.scss',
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
  readonly markerEstimates = output<string[]>();
  readonly routeLine = input<RouteLine | null>(null);
  readonly routeLines = input<RouteLine[]>([]);
  readonly routeRevalidating = input(false);
  /** Explicit user request to return the camera to the selected route. */
  readonly routeFitRequest = input(0);
  readonly selectedPlace = input<MapPlace | null>(null);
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
  private lastVehicleRender = -Infinity;
  private estimateIds = new Set<string>();
  private readonly reduceVehicleMotion = signal(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  private map?: MapLike;
  private fittedRouteKey?: string;
  private fittedRouteRequest = 0;
  private fittedPlace?: MapPlace;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const changeMotion = (event: MediaQueryListEvent) => this.reduceVehicleMotion.set(event.matches);
    motionPreference?.addEventListener?.('change', changeMotion);
    destroyRef.onDestroy(() => motionPreference?.removeEventListener?.('change', changeMotion));
    afterNextRender(() => {
      this.init();
      const observer = new ResizeObserver(() => {
        if (!this.active()) return;
        this.map?.resize();
        // A route chosen while this tab was hidden is fitted once the map becomes visible.
        if (this.state() === 'ready') { this.fitRouteIfNeeded(); this.fitPlaceIfNeeded(); }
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
      const line = this.routeLine();
      const lines = this.routeLines();
      if (this.state() !== 'ready') return;
      this.cancelVehicleAnimation();
      const now = performance.now();
      const reduceMotion = this.reduceVehicleMotion();
      if (!active) {
        this.motion.clear();
        this.publishEstimates([]);
        this.map?.getSource<GeoJSONSource>(VEHICLE_SOURCE)?.setData(emptyCollection());
        return;
      }
      this.motion.update(vehicles, now, !reduceMotion, line?.coordinates, lines);
      this.zone.runOutsideAngular(() => this.renderVehicles(routeCode, selected, now, true));
    });

    effect(() => {
      const place = this.selectedPlace();
      if (this.state() === 'ready') this.renderPlace(place);
      this.fitPlaceIfNeeded();
    });

    effect(() => {
      const line = this.routeLine();
      this.routeLines();
      this.routeRevalidating();
      const request = this.routeFitRequest();
      if (request !== this.fittedRouteRequest) {
        this.fittedRouteRequest = request;
        this.fittedRouteKey = undefined;
      }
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
      this.fitPlaceIfNeeded();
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

  /** Only read the current viewport when the user explicitly searches this area. */
  viewport(): MapViewport | null {
    if (!this.map || this.state() !== 'ready') return null;
    const bounds = this.map.getBounds();
    const west = bounds.getWest(), south = bounds.getSouth(), east = bounds.getEast(), north = bounds.getNorth();
    if (![west, south, east, north].every(Number.isFinite) || west < -180 || east > 180 || south < -90 || north > 90 || east <= west || north <= south) return null;
    return { west, south, east, north };
  }

  private init(): void {
    this.state.set('initializing');
    this.fittedRouteKey = undefined;
    this.fittedPlace = undefined;
    const map = this.createMap({
      container: this.container().nativeElement,
      style: this.styleUrl(),
      center: this.center(),
      zoom: this.zoom(),
      attributionControl: false,
      // Frequently moving vehicle symbols must not fade out/in on collision
      // placement; other map content still uses its own normal style transitions.
      fadeDuration: 0,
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
        paint: { 'line-color': '#0054E9', 'line-width': 5, 'line-opacity': ['case', ['==', ['get', 'selected'], false], 0.6, 1] },
      });
      map.addImage('valryde-direction-arrow', directionSymbol(), { sdf: true });
      map.addLayer({
        id: ROUTE_ARROW_LAYER, source: ROUTE_SOURCE, type: 'symbol',
        filter: ['!=', ['get', 'selected'], false],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 84, 'icon-image': 'valryde-direction-arrow',
          'icon-size': 0.45, 'icon-rotation-alignment': 'map', 'icon-keep-upright': false },
        paint: { 'icon-color': '#FFFFFF', 'icon-halo-color': '#17211D', 'icon-halo-width': 1 },
      });
      map.addSource(ENDPOINT_SOURCE, { type: 'geojson', data: emptyCollection() });
      map.addLayer({
        id: ENDPOINT_SOURCE, source: ENDPOINT_SOURCE, type: 'circle',
        paint: { 'circle-radius': 11, 'circle-color': '#FFFFFF', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 },
      });
      map.addLayer({
        id: `${ENDPOINT_SOURCE}-label`, source: ENDPOINT_SOURCE, type: 'symbol',
        layout: { 'text-field': ['get', 'label'], 'text-size': 13, 'text-font': ['Noto Sans Regular'], 'text-allow-overlap': true },
        paint: { 'text-color': '#17211D' },
      });
      map.addImage('valryde-jeepney', jeepneySymbol(), { sdf: true });
      map.addImage('valryde-jeepney-details', jeepneyDetailSymbol(), { sdf: false });
      map.addSource(VEHICLE_SOURCE, { type: 'geojson', data: emptyCollection() });
      // One shared footprint aligns both sprites exactly, including camera pitch,
      // map bearing and the shortest-angle GPS heading animation.
      const vehicleLayout: SymbolLayerSpecification['layout'] = {
        'icon-size': ['case', ['get', 'selected'], 0.90, 0.72],
        'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
        'icon-keep-upright': false, 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'symbol-sort-key': ['case', ['get', 'selected'], 1, 0],
      };
      const vehicleOpacity: NonNullable<SymbolLayerSpecification['paint']>['icon-opacity'] =
        ['match', ['get', 'tier'], 'estimated', 0.65, 'prediction', 0.72, 'snapshot', 0.85, 'reconnecting', 0.85, 1];
      map.addLayer({
        id: VEHICLE_SOURCE, source: VEHICLE_SOURCE, type: 'symbol',
        layout: { ...vehicleLayout, 'icon-image': 'valryde-jeepney' },
        paint: {
          'icon-color': ['get', 'color'],
          'icon-opacity': vehicleOpacity,
          'icon-halo-color': ['case', ['get', 'selected'], '#FFFFFF', ['match', ['get', 'tier'], 'estimated', '#B8C7D2', 'prediction', '#C28A25', 'snapshot', '#7BB2FF', 'reconnecting', '#7BB2FF', '#FFFFFF']],
          'icon-halo-width': ['case', ['get', 'selected'], 3, 1.8],
        },
      });
      map.addLayer({
        id: VEHICLE_DETAILS_LAYER, source: VEHICLE_SOURCE, type: 'symbol',
        layout: { ...vehicleLayout, 'icon-image': 'valryde-jeepney-details' },
        paint: { 'icon-opacity': vehicleOpacity },
      });
      map.addLayer({
        id: VEHICLE_LABEL_LAYER, source: VEHICLE_SOURCE, type: 'symbol',
        layout: { 'text-field': ['get', 'label'], 'text-size': 12, 'text-offset': ['case', ['get', 'selected'], ['literal',[0, 2.65]], ['literal',[0, 2.2]]],
          'text-anchor': 'top', 'text-font': ['Noto Sans Regular'], 'text-allow-overlap': false },
        paint: { 'text-color': '#17211D', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 },
      });
      map.addSource(PLACE_SOURCE, { type: 'geojson', data: emptyCollection() });
      map.addLayer({ id: PLACE_SOURCE, source: PLACE_SOURCE, type: 'circle', paint: { 'circle-radius': 9, 'circle-color': '#9A5A00', 'circle-stroke-width': 3, 'circle-stroke-color': '#FFFFFF' } });
      map.addLayer({ id: `${PLACE_SOURCE}-label`, source: PLACE_SOURCE, type: 'symbol', layout: { 'text-field': ['get', 'label'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#17211D', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 } });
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
      const feature = map.queryRenderedFeatures(event.point, { layers: [VEHICLE_SOURCE, VEHICLE_DETAILS_LAYER, VEHICLE_LABEL_LAYER] })[0];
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

  private renderPlace(place: MapPlace | null): void {
    this.map?.getSource<GeoJSONSource>(PLACE_SOURCE)?.setData(place ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { label: place.label }, geometry: { type: 'Point', coordinates: place.position } }] } : emptyCollection());
  }

  private fitPlaceIfNeeded(): void {
    const place = this.selectedPlace();
    if (!place) { this.fittedPlace = undefined; return; }
    if (!this.active() || this.state() !== 'ready' || !this.map || place === this.fittedPlace || this.routeLine()) return;
    const padding = { top: 176, left: 28, right: 78, bottom: this.bottomInset() + 28 };
    const { clientWidth, clientHeight } = this.container().nativeElement;
    if (clientHeight <= padding.top + padding.bottom || clientWidth <= padding.left + padding.right) return;
    this.fittedPlace = place;
    this.map.resize();
    if (place.bounds) {
      const { west, south, east, north } = place.bounds;
      this.map.fitBounds([[west, south], [east, north]], { padding, maxZoom: 16, duration: 0 });
    } else this.map.fitBounds([place.position, place.position], { padding, maxZoom: 15, duration: 0 });
  }

  private renderRoute(line: RouteLine | null): void {
    const map = this.map;
    if (!map) return;
    const lines = this.routeLines();
    map.getSource<GeoJSONSource>(ROUTE_SOURCE)?.setData(
      lines.length ? { type: 'FeatureCollection', features: [...lines].sort((a,b) => Number(a.id === line?.id) - Number(b.id === line?.id)).map(route => ({
        type: 'Feature', properties: { selected: route.id === line?.id }, geometry: { type: 'LineString', coordinates: route.coordinates }
      })) } : line
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.coordinates } },
            ],
          }
        : emptyCollection(),
    );
    const endpoints: FeatureCollection = line && line.coordinates.length >= 2 ? { type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: line.coordinates[0]! }, properties: { label: 'A', color: line.color } },
      { type: 'Feature', geometry: { type: 'Point', coordinates: line.coordinates.at(-1)! }, properties: { label: 'B', color: line.color } },
    ] } : emptyCollection();
    map.getSource<GeoJSONSource>(ENDPOINT_SOURCE)?.setData(endpoints);
    if (!line && !lines.length) {
      if (!this.routeRevalidating()) this.fittedRouteKey = undefined;
      return;
    }
    map.setPaintProperty(ROUTE_LINE_LAYER, 'line-color', (line ?? lines[0]!).color);
    this.fitRouteIfNeeded();
  }

  /** Fit each actual direction revision once; unchanged refreshes preserve the viewer's pan. */
  private fitRouteIfNeeded(): void {
    const line = this.routeLine();
    const lines = this.routeLines();
    if (!this.active() || !this.map || (!line && !lines.length)) return;
    const key = JSON.stringify(lines.length ? lines.map(route => [route.id, route.revision ?? '']) : [line!.id, line!.revision ?? '']);
    if (this.fittedRouteKey === key) return;
    const padding = { top: 176, left: 28, right: 78, bottom: this.bottomInset() + 32 };
    const { clientWidth, clientHeight } = this.container().nativeElement;
    // A hidden or mid-transition tab has no usable size; MapLibre would silently skip the fit.
    if (clientHeight <= padding.top + padding.bottom || clientWidth <= padding.left + padding.right) return;
    this.fittedRouteKey = key;
    // The route can arrive before the ResizeObserver runs for a tab that just became visible; MapLibre
    // still has the hidden (0×0) canvas size then, and fitBounds would silently do nothing.
    this.map.resize();
    // Jump, don't animate: MapLibre's resize() (fired by Ionic tab transitions) stops camera animations,
    // and hidden or backgrounded WebViews pause animation frames, both of which left the fit abandoned.
    this.map.fitBounds(lineBounds(lines.length ? lines.flatMap(route => route.coordinates) : line!.coordinates), { padding, maxZoom: 16, duration: 0 });
  }

  private publishEstimates(ids: string[]): void {
    if (ids.length === this.estimateIds.size && ids.every(id => this.estimateIds.has(id))) return;
    this.estimateIds = new Set(ids);
    // Angular UI changes only when a marker enters/exits an estimated state,
    // not on each frame; the actual GPS data remains the authoritative row.
    this.zone.run(() => this.markerEstimates.emit(ids));
  }

  private renderVehicles(routeCode: string, selected: string | null, now: number, force = false): void {
    if (!this.active()) { this.animationFrame = undefined; return; }
    // A single foreground tick; skip the entire sampling/render pass between
    // updates (~30fps), not merely the GeoJSON transfer.
    if (!force && now - this.lastVehicleRender < 32) {
      this.animationFrame = window.requestAnimationFrame(next => this.renderVehicles(routeCode, selected, next));
      return;
    }
    const sample = this.motion.sample(now);
    this.lastVehicleRender = now;
    this.publishEstimates(sample.vehicles.filter(vehicle => vehicle.predicted).map(vehicle => vehicle.row.jeepneyId));
    this.map?.getSource<GeoJSONSource>(VEHICLE_SOURCE)?.setData({
      type: 'FeatureCollection', features: sample.vehicles.map(({ row, position, heading, predicted }) => ({
        type: 'Feature', id: row.jeepneyId,
        properties: {
          jeepneyId: row.jeepneyId, tier: predicted ? 'prediction' : row.tier, color: row.colorHex ?? '#5E6B65',
          // Keep symbol text and identity stable as the estimate state toggles.
          // Estimate halo/opacity and the accessible status still distinguish it.
          selected: row.jeepneyId === selected, label: routeCode, heading,
        },
        geometry: { type: 'Point', coordinates: position },
      })),
    });
    if (sample.moving) {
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
    this.estimateIds.clear();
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
