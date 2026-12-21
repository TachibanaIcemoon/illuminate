/** Empty controls must never be interpreted as zero. A real zero is a valid endpoint. */
export function factorBounds(lower: string, upper: string, spacing: string, discrete: boolean) {
  const min = Number(lower);
  const max = Number(upper);
  if (!lower.trim() || !upper.trim() || !Number.isFinite(min) || !Number.isFinite(max)) {
    throw new Error("请填写有效的上下界。");
  }
  if (max <= min || !Number.isFinite(max - min)) {
    throw new Error("上界应大于下界。");
  }
  if (!discrete && !spacing.trim()) return { min, max };
  const step = Number(spacing);
  if (!Number.isFinite(step) || !(step > 0) || step > max - min + 1e-12) {
    throw new Error("步长应为正数，且不大于上下界之差。");
  }
  return { min, max, step };
}
