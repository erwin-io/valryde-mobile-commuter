import { Injectable, NgZone, inject } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { APP_CONFIG } from '../app-config';

const origin = 'https://valryde-api.vercel.app';
const paths = {
  '/auth/verify-email': ['verify-email', '/native-email/verify'],
  '/auth/reset-password': ['reset-password', '/native-email/reset'],
  '/account/confirm-email-change': ['confirm-email-change', '/native-email/confirm'],
} as const;
type Kind = (typeof paths)[keyof typeof paths][0];
type Challenge = { kind: Kind; route: string; token: string };
type Receiver = {
  addListener: (name: 'appUrlOpen', handler: (event: { url: string }) => void) => Promise<unknown>;
  getLaunchUrl: () => Promise<{ url: string } | undefined>;
};

/** Strictly canonical HTTPS links with one base64url challenge; no encoded paths, userinfo,
 * query parameters, additional fragment components, alternate hosts, ports, whitespace or normalization tricks. */
export function parseNativeEmailLink(raw: string): Challenge | undefined {
  if (raw.length > 1024) return;
  const match =
    /^https:\/\/valryde-api\.vercel\.app(\/auth\/verify-email|\/auth\/reset-password|\/account\/confirm-email-change)#token=([A-Za-z0-9_-]{20,512})$/.exec(
      raw,
    );
  if (!match || match[0] !== raw) return;
  const path = match[1] as keyof typeof paths;
  const parsed = new URL(raw);
  if (parsed.origin !== origin || parsed.pathname !== path || parsed.search !== '') return;
  const [kind, route] = paths[path];
  return { kind, route, token: match[2] };
}

/** Install live listener first. A warm link received while launch URL is being fetched wins. */
export async function attachNativeEmailReceiver(
  receiver: Receiver,
  accept: (url: string) => void,
  coldAllowed: () => boolean = () => true,
): Promise<void> {
  let warm = false;
  await receiver.addListener('appUrlOpen', ({ url }) => {
    warm = true;
    accept(url);
  });
  const launch = await receiver.getLaunchUrl();
  if (!warm && launch?.url && coldAllowed()) accept(launch.url);
}

@Injectable({ providedIn: 'root' })
export class NativeEmailLinks {
  private readonly config = inject(APP_CONFIG, { optional: true });
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private started = false;
  private sequence = 0;
  private pending?: { attempt: string; challenge: Challenge };
  private last?: { raw: string; timestamp: number };

  async start(): Promise<void> {
    if (
      this.started ||
      this.config?.verifiedNativeEmailLinks !== true ||
      Capacitor.getPlatform() !== 'android' ||
      !Capacitor.isNativePlatform() ||
      !Capacitor.isPluginAvailable('App')
    )
      return;
    this.started = true;
    let coldAllowed = true;
    const navigation = this.router.events.subscribe((event) => {
      if (event instanceof NavigationStart && this.router.navigated) coldAllowed = false;
    });
    try {
      const { App } = await import('@capacitor/app');
      await attachNativeEmailReceiver(
        App,
        (url) => {
          void this.zone.run(() => this.receive(url));
        },
        () => coldAllowed,
      );
    } catch {
      // Never include native error details; they may contain challenge URLs.
    } finally {
      navigation.unsubscribe();
    }
  }

  async receive(raw: string): Promise<void> {
    if (this.config?.verifiedNativeEmailLinks !== true) return;
    const challenge = parseNativeEmailLink(raw);
    if (!challenge) return;
    if (this.last?.raw === raw && Date.now() - this.last.timestamp < 2000) return;
    // Deduplicate close-delivery events, retaining no raw URL beyond a brief memory-only window.
    const last = { raw, timestamp: Date.now() };
    this.last = last;
    setTimeout(() => {
      if (this.last === last) this.last = undefined;
    }, 2000);
    const sequence = ++this.sequence;
    try {
      if (!this.router.navigated) {
        await firstValueFrom(
          this.router.events.pipe(
            filter((e) => e instanceof NavigationEnd),
            timeout({ first: 10000 }),
          ),
        );
      }
      if (sequence !== this.sequence) return;
      const attempt = crypto.randomUUID();
      this.pending = { attempt, challenge };
      // Component initialization can follow router completion; retain only a bounded handoff.
      setTimeout(() => {
        if (this.pending?.attempt === attempt) this.pending = undefined;
      }, 10000);
      const result = await this.router.navigateByUrl(challenge.route + '/' + attempt, {
        replaceUrl: true,
      });
      if (!result && this.pending?.attempt === attempt) this.pending = undefined;
    } catch {
      if (sequence === this.sequence) this.pending = undefined;
    }
  }

  /** One-time, path-bound handoff. Raw token never appears in navigation URL, state or history. */
  take(attempt: string, kind: Kind): string | undefined {
    if (
      this.config?.verifiedNativeEmailLinks !== true ||
      this.pending?.attempt !== attempt ||
      this.pending.challenge.kind !== kind
    )
      return;
    const token = this.pending.challenge.token;
    this.pending = undefined;
    return token;
  }
}
