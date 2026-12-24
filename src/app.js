/**
 * CARILLON v1.0 — Composition Root
 * Wires src/engine/engine.js, src/render/renderer.js, src/audio/audio_engine.js,
 * and src/ui/* cleanly to TECH_PLAN_CARILLON.md §2 contracts.
 * Zero innerHTML, zero external network calls, named exports only.
 */

import {
  createEngine,
  MAX_BODIES,
  MAX_BLUEPRINT_BYTES,
  SLING_VELOCITY_GAIN,
  MASS_MIN,
  MASS_MAX
} from "./engine/engine.js";
import { createRenderer } from "./render/renderer.js";
import { createAudioEngine } from "./audio/audio_engine.js";
import {
  STRINGS,
  formatCopy,
  formatWorldCount,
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
import { createInputController } from "./ui/input.js";

const PRESET_ORDER = Object.freeze([
  "winter_solstice",
  "keplers_chord",
  "figure8_waltz",
  "binary_hearth",
  "open_sky"
]);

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
  let undoSlot = null;
  let lastWrittenHash = "";
  let compactSheetHeight = 0;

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
  const toastRegion = document.getElementById("toast-region");
  const liveRegion = document.getElementById("live-region");
  const fileInput = document.getElementById("sky-file-input");

  const isWide = () => isWideViewport(window.innerWidth, window.innerHeight);
  const isReducedMotion = () => reducedMotion;

  // ── 4. Initialize Renderer (WebGL2 with Canvas 2D Fallback) ───────────────
  let shownCanvasFallbackToast = false;
  let dialogs = null;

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
    isWide,
    isReducedMotion,
    onAnnounce: (msg) => chrome.announce(msg),
    onPostcardExported: (ev) => recordEvent("postcard_exported", ev),
    onFileDropped: (file) => handleSkyFileImport(file)
  });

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
        // Use layout height (offsetHeight/scrollHeight) rather than transformed getBoundingClientRect().top
        // so sky recenters cleanly into the visible gap even while the sheet slides up from translateY(100%).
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

  function unlockAudioFromGesture() {
    if (audio.getState() !== "locked") return audio.getState();
    const nextState = audio.unlockFromGesture();
    if (nextState === "running") {
      recordEvent("audio_unlocked", {
        state: "running",
        sample_rate: audio.getSampleRate()
      });
      chrome.announce(STRINGS["live.sound_on"]);
    }
    syncAllUi();
    return nextState;
  }

  function hasAnySolo(snapshot) {
    return Boolean(snapshot && snapshot.bodies.some((b) => !b.isStar && b.solo));
  }

  function syncAllUi() {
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
      modalOpen: dialogs.isAnyModalOpen()
    });
    inspector.update(snap, theme);
  }

  function performUndo() {
    if (!undoSlot) return;
    const saved = undoSlot;
    undoSlot = null;
    const res = engine.restoreUndoSnapshot(saved);
    if (!res.ok) return;
    renderer.clearTrails();
    selectedBodyId = null;
    inspector.close(false);
    audio.setScale(res.snapshot.scaleId);
    chrome.announce(STRINGS["live.sky_restored"]);
    syncAllUi();
  }

  function loadPresetWithUndo(presetId) {
    const before = engine.getSnapshot();
    const wasDirty = before.dirty;
    if (wasDirty) {
      undoSlot = engine.captureUndoSnapshot();
    }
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
    const before = engine.getSnapshot();
    const targetPreset = before.presetId || "winter_solstice";
    const wasDirty = before.dirty;
    if (wasDirty) {
      undoSlot = engine.captureUndoSnapshot();
    }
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

  async function shareCurrentSky(anchorEl) {
    const encoded = engine.encodeBlueprint({ theme });
    if (!encoded.ok) {
      dialogs.showToast({ text: STRINGS["error.link_invalid"], variant: "error" });
      return;
    }
    const newHash = `#sky=${encoded.payload}`;
    const baseHref = window.location.href.split("#")[0];
    const shareUrl = `${baseHref}${newHash}`;

    // RT-S4 anti-loop: use history.replaceState & remember lastWrittenHash
    lastWrittenHash = newHash;
    try {
      window.history.replaceState(null, "", newHash);
    } catch {
      // ignore
    }

    let copied = false;
    if (
      window.location.protocol !== "file:" &&
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (copied) {
      dialogs.showToast({ text: STRINGS["toast.share_copied"], variant: "info", durationMs: 4000 });
    } else {
      dialogs.openShareFallback({ url: shareUrl, anchorEl, invoker: anchorEl });
      syncAllUi();
    }
  }

  async function handleSkyFileImport(file) {
    if (!file) return;
    if (file.size > MAX_BLUEPRINT_BYTES) {
      recordEvent("blueprint_imported", { status: "rejected", reason: "oversized" });
      // C2-NEW-04: oversized maps to error.sky_file_invalid (reserve error.sky_too_big strictly for too_many_bodies)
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

    if (wasDirty) undoSlot = savedUndo;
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
      // D-10b outward frequency ratio: r_target = r_ref * (q / p)^(2/3)
      highlightRingRadius = rRef * Math.pow(ratio.q / ratio.p, 2 / 3);
    },
    onSoloToggle: (id, solo) => {
      // C2-NEW-03: exclusive single-world Solo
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
      undoSlot = engine.captureUndoSnapshot();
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
  const chrome = createChromeController({
    topBar,
    dockBar,
    restoreWrap,
    whisperSlot,
    edgeChevronsEl,
    popoverLayer,
    sheetScrim,
    sheetLayer,
    liveRegion,
    tooltip,
    isWide,
    isReducedMotion,
    maxBodies: MAX_BODIES,
    actions: {
      onControlActivated: () => unlockAudioFromGesture(),
      onTogglePlay: togglePlay,
      onToggleReverse: toggleReverse,
      onSetSpeed: setSpeed,
      onSetPhysicsMode: setPhysicsMode,
      onSetTheme: setTheme,
      onSetScale: setScale,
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
      onShareSky: shareCurrentSky,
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
      }
    }
  });

  function selectWorldAndOpenInspector(bodyId, viaKeyboard = false) {
    const snap = engine.getSnapshot();
    const body = snap.bodies.find((b) => b.id === bodyId && !b.isStar);
    if (!body) return false;
    selectedBodyId = body.id;
    chrome.closePopover(false);
    chrome.closeSheet(false);
    inspector.openForBody(body, snap, theme, viaKeyboard);
    requestAnimationFrame(() => updateSkyFraming(false));
    syncAllUi();
    return true;
  }

  // ── Input Controller (Pointer Machine & Keyboard Shortcuts) ───────────────
  const input = createInputController({
    canvas,
    slingBadgeEl,
    slingVelocityGain: SLING_VELOCITY_GAIN,
    maxBodies: MAX_BODIES,
    getSnapshot: () => engine.getSnapshot(),
    getRenderer: () => renderer,
    getAudioState: () => audio.getState(),
    isContemplating: () => contemplating,
    onUnlockAudio: () => unlockAudioFromGesture(),
    onSelectWorld: (id, viaKb) => selectWorldAndOpenInspector(id, viaKb),
    onClearSelection: () => {
      if (inspector.isOpen()) {
        inspector.close(false);
      } else if (selectedBodyId) {
        selectedBodyId = null;
      }
      chrome.closePopover(false);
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
    onShortcut: (action, payload) => {
      if (action === "escape") {
        // Peel strictly 1 layer: sling (already checked) -> tooltip -> popover/sheet/dialog -> inspector -> contemplation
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

      if (action === "cycle_world") {
        const snap = engine.getSnapshot();
        const worlds = snap.bodies.filter((b) => !b.isStar);
        if (worlds.length === 0) return true;
        const curIdx = worlds.findIndex((b) => b.id === selectedBodyId);
        const nextIdx =
          curIdx < 0
            ? payload > 0
              ? 0
              : worlds.length - 1
            : (curIdx + payload + worlds.length) % worlds.length;
        const target = worlds[nextIdx];
        selectedBodyId = target.id;
        chrome.announce(
          formatCopy("live.world_selected", {
            index: target.index,
            noteSpoken: target.noteSpoken
          })
        );
        return true;
      }

      if (action === "open_selected_inspector") {
        if (selectedBodyId) {
          selectWorldAndOpenInspector(selectedBodyId, true);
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
      }
      return true;
    }
  });

  // ── 7. Hashchange, Resize, DPR, Visibility & Reduced-Motion Listeners ─────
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
    if (wasDirty) undoSlot = savedUndo;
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
    // Note UX_SPEC §10: changing OS setting mid-session applies at once,
    // except speed is NOT forced back (user may have chosen it).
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

  // ── 8. Boot Notices & app_ready Telemetry ─────────────────────────────────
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

  const readySnap = engine.getSnapshot();
  recordEvent("app_ready", {
    renderer: renderer.rendererType,
    theme,
    preset: readySnap.presetId || "custom",
    reduced_motion: reducedMotion
  });

  // ── 9. Lightweight Read-Only QA Handle (Live Verification Only) ───────────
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
    openInspectorForIndex: (oneBasedIndex) => {
      const snap = engine.getSnapshot();
      const body = snap.bodies.find((b) => !b.isStar && b.index === oneBasedIndex);
      if (!body) return false;
      return selectWorldAndOpenInspector(body.id, false);
    }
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
    slingCancelArmed: false
  };

  function tick(nowMs) {
    const rawDtSec = Math.max(0, (nowMs - lastFrameMs) / 1000);
    lastFrameMs = nowMs;
    const dtSec = Math.min(rawDtSec, 0.05);
    elapsedSec = (elapsedSec + dtSec) % 1000.0;

    audio.resetFrameBudget();
    const events = engine.step(dtSec, nowMs);
    const snap = engine.getSnapshot();
    const proj = renderer.getProjection();
    const audioState = audio.getState();

    // Process meridian crossing events
    for (let i = 0; i < events.meridianEvents.length; i += 1) {
      const ev = events.meridianEvents[i];
      if (ev.mutedOrDimmed) continue;
      if (Math.hypot(ev.worldX, ev.worldY) > snap.worldExtent) continue;

      renderer.triggerMeridianPulse(ev.worldX, ev.worldY, ev.intensity, ev.bodyId, nowMs);

      if (audioState === "locked") {
        chrome.pulseWhisperSpeaker(nowMs);
      } else if (audioState === "running") {
        const sp = renderer.worldToScreen(ev.worldX, ev.worldY);
        const pan = Math.max(-1, Math.min(1, (sp.x - proj.cx) / Math.max(proj.skyRadius, 1)));
        const played = audio.triggerChime({
          bodyId: ev.bodyId,
          freqHz: ev.freqHz,
          voice: ev.voice,
          pan,
          intensity: ev.intensity,
          subFrameOffsetSec: ev.subFrameOffsetSec
        });
        if (played) {
          recordEvent("meridian_chime", {
            body_id: ev.bodyId,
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

    // Render sky frame
    frameState.snapshot = snap;
    frameState.dtSec = dtSec;
    frameState.elapsedSec = elapsedSec;
    frameState.nowMs = nowMs;
    frameState.selectedBodyId = selectedBodyId;
    frameState.hoveredBodyId = hoveredBodyId;
    frameState.highlightRingRadius = highlightRingRadius;
    frameState.anySolo = anySolo;
    frameState.preview = slingVisual.preview;
    frameState.slingOriginWorld = slingVisual.originWorld;
    frameState.slingPointerWorld = slingVisual.pointerWorld;
    frameState.slingCancelArmed = slingVisual.cancelArmed;
    renderer.render(frameState);

    // Update off-screen bound world edge chevrons & throttled inspector readouts
    chrome.updateEdgeChevrons(snap, renderer);
    if (inspector.isOpen()) {
      inspector.update(snap, theme);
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
