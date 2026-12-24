/**
 * CARILLON — Dedicated Offscreen 1600×1000 DPR-1 Engraved Astronomical Postcard Plate
 *
 * Strictly aligns with:
 * - docs/UX_SPEC_CARILLON.md §13.1 & §13.2
 * - docs/SHADER_ART_DIRECTION.md §6 (Option A unified native 1600×1000 Canvas 2D plate)
 * - docs/DECLO_RULINGS_C2.md (R2: whole-pixel 2px outer / 1px inner fillRect rules)
 * - docs/RED_TEAM_PHYSICS_AUDIO.md (RT-R1, RT-S4)
 * - docs/MICROCOPY_CARILLON.md §12
 */

import {
  DEFAULT_WORLD_EXTENT,
  POSTCARD_PALETTES,
  SANS_FONT_STACK,
  SERIF_FONT_STACK,
  computeDefaultHarmonicRings,
  hexToRgba
} from "./palettes.js";
import { renderSkySceneTo2D } from "./canvas2d.js";

export const POSTCARD_WIDTH = 1600;
export const POSTCARD_HEIGHT = 1000;

export const POSTCARD_SKY_RECT = Object.freeze({
  x: 80,
  y: 80,
  w: 1440,
  h: 672
});

export const POSTCARD_BASELINES = Object.freeze({
  tuningWithRatios: 804,
  title: 824,
  tuningNoRatios: 832,
  ratios: 832,
  epigraph: 860,
  date: 860,
  colophonRule: 884,
  signature: 908
});

export const POSTCARD_RATIOS_MAX_WIDTH = 520;
export const POSTCARD_TITLE_MAX_WIDTH = 760;

// Control chars (\p{Cc}) + Unicode bidi overrides/isolates/marks (RT-S4)
const UNSAFE_TEXT_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;

/**
 * Sanitize postcard text before Canvas 2D fillText (RT-S4):
 * strips control characters and Unicode bidi overrides/isolates, collapses
 * newlines/tabs to spaces, trims, and caps at maxCodePoints Unicode code points.
 * @param {string} text
 * @param {number} [maxCodePoints=60]
 * @returns {string}
 */
export function sanitizePostcardText(text, maxCodePoints = 60) {
  if (typeof text !== "string") return "";
  const cleaned = text.replace(UNSAFE_TEXT_RE, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const cps = Array.from(cleaned);
  if (cps.length <= maxCodePoints) return cleaned;
  return cps.slice(0, maxCodePoints).join("").trim();
}

/**
 * Vertically flip a bottom-up WebGL readPixels RGBA byte buffer into upright top-down
 * Canvas 2D order (RT-R1 / MC-31). Returns a new Uint8ClampedArray of identical length.
 * @param {Uint8Array|Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Uint8ClampedArray}
 */
export function flipRgbaRowsVertically(rgba, width, height) {
  const rowBytes = width * 4;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * rowBytes;
    const dstRow = y * rowBytes;
    out.set(rgba.subarray(srcRow, srcRow + rowBytes), dstRow);
  }
  return out;
}

/**
 * Compute upright sky projection inside the 1440×672 sky aperture centered at (800, 416).
 * Fits bound bodies that extend beyond default worldExtent (RT-R1, SHADER §6.2).
 * World +y UP maps strictly to screen y < 416 (upright orientation!).
 * @param {object} snapshot
 */
export function computePostcardProjection(snapshot) {
  const cx = POSTCARD_SKY_RECT.x + POSTCARD_SKY_RECT.w * 0.5; // 800
  const cy = POSTCARD_SKY_RECT.y + POSTCARD_SKY_RECT.h * 0.5; // 416
  const skyRadius = Math.round(0.46 * POSTCARD_SKY_RECT.h); // 309 px (UX_SPEC §13.1)
  const worldExtent =
    snapshot && Number.isFinite(snapshot.worldExtent) && snapshot.worldExtent > 0
      ? snapshot.worldExtent
      : DEFAULT_WORLD_EXTENT;

  let maxBoundR = 0;
  const bodies = snapshot && Array.isArray(snapshot.bodies) ? snapshot.bodies : [];
  const renderPos = snapshot ? snapshot.renderPositions : null;
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    if (!b) continue;
    const isUnbound = Number.isFinite(b.eccentricity) && b.eccentricity >= 1.0;
    if (isUnbound) continue;
    const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
    const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) continue;
    const r = Math.hypot(wx, wy);
    if (r > maxBoundR) maxBoundR = r;
  }

  let scale = skyRadius / worldExtent;
  if (maxBoundR > worldExtent * 0.92) {
    scale = Math.min(scale, skyRadius / (maxBoundR * 1.12));
  }

  return {
    cx,
    cy,
    skyRadius,
    scale,
    worldExtent,
    worldToScreen(wx, wy) {
      return {
        x: cx + wx * scale,
        y: cy - wy * scale // upright: +worldY -> y < 416 (above center!)
      };
    }
  };
}

/**
 * Render the complete 1600×1000 engraved astronomical postcard onto the given canvas.
 * Guaranteed:
 * - Opaque full-bleed matte (alpha === 255 on every pixel)
 * - Whole-pixel fillRect 2px outer / 1px inner rules (zero half-pixel AA grey blur)
 * - 4 corner crop-tick pairs + 4 registration targets
 * - Clipped skyRect (80, 80, 1440, 672) with 72 aperture degree divisions & upright live sky
 * - Exact colophon baselines (804 / 824 / 832 / 860 / 884 / 908)
 * - Zero #8C6422 text glyphs anywhere in Daylight
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} snapshot
 * @param {object} copyMeta
 * @param {Array<object>} [trailBuffers=[]]
 * @param {object} [options={}]
 */
export function renderPostcardPlate(canvas, snapshot, copyMeta = {}, trailBuffers = [], options = {}) {
  canvas.width = POSTCARD_WIDTH;
  canvas.height = POSTCARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const theme = copyMeta.theme === "daylight" ? "daylight" : "midnight";
  const isDaylight = theme === "daylight";
  const pp = POSTCARD_PALETTES[theme];

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;

  // 1. Opaque full-bleed matte (guarantees alpha === 255 across all 1600×1000 pixels, RT-R1)
  ctx.fillStyle = pp.matte;
  ctx.fillRect(0, 0, POSTCARD_WIDTH, POSTCARD_HEIGHT);

  // 2. Outer rule — whole-pixel 2px fillRect bands of rect (48,48)->(1552,952) (DECLO R2, UX_SPEC §13.1)
  ctx.fillStyle = pp.outerRule;
  ctx.fillRect(48, 48, 1504, 2);   // top rows [48, 50)
  ctx.fillRect(48, 950, 1504, 2);  // bottom rows [950, 952)
  ctx.fillRect(48, 48, 2, 904);    // left cols [48, 50)
  ctx.fillRect(1550, 48, 2, 904);  // right cols [1550, 1552)

  // 3. Inner rule — whole-pixel 1px fillRect bands of rect (56,56)->(1544,944) (6px matte gap)
  ctx.fillStyle = pp.innerRule;
  ctx.fillRect(56, 56, 1488, 1);   // top row 56
  ctx.fillRect(56, 943, 1488, 1);  // bottom row 943
  ctx.fillRect(56, 56, 1, 888);    // left col 56
  ctx.fillRect(1543, 56, 1, 888);  // right col 1543

  // 4. Four corner crop-tick pairs — 1px rules stopping 8px short of outer frame (UX_SPEC §13.1)
  ctx.fillStyle = pp.cropTicks;
  // Top-left
  ctx.fillRect(16, 48, 24, 1);
  ctx.fillRect(48, 16, 1, 24);
  // Top-right
  ctx.fillRect(1560, 48, 24, 1);
  ctx.fillRect(1551, 16, 1, 24);
  // Bottom-left
  ctx.fillRect(16, 951, 24, 1);
  ctx.fillRect(48, 960, 1, 24);
  // Bottom-right
  ctx.fillRect(1560, 951, 24, 1);
  ctx.fillRect(1551, 960, 1, 24);

  // 5. Four registration targets at (800,24), (800,976), (24,500), (1576,500) @ 72% alpha
  const regTargets = [
    [800, 24],
    [800, 976],
    [24, 500],
    [1576, 500]
  ];
  const regColor = hexToRgba(pp.regTarget, pp.regTargetAlpha);
  ctx.strokeStyle = regColor;
  ctx.fillStyle = regColor;
  ctx.lineWidth = 1;
  for (let i = 0; i < regTargets.length; i += 1) {
    const [tx, ty] = regTargets[i];
    ctx.beginPath();
    ctx.arc(tx + 0.5, ty + 0.5, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillRect(tx - 10, ty, 20, 1);
    ctx.fillRect(tx, ty - 10, 1, 20);
  }

  // 6. Clipped Sky Aperture (x=80, y=80, w=1440, h=672)
  const proj = computePostcardProjection(snapshot);
  const anySolo = Boolean(
    snapshot && Array.isArray(snapshot.bodies) && snapshot.bodies.some((b) => b && !b.isStar && b.solo)
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(POSTCARD_SKY_RECT.x, POSTCARD_SKY_RECT.y, POSTCARD_SKY_RECT.w, POSTCARD_SKY_RECT.h);
  ctx.clip();

  renderSkySceneTo2D(ctx, {
    originX: POSTCARD_SKY_RECT.x,
    originY: POSTCARD_SKY_RECT.y,
    width: POSTCARD_SKY_RECT.w,
    height: POSTCARD_SKY_RECT.h,
    cx: proj.cx,
    cy: proj.cy,
    skyRadius: proj.skyRadius,
    scale: proj.scale,
    isMobile: false,
    themeMix: isDaylight ? 1.0 : 0.0,
    timeSec: Number.isFinite(options.timeSec) ? options.timeSec : 0,
    plasmaTimeSec: Number.isFinite(options.plasmaTimeSec) ? options.plasmaTimeSec : 0,
    sunRotRad: 0,
    reticleRotRad: 0,
    reducedMotion: false,
    snapshot,
    ringRadii: options.ringRadii || computeDefaultHarmonicRings(),
    highlightRingRadius: 0,
    pulses: [],
    trails: trailBuffers || [],
    hoveredBodyId: null,
    reticleBodyId: null,
    reticleDrawProgress: 0,
    reticleAlpha: 0,
    anySolo,
    preview: null,
    slingOriginWorld: null,
    slingPointerWorld: null,
    slingCancelArmed: false,
    skipBackdrop: false,
    includeHeroStars: true
  });
  ctx.restore();

  // 7. Aperture 1px rule inside the aperture edge (@ 56% alpha)
  ctx.fillStyle = hexToRgba(pp.apertureRule, pp.apertureRuleAlpha);
  ctx.fillRect(80, 80, 1440, 1);   // top
  ctx.fillRect(80, 751, 1440, 1);  // bottom (80 + 672 - 1 = 751)
  ctx.fillRect(80, 80, 1, 672);    // left
  ctx.fillRect(1519, 80, 1, 672);  // right (80 + 1440 - 1 = 1519)

  // 8. Aperture degree ticks — top & bottom edges pointing inward (72 divisions = 5 deg each, k=1..71)
  ctx.fillStyle = hexToRgba(pp.apertureTicks, pp.apertureTicksAlpha);
  for (let k = 1; k <= 71; k += 1) {
    const x = 80 + 20 * k;
    const len = k % 6 === 0 ? 8 : 4;
    ctx.fillRect(x, 81, 1, len);           // top edge inward
    ctx.fillRect(x, 751 - len, 1, len);    // bottom edge inward
  }

  // 9. Colophon Band (y in [776, 920), exact baselines 804/824/832/860/884/908)
  const titleText = sanitizePostcardText(copyMeta.title || "Winter Solstice", 60);
  const epigraphText = sanitizePostcardText(copyMeta.epigraph || "", 120);
  const tuningText = sanitizePostcardText(copyMeta.tuningLine || "", 80);
  const ratiosText = sanitizePostcardText(copyMeta.ratiosLine || "", 80);
  const dateText = sanitizePostcardText(copyMeta.dateLine || "", 80);
  const sigText = sanitizePostcardText(copyMeta.signature || "Composed in CARILLON", 60).toUpperCase();

  ctx.textBaseline = "alphabetic";

  // P1 Title — left x=80, baseline 824, max-w 760
  if (titleText) {
    ctx.textAlign = "left";
    ctx.font = `400 44px ${SERIF_FONT_STACK}`;
    ctx.fillStyle = pp.title;
    ctx.fillText(titleText, 80, POSTCARD_BASELINES.title, POSTCARD_TITLE_MAX_WIDTH);
  }

  // P2 Epigraph — left x=80, baseline 860, max-w 760 (only when non-empty / untouched preset)
  if (epigraphText) {
    ctx.textAlign = "left";
    ctx.font = `italic 400 20px ${SERIF_FONT_STACK}`;
    ctx.fillStyle = pp.epigraph;
    ctx.fillText(epigraphText, 80, POSTCARD_BASELINES.epigraph, POSTCARD_TITLE_MAX_WIDTH);
  }

  // P3 Right Data Column — right-aligned x=1520
  ctx.textAlign = "right";
  ctx.font = `400 20px ${SERIF_FONT_STACK}`;
  ctx.fillStyle = pp.data;

  // Omit ratiosLine if empty or measured width > 520px (UX_SPEC §13.2)
  let showRatios = false;
  if (ratiosText) {
    const measured =
      typeof ctx.measureText === "function" ? ctx.measureText(ratiosText).width : ratiosText.length * 10;
    if (measured <= POSTCARD_RATIOS_MAX_WIDTH) {
      showRatios = true;
    }
  }

  if (tuningText) {
    const tuningBaseline = showRatios
      ? POSTCARD_BASELINES.tuningWithRatios
      : POSTCARD_BASELINES.tuningNoRatios;
    ctx.fillText(tuningText, 1520, tuningBaseline);
  }

  if (showRatios) {
    ctx.fillText(ratiosText, 1520, POSTCARD_BASELINES.ratios);
  }

  if (dateText) {
    ctx.fillText(dateText, 1520, POSTCARD_BASELINES.date);
  }

  // Colophon 1px hairline rule at row 884 (x [80, 1520))
  ctx.fillStyle = hexToRgba(pp.colophonRule, pp.colophonRuleAlpha);
  ctx.fillRect(80, POSTCARD_BASELINES.colophonRule, 1440, 1);

  // P4 Signature — centered x=800, baseline 908, UPPERCASE, letter-spacing 0.24em
  if (sigText) {
    ctx.textAlign = "center";
    ctx.font = `600 12px ${SANS_FONT_STACK}`;
    ctx.fillStyle = pp.signature;

    if (typeof ctx.letterSpacing === "string") {
      const prevSpacing = ctx.letterSpacing;
      ctx.letterSpacing = "0.24em";
      ctx.fillText(sigText, 800, POSTCARD_BASELINES.signature);
      ctx.letterSpacing = prevSpacing;
    } else if (
      typeof globalThis.CanvasRenderingContext2D === "function" &&
      ctx instanceof globalThis.CanvasRenderingContext2D &&
      typeof ctx.measureText === "function"
    ) {
      // Manual glyph spacing fallback for older real browser engines without ctx.letterSpacing
      const trackingPx = 12 * 0.24;
      const chars = Array.from(sigText);
      let totalW = 0;
      const widths = new Array(chars.length);
      for (let i = 0; i < chars.length; i += 1) {
        const w = ctx.measureText(chars[i]).width;
        widths[i] = w;
        totalW += w + (i < chars.length - 1 ? trackingPx : 0);
      }
      ctx.textAlign = "left";
      let cursorX = 800 - totalW * 0.5;
      for (let i = 0; i < chars.length; i += 1) {
        ctx.fillText(chars[i], cursorX, POSTCARD_BASELINES.signature);
        cursorX += widths[i] + trackingPx;
      }
    } else {
      ctx.fillText(sigText, 800, POSTCARD_BASELINES.signature);
    }
  }

  ctx.restore();
  return canvas;
}

/**
 * Create a fresh offscreen 1600×1000 canvas and render the engraved postcard plate onto it.
 */
export function createPostcardCanvas(snapshot, copyMeta = {}, trailBuffers = [], options = {}) {
  const factory =
    typeof options.createCanvas === "function"
      ? options.createCanvas
      : () => {
          if (typeof document === "undefined" || typeof document.createElement !== "function") {
            throw new Error("Offscreen canvas creation requires document or options.createCanvas");
          }
          return document.createElement("canvas");
        };
  const canvas = factory(POSTCARD_WIDTH, POSTCARD_HEIGHT);
  return renderPostcardPlate(canvas, snapshot, copyMeta, trailBuffers, options);
}

/**
 * Synchronous PNG data URL export ("data:image/png;base64,...").
 */
export function renderPostcardDataUrl(snapshot, copyMeta = {}, trailBuffers = [], options = {}) {
  const canvas = createPostcardCanvas(snapshot, copyMeta, trailBuffers, options);
  if (!canvas || typeof canvas.toDataURL !== "function") return "";
  return canvas.toDataURL("image/png");
}

/**
 * Asynchronous PNG Blob export for object-URL download (RT-R1).
 */
export function renderPostcardBlob(snapshot, copyMeta = {}, trailBuffers = [], options = {}) {
  const canvas = createPostcardCanvas(snapshot, copyMeta, trailBuffers, options);
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== "function") {
      reject(new Error("Canvas toBlob unavailable"));
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Postcard PNG encoding failed"));
    }, "image/png");
  });
}
