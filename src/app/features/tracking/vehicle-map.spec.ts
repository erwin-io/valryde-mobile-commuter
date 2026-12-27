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
    expect(vehicleStatus(nearby[0]!)).toContain('auto-refresh');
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
    const middle = motion.sample(14_000);
    expect(middle.vehicles[0]?.position[0]).toBeCloseTo(123.9005, 6);
    expect(middle.vehicles[0]?.row.position.fixTime).toBe('2026-12-23T00:00:10.000Z');
    const end = motion.sample(18_000);
    expect(end.vehicles[0]?.position).toEqual([123.901, 10.31]);
    expect(end.moving).toBe(false);
    // Delayed packets cannot move the marker back. Expiry/tombstone is authoritative.
    motion.update([base], 18_500, true);
    expect(motion.sample(19_000).vehicles[0]?.position[0]).toBeCloseTo(123.901);
    motion.update([], 20_000, true);
    expect(motion.sample(20_001).vehicles).toEqual([]);
  });

  it('labels retained renewal GPS as recent, freezes at the last measured fix and does not interpolate until new live data', () => {
    const motion = new VehicleMotion();
    motion.update([base], 0, true);
    const last = moving(123.901, 10);
    motion.update([last], 10_000, true);
    expect(motion.sample(12_000).moving).toBe(true);
    const retained = { ...last, tier: 'reconnecting' as const };
    motion.update([retained], 12_000, true);
    expect(vehicleStatus(retained)).toBe('Recent GPS · reconnecting');
    expect(motion.sample(12_000)).toMatchObject({ moving: false, vehicles: [{ position: [123.901, 10.31] }] });
    motion.update([moving(123.9012, 20)], 20_000, true);
    expect(motion.sample(20_000)).toMatchObject({ moving: false, vehicles: [{ position: [123.9012, 10.31] }] });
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

describe('road geometry interpolation', () => {
  it('moves along a measured corner rather than cutting across the road', () => {
    const motion = new VehicleMotion();
    const line: [number, number][] = [[123.9,10.31],[123.901,10.31],[123.901,10.311]];
    const second = {...moving(123.901,10),position:{...moving(123.901,10).position,latitude:10.311,heading:0}};
    motion.update([base],0,true,line);
    motion.update([second],10000,true,line);
    const middle=motion.sample(14000).vehicles[0]!;
    expect(middle.position[0]).toBeCloseTo(123.901,4);
    expect(middle.position[1]).toBeCloseTo(10.31,4);
    expect(middle.heading).toBeCloseTo(45.5);
    expect(motion.sample(18000).vehicles[0]?.position).toEqual([123.901,10.311]);
  });
  it('snaps wrong-order geometry, uncertain jumps, fallback snapshots, and route revision changes', () => {
    const line: [number,number][] = [[123.902,10.31],[123.9,10.31]];
    const motion=new VehicleMotion();
    motion.update([base],0,true,line);
    const next=moving(123.901,10);
    motion.update([next],10000,true,line);
    expect(motion.sample(10000)).toMatchObject({moving:false,vehicles:[{position:[123.901,10.31]}]});
    const fallback=moving(123.9011,20,'snapshot');
    motion.update([fallback],20000,true,line);
    expect(motion.sample(20000).moving).toBe(false);
    motion.update([moving(123.9012,30)],30000,true,[[123.9,10.31],[123.902,10.31]]);
    expect(motion.sample(30000).moving).toBe(false);
  });
});
