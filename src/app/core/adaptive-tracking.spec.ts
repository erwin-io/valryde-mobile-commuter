import { decodeAdaptive, adaptiveTracking, applyAdaptiveDelta } from './adaptive-tracking';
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
