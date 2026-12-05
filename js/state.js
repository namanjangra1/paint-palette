/**
 * Paint Palette — Reactive Game State Store & Persistence Layer
 * --------------------------------------------------------------
 * Pure, DOM-free ES6 state manager implementing:
 *  1. Strict 100% pigment budget enforcement (sliders, steppers & unified bar handles)
 *  2. Immutable state snapshots with pub/sub listener subscriptions
 *  3. Versioned localStorage persistence (daily history, in-progress drafts, theme)
 *  4. DST-safe streak & score analytics + midnight daily rollover support
 */

import {
  PIGMENT_IDS,
  createEmptyRecipe,
  validateRecipe,
  mixPigments,
  evaluateMatch,
  buildColorCodeReport,
} from './colorEngine.js';

import {
  getDailyPuzzle,
  getPracticePuzzle,
  getLocalDateKey,
  parseDateKeyToUtcMs,
} from './dailyGenerator.js';

// ---------------------------------------------------------------------------
// 1. Storage Constants & Schema
// ---------------------------------------------------------------------------

const STORAGE_VERSION = 1;
const STORAGE_KEY_STORE = 'paint_palette_store_v1';
const STORAGE_KEY_THEME = 'paint_palette_theme'; // Shared with index.html pre-paint script

export const VALID_THEMES = Object.freeze(['normal', 'light', 'dark']);

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// 2. Safe Storage Adapter (Private-Mode & Quota Resilient)
// ---------------------------------------------------------------------------

const storage = {
  readJson(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  writeJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  readString(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  writeString(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
};

function createEmptyPersistedData() {
  return {
    version: STORAGE_VERSION,
    history: {}, // { [dateKey]: { recipe, score, exactScore, deltaE, rank, submittedAt } }
    drafts: {},  // { [dateKey]: { red, yellow, blue, white, black } }
  };
}

/**
 * Sanitize any raw recipe object into valid integers summing to <= 100.
 */
function sanitizeRecipe(rawRecipe) {
  const clean = createEmptyRecipe();
  if (!rawRecipe || typeof rawRecipe !== 'object') return clean;

  let runningTotal = 0;
  for (const id of PIGMENT_IDS) {
    const num = Number(rawRecipe[id]);
    const clamped = Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
    const allowed = Math.min(clamped, 100 - runningTotal);
    clean[id] = allowed;
    runningTotal += allowed;
  }
  return clean;
}

function loadPersistedData() {
  const raw = storage.readJson(STORAGE_KEY_STORE);
  if (!raw || typeof raw !== 'object' || raw.version !== STORAGE_VERSION) {
    return createEmptyPersistedData();
  }

  const history = {};
  if (raw.history && typeof raw.history === 'object') {
    for (const [dateKey, entry] of Object.entries(raw.history)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !entry?.recipe) continue;
      const recipe = sanitizeRecipe(entry.recipe);
      if (!validateRecipe(recipe).valid) continue;

      history[dateKey] = {
        recipe,
        score: Number(entry.score) || 0,
        exactScore: Number(entry.exactScore) || 0,
        deltaE: Number(entry.deltaE) || 0,
        rank: typeof entry.rank === 'string' ? entry.rank : 'Submitted',
        submittedAt: typeof entry.submittedAt === 'string' ? entry.submittedAt : null,
      };
    }
  }

  const drafts = {};
  if (raw.drafts && typeof raw.drafts === 'object') {
    for (const [dateKey, draft] of Object.entries(raw.drafts)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      drafts[dateKey] = sanitizeRecipe(draft);
    }
  }

  return { version: STORAGE_VERSION, history, drafts };
}

function loadInitialTheme() {
  const saved = storage.readString(STORAGE_KEY_THEME);
  return VALID_THEMES.includes(saved) ? saved : 'normal';
}

// ---------------------------------------------------------------------------
// 3. Derived Analytics & Unified Bar Geometry Helpers
// ---------------------------------------------------------------------------

/**
 * Compute player streak and score metrics from daily history (DST-safe UTC day diffs).
 */
function computeStats(history, todayKey) {
  const keys = Object.keys(history).sort(); // ISO YYYY-MM-DD sorts chronologically
  const played = keys.length;

  if (played === 0) {
    return Object.freeze({
      played: 0,
      currentStreak: 0,
      bestStreak: 0,
      averageScore: 0,
      bestScore: 0,
    });
  }

  let sumScore = 0;
  let bestScore = 0;
  let bestStreak = 0;
  let run = 0;
  let prevUtc = null;

  for (const key of keys) {
    const score = history[key].exactScore ?? history[key].score;
    sumScore += score;
    if (score > bestScore) bestScore = score;

    const utc = parseDateKeyToUtcMs(key);
    if (prevUtc !== null && Math.round((utc - prevUtc) / MS_PER_DAY) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
    prevUtc = utc;
  }

  // Current streak stays alive if the latest play was today or yesterday
  const todayUtc = parseDateKeyToUtcMs(todayKey);
  const lastUtc = parseDateKeyToUtcMs(keys[keys.length - 1]);
  const daysSinceLast = Math.round((todayUtc - lastUtc) / MS_PER_DAY);
  const currentStreak = daysSinceLast <= 1 ? run : 0;

  return Object.freeze({
    played,
    currentStreak,
    bestStreak,
    averageScore: Math.round((sumScore / played) * 10) / 10,
    bestScore: Math.round(bestScore * 10) / 10,
  });
}

/**
 * Compute layout coordinates (0–100%) for every segment on the unified paint bar.
 * Keeps drag-hit calculations in app.js 100% consistent with store state.
 */
function computeBarSegments(recipe, remaining) {
  let cursor = 0;
  const activeIds = PIGMENT_IDS.filter((id) => recipe[id] > 0);
  const lastActiveId = activeIds.length > 0 ? activeIds[activeIds.length - 1] : null;

  return Object.freeze(
    PIGMENT_IDS.map((id) => {
      const value = recipe[id];
      const start = cursor;
      const end = cursor + value;
      cursor = end;

      return Object.freeze({
        id,
        value,
        start,
        end,
        isEmpty: value <= 0,
        isRightmostActive: id === lastActiveId,
        maxDirectValue: value + remaining,
      });
    })
  );
}

/**
 * Deterministically construct the full post-submission bundle from a valid recipe.
 */
function buildSubmissionBundle(puzzle, recipe, submittedAt = new Date().toISOString()) {
  const predictedColor = mixPigments(recipe, { strict: true });
  const evaluation = evaluateMatch(puzzle.goalColor, predictedColor);
  const colorCodes = buildColorCodeReport(puzzle.goalColor, predictedColor);

  return Object.freeze({
    recipe: Object.freeze({ ...recipe }),
    predictedColor,
    evaluation,
    colorCodes,
    submittedAt,
  });
}

// ---------------------------------------------------------------------------
// 4. Reactive Store Factory
// ---------------------------------------------------------------------------

/**
 * Create the Paint Palette state store.
 *
 * @param {{ dateKey?: string }} [options]
 */
export function createGameStore({ dateKey = getLocalDateKey() } = {}) {
  const persisted = loadPersistedData();
  const listeners = new Set();

  let theme = loadInitialTheme();
  let puzzle = null;
  let recipe = createEmptyRecipe();
  let status = 'mixing'; // 'mixing' | 'submitted'
  let submission = null;
  let cachedSnapshot = null;

  // --- Internal Helpers ---

  function persistStore() {
    // Keep only the 7 most recent drafts to prevent stale bloat
    const draftKeys = Object.keys(persisted.drafts).sort();
    while (draftKeys.length > 7) {
      const oldest = draftKeys.shift();
      delete persisted.drafts[oldest];
    }
    storage.writeJson(STORAGE_KEY_STORE, persisted);
  }

  function saveCurrentDraft() {
    if (puzzle?.mode === 'daily' && puzzle.dateKey && status === 'mixing') {
      persisted.drafts[puzzle.dateKey] = { ...recipe };
      persistStore();
    }
  }

  function buildSnapshot() {
    const validation = validateRecipe(recipe);
    const segments = computeBarSegments(recipe, validation.remaining);
    const todayKey = getLocalDateKey();
    const stats = computeStats(persisted.history, todayKey);
    const colorCodes = submission
      ? submission.colorCodes
      : buildColorCodeReport(puzzle.goalColor, null);

    return Object.freeze({
      theme,
      puzzle,
      status,
      isLocked: status === 'submitted',
      recipe: Object.freeze({ ...recipe }),
      validation: Object.freeze({
        valid: validation.valid,
        total: validation.total,
        remaining: validation.remaining,
        error: validation.error,
      }),
      segments,
      submission,
      colorCodes,
      stats,
    });
  }

  function emit(reason = 'update') {
    cachedSnapshot = buildSnapshot();
    for (const listener of listeners) {
      listener(cachedSnapshot, reason);
    }
  }

  function hydrateDailyPuzzle(targetDateKey) {
    puzzle = getDailyPuzzle(targetDateKey);
    const completed = persisted.history[targetDateKey];

    if (completed) {
      recipe = sanitizeRecipe(completed.recipe);
      status = 'submitted';
      submission = buildSubmissionBundle(
        puzzle,
        recipe,
        completed.submittedAt ?? undefined
      );
    } else {
      const savedDraft = persisted.drafts[targetDateKey];
      recipe = savedDraft ? sanitizeRecipe(savedDraft) : createEmptyRecipe();
      status = 'mixing';
      submission = null;
    }
  }

  // Boot initial daily puzzle
  hydrateDailyPuzzle(dateKey);
  cachedSnapshot = buildSnapshot();

  // --- Public Actions ---

  /**
   * Subscribe to state snapshots. Returns an unsubscribe function.
   */
  function subscribe(listener, { immediate = false } = {}) {
    if (typeof listener !== 'function') {
      throw new TypeError('Store subscriber must be a function.');
    }
    listeners.add(listener);
    if (immediate) {
      listener(cachedSnapshot, 'init');
    }
    return () => listeners.delete(listener);
  }

  /**
   * Read the current frozen state snapshot.
   */
  function getState() {
    return cachedSnapshot;
  }

  /**
   * Switch visual appearance mode ('normal' | 'light' | 'dark').
   */
  function setTheme(nextTheme) {
    if (!VALID_THEMES.includes(nextTheme) || nextTheme === theme) return false;
    theme = nextTheme;
    storage.writeString(STORAGE_KEY_THEME, theme);
    emit('theme');
    return true;
  }

  /**
   * Set a single pigment percentage under Option B (strict <= 100% cap).
   * Clamps automatically so total allocation never exceeds 100%.
   */
  function setPigment(pigmentId, rawValue) {
    if (status === 'submitted') return false;
    if (!PIGMENT_IDS.includes(pigmentId)) return false;

    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return false;

    const otherSum = PIGMENT_IDS.reduce(
      (sum, id) => (id === pigmentId ? sum : sum + recipe[id]),
      0
    );
    const maxAllowed = Math.max(0, 100 - otherSum);
    const clamped = Math.max(0, Math.min(maxAllowed, Math.round(parsed)));

    if (clamped === recipe[pigmentId]) return false;

    recipe = { ...recipe, [pigmentId]: clamped };
    saveCurrentDraft();
    emit('recipe');
    return true;
  }

  /**
   * Adjust a pigment by a signed integer delta (e.g., -5, -1, +1, +5).
   */
  function nudgePigment(pigmentId, delta) {
    if (status === 'submitted' || !PIGMENT_IDS.includes(pigmentId)) return false;
    return setPigment(pigmentId, recipe[pigmentId] + delta);
  }

  /**
   * Drag a pigment segment's right boundary directly on the unified 100% bar.
   *
   * Behavior:
   *  - Growing consumes open budget first; if the bar is full, smoothly pushes
   *    into active segments to the right.
   *  - Shrinking an interior boundary on a 100%-full bar transfers paint directly
   *    to the next active pigment on the right (keeping the bar locked at 100%).
   *  - Shrinking while open budget exists (or dragging the rightmost active edge
   *    leftward) releases paint back into the unallocated track.
   *
   * @param {string} pigmentId - Segment whose right handle is dragged
   * @param {number} targetEdgePercent - Desired right-edge position on [0, 100]
   */
  function dragSegmentHandle(pigmentId, targetEdgePercent) {
    if (status === 'submitted') return false;

    const idx = PIGMENT_IDS.indexOf(pigmentId);
    if (idx === -1) return false;

    let prefixSum = 0;
    for (let i = 0; i < idx; i++) {
      prefixSum += recipe[PIGMENT_IDS[i]];
    }

    const currentVal = recipe[pigmentId];
    const currentEnd = prefixSum + currentVal;
    const clampedEdge = Math.max(
      prefixSum,
      Math.min(100, Math.round(targetEdgePercent))
    );
    const delta = clampedEdge - currentEnd;

    if (delta === 0) return false;

    const next = { ...recipe };
    const totalNow = PIGMENT_IDS.reduce((sum, id) => sum + next[id], 0);
    const remaining = Math.max(0, 100 - totalNow);

    if (delta > 0) {
      // 1. Consume open unallocated budget first
      const fromOpen = Math.min(delta, remaining);
      let stillNeeded = delta - fromOpen;
      let borrowed = 0;

      // 2. If bar is full, compress downstream active pigments to the right
      if (stillNeeded > 0) {
        for (let i = idx + 1; i < PIGMENT_IDS.length && stillNeeded > 0; i++) {
          const rightId = PIGMENT_IDS[i];
          const available = next[rightId];
          if (available <= 0) continue;

          const take = Math.min(available, stillNeeded);
          next[rightId] -= take;
          borrowed += take;
          stillNeeded -= take;
        }
      }

      const gained = fromOpen + borrowed;
      if (gained === 0) return false;
      next[pigmentId] += gained;
    } else {
      // Shrinking (delta < 0)
      const shrink = Math.min(currentVal, -delta);
      if (shrink === 0) return false;

      // Locate first active segment to the right
      let nextActiveRightId = null;
      for (let i = idx + 1; i < PIGMENT_IDS.length; i++) {
        if (next[PIGMENT_IDS[i]] > 0) {
          nextActiveRightId = PIGMENT_IDS[i];
          break;
        }
      }

      next[pigmentId] -= shrink;

      // If bar is full and dragging an interior seam leftward, hand off to right neighbor
      if (remaining === 0 && nextActiveRightId !== null) {
        next[nextActiveRightId] += shrink;
      }
    }

    recipe = next;
    saveCurrentDraft();
    emit('recipe');
    return true;
  }

  /**
   * Clear all pigment allocations back to 0%.
   */
  function resetRecipe() {
    if (status === 'submitted') return false;
    const isAlreadyEmpty = PIGMENT_IDS.every((id) => recipe[id] === 0);
    if (isAlreadyEmpty) return false;

    recipe = createEmptyRecipe();
    saveCurrentDraft();
    emit('recipe');
    return true;
  }

  /**
   * Distribute 100% evenly across all base pigments (e.g., 20% each for 5 paints).
   */
  function splitEvenly() {
    if (status === 'submitted') return false;

    const count = PIGMENT_IDS.length;
    const base = Math.floor(100 / count);
    let remainder = 100 - base * count;

    const next = createEmptyRecipe();
    for (const id of PIGMENT_IDS) {
      next[id] = base + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
    }

    recipe = next;
    saveCurrentDraft();
    emit('recipe');
    return true;
  }

  /**
   * Lock and score the player's mix (requires strict 100% allocation).
   * Returns the submission bundle, or null if invalid/already submitted.
   */
  function submitMix() {
    if (status === 'submitted') return null;

    const check = validateRecipe(recipe);
    if (!check.valid) return null;

    const submittedAt = new Date().toISOString();
    submission = buildSubmissionBundle(puzzle, check.cleanRecipe, submittedAt);
    status = 'submitted';

    // Persist completed daily puzzle & clear its draft
    if (puzzle.mode === 'daily' && puzzle.dateKey) {
      persisted.history[puzzle.dateKey] = {
        recipe: { ...check.cleanRecipe },
        score: submission.evaluation.score,
        exactScore: submission.evaluation.exactScore,
        deltaE: submission.evaluation.deltaE,
        rank: submission.evaluation.rank,
        submittedAt,
      };
      delete persisted.drafts[puzzle.dateKey];
      persistStore();
    }

    emit('submit');
    return submission;
  }

  /**
   * Check if the local calendar crossed midnight and load the new daily puzzle.
   */
  function syncDailyRollover() {
    if (puzzle.mode !== 'daily') return false;
    const todayKey = getLocalDateKey();
    if (todayKey === puzzle.dateKey) return false;

    hydrateDailyPuzzle(todayKey);
    emit('rollover');
    return true;
  }

  /**
   * Load a specific daily puzzle by date key (foundation for future Archive Mode).
   */
  function loadDailyPuzzle(targetDateKey = getLocalDateKey()) {
    hydrateDailyPuzzle(targetDateKey);
    emit('puzzle');
    return cachedSnapshot;
  }

  /**
   * Load an unranked Practice puzzle (foundation for future Practice Mode).
   */
  function loadPracticePuzzle(customSeed = null) {
    puzzle = getPracticePuzzle(customSeed);
    recipe = createEmptyRecipe();
    status = 'mixing';
    submission = null;
    emit('puzzle');
    return cachedSnapshot;
  }

  return Object.freeze({
    subscribe,
    getState,
    setTheme,
    setPigment,
    nudgePigment,
    dragSegmentHandle,
    resetRecipe,
    splitEvenly,
    submitMix,
    syncDailyRollover,
    loadDailyPuzzle,
    loadPracticePuzzle,
  });
}
