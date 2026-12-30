/**
 * CARILLON — Zero-Per-Frame-Allocation WebGL2 Renderer (11-Pass Pipeline)
 *
 * Strictly aligns with:
 * - docs/SHADER_ART_DIRECTION.md §2.2–§2.3, §4, §7.2
 * - docs/TECH_PLAN_CARILLON.md §2.4, §3.3 (RT-R3, RT-R4)
 * - docs/DECLO_RULINGS_C2.md (R2)
 */

import {
  DAYLIGHT_PALETTE,
  MIDNIGHT_PALETTE,
  SHOOTING_STAR_PALETTES,
  getBodyRadiusCss,
  getMiniSkyScale,
  getStarRadiusCss,
  getTrailToken
} from "./palettes.js";
import { SHADER_SOURCES } from "./shaders.js";
import { clampArmBAngleDeg, getArmDirection } from "../engine/meridian.js";

const MAX_TRAIL_VERTICES = 160 * 2;
const TRAIL_STRIDE_FLOATS = 6; // pos(2), normal(2), s(1), side(1)
const MAX_SLING_VERTICES = 192 * 2;
const SLING_STRIDE_FLOATS = 7; // pos(2), normal(2), arcLen(1), t(1), side(1)

const UNIT_QUAD_DATA = new Float32Array([
  -1, -1,
   1, -1,
  -1,  1,
   1,  1
]);

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  if (!vs) return null;
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!fs) {
    gl.deleteShader(vs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function getUniformMap(gl, program, names) {
  const map = Object.create(null);
  for (let i = 0; i < names.length; i += 1) {
    map[names[i]] = gl.getUniformLocation(program, names[i]);
  }
  return map;
}

/**
 * Create the WebGL2 renderer bound to a WebGL2RenderingContext.
 * Returns null if shader compilation or GPU buffer setup fails.
 * @param {WebGL2RenderingContext} gl
 */
export function createWebGL2Renderer(gl) {
  if (!gl) return null;

  let contextLost = false;
  let disposed = false;

  // GPU objects (rebuilt cleanly on webglcontextrestored)
  let programs = null;
  let emptyVao = null;
  let quadVao = null;
  let quadVbo = null;
  let trailVao = null;
  let trailVbo = null;
  let slingVao = null;
  let slingVbo = null;

  // Pre-allocated CPU scratch buffers (ZERO per-frame allocations inside render!)
  const trailCpuBuf = new Float32Array(MAX_TRAIL_VERTICES * TRAIL_STRIDE_FLOATS);
  const slingCpuBuf = new Float32Array(MAX_SLING_VERTICES * SLING_STRIDE_FLOATS);
  const cordCpuBuf = new Float32Array(4 * SLING_STRIDE_FLOATS);
  const pulsesBuf = new Float32Array(8 * 4);
  const pulseMeridianBuf = new Float32Array(8);
  const starsBuf = new Float32Array(2 * 4);
  const triadBuf = new Float32Array(3 * 2);
  const cometPtsX = new Float64Array(33);
  const cometPtsY = new Float64Array(33);

  function deleteGpuResources() {
    if (!gl) return;
    try {
      if (programs) {
        const keys = Object.keys(programs);
        for (let i = 0; i < keys.length; i += 1) {
          const entry = programs[keys[i]];
          if (entry && entry.program) gl.deleteProgram(entry.program);
        }
      }
      if (emptyVao) gl.deleteVertexArray(emptyVao);
      if (quadVao) gl.deleteVertexArray(quadVao);
      if (quadVbo) gl.deleteBuffer(quadVbo);
      if (trailVao) gl.deleteVertexArray(trailVao);
      if (trailVbo) gl.deleteBuffer(trailVbo);
      if (slingVao) gl.deleteVertexArray(slingVao);
      if (slingVbo) gl.deleteBuffer(slingVbo);
    } catch {
      // Ignore deletion errors during lost context
    }
    programs = null;
    emptyVao = null;
    quadVao = null;
    quadVbo = null;
    trailVao = null;
    trailVbo = null;
    slingVao = null;
    slingVbo = null;
  }

  function initGpuResources() {
    deleteGpuResources();
    if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
      contextLost = true;
      return false;
    }

    const skyProg = linkProgram(gl, SHADER_SOURCES.FULLSCREEN_VERT, SHADER_SOURCES.SKY_ASTROLABE_MERIDIAN_FRAG);
    const coronaProg = linkProgram(gl, SHADER_SOURCES.BILLBOARD_VERT, SHADER_SOURCES.STAR_CORONA_FRAG);
    const photoProg = linkProgram(gl, SHADER_SOURCES.BILLBOARD_VERT, SHADER_SOURCES.STAR_PHOTOSPHERE_FRAG);
    const bodyProg = linkProgram(gl, SHADER_SOURCES.BILLBOARD_VERT, SHADER_SOURCES.BODY_PLANET_FRAG);
    const cometProg = linkProgram(gl, SHADER_SOURCES.COMET_TAIL_VERT, SHADER_SOURCES.COMET_TAIL_FRAG);
    const trailProg = linkProgram(gl, SHADER_SOURCES.TRAIL_RIBBON_VERT, SHADER_SOURCES.TRAIL_RIBBON_FRAG);
    const slingProg = linkProgram(gl, SHADER_SOURCES.SLING_LINE_VERT, SHADER_SOURCES.SLING_LINE_FRAG);
    const overlayProg = linkProgram(gl, SHADER_SOURCES.BILLBOARD_VERT, SHADER_SOURCES.OVERLAY_SDF_FRAG);

    if (!skyProg || !coronaProg || !photoProg || !bodyProg || !cometProg || !trailProg || !slingProg || !overlayProg) {
      if (skyProg) gl.deleteProgram(skyProg);
      if (coronaProg) gl.deleteProgram(coronaProg);
      if (photoProg) gl.deleteProgram(photoProg);
      if (bodyProg) gl.deleteProgram(bodyProg);
      if (cometProg) gl.deleteProgram(cometProg);
      if (trailProg) gl.deleteProgram(trailProg);
      if (slingProg) gl.deleteProgram(slingProg);
      if (overlayProg) gl.deleteProgram(overlayProg);
      return false;
    }

    programs = {
      sky: {
        program: skyProg,
        u: getUniformMap(gl, skyProg, [
          "u_resolution", "u_dpr", "u_centerPx", "u_scalePx", "u_skyRadiusCss",
          "u_time", "u_themeMix", "u_reducedMotion", "u_pointerNdc",
          "u_starCount", "u_starClearWorld", "u_ringRadii",
          "u_highlightRingRadius", "u_pulses", "u_pulseIsMeridian",
          "u_armBEnabled", "u_armBDir", "u_armBPerp",
          "u_armBHandleState", "u_armBSnappedDeg", "u_miniScale"
        ])
      },
      corona: {
        program: coronaProg,
        u: getUniformMap(gl, coronaProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_worldPos", "u_halfSizeCss",
          "u_quadRadiusFactor", "u_starRadiusCss", "u_time", "u_sunRot",
          "u_themeMix", "u_reducedMotion", "u_variant", "u_starMassScale"
        ])
      },
      photo: {
        program: photoProg,
        u: getUniformMap(gl, photoProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_worldPos", "u_halfSizeCss",
          "u_quadRadiusFactor", "u_starRadiusCss", "u_plasmaTime",
          "u_themeMix", "u_reducedMotion", "u_variant", "u_seed", "u_starMassScale"
        ])
      },
      body: {
        program: bodyProg,
        u: getUniformMap(gl, bodyProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_worldPos", "u_halfSizeCss",
          "u_quadRadiusFactor", "u_bodyRadiusCss", "u_bodyWorldPos",
          "u_archetype", "u_hasRings", "u_seed", "u_spinAngle", "u_cloudShift",
          "u_themeMix", "u_dimFactor", "u_starCount", "u_stars",
          "u_triadIndex", "u_triadPos"
        ])
      },
      comet: {
        program: cometProg,
        u: getUniformMap(gl, cometProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_worldPos",
          "u_dir", "u_lengthCss", "u_baseHalfWCss", "u_tipHalfWCss", "u_expandPow",
          "u_time", "u_themeMix", "u_reducedMotion", "u_activity", "u_isDust"
        ])
      },
      trail: {
        program: trailProg,
        u: getUniformMap(gl, trailProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr",
          "u_headWidthCss", "u_chimeAge", "u_dimFactor", "u_reducedMotion",
          "u_themeMix", "u_colorMn", "u_colorDl",
          "u_isShootingStar", "u_sparkleTime"
        ])
      },
      sling: {
        program: slingProg,
        u: getUniformMap(gl, slingProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_strokeCss",
          "u_color", "u_alpha", "u_dashCss", "u_gapCss", "u_dashOffset", "u_tailFade"
        ])
      },
      overlay: {
        program: overlayProg,
        u: getUniformMap(gl, overlayProg, [
          "u_resolution", "u_centerPx", "u_scalePx", "u_dpr", "u_worldPos", "u_halfSizeCss",
          "u_mode", "u_ringRadiusCss", "u_drawProgress", "u_rotAngle",
          "u_color", "u_bgColor", "u_alpha", "u_themeMix"
        ])
      }
    };

    // Full-screen triangle VAO
    emptyVao = gl.createVertexArray();

    // Unit quad VAO
    quadVao = gl.createVertexArray();
    quadVbo = gl.createBuffer();
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, UNIT_QUAD_DATA, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Trail dynamic strip VAO
    trailVao = gl.createVertexArray();
    trailVbo = gl.createBuffer();
    gl.bindVertexArray(trailVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, trailVbo);
    gl.bufferData(gl.ARRAY_BUFFER, trailCpuBuf.byteLength, gl.DYNAMIC_DRAW);
    const trailStrideBytes = TRAIL_STRIDE_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, trailStrideBytes, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, trailStrideBytes, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, trailStrideBytes, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, trailStrideBytes, 20);

    // Sling line dynamic strip VAO
    slingVao = gl.createVertexArray();
    slingVbo = gl.createBuffer();
    gl.bindVertexArray(slingVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, slingVbo);
    gl.bufferData(gl.ARRAY_BUFFER, slingCpuBuf.byteLength, gl.DYNAMIC_DRAW);
    const slingStrideBytes = SLING_STRIDE_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, slingStrideBytes, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, slingStrideBytes, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, slingStrideBytes, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, slingStrideBytes, 20);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, slingStrideBytes, 24);

    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    contextLost = false;
    return true;
  }

  if (!initGpuResources()) {
    return null;
  }

  function setAlphaBlend() {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  function setAdditiveBlend() {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  }

  function setPremulScreenBlend() {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
  }

  function drawLineSegment(uSling, ax, ay, bx, by, strokeCss, colVec3, alpha, dashCss, gapCss, dashOffset, tailFade) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const nx = -dy / len;
    const ny = dx / len;
    // 4 vertices (triangle strip)
    let o = 0;
    cordCpuBuf[o++] = ax; cordCpuBuf[o++] = ay; cordCpuBuf[o++] = nx; cordCpuBuf[o++] = ny; cordCpuBuf[o++] = 0; cordCpuBuf[o++] = 0; cordCpuBuf[o++] = -1;
    cordCpuBuf[o++] = ax; cordCpuBuf[o++] = ay; cordCpuBuf[o++] = nx; cordCpuBuf[o++] = ny; cordCpuBuf[o++] = 0; cordCpuBuf[o++] = 0; cordCpuBuf[o++] =  1;
    cordCpuBuf[o++] = bx; cordCpuBuf[o++] = by; cordCpuBuf[o++] = nx; cordCpuBuf[o++] = ny; cordCpuBuf[o++] = 1; cordCpuBuf[o++] = 1; cordCpuBuf[o++] = -1;
    cordCpuBuf[o++] = bx; cordCpuBuf[o++] = by; cordCpuBuf[o++] = nx; cordCpuBuf[o++] = ny; cordCpuBuf[o++] = 1; cordCpuBuf[o++] = 1; cordCpuBuf[o++] =  1;

    gl.bindBuffer(gl.ARRAY_BUFFER, slingVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cordCpuBuf);
    gl.uniform1f(uSling.u_strokeCss, strokeCss);
    gl.uniform3f(uSling.u_color, colVec3[0], colVec3[1], colVec3[2]);
    gl.uniform1f(uSling.u_alpha, alpha);
    gl.uniform1f(uSling.u_dashCss, dashCss);
    gl.uniform1f(uSling.u_gapCss, gapCss);
    gl.uniform1f(uSling.u_dashOffset, dashOffset);
    gl.uniform1f(uSling.u_tailFade, tailFade);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function drawOverlayQuad(uOv, glu, wx, wy, halfSizeCss, mode, ringRadiusCss, drawProg, rotAngle, colVec3, bgVec3, alpha, themeMix) {
    gl.uniform2f(uOv.u_worldPos, wx, wy);
    gl.uniform1f(uOv.u_halfSizeCss, halfSizeCss);
    gl.uniform1i(uOv.u_mode, mode);
    gl.uniform1f(uOv.u_ringRadiusCss, ringRadiusCss);
    gl.uniform1f(uOv.u_drawProgress, drawProg);
    gl.uniform1f(uOv.u_rotAngle, rotAngle);
    gl.uniform3f(uOv.u_color, colVec3[0], colVec3[1], colVec3[2]);
    gl.uniform3f(uOv.u_bgColor, bgVec3[0], bgVec3[1], bgVec3[2]);
    gl.uniform1f(uOv.u_alpha, alpha);
    gl.uniform1f(uOv.u_themeMix, themeMix);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function render(ctx) {
    if (disposed || contextLost || !programs) return false;
    if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
      contextLost = true;
      return false;
    }

    const {
      snapshot,
      camera,
      themeMix,
      reducedMotion,
      timeSec,
      plasmaTimeSec,
      sunRotRad,
      reticleRotRad,
      spinAngles,
      cloudShift,
      pointerNdcX,
      pointerNdcY,
      ringRadii,
      highlightRingRadius,
      pulses,
      trails,
      reticleBodyId,
      reticleDrawProgress,
      reticleAlpha,
      hoveredBodyId,
      anySolo,
      preview,
      slingOriginWorld,
      slingPointerWorld,
      slingCancelArmed,
      armHandleStateCode,
      armSnappedDetent,
      shootingStarGlints,
      launchCues
    } = ctx;

    const proj = camera.getProjection();
    const glu = camera.getGlUniforms();
    const bodies = snapshot && Array.isArray(snapshot.bodies) ? snapshot.bodies : [];
    const renderPos = snapshot ? snapshot.renderPositions : null;
    const starMassScale = snapshot && Number.isFinite(snapshot.starMassScale) ? snapshot.starMassScale : 1.0;
    const shootingStars = snapshot && Array.isArray(snapshot.shootingStars) ? snapshot.shootingStars : null;
    const redF = reducedMotion ? 1.0 : 0.0;
    const isDaylight = themeMix >= 0.5;
    const scaleCss = proj.scale;

    gl.viewport(0, 0, glu.physW, glu.physH);

    // Collect stars (max 2) and Figure-8 triad positions (max 3) into pre-allocated typed arrays
    let starCount = 0;
    let triadCount = 0;
    let maxStarRadiusCss = 0;
    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      if (!b) continue;
      const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
      const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
      if (b.isStar && starCount < 2) {
        const sIdx = starCount * 4;
        starsBuf[sIdx] = wx;
        starsBuf[sIdx + 1] = wy;
        starsBuf[sIdx + 2] = 0; // radius filled after counting stars
        starsBuf[sIdx + 3] = b.starVariant === 1 ? 1.0 : 0.0;
        starCount += 1;
      } else if (b.triadIndex >= 0 && b.triadIndex < 3) {
        triadBuf[b.triadIndex * 2] = wx;
        triadBuf[b.triadIndex * 2 + 1] = wy;
        triadCount += 1;
      }
    }
    for (let k = 0; k < starCount; k += 1) {
      const rStar = getStarRadiusCss(proj.skyRadius, starCount, starsBuf[k * 4 + 3] > 0.5 ? 1 : 0, starMassScale);
      starsBuf[k * 4 + 2] = rStar;
      if (rStar > maxStarRadiusCss) maxStarRadiusCss = rStar;
    }
    const starClearWorld =
      starCount > 0 ? Math.max((maxStarRadiusCss * 2.2) / Math.max(scaleCss, 1e-4), 0.36) : 0.36;

    // Resolve Arm B direction from single-source-of-truth engine helper (MC-11-01(b), TC-11.2.16)
    const rawSecondArm = snapshot && snapshot.secondArm ? snapshot.secondArm : null;
    const armBEnabled = Boolean(rawSecondArm && rawSecondArm.enabled === true);
    const rawArmDeg = rawSecondArm
      ? (Number.isFinite(rawSecondArm.angleDeg) ? rawSecondArm.angleDeg : rawSecondArm.thetaDeg)
      : 180;
    const armBDeg = clampArmBAngleDeg(rawArmDeg);
    const armBDir = armBEnabled ? getArmDirection(armBDeg) : null;
    const miniScale = getMiniSkyScale(proj.skyRadius);

    // Pack pulses into pre-allocated Float32Arrays (0.0 merge, 1.0 Arm A, 2.0 Arm B)
    for (let i = 0; i < 8; i += 1) {
      const p = pulses[i];
      const o = i * 4;
      if (p && p.ageSec >= 0 && p.ageSec <= 1.2 && p.intensity > 0) {
        pulsesBuf[o] = p.worldX;
        pulsesBuf[o + 1] = p.worldY;
        pulsesBuf[o + 2] = p.ageSec;
        pulsesBuf[o + 3] = p.intensity;
        pulseMeridianBuf[i] = p.isMeridian ? (p.arm === "secondary" ? 2.0 : 1.0) : 0.0;
      } else {
        pulsesBuf[o] = 0;
        pulsesBuf[o + 1] = 0;
        pulsesBuf[o + 2] = -1;
        pulsesBuf[o + 3] = 0;
        pulseMeridianBuf[i] = 0;
      }
    }

    // -------------------------------------------------------------------------
    // PASSES 0 + 1 + 2: Sky Backdrop + Astrolabe + Golden Solstice Meridian + Arm B + Ripples
    // -------------------------------------------------------------------------
    gl.disable(gl.BLEND);
    gl.useProgram(programs.sky.program);
    const uSky = programs.sky.u;
    gl.uniform2f(uSky.u_resolution, glu.physW, glu.physH);
    gl.uniform1f(uSky.u_dpr, glu.dpr);
    gl.uniform2f(uSky.u_centerPx, glu.centerPxX, glu.centerPxY);
    gl.uniform1f(uSky.u_scalePx, glu.scalePx);
    gl.uniform1f(uSky.u_skyRadiusCss, proj.skyRadius);
    gl.uniform1f(uSky.u_time, timeSec);
    gl.uniform1f(uSky.u_themeMix, themeMix);
    gl.uniform1f(uSky.u_reducedMotion, redF);
    gl.uniform2f(uSky.u_pointerNdc, pointerNdcX, pointerNdcY);
    gl.uniform1i(uSky.u_starCount, starCount);
    gl.uniform1f(uSky.u_starClearWorld, starClearWorld);
    gl.uniform1fv(uSky.u_ringRadii, ringRadii);
    gl.uniform1f(uSky.u_highlightRingRadius, highlightRingRadius || 0);
    gl.uniform4fv(uSky.u_pulses, pulsesBuf);
    gl.uniform1fv(uSky.u_pulseIsMeridian, pulseMeridianBuf);
    gl.uniform1f(uSky.u_armBEnabled, armBEnabled ? 1.0 : 0.0);
    gl.uniform2f(uSky.u_armBDir, armBDir ? armBDir.dx : 0.0, armBDir ? armBDir.dy : -1.0);
    gl.uniform2f(uSky.u_armBPerp, armBDir ? armBDir.px : -1.0, armBDir ? armBDir.py : 0.0);
    gl.uniform1i(uSky.u_armBHandleState, armBEnabled ? (armHandleStateCode || 0) : 0);
    gl.uniform1f(uSky.u_armBSnappedDeg, armBEnabled && Number.isFinite(armSnappedDetent) ? armSnappedDetent : -1.0);
    gl.uniform1f(uSky.u_miniScale, miniScale);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // -------------------------------------------------------------------------
    // PASS 3: Luminous Orbital Ribbon Trails + Chord-Flash Waves
    // -------------------------------------------------------------------------
    if (trails && trails.length > 0) {
      if (isDaylight) {
        setAlphaBlend();
      } else {
        setPremulScreenBlend();
      }
      gl.useProgram(programs.trail.program);
      const uTr = programs.trail.u;
      gl.uniform2f(uTr.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uTr.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uTr.u_scalePx, glu.scalePx);
      gl.uniform1f(uTr.u_dpr, glu.dpr);
      gl.uniform1f(uTr.u_reducedMotion, redF);
      gl.uniform1f(uTr.u_themeMix, themeMix);
      gl.uniform1f(uTr.u_isShootingStar, 0.0);
      gl.uniform1f(uTr.u_sparkleTime, 0.0);
      gl.bindVertexArray(trailVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, trailVbo);

      for (let i = 0; i < bodies.length; i += 1) {
        const b = bodies[i];
        if (!b || b.isStar) continue;
        // Locate trail buffer for this body
        let tb = null;
        for (let tIdx = 0; tIdx < trails.length; tIdx += 1) {
          if (trails[tIdx].bodyId === b.id) {
            tb = trails[tIdx];
            break;
          }
        }
        if (!tb || tb.count < 2) continue;

        const rBody = getBodyRadiusCss(b.mass, b.archetype || 0, proj.isMobilePortrait, b.triadIndex ?? -1, proj.skyRadius);
        const wHeadMn = Math.max(1.8, Math.min(3.6, rBody * 0.34));
        const wHeadDl = Math.max(1.4, Math.min(2.6, rBody * 0.26));
        const headWidthCss = wHeadMn + (wHeadDl - wHeadMn) * themeMix;

        const isDimmed = Boolean(b.muted) || (anySolo && !b.solo);
        const dimFactor = isDimmed ? 0.40 : 1.0; // DECLO R2 / UX_SPEC §6.15 exact 40%
        const chimeAge = isDimmed ? 999.0 : (Number.isFinite(b.lastChimeAge) ? b.lastChimeAge : 999.0);

        const mnTok = getTrailToken("midnight", b.archetype || 0, b.triadIndex ?? -1);
        const dlTok = getTrailToken("daylight", b.archetype || 0, b.triadIndex ?? -1);

        // Build triangle strip from head (most recent) to tail (oldest)
        const nPts = Math.min(tb.count, 160);
        const maxCap = tb.maxCap;
        let outOffset = 0;

        for (let k = 0; k < nPts; k += 1) {
          // k = 0 is newest (head), k = nPts - 1 is oldest (tail)
          const ringPos = (tb.head - 1 - k + maxCap * 2) % maxCap;
          const px = tb.points[ringPos * 2];
          const py = tb.points[ringPos * 2 + 1];

          // Compute clamped screen-space miter normal
          let tx = 0;
          let ty = 1;
          if (k === 0) {
            const nextPos = (tb.head - 2 + maxCap * 2) % maxCap;
            tx = px - tb.points[nextPos * 2];
            ty = py - tb.points[nextPos * 2 + 1];
          } else if (k === nPts - 1) {
            const prevPos = (tb.head - k + maxCap * 2) % maxCap;
            tx = tb.points[prevPos * 2] - px;
            ty = tb.points[prevPos * 2 + 1] - py;
          } else {
            const prevPos = (tb.head - k + maxCap * 2) % maxCap;
            const nextPos = (tb.head - 2 - k + maxCap * 2) % maxCap;
            tx = tb.points[prevPos * 2] - tb.points[nextPos * 2];
            ty = tb.points[prevPos * 2 + 1] - tb.points[nextPos * 2 + 1];
          }
          const tLen = Math.hypot(tx, ty);
          let nx = 0;
          let ny = 1;
          if (tLen > 1e-8) {
            nx = -ty / tLen;
            ny = tx / tLen;
          }
          const s = k / Math.max(nPts - 1, 1);

          trailCpuBuf[outOffset++] = px;
          trailCpuBuf[outOffset++] = py;
          trailCpuBuf[outOffset++] = nx;
          trailCpuBuf[outOffset++] = ny;
          trailCpuBuf[outOffset++] = s;
          trailCpuBuf[outOffset++] = -1.0;

          trailCpuBuf[outOffset++] = px;
          trailCpuBuf[outOffset++] = py;
          trailCpuBuf[outOffset++] = nx;
          trailCpuBuf[outOffset++] = ny;
          trailCpuBuf[outOffset++] = s;
          trailCpuBuf[outOffset++] = 1.0;
        }

        gl.bufferSubData(gl.ARRAY_BUFFER, 0, trailCpuBuf.subarray(0, outOffset));
        gl.uniform1f(uTr.u_headWidthCss, headWidthCss);
        gl.uniform1f(uTr.u_chimeAge, chimeAge);
        gl.uniform1f(uTr.u_dimFactor, dimFactor);
        gl.uniform3f(uTr.u_colorMn, mnTok.vec3[0], mnTok.vec3[1], mnTok.vec3[2]);
        gl.uniform3f(uTr.u_colorDl, dlTok.vec3[0], dlTok.vec3[1], dlTok.vec3[2]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, nPts * 2);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 3b: Musical Shooting Star Gravity-Curved Stardust Ribbons (UX_SPEC_V1_2 §4.1)
    // -------------------------------------------------------------------------
    if (shootingStars && shootingStars.length > 0) {
      if (isDaylight) {
        setAlphaBlend();
      } else {
        setPremulScreenBlend();
      }
      gl.useProgram(programs.trail.program);
      const uTr = programs.trail.u;
      gl.uniform2f(uTr.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uTr.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uTr.u_scalePx, glu.scalePx);
      gl.uniform1f(uTr.u_dpr, glu.dpr);
      gl.uniform1f(uTr.u_reducedMotion, redF);
      gl.uniform1f(uTr.u_themeMix, themeMix);
      gl.uniform1f(uTr.u_chimeAge, 999.0);
      gl.uniform1f(uTr.u_isShootingStar, 1.0);
      gl.uniform1f(uTr.u_sparkleTime, reducedMotion ? 0.0 : timeSec);
      gl.uniform1f(uTr.u_headWidthCss, isDaylight ? 2.6 : 3.2);
      gl.uniform3f(
        uTr.u_colorMn,
        SHOOTING_STAR_PALETTES.midnight.tailHead.vec3[0],
        SHOOTING_STAR_PALETTES.midnight.tailHead.vec3[1],
        SHOOTING_STAR_PALETTES.midnight.tailHead.vec3[2]
      );
      gl.uniform3f(
        uTr.u_colorDl,
        SHOOTING_STAR_PALETTES.daylight.tailHead.vec3[0],
        SHOOTING_STAR_PALETTES.daylight.tailHead.vec3[1],
        SHOOTING_STAR_PALETTES.daylight.tailHead.vec3[2]
      );
      gl.bindVertexArray(trailVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, trailVbo);

      const maxPts = reducedMotion ? 16 : 32;
      for (let c = 0; c < shootingStars.length; c += 1) {
        const s = shootingStars[c];
        if (!s || !(s.fadeAlpha > 0.002)) continue;
        const rawTrail = Array.isArray(s.trail) ? s.trail : [];
        let nPts = 0;
        if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
          cometPtsX[nPts] = s.x;
          cometPtsY[nPts] = s.y;
          nPts += 1;
        }
        // Engine stores trail oldest -> newest; walk backwards so k=0 is head & k=nPts-1 is tail!
        for (let k = rawTrail.length - 1; k >= 0 && nPts < maxPts; k -= 1) {
          const pt = rawTrail[k];
          if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          if (nPts > 0 && Math.hypot(pt.x - cometPtsX[nPts - 1], pt.y - cometPtsY[nPts - 1]) < 1e-6) continue;
          cometPtsX[nPts] = pt.x;
          cometPtsY[nPts] = pt.y;
          nPts += 1;
        }
        if (nPts < 2) continue;

        let outOffset = 0;
        for (let k = 0; k < nPts; k += 1) {
          const px = cometPtsX[k];
          const py = cometPtsY[k];
          let tx = 0;
          let ty = 1;
          if (k === 0) {
            tx = px - cometPtsX[1];
            ty = py - cometPtsY[1];
          } else if (k === nPts - 1) {
            tx = cometPtsX[k - 1] - px;
            ty = cometPtsY[k - 1] - py;
          } else {
            tx = cometPtsX[k - 1] - cometPtsX[k + 1];
            ty = cometPtsY[k - 1] - cometPtsY[k + 1];
          }
          const tLen = Math.hypot(tx, ty);
          const nx = tLen > 1e-8 ? -ty / tLen : 0;
          const ny = tLen > 1e-8 ? tx / tLen : 1;
          const sNorm = k / Math.max(nPts - 1, 1);

          trailCpuBuf[outOffset++] = px;
          trailCpuBuf[outOffset++] = py;
          trailCpuBuf[outOffset++] = nx;
          trailCpuBuf[outOffset++] = ny;
          trailCpuBuf[outOffset++] = sNorm;
          trailCpuBuf[outOffset++] = -1.0;

          trailCpuBuf[outOffset++] = px;
          trailCpuBuf[outOffset++] = py;
          trailCpuBuf[outOffset++] = nx;
          trailCpuBuf[outOffset++] = ny;
          trailCpuBuf[outOffset++] = sNorm;
          trailCpuBuf[outOffset++] = 1.0;
        }

        gl.bufferSubData(gl.ARRAY_BUFFER, 0, trailCpuBuf.subarray(0, outOffset));
        gl.uniform1f(uTr.u_dimFactor, Math.max(0, Math.min(1, s.fadeAlpha)));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, nPts * 2);
      }
      gl.uniform1f(uTr.u_isShootingStar, 0.0);
    }

    // -------------------------------------------------------------------------
    // PASS 4: Sling-to-Launch Dashed Brass Preview Arc, Throw Cord & Markers
    // -------------------------------------------------------------------------
    if (slingOriginWorld) {
      setAlphaBlend();
      const activePal = isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE;
      const bgVec3 = activePal.skyCenter.vec3;

      if (!slingCancelArmed && slingPointerWorld) {
        gl.useProgram(programs.sling.program);
        const uSling = programs.sling.u;
        gl.uniform2f(uSling.u_resolution, glu.physW, glu.physH);
        gl.uniform2f(uSling.u_centerPx, glu.centerPxX, glu.centerPxY);
        gl.uniform1f(uSling.u_scalePx, glu.scalePx);
        gl.uniform1f(uSling.u_dpr, glu.dpr);
        gl.bindVertexArray(slingVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, slingVbo);

        // 4a. Preview trajectory dashed arc
        if (preview && preview.points && preview.pointCount >= 2) {
          const isEscape = preview.regime === "escape";
          const isPlunge = preview.regime === "plunge";
          const isHarmonic = Boolean(preview.nearHarmonic) && !isEscape && !isPlunge;
          const arcColor =
            isEscape || isPlunge
              ? activePal.escapeWarn.vec3
              : isHarmonic
                ? (isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassSpark.vec3)
                : activePal.brassStrong.vec3;

          const count = Math.min(preview.pointCount, 180);
          let cumCss = 0;
          let o = 0;
          for (let k = 0; k < count; k += 1) {
            const px = preview.points[k * 2];
            const py = preview.points[k * 2 + 1];
            if (k > 0) {
              cumCss += Math.hypot(
                px - preview.points[(k - 1) * 2],
                py - preview.points[(k - 1) * 2 + 1]
              ) * scaleCss;
            }
            let tx = 0;
            let ty = 1;
            if (k === 0) {
              tx = preview.points[2] - px;
              ty = preview.points[3] - py;
            } else if (k === count - 1) {
              tx = px - preview.points[(k - 1) * 2];
              ty = py - preview.points[(k - 1) * 2 + 1];
            } else {
              tx = preview.points[(k + 1) * 2] - preview.points[(k - 1) * 2];
              ty = preview.points[(k + 1) * 2 + 1] - preview.points[(k - 1) * 2 + 1];
            }
            const tLen = Math.hypot(tx, ty);
            const nx = tLen > 1e-8 ? -ty / tLen : 0;
            const ny = tLen > 1e-8 ? tx / tLen : 1;
            const tNorm = k / Math.max(count - 1, 1);

            slingCpuBuf[o++] = px; slingCpuBuf[o++] = py;
            slingCpuBuf[o++] = nx; slingCpuBuf[o++] = ny;
            slingCpuBuf[o++] = cumCss; slingCpuBuf[o++] = tNorm; slingCpuBuf[o++] = -1.0;

            slingCpuBuf[o++] = px; slingCpuBuf[o++] = py;
            slingCpuBuf[o++] = nx; slingCpuBuf[o++] = ny;
            slingCpuBuf[o++] = cumCss; slingCpuBuf[o++] = tNorm; slingCpuBuf[o++] = 1.0;
          }

          gl.bufferSubData(gl.ARRAY_BUFFER, 0, slingCpuBuf.subarray(0, o));
          gl.uniform1f(uSling.u_strokeCss, isHarmonic ? 1.75 : 1.50);
          gl.uniform3f(uSling.u_color, arcColor[0], arcColor[1], arcColor[2]);
          gl.uniform1f(uSling.u_alpha, 0.84);
          gl.uniform1f(uSling.u_dashCss, 6.0);
          gl.uniform1f(uSling.u_gapCss, isEscape ? 9.0 : 5.0);
          gl.uniform1f(uSling.u_dashOffset, reducedMotion ? 0.0 : timeSec * 18.0);
          gl.uniform1f(uSling.u_tailFade, isEscape ? 0.85 : 0.64);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, count * 2);
        }

        // 4b. Throw vector cord (origin -> pointer clamped <= 240 CSS px) + speed notches + chevron
        const cdx = slingPointerWorld.x - slingOriginWorld.x;
        const cdy = slingPointerWorld.y - slingOriginWorld.y;
        const cLenWorld = Math.hypot(cdx, cdy);
        const maxCordWorld = 240.0 / Math.max(scaleCss, 1e-4);
        const clampedLenWorld = Math.min(cLenWorld, maxCordWorld);
        if (clampedLenWorld > 1e-5) {
          const dirX = cdx / cLenWorld;
          const dirY = cdy / cLenWorld;
          const endX = slingOriginWorld.x + dirX * clampedLenWorld;
          const endY = slingOriginWorld.y + dirY * clampedLenWorld;
          const cordColor = activePal.brassStrong.vec3;

          drawLineSegment(uSling, slingOriginWorld.x, slingOriginWorld.y, endX, endY, 1.25, cordColor, 0.86, 0, 0, 0, 0);

          // Speed notches every 22 CSS px (4 CSS px perpendicular)
          const cordLenCss = clampedLenWorld * scaleCss;
          const notchStepWorld = 22.0 / Math.max(scaleCss, 1e-4);
          const notchHalfWorld = 2.0 / Math.max(scaleCss, 1e-4);
          const perpX = -dirY;
          const perpY = dirX;
          for (let dCss = 22.0; dCss < cordLenCss - 12.0; dCss += 22.0) {
            const dW = (dCss / 22.0) * notchStepWorld;
            const mx = slingOriginWorld.x + dirX * dW;
            const my = slingOriginWorld.y + dirY * dW;
            drawLineSegment(
              uSling,
              mx - perpX * notchHalfWorld,
              my - perpY * notchHalfWorld,
              mx + perpX * notchHalfWorld,
              my + perpY * notchHalfWorld,
              1.0,
              cordColor,
              0.72,
              0, 0, 0, 0
            );
          }

          // Directional chevron (7 CSS px arms) at pointer tip
          const chevW = 7.0 / Math.max(scaleCss, 1e-4);
          const bx1 = endX - dirX * chevW + perpX * (chevW * 0.65);
          const by1 = endY - dirY * chevW + perpY * (chevW * 0.65);
          const bx2 = endX - dirX * chevW - perpX * (chevW * 0.65);
          const by2 = endY - dirY * chevW - perpY * (chevW * 0.65);
          drawLineSegment(uSling, endX, endY, bx1, by1, 1.35, cordColor, 0.90, 0, 0, 0, 0);
          drawLineSegment(uSling, endX, endY, bx2, by2, 1.35, cordColor, 0.90, 0, 0, 0, 0);
        }
      }

      // 4c. Origin reticle + perihelion/aphelion diamonds + plunge X
      gl.useProgram(programs.overlay.program);
      const uOv = programs.overlay.u;
      gl.uniform2f(uOv.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uOv.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uOv.u_scalePx, glu.scalePx);
      gl.uniform1f(uOv.u_dpr, glu.dpr);
      gl.bindVertexArray(quadVao);

      const origCol = slingCancelArmed ? activePal.cancelMuted.vec3 : activePal.brassStrong.vec3;
      drawOverlayQuad(uOv, glu, slingOriginWorld.x, slingOriginWorld.y, 12.0, 2, 7.0, 1.0, 0.0, origCol, bgVec3, 0.90, themeMix);

      if (!slingCancelArmed && preview) {
        if (preview.perihelion) {
          const periCol = isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassSpark.vec3;
          const tang = Math.atan2(preview.perihelion.y, preview.perihelion.x) + Math.PI * 0.5;
          drawOverlayQuad(uOv, glu, preview.perihelion.x, preview.perihelion.y, 9.0, 3, 5.0, 1.0, tang, periCol, bgVec3, 0.92, themeMix);
        }
        if (preview.regime === "bound" && preview.aphelion) {
          const aphCol = isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassPrimary.vec3;
          const tang = Math.atan2(preview.aphelion.y, preview.aphelion.x) + Math.PI * 0.5;
          drawOverlayQuad(uOv, glu, preview.aphelion.x, preview.aphelion.y, 9.0, 4, 5.5, 1.0, tang, aphCol, bgVec3, 0.88, themeMix);
        }
        if (preview.regime === "plunge" && preview.plungePoint) {
          drawOverlayQuad(uOv, glu, preview.plungePoint.x, preview.plungePoint.y, 8.0, 5, 6.0, 1.0, 0.0, activePal.escapeWarn.vec3, bgVec3, 0.92, themeMix);
        }
      }
    }

    // -------------------------------------------------------------------------
    // PASS 5: Central Star(s) Corona (Midnight) / Amber Wash + Engraved Sunbeams (Daylight)
    // -------------------------------------------------------------------------
    if (starCount > 0) {
      if (isDaylight) {
        setAlphaBlend();
      } else {
        setAdditiveBlend();
      }
      gl.useProgram(programs.corona.program);
      const uCor = programs.corona.u;
      gl.uniform2f(uCor.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uCor.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uCor.u_scalePx, glu.scalePx);
      gl.uniform1f(uCor.u_dpr, glu.dpr);
      gl.uniform1f(uCor.u_quadRadiusFactor, 5.5);
      gl.uniform1f(uCor.u_time, timeSec);
      gl.uniform1f(uCor.u_sunRot, sunRotRad);
      gl.uniform1f(uCor.u_themeMix, themeMix);
      gl.uniform1f(uCor.u_reducedMotion, redF);
      gl.uniform1f(uCor.u_starMassScale, starMassScale);
      gl.bindVertexArray(quadVao);

      for (let k = 0; k < starCount; k += 1) {
        const sIdx = k * 4;
        const rStar = starsBuf[sIdx + 2];
        gl.uniform2f(uCor.u_worldPos, starsBuf[sIdx], starsBuf[sIdx + 1]);
        gl.uniform1f(uCor.u_halfSizeCss, rStar * 5.5);
        gl.uniform1f(uCor.u_starRadiusCss, rStar);
        gl.uniform1f(uCor.u_variant, starsBuf[sIdx + 3]);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 6: Grazing Comet Ion & Dust Tails (archetype == 4)
    // -------------------------------------------------------------------------
    let hasComet = false;
    for (let i = 0; i < bodies.length; i += 1) {
      if (bodies[i] && !bodies[i].isStar && bodies[i].archetype === 4) {
        hasComet = true;
        break;
      }
    }
    if (hasComet) {
      if (isDaylight) {
        setAlphaBlend();
      } else {
        setAdditiveBlend();
      }
      gl.useProgram(programs.comet.program);
      const uCom = programs.comet.u;
      gl.uniform2f(uCom.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uCom.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uCom.u_scalePx, glu.scalePx);
      gl.uniform1f(uCom.u_dpr, glu.dpr);
      gl.uniform1f(uCom.u_time, timeSec);
      gl.uniform1f(uCom.u_themeMix, themeMix);
      gl.uniform1f(uCom.u_reducedMotion, redF);
      gl.bindVertexArray(quadVao);

      for (let i = 0; i < bodies.length; i += 1) {
        const b = bodies[i];
        if (!b || b.isStar || b.archetype !== 4) continue;
        const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
        const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
        const rNuc = getBodyRadiusCss(b.mass, 4, proj.isMobilePortrait, -1, proj.skyRadius);

        // Nearest star vector
        let sx = 0;
        let sy = 0;
        let minD = Infinity;
        for (let s = 0; s < starCount; s += 1) {
          const d = Math.hypot(wx - starsBuf[s * 4], wy - starsBuf[s * 4 + 1]);
          if (d < minD) {
            minD = d;
            sx = starsBuf[s * 4];
            sy = starsBuf[s * 4 + 1];
          }
        }
        const dx = wx - sx;
        const dy = wy - sy;
        const dist = Math.hypot(dx, dy);
        const ionX = dist > 1e-5 ? dx / dist : 1.0;
        const ionY = dist > 1e-5 ? dy / dist : 0.0;

        const vLen = Math.hypot(b.vx || 0, b.vy || 0);
        let dustX = ionX;
        let dustY = ionY;
        if (vLen > 1e-4) {
          const rawX = 0.74 * ionX - 0.26 * ((b.vx || 0) / vLen);
          const rawY = 0.74 * ionY - 0.26 * ((b.vy || 0) / vLen);
          const rLen = Math.hypot(rawX, rawY);
          if (rLen > 1e-5) {
            dustX = rawX / rLen;
            dustY = rawY / rLen;
          }
        }

        const activity = Math.max(0.38, Math.min(2.15, Math.pow(1.45 / Math.max(dist, 0.38), 1.30)));
        const lIon = Math.max(24.0, Math.min(128.0, 52.0 * activity));
        const lDust = Math.max(18.0, Math.min(96.0, 38.0 * activity));

        gl.uniform2f(uCom.u_worldPos, wx, wy);
        gl.uniform1f(uCom.u_activity, activity);

        // Dust tail first (broader)
        gl.uniform2f(uCom.u_dir, dustX, dustY);
        gl.uniform1f(uCom.u_lengthCss, lDust);
        gl.uniform1f(uCom.u_baseHalfWCss, rNuc * 0.95);
        gl.uniform1f(uCom.u_tipHalfWCss, rNuc * 5.35);
        gl.uniform1f(uCom.u_expandPow, 1.15);
        gl.uniform1f(uCom.u_isDust, 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Ion tail second (narrow sapphire filament)
        gl.uniform2f(uCom.u_dir, ionX, ionY);
        gl.uniform1f(uCom.u_lengthCss, lIon);
        gl.uniform1f(uCom.u_baseHalfWCss, rNuc * 0.65);
        gl.uniform1f(uCom.u_tipHalfWCss, rNuc * 3.05);
        gl.uniform1f(uCom.u_expandPow, 1.0);
        gl.uniform1f(uCom.u_isDust, 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 7: Central Star(s) Photosphere Disc
    // -------------------------------------------------------------------------
    if (starCount > 0) {
      setAlphaBlend();
      gl.useProgram(programs.photo.program);
      const uPh = programs.photo.u;
      gl.uniform2f(uPh.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uPh.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uPh.u_scalePx, glu.scalePx);
      gl.uniform1f(uPh.u_dpr, glu.dpr);
      gl.uniform1f(uPh.u_quadRadiusFactor, 1.15);
      gl.uniform1f(uPh.u_plasmaTime, plasmaTimeSec);
      gl.uniform1f(uPh.u_themeMix, themeMix);
      gl.uniform1f(uPh.u_reducedMotion, redF);
      gl.uniform1f(uPh.u_starMassScale, starMassScale);
      gl.bindVertexArray(quadVao);

      for (let k = 0; k < starCount; k += 1) {
        const sIdx = k * 4;
        const rStar = starsBuf[sIdx + 2];
        gl.uniform2f(uPh.u_worldPos, starsBuf[sIdx], starsBuf[sIdx + 1]);
        gl.uniform1f(uPh.u_halfSizeCss, rStar * 1.15);
        gl.uniform1f(uPh.u_starRadiusCss, rStar);
        gl.uniform1f(uPh.u_variant, starsBuf[sIdx + 3]);
        gl.uniform1f(uPh.u_seed, k * 13.7);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 8: Celestial Bodies + Unified Analytic Tilted Rings
    // -------------------------------------------------------------------------
    setAlphaBlend();
    gl.useProgram(programs.body.program);
    const uBod = programs.body.u;
    gl.uniform2f(uBod.u_resolution, glu.physW, glu.physH);
    gl.uniform2f(uBod.u_centerPx, glu.centerPxX, glu.centerPxY);
    gl.uniform1f(uBod.u_scalePx, glu.scalePx);
    gl.uniform1f(uBod.u_dpr, glu.dpr);
    gl.uniform1f(uBod.u_cloudShift, cloudShift);
    gl.uniform1f(uBod.u_themeMix, themeMix);
    gl.uniform1i(uBod.u_starCount, starCount);
    gl.uniform4fv(uBod.u_stars, starsBuf);
    gl.uniform2fv(uBod.u_triadPos, triadBuf);
    gl.bindVertexArray(quadVao);

    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      if (!b || b.isStar) continue;
      const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
      const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
      const arch = b.archetype >= 0 && b.archetype <= 4 ? b.archetype : 0;
      const hasRings = Boolean(b.hasRings) && arch !== 4;
      const triadIdx = triadCount >= 3 && b.triadIndex >= 0 && b.triadIndex < 3 ? b.triadIndex : -1;
      const rBody = getBodyRadiusCss(b.mass, arch, proj.isMobilePortrait, triadIdx, proj.skyRadius);
      const quadFactor = hasRings ? 2.70 : (arch === 4 ? 2.50 : 1.55);
      const isDimmed = Boolean(b.muted) || (anySolo && !b.solo);

      gl.uniform2f(uBod.u_worldPos, wx, wy);
      gl.uniform1f(uBod.u_halfSizeCss, rBody * quadFactor);
      gl.uniform1f(uBod.u_quadRadiusFactor, quadFactor);
      gl.uniform1f(uBod.u_bodyRadiusCss, rBody);
      gl.uniform2f(uBod.u_bodyWorldPos, wx, wy);
      gl.uniform1i(uBod.u_archetype, arch);
      gl.uniform1f(uBod.u_hasRings, hasRings ? 1.0 : 0.0);
      gl.uniform1f(uBod.u_seed, Number.isFinite(b.seed) ? b.seed : i * 7.3);
      gl.uniform1f(uBod.u_spinAngle, spinAngles[arch] || 0);
      gl.uniform1f(uBod.u_dimFactor, isDimmed ? 0.80 : 1.0);
      gl.uniform1i(uBod.u_triadIndex, triadIdx);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // -------------------------------------------------------------------------
    // PASS 9: Hover & Selected World Astrolabe Brass Reticle
    // -------------------------------------------------------------------------
    if (hoveredBodyId || (reticleBodyId && reticleAlpha > 0.01)) {
      setAlphaBlend();
      gl.useProgram(programs.overlay.program);
      const uOv = programs.overlay.u;
      gl.uniform2f(uOv.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uOv.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uOv.u_scalePx, glu.scalePx);
      gl.uniform1f(uOv.u_dpr, glu.dpr);
      gl.bindVertexArray(quadVao);

      const bgVec3 = (isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE).skyCenter.vec3;

      for (let i = 0; i < bodies.length; i += 1) {
        const b = bodies[i];
        if (!b) continue;
        const isSel = reticleBodyId && b.id === reticleBodyId && reticleAlpha > 0.01;
        const isHov = hoveredBodyId && b.id === hoveredBodyId && !isSel;
        if (!isSel && !isHov) continue;

        const wx = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2] : b.x;
        const wy = renderPos && renderPos.length >= (i + 1) * 2 ? renderPos[i * 2 + 1] : b.y;
        const isStar = Boolean(b.isStar);
        let rHov;
        let rSel;
        if (isStar) {
          const rStar = getStarRadiusCss(proj.skyRadius, starCount, b.starVariant === 1 ? 1 : 0, starMassScale);
          rHov = rStar + 8.0;
          rSel = rStar + 10.0;
        } else {
          const arch = b.archetype >= 0 && b.archetype <= 4 ? b.archetype : 0;
          const hasRings = Boolean(b.hasRings) && arch !== 4;
          const rBody = getBodyRadiusCss(b.mass, arch, proj.isMobilePortrait, b.triadIndex ?? -1, proj.skyRadius);
          rHov = hasRings ? rBody * 2.52 : rBody + 7.0;
          // G13 clean ring clearance: R_reticle = 2.52 * R_body for ringed worlds!
          rSel = hasRings ? rBody * 2.52 : rBody + 8.5;
        }

        if (isHov) {
          const col = isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassPrimary.vec3;
          drawOverlayQuad(uOv, glu, wx, wy, rHov + 6.0, 0, rHov, 1.0, 0.0, col, bgVec3, isDaylight ? 0.52 : 0.58, themeMix);
        }
        if (isSel) {
          const col = isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassStrong.vec3;
          drawOverlayQuad(uOv, glu, wx, wy, rSel + 10.0, 1, rSel, reticleDrawProgress, reticleRotRad, col, bgVec3, (isDaylight ? 0.88 : 0.90) * reticleAlpha, themeMix);
        }
      }
    }

    // -------------------------------------------------------------------------
    // PASS 10: Foreground Crisp 4-Point Brass Micro-Spark (first 260ms of crossing/merge)
    // -------------------------------------------------------------------------
    if (!reducedMotion) {
      let hasSpark = false;
      for (let i = 0; i < 8; i += 1) {
        const p = pulses[i];
        if (p && p.ageSec >= 0 && p.ageSec <= 0.28 && p.intensity > 0) {
          hasSpark = true;
          break;
        }
      }
      if (hasSpark) {
        if (isDaylight) setAlphaBlend();
        else setAdditiveBlend();
        gl.useProgram(programs.overlay.program);
        const uOv = programs.overlay.u;
        gl.uniform2f(uOv.u_resolution, glu.physW, glu.physH);
        gl.uniform2f(uOv.u_centerPx, glu.centerPxX, glu.centerPxY);
        gl.uniform1f(uOv.u_scalePx, glu.scalePx);
        gl.uniform1f(uOv.u_dpr, glu.dpr);
        gl.bindVertexArray(quadVao);

        const sparkColA = isDaylight ? DAYLIGHT_PALETTE.brassStrong.vec3 : MIDNIGHT_PALETTE.brassSpark.vec3;
        const sparkColB = isDaylight ? DAYLIGHT_PALETTE.armB.needle.vec3 : MIDNIGHT_PALETTE.armB.spark.vec3;
        const bgVec3 = (isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE).skyCenter.vec3;
        for (let i = 0; i < 8; i += 1) {
          const p = pulses[i];
          if (!p || p.ageSec < 0 || p.ageSec > 0.28 || p.intensity <= 0) continue;
          const attack = Math.min(1, p.ageSec / 0.025);
          const glintEnv = attack * Math.exp(-p.ageSec * 11.5) * p.intensity;
          if (glintEnv <= 0.005) continue;
          const isArmBPulse = Boolean(p.isMeridian && p.arm === "secondary");
          if (isArmBPulse) {
            drawOverlayQuad(
              uOv,
              glu,
              p.worldX,
              p.worldY,
              18.5,
              6,
              0,
              1.0,
              armBDir ? armBDir.rad : 0.0,
              sparkColB,
              bgVec3,
              glintEnv * (isDaylight ? 0.62 : 0.80),
              themeMix
            );
          } else {
            drawOverlayQuad(
              uOv,
              glu,
              p.worldX,
              p.worldY,
              22.0,
              6,
              0,
              1.0,
              0.0,
              sparkColA,
              bgVec3,
              glintEnv * (isDaylight ? 0.65 : 0.85),
              themeMix
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // PASS 10b: Shooting Star 4-pt Starflare Heads, Ring-Pluck Glints & Launch Cues (UX_SPEC_V1_2 §4.1)
    // -------------------------------------------------------------------------
    const maxGlintAge = reducedMotion ? 0.36 : 0.55;
    const maxCueAge = reducedMotion ? 0.15 : 0.26;
    let hasShootingOverlay = Boolean(shootingStars && shootingStars.length > 0);
    if (!hasShootingOverlay && shootingStarGlints) {
      for (let i = 0; i < shootingStarGlints.length; i += 1) {
        const g = shootingStarGlints[i];
        if (g && g.ageSec >= 0 && g.ageSec <= maxGlintAge) {
          hasShootingOverlay = true;
          break;
        }
      }
    }
    if (!hasShootingOverlay && launchCues) {
      for (let i = 0; i < launchCues.length; i += 1) {
        const lc = launchCues[i];
        if (lc && lc.ageSec >= 0 && lc.ageSec <= maxCueAge) {
          hasShootingOverlay = true;
          break;
        }
      }
    }

    if (hasShootingOverlay) {
      if (isDaylight) setAlphaBlend();
      else setAdditiveBlend();
      gl.useProgram(programs.overlay.program);
      const uOv = programs.overlay.u;
      gl.uniform2f(uOv.u_resolution, glu.physW, glu.physH);
      gl.uniform2f(uOv.u_centerPx, glu.centerPxX, glu.centerPxY);
      gl.uniform1f(uOv.u_scalePx, glu.scalePx);
      gl.uniform1f(uOv.u_dpr, glu.dpr);
      gl.bindVertexArray(quadVao);

      const ssPal = isDaylight ? SHOOTING_STAR_PALETTES.daylight : SHOOTING_STAR_PALETTES.midnight;
      const bgVec3 = (isDaylight ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE).skyCenter.vec3;

      // 1. Shooting Star 4-point concave astroid starflare heads (Mode 7)
      if (shootingStars) {
        for (let c = 0; c < shootingStars.length; c += 1) {
          const s = shootingStars[c];
          if (!s || !(s.fadeAlpha > 0.002) || !Number.isFinite(s.x) || !Number.isFinite(s.y)) continue;
          const headingRad = Math.atan2(s.vy || 0, s.vx || 1);
          drawOverlayQuad(
            uOv,
            glu,
            s.x,
            s.y,
            18.0,
            7,
            0,
            1.0,
            headingRad,
            ssPal.headFlare.vec3,
            bgVec3,
            Math.max(0, Math.min(1, s.fadeAlpha)),
            themeMix
          );
        }
      }

      // 2. Ring-pluck glint flares (12-slot pool, 0.55 s normal / 0.36 s reduced motion)
      if (shootingStarGlints) {
        for (let i = 0; i < shootingStarGlints.length; i += 1) {
          const g = shootingStarGlints[i];
          if (!g || g.ageSec < 0 || g.ageSec > maxGlintAge) continue;
          if (reducedMotion) {
            const env = Math.min(1, g.ageSec / 0.04) * Math.max(0, 1 - g.ageSec / 0.36);
            if (env <= 0.005) continue;
            drawOverlayQuad(
              uOv,
              glu,
              g.worldX,
              g.worldY,
              14.0,
              8,
              0.0,
              1.0,
              0.0,
              ssPal.pluckRing.vec3,
              bgVec3,
              env * (isDaylight ? 0.55 : 0.65),
              themeMix
            );
          } else {
            const tailCut = g.ageSec < 0.44 ? 1 : Math.max(0, 1 - (g.ageSec - 0.44) / 0.11);
            const env = Math.min(1, g.ageSec / 0.035) * Math.exp(-g.ageSec * 6.5) * tailCut;
            if (env <= 0.005) continue;
            // Delicate expanding pluck ring (Mode 8)
            const rRing = 4.0 + (isDaylight ? 24.0 : 26.0) * (1 - Math.exp(-g.ageSec * 6.0));
            const strokeCss = 1.1 + (0.45 - 1.1) * Math.min(1, g.ageSec / 0.55);
            drawOverlayQuad(
              uOv,
              glu,
              g.worldX,
              g.worldY,
              rRing + 4.0,
              8,
              rRing,
              strokeCss,
              0.0,
              ssPal.pluckRing.vec3,
              bgVec3,
              env * (isDaylight ? 0.52 : 0.65),
              themeMix
            );
            // 45°-rotated 4-pt diamond twinkle (Mode 6)
            drawOverlayQuad(
              uOv,
              glu,
              g.worldX,
              g.worldY,
              14.0,
              6,
              0,
              1.0,
              Math.PI * 0.25,
              ssPal.pluckStar.vec3,
              bgVec3,
              env * (isDaylight ? 0.85 : 0.90),
              themeMix
            );
          }
        }
      }

      // 3. Double-tap empty sky launch cue (260 ms normal / 150 ms reduced motion)
      if (launchCues) {
        for (let i = 0; i < launchCues.length; i += 1) {
          const lc = launchCues[i];
          if (!lc || lc.ageSec < 0 || lc.ageSec > maxCueAge) continue;
          const u = lc.ageSec / maxCueAge;
          const alpha = (1 - u) * (isDaylight ? 0.44 : 0.52);
          if (alpha <= 0.005) continue;
          const rCue = reducedMotion ? 10.0 : 4.0 + 14.0 * u;
          drawOverlayQuad(
            uOv,
            glu,
            lc.worldX,
            lc.worldY,
            rCue + 4.0,
            8,
            rCue,
            1.0,
            0.0,
            ssPal.launchRing.vec3,
            bgVec3,
            alpha,
            themeMix
          );
        }
      }
    }

    gl.bindVertexArray(null);
    return true;
  }

  return {
    render,
    isContextLost() {
      return contextLost || (typeof gl.isContextLost === "function" && gl.isContextLost());
    },
    handleContextLost() {
      contextLost = true;
    },
    restoreContext() {
      if (disposed) return false;
      return initGpuResources();
    },
    dispose() {
      disposed = true;
      deleteGpuResources();
    }
  };
}
