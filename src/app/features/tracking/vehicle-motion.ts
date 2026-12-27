import { interpolatePosition, sampleAnimation } from './foundation/animation';
import { greatCircleMeters, type MapVehicle } from './vehicle-map';
import type { LngLat } from '../map/location.service';

interface Path {
  coordinates: LngLat[];
  meters: number[];
  length: number;
}
interface Motion {
  row: MapVehicle;
  path: Path;
  headingFrom: number;
  started: number;
  duration: number;
}
interface RouteIndex { path: Path; cells: Map<string, number[]>; longSegments: number[] }
interface Match { index: number; point: LngLat; along: number; error: number }

export interface RenderedVehicle { row: MapVehicle; position: LngLat; heading: number }

function pathOf(coordinates: LngLat[]): Path {
  const meters = [0];
  for (let i = 1; i < coordinates.length; i++) {
    meters.push(meters[i - 1]! + greatCircleMeters(coordinates[i - 1]!, coordinates[i]!));
  }
  return { coordinates, meters, length: meters.at(-1)! };
}
function samplePath(path: Path, progress: number): LngLat {
  if (progress <= 0) return path.coordinates[0]!;
  if (progress >= 1 || path.length === 0) return path.coordinates.at(-1)!;
  const target = progress * path.length;
  let lo = 0, hi = path.meters.length - 1;
  while (hi - lo > 1) {
    const middle = (lo + hi) >> 1;
    if (path.meters[middle]! < target) lo = middle; else hi = middle;
  }
  const span = path.meters[hi]! - path.meters[lo]!;
  return interpolatePosition(path.coordinates[lo]!, path.coordinates[hi]!, span ? (target - path.meters[lo]!) / span : 1);
}
const cellSize = 0.002;
const cell = (v: number) => Math.floor(v / cellSize);
function indexRoute(coordinates: LngLat[]): RouteIndex {
  const path = pathOf(coordinates), cells = new Map<string, number[]>(), longSegments: number[] = [];
  for (let i = 0; i + 1 < coordinates.length; i++) {
    const a = coordinates[i]!, b = coordinates[i + 1]!;
    const west = cell(Math.min(a[0], b[0])), east = cell(Math.max(a[0], b[0]));
    const south = cell(Math.min(a[1], b[1])), north = cell(Math.max(a[1], b[1]));
    if ((east - west + 1) * (north - south + 1) > 64) { longSegments.push(i); continue; }
    for (let x = west; x <= east; x++) for (let y = south; y <= north; y++) {
      const key = x + ':' + y;
      const entries = cells.get(key) ?? [];
      entries.push(i); cells.set(key, entries);
    }
  }
  return { path, cells, longSegments };
}
function angularDifference(a: number, b: number): number { return ((b - a + 540) % 360) - 180; }

/** Match only a nearby, unambiguous segment in the measured travel heading. A
 * limited local projection cannot claim which road a vehicle took at a junction. */
function match(route: RouteIndex, point: LngLat, heading: number): Match | undefined {
  const {path, cells, longSegments} = route;
  const candidates = new Set(longSegments), x = cell(point[0]), y = cell(point[1]);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    for (const i of cells.get((x + dx) + ':' + (y + dy)) ?? []) candidates.add(i);
  }
  const cosine = Math.cos(point[1] * Math.PI / 180);
  const matches: Match[] = [];
  for (const i of candidates) {
    const a = path.coordinates[i]!, b = path.coordinates[i + 1]!;
    const dx = (b[0] - a[0]) * cosine, dy = b[1] - a[1];
    const squared = dx * dx + dy * dy;
    if (!squared) continue;
    const bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    if (Math.abs(angularDifference(heading, bearing)) > 80) continue;
    const ratio = Math.max(0, Math.min(1, (((point[0] - a[0]) * cosine) * dx + (point[1] - a[1]) * dy) / squared));
    const projected = interpolatePosition(a, b, ratio);
    const error = greatCircleMeters(point, projected);
    if (error > 35) continue;
    const along = path.meters[i]! + ratio * (path.meters[i + 1]! - path.meters[i]!);
    matches.push({ index: i, point: projected, along, error });
  }
  matches.sort((a, b) => a.error - b.error);
  const best = matches[0];
  if (!best || matches.some(m => m.error <= best.error + 4 && Math.abs(m.along - best.along) > 35)) return undefined;
  return best;
}
function measuredPath(route: RouteIndex | undefined, from: LngLat, to: LngLat, fromHeading: number, toHeading: number, maximum: number): Path | undefined {
  if (!route) return pathOf([from, to]);
  const a = match(route, from, fromHeading), b = match(route, to, toHeading);
  if (!a || !b || b.along < a.along) return undefined;
  const coordinates = [from, a.point, ...route.path.coordinates.slice(a.index + 1, b.index + 1), b.point, to];
  const result = pathOf(coordinates);
  return result.length <= maximum && result.length <= greatCircleMeters(from, to) * 2 + 40 ? result : undefined;
}

/** Smooth between received measured fixes, never beyond the latest fix. Stop
 * on stale/removed vehicles, direction/geometry transitions, uncertain jumps
 * or reduced motion; official geometry is used only when the match is safe. */
export class VehicleMotion {
  private readonly records = new Map<string, Motion>();
  private routeCoordinates?: LngLat[];
  private route?: RouteIndex;
  private routeLines?: readonly { id: string; coordinates: LngLat[] }[];
  private directionRoutes = new Map<string, RouteIndex>();

  update(rows: MapVehicle[], now: number, animate: boolean, coordinates?: LngLat[], lines?: readonly { id: string; coordinates: LngLat[] }[]): void {
    if (lines?.length) {
      if (lines !== this.routeLines) {
        this.clear();
        this.routeLines = lines;
        this.directionRoutes = new Map(lines.map(line => [line.id, indexRoute(line.coordinates)]));
      }
    } else if (coordinates !== this.routeCoordinates || this.routeLines?.length) {
      this.routeLines = undefined;
      this.directionRoutes.clear();
      this.clear();
      this.routeCoordinates = coordinates;
      this.route = coordinates ? indexRoute(coordinates) : undefined;
    }
    const present = new Set(rows.map(row => row.jeepneyId));
    for (const id of this.records.keys()) if (!present.has(id)) this.records.delete(id);
    for (const row of rows) {
      const to: LngLat = [row.position.longitude, row.position.latitude];
      const previous = this.records.get(row.jeepneyId);
      const before = previous?.row;
      // A delayed REST fallback must not send a vehicle backwards to an older fix.
      if (before && Date.parse(before.position.fixTime) > Date.parse(row.position.fixTime)) continue;
      if (previous && before && before.position.longitude === to[0] && before.position.latitude === to[1]) {
        previous.row = row;
        if (!animate || row.tier !== 'live' || before.tier !== 'live' || row.position.fixTime !== before.position.fixTime) {
          previous.path = pathOf([to, to]);
          previous.headingFrom = row.position.heading;
          previous.duration = 0;
        }
        continue;
      }
      const gap = before ? Date.parse(row.position.fixTime) - Date.parse(before.position.fixTime) : 0;
      const distance = before ? greatCircleMeters([before.position.longitude, before.position.latitude], to) : Infinity;
      const maximum = Math.min(500, gap * 0.05);
      const plausible = gap > 0 && gap <= 20_000 && distance > 3 && distance <= maximum;
      const from = previous ? this.position(previous, now) : to;
      const headingFrom = previous ? this.heading(previous, now) : row.position.heading;
      // Route-only live and explicit-nearby live share measured animation. Do not
      // animate estimates or slower recovery snapshots; those are not live.
      const path = previous && before && animate && plausible && before.tier === 'live' && row.tier === 'live' &&
        before.directionId === row.directionId && (!lines?.length || !!row.directionId && this.directionRoutes.has(row.directionId))
        ? measuredPath(lines?.length ? (row.directionId ? this.directionRoutes.get(row.directionId) : undefined) : this.route, from, to, headingFrom, row.position.heading, maximum) : undefined;
      const duration = path ? Math.min(8000, gap * 0.8) : 0;
      this.records.set(row.jeepneyId, { row, path: path ?? pathOf([to, to]), headingFrom, started: now, duration });
    }
  }

  sample(now: number): { vehicles: RenderedVehicle[]; moving: boolean } {
    let moving = false;
    const vehicles = Array.from(this.records.values(), record => {
      const sample = sampleAnimation(now, record.started, record.duration);
      if (!sample.done) moving = true;
      return { row: record.row, position: samplePath(record.path, sample.progress), heading: this.heading(record, now) };
    });
    return { vehicles, moving };
  }

  clear(): void { this.records.clear(); }

  private position(record: Motion, now: number): LngLat {
    return samplePath(record.path, sampleAnimation(now, record.started, record.duration).progress);
  }
  private heading(record: Motion, now: number): number {
    const progress = sampleAnimation(now, record.started, record.duration).progress;
    return (record.headingFrom + angularDifference(record.headingFrom, record.row.position.heading) * progress + 360) % 360;
  }
}
