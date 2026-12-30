/**
 * CARILLON — Single Source of Truth Dual-Theme Color Palettes & Visual Sizing
 *
 * Strictly aligns with:
 * - docs/SHADER_ART_DIRECTION.md §3–§4
 * - docs/UX_SPEC_CARILLON.md §4.1–§4.2, §13.1–§13.2
 * - docs/DECLO_RULINGS_C2.md (R2)
 *
 * WCAG 2.2 AA Invariant:
 * In Daylight Atelier, #6E4D16 is the ONLY bronze allowed for text/glyphs (>= 5.38:1).
 * #8C6422 is strictly restricted to non-text hairlines and ticks (>= 3.75:1).
 * #D4AF6A / #E8C987 are NEVER used on Daylight parchment for readable text.
 */

export const MAX_BODIES = 24;
export const DEFAULT_WORLD_EXTENT = 4.2;
export const MAX_DPR = 2.0;

export const ARCHETYPE_KEYS = Object.freeze([
  "terran",
  "gas_giant",
  "saturnian",
  "ice_moon",
  "comet"
]);

export const DAYLIGHT_TEXT_BANNED_HEXES = Object.freeze([
  "#8C6422",
  "#D4AF6A",
  "#E8C987"
]);

export const SERIF_FONT_STACK =
  '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';

export const SANS_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';

/**
 * Parse a 6-digit hex color string into normalized sRGB [r, g, b] in [0, 1].
 * @param {string} hex
 * @returns {readonly [number, number, number]}
 */
export function hexToVec3(hex) {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = Number.parseInt(clean, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return Object.freeze([r, g, b]);
}

/**
 * Parse a 6-digit hex color into [r, g, b] byte integers in [0, 255].
 * @param {string} hex
 * @returns {readonly [number, number, number]}
 */
export function hexToRgb255(hex) {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = Number.parseInt(clean, 16);
  return Object.freeze([(n >> 16) & 255, (n >> 8) & 255, n & 255]);
}

/**
 * Convert a 6-digit hex color + alpha into a CSS rgba() string.
 * @param {string} hex
 * @param {number} alpha
 * @returns {string}
 */
export function hexToRgba(hex, alpha) {
  const [r, g, b] = hexToRgb255(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Linearize an sRGB channel per WCAG 2.2 (IEC 61966-2-1).
 * @param {number} c
 * @returns {number}
 */
export function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Compute WCAG 2.2 relative luminance of a 6-digit hex color.
 * @param {string} hex
 * @returns {number}
 */
export function relativeLuminance(hex) {
  const [r, g, b] = hexToVec3(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/**
 * Compute WCAG 2.2 contrast ratio between two 6-digit hex colors.
 * @param {string} hexA
 * @param {string} hexB
 * @returns {number}
 */
export function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Blend two sRGB hex colors linearly in sRGB space and return a CSS rgb() string.
 * @param {string} hexA
 * @param {string} hexB
 * @param {number} t
 * @param {number} [alpha=1]
 * @returns {string}
 */
export function mixHexRgba(hexA, hexB, t, alpha = 1) {
  const [r1, g1, b1] = hexToRgb255(hexA);
  const [r2, g2, b2] = hexToRgb255(hexB);
  const u = Math.max(0, Math.min(1, t));
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const b = Math.round(b1 + (b2 - b1) * u);
  const a = Math.max(0, Math.min(1, alpha));
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Build a token record containing both hex and sRGB vec3.
 * @param {string} hex
 */
function token(hex) {
  return Object.freeze({
    hex,
    rgb: hexToRgb255(hex),
    vec3: hexToVec3(hex)
  });
}

function clamp01(x) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function smoothstepRange(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Blend two hex strings in sRGB space and return a 6-digit uppercase hex string.
 * @param {string} hexA
 * @param {string} hexB
 * @param {number} t
 * @returns {string}
 */
export function mixHex(hexA, hexB, t) {
  const u = clamp01(t);
  if (u <= 0) return hexA;
  if (u >= 1) return hexB;
  const [r1, g1, b1] = hexToRgb255(hexA);
  const [r2, g2, b2] = hexToRgb255(hexB);
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const b = Math.round(b1 + (b2 - b1) * u);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase()}`;
}

export const MIDNIGHT_PALETTE = Object.freeze({
  id: "midnight",
  skyCenter: token("#0F1729"),
  skyMid: token("#0A101F"),
  skyEdge: token("#070B14"),
  skyCorner: token("#070B14"),
  nebulaCool: token("#1A2744"),
  nebulaWarm: token("#241E2B"),
  brassPrimary: token("#D4AF6A"),
  brassStrong: token("#E8C987"),
  brassSpark: token("#FFF0C8"),
  brassAntique: token("#8E7242"),
  inkPrimary: token("#F3ECE0"),
  inkSecondary: token("#C9C1B3"),
  cancelMuted: token("#A8A196"),
  escapeWarn: token("#D9825B"),

  // CARILLON v1.1 — Rotatable Second Meridian Arm ("Arm B") tokens (SHADER_ART_DIRECTION_V1_1 §2)
  armB: Object.freeze({
    needle: token("#C79D6B"),
    aura: token("#B88A56"),
    spark: token("#F8DFB4"),
    handleRest: token("#D4AF6A"),
    handleActive: token("#E8C987"),
    handleDrag: token("#FFF0C8"),
    handleFill: token("#0F1729")
  }),

  starfieldSpectral: Object.freeze([
    token("#F4D39B"),
    token("#F3ECE0"),
    token("#C9DCF8"),
    token("#E6B69C")
  ]),

  sunA: Object.freeze({
    limb: token("#B86A28"),
    mid: token("#F5CC7A"),
    core: token("#FFF8E6"),
    flare: token("#F2A84B"),
    corona1: token("#FFE6AD"),
    corona2: token("#D49B4B"),
    corona3: token("#6B4C24")
  }),

  sunB: Object.freeze({
    limb: token("#9E4E2E"),
    mid: token("#EAB07E"),
    core: token("#FFF2E6"),
    flare: token("#D98C62"),
    corona1: token("#FFE6AD"),
    corona2: token("#D98C62"),
    corona3: token("#6B4C24")
  }),

  rings: Object.freeze({
    cRing: token("#9D8266"),
    bRing: token("#DFC092"),
    aRing: token("#C9A482"),
    cAlpha: 0.22,
    bAlpha: 0.74,
    aAlpha: 0.52
  }),

  triad: Object.freeze([
    token("#F0CE84"),
    token("#E0A482"),
    token("#D6E2F0")
  ]),

  archetypes: Object.freeze([
    // 0: Terran Indigo & Ochre
    Object.freeze({
      key: "terran",
      oceanDeep: token("#193256"),
      oceanMid: token("#284F80"),
      landLow: token("#B88B58"),
      landHigh: token("#D6B484"),
      cloud: token("#EAE2D2"),
      rim: token("#7AAEE8"),
      night: token("#0B1324"),
      trail: token("#6E9ED6"),
      swatch: token("#6E9ED6")
    }),
    // 1: Banded Amber Gas Giant
    Object.freeze({
      key: "gas_giant",
      cream: token("#EBD7B7"),
      ochre: token("#C98C4E"),
      sienna: token("#8E4D2B"),
      pole: token("#543222"),
      rim: token("#EFC488"),
      night: token("#171012"),
      trail: token("#DDA366"),
      swatch: token("#DDA366")
    }),
    // 2: Ringed Rose-Brass Saturnian
    Object.freeze({
      key: "saturnian",
      champagne: token("#E8D5BA"),
      roseBrass: token("#C79A7A"),
      pole: token("#7B665D"),
      rim: token("#F0D5B5"),
      night: token("#171316"),
      trail: token("#DFB892"),
      swatch: token("#DFB892")
    }),
    // 3: Porcelain Ice Moon
    Object.freeze({
      key: "ice_moon",
      base: token("#DCE3EA"),
      frost: token("#F3F7FB"),
      fracture: token("#7A94AD"),
      shadow: token("#273752"),
      rim: token("#B9D5F2"),
      night: token("#0C1422"),
      trail: token("#BBD4EE"),
      swatch: token("#BBD4EE")
    }),
    // 4: Luminous Grazing Comet
    Object.freeze({
      key: "comet",
      nucleus: token("#FFF9ED"),
      comaInner: token("#E8DFC8"),
      comaOuter: token("#9FBCE6"),
      ionHead: token("#7FAEE8"),
      ionTail: token("#3D68A8"),
      dustHead: token("#E5C58A"),
      dustTail: token("#8C6A3E"),
      rim: token("#9FBCE6"),
      night: token("#0C1422"),
      trail: token("#A8C6EC"),
      swatch: token("#A8C6EC")
    })
  ])
});

export const DAYLIGHT_PALETTE = Object.freeze({
  id: "daylight",
  skyCenter: token("#F4EFE4"),
  skyMid: token("#EFE8D8"),
  skyEdge: token("#EBE3D2"),
  skyCorner: token("#E2D8C3"),
  // Non-text hairlines only (#8C6422 NEVER used for readable glyphs/text!)
  brassPrimary: token("#8C6422"),
  // All readable bronze text/glyphs, active meridian wire, reticles, postcard frames
  brassStrong: token("#6E4D16"),
  brassSpark: token("#C9922E"),
  brassGiltLeaf: token("#C99A3B"),
  brassGiltInner: token("#E5C374"),
  washAmber: token("#DFB468"),
  brassAntique: token("#4D4134"),
  inkPrimary: token("#1E1A16"),
  inkSecondary: token("#5A4F43"),
  cancelMuted: token("#5A4F43"),
  escapeWarn: token("#A6462A"),

  // CARILLON v1.1 — Rotatable Second Meridian Arm ("Arm B") tokens (ZERO #8C6422 handles/text!)
  armB: Object.freeze({
    needle: token("#7C5124"),
    aura: token("#9A6832"),
    spark: token("#9A6832"),
    handleRest: token("#6E4D16"),
    handleActive: token("#6E4D16"),
    handleDrag: token("#6E4D16"),
    handleFill: token("#F4EFE4")
  }),

  sunA: Object.freeze({
    limb: token("#8F6520"),
    body: token("#CE9C3E"),
    spec: token("#F3DC9B"),
    collar: token("#3D2E1B"),
    wash: token("#DFB468"),
    rayEven: token("#8C6422"),
    raySpine: token("#6E4D16"),
    rayOdd: token("#C99A3B")
  }),

  sunB: Object.freeze({
    limb: token("#844B2A"),
    body: token("#C47E52"),
    spec: token("#E9B896"),
    collar: token("#3D2E1B"),
    wash: token("#DFB468"),
    rayEven: token("#8C6422"),
    raySpine: token("#6E4D16"),
    rayOdd: token("#C99A3B")
  }),

  rings: Object.freeze({
    cRing: token("#9E7F5A"),
    bRing: token("#966D36"),
    aRing: token("#8C5E44"),
    edgeInk: token("#5C401C"),
    cAlpha: 0.20,
    bAlpha: 0.62,
    aAlpha: 0.44
  }),

  triad: Object.freeze([
    token("#B8862D"),
    token("#A65D42"),
    token("#3E5D82")
  ]),

  archetypes: Object.freeze([
    // 0: Terran Indigo & Ochre
    Object.freeze({
      key: "terran",
      oceanDeep: token("#2E4E78"),
      oceanMid: token("#4A6F99"),
      landLow: token("#B07D42"),
      landHigh: token("#7A5328"),
      cloud: token("#F6F1E6"),
      ink: token("#26211B"),
      trail: token("#365B87"),
      swatch: token("#365B87")
    }),
    // 1: Banded Amber Gas Giant
    Object.freeze({
      key: "gas_giant",
      cream: token("#E8D6B5"),
      ochre: token("#BA7B3A"),
      sienna: token("#854422"),
      pole: token("#593520"),
      ink: token("#2B1F15"),
      trail: token("#A8682B"),
      swatch: token("#A8682B")
    }),
    // 2: Ringed Rose-Brass Saturnian
    Object.freeze({
      key: "saturnian",
      champagne: token("#E6D5BC"),
      roseBrass: token("#B88164"),
      pole: token("#6B5349"),
      ink: token("#2B201A"),
      trail: token("#9C6B4C"),
      swatch: token("#9C6B4C")
    }),
    // 3: Porcelain Ice Moon
    Object.freeze({
      key: "ice_moon",
      base: token("#E6E8E6"),
      frost: token("#C3CFD4"),
      fracture: token("#5A7084"),
      shadow: token("#405163"),
      ink: token("#232A30"),
      trail: token("#4D6880"),
      swatch: token("#4D6880")
    }),
    // 4: Luminous Grazing Comet
    Object.freeze({
      key: "comet",
      nucleus: token("#F7F1E2"),
      collar: token("#302820"),
      comaWash: token("#C4A56E"),
      ion: token("#3F628C"),
      dust: token("#A3783E"),
      ink: token("#302820"),
      trail: token("#3E618A"),
      swatch: token("#3E618A")
    })
  ])
});

export const PALETTES = Object.freeze({
  midnight: MIDNIGHT_PALETTE,
  daylight: DAYLIGHT_PALETTE
});

/**
 * CARILLON v1.2 — Continuous 4-Class Stellar Spectrum Palettes (UX_SPEC_V1_2.md §2.3).
 * At starMassScale === 1.00, Golden Sun equals MIDNIGHT_PALETTE.sunA/B and DAYLIGHT_PALETTE.sunA/B verbatim.
 * Zero #8C6422 text/collars/rings in Daylight Singularity (uses #6E4D16 bronze collar >= 5.43:1).
 */
export const STELLAR_SPECTRUM_PALETTES = Object.freeze({
  midnight: Object.freeze({
    amber_dwarf: Object.freeze({
      limb: token("#7A2812"),
      mid: token("#D46B34"),
      core: token("#FFDFBA"),
      flare: token("#C85224"),
      corona1: token("#F4A968"),
      corona2: token("#A84C22"),
      corona3: token("#4D2212")
    }),
    golden_sun: MIDNIGHT_PALETTE.sunA,
    blue_giant: Object.freeze({
      limb: token("#3B74C4"),
      mid: token("#A4CEFA"),
      core: token("#F4F9FF"),
      flare: token("#68A8F2"),
      corona1: token("#CBE4FF"),
      corona2: token("#4A82CC"),
      corona3: token("#1C3462")
    }),
    singularity: Object.freeze({
      limb: token("#03050A"),
      mid: token("#060912"),
      core: token("#03050A"),
      photonCore: token("#FFF6DC"),
      photonRim: token("#F4C872"),
      accretion: token("#C88248"),
      outerVeil: token("#3B2944")
    })
  }),
  daylight: Object.freeze({
    amber_dwarf: Object.freeze({
      limb: token("#75381A"),
      body: token("#B56134"),
      spec: token("#E6B38A"),
      collar: token("#3D2316"),
      wash: token("#D48E5E"),
      rayEven: token("#8C4B24"),
      raySpine: token("#683416"),
      rayOdd: token("#B8713E")
    }),
    golden_sun: DAYLIGHT_PALETTE.sunA,
    blue_giant: Object.freeze({
      limb: token("#2A4D7C"),
      body: token("#5B86B8"),
      spec: token("#DCEAF7"),
      collar: token("#1E2E44"),
      wash: token("#8CB1D9"),
      rayEven: token("#3A5E8A"),
      raySpine: token("#243F63"),
      rayOdd: token("#6E95C2")
    }),
    singularity: Object.freeze({
      limb: token("#161311"),
      body: token("#1E1A16"),
      spec: token("#2B2520"),
      collar: token("#6E4D16"),
      photonCore: token("#FFF6DC"),
      photonRim: token("#C9922E"),
      arcPrimary: token("#6E4D16"),
      arcSpine: token("#3D2E1B"),
      arcWash: token("#DFB468")
    })
  })
});

/**
 * CARILLON v1.2 — Musical Shooting Star & Ring-Pluck Glint Palettes (UX_SPEC_V1_2.md §4.1).
 * Daylight uses deep Prussian indigo #2E4D76 (7.51:1 on parchment — never white-on-parchment!).
 */
export const SHOOTING_STAR_PALETTES = Object.freeze({
  midnight: Object.freeze({
    headCore: token("#FFFFFF"),
    headFlare: token("#FFF7E2"),
    headHalo: token("#CBE0FF"),
    tailHead: token("#FFF7E2"),
    tailMid: token("#D6E6FF"),
    tailFar: token("#8FB4E8"),
    pluckStar: token("#FFF7E2"),
    pluckHalo: token("#CBE0FF"),
    pluckRing: token("#D6E6FF"),
    launchRing: token("#D6E6FF")
  }),
  daylight: Object.freeze({
    headCore: token("#F7F1E2"),
    headFlare: token("#2E4D76"),
    headHalo: token("#C9922E"),
    tailHead: token("#2E4D76"),
    tailMid: token("#4A709E"),
    tailFar: token("#8CA6C4"),
    pluckStar: token("#2E4D76"),
    pluckCore: token("#C9922E"),
    pluckRing: token("#3A5E8A"),
    launchRing: token("#2E4D76")
  })
});

/**
 * Evaluate continuous 4-class Stellar Spectrum weights & visual scale multipliers (UX_SPEC_V1_2.md §2.1-2.2).
 * Identity guarantee (V12-3): at starMassScale === 1.00, dwarfT === 0, giantT === 0,
 * collapseT === 0, singDepth === 0, radScale === 1, coronaScale === 1, rayScale === 1.
 * @param {number} [starMassScale=1.0]
 */
export function evalStellarSpectrum(starMassScale = 1.0) {
  const s = Number.isFinite(starMassScale) ? Math.max(0.40, Math.min(2.50, starMassScale)) : 1.0;
  const dwarfT = s < 1.0 ? smoothstepRange(1.0, 0.4, s) : 0.0;
  const giantT = s > 1.0 ? smoothstepRange(1.0, 1.75, s) : 0.0;
  const collapseT = smoothstepRange(1.88, 2.04, s);
  const singDepth = smoothstepRange(2.0, 2.5, s);

  const stellarClass =
    s < 0.75
      ? "amber_dwarf"
      : s < 1.35
        ? "golden_sun"
        : s < 2.0
          ? "blue_giant"
          : "singularity";

  let radScale;
  let coronaScale;
  let rayScale;
  if (s < 1.0) {
    radScale = 1.0 + (0.82 - 1.0) * dwarfT;
    coronaScale = 1.0 + (0.72 - 1.0) * dwarfT;
    rayScale = 1.0 + (0.82 - 1.0) * dwarfT;
  } else {
    const giantR = 1.0 + (1.16 - 1.0) * giantT;
    const singR = 0.88 + (0.82 - 0.88) * singDepth;
    radScale = giantR + (singR - giantR) * collapseT;

    const giantC = 1.0 + (1.22 - 1.0) * giantT;
    coronaScale = giantC + (0.94 - giantC) * collapseT;

    rayScale = 1.0 + (1.12 - 1.0) * giantT;
  }

  return {
    scale: s,
    stellarClass,
    dwarfT,
    giantT,
    collapseT,
    singDepth,
    radScale,
    coronaScale,
    rayScale
  };
}

/**
 * Resolve blended stellar palette hexes for Canvas 2D & Postcard parity (exact v1.1.3 identity at 1.00×).
 * @param {"midnight"|"daylight"} themeId
 * @param {number} [starVariant=0]
 * @param {number} [starMassScale=1.0]
 */
export function getStellarColors(themeId, starVariant = 0, starMassScale = 1.0) {
  const spec = evalStellarSpectrum(starMassScale);
  const isDaylight = themeId === "daylight";
  const baseSun = isDaylight
    ? (starVariant === 1 ? DAYLIGHT_PALETTE.sunB : DAYLIGHT_PALETTE.sunA)
    : (starVariant === 1 ? MIDNIGHT_PALETTE.sunB : MIDNIGHT_PALETTE.sunA);

  if (!isDaylight) {
    const dw = STELLAR_SPECTRUM_PALETTES.midnight.amber_dwarf;
    const bg = STELLAR_SPECTRUM_PALETTES.midnight.blue_giant;
    const sg = STELLAR_SPECTRUM_PALETTES.midnight.singularity;
    const blend = (k) => {
      let c = baseSun[k].hex;
      if (spec.dwarfT > 0) c = mixHex(c, dw[k].hex, spec.dwarfT);
      if (spec.giantT > 0) c = mixHex(c, bg[k].hex, spec.giantT);
      return c;
    };
    return {
      spec,
      limb: blend("limb"),
      mid: blend("mid"),
      core: blend("core"),
      flare: blend("flare"),
      corona1: blend("corona1"),
      corona2: blend("corona2"),
      corona3: blend("corona3"),
      singularity: sg
    };
  }

  const dw = STELLAR_SPECTRUM_PALETTES.daylight.amber_dwarf;
  const bg = STELLAR_SPECTRUM_PALETTES.daylight.blue_giant;
  const sg = STELLAR_SPECTRUM_PALETTES.daylight.singularity;
  const blend = (k) => {
    let c = baseSun[k].hex;
    if (spec.dwarfT > 0) c = mixHex(c, dw[k].hex, spec.dwarfT);
    if (spec.giantT > 0) c = mixHex(c, bg[k].hex, spec.giantT);
    return c;
  };
  return {
    spec,
    limb: blend("limb"),
    body: blend("body"),
    specColor: blend("spec"),
    collar: blend("collar"),
    wash: blend("wash"),
    rayEven: blend("rayEven"),
    raySpine: blend("raySpine"),
    rayOdd: blend("rayOdd"),
    singularity: sg
  };
}

/**
 * Exact Postcard Plate color tokens (UX_SPEC §13.1 & §13.2, DECLO R2).
 * Notice: in Daylight, ALL text tokens (title, epigraph, data, signature) and frame rules
 * use #1E1A16 / #5A4F43 / #6E4D16 (>= 6.01:1 on #EBE3D2 matte).
 * #8C6422 appears ONLY on non-text aperture degree ticks (>= 3.75:1).
 */
export const POSTCARD_PALETTES = Object.freeze({
  midnight: Object.freeze({
    matte: "#070B14",
    outerRule: "#D4AF6A",
    innerRule: "#D4AF6A",
    cropTicks: "#D4AF6A",
    regTarget: "#D4AF6A",
    regTargetAlpha: 0.72,
    skyCenter: "#0F1729",
    skyEdge: "#070B14",
    apertureRule: "#D4AF6A",
    apertureRuleAlpha: 0.56,
    apertureTicks: "#D4AF6A",
    apertureTicksAlpha: 0.56,
    title: "#F3ECE0",
    epigraph: "#C9C1B3",
    dedication: "#C9C1B3",
    data: "#F3ECE0",
    colophonRule: "#D4AF6A",
    colophonRuleAlpha: 0.40,
    signature: "#D4AF6A"
  }),
  daylight: Object.freeze({
    matte: "#EBE3D2",
    outerRule: "#6E4D16",
    innerRule: "#6E4D16",
    cropTicks: "#6E4D16",
    regTarget: "#6E4D16",
    regTargetAlpha: 0.72,
    skyCenter: "#F4EFE4",
    skyEdge: "#EBE3D2",
    apertureRule: "#6E4D16",
    apertureRuleAlpha: 0.56,
    // Non-text decorative ticks only
    apertureTicks: "#8C6422",
    apertureTicksAlpha: 0.72,
    title: "#1E1A16",
    epigraph: "#5A4F43",
    dedication: "#5A4F43",
    data: "#1E1A16",
    colophonRule: "#6E4D16",
    colophonRuleAlpha: 0.40,
    signature: "#6E4D16"
  })
});

/**
 * Gentle Swiss-watch dial scale factor for Compact bottom-sheet mini-orrery framing
 * (skyRadius < 150px, e.g. ~68-100px above mobile sheets). Strictly 1.0 for all desktop,
 * postcard, and full-height mobile viewports (skyRadius >= 150px).
 * @param {number} [skyRadiusCss]
 * @returns {number}
 */
export function getMiniSkyScale(skyRadiusCss) {
  if (!Number.isFinite(skyRadiusCss) || skyRadiusCss >= 150) return 1.0;
  return Math.max(0.48, Math.min(1.0, skyRadiusCss / 150));
}

/**
 * Compute visual photosphere radius in CSS px for a central star (SHADER_ART_DIRECTION §4.3.1,
 * extended in v1.2 per UX_SPEC_V1_2.md §2.2; default starMassScale = 1.0 preserves exact v1.1.3 values).
 * @param {number} skyRadiusCss
 * @param {number} [starCount=1]
 * @param {number} [starVariant=0] 0 = primary, 1 = companion
 * @param {number} [starMassScale=1.0]
 * @returns {number}
 */
export function getStarRadiusCss(skyRadiusCss, starCount = 1, starVariant = 0, starMassScale = 1.0) {
  const miniScale = getMiniSkyScale(skyRadiusCss);
  const base = Math.max(18.0, Math.min(30.0, skyRadiusCss * 0.072)) * miniScale;
  const baseForCount =
    starCount >= 2 ? (starVariant === 1 ? base * 0.62 : base * 0.74) : base;
  if (starMassScale === 1.0 || !Number.isFinite(starMassScale)) {
    return baseForCount;
  }
  return baseForCount * evalStellarSpectrum(starMassScale).radScale;
}

const ARCHETYPE_RADIUS_SCALE = Object.freeze([1.0, 1.24, 1.10, 0.86, 1.0]);

/**
 * Compute visual body radius in CSS px (SHADER_ART_DIRECTION §4.4.1 calibrated for
 * TECH_PLAN §2.2 physical planet masses [5e-5..2.5e-3] and Figure-8 mass = 4.0).
 * @param {number} mass
 * @param {number} archetype 0..4
 * @param {boolean} [isMobile=false]
 * @param {number} [triadIndex=-1]
 * @param {number} [skyRadiusCss=200]
 * @returns {number}
 */
export function getBodyRadiusCss(mass, archetype = 0, isMobile = false, triadIndex = -1, skyRadiusCss = 200) {
  const m = Number.isFinite(mass) && mass > 0 ? mass : 0.0004;
  const mobileScale = (isMobile ? 0.88 : 1.0) * getMiniSkyScale(skyRadiusCss);

  if (archetype === 4) {
    const mNorm = m <= 0.05 ? m / 0.0004 : m;
    const raw = 3.6 + 1.1 * Math.cbrt(mNorm);
    return Math.max(3.8, Math.min(6.2, raw)) * mobileScale;
  }

  // Equal-mass Figure-8 Waltz triad renders with unified sculptural size
  if (triadIndex >= 0 && triadIndex <= 2) {
    const raw = 5.2 + 3.8 * Math.cbrt(m);
    return Math.max(6.0, Math.min(17.5, raw)) * mobileScale;
  }

  const archScale = ARCHETYPE_RADIUS_SCALE[archetype] || 1.0;
  let raw;
  if (m <= 0.05) {
    // Physical planetary regime (TECH_PLAN §2.2: MASS_MIN=5e-5, default=4e-4, MASS_MAX=2.5e-3)
    const mNorm = m / 0.0004;
    raw = (4.8 + 5.2 * Math.cbrt(mNorm)) * archScale;
  } else {
    raw = (5.2 + 3.8 * Math.cbrt(m)) * archScale;
  }
  return Math.max(5.0, Math.min(17.5, raw)) * mobileScale;
}

/**
 * Compute default 8 logarithmic harmonic scale ring radii in world units (SHADER §4.2.1).
 * @param {number} [rMin=0.55]
 * @param {number} [rMax=3.85]
 * @returns {Float32Array}
 */
export function computeDefaultHarmonicRings(rMin = 0.55, rMax = 3.85) {
  const out = new Float32Array(8);
  const ratio = rMax / rMin;
  for (let k = 0; k < 8; k += 1) {
    out[k] = rMin * Math.pow(ratio, k / 7);
  }
  return out;
}

/**
 * Retrieve trail color token for a body in the given theme.
 * @param {"midnight"|"daylight"} themeId
 * @param {number} archetype
 * @param {number} triadIndex
 */
export function getTrailToken(themeId, archetype, triadIndex = -1) {
  const pal = themeId === "daylight" ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE;
  if (triadIndex >= 0 && triadIndex < 3) {
    return pal.triad[triadIndex];
  }
  const idx = archetype >= 0 && archetype < pal.archetypes.length ? archetype : 0;
  return pal.archetypes[idx].trail;
}

/**
 * Retrieve body swatch hex for UI Inspector headers.
 * @param {"midnight"|"daylight"} themeId
 * @param {number} archetype
 * @param {number} [triadIndex=-1]
 * @returns {string}
 */
export function getBodySwatchHex(themeId, archetype, triadIndex = -1) {
  const pal = themeId === "daylight" ? DAYLIGHT_PALETTE : MIDNIGHT_PALETTE;
  if (triadIndex >= 0 && triadIndex < 3) {
    return pal.triad[triadIndex].hex;
  }
  const idx = archetype >= 0 && archetype < pal.archetypes.length ? archetype : 0;
  return pal.archetypes[idx].swatch.hex;
}
