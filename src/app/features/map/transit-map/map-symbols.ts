/** Original map artwork generated as a small SDF image, allowing MapLibre to tint
 * one reusable icon with a vehicle's actual registered color. No per-vehicle image
 * allocation or external image/glyph dependency for the vehicle silhouette. */
const SIZE = 48;
const RANGE = 6;

type Shape = (x: number, y: number) => boolean;
const roundedBox: (x: number, y: number, left: number, top: number, right: number, bottom: number) => boolean =
  (x, y, left, top, right, bottom) => {
    const cx = Math.min(right - 2, Math.max(left + 2, x));
    const cy = Math.min(bottom - 2, Math.max(top + 2, y));
    return (x - cx) ** 2 + (y - cy) ** 2 <= 4;
  };

function sdf(shape: Shape): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const inside = shape(x, y);
    let nearest = RANGE;
    for (let dy = -RANGE; dy <= RANGE; dy++) for (let dx = -RANGE; dx <= RANGE; dx++) {
      if (shape(x + dx, y + dy) !== inside) nearest = Math.min(nearest, Math.hypot(dx, dy));
    }
    const offset = (y * SIZE + x) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = 255;
    data[offset + 3] = Math.round(255 * Math.max(0, Math.min(1, 0.75 + (inside ? nearest : -nearest) / RANGE)));
  }
  return { width: SIZE, height: SIZE, data };
}

/** Top-down long-roof jeepney, with front bonnet, glass cutout and visible wheels.
 * North is up at zero heading; the map rotates it by the reported GPS heading. */
export function jeepneySymbol() {
  return sdf((x, y) => {
    const body = roundedBox(x, y, 12, 15, 36, 42);
    const bonnet = roundedBox(x, y, 16, 5, 32, 17);
    const wheels = roundedBox(x, y, 8, 11, 15, 19) || roundedBox(x, y, 33, 11, 40, 19) ||
      roundedBox(x, y, 8, 31, 15, 40) || roundedBox(x, y, 33, 31, 40, 40);
    const glass = y >= 12 && y <= 15 && x >= 18 && x <= 30;
    const rear = y >= 35 && y <= 39 && x >= 21 && x <= 27;
    return (body || bonnet || wheels) && !glass && !rear;
  });
}

/** Point east to follow horizontal text/icon alignment along the ordered route. */
export function directionSymbol() {
  return sdf((x, y) => x >= 12 && x <= 36 && Math.abs(y - 24) <= 4 ||
    x >= 24 && x <= 40 && Math.abs(y - 24) <= (40 - x) * 0.65);
}
