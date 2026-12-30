/**
 * CARILLON v1.0 — Pure DOM SVG Icon Factory
 * Uses document.createElementNS("http://www.w3.org/2000/svg", ...) exclusively.
 * Zero innerHTML. 1.5px stroke, 20x20 grid (16x16 live area), round caps/joins.
 */

export const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

const ICON_SPECS = Object.freeze({
  play: [
    ["path", { d: "M6.5 4.4 L15.8 10 L6.5 15.6 Z" }]
  ],
  pause: [
    ["rect", { x: "5.5", y: "4.2", width: "3", height: "11.6", rx: "1" }],
    ["rect", { x: "11.5", y: "4.2", width: "3", height: "11.6", rx: "1" }]
  ],
  reverse: [
    ["path", { d: "M10.2 5.2 L4.4 10 L10.2 14.8 Z" }],
    ["path", { d: "M16.2 5.2 L10.4 10 L16.2 14.8 Z" }]
  ],
  minus: [
    ["line", { x1: "4.5", y1: "10", x2: "15.5", y2: "10" }]
  ],
  plus: [
    ["line", { x1: "10", y1: "4.5", x2: "10", y2: "15.5" }],
    ["line", { x1: "4.5", y1: "10", x2: "15.5", y2: "10" }]
  ],
  add: [
    ["line", { x1: "10", y1: "4.5", x2: "10", y2: "15.5" }],
    ["line", { x1: "4.5", y1: "10", x2: "15.5", y2: "10" }]
  ],
  "speaker-on": [
    ["path", { d: "M3.5 7.8 H6.4 L10.2 4.6 V15.4 L6.4 12.2 H3.5 Z" }],
    ["path", { d: "M13 7.5 A3.6 3.6 0 0 1 13 12.5" }],
    ["path", { d: "M15.2 5.3 A6.5 6.5 0 0 1 15.2 14.7" }]
  ],
  "speaker-off": [
    ["path", { d: "M3.2 7.8 H6.0 L9.8 4.6 V15.4 L6.0 12.2 H3.2 Z" }],
    ["g", { class: "icon-speaker-arcs" }, [
      ["line", { x1: "12.8", y1: "7.6", x2: "16.8", y2: "12.4" }],
      ["line", { x1: "16.8", y1: "7.6", x2: "12.8", y2: "12.4" }]
    ]]
  ],
  "speaker-unlock": [
    ["path", { d: "M3.2 7.8 H6.0 L9.8 4.6 V15.4 L6.0 12.2 H3.2 Z" }],
    ["g", { class: "icon-speaker-arcs" }, [
      ["path", { d: "M12.6 7.5 A3.5 3.5 0 0 1 12.6 12.5" }],
      ["path", { d: "M14.8 5.4 A6.3 6.3 0 0 1 14.8 14.6" }]
    ]],
    ["line", { x1: "3.2", y1: "16.2", x2: "16.2", y2: "3.8" }]
  ],
  reset: [
    ["path", { d: "M4.5 10 A5.5 5.5 0 1 0 6.2 6.0" }],
    ["path", { d: "M4.6 3.6 V6.6 H7.6" }]
  ],
  hide: [
    ["path", { d: "M7.2 3.2 H3.2 V7.2" }],
    ["path", { d: "M12.8 3.2 H16.8 V7.2" }],
    ["path", { d: "M7.2 16.8 H3.2 V12.8" }],
    ["path", { d: "M12.8 16.8 H16.8 V12.8" }]
  ],
  show: [
    ["path", { d: "M3.2 7.2 H7.2 V3.2" }],
    ["path", { d: "M16.8 7.2 H12.8 V3.2" }],
    ["path", { d: "M3.2 12.8 H7.2 V16.8" }],
    ["path", { d: "M16.8 12.8 H12.8 V16.8" }]
  ],
  close: [
    ["line", { x1: "5.2", y1: "5.2", x2: "14.8", y2: "14.8" }],
    ["line", { x1: "14.8", y1: "5.2", x2: "5.2", y2: "14.8" }]
  ],
  "chevron-down": [
    ["path", { d: "M5.5 7.8 L10 12.4 L14.5 7.8" }]
  ],
  check: [
    ["path", { d: "M4.6 10.4 L8.4 14.2 L15.6 6.2" }]
  ],
  alert: [
    ["circle", { cx: "10", cy: "10", r: "6.8" }],
    ["line", { x1: "10", y1: "6.6", x2: "10", y2: "10.6" }],
    ["circle", { cx: "10", cy: "13.3", r: "0.75", fill: "currentColor", stroke: "none" }]
  ],
  file: [
    ["path", { d: "M5.2 3.2 H11.4 L14.8 6.6 V16.8 H5.2 Z" }],
    ["path", { d: "M11.2 3.2 V6.8 H14.8" }]
  ],
  more: [
    ["circle", { cx: "5", cy: "10", r: "1.2", fill: "currentColor", stroke: "none" }],
    ["circle", { cx: "10", cy: "10", r: "1.2", fill: "currentColor", stroke: "none" }],
    ["circle", { cx: "15", cy: "10", r: "1.2", fill: "currentColor", stroke: "none" }]
  ],
  "edge-chevron": [
    ["path", { d: "M7.2 5.2 L12.8 10 L7.2 14.8" }]
  ],
  wave: [
    ["line", { x1: "3.5", y1: "7", x2: "3.5", y2: "13" }],
    ["line", { x1: "6.75", y1: "4", x2: "6.75", y2: "16" }],
    ["line", { x1: "10", y1: "2", x2: "10", y2: "18" }],
    ["line", { x1: "13.25", y1: "5", x2: "13.25", y2: "15" }],
    ["line", { x1: "16.5", y1: "8", x2: "16.5", y2: "12" }]
  ],
  sparkle: [
    ["path", { d: "M10 2.6 Q10.6 9.4 17.4 10 Q10.6 10.6 10 17.4 Q9.4 10.6 2.6 10 Q9.4 9.4 10 2.6 Z" }]
  ]
});

function appendNodes(parent, nodes) {
  for (const spec of nodes) {
    const [tag, attrs, children] = spec;
    const node = svgEl(tag, attrs);
    if (Array.isArray(children)) {
      appendNodes(node, children);
    }
    parent.appendChild(node);
  }
}

export function createIcon(name, size = 20, extraClass = "") {
  const svg = svgEl("svg", {
    viewBox: "0 0 20 20",
    width: String(size),
    height: String(size),
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
    class: extraClass ? `ui-icon ui-icon-${name} ${extraClass}` : `ui-icon ui-icon-${name}`
  });
  const nodes = Object.hasOwn(ICON_SPECS, name) ? ICON_SPECS[name] : ICON_SPECS.alert;
  appendNodes(svg, nodes);
  return svg;
}

export function createEccentricityGlyph() {
  const svg = svgEl("svg", {
    viewBox: "0 0 16 16",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.5",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
    class: "sling-ecc-glyph"
  });
  const ellipse = svgEl("ellipse", {
    cx: "8",
    cy: "8",
    rx: "6.5",
    ry: "6.5",
    transform: "rotate(-18 8 8)"
  });
  const escapeArc = svgEl("path", {
    d: "M2.4 12.2 C4.6 5.2 9.4 3.4 13.8 4.4",
    visibility: "hidden"
  });
  const plungeDot = svgEl("circle", {
    cx: "12.4",
    cy: "5.2",
    r: "1.3",
    fill: "currentColor",
    stroke: "none",
    visibility: "hidden"
  });
  svg.appendChild(ellipse);
  svg.appendChild(escapeArc);
  svg.appendChild(plungeDot);
  svg._ellipse = ellipse;
  svg._escapeArc = escapeArc;
  svg._plungeDot = plungeDot;
  return svg;
}

export function updateEccentricityGlyph(svg, eccentricity, regime) {
  if (!svg || !svg._ellipse) return;
  const isEscape = regime === "escape" || regime === "plunge" || !(eccentricity < 1);
  if (isEscape) {
    svg._ellipse.setAttribute("visibility", "hidden");
    svg._escapeArc.setAttribute("visibility", "visible");
    svg._plungeDot.setAttribute("visibility", regime === "plunge" ? "visible" : "hidden");
  } else {
    const e = Math.max(0, Math.min(0.985, Number(eccentricity) || 0));
    const rx = 6.5;
    const ry = Math.max(1.4, rx * Math.sqrt(Math.max(0, 1 - e * e)));
    svg._ellipse.setAttribute("rx", rx.toFixed(2));
    svg._ellipse.setAttribute("ry", ry.toFixed(2));
    svg._ellipse.setAttribute("visibility", "visible");
    svg._escapeArc.setAttribute("visibility", "hidden");
    svg._plungeDot.setAttribute("visibility", "hidden");
  }
}
