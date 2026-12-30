/**
 * CARILLON — Core GLSL ES 3.00 es Shaders (Zero Optional Extensions)
 *
 * Strictly aligns with docs/SHADER_ART_DIRECTION.md §2–§4 & §7:
 * - #version 300 es, precision highp float
 * - Dual-theme optical split (Midnight Observatory emissive vs Daylight Atelier copperplate folio)
 * - 1/255 Interleaved Gradient Noise (IGN) anti-banding dither
 * - 3-plane parallax starfield (Midnight) / cotton-rag grain + compass + astroid stars (Daylight)
 * - Brass astrolabe concentric rings, 12 o'clock Golden Solstice Meridian, u_pulses[8] ripples
 * - Multi-octave FBM solar plasma + Eddington limb darkening + bounded corona (<= 5.2*R_star)
 * - 16/12 alternating engraved Daylight sunbeams + brushed brass sun-disc
 * - Unified ray-sphere shaded 5 archetypes + tilted rings (Cassini gap [1.73,1.84], 3D shadow)
 * - Grazing comet ion/dust tails, tapered orbital ribbon trails w/ chord-flash & 40% dim
 * - Flowing dashed brass sling preview, perihelion/aphelion diamonds, escape terracotta
 * - Selection reticle (2.52*R ringed clearance, 360ms draw-on) & foreground 4-point strike glint
 */

const GLSL_NOISE_COMMON = `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec4 hash42(vec2 p) {
  vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float valueNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  v += a * valueNoise2(p);
  p = rot * p * 2.03 + vec2(11.3, 7.1);
  a *= 0.5;
  v += a * valueNoise2(p);
  return v / 0.75;
}

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise2(p);
    p = rot * p * 2.04 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v / 0.9375;
}

float fbm3D(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * valueNoise3(p);
    p = p * 2.05 + vec3(13.7, 29.3, 7.9);
    a *= 0.5;
  }
  return v / 0.875;
}

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(1e-7)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(clamp(c, vec3(1e-7), vec3(1.0)), vec3(1.0 / 2.2));
}

vec4 blendOver(vec4 dst, vec4 src) {
  float outA = src.a + dst.a * (1.0 - src.a);
  if (outA <= 1e-5) return vec4(0.0);
  vec3 outRgb = (src.rgb * src.a + dst.rgb * dst.a * (1.0 - src.a)) / outA;
  return vec4(outRgb, outA);
}

vec3 softShoulder(vec3 c) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c / (1.0 + 0.16 * max(lum, 0.0));
}

// Continuous 4-class Stellar Spectrum weights (UX_SPEC_V1_2.md §2.1).
// Uses strictly ascending smoothstep(low, high, x) for 100% GLSL ES 3.00 spec safety!
// At rawScale == 1.00, all four weights evaluate to exact 0.0.
vec4 evalStellarWeights(float rawScale) {
  float s = clamp(rawScale, 0.40, 2.50);
  float dwarfT    = (s < 1.0) ? (1.0 - smoothstep(0.40, 1.00, s)) : 0.0;
  float giantT    = (s > 1.0) ? smoothstep(1.00, 1.75, s) : 0.0;
  float collapseT = smoothstep(1.88, 2.04, s);
  float singDepth = smoothstep(2.00, 2.50, s);
  return vec4(dwarfT, giantT, collapseT, singDepth);
}
`;

// ---------------------------------------------------------------------------
// 1. Fullscreen Triangle Vertex Shader (Passes 0 + 1 + 2)
// ---------------------------------------------------------------------------
export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
void main() {
  vec2 pos = vec2(
    float((gl_VertexID & 1) << 2) - 1.0,
    float((gl_VertexID & 2) << 1) - 1.0
  );
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 2. Sky Backdrop + Parallax Starfield + Cotton Folio + Astrolabe + Solstice Meridian
// ---------------------------------------------------------------------------
export const SKY_ASTROLABE_MERIDIAN_FRAG = `#version 300 es
precision highp float;

uniform vec2  u_resolution;
uniform float u_dpr;
uniform vec2  u_centerPx;
uniform float u_scalePx;
uniform float u_skyRadiusCss;
uniform float u_time;
uniform float u_themeMix;
uniform float u_reducedMotion;
uniform vec2  u_pointerNdc;
uniform int   u_starCount;
uniform float u_starClearWorld;
uniform float u_ringRadii[8];
uniform float u_highlightRingRadius;
uniform vec4  u_pulses[8];
uniform float u_pulseIsMeridian[8];
uniform float u_armBEnabled;
uniform vec2  u_armBDir;
uniform vec2  u_armBPerp;
uniform int   u_armBHandleState;
uniform float u_armBSnappedDeg;
uniform float u_miniScale;

out vec4 fragColor;
${GLSL_NOISE_COMMON}

vec3 evalStarPlane(vec2 cssP, float cellSize, float thresh, float rMin, float rMax,
                   float aMin, float aMax, float parallaxPx, int planeIdx,
                   vec2 pOff, float starExcl, float timeSec, float redMot) {
  vec2 q = (cssP + pOff * parallaxPx) / cellSize;
  vec2 id = floor(q);
  vec2 f = fract(q) - 0.5;
  vec4 h = hash42(id + float(planeIdx) * 137.3);
  if (h.z <= thresh) return vec3(0.0);

  vec2 off = (h.xy - 0.5) * 0.72;
  vec2 dCss = (f - off) * cellSize;
  float rNorm = clamp((h.z - thresh) / max(1.0 - thresh, 0.001), 0.0, 1.0);
  float radius = mix(rMin, rMax, rNorm);
  float alpha = mix(aMin, aMax, rNorm);

  // Spectral temperature distribution (SHADER §4.1.1)
  vec3 tint;
  if (h.w < 0.35) {
    tint = vec3(0.9569, 0.8275, 0.6078); // #F4D39B Warm Antique Gold
  } else if (h.w < 0.72) {
    tint = vec3(0.9529, 0.9255, 0.8784); // #F3ECE0 Ivory Starlight
  } else if (h.w < 0.92) {
    tint = vec3(0.7882, 0.8627, 0.9725); // #C9DCF8 Celestial Blue-White
  } else {
    tint = vec3(0.9020, 0.7137, 0.6118); // #E6B69C Pale Copper-Rose
  }

  float phase = fract(h.z * 19.3);
  float twinkle = mix(0.86 + 0.14 * sin(timeSec * (0.45 + 0.85 * phase) + h.w * 6.2831853), 1.0, redMot);

  float d2 = dot(dCss, dCss);
  float sigma = max(radius * 0.65, 0.35);
  float core = exp(-d2 / (2.0 * sigma * sigma));

  float crossGlint = 0.0;
  if (planeIdx == 2) {
    crossGlint = (exp(-abs(dCss.x) * 1.45) * exp(-abs(dCss.y) * 0.28) +
                  exp(-abs(dCss.y) * 1.45) * exp(-abs(dCss.x) * 0.28)) * 0.20;
  }

  return tint * (core + crossGlint) * alpha * twinkle * starExcl;
}

void main() {
  float minRes = max(min(u_resolution.x, u_resolution.y), 1.0);
  vec2 fragPx = gl_FragCoord.xy;
  vec2 cssP = fragPx / u_dpr;
  vec2 centerCss = u_centerPx / u_dpr;
  vec2 relCss = cssP - centerCss; // +y UP in GL!
  vec2 worldPos = (fragPx - u_centerPx) / max(u_scalePx, 1e-4);
  float worldR = length(worldPos);
  float cssR = length(relCss);

  vec2 delta = (fragPx - u_centerPx) / minRes;
  float d = length(delta);

  // ---------------- Midnight Observatory Sky ----------------
  vec3 mnZenith = vec3(0.0588, 0.0902, 0.1608); // #0F1729
  vec3 mnMid    = vec3(0.0392, 0.0627, 0.1216); // #0A101F
  vec3 mnVoid   = vec3(0.0275, 0.0431, 0.0784); // #070B14
  vec3 mnNebC   = vec3(0.1020, 0.1529, 0.2667); // #1A2744
  vec3 mnNebW   = vec3(0.1412, 0.1176, 0.1686); // #241E2B

  vec3 mnSky = mix(mnZenith, mnMid, smoothstep(0.0, 0.48, d));
  mnSky = mix(mnSky, mnVoid, smoothstep(0.42, 0.96, d));

  float driftT = u_time * (1.0 - u_reducedMotion);
  vec2 uvN = delta * 1.55 + vec2(0.004 * driftT, -0.002 * driftT);
  float neb1 = fbm2(uvN);
  float neb2 = fbm2(uvN * 1.45 + vec2(3.7, -2.1));
  float veilMask = smoothstep(0.12, 0.65, d) * (1.0 - smoothstep(0.70, 1.15, d));
  mnSky += (mnNebC - mnMid) * neb1 * 0.14 * veilMask;
  mnSky += (mnNebW - mnMid) * neb2 * 0.09 * veilMask;

  vec2 pOff = u_pointerNdc * (1.0 - u_reducedMotion);
  float starExcl = (u_starCount > 0) ? smoothstep(0.055, 0.16, d) : 1.0;

  if (u_themeMix < 0.99) {
    mnSky += evalStarPlane(cssP,  54.0, 0.62, 0.45, 0.85, 0.18, 0.42, 2.0, 0, pOff, starExcl, u_time, u_reducedMotion);
    mnSky += evalStarPlane(cssP,  92.0, 0.58, 0.85, 1.35, 0.40, 0.72, 5.0, 1, pOff, starExcl, u_time, u_reducedMotion);
    mnSky += evalStarPlane(cssP, 185.0, 0.64, 1.35, 2.05, 0.68, 0.92, 8.5, 2, pOff, starExcl, u_time, u_reducedMotion);
  }

  // Mandatory 1/255 Interleaved Gradient Noise (IGN) anti-banding dither (SHADER §4.1.1)
  float ign = fract(52.9829189 * fract(dot(fragPx, vec2(0.06711056, 0.00583715))));
  mnSky += (ign - 0.5) / 255.0;

  // ---------------- Daylight Atelier Copperplate Folio ----------------
  vec3 dlCenter = vec3(0.9569, 0.9373, 0.8941); // #F4EFE4
  vec3 dlMid    = vec3(0.9373, 0.9098, 0.8471); // #EFE8D8
  vec3 dlAged   = vec3(0.9216, 0.8902, 0.8235); // #EBE3D2
  vec3 dlCorner = vec3(0.8863, 0.8431, 0.7569); // #E2D7C1
  vec3 dlBronzeLine = vec3(0.5490, 0.3922, 0.1333); // #8C6422 (non-text hairlines only!)
  vec3 dlBronzeDeep = vec3(0.4314, 0.3020, 0.0863); // #6E4D16 (deep bronze glyphs/accents)

  vec3 dlSky = mix(dlCenter, dlMid, smoothstep(0.0, 0.52, d));
  dlSky = mix(dlSky, dlAged, smoothstep(0.45, 0.82, d));
  dlSky = mix(dlSky, dlCorner, smoothstep(0.78, 1.15, d));

  if (u_themeMix > 0.01) {
    // Procedural cotton-rag tooth, speckle, mottling, and laid-paper wire cadence
    float tooth = valueNoise2(cssP * vec2(0.55, 0.42)) - 0.5;
    float speck = valueNoise2(cssP * 1.35 + 17.3) - 0.5;
    float rag   = fbm2(cssP * 0.0085) - 0.5;
    float laid  = (sin(cssP.y * (6.2831853 / 26.0)) * 0.5 + 0.5) * 0.0045;
    dlSky += vec3(1.0, 0.95, 0.86) * (tooth * 0.028 + speck * 0.016 + rag * 0.024)
           - vec3(0.012, 0.014, 0.018) * laid;

    // Copperplate compass double bezel at 0.96 * skyRadiusCss
    float rComp = u_skyRadiusCss * 0.96;
    float aaCss = 0.85 / u_dpr;
    float bezel1 = 1.0 - smoothstep(0.375 - aaCss, 0.375 + aaCss, abs(cssR - rComp));
    float bezel2 = 1.0 - smoothstep(0.375 - aaCss, 0.375 + aaCss, abs(cssR - (rComp + 5.0)));
    dlSky = mix(dlSky, dlBronzeLine, max(bezel1, bezel2) * 0.22);

    // 72 minor 5-deg + 12 major 30-deg compass ticks
    float ang = (cssR > 1e-3) ? atan(relCss.y, relCss.x) : 0.0;
    float angPos = mod(ang + 6.2831853, 6.2831853);
    float sector5 = 6.2831853 / 72.0;
    float da5 = abs(mod(angPos + sector5 * 0.5, sector5) - sector5 * 0.5) * max(cssR, 1.0);
    float tick5 = (1.0 - smoothstep(0.35 - aaCss, 0.35 + aaCss, da5))
                * step(rComp, cssR) * step(cssR, rComp + 4.0);
    dlSky = mix(dlSky, dlBronzeLine, tick5 * 0.20);

    float sector30 = 6.2831853 / 12.0;
    float da30 = abs(mod(angPos + sector30 * 0.5, sector30) - sector30 * 0.5) * max(cssR, 1.0);
    float tick30 = (1.0 - smoothstep(0.525 - aaCss, 0.525 + aaCss, da30))
                 * step(rComp, cssR) * step(cssR, rComp + 9.0);
    dlSky = mix(dlSky, dlBronzeDeep, tick30 * 0.34);

    // 4 cardinal diamond finials on compass bezel
    for (int c = 0; c < 4; c++) {
      float ca = float(c) * 1.5707963;
      vec2 cp = vec2(cos(ca), sin(ca)) * (rComp + 11.0);
      vec2 dp = abs(relCss - cp);
      float diam = 1.0 - smoothstep(3.5 - aaCss, 3.5 + aaCss, dp.x + dp.y);
      dlSky = mix(dlSky, dlBronzeDeep, diam * 0.42);
    }

    // Static cartographic engraved stars (~26 stars on 175px grid)
    if (d > 0.20 && d < 0.95) {
      vec2 cq = cssP / 175.0;
      vec2 cid = floor(cq);
      vec2 cf = fract(cq) - 0.5;
      vec4 ch = hash42(cid + 411.7);
      if (ch.z > 0.62) {
        vec2 coff = (ch.xy - 0.5) * 0.66;
        vec2 dp = (cf - coff) * 175.0;
        float rn = clamp((ch.z - 0.62) / 0.38, 0.0, 1.0);
        if (ch.w > 0.45) {
          float rAst = mix(3.2, 5.5, rn);
          float ast = pow(abs(dp.x) + 1e-4, 0.62) + pow(abs(dp.y) + 1e-4, 0.62);
          float thr = pow(rAst, 0.62);
          float mask = 1.0 - smoothstep(thr - 0.22, thr + 0.22, ast);
          dlSky = mix(dlSky, dlBronzeDeep, mask * mix(0.16, 0.28, rn));
        } else {
          float dist = length(dp);
          float dotM = 1.0 - smoothstep(1.1 - aaCss, 1.1 + aaCss, dist);
          float ringM = 1.0 - smoothstep(0.325 - aaCss, 0.325 + aaCss, abs(dist - 2.8));
          dlSky = mix(dlSky, dlBronzeDeep, max(dotM, ringM * 0.85) * mix(0.18, 0.26, rn));
        }
      }
    }
  }

  vec3 col = mix(mnSky, dlSky, u_themeMix);

  // ---------------- Pass 1: Brass Astrolabe Concentric Rings ----------------
  vec3 mnBrassPrim = vec3(0.8314, 0.6863, 0.4157); // #D4AF6A
  vec3 mnBrassStr  = vec3(0.9098, 0.7882, 0.5294); // #E8C987
  vec3 mnBrassSpk  = vec3(1.0000, 0.9412, 0.7843); // #FFF0C8
  vec3 dlGiltShim  = vec3(0.7882, 0.5725, 0.1804); // #C9922E
  vec3 dlGiltLeaf  = vec3(0.7882, 0.6039, 0.2314); // #C99A3B
  vec3 dlWashAmb   = vec3(0.8745, 0.7059, 0.4078); // #DFB468

  vec3 ringCol = mix(mnBrassPrim, dlBronzeLine, u_themeMix);
  vec3 strongCol = mix(mnBrassStr, dlBronzeDeep, u_themeMix);
  float aaPx = 0.85;

  for (int k = 0; k < 8; k++) {
    float rk = u_ringRadii[k];
    if (rk <= 0.0) continue;
    float distPx = abs(worldR - rk) * u_scalePx;
    bool isTonic = (k == 0 || k == 3 || k == 7);
    float halfStrokePx = (isTonic ? 0.50 : 0.375) * u_dpr;
    float line = 1.0 - smoothstep(halfStrokePx - aaPx, halfStrokePx + aaPx, distPx);
    float alpha = isTonic ? mix(0.16, 0.22, u_themeMix) : mix(0.085, 0.12, u_themeMix);
    col = mix(col, ringCol, line * alpha);
  }

  // Highlighted Tune Orbit harmonic ring
  if (u_highlightRingRadius > 0.0) {
    float distPx = abs(worldR - u_highlightRingRadius) * u_scalePx;
    float halfStrokePx = 0.675 * u_dpr;
    float line = 1.0 - smoothstep(halfStrokePx - aaPx, halfStrokePx + aaPx, distPx);
    col = mix(col, strongCol, line * mix(0.42, 0.48, u_themeMix));
  }

  // Outermost ring ticks (72 minor / 12 major)
  float rOuter = u_ringRadii[7];
  float rOuterCss = rOuter * (u_scalePx / u_dpr);
  float aaCss = aaPx / u_dpr;
  if (rOuterCss > 10.0) {
    float ang = (cssR > 1e-3) ? atan(relCss.y, relCss.x) : 0.0;
    float angPos = mod(ang + 6.2831853, 6.2831853);
    float s5 = 6.2831853 / 72.0;
    float d5 = abs(mod(angPos + s5 * 0.5, s5) - s5 * 0.5) * max(cssR, 1.0);
    float t5 = (1.0 - smoothstep(0.35 - aaCss, 0.35 + aaCss, d5))
             * smoothstep(rOuterCss - 0.5, rOuterCss + 0.2, cssR)
             * (1.0 - smoothstep(rOuterCss + 3.8, rOuterCss + 4.4, cssR));
    col = mix(col, ringCol, t5 * mix(0.16, 0.24, u_themeMix));

    float s30 = 6.2831853 / 12.0;
    float d30 = abs(mod(angPos + s30 * 0.5, s30) - s30 * 0.5) * max(cssR, 1.0);
    float t30 = (1.0 - smoothstep(0.525 - aaCss, 0.525 + aaCss, d30))
              * smoothstep(rOuterCss - 0.5, rOuterCss + 0.2, cssR)
              * (1.0 - smoothstep(rOuterCss + 8.3, rOuterCss + 8.9, cssR));
    col = mix(col, strongCol, t30 * mix(0.28, 0.36, u_themeMix));
  }

  // Horizontal Equinox hairline (worldY == 0, outside innerClear)
  float rInnerClearCss = u_starClearWorld * (u_scalePx / u_dpr);
  if (cssR >= rInnerClearCss && cssR <= rOuterCss) {
    float eqDistPx = abs(relCss.y) * u_dpr;
    float eqLine = 1.0 - smoothstep(0.375 * u_dpr - aaPx, 0.375 * u_dpr + aaPx, eqDistPx);
    float eqFade = smoothstep(rInnerClearCss, rInnerClearCss + 10.0, cssR)
                 * (1.0 - smoothstep(rOuterCss - 6.0, rOuterCss, cssR));
    col = mix(col, ringCol, eqLine * eqFade * mix(0.075, 0.12, u_themeMix));
  }

  // Figure-8 Waltz center compass rose when u_starCount == 0
  if (u_starCount == 0 && cssR < 18.0) {
    float c1 = 1.0 - smoothstep(0.45 - aaCss, 0.45 + aaCss, abs(cssR - 4.0));
    float c2 = 1.0 - smoothstep(0.45 - aaCss, 0.45 + aaCss, abs(cssR - 10.0));
    float tH = (1.0 - smoothstep(0.4 - aaCss, 0.4 + aaCss, abs(relCss.y)))
             * step(6.0, abs(relCss.x)) * step(abs(relCss.x), 13.5);
    float tV = (1.0 - smoothstep(0.4 - aaCss, 0.4 + aaCss, abs(relCss.x)))
             * step(6.0, abs(relCss.y)) * step(abs(relCss.y), 13.5);
    float rose = max(max(c1, c2), max(tH, tV));
    col = mix(col, ringCol, rose * 0.26);
  }

  // ---------------- Pass 2: Golden Solstice Meridian (Fixed 12 o'clock +y) ----------------
  float merTopCss = rOuterCss + 12.0;
  float dxCss = abs(relCss.x);

  // Upper active meridian (relCss.y > 0)
  if (relCss.y > 0.0) {
    float taper = smoothstep(rInnerClearCss, rInnerClearCss + 12.0, relCss.y)
                * (1.0 - smoothstep(merTopCss - 12.0, merTopCss, relCss.y));
    float wire = 1.0 - smoothstep(0.675 * u_dpr - aaPx, 0.675 * u_dpr + aaPx, dxCss * u_dpr);
    float mnBloom = exp(-(dxCss * dxCss) / 30.25) * 0.12 * taper * (1.0 - smoothstep(0.35, 0.55, u_themeMix));
    col += mnBrassPrim * mnBloom;

    // Daylight parallel gilt accent offset +1.5 CSS px
    float giltLine = 1.0 - smoothstep(0.30 * u_dpr - aaPx, 0.30 * u_dpr + aaPx, abs(relCss.x - 1.5) * u_dpr);
    col = mix(col, dlGiltLeaf, giltLine * taper * 0.28 * smoothstep(0.45, 0.65, u_themeMix));

    col = mix(col, strongCol, wire * taper * mix(0.44, 0.56, u_themeMix));

    // Top hollow brass diamond finial at (0, merTopCss)
    vec2 fp = abs(relCss - vec2(0.0, merTopCss));
    float dOuter = fp.x + fp.y;
    float finOut = 1.0 - smoothstep(4.5 - aaCss, 4.5 + aaCss, dOuter);
    float finIn  = 1.0 - smoothstep(1.8 - aaCss, 1.8 + aaCss, dOuter);
    float finial = max(0.0, finOut - finIn);
    col = mix(col, strongCol, finial * mix(0.75, 0.85, u_themeMix));
  } else {
    // Lower quiet counter-meridian (relCss.y < 0)
    float ay = -relCss.y;
    float taper = smoothstep(rInnerClearCss, rInnerClearCss + 10.0, ay)
                * (1.0 - smoothstep(rOuterCss - 8.0, rOuterCss, ay));
    float wire = 1.0 - smoothstep(0.425 * u_dpr - aaPx, 0.425 * u_dpr + aaPx, dxCss * u_dpr);
    col = mix(col, ringCol, wire * taper * mix(0.13, 0.18, u_themeMix));
  }

  // ---------------- Pass 2b: Rotatable Second Meridian Arm ("Arm B", CARILLON v1.1) ----------------
  float miniS = max(u_miniScale, 0.48);
  float rHandleTrackCss = rOuterCss + 12.0 * miniS;
  if (u_armBEnabled > 0.5) {
    vec3 armBColMn  = vec3(0.7804, 0.6157, 0.4196); // #C79D6B
    vec3 armBColDl  = vec3(0.4863, 0.3176, 0.1412); // #7C5124
    vec3 armBAuraMn = vec3(0.7216, 0.5412, 0.3373); // #B88A56
    vec3 armBCol    = mix(armBColMn, armBColDl, u_themeMix);
    vec3 hRestCol   = mix(mnBrassPrim, dlBronzeDeep, u_themeMix); // #D4AF6A MN / #6E4D16 DL
    vec3 hActCol    = mix(mnBrassStr, dlBronzeDeep, u_themeMix);  // #E8C987 MN / #6E4D16 DL
    vec3 hDragCol   = mix(mnBrassSpk, dlBronzeDeep, u_themeMix);  // #FFF0C8 MN / #6E4D16 DL
    vec3 hFillCol   = mix(mnZenith, dlCenter, u_themeMix);        // #0F1729 MN / #F4EFE4 DL

    bool isActiveH = (u_armBHandleState >= 1);
    bool isDragH   = (u_armBHandleState == 2);
    float hOuterR  = (isDragH ? 8.0 : (isActiveH ? 7.5 : 6.5)) * miniS;
    float hStroke  = isDragH ? 2.0 : (isActiveH ? 1.75 : 1.5);
    // D-V11-15: Arm B rest needle alpha 0.54 (Midnight) / 0.58 (Daylight)
    float armAlphaMn = isDragH ? 0.80 : (isActiveH ? 0.66 : 0.54);
    float armAlphaDl = isDragH ? 0.86 : (isActiveH ? 0.72 : 0.58);

    // 1. Travel guide arc [15°, 345°] during hover / drag / focus (+ 15°/345° stop bars)
    if (isActiveH) {
      float angCw = (cssR > 1e-3) ? mod(atan(relCss.x, relCss.y) + 6.2831853, 6.2831853) : 0.0;
      float inTravel = step(0.2617994, angCw) * step(angCw, 6.0213859);
      float trackLine = (1.0 - smoothstep(0.375 - aaCss, 0.375 + aaCss, abs(cssR - rHandleTrackCss))) * inTravel;
      float trackA = isDragH ? 0.30 : 0.22;
      col = mix(col, hRestCol, trackLine * trackA);

      if (isDragH || u_armBHandleState == 3) {
        vec2 stopDirs[2] = vec2[2](vec2(0.2588190, 0.9659258), vec2(-0.2588190, 0.9659258));
        for (int s = 0; s < 2; s++) {
          vec2 sd = stopDirs[s];
          vec2 sp = vec2(sd.y, -sd.x);
          float sAlong = dot(relCss, sd);
          float sOff = abs(dot(relCss, sp));
          float stopTick = (1.0 - smoothstep(0.55 - aaCss, 0.55 + aaCss, sOff))
                         * (1.0 - smoothstep(3.5 * miniS - aaCss, 3.5 * miniS + aaCss, abs(sAlong - rHandleTrackCss)));
          col = mix(col, hActCol, stopTick * 0.65);
        }
      }
    }

    // 2. Five detent notches & beads (90, 120, 180, 240, 270 deg)
    vec2 detDirs[5] = vec2[5](
      vec2( 1.0000000,  0.0000000),
      vec2( 0.8660254, -0.5000000),
      vec2( 0.0000000, -1.0000000),
      vec2(-0.8660254, -0.5000000),
      vec2(-1.0000000,  0.0000000)
    );
    float detDegs[5] = float[5](90.0, 120.0, 180.0, 240.0, 270.0);
    float detBaseA = isActiveH ? mix(0.64, 0.68, u_themeMix) : mix(0.36, 0.40, u_themeMix);
    for (int k = 0; k < 5; k++) {
      vec2 dd = detDirs[k];
      vec2 dperp = vec2(dd.y, -dd.x);
      float dAlong = dot(relCss, dd);
      float dOff = abs(dot(relCss, dperp));
      float dNotch = (1.0 - smoothstep(0.575 - aaCss, 0.575 + aaCss, dOff))
                   * smoothstep(rOuterCss - 0.3, rOuterCss + 0.2, dAlong)
                   * (1.0 - smoothstep(rOuterCss + 5.3 * miniS, rOuterCss + 5.8 * miniS, dAlong));
      col = mix(col, hRestCol, dNotch * detBaseA * 0.85);

      vec2 dp = relCss - dd * (rOuterCss + 7.5 * miniS);
      bool isSnap = abs(u_armBSnappedDeg - detDegs[k]) < 0.1;
      if (isSnap) {
        float jewel = 1.0 - smoothstep(3.0 * miniS - aaCss, 3.0 * miniS + aaCss, abs(dp.x) + abs(dp.y));
        col = mix(col, hDragCol, jewel * 0.95);
      } else {
        float bead = 1.0 - smoothstep(1.8 * miniS - aaCss, 1.8 * miniS + aaCss, length(dp));
        col = mix(col, hRestCol, bead * detBaseA);
      }
    }

    // 3. Arm B 1.00px antique-brass needle shaft (stops strictly at rHandleTrackCss - hOuterR: G13!)
    float alongB = dot(relCss, u_armBDir);
    float distOffB = abs(dot(relCss, u_armBPerp));
    float shaftEnd = rHandleTrackCss - hOuterR;
    if (alongB > rInnerClearCss && alongB < shaftEnd) {
      float taperB = smoothstep(rInnerClearCss, rInnerClearCss + 10.0, alongB)
                   * (1.0 - smoothstep(shaftEnd - 2.0, shaftEnd, alongB));
      float wireB = 1.0 - smoothstep(0.50 * u_dpr - aaPx, 0.50 * u_dpr + aaPx, distOffB * u_dpr);
      float auraB = exp(-(distOffB * distOffB) / 16.0) * 0.08 * taperB * (1.0 - smoothstep(0.35, 0.55, u_themeMix));
      col += armBAuraMn * auraB;
      col = mix(col, armBCol, wireB * taperB * mix(armAlphaMn, armAlphaDl, u_themeMix));
    }

    // Inner watchmaker collet bead at rInnerClearCss + 6.0 * miniS
    vec2 colletP = relCss - u_armBDir * (rInnerClearCss + 6.0 * miniS);
    float collet = 1.0 - smoothstep(2.0 * miniS - aaCss, 2.0 * miniS + aaCss, length(colletP));
    col = mix(col, hRestCol, collet * mix(0.65, 0.72, u_themeMix));

    // 4. Open Circular Brass Compass Ring Handle at u_armBDir * rHandleTrackCss (ZERO canvas focus ring per D-V11-12!)
    vec2 hp = relCss - u_armBDir * rHandleTrackCss;
    float hr = length(hp);
    vec3 hCol = isActiveH ? hActCol : hRestCol;
    float hAlpha = isActiveH ? 0.96 : 0.88;

    float innerR = max(hOuterR - hStroke * 0.5, 1.0);
    float fillMask = 1.0 - smoothstep(innerR - aaCss, innerR + aaCss, hr);
    vec3 fillCol = isDragH
      ? mix(hFillCol, mix(mnBrassStr, dlGiltShim, u_themeMix), 0.24)
      : hFillCol;
    col = mix(col, fillCol, fillMask * mix(0.72, 0.82, u_themeMix));

    float ringStroke = 1.0 - smoothstep(hStroke * 0.5 - aaCss, hStroke * 0.5 + aaCss, abs(hr - hOuterR));
    col = mix(col, hCol, ringStroke * hAlpha);

    // Two micro tangential knurled grip ears along +/- u_armBPerp
    float hRadOff = abs(dot(hp, u_armBDir));
    float hTangOff = abs(dot(hp, u_armBPerp));
    float gripEar = (1.0 - smoothstep(0.50 - aaCss, 0.50 + aaCss, hRadOff))
                  * smoothstep(hOuterR - 0.2, hOuterR + 0.3, hTangOff)
                  * (1.0 - smoothstep(hOuterR + 2.2 * miniS - aaCss, hOuterR + 2.2 * miniS + aaCss, hTangOff));
    col = mix(col, hCol, gripEar * hAlpha * 0.85);

    float dotR = (isDragH ? 2.0 : 1.5) * miniS;
    float pivotDot = 1.0 - smoothstep(dotR - aaCss, dotR + aaCss, hr);
    col = mix(col, isDragH ? hDragCol : hCol, pivotDot * 0.85);

    // Hover halo ONLY on pointer hover (u_armBHandleState == 1); DOM CSS owns keyboard focus ring (D-V11-12)
    if (u_armBHandleState == 1) {
      float haloR = 11.0 * miniS;
      float halo = 1.0 - smoothstep(0.5 - aaCss, 0.5 + aaCss, abs(hr - haloR));
      col = mix(col, hActCol, halo * mix(0.26, 0.20, u_themeMix));
    }
    // Calm snap confirmation ring during active detent drag
    if (isDragH && u_armBSnappedDeg > 0.0) {
      float snapR = 12.5 * miniS;
      float snapRing = 1.0 - smoothstep(0.625 - aaCss, 0.625 + aaCss, abs(hr - snapR));
      col = mix(col, hDragCol, snapRing * 0.78);
    }
  }

  // ---------------- Crossing Shimmer & Concentric Brass Ripples (u_pulses[8]) ----------------
  float mnWeight = 1.0 - smoothstep(0.35, 0.55, u_themeMix);
  float dlWeight = smoothstep(0.45, 0.65, u_themeMix);
  vec3 armBMnCol   = vec3(0.7804, 0.6157, 0.4196); // #C79D6B
  vec3 armBMnAura  = vec3(0.7216, 0.5412, 0.3373); // #B88A56
  vec3 armBMnSpark = vec3(0.9725, 0.8745, 0.7059); // #F8DFB4
  vec3 armBDlCol   = vec3(0.4863, 0.3176, 0.1412); // #7C5124
  vec3 armBDlAura  = vec3(0.6039, 0.4078, 0.1961); // #9A6832

  for (int i = 0; i < 8; i++) {
    vec4 pulse = u_pulses[i];
    float age = pulse.z;
    float intensity = pulse.w;
    if (age < 0.0 || age > 1.20 || intensity <= 0.0) continue;

    vec2 pCss = pulse.xy * (u_scalePx / u_dpr);
    float rPx = length(relCss - pCss);
    float merKind = u_pulseIsMeridian[i];
    bool isArmA = merKind > 0.5 && merKind < 1.5;
    bool isArmB = merKind > 1.5;

    if (u_reducedMotion > 0.5) {
      // Stationary 420ms calm brass glow halo (UX_SPEC §9.3, SHADER §4.2.3)
      if (age <= 0.45) {
        float envR = smoothstep(0.0, 0.045, age) * (1.0 - smoothstep(0.18, 0.42, age)) * intensity;
        float halo = exp(-(rPx * rPx) / 196.0) * envR * 0.55;
        vec3 rmMn = isArmB ? armBMnCol : mnBrassStr;
        vec3 rmDl = isArmB ? armBDlAura : dlGiltShim;
        col += rmMn * halo * mnWeight;
        col = mix(col, rmDl, clamp(halo * 0.72 * dlWeight, 0.0, 0.65));
      }
      continue;
    }

    float attack = smoothstep(0.0, 0.045, age);

    if (isArmB) {
      if (age > 1.08) continue;
      float decayB = exp(-age * 3.65) * (1.0 - smoothstep(0.86, 1.05, age));
      float envB = attack * decayB * intensity;
      if (envB <= 1e-4) continue;

      // 1. Localized Rotated Arm B Needle Shimmer (only while Arm B enabled)
      if (u_armBEnabled > 0.5) {
        float alongB = dot(relCss, u_armBDir);
        float distOffB = abs(dot(relCss, u_armBPerp));
        if (alongB > rInnerClearCss && alongB < rHandleTrackCss) {
          float pulseAlongB = dot(pCss, u_armBDir);
          float sigmaL = 16.0 + 56.0 * sqrt(max(age, 0.0));
          float dl = alongB - pulseAlongB;
          float coreB = exp(-(distOffB * distOffB) / (2.2 * 2.2)) * exp(-(dl * dl) / (sigmaL * sigmaL));
          float haloB = exp(-(distOffB * distOffB) / (11.5 * 11.5)) * exp(-(dl * dl) / ((sigmaL * 1.2) * (sigmaL * 1.2)));
          col += (armBMnSpark * coreB * 0.85 + armBMnCol * haloB * 0.30) * envB * mnWeight;
          float dlWB = clamp((coreB * 0.72 + haloB * 0.28) * envB * dlWeight, 0.0, 0.82);
          col = mix(col, mix(dlWashAmb, armBDlAura, clamp(coreB * 1.3, 0.0, 1.0)), dlWB);
        }
      }

      // 2. Tighter Concentric Expanding Echo Ripples (1.05s)
      float r1B = 5.5 + 44.0 * (1.0 - exp(-age * 4.5));
      float w1B = mix(1.40, 0.65, clamp(age / 1.05, 0.0, 1.0));
      float dr1B = (rPx - r1B) / w1B;
      float ring1B = exp(-(dr1B * dr1B)) * envB * 0.74;
      float r2B = r1B * 0.62;
      float dr2B = (rPx - r2B) / (w1B * 0.85);
      float ring2B = exp(-(dr2B * dr2B)) * envB * 0.25;

      col += (armBMnCol * ring1B + armBMnAura * ring2B) * mnWeight;
      col = mix(col, armBDlCol, clamp(ring1B * 0.64 * dlWeight, 0.0, 0.82));
      col = mix(col, armBDlAura, clamp(ring2B * 0.38 * dlWeight, 0.0, 0.62));
      continue;
    }

    float decay  = exp(-age * 3.35) * (1.0 - smoothstep(0.95, 1.15, age));
    float env    = attack * decay * intensity;
    if (env <= 1e-4) continue;

    // 1. Localized Meridian Wire Shimmer (Arm A crossings only, not off-meridian merges)
    if (isArmA && relCss.y > 0.0) {
      float sigmaY = 18.0 + 62.0 * sqrt(max(age, 0.0));
      float dy = relCss.y - pCss.y;
      float wireCore = exp(-(dxCss * dxCss) / (2.6 * 2.6)) * exp(-(dy * dy) / (sigmaY * sigmaY));
      float wireHalo = exp(-(dxCss * dxCss) / (14.0 * 14.0)) * exp(-(dy * dy) / ((sigmaY * 1.25) * (sigmaY * 1.25)));
      col += (mnBrassSpk * wireCore * 0.95 + mnBrassStr * wireHalo * 0.34) * env * mnWeight;
      float dlW = clamp((wireCore * 0.78 + wireHalo * 0.32) * env * dlWeight, 0.0, 0.85);
      vec3 dlWCol = mix(dlWashAmb, dlGiltShim, clamp(wireCore * 1.3, 0.0, 1.0));
      col = mix(col, dlWCol, dlW);
    }

    // 2. Concentric Expanding Brass Ripples (primary + 0.62 echo)
    float r1 = 6.0 + 52.0 * (1.0 - exp(-age * 4.2));
    float w1 = mix(1.65, 0.75, clamp(age / 1.15, 0.0, 1.0));
    float dr1 = (rPx - r1) / w1;
    float ring1 = exp(-(dr1 * dr1)) * env * 0.78;
    float r2 = r1 * 0.62;
    float dr2 = (rPx - r2) / (w1 * 0.85);
    float ring2 = exp(-(dr2 * dr2)) * env * 0.28;

    col += (mnBrassStr * ring1 + mnBrassPrim * ring2) * mnWeight;
    col = mix(col, dlBronzeDeep, clamp(ring1 * 0.68 * dlWeight, 0.0, 0.85));
    col = mix(col, dlBronzeLine, clamp(ring2 * 0.42 * dlWeight, 0.0, 0.65));
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// ---------------------------------------------------------------------------
// 3. Billboard Quad Vertex Shader (Stars, Bodies, Reticle, Sparks, Markers)
// ---------------------------------------------------------------------------
export const BILLBOARD_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_corner; // [-1, 1] x [-1, 1]

uniform vec2  u_resolution;
uniform vec2  u_centerPx;
uniform float u_scalePx;
uniform float u_dpr;
uniform vec2  u_worldPos;
uniform float u_halfSizeCss;

out vec2 v_local;

void main() {
  vec2 screenPx = u_centerPx + u_worldPos * u_scalePx + a_corner * (u_halfSizeCss * u_dpr);
  vec2 ndc = (screenPx / max(u_resolution, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_local = a_corner;
}
`;

// ---------------------------------------------------------------------------
// 4. Star Corona & Daylight Sunbeams Fragment Shader (Pass 5)
// ---------------------------------------------------------------------------
export const STAR_CORONA_FRAG = `#version 300 es
precision highp float;

in vec2 v_local;

uniform float u_quadRadiusFactor; // 5.5
uniform float u_dpr;
uniform float u_starRadiusCss;
uniform float u_time;
uniform float u_sunRot;
uniform float u_themeMix;
uniform float u_reducedMotion;
uniform float u_variant; // 0.0 Star A, 1.0 Star B
uniform float u_starMassScale; // 0.40..2.50 (1.00 = v1.1.3 exact Golden Sun)

out vec4 fragColor;
${GLSL_NOISE_COMMON}

void main() {
  vec2 p = v_local * u_quadRadiusFactor;
  float r = length(p);
  if (r > 5.45) discard;

  float mnWeight = 1.0 - smoothstep(0.35, 0.55, u_themeMix);
  float dlWeight = smoothstep(0.45, 0.65, u_themeMix);

  vec4 sw = evalStellarWeights(u_starMassScale);
  float dwarfT = sw.x;
  float giantT = sw.y;
  float collapseT = sw.z;
  float singDepth = sw.w;

  if (u_themeMix < 0.5) {
    // Midnight Observatory: 3-stop bounded radial corona (<= 5.2*R_star, additive)
    float ang = (r > 1e-4) ? atan(p.y, p.x) : 0.0;
    float t = u_time * mix(0.13, 0.0, u_reducedMotion);
    float streamers = mix(
      0.88 + 0.12 * fbm2(vec2(cos(ang) * 2.2, sin(ang) * 2.2) + vec2(r * 0.55 - t * 0.35)),
      0.94,
      u_reducedMotion
    );
    float edgeClip = 1.0 - smoothstep(3.7, 5.2, r);
    float cScale = (u_starMassScale < 1.0)
      ? mix(1.0, 0.72, dwarfT)
      : mix(mix(1.0, 1.22, giantT), 0.94, collapseT);
    float dEdge = max(0.0, r - 0.96) / max(cScale, 0.5);

    vec3 c1 = vec3(1.0000, 0.9020, 0.6784); // #FFE6AD
    vec3 c2 = mix(vec3(0.8314, 0.6078, 0.2941), vec3(0.8510, 0.5490, 0.3843), u_variant); // #D49B4B / #D98C62
    vec3 c3 = vec3(0.4196, 0.2980, 0.1412); // #6B4C24

    c1 = mix(c1, vec3(0.9569, 0.6627, 0.4078), dwarfT); // #F4A968 Amber Dwarf
    c2 = mix(c2, vec3(0.6588, 0.2980, 0.1333), dwarfT); // #A84C22
    c3 = mix(c3, vec3(0.3020, 0.1333, 0.0706), dwarfT); // #4D2212

    c1 = mix(c1, vec3(0.7961, 0.8941, 1.0000), giantT); // #CBE4FF Blue Giant
    c2 = mix(c2, vec3(0.2902, 0.5098, 0.8000), giantT); // #4A82CC
    c3 = mix(c3, vec3(0.1098, 0.2039, 0.3843), giantT); // #1C3462

    float s1 = 0.78 * exp(-pow(max(dEdge / 0.24, 1e-6), 1.35));
    float s2 = 0.30 * exp(-dEdge / 0.82) * streamers;
    float s3 = 0.095 * exp(-dEdge / 2.15);

    vec3 glow = (c1 * s1 + c2 * s2 + c3 * s3) * edgeClip * mnWeight;
    float a = clamp((s1 + s2 + s3) * edgeClip * mnWeight, 0.0, 1.0);

    if (collapseT > 0.001) {
      // Midnight Singularity: blazing photon halo + subtle Doppler-asymmetric accretion shimmer
      float pDist = max(r - 0.99, 0.0);
      float sP = (0.95 + 0.15 * singDepth) * exp(-pow(max(pDist / 0.13, 1e-6), 1.45));
      vec3 photonCol = mix(
        vec3(1.0000, 0.9647, 0.8627), // #FFF6DC
        vec3(0.9569, 0.7843, 0.4471), // #F4C872
        smoothstep(0.0, 0.28, pDist)
      );
      float angSpin = ang - u_time * 0.42 * (1.0 - u_reducedMotion);
      float doppler = 0.78 + 0.22 * cos(ang - 0.65);
      float fil = 0.66 + 0.34 * fbm2(vec2(cos(angSpin) * 2.5, sin(angSpin) * 2.5) + vec2(r * 1.15, r * 0.72));
      float accFade = exp(-max(0.0, r - 1.08) / (0.62 + 0.18 * singDepth))
                    * (1.0 - smoothstep(2.2, 3.6, r))
                    * smoothstep(0.96, 1.06, r);
      float sAcc = 0.56 * accFade * fil * doppler;
      float sVeil = 0.15 * exp(-max(0.0, r - 1.15) / 1.45) * (1.0 - smoothstep(2.8, 4.4, r));

      vec3 singGlow = (
        photonCol * sP +
        vec3(0.7843, 0.5098, 0.2824) * sAcc + // #C88248 accretion shimmer
        vec3(0.2314, 0.1608, 0.2667) * sVeil  // #3B2944 gravitational haze
      ) * edgeClip * mnWeight;
      float singA = clamp((sP + sAcc + sVeil) * edgeClip * mnWeight, 0.0, 1.0);
      glow = mix(glow, singGlow, collapseT);
      a = mix(a, singA, collapseT);
    }

    fragColor = vec4(glow, a);
  } else {
    // Daylight Atelier: watercolor wash + 16/12 alternating engraved sunbeams -> Total Eclipse accretion arcs
    vec3 washCol = vec3(0.8745, 0.7059, 0.4078); // #DFB468
    vec3 bronze  = vec3(0.5490, 0.3922, 0.1333); // #8C6422 (non-text rays)
    vec3 deep    = vec3(0.4314, 0.3020, 0.0863); // #6E4D16
    vec3 gilt    = vec3(0.7882, 0.6039, 0.2314); // #C99A3B

    washCol = mix(washCol, vec3(0.8314, 0.5569, 0.3686), dwarfT); // #D48E5E
    bronze  = mix(bronze,  vec3(0.5490, 0.2941, 0.1412), dwarfT); // #8C4B24
    deep    = mix(deep,    vec3(0.4078, 0.2039, 0.0863), dwarfT); // #683416
    gilt    = mix(gilt,    vec3(0.7216, 0.4431, 0.2431), dwarfT); // #B8713E

    washCol = mix(washCol, vec3(0.5490, 0.6941, 0.8510), giantT); // #8CB1D9
    bronze  = mix(bronze,  vec3(0.2275, 0.3686, 0.5412), giantT); // #3A5E8A
    deep    = mix(deep,    vec3(0.1412, 0.2471, 0.3882), giantT); // #243F63
    gilt    = mix(gilt,    vec3(0.4314, 0.5843, 0.7608), giantT); // #6E95C2

    washCol = mix(washCol, vec3(0.8745, 0.7059, 0.4078), collapseT); // #DFB468 eclipse wash

    float washA = 0.19 * exp(-max(0.0, r - 0.95) / 1.05) * (1.0 - smoothstep(2.2, 3.6, r));
    vec4 outC = vec4(washCol, washA);

    float rayScale = (u_starMassScale < 1.0) ? mix(1.0, 0.82, dwarfT) : mix(1.0, 1.12, giantT);
    float rMaxEven = 1.06 + (2.10 - 1.06) * rayScale;
    float rMaxOdd  = 1.06 + (1.62 - 1.06) * rayScale;
    float rayVis = 1.0 - collapseT;

    if (rayVis > 0.005 && r >= 1.02 && r <= rMaxEven + 0.08) {
      float nRays = (u_variant > 0.5) ? 12.0 : 16.0;
      float sector = 6.2831853 / nRays;
      float ang = mod(atan(p.y, p.x) + u_sunRot + 6.2831853, 6.2831853);
      float idx = floor(ang / sector);
      float da = mod(ang, sector) - sector * 0.5;
      float aaRad = 1.0 / max(r * u_starRadiusCss * u_dpr, 1.0);

      if (mod(idx, 2.0) < 0.5) {
        // Even rays: straight tapered needles
        float tR = clamp((r - 1.06) / max(rMaxEven - 1.06, 0.05), 0.0, 1.0);
        float halfW = (1.0 - tR) * 0.085;
        float rMask = smoothstep(1.03, 1.08, r) * (1.0 - smoothstep(rMaxEven - 0.04, rMaxEven + 0.02, r));
        float fillM = (1.0 - smoothstep(halfW - aaRad, halfW + aaRad, abs(da))) * rMask;
        float spineW = (0.325 * u_dpr) / max(r * u_starRadiusCss * u_dpr, 1.0);
        float spineM = (1.0 - smoothstep(spineW - aaRad, spineW + aaRad, abs(da))) * fillM;
        vec3 rayCol = mix(bronze, deep, spineM * 0.72);
        float rayA = fillM * mix(0.56, 0.65, spineM) * rayVis;
        outC = blendOver(outC, vec4(rayCol, rayA));
      } else {
        // Odd rays: gently wavy flame rays
        float tR = clamp((r - 1.06) / max(rMaxOdd - 1.06, 0.05), 0.0, 1.0);
        float daW = da - 0.045 * sin((r - 1.06) * 9.5);
        float halfW = (1.0 - tR) * 0.070;
        float rMask = smoothstep(1.03, 1.08, r) * (1.0 - smoothstep(rMaxOdd - 0.04, rMaxOdd + 0.02, r));
        float fillM = (1.0 - smoothstep(halfW - aaRad, halfW + aaRad, abs(daW))) * rMask;
        float edgeW = (0.60 * u_dpr) / max(r * u_starRadiusCss * u_dpr, 1.0);
        float edgeM = (1.0 - smoothstep(edgeW - aaRad, edgeW + aaRad, abs(abs(daW) - halfW))) * rMask;
        vec3 rayCol = mix(gilt, bronze, edgeM * 0.7);
        float rayA = max(fillM * 0.50, edgeM * 0.45) * rayVis;
        outC = blendOver(outC, vec4(rayCol, rayA));
      }
    }

    // Daylight Singularity: Total Solar Eclipse copperplate intaglio corona (UX_SPEC_V1_2 §2.4)
    if (collapseT > 0.001) {
      float ecWashA = 0.22 * exp(-max(0.0, r - 1.0) / 0.85) * (1.0 - smoothstep(1.9, 3.1, r)) * collapseT;
      outC = blendOver(outC, vec4(vec3(0.8745, 0.7059, 0.4078), ecWashA));

      float ang = (r > 1e-4) ? atan(p.y, p.x) : 0.0;
      float rotEc = u_time * 0.18 * (1.0 - u_reducedMotion);
      float pxPerR = max(u_starRadiusCss * u_dpr, 1.0);
      float halfArcPx = 0.425 * u_dpr;
      float aaPx = 0.85;
      vec3 ecBronze = vec3(0.4314, 0.3020, 0.0863); // #6E4D16

      float arcRadii[3] = float[3](1.24, 1.56, 1.94);
      float arcAlphas[3] = float[3](0.46, 0.34, 0.22);
      float arcOffsets[3] = float[3](0.35, 2.25, 4.40);
      for (int aIdx = 0; aIdx < 3; aIdx++) {
        float distPx = abs(r - arcRadii[aIdx]) * pxPerR;
        float ringM = 1.0 - smoothstep(halfArcPx - aaPx, halfArcPx + aaPx, distPx);
        float aRot = mod(ang - rotEc * (1.0 - 0.18 * float(aIdx)) + arcOffsets[aIdx] + 6.2831853, 6.2831853);
        // Two graceful broken copperplate segments per ring
        float seg1 = smoothstep(0.18, 0.32, aRot) * (1.0 - smoothstep(2.45, 2.62, aRot));
        float seg2 = smoothstep(3.35, 3.52, aRot) * (1.0 - smoothstep(5.55, 5.72, aRot));
        float segM = max(seg1, seg2);
        outC = blendOver(outC, vec4(ecBronze, ringM * segM * arcAlphas[aIdx] * collapseT));
      }

      // Upper-left diamond-ring eclipse glint at ang = 2.35 rad, r = 1.08
      vec2 dgP = (p - vec2(cos(2.35), sin(2.35)) * 1.08) * u_starRadiusCss;
      float dStar = exp(-abs(dgP.x) * 0.72) * exp(-abs(dgP.y) * 0.22)
                  + exp(-abs(dgP.y) * 0.72) * exp(-abs(dgP.x) * 0.22);
      float dPin = exp(-dot(dgP, dgP) / 2.2);
      float gA = clamp((dStar * 0.55 + dPin * 0.90) * collapseT, 0.0, 0.92);
      vec3 gCol = mix(vec3(0.7882, 0.5725, 0.1804), vec3(1.0000, 0.9647, 0.8627), clamp(dPin * 1.2, 0.0, 1.0));
      outC = blendOver(outC, vec4(gCol, gA));
    }

    fragColor = vec4(outC.rgb, outC.a * dlWeight);
  }
}
`;

// ---------------------------------------------------------------------------
// 5. Star Photosphere Fragment Shader (Pass 7)
// ---------------------------------------------------------------------------
export const STAR_PHOTOSPHERE_FRAG = `#version 300 es
precision highp float;

in vec2 v_local;

uniform float u_quadRadiusFactor; // 1.15
uniform float u_dpr;
uniform float u_starRadiusCss;
uniform float u_plasmaTime;
uniform float u_themeMix;
uniform float u_reducedMotion;
uniform float u_variant; // 0.0 Star A, 1.0 Star B
uniform float u_seed;
uniform float u_starMassScale; // 0.40..2.50 (1.00 = v1.1.3 exact Golden Sun)

out vec4 fragColor;
${GLSL_NOISE_COMMON}

void main() {
  vec2 p = v_local * u_quadRadiusFactor;
  float r2 = dot(p, p);
  float r = sqrt(r2);
  float aa = 1.25 / max(u_starRadiusCss * u_dpr, 1.0);
  float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
  if (disc <= 0.001) discard;

  float mu = sqrt(max(0.0, 1.0 - min(r2, 1.0)));

  vec4 sw = evalStellarWeights(u_starMassScale);
  float dwarfT = sw.x;
  float giantT = sw.y;
  float collapseT = sw.z;
  float singDepth = sw.w;

  // Midnight FBM solar plasma + Eddington-quadratic limb darkening (SHADER §4.3.2, UX_SPEC_V1_2 §2.3-2.4)
  vec2 sp = p / (0.62 + 0.38 * mu);
  float t = u_plasmaTime * mix(0.13, 0.015, u_reducedMotion);
  vec2 q = vec2(
    fbm4(sp * 3.1 + vec2( t * 0.75, -t * 0.45) + u_seed),
    fbm4(sp * 3.1 + vec2(-t * 0.50,  t * 0.80) + u_seed + 5.2)
  );
  float plasma = fbm4(sp * 4.2 + 1.15 * q + vec2(0.0, t * 0.25));
  float limb = mix(0.30, 1.0, pow(max(mu, 1e-4), 0.58));
  float tempField = clamp(limb * (0.76 + 0.42 * plasma), 0.0, 1.0);

  vec3 mnLimbS  = mix(vec3(0.7216, 0.4157, 0.1569), vec3(0.6196, 0.3059, 0.1804), u_variant);
  vec3 mnMidS   = mix(vec3(0.9608, 0.8000, 0.4784), vec3(0.9176, 0.6902, 0.4941), u_variant);
  vec3 mnCoreS  = mix(vec3(1.0000, 0.9725, 0.9020), vec3(1.0000, 0.9490, 0.9020), u_variant);
  vec3 mnFlareS = mix(vec3(0.9490, 0.6588, 0.2941), vec3(0.8510, 0.5490, 0.3843), u_variant);

  mnLimbS  = mix(mnLimbS,  vec3(0.4784, 0.1569, 0.0706), dwarfT); // #7A2812
  mnMidS   = mix(mnMidS,   vec3(0.8314, 0.4196, 0.2039), dwarfT); // #D46B34
  mnCoreS  = mix(mnCoreS,  vec3(1.0000, 0.8745, 0.7294), dwarfT); // #FFDFBA
  mnFlareS = mix(mnFlareS, vec3(0.7843, 0.3216, 0.1412), dwarfT); // #C85224

  mnLimbS  = mix(mnLimbS,  vec3(0.2314, 0.4549, 0.7686), giantT); // #3B74C4
  mnMidS   = mix(mnMidS,   vec3(0.6431, 0.8078, 0.9804), giantT); // #A4CEFA
  mnCoreS  = mix(mnCoreS,  vec3(0.9569, 0.9765, 1.0000), giantT); // #F4F9FF
  mnFlareS = mix(mnFlareS, vec3(0.4078, 0.6588, 0.9490), giantT); // #68A8F2

  vec3 mnLimb  = toLinear(mnLimbS);
  vec3 mnMid   = toLinear(mnMidS);
  vec3 mnCore  = toLinear(mnCoreS);
  vec3 mnFlare = toLinear(mnFlareS);

  vec3 mnLin = mix(mnLimb, mnMid, smoothstep(0.0, 0.52, tempField));
  mnLin = mix(mnLin, mnCore, smoothstep(0.52, 1.0, tempField));
  mnLin += mnFlare * pow(max(1.0 - mu, 1e-6), 3.0) * 0.42;
  vec3 mnCol = toSrgb(softShoulder(mnLin));

  if (collapseT > 0.001) {
    // Midnight Singularity: obsidian event horizon (#03050A) + blazing gold-white photon ring (#FFF6DC/#F4C872)
    vec3 horizonVoid = mix(vec3(0.0235, 0.0353, 0.0706), vec3(0.0118, 0.0196, 0.0392), smoothstep(0.0, 0.78, r));
    float drP = (r - 0.96) / 0.055;
    float photonRing = exp(-(drP * drP)) * mix(0.88, 1.0, singDepth);
    float rimGlow = smoothstep(0.92, 0.995, r) * 0.76;
    vec3 photonCol = mix(
      vec3(1.0000, 0.9647, 0.8627), // #FFF6DC
      vec3(0.9569, 0.7843, 0.4471), // #F4C872
      smoothstep(0.96, 1.00, r)
    );
    vec3 singMn = mix(horizonVoid, photonCol, clamp(max(photonRing, rimGlow), 0.0, 1.0));
    mnCol = mix(mnCol, singMn, collapseT);
  }

  // Daylight brushed gilded brass / copper / Prussian enamel disc -> Total Eclipse copperplate intaglio
  vec3 N = vec3(p, mu);
  vec3 Lstudio = normalize(vec3(-0.42, 0.48, 0.77));
  float spec = pow(max(dot(N, Lstudio), 1e-6), 4.5);
  float lathe = 1.0 + 0.028 * sin(r * 26.0);

  vec3 dlLimb   = mix(vec3(0.5608, 0.3961, 0.1255), vec3(0.5176, 0.2941, 0.1647), u_variant);
  vec3 dlBody   = mix(vec3(0.8078, 0.6118, 0.2431), vec3(0.7686, 0.4941, 0.3216), u_variant);
  vec3 dlSpec   = mix(vec3(0.9529, 0.8627, 0.6078), vec3(0.9137, 0.7216, 0.5882), u_variant);
  vec3 dlCollar = vec3(0.2392, 0.1804, 0.1059); // #3D2E1B
  vec3 dlBevel  = vec3(0.4314, 0.3020, 0.0863); // #6E4D16

  dlLimb   = mix(dlLimb,   vec3(0.4588, 0.2196, 0.1020), dwarfT); // #75381A
  dlBody   = mix(dlBody,   vec3(0.7098, 0.3804, 0.2039), dwarfT); // #B56134
  dlSpec   = mix(dlSpec,   vec3(0.9020, 0.7020, 0.5412), dwarfT); // #E6B38A
  dlCollar = mix(dlCollar, vec3(0.2392, 0.1373, 0.0863), dwarfT); // #3D2316

  dlLimb   = mix(dlLimb,   vec3(0.1647, 0.3020, 0.4863), giantT); // #2A4D7C
  dlBody   = mix(dlBody,   vec3(0.3569, 0.5255, 0.7216), giantT); // #5B86B8
  dlSpec   = mix(dlSpec,   vec3(0.8627, 0.9176, 0.9686), giantT); // #DCEAF7
  dlCollar = mix(dlCollar, vec3(0.1176, 0.1804, 0.2667), giantT); // #1E2E44
  dlBevel  = mix(dlBevel,  vec3(0.1412, 0.2471, 0.3882), giantT); // #243F63

  vec3 dlCol  = mix(dlLimb, dlBody, smoothstep(0.0, 0.68, mu));
  dlCol = mix(dlCol, dlSpec, spec * 0.72) * lathe;

  // Inner decorative brass bevel ring at r = 0.80
  float rPx = r * u_starRadiusCss * u_dpr;
  float bevelHalf = 0.375 * u_dpr;
  float bevel = 1.0 - smoothstep(bevelHalf, bevelHalf + 0.85, abs(rPx - 0.80 * u_starRadiusCss * u_dpr));
  dlCol = mix(dlCol, dlBevel, bevel * 0.42);

  // Outer engraved collar at r = 1.0 (1.25 CSS px)
  float collarHalf = 0.625 * u_dpr;
  float collar = 1.0 - smoothstep(collarHalf, collarHalf + 0.85, abs(rPx - u_starRadiusCss * u_dpr));
  dlCol = mix(dlCol, dlCollar, collar * 0.88);

  if (collapseT > 0.001) {
    // Daylight Singularity: Total Solar Eclipse copperplate intaglio (#161311 disc + ivory-gold rim + #6E4D16 collar)
    float sheenD = length(p - vec2(-0.22, 0.22));
    vec3 singDl = mix(vec3(0.1686, 0.1451, 0.1255), vec3(0.1176, 0.1020, 0.0863), smoothstep(0.0, 0.58, sheenD)); // #2B2520 -> #1E1A16
    singDl = mix(singDl, vec3(0.0863, 0.0745, 0.0667), smoothstep(0.55, 0.92, r)); // -> #161311
    float rimMask = smoothstep(0.90, 0.94, r) * (1.0 - smoothstep(0.985, 1.01, r));
    vec3 ecRimCol = mix(vec3(1.0000, 0.9647, 0.8627), vec3(0.7882, 0.5725, 0.1804), smoothstep(0.92, 0.985, r)); // #FFF6DC -> #C9922E
    singDl = mix(singDl, ecRimCol, rimMask * 0.94);
    singDl = mix(singDl, vec3(0.4314, 0.3020, 0.0863), collar * 0.95); // #6E4D16 engraved bronze collar
    dlCol = mix(dlCol, singDl, collapseT);
  }

  vec3 finalCol = mix(mnCol, clamp(dlCol, 0.0, 1.0), u_themeMix);
  fragColor = vec4(finalCol, disc);
}
`;

// ---------------------------------------------------------------------------
// 6. Unified Planet + Tilted Rings + Comet Nucleus/Coma Fragment Shader (Pass 8)
// ---------------------------------------------------------------------------
export const BODY_PLANET_FRAG = `#version 300 es
precision highp float;

in vec2 v_local;

uniform float u_quadRadiusFactor; // 2.70 ringed, 2.50 comet, 1.55 unringed
uniform float u_dpr;
uniform float u_bodyRadiusCss;
uniform vec2  u_bodyWorldPos;
uniform int   u_archetype;        // 0..4
uniform float u_hasRings;         // 0.0 or 1.0
uniform float u_seed;
uniform float u_spinAngle;        // wrapped mod 2*PI in JS float64
uniform float u_cloudShift;       // wrapped mod 2*PI in JS float64
uniform float u_themeMix;
uniform float u_dimFactor;        // 1.0 normal, 0.80 muted/non-soloed calm luminance
uniform int   u_starCount;
uniform vec4  u_stars[2];         // (wx, wy, rCss, variant)
uniform int   u_triadIndex;       // -1 normal, 0..2 Figure-8 Waltz
uniform vec2  u_triadPos[3];

out vec4 fragColor;
${GLSL_NOISE_COMMON}

vec4 evalRingSample(vec2 p, vec2 rp, float rRing, vec3 domL, float seed, float themeMix) {
  float bandMask = smoothstep(1.30, 1.35, rRing) * (1.0 - smoothstep(2.33, 2.38, rRing));
  if (bandMask <= 0.001) return vec4(0.0);

  // Cassini Division gap [1.73, 1.84] + faint Encke notch at 2.21
  float cassini = 1.0 - 0.94 * smoothstep(1.72, 1.75, rRing) * (1.0 - smoothstep(1.82, 1.85, rRing));
  float dEncke = (rRing - 2.21) / 0.018;
  float encke   = 1.0 - 0.38 * exp(-(dEncke * dEncke));
  float ringlets = 0.84 + 0.16 * sin(rRing * 44.0) * cos(rRing * 17.0 + seed);

  // Zone blend: C (1.30..1.44), B (1.44..1.73), A (1.84..2.38)
  float isB = smoothstep(1.42, 1.46, rRing) * (1.0 - smoothstep(1.72, 1.76, rRing));
  float isA = smoothstep(1.82, 1.86, rRing);

  vec3 mnC = vec3(0.6157, 0.5098, 0.4000); // #9D8266
  vec3 mnB = vec3(0.8745, 0.7529, 0.5725); // #DFC092
  vec3 mnA = vec3(0.7882, 0.6431, 0.5098); // #C9A482
  vec3 mnCol = mix(mnC, mnB, isB);
  mnCol = mix(mnCol, mnA, isA) * ringlets;
  float mnAlpha = mix(0.22, 0.74, isB);
  mnAlpha = mix(mnAlpha, 0.52, isA);

  vec3 dlC = vec3(0.6196, 0.4980, 0.3529); // #9E7F5A
  vec3 dlB = vec3(0.5882, 0.4275, 0.2118); // #966D36
  vec3 dlA = vec3(0.5490, 0.3686, 0.2667); // #8C5E44
  vec3 dlCol = mix(dlC, dlB, isB);
  dlCol = mix(dlCol, dlA, isA) * (0.90 + 0.10 * ringlets);
  float dlAlpha = mix(0.20, 0.62, isB);
  dlAlpha = mix(dlAlpha, 0.44, isA);

  // Daylight engraved fine ring edges at 1.44, 1.73, 2.35
  float de1 = (rRing - 1.44) / 0.015;
  float de2 = (rRing - 1.73) / 0.015;
  float de3 = (rRing - 2.35) / 0.015;
  float e1 = exp(-(de1 * de1));
  float e2 = exp(-(de2 * de2));
  float e3 = exp(-(de3 * de3));
  float edge = clamp(max(max(e1, e2), e3), 0.0, 1.0);
  dlCol = mix(dlCol, vec3(0.3608, 0.2510, 0.1098), edge * 0.40);

  // 3D anti-solar shadow cylinder cast by planet onto Back-Arc (SHADER §4.4.4)
  // cot(20 deg) = 2.7475; rp.y > 0 -> z < 0 (behind planet)
  vec3 p3Ring = vec3(p.x, p.y, -rp.y * 2.7475);
  float along = dot(p3Ring, -domL);
  float perp  = length(p3Ring + domL * along);
  float inShadow = smoothstep(0.0, 0.25, along) * (1.0 - smoothstep(0.88, 1.04, perp));

  mnCol *= (1.0 - 0.68 * inShadow);
  dlCol *= (1.0 - 0.35 * inShadow);

  vec3 col = mix(mnCol, dlCol, themeMix);
  float alpha = mix(mnAlpha, dlAlpha, themeMix) * bandMask * cassini * encke;
  return vec4(col, clamp(alpha, 0.0, 1.0));
}

void main() {
  vec2 p = v_local * u_quadRadiusFactor;
  float r2 = dot(p, p);
  float r = sqrt(r2);
  float aa = 1.25 / max(u_bodyRadiusCss * u_dpr, 1.0);

  // Dominant light direction (also needed for ring shadow)
  vec3 domL = normalize(vec3(0.70, 0.50, 0.51));
  if (u_starCount >= 1) {
    vec2 to0 = u_stars[0].xy - u_bodyWorldPos;
    float d0 = length(to0);
    vec2 dir0 = (d0 > 1e-5) ? (to0 / d0) : vec2(0.0, 1.0);
    if (u_starCount == 2) {
      vec2 to1 = u_stars[1].xy - u_bodyWorldPos;
      float d1 = length(to1);
      vec2 dir1 = (d1 > 1e-5) ? (to1 / d1) : vec2(0.0, 1.0);
      vec2 chosen = (d1 < d0) ? dir1 : dir0;
      domL = normalize(vec3(chosen * 0.92, 0.39));
    } else {
      domL = normalize(vec3(dir0 * 0.92, 0.39));
    }
  }

  // Ring coordinates if ringed
  vec2 rp = vec2(0.0);
  float rRing = 0.0;
  if (u_hasRings > 0.5) {
    float roll = mix(-0.4887, -0.2793, fract(u_seed * 0.37)); // -28 deg .. -16 deg
    float cr = cos(-roll);
    float sr = sin(-roll);
    rp = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
    rRing = length(vec2(rp.x, rp.y / 0.342));
  }

  vec4 outCol = vec4(0.0);

  // Step 1: Back-Arc Ring (rp.y > 0.0)
  if (u_hasRings > 0.5 && rp.y > 0.0) {
    vec4 backRing = evalRingSample(p, rp, rRing, domL, u_seed, u_themeMix);
    outCol = backRing;
  }

  // Step 2: Planet Sphere or Comet Coma+Nucleus
  if (u_archetype == 4) {
    // Archetype 4: Luminous Grazing Comet (SHADER §4.4.3)
    if (r <= 2.45) {
      float coma = exp(-r * 1.45) * smoothstep(2.40, 1.35, r);
      float nuc = 1.0 - smoothstep(0.68 - aa, 0.68 + aa, r);

      vec3 mnNuc   = vec3(1.0000, 0.9765, 0.9294); // #FFF9ED
      vec3 mnInner = vec3(0.9098, 0.8745, 0.7843); // #E8DFC8
      vec3 mnOuter = vec3(0.6235, 0.7373, 0.9020); // #9FBCE6
      vec3 mnCol = mix(mnOuter, mnInner, exp(-r * 1.1));
      mnCol = mix(mnCol, mnNuc, nuc);
      float mnA = clamp(max(nuc, coma * 0.85), 0.0, 1.0);

      vec3 dlNuc    = vec3(0.9686, 0.9451, 0.8863); // #F7F1E2
      vec3 dlCollar = vec3(0.1882, 0.1569, 0.1255); // #302820
      vec3 dlWash   = vec3(0.7686, 0.6471, 0.4314); // #C4A56E
      float rPx = r * u_bodyRadiusCss * u_dpr;
      float collar = 1.0 - smoothstep(0.475 * u_dpr, 0.475 * u_dpr + 0.85, abs(rPx - 0.68 * u_bodyRadiusCss * u_dpr));
      vec3 dlCol = mix(dlWash, dlNuc, nuc);
      dlCol = mix(dlCol, dlCollar, collar * 0.85);
      float dlA = clamp(max(max(nuc, collar * 0.85), coma * 0.42), 0.0, 1.0);

      vec3 cCol = mix(mnCol, dlCol, u_themeMix) * mix(1.0, 0.80, 1.0 - u_dimFactor);
      float cA = mix(mnA, dlA, u_themeMix);
      outCol = blendOver(outCol, vec4(cCol, cA));
    }
  } else {
    // Exterior atmosphere or Figure-8 triad lantern glow (1.0 .. 1.48)
    float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);

    // Compute multi-star diffuse illumination + dominant alignment
    vec3 N = vec3(p / max(r, 1.0), 0.0);
    if (r2 < 1.0) {
      N = vec3(p, sqrt(max(0.0, 1.0 - r2)));
    }

    float totalDiff = 0.0;
    float bestNdotL = -1.0;

    if (u_starCount >= 1) {
      float wSum = 0.0;
      float diffSum = 0.0;
      for (int k = 0; k < 2; k++) {
        if (k >= u_starCount) break;
        vec2 toS = u_stars[k].xy - u_bodyWorldPos;
        float d2 = dot(toS, toS);
        vec2 dirS = (d2 > 1e-8) ? (toS / sqrt(d2)) : vec2(0.0, 1.0);
        vec3 Lk = normalize(vec3(dirS * 0.92, 0.39));
        float nd = dot(N, Lk);
        float wd = smoothstep(-0.20, 0.86, nd);
        float wk = (u_starCount == 1) ? 1.0 : (1.0 / (0.35 + d2));
        diffSum += wk * wd;
        wSum += wk;
        bestNdotL = max(bestNdotL, nd);
      }
      totalDiff = clamp(diffSum / max(wSum, 1e-5), 0.0, 1.0);
    } else {
      // Zero-star mode (Figure-8 Waltz): mutual light from sibling triad bodies + lantern lift
      float diffSum = 0.0;
      float wSum = 0.0;
      for (int k = 0; k < 3; k++) {
        if (k == u_triadIndex) continue;
        vec2 toB = u_triadPos[k] - u_bodyWorldPos;
        float d2 = dot(toB, toB);
        vec2 dirB = (d2 > 1e-8) ? (toB / sqrt(d2)) : vec2(0.0, 1.0);
        vec3 Lk = normalize(vec3(dirB * 0.85, 0.52));
        float nd = dot(N, Lk);
        float wk = 1.0 / (0.5 + d2);
        diffSum += wk * smoothstep(-0.25, 0.85, nd);
        wSum += wk;
        bestNdotL = max(bestNdotL, nd);
      }
      totalDiff = clamp(0.34 + 0.66 * (diffSum / max(wSum, 1e-5)), 0.0, 1.0);
    }

    // Triad override colors for Figure-8 Waltz
    vec3 triadMn = vec3(0.9412, 0.8078, 0.5176); // #F0CE84
    vec3 triadDl = vec3(0.7216, 0.5255, 0.1765); // #B8862D
    if (u_triadIndex == 1) {
      triadMn = vec3(0.8784, 0.6431, 0.5098); // #E0A482
      triadDl = vec3(0.6510, 0.3647, 0.2588); // #A65D42
    } else if (u_triadIndex == 2) {
      triadMn = vec3(0.8392, 0.8863, 0.9412); // #D6E2F0
      triadDl = vec3(0.2431, 0.3647, 0.5098); // #3E5D82
    }

    // Exterior atmospheric glow (Midnight only)
    if (r > 0.96 && r < 1.52 && u_themeMix < 0.85) {
      float mnW = 1.0 - smoothstep(0.35, 0.65, u_themeMix);
      if (u_starCount == 0 && u_triadIndex >= 0) {
        float tGlow = 0.26 * exp(-max(0.0, r - 1.0) / 0.45) * smoothstep(1.50, 1.10, r) * mnW * u_dimFactor;
        outCol = blendOver(outCol, vec4(triadMn, tGlow));
      } else {
        vec3 rimBase = vec3(0.4784, 0.6824, 0.9098);
        if (u_archetype == 1) rimBase = vec3(0.9373, 0.7686, 0.5333);
        else if (u_archetype == 2) rimBase = vec3(0.9412, 0.8353, 0.7098);
        else if (u_archetype == 3) rimBase = vec3(0.7255, 0.8353, 0.9490);
        float sunRim = 0.20 + 0.80 * smoothstep(-0.35, 0.45, bestNdotL);
        float extA = exp(-max(0.0, r - 1.0) / 0.11) * 0.24 * sunRim * smoothstep(1.36, 1.02, r) * mnW * u_dimFactor;
        outCol = blendOver(outCol, vec4(rimBase, extA));
      }
    }

    if (disc > 0.001) {
      float lon = atan(N.x, max(N.z, 1e-4)) + u_spinAngle + u_seed;
      float lat = asin(clamp(N.y, -1.0, 1.0));
      vec3 P3 = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));

      vec3 mnAlb = vec3(0.5);
      vec3 dlAlb = vec3(0.5);
      vec3 mnRim = vec3(0.4784, 0.6824, 0.9098);
      vec3 mnNight = vec3(0.0431, 0.0745, 0.1412);
      vec3 dlInk = vec3(0.1490, 0.1294, 0.1059);
      float rimStr = 0.55;

      if (u_triadIndex >= 0) {
        // Figure-8 Waltz sculptural porcelain/gilt triad globes
        float swirl = fbm3D(P3 * 2.5 + u_seed);
        mnAlb = mix(triadMn * 0.78, min(triadMn * 1.15, vec3(1.0)), smoothstep(0.32, 0.72, swirl));
        dlAlb = mix(triadDl * 0.84, mix(triadDl, vec3(0.96, 0.93, 0.87), 0.35), smoothstep(0.32, 0.72, swirl));
        mnRim = min(triadMn * 1.15, vec3(1.0));
        mnNight = triadMn * 0.14;
        dlInk = vec3(0.1686, 0.1255, 0.1020);
        rimStr = 0.60;
      } else if (u_archetype == 0) {
        // Terran Indigo & Ochre
        float h = fbm3D(P3 * 2.35 + u_seed);
        float landM = smoothstep(0.49, 0.56, h);
        vec3 mnOcean = mix(vec3(0.0980, 0.1961, 0.3373), vec3(0.1569, 0.3098, 0.5020), smoothstep(0.25, 0.50, h));
        vec3 mnLand  = mix(vec3(0.7216, 0.5451, 0.3451), vec3(0.8392, 0.7059, 0.5176), smoothstep(0.54, 0.76, h));
        vec3 dlOcean = mix(vec3(0.1804, 0.3059, 0.4706), vec3(0.2902, 0.4353, 0.6000), smoothstep(0.25, 0.50, h));
        vec3 dlLand  = mix(vec3(0.6902, 0.4902, 0.2588), vec3(0.4784, 0.3255, 0.1569), smoothstep(0.54, 0.76, h));
        float clouds = smoothstep(0.57, 0.78, fbm3D(P3 * 3.4 + vec3(u_cloudShift, 0.0, 0.0) + u_seed * 1.7));
        mnAlb = mix(mix(mnOcean, mnLand, landM), vec3(0.9176, 0.8863, 0.8235), clouds * 0.36);
        dlAlb = mix(mix(dlOcean, dlLand, landM), vec3(0.9647, 0.9451, 0.9020), clouds * 0.36);
        mnRim = vec3(0.4784, 0.6824, 0.9098);
        mnNight = vec3(0.0431, 0.0745, 0.1412);
        dlInk = vec3(0.1490, 0.1294, 0.1059);
        rimStr = 0.65;
      } else if (u_archetype == 1) {
        // Banded Amber Gas Giant (axial tilt 12 deg)
        float ct = cos(0.2094);
        float st = sin(0.2094);
        vec2 nt = vec2(N.x * ct - N.y * st, N.x * st + N.y * ct);
        float shear = fbm3D(vec3(P3.x * 2.2, P3.y * 5.8, P3.z * 2.2) + u_seed);
        float yBand = nt.y + (shear - 0.5) * 0.15;
        float b = 0.5 + 0.30 * sin(yBand * 13.5 + u_seed) + 0.18 * cos(yBand * 25.0);

        mnAlb = mix(vec3(0.5569, 0.3020, 0.1686), vec3(0.7882, 0.5490, 0.3059), smoothstep(0.18, 0.52, b));
        mnAlb = mix(mnAlb, vec3(0.9216, 0.8431, 0.7176), smoothstep(0.52, 0.84, b));
        mnAlb = mix(mnAlb, vec3(0.3294, 0.1961, 0.1333), smoothstep(0.62, 0.96, abs(nt.y)));

        dlAlb = mix(vec3(0.5216, 0.2667, 0.1333), vec3(0.7294, 0.4824, 0.2275), smoothstep(0.18, 0.52, b));
        dlAlb = mix(dlAlb, vec3(0.9098, 0.8392, 0.7098), smoothstep(0.52, 0.84, b));
        dlAlb = mix(dlAlb, vec3(0.3490, 0.2078, 0.1255), smoothstep(0.62, 0.96, abs(nt.y)));

        vec2 stormD = vec2(mod(lon + 1.2, 6.2831853) - 3.1415926, lat + 0.34) / vec2(0.32, 0.16);
        float stormM = exp(-dot(stormD, stormD) * 1.8) * 0.42;
        mnAlb = mix(mnAlb, vec3(0.5569, 0.3020, 0.1686) * 1.15, stormM);
        dlAlb = mix(dlAlb, vec3(0.5216, 0.2667, 0.1333) * 1.10, stormM);

        mnRim = vec3(0.9373, 0.7686, 0.5333);
        mnNight = vec3(0.0902, 0.0627, 0.0706);
        dlInk = vec3(0.1686, 0.1216, 0.0824);
        rimStr = 0.48;
      } else if (u_archetype == 2) {
        // Ringed Rose-Brass Saturnian
        float ct = cos(0.314);
        float st = sin(0.314);
        float nty = N.x * st + N.y * ct;
        float b = 0.5 + 0.35 * sin(nty * 9.5) + 0.12 * sin(nty * 19.0 + 1.1);
        mnAlb = mix(vec3(0.7804, 0.6039, 0.4784), vec3(0.9098, 0.8353, 0.7294), smoothstep(0.15, 0.85, b));
        mnAlb = mix(mnAlb, vec3(0.4824, 0.4000, 0.3647), smoothstep(0.68, 0.96, abs(nty)));
        dlAlb = mix(vec3(0.7216, 0.5059, 0.3922), vec3(0.9020, 0.8353, 0.7373), smoothstep(0.15, 0.85, b));
        dlAlb = mix(dlAlb, vec3(0.4196, 0.3255, 0.2863), smoothstep(0.68, 0.96, abs(nty)));
        mnRim = vec3(0.9412, 0.8353, 0.7098);
        mnNight = vec3(0.0902, 0.0745, 0.0863);
        dlInk = vec3(0.1686, 0.1255, 0.1020);
        rimStr = 0.48;
      } else {
        // Archetype 3: Porcelain Ice Moon
        float baseV = fbm3D(P3 * 2.1 + u_seed);
        float n1 = abs(2.0 * fbm3D(P3 * 4.2 + u_seed) - 1.0);
        float veins = pow(max(1.0 - clamp(n1, 0.0, 1.0), 1e-6), 5.5);
        mnAlb = mix(vec3(0.8627, 0.8902, 0.9176), vec3(0.9529, 0.9686, 0.9843), smoothstep(0.35, 0.72, baseV));
        mnAlb = mix(mnAlb, vec3(0.4784, 0.5804, 0.6784), veins * 0.48);
        dlAlb = mix(vec3(0.9020, 0.9098, 0.9020), vec3(0.7647, 0.8118, 0.8314), smoothstep(0.35, 0.72, baseV));
        dlAlb = mix(dlAlb, vec3(0.3529, 0.4392, 0.5176), veins * 0.48);

        vec3 H = normalize(domL + vec3(0.0, 0.0, 1.0));
        float spec = pow(max(dot(N, H), 1e-6), 34.0) * 0.32;
        mnAlb += vec3(0.96, 0.98, 1.0) * spec;
        dlAlb += vec3(0.96, 0.98, 1.0) * spec * 0.65;

        mnRim = vec3(0.7255, 0.8353, 0.9490);
        mnNight = vec3(0.0471, 0.0784, 0.1333);
        dlInk = vec3(0.1373, 0.1647, 0.1882);
        rimStr = 0.58;
      }

      // Front-arc ring shadow crescent across planet face
      float ringFaceShadow = 1.0;
      if (u_hasRings > 0.5) {
        float bandS = smoothstep(-0.10, 0.02, rp.y) * (1.0 - smoothstep(0.08, 0.18, rp.y));
        ringFaceShadow = 1.0 - 0.22 * bandS * smoothstep(-0.1, 0.4, bestNdotL);
      }

      // Midnight linear lighting + Fresnel atmospheric rim
      vec3 mnLin = toLinear(mnAlb) * (0.09 + 0.91 * totalDiff) * ringFaceShadow
                 + toLinear(mnNight) * (1.0 - totalDiff) * 0.28;
      float fresnel = pow(max(1.0 - max(N.z, 0.0), 1e-6), 2.85);
      float sunRimMask = 0.20 + 0.80 * smoothstep(-0.35, 0.45, bestNdotL);
      mnLin += toLinear(mnRim) * fresnel * sunRimMask * rimStr;
      vec3 mnFinal = toSrgb(softShoulder(mnLin * u_dimFactor));

      // Daylight illuminated gouache + crisp 1.05 CSS px iron-gall contour ring
      vec3 H = normalize(domL + vec3(0.0, 0.0, 1.0));
      float dlSpec = pow(max(dot(N, H), 1e-6), 14.0) * 0.12;
      vec3 dlFinal = mix(dlAlb * 0.58, dlAlb, 0.32 + 0.68 * totalDiff) * ringFaceShadow + vec3(dlSpec);
      dlFinal = mix(vec3(0.94, 0.91, 0.85), dlFinal, u_dimFactor);
      float inkPx = 1.05 * u_dpr;
      float rPx = r * u_bodyRadiusCss * u_dpr;
      float contour = 1.0 - smoothstep(inkPx * 0.55, inkPx * 0.55 + 0.85, abs(rPx - u_bodyRadiusCss * u_dpr));
      dlFinal = mix(clamp(dlFinal, 0.0, 1.0), dlInk, contour * 0.78);

      vec3 sphereCol = mix(mnFinal, dlFinal, u_themeMix);
      outCol = blendOver(outCol, vec4(sphereCol, disc));
    }
  }

  // Step 3: Front-Arc Ring (rp.y <= 0.0) composited OVER the planet sphere
  if (u_hasRings > 0.5 && rp.y <= 0.0) {
    vec4 frontRing = evalRingSample(p, rp, rRing, domL, u_seed, u_themeMix);
    outCol = blendOver(outCol, frontRing);
  }

  if (outCol.a <= 0.002) discard;
  fragColor = outCol;
}
`;

// ---------------------------------------------------------------------------
// 7. Grazing Comet Ion & Dust Tails Shader (Pass 6)
// ---------------------------------------------------------------------------
export const COMET_TAIL_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_corner; // x in [-1, 1] -> u in [0, 1], y in [-1, 1] -> v

uniform vec2  u_resolution;
uniform vec2  u_centerPx;
uniform float u_scalePx;
uniform float u_dpr;
uniform vec2  u_worldPos;
uniform vec2  u_dir;       // unit world direction (+y UP)
uniform float u_lengthCss;
uniform float u_baseHalfWCss;
uniform float u_tipHalfWCss;
uniform float u_expandPow;

out vec2 v_uv; // (u in [0, 1], v in [-1, 1])

void main() {
  float u = a_corner.x * 0.5 + 0.5;
  float v = a_corner.y;
  vec2 perp = vec2(-u_dir.y, u_dir.x);
  float halfW = u_baseHalfWCss + (u_tipHalfWCss - u_baseHalfWCss) * pow(max(u, 1e-6), u_expandPow);
  vec2 offsetCss = u_dir * (u * u_lengthCss) + perp * (v * halfW);
  vec2 screenPx = u_centerPx + u_worldPos * u_scalePx + offsetCss * u_dpr;
  vec2 ndc = (screenPx / max(u_resolution, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = vec2(u, v);
}
`;

export const COMET_TAIL_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform float u_time;
uniform float u_themeMix;
uniform float u_reducedMotion;
uniform float u_activity;
uniform float u_isDust; // 0.0 ion, 1.0 dust

out vec4 fragColor;
${GLSL_NOISE_COMMON}

void main() {
  float u = v_uv.x;
  float v = v_uv.y;

  float mnW = 1.0 - smoothstep(0.35, 0.55, u_themeMix);
  float dlW = smoothstep(0.45, 0.65, u_themeMix);

  float latSigma = mix(0.52, 0.65, u_isDust);
  float longPow  = mix(1.65, 1.90, u_isDust);
  float onset    = mix(0.07, 0.05, u_isDust);

  float latD = v / latSigma;
  float lat = exp(-(latD * latD));
  float lon = pow(max(1.0 - u, 1e-6), longPow) * smoothstep(0.0, onset, u);
  float fil = 1.0;
  if (u_isDust < 0.5) {
    float flow = u_time * 1.15 * (1.0 - u_reducedMotion);
    fil = 0.80 + 0.20 * fbm2(vec2(u * 3.5 - flow, v * 4.5));
  }

  vec3 mnHead = mix(vec3(0.4980, 0.6824, 0.9098), vec3(0.8980, 0.7725, 0.5412), u_isDust);
  vec3 mnTail = mix(vec3(0.2392, 0.4078, 0.6588), vec3(0.5490, 0.4157, 0.2431), u_isDust);
  vec3 mnCol  = mix(mnHead, mnTail, u);
  float mnAlpha = mix(0.56, 0.44, u_isDust) * min(u_activity, 1.35) * lat * lon * fil;

  vec3 dlCol  = mix(vec3(0.2471, 0.3843, 0.5490), vec3(0.6392, 0.4706, 0.2431), u_isDust);
  float dlAlpha = mix(0.40, 0.36, u_isDust) * min(u_activity, 1.25) * lat * lon * fil;

  if (u_themeMix < 0.5) {
    fragColor = vec4(mnCol * mnAlpha * mnW, mnAlpha * mnW);
  } else {
    fragColor = vec4(dlCol, dlAlpha * dlW);
  }
}
`;

// ---------------------------------------------------------------------------
// 8. Luminous Orbital Ribbon Trail Shader (Pass 3)
// ---------------------------------------------------------------------------
export const TRAIL_RIBBON_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2  a_pos;    // world XY
layout(location = 1) in vec2  a_normal; // screen miter unit vector (+y UP)
layout(location = 2) in float a_s;      // [0..1] head to tail
layout(location = 3) in float a_side;   // -1 or +1

uniform vec2  u_resolution;
uniform vec2  u_centerPx;
uniform float u_scalePx;
uniform float u_dpr;
uniform float u_headWidthCss;
uniform float u_chimeAge;
uniform float u_dimFactor;
uniform float u_reducedMotion;

out float v_s;
out float v_side;
out float v_flash;

void main() {
  float flash = 0.0;
  if (u_chimeAge >= 0.0 && u_chimeAge <= 0.90 && u_dimFactor > 0.5) {
    float wavePos = u_chimeAge * 0.85;
    float waveD = (a_s - wavePos) / 0.13;
    float waveBell = exp(-(waveD * waveD));
    float waveEnv = smoothstep(0.0, 0.04, u_chimeAge) * exp(-u_chimeAge * 2.85) * (1.0 - u_reducedMotion * 0.65);
    flash = waveBell * waveEnv;
  }

  float widthCss = u_headWidthCss * (0.22 + 0.78 * pow(max(1.0 - a_s, 1e-6), 1.35)) * (1.0 + 0.42 * flash);
  // Add 0.8 CSS px AA skirt so ultra-thin tails stay silky
  float halfW = (widthCss * 0.5 + 0.45) * u_dpr;

  vec2 screenPx = u_centerPx + a_pos * u_scalePx + a_normal * (a_side * halfW);
  vec2 ndc = (screenPx / max(u_resolution, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_s = a_s;
  v_side = a_side;
  v_flash = flash;
}
`;

export const TRAIL_RIBBON_FRAG = `#version 300 es
precision highp float;

in float v_s;
in float v_side;
in float v_flash;

uniform float u_themeMix;
uniform vec3  u_colorMn;
uniform vec3  u_colorDl;
uniform float u_dimFactor; // 1.0 normal, 0.40 muted/non-soloed (R2), or shooting star fadeAlpha
uniform float u_isShootingStar; // 0.0 planet trail, 1.0 shooting star stardust ribbon (UX_SPEC_V1_2 §4.1)
uniform float u_sparkleTime;
uniform float u_reducedMotion;

out vec4 fragColor;

void main() {
  float av = abs(v_side);
  float crossMn = exp(-pow(max(av, 1e-6), 2.1) * 3.1) * 0.72 + (1.0 - smoothstep(0.35, 1.0, av)) * 0.28;
  float crossDl = 1.0 - smoothstep(0.58, 1.0, av);
  float crossProf = mix(crossMn, crossDl, u_themeMix);

  float mnW = 1.0 - smoothstep(0.35, 0.55, u_themeMix);
  float dlW = smoothstep(0.45, 0.65, u_themeMix);

  if (u_isShootingStar > 0.5) {
    // Musical Shooting Star gravity-curved stardust ribbon (Midnight ice-silver / Daylight Prussian indigo)
    float scint = mix(0.86 + 0.14 * sin(v_s * 38.0 - u_sparkleTime * 14.0), 1.0, u_reducedMotion);
    vec3 mnS = mix(vec3(1.0000, 0.9686, 0.8863), vec3(0.8392, 0.9020, 1.0000), smoothstep(0.0, 0.35, v_s)); // #FFF7E2 -> #D6E6FF
    mnS = mix(mnS, vec3(0.5608, 0.7059, 0.9098), smoothstep(0.35, 0.82, v_s)); // -> #8FB4E8
    float mnA = mix(0.92, 0.56, smoothstep(0.0, 0.35, v_s));
    mnA = mix(mnA, 0.18, smoothstep(0.35, 0.75, v_s));
    mnA *= (1.0 - smoothstep(0.75, 1.0, v_s)) * scint * u_dimFactor * crossProf;

    vec3 dlS = mix(vec3(0.1804, 0.3020, 0.4627), vec3(0.2902, 0.4392, 0.6196), smoothstep(0.0, 0.35, v_s)); // #2E4D76 -> #4A709E
    dlS = mix(dlS, vec3(0.5490, 0.6510, 0.7686), smoothstep(0.35, 0.82, v_s)); // -> #8CA6C4
    float dlA = mix(0.78, 0.44, smoothstep(0.0, 0.35, v_s));
    dlA = mix(dlA, 0.14, smoothstep(0.35, 0.75, v_s));
    dlA *= (1.0 - smoothstep(0.75, 1.0, v_s)) * u_dimFactor * crossProf;

    if (u_themeMix < 0.5) {
      float a = clamp(mnA * mnW, 0.0, 1.0);
      if (a <= 0.002) discard;
      fragColor = vec4(mnS * a, a);
    } else {
      float a = clamp(dlA * dlW, 0.0, 1.0);
      if (a <= 0.002) discard;
      fragColor = vec4(dlS, a);
    }
    return;
  }

  float headFade = smoothstep(0.0, 0.035, v_s);
  float tailFade = pow(max(1.0 - v_s, 1e-6), 1.85);

  float baseAlpha = mix(0.58, 0.42, u_themeMix) * headFade * tailFade * u_dimFactor;
  vec3 mnCol = mix(u_colorMn, vec3(1.0000, 0.9412, 0.7843), v_flash * 0.68);
  vec3 dlCol = mix(u_colorDl, vec3(0.7882, 0.5725, 0.1804), v_flash * 0.58);

  float alpha = (baseAlpha + v_flash * mix(0.36, 0.28, u_themeMix) * tailFade * u_dimFactor) * crossProf;
  if (alpha <= 0.002) discard;

  if (u_themeMix < 0.5) {
    // Premultiplied screen blend (ONE, ONE_MINUS_SRC_COLOR)
    float a = clamp(alpha * mnW, 0.0, 1.0);
    fragColor = vec4(mnCol * a, a);
  } else {
    // Standard alpha blend (SRC_ALPHA, ONE_MINUS_SRC_ALPHA)
    fragColor = vec4(dlCol, clamp(alpha * dlW, 0.0, 1.0));
  }
}
`;

// ---------------------------------------------------------------------------
// 9. Sling Dashed Preview Arc & Throw Cord Shader (Pass 4)
// ---------------------------------------------------------------------------
export const SLING_LINE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2  a_pos;    // world XY
layout(location = 1) in vec2  a_normal; // screen perp unit vector
layout(location = 2) in float a_arcLen; // cumulative CSS px
layout(location = 3) in float a_t;      // normalized [0..1] along polyline
layout(location = 4) in float a_side;   // -1 or +1

uniform vec2  u_resolution;
uniform vec2  u_centerPx;
uniform float u_scalePx;
uniform float u_dpr;
uniform float u_strokeCss;

out float v_arcLen;
out float v_t;
out float v_side;

void main() {
  float halfW = (u_strokeCss * 0.5 + 0.75) * u_dpr;
  vec2 screenPx = u_centerPx + a_pos * u_scalePx + a_normal * (a_side * halfW);
  vec2 ndc = (screenPx / max(u_resolution, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_arcLen = a_arcLen;
  v_t = a_t;
  v_side = a_side;
}
`;

export const SLING_LINE_FRAG = `#version 300 es
precision highp float;

in float v_arcLen;
in float v_t;
in float v_side;

uniform vec3  u_color;
uniform float u_alpha;
uniform float u_dashCss;    // 0.0 = solid line
uniform float u_gapCss;
uniform float u_dashOffset;
uniform float u_tailFade;   // 0.64 bound, 0.85 escape, 0.0 cord

out vec4 fragColor;

void main() {
  float crossA = 1.0 - smoothstep(0.45, 1.0, abs(v_side));
  float dashA = 1.0;
  if (u_dashCss > 0.0) {
    float period = u_dashCss + u_gapCss;
    float ph = mod(v_arcLen - u_dashOffset, period);
    dashA = smoothstep(0.0, 0.75, ph) * (1.0 - smoothstep(u_dashCss - 0.75, u_dashCss, ph));
  }
  float fade = 1.0 - u_tailFade * v_t;
  float a = u_alpha * fade * crossA * dashA;
  if (a <= 0.002) discard;
  fragColor = vec4(u_color, clamp(a, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------
// 10. Analytic SDF Markers, Hover/Selection Reticles & Meridian Micro-Spark (Passes 4, 9, 10)
// ---------------------------------------------------------------------------
export const OVERLAY_SDF_FRAG = `#version 300 es
precision highp float;

in vec2 v_local;

uniform int   u_mode; // 0: hover ring, 1: selection reticle, 2: origin reticle+ghost, 3: peri diamond, 4: aph diamond, 5: plunge X, 6: micro-spark
uniform float u_halfSizeCss;
uniform float u_dpr;
uniform float u_ringRadiusCss;
uniform float u_drawProgress; // [0..1] for 360ms draw-on
uniform float u_rotAngle;
uniform vec3  u_color;
uniform vec3  u_bgColor;
uniform float u_alpha;
uniform float u_themeMix;

out vec4 fragColor;

void main() {
  vec2 p = v_local * u_halfSizeCss; // CSS px, +y UP
  float r = length(p);
  float aa = 0.85 / max(u_dpr, 1.0);

  if (u_mode == 0) {
    // Hover dashed ring (0.90px stroke, 4px dash / 4px gap)
    float ring = 1.0 - smoothstep(0.45 - aa, 0.45 + aa, abs(r - u_ringRadiusCss));
    float ang = (r > 1e-4) ? atan(p.y, p.x) : 0.0;
    float arcLen = mod(ang + 6.2831853, 6.2831853) * max(u_ringRadiusCss, 1.0);
    float dash = step(mod(arcLen, 8.0), 4.0);
    float a = ring * dash * u_alpha;
    if (a <= 0.002) discard;
    fragColor = vec4(u_color, a);
    return;
  }

  if (u_mode == 1) {
    // Selection solid astrolabe reticle (1.25px stroke, 360ms draw-on + 4 cardinal exterior ticks)
    float ring = 1.0 - smoothstep(0.625 - aa, 0.625 + aa, abs(r - u_ringRadiusCss));
    // Angle starting from 12 o'clock clockwise
    float ang = (r > 1e-4) ? atan(p.y, p.x) : 0.0;
    float angFromTop = mod(1.5707963 - ang + 6.2831853, 6.2831853);
    float drawMask = 1.0 - smoothstep(u_drawProgress * 6.2831853 - 0.05, u_drawProgress * 6.2831853 + 0.05, angFromTop);
    if (u_drawProgress >= 0.999) drawMask = 1.0;

    // 4 cardinal exterior ticks (4.5 CSS px outward, slowly rotating by u_rotAngle)
    float cr = cos(-u_rotAngle);
    float sr = sin(-u_rotAngle);
    vec2 rp = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
    float tickH = (1.0 - smoothstep(0.625 - aa, 0.625 + aa, abs(rp.y)))
                * smoothstep(u_ringRadiusCss - 0.4, u_ringRadiusCss + 0.2, abs(rp.x))
                * (1.0 - smoothstep(u_ringRadiusCss + 4.3, u_ringRadiusCss + 4.9, abs(rp.x)));
    float tickV = (1.0 - smoothstep(0.625 - aa, 0.625 + aa, abs(rp.x)))
                * smoothstep(u_ringRadiusCss - 0.4, u_ringRadiusCss + 0.2, abs(rp.y))
                * (1.0 - smoothstep(u_ringRadiusCss + 4.3, u_ringRadiusCss + 4.9, abs(rp.y)));
    float ticks = max(tickH, tickV) * smoothstep(0.35, 1.0, u_drawProgress);

    float a = max(ring * drawMask, ticks) * u_alpha;
    if (a <= 0.002) discard;
    fragColor = vec4(u_color, a);
    return;
  }

  if (u_mode == 2) {
    // Launch origin concentric reticle (r = 7.0 CSS px, 1.2px stroke) + ghost disc
    float ring = 1.0 - smoothstep(0.60 - aa, 0.60 + aa, abs(r - 7.0));
    float ghost = (1.0 - smoothstep(4.5 - aa, 4.5 + aa, r)) * 0.45;
    float a = max(ring, ghost) * u_alpha;
    if (a <= 0.002) discard;
    fragColor = vec4(u_color, a);
    return;
  }

  if (u_mode == 3 || u_mode == 4) {
    // Perihelion (filled diamond + perp tick) or Aphelion (hollow diamond + perp tick)
    float cr = cos(-u_rotAngle);
    float sr = sin(-u_rotAngle);
    vec2 rp = vec2(p.x * cr - p.y * sr, p.x * sr + p.y * cr);
    // Perpendicular 10px tick along rp.y
    float tick = (1.0 - smoothstep(0.55 - aa, 0.55 + aa, abs(rp.x)))
               * (1.0 - smoothstep(5.0 - aa, 5.0 + aa, abs(rp.y)));
    float dDiam = abs(p.x) + abs(p.y);
    if (u_mode == 3) {
      float diam = 1.0 - smoothstep(2.5 - aa, 2.5 + aa, dDiam);
      float a = max(tick * 0.85, diam) * u_alpha;
      if (a <= 0.002) discard;
      fragColor = vec4(u_color, a);
    } else {
      float diamOut = 1.0 - smoothstep(2.75 - aa, 2.75 + aa, dDiam);
      float diamIn  = 1.0 - smoothstep(1.55 - aa, 1.55 + aa, dDiam);
      float fillM = diamIn;
      float strokeM = max(0.0, diamOut - diamIn);
      float a = max(max(tick * 0.80, strokeM), fillM) * u_alpha;
      if (a <= 0.002) discard;
      vec3 c = mix(u_color, u_bgColor, fillM * (1.0 - strokeM));
      fragColor = vec4(c, a);
    }
    return;
  }

  if (u_mode == 5) {
    // Star-plunge 6 CSS px rotated X termination mark
    vec2 r1 = vec2(p.x + p.y, p.x - p.y) * 0.70710678;
    float arm1 = (1.0 - smoothstep(0.75 - aa, 0.75 + aa, abs(r1.x))) * (1.0 - smoothstep(4.2 - aa, 4.2 + aa, abs(r1.y)));
    float arm2 = (1.0 - smoothstep(0.75 - aa, 0.75 + aa, abs(r1.y))) * (1.0 - smoothstep(4.2 - aa, 4.2 + aa, abs(r1.x)));
    float a = max(arm1, arm2) * u_alpha;
    if (a <= 0.002) discard;
    fragColor = vec4(u_color, a);
    return;
  }

  if (u_mode == 7) {
    // Mode 7: Musical Shooting Star 4-point concave astroid starflare head + soft halo (UX_SPEC_V1_2 §4.1)
    float cr7 = cos(-u_rotAngle);
    float sr7 = sin(-u_rotAngle);
    vec2 sp = vec2(p.x * cr7 - p.y * sr7, p.x * sr7 + p.y * cr7);
    float ast = pow(abs(sp.x) + 1e-4, 0.58) + pow(abs(sp.y) + 1e-4, 0.58);
    float thr = pow(7.5, 0.58);
    float flareM = 1.0 - smoothstep(thr - 0.18, thr + 0.18, ast);

    if (u_themeMix < 0.5) {
      float halo = exp(-dot(sp, sp) / 48.0) * 0.34;
      float coreM = 1.0 - smoothstep(1.8 - aa, 1.8 + aa, r);
      vec3 col = vec3(0.7961, 0.8784, 1.0000) * halo; // #CBE0FF halo
      col = mix(col, vec3(1.0000, 0.9686, 0.8863), flareM); // #FFF7E2 starflare
      col = mix(col, vec3(1.0000, 1.0000, 1.0000), coreM);  // #FFFFFF core
      float a = clamp(max(max(halo, flareM * 0.96), coreM) * u_alpha, 0.0, 1.0);
      if (a <= 0.003) discard;
      fragColor = vec4(col * a, a);
    } else {
      float halo = exp(-dot(sp, sp) / 36.0) * 0.26;
      float coreM = 1.0 - smoothstep(1.5 - aa, 1.5 + aa, r);
      vec3 col = vec3(0.7882, 0.5725, 0.1804); // #C9922E subtle gilt halo
      float a = halo;
      if (flareM > 0.001) {
        float fa = flareM * 0.92;
        float outA = fa + a * (1.0 - fa);
        col = (vec3(0.1804, 0.3020, 0.4627) * fa + col * a * (1.0 - fa)) / max(outA, 1e-5); // #2E4D76 indigo
        a = outA;
      }
      if (coreM > 0.001) {
        float ca = coreM * 0.95;
        float outA = ca + a * (1.0 - ca);
        col = (vec3(0.9686, 0.9451, 0.8863) * ca + col * a * (1.0 - ca)) / max(outA, 1e-5); // #F7F1E2 pinpoint
        a = outA;
      }
      a *= u_alpha;
      if (a <= 0.003) discard;
      fragColor = vec4(col, clamp(a, 0.0, 1.0));
    }
    return;
  }

  if (u_mode == 8) {
    // Mode 8: Delicate solid expanding ring (u_ringRadiusCss > 0, stroke = u_drawProgress) OR stationary soft glow dot
    float a = 0.0;
    if (u_ringRadiusCss > 0.0) {
      float halfW = max(u_drawProgress * 0.5, 0.22);
      a = (1.0 - smoothstep(halfW - aa, halfW + aa, abs(r - u_ringRadiusCss))) * u_alpha;
    } else {
      a = exp(-dot(p, p) / 36.0) * u_alpha;
    }
    if (a <= 0.003) discard;
    fragColor = vec4(u_color, clamp(a, 0.0, 1.0));
    return;
  }

  // Mode 6: Foreground 4-point brass/stardust micro-spark (first 260ms meridian / 550ms pluck; rotates with u_rotAngle)
  float cr6 = cos(u_rotAngle);
  float sr6 = sin(u_rotAngle);
  vec2 sp = vec2(p.x * cr6 - p.y * sr6, p.x * sr6 + p.y * cr6);
  float glint = exp(-abs(sp.x) * 0.75) * exp(-abs(sp.y) * 0.16)
              + exp(-abs(sp.y) * 0.75) * exp(-abs(sp.x) * 0.16);
  float core = exp(-dot(sp, sp) / 4.5);
  float val = clamp((glint + core * 0.7) * u_alpha, 0.0, 1.0);
  if (val <= 0.004) discard;
  if (u_themeMix < 0.5) {
    fragColor = vec4(u_color * val, val);
  } else {
    vec3 dlSpark = mix(u_color, vec3(0.8980, 0.7647, 0.4549), core * 0.75);
    fragColor = vec4(dlSpark, val * 0.72);
  }
}
`;

export const SHADER_SOURCES = Object.freeze({
  FULLSCREEN_VERT,
  SKY_ASTROLABE_MERIDIAN_FRAG,
  BILLBOARD_VERT,
  STAR_CORONA_FRAG,
  STAR_PHOTOSPHERE_FRAG,
  BODY_PLANET_FRAG,
  COMET_TAIL_VERT,
  COMET_TAIL_FRAG,
  TRAIL_RIBBON_VERT,
  TRAIL_RIBBON_FRAG,
  SLING_LINE_VERT,
  SLING_LINE_FRAG,
  OVERLAY_SDF_FRAG
});
