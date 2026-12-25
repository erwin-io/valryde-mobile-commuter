import { sheetControlsLayout } from './sheet-controls-layout';

describe('sheetControlsLayout', () => {
  it('tracks every intermediate sheet top without a settled breakpoint', () => {
    expect(sheetControlsLayout(480, 64, 0)).toEqual({ top: 368, compact: false });
    expect(sheetControlsLayout(450, 64, 0)).toEqual({ top: 338, compact: false });
    expect(sheetControlsLayout(400, 64, 20)).toEqual({ top: 268, compact: false });
  });
  it('switches to one row when space is limited, then hides rather than obscuring search', () => {
    expect(sheetControlsLayout(160, 64, 0)).toEqual({ top: 102, compact: true });
    expect(sheetControlsLayout(129, 64, 0)).toBeNull();
    expect(sheetControlsLayout(40, 64, 0)).toBeNull();
  });
});
