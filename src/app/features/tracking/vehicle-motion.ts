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
  correction: boolean;
  /** Do not restart a prediction already used for this fix through a tier transition. */
  lastPredictedFix?: string;
  prediction?: { path: Path; start: number; duration: number; until: number };
}
interface RouteIndex { path: Path; cells: Map<string, number[]>; longSegments: number[] }
interface Match { index: number; point: LngLat; along: number; error: number }

export interface RenderedVehicle { row: MapVehicle; position: LngLat; heading: number; predicted: boolean }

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
function match(route: RouteIndex, point: LngLat, heading: number, maxError = 35, headingTolerance = 80): Match | undefined {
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
    if (Math.abs(angularDifference(heading, bearing)) > headingTolerance) continue;
    const ratio = Math.max(0, Math.min(1, (((point[0] - a[0]) * cosine) * dx + (point[1] - a[1]) * dy) / squared));
    const projected = interpolatePosition(a, b, ratio);
    const error = greatCircleMeters(point, projected);
    if (error > maxError) continue;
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

// The approved prediction is a display aid, not a tracking record. Use at most
// one nominal 10s fix interval, 120m, and stop before a terminal/ambiguous turn.
const MAX_PREDICTION_DISTANCE = 120;
const MAX_CORRECTION_DISTANCE = 90;
const TERMINAL_BUFFER = 25;

function bearing(a: LngLat, b: LngLat): number {
  return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
}

function subpath(route: RouteIndex, from: Match, toAlong: number): LngLat[] {
  const path = route.path;
  const points = [from.point];
  for (let i = from.index + 1; i < path.meters.length && path.meters[i]! < toAlong; i++)
    points.push(path.coordinates[i]!);
  points.push(samplePath(path, path.length ? toAlong / path.length : 0));
  return points;
}

function predictionPath(route: RouteIndex | undefined, row: MapVehicle, start: number): Motion['prediction'] {
  const speed = row.position.speedKph, until = row.predictionUntilMs;
  // No speed inference. Do not move stopped/jittering, implausibly fast,
  // estimated, unconfirmed direction, stale or reconnecting vehicles.
  if (!route || row.tier !== 'live' || row.routeCompliance !== 'ON_ROUTE' || !row.directionId ||
      speed === undefined || !Number.isFinite(speed) || speed < 1 || speed > 80 ||
      until === undefined || !Number.isFinite(until) || until <= start) return undefined;
  const measured: LngLat = [row.position.longitude, row.position.latitude];
  const origin = match(route, measured, row.position.heading, 20, 45);
  if (!origin || origin.along <= TERMINAL_BUFFER || route.path.length - origin.along <= TERMINAL_BUFFER) return undefined;
  const metersPerMs = speed / 3600;
  const deadline = Math.min(start + 10_000, until);
  const budget = Math.min(MAX_PREDICTION_DISTANCE, metersPerMs * (deadline - start));
  let end = Math.min(route.path.length - TERMINAL_BUFFER, origin.along + budget - origin.error);
  // Stop before a sharp/uncertain reversal instead of inventing the next road.
  const path = route.path;
  for (let i = origin.index + 1; i + 1 < path.coordinates.length && path.meters[i]! < end; i++) {
    const turn = Math.abs(angularDifference(bearing(path.coordinates[i - 1]!, path.coordinates[i]!), bearing(path.coordinates[i]!, path.coordinates[i + 1]!)));
    if (turn > 90) { end = Math.min(end, path.meters[i]! - 8); break; }
  }
  if (end - origin.along < 1) return undefined;
  const projected = pathOf([measured, ...subpath(route, origin, end)]);
  if (projected.length > budget + 0.5 || projected.length < 1) return undefined;
  return { path: projected, start, duration: Math.min(deadline - start, projected.length / metersPerMs), until: deadline };
}

/** A short visual reconciliation to the actual measured fix may run backward.
 * No new location or heading is written into the authoritative GPS row. */
function correctionPath(route: RouteIndex | undefined, from: LngLat, to: LngLat, oldHeading: number, newHeading: number): Path | undefined {
  const distance = greatCircleMeters(from, to);
  if (!route || distance <= 1 || distance > MAX_CORRECTION_DISTANCE) return undefined;
  const a = match(route, from, oldHeading, 25, 60), b = match(route, to, newHeading, 25, 60);
  if (!a || !b) return undefined;
  const segment = a.along <= b.along ? subpath(route, a, b.along) : subpath(route, b, a.along).reverse();
  const path = pathOf([from, ...segment, to]);
  return path.length <= MAX_CORRECTION_DISTANCE && path.length <= distance * 2 + 30 ? path : undefined;
}

/** When the latest fix supports a safe forward projection, reconcile against
 * its endpoint over the full remaining budget instead of racing to the fix and
 * then pausing. Reject excessive catch-up speeds and ambiguous/backward paths. */
function reconcileMovingPrediction(route: RouteIndex | undefined, from: LngLat, heading: number,
                                   row: MapVehicle, before: MapVehicle, now: number): Motion['prediction'] {
  const projected = predictionPath(route, row, now);
  if (!route || !projected) return undefined;
  const target = projected.path.coordinates.at(-1)!;
  const targetHeading = bearing(projected.path.coordinates.at(-2)!, target);
  const duration = projected.until - now;
  const speed = Math.max(row.position.speedKph ?? 0, before.position.speedKph ?? 0);
  // A modest catch-up allowance handles packet jitter, but never compress a
  // ten-second displacement into a one-second animation or exceed 80 km/h.
  const maxMeters = Math.min(80, speed * 1.35 + 4) / 3600 * duration;
  const path = measuredPath(route, from, target, heading, targetHeading, maxMeters);
  if (!path || path.length < 1) return undefined;
  return { path, start: now, duration, until: projected.until };
}

/** Retain measured rows separately from their bounded display trajectory. */
export class VehicleMotion {
  private readonly records = new Map<string, Motion>();
  private routeCoordinates?: LngLat[];
  private route?: RouteIndex;
  private routeLines?: readonly { id: string; coordinates: LngLat[]; revision?: string }[];
  private directionRoutes = new Map<string, RouteIndex>();

  update(rows: MapVehicle[], now: number, animate: boolean, coordinates?: LngLat[], lines?: readonly { id: string; coordinates: LngLat[]; revision?: string }[]): void {
    if (lines?.length) {
      // Same official route revision must not reset motion merely because an
      // unchanged route detail was re-emitted with new array references.
      if (lines !== this.routeLines) {
        const same = this.routeLines?.length === lines.length && lines.every((line, i) => {
          const old = this.routeLines![i]!;
          return line.id === old.id && (line.coordinates === old.coordinates ||
            (line.revision !== undefined && line.revision === old.revision));
        });
        if (!same) {
          this.clear();
          this.directionRoutes = new Map(lines.map(line => [line.id, indexRoute(line.coordinates)]));
        }
        this.routeLines = lines;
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
      const route = row.directionId && lines?.length ? this.directionRoutes.get(row.directionId) : lines?.length ? undefined : this.route;
      const fix = Date.parse(row.position.fixTime);
      const gap = before ? fix - Date.parse(before.position.fixTime) : 0;
      const sameScope = before?.routeId === row.routeId && before?.directionId === row.directionId;
      const stopped = row.position.speedKph !== undefined && row.position.speedKph < 1;
      // Auth loss, tier and route transitions must clear motion even if the
      // fallback position is older; an old live prediction cannot survive them.
      if (before && gap < 0 && sameScope && row.tier === 'live' && before.tier === 'live' && animate) continue;
      if (previous && before && gap === 0 && sameScope &&
          before.position.longitude === to[0] && before.position.latitude === to[1] &&
          row.tier === 'live' && before.tier === 'live' && animate && !stopped) {
        // Duplicate frame/unchanged delta: carry motion but never extend the
        // original prediction deadline or restart its distance budget.
        previous.row = row;
        if (previous.prediction) {
          if (row.position.speedKph !== before.position.speedKph || row.predictionUntilMs === undefined) {
            previous.prediction = undefined;
            previous.path = pathOf([to, to]); previous.duration = 0; previous.correction = false;
          } else previous.prediction.until = Math.min(previous.prediction.until, row.predictionUntilMs);
        }
        continue;
      }
      const distance = before ? greatCircleMeters([before.position.longitude, before.position.latitude], to) : Infinity;
      const maximum = Math.min(500, gap * 0.05);
      const plausible = gap > 0 && gap <= 20_000 && distance > 3 && distance <= maximum;
      const from = previous ? this.position(previous, now) : to;
      const headingFrom = previous ? this.heading(previous, now) : row.position.heading;
      const canContinue = !!before && sameScope && animate && before.tier === 'live' && row.tier === 'live' && gap > 0 && gap <= 20_000;
      const wasPredicted = !!previous && this.predicted(previous, now);
      // New actual GPS is authoritative. Correct from the rendered position,
      // including backward, but reject unsafe or ambiguous trajectories.
      const correction = canContinue && wasPredicted ? correctionPath(route, from, to, headingFrom, row.position.heading) : undefined;
      const measured = canContinue && !wasPredicted && !stopped && plausible &&
        (!lines?.length || !!row.directionId && this.directionRoutes.has(row.directionId))
        ? measuredPath(route, from, to, headingFrom, row.position.heading, maximum) : undefined;
      // The last rendered coordinate, not the previous GPS coordinate, is the
      // starting point. If prediction is not safe, play the observed path over
      // the actual sampling interval. A moving vehicle must not sprint to the
      // next fix and remain artificially stationary for the rest of that gap.
      const path = correction ?? measured;
      const duration = path ? (stopped ? Math.max(400, path.length / 0.015) :
        Math.max(gap, path.length / (80 / 3600))) : 0;
      const motionConsistent = !before || gap <= 0 || distance >= 1;
      // On real startup the REST snapshot can arrive before WebSocket auth.
      // Once the first live baseline authorizes that same measured fix, it may
      // use its remaining original prediction budget immediately. A genuinely
      // newer live fix after renewal is also eligible; the *same* reauthorized
      // fix is not. Never replay an already-used fix across snapshot transitions.
      const firstLive = before?.tier === 'snapshot' && sameScope && gap >= 0 &&
        (gap > 0 || distance < 1) && previous?.lastPredictedFix !== row.position.fixTime;
      const newerLive = sameScope && gap > 0 && (before?.tier === 'live' || before?.tier === 'reconnecting');
      const directed = lines?.length ? route : undefined;
      const blended = canContinue && motionConsistent && !stopped && before && path ?
        reconcileMovingPrediction(directed, from, headingFrom, row, before, now) : undefined;
      const prediction = blended ?? (animate && motionConsistent && (!before || firstLive || newerLive) ?
        predictionPath(directed, row, now + duration) : undefined);
      this.records.set(row.jeepneyId, { row, path: blended ? pathOf([from, from]) : path ?? pathOf([to, to]), headingFrom, started: now,
        duration: blended ? 0 : duration, correction: !!correction && !blended, prediction,
        lastPredictedFix: prediction ? row.position.fixTime : sameScope ? previous?.lastPredictedFix : undefined });
    }
  }

  sample(now: number): { vehicles: RenderedVehicle[]; moving: boolean } {
    let moving = false;
    const vehicles = Array.from(this.records.values(), record => {
      const p = record.prediction;
      if (!sampleAnimation(now, record.started, record.duration).done ||
          (p && now < Math.min(p.start + p.duration, p.until))) moving = true;
      return { row: record.row, position: this.position(record, now), heading: this.heading(record, now),
        predicted: this.predicted(record, now) };
    });
    return { vehicles, moving };
  }

  clear(): void { this.records.clear(); }

  private predictionProgress(record: Motion, now: number): number {
    const p = record.prediction;
    return p ? sampleAnimation(Math.min(now, p.until), p.start, p.duration).progress : 0;
  }

  private predicted(record: Motion, now: number): boolean {
    return (record.correction && !sampleAnimation(now, record.started, record.duration).done) ||
      this.predictionProgress(record, now) > 0;
  }

  private position(record: Motion, now: number): LngLat {
    if (record.prediction && now >= record.prediction.start) {
      return samplePath(record.prediction.path, this.predictionProgress(record, now));
    }
    return samplePath(record.path, sampleAnimation(now, record.started, record.duration).progress);
  }

  private heading(record: Motion, now: number): number {
    const p = record.prediction, progress = this.predictionProgress(record, now);
    if (p && progress > 0) {
      const from = samplePath(p.path, Math.max(0, progress - 0.015));
      const to = samplePath(p.path, progress);
      if (greatCircleMeters(from, to) > 0.01) return bearing(from, to);
    }
    const sample = sampleAnimation(now, record.started, record.duration).progress;
    return (record.headingFrom + angularDifference(record.headingFrom, record.row.position.heading) * sample + 360) % 360;
  }
}
