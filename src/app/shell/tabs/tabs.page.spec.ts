import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { TabsPage } from './tabs.page';

describe('TabsPage task navigation', () => {
  function render(url: string) {
    const events = new Subject<NavigationEnd>();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'url', 'get').mockReturnValue(url);
    vi.spyOn(router, 'events', 'get').mockReturnValue(events.asObservable());
    const fixture = TestBed.createComponent(TabsPage);
    fixture.detectChanges();
    const bar = fixture.nativeElement.querySelector('ion-tab-bar') as HTMLElement;
    const go = (next: string) => {
      events.next(new NavigationEnd(1, next, next));
      fixture.detectChanges();
    };
    return { bar, go, fixture };
  }

  it('keeps the same native tab bar mounted across every account task and return to the account root', () => {
    const { bar, go, fixture } = render('/tabs/account');
    expect(bar.style.display).toBe('');
    for (const task of ['sign-in', 'register', 'forgot-password', 'resend-verification', 'change-email', 'change-password']) {
      go('/tabs/account/' + task + '?fixture=1#section');
      expect(bar.style.display).toBe('none');
      expect(fixture.nativeElement.querySelector('ion-tab-bar')).toBe(bar);
      go('/tabs/account');
      expect(bar.style.display).toBe('');
    }
  });

  it('hides the bar on a direct account task then restores it for all top-level tabs', () => {
    const { bar, go } = render('/tabs/account/sign-in?fixture=1');
    expect(bar.style.display).toBe('none');
    for (const page of ['map', 'routes', 'favorites', 'account']) {
      go('/tabs/' + page + '?fixture=account/sign-in');
      expect(bar.style.display).toBe('');
    }
  });
});
