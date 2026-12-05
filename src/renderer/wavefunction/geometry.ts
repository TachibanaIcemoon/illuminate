import {
  add,
  cross,
  dot,
  gridIndex,
  inverseApply,
  length,
  mul,
  normalize,
  position,
  sample,
  sub,
  validateVolume,
  type ElectronicVolume,
  type Vec3,
} from "../../shared/wavefunction";
export interface Surface {
  positions: Float32Array;
  coordinates: Float64Array;
  normals: Float32Array;
  colors?: Float32Array;
  triangles: number;
  area: number;
}
export interface SurfacePair {
  level: number;
  positive: Surface;
  negative?: Surface;
  mappedRange?: [number, number];
}
export function palette(
  value: number,
  lower: number,
  upper: number,
  kind = "potential",
): Vec3 {
  if (kind === "sequential") {
    const t = Math.max(0, Math.min(1, (value - lower) / (upper - lower || 1)));
    return [1 - 0.85 * t, 1 - 0.5 * t, 1 - 0.12 * t];
  }
  const s = Math.min(
    1,
    Math.abs(value) / Math.max(Math.abs(lower), Math.abs(upper), 1e-30),
  );
  if (kind === "interactionDensity")
    return value < 0
      ? [0, 0.8 * (1 - s), 0.25 + 0.75 * s]
      : [s, 0.8 * (1 - s), 0];
  return value < 0
    ? [1, 1 - 0.82 * s, 1 - 0.82 * s]
    : [1 - 0.82 * s, 1 - 0.52 * s, 1];
}
/** Same six-tetrahedron decomposition and outward superlevel normals as Swift.
 * Periodic final-to-first cells use wrapped values with unwrapped world positions. */
export function isosurface(
  volume: ElectronicVolume,
  field: number,
  level: number,
  stride = 1,
  maxTriangles = 500000,
): Surface {
  validateVolume(volume);
  if (
    !volume.fields[field] ||
    !Number.isFinite(level) ||
    !Number.isInteger(stride) ||
    stride < 1 ||
    stride > 64
  )
    throw new Error("等值面参数无效。");
  const positions: number[] = [],
    normals: number[] = [];
  let area = 0;
  if (volume.dimensions.some((n) => n < 2))
    return {
      positions: new Float32Array(),
      coordinates: new Float64Array(),
      normals: new Float32Array(),
      triangles: 0,
      area,
    };
  const axes = volume.dimensions.map((n) => {
    const last = n - (volume.periodic ? 0 : 1),
      a: number[] = [];
    for (let i = 0; i <= last; i += stride) a.push(i);
    if (a.at(-1) !== last) a.push(last);
    return a;
  });
  if (axes.reduce((s, a) => s * (a.length - 1), 1) > 2000000)
    throw new Error("预览超过200万体素，请增大预览步长。");
  const offsets = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    tets = [
      [0, 1, 2, 6],
      [0, 2, 3, 6],
      [0, 3, 7, 6],
      [0, 7, 4, 6],
      [0, 4, 5, 6],
      [0, 5, 1, 6],
    ],
    edges = [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ],
    data = volume.fields[field].values;
  const index = (q: number[]) =>
    gridIndex(volume, ...(q.map((n, a) => n % volume.dimensions[a]) as Vec3));
  const gradient = (q: Vec3): Vec3 => {
    const ids = q.map((n, a) => n % volume.dimensions[a]),
      partial: Vec3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const lo = [...ids],
        hi = [...ids],
        n = volume.dimensions[a];
      lo[a] = volume.periodic ? (ids[a] + n - 1) % n : Math.max(0, ids[a] - 1);
      hi[a] = volume.periodic ? (ids[a] + 1) % n : Math.min(n - 1, ids[a] + 1);
      partial[a] =
        (data[index(hi)] - data[index(lo)]) /
        (volume.periodic ? 2 : hi[a] - lo[a]);
    }
    const m = volume.steps,
      d = dot(m[0], cross(m[1], m[2]));
    return mul(
      add(
        mul(cross(m[1], m[2]), partial[0]),
        add(
          mul(cross(m[2], m[0]), partial[1]),
          mul(cross(m[0], m[1]), partial[2]),
        ),
      ),
      1 / d,
    );
  };
  for (let i = 0; i < axes[0].length - 1; i++)
    for (let j = 0; j < axes[1].length - 1; j++)
      for (let k = 0; k < axes[2].length - 1; k++) {
        const ids = offsets.map(
            (o) =>
              [axes[0][i + o[0]], axes[1][j + o[1]], axes[2][k + o[2]]] as Vec3,
          ),
          vals = ids.map((q) => data[index(q)]);
        if (Math.min(...vals) >= level || Math.max(...vals) < level) continue;
        const ps = ids.map((q) => position(volume, q)),
          gs = ids.map(gradient);
        for (const tet of tets) {
          const v = tet.map((a) => vals[a]);
          if (Math.min(...v) >= level || Math.max(...v) < level) continue;
          const p = tet.map((a) => ps[a]),
            g = tet.map((a) => gs[a]),
            m = [sub(p[1], p[0]), sub(p[2], p[0]), sub(p[3], p[0])];
          const normal = mul(
            normalize(
              add(
                mul(cross(m[1], m[2]), v[1] - v[0]),
                add(
                  mul(cross(m[2], m[0]), v[2] - v[0]),
                  mul(cross(m[0], m[1]), v[3] - v[0]),
                ),
              ),
            ),
            Math.sign(dot(m[0], cross(m[1], m[2]))) * -1,
          );
          const poly: { p: Vec3; n: Vec3 }[] = [];
          for (const [a, b] of edges) {
            if (v[a] < level === v[b] < level) continue;
            const t = (level - v[a]) / (v[b] - v[a]),
              point = add(p[a], mul(sub(p[b], p[a]), t));
            if (poly.some((x) => length(sub(x.p, point)) < 1e-10)) continue;
            const inter = add(g[a], mul(sub(g[b], g[a]), t));
            poly.push({
              p: point,
              n: length(inter) > 1e-12 ? mul(normalize(inter), -1) : normal,
            });
          }
          if (poly.length < 3) continue;
          const center = mul(
              poly.reduce((s, q) => add(s, q.p), [0, 0, 0] as Vec3),
              1 / poly.length,
            ),
            u = normalize(sub(poly[0].p, center)),
            w = cross(normal, u);
          poly.sort(
            (a, b) =>
              Math.atan2(dot(sub(a.p, center), w), dot(sub(a.p, center), u)) -
              Math.atan2(dot(sub(b.p, center), w), dot(sub(b.p, center), u)),
          );
          for (let t = 1; t < poly.length - 1; t++) {
            const vs = [poly[0], poly[t], poly[t + 1]],
              ar =
                length(cross(sub(vs[1].p, vs[0].p), sub(vs[2].p, vs[0].p))) / 2;
            if (ar < 1e-12) continue;
            if (positions.length / 9 >= maxTriangles)
              throw new Error("等值面超过50万三角形，请提高步长或调整等值。");
            area += ar;
            for (const q of vs) {
              positions.push(...q.p);
              normals.push(...q.n);
            }
          }
        }
      }
  return {
    positions: new Float32Array(positions),
    coordinates: new Float64Array(positions),
    normals: new Float32Array(normals),
    triangles: positions.length / 9,
    area,
  };
}
export function makeSurfaces(
  volume: ElectronicVolume,
  field: number,
  level: number,
  stride: number,
  signed: boolean,
  mappedField?: number,
): SurfacePair {
  if (!Number.isFinite(level) || Math.abs(level) > 1e100)
    throw new Error("等值必须为有限数。");
  const positive = isosurface(volume, field, level, stride),
    negative =
      signed && level !== 0
        ? isosurface(volume, field, -level, stride)
        : undefined;
  let mappedRange: [number, number] | undefined;
  if (mappedField !== undefined) {
    if (!volume.fields[mappedField]) throw new Error("着色场无效。");
    const surfaces = [positive, ...(negative ? [negative] : [])],
      values = surfaces.map((s) => {
        const vals: number[] = [];
        for (let i = 0; i < s.coordinates.length; i += 3) {
          const q = sample(
            volume,
            mappedField,
            Array.from(s.coordinates.subarray(i, i + 3)) as Vec3,
          );
          if (q === undefined) throw new Error("等值面超出着色场范围。");
          vals.push(q);
        }
        return vals;
      });
    let lo = Infinity,
      hi = -Infinity;
    for (const a of values)
      for (const v of a) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    const kind = volume.fields[mappedField].kind;
    if (lo < 0 || kind === "potential" || kind === "interactionDensity") {
      const ex = Math.max(Math.abs(lo), Math.abs(hi), 1e-12);
      lo = -ex;
      hi = ex;
    }
    mappedRange = [lo, hi];
    surfaces.forEach((s, i) => {
      s.colors = new Float32Array(
        values[i].flatMap((v) =>
          palette(
            v,
            lo,
            hi,
            kind === "interactionDensity"
              ? kind
              : kind === "potential" || lo < 0
                ? "potential"
                : "sequential",
          ),
        ),
      );
    });
  }
  return { positive, negative, mappedRange, level };
}
