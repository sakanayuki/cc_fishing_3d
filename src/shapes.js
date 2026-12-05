// Material 3 Expressive shape library, approximated as polar curves so that
// every shape has the same number of points: CSS can then morph between them
// (clip-path polygon interpolation).

const N = 72;

const SHAPES = {
  circle: () => 1,
  // "Cookie" shapes: soft scallops.
  cookie4: (a) => 0.88 + 0.12 * Math.cos(4 * a),
  cookie6: (a) => 0.9 + 0.1 * Math.cos(6 * a),
  cookie9: (a) => 0.92 + 0.08 * Math.cos(9 * a),
  cookie12: (a) => 0.94 + 0.06 * Math.cos(12 * a),
  // "Sunny": 8 rounded rays.
  sunny: (a) => 0.9 + 0.1 * Math.cos(8 * a),
  // "Soft burst": 10 pointier rays.
  burst: (a) => 0.82 + 0.18 * Math.pow(Math.abs(Math.cos(5 * a)), 0.6),
  // "Flower": 8 deep round petals.
  flower: (a) => 0.72 + 0.28 * Math.pow(Math.abs(Math.cos(4 * a)), 0.7),
  // "Clover" (4 leaves).
  clover4: (a) => 0.66 + 0.34 * Math.pow(Math.abs(Math.cos(2 * a)), 0.5),
  // Rounded polygons.
  pentagon: (a) => roundedPolygon(a, 5, 0.18),
  triangle: (a) => roundedPolygon(a, 3, 0.3),
  square: (a) => roundedPolygon(a + Math.PI / 4, 4, 0.22),
  pill: (a) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return 1 / Math.pow(Math.pow(Math.abs(c) / 1, 4) + Math.pow(Math.abs(s) / 0.62, 4), 0.25);
  },
};

function roundedPolygon(a, m, round) {
  const seg = (2 * Math.PI) / m;
  const t = ((((a + Math.PI / 2) % seg) + seg) % seg) - seg / 2;
  const sharp = Math.cos(Math.PI / m) / Math.cos(t);
  return sharp * (1 - round) + round * 0.9;
}

/** Points of a shape as [x%, y%] around the centre; rot in radians. */
export function shapePoints(kind, rot = 0) {
  const f = SHAPES[kind] ?? SHAPES.circle;
  const raw = [];
  let max = 0;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const r = f(a);
    raw.push([a + rot, r]);
    max = Math.max(max, r);
  }
  return raw.map(([a, r]) => [50 + (50 * r * Math.cos(a)) / max, 50 + (50 * r * Math.sin(a)) / max]);
}

/** A CSS clip-path value. */
export function shapeClip(kind, rot = 0) {
  return `polygon(${shapePoints(kind, rot)
    .map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`)
    .join(",")})`;
}

export const SHAPE_NAMES = Object.keys(SHAPES);

/** M3 Expressive loading indicator: morphs through shapes while spinning. */
export function startLoader(el) {
  const seq = ["cookie9", "pentagon", "pill", "sunny", "cookie4", "flower", "clover4"];
  const frames = [];
  seq.forEach((k, i) => frames.push({ clipPath: shapeClip(k, (i * Math.PI) / 3.5) }));
  frames.push({ clipPath: shapeClip(seq[0], (seq.length * Math.PI) / 3.5) });
  return el.animate(frames, {
    duration: seq.length * 650,
    iterations: Infinity,
    easing: "cubic-bezier(0.38, 1.21, 0.22, 1)",
  });
}
