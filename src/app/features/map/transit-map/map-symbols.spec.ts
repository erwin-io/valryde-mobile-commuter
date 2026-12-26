import { directionSymbol, jeepneyDetailSymbol, jeepneySymbol } from './map-symbols';

type Image = ReturnType<typeof jeepneySymbol>;
function pixel(image: Image, x: number, y: number): number[] {
  const index=(y*image.width+x)*4;
  return Array.from(image.data.subarray(index,index+4));
}

describe('original Jeepney map sprite', () => {
  it('reuses two aligned 64px images regardless of fleet size or registered color', () => {
    const body=jeepneySymbol(), detail=jeepneyDetailSymbol();
    expect(body).toBe(jeepneySymbol());
    expect(detail).toBe(jeepneyDetailSymbol());
    expect([body.width,body.height,detail.width,detail.height]).toEqual([64,64,64,64]);
    expect(body.data.length+detail.data.length).toBe(2*64*64*4);
    expect(directionSymbol().width).toBe(48);
  });

  it('preserves the registered tint through long roof and bonnet while neutral details distinguish front, rear and wheels', () => {
    const body=jeepneySymbol(), detail=jeepneyDetailSymbol();
    expect(pixel(body,32,40)[3]).toBeGreaterThan(220);
    expect(pixel(detail,32,40)[3]).toBe(0); // large unpainted canopy
    expect(pixel(body,28,15)[3]).toBeGreaterThan(220);
    expect(pixel(detail,28,15)[3]).toBe(0); // body-colored bonnet
    const lamp=pixel(detail,24,12);
    expect(lamp[0]).toBeGreaterThan(220);
    expect(lamp[1]).toBeGreaterThan(215);
    const rear=pixel(detail,21,54);
    expect(rear[0]).toBeGreaterThan(200);
    expect(rear[1]).toBeLessThan(120);
    expect(pixel(detail,16,47)[3]).toBe(255);
    expect(pixel(detail,16,47)[0]).toBeLessThan(100);
    expect(pixel(detail,0,0)).toEqual([0,0,0,0]);
  });
});
