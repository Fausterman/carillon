/**
 * CARILLON — High-Craft Visual-Parity Canvas 2D Renderer & Shared Scene Painter
 *
 * Strictly aligns with:
 * - docs/SHADER_ART_DIRECTION.md §5 (Canvas 2D Parity Rules) & §6 (Postcard Option A)
 * - docs/DECLO_RULINGS_C2.md (R2: 40% muted/non-soloed trails)
 * - docs/UX_SPEC_CARILLON.md §6.14–§6.15, §9.3, §13.1
 *
 * Exports BOTH:
 * - `renderSkySceneTo2D(ctx, params)`: pure stateless painter usable on any clipped
 *   Canvas 2D context (including the 1600×1000 Postcard sky aperture!).
 * - `createCanvas2DRenderer(canvas, options)`: live interactive Canvas 2D backend with
 *   pre-rendered offscreen backdrop cache & tileable 256×256 cotton-rag grain pattern.
 */

import {
  DAYLIGHT_PALETTE,
  MIDNIGHT_PALETTE,
  computeDefaultHarmonicRings,
  getBodyRadiusCss,
  getMiniSkyScale,
  getStarRadiusCss,
  getTrailToken,
  hexToRgba,
  mixHexRgba
} from "./palettes.js";
import { clampArmBAngleDeg, getArmDirection } from "../engine/meridian.js";

const ARM_B_DETENTS_DEG = Object.freeze([90, 120, 180, 240, 270]);

/**
 * Deterministic Mulberry32 PRNG (identical starfield & cotton-rag grain across runs).
 * @param {number} seed
 */
export function createMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build deterministic starfield descriptor lists matching SHADER_ART_DIRECTION §4.1.1 counts
 * (~200 Plane A, ~85 Plane B, ~22 Plane C at 1440×900, scaled smoothly by viewport area).
 */
function generateStarfield(width, height, seed = 1789) {
  const rng = createMulberry32(seed);
  const areaScale = Math.max(0.35, Math.min(1.6, (width * height) / (1440 * 900)));
  const spectral = MIDNIGHT_PALETTE.starfieldSpectral;

  function pickTint(w) {
    if (w < 0.35) return spectral[0].hex;
    if (w < 0.72) return spectral[1].hex;
    if (w < 0.92) return spectral[2].hex;
    return spectral[3].hex;
  }

  const staticStars = [];
  const heroStars = [];

  const nA = Math.round(200 * areaScale);
  for (let i = 0; i < nA; i += 1) {
    staticStars.push({
      x: rng() * width,
      y: rng() * height,
      r: 0.45 + rng() * 0.40,
      alpha: 0.18 + rng() * 0.24,
      color: pickTint(rng()),
      parallax: 2.0
    });
  }

  const nB = Math.round(85 * areaScale);
  for (let i = 0; i < nB; i += 1) {
    staticStars.push({
      x: rng() * width,
      y: rng() * height,
      r: 0.85 + rng() * 0.50,
      alpha: 0.40 + rng() * 0.32,
      color: pickTint(rng()),
      parallax: 5.0
    });
  }

  const nC = Math.round(22 * areaScale);
  for (let i = 0; i < nC; i += 1) {
    heroStars.push({
      x: rng() * width,
      y: rng() * height,
      r: 1.35 + rng() * 0.70,
      alpha: 0.68 + rng() * 0.24,
      color: pickTint(rng()),
      phase: rng() * Math.PI * 2,
      speed: 0.45 + rng() * 0.85,
      parallax: 8.5
    });
  }

  return { staticStars, heroStars };
}

/**
 * Draw 4-point concave astroid cartographic star (Daylight copperplate folio).
 */
function drawAstroidStar(ctx, x, y, r, color, alpha, rotRad = 0) {
  ctx.save();
  ctx.translate(x, y);
  if (rotRad !== 0) {
    ctx.rotate(rotRad);
  }
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.quadraticCurveTo(0, 0, 0, r);
  ctx.quadraticCurveTo(0, 0, -r, 0);
  ctx.quadraticCurveTo(0, 0, 0, -r);
  ctx.closePath();
  ctx.fillStyle = hexToRgba(color, alpha);
  ctx.fill();
  ctx.restore();
}

/**
 * Create a 256×256 tileable seeded cotton-paper grain CanvasPattern (Daylight Atelier).
 */
function buildCottonGrainPattern(ctx, createOffscreen) {
  if (typeof ctx.createPattern !== "function") return null;
  const tile = createOffscreen ? createOffscreen(256, 256) : null;
  if (!tile) return null;
  const tctx = tile.getContext && tile.getContext("2d");
  if (!tctx || typeof tctx.createImageData !== "function") return null;

  const img = tctx.createImageData(256, 256);
  const data = img.data;
  const rng = createMulberry32(20261224);
  for (let y = 0; y < 256; y += 1) {
    const laid = Math.sin((y / 26) * Math.PI * 2) * 1.1;
    for (let x = 0; x < 256; x += 1) {
      const idx = (y * 256 + x) * 4;
      const n = (rng() - 0.5) * 8.0; // ±4/255 warm cotton tooth
      const v = Math.max(0, Math.min(255, Math.round(128 + n - laid)));
      data[idx] = Math.min(255, v + 3);
      data[idx + 1] = v;
      data[idx + 2] = Math.max(0, v - 5);
      data[idx + 3] = 18;
    }
  }
  tctx.putImageData(img, 0, 0);
  return ctx.createPattern(tile, "repeat");
}

/**
 * Paint the sky backdrop (radial vignette + stars or cotton-rag folio + compass bezel).
 */
export function drawSkyBackdrop2D(ctx, opts) {
  const {
    originX = 0,
    originY = 0,
    width,
    height,
    cx,
    cy,
    skyRadius,
    themeMix,
    starCount,
    grainPattern = null,
    starfield = null,
    includeHeroStars = false
  } = opts;

  const isDaylight = themeMix >= 0.5;
  const maxR = Math.hypot(Math.max(cx - originX, originX + width - cx), Math.max(cy - originY, originY + height - cy));

  // Opaque radial gradient backdrop
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(maxR, 1));
  if (themeMix <= 0.001) {
    grad.addColorStop(0.0, MIDNIGHT_PALETTE.skyCenter.hex);
    grad.addColorStop(0.48, MIDNIGHT_PALETTE.skyMid.hex);
    grad.addColorStop(1.0, MIDNIGHT_PALETTE.skyEdge.hex);
  } else if (themeMix >= 0.999) {
    grad.addColorStop(0.0, DAYLIGHT_PALETTE.skyCenter.hex);
    grad.addColorStop(0.48, DAYLIGHT_PALETTE.skyMid.hex);
    grad.addColorStop(0.80, DAYLIGHT_PALETTE.skyEdge.hex);
    grad.addColorStop(1.0, DAYLIGHT_PALETTE.skyCorner.hex);
  } else {
    grad.addColorStop(0.0, mixHexRgba(MIDNIGHT_PALETTE.skyCenter.hex, DAYLIGHT_PALETTE.skyCenter.hex, themeMix));
    grad.addColorStop(0.48, mixHexRgba(MIDNIGHT_PALETTE.skyMid.hex, DAYLIGHT_PALETTE.skyMid.hex, themeMix));
    grad.addColorStop(0.82, mixHexRgba(MIDNIGHT_PALETTE.skyEdge.hex, DAYLIGHT_PALETTE.skyEdge.hex, themeMix));
    grad.addColorStop(1.0, mixHexRgba(MIDNIGHT_PALETTE.skyCorner.hex, DAYLIGHT_PALETTE.skyCorner.hex, themeMix));
  }

  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.fillStyle = grad;
  ctx.fillRect(originX, originY, width, height);

  if (!isDaylight) {
    const mnWeight = 1 - Math.max(0, Math.min(1, (themeMix - 0.35) / 0.20));
    // Subtle Prussian / Plum nebula silk veils
    const neb1 = ctx.createRadialGradient(cx - skyRadius * 0.45, cy - skyRadius * 0.25, 0, cx - skyRadius * 0.45, cy - skyRadius * 0.25, skyRadius * 0.95);
    neb1.addColorStop(0, hexToRgba(MIDNIGHT_PALETTE.nebulaCool.hex, 0.14 * mnWeight));
    neb1.addColorStop(1, hexToRgba(MIDNIGHT_PALETTE.nebulaCool.hex, 0));
    ctx.fillStyle = neb1;
    ctx.fillRect(originX, originY, width, height);

    const neb2 = ctx.createRadialGradient(cx + skyRadius * 0.48, cy + skyRadius * 0.22, 0, cx + skyRadius * 0.48, cy + skyRadius * 0.22, skyRadius * 0.85);
    neb2.addColorStop(0, hexToRgba(MIDNIGHT_PALETTE.nebulaWarm.hex, 0.11 * mnWeight));
    neb2.addColorStop(1, hexToRgba(MIDNIGHT_PALETTE.nebulaWarm.hex, 0));
    ctx.fillStyle = neb2;
    ctx.fillRect(originX, originY, width, height);

    // Static Plane A + B stars (and optionally Plane C for postcard print)
    const sf = starfield || generateStarfield(width, height, 1789);
    const exclR = starCount > 0 ? Math.min(width, height) * 0.14 : 0;

    for (let i = 0; i < sf.staticStars.length; i += 1) {
      const s = sf.staticStars[i];
      const sx = originX + s.x;
      const sy = originY + s.y;
      if (exclR > 0 && Math.hypot(sx - cx, sy - cy) < exclR) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(s.color, s.alpha * mnWeight);
      ctx.fill();
    }

    if (includeHeroStars) {
      for (let i = 0; i < sf.heroStars.length; i += 1) {
        const s = sf.heroStars[i];
        const sx = originX + s.x;
        const sy = originY + s.y;
        if (exclR > 0 && Math.hypot(sx - cx, sy - cy) < exclR) continue;
        drawHeroStar2D(ctx, sx, sy, s.r, s.color, s.alpha * mnWeight);
      }
    }
  } else {
    const dlWeight = Math.max(0, Math.min(1, (themeMix - 0.45) / 0.20));

    // Cotton-rag paper texture overlay
    if (grainPattern) {
      ctx.save();
      ctx.globalAlpha = dlWeight;
      ctx.fillStyle = grainPattern;
      ctx.fillRect(originX, originY, width, height);
      ctx.restore();
    }

    // Copperplate outer compass double bezel (0.96 * skyRadius)
    const rComp = skyRadius * 0.96;
    ctx.strokeStyle = hexToRgba(DAYLIGHT_PALETTE.brassPrimary.hex, 0.22 * dlWeight);
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.arc(cx, cy, rComp, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, rComp + 5.0, 0, Math.PI * 2);
    ctx.stroke();

    // 72 minor 5-deg ticks & 12 major 30-deg ticks
    for (let k = 0; k < 72; k += 1) {
      const a = (k / 72) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const isMajor = k % 6 === 0;
      const len = isMajor ? 9.0 : 4.0;
      ctx.beginPath();
      ctx.moveTo(cx + ca * rComp, cy + sa * rComp);
      ctx.lineTo(cx + ca * (rComp + len), cy + sa * (rComp + len));
      ctx.strokeStyle = isMajor
        ? hexToRgba(DAYLIGHT_PALETTE.brassStrong.hex, 0.34 * dlWeight)
        : hexToRgba(DAYLIGHT_PALETTE.brassPrimary.hex, 0.20 * dlWeight);
      ctx.lineWidth = isMajor ? 1.05 : 0.70;
      ctx.stroke();
    }

    // 4 cardinal diamond finials
    ctx.fillStyle = hexToRgba(DAYLIGHT_PALETTE.brassStrong.hex, 0.42 * dlWeight);
    for (let c = 0; c < 4; c += 1) {
      const a = c * Math.PI * 0.5;
      const dx = cx + Math.cos(a) * (rComp + 11.0);
      const dy = cy + Math.sin(a) * (rComp + 11.0);
      ctx.beginPath();
      ctx.moveTo(dx, dy - 3.5);
      ctx.lineTo(dx + 3.5, dy);
      ctx.lineTo(dx, dy + 3.5);
      ctx.lineTo(dx - 3.5, dy);
      ctx.closePath();
      ctx.fill();
    }

    // ~26 static cartographic engraved stars
    const rng = createMulberry32(4117);
    const minD = Math.min(width, height) * 0.20;
    const maxD = Math.min(width, height) * 0.95;
    for (let i = 0; i < 26; i += 1) {
      const sx = originX + rng() * width;
      const sy = originY + rng() * height;
      const dist = Math.hypot(sx - cx, sy - cy);
      if (dist < minD || dist > maxD) continue;
      const w = rng();
      const rn = rng();
      if (w > 0.45) {
        drawAstroidStar(ctx, sx, sy, 3.2 + rn * 2.3, DAYLIGHT_PALETTE.brassStrong.hex, (0.16 + rn * 0.12) * dlWeight);
      } else {
        const alpha = (0.18 + rn * 0.08) * dlWeight;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.1, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(DAYLIGHT_PALETTE.brassStrong.hex, alpha);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(DAYLIGHT_PALETTE.brassStrong.hex, alpha * 0.85);
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}

function drawHeroStar2D(ctx, x, y, r, color, alpha) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(color, alpha);
  ctx.fill();

  // Delicate 4-point diffraction crosshair
  const arm = r * 4.2;
  ctx.strokeStyle = hexToRgba(color, alpha * 0.24);
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(x - arm, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x, y - arm);
  ctx.lineTo(x, y + arm);
  ctx.stroke();
}

/**
 * Draw Pass 1 & 2: Astrolabe Concentric Rings, Cardinal Ticks, Golden Solstice Meridian & Pulses.
 */
function drawAstrolabeAndMeridian2D(ctx, params) {
  const {
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    reducedMotion,
    starCount,
    starClearCss,
    ringRadii,
    highlightRingRadius,
    pulses,
    secondArm = null,
    armHandleStateCode = 0,
    armSnappedDetent = null
  } = params;

  const isDaylight = themeMix >= 0.5;
  const ringHex = isDaylight ? DAYLIGHT_PALETTE.brassPrimary.hex : MIDNIGHT_PALETTE.brassPrimary.hex;
  const strongHex = isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassStrong.hex;
  const rings = ringRadii || computeDefaultHarmonicRings();

  ctx.save();

  // Concentric harmonic scale rings
  for (let k = 0; k < rings.length; k += 1) {
    const rk = rings[k];
    if (!rk || rk <= 0) continue;
    const rCss = rk * scale;
    const isTonic = k === 0 || k === 3 || k === 7;
    ctx.beginPath();
    ctx.arc(cx, cy, rCss, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(ringHex, isTonic ? (isDaylight ? 0.22 : 0.16) : (isDaylight ? 0.12 : 0.085));
    ctx.lineWidth = isTonic ? 1.0 : 0.75;
    ctx.stroke();
  }

  // Highlighted Tune Orbit ring
  if (highlightRingRadius && highlightRingRadius > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, highlightRingRadius * scale, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(strongHex, isDaylight ? 0.48 : 0.42);
    ctx.lineWidth = 1.35;
    ctx.stroke();
  }

  const rOuterCss = (rings[rings.length - 1] || 3.85) * scale;

  // Outermost ring ticks: 72 minor (5 deg), 12 major (30 deg)
  for (let k = 0; k < 72; k += 1) {
    const a = (k / 72) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const isMajor = k % 6 === 0;
    const len = isMajor ? 8.5 : 4.0;
    ctx.beginPath();
    ctx.moveTo(cx + ca * rOuterCss, cy + sa * rOuterCss);
    ctx.lineTo(cx + ca * (rOuterCss + len), cy + sa * (rOuterCss + len));
    ctx.strokeStyle = isMajor
      ? hexToRgba(strongHex, isDaylight ? 0.36 : 0.28)
      : hexToRgba(ringHex, isDaylight ? 0.24 : 0.16);
    ctx.lineWidth = isMajor ? 1.05 : 0.70;
    ctx.stroke();
  }

  // Horizontal Equinox hairline (outside starClearCss)
  if (rOuterCss > starClearCss) {
    ctx.strokeStyle = hexToRgba(ringHex, isDaylight ? 0.12 : 0.075);
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(cx - rOuterCss, cy);
    ctx.lineTo(cx - starClearCss, cy);
    ctx.moveTo(cx + starClearCss, cy);
    ctx.lineTo(cx + rOuterCss, cy);
    ctx.stroke();
  }

  // Figure-8 Waltz center compass rose (starCount === 0)
  if (starCount === 0) {
    ctx.strokeStyle = hexToRgba(ringHex, 0.26);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 10.0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 13.5, cy); ctx.lineTo(cx - 6.0, cy);
    ctx.moveTo(cx + 6.0, cy); ctx.lineTo(cx + 13.5, cy);
    ctx.moveTo(cx, cy - 13.5); ctx.lineTo(cx, cy - 6.0);
    ctx.moveTo(cx, cy + 6.0); ctx.lineTo(cx, cy + 13.5);
    ctx.stroke();
  }

  // Golden Solstice Meridian (12 o'clock: screen y goes UP from cy - starClearCss to cy - (rOuterCss + 12))
  const merTopY = cy - (rOuterCss + 12.0);
  const merBotY = cy - starClearCss;

  if (merBotY > merTopY) {
    if (!isDaylight) {
      // Soft golden wire bloom
      const aura = ctx.createLinearGradient(cx - 7, 0, cx + 7, 0);
      aura.addColorStop(0, hexToRgba(MIDNIGHT_PALETTE.brassPrimary.hex, 0));
      aura.addColorStop(0.5, hexToRgba(MIDNIGHT_PALETTE.brassPrimary.hex, 0.14));
      aura.addColorStop(1, hexToRgba(MIDNIGHT_PALETTE.brassPrimary.hex, 0));
      ctx.fillStyle = aura;
      ctx.fillRect(cx - 7, merTopY, 14, merBotY - merTopY);
    } else {
      // Daylight +1.5px parallel gilt accent
      ctx.beginPath();
      ctx.moveTo(cx + 1.5, merTopY + 4);
      ctx.lineTo(cx + 1.5, merBotY - 4);
      ctx.strokeStyle = hexToRgba(DAYLIGHT_PALETTE.brassGiltLeaf.hex, 0.28);
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }

    // Core brass meridian wire
    ctx.beginPath();
    ctx.moveTo(cx, merTopY + 4);
    ctx.lineTo(cx, merBotY);
    ctx.strokeStyle = hexToRgba(strongHex, isDaylight ? 0.56 : 0.44);
    ctx.lineWidth = 1.35;
    ctx.stroke();

    // Solstice Finial hollow brass diamond at top of meridian
    ctx.beginPath();
    ctx.moveTo(cx, merTopY - 4.5);
    ctx.lineTo(cx + 4.5, merTopY);
    ctx.lineTo(cx, merTopY + 4.5);
    ctx.lineTo(cx - 4.5, merTopY);
    ctx.closePath();
    ctx.strokeStyle = hexToRgba(strongHex, isDaylight ? 0.85 : 0.78);
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }

  // Lower Counter-Meridian (6 o'clock quiet reference axis)
  if (rOuterCss > starClearCss) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + starClearCss);
    ctx.lineTo(cx, cy + rOuterCss);
    ctx.strokeStyle = hexToRgba(ringHex, isDaylight ? 0.18 : 0.13);
    ctx.lineWidth = 0.85;
    ctx.stroke();
  }

  // Pass 2b: Rotatable Second Meridian Arm ("Arm B", CARILLON v1.1 — visual parity with WebGL2)
  // Zero pixels & zero Canvas 2D calls when secondArm is absent or disabled (TC-11.1.8)!
  let armBDir = null;
  let armBShaftEnd = rOuterCss + 5.5;
  if (secondArm && secondArm.enabled === true) {
    const mini = getMiniSkyScale(skyRadius);
    const rawDeg = Number.isFinite(secondArm.angleDeg) ? secondArm.angleDeg : secondArm.thetaDeg;
    const angleDeg = clampArmBAngleDeg(rawDeg);
    armBDir = getArmDirection(angleDeg);
    // Right-handed world (+y UP) -> Canvas 2D (+y DOWN) via single-source-of-truth getArmDirection (MC-11-01(b))
    const ux = armBDir.dx;
    const uy = -armBDir.dy;
    const px = armBDir.px;
    const py = -armBDir.py;

    const rHandleTrackCss = rOuterCss + 12.0 * mini;
    const hState = Number.isInteger(secondArm.handleState) ? secondArm.handleState : (armHandleStateCode || 0);
    const snappedDeg =
      secondArm.snappedDeg !== undefined
        ? secondArm.snappedDeg
        : (Number.isFinite(armSnappedDetent) ? armSnappedDetent : -1);
    const isActiveH = hState >= 1;
    const isDragH = hState === 2;
    const hOuterR = (isDragH ? 8.0 : (isActiveH ? 7.5 : 6.5)) * mini;
    const hStroke = isDragH ? 2.0 : (isActiveH ? 1.75 : 1.5);
    // D-V11-15: Arm B rest needle alpha 0.54 (Midnight) / 0.58 (Daylight)
    const armAlpha = isDaylight
      ? (isDragH ? 0.86 : (isActiveH ? 0.72 : 0.58))
      : (isDragH ? 0.80 : (isActiveH ? 0.66 : 0.54));

    const armBPal = isDaylight ? DAYLIGHT_PALETTE.armB : MIDNIGHT_PALETTE.armB;
    const needleHex = armBPal.needle.hex;
    const hRestHex = armBPal.handleRest.hex;
    const hActHex = armBPal.handleActive.hex;
    const hDragHex = armBPal.handleDrag.hex;
    const hFillHex = armBPal.handleFill.hex;
    const hColorHex = isActiveH ? hActHex : hRestHex;
    const hAlpha = isActiveH ? 0.96 : 0.88;

    // 1. Travel guide arc [15°, 345°] during hover / drag / focus (+ 15°/345° end-stop ticks)
    if (isActiveH) {
      const d15 = getArmDirection(15);
      const d345 = getArmDirection(345);
      const startA = Math.atan2(-d15.dy, d15.dx);
      const rawEndA = Math.atan2(-d345.dy, d345.dx);
      const endA = rawEndA <= startA ? rawEndA + Math.PI * 2 : rawEndA;
      ctx.beginPath();
      ctx.arc(cx, cy, rHandleTrackCss, startA, endA);
      ctx.strokeStyle = hexToRgba(hRestHex, isDragH ? 0.30 : 0.22);
      ctx.lineWidth = 0.75;
      ctx.stroke();

      if (isDragH || hState === 3) {
        const stopDirs = [d15, d345];
        ctx.strokeStyle = hexToRgba(hActHex, 0.65);
        ctx.lineWidth = 1.1;
        for (let s = 0; s < stopDirs.length; s += 1) {
          const sd = stopDirs[s];
          const sux = sd.dx;
          const suy = -sd.dy;
          ctx.beginPath();
          ctx.moveTo(cx + sux * (rHandleTrackCss - 3.5 * mini), cy + suy * (rHandleTrackCss - 3.5 * mini));
          ctx.lineTo(cx + sux * (rHandleTrackCss + 3.5 * mini), cy + suy * (rHandleTrackCss + 3.5 * mini));
          ctx.stroke();
        }
      }
    }

    // 2. Five magnetic detent notches & beads (90, 120, 180, 240, 270 deg)
    const detBaseA = isActiveH ? (isDaylight ? 0.68 : 0.64) : (isDaylight ? 0.40 : 0.36);
    for (let k = 0; k < ARM_B_DETENTS_DEG.length; k += 1) {
      const detDeg = ARM_B_DETENTS_DEG[k];
      const dd = getArmDirection(detDeg);
      const dux = dd.dx;
      const duy = -dd.dy;

      // Radial detent notch (rOuterCss .. rOuterCss + 5.5 * mini)
      ctx.beginPath();
      ctx.moveTo(cx + dux * rOuterCss, cy + duy * rOuterCss);
      ctx.lineTo(cx + dux * (rOuterCss + 5.5 * mini), cy + duy * (rOuterCss + 5.5 * mini));
      ctx.strokeStyle = hexToRgba(hRestHex, detBaseA * 0.85);
      ctx.lineWidth = 1.15;
      ctx.stroke();

      const bx = cx + dux * (rOuterCss + 7.5 * mini);
      const by = cy + duy * (rOuterCss + 7.5 * mini);
      const isSnap = Math.abs(snappedDeg - detDeg) < 0.1;
      if (isSnap) {
        const dr = 3.0 * mini;
        ctx.beginPath();
        ctx.moveTo(bx, by - dr);
        ctx.lineTo(bx + dr, by);
        ctx.lineTo(bx, by + dr);
        ctx.lineTo(bx - dr, by);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(hDragHex, 0.95);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(bx, by, 1.8 * mini, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(hRestHex, detBaseA);
        ctx.fill();
      }
    }

    // 3. Arm B 1.00px antique-brass needle shaft (stops strictly at rHandleTrackCss - hOuterR: G13!)
    const shaftStart = starClearCss;
    armBShaftEnd = rHandleTrackCss - hOuterR;
    if (armBShaftEnd > shaftStart) {
      const sx0 = cx + ux * shaftStart;
      const sy0 = cy + uy * shaftStart;
      const sx1 = cx + ux * armBShaftEnd;
      const sy1 = cy + uy * armBShaftEnd;
      if (!isDaylight) {
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.strokeStyle = hexToRgba(armBPal.aura.hex, 0.08);
        ctx.lineWidth = 8.0;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(sx0, sy0);
      ctx.lineTo(sx1, sy1);
      ctx.strokeStyle = hexToRgba(needleHex, armAlpha);
      ctx.lineWidth = 1.0;
      ctx.stroke();
    }

    // Inner watchmaker collet bead at starClearCss + 6.0 * mini
    const colletR = starClearCss + 6.0 * mini;
    ctx.beginPath();
    ctx.arc(cx + ux * colletR, cy + uy * colletR, 2.0 * mini, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(hRestHex, isDaylight ? 0.72 : 0.65);
    ctx.fill();

    // 4. Open Circular Brass Compass Ring Handle at (hx, hy) (ZERO canvas focus ring per D-V11-12!)
    const hx = cx + ux * rHandleTrackCss;
    const hy = cy + uy * rHandleTrackCss;

    // Interior aperture mask
    const innerR = Math.max(hOuterR - hStroke * 0.5, 1.0);
    ctx.beginPath();
    ctx.arc(hx, hy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = isDragH
      ? mixHexRgba(
          hFillHex,
          isDaylight ? DAYLIGHT_PALETTE.brassSpark.hex : MIDNIGHT_PALETTE.brassStrong.hex,
          0.24,
          isDaylight ? 0.82 : 0.72
        )
      : hexToRgba(hFillHex, isDaylight ? 0.82 : 0.72);
    ctx.fill();

    // Circular bezel stroke
    ctx.beginPath();
    ctx.arc(hx, hy, hOuterR, 0, Math.PI * 2);
    ctx.strokeStyle = hexToRgba(hColorHex, hAlpha);
    ctx.lineWidth = hStroke;
    ctx.stroke();

    // Two micro tangential knurled grip ears along +/- (px, py)
    const earStart = hOuterR;
    const earEnd = hOuterR + 2.2 * mini;
    ctx.beginPath();
    ctx.moveTo(hx + px * earStart, hy + py * earStart);
    ctx.lineTo(hx + px * earEnd, hy + py * earEnd);
    ctx.moveTo(hx - px * earStart, hy - py * earStart);
    ctx.lineTo(hx - px * earEnd, hy - py * earEnd);
    ctx.strokeStyle = hexToRgba(hColorHex, hAlpha * 0.85);
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // Centered pivot dot
    ctx.beginPath();
    ctx.arc(hx, hy, (isDragH ? 2.0 : 1.5) * mini, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(isDragH ? hDragHex : hColorHex, 0.85);
    ctx.fill();

    // Hover halo ONLY on pointer hover (hState === 1); DOM CSS owns keyboard focus ring (D-V11-12)
    if (hState === 1) {
      ctx.beginPath();
      ctx.arc(hx, hy, 11.0 * mini, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(hActHex, isDaylight ? 0.20 : 0.26);
      ctx.lineWidth = 1.0;
      ctx.stroke();
    }
    // Calm snap confirmation ring during active detent drag
    if (isDragH && snappedDeg > 0) {
      ctx.beginPath();
      ctx.arc(hx, hy, 12.5 * mini, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(hDragHex, 0.78);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  }

  // Active crossing pulses & merge ripples
  if (pulses && pulses.length > 0) {
    ctx.save();
    ctx.globalCompositeOperation = isDaylight ? "source-over" : "lighter";
    for (let i = 0; i < pulses.length; i += 1) {
      const p = pulses[i];
      if (!p || p.ageSec < 0 || p.ageSec > 1.20 || p.intensity <= 0) continue;
      const px = cx + p.worldX * scale;
      const py = cy - p.worldY * scale;
      const isArmBPulse = Boolean(p.isMeridian && p.arm === "secondary");

      if (reducedMotion) {
        if (p.ageSec <= 0.45) {
          const att = Math.min(1, p.ageSec / 0.045);
          const dec = p.ageSec <= 0.18 ? 1 : Math.max(0, 1 - (p.ageSec - 0.18) / 0.24);
          const env = att * dec * p.intensity * 0.55;
          const rg = ctx.createRadialGradient(px, py, 0, px, py, 22);
          const col = isArmBPulse
            ? (isDaylight ? DAYLIGHT_PALETTE.armB.aura.hex : MIDNIGHT_PALETTE.armB.needle.hex)
            : (isDaylight ? DAYLIGHT_PALETTE.brassSpark.hex : MIDNIGHT_PALETTE.brassStrong.hex);
          rg.addColorStop(0, hexToRgba(col, env));
          rg.addColorStop(1, hexToRgba(col, 0));
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(px, py, 22, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }

      const age = p.ageSec;
      const att = Math.min(1, age / 0.045);

      if (isArmBPulse) {
        if (age > 1.08) continue;
        const tailCutB = age < 0.86 ? 1 : Math.max(0, 1 - (age - 0.86) / 0.19);
        const envB = att * Math.exp(-age * 3.65) * tailCutB * p.intensity;
        if (envB <= 0.002) continue;

        // Localized rotated Arm B wire shimmer along armBDir (while Arm B is enabled)
        if (armBDir) {
          const ux = armBDir.dx;
          const uy = -armBDir.dy;
          const pulseAlong = p.worldX * scale * armBDir.dx + p.worldY * scale * armBDir.dy;
          const sigmaL = 16.0 + 56.0 * Math.sqrt(age);
          const r0 = Math.max(starClearCss, pulseAlong - sigmaL * 1.4);
          const r1 = Math.min(armBShaftEnd, pulseAlong + sigmaL * 1.4);
          if (r1 > r0) {
            const x0 = cx + ux * r0;
            const y0 = cy + uy * r0;
            const x1 = cx + ux * r1;
            const y1 = cy + uy * r1;
            const midStop = Math.max(0.05, Math.min(0.95, (pulseAlong - r0) / (r1 - r0)));
            const shimHex = isDaylight ? DAYLIGHT_PALETTE.armB.aura.hex : MIDNIGHT_PALETTE.armB.spark.hex;
            const haloHex = isDaylight ? DAYLIGHT_PALETTE.washAmber.hex : MIDNIGHT_PALETTE.armB.needle.hex;

            const hg = ctx.createLinearGradient(x0, y0, x1, y1);
            hg.addColorStop(0, hexToRgba(haloHex, 0));
            hg.addColorStop(midStop, hexToRgba(haloHex, envB * 0.28));
            hg.addColorStop(1, hexToRgba(haloHex, 0));
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.strokeStyle = hg;
            ctx.lineWidth = 22.0;
            ctx.stroke();

            const vg = ctx.createLinearGradient(x0, y0, x1, y1);
            vg.addColorStop(0, hexToRgba(shimHex, 0));
            vg.addColorStop(midStop, hexToRgba(shimHex, envB * (isDaylight ? 0.70 : 0.85)));
            vg.addColorStop(1, hexToRgba(shimHex, 0));
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.strokeStyle = vg;
            ctx.lineWidth = 4.5;
            ctx.stroke();
          }
        }

        // Tighter expanding echo ripples (1.05s)
        const r1B = 5.5 + 44.0 * (1 - Math.exp(-age * 4.5));
        const w1B = 1.40 + (0.65 - 1.40) * Math.min(1, age / 1.05);
        const armBPrimHex = isDaylight ? DAYLIGHT_PALETTE.armB.needle.hex : MIDNIGHT_PALETTE.armB.needle.hex;
        const armBAuraHex = isDaylight ? DAYLIGHT_PALETTE.armB.aura.hex : MIDNIGHT_PALETTE.armB.aura.hex;
        ctx.beginPath();
        ctx.arc(px, py, r1B, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(armBPrimHex, envB * (isDaylight ? 0.64 : 0.74));
        ctx.lineWidth = w1B;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(px, py, r1B * 0.62, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(armBAuraHex, envB * (isDaylight ? 0.38 : 0.25));
        ctx.lineWidth = w1B * 0.85;
        ctx.stroke();
        continue;
      }

      const tailCut = age < 0.95 ? 1 : Math.max(0, 1 - (age - 0.95) / 0.20);
      const env = att * Math.exp(-age * 3.35) * tailCut * p.intensity;
      if (env <= 0.002) continue;

      // Localized Meridian wire shimmer (only for Arm A meridian crossings)
      if (p.isMeridian) {
        const sigmaY = 18.0 + 62.0 * Math.sqrt(age);
        const y0 = Math.max(merTopY, py - sigmaY * 1.4);
        const y1 = Math.min(merBotY, py + sigmaY * 1.4);
        if (y1 > y0) {
          const vg = ctx.createLinearGradient(cx, y0, cx, y1);
          const shimHex = isDaylight ? DAYLIGHT_PALETTE.brassSpark.hex : MIDNIGHT_PALETTE.brassSpark.hex;
          const midStop = Math.max(0.05, Math.min(0.95, (py - y0) / (y1 - y0)));
          vg.addColorStop(0, hexToRgba(shimHex, 0));
          vg.addColorStop(midStop, hexToRgba(shimHex, env * (isDaylight ? 0.72 : 0.92)));
          vg.addColorStop(1, hexToRgba(shimHex, 0));
          ctx.fillStyle = vg;
          ctx.fillRect(cx - 2.5, y0, 5.0, y1 - y0);

          const hg = ctx.createLinearGradient(cx - 14, 0, cx + 14, 0);
          const haloHex = isDaylight ? DAYLIGHT_PALETTE.washAmber.hex : MIDNIGHT_PALETTE.brassStrong.hex;
          hg.addColorStop(0, hexToRgba(haloHex, 0));
          hg.addColorStop(0.5, hexToRgba(haloHex, env * 0.30));
          hg.addColorStop(1, hexToRgba(haloHex, 0));
          ctx.fillStyle = hg;
          ctx.fillRect(cx - 14, y0, 28, y1 - y0);
        }
      }

      // Expanding primary & echo concentric brass ripples
      const r1 = 6.0 + 52.0 * (1 - Math.exp(-age * 4.2));
      const w1 = 1.65 + (0.75 - 1.65) * Math.min(1, age / 1.15);
      ctx.beginPath();
      ctx.arc(px, py, r1, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(strongHex, env * (isDaylight ? 0.68 : 0.78));
      ctx.lineWidth = w1;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px, py, r1 * 0.62, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(ringHex, env * (isDaylight ? 0.42 : 0.28));
      ctx.lineWidth = w1 * 0.85;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Draw Pass 3: Tapered Orbital Ribbon Trails (10 monotonic buckets + chord-flash + 40% dim).
 */
function drawTrails2D(ctx, params) {
  const { bodies, trails, cx, cy, scale, skyRadius, themeMix, reducedMotion, anySolo, isMobile } = params;
  if (!trails || trails.length === 0) return;

  const isDaylight = themeMix >= 0.5;
  const themeId = isDaylight ? "daylight" : "midnight";
  const flashHex = isDaylight ? DAYLIGHT_PALETTE.brassSpark.hex : MIDNIGHT_PALETTE.brassSpark.hex;

  ctx.save();
  ctx.globalCompositeOperation = isDaylight ? "source-over" : "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    if (!b || b.isStar) continue;
    let tb = null;
    for (let t = 0; t < trails.length; t += 1) {
      if (trails[t].bodyId === b.id) {
        tb = trails[t];
        break;
      }
    }
    if (!tb || tb.count < 2) continue;

    const rBody = getBodyRadiusCss(b.mass, b.archetype || 0, isMobile, b.triadIndex ?? -1, skyRadius);
    const wHead = isDaylight
      ? Math.max(1.4, Math.min(2.6, rBody * 0.26))
      : Math.max(1.8, Math.min(3.6, rBody * 0.34));
    const isDimmed = Boolean(b.muted) || (anySolo && !b.solo);
    const dimFactor = isDimmed ? 0.40 : 1.0; // R2 / UX_SPEC §6.15 exact 40%
    const chimeAge = isDimmed ? 999 : (Number.isFinite(b.lastChimeAge) ? b.lastChimeAge : 999);
    const trailHex = getTrailToken(themeId, b.archetype || 0, b.triadIndex ?? -1).hex;

    const nPts = tb.count;
    const maxCap = tb.maxCap;
    const buckets = 10;

    for (let bk = 0; bk < buckets; bk += 1) {
      const i0 = Math.floor((bk * (nPts - 1)) / buckets);
      const i1 = Math.floor(((bk + 1) * (nPts - 1)) / buckets);
      if (i1 <= i0) continue;

      const sMid = ((i0 + i1) * 0.5) / Math.max(nPts - 1, 1);
      const headFade = Math.min(1, sMid / 0.035);
      const tailFade = Math.pow(Math.max(0, 1 - sMid), 1.85);
      let flash = 0;
      if (chimeAge >= 0 && chimeAge <= 0.90 && !isDimmed) {
        const wavePos = chimeAge * 0.85;
        const dW = (sMid - wavePos) / 0.13;
        const env = Math.min(1, chimeAge / 0.04) * Math.exp(-chimeAge * 2.85) * (reducedMotion ? 0.35 : 1.0);
        flash = Math.exp(-(dW * dW)) * env;
      }

      const widthCss = wHead * (0.22 + 0.78 * Math.pow(Math.max(0, 1 - sMid), 1.35)) * (1 + 0.42 * flash);
      const alpha = ((isDaylight ? 0.42 : 0.58) * headFade * tailFade + flash * (isDaylight ? 0.28 : 0.36) * tailFade) * dimFactor;
      if (alpha <= 0.004) continue;

      ctx.beginPath();
      for (let k = i0; k <= i1; k += 1) {
        const rp = (tb.head - 1 - k + maxCap * 2) % maxCap;
        const sx = cx + tb.points[rp * 2] * scale;
        const sy = cy - tb.points[rp * 2 + 1] * scale;
        if (k === i0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.lineWidth = widthCss;
      ctx.strokeStyle = flash > 0.05
        ? mixHexRgba(trailHex, flashHex, flash * (isDaylight ? 0.58 : 0.68), alpha)
        : hexToRgba(trailHex, alpha);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Draw Pass 4: Sling Dashed Brass Preview Arc, Throw Cord, Origin Reticle & Markers.
 */
function drawSlingPreview2D(ctx, params) {
  const {
    cx,
    cy,
    scale,
    themeMix,
    timeSec,
    reducedMotion,
    preview,
    slingOriginWorld,
    slingPointerWorld,
    slingCancelArmed
  } = params;
  if (!slingOriginWorld) return;

  const isDaylight = themeMix >= 0.5;
  const pal = isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE;
  const ox = cx + slingOriginWorld.x * scale;
  const oy = cy - slingOriginWorld.y * scale;

  ctx.save();

  // Origin reticle + ghost preview disc
  const origHex = slingCancelArmed ? pal.cancelMuted.hex : pal.brassStrong.hex;
  ctx.beginPath();
  ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(origHex, 0.40);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(ox, oy, 7.0, 0, Math.PI * 2);
  ctx.strokeStyle = hexToRgba(origHex, 0.90);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  if (slingCancelArmed || !slingPointerWorld) {
    ctx.restore();
    return;
  }

  // Preview dashed arc
  if (preview && preview.points && preview.pointCount >= 2) {
    const isEscape = preview.regime === "escape";
    const isPlunge = preview.regime === "plunge";
    const isHarmonic = Boolean(preview.nearHarmonic) && !isEscape && !isPlunge;
    const arcHex =
      isEscape || isPlunge
        ? pal.escapeWarn.hex
        : isHarmonic
          ? (isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassSpark.hex)
          : pal.brassStrong.hex;

    ctx.save();
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(isEscape ? [6, 9] : [6, 5]);
    }
    ctx.lineDashOffset = reducedMotion ? 0 : -(timeSec * 18.0);
    ctx.lineWidth = isHarmonic ? 1.75 : 1.5;
    ctx.lineCap = "round";

    const count = Math.min(preview.pointCount, 180);
    const segs = 6;
    for (let s = 0; s < segs; s += 1) {
      const i0 = Math.floor((s * (count - 1)) / segs);
      const i1 = Math.floor(((s + 1) * (count - 1)) / segs);
      if (i1 <= i0) continue;
      const tMid = (s + 0.5) / segs;
      const alpha = 0.84 * (1 - (isEscape ? 0.85 : 0.64) * tMid);
      ctx.beginPath();
      for (let k = i0; k <= i1; k += 1) {
        const px = cx + preview.points[k * 2] * scale;
        const py = cy - preview.points[k * 2 + 1] * scale;
        if (k === i0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = hexToRgba(arcHex, alpha);
      ctx.stroke();
    }
    ctx.restore();

    // Perihelion filled diamond + perpendicular tick
    if (preview.perihelion) {
      const px = cx + preview.perihelion.x * scale;
      const py = cy - preview.perihelion.y * scale;
      const periHex = isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassSpark.hex;
      const radAngle = Math.atan2(py - cy, px - cx);
      ctx.save();
      ctx.translate(px, py);
      ctx.beginPath();
      ctx.moveTo(Math.cos(radAngle) * -5, Math.sin(radAngle) * -5);
      ctx.lineTo(Math.cos(radAngle) * 5, Math.sin(radAngle) * 5);
      ctx.strokeStyle = hexToRgba(periHex, 0.85);
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -3.5); ctx.lineTo(3.5, 0); ctx.lineTo(0, 3.5); ctx.lineTo(-3.5, 0);
      ctx.closePath();
      ctx.fillStyle = periHex;
      ctx.fill();
      ctx.restore();
    }

    // Aphelion hollow diamond + perpendicular tick (bound only)
    if (preview.regime === "bound" && preview.aphelion) {
      const ax = cx + preview.aphelion.x * scale;
      const ay = cy - preview.aphelion.y * scale;
      const aphHex = isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassPrimary.hex;
      const radAngle = Math.atan2(ay - cy, ax - cx);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.beginPath();
      ctx.moveTo(Math.cos(radAngle) * -5, Math.sin(radAngle) * -5);
      ctx.lineTo(Math.cos(radAngle) * 5, Math.sin(radAngle) * 5);
      ctx.strokeStyle = hexToRgba(aphHex, 0.80);
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -3.9); ctx.lineTo(3.9, 0); ctx.lineTo(0, 3.9); ctx.lineTo(-3.9, 0);
      ctx.closePath();
      ctx.fillStyle = pal.skyCenter.hex;
      ctx.fill();
      ctx.strokeStyle = aphHex;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // Star-plunge X mark
    if (preview.regime === "plunge" && preview.plungePoint) {
      const px = cx + preview.plungePoint.x * scale;
      const py = cy - preview.plungePoint.y * scale;
      ctx.strokeStyle = pal.escapeWarn.hex;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - 4.2, py - 4.2); ctx.lineTo(px + 4.2, py + 4.2);
      ctx.moveTo(px + 4.2, py - 4.2); ctx.lineTo(px - 4.2, py + 4.2);
      ctx.stroke();
    }
  }

  // Throw cord clamped to 240 CSS px + graduated speed notches + arrowhead chevron
  const pxRaw = cx + slingPointerWorld.x * scale;
  const pyRaw = cy - slingPointerWorld.y * scale;
  const dx = pxRaw - ox;
  const dy = pyRaw - oy;
  const dist = Math.hypot(dx, dy);
  if (dist > 1) {
    const clamped = Math.min(dist, 240);
    const ux = dx / dist;
    const uy = dy / dist;
    const ex = ox + ux * clamped;
    const ey = oy + uy * clamped;
    const nx = -uy;
    const ny = ux;

    ctx.strokeStyle = hexToRgba(pal.brassStrong.hex, 0.86);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    // Speed notches every 22 CSS px
    ctx.lineWidth = 1.0;
    for (let d = 22; d < clamped - 10; d += 22) {
      const mx = ox + ux * d;
      const my = oy + uy * d;
      ctx.beginPath();
      ctx.moveTo(mx - nx * 2, my - ny * 2);
      ctx.lineTo(mx + nx * 2, my + ny * 2);
      ctx.stroke();
    }

    // Directional chevron at tip
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(ex - ux * 7 + nx * 4.5, ey - uy * 7 + ny * 4.5);
    ctx.lineTo(ex, ey);
    ctx.lineTo(ex - ux * 7 - nx * 4.5, ey - uy * 7 - ny * 4.5);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draw Pass 5: Central Star(s) Outer Corona (Midnight) / Amber Wash + 16 Sunbeams (Daylight).
 */
function drawStarsCorona2D(ctx, params) {
  const { stars, cx, cy, scale, skyRadius, themeMix, sunRotRad } = params;
  if (!stars || stars.length === 0) return;

  const isDaylight = themeMix >= 0.5;
  const starCount = stars.length;

  for (let k = 0; k < starCount; k += 1) {
    const st = stars[k];
    const sx = cx + st.wx * scale;
    const sy = cy - st.wy * scale;
    const variant = st.variant === 1 ? 1 : 0;
    const rStar = getStarRadiusCss(skyRadius, starCount, variant);

    ctx.save();
    if (!isDaylight) {
      // Midnight 3-stop bounded additive corona (<= 5.2 * R_star, zero alpha by 4.4 * R_star)
      const sp = variant === 1 ? MIDNIGHT_PALETTE.sunB : MIDNIGHT_PALETTE.sunA;
      ctx.globalCompositeOperation = "lighter";
      const cg = ctx.createRadialGradient(sx, sy, rStar * 0.9, sx, sy, rStar * 4.6);
      cg.addColorStop(0.0, hexToRgba(sp.corona1.hex, 0.72));
      cg.addColorStop(0.18, hexToRgba(sp.corona2.hex, 0.32));
      cg.addColorStop(0.55, hexToRgba(sp.corona3.hex, 0.095));
      cg.addColorStop(0.95, hexToRgba(sp.corona3.hex, 0));
      cg.addColorStop(1.0, hexToRgba(sp.corona3.hex, 0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(sx, sy, rStar * 4.6, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Daylight Atelier: amber watercolor wash + 16/12 alternating engraved sunbeams
      const sp = variant === 1 ? DAYLIGHT_PALETTE.sunB : DAYLIGHT_PALETTE.sunA;

      const wg = ctx.createRadialGradient(sx, sy, rStar * 0.85, sx, sy, rStar * 3.6);
      wg.addColorStop(0.0, hexToRgba(sp.wash.hex, 0.22));
      wg.addColorStop(0.55, hexToRgba(sp.wash.hex, 0.08));
      wg.addColorStop(1.0, hexToRgba(sp.wash.hex, 0));
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.arc(sx, sy, rStar * 3.6, 0, Math.PI * 2);
      ctx.fill();

      const nRays = variant === 1 ? 12 : 16;
      ctx.translate(sx, sy);
      ctx.rotate(-sunRotRad);
      for (let rIdx = 0; rIdx < nRays; rIdx += 1) {
        const a = (rIdx / nRays) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        if (rIdx % 2 === 0) {
          const r0 = rStar * 1.04;
          const r1 = rStar * 2.10;
          const hw = rStar * 0.095;
          ctx.beginPath();
          ctx.moveTo(r0, -hw);
          ctx.lineTo(r1, 0);
          ctx.lineTo(r0, hw);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(sp.rayEven.hex, 0.56);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(r0, 0);
          ctx.lineTo(r1 * 0.96, 0);
          ctx.strokeStyle = hexToRgba(sp.raySpine.hex, 0.65);
          ctx.lineWidth = 0.65;
          ctx.stroke();
        } else {
          const r0 = rStar * 1.04;
          const r1 = rStar * 1.62;
          const rm = (r0 + r1) * 0.5;
          const hw = rStar * 0.08;
          ctx.beginPath();
          ctx.moveTo(r0, -hw);
          ctx.quadraticCurveTo(rm, -hw * 1.15, r1, 0);
          ctx.quadraticCurveTo(rm, hw * 0.35, r0, hw);
          ctx.closePath();
          ctx.fillStyle = hexToRgba(sp.rayOdd.hex, 0.50);
          ctx.fill();
          ctx.strokeStyle = hexToRgba(sp.rayEven.hex, 0.45);
          ctx.lineWidth = 0.60;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }
}

/**
 * Draw Pass 7: Central Star(s) Photosphere Disc (Midnight Plasma / Daylight Gilded Brass).
 */
function drawStarsPhotosphere2D(ctx, params) {
  const { stars, cx, cy, scale, skyRadius, themeMix, plasmaTimeSec, reducedMotion } = params;
  if (!stars || stars.length === 0) return;

  const isDaylight = themeMix >= 0.5;
  const starCount = stars.length;

  for (let k = 0; k < starCount; k += 1) {
    const st = stars[k];
    const sx = cx + st.wx * scale;
    const sy = cy - st.wy * scale;
    const variant = st.variant === 1 ? 1 : 0;
    const rStar = getStarRadiusCss(skyRadius, starCount, variant);

    ctx.save();
    if (!isDaylight) {
      const sp = variant === 1 ? MIDNIGHT_PALETTE.sunB : MIDNIGHT_PALETTE.sunA;
      ctx.beginPath();
      ctx.arc(sx, sy, rStar, 0, Math.PI * 2);
      ctx.clip();

      const pg = ctx.createRadialGradient(sx, sy, 0, sx, sy, rStar);
      pg.addColorStop(0.0, sp.core.hex);
      pg.addColorStop(0.35, sp.core.hex);
      pg.addColorStop(0.68, sp.mid.hex);
      pg.addColorStop(0.93, sp.limb.hex);
      pg.addColorStop(1.0, sp.flare.hex);
      ctx.fillStyle = pg;
      ctx.fillRect(sx - rStar, sy - rStar, rStar * 2, rStar * 2);

      // 7 gently orbiting granulation cells
      const t = plasmaTimeSec * (reducedMotion ? 0.04 : 0.35);
      for (let c = 0; c < 7; c += 1) {
        const ang = (c / 7) * Math.PI * 2 + t * (0.4 + (c % 3) * 0.22);
        const rad = rStar * (0.22 + (c % 3) * 0.20);
        const gx = sx + Math.cos(ang) * rad;
        const gy = sy + Math.sin(ang) * rad;
        const gr = rStar * (0.28 + (c % 2) * 0.14);
        const cellG = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
        const cellHex = c % 2 === 0 ? sp.core.hex : sp.flare.hex;
        cellG.addColorStop(0, hexToRgba(cellHex, c % 2 === 0 ? 0.28 : 0.20));
        cellG.addColorStop(1, hexToRgba(cellHex, 0));
        ctx.fillStyle = cellG;
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const sp = variant === 1 ? DAYLIGHT_PALETTE.sunB : DAYLIGHT_PALETTE.sunA;
      const dg = ctx.createRadialGradient(sx - rStar * 0.28, sy - rStar * 0.28, rStar * 0.08, sx, sy, rStar);
      dg.addColorStop(0.0, sp.spec.hex);
      dg.addColorStop(0.55, sp.body.hex);
      dg.addColorStop(1.0, sp.limb.hex);
      ctx.beginPath();
      ctx.arc(sx, sy, rStar, 0, Math.PI * 2);
      ctx.fillStyle = dg;
      ctx.fill();

      // Inner bevel ring (0.80 * R_star)
      ctx.beginPath();
      ctx.arc(sx, sy, rStar * 0.80, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(DAYLIGHT_PALETTE.brassStrong.hex, 0.42);
      ctx.lineWidth = 0.75;
      ctx.stroke();

      // Outer iron-gall engraved collar (1.25 CSS px, #3D2E1B)
      ctx.beginPath();
      ctx.arc(sx, sy, rStar, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(sp.collar.hex, 0.88);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Draw Pass 6: Grazing Comet Dual Tails (Sapphire Ion + Warm Gold Dust).
 */
function drawCometTails2D(ctx, params) {
  const { bodies, renderPos, stars, cx, cy, scale, skyRadius, themeMix, isMobile } = params;
  const isDaylight = themeMix >= 0.5;

  ctx.save();
  ctx.globalCompositeOperation = isDaylight ? "source-over" : "lighter";

  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    if (!b || b.isStar || b.archetype !== 4) continue;
    const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
    const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
    const bx = cx + wx * scale;
    const by = cy - wy * scale;
    const rNuc = getBodyRadiusCss(b.mass, 4, isMobile, -1, skyRadius);

    let sx = 0;
    let sy = 0;
    let minD = Infinity;
    for (let s = 0; s < stars.length; s += 1) {
      const d = Math.hypot(wx - stars[s].wx, wy - stars[s].wy);
      if (d < minD) {
        minD = d;
        sx = stars[s].wx;
        sy = stars[s].wy;
      }
    }
    const dx = wx - sx;
    const dy = wy - sy;
    const dist = Math.hypot(dx, dy);
    const ionX = dist > 1e-5 ? dx / dist : 1;
    const ionY = dist > 1e-5 ? dy / dist : 0;

    const vLen = Math.hypot(b.vx || 0, b.vy || 0);
    let dustX = ionX;
    let dustY = ionY;
    if (vLen > 1e-4) {
      const rx = 0.74 * ionX - 0.26 * ((b.vx || 0) / vLen);
      const ry = 0.74 * ionY - 0.26 * ((b.vy || 0) / vLen);
      const rl = Math.hypot(rx, ry);
      if (rl > 1e-5) {
        dustX = rx / rl;
        dustY = ry / rl;
      }
    }

    const activity = Math.max(0.38, Math.min(2.15, Math.pow(1.45 / Math.max(dist, 0.38), 1.30)));
    const lIon = Math.max(24, Math.min(128, 52 * activity));
    const lDust = Math.max(18, Math.min(96, 38 * activity));

    // Dust tail cone (world +y UP -> screen -y!)
    drawSingleTailCone2D(
      ctx,
      bx,
      by,
      Math.atan2(-dustY, dustX),
      lDust,
      rNuc * 0.95,
      rNuc * 4.8,
      isDaylight ? DAYLIGHT_PALETTE.archetypes[4].dust.hex : MIDNIGHT_PALETTE.archetypes[4].dustHead.hex,
      isDaylight ? 0.36 * Math.min(activity, 1.25) : 0.44 * Math.min(activity, 1.35)
    );

    // Ion tail cone
    drawSingleTailCone2D(
      ctx,
      bx,
      by,
      Math.atan2(-ionY, ionX),
      lIon,
      rNuc * 0.65,
      rNuc * 2.8,
      isDaylight ? DAYLIGHT_PALETTE.archetypes[4].ion.hex : MIDNIGHT_PALETTE.archetypes[4].ionHead.hex,
      isDaylight ? 0.40 * Math.min(activity, 1.25) : 0.56 * Math.min(activity, 1.35)
    );
  }

  ctx.restore();
}

function drawSingleTailCone2D(ctx, x, y, angleRad, lengthCss, w0, w1, hex, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  const g = ctx.createLinearGradient(0, 0, lengthCss, 0);
  g.addColorStop(0.0, hexToRgba(hex, alpha));
  g.addColorStop(0.45, hexToRgba(hex, alpha * 0.42));
  g.addColorStop(1.0, hexToRgba(hex, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -w0);
  ctx.quadraticCurveTo(lengthCss * 0.5, -w1 * 0.62, lengthCss, -w1);
  ctx.lineTo(lengthCss, w1);
  ctx.quadraticCurveTo(lengthCss * 0.5, w1 * 0.62, 0, w0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Draw split-ellipse back-arc or front-arc rings with clean Cassini gap [1.73, 1.84] (SHADER §5).
 */
function drawRingHalf2D(ctx, bx, by, rBody, rollRad, isFront, isDaylight) {
  const ringsPal = isDaylight ? DAYLIGHT_PALETTE.rings : MIDNIGHT_PALETTE.rings;
  const startAngle = isFront ? 0 : Math.PI;
  const endAngle = isFront ? Math.PI : Math.PI * 2;
  const aspect = 0.342;

  ctx.save();
  ctx.translate(bx, by);
  // Canvas 2D +y DOWN: CCW roll (-22 deg) corresponds to +22 deg CW rotation (-rollRad)
  ctx.rotate(-rollRad);

  // C-Ring gossamer haze (1.30..1.44 -> center 1.37, width 0.14)
  ctx.beginPath();
  ctx.ellipse(0, 0, rBody * 1.37, rBody * 1.37 * aspect, 0, startAngle, endAngle);
  ctx.strokeStyle = hexToRgba(ringsPal.cRing.hex, ringsPal.cAlpha);
  ctx.lineWidth = Math.max(0.8, rBody * 0.14);
  ctx.stroke();

  // B-Ring main luminous brass (1.44..1.73 -> center 1.585, width 0.29)
  ctx.beginPath();
  ctx.ellipse(0, 0, rBody * 1.585, rBody * 1.585 * aspect, 0, startAngle, endAngle);
  ctx.strokeStyle = hexToRgba(ringsPal.bRing.hex, ringsPal.bAlpha);
  ctx.lineWidth = Math.max(1.2, rBody * 0.29);
  ctx.stroke();

  // [1.73..1.84] Cassini Division gap left cleanly open!

  // A-Ring outer rose-champagne (1.84..2.38 -> center 2.11, width 0.54)
  ctx.beginPath();
  ctx.ellipse(0, 0, rBody * 2.11, rBody * 2.11 * aspect, 0, startAngle, endAngle);
  ctx.strokeStyle = hexToRgba(ringsPal.aRing.hex, ringsPal.aAlpha);
  ctx.lineWidth = Math.max(1.5, rBody * 0.50);
  ctx.stroke();

  if (isDaylight) {
    ctx.strokeStyle = hexToRgba(DAYLIGHT_PALETTE.rings.edgeInk.hex, 0.36);
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.ellipse(0, 0, rBody * 1.73, rBody * 1.73 * aspect, 0, startAngle, endAngle);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, rBody * 2.36, rBody * 2.36 * aspect, 0, startAngle, endAngle);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draw Pass 8: Five Celestial Body Archetypes + Unified Back-Arc / Sphere / Front-Arc Rings.
 */
function drawBodies2D(ctx, params) {
  const { bodies, renderPos, stars, cx, cy, scale, skyRadius, themeMix, anySolo, isMobile } = params;
  const isDaylight = themeMix >= 0.5;
  const pal = isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE;

  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    if (!b || b.isStar) continue;
    const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
    const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
    const bx = cx + wx * scale;
    const by = cy - wy * scale;

    const arch = b.archetype >= 0 && b.archetype <= 4 ? b.archetype : 0;
    const triadIdx = stars.length === 0 && b.triadIndex >= 0 && b.triadIndex < 3 ? b.triadIndex : -1;
    const rBody = getBodyRadiusCss(b.mass, arch, isMobile, triadIdx, skyRadius);
    const hasRings = Boolean(b.hasRings) && arch !== 4;
    const seed = Number.isFinite(b.seed) ? b.seed : i * 7.3;
    const rollRad = -0.4887 + ((seed * 0.37) % 1 + 1) % 1 * (0.4887 - 0.2793);
    const isDimmed = Boolean(b.muted) || (anySolo && !b.solo);

    // Dominant light direction in Canvas 2D (+y DOWN!)
    let lx = 0.70;
    let ly = -0.50;
    if (stars.length > 0) {
      let bestD = Infinity;
      let sx = 0;
      let sy = 0;
      for (let s = 0; s < stars.length; s += 1) {
        const d = Math.hypot(stars[s].wx - wx, stars[s].wy - wy);
        if (d < bestD) {
          bestD = d;
          sx = stars[s].wx;
          sy = stars[s].wy;
        }
      }
      const dx = sx - wx;
      const dy = sy - wy;
      const dl = Math.hypot(dx, dy);
      if (dl > 1e-5) {
        lx = dx / dl;
        ly = -(dy / dl); // Flip Y for Canvas 2D screen space!
      }
    }

    ctx.save();
    if (isDimmed) ctx.globalAlpha = 0.80;

    // (A) Back-Arc Rings BEHIND planet
    if (hasRings) {
      drawRingHalf2D(ctx, bx, by, rBody, rollRad, false, isDaylight);
    }

    // (B) Planet Sphere or Comet Coma+Nucleus
    if (arch === 4) {
      const cPal = pal.archetypes[4];
      const comaG = ctx.createRadialGradient(bx, by, 0, bx, by, rBody * 2.3);
      if (!isDaylight) {
        comaG.addColorStop(0.0, hexToRgba(cPal.nucleus.hex, 1.0));
        comaG.addColorStop(0.35, hexToRgba(cPal.comaInner.hex, 0.72));
        comaG.addColorStop(0.70, hexToRgba(cPal.comaOuter.hex, 0.28));
        comaG.addColorStop(1.0, hexToRgba(cPal.comaOuter.hex, 0));
      } else {
        comaG.addColorStop(0.0, hexToRgba(cPal.nucleus.hex, 0.95));
        comaG.addColorStop(0.50, hexToRgba(cPal.comaWash.hex, 0.36));
        comaG.addColorStop(1.0, hexToRgba(cPal.comaWash.hex, 0));
      }
      ctx.fillStyle = comaG;
      ctx.beginPath();
      ctx.arc(bx, by, rBody * 2.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(bx, by, rBody * 0.68, 0, Math.PI * 2);
      ctx.fillStyle = cPal.nucleus.hex;
      ctx.fill();
      if (isDaylight) {
        ctx.strokeStyle = cPal.collar.hex;
        ctx.lineWidth = 0.95;
        ctx.stroke();
      }
    } else {
      // Subtle exterior atmosphere / Figure-8 triad lantern glow in Midnight
      if (!isDaylight) {
        const glowHex = triadIdx >= 0 ? MIDNIGHT_PALETTE.triad[triadIdx].hex : MIDNIGHT_PALETTE.archetypes[arch].rim.hex;
        const gExt = ctx.createRadialGradient(bx, by, rBody * 0.85, bx, by, rBody * (triadIdx >= 0 ? 1.65 : 1.35));
        gExt.addColorStop(0, hexToRgba(glowHex, triadIdx >= 0 ? 0.30 : 0.20));
        gExt.addColorStop(1, hexToRgba(glowHex, 0));
        ctx.fillStyle = gExt;
        ctx.beginPath();
        ctx.arc(bx, by, rBody * (triadIdx >= 0 ? 1.65 : 1.35), 0, Math.PI * 2);
        ctx.fill();
      }

      // Clipped sphere interior
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx, by, rBody, 0, Math.PI * 2);
      ctx.clip();

      if (triadIdx >= 0) {
        const tHex = pal.triad[triadIdx].hex;
        const tg = ctx.createRadialGradient(bx + lx * rBody * 0.3, by + ly * rBody * 0.3, rBody * 0.1, bx, by, rBody);
        tg.addColorStop(0, mixHexRgba(tHex, "#FFF8EC", 0.32));
        tg.addColorStop(0.75, tHex);
        tg.addColorStop(1, mixHexRgba(tHex, "#1A1412", isDaylight ? 0.25 : 0.45));
        ctx.fillStyle = tg;
        ctx.fillRect(bx - rBody, by - rBody, rBody * 2, rBody * 2);
      } else if (arch === 0) {
        // Terran: deep indigo ocean + ochre continents + cloud wisp
        const ap = pal.archetypes[0];
        const og = ctx.createRadialGradient(bx + lx * rBody * 0.35, by + ly * rBody * 0.35, rBody * 0.1, bx, by, rBody);
        og.addColorStop(0, ap.oceanMid.hex);
        og.addColorStop(1, ap.oceanDeep.hex);
        ctx.fillStyle = og;
        ctx.fillRect(bx - rBody, by - rBody, rBody * 2, rBody * 2);

        const rng = createMulberry32(Math.floor(seed * 1000) + 17);
        ctx.fillStyle = ap.landLow.hex;
        for (let c = 0; c < 3; c += 1) {
          const cx0 = bx + (rng() - 0.5) * rBody * 1.1;
          const cy0 = by + (rng() - 0.5) * rBody * 1.1;
          ctx.beginPath();
          ctx.ellipse(cx0, cy0, rBody * (0.28 + rng() * 0.22), rBody * (0.18 + rng() * 0.16), rng() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = hexToRgba(ap.cloud.hex, 0.36);
        ctx.lineWidth = Math.max(1.0, rBody * 0.14);
        ctx.beginPath();
        ctx.arc(bx, by - rBody * 0.15, rBody * 0.65, 0.2, 2.3);
        ctx.stroke();
      } else if (arch === 1) {
        // Banded Amber Gas Giant: tilted 5-stop zonal gradient + oval storm
        const ap = pal.archetypes[1];
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(-0.2094);
        const bg = ctx.createLinearGradient(0, -rBody, 0, rBody);
        bg.addColorStop(0.0, ap.pole.hex);
        bg.addColorStop(0.22, ap.cream.hex);
        bg.addColorStop(0.42, ap.ochre.hex);
        bg.addColorStop(0.58, ap.sienna.hex);
        bg.addColorStop(0.78, ap.cream.hex);
        bg.addColorStop(1.0, ap.pole.hex);
        ctx.fillStyle = bg;
        ctx.fillRect(-rBody, -rBody, rBody * 2, rBody * 2);

        ctx.fillStyle = hexToRgba(ap.sienna.hex, 0.55);
        ctx.beginPath();
        ctx.ellipse(rBody * 0.22, rBody * 0.30, rBody * 0.24, rBody * 0.13, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (arch === 2) {
        // Ringed Rose-Brass Saturnian: silky 3-stop champagne/rose bands
        const ap = pal.archetypes[2];
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(-rollRad);
        const sg = ctx.createLinearGradient(0, -rBody, 0, rBody);
        sg.addColorStop(0.0, ap.pole.hex);
        sg.addColorStop(0.28, ap.champagne.hex);
        sg.addColorStop(0.52, ap.roseBrass.hex);
        sg.addColorStop(0.76, ap.champagne.hex);
        sg.addColorStop(1.0, ap.pole.hex);
        ctx.fillStyle = sg;
        ctx.fillRect(-rBody, -rBody, rBody * 2, rBody * 2);
        ctx.restore();
      } else {
        // Porcelain Ice Moon: glazed gradient + 4 delicate frost lineae
        const ap = pal.archetypes[3];
        const ig = ctx.createRadialGradient(bx + lx * rBody * 0.35, by + ly * rBody * 0.35, rBody * 0.08, bx, by, rBody);
        ig.addColorStop(0.0, ap.frost.hex);
        ig.addColorStop(0.65, ap.base.hex);
        ig.addColorStop(1.0, ap.shadow.hex);
        ctx.fillStyle = ig;
        ctx.fillRect(bx - rBody, by - rBody, rBody * 2, rBody * 2);

        ctx.strokeStyle = hexToRgba(ap.fracture.hex, 0.45);
        ctx.lineWidth = 0.7;
        for (let f = 0; f < 4; f += 1) {
          const fa = seed + f * 1.45;
          ctx.beginPath();
          ctx.moveTo(bx + Math.cos(fa) * rBody * 0.85, by + Math.sin(fa) * rBody * 0.85);
          ctx.quadraticCurveTo(bx + Math.cos(fa + 1.1) * rBody * 0.2, by + Math.sin(fa + 1.1) * rBody * 0.2, bx - Math.cos(fa + 0.5) * rBody * 0.8, by - Math.sin(fa + 0.5) * rBody * 0.8);
          ctx.stroke();
        }
      }

      // Directional terminator shadow overlay (Midnight night tint / Daylight sepia wash)
      if (triadIdx < 0) {
        const termG = ctx.createRadialGradient(
          bx + lx * rBody * 0.42,
          by + ly * rBody * 0.42,
          rBody * 0.18,
          bx - lx * rBody * 0.18,
          by - ly * rBody * 0.18,
          rBody * 1.18
        );
        if (!isDaylight) {
          const nightHex = MIDNIGHT_PALETTE.archetypes[arch].night.hex;
          termG.addColorStop(0.0, hexToRgba(nightHex, 0.0));
          termG.addColorStop(0.55, hexToRgba(nightHex, 0.18));
          termG.addColorStop(1.0, hexToRgba(nightHex, 0.86));
        } else {
          termG.addColorStop(0.0, "rgba(77, 65, 52, 0.0)");
          termG.addColorStop(0.60, "rgba(77, 65, 52, 0.08)");
          termG.addColorStop(1.0, "rgba(77, 65, 52, 0.42)");
        }
        ctx.fillStyle = termG;
        ctx.fillRect(bx - rBody, by - rBody, rBody * 2, rBody * 2);
      }
      ctx.restore(); // end sphere clip

      // Limb treatment: Midnight Fresnel lit-limb arc / Daylight crisp 1.05px iron-gall contour
      if (!isDaylight) {
        const rimHex = triadIdx >= 0 ? MIDNIGHT_PALETTE.triad[triadIdx].hex : MIDNIGHT_PALETTE.archetypes[arch].rim.hex;
        const lAng = Math.atan2(ly, lx);
        ctx.beginPath();
        ctx.arc(bx, by, rBody - 0.5, lAng - 1.35, lAng + 1.35);
        ctx.strokeStyle = hexToRgba(rimHex, 0.62);
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else {
        const inkHex = DAYLIGHT_PALETTE.archetypes[arch].ink.hex;
        ctx.beginPath();
        ctx.arc(bx, by, rBody, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(inkHex, 0.78);
        ctx.lineWidth = 1.05;
        ctx.stroke();
      }
    }

    // (C) Front-Arc Rings OVER planet sphere
    if (hasRings) {
      drawRingHalf2D(ctx, bx, by, rBody, rollRad, true, isDaylight);
    }

    ctx.restore();
  }
}

/**
 * Draw Pass 9 & 10: Hover Ring, Selected Astrolabe Reticle (2.52*R ringed), & Foreground 4-pt Glint.
 */
function drawReticlesAndSparks2D(ctx, params) {
  const {
    bodies,
    renderPos,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    reducedMotion,
    isMobile,
    hoveredBodyId,
    reticleBodyId,
    reticleDrawProgress,
    reticleAlpha,
    reticleRotRad,
    pulses,
    armBRad = 0
  } = params;

  const isDaylight = themeMix >= 0.5;

  // Hover & Selection Reticles
  if (hoveredBodyId || (reticleBodyId && reticleAlpha > 0.01)) {
    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      if (!b || b.isStar) continue;
      const isSel = reticleBodyId && b.id === reticleBodyId && reticleAlpha > 0.01;
      const isHov = hoveredBodyId && b.id === hoveredBodyId && !isSel;
      if (!isSel && !isHov) continue;

      const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
      const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
      const bx = cx + wx * scale;
      const by = cy - wy * scale;
      const arch = b.archetype >= 0 && b.archetype <= 4 ? b.archetype : 0;
      const hasRings = Boolean(b.hasRings) && arch !== 4;
      const rBody = getBodyRadiusCss(b.mass, arch, isMobile, b.triadIndex ?? -1, skyRadius);

      ctx.save();
      if (isHov) {
        const rHov = hasRings ? rBody * 2.52 : rBody + 7.0;
        if (typeof ctx.setLineDash === "function") {
          ctx.setLineDash([4, 4]);
        }
        ctx.beginPath();
        ctx.arc(bx, by, rHov, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(
          isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassPrimary.hex,
          isDaylight ? 0.52 : 0.58
        );
        ctx.lineWidth = 0.90;
        ctx.stroke();
      }
      if (isSel) {
        const rSel = hasRings ? rBody * 2.52 : rBody + 8.5;
        const strokeCol = hexToRgba(
          isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassStrong.hex,
          (isDaylight ? 0.88 : 0.90) * reticleAlpha
        );
        const startA = -Math.PI * 0.5;
        const endA = startA + Math.PI * 2 * Math.max(0, Math.min(1, reticleDrawProgress));
        ctx.beginPath();
        ctx.arc(bx, by, rSel, startA, endA);
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // 4 cardinal exterior astrolabe ticks (4.5 CSS px)
        if (reticleDrawProgress > 0.35) {
          ctx.translate(bx, by);
          ctx.rotate(reticleRotRad);
          for (let t = 0; t < 4; t += 1) {
            const a = t * Math.PI * 0.5;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * rSel, Math.sin(a) * rSel);
            ctx.lineTo(Math.cos(a) * (rSel + 4.5), Math.sin(a) * (rSel + 4.5));
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
  }

  // Pass 10: Crisp 4-point brass crossing glint (first 260ms)
  if (!reducedMotion && pulses && pulses.length > 0) {
    ctx.save();
    ctx.globalCompositeOperation = isDaylight ? "source-over" : "lighter";
    for (let i = 0; i < pulses.length; i += 1) {
      const p = pulses[i];
      if (!p || p.ageSec < 0 || p.ageSec > 0.28 || p.intensity <= 0) continue;
      const env = Math.min(1, p.ageSec / 0.025) * Math.exp(-p.ageSec * 11.5) * p.intensity;
      if (env <= 0.008) continue;
      const px = cx + p.worldX * scale;
      const py = cy - p.worldY * scale;
      const isArmBPulse = Boolean(p.isMeridian && p.arm === "secondary");
      if (isArmBPulse) {
        const arm = 10.2 * (0.7 + 0.3 * env);
        const col = isDaylight ? DAYLIGHT_PALETTE.armB.needle.hex : MIDNIGHT_PALETTE.armB.spark.hex;
        drawAstroidStar(ctx, px, py, arm, col, env * (isDaylight ? 0.62 : 0.80), armBRad);
        if (isDaylight) {
          ctx.beginPath();
          ctx.arc(px, py, 1.7, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(DAYLIGHT_PALETTE.armB.aura.hex, env * 0.75);
          ctx.fill();
        }
      } else {
        const arm = 12.0 * (0.7 + 0.3 * env);
        const col = isDaylight ? DAYLIGHT_PALETTE.brassStrong.hex : MIDNIGHT_PALETTE.brassSpark.hex;
        drawAstroidStar(ctx, px, py, arm, col, env * (isDaylight ? 0.65 : 0.85));
        if (isDaylight) {
          ctx.beginPath();
          ctx.arc(px, py, 2.0, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(DAYLIGHT_PALETTE.brassGiltInner.hex, env * 0.80);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

/**
 * Pure stateless Canvas 2D full-scene painter — used directly by both the live Canvas 2D
 * fallback AND the dedicated 1600×1000 Postcard Plate sky aperture renderer!
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} params
 */
export function renderSkySceneTo2D(ctx, params) {
  const {
    originX = 0,
    originY = 0,
    width,
    height,
    cx,
    cy,
    skyRadius,
    scale,
    isMobile = false,
    themeMix = 0,
    timeSec = 0,
    plasmaTimeSec = 0,
    sunRotRad = 0,
    reticleRotRad = 0,
    reducedMotion = false,
    snapshot,
    ringRadii = computeDefaultHarmonicRings(),
    highlightRingRadius = 0,
    pulses = [],
    trails = [],
    hoveredBodyId = null,
    reticleBodyId = null,
    reticleDrawProgress = 1,
    reticleAlpha = 0,
    anySolo = false,
    preview = null,
    slingOriginWorld = null,
    slingPointerWorld = null,
    slingCancelArmed = false,
    secondArm = undefined,
    armHandleStateCode = 0,
    armSnappedDetent = null,
    skipBackdrop = false,
    grainPattern = null,
    starfield = null,
    includeHeroStars = true
  } = params;

  const resolvedSecondArm =
    secondArm !== undefined
      ? secondArm
      : (snapshot && snapshot.secondArm ? snapshot.secondArm : null);
  const armBRad =
    resolvedSecondArm && resolvedSecondArm.enabled === true
      ? getArmDirection(
          clampArmBAngleDeg(
            Number.isFinite(resolvedSecondArm.angleDeg)
              ? resolvedSecondArm.angleDeg
              : resolvedSecondArm.thetaDeg
          )
        ).rad
      : 0;

  const bodies = snapshot && Array.isArray(snapshot.bodies) ? snapshot.bodies : [];
  const renderPos = snapshot ? snapshot.renderPositions : null;

  const stars = [];
  let maxStarRadiusCss = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    const b = bodies[i];
    if (!b || !b.isStar) continue;
    const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
    const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
    stars.push({ wx, wy, variant: b.starVariant === 1 ? 1 : 0 });
  }
  for (let k = 0; k < stars.length; k += 1) {
    const r = getStarRadiusCss(skyRadius, stars.length, stars[k].variant);
    if (r > maxStarRadiusCss) maxStarRadiusCss = r;
  }
  const starClearCss = stars.length > 0 ? Math.max(maxStarRadiusCss * 2.2, 0.36 * scale) : 0.36 * scale;

  // Pass 0: Backdrop (unless painted from cached offscreen surface)
  if (!skipBackdrop) {
    drawSkyBackdrop2D(ctx, {
      originX,
      originY,
      width,
      height,
      cx,
      cy,
      skyRadius,
      themeMix,
      starCount: stars.length,
      grainPattern,
      starfield,
      includeHeroStars
    });
  }

  // Pass 1 & 2: Astrolabe rings + Golden Solstice Meridian + Arm B + pulses
  drawAstrolabeAndMeridian2D(ctx, {
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    reducedMotion,
    starCount: stars.length,
    starClearCss,
    ringRadii,
    highlightRingRadius,
    pulses,
    secondArm: resolvedSecondArm,
    armHandleStateCode,
    armSnappedDetent
  });

  // Pass 3: Orbital ribbon trails
  drawTrails2D(ctx, {
    bodies,
    trails,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    reducedMotion,
    anySolo,
    isMobile
  });

  // Pass 4: Sling dashed preview arc, throw cord & markers
  drawSlingPreview2D(ctx, {
    cx,
    cy,
    scale,
    themeMix,
    timeSec,
    reducedMotion,
    preview,
    slingOriginWorld,
    slingPointerWorld,
    slingCancelArmed
  });

  // Pass 5: Central Star(s) Corona / Daylight Amber Wash + 16 Engraved Sunbeams
  drawStarsCorona2D(ctx, {
    stars,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    sunRotRad
  });

  // Pass 6: Grazing Comet Ion & Dust Tails
  drawCometTails2D(ctx, {
    bodies,
    renderPos,
    stars,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    isMobile
  });

  // Pass 7: Central Star(s) Photosphere Disc
  drawStarsPhotosphere2D(ctx, {
    stars,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    plasmaTimeSec,
    reducedMotion
  });

  // Pass 8: Celestial bodies + split-ellipse tilted rings
  drawBodies2D(ctx, {
    bodies,
    renderPos,
    stars,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    anySolo,
    isMobile
  });

  // Pass 9 & 10: Hover/Selection reticles & foreground 4-pt crossing glint
  drawReticlesAndSparks2D(ctx, {
    bodies,
    renderPos,
    cx,
    cy,
    scale,
    skyRadius,
    themeMix,
    reducedMotion,
    isMobile,
    hoveredBodyId,
    reticleBodyId,
    reticleDrawProgress,
    reticleAlpha,
    reticleRotRad,
    pulses,
    armBRad
  });
}

/**
 * Create the live interactive Canvas 2D fallback renderer with offscreen backdrop caching.
 * @param {HTMLCanvasElement} canvas
 * @param {{ createOffscreenCanvas?: (w: number, h: number) => HTMLCanvasElement }} [options]
 */
export function createCanvas2DRenderer(canvas, options = {}) {
  const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx) return null;

  const createOffscreen =
    typeof options.createOffscreenCanvas === "function"
      ? options.createOffscreenCanvas
      : (w, h) => {
          if (typeof document === "undefined" || typeof document.createElement !== "function") {
            return null;
          }
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c;
        };

  let cacheCanvas = null;
  let cacheCtx = null;
  let cacheKey = "";
  let cachedStarfield = null;
  let grainPattern = null;
  let grainTried = false;
  let disposed = false;

  function ensureBackdropCache(proj, themeMix, starCount) {
    if (!grainTried) {
      grainTried = true;
      grainPattern = buildCottonGrainPattern(ctx, createOffscreen);
    }

    const qMix = Math.round(themeMix * 20) / 20;
    const key = `${Math.round(proj.cssW)}x${Math.round(proj.cssH)}@${proj.dpr}|${Math.round(proj.cx)},${Math.round(proj.cy)},${Math.round(proj.skyRadius)}|${qMix}|${starCount > 0 ? 1 : 0}`;
    if (key === cacheKey && cacheCanvas) return true;

    const physW = Math.max(1, Math.round(proj.cssW * proj.dpr));
    const physH = Math.max(1, Math.round(proj.cssH * proj.dpr));

    if (!cacheCanvas) {
      cacheCanvas = createOffscreen(physW, physH);
      cacheCtx = cacheCanvas && cacheCanvas.getContext ? cacheCanvas.getContext("2d") : null;
    }
    if (!cacheCanvas || !cacheCtx) {
      return false;
    }

    if (cacheCanvas.width !== physW) cacheCanvas.width = physW;
    if (cacheCanvas.height !== physH) cacheCanvas.height = physH;

    cachedStarfield = generateStarfield(proj.cssW, proj.cssH, 1789);
    cacheCtx.save();
    cacheCtx.setTransform(proj.dpr, 0, 0, proj.dpr, 0, 0);
    drawSkyBackdrop2D(cacheCtx, {
      originX: 0,
      originY: 0,
      width: proj.cssW,
      height: proj.cssH,
      cx: proj.cx,
      cy: proj.cy,
      skyRadius: proj.skyRadius,
      themeMix,
      starCount,
      grainPattern,
      starfield: cachedStarfield,
      includeHeroStars: false
    });
    cacheCtx.restore();
    cacheKey = key;
    return true;
  }

  function render(renderCtx) {
    if (disposed) return false;
    const proj = renderCtx.camera.getProjection();
    const bodies = renderCtx.snapshot && Array.isArray(renderCtx.snapshot.bodies) ? renderCtx.snapshot.bodies : [];
    let starCount = 0;
    for (let i = 0; i < bodies.length; i += 1) {
      if (bodies[i] && bodies[i].isStar) starCount += 1;
    }

    const hasCache = ensureBackdropCache(proj, renderCtx.themeMix, starCount);

    ctx.save();
    ctx.setTransform(proj.dpr, 0, 0, proj.dpr, 0, 0);

    if (hasCache && typeof ctx.drawImage === "function") {
      ctx.drawImage(cacheCanvas, 0, 0, proj.cssW, proj.cssH);

      // Live gently twinkling Plane C hero guide stars (Midnight)
      if (renderCtx.themeMix < 0.5 && cachedStarfield) {
        const mnW = 1 - Math.max(0, Math.min(1, (renderCtx.themeMix - 0.35) / 0.20));
        const exclR = starCount > 0 ? Math.min(proj.cssW, proj.cssH) * 0.14 : 0;
        const pX = renderCtx.reducedMotion ? 0 : renderCtx.pointerNdcX;
        const pY = renderCtx.reducedMotion ? 0 : renderCtx.pointerNdcY;
        const heroes = cachedStarfield.heroStars;
        for (let i = 0; i < heroes.length; i += 1) {
          const s = heroes[i];
          const sx = s.x + pX * s.parallax;
          const sy = s.y - pY * s.parallax;
          if (exclR > 0 && Math.hypot(sx - proj.cx, sy - proj.cy) < exclR) continue;
          const tw = renderCtx.reducedMotion
            ? 1.0
            : 0.86 + 0.14 * Math.sin(renderCtx.timeSec * s.speed + s.phase);
          drawHeroStar2D(ctx, sx, sy, s.r, s.color, s.alpha * tw * mnW);
        }
      }
    }

    renderSkySceneTo2D(ctx, {
      originX: 0,
      originY: 0,
      width: proj.cssW,
      height: proj.cssH,
      cx: proj.cx,
      cy: proj.cy,
      skyRadius: proj.skyRadius,
      scale: proj.scale,
      isMobile: proj.isMobilePortrait,
      themeMix: renderCtx.themeMix,
      timeSec: renderCtx.timeSec,
      plasmaTimeSec: renderCtx.plasmaTimeSec,
      sunRotRad: renderCtx.sunRotRad,
      reticleRotRad: renderCtx.reticleRotRad,
      reducedMotion: renderCtx.reducedMotion,
      snapshot: renderCtx.snapshot,
      ringRadii: renderCtx.ringRadii,
      highlightRingRadius: renderCtx.highlightRingRadius,
      pulses: renderCtx.pulses,
      trails: renderCtx.trails,
      hoveredBodyId: renderCtx.hoveredBodyId,
      reticleBodyId: renderCtx.reticleBodyId,
      reticleDrawProgress: renderCtx.reticleDrawProgress,
      reticleAlpha: renderCtx.reticleAlpha,
      anySolo: renderCtx.anySolo,
      preview: renderCtx.preview,
      slingOriginWorld: renderCtx.slingOriginWorld,
      slingPointerWorld: renderCtx.slingPointerWorld,
      slingCancelArmed: renderCtx.slingCancelArmed,
      armHandleStateCode: renderCtx.armHandleStateCode,
      armSnappedDetent: renderCtx.armSnappedDetent,
      skipBackdrop: hasCache && typeof ctx.drawImage === "function",
      grainPattern,
      starfield: cachedStarfield,
      includeHeroStars: !hasCache
    });

    ctx.restore();
    return true;
  }

  return {
    render,
    invalidateCache() {
      cacheKey = "";
    },
    dispose() {
      disposed = true;
      cacheCanvas = null;
      cacheCtx = null;
      cachedStarfield = null;
      grainPattern = null;
    }
  };
}
