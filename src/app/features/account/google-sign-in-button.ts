import { Component, input, output } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
@Component({
  selector: 'app-google-sign-in-button',
  imports: [IonButton, IonSpinner],
  template: ` <div class="or" aria-hidden="true"><span></span>or<span></span></div>
    <ion-button
      class="google-action"
      type="button"
      expand="block"
      fill="clear"
      aria-label="Sign in with Google"
      [disabled]="disabled()"
      (click)="selected.emit()"
    >
      @if (loading()) {
        <ion-spinner aria-hidden="true" name="crescent" /> Signing in with Google...
      } @else {
        <img src="google-signin-white.png" alt="" width="180" height="40" />
      }
    </ion-button>`,
  styles: `
    :host {
      display: block;
    }
    .or {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 16px 0 8px;
      color: var(--valryde-muted);
      font-size: 14px;
    }
    .or span {
      flex: 1;
      height: 1px;
      background: var(--valryde-border);
    }
    .google-action {
      min-height: 48px;
      margin: 0;
      --background: transparent;
      --color: var(--valryde-text);
      --box-shadow: none;
      --padding-start: 0;
      --padding-end: 0;
    }
    img {
      display: block;
      object-fit: contain;
      max-width: 100%;
    }
    ion-spinner {
      width: 18px;
      height: 18px;
      margin-inline-end: 8px;
    }
  `,
})
export class GoogleSignInButton {
  readonly disabled = input(false);
  readonly loading = input(false);
  readonly selected = output<void>();
}
