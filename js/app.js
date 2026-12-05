/**
 * Paint Palette — Main UI Controller & Interaction Layer
 * -------------------------------------------------------
 * Connects the pure game modules (colorEngine, dailyGenerator, state)
 * to the DOM with:
 *  1. Direct pointer-capture & keyboard dragging on the unified 100% paint bar
 *  2. Synchronized strict-budget sliders, steppers, and live budget telemetry
 *  3. 3-mode Liquid Glass theme switching (Normal / Light / Dark)
 *  4. Animated post-submit reveal, OKLAB diagnostics & one-click code copy
 *  5. Live midnight countdown & automatic daily puzzle rollover
 */

import {
  BASE_PALETTE,
  PALETTE_BY_ID,
  PIGMENT_IDS,
} from './colorEngine.js';

import { getMsUntilNextDaily } from './dailyGenerator.js';
import { createGameStore } from './state.js';

// ---------------------------------------------------------------------------
// 1. Constants & Theme Chrome Colors
// ---------------------------------------------------------------------------

const THEME_META_COLORS = Object.freeze({
  normal: '#e7e3db',
  light: '#f4f7fc',
  dark: '#090b10',
});

const SCORE_RING_CIRCUMFERENCE = 2 * Math.PI * 50; // r="50" in index.html (~314.16)

// ---------------------------------------------------------------------------
// 2. DOM Reference Registry
// ---------------------------------------------------------------------------

function queryDom() {
  const byId = (id) => document.getElementById(id);

  const segments = {};
  const segmentLabels = {};
  const segmentHandles = {};
  const cards = {};
  const ranges = {};
  const outputs = {};
  const hexLabels = {};
  const nameLabels = {};
  const stepButtons = {};

  for (const id of PIGMENT_IDS) {
    segments[id] = document.querySelector(`.paint-segment[data-pigment="${id}"]`);
    segmentLabels[id] = document.querySelector(`[data-seg-label="${id}"]`);
    segmentHandles[id] = document.querySelector(`.segment-handle[data-handle-for="${id}"]`);
    cards[id] = document.querySelector(`[data-pigment-card="${id}"]`);
    ranges[id] = document.querySelector(`[data-range="${id}"]`);
    outputs[id] = document.querySelector(`[data-pct-output="${id}"]`);
    hexLabels[id] = document.querySelector(`[data-hex="${id}"]`);
    nameLabels[id] = document.querySelector(`[data-name="${id}"]`);
    stepButtons[id] = Array.from(
      document.querySelectorAll(`.step-btn[data-pigment="${id}"]`)
    );
  }

  return {
    metaThemeColor: document.querySelector('meta[name="theme-color"]'),

    // Header & Theme
    puzzleNumber: byId('puzzle-number'),
    puzzleDate: byId('puzzle-date'),
    themeSwitcher: byId('theme-switcher'),
    themeButtons: Array.from(document.querySelectorAll('.theme-btn[data-theme-choice]')),
    btnHelp: byId('btn-help'),
    helpModal: byId('help-modal'),
    btnCloseHelp: byId('btn-close-help'),

    // Target & Reveal Swatch Stage
    gameStatusPill: byId('game-status-pill'),
    dailyCountdown: byId('daily-countdown'),
    countdownTimer: byId('countdown-timer'),
    swatchCanvas: byId('swatch-canvas'),
    goalSwatch: byId('goal-swatch'),
    goalSwatchCode: byId('goal-swatch-code'),
    predictedSwatch: byId('predicted-swatch'),
    predictedSwatchCode: byId('predicted-swatch-code'),
    blindHint: byId('blind-hint'),

    // Budget & Unified Bar
    budgetReadout: byId('budget-readout'),
    budgetTotal: byId('budget-total'),
    budgetRemaining: byId('budget-remaining'),
    unifiedBar: byId('unified-paint-bar'),
    unallocatedSegment: byId('unallocated-segment'),
    unallocatedLabel: byId('unallocated-label'),

    // Per-Pigment Maps
    segments,
    segmentLabels,
    segmentHandles,
    cards,
    ranges,
    outputs,
    hexLabels,
    nameLabels,
    stepButtons,

    // Mixer Actions
    pigmentRack: byId('pigment-rack'),
    btnReset: byId('btn-reset'),
    btnEven: byId('btn-even'),
    btnSubmit: byId('btn-submit'),
    btnSubmitLabel: byId('btn-submit-label'),

    // Reveal Panel & Score Gauge
    revealSection: byId('reveal-section'),
    scoreRingFill: byId('score-ring-fill'),
    scoreValue: byId('score-value'),
    rankBadge: byId('rank-badge'),
    archetypeBadge: byId('archetype-badge'),
    diagnosticsCopy: byId('diagnostics-copy'),
    exactScoreValue: byId('exact-score-value'),
    deltaEValue: byId('delta-e-value'),
    // Shareable Result Card
    sharePreview: byId('share-preview'),
    btnCopyShare: byId('btn-copy-share'),
    btnCopyShareLabel: byId('btn-copy-share-label'),
    btnNativeShare: byId('btn-native-share'),

    // Formula Comparison
    playerFormulaText: byId('player-formula-text'),
    playerFormulaBar: byId('player-formula-bar'),
    targetFormulaText: byId('target-formula-text'),
    targetFormulaBar: byId('target-formula-bar'),

    // Color Code Inspector
    codesPanel: byId('color-codes-panel'),
    codeSwatchGoal: byId('code-swatch-goal'),
    copyGoalHex: byId('copy-goal-hex'),
    copyGoalRgb: byId('copy-goal-rgb'),
    copyGoalHsl: byId('copy-goal-hsl'),
    codeSwatchPredicted: byId('code-swatch-predicted'),
    copyPredictedHex: byId('copy-predicted-hex'),
    copyPredictedRgb: byId('copy-predicted-rgb'),
    copyPredictedHsl: byId('copy-predicted-hsl'),
    baseCodesGrid: byId('base-codes-grid'),

    // Toast
    toast: byId('toast'),
  };
}

// ---------------------------------------------------------------------------
// 3. Formatting & Utility Helpers
// ---------------------------------------------------------------------------


/**
 * Build a spoiler-free, Wordle-style shareable achievement message
 * containing the puzzle number, exact score out of 100, accuracy bar, and rank.
 */
function buildShareMessage(state) {
  const { puzzle, submission } = state;
  if (!submission) return '';

  const { evaluation } = submission;
  const exactText =
    evaluation.exactScore === 100 ? '100' : evaluation.exactScore.toFixed(1);

  const filledBlocks = Math.max(
    0,
    Math.min(10, Math.round(evaluation.exactScore / 10))
  );
  const blockEmoji =
    evaluation.exactScore >= 85 ? '🟩' :
    evaluation.exactScore >= 65 ? '🟨' :
    evaluation.exactScore >= 40 ? '🟧' : '🟥';
  const meter = blockEmoji.repeat(filledBlocks) + '⬜'.repeat(10 - filledBlocks);

  const achievementLine = {
    'Perfect Match': 'Flawless pigment eye — exact match!',
    'Master Mixer': 'Studio-grade accuracy on today’s blind mix.',
    'Sharp Eye': 'Dialed in the shade on the first pour.',
    'Close Blend': 'Solid blend — nearly nailed the tone.',
    'Warming Up': 'Tough shade today, getting closer.',
    'Off Palette': 'Tricky pigment mix — rematch tomorrow!',
  }[evaluation.rank] ?? 'Mixed today’s blind color challenge.';

  const header =
    puzzle.mode === 'daily' && puzzle.puzzleNumber != null
      ? `🎨 Paint Palette #${puzzle.puzzleNumber} (${formatDisplayDate(puzzle.dateKey)})`
      : '🎨 Paint Palette — Practice Mix';

  const lines = [
    header,
    `Score: ${exactText}/100 · ${evaluation.rank}`,
    meter,
    achievementLine,
  ];

  // Append public URL automatically once deployed (skips local file:// previews)
  if (
    window.location.protocol === 'https:' ||
    (window.location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname))
  ) {
    lines.push(`${window.location.origin}${window.location.pathname}`);
  }

  return lines.join('\n');
}

/**
 * Format a YYYY-MM-DD date key cleanly without timezone off-by-one shifts.
 */
function formatDisplayDate(dateKey) {
  if (!dateKey) return 'Practice Mode';
  const [y, m, d] = dateKey.split('-').map(Number);
  const localDate = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(localDate);
}

/**
 * Format milliseconds into HH:MM:SS for the daily reset countdown.
 */
function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

/**
 * Format a recipe object into a concise readable string (e.g., "35% Red · 45% Yellow · 20% White").
 */
function formatFormulaSummary(recipe) {
  const parts = [];
  for (const pigment of BASE_PALETTE) {
    const pct = recipe[pigment.id] ?? 0;
    if (pct > 0) {
      parts.push(`${pct}% ${pigment.shortLabel}`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : 'Empty';
}

/**
 * Translate OKLAB lightness/chroma errors into natural painter feedback.
 */
function buildDiagnosticsMessage(evaluation) {
  const { exactScore, diagnostics } = evaluation;
  const { deltaL, deltaChroma } = diagnostics;

  if (exactScore >= 99.5) {
    return 'Indistinguishable to the human eye—your pigment balance nailed the target.';
  }

  const notes = [];

  if (Math.abs(deltaL) >= 0.025) {
    const intensity = Math.abs(deltaL) >= 0.11 ? 'noticeably' : 'slightly';
    notes.push(
      deltaL > 0
        ? `${intensity} too light (less White or a touch of Black)`
        : `${intensity} too dark (more White or less Black)`
    );
  }

  if (Math.abs(deltaChroma) >= 0.022) {
    const intensity = Math.abs(deltaChroma) >= 0.08 ? 'noticeably' : 'slightly';
    notes.push(
      deltaChroma > 0
        ? `${intensity} too vivid (soften with neutral or complement)`
        : `${intensity} too muted (increase primary chroma)`
    );
  }

  if (notes.length === 0) {
    return exactScore >= 92
      ? 'Very close lightness and saturation—just a subtle hue shift away from perfection.'
      : 'Lightness and saturation were in range, with the hue shifted toward a neighboring primary.';
  }

  const joined = notes.join(' and ');
  return `Your mix landed ${joined}.`;
}

/**
 * Check if the user prefers reduced motion.
 */
function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Copy a string to clipboard with graceful fallback for non-HTTPS local previews.
 */
async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 4. Static Boot Rendering (Sync Physics Palette → CSS & Base Code Cards)
// ---------------------------------------------------------------------------

/**
 * Push exact Kubelka-Munk base HEX colors into CSS custom properties and DOM cards.
 */
function hydrateBasePaletteUI(dom) {
  const rootStyle = document.documentElement.style;
  dom.baseCodesGrid.replaceChildren();

  for (const pigment of BASE_PALETTE) {
    // 1. Sync CSS variables so bar segments, droplets, and sliders match exact HEX
    rootStyle.setProperty(`--pigment-${pigment.id}`, pigment.hex);

    // 2. Sync pigment mixer card identity
    if (dom.nameLabels[pigment.id]) {
      dom.nameLabels[pigment.id].textContent = pigment.name;
    }
    if (dom.hexLabels[pigment.id]) {
      dom.hexLabels[pigment.id].textContent = pigment.hex;
    }

    // 3. Build fixed base pigment card inside the Color Code Inspector
    const card = document.createElement('article');
    card.className = 'base-code-card glass-tile';

    const top = document.createElement('div');
    top.className = 'base-code-top';

    const chip = document.createElement('span');
    chip.className = 'base-code-chip';
    chip.style.backgroundColor = pigment.hex;
    if (pigment.id === 'white') {
      chip.style.borderColor = 'rgba(15, 23, 42, 0.22)';
    }

    const name = document.createElement('span');
    name.className = 'base-code-name';
    name.textContent = pigment.name;

    top.append(chip, name);

    const list = document.createElement('div');
    list.className = 'base-code-list';

    const codes = [
      { value: pigment.hex, cls: 'copy-code-btn code-hex' },
      { value: pigment.rgbString, cls: 'copy-code-btn code-sub' },
      { value: pigment.hslString, cls: 'copy-code-btn code-sub' },
    ];

    for (const item of codes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = item.cls;
      btn.dataset.copyValue = item.value;
      btn.textContent = item.value;
      btn.title = `Copy ${item.value}`;
      list.appendChild(btn);
    }

    card.append(top, list);
    dom.baseCodesGrid.appendChild(card);
  }
}

/**
 * Render a compact 100% stacked bar for formula comparison (Your Mix vs. Target).
 */
function renderMiniFormulaBar(container, recipe) {
  container.replaceChildren();

  for (const pigment of BASE_PALETTE) {
    const pct = recipe[pigment.id] ?? 0;
    if (pct <= 0) continue;

    const seg = document.createElement('div');
    seg.className = 'mini-seg';
    seg.style.width = `${pct}%`;
    seg.style.backgroundColor = pigment.hex;
    seg.title = `${pigment.name}: ${pct}%`;
    container.appendChild(seg);
  }
}

/**
 * Helper to populate a copyable code button cleanly.
 */
function setCopyButton(btn, value) {
  btn.textContent = value;
  btn.dataset.copyValue = value;
  btn.title = `Copy ${value}`;
}

// ---------------------------------------------------------------------------
// 5. Main Application Controller
// ---------------------------------------------------------------------------

function initApp() {
  const dom = queryDom();
  const store = createGameStore();

  let toastTimer = null;
  let scoreAnimFrame = null;
  let countdownInterval = null;
  let hasAnimatedRevealForSeed = null;

  hydrateBasePaletteUI(dom);
  
  // Show native OS Share button on mobile / supported browsers
  if (dom.btnNativeShare && typeof navigator.share === 'function') {
    dom.btnNativeShare.hidden = false;
  }

  let copyShareResetTimer = null;

  dom.btnCopyShare?.addEventListener('click', async () => {
    const text = buildShareMessage(store.getState());
    if (!text) return;

    const copied = await copyTextToClipboard(text);
    if (copied) {
      clearTimeout(copyShareResetTimer);
      dom.btnCopyShare.classList.add('is-copied');
      dom.btnCopyShareLabel.textContent = 'Copied!';
      showToast('Result copied — ready to paste & share!');

      copyShareResetTimer = window.setTimeout(() => {
        dom.btnCopyShare.classList.remove('is-copied');
        dom.btnCopyShareLabel.textContent = 'Copy Result';
      }, 1800);
    } else {
      showToast('Unable to copy automatically — select the preview text.');
    }
  });

  dom.btnNativeShare?.addEventListener('click', async () => {
    const text = buildShareMessage(store.getState());
    if (!text) return;

    try {
      await navigator.share({
        title: 'Paint Palette Result',
        text,
      });
    } catch (err) {
      // Ignore user cancellation; fall back to clipboard on unexpected errors
      if (err?.name !== 'AbortError') {
        const copied = await copyTextToClipboard(text);
        if (copied) showToast('Result copied to clipboard!');
      }
    }
  });

  // --- Toast Helper ---

  function showToast(message) {
    if (!dom.toast) return;
    clearTimeout(toastTimer);
    dom.toast.textContent = message;
    dom.toast.hidden = false;

    // Force reflow so transition plays reliably even on rapid clicks
    void dom.toast.offsetWidth;
    dom.toast.classList.add('is-visible');

    toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove('is-visible');
      toastTimer = window.setTimeout(() => {
        dom.toast.hidden = true;
      }, 280);
    }, 1800);
  }

  // --- Animated Score Gauge ---

  function renderScoreGauge(targetScore, animate) {
    if (scoreAnimFrame) {
      cancelAnimationFrame(scoreAnimFrame);
      scoreAnimFrame = null;
    }

    const clamped = Math.max(0, Math.min(100, targetScore));
    const finalOffset = SCORE_RING_CIRCUMFERENCE * (1 - clamped / 100);

    if (!animate || prefersReducedMotion()) {
      dom.scoreValue.textContent = String(Math.round(clamped));
      dom.scoreRingFill.style.setProperty('--score-offset', finalOffset.toFixed(2));
      return;
    }

    // Start ring at 0 then animate smoothly to final offset
    dom.scoreRingFill.style.setProperty(
      '--score-offset',
      SCORE_RING_CIRCUMFERENCE.toFixed(2)
    );
    dom.scoreValue.textContent = '0';

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        dom.scoreRingFill.style.setProperty('--score-offset', finalOffset.toFixed(2));
      });
    });

    const duration = 900;
    const startTime = performance.now();

    function step(now) {
      const progress = Math.min(1, (now - startTime) / duration);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      dom.scoreValue.textContent = String(Math.round(clamped * eased));

      if (progress < 1) {
        scoreAnimFrame = requestAnimationFrame(step);
      } else {
        dom.scoreValue.textContent = String(Math.round(clamped));
        scoreAnimFrame = null;
      }
    }

    scoreAnimFrame = requestAnimationFrame(step);
  }

  // --- Daily Countdown Timer ---

  function updateCountdown(state) {
    const shouldShow = state.puzzle.mode === 'daily' && state.isLocked;
    dom.dailyCountdown.hidden = !shouldShow;

    if (!shouldShow) {
      if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
      return;
    }

    const tick = () => {
      const msLeft = getMsUntilNextDaily();
      dom.countdownTimer.textContent = formatCountdown(msLeft);
      if (msLeft <= 1000) {
        // Trigger rollover right after local midnight
        window.setTimeout(() => {
          if (store.syncDailyRollover()) {
            showToast('New daily Paint Palette is live!');
          }
        }, 1100);
      }
    };

    tick();
    if (!countdownInterval) {
      countdownInterval = window.setInterval(tick, 1000);
    }
  }

  // --- Section Renderers ---

  function renderTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);

    if (dom.metaThemeColor && THEME_META_COLORS[theme]) {
      dom.metaThemeColor.setAttribute('content', THEME_META_COLORS[theme]);
    }

    for (const btn of dom.themeButtons) {
      const isSelected = btn.dataset.themeChoice === theme;
      btn.setAttribute('aria-checked', String(isSelected));
    }
  }

  function renderHeaderAndSwatch(state) {
    const { puzzle, isLocked, submission } = state;

    dom.puzzleNumber.textContent =
      puzzle.mode === 'daily' && puzzle.puzzleNumber != null
        ? `Palette #${puzzle.puzzleNumber}`
        : 'Practice Palette';
    dom.puzzleDate.textContent = formatDisplayDate(puzzle.dateKey);
    if (puzzle.dateKey) {
      dom.puzzleDate.setAttribute('datetime', puzzle.dateKey);
    }

    // Goal swatch always displays exact target pigment color
    dom.goalSwatch.style.backgroundColor = puzzle.goalColor.hex;

    if (isLocked && submission) {
      dom.swatchCanvas.setAttribute('data-revealed', 'true');
      dom.gameStatusPill.textContent = `Scored ${submission.evaluation.score}/100`;
      dom.gameStatusPill.setAttribute('data-status', 'revealed');

      dom.goalSwatchCode.textContent = puzzle.goalColor.hex;
      dom.goalSwatchCode.hidden = false;

      dom.predictedSwatch.style.backgroundColor = submission.predictedColor.hex;
      dom.predictedSwatchCode.textContent = submission.predictedColor.hex;
      dom.predictedSwatch.hidden = false;

      dom.blindHint.hidden = true;
    } else {
      dom.swatchCanvas.setAttribute('data-revealed', 'false');
      dom.gameStatusPill.textContent = 'Blind Mix';
      dom.gameStatusPill.removeAttribute('data-status');

      dom.goalSwatchCode.hidden = true;
      dom.predictedSwatch.hidden = true;
      dom.blindHint.hidden = false;
    }
  }

  function renderMixer(state) {
    const { recipe, validation, segments, isLocked } = state;
    const { total, remaining, valid } = validation;

    // 1. Budget Readout Pill
    dom.budgetTotal.textContent = `${total}%`;
    if (valid) {
      dom.budgetReadout.setAttribute('data-state', 'complete');
      dom.budgetRemaining.textContent = 'Ready to mix';
    } else if (remaining > 0) {
      dom.budgetReadout.setAttribute('data-state', 'incomplete');
      dom.budgetRemaining.textContent = `${remaining}% left`;
    } else {
      dom.budgetReadout.setAttribute('data-state', 'over');
      dom.budgetRemaining.textContent = `${Math.abs(remaining)}% over`;
    }

    // 2. Unified 100% Paint Bar State
    dom.unifiedBar.classList.toggle('is-complete', valid);
    dom.unifiedBar.classList.toggle('is-locked', isLocked);

    for (const segInfo of segments) {
      const { id, value, isEmpty } = segInfo;
      const segEl = dom.segments[id];
      const labelEl = dom.segmentLabels[id];
      const handleEl = dom.segmentHandles[id];
      const pigment = PALETTE_BY_ID[id];

      if (segEl) {
        segEl.style.setProperty('--seg-pct', String(value));
        segEl.setAttribute('data-empty', String(isEmpty));
      }

      if (labelEl) {
        if (value >= 15) {
          labelEl.textContent = `${pigment.shortLabel} ${value}%`;
        } else if (value >= 7) {
          labelEl.textContent = `${value}%`;
        } else {
          labelEl.textContent = '';
        }
      }

      if (handleEl) {
        handleEl.disabled = isLocked;
        handleEl.setAttribute('aria-valuenow', String(value));
        handleEl.setAttribute('aria-valuemin', '0');
        handleEl.setAttribute('aria-valuemax', '100');
      }

      // 3. Synchronized Pigment Control Card
      const rangeEl = dom.ranges[id];
      const outputEl = dom.outputs[id];

      if (rangeEl) {
        rangeEl.value = String(value);
        rangeEl.style.setProperty('--fill-pct', String(value));
        rangeEl.disabled = isLocked;
      }

      if (outputEl) {
        outputEl.textContent = `${value}%`;
      }

      for (const btn of dom.stepButtons[id]) {
        const step = Number(btn.dataset.step);
        const blocked =
          isLocked ||
          (step < 0 && value <= 0) ||
          (step > 0 && remaining <= 0);
        btn.disabled = blocked;
      }
    }

    // 4. Unallocated Glass Track
    const openPct = Math.max(0, remaining);
    dom.unallocatedSegment.style.setProperty('--seg-pct', String(openPct));
    dom.unallocatedSegment.setAttribute('data-empty', String(openPct <= 0));
    if (openPct >= 14) {
      dom.unallocatedLabel.textContent = `${openPct}% open`;
    } else if (openPct >= 6) {
      dom.unallocatedLabel.textContent = `${openPct}%`;
    } else {
      dom.unallocatedLabel.textContent = '';
    }

    // 5. Action Buttons
    dom.btnReset.disabled = isLocked || total === 0;
    dom.btnEven.disabled = isLocked;

    if (isLocked) {
      dom.btnSubmit.disabled = true;
      dom.btnSubmitLabel.textContent = 'Daily Mix Locked';
    } else if (valid) {
      dom.btnSubmit.disabled = false;
      dom.btnSubmitLabel.textContent = 'Mix & Reveal Color';
    } else {
      dom.btnSubmit.disabled = true;
      dom.btnSubmitLabel.textContent = `Add ${remaining}% More to Mix`;
    }
  }

  function renderReveal(state, reason) {
    const { isLocked, submission, puzzle } = state;

    if (!isLocked || !submission) {
      dom.revealSection.hidden = true;
      return;
    }

    const { evaluation, colorCodes, recipe: playerRecipe } = submission;
    const isFreshSubmit = reason === 'submit';
    const shouldAnimateScore =
      isFreshSubmit || hasAnimatedRevealForSeed !== puzzle.seed;

    dom.revealSection.hidden = false;
    hasAnimatedRevealForSeed = puzzle.seed;
    // Shareable Message Preview
    if (dom.sharePreview) {
      dom.sharePreview.textContent = buildShareMessage(state);
    }
    // 1. Score Gauge & Summary
    renderScoreGauge(evaluation.score, shouldAnimateScore);
    dom.rankBadge.textContent = evaluation.rank;
    dom.archetypeBadge.textContent = puzzle.archetypeLabel;
    dom.diagnosticsCopy.textContent = buildDiagnosticsMessage(evaluation);
    dom.exactScoreValue.textContent = evaluation.exactScore.toFixed(1);
    dom.deltaEValue.textContent = evaluation.deltaE.toFixed(4);

    // 2. Formula Comparison Bars
    dom.playerFormulaText.textContent = formatFormulaSummary(playerRecipe);
    renderMiniFormulaBar(dom.playerFormulaBar, playerRecipe);

    dom.targetFormulaText.textContent = formatFormulaSummary(puzzle.solutionRecipe);
    renderMiniFormulaBar(dom.targetFormulaBar, puzzle.solutionRecipe);

    // 3. Exact Color Code Inspector (Goal & Predicted)
    const { goalColor, predictedColor } = colorCodes;

    dom.codeSwatchGoal.style.backgroundColor = goalColor.hex;
    setCopyButton(dom.copyGoalHex, goalColor.hex);
    setCopyButton(dom.copyGoalRgb, goalColor.rgbString);
    setCopyButton(dom.copyGoalHsl, goalColor.hslString);

    dom.codeSwatchPredicted.style.backgroundColor = predictedColor.hex;
    setCopyButton(dom.copyPredictedHex, predictedColor.hex);
    setCopyButton(dom.copyPredictedRgb, predictedColor.rgbString);
    setCopyButton(dom.copyPredictedHsl, predictedColor.hslString);

    // Smoothly bring reveal card into view only on fresh submission
    if (isFreshSubmit) {
      window.setTimeout(() => {
        dom.revealSection.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'start',
        });
      }, 120);
    }
  }

  function renderAll(state, reason = 'update') {
    renderTheme(state.theme);
    renderHeaderAndSwatch(state);
    renderMixer(state);
    renderReveal(state, reason);
    updateCountdown(state);
  }

  // -------------------------------------------------------------------------
  // 6. Event Wiring
  // -------------------------------------------------------------------------

  // A. 3-Mode Theme Switcher (Normal / Light / Dark)
  dom.themeSwitcher.addEventListener('click', (e) => {
    const btn = e.target.closest('.theme-btn[data-theme-choice]');
    if (!btn) return;
    store.setTheme(btn.dataset.themeChoice);
  });

  // B. Help Modal Dialog
  dom.btnHelp.addEventListener('click', () => {
    if (typeof dom.helpModal.showModal === 'function') {
      dom.helpModal.showModal();
    } else {
      dom.helpModal.setAttribute('open', '');
    }
  });

  dom.btnCloseHelp.addEventListener('click', () => {
    dom.helpModal.close();
  });

  // Close dialog when clicking on the blurred backdrop outside the card
  dom.helpModal.addEventListener('click', (e) => {
    if (e.target === dom.helpModal) {
      dom.helpModal.close();
    }
  });

  // C. Direct Pointer-Capture Dragging on the Unified 100% Paint Bar
  let activeDrag = null;

  function clientXToBarPercent(clientX) {
    const rect = dom.unifiedBar.getBoundingClientRect();
    const styles = window.getComputedStyle(dom.unifiedBar);
    const padLeft = parseFloat(styles.paddingLeft) || 0;
    const padRight = parseFloat(styles.paddingRight) || 0;
    const innerWidth = Math.max(1, rect.width - padLeft - padRight);
    const ratio = (clientX - (rect.left + padLeft)) / innerWidth;
    return Math.max(0, Math.min(100, ratio * 100));
  }

  dom.unifiedBar.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.segment-handle[data-handle-for]');
    if (!handle || store.getState().isLocked) return;

    e.preventDefault();
    const pigmentId = handle.dataset.handleFor;

    activeDrag = {
      pointerId: e.pointerId,
      pigmentId,
      handle,
    };

    handle.setPointerCapture(e.pointerId);
    handle.classList.add('is-active');
    dom.unifiedBar.classList.add('is-dragging');
  });

  dom.unifiedBar.addEventListener('pointermove', (e) => {
    if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
    e.preventDefault();

    const pct = clientXToBarPercent(e.clientX);
    store.dragSegmentHandle(activeDrag.pigmentId, pct);
  });

  function endBarDrag(e) {
    if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
    try {
      activeDrag.handle.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already ended
    }
    activeDrag.handle.classList.remove('is-active');
    dom.unifiedBar.classList.remove('is-dragging');
    activeDrag = null;
  }

  dom.unifiedBar.addEventListener('pointerup', endBarDrag);
  dom.unifiedBar.addEventListener('pointercancel', endBarDrag);

  // Keyboard support on unified bar handles (Arrow keys: ±1%, Shift+Arrow: ±5%)
  dom.unifiedBar.addEventListener('keydown', (e) => {
    const handle = e.target.closest('.segment-handle[data-handle-for]');
    if (!handle || store.getState().isLocked) return;

    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();

    const pigmentId = handle.dataset.handleFor;
    const seg = store.getState().segments.find((s) => s.id === pigmentId);
    if (!seg) return;

    const step = (e.shiftKey ? 5 : 1) * (e.key === 'ArrowRight' ? 1 : -1);
    store.dragSegmentHandle(pigmentId, seg.end + step);
  });

  // D. Pigment Sliders & Stepper Buttons (Event Delegation)
  dom.pigmentRack.addEventListener('input', (e) => {
    const range = e.target.closest('.pigment-range[data-range]');
    if (!range) return;

    const pigmentId = range.dataset.range;
    const changed = store.setPigment(pigmentId, Number(range.value));

    // If user slid past the strict 100% remaining cap, snap thumb cleanly back
    if (!changed) {
      const clampedVal = store.getState().recipe[pigmentId];
      range.value = String(clampedVal);
      range.style.setProperty('--fill-pct', String(clampedVal));
    }
  });

  dom.pigmentRack.addEventListener('click', (e) => {
    const btn = e.target.closest('.step-btn[data-pigment]');
    if (!btn) return;
    store.nudgePigment(btn.dataset.pigment, Number(btn.dataset.step));
  });

  // E. Mixer Action Buttons
  dom.btnReset.addEventListener('click', () => {
    store.resetRecipe();
  });

  dom.btnEven.addEventListener('click', () => {
    store.splitEvenly();
  });

  dom.btnSubmit.addEventListener('click', () => {
    const result = store.submitMix();
    if (!result) {
      const { remaining } = store.getState().validation;
      if (remaining > 0) {
        showToast(`Allocate ${remaining}% more paint to reach 100%.`);
      }
      return;
    }
    showToast(`Match Score: ${result.evaluation.score}/100 — ${result.evaluation.rank}`);
  });

  // F. One-Click Copy on Any Color Code (Goal, Predicted, or Fixed Base Paints)
  dom.codesPanel.addEventListener('click', async (e) => {
    const btn = e.target.closest('.copy-code-btn[data-copy-value]');
    if (!btn) return;

    const value = btn.dataset.copyValue;
    if (!value) return;

    const copied = await copyTextToClipboard(value);
    if (copied) {
      btn.classList.add('is-copied');
      showToast(`Copied ${value}`);
      window.setTimeout(() => btn.classList.remove('is-copied'), 900);
    } else {
      showToast('Unable to copy automatically.');
    }
  });

  // G. Check Midnight Rollover When Returning to Tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (store.syncDailyRollover()) {
        showToast('New daily Paint Palette loaded!');
      }
    }
  });

  // -------------------------------------------------------------------------
  // 7. Subscribe & Initial Render
  // -------------------------------------------------------------------------
  store.subscribe(renderAll, { immediate: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp, { once: true });
} else {
  initApp();
}
