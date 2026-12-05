/**
 * Paint Palette — Deterministic Daily & Practice Puzzle Generator
 * ----------------------------------------------------------------
 * Pure ES6 module responsible for:
 *  1. Seeded PRNG (xmur3 hash + Mulberry32) identical across all browsers
 *  2. Local-calendar daily keys (YYYY-MM-DD) & DST-safe puzzle numbering
 *  3. O(1) non-repeating hue family scheduling across consecutive days
 *  4. Guaranteed-solvable integer 100% recipes filtered by a perceptual quality gate
 */

import {
  BASE_PALETTE,
  PIGMENT_IDS,
  createEmptyRecipe,
  validateRecipe,
  mixPigments,
  evaluateMatch,
} from './colorEngine.js';

// ---------------------------------------------------------------------------
// 1. Configuration & Constants
// ---------------------------------------------------------------------------

/** Puzzle #1 anchor date (YYYY-MM-DD). */
export const LAUNCH_DATE = '2026-12-05';

/** Versioned salt so future physics changes can cleanly namespace seeds. */
const SEED_SALT = 'PAINT_PALETTE_CORE_V1';

const MS_PER_DAY = 86_400_000;

/**
 * Four high-level hue families rotated via non-repeating 4-day blocks:
 *  - warm:        Red + Yellow dominant (oranges, corals, peaches, ochres)
 *  - cool_green:  Yellow + Blue dominant (greens, teals, mints, olives)
 *  - violet:      Red + Blue dominant (purples, plums, lavenders, indigos)
 *  - earth_triad: Balanced 3-chromatic mixes (terracottas, sages, slates, umbers)
 */
const HUE_FAMILIES = Object.freeze([
  'warm',
  'cool_green',
  'violet',
  'earth_triad',
]);

const CHROMATIC_PAIRS = Object.freeze({
  warm: ['red', 'yellow'],
  cool_green: ['yellow', 'blue'],
  violet: ['red', 'blue'],
});

const ARCHETYPES = Object.freeze({
  vivid_blend: {
    id: 'vivid_blend',
    label: 'Vivid Blend',
    minChroma: 0.085,
    minL: 0.28,
    maxL: 0.86,
  },
  soft_tint: {
    id: 'soft_tint',
    label: 'Soft Pastel',
    minChroma: 0.035,
    minL: 0.62,
    maxL: 0.90,
  },
  deep_shade: {
    id: 'deep_shade',
    label: 'Deep Shade',
    minChroma: 0.030,
    minL: 0.18,
    maxL: 0.48,
  },
  muted_tone: {
    id: 'muted_tone',
    label: 'Muted Studio Tone',
    minChroma: 0.020,
    minL: 0.30,
    maxL: 0.78,
  },
  earth_complex: {
    id: 'earth_complex',
    label: 'Painter’s Earth',
    minChroma: 0.015,
    minL: 0.24,
    maxL: 0.76,
  },
});

/** Minimum OKLAB ΔE from any single pure base paint (prevents trivial targets). */
const MIN_DISTANCE_FROM_BASE = 0.085;

/** Minimum percentage for any pigment included in a secret recipe. */
const MIN_ACTIVE_SHARE = 5;

// ---------------------------------------------------------------------------
// 2. Date Keys & DST-Safe Daily Indexing
// ---------------------------------------------------------------------------

/**
 * Format a JS Date into local calendar 'YYYY-MM-DD' (Wordle-style midnight reset).
 */
export function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parse and strictly validate a 'YYYY-MM-DD' date key into UTC midnight ms.
 * Using UTC timestamps eliminates Daylight Saving Time off-by-one drift.
 */
export function parseDateKeyToUtcMs(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error(`Invalid dateKey "${dateKey}". Expected format YYYY-MM-DD.`);
  }

  const [y, m, d] = dateKey.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d);
  const check = new Date(utcMs);

  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`Calendar date "${dateKey}" does not exist.`);
  }

  return utcMs;
}

/**
 * Compute 1-based daily puzzle number relative to LAUNCH_DATE.
 */
export function getPuzzleNumber(dateKey = getLocalDateKey()) {
  const launchMs = parseDateKeyToUtcMs(LAUNCH_DATE);
  const targetMs = parseDateKeyToUtcMs(dateKey);
  return Math.round((targetMs - launchMs) / MS_PER_DAY) + 1;
}

/**
 * Milliseconds remaining until the player's next local midnight.
 */
export function getMsUntilNextDaily(now = new Date()) {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0
  );
  return Math.max(0, nextMidnight.getTime() - now.getTime());
}

// ---------------------------------------------------------------------------
// 3. Deterministic Seeded PRNG (xmur3 + Mulberry32)
// ---------------------------------------------------------------------------

/**
 * Hash an arbitrary string into a well-distributed 32-bit unsigned integer.
 */
function xmur3Hash(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Create a deterministic PRNG instance from any seed string.
 */
export function createSeededRng(seedString) {
  let state = xmur3Hash(`${SEED_SALT}::${seedString}`);

  /** Uniform float in [0, 1). */
  function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max). */
  function range(min, max) {
    return min + next() * (max - min);
  }

  /** Inclusive integer in [min, max]. */
  function int(min, max) {
    return Math.floor(range(min, max + 1));
  }

  /** Pick a uniform random element from an array. */
  function pick(array) {
    return array[Math.floor(next() * array.length)];
  }

  /** Pick from [{ value, weight }] entries. */
  function weightedPick(entries) {
    const total = entries.reduce((sum, e) => sum + e.weight, 0);
    let cursor = next() * total;
    for (const entry of entries) {
      cursor -= entry.weight;
      if (cursor <= 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }

  return Object.freeze({ next, range, int, pick, weightedPick });
}

// ---------------------------------------------------------------------------
// 4. O(1) Non-Repeating Hue Family Schedule
// ---------------------------------------------------------------------------

/**
 * Compute a raw Fisher-Yates permutation of [0, 1, 2, 3] for a 4-day block.
 */
function rawBlockPermutation(blockIndex) {
  const rng = createSeededRng(`HUE_BLOCK_${blockIndex}`);
  const arr = [0, 1, 2, 3];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Resolve the hue family for any dayIndex without consecutive-day repeats.
 * Because seam adjustment only swaps indices 0 and 1, index 3 of every block
 * is invariant — guaranteeing zero recursion and O(1) lookup.
 */
function getScheduledHueFamily(dayIndex) {
  const blockSize = HUE_FAMILIES.length;
  const blockIndex = Math.floor(dayIndex / blockSize);
  const slot = ((dayIndex % blockSize) + blockSize) % blockSize;

  const perm = rawBlockPermutation(blockIndex);
  const prevBlockLast = rawBlockPermutation(blockIndex - 1)[blockSize - 1];

  if (perm[0] === prevBlockLast) {
    [perm[0], perm[1]] = [perm[1], perm[0]];
  }

  return HUE_FAMILIES[perm[slot]];
}

// ---------------------------------------------------------------------------
// 5. Exact 100% Integer Recipe Allocation (Largest Remainder Method)
// ---------------------------------------------------------------------------

/**
 * Convert positive continuous weights for a subset of pigments into exact
 * integer percentages totaling 100%, with each active pigment >= minShare.
 */
function allocateIntegerRecipe(activeWeights, minShare = MIN_ACTIVE_SHARE) {
  const activeIds = Object.keys(activeWeights).filter(
    (id) => activeWeights[id] > 0 && PIGMENT_IDS.includes(id)
  );

  if (activeIds.length === 0) {
    throw new Error('At least one active pigment is required.');
  }

  const budget = 100 - activeIds.length * minShare;
  if (budget < 0) {
    throw new Error('minShare exceeds 100% budget for active pigments.');
  }

  const weightSum = activeIds.reduce((sum, id) => sum + activeWeights[id], 0);
  const rows = activeIds.map((id, order) => {
    const exact = (activeWeights[id] / weightSum) * budget;
    const base = Math.floor(exact);
    return { id, order, base, remainder: exact - base };
  });

  let leftover = budget - rows.reduce((sum, r) => sum + r.base, 0);

  // Distribute leftover 1% units by largest remainder (deterministic tie-break)
  rows
    .slice()
    .sort((a, b) => b.remainder - a.remainder || a.order - b.order)
    .forEach((row) => {
      if (leftover > 0) {
        row.base += 1;
        leftover -= 1;
      }
    });

  const recipe = createEmptyRecipe();
  for (const row of rows) {
    recipe[row.id] = minShare + row.base;
  }

  const validation = validateRecipe(recipe);
  if (!validation.valid) {
    throw new Error(`Internal allocation invariant violated: ${validation.error}`);
  }

  return Object.freeze(recipe);
}

// ---------------------------------------------------------------------------
// 6. Archetype Recipe Samplers & Perceptual Quality Gate
// ---------------------------------------------------------------------------

/**
 * Sample continuous pigment weights tailored to a hue family and archetype.
 */
function sampleCandidateWeights(rng, hueFamily, archetypeId) {
  if (hueFamily === 'earth_triad' || archetypeId === 'earth_complex') {
    const w = {
      red: rng.range(12, 45),
      yellow: rng.range(12, 45),
      blue: rng.range(10, 42),
    };
    if (rng.next() < 0.7) w.white = rng.range(10, 45);
    if (rng.next() < 0.45) w.black = rng.range(4, 18);
    return w;
  }

  const [c1, c2] = CHROMATIC_PAIRS[hueFamily];

  switch (archetypeId) {
    case 'vivid_blend': {
      // Strong secondary blend; optional light touch of white
      const ratio = rng.range(0.18, 0.82);
      const w = {
        [c1]: ratio * 85,
        [c2]: (1 - ratio) * 85,
      };
      if (rng.next() < 0.45) {
        w.white = rng.range(8, 25);
      }
      return w;
    }

    case 'soft_tint': {
      // Generous Titanium White lifting 1 or 2 chromatics into pastel territory
      const useTwo = rng.next() < 0.72;
      const w = { white: rng.range(42, 74) };
      if (useTwo) {
        const ratio = rng.range(0.2, 0.8);
        const chromaPool = 100 - w.white;
        w[c1] = chromaPool * ratio;
        w[c2] = chromaPool * (1 - ratio);
      } else {
        w[rng.pick([c1, c2])] = 100 - w.white;
      }
      if (rng.next() < 0.25) {
        w.black = rng.range(4, 9);
      }
      return w;
    }

    case 'deep_shade': {
      // Controlled Ivory Black deepening rich jewel tones (calibrated for KM tint strength)
      const useTwo = rng.next() < 0.75;
      const w = { black: rng.range(10, 28) };
      if (useTwo) {
        const ratio = rng.range(0.2, 0.8);
        const chromaPool = 100 - w.black;
        w[c1] = chromaPool * ratio;
        w[c2] = chromaPool * (1 - ratio);
      } else {
        w[rng.pick([c1, c2])] = 100 - w.black;
      }
      if (rng.next() < 0.35) {
        w.white = rng.range(8, 22);
      }
      return w;
    }

    case 'muted_tone':
    default: {
      // Sophisticated desaturated studio tone: 2 chromatics + white + black
      const ratio = rng.range(0.2, 0.8);
      const chromaPool = rng.range(38, 65);
      return {
        [c1]: chromaPool * ratio,
        [c2]: chromaPool * (1 - ratio),
        white: rng.range(18, 45),
        black: rng.range(6, 20),
      };
    }
  }
}

/**
 * Pick an archetype appropriate for the chosen hue family.
 */
function pickArchetype(rng, hueFamily) {
  if (hueFamily === 'earth_triad') {
    return 'earth_complex';
  }
  return rng.weightedPick([
    { value: 'vivid_blend', weight: 32 },
    { value: 'soft_tint', weight: 24 },
    { value: 'deep_shade', weight: 20 },
    { value: 'muted_tone', weight: 24 },
  ]);
}

/**
 * Verify that a mixed target color is playable, non-trivial, and visually distinct.
 */
function passesQualityGate(color, archetype) {
  const { L, a, b } = color.oklab;
  const chroma = Math.sqrt(a * a + b * b);

  if (L < archetype.minL || L > archetype.maxL) return false;
  if (chroma < archetype.minChroma) return false;

  // Reject colors that look nearly identical to a pure starting base paint
  for (const base of BASE_PALETTE) {
    const { deltaE } = evaluateMatch(base, color);
    if (deltaE < MIN_DISTANCE_FROM_BASE) return false;
  }

  return true;
}

/**
 * Core deterministic puzzle builder shared by Daily and Practice modes.
 */
function buildPuzzleFromSeed({ mode, seed, hueFamily, dateKey = null, puzzleNumber = null }) {
  const rng = createSeededRng(seed);
  const archetypeId = pickArchetype(rng, hueFamily);
  const archetype = ARCHETYPES[archetypeId];

  const MAX_ATTEMPTS = 40;
  let chosenRecipe = null;
  let chosenColor = null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rawWeights = sampleCandidateWeights(rng, hueFamily, archetypeId);
    const recipe = allocateIntegerRecipe(rawWeights, MIN_ACTIVE_SHARE);
    const color = mixPigments(recipe, { strict: true });

    if (passesQualityGate(color, archetype)) {
      chosenRecipe = recipe;
      chosenColor = color;
      break;
    }
  }

  // Deterministic guaranteed-valid fallback (rarely hit, ensures zero crashes)
  if (!chosenRecipe || !chosenColor) {
    const fallbackByFamily = {
      warm:        { red: 35, yellow: 45, blue: 0,  white: 20, black: 0  },
      cool_green:  { red: 0,  yellow: 45, blue: 35, white: 20, black: 0  },
      violet:      { red: 35, yellow: 0,  blue: 35, white: 30, black: 0  },
      earth_triad: { red: 30, yellow: 30, blue: 15, white: 20, black: 5  },
    };
    chosenRecipe = Object.freeze(fallbackByFamily[hueFamily] ?? fallbackByFamily.warm);
    chosenColor = mixPigments(chosenRecipe, { strict: true });
  }

  const activePigmentCount = PIGMENT_IDS.filter((id) => chosenRecipe[id] > 0).length;

  return Object.freeze({
    mode,
    puzzleNumber,
    dateKey,
    seed,
    hueFamily,
    archetype: archetype.id,
    archetypeLabel: archetype.label,
    activePigmentCount,
    goalColor: chosenColor,
    solutionRecipe: chosenRecipe,
    basePalette: BASE_PALETTE,
  });
}

// ---------------------------------------------------------------------------
// 7. Public Puzzle Generators
// ---------------------------------------------------------------------------

/**
 * Generate the deterministic Daily Puzzle for a given 'YYYY-MM-DD' date key.
 * Defaults to the player's current local calendar date.
 */
export function getDailyPuzzle(dateKey = getLocalDateKey()) {
  // Validate dateKey and compute integer day index from launch
  const puzzleNumber = getPuzzleNumber(dateKey);
  const dayIndex = puzzleNumber - 1;
  const hueFamily = getScheduledHueFamily(dayIndex);

  return buildPuzzleFromSeed({
    mode: 'daily',
    seed: `DAILY_${dateKey}`,
    hueFamily,
    dateKey,
    puzzleNumber,
  });
}

/**
 * Generate a Practice / Endless puzzle from any custom seed (or random timestamp seed).
 * Ready for future Practice Mode without changing any core game code.
 */
export function getPracticePuzzle(customSeed = null) {
  const seed =
    customSeed != null
      ? `PRACTICE_${String(customSeed)}`
      : `PRACTICE_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;

  const rng = createSeededRng(`${seed}_FAMILY`);
  const hueFamily = rng.pick(HUE_FAMILIES);

  return buildPuzzleFromSeed({
    mode: 'practice',
    seed,
    hueFamily,
    dateKey: null,
    puzzleNumber: null,
  });
}
