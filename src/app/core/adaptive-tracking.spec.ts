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
