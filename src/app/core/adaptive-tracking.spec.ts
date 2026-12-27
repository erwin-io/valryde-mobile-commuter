import { decodeAdaptive, adaptiveTracking, adaptiveTrackingView, applyAdaptiveDelta, type AdaptiveTrackingView } from './adaptive-tracking';
import { of, ReplaySubject } from 'rxjs';
const id='10000000-0000-0000-0000-000000000001', jeepneyId='10000000-0000-0000-0000-000000000002';
const now=new Date().toISOString();
const row={jeepneyId,directionId:id,routeCompliance:'ON_ROUTE',availableUntil:new Date(Date.now()+30000).toISOString(),
  position:{latitude:10.32,longitude:123.93,heading:0,fixTime:now},tier:'live',distanceMeters:501};
const frame={type:'tracking-snapshot',schemaVersion:1,scope:{kind:'route-direction',id},availability:'AVAILABLE',snapshotAt:now,vehicles:[row]};
describe('adaptive location safety',()=>{
  it('accepts only scoped allowlisted tier data and strips unrelated fields',()=>{
    expect(decodeAdaptive({...frame,vehicles:[{...row,operatorName:'private'}]},id).vehicles).toEqual([row]);
  });
  it('rejects invalid scope, tier and impossible live distance',()=>{
    expect(()=>decodeAdaptive(frame,jeepneyId)).toThrow();
    expect(()=>decodeAdaptive({...frame,vehicles:[{...row,tier:'bogus'}]},id)).toThrow();
    expect(()=>decodeAdaptive({...frame,vehicles:[{...row,distanceMeters:3100}]},id)).toThrow();
  });
  it('never requests tokens or opens sockets on untrusted endpoints',()=>{
    const token=vi.fn(),connect=vi.fn(),next=vi.fn();
    adaptiveTracking({endpoint:'wss://untrusted.example/api/ws',apiBase:'https://app.example/api',
      pageUrl:'https://app.example',token,connect},id,of({latitude:10.32,longitude:123.93})).subscribe(next);
    expect(next).toHaveBeenCalledWith([]);expect(token).not.toHaveBeenCalled();expect(connect).not.toHaveBeenCalled();
  });
  it('rejects old-center frames after updating location and closes on unsubscribe', async()=>{
    vi.useFakeTimers();
    class FakeSocket extends EventTarget {
      send=vi.fn(); close=vi.fn();
      message(value: unknown){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(value)}));}
    }
    const socket=new FakeSocket(), centers=new ReplaySubject<{latitude:number;longitude:number}>(1), results:unknown[]=[];
    centers.next({latitude:10.32,longitude:123.93});
    const sub=adaptiveTracking({endpoint:'wss://app.example/api/ws',apiBase:'https://app.example/api',
      pageUrl:'https://app.example',token:()=> 'existing-fixture-token',connect:()=>socket as unknown as WebSocket},id,centers).subscribe(v=>results.push(v));
    try{
      await vi.advanceTimersByTimeAsync(0);
      socket.dispatchEvent(new Event('open'));
      socket.message({type:'ready',schemaVersion:1,mode:'push'});
      socket.message({...frame,centerVersion:0});
      expect(results.at(-1)).toEqual([row]);
      centers.next({latitude:10.33,longitude:123.94});
      await vi.advanceTimersByTimeAsync(1100);
      expect(JSON.parse(String(socket.send.mock.calls.at(-1)?.[0]))).toEqual({type:'update-center',center:{latitude:10.33,longitude:123.94}});
      socket.message({...frame,centerVersion:0});
      expect(results.at(-1)).toEqual([]);
      socket.message({...frame,centerVersion:1});
      expect(results.at(-1)).toEqual([row]);
    }finally{sub.unsubscribe();vi.useRealTimers();}
    expect(socket.close).toHaveBeenCalledOnce();
  });
});

describe('adaptive delta state', () => {
  it('applies only changed vehicles and explicit removals', () => {
    const previous = [row] as import('./adaptive-tracking').AdaptiveVehicle[];
    const changed = {...row,tier:'estimated',distanceMeters:3500};
    const delta = {type:'tracking-delta',schemaVersion:1,scope:{kind:'route-direction',id},
      snapshotAt:now,availability:'AVAILABLE',positions:[changed],removedVehicleIds:[]};
    expect(applyAdaptiveDelta(delta,id,previous).vehicles).toEqual([changed]);
    expect(applyAdaptiveDelta({...delta,positions:[],removedVehicleIds:[jeepneyId]},id,previous).vehicles).toEqual([]);
    expect(()=>applyAdaptiveDelta({...delta,removedVehicleIds:[jeepneyId]},id,previous)).toThrow();
    expect(()=>applyAdaptiveDelta({...delta,positions:[],removedVehicleIds:[id]},id,previous)).toThrow();
  });
  it('rejects sequence gaps and clears until authorized resnapshot; stale center frames ignored',async()=>{
    vi.useFakeTimers();
    class FakeSocket extends EventTarget {
      send=vi.fn();close=vi.fn();
      message(value: unknown){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(value)}));}
    }
    const socket=new FakeSocket(),centers=new ReplaySubject<{latitude:number;longitude:number}>(1),results:unknown[]=[];
    centers.next({latitude:10.32,longitude:123.93});
    const sub=adaptiveTracking({endpoint:'wss://app.example/api/ws',apiBase:'https://app.example/api',
      pageUrl:'https://app.example',token:()=> 'existing-fixture-token',connect:()=>socket as unknown as WebSocket},id,centers).subscribe(v=>results.push(v));
    try{
      await vi.advanceTimersByTimeAsync(0);socket.dispatchEvent(new Event('open'));
      expect(JSON.parse(String(socket.send.mock.calls[0]?.[0])).capabilities).toEqual(['tracking-delta-v1']);
      socket.message({type:'ready',schemaVersion:1,mode:'push'});
      socket.message({...frame,centerVersion:0,delivery:'delta-v1',sequence:0});
      const delta={type:'tracking-delta',schemaVersion:1,scope:{kind:'route-direction',id},centerVersion:0,
        snapshotAt:now,availability:'AVAILABLE',positions:[],removedVehicleIds:[jeepneyId]};
      socket.message({...delta,sequence:1});expect(results.at(-1)).toEqual([]);
      socket.message({...delta,sequence:3});expect(socket.close).toHaveBeenCalledOnce();expect(results.at(-1)).toEqual([]);
    }finally{sub.unsubscribe();vi.useRealTimers();}
  });
});

describe('adaptive availability and reconnect', () => {
  it('distinguishes valid zero from disconnected and rejected scope; reconnects with a new baseline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    class FakeSocket extends EventTarget {
      send=vi.fn(); close=vi.fn();
      message(value: unknown) { this.dispatchEvent(new MessageEvent('message', {data:JSON.stringify(value)})); }
      ready(){ this.dispatchEvent(new Event('open')); this.message({type:'ready',schemaVersion:1,mode:'push'}); }
    }
    const sockets: FakeSocket[]=[];
    const views: AdaptiveTrackingView[]=[];
    const centers = new ReplaySubject<{latitude:number;longitude:number}>(1);
    centers.next({latitude:10.32,longitude:123.93});
    const sub=adaptiveTrackingView({
      endpoint:'wss://app.example/api/ws',apiBase:'https://app.example/api',pageUrl:'https://app.example',
      token:()=> 'fixture-token',connect:()=> { const s=new FakeSocket(); sockets.push(s); return s as unknown as WebSocket; },
    },id,centers).subscribe(view=>views.push(view));
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(views.at(-1)?.status).toBe('connecting');
      const first=sockets[0]!;
      first.ready();
      first.message({...frame,centerVersion:0,delivery:'delta-v1',sequence:0,vehicles:[]});
      expect(views.at(-1)).toEqual({status:'available',vehicles:[]});
      first.message({...frame,type:'tracking-delta',centerVersion:0,sequence:1,positions:[row],removedVehicleIds:[]});
      expect(views.at(-1)?.vehicles).toEqual([row]);
      centers.next({latitude:10.32001,longitude:123.93001});
      await vi.advanceTimersByTimeAsync(1100);
      expect(first.send).toHaveBeenCalledTimes(1); // GPS jitter doesn't reset the baseline.
      first.dispatchEvent(new Event('error'));
      expect(views.at(-1)).toEqual({status:'unavailable',vehicles:[]});
      await vi.advanceTimersByTimeAsync(2000);
      const second=sockets[1]!;
      second.ready();
      second.message({...frame,centerVersion:0,delivery:'delta-v1',sequence:0});
      expect(views.at(-1)?.vehicles).toEqual([row]);
      first.message({...frame,centerVersion:0,delivery:'delta-v1',sequence:0,vehicles:[]});
      expect(views.at(-1)?.vehicles).toEqual([row]); // Late old socket ignored.
      await vi.advanceTimersByTimeAsync(31_000);
      expect(views.at(-1)).toEqual({status:'available',vehicles:[]}); // locally expired.
      second.dispatchEvent(new CloseEvent('close',{code:1008,reason:'Forbidden'}));
      expect(views.at(-1)).toEqual({status:'scope-lost',vehicles:[]});
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sockets).toHaveLength(2);
    } finally {sub.unsubscribe();vi.useRealTimers();}
  });
  it('times out a ready socket that never sends its baseline', async () => {
    vi.useFakeTimers();
    class FakeSocket extends EventTarget { send=vi.fn(); close=vi.fn(); }
    const socket = new FakeSocket();
    const views: AdaptiveTrackingView[] = [];
    const sub = adaptiveTrackingView({endpoint:'wss://app.example/api/ws',apiBase:'https://app.example/api',pageUrl:'https://app.example',
      token:()=> 'fixture-token',connect:()=>socket as unknown as WebSocket},id,of({latitude:10.32,longitude:123.93})).subscribe(view=>views.push(view));
    try {
      await vi.advanceTimersByTimeAsync(0);
      socket.dispatchEvent(new Event('open'));
      socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'ready',schemaVersion:1,mode:'push'})}));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(views.at(-1)?.status).toBe('unavailable');
      expect(socket.close).toHaveBeenCalledOnce();
    } finally { sub.unsubscribe(); vi.useRealTimers(); }
  });
});

describe('route-only measured tracking without location consent',()=>{
  it('strictly decodes route-only measured data; rejects nearby metadata and foreign direction',()=>{
    const {distanceMeters: _distance,...routeRow}=row;
    void _distance;
    expect(decodeAdaptive({...frame,vehicles:[routeRow]},id,false).vehicles).toEqual([routeRow]);
    expect(()=>decodeAdaptive(frame,id,false)).toThrow();
    expect(()=>decodeAdaptive({...frame,vehicles:[{...routeRow,tier:'estimated'}]},id,false)).toThrow();
    expect(()=>decodeAdaptive({...frame,vehicles:[routeRow]},jeepneyId,false)).toThrow();
  });
  it('negotiates a native-style route socket, accepts successive deltas and never sends a center',async()=>{
    vi.useFakeTimers();
    class Socket extends EventTarget {
      send=vi.fn();close=vi.fn();
      message(value:unknown){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(value)}));}
    }
    const socket=new Socket(), views:AdaptiveTrackingView[]=[];
    const token=vi.fn(()=> 'fixture-transit-route-token');
    const sub=adaptiveTrackingView({endpoint:'wss://gateway.example/api/ws',trustedPreviewOrigin:'wss://gateway.example',
      apiBase:'https://api.example/api',pageUrl:'https://localhost/tabs/map',token,connect:()=>socket as unknown as WebSocket},id).subscribe(v=>views.push(v));
    try {
      await vi.advanceTimersByTimeAsync(0);
      socket.dispatchEvent(new Event('open'));
      expect(JSON.parse(String(socket.send.mock.calls[0]?.[0]))).toEqual({type:'authenticate',token:'fixture-transit-route-token',scope:{kind:'route-direction',id},capabilities:['tracking-delta-v1']});
      socket.message({type:'ready',schemaVersion:1,mode:'push'});
      const {distanceMeters: _distance,...routeRow}=row; void _distance;
      socket.message({...frame,vehicles:[routeRow],delivery:'delta-v1',sequence:0,centerVersion:0});
      expect(views.at(-1)?.vehicles).toEqual([routeRow]);
      const moved={...routeRow,position:{...routeRow.position,longitude:123.931}};
      socket.message({type:'tracking-delta',schemaVersion:1,scope:frame.scope,availability:'AVAILABLE',snapshotAt:now,
        sequence:1,centerVersion:0,positions:[moved],removedVehicleIds:[]});
      expect(views.at(-1)?.vehicles).toEqual([moved]);
      await vi.advanceTimersByTimeAsync(3000);
      expect(socket.send).toHaveBeenCalledOnce();
      socket.message({type:'tracking-delta',schemaVersion:1,scope:frame.scope,availability:'AVAILABLE',snapshotAt:now,
        sequence:2,centerVersion:0,positions:[],removedVehicleIds:[jeepneyId]});
      expect(views.at(-1)?.vehicles).toEqual([]);
    } finally {sub.unsubscribe();vi.useRealTimers();}
    expect(socket.close).toHaveBeenCalledOnce();
  });
});

it('never requests a credential for absent, insecure, malformed or credential-bearing route socket URLs',()=>{
  const token=vi.fn(),connect=vi.fn();
  for (const endpoint of [undefined,'ws://gateway.example/api/ws','wss://evil.example/api/ws','wss://app.example/api/ws?token=x','wss://user:pass@app.example/api/ws']) {
    const sub=adaptiveTrackingView({endpoint,apiBase:'https://app.example/api',pageUrl:'https://localhost',token,connect},id).subscribe();
    expect(sub.closed).toBe(true);
  }
  expect(token).not.toHaveBeenCalled();expect(connect).not.toHaveBeenCalled();
});

describe('round-trip route delta continuity', () => {
  it('preserves one vehicle through terminal direction ambiguity and reverse movement', () => {
    const scope = {kind: 'route', id};
    const { distanceMeters, ...base } = row; expect(distanceMeters).toBe(501);
    const forward = {...base, routeId:id, tier:'live'};
    const initial = decodeAdaptive({...frame,scope,vehicles:[forward]},id,false,'route');
    const terminal = {...forward,directionId:null,routeCompliance:'UNKNOWN'};
    const delta = {type:'tracking-delta',schemaVersion:1,scope,availability:'AVAILABLE',snapshotAt:now,positions:[terminal],removedVehicleIds:[]};
    const paused = applyAdaptiveDelta(delta,id,initial.vehicles,false,'route');
    expect(paused.vehicles).toEqual([terminal]);
    const reverse = {...forward,directionId:'a3333333-3333-4333-8333-333333333333'};
    expect(applyAdaptiveDelta({...delta,positions:[reverse]},id,paused.vehicles,false,'route').vehicles).toEqual([reverse]);
    expect(applyAdaptiveDelta({...delta,positions:[],removedVehicleIds:[row.jeepneyId]},id,paused.vehicles,false,'route').vehicles).toEqual([]);
  });
});

describe('route-wide planned gateway renewal', () => {
  class RenewalSocket extends EventTarget {
    send = vi.fn();
    close = vi.fn();
    ready() { this.dispatchEvent(new Event('open')); this.message({ type: 'ready', schemaVersion: 1, mode: 'push' }); }
    message(value: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
    closed(code = 1008, reason = 'Reauthenticate') { this.dispatchEvent(new CloseEvent('close', { code, reason })); }
  }
  const measured = { ...row, routeId: id, tier: 'live' as const };
  const { distanceMeters, ...noCenter } = measured;
  void distanceMeters;
  const routeFrame = { ...frame, scope: { kind: 'route', id }, vehicles: [noCenter], centerVersion: 0, delivery: 'delta-v1', sequence: 0 };
  function fixture(centers?: ReplaySubject<{latitude: number; longitude: number}>) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    const token = vi.fn<() => string | null | Promise<string | null>>(() => 'fixture-token');
    const sockets: RenewalSocket[] = [], views: AdaptiveTrackingView[] = [];
    const sub = adaptiveTrackingView({
      endpoint: 'wss://app.example/api/ws', apiBase: 'https://app.example/api', pageUrl: 'https://app.example',
      token, connect: () => { const s = new RenewalSocket(); sockets.push(s); return s as unknown as WebSocket; },
    }, id, centers, 'route').subscribe(view => views.push(view));
    return { token, sockets, views, sub, latest: () => views.at(-1) };
  }
  afterEach(() => vi.useRealTimers());
  it('immediately reauthenticates once, preserves only recent measured rows, and replaces on authorized baseline', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      f.sockets[0]!.message(routeFrame);
      expect(f.latest()).toEqual({ status: 'available', vehicles: [noCenter] });
      f.sockets[0]!.closed();
      expect(f.latest()).toEqual({ status: 'reconnecting', vehicles: [noCenter] });
      expect(f.token).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(0);
      expect(f.sockets).toHaveLength(2);
      f.sockets[0]!.closed();
      f.sockets[0]!.message({ ...routeFrame, vehicles: [] });
      expect(f.latest()?.vehicles).toEqual([noCenter]);
      f.sockets[1]!.ready();
      expect(f.latest()?.status).toBe('reconnecting');
      f.sockets[1]!.message({ ...routeFrame, vehicles: [] });
      expect(f.latest()).toEqual({ status: 'available', vehicles: [] });
      await vi.advanceTimersByTimeAsync(3000);
      expect(f.sockets).toHaveLength(2);
      expect(f.views.some(v => v.status === 'unavailable')).toBe(false);
    } finally { f.sub.unsubscribe(); }
  });
  it('keeps five independent fresh vehicles across renewal without duplicate sockets or fake data', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      const five = Array.from({ length: 5 }, (_, index) => ({ ...noCenter,
        jeepneyId: `10000000-0000-4000-8000-00000000000${index + 1}`,
        position: { ...noCenter.position, longitude: 123.93 + index * 0.001 },
      }));
      f.sockets[0]!.message({ ...routeFrame, vehicles: five });
      f.sockets[0]!.closed();
      expect(f.latest()).toEqual({ status: 'reconnecting', vehicles: five });
      await vi.advanceTimersByTimeAsync(2000);
      expect(f.sockets).toHaveLength(2);
      expect(f.latest()?.vehicles).toEqual(five);
      f.sockets[1]!.ready();
      f.sockets[1]!.message({ ...routeFrame, vehicles: five.slice(1) });
      expect(f.latest()).toEqual({ status: 'available', vehicles: five.slice(1) });
      expect(f.token).toHaveBeenCalledTimes(2);
      expect(f.views.every(v => v.status !== 'unavailable')).toBe(true);
    } finally { f.sub.unsubscribe(); }
  });
  it('expires original measured positions exactly at the original conservative freshness deadline during rotation', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      const due = { ...noCenter, availableUntil: new Date(Date.parse(now) + 3200).toISOString() };
      f.sockets[0]!.message({ ...routeFrame, vehicles: [due] });
      await vi.advanceTimersByTimeAsync(1000); f.sockets[0]!.closed();
      expect(f.latest()?.vehicles).toEqual([due]);
      await vi.advanceTimersByTimeAsync(1199);
      expect(f.latest()?.vehicles).toEqual([due]);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.latest()).toEqual({ status: 'reconnecting', vehicles: [] });
      expect(f.sockets).toHaveLength(2);
    } finally { f.sub.unsubscribe(); }
  });
  it.each(['denial', 'outage', 'invalid', 'bad-ready', 'handshake'] as const)('clears immediately on %s during renewal and never retains denied data', async failure => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready(); f.sockets[0]!.message(routeFrame);
      f.sockets[0]!.closed(); await vi.advanceTimersByTimeAsync(0);
      const second = f.sockets[1]!;
      if (failure === 'denial') second.closed(1008, 'Not authorized');
      if (failure === 'outage') second.closed(1006, '');
      if (failure === 'invalid') second.dispatchEvent(new MessageEvent('message', { data: new Blob(['invalid']) }));
      if (failure === 'bad-ready') second.message({ type: 'ready', schemaVersion: 999, mode: 'push' });
      if (failure === 'handshake') await vi.advanceTimersByTimeAsync(10_000);
      expect(f.latest()).toEqual({ status: failure === 'denial' ? 'scope-lost' : 'unavailable', vehicles: [] });
      expect(f.sockets).toHaveLength(2);
      if (failure === 'denial') {
        await vi.advanceTimersByTimeAsync(30_000);
        expect(f.sockets).toHaveLength(2);
        expect(f.sub.closed).toBe(true);
      }
    } finally { f.sub.unsubscribe(); }
  });
  it('clears on missing credential and does not open any new socket', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready(); f.sockets[0]!.message(routeFrame);
      f.token.mockReturnValue(null); f.sockets[0]!.closed();
      await vi.advanceTimersByTimeAsync(0);
      expect(f.latest()).toEqual({ status: 'scope-lost', vehicles: [] });
      expect(f.sockets).toHaveLength(1);
      expect(f.sub.closed).toBe(true);
    } finally { f.sub.unsubscribe(); }
  });
  it('bounds slow credential acquisition to the renewal grace, and scope teardown cancels it', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready(); f.sockets[0]!.message(routeFrame);
      let resolve!: (value: string) => void;
      f.token.mockImplementation(() => new Promise(r => { resolve = r; })); f.sockets[0]!.closed();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(f.latest()).toEqual({ status: 'unavailable', vehicles: [] });
      expect(f.sockets).toHaveLength(1);
      f.sub.unsubscribe(); resolve('new-token'); await vi.advanceTimersByTimeAsync(0);
      expect(f.sockets).toHaveLength(1);
      expect(f.token).toHaveBeenCalledTimes(2);
    } finally { f.sub.unsubscribe(); }
  });
  it('retains no estimates and drops old measured rows on substantial nearby center change', async () => {
    const centers = new ReplaySubject<{ latitude: number; longitude: number }>(1);
    centers.next({ latitude: 10.32, longitude: 123.93 });
    const f = fixture(centers);
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      const estimated = { ...measured, jeepneyId: '10000000-0000-0000-0000-000000000003', tier: 'estimated', distanceMeters: 4000 };
      f.sockets[0]!.message({ ...routeFrame, vehicles: [measured, estimated] });
      f.sockets[0]!.closed();
      expect(f.latest()).toEqual({ status: 'reconnecting', vehicles: [measured] });
      await vi.advanceTimersByTimeAsync(0);
      centers.next({ latitude: 10.34, longitude: 123.95 });
      expect(f.latest()).toEqual({ status: 'unavailable', vehicles: [] });
    } finally { f.sub.unsubscribe(); }
  });
  it('derives a monotonic measured-speed deadline from actual fix age, not any wire prediction field', async () => {
    const f = fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      const measured = {...noCenter, predictionUntilMs: 999999, position:{...noCenter.position,speedKph:36,
        fixTime:new Date(Date.parse(now)-4000).toISOString()}};
      f.sockets[0]!.message({...routeFrame,vehicles:[measured]});
      expect(f.latest()?.vehicles[0]?.predictionUntilMs).toBe(5000);
      expect(f.latest()?.vehicles[0]?.position).toEqual(measured.position);
      f.sockets[0]!.closed();
      expect(f.latest()?.status).toBe('reconnecting');
      expect(f.latest()?.vehicles[0]?.predictionUntilMs).toBeUndefined();
    } finally {f.sub.unsubscribe();}
  });
  it('removes a route position exactly at its original conservative authorization deadline',async()=>{
    const f=fixture();
    try {
      await vi.advanceTimersByTimeAsync(0); f.sockets[0]!.ready();
      const short={...noCenter,availableUntil:new Date(Date.parse(now)+3400).toISOString(),position:{...noCenter.position,speedKph:12}};
      f.sockets[0]!.message({...routeFrame,vehicles:[short]});
      expect(f.latest()?.vehicles[0]?.predictionUntilMs).toBe(2400);
      await vi.advanceTimersByTimeAsync(2399);
      expect(f.latest()?.vehicles).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.latest()).toEqual({status:'available',vehicles:[]});
      expect(f.token).toHaveBeenCalledTimes(1);
      expect(f.sockets).toHaveLength(1);
    } finally {f.sub.unsubscribe();}
  });

  it('keeps direction-only planned reauthentication behavior unchanged', async () => {
    vi.useFakeTimers();
    const first = new RenewalSocket(), second = new RenewalSocket();
    const connect = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const views: AdaptiveTrackingView[] = [];
    const sub = adaptiveTrackingView({ endpoint: 'wss://app.example/api/ws', apiBase:'https://app.example/api', pageUrl:'https://app.example',
      token: () => 'fixture', connect }, id).subscribe(view => views.push(view));
    try {
      await vi.advanceTimersByTimeAsync(0); first.ready(); first.message({ ...frame, vehicles: [noCenter], centerVersion: 0 });
      first.closed();
      expect(views.at(-1)).toEqual({ status: 'unavailable', vehicles: [] });
      expect(connect).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(connect).toHaveBeenCalledTimes(2);
    } finally { sub.unsubscribe(); }
  });
});
