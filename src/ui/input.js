/**
 * CARILLON v1.0 — Tactile Pointer State Machine & Keyboard Hygiene
 * Implements UX_SPEC_CARILLON.md §7.1 (pointer machine), §6.13 (sling badge),
 * and §7.4 (keyboard shortcuts & hygiene). Zero innerHTML. Named exports only.
 */

import { STRINGS } from "./copy.js";
import { createEccentricityGlyph, updateEccentricityGlyph } from "./icons.js";

const MAX_SLING_CORD_CSS = 240;

const SHAPE_COPY_KEYS = Object.freeze({
  round: "sling.shape.round",
  gentle: "sling.shape.gentle",
  long: "sling.shape.long",
  very_long: "sling.shape.very_long",
  escape: "sling.shape.escape",
  plunge: "sling.shape.plunge"
});

const PRESET_KEYS = Object.freeze({
  "1": "winter_solstice",
  "2": "keplers_chord",
  "3": "figure8_waltz",
  "4": "binary_hearth",
  "5": "open_sky"
});

export function createInputController({
  canvas,
  slingBadgeEl,
  slingVelocityGain,
  maxBodies,
  getSnapshot,
  getRenderer,
  getAudioState,
  isContemplating,
  onUnlockAudio,
  onSelectWorld,
  onClearSelection,
  onHoverWorld,
  onSkyFull,
  onBeginSling,
  onPredictSling,
  onEndSling,
  onLaunchBody,
  onSlingStateChange,
  onShortcut
}) {
  // ── Sling Badge DOM (Zero innerHTML) ──────────────────────────────────────
  const eccGlyph = createEccentricityGlyph();
  const noteSpan = document.createElement("span");
  noteSpan.className = "t5-control sling-badge-note";
  const sepSpan = document.createElement("span");
  sepSpan.className = "t5-control sling-badge-sep";
  sepSpan.textContent = "\u00b7";
  const shapeSpan = document.createElement("span");
  shapeSpan.className = "t5-control sling-badge-shape";
  const cancelSpan = document.createElement("span");
  cancelSpan.className = "t5-control sling-badge-cancel";
  cancelSpan.textContent = STRINGS["sling.cancel"];
  cancelSpan.hidden = true;

  slingBadgeEl.appendChild(eccGlyph);
  slingBadgeEl.appendChild(noteSpan);
  slingBadgeEl.appendChild(sepSpan);
  slingBadgeEl.appendChild(shapeSpan);
  slingBadgeEl.appendChild(cancelSpan);

  // ── Pointer State Machine (§7.1) ──────────────────────────────────────────
  let mode = "IDLE"; // IDLE | PRESS_WORLD | PRESS_STAR | PRESS_SKY | SLING | CANCEL_ARMED
  const activePointers = new Set();
  let primaryPointerId = null;
  let primaryPointerType = "mouse";
  let pressedWorldId = null;
  let originCss = null;
  let originWorld = null;
  let currentPointerWorld = null;
  let currentVelWorld = null;
  let currentPreview = null;

  // Idle cursor hiding in Contemplation mode (3s)
  let idleCursorTimer = null;
  function bumpCursorActivity() {
    canvas.classList.remove("cursor-hidden");
    if (idleCursorTimer !== null) {
      clearTimeout(idleCursorTimer);
      idleCursorTimer = null;
    }
    if (isContemplating()) {
      idleCursorTimer = setTimeout(() => {
        if (isContemplating() && mode === "IDLE") {
          canvas.classList.add("cursor-hidden");
        }
      }, 3000);
    }
  }

  function hideSlingBadge() {
    slingBadgeEl.classList.remove("is-visible", "is-warn", "is-cancel");
    slingBadgeEl.hidden = true;
  }

  function positionSlingBadge(cssX, cssY, pointerType) {
    const bw = slingBadgeEl.offsetWidth || 156;
    const bh = slingBadgeEl.offsetHeight || 32;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left;
    let top;
    if (pointerType === "touch") {
      // Touch: centered horizontally on contact x, bottom at pointer.y - 72 (clears thumb)
      left = cssX - bw / 2;
      top = cssY - 72 - bh;
    } else {
      // Mouse/pen: bottom-left corner at pointer + (16, -16)
      left = cssX + 16;
      top = cssY - 16 - bh;
    }

    // Flip if crossing viewport edge minus 8px
    if (left + bw > vw - 8) left = cssX - 16 - bw;
    if (left < 8) left = 8;
    if (top < 8) top = cssY + (pointerType === "touch" ? 28 : 16);
    if (top + bh > vh - 8) top = vh - 8 - bh;

    // Avoid overlapping any visible [data-chrome] rect
    const chromes = document.querySelectorAll("[data-chrome]:not([hidden])");
    for (let i = 0; i < chromes.length; i += 1) {
      const r = chromes[i].getBoundingClientRect();
      if (left < r.right + 4 && left + bw > r.left - 4 && top < r.bottom + 4 && top + bh > r.top - 4) {
        if (top < vh * 0.5) {
          top = Math.min(vh - 8 - bh, r.bottom + 8);
        } else {
          top = Math.max(8, r.top - bh - 8);
        }
      }
    }

    slingBadgeEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function updateSlingBadge(cssX, cssY, pointerType, cancelArmed, preview) {
    slingBadgeEl.hidden = false;
    slingBadgeEl.classList.add("is-visible");

    if (cancelArmed) {
      slingBadgeEl.classList.add("is-cancel");
      slingBadgeEl.classList.remove("is-warn");
      eccGlyph.style.display = "none";
      noteSpan.hidden = true;
      sepSpan.hidden = true;
      shapeSpan.hidden = true;
      cancelSpan.hidden = false;
    } else if (preview) {
      const isWarn = preview.regime === "escape" || preview.regime === "plunge";
      slingBadgeEl.classList.remove("is-cancel");
      slingBadgeEl.classList.toggle("is-warn", isWarn);
      eccGlyph.style.display = "";
      noteSpan.hidden = false;
      sepSpan.hidden = false;
      shapeSpan.hidden = false;
      cancelSpan.hidden = true;

      updateEccentricityGlyph(eccGlyph, preview.eccentricity, preview.regime);
      noteSpan.textContent = preview.note || "C4";
      const shapeKey = SHAPE_COPY_KEYS[preview.shape] || "sling.shape.round";
      shapeSpan.textContent = STRINGS[shapeKey];
    }

    positionSlingBadge(cssX, cssY, pointerType);
  }

  function notifySlingVisual() {
    if (!onSlingStateChange) return;
    const active = mode === "SLING" || mode === "CANCEL_ARMED";
    onSlingStateChange({
      active,
      cancelArmed: mode === "CANCEL_ARMED",
      originWorld: active ? originWorld : null,
      pointerWorld: active ? currentPointerWorld : null,
      preview: mode === "SLING" ? currentPreview : null
    });
  }

  function resetToIdle(callEndPreview = true) {
    const wasSlinging = mode === "PRESS_SKY" || mode === "SLING" || mode === "CANCEL_ARMED";
    mode = "IDLE";
    primaryPointerId = null;
    pressedWorldId = null;
    originCss = null;
    originWorld = null;
    currentPointerWorld = null;
    currentVelWorld = null;
    currentPreview = null;
    canvas.dataset.cursor = "crosshair";
    hideSlingBadge();
    if (wasSlinging && callEndPreview && onEndSling) {
      onEndSling();
    }
    notifySlingVisual();
  }

  function cancelActiveSling() {
    if (mode !== "SLING" && mode !== "CANCEL_ARMED" && mode !== "PRESS_SKY") return false;
    resetToIdle(true);
    return true;
  }

  function eventToCanvasCss(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: rect.width || window.innerWidth,
      h: rect.height || window.innerHeight
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    bumpCursorActivity();

    // 2nd pointer down cancels any active interaction (including PRESS_WORLD/PRESS_STAR/SLING — CRB-05)
    if (activePointers.size >= 1) {
      activePointers.add(e.pointerId);
      resetToIdle(true);
      return;
    }

    activePointers.add(e.pointerId);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    // Rule SB-03a: if audio is locked, consume first tap to unlock ONLY
    if (getAudioState() === "locked") {
      onUnlockAudio();
      return;
    }

    const p = eventToCanvasCss(e);
    const snapshot = getSnapshot();
    const renderer = getRenderer();
    const hit = renderer.hitTestSwept(
      p.x,
      p.y,
      e.pointerType,
      snapshot.bodies,
      snapshot.renderPositions,
      performance.now()
    );

    primaryPointerId = e.pointerId;
    primaryPointerType = e.pointerType || "mouse";

    if (hit && hit.bodyId && !hit.isStar && !isContemplating()) {
      mode = "PRESS_WORLD";
      pressedWorldId = hit.bodyId;
      return;
    }

    if (hit && hit.isStar) {
      mode = "PRESS_STAR";
      return;
    }

    if (snapshot.bodyCount >= maxBodies) {
      onSkyFull();
      primaryPointerId = null;
      return;
    }

    mode = "PRESS_SKY";
    originCss = { x: p.x, y: p.y };
    originWorld = renderer.screenToWorld(p.x, p.y);
    currentPointerWorld = originWorld;
    currentVelWorld = { x: 0, y: 0 };
    currentPreview = null;
    if (onBeginSling) onBeginSling();
  });

  canvas.addEventListener("pointermove", (e) => {
    bumpCursorActivity();
    const p = eventToCanvasCss(e);
    const renderer = getRenderer();

    if (p.w > 0 && p.h > 0) {
      renderer.setPointerNdc((p.x / p.w) * 2 - 1, -((p.y / p.h) * 2 - 1));
    }

    if (mode === "IDLE") {
      if (e.pointerType !== "touch") {
        const snapshot = getSnapshot();
        const hit = renderer.hitTestSwept(
          p.x,
          p.y,
          e.pointerType,
          snapshot.bodies,
          snapshot.renderPositions,
          performance.now()
        );
        const hoveredId = hit && hit.bodyId && !hit.isStar && !isContemplating() ? hit.bodyId : null;
        canvas.dataset.cursor = hoveredId ? "pointer" : "crosshair";
        if (onHoverWorld) onHoverWorld(hoveredId);
      }
      return;
    }

    if (e.pointerId !== primaryPointerId) return;
    if (mode !== "PRESS_SKY" && mode !== "SLING" && mode !== "CANCEL_ARMED") return;

    const dxCss = p.x - originCss.x;
    const dyCss = p.y - originCss.y;
    const distCss = Math.hypot(dxCss, dyCss);

    if (mode === "PRESS_SKY") {
      const threshold = primaryPointerType === "touch" ? 10 : 6;
      if (distCss < threshold) return;
      mode = "SLING";
      canvas.dataset.cursor = "grabbing";
      if (onHoverWorld) onHoverWorld(null);
    }

    const deadZone = primaryPointerType === "touch" ? 24 : 16;
    if (distCss < deadZone) {
      mode = "CANCEL_ARMED";
      currentPointerWorld = renderer.screenToWorld(p.x, p.y);
      currentVelWorld = { x: 0, y: 0 };
      currentPreview = null;
      updateSlingBadge(p.x, p.y, primaryPointerType, true, null);
      notifySlingVisual();
      return;
    }

    mode = "SLING";
    const clampScale = distCss > MAX_SLING_CORD_CSS ? MAX_SLING_CORD_CSS / distCss : 1;
    const clampedCssX = originCss.x + dxCss * clampScale;
    const clampedCssY = originCss.y + dyCss * clampScale;
    const pointerWorld = renderer.screenToWorld(clampedCssX, clampedCssY);

    // Throw convention: velocity points from origin toward pointer (DPR-invariant in world units)
    const velWorld = {
      x: (pointerWorld.x - originWorld.x) * slingVelocityGain,
      y: (pointerWorld.y - originWorld.y) * slingVelocityGain
    };

    currentPointerWorld = pointerWorld;
    currentVelWorld = velWorld;
    currentPreview = onPredictSling ? onPredictSling(originWorld, velWorld) : null;

    updateSlingBadge(p.x, p.y, primaryPointerType, false, currentPreview);
    notifySlingVisual();
  });

  canvas.addEventListener("pointerup", (e) => {
    activePointers.delete(e.pointerId);
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (e.pointerId !== primaryPointerId) return;

    const finishedMode = mode;
    const worldId = pressedWorldId;
    const launchOrigin = originWorld;
    const launchVel = currentVelWorld;

    resetToIdle(true);

    if (finishedMode === "PRESS_WORLD" && worldId) {
      onSelectWorld(worldId, false);
    } else if (finishedMode === "PRESS_STAR" || finishedMode === "PRESS_SKY") {
      onClearSelection();
    } else if (finishedMode === "SLING" && launchOrigin && launchVel) {
      onLaunchBody(launchOrigin, launchVel);
    }
  });

  canvas.addEventListener("pointercancel", (e) => {
    activePointers.delete(e.pointerId);
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (e.pointerId === primaryPointerId) {
      resetToIdle(true);
    }
  });

  canvas.addEventListener("pointerleave", () => {
    if (mode === "IDLE" && onHoverWorld) {
      onHoverWorld(null);
    }
  });

  // ── Keyboard Map & Strict Hygiene (UX_SPEC §7.4) ──────────────────────────
  document.addEventListener("keydown", (e) => {
    // 1. Never intercept with Cmd / Ctrl / Alt held (⌘R, ⌘C, etc.)
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target;
    const tag = target && target.tagName ? target.tagName.toUpperCase() : "";
    const inEditable =
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      Boolean(target && target.isContentEditable);
    const inInteractiveRole = Boolean(
      target &&
        typeof target.closest === "function" &&
        target.closest('[role="slider"], [role="listbox"], [role="radiogroup"], [role="menu"], [role="dialog"]')
    );

    // Escape always peels 1 layer cleanly
    if (e.key === "Escape") {
      if (cancelActiveSling()) {
        e.preventDefault();
        return;
      }
      if (onShortcut("escape")) {
        e.preventDefault();
      }
      return;
    }

    // 2. Ignore global shortcuts inside inputs or complex widgets
    if (inEditable || inInteractiveRole) return;

    // 3. Ignore Space & Enter on native interactive controls (zero double-fire!)
    if (e.key === " " || e.key === "Enter") {
      const isNativeButton = Boolean(
        target &&
          typeof target.closest === "function" &&
          target.closest('button, a, [role="button"], [role="switch"], [role="radio"], [role="option"]')
      );
      if (isNativeButton) return;
    }

    // 4. Canvas-focused world cycling (ArrowLeft / ArrowRight / Enter)
    if (document.activeElement === canvas) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onShortcut("cycle_world", -1);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onShortcut("cycle_world", 1);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        onShortcut("open_selected_inspector");
        return;
      }
    }

    // 5. Ignore key repeat for every toggle / discrete action
    if (e.repeat) return;

    const k = e.key;
    if (k === " ") {
      e.preventDefault();
      onShortcut("play_pause");
      return;
    }
    if (Object.hasOwn(PRESET_KEYS, k)) {
      e.preventDefault();
      onShortcut("preset", PRESET_KEYS[k]);
      return;
    }
    const lower = k.toLowerCase();
    if (lower === "g") {
      e.preventDefault();
      onShortcut("toggle_physics");
    } else if (lower === "t") {
      e.preventDefault();
      onShortcut("toggle_theme");
    } else if (lower === "m") {
      e.preventDefault();
      onShortcut("toggle_sound");
    } else if (lower === "c") {
      e.preventDefault();
      onShortcut("toggle_contemplation");
    } else if (lower === "a") {
      e.preventDefault();
      onShortcut("add_world");
    } else if (lower === "r") {
      // R = Reverse (Reset Sky has NO single-key shortcut — DECLO R5)
      e.preventDefault();
      onShortcut("toggle_reverse");
    }
  });

  return {
    cancelActiveSling,
    isSlinging: () => mode === "SLING" || mode === "CANCEL_ARMED",
    bumpCursorActivity
  };
}
