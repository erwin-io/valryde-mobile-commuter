import { headingLabel, mapSnapshot, vehicleStatus, type MapVehicle } from './vehicle-map';
import { VehicleMotion } from './vehicle-motion';

const fix = '2026-12-23T00:00:00Z';
const base: MapVehicle = { jeepneyId: 'vehicle-one', directionId: 'direction-one', routeCompliance: 'ON_ROUTE',
  position: { latitude: 10.31, longitude: 123.9, heading: 91, fixTime: fix }, availableUntil: '2026-12-23T00:00:30Z',
  plateNo: 'SYN-101', colorHex: '#FA0100', tier: 'live' };
function moving(longitude: number, seconds: number, tier: MapVehicle['tier'] = 'live'): MapVehicle {
  return { ...base, tier, position: { ...base.position, longitude, fixTime: new Date(Date.parse(fix) + (seconds * 1000)).toISOString() } };
}

describe('commuter map rendering', () => {
  it('shows only relevant current route positions within 5 km during nearby REST recovery', () => {
    const rows = [base, { ...base, jeepneyId: 'far-away', position: { ...base.position, longitude: 124 } }];
    expect(mapSnapshot(rows, null)).toHaveLength(2);
    const nearby = mapSnapshot(rows, [123.9, 10.31]);
    expect(nearby).toHaveLength(1);
    expect(nearby[0]).toMatchObject({ jeepneyId: base.jeepneyId, plateNo: base.plateNo, colorHex: base.colorHex, tier: 'snapshot', distanceMeters: 0 });
    expect(vehicleStatus(nearby[0]!)).toContain('refresh mode');
    expect(headingLabel(91)).toBe('E');
    expect(headingLabel(359)).toBe('N');
  });

  it('interpolates bounded plausible measured fixes without extrapolating, then deletes expired/tombstoned vehicles', () => {
    const motion = new VehicleMotion();
    motion.update([base], 0, true);
    motion.update([moving(123.901, 10)], 10_000, true);
    const start = motion.sample(10_000);
    expect(start.vehicles[0]?.position).toEqual([123.9, 10.31]);
    expect(start.moving).toBe(true);
    const middle = motion.sample(11_300);
    expect(middle.vehicles[0]?.position[0]).toBeCloseTo(123.9005, 6);
    expect(middle.vehicles[0]?.row.position.fixTime).toBe('2026-12-23T00:00:10.000Z');
    const end = motion.sample(14_000);
    expect(end.vehicles[0]?.position).toEqual([123.901, 10.31]);
    expect(end.moving).toBe(false);
    // Delayed packets cannot move the marker back. Expiry/tombstone is authoritative.
    motion.update([base], 14_500, true);
    expect(motion.sample(15_000).vehicles[0]?.position[0]).toBeCloseTo(123.901);
    motion.update([], 16_000, true);
    expect(motion.sample(16_001).vehicles).toEqual([]);
  });

  it('does not animate estimated, implausibly large or reduced-motion moves', () => {
    for (const [row, animate] of [[moving(123.901, 10, 'estimated'), true], [moving(124, 10), true], [moving(123.901, 10), false]] as const) {
      const motion = new VehicleMotion();
      motion.update([base], 0, true);
      motion.update([row], 10_000, animate);
      expect(motion.sample(10_000)).toMatchObject({ vehicles: [{ position: [row.position.longitude, row.position.latitude] }], moving: false });
    }
  });
});
