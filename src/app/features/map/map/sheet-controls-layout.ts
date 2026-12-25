/** Keep native map buttons above the moving Ionic sheet and below search. */
export function sheetControlsLayout(sheetTop: number, searchBottom: number, hostTop: number):
  { top: number; compact: boolean } | null {
  const bottom = sheetTop - 12;
  const available = bottom - searchBottom - 8;
  if (available < 46) return null;
  const compact = available < 100;
  return { top: bottom - (compact ? 46 : 100) - hostTop, compact };
}

/** Read the animated native sheet, not just its settled breakpoint. Only sample
 * during gestures, resize or animation; never cause a map refit on each frame. */
export function followSheetControls(sheet: HTMLElement, search: HTMLElement, controls: HTMLElement): () => void {
  let animation = 0;
  let until = 0;
  const update = (time: number) => {
    const wrapper = sheet.shadowRoot?.querySelector('[part="content"]');
    const rect = wrapper?.getBoundingClientRect();
    const parent = controls.parentElement?.getBoundingClientRect();
    if (rect && rect.height > 0 && parent) {
      const layout = sheetControlsLayout(rect.top, search.getBoundingClientRect().bottom, parent.top);
      controls.hidden = !layout;
      if (layout) {
        controls.classList.toggle('compact', layout.compact);
        controls.style.setProperty('--controls-top', `${Math.round(layout.top)}px`);
      }
    }
    animation = time < until && !document.hidden ? requestAnimationFrame(update) : 0;
  };
  const schedule = () => {
    until = performance.now() + 550;
    if (!animation) animation = requestAnimationFrame(update);
  };
  const events = ['ionModalWillPresent', 'ionModalDidPresent', 'ionBreakpointDidChange',
    'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'keydown'];
  for (const event of events) sheet.addEventListener(event, schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule, { passive: true });
  document.addEventListener('visibilitychange', schedule);
  schedule();
  return () => {
    cancelAnimationFrame(animation);
    for (const event of events) sheet.removeEventListener(event, schedule, true);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('visibilitychange', schedule);
  };
}
