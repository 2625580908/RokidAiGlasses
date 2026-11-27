export function depthColor(value, nearM, farM) {
  if (value == null || !Number.isFinite(value) || value <= 0 || value >= 65.535)
    return '#071109';
  const t = Math.max(0, Math.min(1, (value - nearM) / (farM - nearM)));
  // Fixed 0.2–4 m range by default: farther = darker, nearer = brighter.
  return 'rgb(0,' + Math.round(30 + 225 * (1 - t)) + ',0)';
}
