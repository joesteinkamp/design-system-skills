import type { OklchColor } from "./types.js";

/**
 * Parse an OKLCH color string.
 * Accepts "oklch(L C H)" and "oklch(L C H / A)".
 */
export function parseOklch(value: string): OklchColor | null {
  const trimmed = value.trim();
  const match = trimmed.match(
    /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/
  );
  if (!match) {
    return null;
  }

  const l = Number(match[1]);
  const c = Number(match[2]);
  const h = Number(match[3]);

  if (Number.isNaN(l) || Number.isNaN(c) || Number.isNaN(h)) {
    return null;
  }

  if (match[4] !== undefined) {
    const alpha = Number(match[4]);
    if (Number.isNaN(alpha)) {
      return null;
    }
    return { l, c, h, alpha };
  }

  return { l, c, h };
}

/**
 * Format an OklchColor back to a string.
 */
export function formatOklch(color: OklchColor): string {
  const base = `oklch(${color.l} ${color.c} ${color.h}`;
  if (color.alpha !== undefined) {
    return `${base} / ${color.alpha})`;
  }
  return `${base})`;
}

/**
 * Approximate contrast ratio between two OKLCH colors.
 * OKLCH perceptual lightness L is derived from CIE Y (relative luminance) via a cube-root
 * transfer. The inverse mapping L_rel ≈ L_oklch^3 recovers an approximation of relative
 * luminance, which is then plugged into the WCAG 2.x contrast formula:
 *   CR = (L_lighter + 0.05) / (L_darker + 0.05)
 *
 * This is still an approximation (the exact path is OKLCH → OKLab → XYZ → Y → luminance)
 * but the cube mapping is significantly more accurate than the previous squared mapping,
 * especially for mid-range lightness values where accessibility decisions are most critical.
 */
export function contrastRatio(a: OklchColor, b: OklchColor): number {
  // Recover approximate relative luminance from OKLCH perceptual lightness.
  const lumA = a.l ** 3;
  const lumB = b.l ** 3;

  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);

  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Check if contrast ratio passes WCAG AA (>= 4.5:1).
 */
export function passesAA(ratio: number): boolean {
  return ratio >= 4.5;
}

/**
 * Check if contrast ratio passes WCAG AAA (>= 7.0:1).
 */
export function passesAAA(ratio: number): boolean {
  return ratio >= 7.0;
}

/**
 * Validate that OKLCH color values are within expected bounds.
 * Returns an array of error messages (empty if valid).
 */
export function validateOklchBounds(color: OklchColor): string[] {
  const errors: string[] = [];

  if (color.l < 0 || color.l > 1) {
    errors.push(`L value ${color.l} is out of range [0, 1]`);
  }
  if (color.c < 0 || color.c > 0.4) {
    errors.push(`C value ${color.c} is out of range [0, 0.4]`);
  }
  if (color.h < 0 || color.h > 360) {
    errors.push(`H value ${color.h} is out of range [0, 360]`);
  }
  if (color.alpha !== undefined && (color.alpha < 0 || color.alpha > 1)) {
    errors.push(`Alpha value ${color.alpha} is out of range [0, 1]`);
  }

  return errors;
}
