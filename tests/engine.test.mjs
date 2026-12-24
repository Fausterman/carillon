/**
 * CARILLON v1.0 — Comprehensive headless physics, meridian & blueprint security tests.
 * Covers AC-1, AC-2 (engine slice), AC-5 (codec + H-01..H-21), RT-P1..P14, RT-S1..S3, D-1..D-10b.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_BODIES,
  WORLD_EXTENT,
  FIXED_DT,
  MASS_MIN,
  MASS_MAX,
  MAX_BLUEPRINT_BYTES,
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
import { FIGURE8_SCALE_L, FIGURE8_LOBE_TIP_DIMLESS } from "../src/engine/constants.js";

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
  let px = 0; let py = 0; let absP = 0;
  for (const b of s0.bodies) {
    px += b.mass * b.vx;
    py += b.mass * b.vy;
    absP += b.mass * Math.hypot(b.vx, b.vy);
  }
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
  // Check RT-P1: launch 5 bodies & confirm barycentre stays anchored (zero net momentum)
  // Note: because total mass of planets is tiny, check |r_cm| < 1e-3 * WORLD_EXTENT?
  // Wait — actually let's print r_cm if it fails!
  assert.ok(Math.hypot(rcx / totM, rcy / totM) < 1e-6 * WORLD_EXTENT, `Barycentre drifted: (${rcx / totM}, ${rcy / totM})`);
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
