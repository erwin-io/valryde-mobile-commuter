import { DestroyRef, NgZone, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { AbstractControl, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';

// Client-side checks mirror the Agent A request schemas; the server remains the authority.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks the trimmed value: phone keyboards and autofill often add a trailing space. */
function emailShape(control: AbstractControl): ValidationErrors | null {
  const value = String(control.value ?? '').trim();
  return !value || (value.length <= 254 && EMAIL_PATTERN.test(value)) ? null : { email: true };
}

const trimmedRequired: ValidatorFn = (control) =>
  String(control.value ?? '').trim() ? null : { required: true };

export const emailValidators = [trimmedRequired, emailShape];
// JSON Schema counts Unicode code points, not UTF-16 code units. Never normalize passwords.
const passwordLength: ValidatorFn = (control) => {
  const actualLength = Array.from(String(control.value ?? '')).length;
  if (!actualLength) return null; // required handles empty input.
  if (actualLength < 8) return { minlength: { requiredLength: 8, actualLength } };
  if (actualLength > 128) return { maxlength: { requiredLength: 128, actualLength } };
  return null;
};
export const passwordValidators = [Validators.required, passwordLength];
export const displayNameValidators = [trimmedRequired, Validators.maxLength(120)];

export const EMAIL_ERROR = 'Enter a valid email address.';
export const PASSWORD_ERROR = 'Use 8 to 128 characters.';

/** Group validator: `confirm` must equal `field`. */
export function matching(field: string, confirm: string): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null =>
    group.get(field)?.value === group.get(confirm)?.value ? null : { mismatch: true };
}

/** Emailed challenge tokens are 20–512 characters (Agent A contract); anything else is a damaged link. */
export function isPlausibleToken(token: string | undefined | null): token is string {
  return typeof token === 'string' && token.length >= 20 && token.length <= 512;
}

/**
 * One-time email challenges necessarily arrive in a query string. Remove that query immediately
 * after Angular has captured the token so it is not retained in browser history or copied URLs.
 */
export function scrubChallengeQuery(location: Location): void {
  location.replaceState(location.path().split('?')[0]);
}

/** Trimmed string values; passwords are left untouched. */
export function trimmed(value: string): string {
  return value.trim();
}

/** UX-only resend throttle. The server still enforces its own rate limit and eligibility. */
export function createResendCooldown(seconds = 60) {
  const remaining = signal(0);
  const zone = inject(NgZone);
  let timer: ReturnType<typeof setInterval> | undefined;
  let deadline = 0;
  const stopTimer = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const reset = () => {
    stopTimer();
    remaining.set(0);
  };
  inject(DestroyRef).onDestroy(stopTimer);

  function tick(): void {
    remaining.set(Math.max(0, Math.ceil((deadline - Date.now()) / 1_000)));
    if (!remaining()) stopTimer();
  }

  return {
    remaining: remaining.asReadonly(),
    start: () => {
      stopTimer();
      deadline = Date.now() + seconds * 1_000;
      tick();
      zone.runOutsideAngular(() => {
        timer = setInterval(() => zone.run(tick), 500);
      });
    },
    reset,
  };
}
