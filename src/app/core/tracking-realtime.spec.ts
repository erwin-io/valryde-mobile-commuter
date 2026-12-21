import { afterEach, describe, expect, it, vi } from 'vitest';

import { TrackingRealtime, trackingSocketUrl } from './tracking-realtime';

class TestSocket extends EventTarget {
  readonly send = vi.fn<(value: string) => void>();
  readonly close = vi.fn<() => void>();
  message(data: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
  }
}

describe('native tracking realtime', () => {
  afterEach(() => vi.useRealTimers());

  it('uses HTTPS/WSS without query credentials and permits local HTTP only on loopback', () => {
    expect(trackingSocketUrl('/api', 'https://example.com')).toBe('wss://example.com/api/ws');
    expect(trackingSocketUrl('http://127.0.0.1:3000/api', 'https://example.com')).toBe('ws://127.0.0.1:3000/api/ws');
    expect(() => trackingSocketUrl('https://example.com/api?token=x', 'https://example.com')).toThrow();
    expect(() => trackingSocketUrl('http://example.com/api', 'https://example.com')).toThrow();
  });

  it('authenticates in the first frame, reconciles after ready and falls back after disconnect', async () => {
    vi.useFakeTimers();
    const socket = new TestSocket();
    const reconcile = vi.fn(async () => {});
    const connect = vi.fn(() => socket as unknown as WebSocket);
    const transport = new TrackingRealtime({
      apiBase: '/api', pageUrl: 'https://example.com', token: () => 'fixture-token',
      reconcile, connect, random: () => 0.5,
    });
    transport.start();
    socket.dispatchEvent(new Event('open'));
    expect(connect).toHaveBeenCalledWith('wss://example.com/api/ws');
    expect(socket.send).toHaveBeenCalledWith('{"type":"authenticate","token":"fixture-token"}');
    socket.message({ type: 'tracking-changed', schemaVersion: 1 });
    socket.message({ type: 'ready', schemaVersion: 1, mode: 'push' });
    await vi.advanceTimersByTimeAsync(750);
    expect(reconcile.mock.calls).toHaveLength(1);
    socket.message({ type: 'tracking-changed', schemaVersion: 1 });
    socket.message({ type: 'tracking-changed', schemaVersion: 1 });
    await vi.advanceTimersByTimeAsync(750);
    expect(reconcile.mock.calls).toHaveLength(2);
    socket.dispatchEvent(new Event('close'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reconcile.mock.calls).toHaveLength(3);
    transport.stop();
  });
});
