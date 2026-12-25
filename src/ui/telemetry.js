/**
 * CARILLON v1.0 — Local-Only Telemetry Ring Buffer
 * Stores up to 200 canonical events in window.__CARILLON_EVENTS__ (FIFO).
 * Zero network calls, zero external dependencies.
 */

export const MAX_TELEMETRY_EVENTS = 200;

export const ALLOWED_EVENTS = Object.freeze(new Set([
  "app_ready",
  "audio_unlocked",
  "preset_loaded",
  "body_launched",
  "harmonic_snapped",
  "mode_changed",
  "meridian_chime",
  "postcard_exported",
  "blueprint_imported"
]));

export const ALLOWED_EVENTS_V1_1 = Object.freeze(new Set([
  "second_arm_toggled",
  "second_arm_moved",
  "dedication_set",
  "card_opened",
  "card_dismissed",
  "wav_exported"
]));

export const ALL_ALLOWED_EVENTS = Object.freeze(new Set([
  ...ALLOWED_EVENTS,
  ...ALLOWED_EVENTS_V1_1
]));

const FORBIDDEN_TELEMETRY_KEYS = new Set([
  "event",
  "ts",
  "__proto__",
  "constructor",
  "prototype",
  "dedication",
  "dedicationText",
  "dedication_text"
]);

export function initTelemetry(target = globalThis) {
  if (!target || typeof target !== "object") return [];
  if (!Array.isArray(target.__CARILLON_EVENTS__)) {
    target.__CARILLON_EVENTS__ = [];
  }
  return target.__CARILLON_EVENTS__;
}

export function recordEvent(eventName, props = {}, target = globalThis) {
  const buf = initTelemetry(target);
  const entry = { event: String(eventName), ts: Date.now() };
  if (props && typeof props === "object") {
    for (const [k, v] of Object.entries(props)) {
      if (!FORBIDDEN_TELEMETRY_KEYS.has(k)) {
        entry[k] = v;
      }
    }
  }
  buf.push(entry);
  while (buf.length > MAX_TELEMETRY_EVENTS) {
    buf.shift();
  }
  return entry;
}

export function getTelemetryEvents(target = globalThis) {
  return initTelemetry(target);
}

export function clearTelemetryEvents(target = globalThis) {
  if (target && typeof target === "object") {
    target.__CARILLON_EVENTS__ = [];
  }
}
