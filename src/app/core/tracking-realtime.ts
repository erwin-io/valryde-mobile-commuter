export type RealtimeReason = 'fallback' | 'ready' | 'changed';

interface TrackingRealtimeOptions {
  apiBase: string;
  pageUrl: string;
  token: () => string | null;
  reconcile: (reason: RealtimeReason, signal: AbortSignal) => Promise<void>;
  connect?: (url: string) => WebSocket;
  random?: () => number;
}

export function trackingSocketUrl(apiBase: string, pageUrl: string): string {
  const url = new URL(apiBase, pageUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Tracking WebSocket requires a configured HTTPS API origin');
  }
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = url.pathname.replace(/\/$/, '') + '/ws';
  return url.toString();
}

/** Socket notifications invalidate local state; only the authorized REST adapter supplies data. */
export class TrackingRealtime {
  private active = false;
  private socket?: WebSocket;
  private socketTimer?: ReturnType<typeof setTimeout>;
  private reconnect?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private debounce?: ReturnType<typeof setTimeout>;
  private controller?: AbortController;
  private queued?: RealtimeReason;
  private attempts = 0;

  private readonly options: TrackingRealtimeOptions;

  constructor(options: TrackingRealtimeOptions) { this.options = options; }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.request('fallback');
    this.poll = setInterval(() => this.request('fallback'), 15_000);
    this.open();
  }

  stop(): void {
    this.active = false;
    clearTimeout(this.socketTimer);
    clearTimeout(this.reconnect);
    clearTimeout(this.debounce);
    clearInterval(this.poll);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.controller?.abort();
    this.controller = undefined;
    this.debounce = undefined;
    this.queued = undefined;
    this.attempts = 0;
  }

  private open(): void {
    if (!this.active) return;
    const token = this.options.token();
    if (!token) { this.retry(); return; }
    let socket: WebSocket;
    try {
      const connect = this.options.connect ?? ((url: string) => new WebSocket(url));
      socket = connect(trackingSocketUrl(this.options.apiBase, this.options.pageUrl));
    } catch { this.retry(); return; }
    this.socket = socket;
    let ready = false;
    let push = false;
    const fail = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      clearTimeout(this.socketTimer);
      socket.close();
      this.retry();
    };
    this.socketTimer = setTimeout(fail, 10_000);
    socket.addEventListener('open', () => {
      if (this.socket !== socket || this.options.token() !== token) { fail(); return; }
      try { socket.send(JSON.stringify({ type: 'authenticate', token })); } catch { fail(); }
    });
    socket.addEventListener('message', (message) => {
      if (this.socket !== socket || typeof message.data !== 'string' || message.data.length > 512) return;
      if (this.options.token() !== token) { fail(); return; }
      let frame: unknown;
      try { frame = JSON.parse(message.data) as unknown; } catch { return; }
      if (typeof frame !== 'object' || frame === null || !('schemaVersion' in frame) ||
          frame.schemaVersion !== 1 || !('type' in frame)) return;
      if (!ready && frame.type === 'ready' && 'mode' in frame &&
          (frame.mode === 'push' || frame.mode === 'poll')) {
        ready = true;
        push = frame.mode === 'push';
        this.attempts = 0;
        clearTimeout(this.socketTimer);
        this.request('ready');
      } else if (ready && push && frame.type === 'tracking-changed') { this.request('changed'); }
    });
    socket.addEventListener('close', fail);
    socket.addEventListener('error', fail);
  }

  private retry(): void {
    if (!this.active) return;
    clearTimeout(this.reconnect);
    const jitter = (this.options.random ?? Math.random)();
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(5, this.attempts++));
    this.reconnect = setTimeout(() => this.open(), delay * (0.75 + jitter * 0.5));
  }

  private request(reason: RealtimeReason): void {
    if (!this.active || !this.options.token()) return;
    this.queued = reason;
    if (this.controller || this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      const next = this.queued;
      this.queued = undefined;
      if (!next || !this.active || !this.options.token()) return;
      const controller = new AbortController();
      this.controller = controller;
      void Promise.resolve().then(() => this.options.reconcile(next, controller.signal))
        .catch(() => { /* REST adapter owns its error/stale presentation. */ })
        .finally(() => {
          if (this.controller !== controller) return;
          this.controller = undefined;
          if (this.queued) this.request(this.queued);
        });
    }, 750);
  }
}
