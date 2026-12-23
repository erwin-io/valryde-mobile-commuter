import { interpolatePosition, sampleAnimation } from './foundation/animation';
import { greatCircleMeters, type MapVehicle } from './vehicle-map';
import type { LngLat } from '../map/location.service';

interface Motion {
  row: MapVehicle;
  from: LngLat;
  to: LngLat;
  started: number;
  duration: number;
}

export interface RenderedVehicle { row: MapVehicle; position: LngLat }

/** Latest observed position is authoritative. Smooth only plausible measured-to-measured moves;
 * never extrapolate beyond a known GPS fix, animate stale/estimated data, or retain removed vehicles. */
export class VehicleMotion {
  private readonly records = new Map<string, Motion>();

  update(rows: MapVehicle[], now: number, animate: boolean): void {
    const present = new Set(rows.map(row => row.jeepneyId));
    for (const id of this.records.keys()) if (!present.has(id)) this.records.delete(id);
    for (const row of rows) {
      const to: LngLat = [row.position.longitude, row.position.latitude];
      const previous = this.records.get(row.jeepneyId);
      if (previous && Date.parse(previous.row.position.fixTime) > Date.parse(row.position.fixTime)) {
        // A delayed fallback snapshot may be older than a previously received fix.
        // Do not move backwards. The current scope's stale/expiry removal remains authoritative.
        continue;
      }
      if (previous && previous.to[0] === to[0] && previous.to[1] === to[1]) {
        previous.row = row;
        if (!animate || row.tier === 'estimated') previous.duration = 0;
        continue;
      }
      const gap = previous ? Date.parse(row.position.fixTime) - Date.parse(previous.row.position.fixTime) : 0;
      const distance = previous ? greatCircleMeters(previous.to, to) : Infinity;
      // Bad GPS jumps or long gaps should snap to the observed position rather than sweep across the map.
      const plausible = gap > 0 && gap <= 20_000 && distance <= Math.min(500, gap * 0.05);
      const from = previous ? this.position(previous, now) : to;
      const duration = previous && animate && plausible && previous.row.tier !== 'estimated' && row.tier !== 'estimated'
        ? Math.min(2600, gap / 3) : 0;
      this.records.set(row.jeepneyId, { row, from, to, started: now, duration });
    }
  }

  sample(now: number): { vehicles: RenderedVehicle[]; moving: boolean } {
    let moving = false;
    const vehicles = Array.from(this.records.values(), record => {
      const sample = sampleAnimation(now, record.started, record.duration);
      if (!sample.done) moving = true;
      return { row: record.row, position: interpolatePosition(record.from, record.to, sample.progress) };
    });
    return { vehicles, moving };
  }

  clear(): void { this.records.clear(); }

  private position(record: Motion, now: number): LngLat {
    return interpolatePosition(record.from, record.to, sampleAnimation(now, record.started, record.duration).progress);
  }
}
