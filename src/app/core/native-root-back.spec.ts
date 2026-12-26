import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { ActionSheetController } from '@ionic/angular/action-sheet-controller';
import { AlertController } from '@ionic/angular/alert-controller';
import { LoadingController } from '@ionic/angular/loading-controller';
import { ModalController } from '@ionic/angular/modal-controller';
import { Platform } from '@ionic/angular/platform';
import { PopoverController } from '@ionic/angular/popover-controller';
import { SessionService, type SessionStatus } from './auth/session.service';
import { NativeRootBack, mainScreenPath } from './native-root-back';

vi.mock('@capacitor/app', () => ({ App: { exitApp: vi.fn(async () => undefined) } }));

describe('Android root Back actions', () => {
  let native: boolean;
  let os: string;
  beforeEach(() => {
    native = true; os = 'android';
    vi.spyOn(Capacitor, 'isNativePlatform').mockImplementation(() => native);
    vi.spyOn(Capacitor, 'getPlatform').mockImplementation(() => os);
    vi.clearAllMocks();
  });
  afterEach(() => vi.restoreAllMocks());

  const setup = (signedIn = true, url = '/tabs/map') => {
    const status = signal<SessionStatus>(signedIn ? 'signed-in' : 'signed-out');
    const user = signal(signedIn ? { id: 'fixture-user' } : null);
    let generation = 1;
    const session = {
      status, user, sessionGeneration: () => generation,
      signOut: vi.fn(async () => { status.set('signed-out'); user.set(null); }),
    };
    let backHandler!: (next: () => void) => void;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((priority: number, handler: (next: () => void) => void) => {
      expect(priority).toBe(10);
      backHandler = handler;
      return { unsubscribe };
    });
    let finish!: (value: { role: string }) => void;
    const sheet = {
      present: vi.fn(async () => undefined),
      onDidDismiss: vi.fn(() => new Promise<{ role: string }>(resolve => { finish = resolve; })),
      dismiss: vi.fn(async () => true), remove: vi.fn(),
    };
    const sheets = {
      create: vi.fn<(options: unknown) => Promise<typeof sheet>>(async () => sheet),
      getTop: vi.fn<() => Promise<unknown>>(async () => undefined),
    };
    const modal = { getTop: vi.fn<() => Promise<unknown>>(async () => undefined) };
    const alert = { getTop: vi.fn<() => Promise<unknown>>(async () => undefined) };
    const popover = { getTop: vi.fn<() => Promise<unknown>>(async () => undefined) };
    const loading = { getTop: vi.fn<() => Promise<unknown>>(async () => undefined) };
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: Platform, useValue: { backButton: { subscribeWithPriority: subscribe } } },
      { provide: SessionService, useValue: session },
      { provide: ActionSheetController, useValue: sheets },
      { provide: ModalController, useValue: modal },
      { provide: AlertController, useValue: alert },
      { provide: LoadingController, useValue: loading },
      { provide: PopoverController, useValue: popover },
    ] });
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockImplementation(() => url);
    const service = TestBed.inject(NativeRootBack);
    const next = vi.fn();
    const buttons = () => (sheets.create.mock.calls.at(-1)?.[0] as { buttons: { text: string; role: string }[] })?.buttons.map(b => b.text);
    const press = async () => { backHandler(next); await new Promise(resolve => setTimeout(resolve)); };
    const waitSheet = () => vi.waitFor(() => expect(sheet.present).toHaveBeenCalled());
    const close = async (role = 'cancel') => {
      await vi.waitFor(() => expect(finish).toBeDefined());
      finish({ role });
      await new Promise(resolve => setTimeout(resolve));
    };
    return { service, session, sheets, modal, alert, loading, popover, sheet, next, subscribe, unsubscribe,
      press, waitSheet, close, buttons, go: (path: string) => {url = path;}, replaceSession: () => {generation++;} };
  };

  it('recognizes only exact main pages (query and fragment are not subpages)', () => {
    for (const p of ['map','routes','favorites','account'])
      expect(mainScreenPath('/tabs/' + p + '?fixture=1#frag')).toBe('/tabs/' + p);
    for (const p of ['/welcome','/tabs/account/sign-in','/tabs/account/register','/auth/reset-password','/tabs/account/change-email','/tabs/map/future','/tabs/map-long','/native-email/reset/test'])
      expect(mainScreenPath(p)).toBeNull();
  });

  it('does not install a handler on web or iOS and starts once only on Android', () => {
    const {service,subscribe} = setup();
    native = false; service.start();
    expect(subscribe).not.toHaveBeenCalled();
    native = true; os = 'ios'; service.start();
    expect(subscribe).not.toHaveBeenCalled();
    os = 'android'; service.start(); service.start();
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it.each(['/tabs/map','/tabs/routes','/tabs/favorites','/tabs/account'])(
    'prompts on the signed-in main screen %s', async url => {
      const t = setup(true,url); t.service.start(); await t.press(); await t.waitSheet();
      expect(t.buttons()).toEqual(['Logout','Close app','Cancel']);
      await t.close('cancel');
      expect(t.next).not.toHaveBeenCalled();
      expect(t.session.signOut).not.toHaveBeenCalled();
      expect(App.exitApp).not.toHaveBeenCalled();
    });

  it('omits Logout for guests and keeps guest state when closing', async () => {
    const t = setup(false,'/tabs/favorites');
    t.service.start(); await t.press(); await t.waitSheet();
    expect(t.buttons()).toEqual(['Close app','Cancel']);
    await t.close('destructive');
    expect(App.exitApp).toHaveBeenCalledOnce();
    expect(t.session.signOut).not.toHaveBeenCalled();
  });

  it('Close app preserves a signed-in session', async () => {
    const t = setup();
    t.service.start(); await t.press(); await t.waitSheet(); await t.close('destructive');
    expect(App.exitApp).toHaveBeenCalledOnce();
    expect(t.session.signOut).not.toHaveBeenCalled();
    expect(t.session.status()).toBe('signed-in');
  });

  it('Logout calls the same canonical session method, without closing', async () => {
    const t = setup();
    t.service.start(); await t.press(); await t.waitSheet(); await t.close('logout');
    expect(t.session.signOut).toHaveBeenCalledOnce();
    expect(App.exitApp).not.toHaveBeenCalled();
  });

  it('a stale Logout confirmation cannot sign out a newer account generation', async () => {
    const t = setup();
    t.service.start(); await t.press(); await t.waitSheet(); t.replaceSession();
    await t.close('logout');
    expect(t.session.signOut).not.toHaveBeenCalled();
  });

  it('root Back can open over the persistent map sheet but first clears nested map context', async () => {
    const t = setup();
    const nativeMapSheet = document.createElement('ion-modal');
    nativeMapSheet.classList.add('map-sheet');
    t.modal.getTop.mockResolvedValue(nativeMapSheet);
    const mapContext = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const unregister = t.service.registerMapContext(mapContext);
    t.service.start(); await t.press();
    expect(mapContext).toHaveBeenCalledOnce();
    expect(t.sheets.create).not.toHaveBeenCalled();
    await t.press(); await t.waitSheet(); await t.close();
    expect(t.sheets.create).toHaveBeenCalledOnce();
    unregister();
  });

  it('keeps a temporary overlay or transition route from opening the exit menu', async () => {
    const t = setup(true,'/tabs/routes');
    t.modal.getTop.mockResolvedValue(document.createElement('ion-modal')); t.service.start();
    await t.press();
    expect(t.sheets.create).not.toHaveBeenCalled();
    t.modal.getTop.mockResolvedValue(undefined);
    t.alert.getTop.mockResolvedValue(document.createElement('ion-alert'));
    await t.press();
    expect(t.sheets.create).not.toHaveBeenCalled();
    t.alert.getTop.mockResolvedValue(undefined);
    t.go('/tabs/map?route=fixture-deep-link');
    await t.press(); expect(t.sheets.create).not.toHaveBeenCalled();
  });

  it('passes nested pages to Ionic navigation without showing a root sheet', async () => {
    const t = setup(true,'/tabs/account/sign-in');
    t.service.start();
    for (const url of ['/tabs/account/sign-in','/tabs/account/change-password','/welcome','/native-email/reset/test']) {
      t.go(url); await t.press();
    }
    expect(t.next).toHaveBeenCalledTimes(4);
    expect(t.sheets.create).not.toHaveBeenCalled();
  });

  it('guards repeated Back while an action sheet is being created or presented, then permits reopening', async () => {
    const t = setup();
    let finishCreate!: (value: typeof t.sheet) => void;
    t.sheets.create.mockImplementationOnce(() => new Promise(resolve => {finishCreate = resolve;}));
    t.service.start(); await t.press();
    await vi.waitFor(() => expect(finishCreate).toBeDefined());
    await t.press(); expect(t.sheets.create).toHaveBeenCalledOnce();
    finishCreate(t.sheet); await t.waitSheet();
    await t.press(); expect(t.sheets.create).toHaveBeenCalledOnce();
    await t.close();
    await t.press(); expect(t.sheets.create).toHaveBeenCalledTimes(2);
    await t.close();
  });

  it('removes an unpresented sheet if navigation changes while it is created', async () => {
    const t = setup();
    let finishCreate!: (value: typeof t.sheet) => void;
    t.sheets.create.mockImplementationOnce(() => new Promise(resolve => {finishCreate = resolve;}));
    t.sheet.dismiss.mockResolvedValueOnce(false);
    t.service.start(); await t.press();
    await vi.waitFor(() => expect(finishCreate).toBeDefined());
    t.go('/tabs/account/sign-in'); finishCreate(t.sheet);
    await vi.waitFor(() => expect(t.sheet.remove).toHaveBeenCalled());
    expect(t.sheet.present).not.toHaveBeenCalled();
  });

  it('cleans up a failed presentation and lets the user retry safely', async () => {
    const t = setup();
    t.sheet.present.mockRejectedValueOnce(Error('fixture presentation failed'));
    t.sheet.dismiss.mockRejectedValueOnce(Error('fixture dismiss failed'));
    t.service.start(); await t.press(); await vi.waitFor(() => expect(t.sheet.remove).toHaveBeenCalled());
    expect(t.session.signOut).not.toHaveBeenCalled();
    await t.press(); expect(t.sheets.create).toHaveBeenCalledTimes(2);
    await t.close();
  });
});
