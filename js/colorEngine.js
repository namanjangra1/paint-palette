/**
 * Paint Palette — Spectral Pigment Mixing & Perceptual Scoring Engine
 * -------------------------------------------------------------------
 * Pure, dependency-free ES6 math module implementing:
 *  1. 16-band Two-Constant Kubelka-Munk subtractive pigment physics (400–700 nm)
 *  2. Normalized CIE 1931 2° Standard Observer × D65 spectral integration
 *  3. Exact sRGB / HEX / HSL / OKLAB color conversions
 *  4. Perceptual 0–100 match scoring & strict 100% recipe validation
 */

// ---------------------------------------------------------------------------
// 1. Spectral Constants: 16 Wavelength Bands (400 nm to 700 nm, step 20 nm)
// ---------------------------------------------------------------------------

const BAND_COUNT = 16;

// CIE 1931 2° color matching functions (400–700 nm, 20 nm step)
const CIE_X_BAR = [
  0.0143, 0.1344, 0.3483, 0.2908, 0.0956, 0.0049, 0.0633, 0.2904,
  0.5945, 0.9163, 1.0622, 0.8544, 0.4479, 0.1649, 0.0468, 0.0114,
];

const CIE_Y_BAR = [
  0.0004, 0.0040, 0.0230, 0.0600, 0.1390, 0.3230, 0.7100, 0.9540,
  0.9950, 0.8700, 0.6310, 0.3810, 0.1750, 0.0610, 0.0170, 0.0041,
];

const CIE_Z_BAR = [
  0.0679, 0.6456, 1.7471, 1.6692, 0.8130, 0.2720, 0.0782, 0.0203,
  0.0039, 0.0017, 0.0008, 0.0002, 0.0000, 0.0000, 0.0000, 0.0000,
];

// CIE Standard Illuminant D65 relative spectral power distribution (400–700 nm)
const ILLUMINANT_D65 = [
  82.8, 93.4, 104.9, 117.8, 115.9, 109.4, 104.8, 104.4,
  100.0, 95.8, 90.0, 87.7, 83.7, 80.2, 78.3, 71.6,
];

// Exact CIE D65 reference white point (Y = 1.0)
const D65_WHITE = Object.freeze({ X: 0.95047, Y: 1.00000, Z: 1.08883 });

/**
 * Precompute normalized spectral integration weights so a perfect diffuser
 * R(λ) = 1.0 maps to exact D65 white -> linear sRGB (1, 1, 1) with zero drift.
 */
const { WEIGHT_X, WEIGHT_Y, WEIGHT_Z } = (() => {
  const rawX = CIE_X_BAR.map((x, i) => x * ILLUMINANT_D65[i]);
  const rawY = CIE_Y_BAR.map((y, i) => y * ILLUMINANT_D65[i]);
  const rawZ = CIE_Z_BAR.map((z, i) => z * ILLUMINANT_D65[i]);

  const sumX = rawX.reduce((a, b) => a + b, 0);
  const sumY = rawY.reduce((a, b) => a + b, 0);
  const sumZ = rawZ.reduce((a, b) => a + b, 0);

  return {
    WEIGHT_X: Object.freeze(rawX.map((v) => (v / sumX) * D65_WHITE.X)),
    WEIGHT_Y: Object.freeze(rawY.map((v) => (v / sumY) * D65_WHITE.Y)),
    WEIGHT_Z: Object.freeze(rawZ.map((v) => (v / sumZ) * D65_WHITE.Z)),
  };
})();

// ---------------------------------------------------------------------------
// 2. Fixed Base Paint Definitions (RYB + Titanium White + Ivory Black)
// ---------------------------------------------------------------------------

/**
 * Raw spectral definitions for the 5 fixed artist pigments.
 *  - reflectance: 16-band opaque reflectance curve R(λ) ∈ (0, 1)
 *  - scattering:  Relative Kubelka-Munk scattering power S (calibrates
 *                 tinting strength so all 5 colors balance smoothly on one 100% bar)
 */
const RAW_PIGMENTS = [
  {
    id: 'red',
    name: 'Crimson Red',
    shortLabel: 'Red',
    scattering: 0.35,
    reflectance: [
      0.090, 0.085, 0.080, 0.055, 0.032, 0.026, 0.026, 0.035,
      0.075, 0.220, 0.600, 0.800, 0.860, 0.880, 0.880, 0.880,
    ],
  },
  {
    id: 'yellow',
    name: 'Cadmium Yellow',
    shortLabel: 'Yellow',
    scattering: 0.65,
    reflectance: [
      0.030, 0.030, 0.040, 0.060, 0.140, 0.450, 0.760, 0.860,
      0.890, 0.900, 0.900, 0.900, 0.900, 0.900, 0.900, 0.900,
    ],
  },
  {
    id: 'blue',
    name: 'Cobalt Blue',
    shortLabel: 'Blue',
    scattering: 0.25,
    reflectance: [
      0.450, 0.620, 0.740, 0.720, 0.580, 0.380, 0.200, 0.090,
      0.032, 0.018, 0.018, 0.025, 0.040, 0.065, 0.100, 0.140,
    ],
  },
  {
    id: 'white',
    name: 'Titanium White',
    shortLabel: 'White',
    scattering: 1.00,
    reflectance: [
      0.955, 0.955, 0.955, 0.955, 0.955, 0.955, 0.955, 0.955,
      0.955, 0.955, 0.955, 0.955, 0.955, 0.955, 0.955, 0.955,
    ],
  },
  {
    id: 'black',
    name: 'Ivory Black',
    shortLabel: 'Black',
    scattering: 0.024,
    reflectance: [
      0.008, 0.008, 0.008, 0.008, 0.008, 0.008, 0.008, 0.008,
      0.008, 0.008, 0.008, 0.008, 0.008, 0.008, 0.008, 0.008,
    ],
  },
];

// ---------------------------------------------------------------------------
// 3. Low-Level Color Space Math (sRGB, Linear RGB, XYZ, HSL, OKLAB)
// ---------------------------------------------------------------------------

const clamp = (val, min, max) => (val < min ? min : val > max ? max : val);

/**
 * Convert a single sRGB channel [0, 1] to linear light [0, 1].
 */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Convert a single linear light channel [0, 1] to gamma-encoded sRGB [0, 1].
 */
export function linearToSrgb(c) {
  const clamped = clamp(c, 0, 1);
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/**
 * Convert CIE XYZ (D65) to linear sRGB [0, 1] (clamped to display gamut).
 */
function xyzToLinearSrgb(X, Y, Z) {
  const r =  3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const g = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  const b =  0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return {
    r: clamp(r, 0, 1),
    g: clamp(g, 0, 1),
    b: clamp(b, 0, 1),
  };
}

/**
 * Convert linear sRGB [0, 1] to Björn Ottosson's perceptual OKLAB space.
 * L ∈ [0, 1], a ∈ [-0.4, 0.4], b ∈ [-0.4, 0.4].
 */
export function linearRgbToOklab(r, g, b) {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

/**
 * Convert 8-bit sRGB { r, g, b } to OKLAB.
 */
export function rgbToOklab({ r, g, b }) {
  return linearRgbToOklab(
    srgbToLinear(clamp(r, 0, 255) / 255),
    srgbToLinear(clamp(g, 0, 255) / 255),
    srgbToLinear(clamp(b, 0, 255) / 255)
  );
}

/**
 * Convert 8-bit sRGB { r, g, b } to uppercase #RRGGBB HEX string.
 */
export function rgbToHex({ r, g, b }) {
  const toByteHex = (v) =>
    Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0').toUpperCase();
  return `#${toByteHex(r)}${toByteHex(g)}${toByteHex(b)}`;
}

/**
 * Parse a #RRGGBB or #RGB HEX string into 8-bit { r, g, b }.
 */
export function hexToRgb(hex) {
  const clean = String(hex).trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean.split('').map((ch) => ch + ch).join('')
      : clean;

  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Invalid HEX color: "${hex}"`);
  }

  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

/**
 * Convert 8-bit sRGB { r, g, b } to integer HSL { h: 0-360, s: 0-100, l: 0-100 }.
 */
export function rgbToHsl({ r, g, b }) {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (delta > 1e-6) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
        break;
      case gn:
        h = ((bn - rn) / delta + 2) * 60;
        break;
      default:
        h = ((rn - gn) / delta + 4) * 60;
        break;
    }
  }

  return {
    h: Math.round(h) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/**
 * Build a standardized ColorDescriptor from 8-bit RGB (and optional recipe).
 */
export function buildColorDescriptor(rgb, recipe = null) {
  const cleanRgb = Object.freeze({
    r: Math.round(clamp(rgb.r, 0, 255)),
    g: Math.round(clamp(rgb.g, 0, 255)),
    b: Math.round(clamp(rgb.b, 0, 255)),
  });

  const hex = rgbToHex(cleanRgb);
  const hsl = Object.freeze(rgbToHsl(cleanRgb));
  const oklab = Object.freeze(rgbToOklab(cleanRgb));

  return Object.freeze({
    hex,
    rgb: cleanRgb,
    rgbString: `rgb(${cleanRgb.r}, ${cleanRgb.g}, ${cleanRgb.b})`,
    hsl,
    hslString: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
    oklab,
    recipe: recipe ? Object.freeze({ ...recipe }) : null,
  });
}

// ---------------------------------------------------------------------------
// 4. Kubelka-Munk Spectral Pipeline & Exported Base Palette
// ---------------------------------------------------------------------------

/**
 * Convert an opaque reflectance spectrum R(λ) and scattering power S
 * into per-band absorption K(λ) = S * (1 - R)^2 / (2R).
 */
function reflectanceToAbsorption(reflectance, scattering) {
  return reflectance.map((R) => {
    const safeR = clamp(R, 0.001, 0.999);
    const ksRatio = ((1 - safeR) * (1 - safeR)) / (2 * safeR);
    return scattering * ksRatio;
  });
}

/**
 * Convert a reflectance spectrum R(λ) to a complete ColorDescriptor.
 */
function spectrumToColorDescriptor(reflectance, recipe = null) {
  let X = 0;
  let Y = 0;
  let Z = 0;

  for (let i = 0; i < BAND_COUNT; i++) {
    const r = reflectance[i];
    X += r * WEIGHT_X[i];
    Y += r * WEIGHT_Y[i];
    Z += r * WEIGHT_Z[i];
  }

  const lin = xyzToLinearSrgb(X, Y, Z);
  const rgb = {
    r: Math.round(linearToSrgb(lin.r) * 255),
    g: Math.round(linearToSrgb(lin.g) * 255),
    b: Math.round(linearToSrgb(lin.b) * 255),
  };

  return buildColorDescriptor(rgb, recipe);
}

/**
 * Precomputed, immutable base paint palette.
 * Each entry exposes exact color codes (derived from its own 100% spectrum)
 * alongside internal spectral K/S constants for mixing.
 */
export const BASE_PALETTE = Object.freeze(
  RAW_PIGMENTS.map((p) => {
    const K = Object.freeze(reflectanceToAbsorption(p.reflectance, p.scattering));
    const singleRecipe = Object.fromEntries(
      RAW_PIGMENTS.map((other) => [other.id, other.id === p.id ? 100 : 0])
    );
    const color = spectrumToColorDescriptor(p.reflectance, singleRecipe);

    return Object.freeze({
      id: p.id,
      name: p.name,
      shortLabel: p.shortLabel,
      hex: color.hex,
      rgb: color.rgb,
      rgbString: color.rgbString,
      hsl: color.hsl,
      hslString: color.hslString,
      oklab: color.oklab,
      // Spectral constants (read-only)
      _K: K,
      _S: p.scattering,
    });
  })
);

export const PIGMENT_IDS = Object.freeze(BASE_PALETTE.map((p) => p.id));

export const PALETTE_BY_ID = Object.freeze(
  Object.fromEntries(BASE_PALETTE.map((p) => [p.id, p]))
);

// ---------------------------------------------------------------------------
// 5. Recipe Validation (Option B: Strict 100% Budget) & Pigment Mixing
// ---------------------------------------------------------------------------

/**
 * Create a clean zero-initialized or default-balanced recipe object.
 */
export function createEmptyRecipe() {
  return Object.fromEntries(PIGMENT_IDS.map((id) => [id, 0]));
}

/**
 * Validate a percentage recipe against the strict 100% budget rule.
 *
 * @param {Record<string, number>} recipe - e.g. { red: 20, yellow: 30, blue: 25, white: 15, black: 10 }
 * @returns {{
 *   valid: boolean,
 *   total: number,
 *   remaining: number,
 *   error: string | null,
 *   cleanRecipe: Record<string, number>,
 *   weights: Record<string, number>
 * }}
 */
export function validateRecipe(recipe) {
  const cleanRecipe = {};
  let total = 0;

  for (const id of PIGMENT_IDS) {
    const raw = recipe?.[id] ?? 0;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return {
        valid: false,
        total: NaN,
        remaining: NaN,
        error: `Invalid percentage for "${id}".`,
        cleanRecipe: createEmptyRecipe(),
        weights: createEmptyRecipe(),
      };
    }
    if (raw < 0) {
      return {
        valid: false,
        total,
        remaining: 100 - total,
        error: `Percentage for "${id}" cannot be negative.`,
        cleanRecipe: createEmptyRecipe(),
        weights: createEmptyRecipe(),
      };
    }
    cleanRecipe[id] = raw;
    total += raw;
  }

  // Round to 4 decimals to eliminate IEEE-754 floating-point noise (e.g., 99.99999999999999)
  const roundedTotal = Math.round(total * 10000) / 10000;
  const remaining = Math.round((100 - roundedTotal) * 10000) / 10000;
  const isExact100 = Math.abs(remaining) < 1e-4;

  const weights = {};
  for (const id of PIGMENT_IDS) {
    weights[id] = roundedTotal > 0 ? cleanRecipe[id] / roundedTotal : 0;
  }

  let error = null;
  if (!isExact100) {
    error =
      remaining > 0
        ? `Allocate ${remaining}% more paint to reach 100%.`
        : `Reduce total paint by ${Math.abs(remaining)}% to reach 100%.`;
  }

  return {
    valid: isExact100,
    total: roundedTotal,
    remaining,
    error,
    cleanRecipe,
    weights,
  };
}

/**
 * Mix base paints using Two-Constant Spectral Kubelka-Munk physics.
 *
 * @param {Record<string, number>} recipe - Percentage per pigment ID.
 * @param {{ strict?: boolean }} [options] - If strict=true (default), requires total === 100%.
 * @returns {Readonly<ColorDescriptor>}
 */
export function mixPigments(recipe, { strict = true } = {}) {
  const check = validateRecipe(recipe);

  if (strict && !check.valid) {
    throw new Error(`Cannot mix invalid recipe: ${check.error}`);
  }
  if (!strict && check.total <= 0) {
    throw new Error('Cannot mix an empty recipe (total paint must be > 0).');
  }

  const mixedReflectance = new Array(BAND_COUNT);

  // Accumulate concentration-weighted scattering S_mix (scalar across bands here)
  let sMix = 0;
  for (const pigment of BASE_PALETTE) {
    sMix += check.weights[pigment.id] * pigment._S;
  }
  const safeS = Math.max(sMix, 1e-9);

  // Per-band absorption K_mix(λ) and opaque Kubelka-Munk reflectance R_∞(λ)
  for (let band = 0; band < BAND_COUNT; band++) {
    let kMix = 0;
    for (const pigment of BASE_PALETTE) {
      const w = check.weights[pigment.id];
      if (w > 0) {
        kMix += w * pigment._K[band];
      }
    }

    const theta = Math.max(0, kMix / safeS);
    // R = 1 + (K/S) - sqrt((K/S)^2 + 2(K/S))
    mixedReflectance[band] = clamp(
      1 + theta - Math.sqrt(theta * theta + 2 * theta),
      0,
      1
    );
  }

  return spectrumToColorDescriptor(mixedReflectance, check.cleanRecipe);
}

// ---------------------------------------------------------------------------
// 6. Perceptual Accuracy Scoring (OKLAB ΔE → 0–100 Score)
// ---------------------------------------------------------------------------

/**
 * Normalize any supported color input (ColorDescriptor, #HEX, or {r,g,b}) into OKLAB.
 */
function toOklab(colorInput) {
  if (colorInput?.oklab) return colorInput.oklab;
  if (typeof colorInput === 'string') return rgbToOklab(hexToRgb(colorInput));
  if (colorInput?.rgb) return rgbToOklab(colorInput.rgb);
  if (typeof colorInput?.r === 'number') return rgbToOklab(colorInput);
  throw new Error('Unsupported color input for perceptual comparison.');
}

/**
 * Compute perceptual similarity between a target color and a player's mixed color.
 *
 * Scoring calibration (OKLAB ΔE):
 *  - ΔE = 0.00  → 100.0 (Exact Match)
 *  - ΔE ≈ 0.02  →  95.7 (Virtually identical)
 *  - ΔE ≈ 0.05  →  89.4 (Strong match)
 *  - ΔE ≈ 0.10  →  79.1 (Close, slight drift)
 *  - ΔE ≈ 0.25  →  50.7 (Noticeably off)
 *  - ΔE ≥ 0.65  →   0.0 (Opposite / completely different)
 *
 * @param {ColorDescriptor | string | {r:number,g:number,b:number}} targetColor
 * @param {ColorDescriptor | string | {r:number,g:number,b:number}} predictedColor
 */
export function evaluateMatch(targetColor, predictedColor) {
  const t = toOklab(targetColor);
  const p = toOklab(predictedColor);

  const dL = p.L - t.L;
  const da = p.a - t.a;
  const db = p.b - t.b;

  const deltaE = Math.sqrt(dL * dL + da * da + db * db);

  // Perceptually calibrated decay curve anchored cleanly at [0, 100]
  const MAX_EFFECTIVE_DELTA_E = 0.65;
  const normalizedDist = clamp(deltaE / MAX_EFFECTIVE_DELTA_E, 0, 1);
  const rawScore = 100 * Math.pow(1 - normalizedDist, 1.4);

  // Snap imperceptible sub-pixel rounding errors (exact recipe match) cleanly to 100
  const exactScore = deltaE < 1e-4 ? 100 : Math.round(rawScore * 10) / 10;
  const score = Math.round(exactScore);

  // Chroma diagnostics (useful for subtle post-game feedback)
  const targetChroma = Math.sqrt(t.a * t.a + t.b * t.b);
  const predictedChroma = Math.sqrt(p.a * p.a + p.b * p.b);
  const deltaChroma = predictedChroma - targetChroma;

  const rank =
    exactScore >= 99.5 ? 'Perfect Match' :
    exactScore >= 95   ? 'Master Mixer' :
    exactScore >= 88   ? 'Sharp Eye' :
    exactScore >= 78   ? 'Close Blend' :
    exactScore >= 60   ? 'Warming Up' :
                         'Off Palette';

  return Object.freeze({
    score,          // Integer 0–100 (headline display)
    exactScore,     // 1-decimal precision 0.0–100.0
    deltaE: Math.round(deltaE * 10000) / 10000,
    rank,
    diagnostics: Object.freeze({
      deltaL: Math.round(dL * 1000) / 1000,           // >0 means player's mix is too light
      deltaChroma: Math.round(deltaChroma * 1000) / 1000, // >0 means too vivid/saturated
    }),
  });
}

// ---------------------------------------------------------------------------
// 7. Helper for Displaying All Required Game Color Codes
// ---------------------------------------------------------------------------

/**
 * Bundle all exact color codes required by the UI after submission:
 *  - baseColors: the 5 fixed starting paints
 *  - goalColor:  today's target swatch
 *  - predictedColor: the player's mixed result
 */
export function buildColorCodeReport(goalColor, predictedColor = null) {
  return Object.freeze({
    baseColors: BASE_PALETTE.map(({ id, name, shortLabel, hex, rgb, rgbString, hslString }) =>
      Object.freeze({ id, name, shortLabel, hex, rgb, rgbString, hslString })
    ),
    goalColor: Object.freeze({
      hex: goalColor.hex,
      rgb: goalColor.rgb,
      rgbString: goalColor.rgbString,
      hslString: goalColor.hslString,
    }),
    predictedColor: predictedColor
      ? Object.freeze({
          hex: predictedColor.hex,
          rgb: predictedColor.rgb,
          rgbString: predictedColor.rgbString,
          hslString: predictedColor.hslString,
        })
      : null,
  });
}
