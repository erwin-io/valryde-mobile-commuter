import { greatCircleMeters, headingLabel, mapSnapshot, vehicleStatus, type MapVehicle } from './vehicle-map';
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
    const middle = motion.sample(15_000);
    expect(middle.vehicles[0]?.position[0]).toBeCloseTo(123.9005, 6);
    expect(middle.vehicles[0]?.row.position.fixTime).toBe('2026-12-23T00:00:10.000Z');
    const end = motion.sample(20_000);
    expect(end.vehicles[0]?.position).toEqual([123.901, 10.31]);
    expect(end.moving).toBe(false);
    // Delayed packets cannot move the marker back. Expiry/tombstone is authoritative.
    motion.update([base], 20_500, true);
    expect(motion.sample(21_000).vehicles[0]?.position[0]).toBeCloseTo(123.901);
    motion.update([], 22_000, true);
    expect(motion.sample(22_001).vehicles).toEqual([]);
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
    const middle=motion.sample(15000).vehicles[0]!;
    expect(middle.position[0]).toBeCloseTo(123.901,4);
    expect(middle.position[1]).toBeCloseTo(10.31,4);
    expect(middle.heading).toBeCloseTo(45.5);
    expect(motion.sample(20000).vehicles[0]?.position).toEqual([123.901,10.311]);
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

describe('bounded measured-speed route prediction', () => {
  const east: [number,number][] = [[123.89,10.31],[123.901,10.31],[123.915,10.31],[123.93,10.31]];
  const lines = [{ id: 'direction-one', revision: 'route-revision', coordinates: east }];
  const live = (longitude: number, seconds: number, speedKph: number | undefined, deadline: number, extra: Partial<MapVehicle> = {}): MapVehicle => ({
    ...base, routeId: 'selected-route', tier: 'live', ...extra, predictionUntilMs: deadline,
    position: { ...base.position, longitude, heading: 90, fixTime: new Date(Date.parse(fix)+seconds*1000).toISOString(), ...(speedKph === undefined ? {} : { speedKph }) },
  });

  it('moves immediately only from measured speed, caps at the original deadline, and keeps GPS metadata unchanged', () => {
    const motion = new VehicleMotion();
    const actual = live(123.9,0,36,9000);
    motion.update([actual],0,true,undefined,lines);
    expect(motion.sample(0).vehicles[0]).toMatchObject({ position:[123.9,10.31], predicted:false });
    expect(motion.sample(0).moving).toBe(true);
    const middle = motion.sample(4500).vehicles[0]!;
    expect(middle.predicted).toBe(true);
    expect(middle.row).toEqual(actual);
    expect(middle.row.position.longitude).toBe(123.9);
    expect(middle.position[0]).toBeGreaterThan(123.9003);
    const end = motion.sample(9000);
    expect(end.moving).toBe(false);
    expect(end.vehicles[0]?.predicted).toBe(true); // frozen estimate, not real GPS
    expect(motion.sample(15_000).vehicles[0]?.position).toEqual(end.vehicles[0]?.position);
    expect(end.vehicles[0]!.position[0]).toBeLessThan(123.901);
    motion.update([],30_000,true,undefined,lines);
    expect(motion.sample(30_001).vehicles).toEqual([]);
  });

  it('starts within the original deadline when the first live baseline matches a REST-first startup snapshot', () => {
    const motion = new VehicleMotion(), actual = live(123.9,0,36,6000);
    const snapshot: MapVehicle = {...actual,tier:'snapshot',predictionUntilMs:undefined};
    motion.update([snapshot],0,true,undefined,lines);
    expect(motion.sample(1000)).toMatchObject({moving:false,vehicles:[{predicted:false,position:[123.9,10.31]}]});
    motion.update([actual],1000,true,undefined,lines);
    expect(motion.sample(1500).vehicles[0]!.position[0]).toBeGreaterThan(123.9);
    expect(motion.sample(6000).moving).toBe(false);
    motion.update([snapshot],6500,true,undefined,lines);
    motion.update([{...actual,predictionUntilMs:12000}],7000,true,undefined,lines);
    expect(motion.sample(7500)).toMatchObject({moving:false,vehicles:[{predicted:false,position:[123.9,10.31]}]});
  });

  it('resumes on a genuinely newer moving fix after an expected renewal, not on the old fix', () => {
    const motion=new VehicleMotion(), actual=live(123.9,0,36,9000);
    motion.update([actual],0,true,undefined,lines);
    motion.update([{...actual,tier:'reconnecting',predictionUntilMs:undefined}],3000,true,undefined,lines);
    const newer=live(123.9003,3,36,12000);
    motion.update([newer],3500,true,undefined,lines);
    expect(motion.sample(4000).vehicles[0]!.position[0]).toBeGreaterThan(newer.position.longitude);
    expect(motion.sample(4000).vehicles[0]?.row.position).toEqual(newer.position);
  });

  it('never restarts a repeated fix or extends its deadline during unchanged same-revision refresh', () => {
    const motion = new VehicleMotion(), actual = live(123.9,0,36,6000);
    motion.update([actual],0,true,undefined,lines);
    const position = motion.sample(3000).vehicles[0]!.position;
    motion.update([{...actual,predictionUntilMs:13000}],3000,true,undefined,lines.map(line=>({...line,coordinates:[...line.coordinates]})));
    expect(motion.sample(3000).vehicles[0]?.position).toEqual(position);
    const end = motion.sample(6000);
    expect(end.moving).toBe(false);
    expect(motion.sample(12000).vehicles[0]?.position).toEqual(end.vehicles[0]?.position);
    expect(motion.sample(12000).vehicles[0]?.row.position.fixTime).toBe(actual.position.fixTime);
  });

  it('corrects backward smoothly to a newly measured stop and then remains genuinely stationary', () => {
    const motion = new VehicleMotion(), first = live(123.9,0,36,10000);
    motion.update([first],0,true,undefined,lines);
    const predicted = motion.sample(8000).vehicles[0]!.position;
    const stopped = live(123.9003,8,0,18000);
    motion.update([stopped],8000,true,undefined,lines);
    expect(motion.sample(8000).vehicles[0]?.position).toEqual(predicted);
    const halfway = motion.sample(8300).vehicles[0]!;
    expect(halfway.position[0]).toBeLessThan(predicted[0]);
    expect(halfway.position[0]).toBeGreaterThan(stopped.position.longitude);
    expect(halfway.predicted).toBe(true);
    expect(halfway.row.position).toEqual(stopped.position);
    const end = motion.sample(14000);
    expect(end.vehicles[0]?.position).toEqual([123.9003,10.31]);
    expect(end.vehicles[0]?.predicted).toBe(false);
    expect(end.moving).toBe(false);
    expect(motion.sample(18000).vehicles[0]?.position).toEqual([123.9003,10.31]);
  });

  it('corrects forward to a fresh moving observation, then resumes bounded prediction without a large jump', () => {
    const motion = new VehicleMotion(), first=live(123.9,0,36,10000);
    motion.update([first],0,true,undefined,lines);
    const predicted=motion.sample(6000).vehicles[0]!.position;
    const actual=live(123.9008,6,18,16000);
    motion.update([actual],6000,true,undefined,lines);
    expect(motion.sample(6000).vehicles[0]?.position).toEqual(predicted);
    expect(motion.sample(6300).vehicles[0]!.position[0]).toBeGreaterThan(predicted[0]);
    expect(motion.sample(8000).vehicles[0]!.position[0]).toBeGreaterThan(predicted[0]);
    expect(motion.sample(14000).vehicles[0]!.position[0]).toBeGreaterThan(actual.position.longitude);
    expect(motion.sample(16000).moving).toBe(false);
    expect(motion.sample(8000).vehicles[0]?.row.position).toEqual(actual.position);
  });

  it.each([undefined,0,0.5,81,Infinity,NaN])('does not predict without plausible positive measured speed %s', speed=>{
    const motion = new VehicleMotion();
    const actual=live(123.9,0,speed,10000);
    motion.update([actual],0,true,undefined,lines);
    expect(motion.sample(5000)).toMatchObject({moving:false,vehicles:[{position:[123.9,10.31],predicted:false}]});
  });

  it('does not predict for an expired fix, absent directed geometry, ambiguous overlap, wrong heading or terminal',()=>{
    const overlap=[{id:'direction-one',coordinates:[[123.89,10.31],[123.91,10.31],[123.89,10.311],[123.89,10.31],[123.91,10.31]] as [number,number][]}];
    const wrong=live(123.9,0,36,10000);
    wrong.position.heading=270;
    for(const [actual,geometry] of [
      [live(123.9,0,36,0),lines],
      [live(123.9,0,36,10000),[]],
      [live(123.9,0,36,10000),overlap],
      [wrong,lines],
      [live(123.92995,0,36,10000),lines],
      [live(123.9,0,36,10000,{directionId:null,routeCompliance:'UNKNOWN'}),lines],
    ] as const) {
      const motion=new VehicleMotion();
      motion.update([actual],0,true,undefined,geometry);
      expect(motion.sample(5000)).toMatchObject({moving:false,vehicles:[{position:[actual.position.longitude,actual.position.latitude],predicted:false}]});
    }
  });

  it('never predicts estimated, snapshot, reconnecting or reduced-motion markers and clears on revocation',()=>{
    for(const [tier,animate] of [['estimated',true],['snapshot',true],['reconnecting',true],['live',false]] as const) {
      const motion=new VehicleMotion();
      const actual=live(123.9,0,36,10000,{tier});
      motion.update([actual],0,animate,undefined,lines);
      expect(motion.sample(5000)).toMatchObject({moving:false,vehicles:[{position:[123.9,10.31],predicted:false}]});
      motion.update([],5000,animate,undefined,lines);
      expect(motion.sample(6000).vehicles).toEqual([]);
    }
  });

  it('ignores out-of-order GPS, freezes during auth renewal and never restarts prediction from the same reauthorized fix',()=>{
    const motion=new VehicleMotion(),actual=live(123.9,10,36,10000);
    motion.update([actual],0,true,undefined,lines);
    const displayed=motion.sample(3000).vehicles[0]?.position;
    motion.update([live(123.899,9,36,13000)],3000,true,undefined,lines);
    expect(motion.sample(3000).vehicles[0]?.position).toEqual(displayed);
    motion.update([{...actual,tier:'reconnecting',predictionUntilMs:undefined}],3100,true,undefined,lines);
    expect(motion.sample(3200)).toMatchObject({moving:false,vehicles:[{position:[123.9,10.31],predicted:false}]});
    motion.update([actual],3500,true,undefined,lines);
    expect(motion.sample(6000)).toMatchObject({moving:false,vehicles:[{position:[123.9,10.31],predicted:false}]});
  });

  it('snap-corrects a large unsafe deviation and does not predict immediately across changed direction or stopped duplicate coordinates',()=>{
    const motion=new VehicleMotion();
    const geometry=[...lines,{id:'other-direction',revision:'other-revision',coordinates:[...east].reverse()}];
    motion.update([live(123.9,0,36,10000)],0,true,undefined,geometry);
    const large=live(123.915,10,0,20000);
    motion.update([large],10000,true,undefined,geometry);
    expect(motion.sample(10000)).toMatchObject({moving:false,vehicles:[{position:[123.915,10.31],predicted:false}]});
    const reverse=live(123.9149,20,36,30000,{directionId:'other-direction'});
    reverse.position.heading=270;
    motion.update([reverse],20000,true,undefined,geometry);
    expect(motion.sample(25000)).toMatchObject({moving:false,vehicles:[{position:[123.9149,10.31],predicted:false}]});
    const unchanged=live(123.9149,30,36,40000,{directionId:'other-direction'});
    unchanged.position.heading=270;
    motion.update([unchanged],30000,true,undefined,geometry);
    expect(motion.sample(35000)).toMatchObject({moving:false,vehicles:[{position:[123.9149,10.31],predicted:false}]});
  });

  it('uses the full measured fix cadence when a moving vehicle cannot safely predict', () => {
    const motion = new VehicleMotion();
    motion.update([live(123.9,0,18,0)],0,true,undefined,lines);
    const next = live(123.90045,10,18,10000); // about 49m over 10 seconds
    motion.update([next],10000,true,undefined,lines);
    const positions = Array.from({length: 11}, (_, i) => motion.sample(10000+i*1000).vehicles[0]!.position);
    const steps = positions.slice(1).map((p,i) => greatCircleMeters(positions[i]!,p));
    expect(Math.min(...steps)).toBeGreaterThan(4);
    expect(Math.max(...steps)).toBeLessThan(6);
    expect(positions.at(-1)).toEqual([next.position.longitude,next.position.latitude]);
    expect(motion.sample(20000).moving).toBe(false);
  });

  it('reconciles ten-second moving fixes at a believable pace rather than sprinting then pausing', () => {
    const motion = new VehicleMotion();
    let previous = [123.9,10.31] as [number,number];
    let longitude=123.9;
    const speeds = [18,18,36,12,18];
    let lastActual = live(longitude,0,speeds[0],9000);
    motion.update([lastActual],0,true,undefined,lines);
    for (let i=1; i<speeds.length; i++) {
      // Advance the measured source by the previous speed over the fix interval.
      longitude += speeds[i-1]! * 10 / 3.6 / greatCircleMeters([0,10.31],[1,10.31]);
      const now=i*10000;
      previous=motion.sample(now).vehicles[0]!.position;
      lastActual=live(longitude,i*10,speeds[i],now+9000);
      motion.update([lastActual],now,true,undefined,lines);
      expect(greatCircleMeters(previous,motion.sample(now).vehicles[0]!.position)).toBeLessThan(1);
      const samples=Array.from({length:9},(_,j)=>motion.sample(now+(j+1)*1000).vehicles[0]!);
      const distances=samples.map((v,j)=>greatCircleMeters(j===0?previous:samples[j-1]!.position,v.position));
      expect(Math.min(...distances)).toBeGreaterThan(0.5);
      expect(Math.max(...distances)).toBeLessThan(16);
      expect(samples.every(v=>v.row.position===lastActual.position)).toBe(true);
    }
  });

  it('handles five asynchronous vehicles independently without moving a stopped or delayed tracker indefinitely',()=>{
    const motion=new VehicleMotion();
    let rows=Array.from({length:5},(_,i)=>live(123.9+i*.001,0,i===2?0:18,6000+i*500,{jeepneyId:'vehicle-'+i}));
    motion.update(rows,0,true,undefined,lines);
    for (let t=1000;t<=10_000;t+=1000) {
      const i=t/1000%5;
      if(i!==2 && i!==4) rows=rows.map((r,k)=>k!==i?r:live(r.position.longitude+.0001,t/1000,18,t+7000,{jeepneyId:r.jeepneyId}));
      motion.update(rows,t,true,undefined,lines);
      const rendered=motion.sample(t+300);
      expect(rendered.vehicles).toHaveLength(5);
      const stopped=rendered.vehicles.find(v=>v.row.jeepneyId==='vehicle-2')!;
      expect(stopped.position).toEqual([123.902,10.31]);expect(stopped.predicted).toBe(false);
      for(const v of rendered.vehicles) {
        const actual=rows.find(r=>r.jeepneyId===v.row.jeepneyId)!;
        expect(v.row.position).toEqual(actual.position);
      }
    }
    const delayed=motion.sample(10_000).vehicles.find(v=>v.row.jeepneyId==='vehicle-4')!;
    expect(motion.sample(20_000).vehicles.find(v=>v.row.jeepneyId==='vehicle-4')?.position).toEqual(delayed.position);
  });
});
