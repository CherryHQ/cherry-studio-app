export function isInlineStepperRange(spec: { min: number; max: number; step?: number }): boolean {
  const step = spec.step ?? 1;
  return (
    spec.max > spec.min &&
    step >= 1 &&
    Number.isInteger(spec.min) &&
    Number.isInteger(spec.max) &&
    Math.floor((spec.max - spec.min) / step) + 1 <= 10
  );
}
