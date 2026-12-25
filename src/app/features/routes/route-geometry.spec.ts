import { badgeTextColor, drawableCoordinates, FALLBACK_ROUTE_COLOR, routeColor } from './route-geometry';

describe('drawableCoordinates', () => {
  const line = (coordinates: unknown) => ({ type: 'LineString', coordinates }) as never;

  it('accepts a WGS84 LineString with at least two positions, in [lon, lat] order', () => {
    expect(
      drawableCoordinates(
        line([
          [123.86, 10.26],
          [123.9, 10.3],
        ]),
      ),
    ).toEqual([
      [123.86, 10.26],
      [123.9, 10.3],
    ]);
  });

  it('rejects missing, short, non-finite or out-of-range geometry instead of repairing it', () => {
    expect(drawableCoordinates(null)).toBeNull();
    expect(drawableCoordinates(line([[123.86, 10.26]]))).toBeNull();
    expect(drawableCoordinates(line([[123.86, 10.26], [Number.NaN, 10.3]]))).toBeNull();
    expect(drawableCoordinates(line([[123.86, 10.26], [10.3, 123.9]]))).toBeNull(); // lat > 90: swapped order
    expect(drawableCoordinates({ type: 'Point', coordinates: [1, 2] } as never)).toBeNull();
  });
});

describe('badgeTextColor', () => {
  it('uses white on dark route colors and black on light ones', () => {
    expect(badgeTextColor('#0B6E4F')).toBe('#FFFFFF');
    expect(badgeTextColor('#1E3A8A')).toBe('#FFFFFF');
    expect(badgeTextColor('#FFEB3B')).toBe('#000000');
    expect(badgeTextColor('#43A047')).toBe('#000000');
  });
});

describe('route badge contrast coverage', () => {
  it.each([
    ['#FF0000', '#000000'],  // 5.25:1 versus 4:1 white
    ['#D32F2F', '#FFFFFF'],
    ['#8B0000', '#FFFFFF'],
    ['#FF8C00', '#000000'],
    ['#00FF00', '#000000'],
    ['#0000FF', '#FFFFFF'],
    ['#FFFFFF', '#000000'],
    ['#000000', '#FFFFFF'],
    ['#1e3a8a', '#FFFFFF'],
    ['#757575', '#FFFFFF'],
    ['#767676', '#000000'],
  ])('selects a legible foreground for %s', (background, expected) => {
    expect(routeColor(background)).toBe(background);
    expect(badgeTextColor(background)).toBe(expected);
  });

  it.each([null, undefined, '', '#FFF', '#12345G', 'rgb(0 0 0)', 'red', 'transparent', 42])(
    'uses the same safe fallback for malformed color %s',
    (background) => {
      expect(routeColor(background)).toBe(FALLBACK_ROUTE_COLOR);
      expect(badgeTextColor(background)).toBe(badgeTextColor(FALLBACK_ROUTE_COLOR));
    },
  );

  it('maintains AA normal-text contrast across a representative RGB cube', () => {
    const luminance = (r: number, g: number, b: number) => {
      const linear = (value: number) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };
    for (let r = 0; r <= 255; r += 17) {
      for (let g = 0; g <= 255; g += 17) {
        for (let b = 0; b <= 255; b += 17) {
          const color = '#' + [r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('');
          const light = luminance(r, g, b);
          const contrast = badgeTextColor(color) === '#000000' ? (light + 0.05) / 0.05 : 1.05 / (light + 0.05);
          expect(contrast).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
