/** Original small vector artwork. The jeepney consists of one signed-distance
 * silhouette tinted by MapLibre and one aligned neutral RGBA detail image.
 * Both images are shared by every vehicle; registered body color stays visible. */
const ARROW_SIZE = 48;
const JEEPNEY_SIZE = 64;
const RANGE = 6;

type Shape = (x: number, y: number) => boolean;
type RGBA = readonly [number, number, number, number];
type Sprite = { width: number; height: number; data: Uint8Array };

function roundedBox(x: number, y: number, left: number, top: number, right: number, bottom: number, radius = 2): boolean {
  const cx = Math.min(right - radius, Math.max(left + radius, x));
  const cy = Math.min(bottom - radius, Math.max(top + radius, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

function sdf(size: number, shape: Shape): Sprite {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = shape(x, y);
    let nearest = RANGE;
    for (let dy = -RANGE; dy <= RANGE; dy++) for (let dx = -RANGE; dx <= RANGE; dx++) {
      if (shape(x + dx, y + dy) !== inside) nearest = Math.min(nearest, Math.hypot(dx, dy));
    }
    const offset = (y * size + x) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = 255;
    data[offset + 3] = Math.round(255 * Math.max(0, Math.min(1, 0.75 + (inside ? nearest : -nearest) / RANGE)));
  }
  return { width: size, height: size, data };
}

const box = (x: number, y: number, left: number, top: number, right: number, bottom: number) =>
  x >= left && x <= right && y >= top && y <= bottom;

const wheels: Shape = (x, y) =>
  roundedBox(x, y, 9, 13, 17, 24, 2) || roundedBox(x, y, 47, 13, 55, 24, 2) ||
  roundedBox(x, y, 9, 43, 17, 54, 2) || roundedBox(x, y, 47, 43, 55, 54, 2);

const cabin: Shape = (x, y) => roundedBox(x, y, 13, 22, 51, 59, 4);
const bonnet: Shape = (x, y) => roundedBox(x, y, 19, 5, 45, 28, 4);
const fenders: Shape = (x, y) =>
  roundedBox(x, y, 14, 9, 24, 25, 3) || roundedBox(x, y, 40, 9, 50, 25, 3);
const jeepneyShape: Shape = (x, y) => cabin(x,y) || bonnet(x,y) || fenders(x,y) || wheels(x,y);
// The elongated passenger cabin, narrower than a square caricature, is a
// distinctive jeepney proportion. Apply it equally to both image layers.
const bodyX = (x: number) => 32 + (x - 32) / 0.82;

const transparent: RGBA = [0, 0, 0, 0];
const outline: RGBA = [20, 32, 42, 255];
const rubber: RGBA = [25, 34, 44, 255];
const chrome: RGBA = [205, 221, 226, 255];
const glass: RGBA = [28, 57, 74, 255];
const shade: RGBA = [13, 26, 38, 105];
const shine: RGBA = [255, 255, 255, 100];

/** Zero heading points up: the short bonnet/headlamps lead, then windshield,
 * long painted passenger canopy, side windows, rear step and entry. Neutral
 * details and translucent highlights provide depth without recoloring the roof. */
function detailAt(x: number, y: number): RGBA {
  if (!jeepneyShape(x,y)) return transparent;
  // Thin dark edge stays readable on white/yellow bodies and busy light maps.
  if (!jeepneyShape(x-1.1,y) || !jeepneyShape(x+1.1,y) ||
      !jeepneyShape(x,y-1.1) || !jeepneyShape(x,y+1.1)) return outline;
  if (wheels(x,y) && !cabin(x,y) && !bonnet(x,y) && !fenders(x,y)) {
    return box(x,y,12,15,14,22) || box(x,y,50,15,52,22) ||
      box(x,y,12,45,14,52) || box(x,y,50,45,52,52) ? [90, 105, 115, 255] : rubber;
  }
  // Rounded chrome nose, grille and paired ivory headlights distinguish the front.
  if (roundedBox(x,y,20,6.5,44,10,1.5)) return chrome;
  if (roundedBox(x,y,20,10,26,13.5,1.5) || roundedBox(x,y,38,10,44,13.5,1.5)) return [247, 239, 198, 255];
  if (box(x,y,28,10,36,13.5)) return Math.floor(x) % 3 === 0 ? chrome : outline;
  if (box(x,y,23,14,25,18) || box(x,y,39,14,41,18)) return shade;
  if (box(x,y,30,14,33,18)) return shine;
  // Wraparound windscreen with a centre seam and a reflection on the upper edge.
  if (roundedBox(x,y,18,19,46,25,2)) {
    if (box(x,y,31.2,19,32.8,25)) return chrome;
    return y < 20.6 ? [105, 151, 171, 255] : glass;
  }
  // Passenger roof: preserve the registered paint across the bonnet and long canopy.
  if (box(x,y,14.5,27,18,48) || box(x,y,46,27,49.5,48)) {
    return Math.floor((y-27)/5) % 2 === 0 ? glass : shade;
  }
  if (box(x,y,18,26,20,50) || box(x,y,20,26,44,28)) return shine;
  if (box(x,y,44,28,46,50) || box(x,y,20,49,44,51)) return shade;
  if (box(x,y,21,34,43,35) || box(x,y,21,43,43,44)) return [255,255,255,55];
  // Rear open entry and metal step; paired tail lamps read differently from the nose.
  if (box(x,y,28,56,36,58)) return chrome;
  if (roundedBox(x,y,27,52,37,58,1.5)) return outline;
  if (roundedBox(x,y,15.5,53,20.5,56.5,1) || roundedBox(x,y,43.5,53,48.5,56.5,1)) return [239, 96, 72, 255];
  if (box(x,y,14.5,57,26,58) || box(x,y,38,57,49.5,58)) return chrome;
  return transparent;
}

/** Antialias the neutral artwork with a 2x2 subpixel sample; premultiplied
 * averaging prevents dark fringes where details meet the tintable body. */
function detailSprite(): Sprite {
  const data = new Uint8Array(JEEPNEY_SIZE * JEEPNEY_SIZE * 4);
  for (let y=0; y<JEEPNEY_SIZE; y++) for (let x=0; x<JEEPNEY_SIZE; x++) {
    let r=0, g=0, b=0, a=0;
    for (const dy of [-.25,.25]) for (const dx of [-.25,.25]) {
      const pixel = detailAt(bodyX(x+dx),y+dy);
      a += pixel[3];
      r += pixel[0]*pixel[3]; g += pixel[1]*pixel[3]; b += pixel[2]*pixel[3];
    }
    const offset=(y*JEEPNEY_SIZE+x)*4;
    if (a) {
      data[offset]=Math.round(r/a); data[offset+1]=Math.round(g/a); data[offset+2]=Math.round(b/a);
      data[offset+3]=Math.round(a/4);
    }
  }
  return {width:JEEPNEY_SIZE,height:JEEPNEY_SIZE,data};
}

let reusableBody: Sprite | undefined;
let reusableDetails: Sprite | undefined;
export function jeepneySymbol(): Sprite { return reusableBody ??= sdf(JEEPNEY_SIZE, (x,y) => jeepneyShape(bodyX(x),y)); }
export function jeepneyDetailSymbol(): Sprite { return reusableDetails ??= detailSprite(); }

/** Point east to follow horizontal text/icon alignment along the ordered route. */
export function directionSymbol(): Sprite {
  return sdf(ARROW_SIZE, (x, y) => x >= 12 && x <= 36 && Math.abs(y - 24) <= 4 ||
    x >= 24 && x <= 40 && Math.abs(y - 24) <= (40 - x) * 0.65);
}
