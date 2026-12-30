/**
 * CARILLON v1.2 ("Living Star & Shooting Star") — UI, Copy, Star Inspector,
 * Double-Tap vs Slingshot Arbitration, W/? Shortcuts, Help Modal & Zero-Chrome Suite
 *
 * Covers:
 * - COPY_V1_2.md §V1_2 59-key verbatim parity (408 total, 0 DERIVED, 0 collisions)
 * - Star Inspector DOM, mode switching ("world" <-> "star"), 4 stellar classes, Binary Stars heading,
 *   paused shooting-star guard, Ambient toggle, and 1-entry undo coalescing (TC-12.1.9, TC-12.4.2)
 * - Double-tap empty sky vs slingshot drag arbitration, star tap, overlay-dismiss guard, 24+2 sky-full
 *   double-tap, W & ? keyboard hygiene (TC-12.4.3, TC-12.4.4, M-V12-12)
 * - Help modal (?) homing all help.* keys & focus trap (UX_SPEC_V1_2 §3.3)
 * - Zero new permanent [data-chrome] controls, .star-focus-target no data-chrome,
 *   1.00x slider notch alignment, and zero banned #8C6422 Daylight text/border glyphs (TC-12.4.1, TC-12.4.5)
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STRINGS,
  STRINGS_V1_1,
  STRINGS_V1_2,
  ALL_STRINGS,
  DERIVED_STRINGS,
  getCopy,
  formatCopy
} from "../src/ui/copy.js";
import { createInspectorController } from "../src/ui/inspector.js";
import { createDialogsController } from "../src/ui/dialogs.js";
import {
  createInputController,
  classifySkyDoubleTap,
  shouldIgnoreGlobalShortcut,
  resolvePointerTarget
} from "../src/ui/input.js";
import { createEngine } from "../src/engine/engine.js";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TESTS_DIR, "..");

function makeMockNode(tagName = "div") {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const styleProps = new Map();

  const node = {
    tagName: tagName.toUpperCase(),
    id: "",
    className: "",
    textContent: "",
    value: "",
    min: "",
    max: "",
    step: "",
    type: "",
    htmlFor: "",
    hidden: false,
    tabIndex: 0,
    isContentEditable: false,
    isConnected: true,
    parentNode: null,
    children: [],
    offsetParent: {},
    offsetWidth: 40,
    offsetHeight: 385,
    offsetLeft: 0,
    scrollHeight: 385,
    dataset: {},
    style: {
      setProperty(k, v) {
        styleProps.set(k, String(v));
      },
      getPropertyValue(k) {
        return styleProps.get(k) || "";
      }
    },
    classList: {
      add(...cs) {
        for (const c of cs) classes.add(c);
      },
      remove(...cs) {
        for (const c of cs) classes.delete(c);
      },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains(c) {
        return classes.has(c);
      }
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === "id") node.id = String(v);
      if (k === "class") node.className = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        node.dataset[camel] = String(v);
      }
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = node.children.indexOf(child);
      if (idx >= 0) node.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    get firstChild() {
      return node.children[0] || null;
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(ev, evtObj = {}) {
      const fullEvt = {
        target: node,
        preventDefault() {},
        stopPropagation() {},
        ...evtObj
      };
      const arr = listeners.get(ev) || [];
      for (const fn of [...arr]) fn(fullEvt);
    },
    contains(target) {
      if (target === node) return true;
      return node.children.some((c) => c.contains(target));
    },
    closest(selector) {
      const parts = selector.split(",").map((s) => s.trim());
      let cur = node;
      while (cur) {
        for (const p of parts) {
          const roleMatch = p.match(/^\[role="([^"]+)"\]$/);
          if (roleMatch && cur.getAttribute("role") === roleMatch[1]) return cur;
          if (/^[a-z]+$/i.test(p) && cur.tagName === p.toUpperCase()) return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(sel) {
      return node.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const out = [];
      const matchOne = (el, s) => {
        if (s.startsWith(".")) {
          const req = s.slice(1).split(".");
          const cList = (el.className || "").split(/\s+/);
          return req.every((r) => cList.includes(r) || el.classList.contains(r));
        }
        if (s.startsWith("#")) return el.id === s.slice(1);
        if (s.includes("button")) return el.tagName === "BUTTON" && !el.hidden;
        if (s.includes("input")) return el.tagName === "INPUT" && !el.hidden;
        return el.tagName === s.toUpperCase();
      };
      const selectors = sel.split(",").map((s) => s.trim());
      const walk = (n) => {
        for (const c of n.children) {
          if (selectors.some((s) => matchOne(c, s))) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 };
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {
      if (globalThis.document) globalThis.document.activeElement = node;
    }
  };
  return node;
}

function installMockBrowserEnv() {
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  };
  const docListeners = new Map();
  const winListeners = new Map();
  const scheduled = [];

  globalThis.document = {
    documentElement: makeMockNode("html"),
    body: makeMockNode("body"),
    activeElement: null,
    createElement: (tag) => makeMockNode(tag),
    createElementNS: (_ns, tag) => makeMockNode(tag),
    querySelectorAll: () => [],
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = docListeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(ev, evtObj = {}) {
      const fullEvt = { preventDefault() {}, stopPropagation() {}, ...evtObj };
      for (const fn of [...(docListeners.get(ev) || [])]) fn(fullEvt);
    }
  };
  globalThis.document.documentElement.setAttribute("data-theme", "midnight");

  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const arr = winListeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
  };
  globalThis.requestAnimationFrame = (fn) => {
    scheduled.push(fn);
    return scheduled.length;
  };
  globalThis.setTimeout = (fn) => {
    const id = scheduled.length + 1;
    scheduled.push({ id, fn, cancelled: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((e) => e.id === id);
    if (entry) entry.cancelled = true;
  };

  return {
    scheduled,
    flush() {
      const batch = scheduled.splice(0, scheduled.length);
      for (const entry of batch) {
        if (typeof entry === "function") entry();
        else if (entry && !entry.cancelled) entry.fn();
      }
    },
    restore() {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.requestAnimationFrame = prev.requestAnimationFrame;
      globalThis.setTimeout = prev.setTimeout;
      globalThis.clearTimeout = prev.clearTimeout;
    }
  };
}

// ── 1. COPY_V1_2.md §V1_2 Verbatim 59-Key Parity (408 Total, 0 Collisions) ───
test("v1.2 Copy Parity: copy.js STRINGS_V1_2 matches docs/COPY_V1_2.md §V1_2 verbatim (59 keys, 408 total, 0 DERIVED)", () => {
  const actualKeys = Object.keys(STRINGS_V1_2);

  assert.equal(actualKeys.length, 59, "Expected exactly 59 keys in copy.js STRINGS_V1_2");
  assert.equal(Object.isFrozen(STRINGS_V1_2), true);
  assert.equal(Object.isFrozen(ALL_STRINGS), true);
  assert.deepEqual(Object.keys(DERIVED_STRINGS), [], "DERIVED_STRINGS must remain empty");

  for (const k of actualKeys) {
    assert.equal(typeof STRINGS_V1_2[k], "string", `Value for ${k} must be a string`);
    assert.ok(STRINGS_V1_2[k].trim().length > 0, `Value for ${k} must be non-empty`);
    assert.equal(Object.hasOwn(STRINGS, k), false, `Collision with v1.0 STRINGS: ${k}`);
    assert.equal(Object.hasOwn(STRINGS_V1_1, k), false, `Collision with v1.1 STRINGS_V1_1: ${k}`);
    assert.equal(getCopy(k), STRINGS_V1_2[k]);
  }
  assert.equal(Object.keys(STRINGS).length, 271);
  assert.equal(Object.keys(STRINGS_V1_1).length, 78);
  assert.equal(Object.keys(ALL_STRINGS).length, 408);

  // When internal docs/COPY_V1_2.md is present (full local repo), verify byte-for-byte §V1_2 parity
  const copyDocPath = path.join(ROOT_DIR, "docs", "COPY_V1_2.md");
  if (fs.existsSync(copyDocPath)) {
    const md = fs.readFileSync(copyDocPath, "utf8");
    const secIdx = md.indexOf("## V1_2. STRINGS");
    assert.ok(secIdx >= 0, "Could not locate ## V1_2. STRINGS in docs/COPY_V1_2.md");
    const jsonMatch = md.slice(secIdx).match(/```json\s*\n([\s\S]*?)\n```/);
    assert.ok(jsonMatch, "Could not extract JSON block from docs/COPY_V1_2.md §V1_2");

    const expectedV12 = JSON.parse(jsonMatch[1]);
    const expectedKeys = Object.keys(expectedV12);
    assert.equal(expectedKeys.length, 59, "Expected exactly 59 frozen keys in COPY_V1_2.md §V1_2");
    assert.deepEqual(STRINGS_V1_2, expectedV12, "STRINGS_V1_2 must match §V1_2 byte-for-byte");
  }

  // Token substitution sanity
  assert.equal(
    formatCopy("star.mass.valuetext", { scale: "2.30", starClass: getCopy("star.class.singularity.label") }),
    "2.30 times normal mass, Singularity"
  );
  assert.equal(formatCopy("star.mass.value", { scale: "0.40" }), "0.40\u00d7");
});

// ── 2. Star Inspector Mode, 4 Classes, Binary Heading, Paused Guard & Undo Coalescing ─
test("TC-12.1.9 & TC-12.4.2: Star Inspector renders 4 classes, Binary Stars, paused guard, and coalesces 10-step slider drag to 1 undo entry", () => {
  const env = installMockBrowserEnv();
  try {
    const engine = createEngine({ presetId: "winter_solstice" });
    const el = makeMockNode("aside");
    el.hidden = true;

    const undoStack = [];
    let pendingSnap = null;
    let dragStartCalls = 0;
    let changeCalls = 0;
    let commitCalls = 0;
    let resetCalls = 0;
    let sendClicks = 0;
    const ambientChanges = [];

    const inspector = createInspectorController({
      el,
      massMin: 0.00005,
      massMax: 0.0025,
      isWide: () => true,
      isReducedMotion: () => true,
      onStarMassDragStart: () => {
        dragStartCalls += 1;
        pendingSnap = engine.captureUndoSnapshot();
      },
      onStarMassChange: (scale) => {
        changeCalls += 1;
        engine.setStarMassScale(scale, { recordUndo: false });
      },
      onStarMassCommit: () => {
        commitCalls += 1;
        if (pendingSnap) {
          undoStack.push(pendingSnap);
          pendingSnap = null;
        }
      },
      onStarMassReset: () => {
        resetCalls += 1;
        undoStack.push(engine.captureUndoSnapshot());
        engine.setStarMassScale(1.0, { recordUndo: true });
      },
      onSendShootingStar: () => {
        sendClicks += 1;
      },
      onAmbientToggle: (next) => {
        ambientChanges.push(next);
        engine.setAmbientShootingStars(next);
      },
      onClose: () => {}
    });

    // Open Star Inspector on single-star Winter Solstice
    const opened = inspector.openForStar(engine.getSnapshot(), "midnight", false, true);
    assert.equal(opened, true);
    assert.equal(inspector.getMode(), "star");
    assert.equal(el.getAttribute("data-mode"), "star");

    const titleEl = el.querySelector(".inspector-title");
    const badgeEl = el.querySelector(".star-class-badge");
    const badgeText = el.querySelector(".star-class-text");
    const hintEl = el.querySelector(".star-class-hint");
    const readoutEl = el.querySelector(".star-mass-readout");
    const resetBtn = el.querySelector(".star-reset-btn");
    const slider = el.querySelector(".star-mass-slider");
    const sendBtn = el.querySelector(".star-shooting-btn");
    const ambientBtn = el.querySelector(".star-ambient-row");

    assert.equal(titleEl.textContent, "Star");
    assert.equal(badgeEl.getAttribute("data-class"), "golden_sun");
    assert.equal(badgeText.textContent, "Golden Sun");
    assert.equal(readoutEl.textContent, "1.00\u00d7");
    assert.equal(resetBtn.getAttribute("aria-disabled"), "true");
    assert.equal(ambientBtn.getAttribute("aria-checked"), "true");

    // Simulate 10 live input events (1.05 -> 1.50) + pointerup + change -> MUST coalesce to 1 undo entry!
    for (let step = 1; step <= 10; step += 1) {
      slider.value = (1.0 + step * 0.05).toFixed(2);
      slider.dispatch("input");
    }
    slider.dispatch("pointerup");
    slider.dispatch("change");

    assert.equal(dragStartCalls, 1, "Drag start must fire once across 10 input events");
    assert.equal(changeCalls, 10, "Live change updates on each input step");
    assert.equal(commitCalls, 1, "Release must commit exactly 1 coalesced undo entry");
    assert.equal(undoStack.length, 1, "Undo stack depth must increment by exactly 1");
    assert.equal(engine.getStarMassScale(), 1.5);
    assert.equal(badgeEl.getAttribute("data-class"), "blue_giant");
    assert.equal(badgeText.textContent, "Blue Giant");
    assert.equal(hintEl.textContent, getCopy("star.class.blue_giant.hint"));
    assert.equal(resetBtn.getAttribute("aria-disabled"), "false");

    // Rapid 10-step keyboard arrow stepping coalesces into exactly 1 undo entry (V12-UX-02)
    for (let step = 1; step <= 10; step += 1) {
      slider.dispatch("keydown", { key: "ArrowRight" });
      slider.value = (1.0 + step * 0.05).toFixed(2);
      slider.dispatch("input");
      slider.dispatch("change");
    }
    assert.equal(commitCalls, 1, "Rapid keyboard arrow steps must wait for idle debounce before committing");
    env.flush();
    assert.equal(commitCalls, 2, "10 rapid keyboard arrow steps coalesce to exactly 1 undo commit");
    assert.equal(undoStack.length, 2);

    // Zero prohibited aria-label on role-less badge/readout spans (V12-A11Y-01)
    assert.equal(badgeEl.getAttribute("aria-label"), null);
    assert.equal(readoutEl.getAttribute("aria-label"), null);

    // Sweep to Singularity (2.30) and Amber Dwarf (0.40)
    slider.value = "2.30";
    slider.dispatch("input");
    slider.dispatch("change");
    assert.equal(badgeEl.getAttribute("data-class"), "singularity");
    assert.equal(badgeText.textContent, "Singularity");

    slider.value = "0.40";
    slider.dispatch("input");
    slider.dispatch("change");
    assert.equal(badgeEl.getAttribute("data-class"), "amber_dwarf");
    assert.equal(badgeText.textContent, "Amber Dwarf");

    // Reset 1.0x button restores 1.00x
    resetBtn.dispatch("click");
    assert.equal(resetCalls, 1);
    assert.equal(engine.getStarMassScale(), 1.0);
    inspector.update(engine.getSnapshot(), "midnight", true);
    assert.equal(resetBtn.getAttribute("aria-disabled"), "true");

    // Single Undo restores pre-drag 1.00x state cleanly
    const restored = engine.restoreUndoSnapshot(undoStack[0]);
    assert.equal(restored.ok, true);
    assert.equal(engine.getStarMassScale(), 1.0);
    assert.equal(engine.getStellarClass(), "golden_sun");

    // Paused state disables Send Shooting Star via aria-disabled="true" while still clickable for paused toast
    engine.togglePaused();
    inspector.update(engine.getSnapshot(), "midnight", true);
    assert.equal(sendBtn.getAttribute("aria-disabled"), "true");
    assert.equal(sendBtn.getAttribute("aria-label"), getCopy("shooting.send.aria_paused"));
    sendBtn.dispatch("click");
    assert.equal(sendClicks, 1);

    // Ambient toggle switches Off -> On
    ambientBtn.dispatch("click");
    assert.deepEqual(ambientChanges, [false]);
    assert.equal(ambientBtn.getAttribute("aria-checked"), "false");

    // Binary Stars heading on binary_hearth
    engine.loadPreset("binary_hearth");
    inspector.update(engine.getSnapshot(), "daylight", false);
    assert.equal(titleEl.textContent, "Binary Stars");
    assert.equal(el.getAttribute("aria-label"), "Binary Stars inspector");

    // Starless figure8_waltz auto-closes Star Inspector cleanly (S46)
    engine.loadPreset("figure8_waltz");
    inspector.update(engine.getSnapshot(), "midnight", false);
    assert.equal(inspector.isOpen(), false);
    assert.equal(inspector.openForStar(engine.getSnapshot(), "midnight", false, true), false);
  } finally {
    env.restore();
  }
});

// ── 3. Double-Tap Empty Sky vs Slingshot Drag & W/? Keyboard Hygiene (M-V12-12) ─
test("TC-12.4.3 / TC-12.4.4 / M-V12-12: Double-tap empty sky launches shooting star (0 planets), drag slingshots immediately, and W ignores inputs/modals", () => {
  // Pure double-tap window/slop checks
  assert.equal(
    classifySkyDoubleTap(
      { timeMs: 1000, x: 300, y: 300, pointerType: "mouse" },
      { timeMs: 1280, x: 315, y: 305, pointerType: "mouse" }
    ),
    true
  );
  assert.equal(
    classifySkyDoubleTap(
      { timeMs: 1000, x: 300, y: 300, pointerType: "mouse" },
      { timeMs: 1400, x: 305, y: 300, pointerType: "mouse" }
    ),
    false,
    "Mouse taps > 320ms apart must not double-tap"
  );
  assert.equal(
    classifySkyDoubleTap(
      { timeMs: 1000, x: 300, y: 300, pointerType: "mouse" },
      { timeMs: 1120, x: 340, y: 300, pointerType: "mouse" }
    ),
    false,
    "Mouse taps > 24px apart must not double-tap"
  );
  assert.equal(
    classifySkyDoubleTap(
      { timeMs: 1000, x: 300, y: 300, pointerType: "touch" },
      { timeMs: 1340, x: 335, y: 300, pointerType: "touch" }
    ),
    true,
    "Touch taps within 360ms & 40px double-tap cleanly"
  );

  // Pure keyboard hygiene guard (M-V12-12)
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "INPUT" }, {}), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "TEXTAREA" }, {}), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "DIV", isContentEditable: true }, {}), true);
  assert.equal(
    shouldIgnoreGlobalShortcut({ tagName: "DIV", closest: (s) => (s.includes("slider") ? {} : null) }, {}),
    true
  );
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "BODY" }, { modalOpen: true }), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "BODY" }, { cardVeilOpen: true }), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "BODY" }, { repeat: true }), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "BODY" }, { metaKey: true }), true);
  assert.equal(shouldIgnoreGlobalShortcut({ tagName: "CANVAS" }, {}), false);

  // Live createInputController pointer & keyboard integration test
  const env = installMockBrowserEnv();
  try {
    const canvas = makeMockNode("canvas");
    const slingBadgeEl = makeMockNode("div");
    const starFocusEl = makeMockNode("button");

    let nextHit = { bodyId: null, isStar: false };
    let inspectorOpen = false;
    let modalOpen = false;
    let helpOpen = false;
    let bodyCount = 5;
    const launchedBodies = [];
    const doubleTapTargets = [];
    const selectedStars = [];
    const shortcuts = [];

    const mockRenderer = {
      getProjection: () => ({ cx: 720, cy: 450, skyRadius: 350, scale: 80 }),
      hitTestSwept: () => nextHit,
      screenToWorld: (x, y) => ({ x: (x - 720) / 80, y: -(y - 450) / 80 }),
      setPointerNdc() {}
    };

    createInputController({
      canvas,
      slingBadgeEl,
      starFocusEl,
      slingVelocityGain: 0.9,
      maxBodies: 24,
      getSnapshot: () => ({
        bodyCount,
        bodies: [],
        renderPositions: [],
        secondArm: { enabled: false, angleDeg: 180 }
      }),
      getRenderer: () => mockRenderer,
      getAudioState: () => "running",
      isContemplating: () => false,
      isCardVeilOpen: () => false,
      isInspectorOpen: () => inspectorOpen,
      isModalOpen: () => modalOpen,
      isHelpOpen: () => helpOpen,
      isPopoverOrSheetOpen: () => false,
      onUnlockAudio: () => {},
      onSelectWorld: () => {},
      onSelectStar: (id, viaKb) => selectedStars.push({ id, viaKb }),
      onDoubleTapSky: (pt) => doubleTapTargets.push(pt),
      onClearSelection: () => {
        inspectorOpen = false;
      },
      onHoverWorld: () => {},
      onSkyFull: () => {},
      onBeginSling: () => {},
      onPredictSling: () => ({ eccentricity: 0.1, regime: "bound", shape: "round", note: "C4" }),
      onEndSling: () => {},
      onLaunchBody: (o, v) => launchedBodies.push({ o, v }),
      onSlingStateChange: () => {},
      onShortcut: (action, payload) => shortcuts.push({ action, payload })
    });

    // (a) Double-tap empty sky -> launches 1 shooting star, 0 planets!
    canvas.dispatch("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 400, clientY: 300 });
    canvas.dispatch("pointerup", { pointerId: 1, pointerType: "mouse", button: 0, clientX: 400, clientY: 300 });
    assert.equal(doubleTapTargets.length, 0);
    assert.equal(launchedBodies.length, 0);

    canvas.dispatch("pointerdown", { pointerId: 2, pointerType: "mouse", button: 0, clientX: 404, clientY: 302 });
    canvas.dispatch("pointerup", { pointerId: 2, pointerType: "mouse", button: 0, clientX: 404, clientY: 302 });
    assert.equal(doubleTapTargets.length, 1, "Second stationary tap on empty sky fires shooting star");
    assert.equal(launchedBodies.length, 0, "Double-tap empty sky must launch 0 planets");

    // (b) Double-tap still works even when sky is full at MAX_BODIES = 24 (24+2 rule!)
    bodyCount = 24;
    canvas.dispatch("pointerdown", { pointerId: 3, pointerType: "mouse", button: 0, clientX: 420, clientY: 310 });
    canvas.dispatch("pointerup", { pointerId: 3, pointerType: "mouse", button: 0, clientX: 420, clientY: 310 });
    canvas.dispatch("pointerdown", { pointerId: 4, pointerType: "mouse", button: 0, clientX: 422, clientY: 312 });
    canvas.dispatch("pointerup", { pointerId: 4, pointerType: "mouse", button: 0, clientX: 422, clientY: 312 });
    assert.equal(doubleTapTargets.length, 2, "Double-tap shooting star works at MAX_BODIES = 24");
    bodyCount = 5;

    // (c) Single drag on empty sky enters SLING immediately (0ms delay) and launches planet without shooting star
    canvas.dispatch("pointerdown", { pointerId: 5, pointerType: "mouse", button: 0, clientX: 500, clientY: 350 });
    canvas.dispatch("pointermove", { pointerId: 5, pointerType: "mouse", clientX: 560, clientY: 350 });
    canvas.dispatch("pointerup", { pointerId: 5, pointerType: "mouse", button: 0, clientX: 560, clientY: 350 });
    assert.equal(launchedBodies.length, 1, "Single drag launches planet cleanly");
    assert.equal(doubleTapTargets.length, 2, "Drag must never trigger shooting star");

    // (d) Dismissing an open inspector NEVER arms double-tap on the next tap!
    inspectorOpen = true;
    canvas.dispatch("pointerdown", { pointerId: 6, pointerType: "mouse", button: 0, clientX: 350, clientY: 350 });
    canvas.dispatch("pointerup", { pointerId: 6, pointerType: "mouse", button: 0, clientX: 350, clientY: 350 });
    assert.equal(inspectorOpen, false);
    canvas.dispatch("pointerdown", { pointerId: 7, pointerType: "mouse", button: 0, clientX: 350, clientY: 350 });
    canvas.dispatch("pointerup", { pointerId: 7, pointerType: "mouse", button: 0, clientX: 350, clientY: 350 });
    assert.equal(doubleTapTargets.length, 2, "Tap immediately after closing inspector must NOT fire double-tap");

    // (e) Double-tap on central star opens Star Inspector without launching a shooting star
    nextHit = { bodyId: "star-0", isStar: true };
    canvas.dispatch("pointerdown", { pointerId: 8, pointerType: "mouse", button: 0, clientX: 720, clientY: 450 });
    canvas.dispatch("pointerup", { pointerId: 8, pointerType: "mouse", button: 0, clientX: 720, clientY: 450 });
    canvas.dispatch("pointerdown", { pointerId: 9, pointerType: "mouse", button: 0, clientX: 720, clientY: 450 });
    canvas.dispatch("pointerup", { pointerId: 9, pointerType: "mouse", button: 0, clientX: 720, clientY: 450 });
    assert.equal(selectedStars.length, 2);
    assert.equal(doubleTapTargets.length, 2, "Star taps must never fire shooting star");
    nextHit = { bodyId: null, isStar: false };

    // (f) Keyboard proxy .star-focus-target opens Star Inspector via keyboard
    starFocusEl.dispatch("click");
    assert.equal(selectedStars.length, 3);
    assert.equal(selectedStars[2].viaKb, true);

    // (g) W launches shooting star on sky, ignored inside <input>/<textarea>/modal/repeat (M-V12-12)
    globalThis.document.dispatch("keydown", { key: "w", target: makeMockNode("canvas") });
    assert.equal(shortcuts.filter((s) => s.action === "launch_shooting_star").length, 1);

    globalThis.document.dispatch("keydown", { key: "w", target: makeMockNode("input") });
    globalThis.document.dispatch("keydown", { key: "w", target: makeMockNode("textarea") });
    globalThis.document.dispatch("keydown", { key: "w", repeat: true, target: makeMockNode("canvas") });
    modalOpen = true;
    globalThis.document.dispatch("keydown", { key: "w", target: makeMockNode("canvas") });
    assert.equal(
      shortcuts.filter((s) => s.action === "launch_shooting_star").length,
      1,
      "W must be ignored inside input, textarea, repeat, and open modals"
    );

    // (h) ? opens Help modal cleanly
    modalOpen = false;
    globalThis.document.dispatch("keydown", { key: "?", shiftKey: true, target: makeMockNode("canvas") });
    assert.equal(shortcuts.filter((s) => s.action === "toggle_help").length, 1);
  } finally {
    env.restore();
  }
});

// ── 4. Help Modal (?) Homes All help.* Keys & Focus Trap (UX_SPEC_V1_2 §3.3) ─
test("TC-12.4.4: Help modal (?) renders all help.* keys and closes cleanly via Escape", () => {
  const env = installMockBrowserEnv();
  try {
    const dialogLayer = makeMockNode("div");
    const dialogScrim = makeMockNode("div");
    dialogScrim.hidden = true;

    const dialogs = createDialogsController({
      toastRegion: makeMockNode("div"),
      dialogScrim,
      dialogLayer,
      popoverLayer: makeMockNode("div"),
      sheetScrim: makeMockNode("div"),
      sheetLayer: makeMockNode("div"),
      dropOverlay: makeMockNode("div"),
      isWide: () => true,
      isReducedMotion: () => true,
      onAnnounce: () => {}
    });

    assert.equal(dialogs.openHelpModal(), true);
    assert.equal(dialogs.isHelpOpen(), true);
    assert.equal(dialogs.isAnyModalOpen(), true);

    const panel = dialogLayer.children[0];
    assert.ok(panel, "Help dialog panel should mount in dialogLayer");
    assert.equal(panel.getAttribute("role"), "dialog");
    assert.equal(panel.getAttribute("aria-modal"), "true");
    assert.equal(panel.getAttribute("aria-labelledby"), "help-dialog-title");
    assert.equal(panel.getAttribute("aria-label"), null, "No shadowed aria-label alongside aria-labelledby (V12-A11Y-02)");

    const collectText = (n) => [n.textContent, ...n.children.map(collectText)].join(" ");
    const allText = collectText(panel);
    assert.ok(allText.includes("Playback & Sky"), "Help section uses clear Playback & Sky heading (V12-UX-01)");
    assert.ok(allText.includes("Switch Presets"), "1-5 uses Switch Presets label (V12-UX-01)");
    assert.ok(allText.includes("Mute / Unmute"), "M uses Mute / Unmute label (V12-UX-01)");
    assert.equal(allText.includes("Sound On"), false, "M must not say Sound On (V12-UX-01)");
    for (const key of [
      "help.title",
      "help.close.label",
      "help.section.stars",
      "help.shortcut.wish.key",
      "help.shortcut.wish.desc",
      "help.gesture.shooting_star.input",
      "help.gesture.shooting_star.desc",
      "help.gesture.star.input",
      "help.gesture.star.desc"
    ]) {
      assert.ok(allText.includes(getCopy(key)), `Help modal missing copy key ${key}: "${getCopy(key)}"`);
    }

    // Escape closes Help modal cleanly
    panel.dispatch("keydown", { key: "Escape" });
    assert.equal(dialogs.isHelpOpen(), false);
    assert.equal(dialogs.isAnyModalOpen(), false);
  } finally {
    env.restore();
  }
});

// ── 5. Zero Permanent Chrome, Focus Proxy Hygiene, Notch Geometry & WCAG Tokens ─
test("TC-12.4.1 & TC-12.4.5: Zero new [data-chrome], .star-focus-target has no data-chrome, 1.00x notch & zero banned #8C6422 tokens", () => {
  const htmlSrc = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, "styles.css"), "utf8");
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "app.js"), "utf8");

  // .star-focus-target present in index.html WITHOUT data-chrome (T-6)
  const starTargetMatch = htmlSrc.match(/<button[\s\S]*?id="star-focus-target"[\s\S]*?>/);
  assert.ok(starTargetMatch, "index.html must include #star-focus-target");
  assert.equal(/data-chrome/.test(starTargetMatch[0]), false, "#star-focus-target MUST NOT have data-chrome");

  // Exact thumb-center 1.00x notch position (28.5714% of 0.40..2.50 range)
  assert.match(cssSrc, /\.star-mass-notch[\s\S]*calc\(8px \+ \(100% - 16px\) \* 0\.285714\)/);
  assert.match(cssSrc, /\.star-focus-target[\s\S]*pointer-events:\s*none/);

  // Zero #8C6422 in any v1.2 --c-star-* token (Daylight Atelier contrast law)
  for (const m of cssSrc.matchAll(/--c-star-[a-z-]+:\s*([^;]+);/gi)) {
    assert.equal(/#8c6422/i.test(m[1]), false, `Banned #8C6422 in ${m[0]}`);
  }

  // App wires suppressAmbient: cardVeilOpen, triggerShootingStarPluck & guarded triggerShootingStarGlint/LaunchCue
  assert.match(appSrc, /engine\.step\(\s*dtSec,\s*nowMs,\s*\{\s*suppressAmbient:\s*cardVeilOpen\s*\}\s*\)/);
  assert.match(appSrc, /audio\.triggerShootingStarPluck\(/);
  assert.match(appSrc, /typeof renderer\.triggerShootingStarGlint === "function"/);
  assert.match(appSrc, /typeof renderer\.triggerShootingStarLaunchCue === "function"/);

  // Pointer priority invariant: arm_handle > world > star > sky
  const proj = { cx: 720, cy: 450, skyRadius: 350, scale: 80 };
  assert.equal(
    resolvePointerTarget({ x: 720, y: 450 }, { armEnabled: false, projection: proj, worldHit: { bodyId: "star-0", isStar: true } }),
    "star"
  );
  assert.equal(
    resolvePointerTarget({ x: 720, y: 450 }, { armEnabled: false, projection: proj, worldHit: { bodyId: "b-1", isStar: false } }),
    "world"
  );
});
