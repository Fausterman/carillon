/**
 * CARILLON v1.0 — Five canonical celestial presets.
 * All presets start with EXACT zero net linear momentum and barycentre at (0, 0) (RT-P1, R4).
 * Figure-8 Waltz uses Chenciner-Montgomery constants rotated 90° CCW (RT-P2, D-2).
 * Binary Hearth places circumbinary world at a = 3.5 * a_bin (RT-P5, D-3).
 * Named exports only.
 */

import {
  DEFAULT_G,
  DEFAULT_EPS,
  FIGURE8_EPS,
  WORLD_EXTENT,
  M_STAR_DEFAULT,
  R_STAR_COLLISION,
  FIGURE8_SCALE_L,
  FIGURE8_BODY_MASS,
  FIGURE8_PERIOD_DIMLESS,
  FIGURE8_X1,
  FIGURE8_Y1,
  FIGURE8_V3X,
  FIGURE8_V3Y,
  BINARY_SEP_HALF,
  BINARY_STAR_MASS,
  BINARY_PLANET_A,
  BINARY_PLANET_MASS,
} from "./constants.js";
import { applyGalileanBoost } from "./math.js";
import { getFigure8TriadDegree } from "./notes.js";

export const PRESETS = Object.freeze({
  winter_solstice: Object.freeze({
    id: "winter_solstice",
    worldExtent: WORLD_EXTENT,
    G: DEFAULT_G,
    eps: DEFAULT_EPS,
    clockworkAvailable: true,
    mergeDisabled: false,
    rMin: 0.60,
    rMax: 3.65,
    charL: 1.0,
    starCount: 1,
    defaultScaleId: "lydian",
    defaultPhysicsMode: "gravity",
  }),
  keplers_chord: Object.freeze({
    id: "keplers_chord",
    worldExtent: WORLD_EXTENT,
    G: DEFAULT_G,
    eps: DEFAULT_EPS,
    clockworkAvailable: true,
    mergeDisabled: false,
    rMin: 0.60,
    rMax: 3.40,
    charL: 1.0,
    starCount: 1,
    defaultScaleId: "just",
    defaultPhysicsMode: "clockwork",
  }),
  figure8_waltz: Object.freeze({
    id: "figure8_waltz",
    worldExtent: WORLD_EXTENT,
    G: DEFAULT_G,
    eps: FIGURE8_EPS,
    clockworkAvailable: false,
    mergeDisabled: true, // preserves pure 3-body choreography (D-2, RT-P2)
    rMin: 0.80,
    rMax: 3.60,
    charL: FIGURE8_SCALE_L,
    starCount: 0,
    defaultScaleId: "dorian",
    defaultPhysicsMode: "gravity",
  }),
  binary_hearth: Object.freeze({
    id: "binary_hearth",
    worldExtent: WORLD_EXTENT,
    G: DEFAULT_G,
    eps: DEFAULT_EPS,
    clockworkAvailable: true,
    mergeDisabled: false,
    rMin: 1.20,
    rMax: 3.80,
    charL: 1.0,
    starCount: 2,
    defaultScaleId: "pentatonic",
    defaultPhysicsMode: "gravity",
  }),
  open_sky: Object.freeze({
    id: "open_sky",
    worldExtent: WORLD_EXTENT,
    G: DEFAULT_G,
    eps: DEFAULT_EPS,
    clockworkAvailable: true,
    mergeDisabled: false,
    rMin: 0.60,
    rMax: 3.65,
    charL: 1.0,
    starCount: 1,
    defaultScaleId: "lydian",
    defaultPhysicsMode: "gravity",
  }),
});

export function getFigure8PeriodSec() {
  const tScale = Math.sqrt(
    (FIGURE8_SCALE_L * FIGURE8_SCALE_L * FIGURE8_SCALE_L) /
      (DEFAULT_G * FIGURE8_BODY_MASS),
  );
  return FIGURE8_PERIOD_DIMLESS * tScale;
}

export function planetRadiusWorld(mass) {
  // Small physical collision radius scaled as mass^(1/3) (RT-P13), strictly < 0.69*L for Figure-8
  return Math.max(0.025, Math.min(0.11, 0.045 * Math.cbrt(mass / 0.0004)));
}

function circularBody(spec, G, mStar) {
  const v = Math.sqrt((G * mStar) / spec.r);
  const cos = Math.cos(spec.angle);
  const sin = Math.sin(spec.angle);
  return {
    id: spec.id,
    index: spec.index,
    isStar: false,
    starVariant: 0,
    archetype: spec.archetype,
    triadIndex: -1,
    x: spec.r * cos,
    y: spec.r * sin,
    vx: -v * sin,
    vy: v * cos,
    mass: spec.mass,
    radiusWorld: planetRadiusWorld(spec.mass),
    hasRings: Boolean(spec.hasRings),
    voice: spec.voice,
    seed: spec.seed,
    ratio: spec.ratio ? { p: spec.ratio.p, q: spec.ratio.q } : null,
    muted: false,
    solo: false,
    fixedTriadDegree: null,
  };
}

function applyZeroMomentum(bodies) {
  const n = bodies.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const m = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    x[i] = bodies[i].x;
    y[i] = bodies[i].y;
    vx[i] = bodies[i].vx;
    vy[i] = bodies[i].vy;
    m[i] = bodies[i].mass;
  }
  applyGalileanBoost(x, y, vx, vy, m, n, true);
  for (let i = 0; i < n; i += 1) {
    bodies[i].x = x[i];
    bodies[i].y = y[i];
    bodies[i].vx = vx[i];
    bodies[i].vy = vy[i];
  }
}

export function buildPresetBodies(presetId, scaleId) {
  const meta = PRESETS[presetId] || PRESETS.winter_solstice;
  const bodies = [];
  const G = meta.G;

  if (meta.id === "winter_solstice") {
    bodies.push({
      id: "star-0",
      index: 0,
      isStar: true,
      starVariant: 0,
      archetype: 0,
      triadIndex: -1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      mass: M_STAR_DEFAULT,
      radiusWorld: R_STAR_COLLISION,
      hasRings: false,
      voice: "celesta",
      seed: 1.0,
      ratio: null,
      muted: false,
      solo: false,
      fixedTriadDegree: null,
    });
    // Placed so inner world approaches 12 o'clock within ~1.5s for immediate "whoa" moment!
    const specs = [
      { id: "b-1", index: 1, r: 0.95, angle: 0.35, mass: 0.00025, archetype: 0, hasRings: false, voice: "celesta", seed: 11.3, ratio: null },
      { id: "b-2", index: 2, r: 1.55, angle: 2.35, mass: 0.00045, archetype: 2, hasRings: true, voice: "harp", seed: 27.8, ratio: null },
      { id: "b-3", index: 3, r: 2.30, angle: 4.10, mass: 0.00055, archetype: 1, hasRings: false, voice: "brass_bell", seed: 43.2, ratio: null },
      { id: "b-4", index: 4, r: 3.15, angle: 5.25, mass: 0.00020, archetype: 3, hasRings: false, voice: "glass_bowl", seed: 68.5, ratio: null },
    ];
    for (const s of specs) bodies.push(circularBody(s, G, M_STAR_DEFAULT));
  } else if (meta.id === "keplers_chord") {
    bodies.push({
      id: "star-0",
      index: 0,
      isStar: true,
      starVariant: 0,
      archetype: 0,
      triadIndex: -1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      mass: M_STAR_DEFAULT,
      radiusWorld: R_STAR_COLLISION,
      hasRings: false,
      voice: "celesta",
      seed: 2.0,
      ratio: null,
      muted: false,
      solo: false,
      fixedTriadDegree: null,
    });
    // Exact 1:2:4 period ratio radii: r1 = 0.90, r2 = r1*2^(2/3), r3 = r1*4^(2/3)
    // Laplace-like resonant phases: phi = lambda1 - 3*lambda2 + 2*lambda3 = pi
    const r1 = 0.90;
    const r2 = r1 * Math.pow(2, 2 / 3);
    const r3 = r1 * Math.pow(4, 2 / 3);
    const lambda1 = 0.25;
    const lambda2 = 2.05;
    // lambda3 = (pi - lambda1 + 3*lambda2) / 2
    const lambda3 = (Math.PI - lambda1 + 3 * lambda2) / 2;
    const specs = [
      { id: "b-1", index: 1, r: r1, angle: lambda1, mass: 0.0003, archetype: 0, hasRings: false, voice: "celesta", seed: 7.4, ratio: null },
      // D-10b: frequency ratio p:q = 1:2 means T_sel/T_ref = 2/1; 1:4 means T_sel/T_ref = 4/1
      { id: "b-2", index: 2, r: r2, angle: lambda2, mass: 0.0004, archetype: 2, hasRings: true, voice: "harp", seed: 31.6, ratio: { p: 1, q: 2 } },
      { id: "b-3", index: 3, r: r3, angle: lambda3, mass: 0.0003, archetype: 1, hasRings: false, voice: "brass_bell", seed: 59.1, ratio: { p: 1, q: 4 } },
    ];
    for (const s of specs) bodies.push(circularBody(s, G, M_STAR_DEFAULT));
  } else if (meta.id === "figure8_waltz") {
    // Chenciner-Montgomery rotated 90 deg CCW: (x,y)->(-y,x), (vx,vy)->(-vy,vx) (D-2, RT-P2)
    const L = FIGURE8_SCALE_L;
    const m = FIGURE8_BODY_MASS;
    const vScale = Math.sqrt((G * m) / L);
    const rot = (x, y) => [-y, x];
    const p1 = rot(FIGURE8_X1, FIGURE8_Y1);
    const p2 = rot(-FIGURE8_X1, -FIGURE8_Y1);
    const p3 = [0, 0];
    const v1 = rot(-0.5 * FIGURE8_V3X, -0.5 * FIGURE8_V3Y);
    const v2 = rot(-0.5 * FIGURE8_V3X, -0.5 * FIGURE8_V3Y);
    const v3 = rot(FIGURE8_V3X, FIGURE8_V3Y);

    const activeScale = scaleId || meta.defaultScaleId;
    const configs = [
      { id: "b-1", index: 1, p: p1, v: v1, archetype: 0, voice: "celesta", seed: 13.7, triadIndex: 0 },
      { id: "b-2", index: 2, p: p2, v: v2, archetype: 2, voice: "harp", seed: 29.3, triadIndex: 1 },
      { id: "b-3", index: 3, p: p3, v: v3, archetype: 3, voice: "glass_bowl", seed: 47.9, triadIndex: 2 },
    ];
    for (const c of configs) {
      bodies.push({
        id: c.id,
        index: c.index,
        isStar: false,
        starVariant: 0,
        archetype: c.archetype,
        triadIndex: c.triadIndex,
        x: c.p[0] * L,
        y: c.p[1] * L,
        vx: c.v[0] * vScale,
        vy: c.v[1] * vScale,
        mass: m,
        radiusWorld: 0.08, // << 0.69 * L (1.656)
        hasRings: false,
        voice: c.voice,
        seed: c.seed,
        ratio: null,
        muted: false,
        solo: false,
        fixedTriadDegree: getFigure8TriadDegree(c.triadIndex, activeScale),
      });
    }
  } else if (meta.id === "binary_hearth") {
    const r = BINARY_SEP_HALF;
    const d = 2 * r;
    const mS = BINARY_STAR_MASS;
    const vBin = Math.sqrt((G * mS) / (2 * d));
    bodies.push(
      {
        id: "star-0",
        index: 0,
        isStar: true,
        starVariant: 0,
        archetype: 0,
        triadIndex: -1,
        x: -r,
        y: 0,
        vx: 0,
        vy: -vBin,
        mass: mS,
        radiusWorld: 0.17,
        hasRings: false,
        voice: "celesta",
        seed: 5.0,
        ratio: null,
        muted: false,
        solo: false,
        fixedTriadDegree: null,
      },
      {
        id: "star-1",
        index: 0,
        isStar: true,
        starVariant: 1,
        archetype: 0,
        triadIndex: -1,
        x: r,
        y: 0,
        vx: 0,
        vy: vBin,
        mass: mS,
        radiusWorld: 0.15,
        hasRings: false,
        voice: "brass_bell",
        seed: 9.0,
        ratio: null,
        muted: false,
        solo: false,
        fixedTriadDegree: null,
      },
    );
    // Circumbinary ringed world at a = 3.5 * a_bin = 2.45 (Holman-Wiegert safe zone, RT-P5)
    bodies.push(
      circularBody(
        {
          id: "b-1",
          index: 1,
          r: BINARY_PLANET_A,
          angle: 1.05,
          mass: BINARY_PLANET_MASS,
          archetype: 2,
          hasRings: true,
          voice: "harp",
          seed: 73.1,
          ratio: null,
        },
        G,
        mS * 2,
      ),
    );
  } else if (meta.id === "open_sky") {
    bodies.push({
      id: "star-0",
      index: 0,
      isStar: true,
      starVariant: 0,
      archetype: 0,
      triadIndex: -1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      mass: M_STAR_DEFAULT,
      radiusWorld: R_STAR_COLLISION,
      hasRings: false,
      voice: "celesta",
      seed: 1.0,
      ratio: null,
      muted: false,
      solo: false,
      fixedTriadDegree: null,
    });
  }

  applyZeroMomentum(bodies);
  return bodies;
}
