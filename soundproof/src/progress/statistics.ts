export function tierProgress(xp: number, previousXp: number, nextXp?: number) {
  const safeXp = Number.isFinite(xp) ? Math.max(0, xp) : 0;
  if (nextXp === undefined) return { percentage: 100, remaining: 0, complete: true };
  const span = nextXp - previousXp;
  if (!Number.isFinite(span) || span <= 0) throw new Error("Invalid tier boundaries.");
  return { percentage: Math.min(100, Math.max(0, (safeXp - previousXp) / span * 100)), remaining: Math.max(0, nextXp - safeXp), complete: false };
}

export function proportion(successes: number, total: number): { percentage: number; low: number; high: number } | undefined {
  if (!Number.isInteger(successes) || !Number.isInteger(total) || successes < 0 || total <= 0 || successes > total) return undefined;
  const p = successes / total;
  const z = 1.959963984540054;
  const denominator = 1 + z * z / total;
  const center = (p + z * z / (2 * total)) / denominator;
  const margin = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denominator;
  return { percentage: p * 100, low: Math.max(0, center - margin) * 100, high: Math.min(1, center + margin) * 100 };
}

export function formatProportion(label: string, successes: number, total: number, interval = false): string {
  const result = proportion(successes, total);
  if (!result) return `${label}: unknown (no valid samples).`;
  return `${label}: ${result.percentage.toFixed(1)}% (${successes}/${total})${interval ? `; 95% Wilson interval ${result.low.toFixed(1)}–${result.high.toFixed(1)}%` : ""}.`;
}
