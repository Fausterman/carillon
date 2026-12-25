/**
 * CARILLON v1.0 — Strict v=1 blueprint encoder/decoder (RT-S1, RT-S2, RT-S3, RT-S4, D-9).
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
  PRESET_ID_SET,
  PHYSICS_MODE_SET,
  SCALE_ID_SET,
  THEME_ID_SET,
  VOICE_ID_SET,
  ARCHETYPE_ID_SET,
  SPEED_DETENT_SET,
  WORLD_EXTENT,
  Q_MIN_DEFAULT,
  DEFAULT_EPS,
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

/**
 * Encode an engine snapshot (full float64 precision, uncompressed UTF-8 base64url, D-9).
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
  const rawDedication =
    meta && typeof meta.dedication === "string"
      ? meta.dedication
      : typeof stateSnapshot.dedication === "string"
        ? stateSnapshot.dedication
        : "";
  const cleanDedication = sanitizeDedication(rawDedication);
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
    const maxAllowedMass = isStar ? 10.0 : isExactFigure8 ? 10.0 : MASS_MAX;
    if (rawBody.mass <= 0 || rawBody.mass > maxAllowedMass) {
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

  // Figure-8 OR 0-star custom blueprint cannot load in clockwork mode (D-3, RT-P8)
  const resolvedMode = presetId === "figure8_waltz" || stars.length === 0 ? "gravity" : physicsMode;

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
