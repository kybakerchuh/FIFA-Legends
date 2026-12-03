import { KitDef, TeamDef } from '../types/game';

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface HslColor {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

function parseHexRgb(hex: string): RgbColor {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return { r: Number.isFinite(r) ? r : 0, g: Number.isFinite(g) ? g : 0, b: Number.isFinite(b) ? b : 0 };
  }
  if (clean.length !== 6) return { r: 128, g: 128, b: 128 };
  const num = parseInt(clean, 16);
  if (!Number.isFinite(num)) return { r: 128, g: 128, b: 128 };
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  };
}

function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s, l };
}

export function isLightKitColor(hex: string): boolean {
  const { r, g, b } = parseHexRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.72;
}

export function areKitColorsTooClose(hexA: string, hexB: string): boolean {
  const rgbA = parseHexRgb(hexA);
  const rgbB = parseHexRgb(hexB);
  const hslA = rgbToHsl(rgbA);
  const hslB = rgbToHsl(rgbB);

  const dr = rgbA.r - rgbB.r;
  const dg = rgbA.g - rgbB.g;
  const db = rgbA.b - rgbB.b;
  const rMean = (rgbA.r + rgbB.r) / 2;
  const redmeanDist = Math.sqrt(
    (2 + rMean / 256) * dr * dr +
      4 * dg * dg +
      (2 + (255 - rMean) / 256) * db * db
  );

  // Nearly identical RGB values
  if (redmeanDist < 120) return true;

  // Both very dark (e.g. obsidian / navy / charcoal)
  if (hslA.l < 0.28 && hslB.l < 0.28 && Math.abs(hslA.l - hslB.l) < 0.16) {
    return true;
  }

  // Both very light / white
  if (hslA.l > 0.75 && hslB.l > 0.75) {
    return true;
  }

  // Both neutral grays
  if (hslA.s < 0.16 && hslB.s < 0.16 && Math.abs(hslA.l - hslB.l) < 0.25) {
    return true;
  }

  // Chromatic hue similarity check (catches same-color different-shade kits)
  if (hslA.s >= 0.2 && hslB.s >= 0.2 && Math.abs(hslA.l - hslB.l) < 0.28) {
    const rawDiff = Math.abs(hslA.h - hslB.h);
    const hueDiff = Math.min(rawDiff, 360 - rawDiff);
    if (hueDiff <= 28) return true;

    // Green family (lime through emerald/teal): different green shades blend together on grass
    const isGreenA = hslA.h >= 75 && hslA.h <= 178;
    const isGreenB = hslB.h >= 75 && hslB.h <= 178;
    if (isGreenA && isGreenB) return true;

    // Crimson / Red / Rose / Hot Pink family
    const isRedA = hslA.h >= 325 || hslA.h <= 14;
    const isRedB = hslB.h >= 325 || hslB.h <= 14;
    if (isRedA && isRedB) return true;

    // Blue / Cobalt / Indigo family
    const isBlueA = hslA.h >= 190 && hslA.h <= 255;
    const isBlueB = hslB.h >= 190 && hslB.h <= 255;
    if (isBlueA && isBlueB && hueDiff <= 34) return true;
  }

  return false;
}

export interface ResolvedTeamKit extends TeamDef {
  isWhiteClashKit?: boolean;
}

/**
 * Resolves the opponent's active match kit so that if home and away uniforms share
 * the same color family or close shades, the away team automatically switches to
 * a crisp white strip with accents in its original team color.
 */
export function resolveContrastAwayTeam(
  homeKit: KitDef,
  awayTeam: TeamDef
): ResolvedTeamKit {
  if (!areKitColorsTooClose(homeKit.primary, awayTeam.primary)) {
    return awayTeam;
  }

  // If the home kit itself is white/very light, keep away team in a saturated contrast shade
  if (isLightKitColor(homeKit.primary)) {
    const fallbackAccent = isLightKitColor(awayTeam.secondary) ? '#0f172a' : awayTeam.secondary;
    return {
      ...awayTeam,
      primary: isLightKitColor(awayTeam.primary) ? fallbackAccent : awayTeam.primary,
    };
  }

  const teamColorAccent = isLightKitColor(awayTeam.primary)
    ? isLightKitColor(awayTeam.secondary)
      ? '#0f172a'
      : awayTeam.secondary
    : awayTeam.primary;

  return {
    ...awayTeam,
    primary: '#f8fafc',
    secondary: '#e2e8f0',
    accent: teamColorAccent,
    isWhiteClashKit: true,
  };
}
