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
      if (k !== "event" && k !== "ts" && k !== "__proto__" && k !== "constructor" && k !== "prototype") {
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
