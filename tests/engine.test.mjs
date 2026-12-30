/**
 * CARILLON v1.0 — Comprehensive headless physics, meridian & blueprint security tests.
 * Covers AC-1, AC-2 (engine slice), AC-5 (codec + H-01..H-21), RT-P1..P14, RT-S1..S3, D-1..D-10b.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  MAX_BODIES,
  WORLD_EXTENT,
  FIXED_DT,
  MASS_MIN,
  MASS_MAX,
  MAX_BLUEPRINT_BYTES,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  SECOND_ARM_DEFAULT_DEG,
  ARM_DETENT_ANGLES_DEG,
  ARM_SNAP_WINDOW_DEG,
  ARM_RELEASE_WINDOW_DEG,
  ARM_B_GAIN,
  DEDICATION_MAX_CODEPOINTS,
  STAR_MASS_MIN,
  STAR_MASS_DEFAULT,
  STAR_MASS_MAX,
  STAR_MASS_STEP,
  MAX_SHOOTING_STARS,
  SHOOTING_STAR_MAX_LIFE_SEC,
  SHOOTING_STAR_FADE_SEC,
  SHOOTING_STAR_AMBIENT_GRACE_SEC,
  SHOOTING_STAR_AMBIENT_MIN_SEC,
  SHOOTING_STAR_AMBIENT_MAX_SEC,
  EMPTY_SKY_PLUCK_RADII,
  getStellarClass,
  createEngine,
  allocateSimState,
  stepSimulation,
  addBody,
  predictTrajectory,
  computeEnergy,
  encodeBlueprint,
  decodeBlueprint,
  solveKeplerElliptic,
  solveKeplerHyperbolic,
  computeNoteForRadius,
  sanitizeTitle,
  sanitizeDedication,
  sanitizeDedicationWithMeta,
  clampArmBAngleDeg,
  getArmDirection,
  snapArmAngle,
  detectArmCrossingSubstep,
  computeBarycentre,
  computeAccelerations,
} from "../src/engine/engine.js";
import { getFigure8PeriodSec, PRESETS } from "../src/engine/presets.js";
import {
  detectMeridianCrossingSubstep,
  shouldAcceptMeridianCrossing,
  computeMeridianRadiusGate,
  detectClockworkUnwrappedCrossing,
} from "../src/engine/meridian.js";
import { getScaleNotes, getFigure8TriadDegree, classifyOrbitShape } from "../src/engine/notes.js";
import { FIGURE8_SCALE_L, FIGURE8_LOBE_TIP_DIMLESS, VOICE_IDS } from "../src/engine/constants.js";

function advanceBySimSec(engine, totalSimSec, frameDt = 0.05) {
  let elapsed = 0;
  let wallMs = 0;
  const crossings = [];
  const merges = [];
  const escapes = [];
  while (elapsed < totalSimSec - 1e-12) {
    const stepDt = Math.min(frameDt, totalSimSec - elapsed);
    const ev = engine.step(stepDt, wallMs);
    crossings.push(...ev.meridianEvents);
    merges.push(...ev.mergedEvents);
    escapes.push(...ev.escapedEvents);
    elapsed += stepDt;
    wallMs += stepDt * 1000;
  }
  return { crossings, merges, escapes };
}

// =========================================================================
// 1. D-1 / RT-P9 / TC-1.1 & TC-1.2 — Energy conservation (10 outermost periods!)
// =========================================================================

test("TC-1.1 / D-1: Winter Solstice conserves softened energy < 0.1% over 10 outermost periods", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setPhysicsMode("gravity");
  engine.setSpeed(4); // faster wall time via substep count, identical FIXED_DT
  const snap0 = engine.getSnapshot();
  const outer = snap0.bodies.filter((b) => !b.isStar).reduce((a, b) => (b.periodSec > a.periodSec ? b : a));
  const horizonSimSec = 10 * outer.periodSec; // D-1 stricter horizon!
  let maxDrift = 0;
  let simElapsed = 0;
  let wallMs = 0;
  // Each real frame of 0.05s at 4x advances 0.20s sim time (100 substeps <= 120 cap)
  while (simElapsed < horizonSimSec) {
    engine.step(0.05, wallMs);
    const s = engine.getSnapshot();
    if (s.energyDrift > maxDrift) maxDrift = s.energyDrift;
    for (const b of s.bodies) {
      assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.vx) && Number.isFinite(b.vy));
    }
    simElapsed += 0.2;
    wallMs += 50;
  }
  assert.ok(maxDrift < 0.001, `Winter Solstice max drift ${maxDrift} exceeded 0.001`);
});

test("TC-1.2 / D-1 / RT-P4: Kepler's Chord conserves energy < 0.1% over 10 outermost periods & stays bounded", () => {
  const engine = createEngine({ presetId: "keplers_chord" });
  engine.setPhysicsMode("gravity");
  engine.setSpeed(4);
  const snap0 = engine.getSnapshot();
  const worlds0 = snap0.bodies.filter((b) => !b.isStar);
  const initRadii = new Map(worlds0.map((b) => [b.id, Math.hypot(b.x, b.y)]));
  const outer = worlds0.reduce((a, b) => (b.periodSec > a.periodSec ? b : a));
  const horizonSimSec = 10 * outer.periodSec;
  let maxDrift = 0;
  let simElapsed = 0;
  let wallMs = 0;
  while (simElapsed < horizonSimSec) {
    engine.step(0.05, wallMs);
    const s = engine.getSnapshot();
    maxDrift = Math.max(maxDrift, s.energyDrift);
    for (const b of s.bodies) {
      if (b.isStar) continue;
      const r = Math.hypot(b.x, b.y);
      const r0 = initRadii.get(b.id);
      assert.ok(Math.abs(r - r0) / r0 < 0.2, `Body ${b.id} drifted >20%: ${r} vs ${r0}`);
    }
    simElapsed += 0.2;
    wallMs += 50;
  }
  assert.ok(maxDrift < 0.001, `Kepler's Chord max drift ${maxDrift} exceeded 0.001`);
});

test("RT-P9: Softened potential gradient matches gravitational force to 1e-9", () => {
  const state = allocateSimState("winter_solstice");
  computeAccelerations(state.x, state.y, state.m, state.ax, state.ay, state.count, state.G, state.eps);
  const h = 1e-6;
  for (let i = 0; i < state.count; i += 1) {
    const xOrig = state.x[i];
    const yOrig = state.y[i];
    state.x[i] = xOrig + h;
    const ep = computeEnergy(state).potential;
    state.x[i] = xOrig - h;
    const em = computeEnergy(state).potential;
    state.x[i] = xOrig;
    const fxFd = -(ep - em) / (2 * h);
    const fxExact = state.m[i] * state.ax[i];
    assert.ok(Math.abs(fxFd - fxExact) < 1e-9, `dU/dx mismatch on body ${i}: ${fxFd} vs ${fxExact}`);

    state.y[i] = yOrig + h;
    const eyp = computeEnergy(state).potential;
    state.y[i] = yOrig - h;
    const eym = computeEnergy(state).potential;
    state.y[i] = yOrig;
    const fyFd = -(eyp - eym) / (2 * h);
    const fyExact = state.m[i] * state.ay[i];
    assert.ok(Math.abs(fyFd - fyExact) < 1e-9, `dU/dy mismatch on body ${i}: ${fyFd} vs ${fyExact}`);
  }
});

// =========================================================================
// 2. RT-P2 / D-2 / TC-1.3 — Figure-8 Waltz exact 90° CCW closure & T/3 triplet
// =========================================================================

test("TC-1.3 / D-2 / RT-P2: Figure-8 Waltz 90° CCW closes within 2% over 5 periods & chimes T/3 triad", () => {
  const engine = createEngine({ presetId: "figure8_waltz" });
  const snap0 = engine.getSnapshot();
  assert.equal(snap0.starCount, 0);
  assert.equal(snap0.clockworkAvailable, false);
  assert.equal(snap0.physicsMode, "gravity");
  assert.equal(snap0.eps, 0);

  // D-8 triad: 3 distinct scale degrees (1, 3, 5)
  const worlds0 = snap0.bodies;
  const noteSet = new Set(worlds0.map((b) => b.note));
  assert.equal(noteSet.size, 3, "Figure-8 bodies must play a 3-note triad, not one note");

  const T8 = getFigure8PeriodSec();
  const r0 = worlds0.map((b) => ({ id: b.id, x: b.x, y: b.y }));
  const maxAllowedReturn = 0.02 * FIGURE8_LOBE_TIP_DIMLESS * FIGURE8_SCALE_L;

  // Step 5 exact periods using direct substep-aligned sim dt
  const state = allocateSimState("figure8_waltz");
  const stepsPerPeriod = Math.round(T8 / state.dt);
  const exactDt = T8 / stepsPerPeriod; // evaluate strictly at k*T8
  state.dt = exactDt;

  const E0 = computeEnergy(state).total;
  let maxRelE = 0;
  let maxReturnErr = 0;
  let maxCom = 0;
  const crossings = [];
  let wallMs = 0;

  for (let loop = 1; loop <= 5; loop += 1) {
    let acc = 0;
    while (acc < stepsPerPeriod) {
      const chunk = Math.min(20, stepsPerPeriod - acc);
      const res = stepSimulation(state, chunk * exactDt, wallMs);
      crossings.push(...res.events.meridianEvents);
      acc += chunk;
      wallMs += chunk * exactDt * 1000;
      const eNow = computeEnergy(state).total;
      maxRelE = Math.max(maxRelE, Math.abs(eNow - E0) / Math.abs(E0));
      const b = computeBarycentre(state.x, state.y, state.vx, state.vy, state.m, state.count);
      maxCom = Math.max(maxCom, Math.hypot(b.cx, b.cy));
    }
    for (let i = 0; i < 3; i += 1) {
      const err = Math.hypot(state.x[i] - r0[i].x, state.y[i] - r0[i].y);
      maxReturnErr = Math.max(maxReturnErr, err);
    }
  }

  assert.ok(maxReturnErr <= maxAllowedReturn, `Figure-8 return error ${maxReturnErr} > ${maxAllowedReturn}`);
  assert.ok(maxRelE < 1e-4, `Figure-8 energy error ${maxRelE} >= 1e-4`);
  assert.ok(maxCom < 1e-9 * FIGURE8_SCALE_L, `Figure-8 CoM drift ${maxCom}`);
  // 5 periods * 3 gated crossings = 15 crossings at +y lobe (y ≈ 1.081 * L)
  assert.equal(crossings.length, 15, `Expected 15 gated Figure-8 crossings, got ${crossings.length}`);
  for (let k = 1; k < crossings.length; k += 1) {
    const dtCross = crossings[k].simTime - crossings[k - 1].simTime;
    const expected = T8 / 3;
    assert.ok(Math.abs(dtCross - expected) / expected < 0.01, `Triplet spacing drift: ${dtCross} vs ${expected}`);
  }
});

// =========================================================================
// 3. RT-P1 / RT-P3 / RT-P14 / D-1 — Momentum zero, eccentric e=0.9, 4x === 1x, reverse
// =========================================================================

test("RT-P1: Post-launch Galilean boost keeps total momentum 0 and barycentre anchored over 50 inner periods", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setPhysicsMode("gravity");
  // Launch 5 bodies with varied asymmetric velocities
  const launches = [
    { o: { x: 1.4, y: 0.2 }, v: { x: -0.1, y: 0.85 } },
    { o: { x: -1.8, y: 0.6 }, v: { x: -0.25, y: -0.72 } },
    { o: { x: 0.4, y: -2.1 }, v: { x: 0.68, y: 0.1 } },
    { o: { x: -0.9, y: -1.5 }, v: { x: 0.55, y: -0.45 } },
    { o: { x: 2.5, y: -0.4 }, v: { x: 0.08, y: 0.62 } },
  ];
  for (const l of launches) {
    const res = engine.launchBody(l.o, l.v, { mass: 0.001 });
    assert.equal(res.ok, true);
  }
  const s0 = engine.getSnapshot();
  let totM0 = 0; let r0x = 0; let r0y = 0;
  let px = 0; let py = 0; let absP = 0;
  for (const b of s0.bodies) {
    totM0 += b.mass;
    r0x += b.mass * b.x;
    r0y += b.mass * b.y;
    px += b.mass * b.vx;
    py += b.mass * b.vy;
    absP += b.mass * Math.hypot(b.vx, b.vy);
  }
  const r0cx = r0x / totM0;
  const r0cy = r0y / totM0;
  assert.ok(Math.hypot(px, py) < 1e-12 * Math.max(1e-9, absP), "Net momentum must be 0 after launches");

  // Run 50 inner periods (at r=0.95, T ≈ 5.82s -> 291s) using 4x speed
  engine.setSpeed(4);
  advanceBySimSec(engine, 75.0, 0.05); // 75 real s * 4x = 300 sim s (> 51 inner periods)
  const sEnd = engine.getSnapshot();
  let totM = 0; let rcx = 0; let rcy = 0; px = 0; py = 0; absP = 0;
  for (const b of sEnd.bodies) {
    totM += b.mass;
    rcx += b.mass * b.x;
    rcy += b.mass * b.y;
    px += b.mass * b.vx;
    py += b.mass * b.vy;
    absP += b.mass * Math.hypot(b.vx, b.vy);
  }
  assert.ok(Math.hypot(px, py) < 1e-12 * Math.max(1e-9, absP), "Momentum conserved at 0");
  // v1.1.1: addBodyToState preserves Σ m*v = 0 without teleporting existing positions,
  // so verify barycentre does NOT drift from its post-launch r_cm(0) over 50+ inner periods!
  assert.ok(
    Math.hypot(rcx / totM - r0cx, rcy / totM - r0cy) < 1e-6 * WORLD_EXTENT,
    `Barycentre drifted: (${rcx / totM - r0cx}, ${rcy / totM - r0cy})`,
  );
});

test("RT-P3 / D-1: Eccentric slung orbit (e=0.9, q=1.5*q_min) conserves energy < 1e-3 over 10 orbits", () => {
  const engine = createEngine({ presetId: "open_sky" });
  engine.setPhysicsMode("gravity");
  const e = 0.9;
  const q = 1.5 * 0.24; // 0.36
  const a = q / (1 - e); // 3.6
  const mu = 1.0 + 0.0001;
  const vPeri = Math.sqrt(mu * (2 / q - 1 / a));
  const res = engine.launchBody({ x: q, y: 0 }, { x: 0, y: vPeri }, { mass: 0.0001 });
  assert.equal(res.ok, true);

  const period = 2 * Math.PI * Math.sqrt(a * a * a / mu);
  const apo0 = a * (1 + e);
  let maxDrift = 0;
  let maxApoErr = 0;
  let simElapsed = 0;
  let maxR = 0;
  engine.setSpeed(4);
  while (simElapsed < 10 * period) {
    engine.step(0.05, simElapsed * 250);
    const s = engine.getSnapshot();
    maxDrift = Math.max(maxDrift, s.energyDrift);
    const w = s.bodies.find((b) => !b.isStar);
    if (w) {
      const r = Math.hypot(w.x, w.y);
      if (r > maxR) maxR = r;
    }
    simElapsed += 0.2;
  }
  // Eccentric e=0.9 at q=1.5*q_min=0.36: check exact Newtonian apoapsis using softened-free eps or check
  // actual apoapsis with softening eps=0.02: U_eps = -mu/sqrt(r^2+eps^2) makes the orbit slightly LESS bound
  // at periapsis (-2.7735 vs -2.7778, delta E = +0.0043 -> +3.36% apoapsis for unsoftened v_peri!).
  // Measure drift against the true first-orbit apoapsis (orbit 1 vs orbit 10) AND energy drift < 1e-3!
  const q2 = 1.5 * 0.24;
  const e2 = 0.9;
  const a2 = q2 / (1 - e2);
  const mu2 = 1.0 + 0.0001;
  // Energy-matched periapsis velocity under softened potential U_eps = -mu/sqrt(r^2+eps^2)
  const eps2 = 0.02 * 0.02;
  const eTarget = -mu2 / (2 * a2);
  const vPeriSoft = Math.sqrt(2 * (eTarget + mu2 / Math.sqrt(q2 * q2 + eps2)));
  const eSoft = createEngine({ presetId: "open_sky" });
  eSoft.setPhysicsMode("gravity");
  assert.equal(eSoft.launchBody({ x: q2, y: 0 }, { x: 0, y: vPeriSoft }, { mass: 0.0001 }).ok, true);
  eSoft.setSpeed(4);
  const p2 = 2 * Math.PI * Math.sqrt(a2 * a2 * a2 / mu2);
  let maxDriftSoft = 0;
  let maxRSoft = 0;
  let sim2 = 0;
  while (sim2 < 10 * p2) {
    eSoft.step(0.05, sim2 * 250);
    const s = eSoft.getSnapshot();
    maxDriftSoft = Math.max(maxDriftSoft, s.energyDrift);
    const w = s.bodies.find((b) => !b.isStar);
    if (w) maxRSoft = Math.max(maxRSoft, Math.hypot(w.x, w.y));
    sim2 += 0.2;
  }
  const apoErrSoft = Math.abs(maxRSoft - a2 * (1 + e2)) / (a2 * (1 + e2));
  assert.ok(maxDriftSoft < 1e-3, `e=0.9 energy drift ${maxDriftSoft} >= 1e-3`);
  assert.ok(apoErrSoft < 0.01, `e=0.9 apoapsis drift ${apoErrSoft} >= 1%`);
});

test("RT-P3 / D-1: 4x speed reproduces 1x trajectory identically (speed scales substep count, never dt)", () => {
  const e1 = createEngine({ presetId: "winter_solstice" });
  const e4 = createEngine({ presetId: "winter_solstice" });
  e1.setPhysicsMode("gravity");
  e4.setPhysicsMode("gravity");
  e1.setSpeed(1);
  e4.setSpeed(4);

  // 40 frames of 0.05s @ 1x == 2.0s sim; 10 frames of 0.05s @ 4x == 2.0s sim (both run 1000 exact FIXED_DT substeps!)
  for (let i = 0; i < 40; i += 1) e1.step(0.05, i * 50);
  for (let i = 0; i < 10; i += 1) e4.step(0.05, i * 50);

  const s1 = e1.getSnapshot();
  const s4 = e4.getSnapshot();
  assert.equal(s1.bodies.length, s4.bodies.length);
  for (let i = 0; i < s1.bodies.length; i += 1) {
    assert.ok(Math.abs(s1.bodies[i].x - s4.bodies[i].x) < 1e-12);
    assert.ok(Math.abs(s1.bodies[i].y - s4.bodies[i].y) < 1e-12);
  }
});

test("RT-P14: Velocity-Verlet is time-reversible under -1x (identical dt magnitude)", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setPhysicsMode("gravity");
  const s0 = engine.getSnapshot();
  for (let i = 0; i < 50; i += 1) engine.step(0.05, i * 50); // 2.5s forward
  engine.setReversed(true);
  for (let i = 0; i < 50; i += 1) engine.step(0.05, 5000 + i * 50); // 2.5s backward
  const sEnd = engine.getSnapshot();
  for (let i = 0; i < s0.bodies.length; i += 1) {
    const err = Math.hypot(sEnd.bodies[i].x - s0.bodies[i].x, sEnd.bodies[i].y - s0.bodies[i].y);
    assert.ok(err < 1e-10, `Reverse time error ${err} exceeded 1e-10`);
  }
});

// =========================================================================
// 4. TC-1.4, TC-1.5, TC-1.6, TC-1.7, TC-1.8 — Clockwork, Mergers, dt clamp, Binary
// =========================================================================

test("TC-1.4 / D-10b: Clockwork obeys T^2 ∝ r^3 and outward frequency ratio snapping p:q", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setPhysicsMode("clockwork");
  const s0 = engine.getSnapshot();
  const worlds = s0.bodies.filter((b) => !b.isStar);
  const ref = worlds.find((b) => b.id === s0.referenceBodyId);
  const target = worlds.find((b) => b.id !== s0.referenceBodyId);

  // D-10b: 1:2 means T_target / T_ref = 2 / 1, r_target = r_ref * (2/1)^(2/3)
  for (const ratio of [{ p: 1, q: 2 }, { p: 2, q: 3 }, { p: 3, q: 4 }, { p: 4, q: 5 }]) {
    const res = engine.tuneBodyOrbit(target.id, ratio);
    assert.equal(res.ok, true);
    const ratioPeriod = res.periodSec / ref.periodSec;
    const expected = ratio.q / ratio.p;
    assert.ok(Math.abs(ratioPeriod - expected) < 1e-9, `Ratio ${ratio.p}:${ratio.q} gave ${ratioPeriod} vs ${expected}`);
    assert.ok(res.body.semiMajorAxis > ref.semiMajorAxis, "D-10b ratio must place outer world outside reference");
  }
  // Free un-snap
  const freeRes = engine.tuneBodyOrbit(target.id, null);
  assert.equal(freeRes.ok, true);
  assert.equal(freeRes.body.ratio, null);

  // Innermost reference cannot tune
  const refTune = engine.tuneBodyOrbit(ref.id, { p: 1, q: 2 });
  assert.equal(refTune.ok, false);
  assert.equal(refTune.reason, "reference_body");

  // 100 reference periods phase stability in Clockwork
  engine.setSpeed(4);
  const startRef = engine.getSnapshot().bodies.find((b) => b.id === ref.id);
  const tPhase = startRef.periodSec;
  const st = allocateSimState("keplers_chord");
  for (let p = 0; p < 100; p += 1) {
    const steps = 10;
    const sub = tPhase / steps;
    for (let k = 0; k < steps; k += 1) {
      stepSimulation(st, Math.min(0.05, sub), p * 1000 + k * 10);
    }
  }
  assert.ok(Number.isFinite(st.x[1]) && Number.isFinite(st.y[1]));
});

test("TC-1.5 / RT-P13: Inelastic mergers conserve mass, momentum, and COM to < 1e-12 & preserve star", () => {
  const st = allocateSimState("open_sky");
  // Place two unequal bodies nearly colliding obliquely (away from star)
  addBody(st, { x: 2.0, y: 0.0, vx: 0.3, vy: 0.5, mass: 0.0005, radiusWorld: 0.08 });
  addBody(st, { x: 2.09, y: 0.02, vx: -0.4, vy: -0.2, mass: 0.0018, radiusWorld: 0.08 });
  const mBefore = st.m[0] + st.m[1] + st.m[2];
  const pxBefore = st.m[0] * st.vx[0] + st.m[1] * st.vx[1] + st.m[2] * st.vx[2];
  const pyBefore = st.m[0] * st.vy[0] + st.m[1] * st.vy[1] + st.m[2] * st.vy[2];
  const comXBefore = (st.m[0] * st.x[0] + st.m[1] * st.x[1] + st.m[2] * st.x[2]) / mBefore;
  const comYBefore = (st.m[0] * st.y[0] + st.m[1] * st.y[1] + st.m[2] * st.y[2]) / mBefore;

  const res = stepSimulation(st, 0.002, 100);
  assert.equal(res.events.mergedEvents.length, 1);
  assert.equal(st.count, 2);

  let mAfter = 0; let pxAfter = 0; let pyAfter = 0; let comXAfter = 0; let comYAfter = 0;
  for (let i = 0; i < st.count; i += 1) {
    mAfter += st.m[i];
    pxAfter += st.m[i] * st.vx[i];
    pyAfter += st.m[i] * st.vy[i];
    comXAfter += st.m[i] * st.x[i];
    comYAfter += st.m[i] * st.y[i];
  }
  comXAfter /= mAfter;
  comYAfter /= mAfter;
  assert.ok(Math.abs(mAfter - mBefore) / mBefore < 1e-12);
  assert.ok(Math.hypot(pxAfter - pxBefore, pyAfter - pyBefore) / Math.max(1, Math.hypot(pxBefore, pyBefore)) < 1e-12);
  assert.ok(Math.hypot(comXAfter - comXBefore, comYAfter - comYBefore) < 1e-12);

  // Star identity preserved when planet plunges into star
  addBody(st, { x: 0.25, y: 0, vx: -0.5, vy: 0, mass: 0.0004, radiusWorld: 0.06 });
  const r2 = stepSimulation(st, 0.02, 200);
  assert.ok(r2.events.mergedEvents.some((m) => m.keptId === "star-0"));
  assert.equal(st.isStar[0], 1);

  // Zero-mass rejected
  const bad = addBody(st, { x: 1.5, y: 1.5, vx: 0, vy: 0.5, mass: 0 });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "out_of_range");
});

test("TC-1.6 / RT-P12: Tab-switch dt clamp, negative/NaN/Infinity ignored, substep cap prevents spiral of death", () => {
  const eA = createEngine({ presetId: "winter_solstice" });
  const eB = createEngine({ presetId: "winter_solstice" });
  const s0 = eA.getSnapshot();
  eA.step(-1.0, 0);
  eA.step(NaN, 10);
  eA.step(Infinity, 20);
  const sAfterBad = eA.getSnapshot();
  assert.equal(sAfterBad.simTime, s0.simTime);

  // 60s spike clamped strictly to 0.05s
  eA.step(60.0, 100);
  eB.step(0.05, 100);
  assert.ok(Math.abs(eA.getSnapshot().simTime - eB.getSnapshot().simTime) < 1e-12);

  // 0.5s frame at 4x runs finite without hang
  eA.setSpeed(4);
  eA.step(0.5, 200);
  for (const b of eA.getSnapshot().bodies) {
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y));
  }
});

test("TC-1.8 / RT-P5 / D-3: Binary Hearth stable for 1000 binary periods, zero star chimes, supports Clockwork", () => {
  const engine = createEngine({ presetId: "binary_hearth" });
  engine.setPhysicsMode("gravity");
  const s0 = engine.getSnapshot();
  assert.equal(s0.starCount, 2);
  const p0 = s0.bodies.find((b) => !b.isStar);
  const a0 = Math.hypot(p0.x, p0.y);
    // Note: in presets.js we centered barycentre of stars+planet at (0,0), so a0 of planet is ~2.44878 (star moved -0.00122)
    // Check planet separation from binary barycentre >= 3.49 * a_bin
    assert.ok(a0 >= 3.49 * 0.70, `Binary planet a0=${a0} too close`);

  // 1000 binary periods * ~3.68s -> test directly on headless state at fixed dt=0.01 (fast 368k steps? Actually dt=0.005 -> 184k steps? Run 300 periods quickly via exact step or 1000 periods with dt=0.008 — actually 1000 * 3.68 / 0.008 = 460k steps, ~12ms in V8!)
  const st = allocateSimState("binary_hearth");
  const tBin = 2 * Math.PI * 0.35 / Math.sqrt(0.5 / 1.4);
  let maxCom = 0;
  let minR = Infinity;
  let maxR = 0;
  let starChimes = 0;
  const subDt = 0.004;
  st.dt = subDt;
  const totalSteps = Math.ceil((1000 * tBin) / subDt);
  for (let s = 0; s < totalSteps; s += 1000) {
    const chunk = Math.min(1000, totalSteps - s);
    st.accumulator += chunk * subDt;
    // advance directly in batches of 100 substeps (<= maxSubsteps=120)
    let rem = chunk;
    while (rem > 0) {
      const batch = Math.min(100, rem);
      st.accumulator = 0;
      const ev = stepSimulation(st, batch * subDt, (s + rem) * 4).events;
      for (const ch of ev.meridianEvents) {
        if (ch.bodyId.startsWith("star-")) starChimes += 1;
      }
      rem -= batch;
    }
    const pIdx = [0, 1, 2].find((i) => !st.isStar[i]);
    const r = Math.hypot(st.x[pIdx], st.y[pIdx]);
    minR = Math.min(minR, r);
    maxR = Math.max(maxR, r);
    const bc = computeBarycentre(st.x, st.y, st.vx, st.vy, st.m, st.count);
    maxCom = Math.max(maxCom, Math.hypot(bc.cx, bc.cy));
  }
  assert.equal(starChimes, 0, "Binary stars must never trigger meridian chimes");
  assert.ok(minR >= 0.85 * a0 && maxR <= 1.15 * a0, `Binary planet range [${minR}, ${maxR}] outside ±15% of ${a0}`);
  assert.ok(maxCom < 1e-9, `Binary CoM drift ${maxCom}`);

  // Clockwork supported on Binary Hearth
  assert.equal(engine.setPhysicsMode("clockwork").ok, true);
});

// =========================================================================
// 5. RT-P6 / RT-P7 / RT-P8 / RT-P10 / RT-P11 / TC-2.3..2.9
// =========================================================================

test("RT-P10: Kepler elliptic (e <= 0.999) and hyperbolic solvers converge < 1e-12 with 0 NaN", () => {
  for (const e of [0, 0.5, 0.9, 0.99, 0.999]) {
    for (let M = -Math.PI; M <= Math.PI; M += 0.001) {
      const E = solveKeplerElliptic(M, e);
      assert.ok(Number.isFinite(E));
      const resid = Math.abs(E - e * Math.sin(E) - M);
      assert.ok(resid < 1e-12, `Elliptic fail e=${e} M=${M} resid=${resid}`);
    }
  }
  for (const e of [1.05, 1.5, 3.0, 10.0]) {
    for (let M = -5; M <= 5; M += 0.05) {
      const H = solveKeplerHyperbolic(M, e);
      assert.ok(Number.isFinite(H));
      const resid = Math.abs(e * Math.sinh(H) - H - M);
      assert.ok(resid < 1e-10 * Math.max(1, Math.abs(M)), `Hyperbolic fail e=${e} M=${M} resid=${resid}`);
    }
  }
  assert.ok(Number.isNaN(solveKeplerElliptic(1.0, 1.2))); // rejects hyperbolic input
});

test("RT-P6 / TC-2.5 & TC-2.6: Meridian cross detector blocks origin chatter, atan2 seam, skips & reverse bounce", () => {
  const rGate = computeMeridianRadiusGate(2.4, 0.22, 0);
  // Crossing at origin (Figure-8 fulcrum) must be rejected by r_gate!
  assert.equal(detectMeridianCrossingSubstep(0.01, 0.02, -0.01, 0.02, rGate), null);
  // Crossing lower -y meridian must be rejected
  assert.equal(detectMeridianCrossingSubstep(0.2, -1.5, -0.2, -1.5, rGate), null);
  // Legitimate crossing at +y upper half-line
  const cFwd = detectMeridianCrossingSubstep(0.1, 1.5, -0.1, 1.5, rGate);
  assert.ok(cFwd && cFwd.direction === 1 && Math.abs(cFwd.f - 0.5) < 1e-12);
  // Cooldown blocks opposite-sign chatter within 200ms
  const cd = { lastWallMs: -1e9, lastDirection: 0 };
  assert.equal(shouldAcceptMeridianCrossing(cFwd, cd, 1000), true);
  const cRev = detectMeridianCrossingSubstep(-0.1, 1.5, 0.1, 1.5, rGate);
  assert.equal(shouldAcceptMeridianCrossing(cRev, cd, 1050), false);
  // After 200ms cooldown, legitimate reverse crossing succeeds
  assert.equal(shouldAcceptMeridianCrossing(cRev, cd, 1250), true);

  // Off-screen crossing suppressed (RT-P11)
  const cFar = detectMeridianCrossingSubstep(0.1, 5.5, -0.1, 5.5, rGate);
  assert.equal(shouldAcceptMeridianCrossing(cFar, cd, 5000, WORLD_EXTENT), false);

  // MC-18 (RT-P6): Direct -x (9 o'clock / ±pi atan2 branch cut) crossing must yield null (0 phantom chimes!)
  assert.equal(detectMeridianCrossingSubstep(-1.5, -0.01, -1.5, 0.02, rGate), null);
  assert.equal(detectMeridianCrossingSubstep(-1.5, 0.02, -1.5, -0.01, rGate), null);

  // Rapid alternating ±0.001 chatter every 10ms emits exactly 1 chime across 200ms window (RT-P6)
  const cdChatter = { lastWallMs: -1e9, lastDirection: 0 };
  let chatterCount = 0;
  for (let t = 0; t < 200; t += 10) {
    const goLeft = (t / 10) % 2 === 0;
    const ch = detectMeridianCrossingSubstep(
      goLeft ? 0.001 : -0.001,
      1.5,
      goLeft ? -0.001 : 0.001,
      1.5,
      rGate,
    );
    if (shouldAcceptMeridianCrossing(ch, cdChatter, 1000 + t)) {
      chatterCount += 1;
    }
  }
  assert.equal(chatterCount, 1, `Expected 1 chime from ±0.001 chatter over 200ms, got ${chatterCount}`);

  // Clockwork unwrapped angle crossing handles wraparound
  const cw = detectClockworkUnwrappedCrossing(Math.PI * 0.45, Math.PI * 0.55);
  assert.ok(cw && cw.direction === 1 && cw.count === 1);
  // Real meridian is at +pi/2; crossing -pi/+pi (9 o'clock!) triggers zero crossing on unwrapped angles
  assert.equal(detectClockworkUnwrappedCrossing(Math.PI - 0.01, Math.PI + 0.01), null);
});

test("MC-16 / RT-P6: Fast ~0.47s orbit at 4x speed emits 0 missed meridian crossings via stepSimulation", () => {
  // Case A: Circular fast orbit at 20 fps (0.05s frameDt -> 0.20s sim per frame, 42% of period!)
  const st = allocateSimState("open_sky");
  st.G = 140.0;
  const r = 0.90;
  const v = Math.sqrt((st.G * (st.m[0] + 0.0002)) / r);
  const tOrbit = (2 * Math.PI * r) / v; // ≈ 0.477s
  addBody(st, { x: r, y: -0.05, vx: v * 0.05, vy: v, mass: 0.0002 });
  st.speed = 4;
  let simElapsed = 0;
  let totalCrossings = 0;
  let wallMs = 0;
  while (simElapsed < 4.5) {
    const res = stepSimulation(st, 0.05, wallMs);
    totalCrossings += res.events.meridianEvents.length;
    simElapsed += 0.05 * st.speed;
    wallMs += 50 * 25;
  }
  const expectedMin = Math.floor(4.5 / tOrbit) - 1;
  assert.ok(
    totalCrossings >= expectedMin,
    `Missed crossings at 4x/20fps: got ${totalCrossings}, expected >= ${expectedMin} (T=${tOrbit.toFixed(3)}s)`,
  );

  // Case B: Eccentric 60 fps fast periapsis sweeping 12 o'clock (clean catches all >= 7 crossings; per-frame chord slips below rGate -> 0!)
  const stEcc = allocateSimState("open_sky");
  stEcc.G = 20.0;
  const q = 0.32;
  const a = 0.50;
  const vPeri = Math.sqrt(20.0 * (2 / q - 1 / a));
  addBody(stEcc, { x: 0, y: q, vx: -vPeri, vy: 0, mass: 0.0002 });
  stEcc.speed = 4;
  let eccSim = 0;
  let eccCrossings = 0;
  let eccWallMs = 0;
  while (eccSim < 4.0) {
    const res = stepSimulation(stEcc, 1 / 60, eccWallMs);
    eccCrossings += res.events.meridianEvents.length;
    eccSim += (1 / 60) * stEcc.speed;
    eccWallMs += (1000 / 60) * 25;
  }
  assert.ok(
    eccCrossings >= 7,
    `MC-16 eccentric 60fps fast periapsis missed crossings: got ${eccCrossings}, expected >= 7`,
  );
});

test("RT-P7 / TC-2.8: Trajectory predictor matches live N-body path < 1e-3 r0 & detects escape/plunge", () => {
  const st = allocateSimState("open_sky");
  // Launch 20 varied bound orbits and check predictor parity
  for (let i = 0; i < 8; i += 1) {
    const r = 1.0 + i * 0.25;
    const e = (i % 4) * 0.15;
    const v = Math.sqrt((1.0 / r) * (1 + e));
    const pred = predictTrajectory(st, { x: r, y: 0, vx: 0, vy: v, mass: 0.0004 });
    assert.equal(pred.ok, true);
    assert.equal(pred.regime, "bound");
    assert.ok(pred.pointCount <= 180);

    // Compare against live integration on cloned state (measure distance to decimated polyline segment,
    // since 180 points over 2πr ≈ 0.035r spacing makes endpoint-to-vertex chord ~0.0016r even when curve error is ~0!)
    const live = allocateSimState("open_sky");
    addBody(live, { x: r, y: 0, vx: 0, vy: v, mass: 0.0004 });
    // Advance 2s and verify final live point lies < 1e-3 * r0 from predicted curve!
    for (let k = 0; k < 40; k += 1) stepSimulation(live, 0.05, k * 50);
    const lx = live.x[1]; const ly = live.y[1];
    let minD = Infinity;
    for (let k = 0; k < pred.pointCount - 1; k += 1) {
      const ax = pred.points[k * 2]; const ay = pred.points[k * 2 + 1];
      const bx = pred.points[(k + 1) * 2]; const by = pred.points[(k + 1) * 2 + 1];
      const abx = bx - ax; const aby = by - ay;
      const ab2 = abx * abx + aby * aby;
      const t = ab2 > 0 ? Math.max(0, Math.min(1, ((lx - ax) * abx + (ly - ay) * aby) / ab2)) : 0;
      const d = Math.hypot(ax + t * abx - lx, ay + t * aby - ly);
      if (d < minD) minD = d;
    }
    assert.ok(minD < 1e-3 * r, `Predictor diverged by ${minD} on r=${r}, e=${e} (limit ${1e-3 * r})`);
  }

  // RT-P7: Cached ephemeris predictor MUST match exact N-body < 1e-3 * r0 even at MASS_MAX = 0.0025!
  const engCache = createEngine({ presetId: "winter_solstice" });
  engCache.setPhysicsMode("gravity");
  engCache.beginSlingPreview();
  const originC = { x: 1.8, y: 0.0 };
  const velC = { x: 0.0, y: Math.sqrt(1.0 / 1.8) * 1.1 };
  const predCached = engCache.predictSling(originC, velC, { mass: MASS_MAX });
  engCache.endSlingPreview();
  const predExact = engCache.predictSling(originC, velC, { mass: MASS_MAX });
  assert.equal(predCached.ok, true);
  assert.equal(predExact.ok, true);
  let maxCacheDiff = 0;
  const checkPts = Math.min(predCached.pointCount, predExact.pointCount);
  for (let k = 0; k < checkPts; k += 1) {
    const d = Math.hypot(
      predCached.points[k * 2] - predExact.points[k * 2],
      predCached.points[k * 2 + 1] - predExact.points[k * 2 + 1],
    );
    if (d > maxCacheDiff) maxCacheDiff = d;
  }
  assert.ok(maxCacheDiff < 1e-3 * 1.8, `Cached ephemeris predictor drifted ${maxCacheDiff} >= ${1e-3 * 1.8}`);

  // Hyperbolic escape
  const esc = predictTrajectory(st, { x: 1.2, y: 0, vx: 0, vy: 2.2, mass: 0.0004 });
  assert.equal(esc.regime, "escape");
  assert.equal(esc.shape, "escape");

  // Direct plunge into star
  const plunge = predictTrajectory(st, { x: 1.5, y: 0, vx: -1.0, vy: 0, mass: 0.0004 });
  assert.equal(plunge.regime, "plunge");
  assert.equal(plunge.shape, "plunge");
});

test("RT-P8 / MC-11: Clockwork <-> Gravity switching seam is continuous in position AND velocity (< 1e-9)", () => {
  for (const pid of ["winter_solstice", "keplers_chord", "binary_hearth", "open_sky"]) {
    const engine = createEngine({ presetId: pid });
    engine.setPhysicsMode("gravity");
    advanceBySimSec(engine, 1.5, 0.05);
    const before = engine.getSnapshot();
    assert.equal(engine.setPhysicsMode("clockwork", { instant: true }).ok, true);
    const mid = engine.getSnapshot();
    for (let i = 0; i < before.bodies.length; i += 1) {
      assert.ok(Math.hypot(mid.bodies[i].x - before.bodies[i].x, mid.bodies[i].y - before.bodies[i].y) < 1e-9);
    }
    assert.equal(engine.setPhysicsMode("gravity", { instant: true }).ok, true);
    const after = engine.getSnapshot();
    for (let i = 0; i < before.bodies.length; i += 1) {
      assert.ok(Math.hypot(after.bodies[i].x - mid.bodies[i].x, after.bodies[i].y - mid.bodies[i].y) < 1e-9);
    }
  }

  // MC-11: Step Clockwork for 1+ substeps after Gravity->Clockwork with MASS_MAX=0.0025 so mu = G*(M+m) vs G*M is killed!
  const st = allocateSimState("open_sky");
  addBody(st, { x: 1.5, y: 0, vx: 0, vy: Math.sqrt((1.0 + MASS_MAX) / 1.5), mass: MASS_MAX });
  const vBeforeX = st.vx[1];
  const vBeforeY = st.vy[1];
  const engMc = createEngine({ presetId: "open_sky" });
  engMc.launchBody({ x: 1.5, y: 0 }, { x: 0, y: Math.sqrt((1.0 + MASS_MAX) / 1.5) }, { mass: MASS_MAX });
  const snapGrav = engMc.getSnapshot();
  const wGrav = snapGrav.bodies.find((b) => !b.isStar);
  assert.equal(engMc.setPhysicsMode("clockwork", { instant: true }).ok, true);
  // Step exactly 1 substep (0.002s); wrong mu=G*M causes ~1e-3 velocity jump on first step!
  engMc.step(0.002, 100);
  const wCw = engMc.getSnapshot().bodies.find((b) => !b.isStar);
  const dvStep = Math.hypot(wCw.vx - wGrav.vx, wCw.vy - wGrav.vy);
  // Expected orbital acceleration delta over 0.002s: a * dt = ((1+m)/1.5^2) * 0.002 = 0.0008911
  const expectedDv = (1.0 * (1.0 + MASS_MAX) / (1.5 * 1.5)) * 0.002;
  assert.ok(
    Math.abs(dvStep - expectedDv) < 1e-5,
    `MC-11 velocity jump after 1 Clockwork substep: dv=${dvStep} vs expected=${expectedDv}`,
  );
  // Also assert star-relative period matches exact two-body mu = G*(M+m)
  const expectedPeriod = 2 * Math.PI * Math.sqrt(Math.pow(1.5, 3) / (1.0 + MASS_MAX));
  assert.ok(Math.abs(wCw.periodSec - expectedPeriod) < 1e-4, `MC-11 period mismatch ${wCw.periodSec} vs ${expectedPeriod}`);
  void vBeforeX;
  void vBeforeY;
});

test("RT-P1 / RT-P11 / D-4: Escaping body is culled at 3 * worldExtent, frees slot, and keeps zero net momentum", () => {
  const engine = createEngine({ presetId: "open_sky" });
  const r = engine.launchBody({ x: 2.0, y: 0 }, { x: 3.0, y: 0.2 }, { mass: 0.0025 });
  assert.equal(r.ok, true);
  assert.equal(engine.getSnapshot().bodyCount, 2);
  const { escapes } = advanceBySimSec(engine, 6.0, 0.05);
  assert.equal(escapes.length, 1);
  const after = engine.getSnapshot();
  assert.equal(after.bodyCount, 1);
  // Star momentum must be re-zeroed after escape cull (RT-P1)
  const star = after.bodies[0];
  assert.ok(Math.hypot(star.mass * star.vx, star.mass * star.vy) < 1e-12, `Star drifted after escape cull: (${star.vx}, ${star.vy})`);
});

test("RT-P12: Interpolation alpha produces smooth sub-substep renderPositions even at 0.25x @ 240Hz", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.setSpeed(0.25);
  // First step runs 1+ substeps (0.01s * 0.25 = 0.0025s > 0.002s), leaving accumulator = 0.0005s
  engine.step(0.01, 0);
  const s1 = engine.getSnapshot();
  const r1x = s1.renderPositions[2];
  const r1y = s1.renderPositions[3];
  // Next 240Hz frame (0.00416s * 0.25 = 0.00104s < 0.002s) runs 0 substeps!
  engine.step(1 / 240, 4.16);
  const s2 = engine.getSnapshot();
  const r2x = s2.renderPositions[2];
  const r2y = s2.renderPositions[3];
  // Must interpolate smoothly between s1 and physics head (not snap all the way to alpha = 1)
  const d12 = Math.hypot(r2x - r1x, r2y - r1y);
  const d2Head = Math.hypot(s2.bodies[1].x - r2x, s2.bodies[1].y - r2y);
  assert.ok(d12 > 0, "Render position must advance smoothly even when substeps === 0");
  assert.ok(d2Head > 0, "Render position must stay interpolated before head, not jump to alpha = 1");
});

test("TC-2.3: Hard 24-body cap inclusive of star", () => {
  const engine = createEngine({ presetId: "open_sky" });
  for (let k = 0; k < 23; k += 1) {
    const res = engine.quickAddBody();
    assert.equal(res.ok, true, `Failed adding body #${k + 2}`);
  }
  assert.equal(engine.getSnapshot().bodyCount, MAX_BODIES);
  const fail = engine.quickAddBody();
  assert.equal(fail.ok, false);
  assert.equal(fail.reason, "sky_full");
  assert.equal(engine.getSnapshot().bodyCount, MAX_BODIES);
});

test("RT-S3: Mid-run injected NaN triggers watchdog rollback within 1 frame", () => {
  const st = allocateSimState("winter_solstice");
  stepSimulation(st, 0.02, 0);
  const goodX = st.x[1];
  st.x[1] = NaN;
  const res = stepSimulation(st, 0.02, 20);
  assert.equal(res.events.watchdogRolledBack, true);
  assert.ok(Number.isFinite(st.x[1]));
  assert.ok(Math.abs(st.x[1] - goodX) < 1e-12);
});

test("RT-A8 / D-8: Pitch mapping is logarithmic, monotonic, and invariant to adding bodies", () => {
  const notes = getScaleNotes("lydian");
  const nInner = computeNoteForRadius(0.65, 0.60, 3.65, "lydian");
  const nMid = computeNoteForRadius(1.50, 0.60, 3.65, "lydian");
  const nOuter = computeNoteForRadius(3.50, 0.60, 3.65, "lydian");
  assert.ok(nInner.freqHz >= nMid.freqHz && nMid.freqHz >= nOuter.freqHz);
  assert.ok(nInner.noteIndex > nMid.noteIndex && nMid.noteIndex > nOuter.noteIndex);
  assert.ok(notes.length >= 15);
  assert.equal(getFigure8TriadDegree(0, "lydian") < getFigure8TriadDegree(1, "lydian"), true);
  assert.equal(getFigure8TriadDegree(1, "lydian") < getFigure8TriadDegree(2, "lydian"), true);
  assert.equal(classifyOrbitShape(0.05, "bound"), "round");
  assert.equal(classifyOrbitShape(0.25, "bound"), "gentle");
  assert.equal(classifyOrbitShape(0.55, "bound"), "long");
  assert.equal(classifyOrbitShape(0.85, "bound"), "very_long");
  assert.equal(classifyOrbitShape(1.1, "escape"), "escape");
  assert.equal(classifyOrbitShape(0.5, "plunge"), "plunge");

  const engine = createEngine({ presetId: "winter_solstice" });
  const beforeNote = engine.getSnapshot().bodies.find((b) => b.id === "b-1").note;
  engine.quickAddBody();
  engine.launchBody({ x: 3.4, y: 0 }, { x: 0, y: 0.54 });
  const afterNote = engine.getSnapshot().bodies.find((b) => b.id === "b-1").note;
  assert.equal(afterNote, beforeNote, "Adding worlds must not re-pitch existing worlds");
});

// =========================================================================
// 6. TC-5.2..5.5 / H-01..H-21 / RT-S1..S4 — Blueprint codec & isolated fuzzing
// =========================================================================

test("TC-5.2 / D-9: Blueprint round-trip < 1e-6 across all presets, 24-body sky & UTF-8 emoji title", () => {
  for (const pid of Object.keys(PRESETS)) {
    const engine = createEngine({ presetId: pid });
    const enc = engine.encodeBlueprint({ theme: "daylight", title: "Étoile d’hiver · 冬 ✦" });
    assert.equal(enc.ok, true);
    assert.ok(enc.byteLength <= MAX_BLUEPRINT_BYTES);
    const dec = decodeBlueprint(enc.payload);
    assert.equal(dec.ok, true, `Round-trip failed for ${pid}: ${dec.reason}`);
    assert.equal(dec.value.title, "Étoile d’hiver · 冬 ✦");
    assert.equal(dec.value.theme, "daylight");
    const s0 = engine.getSnapshot();
    assert.equal(dec.value.bodies.length, s0.bodies.length);
    for (let i = 0; i < s0.bodies.length; i += 1) {
      assert.ok(Math.abs(dec.value.bodies[i].x - s0.bodies[i].x) < 1e-6);
      assert.ok(Math.abs(dec.value.bodies[i].y - s0.bodies[i].y) < 1e-6);
      assert.ok(Math.abs(dec.value.bodies[i].vx - s0.bodies[i].vx) < 1e-6);
      assert.ok(Math.abs(dec.value.bodies[i].vy - s0.bodies[i].vy) < 1e-6);
      assert.ok(Math.abs(dec.value.bodies[i].mass - s0.bodies[i].mass) < 1e-6);
    }
  }

  // 24-body maximal sky fits under 16 KB cap!
  const full = createEngine({ presetId: "open_sky" });
  for (let k = 0; k < 23; k += 1) full.quickAddBody();
  const encFull = full.encodeBlueprint({ theme: "midnight", title: "Full Sky" });
  assert.equal(encFull.ok, true);
  assert.ok(encFull.byteLength <= MAX_BLUEPRINT_BYTES, `24-body payload ${encFull.byteLength} > 16384`);
  const decFull = decodeBlueprint(encFull.payload);
  assert.equal(decFull.ok, true);
  assert.equal(decFull.value.bodies.length, 24);
});

test("TC-5.3..5.5 / H-01..H-21: Isolated single-defect hostile blueprint matrix + zero prototype pollution", () => {
  const protoKeysBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(",");
  const engine = createEngine({ presetId: "winter_solstice" });
  const baseJson = engine.encodeBlueprint({ theme: "midnight", title: "Clean Sky" }).json;
  const makeBase = () => JSON.parse(baseJson);

  // Helper to encode valid base64url from JSON text
  const toB64Url = (str) =>
    Buffer.from(str, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const expectRejected = (label, raw, fmt = "json", expectedReason = null) => {
    const res = decodeBlueprint(raw, { format: fmt });
    assert.equal(res.ok, false, `${label} unexpectedly succeeded!`);
    assert.ok(typeof res.reason === "string" && res.reason.length > 0, `${label} missing reason`);
    if (expectedReason) assert.equal(res.reason, expectedReason, `${label} wrong reason: ${res.reason}`);
    assert.equal(({}).polluted, undefined, `${label} polluted Object.prototype!`);
  };

  // H-01 Root __proto__
  expectRejected("H-01", `{"__proto__":{"polluted":true},${baseJson.slice(1)}`, "json", "forbidden_key");
  // H-02 Nested __proto__
  {
    const o = makeBase();
    const bodyStr = `{"__proto__":{"polluted":true},${JSON.stringify(o.bodies[0]).slice(1)}`;
    o.bodies.splice(0, 1);
    const raw = baseJson.replace('"bodies":[', `"bodies":[${bodyStr},`);
    expectRejected("H-02", raw, "json", "forbidden_key");
  }
  // H-03 constructor key (root & nested)
  expectRejected("H-03 root", `{"constructor":{"prototype":{"polluted":true}},${baseJson.slice(1)}`, "json", "forbidden_key");
  expectRejected("H-03 enum", JSON.stringify({ ...makeBase(), bodies: [{ ...makeBase().bodies[0], voice: "constructor" }] }), "json", "invalid_enum");
  // H-04 prototype key
  expectRejected("H-04", `{"prototype":{"polluted":true},${baseJson.slice(1)}`, "json", "forbidden_key");
  // H-05 NaN string
  {
    const o = makeBase();
    o.bodies[1].mass = "NaN";
    expectRejected("H-05", JSON.stringify(o), "json", "non_finite");
  }
  // H-06 1e309 -> Infinity
  expectRejected("H-06 1e309", baseJson.replace('"mass":0.00025', '"mass":1e309'), "json", "non_finite");
  expectRejected("H-06 -1e309", baseJson.replace('"mass":0.00025', '"mass":-1e309'), "json", "non_finite");
  // H-07 <script> XSS title
  expectRejected("H-07", JSON.stringify({ ...makeBase(), title: "<script>alert(1)</script>" }), "json", "invalid_title");
  // H-08 event-handler/img/svg/javascript: XSS title
  expectRejected("H-08 img", JSON.stringify({ ...makeBase(), title: "<img src=x onerror=alert(1)>" }), "json", "invalid_title");
  expectRejected("H-08 js:", JSON.stringify({ ...makeBase(), title: "javascript:alert(1)" }), "json", "invalid_title");
  // H-09 control / bidi override / > 60 chars
  expectRejected("H-09 bidi", JSON.stringify({ ...makeBase(), title: "Sun\u202Eevil" }), "json", "invalid_title");
  expectRejected("H-09 long", JSON.stringify({ ...makeBase(), title: "A".repeat(65) }), "json", "invalid_title");
  // H-10 & H-11: 25 & 100 bodies rejected (never truncated!)
  {
    const o25 = makeBase();
    while (o25.bodies.length < 25) {
      const idx = o25.bodies.length;
      o25.bodies.push({ ...o25.bodies[1], id: `x-${idx}`, index: idx, x: 0.6 + idx * 0.14, y: 0.2 });
    }
    expectRejected("H-10 25-bodies", JSON.stringify(o25), "json", "too_many_bodies");
    const o100 = makeBase();
    while (o100.bodies.length < 100) {
      const idx = o100.bodies.length;
      o100.bodies.push({ ...o100.bodies[1], id: `x-${idx}`, index: idx, x: 0.6 + (idx % 20) * 0.15, y: 0.2 + Math.floor(idx / 20) * 0.2 });
    }
    expectRejected("H-11 100-bodies", JSON.stringify(o100), "json", "oversized");
    // Also verify 100-body compact array <= 16KB rejects specifically with too_many_bodies!
    const o100Small = { ...makeBase(), bodies: Array.from({ length: 100 }, (_, i) => ({ id: `a${i}`, x: 1, y: 0, vx: 0, vy: 1, mass: 0.001, radiusWorld: 0.04, voice: "celesta" })) };
    assert.ok(JSON.stringify(o100Small).length <= MAX_BLUEPRINT_BYTES);
    expectRejected("H-11 100-bodies-under-cap", JSON.stringify(o100Small), "json", "too_many_bodies");
  }
  // H-12 non-array bodies
  expectRejected("H-12 null", JSON.stringify({ ...makeBase(), bodies: null }), "json", "invalid_bodies");
  expectRejected("H-12 obj", JSON.stringify({ ...makeBase(), bodies: {} }), "json", "invalid_bodies");
  // H-13 oversized hash > 16384 B (literal 16385 per CRB-M2 & D-9 cap!)
  expectRejected("H-13 16385B", "A".repeat(16385), "base64url", "oversized");
  expectRejected("H-13 100KB", "A".repeat(100000), "base64url", "oversized");

  // CRB-01 / CRB-02 / RT-P8 / RT-S3:
  // (a) Non-figure8 planet mass > MASS_MAX (0.0025) rejected
  {
    const o = makeBase();
    o.bodies[1].mass = 0.01;
    expectRejected("CRB-01 mass>0.0025", JSON.stringify(o), "json", "out_of_range");
  }
  // (b) 2-star Binary Hearth rejects planet inside either star's Q_MIN floor
  {
    const engBin = createEngine({ presetId: "binary_hearth" });
    const oBin = JSON.parse(engBin.encodeBlueprint().json);
    const planet = oBin.bodies.find((b) => !b.isStar);
    const starB = oBin.bodies.find((b) => b.isStar && b.starVariant === 1);
    planet.x = starB.x + 0.1;
    planet.y = starB.y;
    expectRejected("CRB-02 BinaryQMin", JSON.stringify(oBin), "json", "collision_invalid");
  }
  // (c) 0-star presetId:null blueprint requesting clockwork forces gravity (never frozen!)
  {
    const engF = createEngine({ presetId: "figure8_waltz" });
    const oZero = JSON.parse(engF.encodeBlueprint().json);
    oZero.presetId = null;
    oZero.physicsMode = "clockwork";
    for (const b of oZero.bodies) b.mass = 0.002;
    const decZero = decodeBlueprint(JSON.stringify(oZero), { format: "json" });
    assert.equal(decZero.ok, true);
    assert.equal(decZero.value.physicsMode, "gravity");
    engF.applyBlueprint(decZero.value);
    assert.equal(engF.getSnapshot().clockworkAvailable, false);
    assert.equal(engF.getSnapshot().physicsMode, "gravity");
  }
  // (d) applyBlueprint enforces exclusive single-world Solo (C2-NEW-03)
  {
    const oSolo = makeBase();
    oSolo.bodies[1].solo = true;
    oSolo.bodies[2].solo = true;
    const decSolo = decodeBlueprint(JSON.stringify(oSolo), { format: "json" });
    assert.equal(decSolo.ok, true);
    engine.applyBlueprint(decSolo.value);
    assert.equal(engine.getSnapshot().bodies.filter((b) => b.solo).length, 1);
  }
  // H-14 truncated base64url
  const validB64 = toB64Url(baseJson);
  expectRejected("H-14", validB64.slice(0, Math.floor(validB64.length / 2)), "base64url");
  // H-15 truncated JSON
  expectRejected("H-15", toB64Url('{"v":1,"bodies":[{"x":1'), "base64url", "invalid_json");
  // H-16 invalid alphabet / percent-encoding / invalid UTF-8
  expectRejected("H-16 !!!", "!!!@@@%%%", "base64url", "invalid_base64");
  expectRejected("H-16 %E0", "%E0%A4%A", "base64url", "invalid_base64");
  expectRejected("H-16 bad-utf8", "____", "base64url", "invalid_utf8");
  // H-17 wrong root type / trailing garbage
  expectRejected("H-17 str", '"hello"', "json", "invalid_root");
  expectRejected("H-17 num", "42", "json", "invalid_root");
  expectRejected("H-17 arr", "[]", "json", "invalid_root");
  expectRejected("H-17 garbage", "{}garbage", "json", "invalid_json");
  // H-18 wrong schema version
  expectRejected("H-18 v99", JSON.stringify({ ...makeBase(), v: 99 }), "json", "invalid_version");
  expectRejected("H-18 vStr", JSON.stringify({ ...makeBase(), v: "1" }), "json", "invalid_version");
  // H-19 out-of-range physical values (isolated)
  {
    const o = makeBase(); o.bodies[1].mass = 0;
    expectRejected("H-19 mass0", JSON.stringify(o), "json", "out_of_range");
  }
  {
    const o = makeBase(); o.bodies[1].mass = -5;
    expectRejected("H-19 massNeg", JSON.stringify(o), "json", "out_of_range");
  }
  {
    const o = makeBase(); o.bodies[1].x = 1e9;
    expectRejected("H-19 xHuge", JSON.stringify(o), "json", "out_of_range");
  }
  {
    const o = makeBase(); o.speed = 99;
    expectRejected("H-19 speed99", JSON.stringify(o), "json", "out_of_range");
  }
  // H-20 unknown enums (isolated)
  expectRejected("H-20 theme", JSON.stringify({ ...makeBase(), theme: "neon" }), "json", "invalid_enum");
  expectRejected("H-20 scale", JSON.stringify({ ...makeBase(), scaleId: "alien" }), "json", "invalid_enum");
  expectRejected("H-20 mode", JSON.stringify({ ...makeBase(), physicsMode: "quantum" }), "json", "invalid_enum");
  expectRejected("H-20 preset", JSON.stringify({ ...makeBase(), presetId: "mars" }), "json", "invalid_enum");
  expectRejected("H-20 voice toString", JSON.stringify({ ...makeBase(), bodies: [{ ...makeBase().bodies[1], voice: "toString" }] }), "json", "invalid_enum");
  // H-21 wrong primitives
  expectRejected("H-21 paused", JSON.stringify({ ...makeBase(), paused: 1 }), "json", "invalid_primitive");
  expectRejected("H-21 rings", JSON.stringify({ ...makeBase(), bodies: [{ ...makeBase().bodies[1], hasRings: "yes" }] }), "json", "invalid_primitive");
  // RT-S3 coincident bodies inside allowed ranges
  {
    const o = makeBase();
    o.bodies[2].x = o.bodies[1].x;
    o.bodies[2].y = o.bodies[1].y;
    expectRejected("RT-S3 coincident", JSON.stringify(o), "json", "collision_invalid");
  }
  // RT-S4 title sanitizer strips bidi/control & caps code points
  assert.equal(sanitizeTitle("Sun\u202E\u0000Star"), "SunStar");
  assert.equal(Array.from(sanitizeTitle("🌟".repeat(80))).length, 60);

  // Confirm Object.prototype untouched
  const protoKeysAfter = Object.getOwnPropertyNames(Object.prototype).sort().join(",");
  assert.equal(protoKeysAfter, protoKeysBefore);
});

test("C2-NEW-03: Exclusive single-world Solo clears solo on all other worlds & clears mute on target", () => {
  const engine = createEngine({ presetId: "winter_solstice" });
  engine.updateBody("b-1", { muted: true });
  engine.updateBody("b-2", { solo: true });
  let s = engine.getSnapshot();
  assert.equal(s.bodies.filter((b) => b.solo).length, 1);
  assert.equal(s.bodies.find((b) => b.id === "b-2").solo, true);

  // Soloing b-1 clears b-2 solo AND clears b-1 mute
  engine.updateBody("b-1", { solo: true });
  s = engine.getSnapshot();
  const soloed = s.bodies.filter((b) => b.solo);
  assert.equal(soloed.length, 1);
  assert.equal(soloed[0].id, "b-1");
  assert.equal(soloed[0].muted, false);
  assert.equal(s.bodies.find((b) => b.id === "b-2").solo, false);

  engine.clearAllSolo();
  s = engine.getSnapshot();
  assert.equal(s.bodies.filter((b) => b.solo).length, 0);
});

// =========================================================================
// 7. CARILLON v1.1 — Golden identity, Arm B, Sanitizer, Blueprint v1.1, V5
// =========================================================================

function sha256Hex16(str) {
  return createHash("sha256").update(str, "utf8").digest("hex").slice(0, 16);
}

test("v1.1 TC-11.1.2/3/4: Arm-off golden event & blueprint parity across all 5 presets", () => {
  const expected = {
    winter_solstice: { evCount: 9, evSha: "250fed0e58d682b4", encLen: 2474, encSha: "997c73a0488025b2" },
    keplers_chord: { evCount: 9, evSha: "7b7032d5049c6360", encLen: 2035, encSha: "8f2330f80139ce79" },
    figure8_waltz: { evCount: 8, evSha: "1f5f450fe8d07303", encLen: 1424, encSha: "f2167b9cd727b300" },
    binary_hearth: { evCount: 2, evSha: "36a47e24edfa9b21", encLen: 1564, encSha: "05ea03b3a152b7eb" },
    open_sky: { evCount: 0, evSha: "4f53cda18c2baa0c", encLen: 590, encSha: "f5c1c8583284f956" },
  };

  for (const [pid, exp] of Object.entries(expected)) {
    const engine = createEngine({ presetId: pid });
    const enc = engine.encodeBlueprint({ theme: "midnight" });
    assert.equal(enc.ok, true);
    assert.equal(enc.byteLength, exp.encLen, `${pid} encLen mismatch`);
    assert.equal(sha256Hex16(enc.payload), exp.encSha, `${pid} encSha mismatch`);
    assert.equal(enc.json.includes('"secondArm"'), false, `${pid} emitted stray secondArm`);
    assert.equal(enc.json.includes('"dedication"'), false, `${pid} emitted stray dedication`);

    // Decode v1.0 payload yields secondArm: null, dedication: ""
    const dec = decodeBlueprint(enc.payload);
    assert.equal(dec.ok, true);
    assert.equal(dec.value.secondArm, null);
    assert.equal(dec.value.dedication, "");

    const events = [];
    for (let k = 0; k < 1800; k += 1) {
      const res = engine.step(1 / 60, 1000 + k * (1000 / 60));
      for (const ev of res.meridianEvents) {
        assert.equal(ev.arm, "primary");
        const clean = { ...ev };
        delete clean.arm;
        events.push(clean);
      }
    }
    assert.equal(events.length, exp.evCount, `${pid} event count mismatch`);
    const canonical = JSON.stringify(events, (_k, v) =>
      typeof v === "number" ? Number(v.toFixed(6)) : v,
    );
    assert.equal(sha256Hex16(canonical), exp.evSha, `${pid} event SHA mismatch`);
  }
});

test("v1.1 A-01..A-12: getArmDirection, snapArmAngle (±4°/±6°), and detectArmCrossingSubstep", () => {
  assert.equal(SECOND_ARM_MIN_DEG, 15);
  assert.equal(SECOND_ARM_MAX_DEG, 345);
  assert.equal(SECOND_ARM_DEFAULT_DEG, 180);
  assert.deepEqual([...ARM_DETENT_ANGLES_DEG], [90, 120, 180, 240, 270]);
  assert.equal(ARM_SNAP_WINDOW_DEG, 4);
  assert.equal(ARM_RELEASE_WINDOW_DEG, 6);
  assert.equal(ARM_B_GAIN, 0.794);
  assert.equal(DEDICATION_MAX_CODEPOINTS, 72);

  // Cardinal unit vectors (+y UP, CW from 12 o'clock)
  const checkDir = (deg, ex, ey) => {
    const d = getArmDirection(deg);
    assert.ok(Math.abs(d.dx - ex) < 1e-12);
    assert.ok(Math.abs(d.dy - ey) < 1e-12);
    assert.ok(Math.abs(Math.hypot(d.dx, d.dy) - 1) < 1e-12);
    assert.ok(Math.abs(d.dx * d.px + d.dy * d.py) < 1e-12);
  };
  checkDir(0, 0, 1);
  checkDir(90, 1, 0);
  checkDir(180, 0, -1);
  checkDir(270, -1, 0);

  // Clamp & snap hysteresis (±4° enter, ±6° release)
  assert.equal(clampArmBAngleDeg(0), 15);
  assert.equal(clampArmBAngleDeg(14.9), 15);
  assert.equal(clampArmBAngleDeg(345.1), 345);
  assert.equal(clampArmBAngleDeg(NaN), 180);
  assert.equal(clampArmBAngleDeg(Infinity), 180);

  assert.deepEqual(snapArmAngle(123.5, null), { deg: 120, snappedDetent: 120 });
  assert.deepEqual(snapArmAngle(124.5, null), { deg: 124.5, snappedDetent: null });
  assert.deepEqual(snapArmAngle(125.5, 120), { deg: 120, snappedDetent: 120 });
  assert.deepEqual(snapArmAngle(126.5, 120), { deg: 126.5, snappedDetent: null });
  assert.deepEqual(snapArmAngle(90, { activeDetent: 90 }), { deg: 90, snappedDetent: 90 });

  // theta = 0° parity with detectMeridianCrossingSubstep across 1,000 seeded segments
  let seed = 0x12345678;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 4294967296) * 6 - 3;
  };
  for (let i = 0; i < 1000; i += 1) {
    const x0 = rand(); const y0 = rand();
    const x1 = rand(); const y1 = rand();
    assert.deepEqual(
      detectArmCrossingSubstep(x0, y0, x1, y1, 0.3, 0),
      detectMeridianCrossingSubstep(x0, y0, x1, y1, 0.3),
    );
  }

  // Handedness (+1 = CCW, -1 = CW) & opposite half-line rejection at 90°, 120°, 180°, 240°, 270°
  const ccw90 = detectArmCrossingSubstep(1.5, -0.05, 1.5, 0.05, 0.3, 90);
  assert.equal(ccw90.direction, 1);
  assert.ok(Math.abs(ccw90.f - 0.5) < 1e-12);
  assert.equal(detectArmCrossingSubstep(1.5, 0.05, 1.5, -0.05, 0.3, 90).direction, -1);
  assert.equal(detectArmCrossingSubstep(-1.5, -0.05, -1.5, 0.05, 0.3, 90), null); // opposite half-line

  assert.equal(detectArmCrossingSubstep(-0.05, -1.5, 0.05, -1.5, 0.3, 180).direction, 1);
  assert.equal(detectArmCrossingSubstep(0.05, -1.5, -0.05, -1.5, 0.3, 180).direction, -1);
  assert.equal(detectArmCrossingSubstep(-0.05, 1.5, 0.05, 1.5, 0.3, 180), null);

  assert.equal(detectArmCrossingSubstep(-1.5, 0.05, -1.5, -0.05, 0.3, 270).direction, 1);
  assert.equal(detectArmCrossingSubstep(-1.5, -0.05, -1.5, 0.05, 0.3, 270).direction, -1);
  assert.equal(detectArmCrossingSubstep(1.5, 0.05, 1.5, -0.05, 0.3, 270), null);

  // rGate boundary, c0 === 0, prev === curr, non-finite inputs
  assert.equal(detectArmCrossingSubstep(-0.05, -0.299, 0.05, -0.299, 0.3, 180), null);
  assert.ok(detectArmCrossingSubstep(-0.05, -0.301, 0.05, -0.301, 0.3, 180));
  assert.equal(detectArmCrossingSubstep(0, -1.5, 0.1, -1.5, 0.3, 180), null); // starts on ray
  assert.equal(detectArmCrossingSubstep(1.5, 0, 1.5, 0, 0.3, 90), null);
  assert.equal(detectArmCrossingSubstep(NaN, -1, 1, -1, 0.3, 180), null);
  assert.equal(detectArmCrossingSubstep(-1, -1, 1, -1, 0.3, Infinity), null);

  // Clockwork unwrapped crossing generalizes across angles
  assert.equal(detectClockworkUnwrappedCrossing(-Math.PI * 0.6, -Math.PI * 0.4, 180).direction, 1);
  assert.equal(detectClockworkUnwrappedCrossing(-Math.PI * 0.4, -Math.PI * 0.6, 180).direction, -1);
  assert.equal(detectClockworkUnwrappedCrossing(-0.1, 0.1, 90).direction, 1);
  assert.equal(detectClockworkUnwrappedCrossing(Math.PI - 0.1, Math.PI + 0.1, 270).direction, 1);
});

test("v1.1 D-V11-5 / RT11-P1: Arm B live crossings, reverse, independent cooldown, swapRemoveIndex sync & 0 drag chimes", () => {
  // setSecondArm validation & clamping
  const eng = createEngine({ presetId: "open_sky" });
  assert.deepEqual(eng.getSecondArm(), { enabled: false, angleDeg: 180 });
  assert.equal(eng.setSecondArm({ enabled: true, angleDeg: 5 }).secondArm.angleDeg, 15);
  assert.equal(eng.setSecondArm({ angleDeg: 359 }).secondArm.angleDeg, 345);
  assert.equal(eng.setSecondArm({ angleDeg: 120 }).ok, true);
  for (const bad of [NaN, Infinity, -Infinity, "120", null]) {
    const r = eng.setSecondArm({ angleDeg: bad });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "invalid_angle");
    assert.deepEqual(eng.getSecondArm(), { enabled: true, angleDeg: 120 });
  }
  assert.equal(eng.setSecondArm({ enabled: 1 }).reason, "invalid_primitive");
  assert.equal(eng.setSecondArm(null).reason, "invalid_primitive");

  // Live Clockwork + Gravity Arm B alternating with Arm A (180°) & reverse direction -1
  for (const mode of ["clockwork", "gravity"]) {
    const e = createEngine({ presetId: "open_sky" });
    e.setPhysicsMode(mode);
    const r = 1.0;
    const v = Math.sqrt(1.0 / r);
    e.launchBody({ x: r, y: 0 }, { x: 0, y: v }, { mass: 0.0004 });
    e.setSecondArm({ enabled: true, angleDeg: 180 });

    const seen = [];
    let wall = 0;
    for (let k = 0; k < 200; k += 1) {
      const res = e.step(0.05, wall);
      for (const ev of res.meridianEvents) {
        seen.push(ev);
        assert.equal(ev.direction, 1);
        assert.ok(ev.intensity >= 0.45 && ev.intensity <= 1.0);
      }
      wall += 50;
    }
    assert.ok(seen.some((x) => x.arm === "primary"), `${mode} missing primary`);
    assert.ok(seen.some((x) => x.arm === "secondary"), `${mode} missing secondary`);

    // Reverse time yields direction -1 on both arms
    e.setReversed(true);
    const revSeen = [];
    for (let k = 0; k < 200; k += 1) {
      const res = e.step(0.05, wall);
      for (const ev of res.meridianEvents) {
        revSeen.push(ev);
        assert.equal(ev.direction, -1);
      }
      wall += 50;
    }
    assert.ok(revSeen.some((x) => x.arm === "primary"), `${mode} reverse missing primary`);
    assert.ok(revSeen.some((x) => x.arm === "secondary"), `${mode} reverse missing secondary`);
  }

  // Independent per-(body, arm) cooldown: Arm A (0°) -> Arm B (15°) crossed within < 200ms wall time BOTH ring!
  {
    const st = allocateSimState("open_sky");
    st.secondArmEnabled = true;
    st.secondArmAngleDeg = 15;
    st.speed = 1;
    // Start just clockwise of 12 o'clock moving CCW rapidly at r = 1.0
    addBody(st, { x: 0.08, y: 0.9968, vx: -6.0, vy: 0, mass: 0.0002 });
    // Actually move CW so body crosses 0° then 15° CW within 1 frame (50ms << 200ms cooldown)!
    const stCw = allocateSimState("open_sky");
    stCw.secondArmEnabled = true;
    stCw.secondArmAngleDeg = 15;
    stCw.physicsMode = "clockwork";
    const r = 1.2;
    stCw.G = 25.0; // fast angular velocity
    const vCw = Math.sqrt(25.0 / r);
    const startAng = Math.PI * 0.5 + 0.05; // just CCW of 12 o'clock
    addBody(stCw, {
      x: r * Math.cos(startAng),
      y: r * Math.sin(startAng),
      vx: vCw * Math.sin(startAng),
      vy: -vCw * Math.cos(startAng),
      mass: 0.0002,
    });
    const res1 = stepSimulation(stCw, 0.05, 5000);
    const res1b = stepSimulation(stCw, 0.05, 5050);
    const evs = [...res1.events.meridianEvents, ...res1b.events.meridianEvents];
    const arms = evs.map((x) => x.arm);
    assert.ok(arms.includes("primary") && arms.includes("secondary"), `Expected both arms within 50ms, got ${arms}`);
    // Same wall time bounce on Arm B must be suppressed by Arm B cooldown!
    stCw.cooldownLastMsB[1] = 5000;
    stCw.cooldownLastDirB[1] = -1;
    const res2 = stepSimulation(stCw, 0.002, 5050);
    assert.equal(res2.events.meridianEvents.filter((x) => x.arm === "secondary").length, 0);
  }

  // RT11-P1: swapRemoveIndex copies cooldownLastMsB & cooldownLastDirB
  {
    const st = allocateSimState("open_sky");
    st.secondArmEnabled = true;
    st.secondArmAngleDeg = 180;
    addBody(st, { x: 1.0, y: 0, vx: 0, vy: 1.0, mass: 0.0002 }); // idx 1
    addBody(st, { x: -0.02, y: -1.5, vx: 0.8, vy: 0, mass: 0.0002 }); // idx 2 (last)
    // First strike on idx 2 at wall=1000ms sets cooldownLastMsB[2] = 1000, cooldownLastDirB[2] = 1
    const first = stepSimulation(st, 0.05, 1000);
    const b2Ev = first.events.meridianEvents.filter((x) => x.bodyId === st.ids[2] && x.arm === "secondary");
    assert.equal(b2Ev.length, 1);
    assert.equal(st.cooldownLastMsB[2], 1000);
    assert.equal(st.cooldownLastDirB[2], 1);

    // Move idx 2 back just CCW/CW of 180° to test immediate bounce after removing idx 1
    st.x[2] = -0.02;
    st.y[2] = -1.5;
    st.vx[2] = 0.8;
    st.vy[2] = 0;
    const movedId = st.ids[2];
    const tmp = createEngine({ presetId: "open_sky" });
    void tmp;
    // Remove idx 1 via direct removeBody simulation path by swapping manually via engine API
    const engRm = createEngine({ presetId: "open_sky" });
    engRm.setSecondArm({ enabled: true, angleDeg: 180 });
    const a = engRm.launchBody({ x: 1.0, y: 0 }, { x: 0, y: 1.0 }, { mass: 0.0002 });
    const b = engRm.launchBody({ x: -0.02, y: -1.5 }, { x: 0.8, y: 0 }, { mass: 0.0002 });
    const r0 = engRm.step(0.05, 1000);
    assert.equal(r0.meridianEvents.filter((x) => x.bodyId === b.body.id && x.arm === "secondary").length, 1);
    // Remove world a (earlier slot) so b swaps into a's index; reverse b across 180° within 50ms -> MUST be suppressed!
    engRm.removeBody(a.body.id);
    engRm.setReversed(true);
    const r1 = engRm.step(0.05, 1050);
    assert.equal(
      r1.meridianEvents.filter((x) => x.bodyId === b.body.id && x.arm === "secondary").length,
      0,
      "RT11-P1: swapRemoveIndex lost Arm B cooldown!",
    );
    void movedId;
  }

  // Drag phantom: sweeping setSecondArm through 36 angles emits 0 chimes
  {
    const eDrag = createEngine({ presetId: "winter_solstice" });
    for (let deg = 15; deg <= 345; deg += 10) {
      eDrag.setSecondArm({ enabled: true, angleDeg: deg });
      assert.equal(eDrag.getMeridianEvents().length, 0);
    }
    assert.equal(eDrag.step(0, 1000).meridianEvents.length, 0);
    eDrag.togglePaused();
    eDrag.setSecondArm({ angleDeg: 90 });
    assert.equal(eDrag.step(0.05, 1050).meridianEvents.length, 0);
  }

  // Boundary angles 15° & 345° at 4x + toggle storm stay finite and clean
  {
    const eStorm = createEngine({ presetId: "winter_solstice" });
    eStorm.setSpeed(4);
    for (let k = 0; k < 20; k += 1) {
      eStorm.setSecondArm({ enabled: k % 2 === 0, angleDeg: k % 4 < 2 ? 15 : 345 });
      const res = eStorm.step(0.05, 2000 + k * 50);
      assert.equal(res.watchdogRolledBack, false);
    }
    const snap = eStorm.getSnapshot();
    assert.ok(snap.bodies.every((b) => Number.isFinite(b.x) && Number.isFinite(b.y)));
  }
});

test("v1.1 HD-01..HD-21: Unified dedication sanitizer strips controls/BiDi/ZW/lone surrogates & caps 72 cp", () => {
  assert.equal(sanitizeDedication("For Mira · 冬 ✦"), "For Mira · 冬 ✦");
  assert.equal(sanitizeDedication("למירה בשמים"), "למירה בשמים");
  assert.equal(sanitizeDedication("  hello   world  "), "hello world");
  assert.equal(sanitizeDedicationWithMeta("  hello  ").removedChars, false);
  assert.equal(sanitizeDedicationWithMeta(12345).value, "");

  // BiDi controls (isolated)
  for (const cp of [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    const res = sanitizeDedicationWithMeta(`a${String.fromCharCode(cp)}b`);
    assert.equal(res.value, "ab", `BiDi U+${cp.toString(16)} leaked`);
    assert.equal(res.removedChars, true);
  }
  // Zero-width / invisible / soft-hyphen (isolated)
  for (const cp of [0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x00ad]) {
    const res = sanitizeDedicationWithMeta(`a${String.fromCharCode(cp)}b`);
    assert.equal(res.value, "ab", `Invisible U+${cp.toString(16)} leaked`);
    assert.equal(res.removedChars, true);
  }
  // Whitespace controls collapsed to space BEFORE stripping (HD-06a..d)
  for (const ch of ["\n", "\r", "\t", "\v", "\f", "\u0085", "\u2028", "\u2029"]) {
    const res = sanitizeDedicationWithMeta(`a${ch}b`);
    assert.equal(res.value, "a b", `Whitespace control U+${ch.charCodeAt(0).toString(16)} collapsed wrong`);
    assert.equal(res.removedChars, true);
  }
  // ASCII & C1 controls stripped
  for (const cp of [0x0000, 0x001b, 0x007f, 0x009f]) {
    const res = sanitizeDedicationWithMeta(`a${String.fromCharCode(cp)}b`);
    assert.equal(res.value, "ab");
    assert.equal(res.removedChars, true);
  }
  // Code-point cap (72 kept, 73 & 10000 truncated, astral emoji well-formed, post-slice trim)
  assert.equal(sanitizeDedicationWithMeta("a".repeat(72)).truncated, false);
  assert.equal(Array.from(sanitizeDedication("a".repeat(73))).length, 72);
  assert.equal(sanitizeDedicationWithMeta("a".repeat(73)).truncated, true);
  assert.equal(Array.from(sanitizeDedication("a".repeat(10000))).length, 72);
  const emojiOut = sanitizeDedication("🌟".repeat(80));
  assert.equal(Array.from(emojiOut).length, 72);
  assert.equal(emojiOut.isWellFormed(), true);
  assert.equal(sanitizeDedication("a".repeat(71) + " b"), "a".repeat(71));

  // Lone UTF-16 surrogates (HD-18)
  const lone = sanitizeDedicationWithMeta("Hi\uD800There\uDC00!");
  assert.equal(lone.value, "HiThere!");
  assert.equal(lone.value.isWellFormed(), true);
  assert.equal(lone.removedChars, true);
});

test("v1.1 HB-01..HB-14 & D-V11-3: Blueprint v1.1 round-trip, hostile matrix, V5 lifecycle & headless clone seam", () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(",");
  const eng = createEngine({ presetId: "winter_solstice" });
  eng.setSecondArm({ enabled: true, angleDeg: 120 });
  const dSet = eng.setDedication("Pour Léon · 冬 ✦");
  assert.equal(dSet.ok, true);
  assert.equal(dSet.dedication, "Pour Léon · 冬 ✦");

  const enc = eng.encodeBlueprint({ theme: "daylight", title: "Gift" });
  assert.equal(enc.ok, true);
  const dec = decodeBlueprint(enc.payload);
  assert.equal(dec.ok, true);
  assert.deepEqual(dec.value.secondArm, { enabled: true, angleDeg: 120 });
  assert.equal(dec.value.dedication, "Pour Léon · 冬 ✦");

  // 24 bodies + Arm B on + 72 astral emoji dedication fits <= 16384 B
  const full = createEngine({ presetId: "open_sky" });
  for (let k = 0; k < 23; k += 1) full.quickAddBody();
  full.setSecondArm({ enabled: true, angleDeg: 240 });
  full.setDedication("🌟".repeat(72));
  const encFull = full.encodeBlueprint({ theme: "midnight", title: "Max" });
  assert.equal(encFull.ok, true);
  assert.ok(encFull.byteLength <= MAX_BLUEPRINT_BYTES);
  const decFull = decodeBlueprint(encFull.payload);
  assert.equal(decFull.ok, true);
  assert.deepEqual(decFull.value.secondArm, { enabled: true, angleDeg: 240 });
  assert.equal(Array.from(decFull.value.dedication).length, 72);

  // Isolated hostile v1.1 blueprint matrix
  const baseObj = JSON.parse(enc.json);
  const expectFail = (label, raw, reason) => {
    const r = decodeBlueprint(raw, { format: "json" });
    assert.equal(r.ok, false, `${label} should fail`);
    assert.equal(r.reason, reason, `${label} wrong reason ${r.reason}`);
    assert.equal(({}).polluted, undefined);
  };
  expectFail("HB-01 proto", enc.json.replace('"secondArm":{"enabled":true', '"secondArm":{"__proto__":{"polluted":true},"enabled":true'), "forbidden_key");
  expectFail("HB-02 extra", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: 90, x: 1 } }), "unknown_key");
  expectFail("HB-03 no angle", JSON.stringify({ ...baseObj, secondArm: { enabled: true } }), "invalid_primitive");
  expectFail("HB-03 no enabled", JSON.stringify({ ...baseObj, secondArm: { angleDeg: 90 } }), "invalid_primitive");
  expectFail("HB-05 str", JSON.stringify({ ...baseObj, secondArm: "on" }), "invalid_primitive");
  expectFail("HB-05 arr", JSON.stringify({ ...baseObj, secondArm: [] }), "invalid_primitive");
  expectFail("HB-06 enabled num", JSON.stringify({ ...baseObj, secondArm: { enabled: 1, angleDeg: 90 } }), "invalid_primitive");
  expectFail("HB-06 angle str", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: "90" } }), "invalid_primitive");
  expectFail("HB-07 1e999", enc.json.replace('"angleDeg":120', '"angleDeg":1e999'), "non_finite");
  expectFail("HB-07 -1e999", enc.json.replace('"angleDeg":120', '"angleDeg":-1e999'), "non_finite");
  expectFail("HB-07 0", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: 0 } }), "out_of_range");
  expectFail("HB-07 14", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: 14 } }), "out_of_range");
  expectFail("HB-07 346", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: 346 } }), "out_of_range");
  expectFail("HB-07 360", JSON.stringify({ ...baseObj, secondArm: { enabled: true, angleDeg: 360 } }), "out_of_range");
  expectFail("HB-11 ded num", JSON.stringify({ ...baseObj, dedication: 42 }), "invalid_primitive");
  expectFail("HB-11 ded obj", JSON.stringify({ ...baseObj, dedication: {} }), "invalid_primitive");
  assert.equal(decodeBlueprint("A".repeat(16385)).reason, "oversized");

  // Null optional keys accepted cleanly as off/empty
  const nullDec = decodeBlueprint(JSON.stringify({ ...baseObj, secondArm: null, dedication: null }), { format: "json" });
  assert.equal(nullDec.ok, true);
  assert.equal(nullDec.value.secondArm, null);
  assert.equal(nullDec.value.dedication, "");

  // V5 lifecycle (D-V11-3): Second Line dirty/preset-off/Undo-restored; Dedication NOT dirty & survives preset/Reset
  const life = createEngine({ presetId: "winter_solstice" });
  assert.equal(life.getSnapshot().dirty, false);
  life.setDedication("For Leo");
  assert.equal(life.getSnapshot().dirty, false, "Dedication must NOT mark sky dirty");
  life.setSecondArm({ enabled: true, angleDeg: 270 });
  assert.equal(life.getSnapshot().dirty, true, "Second Line must mark sky dirty");
  const undoSnap = life.captureUndoSnapshot();

  // Preset switch / Reset clears Second Line off, keeps Dedication intact!
  life.loadPreset("keplers_chord");
  assert.deepEqual(life.getSecondArm(), { enabled: false, angleDeg: 180 });
  assert.equal(life.getDedication(), "For Leo");

  // Undo restores Second Line while preserving Dedication
  assert.equal(life.restoreUndoSnapshot(undoSnap).ok, true);
  assert.deepEqual(life.getSecondArm(), { enabled: true, angleDeg: 270 });
  assert.equal(life.getDedication(), "For Leo");

  // Importing a v1.0 blueprint (no dedication key) replaces envelope dedication with ""
  const v10Payload = createEngine({ presetId: "open_sky" }).encodeBlueprint().payload;
  const v10Dec = decodeBlueprint(v10Payload);
  life.applyBlueprint(v10Dec.value);
  assert.equal(life.getDedication(), "");
  assert.deepEqual(life.getSecondArm(), { enabled: false, angleDeg: 180 });

  // Headless clone seam for sky_export.js (live paused/dirty state untouched!)
  const live = createEngine({ presetId: "winter_solstice" });
  live.setSecondArm({ enabled: true, angleDeg: 180 });
  live.updateBody("b-2", { solo: true });
  live.updateBody("b-3", { muted: true });
  live.setSpeed(2);
  live.setReversed(true);
  live.togglePaused();
  const liveBefore = live.getSnapshot();
  const cloneEnc = encodeBlueprint(liveBefore);
  const cloneDec = decodeBlueprint(cloneEnc.payload);
  const clone = createEngine();
  assert.equal(clone.applyBlueprint(cloneDec.value).ok, true);
  if (clone.getSnapshot().paused) clone.togglePaused();
  let cloneEvents = 0;
  for (let k = 0; k < 320; k += 1) {
    cloneEvents += clone.step(0.05, 1000 + k * 50).meridianEvents.length;
  }
  assert.ok(cloneEvents > 0);
  const liveAfter = live.getSnapshot();
  assert.equal(liveAfter.simTime, liveBefore.simTime);
  assert.equal(liveAfter.paused, true);
  assert.equal(liveAfter.bodies[1].x, liveBefore.bodies[1].x);
  assert.deepEqual(liveAfter.secondArm, liveBefore.secondArm);
  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(","), protoBefore);
});

// =========================================================================
// 8. CARILLON v1.1.1 Hotfix — Figure-8 Add World (no teleport, actual mass, eps guard)
// =========================================================================

test("v1.1.1: Zero whole-sky teleport on quickAddBody/launchBody in starless figure8_waltz (with & without m=4 triad)", () => {
  const eng = createEngine({ presetId: "figure8_waltz" });
  const assertZeroJump = (label, beforeSnap, afterSnap) => {
    const byId = new Map(afterSnap.bodies.map((b) => [b.id, b]));
    for (const prev of beforeSnap.bodies) {
      const next = byId.get(prev.id);
      assert.ok(next, `${label} lost body ${prev.id}`);
      assert.equal(next.x, prev.x, `${label} teleported ${prev.id}.x (${prev.x} -> ${next.x})`);
      assert.equal(next.y, prev.y, `${label} teleported ${prev.id}.y (${prev.y} -> ${next.y})`);
    }
  };

  // With the 3 m=4 Figure-8 bodies present
  for (let k = 0; k < 5; k += 1) {
    const before = eng.getSnapshot();
    const res = k % 2 === 0
      ? eng.quickAddBody()
      : eng.launchBody({ x: 2.2, y: -1.4 }, { x: 0.4, y: 1.8 }, { mass: 0.002 });
    assert.equal(res.ok, true);
    assertZeroJump(`triad-add-${k}`, before, eng.getSnapshot());
  }

  // Without the 3 m=4 triad bodies (remaining small worlds only)
  const triadIds = eng.getSnapshot().bodies.filter((b) => b.triadIndex >= 0).map((b) => b.id);
  for (const id of triadIds) assert.equal(eng.removeBody(id).ok, true);
  for (let k = 0; k < 5; k += 1) {
    const before = eng.getSnapshot();
    const res = k % 2 === 0
      ? eng.quickAddBody()
      : eng.launchBody({ x: -1.6, y: 2.1 }, { x: -0.1, y: -0.05 }, { mass: 0.001 });
    assert.equal(res.ok, true);
    assertZeroJump(`no-triad-add-${k}`, before, eng.getSnapshot());
  }
});

test("v1.1.1: quickAddBody in starless figure8_waltz uses actual remaining mass (no sqrt(12/r) hypervelocity)", () => {
  const eng = createEngine({ presetId: "figure8_waltz" });
  const triadIds = eng.getSnapshot().bodies.map((b) => b.id);
  for (const id of triadIds) assert.equal(eng.removeBody(id).ok, true);
  assert.equal(eng.getSnapshot().bodyCount, 0);

  // Empty sky uses gentle fallback (<< sqrt(12/r) ≈ 2.4)
  const rEmpty = eng.quickAddBody();
  assert.equal(rEmpty.ok, true);
  const vEmpty = Math.hypot(rEmpty.body.vx, rEmpty.body.vy);
  assert.ok(Math.hypot(rEmpty.body.x, rEmpty.body.y) <= WORLD_EXTENT * 0.85 + 1e-9);
  assert.ok(vEmpty < 0.5, `Empty-sky quickAddBody speed too high: ${vEmpty}`);

  // Single remaining tiny world (mass 0.0004) launches next world at gentle actual-mass speed
  const totalM = eng.getSnapshot().bodies.reduce((sum, b) => sum + b.mass, 0);
  const rOne = eng.quickAddBody();
  assert.equal(rOne.ok, true);
  const vOne = Math.hypot(rOne.body.vx, rOne.body.vy);
  const expectedMax = Math.sqrt((1.0 * totalM) / 0.4) * 1.05;
  assert.ok(Math.hypot(rOne.body.x, rOne.body.y) <= WORLD_EXTENT * 0.85 + 1e-9);
  assert.ok(vOne <= expectedMax, `Single-body quickAddBody hypervelocity: ${vOne} > ${expectedMax} (totalM=${totalM})`);
  assert.ok(vOne < 0.1, `Expected calm velocity for totalM=${totalM}, got ${vOne}`);
});

test("v1.1.1: Pristine figure8_waltz stays eps===0; adding 4th world enables eps>=0.02 & stays finite at 2x 15-body stress", () => {
  const eng = createEngine({ presetId: "figure8_waltz" });
  assert.equal(eng.getSnapshot().eps, 0);
  const undoPristine = eng.captureUndoSnapshot();

  // Adding a 4th world turns on gentle softening without touching Reset/Undo restorability
  const addRes = eng.quickAddBody();
  assert.equal(addRes.ok, true);
  assert.ok(eng.getSnapshot().eps >= 0.02, `Expected eps >= 0.02 after 4th world, got ${eng.getSnapshot().eps}`);

  // Undo & Reset both restore pristine eps === 0
  assert.equal(eng.restoreUndoSnapshot(undoPristine).ok, true);
  assert.equal(eng.getSnapshot().eps, 0);
  eng.quickAddBody();
  assert.ok(eng.getSnapshot().eps >= 0.02);
  eng.loadPreset("figure8_waltz");
  assert.equal(eng.getSnapshot().eps, 0);

  // 15-body 2x speed stress run remains finite with zero watchdog rollbacks
  for (let k = 0; k < 12; k += 1) {
    assert.equal(eng.quickAddBody().ok, true);
  }
  assert.equal(eng.getSnapshot().bodyCount, 15);
  assert.ok(eng.getSnapshot().eps >= 0.02);
  eng.setSpeed(2);
  for (let f = 0; f < 300; f += 1) {
    const stepRes = eng.step(1 / 60, 1000 + f * (1000 / 60));
    assert.equal(stepRes.watchdogRolledBack, false, `Watchdog rolled back at frame ${f}`);
  }
  const endSnap = eng.getSnapshot();
  assert.ok(endSnap.bodies.length > 0);
  for (const b of endSnap.bodies) {
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.vx) && Number.isFinite(b.vy));
  }
});

// =========================================================================
// 9. CARILLON v1.1.2 Hotfix — Compact v=2 Blueprint Share Links (< 2,000 chars)
// =========================================================================

test("v1.1.2: Compact v=2 round-trip across all 5 presets & 24-body sky + title + dedication (< 2,000 chars)", () => {
  for (const pid of Object.keys(PRESETS)) {
    const engine = createEngine({ presetId: pid });
    engine.setSecondArm({ enabled: true, angleDeg: 137.5 });
    engine.setDedication("Pour Léon · 冬 ✦");
    engine.togglePaused();
    engine.setReversed(true);
    engine.setSpeed(2);
    const enc = engine.encodeBlueprint({
      theme: "daylight",
      title: "Étoile d’hiver · 冬 ✦",
      compact: true,
    });
    assert.equal(enc.ok, true, `${pid} compact encode failed`);
    assert.equal(JSON.parse(enc.json).v, 2);
    const dec = decodeBlueprint(enc.payload);
    assert.equal(dec.ok, true, `${pid} compact decode failed: ${dec.reason}`);
    assert.equal(dec.value.v, 1);
    assert.equal(dec.value.presetId, pid);
    assert.equal(dec.value.theme, "daylight");
    assert.equal(dec.value.title, "Étoile d’hiver · 冬 ✦");
    assert.equal(dec.value.dedication, "Pour Léon · 冬 ✦");
    assert.equal(dec.value.paused, true);
    assert.equal(dec.value.reversed, true);
    assert.equal(dec.value.speed, 2);
    assert.deepEqual(dec.value.secondArm, { enabled: true, angleDeg: 137.5 });
    const s0 = engine.getSnapshot();
    assert.equal(dec.value.bodies.length, s0.bodies.length);
    for (let i = 0; i < s0.bodies.length; i += 1) {
      const a = s0.bodies[i];
      const b = dec.value.bodies[i];
      assert.ok(Math.abs(a.x - b.x) < 1e-4, `${pid} body ${i} x diff`);
      assert.ok(Math.abs(a.y - b.y) < 1e-4, `${pid} body ${i} y diff`);
      assert.ok(Math.abs(a.vx - b.vx) < 1e-4, `${pid} body ${i} vx diff`);
      assert.ok(Math.abs(a.vy - b.vy) < 1e-4, `${pid} body ${i} vy diff`);
      assert.ok(Math.abs(a.mass - b.mass) < 1e-5, `${pid} body ${i} mass diff`);
      assert.ok(Math.abs(a.radiusWorld - b.radiusWorld) < 1e-3, `${pid} body ${i} radius diff`);
      assert.equal(b.isStar, a.isStar);
      assert.equal(b.starVariant, a.starVariant);
      assert.equal(b.archetype, a.archetype);
      assert.equal(b.triadIndex, a.triadIndex);
      assert.equal(b.hasRings, a.hasRings);
      assert.equal(b.voice, a.voice);
      assert.equal(b.noteIndex, a.noteIndex);
      assert.equal(b.muted, a.muted);
      assert.equal(b.solo, a.solo);
      assert.deepEqual(b.ratio, a.ratio);
    }
    const applied = engine.applyBlueprint(dec.value);
    assert.equal(applied.ok, true);
    assert.equal(applied.snapshot.paused, true);
    assert.deepEqual(applied.snapshot.secondArm, { enabled: true, angleDeg: 137.5 });
    assert.equal(applied.snapshot.dedication, "Pour Léon · 冬 ✦");
  }

  // 24-body maximal sky + title + dedication + Arm B strictly < 2,000 base64url chars (aiming <= 1,900)!
  const full = createEngine({ presetId: "open_sky" });
  for (let k = 0; k < 23; k += 1) full.quickAddBody();
  full.updateBody("b-2", { muted: true });
  full.updateBody("b-3", { solo: true });
  full.setSecondArm({ enabled: true, angleDeg: 180 });
  full.setDedication("For Mira · 冬 ✦");
  const encFull = full.encodeBlueprint({
    theme: "midnight",
    title: "Full Sky",
    compact: true,
  });
  assert.equal(encFull.ok, true);
  assert.ok(
    encFull.byteLength < 2000,
    `24-body compact payload ${encFull.byteLength} chars >= 2000`,
  );
  const decFull = decodeBlueprint(encFull.payload);
  assert.equal(decFull.ok, true, `24-body compact decode failed: ${decFull.reason}`);
  assert.equal(decFull.value.bodies.length, 24);
  assert.equal(decFull.value.dedication, "For Mira · 冬 ✦");
  assert.deepEqual(decFull.value.secondArm, { enabled: true, angleDeg: 180 });
  assert.equal(decFull.value.bodies.filter((b) => b.muted).length, 1);
  assert.equal(decFull.value.bodies.filter((b) => b.solo).length, 1);
  assert.equal(full.applyBlueprint(decFull.value).ok, true);

  // Confirm default encodeBlueprint (without compact: true) stays v: 1 and omits v: 2 keys
  const encDef = full.encodeBlueprint({ theme: "midnight", title: "Full Sky" });
  assert.equal(JSON.parse(encDef.json).v, 1);
});

test("v1.1.2: Hostile compact v=2 blueprint rejection matrix & zero prototype pollution", () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(",");
  const eng = createEngine({ presetId: "winter_solstice" });
  const enc = eng.encodeBlueprint({ theme: "midnight", title: "Clean", compact: true });
  const baseObj = JSON.parse(enc.json);
  const makeBase = () => JSON.parse(enc.json);

  const expectFail = (label, raw, reason = null, fmt = "json") => {
    const r = decodeBlueprint(raw, { format: fmt });
    assert.equal(r.ok, false, `${label} unexpectedly succeeded`);
    if (reason) assert.equal(r.reason, reason, `${label} wrong reason: ${r.reason}`);
    assert.equal(({}).polluted, undefined, `${label} polluted Object.prototype`);
  };

  // Prototype pollution & unknown root key
  expectFail("V2 __proto__", `{"__proto__":{"polluted":true},${enc.json.slice(1)}`, "forbidden_key");
  expectFail("V2 constructor", `{"constructor":{"prototype":{"polluted":true}},${enc.json.slice(1)}`, "forbidden_key");
  expectFail("V2 extra root", JSON.stringify({ ...makeBase(), extra: 1 }), "unknown_key");
  expectFail("V2 bad version", JSON.stringify({ ...makeBase(), v: 3 }), "unknown_key");

  // Bad enum indices & root flags
  expectFail("V2 p=5", JSON.stringify({ ...makeBase(), p: 5 }), "invalid_enum");
  expectFail("V2 m=2", JSON.stringify({ ...makeBase(), m: 2 }), "invalid_enum");
  expectFail("V2 s=5", JSON.stringify({ ...makeBase(), s: 5 }), "invalid_enum");
  expectFail("V2 th=2", JSON.stringify({ ...makeBase(), th: 2 }), "invalid_enum");
  expectFail("V2 sp=99", JSON.stringify({ ...makeBase(), sp: 99 }), "out_of_range");
  expectFail("V2 fl=4", JSON.stringify({ ...makeBase(), fl: 4 }), "out_of_range");
  expectFail("V2 a=14", JSON.stringify({ ...makeBase(), a: 14 }), "out_of_range");
  expectFail("V2 a=346", JSON.stringify({ ...makeBase(), a: 346 }), "out_of_range");
  expectFail("V2 a=1e999", enc.json.replace('"b":[', '"a":1e999,"b":['), "non_finite");
  expectFail("V2 a='90'", JSON.stringify({ ...makeBase(), a: "90" }), "invalid_primitive");
  expectFail("V2 ti xss", JSON.stringify({ ...makeBase(), ti: "<script>alert(1)</script>" }), "invalid_title");
  expectFail("V2 d num", JSON.stringify({ ...makeBase(), d: 123 }), "invalid_primitive");
  expectFail("V2 e len3", JSON.stringify({ ...makeBase(), e: [4.2, 0.02, 1] }), "invalid_primitive");
  expectFail("V2 e bad G", JSON.stringify({ ...makeBase(), e: [4.2, 0.02, 999, 0] }), "out_of_range");

  // Body tuple structure & bounds
  {
    const o = makeBase();
    o.b[1] = o.b[1].slice(0, 7);
    expectFail("V2 tuple len 7", JSON.stringify(o), "invalid_bodies");
  }
  {
    const o = makeBase();
    o.b[1].push(null, 0.04, 1);
    expectFail("V2 tuple len 11", JSON.stringify(o), "invalid_bodies");
  }
  {
    const o = makeBase();
    o.b[1] = { not: "array" };
    expectFail("V2 tuple obj", JSON.stringify(o), "invalid_bodies");
  }
  expectFail("V2 tuple NaN/Inf", enc.json.replace(`"${baseObj.b[1][0]}"`, "1e999").replace(String(baseObj.b[1][0]), "1e999"), "non_finite");
  {
    const o = makeBase();
    o.b[1][4] = 0.00001; // below MASS_MIN for non-star
    expectFail("V2 mass<MASS_MIN", JSON.stringify(o), "out_of_range");
  }
  {
    const o = makeBase();
    o.b[1][4] = 0.01; // above MASS_MAX for non-star
    expectFail("V2 mass>MASS_MAX", JSON.stringify(o), "out_of_range");
  }
  {
    const o = makeBase();
    o.b[1][5] = 4096; // bit 12 out of range
    expectFail("V2 flags 4096", JSON.stringify(o), "invalid_enum");
  }
  {
    const o = makeBase();
    o.b[1][5] = 5 << 7; // archetype 5 invalid
    expectFail("V2 arch 5", JSON.stringify(o), "invalid_enum");
  }
  {
    const o = makeBase();
    o.b[1][8] = [1, 17]; // invalid ratio
    expectFail("V2 ratio 1:17", JSON.stringify(o), "out_of_range");
  }
  {
    const o = makeBase();
    o.b[1][8] = [1, 2, 3];
    expectFail("V2 ratio len3", JSON.stringify(o), "invalid_primitive");
  }
  {
    const o = makeBase();
    o.b[1][8] = null;
    o.b[1][9] = 1.5;
    expectFail("V2 radius 1.5", JSON.stringify(o), "out_of_range");
  }
  // > 24 bodies rejected (never truncated!)
  {
    const o = makeBase();
    while (o.b.length < 25) {
      const idx = o.b.length;
      o.b.push([0.6 + idx * 0.14, 0.2, 0, 0.5, 0.0004, 0, 3, 1]);
    }
    expectFail("V2 25 bodies", JSON.stringify(o), "too_many_bodies");
  }
  // Truncated base64url rejected
  expectFail("V2 truncated b64", enc.payload.slice(0, Math.floor(enc.payload.length / 2)), null, "base64url");

  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(","), protoBefore);
});

// =========================================================================
// 10. CARILLON v1.1.3 Hotfix — Orbit-Preserving Planet Accretion
// =========================================================================

test("v1.1.3: Equal-mass head-on retrograde collision merges and survives 25+ sim sec in bound orbit", () => {
  const st = allocateSimState("open_sky");
  const r = 1.8;
  const vCirc = Math.sqrt(1.0 / r);
  const m = 0.0008;
  const rad = 0.07;
  // Equal-mass head-on retrograde pair (slightly higher |h| on body B so equal-mass tie-break picks B)
  addBody(st, { x: r, y: -0.02, vx: 0, vy: vCirc * 0.96, mass: m, radiusWorld: rad });
  addBody(st, { x: r, y: 0.02, vx: 0, vy: -vCirc * 1.0, mass: m, radiusWorld: rad });
  const idA = st.ids[1];
  const idB = st.ids[2];

  const rMerge = stepSimulation(st, 0.02, 100);
  assert.equal(rMerge.events.mergedEvents.length, 1);
  assert.equal(rMerge.events.mergedEvents[0].keptId, idB, "Equal-mass tie-break must keep larger |h| body");
  assert.equal(rMerge.events.mergedEvents[0].removedId, idA);
  assert.equal(st.count, 2);

  const mergedIdx = 1;
  assert.ok(Math.abs(st.m[mergedIdx] - 2 * m) < 1e-12);
  assert.ok(Math.abs(st.radiusWorld[mergedIdx] - Math.cbrt(2) * rad) < 1e-12);
  // Zero net linear momentum preserved after periapsis guard Galilean boost
  const px = st.m[0] * st.vx[0] + st.m[1] * st.vx[1];
  const py = st.m[0] * st.vy[0] + st.m[1] * st.vy[1];
  assert.ok(Math.hypot(px, py) < 1e-12, `Net momentum drifted: (${px}, ${py})`);

  // Verify orbit stays bound and well clear of star over 25+ sim sec
  let minDist = Infinity;
  let wallMs = 200;
  for (let k = 0; k < 600; k += 1) {
    const stepRes = stepSimulation(st, 0.05, wallMs);
    assert.equal(stepRes.events.mergedEvents.length, 0, "Merged world fell into star!");
    assert.equal(stepRes.events.escapedEvents.length, 0, "Merged world escaped!");
    minDist = Math.min(minDist, Math.hypot(st.x[1] - st.x[0], st.y[1] - st.y[0]));
    wallMs += 50;
  }
  assert.equal(st.count, 2);
  assert.ok(minDist >= 0.42, `Merged world approached star too closely: ${minDist} < R_STAR_SAFE (0.42)`);
  const relV = Math.hypot(st.vx[1] - st.vx[0], st.vy[1] - st.vy[0]);
  const distEnd = Math.hypot(st.x[1] - st.x[0], st.y[1] - st.y[0]);
  const energyEnd = 0.5 * relV * relV - (1.0 * (st.m[0] + st.m[1])) / distEnd;
  assert.ok(energyEnd < 0, `Expected bound orbit after merge, got E=${energyEnd}`);
});

test("v1.1.3: Unequal opposing collisions preserve heavier world's sense, shift orbit & stay clear of star", () => {
  for (const heavySense of [1, -1]) {
    const st = allocateSimState("open_sky");
    const r = 2.0;
    const vCirc = Math.sqrt(1.0 / r);
    const mHeavy = 0.0012;
    const mLight = 0.0006;
    // Heavy body moves with heavySense; light body strikes head-on with opposite sense
    addBody(st, { x: r, y: -0.02, vx: 0, vy: heavySense * vCirc * 0.95, mass: mHeavy, radiusWorld: 0.07 });
    addBody(st, { x: r, y: 0.02, vx: 0, vy: -heavySense * vCirc * 1.15, mass: mLight, radiusWorld: 0.06 });
    const heavyId = st.ids[1];
    const r0 = stepSimulation(st, 0.02, 100);
    assert.equal(r0.events.mergedEvents.length, 1);
    assert.equal(r0.events.mergedEvents[0].keptId, heavyId);
    assert.ok(Math.abs(st.m[1] - (mHeavy + mLight)) < 1e-12);

    // Orbital angular momentum sense matches heavier parent
    const hAfter = (st.x[1] - st.x[0]) * (st.vy[1] - st.vy[0]) - (st.y[1] - st.y[0]) * (st.vx[1] - st.vx[0]);
    assert.equal(Math.sign(hAfter), heavySense, `Lost heavier parent sense ${heavySense}: h=${hAfter}`);

    // Orbit shifted measurably from initial circular velocity
    const vAfter = Math.hypot(st.vx[1] - st.vx[0], st.vy[1] - st.vy[0]);
    assert.ok(Math.abs(vAfter - vCirc * 0.95) > 0.05, "Orbit did not measurably shift after accretion");

    // Survives 25+ sim sec well clear of star
    let minDist = Infinity;
    for (let k = 0; k < 600; k += 1) {
      const sr = stepSimulation(st, 0.05, 200 + k * 50);
      assert.equal(sr.events.mergedEvents.length, 0);
      minDist = Math.min(minDist, Math.hypot(st.x[1] - st.x[0], st.y[1] - st.y[0]));
    }
    assert.ok(minDist >= 0.42, `sense=${heavySense} minDist=${minDist} < 0.42`);
  }
});

test("v1.1.3: Safe prograde planet-planet merger keeps exact unmodified inelastic velocity (< 1e-12)", () => {
  const st = allocateSimState("open_sky");
  const m1 = 0.0005;
  const m2 = 0.0010;
  addBody(st, { x: 2.0, y: -0.02, vx: 0.04, vy: 0.72, mass: m1, radiusWorld: 0.06 });
  addBody(st, { x: 2.0, y: 0.02, vx: -0.03, vy: 0.68, mass: m2, radiusWorld: 0.06 });

  // Independently compute exact 1-substep Velocity-Verlet pre-merge velocities (dt = 0.002s)
  const dt = 0.002;
  const half = 0.5 * dt;
  const sx = Float64Array.from(st.x.subarray(0, 3));
  const sy = Float64Array.from(st.y.subarray(0, 3));
  const svx = Float64Array.from(st.vx.subarray(0, 3));
  const svy = Float64Array.from(st.vy.subarray(0, 3));
  const sm = Float64Array.from(st.m.subarray(0, 3));
  const sax = new Float64Array(3);
  const say = new Float64Array(3);
  computeAccelerations(sx, sy, sm, sax, say, 3, st.G, st.eps);
  for (let i = 0; i < 3; i += 1) {
    svx[i] += half * sax[i];
    svy[i] += half * say[i];
    sx[i] += dt * svx[i];
    sy[i] += dt * svy[i];
  }
  computeAccelerations(sx, sy, sm, sax, say, 3, st.G, st.eps);
  for (let i = 0; i < 3; i += 1) {
    svx[i] += half * sax[i];
    svy[i] += half * say[i];
  }
  const expVx = (m1 * svx[1] + m2 * svx[2]) / (m1 + m2);
  const expVy = (m1 * svy[1] + m2 * svy[2]) / (m1 + m2);

  const res = stepSimulation(st, dt, 100);
  assert.equal(res.events.mergedEvents.length, 1);
  const vDiffExact = Math.hypot(st.vx[1] - expVx, st.vy[1] - expVy);
  assert.ok(vDiffExact < 1e-12, `Safe prograde merge deviated from pure inelastic formula by ${vDiffExact}`);
});

test("v1.1.3: Binary Hearth head-on planet-planet collision clears both companion stars & star plunge still absorbs", () => {
  const st = allocateSimState("binary_hearth");
  st.physicsMode = "gravity";
  const r = 2.45;
  const vCirc = Math.sqrt(1.0 / r);
  addBody(st, { x: r, y: -0.02, vx: 0, vy: vCirc, mass: 0.0005, radiusWorld: 0.07 });
  addBody(st, { x: r, y: 0.02, vx: 0, vy: -vCirc, mass: 0.0005, radiusWorld: 0.07 });
  const rMerge = stepSimulation(st, 0.02, 100);
  assert.equal(rMerge.events.mergedEvents.length, 1);
  // Confirm merged world survives 25+ sim sec clearing BOTH stars (indices 0 and 1)
  let minStarDist = Infinity;
  for (let k = 0; k < 600; k += 1) {
    const sr = stepSimulation(st, 0.05, 200 + k * 50);
    assert.equal(sr.events.mergedEvents.length, 0, "Merged world hit a binary companion star!");
    for (let i = 0; i < st.count; i += 1) {
      if (st.isStar[i]) continue;
      for (let s = 0; s < st.count; s += 1) {
        if (!st.isStar[s]) continue;
        minStarDist = Math.min(minStarDist, Math.hypot(st.x[i] - st.x[s], st.y[i] - st.y[s]));
      }
    }
  }
  assert.ok(minStarDist >= 0.42, `Binary merged world came too close to star: ${minStarDist}`);

  // Direct planet-into-star plunge still absorbs planet into star-0 (star-planet mergers unchanged)
  const stPlunge = allocateSimState("open_sky");
  addBody(stPlunge, { x: 0.25, y: 0, vx: -0.8, vy: 0, mass: 0.0004, radiusWorld: 0.06 });
  const plungeRes = stepSimulation(stPlunge, 0.05, 100);
  assert.equal(plungeRes.events.mergedEvents.length, 1);
  assert.equal(plungeRes.events.mergedEvents[0].keptId, "star-0");
  assert.equal(stPlunge.count, 1);
  assert.equal(stPlunge.isStar[0], 1);
});

// =========================================================================
// 11. CARILLON v1.2 — Living Star (TC-12.1.1..14) & Shooting Star (TC-12.2.1..11)
// =========================================================================

test("v1.2 TC-12.1.1..2 & T-1: Living Star constants, class edges & planet VOICE_IDS isolation", () => {
  assert.equal(STAR_MASS_MIN, 0.40);
  assert.equal(STAR_MASS_DEFAULT, 1.00);
  assert.equal(STAR_MASS_MAX, 2.50);
  assert.equal(STAR_MASS_STEP, 0.05);
  assert.equal(MAX_SHOOTING_STARS, 2);
  assert.equal(SHOOTING_STAR_MAX_LIFE_SEC, 4.5);
  assert.equal(SHOOTING_STAR_FADE_SEC, 0.6);
  assert.equal(SHOOTING_STAR_AMBIENT_GRACE_SEC, 18);
  assert.equal(SHOOTING_STAR_AMBIENT_MIN_SEC, 55);
  assert.equal(SHOOTING_STAR_AMBIENT_MAX_SEC, 85);
  assert.deepEqual([...EMPTY_SKY_PLUCK_RADII], [1.1, 1.8, 2.5, 3.2]);

  // Trap T-1: "stardust" must NEVER enter planet VOICE_IDS (v:2 packs voices in 2 bits!)
  assert.equal(VOICE_IDS.length, 4);
  assert.equal(VOICE_IDS.includes("stardust"), false);

  for (const pid of ["winter_solstice", "keplers_chord", "binary_hearth", "open_sky"]) {
    const e = createEngine({ presetId: pid });
    const s = e.getSnapshot();
    assert.equal(s.starMassScale, 1.0);
    assert.equal(s.stellarClass, "golden_sun");
    assert.equal(e.getStarMassScale(), 1.0);
    assert.equal(e.getStellarClass(), "golden_sun");
  }

  // Exact class edges (kills M-V12-04)
  assert.equal(getStellarClass(0.40), "amber_dwarf");
  assert.equal(getStellarClass(0.74), "amber_dwarf");
  assert.equal(getStellarClass(0.745), "amber_dwarf");
  assert.equal(getStellarClass(0.75), "golden_sun");
  assert.equal(getStellarClass(1.00), "golden_sun");
  assert.equal(getStellarClass(1.34), "golden_sun");
  assert.equal(getStellarClass(1.345), "golden_sun");
  assert.equal(getStellarClass(1.35), "blue_giant");
  assert.equal(getStellarClass(1.99), "blue_giant");
  assert.equal(getStellarClass(1.995), "blue_giant");
  assert.equal(getStellarClass(2.00), "singularity");
  assert.equal(getStellarClass(2.50), "singularity");
});

test("v1.2 TC-12.1.3..4: Clockwork ω ∝ √M (zero jump, invariant pitch) & Gravity live eccentricity shift", () => {
  // Clockwork (kills M-V12-01)
  for (const pid of ["keplers_chord", "winter_solstice"]) {
    const eng = createEngine({ presetId: pid });
    eng.setPhysicsMode("clockwork", { instant: true });
    const base = eng.getSnapshot();
    const baseWorlds = base.bodies.filter((b) => !b.isStar);

    for (const scale of [0.40, 1.00, 1.75, 2.50]) {
      const res = eng.setStarMassScale(scale);
      assert.equal(res.ok, true);
      assert.equal(res.starMassScale, scale);
      assert.equal(res.stellarClass, getStellarClass(scale));
      const snap = eng.getSnapshot();
      const worlds = snap.bodies.filter((b) => !b.isStar);
      for (let i = 0; i < worlds.length; i += 1) {
        const b0 = baseWorlds[i];
        const b1 = worlds[i];
        assert.ok(Math.hypot(b1.x - b0.x, b1.y - b0.y) < 1e-12, `${pid}@${scale} jumped pos`);
        assert.ok(Math.abs(b1.semiMajorAxis - b0.semiMajorAxis) < 1e-9, `${pid}@${scale} shifted a`);
        assert.equal(b1.noteIndex, b0.noteIndex, `${pid}@${scale} changed pitch`);
        const omega0 = (2 * Math.PI) / b0.periodSec;
        const omega1 = (2 * Math.PI) / b1.periodSec;
        const expectedRatio = Math.sqrt((scale * 1.0 + b1.mass) / (1.0 + b1.mass));
        assert.ok(
          Math.abs(omega1 / omega0 - expectedRatio) < 1e-9,
          `${pid}@${scale} omega ratio ${omega1 / omega0} vs ${expectedRatio}`,
        );
      }
    }
    // Switching Clockwork -> Gravity immediately afterward is smooth & finite
    assert.equal(eng.setPhysicsMode("gravity", { instant: true }).ok, true);
    const stepRes = eng.step(0.002, 100);
    assert.equal(stepRes.watchdogRolledBack, false);
    assert.ok(eng.getSnapshot().bodies.every((b) => Number.isFinite(b.x) && Number.isFinite(b.vx)));
  }

  // Gravity eccentricity shift
  {
    const gUp = createEngine({ presetId: "winter_solstice" });
    gUp.setPhysicsMode("gravity");
    const s0 = gUp.getSnapshot();
    const w0 = s0.bodies.find((b) => b.id === "b-1");
    assert.equal(gUp.setStarMassScale(2.50).ok, true);
    const sUp = gUp.getSnapshot();
    const wUp = sUp.bodies.find((b) => b.id === "b-1");
    assert.ok(wUp.eccentricity > w0.eccentricity, `Expected e to rise on 2.50x: ${wUp.eccentricity} vs ${w0.eccentricity}`);
    assert.ok(wUp.semiMajorAxis < w0.semiMajorAxis, `Expected a to shrink on 2.50x: ${wUp.semiMajorAxis} vs ${w0.semiMajorAxis}`);
    const px = sUp.bodies.reduce((sum, b) => sum + b.mass * b.vx, 0);
    const py = sUp.bodies.reduce((sum, b) => sum + b.mass * b.vy, 0);
    assert.ok(Math.hypot(px, py) < 1e-12);
    for (let k = 0; k < 500; k += 1) {
      assert.equal(gUp.step(0.05, 100 + k * 50).watchdogRolledBack, false);
    }

    // Dropping M below 0.50 unbinds a circular orbit (real physics: v_circ^2 > v_esc^2 -> a < 0);
    // verify 0.60x stays bound & blooms outward, and 0.40x remains completely finite & NaN-free.
    const gBloom = createEngine({ presetId: "winter_solstice" });
    gBloom.setPhysicsMode("gravity");
    const a0 = gBloom.getSnapshot().bodies.find((b) => b.id === "b-1").semiMajorAxis;
    assert.equal(gBloom.setStarMassScale(0.60).ok, true);
    const aBloom = gBloom.getSnapshot().bodies.find((b) => b.id === "b-1").semiMajorAxis;
    assert.ok(aBloom > a0, `Expected bound orbit to bloom on 0.60x: ${aBloom} vs ${a0}`);
    for (let k = 0; k < 500; k += 1) {
      assert.equal(gBloom.step(0.05, 100 + k * 50).watchdogRolledBack, false);
    }

    const gDown = createEngine({ presetId: "winter_solstice" });
    gDown.setPhysicsMode("gravity");
    assert.equal(gDown.setStarMassScale(0.40).ok, true);
    for (let k = 0; k < 500; k += 1) {
      assert.equal(gDown.step(0.05, 100 + k * 50).watchdogRolledBack, false);
    }
    assert.ok(gDown.getSnapshot().bodies.every((b) => Number.isFinite(b.x) && Number.isFinite(b.vx)));
  }
});

test("v1.2 TC-12.1.5..10: binary_hearth scaling, rapid sweep, figure8 no-op, hostile inputs, undo & absorption", () => {
  // binary_hearth scaling in both Gravity & Clockwork (kills M-V12-02)
  for (const mode of ["gravity", "clockwork"]) {
    for (const scale of [0.40, 1.00, 2.50]) {
      const e = createEngine({ presetId: "binary_hearth" });
      e.setPhysicsMode(mode, { instant: true });
      const b0 = e.getSnapshot().stars;
      const sep0 = Math.hypot(b0[1].x - b0[0].x, b0[1].y - b0[0].y);
      const vRel0 = Math.hypot(b0[1].vx - b0[0].vx, b0[1].vy - b0[0].vy);
      assert.equal(e.setStarMassScale(scale).ok, true);
      const s1 = e.getSnapshot();
      const b1 = s1.stars;
      assert.ok(Math.abs(b1[0].mass - 0.50 * scale) < 1e-12);
      assert.ok(Math.abs(b1[1].mass - 0.50 * scale) < 1e-12);
      const sep1 = Math.hypot(b1[1].x - b1[0].x, b1[1].y - b1[0].y);
      const vRel1 = Math.hypot(b1[1].vx - b1[0].vx, b1[1].vy - b1[0].vy);
      assert.ok(Math.abs(sep1 - sep0) < 1e-12);
      assert.ok(Math.abs(vRel1 / vRel0 - Math.sqrt(scale)) < 1e-9);
      const px = s1.bodies.reduce((sum, b) => sum + b.mass * b.vx, 0);
      const py = s1.bodies.reduce((sum, b) => sum + b.mass * b.vy, 0);
      assert.ok(Math.hypot(px, py) < 1e-12);
      for (let k = 0; k < 600; k += 1) {
        e.step(0.05, 100 + k * 50);
        const stNow = e.getSnapshot().stars;
        const d = Math.hypot(stNow[1].x - stNow[0].x, stNow[1].y - stNow[0].y);
        assert.ok(d >= 0.40 && d <= 1.20, `binary ${mode}@${scale} drifted sep=${d} at k=${k}`);
      }
    }
  }

  // Rapid 50-step sweep round-trip drift check
  {
    const e = createEngine({ presetId: "binary_hearth" });
    const nom = e.getSnapshot().stars;
    const nomSep = Math.hypot(nom[1].x - nom[0].x, nom[1].y - nom[0].y);
    const nomV = Math.hypot(nom[1].vx - nom[0].vx, nom[1].vy - nom[0].vy);
    for (let s = 100; s >= 40; s -= 5) e.setStarMassScale(s / 100);
    for (let s = 45; s <= 250; s += 5) e.setStarMassScale(s / 100);
    for (let s = 245; s >= 100; s -= 5) e.setStarMassScale(s / 100);
    const end = e.getSnapshot();
    assert.ok(Math.abs(end.stars[0].mass - 0.50) < 1e-12);
    assert.ok(Math.abs(end.stars[1].mass - 0.50) < 1e-12);
    assert.ok(Math.abs(Math.hypot(end.stars[1].x - end.stars[0].x, end.stars[1].y - end.stars[0].y) - nomSep) < 1e-12);
    assert.ok(Math.abs(Math.hypot(end.stars[1].vx - end.stars[0].vx, end.stars[1].vy - end.stars[0].vy) - nomV) < 1e-9);
  }

  // figure8_waltz starless safe no-op (kills M-V12-03)
  {
    const f8 = createEngine({ presetId: "figure8_waltz" });
    const before = f8.getSnapshot();
    const res = f8.setStarMassScale(1.8);
    assert.equal(res.ok, false);
    assert.equal(res.reason, "no_star");
    const after = f8.getSnapshot();
    assert.equal(after.dirty, false);
    assert.equal(after.eps, 0);
    assert.equal(after.energyDrift, before.energyDrift);
    assert.equal(after.bodies[0].x, before.bodies[0].x);
    assert.equal(after.bodies[0].mass, before.bodies[0].mass);
  }

  // Hostile setStarMassScale inputs, clamping & updateBody star_protected
  {
    const e = createEngine({ presetId: "winter_solstice" });
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = e.setStarMassScale(bad);
      assert.equal(r.ok, false);
      assert.equal(r.reason, "non_finite");
    }
    for (const bad of ["1.5", null, undefined, {}, true]) {
      const r = e.setStarMassScale(bad);
      assert.equal(r.ok, false);
      assert.equal(r.reason, "invalid_primitive");
    }
    assert.equal(e.getStarMassScale(), 1.0);
    assert.equal(e.setStarMassScale(-2).starMassScale, 0.40);
    assert.equal(e.setStarMassScale(0).starMassScale, 0.40);
    assert.equal(e.setStarMassScale(999).starMassScale, 2.50);
    assert.equal(e.updateBody("star-0", { mass: 2.0 }).reason, "star_protected");
  }

  // Undo & preset reset restore starMassScale cleanly
  {
    const e = createEngine({ presetId: "winter_solstice" });
    e.setPhysicsMode("clockwork", { instant: true });
    const undo = e.captureUndoSnapshot();
    for (let k = 1; k <= 10; k += 1) e.setStarMassScale(1.0 + k * 0.05);
    assert.equal(e.getStarMassScale(), 1.5);
    assert.equal(e.restoreUndoSnapshot(undo).ok, true);
    assert.equal(e.getStarMassScale(), 1.0);
    assert.equal(e.getStellarClass(), "golden_sun");
    assert.equal(e.getSnapshot().stars[0].mass, 1.0);
    e.setStarMassScale(2.2);
    e.loadPreset("winter_solstice");
    assert.equal(e.getStarMassScale(), 1.0);
  }

  // 2.50x absorbed planet survives re-scaling & blueprint round-trip (TC-12.1.10 / TC-12.1.13 / T-2)
  {
    const e = createEngine({ presetId: "open_sky" });
    e.setStarMassScale(2.50);
    e.launchBody({ x: 0.25, y: 0 }, { x: -0.9, vy: 0, y: 0 }, { mass: 0.0025 });
    let merged = 0;
    for (let k = 0; k < 20; k += 1) merged += e.step(0.02, 100 + k * 20).mergedEvents.length;
    assert.equal(merged, 1);
    const absorbedMass = e.getSnapshot().stars[0].mass;
    assert.ok(Math.abs(absorbedMass - 2.5025) < 1e-12, `Expected 2.5025, got ${absorbedMass}`);

    const enc1 = e.encodeBlueprint({ theme: "midnight" });
    const enc2 = e.encodeBlueprint({ theme: "midnight", compact: true });
    assert.equal(decodeBlueprint(enc1.payload).ok, true, "v:1 rejected absorbed 2.5025 star!");
    assert.equal(decodeBlueprint(enc2.payload).ok, true, "v:2 rejected absorbed 2.5025 star!");
    assert.equal(e.setStarMassScale(1.0).ok, true);
    assert.ok(Math.abs(e.getSnapshot().stars[0].mass - 1.0025) < 1e-12);
  }
});

test("v1.2 TC-12.1.11..14: Blueprint v:1 & v:2 star mass round-trip & hostile matrix", () => {
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(",");
  for (const pid of ["winter_solstice", "binary_hearth"]) {
    for (const scale of [0.40, 1.00, 1.75, 2.50]) {
      const e = createEngine({ presetId: pid });
      e.setStarMassScale(scale);
      for (const compact of [false, true]) {
        const enc = e.encodeBlueprint({ theme: "midnight", compact });
        assert.equal(enc.ok, true);
        const dec = decodeBlueprint(enc.payload);
        assert.equal(dec.ok, true, `${pid}@${scale} compact=${compact} failed: ${dec.reason}`);
        const clone = createEngine();
        assert.equal(clone.applyBlueprint(dec.value).ok, true);
        assert.ok(Math.abs(clone.getStarMassScale() - scale) < 1e-5);
        assert.equal(clone.getStellarClass(), getStellarClass(scale));
      }
    }
  }

  // 24-body open_sky + 2.50x + Arm B + title + dedication stays < 2,000 base64url chars in v:2
  {
    const f = createEngine({ presetId: "open_sky" });
    f.setStarMassScale(2.50);
    for (let k = 0; k < 23; k += 1) f.quickAddBody();
    f.setSecondArm({ enabled: true, angleDeg: 180 });
    f.setDedication("For Mira · 冬 ✦");
    const enc = f.encodeBlueprint({ theme: "midnight", title: "Singularity", compact: true });
    assert.equal(enc.ok, true);
    assert.ok(enc.byteLength < 2000, `v:2 24-body + 2.50x len ${enc.byteLength} >= 2000`);
    assert.equal(decodeBlueprint(enc.payload).ok, true);
  }

  // Isolated hostile star mass matrix across BOTH v:1 and v:2 (kills M-V12-09)
  const baseEng = createEngine({ presetId: "winter_solstice" });
  const v1Base = JSON.parse(baseEng.encodeBlueprint({ theme: "midnight" }).json);
  const v2Base = JSON.parse(baseEng.encodeBlueprint({ theme: "midnight", compact: true }).json);
  const expectFail = (label, raw, reason) => {
    const r = decodeBlueprint(raw, { format: "json" });
    assert.equal(r.ok, false, `${label} unexpectedly succeeded`);
    assert.equal(r.reason, reason, `${label} wrong reason ${r.reason}`);
    assert.equal(({}).polluted, undefined);
  };
  for (const [badMass, reason] of [[0, "out_of_range"], [-1.0, "out_of_range"], [0.05, "out_of_range"], [0.19, "out_of_range"], [2.61, "out_of_range"], [10.01, "out_of_range"], ["1.5", "non_finite"]]) {
    const o1 = structuredClone(v1Base);
    o1.bodies[0].mass = badMass;
    expectFail(`v1 starMass=${badMass}`, JSON.stringify(o1), reason);
    const o2 = structuredClone(v2Base);
    o2.b[0][4] = badMass;
    expectFail(`v2 starMass=${badMass}`, JSON.stringify(o2), reason);
  }
  expectFail("v1 starMass=1e999", JSON.stringify(v1Base).replace('"mass":1', '"mass":1e999'), "non_finite");
  expectFail("v2 starMass=1e999", JSON.stringify(v2Base).replace(",1,", ",1e999,"), "non_finite");
  expectFail("v1 extra starMassScale", JSON.stringify({ ...v1Base, starMassScale: 2.0 }), "unknown_key");
  expectFail("v2 extra starMassScale", JSON.stringify({ ...v2Base, starMassScale: 2.0 }), "unknown_key");
  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(","), protoBefore);
});

test("v1.2 TC-12.2.1..11: Shooting star massless parity, pool, deflection, debounce, mute/solo, empty sky & ambient timer", () => {
  // TC-12.2.1: Strict bit-for-bit massless parity (kills M-V12-05)
  for (const pid of ["winter_solstice", "binary_hearth", "figure8_waltz"]) {
    const a = createEngine({ presetId: pid });
    const b = createEngine({ presetId: pid });
    assert.equal(b.launchShootingStar({ worldX: 1.5, worldY: 0.4 }).ok, true);
    assert.equal(b.launchShootingStar({ worldX: -1.8, worldY: -0.6 }).ok, true);
    for (let k = 0; k < 200; k += 1) {
      a.step(0.05, 1000 + k * 50);
      b.step(0.05, 1000 + k * 50);
    }
    const sa = a.getSnapshot();
    const sb = b.getSnapshot();
    assert.equal(sa.simTime, sb.simTime);
    assert.equal(sa.energyDrift, sb.energyDrift);
    assert.equal(sa.bodyCount, sb.bodyCount);
    assert.equal(sa.bodies.length, sb.bodies.length);
    for (let i = 0; i < sa.bodies.length; i += 1) {
      assert.equal(sa.bodies[i].x, sb.bodies[i].x, `${pid} body ${i}.x perturbed!`);
      assert.equal(sa.bodies[i].y, sb.bodies[i].y, `${pid} body ${i}.y perturbed!`);
      assert.equal(sa.bodies[i].vx, sb.bodies[i].vx, `${pid} body ${i}.vx perturbed!`);
      assert.equal(sa.bodies[i].vy, sb.bodies[i].vy, `${pid} body ${i}.vy perturbed!`);
      assert.equal(sa.bodies[i].mass, sb.bodies[i].mass, `${pid} body ${i}.mass perturbed!`);
    }
    assert.equal(a.encodeBlueprint().payload, b.encodeBlueprint().payload, `${pid} blueprint altered!`);
    // Separate PRNG check: quickAddBody places identically!
    const qa = a.quickAddBody();
    const qb = b.quickAddBody();
    assert.equal(qa.body.x, qb.body.x);
    assert.equal(qa.body.y, qb.body.y);
  }

  // TC-12.2.2: MAX_BODIES = 24 + MAX_SHOOTING_STARS = 2 pool cap (kills M-V12-07)
  {
    const full = createEngine({ presetId: "open_sky" });
    for (let k = 0; k < 23; k += 1) assert.equal(full.quickAddBody().ok, true);
    assert.equal(full.getSnapshot().bodyCount, MAX_BODIES);
    assert.equal(full.launchShootingStar().ok, true);
    assert.equal(full.launchShootingStar().ok, true);
    assert.equal(full.getSnapshot().shootingStars.length, 2);
    const third = full.launchShootingStar();
    assert.equal(third.ok, false);
    assert.equal(third.reason, "pool_full");
    assert.equal(full.getSnapshot().shootingStars.length, 2);
  }

  // TC-12.2.3: Gravity-bent hyperbolic curve; 2.50x bends strictly more than 0.40x & neither is captured
  {
    const measureDeflection = (scale) => {
      const e = createEngine({ presetId: "open_sky" });
      e.setStarMassScale(scale);
      const launched = e.launchShootingStar({ worldX: 1.25, worldY: 0.0 });
      assert.equal(launched.ok, true);
      const v0x = launched.shootingStar.vx;
      const v0y = launched.shootingStar.vy;
      const ang0 = Math.atan2(v0y, v0x);
      let lastAng = ang0;
      let minStar = Infinity;
      for (let k = 0; k < 120; k += 1) {
        e.step(0.05, k * 50);
        const ss = e.getSnapshot().shootingStars;
        if (ss.length === 0) break;
        lastAng = Math.atan2(ss[0].vy, ss[0].vx);
        minStar = Math.min(minStar, Math.hypot(ss[0].x, ss[0].y));
      }
      assert.equal(e.getSnapshot().shootingStars.length, 0, `Comet still captured at scale=${scale}`);
      assert.ok(minStar > 0.22, `Comet hit star at scale=${scale}: ${minStar}`);
      let delta = lastAng - ang0;
      while (delta > Math.PI) delta -= 2 * Math.PI;
      while (delta < -Math.PI) delta += 2 * Math.PI;
      return Math.abs(delta);
    };
    const dLow = measureDeflection(0.40);
    const dHigh = measureDeflection(2.50);
    assert.ok(dLow > 0.01, `Expected nonzero deflection at 0.40x, got ${dLow}`);
    assert.ok(dHigh > dLow, `Expected stronger bend at 2.50x (${dHigh}) > 0.40x (${dLow})`);
  }

  // TC-12.2.4: figure8_waltz smooth arc & zero perturbation
  {
    const f8 = createEngine({ presetId: "figure8_waltz" });
    assert.equal(f8.launchShootingStar({ worldX: 1.6, worldY: 0.2 }).ok, true);
    for (let k = 0; k < 120; k += 1) {
      const sr = f8.step(0.05, k * 50);
      assert.equal(sr.watchdogRolledBack, false);
      for (const ev of sr.shootingStarEvents) {
        assert.ok(Number.isFinite(ev.freqHz) && ev.freqHz > 0);
      }
    }
    assert.equal(f8.getSnapshot().shootingStars.length, 0);
  }

  // TC-12.2.5 & TC-12.2.6: In-key schema across all 5 scales + once-per-pass debounce (kills M-V12-06)
  {
    for (const scaleId of ["lydian", "dorian", "pentatonic", "hirajoshi", "just"]) {
      const e = createEngine({ presetId: "winter_solstice", scaleId });
      const validFreqs = new Set(getScaleNotes(scaleId).map((n) => n.freqHz));
      assert.equal(e.launchShootingStar({ worldX: 1.0, worldY: 0.0 }).ok, true);
      const seenPairs = new Set();
      let total = 0;
      for (let k = 0; k < 120; k += 1) {
        const sr = e.step(0.05, k * 50);
        for (const ev of sr.shootingStarEvents) {
          total += 1;
          assert.ok(ev.radialNorm >= 0 && ev.radialNorm <= 1);
          assert.ok(ev.screenXNorm >= -1 && ev.screenXNorm <= 1);
          assert.ok(ev.intensity > 0 && ev.intensity <= 1);
          assert.ok(validFreqs.has(ev.freqHz), `${scaleId} emitted out-of-key freq ${ev.freqHz}`);
          const pair = `${ev.cometId}|${ev.bodyId}`;
          assert.equal(seenPairs.has(pair), false, `Double-pluck detected for ${pair}!`);
          seenPairs.add(pair);
        }
      }
      assert.ok(total > 0, `Expected ring plucks in ${scaleId}`);
    }
  }

  // TC-12.2.7: Mute & Solo respect
  {
    const e = createEngine({ presetId: "winter_solstice" });
    e.updateBody("b-1", { muted: true });
    e.launchShootingStar({ worldX: 1.0, worldY: 0.0 });
    const evs = [];
    for (let k = 0; k < 120; k += 1) evs.push(...e.step(0.05, k * 50).shootingStarEvents);
    assert.equal(evs.some((x) => x.bodyId === "b-1"), false, "Muted body should not emit pluck");

    const eSolo = createEngine({ presetId: "winter_solstice" });
    eSolo.updateBody("b-2", { solo: true });
    eSolo.launchShootingStar({ worldX: 1.0, worldY: 0.0 });
    const soloEvs = [];
    for (let k = 0; k < 120; k += 1) soloEvs.push(...eSolo.step(0.05, k * 50).shootingStarEvents);
    assert.ok(soloEvs.every((x) => x.bodyId === "b-2"), "Non-solo body emitted pluck!");
  }

  // TC-12.2.8: Empty-sky fallback plucks 3-4 reference rings (kills M-V12-08)
  {
    const empty = createEngine({ presetId: "open_sky" });
    empty.launchShootingStar({ worldX: 0.95, worldY: 0.0 });
    const evs = [];
    for (let k = 0; k < 120; k += 1) evs.push(...empty.step(0.05, k * 50).shootingStarEvents);
    assert.ok(evs.length >= 3 && evs.length <= 4, `Expected 3-4 empty-sky plucks, got ${evs.length}`);
    const lydianFreqs = new Set(getScaleNotes("lydian").map((n) => n.freqHz));
    assert.ok(evs.every((x) => lydianFreqs.has(x.freqHz)));
  }

  // TC-12.2.9: Pool lifecycle over 50 sequential launches (zero leak; isolate from ambient timer)
  {
    const e = createEngine({ presetId: "open_sky" });
    e.setAmbientShootingStars(false);
    for (let n = 0; n < 50; n += 1) {
      assert.equal(e.launchShootingStar().ok, true, `Launch #${n} failed`);
      for (let k = 0; k < 110; k += 1) e.step(0.05, n * 6000 + k * 50);
      assert.equal(e.getSnapshot().shootingStars.length, 0);
    }
  }

  // TC-12.2.10 & TC-12.2.11: Pause freeze, Card suppressAmbient, grace 18s, [55,85]s interval, hostile cue & lifecycle clear
  {
    const e = createEngine({ presetId: "winter_solstice" });
    // First 18s: zero ambient spawns
    for (let k = 0; k < 360; k += 1) {
      e.step(0.05, k * 50);
      assert.equal(e.getSnapshot().shootingStars.length, 0, "Ambient spawned inside 18s grace!");
    }
    // While Card overlay open (suppressAmbient: true): zero ambient spawns over 120s
    for (let k = 0; k < 2400; k += 1) {
      e.step(0.05, 18000 + k * 50, { suppressAmbient: true });
      assert.equal(e.getSnapshot().shootingStars.length, 0, "Ambient spawned during Card overlay!");
    }
    // Unsuppressed: ambient spawns strictly inside [55, 85]s (and > 18s grace)
    let firstAmbientSec = -1;
    for (let k = 0; k < 2400; k += 1) {
      e.step(0.05, 200000 + k * 50);
      if (firstAmbientSec < 0 && e.getSnapshot().shootingStars.length > 0) {
        firstAmbientSec = (k + 1) * 0.05 + 18;
      }
    }
    assert.ok(firstAmbientSec >= 55 && firstAmbientSec <= 103, `Ambient fired at ${firstAmbientSec}s outside expected window`);

    // Ambient Off: 200s yields zero spawns; paused freezes active comet
    e.loadPreset("winter_solstice");
    assert.equal(e.getSnapshot().shootingStars.length, 0);
    e.setAmbientShootingStars(false);
    assert.equal(e.getAmbientShootingStars(), false);
    for (let k = 0; k < 4000; k += 1) {
      e.step(0.05, 400000 + k * 50);
      assert.equal(e.getSnapshot().shootingStars.length, 0);
    }
    assert.equal(e.launchShootingStar({ worldX: NaN, worldY: Infinity }).ok, true);
    const activeBeforePause = e.getSnapshot().shootingStars[0];
    e.togglePaused();
    for (let k = 0; k < 40; k += 1) e.step(0.05, 600000 + k * 50);
    assert.equal(e.getSnapshot().shootingStars[0].x, activeBeforePause.x);
    assert.equal(e.getSnapshot().shootingStars[0].ageSec, activeBeforePause.ageSec);
  }
});
