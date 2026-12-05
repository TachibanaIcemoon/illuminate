import { MoleculeParseError, type MoleculeDataset, type Vector3Tuple } from "./types";

export interface TrajectoryMetric {
  frameIndex: number;
  label: string;
  /** Equal-atom-weight RMSD after optimal translation/rotation alignment. */
  rmsd: number;
  /** Equal-atom-weight radius of gyration. */
  radiusOfGyration: number;
}

interface CenteredPoints {
  points: Vector3Tuple[];
  squaredNorm: number;
}

function centered(points: readonly Vector3Tuple[]): CenteredPoints {
  if (!points.length) {
    throw new MoleculeParseError("INCOMPLETE_RECORD", "至少需要一个原子坐标。" );
  }
  let centerX = 0;
  let centerY = 0;
  let centerZ = 0;
  for (const point of points) {
    if (!point.every(Number.isFinite)) {
      throw new MoleculeParseError("INVALID_COORDINATE", "轨迹分析遇到无效坐标。" );
    }
    centerX += point[0];
    centerY += point[1];
    centerZ += point[2];
  }
  centerX /= points.length;
  centerY /= points.length;
  centerZ /= points.length;

  let squaredNorm = 0;
  const result = points.map<Vector3Tuple>((point) => {
    const value: Vector3Tuple = [
      point[0] - centerX,
      point[1] - centerY,
      point[2] - centerZ,
    ];
    squaredNorm += value[0] ** 2 + value[1] ** 2 + value[2] ** 2;
    return value;
  });
  return { points: result, squaredNorm };
}

/** Largest eigenvalue of a real symmetric 4x4 matrix via Jacobi rotations. */
function largestSymmetricEigenvalue(matrix: readonly (readonly number[])[]): number {
  const values = matrix.map((row) => [...row]);
  for (let iteration = 0; iteration < 64; iteration += 1) {
    let p = 0;
    let q = 1;
    let largestOffDiagonal = 0;
    for (let row = 0; row < 4; row += 1) {
      for (let column = row + 1; column < 4; column += 1) {
        const magnitude = Math.abs(values[row][column]);
        if (magnitude > largestOffDiagonal) {
          largestOffDiagonal = magnitude;
          p = row;
          q = column;
        }
      }
    }
    if (largestOffDiagonal < 1e-12) break;

    const app = values[p][p];
    const aqq = values[q][q];
    const apq = values[p][q];
    const angle = 0.5 * Math.atan2(2 * apq, aqq - app);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);

    for (let index = 0; index < 4; index += 1) {
      if (index === p || index === q) continue;
      const aip = values[index][p];
      const aiq = values[index][q];
      values[index][p] = values[p][index] = cosine * aip - sine * aiq;
      values[index][q] = values[q][index] = sine * aip + cosine * aiq;
    }
    values[p][p] =
      cosine * cosine * app - 2 * sine * cosine * apq + sine * sine * aqq;
    values[q][q] =
      sine * sine * app + 2 * sine * cosine * apq + cosine * cosine * aqq;
    values[p][q] = 0;
    values[q][p] = 0;
  }
  return Math.max(values[0][0], values[1][1], values[2][2], values[3][3]);
}

/**
 * RMSD after centering and a proper optimal 3D rotation (Horn quaternion fit).
 * Reflections are not treated as rotations, preserving molecular chirality.
 */
export function alignedRmsd(
  reference: readonly Vector3Tuple[],
  current: readonly Vector3Tuple[],
): number {
  if (!reference.length || reference.length !== current.length) {
    throw new MoleculeParseError(
      "INCONSISTENT_FRAMES",
      "RMSD 要求两个非空帧具有相同原子数量。",
    );
  }
  const first = centered(reference);
  const second = centered(current);
  let sxx = 0;
  let sxy = 0;
  let sxz = 0;
  let syx = 0;
  let syy = 0;
  let syz = 0;
  let szx = 0;
  let szy = 0;
  let szz = 0;

  for (let index = 0; index < first.points.length; index += 1) {
    const [x, y, z] = second.points[index];
    const [u, v, w] = first.points[index];
    sxx += x * u;
    sxy += x * v;
    sxz += x * w;
    syx += y * u;
    syy += y * v;
    syz += y * w;
    szx += z * u;
    szy += z * v;
    szz += z * w;
  }

  const trace = sxx + syy + szz;
  const quaternionMatrix = [
    [trace, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ];
  const bestOverlap = largestSymmetricEigenvalue(quaternionMatrix);
  const residual = Math.max(0, first.squaredNorm + second.squaredNorm - 2 * bestOverlap);
  const result = Math.sqrt(residual / reference.length);
  return result < 1e-10 ? 0 : result;
}

export function radiusOfGyration(points: readonly Vector3Tuple[]): number {
  const value = centered(points);
  return Math.sqrt(value.squaredNorm / points.length);
}

export function trajectoryMetrics(dataset: MoleculeDataset, atomIndices?: readonly number[]): TrajectoryMetric[] {
  const indices = atomIndices ?? dataset.atoms.map((_, index) => index);
  if (!indices.length || !dataset.frames[0]) return [];
  if (new Set(indices).size !== indices.length || indices.some(index => !Number.isSafeInteger(index) || index < 0 || index >= dataset.atoms.length)) throw new MoleculeParseError("INVALID_ATOM", "轨迹统计所选原子无效或重复。");
  const reference = indices.map(index => dataset.frames[0].positions[index]);
  return dataset.frames.map((frame, frameIndex) => ({
    frameIndex,
    label: frame.label,
    rmsd: alignedRmsd(reference, indices.map(index => frame.positions[index])),
    radiusOfGyration: radiusOfGyration(indices.map(index => frame.positions[index])),
  }));
}
