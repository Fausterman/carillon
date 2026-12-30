/**
 * CARILLON v1.1.2 — Strict v=1 (canonical) & v=2 (compact tuple) blueprint encoder/decoder
 * (RT-S1, RT-S2, RT-S3, RT-S4, D-9, v1.1.2 compact share links).
 *
 * Security invariants:
 * - Pre-decode byte length cap: MAX_BLUEPRINT_BYTES = 16,384 B (D-9).
 * - UTF-8 safe base64url via TextEncoder / TextDecoder('utf-8', { fatal: true }).
 * - Never uses `in`, `Object.assign`, spread merges, or string-to-number coercion.
 * - Constructs fresh null-prototype-validated schema objects with Object.hasOwn + Set.has.
 * - Rejects __proto__, constructor, prototype, unknown keys, non-finite numbers,
 *   > 24 bodies (never truncates!), XSS/control/bidi titles, coincident bodies, star plunges.
 * - Error reason codes never echo raw user input.
 * Named exports only.
 */

import {
  MAX_BODIES,
  MAX_BLUEPRINT_BYTES,
  MAX_TITLE_CODEPOINTS,
  FORBIDDEN_KEYS,
  PRESET_IDS,
  PRESET_ID_SET,
  PHYSICS_MODES,
  PHYSICS_MODE_SET,
  SCALE_IDS,
  SCALE_ID_SET,
  THEME_IDS,
  THEME_ID_SET,
  VOICE_IDS,
  VOICE_ID_SET,
  ARCHETYPE_ID_SET,
  SPEED_DETENT_SET,
  WORLD_EXTENT,
  Q_MIN_DEFAULT,
  DEFAULT_EPS,
  R_STAR_COLLISION,
  STAR_BLUEPRINT_MASS_MIN,
  STAR_BLUEPRINT_MASS_MAX,
  MASS_MIN,
  MASS_MAX,
  SECOND_ARM_MIN_DEG,
  SECOND_ARM_MAX_DEG,
  DEDICATION_MAX_CODEPOINTS,
} from "./constants.js";
import { cartesianToElements } from "./math.js";

const ROOT_ALLOWED_KEYS = new Set([
  "v",
  "presetId",
  "physicsMode",
  "scaleId",
  "theme",
  "title",
  "paused",
  "reversed",
  "speed",
  "simTime",
  "worldExtent",
  "eps",
  "G",
  "bodies",
  "secondArm",
  "dedication",
]);

const SECOND_ARM_ALLOWED_KEYS = new Set(["enabled", "angleDeg"]);

const BODY_ALLOWED_KEYS = new Set([
  "id",
  "index",
  "isStar",
  "starVariant",
  "archetype",
  "triadIndex",
  "x",
  "y",
  "vx",
  "vy",
  "mass",
  "radiusWorld",
  "hasRings",
  "voice",
  "seed",
  "noteIndex",
  "ratio",
  "muted",
  "solo",
]);

const RATIO_ALLOWED_KEYS = new Set(["p", "q"]);

// v1.1.2 compact v=2 allowlist & index maps (keeps share URLs < 2,000 base64url chars)
const V2_ROOT_ALLOWED_KEYS = new Set([
  "v",
  "p",
  "m",
  "s",
  "th",
  "sp",
  "fl",
  "a",
  "ti",
  "d",
  "e",
  "b",
]);
const PRESET_TO_INDEX = new Map(PRESET_IDS.map((id, idx) => [id, idx]));
const PHYSICS_TO_INDEX = new Map(PHYSICS_MODES.map((id, idx) => [id, idx]));
const SCALE_TO_INDEX = new Map(SCALE_IDS.map((id, idx) => [id, idx]));
const THEME_TO_INDEX = new Map(THEME_IDS.map((id, idx) => [id, idx]));
const VOICE_TO_INDEX = new Map(VOICE_IDS.map((id, idx) => [id, idx]));
const V2_MAX_BODY_FLAGS = 4095; // bits 0..11 packed integer

const BASE64URL_RE = /^[A-Za-z0-9\-_]+$/;
const SAFE_ID_RE = /^[A-Za-z0-9_\-]{1,32}$/;
// Control characters (\p{Cc}) + bidi isolate/override controls (U+202A-202E, U+2066-2069, U+200E-200F, U+061C)
const UNSAFE_TITLE_CHAR_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069<>]/u;
const STRIP_TITLE_CHAR_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
// v1.1 Unified Dedication Sanitizer regexes (D-V11-11, QA_PLAN_V1_1 §6.2)
const DEDICATION_WS_COLLAPSE_RE = /[\r\n\t\v\f\u0085\u2028\u2029]+/g;
const DEDICATION_STRIP_RE = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const DEDICATION_LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const DEDICATION_SPACE_RUN_RE = / {2,}/g;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function bytesToBase64Url(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64 = btoa(binary);
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64url) {
  if (typeof b64url !== "string" || b64url.length === 0) return null;
  if (!BASE64URL_RE.test(b64url)) return null;
  const rem = b64url.length % 4;
  if (rem === 1) return null;
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + (rem === 0 ? "" : "=".repeat(4 - rem));
  let binary;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return true;
}

function checkForbiddenAndUnknownKeys(obj, allowedSet) {
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (FORBIDDEN_KEYS.has(k)) return { ok: false, reason: "forbidden_key" };
    if (!allowedSet.has(k)) return { ok: false, reason: "unknown_key" };
  }
  return { ok: true };
}

function isFiniteInRange(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * Strip control/bidi characters & cap to MAX_TITLE_CODEPOINTS for safe Postcard rendering (RT-S4).
 */
export function sanitizeTitle(rawTitle, maxCodePoints = MAX_TITLE_CODEPOINTS) {
  if (typeof rawTitle !== "string") return "";
  const cleaned = rawTitle.replace(STRIP_TITLE_CHAR_RE, "").trim();
  const points = Array.from(cleaned);
  return points.length > maxCodePoints ? points.slice(0, maxCodePoints).join("") : cleaned;
}

/**
 * Single shared dedication sanitizer (D-V11-11, RT11-S1, QA_PLAN_V1_1 §6.2).
 * Returns cleaned string + metadata flags for UI paste-cleaned feedback.
 */
export function sanitizeDedicationWithMeta(raw, maxCodePoints = DEDICATION_MAX_CODEPOINTS) {
  if (typeof raw !== "string") {
    return { value: "", removedChars: false, truncated: false };
  }
  const safeMax =
    typeof maxCodePoints === "number" && Number.isFinite(maxCodePoints) && maxCodePoints >= 0
      ? Math.floor(maxCodePoints)
      : DEDICATION_MAX_CODEPOINTS;

  // Replace lone UTF-16 surrogates first so output.isWellFormed() === true (HD-18)
  const wellFormed = raw.replace(DEDICATION_LONE_SURROGATE_RE, "");
  const hadLoneSurrogate = wellFormed.length !== raw.length;

  // Collapse whitespace/newlines/tabs/LS/PS/NEL to single ASCII space BEFORE stripping controls (HD-06a..d)
  const wsCollapsed = wellFormed.replace(DEDICATION_WS_COLLAPSE_RE, " ");
  const stripped = wsCollapsed.replace(DEDICATION_STRIP_RE, "");
  const hadRemovedControl = stripped.length !== wsCollapsed.length || hadLoneSurrogate || /[\r\n\t\v\f\u0085\u2028\u2029]/.test(wellFormed);

  const normalized = stripped.replace(DEDICATION_SPACE_RUN_RE, " ").trim();
  const cps = Array.from(normalized);
  const truncated = cps.length > safeMax;
  const value = truncated ? cps.slice(0, safeMax).join("").trim() : normalized;

  return {
    value,
    removedChars: hadRemovedControl,
    truncated,
  };
}

export function sanitizeDedication(raw, maxCodePoints = DEDICATION_MAX_CODEPOINTS) {
  return sanitizeDedicationWithMeta(raw, maxCodePoints).value;
}

function validateStrictTitle(rawTitle) {
  if (rawTitle === undefined || rawTitle === null) return { ok: true, value: null };
  if (typeof rawTitle !== "string") return { ok: false, reason: "invalid_primitive" };
  if (UNSAFE_TITLE_CHAR_RE.test(rawTitle)) return { ok: false, reason: "invalid_title" };
  const lower = rawTitle.toLowerCase();
  if (lower.includes("javascript:") || lower.includes("onerror=") || lower.includes("onload=")) {
    return { ok: false, reason: "invalid_title" };
  }
  if (Array.from(rawTitle).length > MAX_TITLE_CODEPOINTS) {
    return { ok: false, reason: "invalid_title" };
  }
  return { ok: true, value: rawTitle };
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function roundNum(n, decimals) {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0;
  const r = Number(n.toFixed(decimals));
  return r === 0 ? 0 : r;
}

function defaultPlanetRadiusWorld(mass) {
  // Mirrors presets.js planetRadiusWorld(mass) without introducing a module edge.
  return Math.max(0.025, Math.min(0.11, 0.045 * Math.cbrt(mass / 0.0004)));
}

function validateBodyCollisionsAndMode(cleanBodies, presetId, physicsMode, G) {
  // RT-S3: reject physically hostile coincident bodies or bodies inside star collision floor
  const stars = cleanBodies.filter((b) => b.isStar);
  for (let i = 0; i < cleanBodies.length; i += 1) {
    const a = cleanBodies[i];
    for (let j = i + 1; j < cleanBodies.length; j += 1) {
      const b = cleanBodies[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const minSep = Math.max(1e-4, (a.radiusWorld + b.radiusWorld) * 0.5);
      if (dist < minSep) {
        return { ok: false, reason: "collision_invalid" };
      }
    }
    if (!a.isStar && stars.length >= 1) {
      for (let sIdx = 0; sIdx < stars.length; sIdx += 1) {
        const ds = Math.hypot(a.x - stars[sIdx].x, a.y - stars[sIdx].y);
        if (ds < Q_MIN_DEFAULT * 0.9) {
          return { ok: false, reason: "collision_invalid" };
        }
      }
      if (stars.length === 1 && physicsMode === "clockwork") {
        const mu = G * (stars[0].mass + a.mass);
        const el = cartesianToElements(a.x - stars[0].x, a.y - stars[0].y, a.vx - stars[0].vx, a.vy - stars[0].vy, mu);
        if (!el.valid) {
          return { ok: false, reason: "collision_invalid" };
        }
      }
    }
  }
  // Figure-8 OR 0-star custom blueprint cannot load in clockwork mode (D-3, RT-P8)
  const resolvedMode = presetId === "figure8_waltz" || stars.length === 0 ? "gravity" : physicsMode;
  return { ok: true, resolvedMode };
}

function encodeBlueprintCompact(stateSnapshot, safeTitle, safeTheme, cleanDedication) {
  const presetId = stateSnapshot.presetId && PRESET_ID_SET.has(stateSnapshot.presetId)
    ? stateSnapshot.presetId
    : null;
  const physicsMode = PHYSICS_MODE_SET.has(stateSnapshot.physicsMode)
    ? stateSnapshot.physicsMode
    : "gravity";
  const scaleId = SCALE_ID_SET.has(stateSnapshot.scaleId) ? stateSnapshot.scaleId : "lydian";
  const speed = SPEED_DETENT_SET.has(stateSnapshot.speed) ? stateSnapshot.speed : 1;
  const worldExtent = Number.isFinite(stateSnapshot.worldExtent) ? stateSnapshot.worldExtent : WORLD_EXTENT;
  const eps = Number.isFinite(stateSnapshot.eps) ? stateSnapshot.eps : DEFAULT_EPS;
  const G = Number.isFinite(stateSnapshot.G) ? stateSnapshot.G : 1.0;
  const simTime = normalizeZero(Number.isFinite(stateSnapshot.simTime) ? stateSnapshot.simTime : 0);

  const root = {
    v: 2,
  };
  if (presetId !== null) {
    root.p = PRESET_TO_INDEX.get(presetId);
  }
  root.m = PHYSICS_TO_INDEX.get(physicsMode);
  root.s = SCALE_TO_INDEX.get(scaleId);
  root.th = THEME_TO_INDEX.get(safeTheme);
  root.sp = speed;

  const rootFlags = (stateSnapshot.paused ? 1 : 0) | (stateSnapshot.reversed ? 2 : 0);
  if (rootFlags !== 0) {
    root.fl = rootFlags;
  }

  const arm = stateSnapshot.secondArm;
  if (
    arm &&
    arm.enabled === true &&
    typeof arm.angleDeg === "number" &&
    Number.isFinite(arm.angleDeg)
  ) {
    const clampedDeg = Math.max(SECOND_ARM_MIN_DEG, Math.min(SECOND_ARM_MAX_DEG, arm.angleDeg));
    root.a = roundNum(clampedDeg, 3);
  }
  if (safeTitle !== null && safeTitle.length > 0) {
    root.ti = safeTitle;
  }
  if (cleanDedication.length > 0) {
    root.d = cleanDedication;
  }
  if (worldExtent !== WORLD_EXTENT || eps !== DEFAULT_EPS || G !== 1.0 || simTime !== 0) {
    root.e = [roundNum(worldExtent, 4), roundNum(eps, 6), roundNum(G, 6), roundNum(simTime, 4)];
  }

  const srcBodies = Array.isArray(stateSnapshot.bodies) ? stateSnapshot.bodies : [];
  const tuples = [];
  for (let i = 0; i < srcBodies.length; i += 1) {
    const b = srcBodies[i];
    const isStar = Boolean(b.isStar);
    const starVariant = b.starVariant === 1 ? 1 : 0;
    const hasRings = Boolean(b.hasRings);
    const muted = Boolean(b.muted);
    const solo = Boolean(b.solo);
    const voiceIdx = VOICE_TO_INDEX.has(b.voice) ? VOICE_TO_INDEX.get(b.voice) : 0;
    const archIdx = ARCHETYPE_ID_SET.has(b.archetype) ? b.archetype : 0;
    const triadCode = b.triadIndex === 0 || b.triadIndex === 1 || b.triadIndex === 2 ? b.triadIndex + 1 : 0;
    const flags =
      (isStar ? 1 : 0) |
      (starVariant << 1) |
      (hasRings ? 4 : 0) |
      (muted ? 8 : 0) |
      (solo ? 16 : 0) |
      (voiceIdx << 5) |
      (archIdx << 7) |
      (triadCode << 10);

    const roundedMass = roundNum(b.mass, 6);
    const noteIndex = b.noteIndex | 0;
    const seed = roundNum(b.seed, 1);
    const tuple = [
      roundNum(b.x, 5),
      roundNum(b.y, 5),
      roundNum(b.vx, 5),
      roundNum(b.vy, 5),
      roundedMass,
      flags,
      noteIndex,
      seed,
    ];

    const hasRatio = Boolean(b.ratio && Number.isInteger(b.ratio.p) && Number.isInteger(b.ratio.q));
    const expectedR = isStar ? R_STAR_COLLISION : defaultPlanetRadiusWorld(roundedMass);
    const hasCustomR = Number.isFinite(b.radiusWorld) && Math.abs(b.radiusWorld - expectedR) > 1e-4;
    if (hasRatio || hasCustomR) {
      tuple.push(hasRatio ? [b.ratio.p, b.ratio.q] : null);
    }
    if (hasCustomR) {
      tuple.push(roundNum(b.radiusWorld, 5));
    }
    tuples.push(tuple);
  }
  root.b = tuples;

  const json = JSON.stringify(root);
  const bytes = utf8Encoder.encode(json);
  const payload = bytesToBase64Url(bytes);
  const ok = payload.length <= MAX_BLUEPRINT_BYTES;
  return {
    ok,
    payload,
    json,
    byteLength: payload.length,
    reason: ok ? undefined : "oversized",
  };
}

/**
 * Encode an engine snapshot.
 * Default emits canonical v=1 (byte-identical to v1.0/v1.1).
 * Pass `{ compact: true }` to emit v=2 compact tuple JSON for share URLs (< 2,000 chars @ 24 bodies).
 */
export function encodeBlueprint(stateSnapshot, meta = {}) {
  const safeTitle =
    meta && typeof meta.title === "string" && meta.title.length > 0
      ? sanitizeTitle(meta.title)
      : null;
  const safeTheme =
    meta && typeof meta.theme === "string" && THEME_ID_SET.has(meta.theme)
      ? meta.theme
      : "midnight";
  const rawDedication =
    meta && typeof meta.dedication === "string"
      ? meta.dedication
      : typeof stateSnapshot.dedication === "string"
        ? stateSnapshot.dedication
        : "";
  const cleanDedication = sanitizeDedication(rawDedication);

  if (meta && meta.compact === true) {
    return encodeBlueprintCompact(stateSnapshot, safeTitle, safeTheme, cleanDedication);
  }

  const bodiesPayload = [];
  const srcBodies = Array.isArray(stateSnapshot.bodies) ? stateSnapshot.bodies : [];
  for (let i = 0; i < srcBodies.length; i += 1) {
    const b = srcBodies[i];
    bodiesPayload.push({
      id: String(b.id),
      index: b.index | 0,
      isStar: Boolean(b.isStar),
      starVariant: b.starVariant === 1 ? 1 : 0,
      archetype: ARCHETYPE_ID_SET.has(b.archetype) ? b.archetype : 0,
      triadIndex: b.triadIndex === 0 || b.triadIndex === 1 || b.triadIndex === 2 ? b.triadIndex : -1,
      x: normalizeZero(b.x),
      y: normalizeZero(b.y),
      vx: normalizeZero(b.vx),
      vy: normalizeZero(b.vy),
      mass: b.mass,
      radiusWorld: b.radiusWorld,
      hasRings: Boolean(b.hasRings),
      voice: VOICE_ID_SET.has(b.voice) ? b.voice : "celesta",
      seed: b.seed,
      noteIndex: b.noteIndex | 0,
      ratio:
        b.ratio && Number.isInteger(b.ratio.p) && Number.isInteger(b.ratio.q)
          ? { p: b.ratio.p, q: b.ratio.q }
          : null,
      muted: Boolean(b.muted),
      solo: Boolean(b.solo),
    });
  }

  const root = {
    v: 1,
    presetId: stateSnapshot.presetId && PRESET_ID_SET.has(stateSnapshot.presetId)
      ? stateSnapshot.presetId
      : null,
    physicsMode: PHYSICS_MODE_SET.has(stateSnapshot.physicsMode)
      ? stateSnapshot.physicsMode
      : "gravity",
    scaleId: SCALE_ID_SET.has(stateSnapshot.scaleId) ? stateSnapshot.scaleId : "lydian",
    theme: safeTheme,
    title: safeTitle,
    paused: Boolean(stateSnapshot.paused),
    reversed: Boolean(stateSnapshot.reversed),
    speed: SPEED_DETENT_SET.has(stateSnapshot.speed) ? stateSnapshot.speed : 1,
    simTime: normalizeZero(Number.isFinite(stateSnapshot.simTime) ? stateSnapshot.simTime : 0),
    worldExtent: Number.isFinite(stateSnapshot.worldExtent) ? stateSnapshot.worldExtent : WORLD_EXTENT,
    eps: Number.isFinite(stateSnapshot.eps) ? stateSnapshot.eps : DEFAULT_EPS,
    G: Number.isFinite(stateSnapshot.G) ? stateSnapshot.G : 1.0,
    bodies: bodiesPayload,
  };

  // v1.1 byte-identical v1.0 encode invariant (TC-11.1.3 / HB-12):
  // Omit secondArm when off/absent; omit dedication when empty!
  const arm = stateSnapshot.secondArm;
  if (
    arm &&
    arm.enabled === true &&
    typeof arm.angleDeg === "number" &&
    Number.isFinite(arm.angleDeg)
  ) {
    root.secondArm = {
      enabled: true,
      angleDeg: Math.max(SECOND_ARM_MIN_DEG, Math.min(SECOND_ARM_MAX_DEG, arm.angleDeg)),
    };
  }
  if (cleanDedication.length > 0) {
    root.dedication = cleanDedication;
  }

  const json = JSON.stringify(root);
  const bytes = utf8Encoder.encode(json);
  const payload = bytesToBase64Url(bytes);
  const ok = payload.length <= MAX_BLUEPRINT_BYTES;
  return {
    ok,
    payload,
    json,
    byteLength: payload.length,
    reason: ok ? undefined : "oversized",
  };
}

function decodeBlueprintV2(parsed) {
  const rootKeyCheck = checkForbiddenAndUnknownKeys(parsed, V2_ROOT_ALLOWED_KEYS);
  if (!rootKeyCheck.ok) return rootKeyCheck;

  let presetId = null;
  if (Object.hasOwn(parsed, "p") && parsed.p !== null) {
    if (typeof parsed.p !== "number" || !Number.isInteger(parsed.p)) {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (parsed.p < 0 || parsed.p >= PRESET_IDS.length) {
      return { ok: false, reason: "invalid_enum" };
    }
    presetId = PRESET_IDS[parsed.p];
  }

  if (!Object.hasOwn(parsed, "m") || typeof parsed.m !== "number" || !Number.isInteger(parsed.m)) {
    return { ok: false, reason: "invalid_primitive" };
  }
  if (parsed.m < 0 || parsed.m >= PHYSICS_MODES.length) {
    return { ok: false, reason: "invalid_enum" };
  }
  const physicsMode = PHYSICS_MODES[parsed.m];

  if (!Object.hasOwn(parsed, "s") || typeof parsed.s !== "number" || !Number.isInteger(parsed.s)) {
    return { ok: false, reason: "invalid_primitive" };
  }
  if (parsed.s < 0 || parsed.s >= SCALE_IDS.length) {
    return { ok: false, reason: "invalid_enum" };
  }
  const scaleId = SCALE_IDS[parsed.s];

  let theme = "midnight";
  if (Object.hasOwn(parsed, "th")) {
    if (typeof parsed.th !== "number" || !Number.isInteger(parsed.th)) {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (parsed.th < 0 || parsed.th >= THEME_IDS.length) {
      return { ok: false, reason: "invalid_enum" };
    }
    theme = THEME_IDS[parsed.th];
  }

  if (!Object.hasOwn(parsed, "sp") || typeof parsed.sp !== "number" || !Number.isFinite(parsed.sp) || !SPEED_DETENT_SET.has(parsed.sp)) {
    return { ok: false, reason: "out_of_range" };
  }
  const speed = parsed.sp;

  let rootFlags = 0;
  if (Object.hasOwn(parsed, "fl")) {
    if (typeof parsed.fl !== "number" || !Number.isInteger(parsed.fl)) {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (parsed.fl < 0 || parsed.fl > 3) {
      return { ok: false, reason: "out_of_range" };
    }
    rootFlags = parsed.fl;
  }
  const paused = (rootFlags & 1) !== 0;
  const reversed = (rootFlags & 2) !== 0;

  let secondArm = null;
  if (Object.hasOwn(parsed, "a") && parsed.a !== null) {
    if (typeof parsed.a !== "number") {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (!Number.isFinite(parsed.a)) {
      return { ok: false, reason: "non_finite" };
    }
    if (parsed.a < SECOND_ARM_MIN_DEG || parsed.a > SECOND_ARM_MAX_DEG) {
      return { ok: false, reason: "out_of_range" };
    }
    secondArm = { enabled: true, angleDeg: parsed.a };
  }

  const titleCheck = Object.hasOwn(parsed, "ti")
    ? validateStrictTitle(parsed.ti)
    : { ok: true, value: null };
  if (!titleCheck.ok) return titleCheck;

  let dedication = "";
  if (Object.hasOwn(parsed, "d") && parsed.d !== null) {
    if (typeof parsed.d !== "string") {
      return { ok: false, reason: "invalid_primitive" };
    }
    dedication = sanitizeDedication(parsed.d);
  }

  let worldExtent = WORLD_EXTENT;
  let eps = DEFAULT_EPS;
  let G = 1.0;
  let simTime = 0;
  if (Object.hasOwn(parsed, "e")) {
    if (!Array.isArray(parsed.e) || parsed.e.length !== 4) {
      return { ok: false, reason: "invalid_primitive" };
    }
    for (let k = 0; k < 4; k += 1) {
      if (typeof parsed.e[k] !== "number" || !Number.isFinite(parsed.e[k])) {
        return { ok: false, reason: "non_finite" };
      }
    }
    worldExtent = parsed.e[0];
    eps = parsed.e[1];
    G = parsed.e[2];
    simTime = parsed.e[3];
    if (!isFiniteInRange(worldExtent, 1.0, 20.0)) return { ok: false, reason: "out_of_range" };
    if (!isFiniteInRange(eps, 0.0, 0.5)) return { ok: false, reason: "out_of_range" };
    if (!isFiniteInRange(G, 0.01, 100.0)) return { ok: false, reason: "out_of_range" };
    if (Math.abs(simTime) > 1e9) return { ok: false, reason: "out_of_range" };
  }

  if (!Object.hasOwn(parsed, "b") || !Array.isArray(parsed.b)) {
    return { ok: false, reason: "invalid_bodies" };
  }
  if (parsed.b.length > MAX_BODIES) {
    return { ok: false, reason: "too_many_bodies" };
  }

  let starsInRoot = 0;
  for (let i = 0; i < parsed.b.length; i += 1) {
    const tup = parsed.b[i];
    if (!Array.isArray(tup) || tup.length < 8 || tup.length > 10) {
      return { ok: false, reason: "invalid_bodies" };
    }
    const f = tup[5];
    if (typeof f === "number" && Number.isInteger(f) && f >= 0 && f <= V2_MAX_BODY_FLAGS && (f & 1) === 1) {
      starsInRoot += 1;
    }
  }
  const isExactFigure8 =
    presetId === "figure8_waltz" && starsInRoot === 0 && parsed.b.length === 3;

  const cleanBodies = [];
  let starSerial = 0;
  let worldSerial = 1;
  for (let i = 0; i < parsed.b.length; i += 1) {
    const tup = parsed.b[i];
    const x = tup[0];
    const y = tup[1];
    const vx = tup[2];
    const vy = tup[3];
    const mass = tup[4];
    const flags = tup[5];
    const noteIndex = tup[6];
    const seed = tup[7];

    for (let k = 0; k < 5; k += 1) {
      if (typeof tup[k] !== "number" || !Number.isFinite(tup[k])) {
        return { ok: false, reason: "non_finite" };
      }
    }
    if (typeof flags !== "number" || !Number.isInteger(flags) || flags < 0 || flags > V2_MAX_BODY_FLAGS) {
      return { ok: false, reason: "invalid_enum" };
    }
    if (typeof noteIndex !== "number" || !Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex > 64) {
      return { ok: false, reason: "out_of_range" };
    }
    if (typeof seed !== "number" || !Number.isFinite(seed)) {
      return { ok: false, reason: "non_finite" };
    }
    if (!isFiniteInRange(seed, 0, 1000)) {
      return { ok: false, reason: "out_of_range" };
    }
    if (!isFiniteInRange(x, -50, 50) || !isFiniteInRange(y, -50, 50)) {
      return { ok: false, reason: "out_of_range" };
    }
    if (!isFiniteInRange(vx, -50, 50) || !isFiniteInRange(vy, -50, 50)) {
      return { ok: false, reason: "out_of_range" };
    }

    const isStar = (flags & 1) !== 0;
    const starVariant = (flags & 2) !== 0 ? 1 : 0;
    const hasRings = (flags & 4) !== 0;
    const muted = (flags & 8) !== 0;
    const solo = (flags & 16) !== 0;
    const voiceIdx = (flags >>> 5) & 3;
    const archIdx = (flags >>> 7) & 7;
    const triadCode = (flags >>> 10) & 3;

    if (!ARCHETYPE_ID_SET.has(archIdx)) {
      return { ok: false, reason: "invalid_enum" };
    }
    const voice = VOICE_IDS[voiceIdx];
    const triadIndex = triadCode - 1;

    const maxAllowedMass = isStar ? STAR_BLUEPRINT_MASS_MAX : isExactFigure8 ? 10.0 : MASS_MAX;
    const minAllowedMass = isStar ? STAR_BLUEPRINT_MASS_MIN : MASS_MIN;
    if (mass < minAllowedMass || mass > maxAllowedMass) {
      return { ok: false, reason: "out_of_range" };
    }

    let ratio = null;
    if (tup.length >= 9 && tup[8] !== null) {
      const rTup = tup[8];
      if (!Array.isArray(rTup) || rTup.length !== 2) {
        return { ok: false, reason: "invalid_primitive" };
      }
      if (
        !Number.isInteger(rTup[0]) ||
        !Number.isInteger(rTup[1]) ||
        rTup[0] < 1 ||
        rTup[0] > 16 ||
        rTup[1] < 1 ||
        rTup[1] > 16
      ) {
        return { ok: false, reason: "out_of_range" };
      }
      ratio = { p: rTup[0], q: rTup[1] };
    }

    let radiusWorld = isStar ? R_STAR_COLLISION : defaultPlanetRadiusWorld(mass);
    if (tup.length === 10 && tup[9] !== null) {
      if (typeof tup[9] !== "number" || !Number.isFinite(tup[9])) {
        return { ok: false, reason: "non_finite" };
      }
      if (tup[9] <= 0 || tup[9] > 1.0) {
        return { ok: false, reason: "out_of_range" };
      }
      radiusWorld = tup[9];
    }

    const id = isStar ? `star-${starSerial++}` : `b-${worldSerial++}`;
    cleanBodies.push({
      id,
      index: i,
      isStar,
      starVariant,
      archetype: archIdx,
      triadIndex,
      x: normalizeZero(x),
      y: normalizeZero(y),
      vx: normalizeZero(vx),
      vy: normalizeZero(vy),
      mass,
      radiusWorld,
      hasRings,
      voice,
      seed,
      noteIndex,
      ratio,
      muted,
      solo,
    });
  }

  const check = validateBodyCollisionsAndMode(cleanBodies, presetId, physicsMode, G);
  if (!check.ok) return check;

  return {
    ok: true,
    value: {
      v: 1, // canonical normalized runtime blueprint shape for engine.applyBlueprint
      presetId,
      physicsMode: check.resolvedMode,
      scaleId,
      theme,
      title: titleCheck.value,
      paused,
      reversed,
      speed,
      simTime: normalizeZero(simTime),
      worldExtent,
      eps,
      G,
      bodies: cleanBodies,
      secondArm,
      dedication,
    },
  };
}

/**
 * Decode a blueprint string (base64url hash payload or raw JSON file text).
 * Strict validation order per RT-S1 & D-9.
 */
export function decodeBlueprint(raw, opts = {}) {
  if (typeof raw !== "string") {
    return { ok: false, reason: "invalid_primitive" };
  }

  // Strip optional leading #sky= or sky= cleanly
  let input = raw;
  if (input.startsWith("#sky=")) {
    input = input.slice(5);
  } else if (input.startsWith("sky=")) {
    input = input.slice(4);
  }

  if (input.length === 0) {
    return { ok: false, reason: "invalid_base64" };
  }

  // Pre-decode cap checked BEFORE any base64 decode or JSON.parse (DoS protection, D-9)!
  if (input.length > MAX_BLUEPRINT_BYTES || utf8Encoder.encode(input).byteLength > MAX_BLUEPRINT_BYTES) {
    return { ok: false, reason: "oversized" };
  }

  const format = opts && opts.format === "json" ? "json" : "base64url";
  let jsonStr;
  if (format === "json") {
    jsonStr = input;
  } else {
    // Handle URI percent-encoded errors safely without throwing URIError
    if (input.includes("%")) {
      return { ok: false, reason: "invalid_base64" };
    }
    const bytes = base64UrlToBytes(input);
    if (!bytes) {
      return { ok: false, reason: "invalid_base64" };
    }
    try {
      jsonStr = utf8Decoder.decode(bytes);
    } catch {
      return { ok: false, reason: "invalid_utf8" };
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: "invalid_root" };
  }

  if (Object.hasOwn(parsed, "v") && parsed.v === 2) {
    return decodeBlueprintV2(parsed);
  }

  const rootKeyCheck = checkForbiddenAndUnknownKeys(parsed, ROOT_ALLOWED_KEYS);
  if (!rootKeyCheck.ok) return rootKeyCheck;

  if (!Object.hasOwn(parsed, "v") || parsed.v !== 1) {
    return { ok: false, reason: "invalid_version" };
  }

  // Validate enums strictly with Set.has (never `in`!)
  let presetId = null;
  if (Object.hasOwn(parsed, "presetId") && parsed.presetId !== null) {
    if (typeof parsed.presetId !== "string" || !PRESET_ID_SET.has(parsed.presetId)) {
      return { ok: false, reason: "invalid_enum" };
    }
    presetId = parsed.presetId;
  }

  if (!Object.hasOwn(parsed, "physicsMode") || typeof parsed.physicsMode !== "string" || !PHYSICS_MODE_SET.has(parsed.physicsMode)) {
    return { ok: false, reason: "invalid_enum" };
  }
  const physicsMode = parsed.physicsMode;

  if (!Object.hasOwn(parsed, "scaleId") || typeof parsed.scaleId !== "string" || !SCALE_ID_SET.has(parsed.scaleId)) {
    return { ok: false, reason: "invalid_enum" };
  }
  const scaleId = parsed.scaleId;

  let theme = "midnight";
  if (Object.hasOwn(parsed, "theme")) {
    if (typeof parsed.theme !== "string" || !THEME_ID_SET.has(parsed.theme)) {
      return { ok: false, reason: "invalid_enum" };
    }
    theme = parsed.theme;
  }

  const titleCheck = Object.hasOwn(parsed, "title")
    ? validateStrictTitle(parsed.title)
    : { ok: true, value: null };
  if (!titleCheck.ok) return titleCheck;

  if (Object.hasOwn(parsed, "paused") && typeof parsed.paused !== "boolean") {
    return { ok: false, reason: "invalid_primitive" };
  }
  if (Object.hasOwn(parsed, "reversed") && typeof parsed.reversed !== "boolean") {
    return { ok: false, reason: "invalid_primitive" };
  }

  const speed = Object.hasOwn(parsed, "speed") ? parsed.speed : 1;
  if (typeof speed !== "number" || !Number.isFinite(speed) || !SPEED_DETENT_SET.has(speed)) {
    return { ok: false, reason: "out_of_range" };
  }

  const simTime = Object.hasOwn(parsed, "simTime") ? parsed.simTime : 0;
  if (typeof simTime !== "number" || !Number.isFinite(simTime)) {
    return { ok: false, reason: "non_finite" };
  }
  if (Math.abs(simTime) > 1e9) {
    return { ok: false, reason: "out_of_range" };
  }

  const worldExtent = Object.hasOwn(parsed, "worldExtent") ? parsed.worldExtent : WORLD_EXTENT;
  if (typeof worldExtent !== "number" || !Number.isFinite(worldExtent)) {
    return { ok: false, reason: "non_finite" };
  }
  if (!isFiniteInRange(worldExtent, 1.0, 20.0)) {
    return { ok: false, reason: "out_of_range" };
  }

  const eps = Object.hasOwn(parsed, "eps") ? parsed.eps : DEFAULT_EPS;
  if (typeof eps !== "number" || !Number.isFinite(eps)) {
    return { ok: false, reason: "non_finite" };
  }
  if (!isFiniteInRange(eps, 0.0, 0.5)) {
    return { ok: false, reason: "out_of_range" };
  }

  const G = Object.hasOwn(parsed, "G") ? parsed.G : 1.0;
  if (typeof G !== "number" || !Number.isFinite(G)) {
    return { ok: false, reason: "non_finite" };
  }
  if (!isFiniteInRange(G, 0.01, 100.0)) {
    return { ok: false, reason: "out_of_range" };
  }

  // Bodies array validation (checked BEFORE iterating, NEVER truncated!)
  if (!Object.hasOwn(parsed, "bodies") || !Array.isArray(parsed.bodies)) {
    return { ok: false, reason: "invalid_bodies" };
  }
  if (parsed.bodies.length > MAX_BODIES) {
    return { ok: false, reason: "too_many_bodies" };
  }

  const seenIds = new Set();
  const cleanBodies = [];
  for (let i = 0; i < parsed.bodies.length; i += 1) {
    const rawBody = parsed.bodies[i];
    if (!isPlainObject(rawBody)) {
      return { ok: false, reason: "invalid_bodies" };
    }
    const bKeyCheck = checkForbiddenAndUnknownKeys(rawBody, BODY_ALLOWED_KEYS);
    if (!bKeyCheck.ok) return bKeyCheck;

    if (!Object.hasOwn(rawBody, "id") || typeof rawBody.id !== "string" || !SAFE_ID_RE.test(rawBody.id)) {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (seenIds.has(rawBody.id)) {
      return { ok: false, reason: "invalid_bodies" };
    }
    seenIds.add(rawBody.id);

    const index = Object.hasOwn(rawBody, "index") ? rawBody.index : 0;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > 9999) {
      return { ok: false, reason: "invalid_primitive" };
    }

    const isStar = Object.hasOwn(rawBody, "isStar") ? rawBody.isStar : false;
    if (typeof isStar !== "boolean") return { ok: false, reason: "invalid_primitive" };

    const starVariant = Object.hasOwn(rawBody, "starVariant") ? rawBody.starVariant : 0;
    if (starVariant !== 0 && starVariant !== 1) return { ok: false, reason: "invalid_enum" };

    const archetype = Object.hasOwn(rawBody, "archetype") ? rawBody.archetype : 0;
    if (typeof archetype !== "number" || !ARCHETYPE_ID_SET.has(archetype)) {
      return { ok: false, reason: "invalid_enum" };
    }

    const triadIndex = Object.hasOwn(rawBody, "triadIndex") ? rawBody.triadIndex : -1;
    if (triadIndex !== -1 && triadIndex !== 0 && triadIndex !== 1 && triadIndex !== 2) {
      return { ok: false, reason: "invalid_enum" };
    }

    // Strict finiteness checks (catches 1e999 -> Infinity, NaN, string numbers)
    for (const k of ["x", "y", "vx", "vy", "mass", "radiusWorld"]) {
      if (!Object.hasOwn(rawBody, k) || typeof rawBody[k] !== "number" || !Number.isFinite(rawBody[k])) {
        return { ok: false, reason: "non_finite" };
      }
    }
    if (!isFiniteInRange(rawBody.x, -50, 50) || !isFiniteInRange(rawBody.y, -50, 50)) {
      return { ok: false, reason: "out_of_range" };
    }
    if (!isFiniteInRange(rawBody.vx, -50, 50) || !isFiniteInRange(rawBody.vy, -50, 50)) {
      return { ok: false, reason: "out_of_range" };
    }
    const starsInRoot = parsed.bodies.filter((b) => isPlainObject(b) && b.isStar === true).length;
    const isExactFigure8 =
      presetId === "figure8_waltz" && starsInRoot === 0 && parsed.bodies.length === 3;
    const maxAllowedMass = isStar ? STAR_BLUEPRINT_MASS_MAX : isExactFigure8 ? 10.0 : MASS_MAX;
    const minAllowedMass = isStar ? STAR_BLUEPRINT_MASS_MIN : 0;
    if (rawBody.mass <= 0 || rawBody.mass < minAllowedMass || rawBody.mass > maxAllowedMass) {
      return { ok: false, reason: "out_of_range" };
    }
    if (rawBody.radiusWorld <= 0 || rawBody.radiusWorld > 1.0) {
      return { ok: false, reason: "out_of_range" };
    }

    const hasRings = Object.hasOwn(rawBody, "hasRings") ? rawBody.hasRings : false;
    if (typeof hasRings !== "boolean") return { ok: false, reason: "invalid_primitive" };

    if (!Object.hasOwn(rawBody, "voice") || typeof rawBody.voice !== "string" || !VOICE_ID_SET.has(rawBody.voice)) {
      return { ok: false, reason: "invalid_enum" };
    }

    const seed = Object.hasOwn(rawBody, "seed") ? rawBody.seed : 0;
    if (typeof seed !== "number" || !Number.isFinite(seed)) return { ok: false, reason: "non_finite" };
    if (!isFiniteInRange(seed, 0, 1000)) return { ok: false, reason: "out_of_range" };

    const noteIndex = Object.hasOwn(rawBody, "noteIndex") ? rawBody.noteIndex : 0;
    if (typeof noteIndex !== "number" || !Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex > 64) {
      return { ok: false, reason: "out_of_range" };
    }

    let ratio = null;
    if (Object.hasOwn(rawBody, "ratio") && rawBody.ratio !== null) {
      if (!isPlainObject(rawBody.ratio)) return { ok: false, reason: "invalid_primitive" };
      const rKeyCheck = checkForbiddenAndUnknownKeys(rawBody.ratio, RATIO_ALLOWED_KEYS);
      if (!rKeyCheck.ok) return rKeyCheck;
      if (
        !Object.hasOwn(rawBody.ratio, "p") ||
        !Object.hasOwn(rawBody.ratio, "q") ||
        !Number.isInteger(rawBody.ratio.p) ||
        !Number.isInteger(rawBody.ratio.q) ||
        rawBody.ratio.p < 1 || rawBody.ratio.p > 16 ||
        rawBody.ratio.q < 1 || rawBody.ratio.q > 16
      ) {
        return { ok: false, reason: "out_of_range" };
      }
      ratio = { p: rawBody.ratio.p, q: rawBody.ratio.q };
    }

    const muted = Object.hasOwn(rawBody, "muted") ? rawBody.muted : false;
    const solo = Object.hasOwn(rawBody, "solo") ? rawBody.solo : false;
    if (typeof muted !== "boolean" || typeof solo !== "boolean") {
      return { ok: false, reason: "invalid_primitive" };
    }

    cleanBodies.push({
      id: rawBody.id,
      index,
      isStar,
      starVariant,
      archetype,
      triadIndex,
      x: normalizeZero(rawBody.x),
      y: normalizeZero(rawBody.y),
      vx: normalizeZero(rawBody.vx),
      vy: normalizeZero(rawBody.vy),
      mass: rawBody.mass,
      radiusWorld: rawBody.radiusWorld,
      hasRings,
      voice: rawBody.voice,
      seed,
      noteIndex,
      ratio,
      muted,
      solo,
    });
  }

  const check = validateBodyCollisionsAndMode(cleanBodies, presetId, physicsMode, G);
  if (!check.ok) return check;

  // Optional v1.1 secondArm validation (D-V11-4, D-V11-10, HB-01..HB-07)
  let secondArm = null;
  if (Object.hasOwn(parsed, "secondArm") && parsed.secondArm !== null) {
    const rawArm = parsed.secondArm;
    if (!isPlainObject(rawArm)) {
      return { ok: false, reason: "invalid_primitive" };
    }
    const armKeyCheck = checkForbiddenAndUnknownKeys(rawArm, SECOND_ARM_ALLOWED_KEYS);
    if (!armKeyCheck.ok) return armKeyCheck;
    if (!Object.hasOwn(rawArm, "enabled") || typeof rawArm.enabled !== "boolean") {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (!Object.hasOwn(rawArm, "angleDeg") || typeof rawArm.angleDeg !== "number") {
      return { ok: false, reason: "invalid_primitive" };
    }
    if (!Number.isFinite(rawArm.angleDeg)) {
      return { ok: false, reason: "non_finite" };
    }
    if (rawArm.angleDeg < SECOND_ARM_MIN_DEG || rawArm.angleDeg > SECOND_ARM_MAX_DEG) {
      return { ok: false, reason: "out_of_range" };
    }
    secondArm = { enabled: rawArm.enabled, angleDeg: rawArm.angleDeg };
  }

  // Optional v1.1 dedication validation & unified sanitization (D-V11-4, D-V11-11, HD-01..HD-21)
  let dedication = "";
  if (Object.hasOwn(parsed, "dedication") && parsed.dedication !== null) {
    if (typeof parsed.dedication !== "string") {
      return { ok: false, reason: "invalid_primitive" };
    }
    dedication = sanitizeDedication(parsed.dedication);
  }

  const resolvedMode = check.resolvedMode;

  return {
    ok: true,
    value: {
      v: 1,
      presetId,
      physicsMode: resolvedMode,
      scaleId,
      theme,
      title: titleCheck.value,
      paused: Object.hasOwn(parsed, "paused") ? parsed.paused : false,
      reversed: Object.hasOwn(parsed, "reversed") ? parsed.reversed : false,
      speed,
      simTime: normalizeZero(simTime),
      worldExtent,
      eps,
      G,
      bodies: cleanBodies,
      secondArm,
      dedication,
    },
  };
}
