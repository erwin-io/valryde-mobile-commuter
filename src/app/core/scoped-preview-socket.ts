import { EMPTY, Observable } from 'rxjs';
import type { TrackingScope } from './scoped-mobile-tracking';
export interface ScopedPreviewSocket {
  endpoint?: string;
  /** Explicit build-time allowlist entry for a separately deployed preview gateway. */
  trustedPreviewOrigin?: string;
  apiBase: string;
  pageUrl: string;
  token: () => string | null | Promise<string | null>;
  connect?: (url: string) => WebSocket;
}

export function previewSocket(candidate: ScopedPreviewSocket | undefined, kind: TrackingScope, id: string): Observable<void> {
  if (!candidate?.endpoint) return EMPTY;
  const options = candidate;
  let endpoint: URL;
  try {
    endpoint = new URL(candidate.endpoint);
    const api = new URL(candidate.apiBase, candidate.pageUrl);
    const trusted = candidate.trustedPreviewOrigin ? new URL(candidate.trustedPreviewOrigin) : undefined;
    const separatelyTrusted = trusted?.protocol === 'wss:' && trusted.origin === endpoint.origin &&
      trusted.pathname === '/' && !trusted.username && !trusted.password && !trusted.search && !trusted.hash;
    if (api.protocol !== 'https:' || endpoint.protocol !== 'wss:' ||
        (endpoint.host !== api.host && !separatelyTrusted) ||
        endpoint.pathname !== api.pathname.replace(/\/$/, '') + '/ws' ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return EMPTY;
  } catch { return EMPTY; }
  return new Observable<void>(subscriber => {
    let sock: WebSocket | undefined;
    let connectionTimer: ReturnType<typeof setTimeout>;
    let retryTimer: ReturnType<typeof setTimeout>;
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const hint = () => {
      if (noticeTimer) return;
      noticeTimer = setTimeout(() => { noticeTimer = undefined; subscriber.next(); }, 400);
    };
    const retry = () => {
      if (subscriber.closed) return;
      const against = Math.min(30_000, 1000 * 2 ** Math.min(5, attempt++));
      retryTimer = setTimeout(connect, against * (0.75 + Math.random() * 0.5));
    };
    function connect(): void {
      void Promise.resolve().then(() => options.token()).then(token => {
        if (subscriber.closed || !token) return;
        const socket = (options.connect ?? ((url: string) => new WebSocket(url)))(endpoint.toString());
        sock = socket;
        let ready = false;
        let push = false;
        const close = (event?: Event) => {
          if (sock !== socket) return;
          sock = undefined;
          clearTimeout(connectionTimer);
          socket.close();
          if (event && 'code' in event && event.code === 1008 &&
              (!('reason' in event) || event.reason !== 'Reauthenticate')) return;
          retry();
        };
        connectionTimer = setTimeout(close, 10_000);
        socket.addEventListener('open', () => {
          if (sock !== socket || subscriber.closed) return;
          try { socket.send(JSON.stringify({ type: 'authenticate', token, scope: { kind, id } })); }
          catch { close(); }
        });
        socket.addEventListener('message', (event) => {
          if (sock !== socket || subscriber.closed || typeof event.data !== 'string' || event.data.length > 512) return;
          let parsed: unknown;
          try { parsed = JSON.parse(event.data) as unknown; } catch { return; }
          if (parsed === null || typeof parsed !== 'object' || !('schemaVersion' in parsed) ||
              parsed.schemaVersion !== 1 || !('type' in parsed)) return;
          if (!ready && parsed.type === 'ready' && 'mode' in parsed &&
              (parsed.mode === 'push' || parsed.mode === 'poll')) {
            ready = true;
            push = parsed.mode === 'push';
            attempt = 0;
            clearTimeout(connectionTimer);
            hint();
          } else if (ready && push && parsed.type === 'tracking-changed') { hint(); }
        });
        socket.addEventListener('close', close);
        socket.addEventListener('error', () => close());
      }).catch(retry);
    }
    connect();
    return () => {
      clearTimeout(connectionTimer);
      clearTimeout(retryTimer);
      clearTimeout(noticeTimer);
      const socket = sock;
      sock = undefined;
      socket?.close();
    };
  });
}
