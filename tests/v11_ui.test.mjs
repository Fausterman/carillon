/**
 * CARILLON v1.1 — UI, Copy, URL, Pointer Priority, Veil Sync Unlock, WAV Re-Entrancy & Bundle Suite
 * Covers: MICROCOPY_V1_1 §V1_1 78-key verbatim parity (349 total, 0 DERIVED, 0 collisions),
 * parseCardParam (HC-01..HC-14), slugifyTitle (HW-09 / RT11-UXS1), unwrapDragAngleDeg (RT-M4),
 * hitTestArmHandle & resolvePointerTarget (MC-11-01(b), MC-11-10), telemetry v1.1 privacy (TC-11.3.14),
 * Greeting Card Veil sync audio unlock & silent Escape/Open (TC-11.3.7/8, MC-11-15(a/b/c)),
 * WAV export re-entrancy & Safari-safe Blob revoke (HW-01..04, MC-11-16(g), TC-11.4.13),
 * and deterministic dist/carillon.html rebuild parity (TC-11.6.2).
 */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STRINGS,
  STRINGS_V1_1,
  ALL_STRINGS,
  DERIVED_STRINGS,
  getCopy,
  formatCopy,
  formatSkyTitle,
  formatPostcardCopyMeta
} from "../src/ui/copy.js";
import {
  ALLOWED_EVENTS,
  ALLOWED_EVENTS_V1_1,
  ALL_ALLOWED_EVENTS,
  initTelemetry,
  recordEvent,
  getTelemetryEvents,
  clearTelemetryEvents
} from "../src/ui/telemetry.js";
import {
  parseCardParam,
  slugifyTitle,
  unwrapDragAngleDeg,
  hitTestArmHandle,
  resolvePointerTarget
} from "../src/ui/input.js";
import { createDialogsController } from "../src/ui/dialogs.js";
import { createEngine } from "../src/engine/engine.js";
import { getArmDirection, clampArmBAngleDeg } from "../src/engine/meridian.js";
import { bundleCarillon } from "../scripts/bundle.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TESTS_DIR, "..");

// ── 1. MICROCOPY v1.1 §V1_1 Verbatim 78-Key Parity (349 total, 0 collisions, 0 DERIVED) ──
test("TC-11.5.5: copy.js matches MICROCOPY_CARILLON_V1_1.md §V1_1 verbatim (78 keys, 349 total, 0 DERIVED)", () => {
  const md = fs.readFileSync(path.join(ROOT_DIR, "docs", "MICROCOPY_CARILLON_V1_1.md"), "utf8");
  const secIdx = md.indexOf("## V1_1. STRINGS");
  assert.ok(secIdx >= 0, "Could not locate ## V1_1. STRINGS in MICROCOPY_CARILLON_V1_1.md");
  const jsonMatch = md.slice(secIdx).match(/```json\s*\n([\s\S]*?)\n```/);
  assert.ok(jsonMatch, "Could not extract JSON block from MICROCOPY_CARILLON_V1_1.md §V1_1");

  const expectedV11 = JSON.parse(jsonMatch[1]);
  const expectedKeys = Object.keys(expectedV11);
  const actualKeys = Object.keys(STRINGS_V1_1);

  assert.equal(expectedKeys.length, 78, "Expected exactly 78 keys in MICROCOPY_V1_1 §V1_1");
  assert.equal(actualKeys.length, 78, "Expected exactly 78 keys in copy.js STRINGS_V1_1");
  assert.deepEqual(STRINGS_V1_1, expectedV11, "STRINGS_V1_1 must match §V1_1 byte-for-byte");
  assert.equal(Object.isFrozen(STRINGS_V1_1), true);
  assert.equal(Object.isFrozen(ALL_STRINGS), true);
  assert.deepEqual(Object.keys(DERIVED_STRINGS), [], "DERIVED_STRINGS must remain empty");

  // Zero key collisions with the 271 v1.0 keys -> exact 349 v1.0+v1.1 keys (408 with v1.2)
  for (const k of actualKeys) {
    assert.equal(Object.hasOwn(STRINGS, k), false, `Key collision with v1.0 STRINGS: ${k}`);
    assert.equal(getCopy(k), expectedV11[k]);
  }
  assert.equal(Object.keys(STRINGS).length + Object.keys(STRINGS_V1_1).length, 349);
  assert.equal(Object.keys(ALL_STRINGS).length, 408);

  // Token formatting & Postcard copy meta v1.1
  assert.equal(formatCopy("postcard.arm", { degrees: 120 }), "Second line at 120\u00b0");
  assert.equal(formatCopy("wav.filename", { slug: "keplers-chord" }), "carillon-keplers-chord-16s.wav");
  assert.equal(formatSkyTitle({ presetId: "winter_solstice", dirty: false, worldCount: 4 }), "Winter Solstice");
  assert.equal(formatSkyTitle({ presetId: null, dirty: false, worldCount: 0 }), "An Empty Sky");

  const metaArm = formatPostcardCopyMeta(
    {
      presetId: "keplers_chord",
      dirty: true,
      worldCount: 3,
      scaleId: "lydian",
      dedication: "For Marie",
      secondArm: { enabled: true, angleDeg: 120 }
    },
    "daylight",
    new Date(2026, 11, 25)
  );
  assert.equal(metaArm.dedication, "For Marie");
  assert.equal(metaArm.armLine, "Second line at 120\u00b0");
});

// ── 2. Card URL Query Parser Matrix (HC-01..HC-14) ───────────────────────────
test("TC-11.3.4: parseCardParam strictly enforces ?card=1 matrix (HC-01..HC-14)", () => {
  // Positive controls
  assert.equal(parseCardParam("?card=1"), true);
  assert.equal(parseCardParam("?card=%31"), true); // HC-05b URLSearchParams decodes %31 -> "1"
  assert.equal(parseCardParam("?card=1&renderer=canvas2d"), true); // HC-09
  assert.equal(parseCardParam("?card=1&card=0"), true); // HC-08 first value wins

  // Negative controls (isolated single-defect fixtures)
  const negatives = [
    "",
    "?",
    "?card=0",
    "?card=2",
    "?card=",
    "?card=true",
    "?card=01",
    "?card=1.0",
    "?CARD=1",
    "?Card=1",
    "?card=0&card=1",
    "?card=%00",
    "?card=<script>alert(1)</script>",
    "?card=1%0d%0a",
    "?card=For+Marie",
    "#card=1",
    null,
    undefined,
    123
  ];
  for (const raw of negatives) {
    assert.equal(parseCardParam(raw), false, `Expected parseCardParam(${JSON.stringify(raw)}) === false`);
  }
});

// ── 3. Safe WAV Filename Slugify (HW-09 / RT11-UXS1) ─────────────────────────
test("HW-09 / RT11-UXS1: slugifyTitle blocks traversal, Windows device names, caps <= 40, never leaks dedication", () => {
  const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  assert.equal(slugifyTitle("Winter Solstice"), "winter-solstice");
  assert.equal(slugifyTitle("Kepler\u2019s Chord"), "keplers-chord");
  assert.equal(slugifyTitle("../../etc/passwd"), "etc-passwd");
  assert.equal(slugifyTitle(""), "sky");
  assert.equal(slugifyTitle("\uD83C\uDFBC\uD83C\uDFBC\uD83C\uDFBC"), "sky");

  // Windows reserved device names fall back cleanly to "sky"
  for (const res of ["CON", "PRN", "AUX", "NUL", "COM1", "COM9", "LPT1", "LPT9", "con", "nul"]) {
    assert.equal(slugifyTitle(res), "sky", `Reserved name ${res} must map to sky`);
  }

  // 60-cp long title capped <= 40 chars with valid WAV filename <= 80 chars
  const longSlug = slugifyTitle("A".repeat(60));
  assert.ok(longSlug.length >= 1 && longSlug.length <= 40);
  assert.match(longSlug, SLUG_RE);
  const wavName = formatCopy("wav.filename", { slug: longSlug });
  assert.ok(wavName.length <= 80);
  assert.match(wavName, /^carillon-[a-z0-9]+(?:-[a-z0-9]+)*-16s\.wav$/);
});

// ── 4. Arm B Drag Continuity Unwrap (RT11-P2 / RT-M4 / V11-SF-03) ────────────
test("RT-M4 / RT11-P2: unwrapDragAngleDeg holds against 12 o'clock stop pin without 345->15 teleport", () => {
  // Dragging clockwise from 344° -> 358° -> 2° must clamp at 345° (NEVER jump to 15°!)
  let acc = 344;
  acc = unwrapDragAngleDeg(acc, 358);
  assert.equal(acc, 358);
  assert.equal(clampArmBAngleDeg(acc), 345);

  acc = unwrapDragAngleDeg(acc, 2);
  assert.equal(acc, 362);
  assert.equal(clampArmBAngleDeg(acc), 345);

  // Pulling back counterclockwise returns smoothly below 345°
  acc = unwrapDragAngleDeg(acc, 340);
  assert.equal(acc, 340);
  assert.equal(clampArmBAngleDeg(acc), 340);

  // Continuous >236° clockwise sweep past 345° stays pinned at 345° (argus-2 Nit #2)
  let wideSweep = 344;
  for (const stepDeg of [358, 2, 90, 180, 220]) {
    wideSweep = unwrapDragAngleDeg(wideSweep, stepDeg);
    assert.equal(clampArmBAngleDeg(wideSweep), 345, `Continuous clockwise drag at ${stepDeg}° must stay pinned at 345°`);
  }
  assert.equal(wideSweep, 580);
  // Unwinding back counterclockwise returns below 345° cleanly
  for (const backDeg of [180, 90, 2, 340]) {
    wideSweep = unwrapDragAngleDeg(wideSweep, backDeg);
  }
  assert.equal(wideSweep, 340);
  assert.equal(clampArmBAngleDeg(wideSweep), 340);

  // Counterclockwise across 12 o'clock from 16° -> 2° -> 355° holds at 15° (NEVER jumps to 345°!)
  let ccw = 16;
  ccw = unwrapDragAngleDeg(ccw, 2);
  assert.equal(ccw, 2);
  assert.equal(clampArmBAngleDeg(ccw), 15);

  ccw = unwrapDragAngleDeg(ccw, 355);
  assert.equal(ccw, -5);
  assert.equal(clampArmBAngleDeg(ccw), 15);
});

// ── 5. Pointer Priority & Handle Hit-Test Parity (MC-11-01(b), MC-11-10) ─────
test("MC-11-01(b) & MC-11-10: hitTestArmHandle uses getArmDirection and resolvePointerTarget prioritizes arm_handle first", () => {
  const proj = { cx: 720, cy: 450, skyRadius: 357, scale: 85 };
  const rTrack = proj.skyRadius * (3.85 / 4.2) + 12;

  // Verify 90° (+x right), 180° (+y down in CSS), 270° (-x left) match getArmDirection exactly
  for (const deg of [90, 120, 180, 270]) {
    const dir = getArmDirection(deg);
    const hx = proj.cx + dir.dx * rTrack;
    const hy = proj.cy - dir.dy * rTrack;

    assert.equal(hitTestArmHandle({ x: hx, y: hy }, proj, deg, 16), true, `Hit center at ${deg}°`);
    assert.equal(hitTestArmHandle({ x: hx + 21, y: hy }, proj, deg, 22), true, `Touch ±22px slop at ${deg}°`);
    assert.equal(hitTestArmHandle({ x: hx + 30, y: hy }, proj, deg, 22), false, `Touch +30px miss at ${deg}°`);
    // Opposite side must NOT hit
    assert.equal(hitTestArmHandle({ x: proj.cx - dir.dx * rTrack, y: proj.cy + dir.dy * rTrack }, proj, deg, 22), false);

    // Even when a world or star is directly under the pointer, arm_handle WINS (MC-11-10)
    const targetOverWorld = resolvePointerTarget(
      { x: hx, y: hy },
      {
        armEnabled: true,
        armAngleDeg: deg,
        handleHidden: false,
        pointerType: "touch",
        projection: proj,
        worldHit: { bodyId: "b-1", isStar: false },
        contemplating: false
      }
    );
    assert.equal(targetOverWorld, "arm_handle");

    const targetOverStar = resolvePointerTarget(
      { x: hx, y: hy },
      {
        armEnabled: true,
        armAngleDeg: deg,
        handleHidden: false,
        pointerType: "mouse",
        projection: proj,
        worldHit: { bodyId: "star-0", isStar: true },
        contemplating: false
      }
    );
    assert.equal(targetOverStar, "arm_handle");

    // CRB11-MUT-01 / MC-11-10(b-resolve): pin defaultSlop (touch=22px, mouse=16px) WITHOUT ctx.handleSlopPx!
    const baseCtx = {
      armEnabled: true,
      armAngleDeg: deg,
      handleHidden: false,
      projection: proj,
      worldHit: { bodyId: "b-1", isStar: false },
      contemplating: false
    };
    assert.equal(
      resolvePointerTarget({ x: hx + 21, y: hy }, { ...baseCtx, pointerType: "touch" }),
      "arm_handle",
      `Touch +21px defaultSlop must resolve to arm_handle at ${deg}°`
    );
    assert.equal(
      resolvePointerTarget({ x: hx + 23, y: hy }, { ...baseCtx, pointerType: "touch" }),
      "world",
      `Touch +23px outside 22px defaultSlop must fall through to world at ${deg}°`
    );
    assert.equal(
      resolvePointerTarget({ x: hx + 15, y: hy }, { ...baseCtx, pointerType: "mouse" }),
      "arm_handle",
      `Mouse +15px defaultSlop must resolve to arm_handle at ${deg}°`
    );
    assert.equal(
      resolvePointerTarget({ x: hx + 17, y: hy }, { ...baseCtx, pointerType: "mouse" }),
      "world",
      `Mouse +17px outside 16px defaultSlop must fall through to world at ${deg}°`
    );
  }

  // When Arm B is disabled, world/star/sky behave identically to v1.0
  assert.equal(
    resolvePointerTarget(
      { x: proj.cx + rTrack, y: proj.cy },
      { armEnabled: false, armAngleDeg: 90, projection: proj, worldHit: { bodyId: "b-1", isStar: false } }
    ),
    "world"
  );
  assert.equal(
    resolvePointerTarget(
      { x: 100, y: 100 },
      { armEnabled: true, armAngleDeg: 90, projection: proj, worldHit: null }
    ),
    "sky"
  );

  // Static check: src/ui/input.js must import getArmDirection (no local arm sin/cos)
  const inputSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "ui", "input.js"), "utf8");
  assert.match(inputSrc, /import\s*\{[\s\S]*getArmDirection[\s\S]*\}\s*from\s*["']\.\.\/engine\/meridian\.js["']/);
});

// ── 6. Telemetry v1.1 Events & Dedication Privacy (TC-11.3.14) ───────────────
test("TC-11.3.14: v1.1 telemetry exposes 6 new events and strips any raw dedication text keys", () => {
  assert.equal(ALLOWED_EVENTS.size, 9);
  assert.equal(ALLOWED_EVENTS_V1_1.size, 6);
  assert.equal(ALL_ALLOWED_EVENTS.size, 15);
  for (const name of [
    "second_arm_toggled",
    "second_arm_moved",
    "dedication_set",
    "card_opened",
    "card_dismissed",
    "wav_exported"
  ]) {
    assert.equal(ALLOWED_EVENTS_V1_1.has(name), true);
  }

  const mockWin = {};
  initTelemetry(mockWin);
  recordEvent(
    "dedication_set",
    {
      length: 9,
      truncated: false,
      cleaned: false,
      dedication: "SECRET_TEXT",
      dedicationText: "SECRET_TEXT_2",
      dedication_text: "SECRET_TEXT_3"
    },
    mockWin
  );
  const evs = getTelemetryEvents(mockWin);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].length, 9);
  assert.equal("dedication" in evs[0], false);
  assert.equal("dedicationText" in evs[0], false);
  assert.equal("dedication_text" in evs[0], false);
  assert.equal(JSON.stringify(evs).includes("SECRET_TEXT"), false);
  clearTelemetryEvents(mockWin);
});

// ── 7. Greeting Card Veil Sync Audio Unlock & Silent Dismiss (MC-11-15(a/b/c)) ─
test("TC-11.3.7 / TC-11.3.8 / MC-11-15: Card Veil unlocks audio SYNCHRONOUSLY on Listen, NEVER on mount/Silent/Escape, and queues toasts", () => {
  // Minimal pure-JS DOM stub to test createDialogsController Card Veil directly in Node!
  function makeMockNode(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const node = {
      tagName: tagName.toUpperCase(),
      id: "",
      className: "",
      textContent: "",
      hidden: false,
      type: "",
      tabIndex: 0,
      parentNode: null,
      children: [],
      offsetParent: {},
      style: {
        setProperty() {}
      },
      classList: {
        add(...cs) {
          for (const c of cs) classes.add(c);
        },
        remove(...cs) {
          for (const c of cs) classes.delete(c);
        },
        toggle(c, force) {
          if (force) classes.add(c);
          else classes.delete(c);
        },
        contains(c) {
          return classes.has(c);
        }
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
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
        const arr = listeners.get(ev) || [];
        for (const fn of [...arr]) fn(evtObj);
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((c) => c.contains(target));
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (sel.includes("button") && c.tagName === "BUTTON" && !c.hidden) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      focus() {
        globalThis.document.activeElement = node;
      }
    };
    return node;
  }

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const scheduled = [];

  try {
    globalThis.document = {
      body: makeMockNode("body"),
      activeElement: null,
      createElement: (tag) => makeMockNode(tag),
      createElementNS: (_ns, tag) => makeMockNode(tag),
      addEventListener() {},
      removeEventListener() {}
    };
    globalThis.window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener() {},
      removeEventListener() {}
    };
    globalThis.requestAnimationFrame = (fn) => {
      scheduled.push(fn);
      return scheduled.length;
    };
    globalThis.setTimeout = (fn) => {
      scheduled.push(fn);
      return scheduled.length;
    };
    globalThis.clearTimeout = () => {};

    const toastRegion = makeMockNode("div");
    const cardVeilLayer = makeMockNode("div");
    cardVeilLayer.hidden = true;
    const dialogs = createDialogsController({
      toastRegion,
      dialogScrim: makeMockNode("div"),
      dialogLayer: makeMockNode("div"),
      popoverLayer: makeMockNode("div"),
      sheetScrim: makeMockNode("div"),
      sheetLayer: makeMockNode("div"),
      dropOverlay: makeMockNode("div"),
      cardVeilLayer,
      isWide: () => true,
      isReducedMotion: () => true,
      onAnnounce: () => {}
    });

    // Case A: Listen & Open Sky unlocks audio SYNCHRONOUSLY before any async timer/rAF (MC-11-15(a) & (c))
    const callOrder = [];
    dialogs.openCardVeil({
      skyTitle: "Winter Solstice",
      dedication: "<script>window.__XSS__=1</script> For Marie",
      onListen: () => callOrder.push("sync_unlock"),
      onDismissSilent: () => callOrder.push("silent")
    });
    assert.deepEqual(callOrder, [], "Audio unlock must NOT run on veil mount (MC-11-15(c))");

    // Verify dedication written strictly via textContent with 0 child elements inside dedication group (MC-11-14)
    const panelA = cardVeilLayer.children[0];
    const dedNode = panelA.children.find((c) => c.id === "card-dedication-group");
    assert.ok(dedNode);
    assert.equal(dedNode.children.length, 0, "Dedication must never create child DOM nodes");
    assert.equal(dedNode.textContent, "<script>window.__XSS__=1</script> For Marie");

    // Queue a toast while veil is up -> toastRegion stays empty until dismiss (RT11-SEC1)
    dialogs.showToast({ text: STRINGS["error.link_invalid"], variant: "error" });
    assert.equal(toastRegion.children.length, 0, "Toasts must be queued while Card Veil is up");

    const listenBtn = panelA.children.find((c) => c.className.includes("card-listen-btn"));
    assert.ok(listenBtn);
    listenBtn.dispatch("click");
    // Must have run SYNCHRONOUSLY BEFORE flushing scheduled timers/rAF!
    assert.deepEqual(callOrder, ["sync_unlock"], "onListen MUST execute synchronously inside click task!");
    assert.equal(dialogs.isCardVeilOpen(), false);

    // Flush dismiss timeout (without firing the newly created toast's 8s auto-dismiss) -> queued toast appears!
    const dismissBatch = scheduled.splice(0, scheduled.length);
    for (const fn of dismissBatch) fn();
    assert.equal(toastRegion.children.length, 1, "Queued boot toast flushes after veil dismissal");

    // Case B: Open without sound & Escape NEVER unlock audio (MC-11-15(b))
    const silentCalls = [];
    dialogs.openCardVeil({
      skyTitle: "Winter Solstice",
      dedication: "",
      onListen: () => silentCalls.push("listen"),
      onDismissSilent: (reason) => silentCalls.push(reason)
    });
    const panelB = cardVeilLayer.children[cardVeilLayer.children.length - 1];
    const dedNodeB = panelB.children.find((c) => c.id === "card-dedication-group");
    assert.equal(dedNodeB.textContent, getCopy("card.fallback_line"), "Empty dedication uses fallback line");
    const silentBtn = panelB.children.find((c) => c.className.includes("card-silent-btn"));
    silentBtn.dispatch("click");
    assert.deepEqual(silentCalls, ["silent"]);

    // Case C: Escape closes silently without unlocking audio
    const escCalls = [];
    dialogs.openCardVeil({
      skyTitle: "Winter Solstice",
      dedication: "",
      onListen: () => escCalls.push("listen"),
      onDismissSilent: (reason) => escCalls.push(reason)
    });
    const panelC = cardVeilLayer.children[cardVeilLayer.children.length - 1];
    panelC.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.deepEqual(escCalls, ["escape"]);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

// ── 8. Static v1.1 Security, Re-Entrancy, Blob Lifetime & Deterministic Bundle ─
test("TC-11.4.10 / TC-11.4.13 / TC-11.6.2: WAV re-entrancy, >=15s Safari Blob revoke, zero #8C6422 & deterministic dist/carillon.html", () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "app.js"), "utf8");
  const dialogsSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "ui", "dialogs.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, "styles.css"), "utf8");

  // Re-entrancy guard & Safari-safe >= 15s WAV Blob revoke in src/app.js (MC-11-16(g), RT11-SAF1)
  assert.match(appSrc, /if\s*\(\s*isExportingWav\s*\)\s*return\s+false/);
  const revokeMatch = appSrc.match(/WAV_BLOB_REVOKE_MS\s*=\s*(\d+)/);
  assert.ok(revokeMatch && Number(revokeMatch[1]) >= 15000, "WAV Blob revoke must be >= 15,000 ms for iOS Safari");
  assert.match(appSrc, /URL\.revokeObjectURL/);

  // Compact Share sheet visualViewport max-height & offsetTop guard (V11-SB-01 / D-V11-13)
  assert.match(dialogsSrc, /vv\.offsetTop/);
  assert.match(cssSrc, /\.sheet-modal\.sheet-share[\s\S]*max-height:\s*calc\(var\(--vv-height/);
  assert.match(cssSrc, /\.sheet-share\s+\.dialog-title\s*\{[\s\S]*margin-bottom:\s*16px/);
  assert.match(cssSrc, /\.arm-handle[\s\S]*touch-action:\s*none/);
  assert.match(cssSrc, /\.sky-stage[\s\S]*overflow:\s*hidden/);
  assert.equal(/--c-handle:\s*#8c6422/i.test(cssSrc), false, "Handle token must never use banned #8C6422");

  // FG11-MF-02: Greeting Card reveal keyframes match real defined plaque-rise-top / plaque-rise-dock
  assert.equal(/top-plaque-in|dock-plaque-in/.test(cssSrc), false, "No nonexistent card-revealing keyframe names");
  assert.match(cssSrc, /body\.card-revealing[\s\S]*plaque-rise-top/);
  assert.match(cssSrc, /body\.card-revealing\s+\.plaque-dock[\s\S]*plaque-rise-dock/);

  // Safari-safe >= 15s Blob revoke on Postcard PNG export too (dialogs.js)
  const pngRevokeMatch = dialogsSrc.match(/URL\.revokeObjectURL\(href\);[\s\S]*?\},\s*(\d+)\);/);
  assert.ok(pngRevokeMatch && Number(pngRevokeMatch[1]) >= 15000, "Postcard PNG Blob revoke must be >= 15,000 ms");

  // CB11-01 / argus-2 Nit #2: window-scoped Arm B drag listeners & no artificial [-30, 390] clamp
  const inputSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "ui", "input.js"), "utf8");
  assert.match(inputSrc, /window\.addEventListener\("pointermove",\s*handleArmDragMove/);
  assert.match(inputSrc, /window\.addEventListener\("pointerup",\s*handleArmDragUp/);
  assert.equal(/Math\.max\(-30,\s*Math\.min\(390/.test(inputSrc), false, "No [-30, 390] unwrap clamp");

  // Deterministic double-rebuild SHA-256 parity of dist/carillon.html (TC-11.6.2)
  const outPath = path.join(ROOT_DIR, "dist", "carillon.html");
  bundleCarillon({ rootDir: ROOT_DIR, outPath });
  const hash1 = crypto.createHash("sha256").update(fs.readFileSync(outPath)).digest("hex");
  bundleCarillon({ rootDir: ROOT_DIR, outPath });
  const hash2 = crypto.createHash("sha256").update(fs.readFileSync(outPath)).digest("hex");
  assert.equal(hash1, hash2, "dist/carillon.html rebuild must be 100% byte-deterministic");
});

// ── 9. v1.1.2 Compact Share Links Wiring & 24-Body URL Length Parity ─────────
test("v1.1.2: src/app.js encodes share links with compact: true (v: 2) and 24-body #sky= URL stays < 2000 chars", () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, "src", "app.js"), "utf8");
  const shareFnMatch = appSrc.match(/function\s+buildShareUrlForCurrentSky\s*\([\s\S]*?\n  \}/);
  assert.ok(shareFnMatch, "Expected buildShareUrlForCurrentSky in src/app.js");
  assert.match(
    shareFnMatch[0],
    /engine\.encodeBlueprint\(\s*\{\s*[^}]*\bcompact\s*:\s*true\b[^}]*\}\s*\)/,
    "buildShareUrlForCurrentSky must pass compact: true to engine.encodeBlueprint"
  );

  // Verify real 24-body sky + Arm B + dedication encodes < 2000 chars & round-trips via decodeBlueprint
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setSecondArm({ enabled: true, angleDeg: 120 });
  engine.setDedication("For Marie on the longest winter night.");
  while (engine.getSnapshot().bodyCount < 24) {
    const added = engine.quickAddBody();
    assert.equal(added.ok, true);
  }
  const encoded = engine.encodeBlueprint({ theme: "midnight", compact: true });
  assert.equal(encoded.ok, true);
  assert.ok(
    encoded.payload.length < 2000,
    `Expected compact 24-body share payload < 2000 chars, got ${encoded.payload.length}`
  );
  const decoded = engine.decodeBlueprint(encoded.payload, { format: "base64url" });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.value.bodies.length, 24);
  assert.equal(decoded.value.secondArm.enabled, true);
  assert.equal(decoded.value.secondArm.angleDeg, 120);
  assert.equal(decoded.value.dedication, "For Marie on the longest winter night.");
});
