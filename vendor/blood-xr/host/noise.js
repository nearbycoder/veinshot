// The one pattern behind stone, water, alabaster and dust: a small picture that repeats without a seam.
// It is worked out here once, when a material first needs it, so it costs no download. Both renderers
// upload the same bytes, and a baker can read them to give a mirrored wall the same veins.
//
// Red is how far a point is from the nearest vein, green is clouds, and blue and alpha are how
// a gentle swell slopes across and up, with 128 for level.

export const NOISE_SIZE = 256;

/** A periodic lattice of directions: `cells` across the whole picture. */
function lattice(cells, seed) {
  const mask = cells - 1;
  const gx = new Float32Array(cells * cells);
  const gy = new Float32Array(cells * cells);
  let s = seed >>> 0;
  for (let i = 0; i < gx.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const turn = ((s >>> 8) / 16777216) * Math.PI * 2;
    gx[i] = Math.cos(turn);
    gy[i] = Math.sin(turn);
  }
  /** Smooth noise at a point, about -0.7 to 0.7. x and y run 0 to 1 across the picture. */
  return (x, y) => {
    x *= cells;
    y *= cells;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const x0 = ix & mask;
    const x1 = (ix + 1) & mask;
    const y0 = (iy & mask) * cells;
    const y1 = ((iy + 1) & mask) * cells;
    const a = gx[y0 + x0] * fx + gy[y0 + x0] * fy;
    const b = gx[y0 + x1] * (fx - 1) + gy[y0 + x1] * fy;
    const c = gx[y1 + x0] * fx + gy[y1 + x0] * (fy - 1);
    const d = gx[y1 + x1] * (fx - 1) + gy[y1 + x1] * (fy - 1);
    const low = a + (b - a) * u;
    return low + (c + (d - c) * u - low) * v;
  };
}

let made = null;

/** RGBA bytes, `NOISE_SIZE` squared. */
export function noisePixels() {
  if (made) return made;
  const size = NOISE_SIZE;
  const out = new Uint8Array(size * size * 4);
  const big = lattice(4, 11);
  const main = lattice(4, 23);
  const cross = lattice(8, 37);
  const bend = lattice(8, 41);
  const mid = lattice(16, 47);
  const fine = lattice(32, 53);
  const cloud = [lattice(4, 61), lattice(8, 67), lattice(16, 71), lattice(64, 73)];
  const swell = [lattice(4, 83), lattice(8, 89), lattice(16, 97)];
  const height = new Float32Array(size * size);
  const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let j = 0, at = 0; j < size; j++) {
    for (let i = 0; i < size; i++, at++) {
      const x = i / size;
      const y = j / size;
      // Stripes bent by noise: they wander across and meet, as cracks do, where noise alone closes
      // into rings. Whole numbers of stripes, so that the edges fit.
      const bx = big(x, y) * 0.20 + bend(x, y) * 0.05 + fine(x, y) * 0.008;
      const by = big(y, x) * 0.20 + bend(y, x) * 0.05 + fine(y, x) * 0.008;
      const rough = bend(x + by, y + bx) * 0.12 + cross(x, y) * 0.09 + mid(x, y) * 0.06 + fine(x, y) * 0.022;
      const long = Math.abs(Math.sin(Math.PI * (x * 2 + y + main(x, y) * 0.46 + rough))) * 0.55;
      const short = Math.abs(Math.sin(Math.PI * (x - y * 3 + main(y, x) * 0.52 - rough * 1.2))) * 0.42 + 0.02 + Math.max(big(x, y), 0) * 0.5;
      const vein = Math.min(long, short);
      const clouds = cloud[0](x + bx, y + by) + cloud[1](x + by, y) * 0.6 + cloud[2](x, y) * 0.35 + cloud[3](x, y) * 0.22;
      out[at * 4] = byte(vein * 1.9);
      out[at * 4 + 1] = byte(0.5 + clouds * 0.75);
      height[at] = swell[0](x, y) + swell[1](x, y) * 0.5 + swell[2](x, y) * 0.22;
    }
  }
  for (let j = 0, at = 0; j < size; j++) {
    for (let i = 0; i < size; i++, at++) {
      const slope = (a, b) => 0.5 + (height[a] - height[b]) * 4;
      const row = j * size;
      out[at * 4 + 2] = byte(slope(row + ((i + 1) % size), row + ((i + size - 1) % size)));
      out[at * 4 + 3] = byte(slope(((j + 1) % size) * size + i, ((j + size - 1) % size) * size + i));
    }
  }
  return (made = out);
}
