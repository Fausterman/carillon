/**
 * CARILLON v1.1 — Tactile Pointer State Machine, Arm B Handle & Keyboard Hygiene
 * Implements UX_SPEC §7.1 / §6.13 / §7.4 and UX_SPEC_V1_1 §4.2–§4.3 / D-V11-5 / D-V11-6 / D-V11-15.
 * Zero innerHTML. Named exports only.
 */

import { STRINGS, getCopy, formatCopy } from "./copy.js";
import { createEccentricityGlyph, updateEccentricityGlyph } from "./icons.js";
import {
  getArmDirection,
  clampArmBAngleDeg,
  snapArmAngle
} from "../engine/meridian.js";
import {
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG
} from "../engine/constants.js";

const MAX_SLING_CORD_CSS = 240;
const WINDOWS_RESERVED_SLUGS = new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"
]);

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

/**
 * Pure URL query parser for Playable Greeting Card mode (?card=1).
 * Strict case-sensitive key & value ("1"); first value wins; never throws (HC-01..HC-14).
 */
export function parseCardParam(search) {
  if (typeof search !== "string" || search.length === 0) return false;
  try {
    return new URLSearchParams(search).get("card") === "1";
  } catch {
    return false;
  }
}

/**
 * Safe filename slug strictly from sky title (NEVER dedication — RT11-UXS1, HW-09).
 * Matches ^[a-z0-9]+(?:-[a-z0-9]+)*$, length 1..40, blocks Windows reserved device names.
 */
export function slugifyTitle(title) {
  if (typeof title !== "string" || title.length === 0) return "sky";
  let cleaned = title
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (cleaned.length > 40) {
    cleaned = cleaned.slice(0, 40).replace(/-+$/g, "");
  }
  if (!cleaned || WINDOWS_RESERVED_SLUGS.has(cleaned)) {
    return "sky";
  }
  return cleaned;
}

/**
 * Continuity unwrap for Arm B dragging across 12 o'clock (RT11-P2, RT-M4, V11-SF-03).
 * Prevents 345° -> 15° wrap jumps so 12 o'clock behaves like a physical stop pin.
 */
export function unwrapDragAngleDeg(prevUnwrappedDeg, rawClockDeg) {
  const prevMod = ((prevUnwrappedDeg % 360) + 360) % 360;
  let delta = rawClockDeg - prevMod;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return prevUnwrappedDeg + delta;
}

/**
 * Pure Arm B handle hit-test using shared getArmDirection (single source of truth, MC-11-01(b)).
 */
export function hitTestArmHandle(point, projection, angleDeg, slopPx = 16) {
  if (!point || !projection) return false;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  if (!Number.isFinite(projection.cx) || !Number.isFinite(projection.cy) || !Number.isFinite(projection.skyRadius)) {
    return false;
  }
  const dir = getArmDirection(clampArmBAngleDeg(angleDeg));
  const skyR = projection.skyRadius;
  const mini = skyR < 150 ? Math.max(0.48, Math.min(1.0, skyR / 150)) : 1.0;
  const rOuterCss = Number.isFinite(projection.rOuterCss) ? projection.rOuterCss : skyR * (3.85 / 4.2);
  const rTrack = Number.isFinite(projection.handleTrackRadiusCss)
    ? projection.handleTrackRadiusCss
    : rOuterCss + 12 * mini;
  const hx = projection.cx + dir.dx * rTrack;
  const hy = projection.cy - dir.dy * rTrack;
  const effectiveSlop = Number.isFinite(slopPx) && slopPx > 0 ? slopPx : 16;
  return Math.hypot(point.x - hx, point.y - hy) <= effectiveSlop;
}

/**
 * Pure pointer target arbitration (QA_PLAN_V1_1 §1, MC-11-10):
 * Arm handle is ALWAYS tested FIRST before worlds, star, or open sky.
 */
export function resolvePointerTarget(point, ctx = {}) {
  const pointerType = ctx.pointerType || "mouse";
  const defaultSlop = pointerType === "touch" ? 22 : 16;
  const slopPx = Number.isFinite(ctx.handleSlopPx) ? ctx.handleSlopPx : defaultSlop;

  if (ctx.armEnabled && !ctx.handleHidden) {
    const hitHandle =
      typeof ctx.hitTestHandle === "function"
        ? ctx.hitTestHandle(point.x, point.y, pointerType, ctx.armAngleDeg)
        : hitTestArmHandle(point, ctx.projection, ctx.armAngleDeg, slopPx);
    if (hitHandle) return "arm_handle";
  }

  const worldHit = ctx.worldHit || null;
  if (worldHit && worldHit.bodyId && !worldHit.isStar && !ctx.contemplating) {
    return "world";
  }
  if (worldHit && worldHit.isStar) {
    return "star";
  }
  return "sky";
}

/**
 * Pure double-tap empty sky classifier (UX_SPEC_V1_2 §4.2, TC-12.4.3):
 * Returns true iff two rapid stationary taps on empty sky share pointerType
 * within time & distance slop (<= 320ms / <= 24px mouse; <= 360ms / <= 40px touch).
 */
export function classifySkyDoubleTap(lastTap, currTap) {
  if (!lastTap || !currTap) return false;
  if (lastTap.pointerType !== currTap.pointerType) return false;
  if (!Number.isFinite(lastTap.timeMs) || !Number.isFinite(currTap.timeMs)) return false;
  const dt = currTap.timeMs - lastTap.timeMs;
  const winMs = currTap.pointerType === "touch" ? 360 : 320;
  if (dt < 0 || dt > winMs) return false;
  const maxPx = currTap.pointerType === "touch" ? 40 : 24;
  return Math.hypot(currTap.x - lastTap.x, currTap.y - lastTap.y) <= maxPx;
}

/**
 * Pure global keyboard shortcut hygiene guard (UX_SPEC §7.4, TC-12.4.4, M-V12-12):
 * Returns true when global shortcuts (like W) MUST be ignored.
 */
export function shouldIgnoreGlobalShortcut(target, opts = {}) {
  if (opts.cardVeilOpen || opts.modalOpen) return true;
  if (opts.metaKey || opts.ctrlKey || opts.altKey) return true;
  if (opts.repeat) return true;
  const tag = target && target.tagName ? String(target.tagName).toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target && target.isContentEditable)) {
    return true;
  }
  if (
    target &&
    typeof target.closest === "function" &&
    target.closest('[role="slider"], [role="listbox"], [role="radiogroup"], [role="menu"], [role="dialog"]')
  ) {
    return true;
  }
  return false;
}

export function createInputController({
  canvas,
  slingBadgeEl,
  armHandleEl = null,
  starFocusEl = null,
  tooltip = null,
  slingVelocityGain,
  maxBodies,
  getSnapshot,
  getRenderer,
  getAudioState,
  isContemplating,
  isCardVeilOpen = () => false,
  isInspectorOpen = () => false,
  isModalOpen = () => false,
  isHelpOpen = () => false,
  isPopoverOrSheetOpen = () => false,
  onUnlockAudio,
  onSelectWorld,
  onSelectStar = null,
  onDoubleTapSky = null,
  onClearSelection,
  onHoverWorld,
  onSkyFull,
  onBeginSling,
  onPredictSling,
  onEndSling,
  onLaunchBody,
  onSlingStateChange,
  onArmHandleStateChange = null,
  onArmDragMove = null,
  onArmDragCommit = null,
  onArmDragCancel = null,
  onArmKeyStep = null,
  onShortcut
}) {
  // ── Sling & Angle Badge DOM (Zero innerHTML) ──────────────────────────────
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
  let pressedStarId = null;
  let starDownCss = null;
  let hadOverlayOnSkyDown = false;
  let skyWasFullOnDown = false;
  let lastSkyTap = null; // { timeMs, x, y, pointerType }
  let originCss = null;
  let originWorld = null;
  let currentPointerWorld = null;
  let currentVelWorld = null;
  let currentPreview = null;

  // ── Arm B Handle Pointer & Focus State Machine (UX_SPEC_V1_1 §4.3) ────────
  let armDragging = false;
  let armPointerId = null;
  let armPointerType = "mouse";
  let armStartDeg = 180;
  let armUnwrappedDeg = 180;
  let armCurrentDeg = 180;
  let armSnappedDetent = null;
  let armHovering = false;
  let armFocused = false;
  let angleBadgeHideTimer = null;

  function emitArmVisualState() {
    if (!onArmHandleStateChange) return;
    let st = "rest";
    if (armDragging) st = "drag";
    else if (armHovering) st = "hover";
    else if (armFocused) st = "focus";
    onArmHandleStateChange({
      state: st,
      focusVisible: armFocused,
      snappedDetent: armSnappedDetent,
      dragging: armDragging
    });
  }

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
        if (isContemplating() && mode === "IDLE" && !armDragging) {
          canvas.classList.add("cursor-hidden");
        }
      }, 3000);
    }
  }

  function hideSlingBadge() {
    if (angleBadgeHideTimer !== null) {
      clearTimeout(angleBadgeHideTimer);
      angleBadgeHideTimer = null;
    }
    slingBadgeEl.classList.remove("is-visible", "is-warn", "is-cancel", "is-angle-badge");
    slingBadgeEl.hidden = true;
  }

  function avoidChromeAndClampBadge(left, top, bw, bh, vw, vh) {
    let lx = Math.max(8, Math.min(vw - bw - 8, left));
    let ty = Math.max(8, Math.min(vh - bh - 8, top));
    const chromes = document.querySelectorAll("[data-chrome]:not([hidden])");
    for (let i = 0; i < chromes.length; i += 1) {
      const r = chromes[i].getBoundingClientRect();
      if (lx < r.right + 4 && lx + bw > r.left - 4 && ty < r.bottom + 4 && ty + bh > r.top - 4) {
        if (ty < vh * 0.5) {
          ty = Math.min(vh - 8 - bh, r.bottom + 8);
        } else {
          ty = Math.max(8, r.top - bh - 8);
        }
      }
    }
    return { left: lx, top: ty };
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

    if (left + bw > vw - 8) left = cssX - 16 - bw;
    if (left < 8) left = 8;
    if (top < 8) top = cssY + (pointerType === "touch" ? 28 : 16);
    if (top + bh > vh - 8) top = vh - 8 - bh;

    const placed = avoidChromeAndClampBadge(left, top, bw, bh, vw, vh);
    slingBadgeEl.style.transform = `translate3d(${Math.round(placed.left)}px, ${Math.round(placed.top)}px, 0)`;
  }

  function showAngleBadge(angleDeg) {
    if (angleBadgeHideTimer !== null) {
      clearTimeout(angleBadgeHideTimer);
      angleBadgeHideTimer = null;
    }
    const renderer = getRenderer();
    const proj = renderer.getProjection();
    const dir = getArmDirection(angleDeg);
    const pos =
      typeof renderer.getSecondArmHandleScreenPos === "function"
        ? renderer.getSecondArmHandleScreenPos(angleDeg)
        : null;
    const rTrack = pos && Number.isFinite(pos.trackRadiusCss) ? pos.trackRadiusCss : proj.skyRadius * 0.95;
    // Centred inward along the radius at R_handle - 44px so it never pushes into the dock (UX_SPEC_V1_1 §4.3)
    const rBadge = Math.max(24, rTrack - 44);
    const cx = proj.cx + dir.dx * rBadge;
    const cy = proj.cy - dir.dy * rBadge;

    slingBadgeEl.hidden = false;
    slingBadgeEl.classList.add("is-visible", "is-angle-badge");
    slingBadgeEl.classList.remove("is-warn", "is-cancel");
    eccGlyph.style.display = "none";
    noteSpan.hidden = false;
    sepSpan.hidden = true;
    shapeSpan.hidden = true;
    cancelSpan.hidden = true;
    noteSpan.textContent = formatCopy("arm.readout.value", { degrees: Math.round(angleDeg) });

    const bw = slingBadgeEl.offsetWidth || 56;
    const bh = slingBadgeEl.offsetHeight || 32;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const placed = avoidChromeAndClampBadge(cx - bw / 2, cy - bh / 2, bw, bh, vw, vh);
    slingBadgeEl.style.transform = `translate3d(${Math.round(placed.left)}px, ${Math.round(placed.top)}px, 0)`;
  }

  function scheduleHideAngleBadge() {
    if (angleBadgeHideTimer !== null) clearTimeout(angleBadgeHideTimer);
    angleBadgeHideTimer = setTimeout(() => {
      angleBadgeHideTimer = null;
      if (!armDragging && mode === "IDLE") {
        hideSlingBadge();
      }
    }, 120);
  }

  function updateSlingBadge(cssX, cssY, pointerType, cancelArmed, preview) {
    slingBadgeEl.hidden = false;
    slingBadgeEl.classList.add("is-visible");
    slingBadgeEl.classList.remove("is-angle-badge");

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
    pressedStarId = null;
    starDownCss = null;
    hadOverlayOnSkyDown = false;
    skyWasFullOnDown = false;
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

  function handleArmDragMove(e) {
    if (!armDragging || e.pointerId !== armPointerId) return;
    if (e.pointerType === "mouse" && e.buttons === 0) {
      finishArmDrag(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    bumpCursorActivity();

    const p = eventToCanvasCss(e);
    const proj = getRenderer().getProjection();
    const dx = p.x - proj.cx;
    const dy = -(p.y - proj.cy); // +y UP
    if (Math.hypot(dx, dy) < 2) return;

    const rawClockDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    // Unwrap continuously without artificial [-30, 390] clamp so >236° drags stay pinned at 15°/345°
    armUnwrappedDeg = unwrapDragAngleDeg(armUnwrappedDeg, rawClockDeg);
    const clamped = clampArmBAngleDeg(armUnwrappedDeg);
    const prevDetent = armSnappedDetent;
    const snapped = snapArmAngle(clamped, prevDetent);
    armCurrentDeg = snapped.deg;
    armSnappedDetent = snapped.snappedDetent;

    if (
      armPointerType === "touch" &&
      armSnappedDetent !== null &&
      armSnappedDetent !== prevDetent &&
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      try {
        navigator.vibrate(10);
      } catch {
        // ignore
      }
    }

    if (onArmDragMove) {
      onArmDragMove({ angleDeg: armCurrentDeg, snappedDetent: armSnappedDetent });
    }
    showAngleBadge(armCurrentDeg);
    emitArmVisualState();
  }

  function handleArmDragUp(e) {
    if (!armDragging || e.pointerId !== armPointerId) return;
    e.preventDefault();
    e.stopPropagation();
    finishArmDrag(false);
  }

  function handleArmDragCancel(e) {
    if (!armDragging || e.pointerId !== armPointerId) return;
    e.preventDefault();
    e.stopPropagation();
    finishArmDrag(true);
  }

  function handleArmSecondPointerDown(e) {
    if (!armDragging || e.pointerId === armPointerId) return;
    e.preventDefault();
    e.stopPropagation();
    finishArmDrag(true);
  }

  function handleArmWindowAbort() {
    if (!armDragging) return;
    finishArmDrag(true);
  }

  function attachArmWindowListeners() {
    window.addEventListener("pointermove", handleArmDragMove, true);
    window.addEventListener("pointerup", handleArmDragUp, true);
    window.addEventListener("pointercancel", handleArmDragCancel, true);
    window.addEventListener("pointerdown", handleArmSecondPointerDown, true);
    window.addEventListener("blur", handleArmWindowAbort);
    window.addEventListener("resize", handleArmWindowAbort);
  }

  function detachArmWindowListeners() {
    window.removeEventListener("pointermove", handleArmDragMove, true);
    window.removeEventListener("pointerup", handleArmDragUp, true);
    window.removeEventListener("pointercancel", handleArmDragCancel, true);
    window.removeEventListener("pointerdown", handleArmSecondPointerDown, true);
    window.removeEventListener("blur", handleArmWindowAbort);
    window.removeEventListener("resize", handleArmWindowAbort);
  }

  function finishArmDrag(revert) {
    if (!armDragging) return false;
    const pid = armPointerId;
    const startDeg = armStartDeg;
    const finalDeg = armCurrentDeg;
    const snapped = armSnappedDetent;
    armDragging = false;
    armPointerId = null;
    detachArmWindowListeners();
    if (armHandleEl) {
      armHandleEl.classList.remove("is-dragging");
      if (pid !== null) {
        try {
          armHandleEl.releasePointerCapture(pid);
        } catch {
          // ignore
        }
      }
    }
    if (revert) {
      armSnappedDetent = null;
      hideSlingBadge();
      emitArmVisualState();
      if (onArmDragCancel) onArmDragCancel(startDeg);
    } else {
      scheduleHideAngleBadge();
      emitArmVisualState();
      if (onArmDragCommit) {
        onArmDragCommit({
          angleDeg: Math.round(finalDeg),
          snappedDetent: snapped,
          atLimit: Math.round(finalDeg) === SECOND_ARM_MIN_DEG || Math.round(finalDeg) === SECOND_ARM_MAX_DEG
        });
      }
    }
    return true;
  }

  function cancelActiveArmDrag() {
    const wasDragging = finishArmDrag(true);
    if (!wasDragging && slingBadgeEl.classList.contains("is-angle-badge")) {
      hideSlingBadge();
    }
    return wasDragging;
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

  // ── Transparent Keyboard Star Focus Proxy Events (UX_SPEC_V1_2 §3.4) ──────
  if (starFocusEl) {
    if (tooltip) {
      tooltip.attach(starFocusEl, () => getCopy("star.target.tip"));
    }
    starFocusEl.addEventListener("click", () => {
      if (isCardVeilOpen() || isContemplating()) return;
      if (onSelectStar) onSelectStar(null, true);
    });
  }

  // ── Attach Transparent DOM Arm B Handle Events (UX_SPEC_V1_1 §4.2–§4.3) ───
  if (armHandleEl) {
    if (tooltip) {
      tooltip.attach(armHandleEl, () => (armDragging ? "" : getCopy("arm.handle.tip")), "[ ]");
    }

    armHandleEl.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      armHovering = true;
      emitArmVisualState();
    });

    armHandleEl.addEventListener("pointerleave", () => {
      armHovering = false;
      emitArmVisualState();
    });

    armHandleEl.addEventListener("focus", () => {
      try {
        armFocused = armHandleEl.matches(":focus-visible");
      } catch {
        armFocused = true;
      }
      emitArmVisualState();
    });

    armHandleEl.addEventListener("blur", () => {
      armFocused = false;
      emitArmVisualState();
    });

    armHandleEl.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (isCardVeilOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      bumpCursorActivity();

      // 2nd pointer while dragging cancels and reverts (TC-11.2.13)
      if (armDragging || activePointers.size >= 1) {
        finishArmDrag(true);
        return;
      }

      // D-V11-6 / D-QA-8: handle drag while audio is locked does NOT silently unlock audio!
      const snap = getSnapshot();
      const arm = snap && snap.secondArm ? snap.secondArm : null;
      if (!arm || !arm.enabled) return;

      armDragging = true;
      armPointerId = e.pointerId;
      armPointerType = e.pointerType || "mouse";
      armStartDeg = clampArmBAngleDeg(arm.angleDeg);
      armUnwrappedDeg = armStartDeg;
      armCurrentDeg = armStartDeg;
      const initialSnap = snapArmAngle(armStartDeg, null);
      armSnappedDetent = initialSnap.snappedDetent;

      armHandleEl.classList.add("is-dragging");
      if (tooltip) tooltip.hide();
      attachArmWindowListeners();
      try {
        armHandleEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      showAngleBadge(armCurrentDeg);
      emitArmVisualState();
    });

    armHandleEl.addEventListener("lostpointercapture", (e) => {
      if (armDragging && e.pointerId === armPointerId && (!armHandleEl.isConnected || armHandleEl.hidden)) {
        finishArmDrag(true);
      }
    });

    armHandleEl.addEventListener("keydown", (e) => {
      if (isCardVeilOpen()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape" && armDragging) {
        e.preventDefault();
        e.stopPropagation();
        finishArmDrag(true);
        return;
      }
      let nextAction = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") nextAction = { delta: 1 };
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") nextAction = { delta: -1 };
      else if (e.key === "PageUp") nextAction = { delta: 15 };
      else if (e.key === "PageDown") nextAction = { delta: -15 };
      else if (e.key === "Home") nextAction = { absolute: SECOND_ARM_MIN_DEG };
      else if (e.key === "End") nextAction = { absolute: SECOND_ARM_MAX_DEG };
      if (!nextAction) return;
      e.preventDefault();
      e.stopPropagation();
      if (onArmKeyStep) onArmKeyStep(nextAction);
    });
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (isCardVeilOpen()) return;
    bumpCursorActivity();

    // 2nd pointer down cancels any active interaction (including arm drag, PRESS_WORLD, PRESS_STAR, SLING — CRB-05)
    if (armDragging) {
      lastSkyTap = null;
      finishArmDrag(true);
      return;
    }
    if (activePointers.size >= 1) {
      lastSkyTap = null;
      activePointers.add(e.pointerId);
      resetToIdle(true);
      return;
    }

    const p = eventToCanvasCss(e);
    const snapshot = getSnapshot();
    const renderer = getRenderer();
    const arm = snapshot && snapshot.secondArm ? snapshot.secondArm : null;
    const handleHidden = !armHandleEl || armHandleEl.hidden;

    // Defense-in-depth priority check: never start a sling on the Arm B handle (MC-11-10)
    const preHit = renderer.hitTestSwept(
      p.x,
      p.y,
      e.pointerType,
      snapshot.bodies,
      snapshot.renderPositions,
      performance.now()
    );
    const resolvedTarget = resolvePointerTarget(p, {
      armEnabled: Boolean(arm && arm.enabled),
      armAngleDeg: arm ? arm.angleDeg : 180,
      handleHidden,
      pointerType: e.pointerType || "mouse",
      projection: renderer.getProjection(),
      hitTestHandle:
        typeof renderer.hitTestSecondArmHandle === "function"
          ? (x, y, pt, deg) => renderer.hitTestSecondArmHandle(x, y, pt, deg)
          : null,
      worldHit: preHit,
      contemplating: isContemplating()
    });
    if (resolvedTarget === "arm_handle") {
      lastSkyTap = null;
      return;
    }

    activePointers.add(e.pointerId);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    // Rule SB-03a: if audio is locked, consume first tap to unlock ONLY (never arm double-tap!)
    if (getAudioState() === "locked") {
      lastSkyTap = null;
      onUnlockAudio();
      return;
    }

    primaryPointerId = e.pointerId;
    primaryPointerType = e.pointerType || "mouse";

    if (resolvedTarget === "world" && preHit && preHit.bodyId) {
      lastSkyTap = null;
      mode = "PRESS_WORLD";
      pressedWorldId = preHit.bodyId;
      return;
    }

    if (resolvedTarget === "star") {
      lastSkyTap = null;
      mode = "PRESS_STAR";
      pressedStarId = preHit && preHit.bodyId ? preHit.bodyId : null;
      starDownCss = { x: p.x, y: p.y };
      return;
    }

    hadOverlayOnSkyDown = Boolean(isInspectorOpen() || isPopoverOrSheetOpen() || isModalOpen());
    skyWasFullOnDown = snapshot.bodyCount >= maxBodies;
    mode = "PRESS_SKY";
    originCss = { x: p.x, y: p.y };
    originWorld = renderer.screenToWorld(p.x, p.y);
    currentPointerWorld = originWorld;
    currentVelWorld = { x: 0, y: 0 };
    currentPreview = null;
    if (!skyWasFullOnDown && onBeginSling) onBeginSling();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (isCardVeilOpen()) return;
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
        const hoveredId = hit && hit.bodyId && !isContemplating() ? hit.bodyId : null;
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
      lastSkyTap = null; // 0ms slingshot delay; drag immediately cancels double-tap!
      if (skyWasFullOnDown) {
        onSkyFull();
        resetToIdle(false);
        return;
      }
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
    const finishedPointerType = primaryPointerType;
    const worldId = pressedWorldId;
    const starId = pressedStarId;
    const downStar = starDownCss;
    const hadOverlay = hadOverlayOnSkyDown;
    const launchOrigin = originWorld;
    const launchVel = currentVelWorld;
    const pUp = eventToCanvasCss(e);

    resetToIdle(true);

    if (finishedMode === "PRESS_WORLD" && worldId) {
      lastSkyTap = null;
      onSelectWorld(worldId, false);
    } else if (finishedMode === "PRESS_STAR") {
      lastSkyTap = null;
      const starSlop = finishedPointerType === "touch" ? 10 : 6;
      if (!isContemplating() && downStar && Math.hypot(pUp.x - downStar.x, pUp.y - downStar.y) < starSlop) {
        if (onSelectStar) onSelectStar(starId, false);
      } else {
        onClearSelection();
      }
    } else if (finishedMode === "PRESS_SKY") {
      if (hadOverlay) {
        lastSkyTap = null;
        onClearSelection();
      } else {
        const currTap = {
          timeMs: performance.now(),
          x: pUp.x,
          y: pUp.y,
          pointerType: finishedPointerType
        };
        if (classifySkyDoubleTap(lastSkyTap, currTap)) {
          lastSkyTap = null; // Prevent triple-tap double-fire
          if (onDoubleTapSky) {
            onDoubleTapSky(getRenderer().screenToWorld(pUp.x, pUp.y));
          }
        } else {
          lastSkyTap = currTap;
          onClearSelection();
        }
      }
    } else if (finishedMode === "SLING" && launchOrigin && launchVel) {
      lastSkyTap = null;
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

  // ── Keyboard Map & Strict Hygiene (UX_SPEC §7.4 & UX_SPEC_V1_1 §4.1/§6.2) ─
  document.addEventListener("keydown", (e) => {
    // 0. While Greeting Card veil is up, NEVER fire any global shortcut (RT11-SAF2)
    if (isCardVeilOpen()) return;

    // 1. Never intercept with Cmd / Ctrl / Alt held (⌘R, ⌘C, etc.)
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target;

    // Escape always peels strictly 1 layer (handle drag -> sling -> tooltip -> dialog/popover -> inspector -> contemplation)
    if (e.key === "Escape") {
      if (cancelActiveArmDrag()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (cancelActiveSling()) {
        e.preventDefault();
        return;
      }
      if (onShortcut("escape")) {
        e.preventDefault();
      }
      return;
    }

    // 2. Ignore global shortcuts inside inputs or complex widgets via single shared guard (M-V12-12)
    if (
      shouldIgnoreGlobalShortcut(target, {
        cardVeilOpen: isCardVeilOpen(),
        modalOpen: false,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        repeat: false
      })
    ) {
      return;
    }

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

    // 5. Bracket stepping for Second Line (allows repeat for continuous keyboard turning when Arm B is on)
    const k = e.key;
    if (k === "]" || k === "}" || e.code === "BracketRight") {
      const delta = e.shiftKey || k === "}" ? 1 : 15;
      if (onShortcut("step_second_arm", delta)) {
        e.preventDefault();
      }
      return;
    }
    if (k === "[" || k === "{" || e.code === "BracketLeft") {
      const delta = e.shiftKey || k === "{" ? -1 : -15;
      if (onShortcut("step_second_arm", delta)) {
        e.preventDefault();
      }
      return;
    }

    // 6. Ignore key repeat for every toggle / discrete action
    if (e.repeat) return;

    // Help / Sky Guide modal (? shortcut — toggles cleanly even when Help is already open)
    if (k === "?" && (!isModalOpen() || isHelpOpen())) {
      e.preventDefault();
      onShortcut("toggle_help");
      return;
    }

    // Never fire global sky shortcuts while a modal dialog (Postcard, Help, Share) is open (TC-12.4.4, M-V12-12)
    if (
      shouldIgnoreGlobalShortcut(target, {
        cardVeilOpen: isCardVeilOpen(),
        modalOpen: isModalOpen(),
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        repeat: e.repeat
      })
    ) {
      return;
    }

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
    } else if (lower === "e") {
      e.preventDefault();
      onShortcut("toggle_second_arm");
    } else if (lower === "w") {
      e.preventDefault();
      onShortcut("launch_shooting_star");
    }
  });

  return {
    cancelActiveSling,
    cancelActiveArmDrag,
    isSlinging: () => mode === "SLING" || mode === "CANCEL_ARMED",
    isDraggingArm: () => armDragging,
    bumpCursorActivity
  };
}
