/** PLUMED-style atom lists and the RATIONAL switching function used by the updated source. */
export function parseCoordinationGroup(
  raw: string,
  available: readonly number[],
): number[] {
  const text = raw.trim();
  if (text.toLowerCase() === "all")
    return [...new Set(available)].sort((a, b) => a - b);
  const allowed = new Set(available),
    result = new Set<number>();
  for (const token of text.split(/[,\s]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (!range && !/^\d+$/.test(token))
      throw new Error(`无效的原子组片段：${token}`);
    const start = range ? Number(range[1]) : Number(token);
    const end = range ? Number(range[2]) : start;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start > end ||
      end - start + 1 > available.length
    ) {
      throw new Error(`无效的原子组片段：${token}`);
    }
    for (let serial = start; serial <= end; serial += 1) {
      if (!allowed.has(serial))
        throw new Error(`找不到原子 serial ${serial}。`);
      result.add(serial);
    }
  }
  return [...result];
}

export function rationalSwitching(
  r: number,
  r0: number,
  d0 = 0,
  nn = 6,
  mm = 12,
): number {
  const m = mm === 0 ? 2 * nn : mm;
  if (
    !(r0 > 0) ||
    !Number.isFinite(d0) ||
    !Number.isInteger(nn) ||
    nn < 1 ||
    !Number.isInteger(m) ||
    m <= nn
  ) {
    throw new Error("RATIONAL 需要 R₀>0、NN 为正整数，MM>NN（或 MM=0）。");
  }
  if (r <= d0) return 1;
  const x = (r - d0) / r0;
  if (Math.abs(x - 1) < 1e-8) return nn / m;
  if (x > 10) return 0;
  // Equivalent ratio, evaluated without overflowing the two powers for x>1.
  if (x > 1)
    return Math.max(
      0,
      (Math.exp((nn - m) * Math.log(x)) * Math.expm1(-nn * Math.log(x))) /
        Math.expm1(-m * Math.log(x)),
    );
  return Math.max(0, (1 - x ** nn) / (1 - x ** m));
}
