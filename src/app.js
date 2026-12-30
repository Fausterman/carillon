/**
 * CARILLON v1.1 — Composition Root
 * Wires src/engine/engine.js, src/render/renderer.js, src/audio/audio_engine.js,
 * src/audio/dsp/sky_export.js, and src/ui/* cleanly to TECH_PLAN_CARILLON_V1_1 & DECLO_RULINGS_V1_1.
 * Zero innerHTML, zero external network calls, named exports only.
 */

import {
  createEngine,
  MAX_BODIES,
  MAX_BLUEPRINT_BYTES,
  SLING_VELOCITY_GAIN,
  MASS_MIN,
  MASS_MAX,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  SECOND_ARM_DEFAULT_DEG,
  ARM_DETENT_ANGLES_DEG,
  STAR_MASS_DEFAULT,
  clampArmBAngleDeg,
  snapArmAngle
} from "./engine/engine.js";
import { createRenderer } from "./render/renderer.js";
import { createAudioEngine } from "./audio/audio_engine.js";
import { exportSkyWav } from "./audio/dsp/sky_export.js";
import {
  STRINGS,
  getCopy,
  formatCopy,
  formatWorldCount,
  formatSkyTitle,
  formatPostcardCopyMeta
} from "./ui/copy.js";
import { initTelemetry, recordEvent } from "./ui/telemetry.js";
import {
  isWideViewport,
  applyThemeAttribute,
  applyRendererAttribute,
  getReducedMotionPreference,
  subscribeReducedMotion,
  subscribeDprChange
} from "./ui/theme_tokens.js";
import { createDialogsController } from "./ui/dialogs.js";
import { createTooltipManager, createChromeController } from "./ui/chrome.js";
import { createInspectorController } from "./ui/inspector.js";
import { createInputController, parseCardParam, slugifyTitle } from "./ui/input.js";

const PRESET_ORDER = Object.freeze([
  "winter_solstice",
  "keplers_chord",
  "figure8_waltz",
  "binary_hearth",
  "open_sky"
]);

const ARM_DETENT_SET = new Set(ARM_DETENT_ANGLES_DEG);
const WAV_BLOB_REVOKE_MS = 20000; // D-V11-13 / RT11-SAF1: Safari-safe >= 15,000 ms handoff

export function bootCarillon() {
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  initTelemetry(window);

  // Prevent initial theme CSS transition flash on first paint
  document.documentElement.classList.add("no-theme-transition");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.classList.remove("no-theme-transition");
    });
  });

  document.title = STRINGS["app.document_title"];

  let reducedMotion = getReducedMotionPreference(window);
  let theme = "midnight";
  let volume = 0.8;
  let hasLaunchedWorld = false;
  let contemplating = false;
  let selectedBodyId = null;
  let hoveredBodyId = null;
  let highlightRingRadius = null;
  const undoStack = [];
  let pendingStarUndoSnapshot = null;
  let pendingStarStartScale = null;
  let lastWrittenHash = "";
  let compactSheetHeight = 0;

  function pushUndo(snap) {
    if (!snap) return;
    undoStack.push(snap);
    if (undoStack.length > 20) {
      undoStack.shift();
    }
  }

  // v1.1 Gift & Export runtime state
  let lastArmAngleDeg = SECOND_ARM_DEFAULT_DEG;
  let armHandleVisual = { state: "rest", focusVisible: false, snappedDetent: null, dragging: false };
  let armGlide = null; // { fromDeg, toDeg, startMs, durationMs }
  let armAnnounceTimer = null;
  let shareCardMode = false;
  let isExportingWav = false;
  let wavProgress01 = 0;
  let cardVeilOpen = parseCardParam(window.location.search || "");
  const pendingBlobRevocations = new Map();

  let slingVisual = {
    active: false,
    cancelArmed: false,
    originWorld: null,
    pointerWorld: null,
    preview: null
  };

  // Optional QA switch: ?renderer=canvas2d
  let forceCanvas2d = false;
  try {
    const params = new URLSearchParams(window.location.search || "");
    forceCanvas2d = params.get("renderer") === "canvas2d";
  } catch {
    forceCanvas2d = false;
  }

  // ── 1. Initialize Engine ──────────────────────────────────────────────────
  const engine = createEngine({
    presetId: "winter_solstice",
    speed: reducedMotion ? 0.5 : 1,
    reducedMotion
  });

  // ── 2. Check Initial URL Hash (#sky=...) ──────────────────────────────────
  let pendingBootToast = null;

  function parseHashBlueprint(rawHashStr) {
    if (!rawHashStr || !rawHashStr.startsWith("#sky=")) {
      return { action: "ignore" };
    }
    const payload = rawHashStr.slice(5);
    if (payload.length === 0) {
      return { action: "empty" };
    }
    const decoded = engine.decodeBlueprint(payload, { format: "base64url" });
    if (!decoded.ok) {
      return { action: "rejected", reason: decoded.reason || "invalid_blueprint" };
    }
    return { action: "valid", value: decoded.value };
  }

  function stripLocationHash() {
    try {
      const cleanUrl = `${window.location.pathname}${window.location.search}`;
      lastWrittenHash = "";
      window.history.replaceState(null, "", cleanUrl);
    } catch {
      // ignore (e.g., restrictive history contexts)
    }
  }

  const initialHashResult = parseHashBlueprint(window.location.hash || "");
  if (initialHashResult.action === "valid") {
    const applied = engine.applyBlueprint(initialHashResult.value);
    if (applied.ok) {
      if (initialHashResult.value.theme === "daylight" || initialHashResult.value.theme === "midnight") {
        theme = initialHashResult.value.theme;
      }
      const arm = engine.getSecondArm();
      if (arm && arm.enabled) {
        lastArmAngleDeg = arm.angleDeg;
      }
      recordEvent("blueprint_imported", { status: "ok", reason: "ok" });
    } else {
      engine.loadPreset("winter_solstice");
      stripLocationHash();
      const reason = applied.reason || "invalid_blueprint";
      recordEvent("blueprint_imported", { status: "rejected", reason });
      pendingBootToast = {
        text: reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.link_invalid"],
        variant: "error"
      };
    }
  } else if (initialHashResult.action === "rejected") {
    engine.loadPreset("winter_solstice");
    stripLocationHash();
    const reason = initialHashResult.reason;
    recordEvent("blueprint_imported", { status: "rejected", reason });
    pendingBootToast = {
      text: reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.link_invalid"],
      variant: "error"
    };
  }

  applyThemeAttribute(theme, document);

  // ── 3. DOM Elements ───────────────────────────────────────────────────────
  const canvas = document.getElementById("sky");
  const armHandleEl = document.getElementById("arm-handle");
  const starFocusEl = document.getElementById("star-focus-target");
  const topBar = document.getElementById("top-bar");
  const dockBar = document.getElementById("dock-bar");
  const restoreWrap = document.getElementById("restore-wrap");
  const whisperSlot = document.getElementById("whisper-slot");
  const edgeChevronsEl = document.getElementById("edge-chevrons");
  const slingBadgeEl = document.getElementById("sling-badge");
  const inspectorEl = document.getElementById("world-inspector");
  const popoverLayer = document.getElementById("popover-layer");
  const tooltipLayer = document.getElementById("tooltip-layer");
  const sheetScrim = document.getElementById("sheet-scrim");
  const sheetLayer = document.getElementById("sheet-layer");
  const dialogScrim = document.getElementById("dialog-scrim");
  const dialogLayer = document.getElementById("dialog-layer");
  const dropOverlay = document.getElementById("drop-overlay");
  const cardVeilLayer = document.getElementById("card-veil-layer");
  const toastRegion = document.getElementById("toast-region");
  const liveRegion = document.getElementById("live-region");
  const fileInput = document.getElementById("sky-file-input");

  const isWide = () => isWideViewport(window.innerWidth, window.innerHeight);
  const isReducedMotion = () => reducedMotion;

  // ── 4. Initialize Renderer (WebGL2 with Canvas 2D Fallback) ───────────────
  let shownCanvasFallbackToast = false;
  let dialogs = null;
  let chrome = null;
  let input = null;

  function notifyCanvasFallback() {
    applyRendererAttribute("canvas2d", document);
    if (!shownCanvasFallbackToast && dialogs) {
      shownCanvasFallbackToast = true;
      dialogs.showToast({
        text: STRINGS["notice.canvas_fallback"],
        variant: "info",
        durationMs: 6000
      });
    }
  }

  const renderer = createRenderer(canvas, {
    theme,
    reducedMotion,
    forceCanvas2d,
    onContextFallback: () => notifyCanvasFallback(),
    onContextRestored: () => applyRendererAttribute(renderer.rendererType, document)
  });

  applyRendererAttribute(renderer.rendererType, document);
  renderer.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 2));

  // ── 5. Initialize Audio Engine (Lazy AudioContext — ZERO pre-gesture calls) ─
  const initialSnap = engine.getSnapshot();
  const audio = createAudioEngine({
    initialVolume: volume,
    initialScale: initialSnap.scaleId,
    onStateChange: () => {
      syncAllUi();
    }
  });

  // ── 6. Wire UI Controllers ────────────────────────────────────────────────
  const tooltip = createTooltipManager(tooltipLayer);

  dialogs = createDialogsController({
    toastRegion,
    dialogScrim,
    dialogLayer,
    popoverLayer,
    sheetScrim,
    sheetLayer,
    dropOverlay,
    cardVeilLayer,
    tooltip,
    isWide,
    isReducedMotion,
    onAnnounce: (msg) => {
      if (chrome) chrome.announce(msg);
    },
    onPostcardExported: (ev) => recordEvent("postcard_exported", ev),
    onFileDropped: (file) => handleSkyFileImport(file),
    onSharePanelToggle: (isOpen) => {
      if (chrome) chrome.setShareExpanded(isOpen);
      syncAllUi();
    }
  });

  function isSkyAudiblySilent(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.bodies)) return true;
    const nonStars = snapshot.bodies.filter((b) => !b.isStar);
    if (nonStars.length === 0) return true;
    const anySolo = nonStars.some((b) => b.solo);
    return !nonStars.some((b) => !b.muted && (!anySolo || b.solo));
  }

  // Recenter sky cleanly for Wide Inspector or Compact Bottom Sheet (UX_SPEC §5.2–5.3)
  function updateSkyFraming(instant = false) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const wide = isWide();
    const dur = instant || reducedMotion ? 0 : wide ? 480 : 360;

    if (inspector.isOpen()) {
      if (wide) {
        const targetCx = (w - 344) / 2;
        renderer.setSkyOffset(targetCx, h * 0.5, null, dur);
      } else {
        const topBottom = chrome.getCompactTopBottom();
        const rawSheetH = inspector.getLayoutHeight() || 600;
        const clampedSheetH = Math.min(rawSheetH, Math.max(240, h - (topBottom + 16)));
        const sheetTop = Math.max(topBottom + 88, h - clampedSheetH);
        const freeBand = Math.max(80, sheetTop - topBottom);
        const targetCy = (topBottom + sheetTop) / 2;
        const targetR = Math.max(44, Math.min(w * 0.45, freeBand * 0.46));
        renderer.setSkyOffset(w * 0.5, targetCy, targetR, dur);
      }
      return;
    }

    if (!wide && compactSheetHeight > 0) {
      const topBottom = chrome.getCompactTopBottom();
      const sheetTop = Math.max(topBottom + 100, h - compactSheetHeight);
      const freeBand = Math.max(80, sheetTop - topBottom);
      const targetCy = (topBottom + sheetTop) / 2;
      const targetR = Math.max(44, Math.min(w * 0.45, freeBand * 0.46));
      renderer.setSkyOffset(w * 0.5, targetCy, targetR, dur);
      return;
    }

    renderer.setSkyOffset(null, null, null, dur);
  }

  function unlockAudioFromGesture({ announceSoundOn = true } = {}) {
    if (audio.getState() !== "locked") return audio.getState();
    const nextState = audio.unlockFromGesture();
    if (nextState === "running") {
      recordEvent("audio_unlocked", {
        state: "running",
        sample_rate: audio.getSampleRate()
      });
      if (announceSoundOn && chrome) {
        chrome.announce(STRINGS["live.sound_on"]);
      }
    }
    syncAllUi();
    return nextState;
  }

  function hasAnySolo(snapshot) {
    return Boolean(snapshot && snapshot.bodies.some((b) => !b.isStar && b.solo));
  }

  function syncAllUi() {
    if (!chrome) return;
    const snap = engine.getSnapshot();
    const anySolo = hasAnySolo(snap);
    chrome.syncState({
      presetId: snap.presetId,
      physicsMode: snap.physicsMode,
      clockworkAvailable: snap.clockworkAvailable,
      scaleId: snap.scaleId,
      theme,
      paused: snap.paused,
      reversed: snap.reversed,
      speed: snap.speed,
      volume,
      audioState: audio.getState(),
      bodyCount: snap.bodyCount,
      worldCount: snap.worldCount,
      anySolo,
      hasLaunchedWorld,
      contemplating,
      inspectorOpen: inspector.isOpen(),
      slingActive: slingVisual.active,
      armDragging: armHandleVisual.dragging,
      modalOpen: dialogs.isAnyModalOpen(),
      cardVeilOpen,
      secondArm: snap.secondArm
    });
    inspector.update(snap, theme, engine.getAmbientShootingStars());
    dialogs.updateShareWavState({
      recording: isExportingWav,
      progress01: wavProgress01,
      silent: isSkyAudiblySilent(snap)
    });
  }

  // ── Second Line (Arm B) Controls & Announcements (UX_SPEC_V1_1 §4) ────────
  function announceArmAngle(angleDeg, { immediate = false, detent = null, atLimit = false } = {}) {
    const rounded = Math.round(clampArmBAngleDeg(angleDeg));
    const isDetent = detent !== null ? true : ARM_DETENT_SET.has(rounded);
    const isLimit = atLimit || rounded === SECOND_ARM_MIN_DEG || rounded === SECOND_ARM_MAX_DEG;
    const msg = isDetent
      ? formatCopy("arm.live.detent", { degrees: rounded })
      : isLimit
        ? formatCopy("arm.live.limit", { degrees: rounded })
        : formatCopy("arm.live.angle", { degrees: rounded });

    if (armAnnounceTimer !== null) {
      clearTimeout(armAnnounceTimer);
      armAnnounceTimer = null;
    }
    if (immediate) {
      chrome.announce(msg);
    } else {
      armAnnounceTimer = setTimeout(() => {
        armAnnounceTimer = null;
        chrome.announce(msg);
      }, 500);
    }
  }

  function toggleSecondArm() {
    if (input) input.cancelActiveArmDrag();
    armGlide = null;
    const current = engine.getSecondArm();
    if (current.enabled) {
      lastArmAngleDeg = clampArmBAngleDeg(current.angleDeg);
      engine.setSecondArm({ enabled: false });
      armHandleVisual.snappedDetent = null;
      recordEvent("second_arm_toggled", { enabled: false, angle_deg: Math.round(lastArmAngleDeg) });
      chrome.announce(getCopy("arm.live.off"));
    } else {
      const targetDeg = clampArmBAngleDeg(lastArmAngleDeg);
      engine.setSecondArm({ enabled: true, angleDeg: targetDeg });
      armHandleVisual.snappedDetent = snapArmAngle(targetDeg, null).snappedDetent;
      recordEvent("second_arm_toggled", { enabled: true, angle_deg: Math.round(targetDeg) });
      chrome.announce(formatCopy("arm.live.on", { degrees: Math.round(targetDeg) }));
    }
    syncAllUi();
  }

  function selectArmStop(targetDeg) {
    if (input) input.cancelActiveArmDrag();
    const clamped = clampArmBAngleDeg(targetDeg);
    lastArmAngleDeg = clamped;
    const cur = engine.getSecondArm();
    if (!cur.enabled) {
      engine.setSecondArm({ enabled: true, angleDeg: clamped });
      armGlide = null;
    } else if (reducedMotion || Math.abs(cur.angleDeg - clamped) < 0.5) {
      armGlide = null;
      engine.setSecondArm({ enabled: true, angleDeg: clamped });
    } else {
      armGlide = {
        fromDeg: cur.angleDeg,
        toDeg: clamped,
        startMs: performance.now(),
        durationMs: 360
      };
    }
    armHandleVisual.snappedDetent = ARM_DETENT_SET.has(Math.round(clamped)) ? Math.round(clamped) : null;
    recordEvent("second_arm_moved", { angle_deg: Math.round(clamped), source: "preset" });
    announceArmAngle(clamped, { immediate: true, detent: armHandleVisual.snappedDetent });
    syncAllUi();
  }

  function stepArmAngle({ delta = 0, absolute = null }) {
    if (input) input.cancelActiveArmDrag();
    const cur = engine.getSecondArm();
    if (!cur.enabled) return false;
    armGlide = null;
    const rawTarget = absolute !== null ? absolute : cur.angleDeg + delta;
    const nextDeg = Math.round(clampArmBAngleDeg(rawTarget));
    const atLimit = rawTarget <= SECOND_ARM_MIN_DEG || rawTarget >= SECOND_ARM_MAX_DEG;
    lastArmAngleDeg = nextDeg;
    engine.setSecondArm({ enabled: true, angleDeg: nextDeg });
    armHandleVisual.snappedDetent = ARM_DETENT_SET.has(nextDeg) ? nextDeg : null;
    recordEvent("second_arm_moved", { angle_deg: nextDeg, source: "key" });
    announceArmAngle(nextDeg, { immediate: false, detent: armHandleVisual.snappedDetent, atLimit });
    syncAllUi();
    return true;
  }

  function performUndo() {
    if (undoStack.length === 0) return;
    if (input) input.cancelActiveArmDrag();
    pendingStarUndoSnapshot = null;
    pendingStarStartScale = null;
    const saved = undoStack.pop();
    armGlide = null;
    const res = engine.restoreUndoSnapshot(saved);
    if (!res.ok) return;
    renderer.clearTrails();
    if (inspector.getMode() !== "star") {
      selectedBodyId = null;
      inspector.close(false);
    } else if (!res.snapshot.bodies.some((b) => b.isStar)) {
      selectedBodyId = null;
      inspector.close(false);
    }
    audio.setScale(res.snapshot.scaleId);
    if (res.snapshot.secondArm && res.snapshot.secondArm.enabled) {
      lastArmAngleDeg = res.snapshot.secondArm.angleDeg;
    }
    chrome.announce(STRINGS["live.sky_restored"]);
    syncAllUi();
  }

  function loadPresetWithUndo(presetId) {
    if (input) input.cancelActiveArmDrag();
    pendingStarUndoSnapshot = null;
    pendingStarStartScale = null;
    const before = engine.getSnapshot();
    const wasDirty = before.dirty;
    if (wasDirty) {
      pushUndo(engine.captureUndoSnapshot());
    }
    armGlide = null;
    const res = engine.loadPreset(presetId);
    if (!res.ok) return;

    renderer.clearTrails();
    selectedBodyId = null;
    inspector.close(false);
    audio.setScale(res.snapshot.scaleId);

    const title = STRINGS[`preset.${presetId}.title`] || presetId;
    const note = STRINGS[`preset.${presetId}.note`] || "";

    recordEvent("preset_loaded", {
      preset_id: presetId,
      body_count: res.snapshot.bodyCount,
      physics_mode: res.snapshot.physicsMode
    });

    if (res.forcedGravity) {
      recordEvent("mode_changed", { field: "physics", value: "gravity" });
      chrome.announce(STRINGS["live.mode_gravity"]);
    }
    chrome.announce(formatCopy("live.preset_loaded", { title, note }));

    dialogs.showToast({
      text: formatCopy("toast.preset_loaded", { title }),
      variant: "info",
      durationMs: wasDirty ? 8000 : 4000,
      actionLabel: wasDirty ? STRINGS["toast.undo.label"] : "",
      actionAria: wasDirty ? STRINGS["toast.undo.label.aria"] : "",
      onAction: wasDirty ? performUndo : null
    });

    syncAllUi();
  }

  function resetCurrentSky() {
    if (input) input.cancelActiveArmDrag();
    pendingStarUndoSnapshot = null;
    pendingStarStartScale = null;
    const before = engine.getSnapshot();
    const targetPreset = before.presetId || "winter_solstice";
    const wasDirty = before.dirty;
    if (wasDirty) {
      pushUndo(engine.captureUndoSnapshot());
    }
    armGlide = null;
    const res = engine.loadPreset(targetPreset);
    if (!res.ok) return;

    renderer.clearTrails();
    selectedBodyId = null;
    inspector.close(false);
    audio.setScale(res.snapshot.scaleId);

    const title = STRINGS[`preset.${targetPreset}.title`] || STRINGS["preset.winter_solstice.title"];
    recordEvent("preset_loaded", {
      preset_id: targetPreset,
      body_count: res.snapshot.bodyCount,
      physics_mode: res.snapshot.physicsMode
    });

    dialogs.showToast({
      text: formatCopy("toast.reset_done", { title }),
      variant: "info",
      durationMs: wasDirty ? 8000 : 4000,
      actionLabel: wasDirty ? STRINGS["toast.undo.label"] : "",
      actionAria: wasDirty ? STRINGS["toast.undo.label.aria"] : "",
      onAction: wasDirty ? performUndo : null
    });

    syncAllUi();
  }

  function quickAddWorld() {
    const snap = engine.getSnapshot();
    if (snap.bodyCount >= MAX_BODIES) {
      dialogs.showToast({
        text: STRINGS["toast.sky_full"],
        variant: "info",
        durationMs: 4000,
        throttleKey: "sky_full"
      });
      return;
    }
    const res = engine.quickAddBody();
    if (!res.ok) {
      if (res.reason === "sky_full") {
        dialogs.showToast({
          text: STRINGS["toast.sky_full"],
          variant: "info",
          durationMs: 4000,
          throttleKey: "sky_full"
        });
      }
      return;
    }
    hasLaunchedWorld = true;
    const after = engine.getSnapshot();
    recordEvent("body_launched", {
      source: "quick_add",
      note: res.body.note,
      voice: res.body.voice,
      body_count: after.bodyCount
    });
    chrome.announce(
      formatCopy("live.world_added", {
        noteSpoken: res.body.noteSpoken,
        count: formatWorldCount(after.worldCount)
      })
    );
    syncAllUi();
  }

  function launchWorldFromSling(originWorld, velWorld) {
    const res = engine.launchBody(originWorld, velWorld);
    if (!res.ok) {
      if (res.reason === "sky_full") {
        dialogs.showToast({
          text: STRINGS["toast.sky_full"],
          variant: "info",
          durationMs: 4000,
          throttleKey: "sky_full"
        });
      }
      return;
    }
    hasLaunchedWorld = true;
    const after = engine.getSnapshot();
    recordEvent("body_launched", {
      source: "sling",
      note: res.body.note,
      voice: res.body.voice,
      body_count: after.bodyCount
    });
    chrome.announce(
      formatCopy("live.world_added", {
        noteSpoken: res.body.noteSpoken,
        count: formatWorldCount(after.worldCount)
      })
    );
    syncAllUi();
  }

  function setTheme(nextTheme) {
    const resolved = nextTheme === "daylight" ? "daylight" : "midnight";
    if (resolved === theme) return;
    theme = resolved;
    applyThemeAttribute(theme, document);
    renderer.setTheme(theme, reducedMotion);
    recordEvent("mode_changed", { field: "theme", value: theme });
    chrome.announce(theme === "daylight" ? STRINGS["live.theme_daylight"] : STRINGS["live.theme_midnight"]);
    syncAllUi();
  }

  function setPhysicsMode(nextMode) {
    const snap = engine.getSnapshot();
    if (nextMode === "clockwork" && !snap.clockworkAvailable) {
      return;
    }
    const res = engine.setPhysicsMode(nextMode, { instant: reducedMotion });
    if (!res.ok) return;
    recordEvent("mode_changed", { field: "physics", value: res.mode });
    chrome.announce(res.mode === "clockwork" ? STRINGS["live.mode_clockwork"] : STRINGS["live.mode_gravity"]);
    syncAllUi();
  }

  function setScale(nextScale) {
    const res = engine.setScale(nextScale);
    if (!res.ok) return;
    audio.setScale(res.scaleId);
    recordEvent("mode_changed", { field: "scale", value: res.scaleId });
    syncAllUi();
  }

  function setSpeed(nextSpeed) {
    const res = engine.setSpeed(nextSpeed);
    if (!res.ok) return;
    recordEvent("mode_changed", { field: "speed", value: res.speed });
    syncAllUi();
  }

  function togglePlay() {
    const paused = engine.togglePaused();
    if (!paused) {
      dialogs.dismissNonActionInfoToast();
    }
    chrome.announce(paused ? STRINGS["live.paused"] : STRINGS["live.playing"]);
    syncAllUi();
  }

  function toggleReverse() {
    const next = !engine.getSnapshot().reversed;
    engine.setReversed(next);
    recordEvent("mode_changed", { field: "reverse", value: next });
    chrome.announce(next ? STRINGS["live.reversed"] : STRINGS["live.forward"]);
    syncAllUi();
  }

  function toggleSound() {
    const st = audio.getState();
    if (st === "unavailable") return;
    if (st === "locked") {
      unlockAudioFromGesture();
      return;
    }
    if (st === "running") {
      audio.setMuted(true);
      recordEvent("mode_changed", { field: "sound", value: "muted" });
      chrome.announce(STRINGS["live.sound_off"]);
    } else if (st === "user_muted") {
      audio.setMuted(false);
      recordEvent("mode_changed", { field: "sound", value: "running" });
      chrome.announce(STRINGS["live.sound_on"]);
    }
    syncAllUi();
  }

  function setVolume(vol01) {
    volume = Math.max(0, Math.min(1, Number(vol01) || 0));
    audio.setVolume(volume);
    syncAllUi();
  }

  function setContemplation(active) {
    const next = Boolean(active);
    if (contemplating === next) return;
    if (next) {
      if (input) input.cancelActiveArmDrag();
      inspector.close(false);
      selectedBodyId = null;
      dialogs.closeTopModal();
    }
    contemplating = next;
    chrome.setContemplation(contemplating);
    recordEvent("mode_changed", { field: "contemplation", value: contemplating });
    chrome.announce(contemplating ? STRINGS["live.controls_hidden"] : STRINGS["live.controls_shown"]);
    input.bumpCursorActivity();
    syncAllUi();
  }

  function openPostcardModal(invoker) {
    if (input) input.cancelActiveArmDrag();
    const snap = engine.getSnapshot();
    const copyMeta = formatPostcardCopyMeta(snap, theme, new Date());
    dialogs.openPostcardPreview({
      snapshot: snap,
      copyMeta,
      renderer,
      invoker
    });
    syncAllUi();
  }

  // ── Share Panel & Copy Link (UX_SPEC_V1_1 §5, D-V11-1, D-V11-6) ───────────
  function buildShareUrlForCurrentSky(cardMode) {
    const encoded = engine.encodeBlueprint({ theme, compact: true });
    if (!encoded.ok) {
      return { ok: false, reason: encoded.reason || "invalid_blueprint" };
    }
    const newHash = `#sky=${encoded.payload}`;
    let shareUrl = "";
    try {
      const urlObj = new URL(window.location.href);
      urlObj.hash = "";
      if (cardMode) {
        urlObj.searchParams.set("card", "1");
      } else {
        urlObj.searchParams.delete("card");
      }
      shareUrl = `${urlObj.href}${newHash}`;
    } catch {
      const baseNoHash = window.location.href.split("#")[0];
      const baseNoQuery = baseNoHash.split("?")[0];
      shareUrl = cardMode ? `${baseNoQuery}?card=1${newHash}` : `${baseNoQuery}${newHash}`;
    }

    // RT-S4 anti-loop: keep active page's query untouched while syncing hash on plain copy
    if (!cardMode) {
      lastWrittenHash = newHash;
      try {
        window.history.replaceState(null, "", newHash);
      } catch {
        // ignore
      }
    }
    return { ok: true, url: shareUrl, hash: newHash };
  }

  async function copyShareLink({ cardMode, dedication }) {
    if (typeof dedication === "string") {
      engine.setDedication(dedication);
    }
    const built = buildShareUrlForCurrentSky(Boolean(cardMode));
    if (!built.ok) {
      dialogs.showToast({ text: STRINGS["error.link_invalid"], variant: "error" });
      return null;
    }

    let copied = false;
    if (
      window.location.protocol !== "file:" &&
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(built.url);
        copied = true;
      } catch {
        copied = false;
      }
    }
    return { copied, url: built.url };
  }

  // ── 1-Tap 16s Stereo WAV Export (UX_SPEC_V1_1 §5.4, D-V11-7, D-V11-13, D-V11-14) ─
  async function handleSaveAudio() {
    if (isExportingWav) return false; // Strict re-entrancy lock (HW-01/02, MC-11-16(g))
    isExportingWav = true;
    wavProgress01 = 0;

    const snap = engine.getSnapshot();
    const skyTitle = formatSkyTitle(snap);
    const slug = slugifyTitle(skyTitle); // Strictly sky title, NEVER dedication (RT11-UXS1)
    const filename = formatCopy("wav.filename", { slug });
    const silentAtStart = isSkyAudiblySilent(snap);

    dialogs.updateShareWavState({ recording: true, progress01: 0, silent: silentAtStart });
    chrome.announce(getCopy("wav.live.start"));

    let lastAnnouncedBucket = 0;
    try {
      // Paint Recording state at least 1 rAF before starting synthesis (TC-11.4.9)
      await new Promise((resolve) => requestAnimationFrame(resolve));

      const res = await exportSkyWav(snap, {
        onProgress: (frac) => {
          wavProgress01 = Math.max(0, Math.min(1, Number(frac) || 0));
          dialogs.updateShareWavState({ recording: true, progress01: wavProgress01, silent: silentAtStart });
          const pct = Math.round(wavProgress01 * 100);
          const bucket = Math.floor(pct / 25) * 25;
          if (bucket >= 25 && bucket < 100 && bucket > lastAnnouncedBucket) {
            lastAnnouncedBucket = bucket;
            chrome.announce(formatCopy("wav.progress.aria", { percent: bucket }));
          }
        }
      });

      if (!res || !res.ok || !(res.bytes instanceof Uint8Array)) {
        throw new Error(res && res.reason ? res.reason : "wav_export_failed");
      }

      const blob = new Blob([res.bytes], { type: "audio/wav" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Safari-safe 20s revoke handoff (D-V11-13 / RT11-SAF1) + pagehide cleanup
      const revokeTimer = setTimeout(() => {
        pendingBlobRevocations.delete(blobUrl);
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      }, WAV_BLOB_REVOKE_MS);
      pendingBlobRevocations.set(blobUrl, revokeTimer);

      const stats = res.stats || {};
      const isSilent = Boolean(stats.silent || (stats.eventCount || 0) === 0);
      recordEvent("wav_exported", {
        duration_sec: stats.durationSec || 16,
        frames: stats.frames || 0,
        event_count: stats.eventCount || 0,
        silent: isSilent,
        arm_b_enabled: Boolean(snap.secondArm && snap.secondArm.enabled)
      });

      if (isSilent) {
        // D-V11-14 / V11-SF-07: show silent toast and suppress wav.live.done (no double SR speech!)
        dialogs.showToast({
          text: getCopy("wav.toast.saved_silent"),
          variant: "info",
          durationMs: 6000
        });
      } else {
        dialogs.showToast({
          text: getCopy("wav.toast.saved"),
          variant: "info",
          durationMs: 4000
        });
        chrome.announce(getCopy("wav.live.done"));
      }
      return true;
    } catch {
      dialogs.showToast({
        text: getCopy("wav.error"),
        variant: "error",
        durationMs: 8000
      });
      return false;
    } finally {
      isExportingWav = false;
      wavProgress01 = 0;
      dialogs.updateShareWavState({
        recording: false,
        progress01: 0,
        silent: isSkyAudiblySilent(engine.getSnapshot())
      });
    }
  }

  function openSharePanelForCurrentSky(anchorEl) {
    if (input) input.cancelActiveArmDrag();
    chrome.closePopover(false);
    const snap = engine.getSnapshot();
    dialogs.openSharePanel({
      anchorEl,
      invoker: anchorEl,
      dedication: engine.getDedication(),
      cardMode: shareCardMode,
      isRecording: isExportingWav,
      recordProgress: wavProgress01,
      isSkySilent: isSkyAudiblySilent(snap),
      onDedicationChange: (meta) => {
        const res = engine.setDedication(meta.value);
        // Privacy rule (RT11-UXS1 / TC-11.3.14): log length/flags ONLY — NEVER text!
        recordEvent("dedication_set", {
          length: Array.from(res.dedication).length,
          truncated: Boolean(meta.truncated || res.truncated),
          cleaned: Boolean(meta.removedChars || res.removedChars)
        });
      },
      onCardModeChange: (nextCardMode) => {
        shareCardMode = Boolean(nextCardMode);
      },
      onCopyLink: (opts) => copyShareLink(opts),
      onSaveAudio: () => handleSaveAudio()
    });
  }

  async function handleSkyFileImport(file) {
    if (!file) return;
    if (file.size > MAX_BLUEPRINT_BYTES) {
      recordEvent("blueprint_imported", { status: "rejected", reason: "oversized" });
      dialogs.showToast({ text: STRINGS["error.sky_file_invalid"], variant: "error" });
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      recordEvent("blueprint_imported", { status: "rejected", reason: "invalid_utf8" });
      dialogs.showToast({ text: STRINGS["error.sky_file_invalid"], variant: "error" });
      return;
    }

    const trimmed = text.trim();
    const isHashFile = trimmed.startsWith("#sky=");
    const decoded = engine.decodeBlueprint(trimmed, { format: isHashFile ? "base64url" : "json" });
    if (!decoded.ok) {
      const reason = decoded.reason || "invalid_json";
      recordEvent("blueprint_imported", { status: "rejected", reason });
      dialogs.showToast({
        text: reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.sky_file_invalid"],
        variant: "error"
      });
      return;
    }

    const before = engine.getSnapshot();
    const wasDirty = before.dirty;
    const savedUndo = wasDirty ? engine.captureUndoSnapshot() : null;
    if (input) input.cancelActiveArmDrag();
    armGlide = null;
    const applied = engine.applyBlueprint(decoded.value);
    if (!applied.ok) {
      const reason = applied.reason || "invalid_root";
      recordEvent("blueprint_imported", { status: "rejected", reason });
      dialogs.showToast({
        text: reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.sky_file_invalid"],
        variant: "error"
      });
      return;
    }

    if (wasDirty) pushUndo(savedUndo);
    if (applied.snapshot.secondArm && applied.snapshot.secondArm.enabled) {
      lastArmAngleDeg = applied.snapshot.secondArm.angleDeg;
    }
    renderer.clearTrails();
    selectedBodyId = null;
    inspector.close(false);
    audio.setScale(applied.snapshot.scaleId);
    if (decoded.value.theme === "daylight" || decoded.value.theme === "midnight") {
      setTheme(decoded.value.theme);
    }

    recordEvent("blueprint_imported", { status: "ok", reason: "ok" });
    dialogs.showToast({
      text: STRINGS["toast.sky_file_loaded"],
      variant: "info",
      durationMs: wasDirty ? 8000 : 4000,
      actionLabel: wasDirty ? STRINGS["toast.undo.label"] : "",
      actionAria: wasDirty ? STRINGS["toast.undo.label.aria"] : "",
      onAction: wasDirty ? performUndo : null
    });
    syncAllUi();
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (file) handleSkyFileImport(file);
  });

  // ── Inspector Controller ──────────────────────────────────────────────────
  const inspector = createInspectorController({
    el: inspectorEl,
    massMin: MASS_MIN,
    massMax: MASS_MAX,
    isWide,
    isReducedMotion,
    tooltip,
    onMassChange: (id, mass) => {
      engine.updateBody(id, { mass });
      syncAllUi();
    },
    onVoiceChange: (id, voice) => {
      const res = engine.updateBody(id, { voice });
      if (res.ok && res.body && audio.getState() === "running") {
        const sp = renderer.worldToScreen(res.body.x, res.body.y);
        const proj = renderer.getProjection();
        const pan = Math.max(-1, Math.min(1, (sp.x - proj.cx) / Math.max(proj.skyRadius, 1)));
        audio.previewVoice(voice, res.body.freqHz, pan);
      }
      syncAllUi();
    },
    onRingsToggle: (id, hasRings) => {
      engine.updateBody(id, { hasRings });
      syncAllUi();
    },
    onTuneSelect: (id, ratio) => {
      const res = engine.tuneBodyOrbit(id, ratio);
      if (res.ok) {
        recordEvent("harmonic_snapped", {
          body_id: id,
          ratio: ratio ? `${ratio.p}:${ratio.q}` : "free",
          period_sec: Number.isFinite(res.periodSec) ? Number(res.periodSec.toFixed(3)) : null
        });
      }
      syncAllUi();
    },
    onTuneHover: (ratio) => {
      if (!ratio) {
        highlightRingRadius = null;
        return;
      }
      const snap = engine.getSnapshot();
      const refBody = snap.bodies.find((b) => b.id === snap.referenceBodyId);
      if (!refBody) {
        highlightRingRadius = null;
        return;
      }
      const rRef = Math.hypot(refBody.x, refBody.y);
      highlightRingRadius = rRef * Math.pow(ratio.q / ratio.p, 2 / 3);
    },
    onSoloToggle: (id, solo) => {
      if (solo) {
        engine.clearAllSolo();
      }
      engine.updateBody(id, { solo });
      syncAllUi();
    },
    onMuteToggle: (id, muted) => {
      engine.updateBody(id, { muted });
      syncAllUi();
    },
    onRemove: (id) => {
      pushUndo(engine.captureUndoSnapshot());
      const res = engine.removeBody(id);
      if (!res.ok) return;
      selectedBodyId = null;
      inspector.close(true);
      const after = engine.getSnapshot();
      chrome.announce(
        formatCopy("live.world_removed", {
          count: formatWorldCount(after.worldCount)
        })
      );
      dialogs.showToast({
        text: STRINGS["toast.world_removed"],
        variant: "info",
        durationMs: 8000,
        actionLabel: STRINGS["toast.undo.label"],
        actionAria: STRINGS["toast.undo.label.aria"],
        onAction: performUndo
      });
      syncAllUi();
    },
    onStarMassDragStart: () => {
      pendingStarUndoSnapshot = engine.captureUndoSnapshot();
      pendingStarStartScale = engine.getStarMassScale();
    },
    onStarMassChange: (scale) => {
      engine.setStarMassScale(scale, { recordUndo: false });
      syncAllUi();
    },
    onStarMassCommit: (finalScale) => {
      const saved = pendingStarUndoSnapshot;
      const startScale = pendingStarStartScale;
      pendingStarUndoSnapshot = null;
      pendingStarStartScale = null;
      if (saved && typeof startScale === "number" && Math.abs(finalScale - startScale) >= 1e-4) {
        pushUndo(saved);
        const clsLabel = getCopy(`star.class.${engine.getStellarClass()}.label`);
        chrome.announce(
          formatCopy("star.live.mass_changed", {
            scale: engine.getStarMassScale().toFixed(2),
            starClass: clsLabel
          })
        );
      }
      syncAllUi();
    },
    onStarMassReset: () => {
      pendingStarUndoSnapshot = null;
      pendingStarStartScale = null;
      const curScale = engine.getStarMassScale();
      if (Math.abs(curScale - STAR_MASS_DEFAULT) < 0.005) return;
      pushUndo(engine.captureUndoSnapshot());
      const res = engine.setStarMassScale(STAR_MASS_DEFAULT, { recordUndo: true });
      if (!res.ok) return;
      chrome.announce(getCopy("star.live.reset"));
      dialogs.showToast({
        text: getCopy("star.toast.reset"),
        variant: "info",
        durationMs: 8000,
        actionLabel: STRINGS["toast.undo.label"],
        actionAria: STRINGS["toast.undo.label.aria"],
        onAction: performUndo
      });
      syncAllUi();
    },
    onSendShootingStar: () => {
      unlockAudioFromGesture();
      launchUserShootingStar(null);
    },
    onAmbientToggle: (enabled) => {
      engine.setAmbientShootingStars(enabled);
      chrome.announce(enabled ? getCopy("shooting.live.ambient_on") : getCopy("shooting.live.ambient_off"));
      syncAllUi();
    },
    onClose: (returnFocusToCanvas) => {
      selectedBodyId = null;
      highlightRingRadius = null;
      updateSkyFraming(false);
      syncAllUi();
      if (returnFocusToCanvas && canvas) {
        try {
          canvas.focus({ preventScroll: true });
        } catch {
          // ignore
        }
      }
    }
  });

  // ── Chrome Controller ─────────────────────────────────────────────────────
  chrome = createChromeController({
    topBar,
    dockBar,
    restoreWrap,
    whisperSlot,
    edgeChevronsEl,
    armHandleEl,
    starFocusEl,
    popoverLayer,
    sheetScrim,
    sheetLayer,
    liveRegion,
    tooltip,
    isWide,
    isReducedMotion,
    maxBodies: MAX_BODIES,
    actions: {
      onControlActivated: () => {
        if (input) input.cancelActiveArmDrag();
        unlockAudioFromGesture();
      },
      onTogglePlay: togglePlay,
      onToggleReverse: toggleReverse,
      onSetSpeed: setSpeed,
      onSetPhysicsMode: setPhysicsMode,
      onSetTheme: setTheme,
      onSetScale: setScale,
      onToggleSecondArm: toggleSecondArm,
      onSelectArmStop: selectArmStop,
      onToggleSound: toggleSound,
      onSetVolume: setVolume,
      onQuickAddWorld: quickAddWorld,
      onSkyFullNotice: () => {
        dialogs.showToast({
          text: STRINGS["toast.sky_full"],
          variant: "info",
          durationMs: 4000,
          throttleKey: "sky_full"
        });
      },
      onResetSky: resetCurrentSky,
      onLoadPreset: loadPresetWithUndo,
      onSavePostcard: openPostcardModal,
      onShareSky: openSharePanelForCurrentSky,
      onSetContemplation: setContemplation,
      onRequestFileImport: () => fileInput.click(),
      onClearSolo: () => {
        engine.clearAllSolo();
        chrome.announce(STRINGS["solo.chip.clear.aria"]);
        syncAllUi();
      },
      onCompactSheetToggle: (isOpen, height) => {
        compactSheetHeight = isOpen ? height : 0;
        updateSkyFraming(false);
      },
      onArmHandleHidden: () => {
        if (input) input.cancelActiveArmDrag();
      },
      onModalSheetOpened: () => {
        if (input) input.cancelActiveArmDrag();
        dialogs.dismissNonActionInfoToast();
      }
    }
  });

  function selectWorldAndOpenInspector(bodyId, viaKeyboard = false) {
    if (input) input.cancelActiveArmDrag();
    const snap = engine.getSnapshot();
    const body = snap.bodies.find((b) => b.id === bodyId && !b.isStar);
    if (!body) return false;
    selectedBodyId = body.id;
    chrome.closePopover(false);
    chrome.closeSheet(false);
    dialogs.closeSharePanel(false);
    inspector.openForBody(body, snap, theme, viaKeyboard);
    requestAnimationFrame(() => updateSkyFraming(false));
    syncAllUi();
    return true;
  }

  function selectStarAndOpenInspector(starId = null, viaKeyboard = false) {
    if (input) input.cancelActiveArmDrag();
    const snap = engine.getSnapshot();
    const stars = snap.bodies.filter((b) => b.isStar);
    if (stars.length === 0) return false;
    const chosen = (starId && stars.find((s) => s.id === starId)) || stars[0];
    selectedBodyId = chosen.id;
    chrome.closePopover(false);
    chrome.closeSheet(false);
    dialogs.closeSharePanel(false);
    inspector.openForStar(snap, theme, viaKeyboard, engine.getAmbientShootingStars());
    const scaleStr = (typeof snap.starMassScale === "number" ? snap.starMassScale : STAR_MASS_DEFAULT).toFixed(2);
    const clsLabel = getCopy(`star.class.${snap.stellarClass || "golden_sun"}.label`);
    chrome.announce(
      formatCopy(stars.length >= 2 ? "star.live.binary_opened" : "star.live.opened", {
        starClass: clsLabel,
        scale: scaleStr
      })
    );
    requestAnimationFrame(() => updateSkyFraming(false));
    syncAllUi();
    return true;
  }

  function launchUserShootingStar(targetWorldPos = null) {
    const snap = engine.getSnapshot();
    if (snap.paused) {
      dialogs.showToast({
        text: getCopy("shooting.toast.paused"),
        variant: "info",
        durationMs: 4000
      });
      return false;
    }
    const res = engine.launchShootingStar(targetWorldPos);
    if (res && res.ok) {
      if (targetWorldPos && typeof renderer.triggerShootingStarLaunchCue === "function") {
        renderer.triggerShootingStarLaunchCue(targetWorldPos.x, targetWorldPos.y, performance.now());
      }
      chrome.announce(getCopy("shooting.live.launched"));
      return true;
    }
    return false;
  }

  // ── Input Controller (Pointer Machine, Arm B Handle & Keyboard Shortcuts) ─
  input = createInputController({
    canvas,
    slingBadgeEl,
    armHandleEl,
    starFocusEl,
    tooltip,
    slingVelocityGain: SLING_VELOCITY_GAIN,
    maxBodies: MAX_BODIES,
    getSnapshot: () => engine.getSnapshot(),
    getRenderer: () => renderer,
    getAudioState: () => audio.getState(),
    isContemplating: () => contemplating,
    isCardVeilOpen: () => cardVeilOpen,
    isInspectorOpen: () => inspector.isOpen(),
    isModalOpen: () => dialogs.isAnyModalOpen(),
    isHelpOpen: () => dialogs.isHelpOpen(),
    isPopoverOrSheetOpen: () => chrome.hasOpenPopoverOrSheet(),
    onUnlockAudio: () => unlockAudioFromGesture(),
    onSelectWorld: (id, viaKb) => selectWorldAndOpenInspector(id, viaKb),
    onSelectStar: (id, viaKb) => selectStarAndOpenInspector(id, viaKb),
    onDoubleTapSky: (worldPt) => launchUserShootingStar(worldPt),
    onClearSelection: () => {
      if (inspector.isOpen()) {
        inspector.close(false);
      } else if (selectedBodyId) {
        selectedBodyId = null;
      }
      chrome.closePopover(false);
      dialogs.closeSharePanel(false);
    },
    onHoverWorld: (id) => {
      hoveredBodyId = id;
    },
    onSkyFull: () => {
      dialogs.showToast({
        text: STRINGS["toast.sky_full"],
        variant: "info",
        durationMs: 4000,
        throttleKey: "sky_full"
      });
    },
    onBeginSling: () => engine.beginSlingPreview(),
    onPredictSling: (origin, vel) => engine.predictSling(origin, vel),
    onEndSling: () => engine.endSlingPreview(),
    onLaunchBody: (origin, vel) => launchWorldFromSling(origin, vel),
    onSlingStateChange: (nextVis) => {
      slingVisual = nextVis;
      syncAllUi();
    },
    onArmHandleStateChange: (nextArmVis) => {
      armHandleVisual = nextArmVis;
      syncAllUi();
    },
    onArmDragMove: ({ angleDeg, snappedDetent }) => {
      armGlide = null;
      lastArmAngleDeg = angleDeg;
      armHandleVisual.snappedDetent = snappedDetent;
      engine.setSecondArm({ enabled: true, angleDeg });
      syncAllUi();
    },
    onArmDragCommit: ({ angleDeg, snappedDetent, atLimit }) => {
      armGlide = null;
      lastArmAngleDeg = angleDeg;
      armHandleVisual.snappedDetent = snappedDetent;
      engine.setSecondArm({ enabled: true, angleDeg });
      recordEvent("second_arm_moved", { angle_deg: Math.round(angleDeg), source: "drag" });
      announceArmAngle(angleDeg, { immediate: true, detent: snappedDetent, atLimit });
      syncAllUi();
    },
    onArmDragCancel: (startDeg) => {
      armGlide = null;
      lastArmAngleDeg = startDeg;
      engine.setSecondArm({ enabled: true, angleDeg: startDeg });
      syncAllUi();
    },
    onArmKeyStep: (stepSpec) => {
      stepArmAngle(stepSpec);
    },
    onShortcut: (action, payload) => {
      if (action === "escape") {
        // Peel strictly 1 layer: arm drag & sling (already checked) -> tooltip -> modal/share -> popover/sheet -> inspector -> contemplation
        if (tooltip.hide()) return true;
        if (dialogs.closeTopModal()) {
          syncAllUi();
          return true;
        }
        if (chrome.closeOpenPopoverOrSheet()) return true;
        if (inspector.close(true)) return true;
        if (contemplating) {
          setContemplation(false);
          return true;
        }
        return false;
      }

      if (action === "step_second_arm") {
        const cur = engine.getSecondArm();
        if (!cur.enabled) return false; // Ignore [ / ] when Second Line is off (UX_SPEC_V1_1 §4.1)
        return stepArmAngle({ delta: payload });
      }

      if (action === "toggle_help") {
        dialogs.openHelpModal(document.activeElement);
        syncAllUi();
        return true;
      }

      if (action === "cycle_world") {
        const snap = engine.getSnapshot();
        const stars = snap.bodies.filter((b) => b.isStar);
        const worlds = snap.bodies.filter((b) => !b.isStar);
        const focusables = stars.length > 0 ? [stars[0], ...worlds] : worlds;
        if (focusables.length === 0) return true;
        const curIdx = focusables.findIndex((b) => b.id === selectedBodyId);
        const nextIdx =
          curIdx < 0
            ? payload > 0
              ? 0
              : focusables.length - 1
            : (curIdx + payload + focusables.length) % focusables.length;
        const target = focusables[nextIdx];
        selectedBodyId = target.id;
        if (target.isStar) {
          chrome.announce(
            stars.length >= 2 ? getCopy("star.target.binary_aria") : getCopy("star.target.aria")
          );
        } else {
          chrome.announce(
            formatCopy("live.world_selected", {
              index: target.index,
              noteSpoken: target.noteSpoken
            })
          );
        }
        return true;
      }

      if (action === "open_selected_inspector") {
        if (selectedBodyId) {
          const snap = engine.getSnapshot();
          const sel = snap.bodies.find((b) => b.id === selectedBodyId);
          if (sel && sel.isStar) {
            selectStarAndOpenInspector(sel.id, true);
          } else {
            selectWorldAndOpenInspector(selectedBodyId, true);
          }
        }
        return true;
      }

      // Any global shortcut unlocks audio if locked AND performs its action (UX_SPEC §7.2)
      if (action === "toggle_sound") {
        toggleSound();
        return true;
      }
      unlockAudioFromGesture();

      if (action === "play_pause") togglePlay();
      else if (action === "preset" && PRESET_ORDER.includes(payload)) loadPresetWithUndo(payload);
      else if (action === "toggle_physics") {
        const snap = engine.getSnapshot();
        if (snap.clockworkAvailable) {
          setPhysicsMode(snap.physicsMode === "clockwork" ? "gravity" : "clockwork");
        }
      } else if (action === "toggle_theme") {
        setTheme(theme === "midnight" ? "daylight" : "midnight");
      } else if (action === "toggle_contemplation") {
        setContemplation(!contemplating);
      } else if (action === "add_world") {
        quickAddWorld();
      } else if (action === "toggle_reverse") {
        toggleReverse();
      } else if (action === "toggle_second_arm") {
        toggleSecondArm();
      } else if (action === "launch_shooting_star") {
        launchUserShootingStar(null);
      }
      return true;
    }
  });

  // ── 7. Hashchange, Resize, DPR, Visibility, Pagehide & Reduced-Motion ─────
  window.addEventListener("hashchange", () => {
    const h = window.location.hash || "";
    if (h === lastWrittenHash) return; // RT-S4 anti-loop
    const parsed = parseHashBlueprint(h);
    if (parsed.action === "ignore" || parsed.action === "empty") return;
    if (parsed.action === "rejected") {
      stripLocationHash();
      recordEvent("blueprint_imported", { status: "rejected", reason: parsed.reason });
      dialogs.showToast({
        text: parsed.reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.link_invalid"],
        variant: "error"
      });
      return;
    }
    const before = engine.getSnapshot();
    const wasDirty = before.dirty;
    const savedUndo = wasDirty ? engine.captureUndoSnapshot() : null;
    if (input) input.cancelActiveArmDrag();
    armGlide = null;
    const applied = engine.applyBlueprint(parsed.value);
    if (!applied.ok) {
      stripLocationHash();
      const reason = applied.reason || "invalid_root";
      recordEvent("blueprint_imported", { status: "rejected", reason });
      dialogs.showToast({
        text: reason === "too_many_bodies" ? STRINGS["error.sky_too_big"] : STRINGS["error.link_invalid"],
        variant: "error"
      });
      return;
    }
    if (wasDirty) pushUndo(savedUndo);
    if (applied.snapshot.secondArm && applied.snapshot.secondArm.enabled) {
      lastArmAngleDeg = applied.snapshot.secondArm.angleDeg;
    }
    renderer.clearTrails();
    selectedBodyId = null;
    inspector.close(false);
    audio.setScale(applied.snapshot.scaleId);
    if (parsed.value.theme === "daylight" || parsed.value.theme === "midnight") {
      setTheme(parsed.value.theme);
    }
    recordEvent("blueprint_imported", { status: "ok", reason: "ok" });
    dialogs.showToast({
      text: STRINGS["toast.sky_file_loaded"],
      variant: "info",
      durationMs: wasDirty ? 8000 : 4000,
      actionLabel: wasDirty ? STRINGS["toast.undo.label"] : "",
      actionAria: wasDirty ? STRINGS["toast.undo.label.aria"] : "",
      onAction: wasDirty ? performUndo : null
    });
    syncAllUi();
  });

  function handleResize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(window.innerWidth, window.innerHeight, dpr);
    chrome.syncViewportMode();
    inspector.syncLayout();
    updateSkyFraming(true);
  }

  window.addEventListener("resize", handleResize);
  subscribeDprChange(() => handleResize(), window);

  subscribeReducedMotion((nextReduced) => {
    reducedMotion = nextReduced;
    engine.setReducedMotion(reducedMotion);
    renderer.setReducedMotion(reducedMotion);
    syncAllUi();
  }, window);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      audio.suspendOnHide();
    } else {
      audio.resumeOnShow();
      syncAllUi();
    }
  });

  window.addEventListener("pagehide", () => {
    for (const [url, timerId] of pendingBlobRevocations.entries()) {
      clearTimeout(timerId);
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    pendingBlobRevocations.clear();
  });

  // ── 8. Playable Greeting Card Veil (?card=1) & Boot Notices ───────────────
  const readySnap = engine.getSnapshot();

  if (cardVeilOpen) {
    chrome.setCardVeilActive(true);
    recordEvent("card_opened", {
      has_dedication: Boolean(readySnap.dedication),
      theme
    });
    dialogs.openCardVeil({
      skyTitle: formatSkyTitle(readySnap),
      dedication: readySnap.dedication,
      onListen: () => {
        // Synchronous inside click/tap gesture — ZERO await/setTimeout before audio unlock (TC-11.3.7 / MC-11-15(a))
        unlockAudioFromGesture({ announceSoundOn: false });
        cardVeilOpen = false;
        recordEvent("card_dismissed", { action: "listen" });
        chrome.announce(getCopy("card.live.opened"));
        chrome.setCardVeilActive(false);
        syncAllUi();
        if (canvas) {
          try {
            canvas.focus({ preventScroll: true });
          } catch {
            // ignore
          }
        }
      },
      onDismissSilent: (action) => {
        // D-V11-6 / MC-11-15(b): Open without sound & Escape NEVER unlock audio
        cardVeilOpen = false;
        recordEvent("card_dismissed", { action: action === "escape" ? "escape" : "silent" });
        chrome.announce(getCopy("card.live.opened_silent"));
        chrome.setCardVeilActive(false);
        syncAllUi();
        if (canvas) {
          try {
            canvas.focus({ preventScroll: true });
          } catch {
            // ignore
          }
        }
      }
    });
  }

  syncAllUi();

  if (renderer.rendererType === "canvas2d") {
    notifyCanvasFallback();
  }
  if (audio.getState() === "unavailable") {
    dialogs.showToast({
      text: STRINGS["notice.no_audio"],
      variant: "info",
      durationMs: 6000
    });
  }
  if (pendingBootToast) {
    dialogs.showToast(pendingBootToast);
  }

  recordEvent("app_ready", {
    renderer: renderer.rendererType,
    theme,
    preset: readySnap.presetId || "custom",
    reduced_motion: reducedMotion
  });

  // ── 9. Lightweight Read-Only + Mirror QA Handle (Live Verification Only) ──
  window.__CARILLON_QA__ = Object.freeze({
    getSnapshot: () => engine.getSnapshot(),
    getProjection: () => renderer.getProjection(),
    getRendererType: () => renderer.rendererType,
    get rendererType() {
      return renderer.rendererType;
    },
    getAudioState: () => audio.getState(),
    get audioState() {
      return audio.getState();
    },
    getSecondArm: () => engine.getSecondArm(),
    getDedication: () => engine.getDedication(),
    isCardVeilOpen: () => cardVeilOpen,
    getHandleRect: () => {
      if (!armHandleEl || armHandleEl.hidden) return null;
      const r = armHandleEl.getBoundingClientRect();
      return {
        left: Number(r.left.toFixed(1)),
        top: Number(r.top.toFixed(1)),
        right: Number(r.right.toFixed(1)),
        bottom: Number(r.bottom.toFixed(1)),
        width: Number(r.width.toFixed(1)),
        height: Number(r.height.toFixed(1))
      };
    },
    setSecondArmForTest: (spec) => {
      if (input) input.cancelActiveArmDrag();
      armGlide = null;
      const res = engine.setSecondArm(spec);
      if (res.ok && res.secondArm.enabled) {
        lastArmAngleDeg = res.secondArm.angleDeg;
      }
      syncAllUi();
      return res;
    },
    setDedicationForTest: (raw) => {
      const res = engine.setDedication(raw);
      syncAllUi();
      return res;
    },
    openInspectorForIndex: (oneBasedIndex) => {
      const snap = engine.getSnapshot();
      const body = snap.bodies.find((b) => !b.isStar && b.index === oneBasedIndex);
      if (!body) return false;
      return selectWorldAndOpenInspector(body.id, false);
    },
    getStarMassScale: () => engine.getStarMassScale(),
    getStellarClass: () => engine.getStellarClass(),
    setStarMassScaleForTest: (scale) => {
      const res = engine.setStarMassScale(scale);
      syncAllUi();
      return res;
    },
    openStarInspector: (viaKeyboard = false) => selectStarAndOpenInspector(null, viaKeyboard),
    launchShootingStarForTest: (targetWorldPos = null) => launchUserShootingStar(targetWorldPos),
    openHelpModalForTest: () => dialogs.openHelpModal(),
    getUndoDepth: () => undoStack.length,
    performUndoForTest: () => performUndo(),
    triggerWavExportForTest: () => handleSaveAudio()
  });

  // ── 10. Main Animation Loop (Zero Unnecessary Allocations) ────────────────
  let lastFrameMs = performance.now();
  let elapsedSec = 0;

  const frameState = {
    snapshot: readySnap,
    dtSec: 0,
    elapsedSec: 0,
    nowMs: lastFrameMs,
    selectedBodyId: null,
    hoveredBodyId: null,
    highlightRingRadius: null,
    anySolo: false,
    preview: null,
    slingOriginWorld: null,
    slingPointerWorld: null,
    slingCancelArmed: false,
    armHandleState: "rest",
    armSnappedDetent: null
  };

  function tick(nowMs) {
    const rawDtSec = Math.max(0, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;
    const dtSec = Math.min(rawDtSec, 0.05);
    elapsedSec = (elapsedSec + dtSec) % 1000.0;

    // Smooth 360ms ease-in-out Arm B glide along [15°, 345°] when stop button clicked
    if (armGlide) {
      const u = Math.min(1, Math.max(0, (nowMs - armGlide.startMs) / armGlide.durationMs));
      const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      const nextDeg = armGlide.fromDeg + (armGlide.toDeg - armGlide.fromDeg) * eased;
      engine.setSecondArm({ enabled: true, angleDeg: u >= 1 ? armGlide.toDeg : nextDeg });
      if (u >= 1) armGlide = null;
    }

    audio.resetFrameBudget();
    const events = engine.step(dtSec, nowMs, { suppressAmbient: cardVeilOpen });
    const snap = engine.getSnapshot();
    const proj = renderer.getProjection();
    const audioState = audio.getState();

    // Process shooting star ring-pluck glissando events (never announce per-pluck to SR!)
    const ssEvents = Array.isArray(events.shootingStarEvents) ? events.shootingStarEvents : [];
    for (let i = 0; i < ssEvents.length; i += 1) {
      const ev = ssEvents[i];
      if (typeof renderer.triggerShootingStarGlint === "function") {
        renderer.triggerShootingStarGlint(ev.worldX, ev.worldY, nowMs);
      }
      if (audioState === "running") {
        audio.triggerShootingStarPluck(ev);
      } else if (audioState === "locked") {
        chrome.pulseWhisperSpeaker(nowMs);
      }
    }

    // Process meridian crossing events (Arm A "primary" + Arm B "secondary")
    for (let i = 0; i < events.meridianEvents.length; i += 1) {
      const ev = events.meridianEvents[i];
      if (ev.mutedOrDimmed) continue;
      if (Math.hypot(ev.worldX, ev.worldY) > snap.worldExtent) continue;

      const arm = ev.arm === "secondary" || ev.armId === "B" ? "secondary" : "primary";
      renderer.triggerMeridianPulse(ev.worldX, ev.worldY, ev.intensity, ev.bodyId, nowMs, arm);

      if (audioState === "locked") {
        chrome.pulseWhisperSpeaker(nowMs);
      } else if (audioState === "running") {
        const sp = renderer.worldToScreen(ev.worldX, ev.worldY);
        const pan = Math.max(-1, Math.min(1, (sp.x - proj.cx) / Math.max(proj.skyRadius, 1)));
        const played = audio.triggerChime({
          bodyId: ev.bodyId,
          arm,
          freqHz: ev.freqHz,
          voice: ev.voice,
          pan,
          intensity: ev.intensity,
          subFrameOffsetSec: ev.subFrameOffsetSec
        });
        if (played) {
          recordEvent("meridian_chime", {
            body_id: ev.bodyId,
            arm,
            note: ev.note,
            voice: ev.voice,
            pan: Number(pan.toFixed(3))
          });
        }
      }
    }

    // Process inelastic mergers
    if (events.mergedEvents.length > 0) {
      for (let i = 0; i < events.mergedEvents.length; i += 1) {
        const m = events.mergedEvents[i];
        renderer.triggerMergeRipple(m.worldX, m.worldY, nowMs);
        if (selectedBodyId === m.removedId) {
          selectedBodyId = null;
          inspector.close(false);
        }
      }
      dialogs.showToast({
        text: STRINGS["toast.worlds_merged"],
        variant: "info",
        durationMs: 4000
      });
      syncAllUi();
    }

    // Process pruned escaping worlds (D-4)
    if (events.escapedEvents.length > 0) {
      for (let i = 0; i < events.escapedEvents.length; i += 1) {
        if (selectedBodyId === events.escapedEvents[i].bodyId) {
          selectedBodyId = null;
          inspector.close(false);
        }
      }
      dialogs.showToast({
        text: STRINGS["toast.world_escaped"],
        variant: "info",
        durationMs: 4000
      });
      syncAllUi();
    }

    // Update orbital drone bus (outside 16-voice cap, D-7)
    let speedSum = 0;
    let activeWorldCount = 0;
    let anySolo = false;
    for (let i = 0; i < snap.bodies.length; i += 1) {
      const b = snap.bodies[i];
      if (b.isStar) continue;
      activeWorldCount += 1;
      if (b.solo) anySolo = true;
      speedSum += Math.hypot(b.vx, b.vy);
    }
    const meanSpeedNorm = activeWorldCount > 0 ? Math.min(1, speedSum / (activeWorldCount * 1.6)) : 0;
    audio.updateDrone({
      activeCount: activeWorldCount,
      meanSpeedNorm,
      paused: snap.paused
    });

    // Render sky frame (suppress interactive hover/handle highlights while Card Veil is active — SHADER_V1_1 §1.1)
    frameState.snapshot = snap;
    frameState.dtSec = dtSec;
    frameState.elapsedSec = elapsedSec;
    frameState.nowMs = nowMs;
    frameState.selectedBodyId = cardVeilOpen ? null : selectedBodyId;
    frameState.hoveredBodyId = cardVeilOpen ? null : hoveredBodyId;
    frameState.highlightRingRadius = cardVeilOpen ? null : highlightRingRadius;
    frameState.anySolo = anySolo;
    frameState.preview = cardVeilOpen ? null : slingVisual.preview;
    frameState.slingOriginWorld = cardVeilOpen ? null : slingVisual.originWorld;
    frameState.slingPointerWorld = cardVeilOpen ? null : slingVisual.pointerWorld;
    frameState.slingCancelArmed = cardVeilOpen ? false : slingVisual.cancelArmed;
    frameState.armHandleState = cardVeilOpen ? "rest" : armHandleVisual.state;
    frameState.armSnappedDetent = cardVeilOpen ? null : armHandleVisual.snappedDetent;
    renderer.render(frameState);

    // Sync transparent DOM Arm B handle, keyboard star focus target, off-screen chevrons & throttled inspector
    chrome.updateArmHandlePosition(renderer, snap);
    chrome.updateStarFocusTarget(renderer, snap);
    chrome.updateEdgeChevrons(snap, renderer);
    if (inspector.isOpen()) {
      inspector.update(snap, theme, engine.getAmbientShootingStars());
    }

    window.requestAnimationFrame(tick);
  }

  window.requestAnimationFrame(tick);
  return { engine, renderer, audio };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => bootCarillon(), { once: true });
  } else {
    bootCarillon();
  }
}
