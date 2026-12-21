import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewSocket } from './scoped-preview-socket';

class Socket extends EventTarget {
  readonly send = vi.fn<(data: string) => void>();
  readonly close = vi.fn<() => void>();
}
const id = 'b1111111-1111-4111-8111-111111111111';
const cfg = { endpoint: 'wss://preview.example/api/ws', apiBase: '/api', pageUrl: 'https://preview.example/home' };
function policyClose() {
  return Object.assign(new Event('close'), { code: 1008 });
}

describe('scoped preview socket', () => {
  afterEach(() => vi.useRealTimers());
  it('does not request a token for absent, wrong-origin, or credential-bearing endpoints', () => {
    const token = vi.fn(() => 'secret');
    for (const endpoint of [undefined, 'ws://preview.example/api/ws', 'wss://other.example/api/ws', 'wss://preview.example/api/ws?token=x']) {
      const sub = previewSocket({ ...cfg, endpoint, token }, 'fleet-group', id).subscribe();
      expect(sub.closed).toBe(true);
    }
    expect(token).not.toHaveBeenCalled();
  });
  it('authenticates the exact scope and coalesces hints, stopping on policy denial', async () => {
    vi.useFakeTimers();
    const socket = new Socket(), hint = vi.fn<() => void>();
    const connect = vi.fn(() => socket as unknown as WebSocket);
    const sub = previewSocket({ ...cfg, token: () => 'fixture', connect }, 'route-direction', id).subscribe(hint);
    await vi.advanceTimersByTimeAsync(0);
    socket.dispatchEvent(new Event('open'));
    expect(connect).toHaveBeenCalledWith(cfg.endpoint);
    expect(JSON.parse(socket.send.mock.calls[0]![0])).toEqual({ type: 'authenticate', token: 'fixture', scope: { kind:'route-direction', id } });
    for (const data of ['{"type":"ready","mode":"push","schemaVersion":1}', '{"type":"tracking-changed","schemaVersion":1}']) {
      socket.dispatchEvent(new MessageEvent('message', { data }));
    }
    await vi.advanceTimersByTimeAsync(400);
    expect(hint).toHaveBeenCalledTimes(1);
    socket.dispatchEvent(policyClose());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(1);
    sub.unsubscribe();
  });
  it('never opens an old scope after token acquisition completes late', async () => {
    let release: (value: string) => void = () => {};
    const token = () => new Promise<string>(resolve => { release = resolve; });
    const connect = vi.fn(() => new Socket() as unknown as WebSocket);
    const sub = previewSocket({ ...cfg, token, connect }, 'fleet-group', id).subscribe();
    await Promise.resolve();
    sub.unsubscribe();
    release('old-session-token');
    await Promise.resolve();
    await Promise.resolve();
    expect(connect).not.toHaveBeenCalled();
  });
});
