import { TestBed } from '@angular/core/testing';
import { RouteBadgeComponent } from './route-badge.component';

describe('RouteBadgeComponent', () => {
  it('preserves the registered fill and updates the foreground when the route changes', () => {
    const fixture = TestBed.createComponent(RouteBadgeComponent);
    fixture.componentRef.setInput('code', '01K');
    fixture.componentRef.setInput('color', '#FF0000');
    fixture.detectChanges();
    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.textContent).toBe('01K');
    expect(badge.style.backgroundColor).toBe('rgb(255, 0, 0)');
    expect(badge.style.color).toBe('rgb(0, 0, 0)');

    fixture.componentRef.setInput('code', '04L');
    fixture.componentRef.setInput('color', '#D32F2F');
    fixture.detectChanges();
    expect(badge.textContent).toBe('04L');
    expect(badge.style.backgroundColor).toBe('rgb(211, 47, 47)');
    expect(badge.style.color).toBe('rgb(255, 255, 255)');

    fixture.componentRef.setInput('color', 'malformed');
    fixture.detectChanges();
    expect(badge.style.backgroundColor).toBe('rgb(94, 107, 101)');
    expect(badge.style.color).toBe('rgb(255, 255, 255)');
    expect(badge.textContent).toBe('04L');
  });
});
