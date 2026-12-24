/**
 * CARILLON v1.0 — Runtime Theme, Breakpoint & Reduced-Motion Sync
 * Palette swatch tokens mirror SHADER_ART_DIRECTION.md §4.4.3 / §4.4.2.
 */

export const WIDE_MIN_WIDTH = 1152;
export const WIDE_MIN_HEIGHT = 640;

const ARCHETYPE_SWATCHES = Object.freeze({
  midnight: Object.freeze({
    0: "#284F80", // Terran Indigo/Ochre
    1: "#C98C4E", // Banded Amber Gas Giant
    2: "#D9B896", // Ringed Rose-Brass Saturnian
    3: "#DCE3EA", // Porcelain Ice Moon
    4: "#9FBCE6"  // Luminous Grazing Comet
  }),
  daylight: Object.freeze({
    0: "#2E4E78",
    1: "#BA7B3A",
    2: "#B88164",
    3: "#8DA0AF",
    4: "#3F628C"
  })
});

const TRIAD_SWATCHES = Object.freeze({
  midnight: Object.freeze(["#F0CE84", "#E0A482", "#D6E2F0"]),
  daylight: Object.freeze(["#B8862D", "#A65D42", "#3E5D82"])
});

export function getBodySwatchColor(body, theme = "midnight") {
  const t = theme === "daylight" ? "daylight" : "midnight";
  if (body && typeof body.triadIndex === "number" && body.triadIndex >= 0 && body.triadIndex <= 2) {
    return TRIAD_SWATCHES[t][body.triadIndex];
  }
  const arch = body && typeof body.archetype === "number" ? body.archetype : 0;
  return ARCHETYPE_SWATCHES[t][arch] || ARCHETYPE_SWATCHES[t][0];
}

export function isWideViewport(width, height) {
  return width >= WIDE_MIN_WIDTH && height >= WIDE_MIN_HEIGHT;
}

export function applyThemeAttribute(theme, doc = typeof document !== "undefined" ? document : null) {
  const safeTheme = theme === "daylight" ? "daylight" : "midnight";
  if (doc && doc.documentElement) {
    doc.documentElement.setAttribute("data-theme", safeTheme);
  }
  return safeTheme;
}

export function applyRendererAttribute(rendererType, doc = typeof document !== "undefined" ? document : null) {
  const safeRenderer = rendererType === "canvas2d" ? "canvas2d" : "webgl2";
  if (doc && doc.documentElement) {
    doc.documentElement.setAttribute("data-renderer", safeRenderer);
  }
  return safeRenderer;
}

export function getReducedMotionPreference(win = typeof window !== "undefined" ? window : null) {
  if (!win || typeof win.matchMedia !== "function") return false;
  try {
    return Boolean(win.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

export function subscribeReducedMotion(onChange, win = typeof window !== "undefined" ? window : null) {
  if (!win || typeof win.matchMedia !== "function") return () => {};
  try {
    const mq = win.matchMedia("(prefers-reduced-motion: reduce)");
    const handler = (e) => onChange(Boolean(e.matches));
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }
    if (typeof mq.addListener === "function") {
      mq.addListener(handler);
      return () => mq.removeListener(handler);
    }
  } catch {
    // ignore
  }
  return () => {};
}

export function subscribeDprChange(onChange, win = typeof window !== "undefined" ? window : null) {
  if (!win || typeof win.matchMedia !== "function") return () => {};
  let currentCleanup = null;
  let disposed = false;

  const listen = () => {
    if (disposed) return;
    if (currentCleanup) currentCleanup();
    const dpr = win.devicePixelRatio || 1;
    try {
      const mq = win.matchMedia(`(resolution: ${dpr}dppx)`);
      const handler = () => {
        if (disposed) return;
        onChange(Math.min(win.devicePixelRatio || 1, 2));
        listen();
      };
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", handler, { once: true });
        currentCleanup = () => mq.removeEventListener("change", handler);
      } else if (typeof mq.addListener === "function") {
        mq.addListener(handler);
        currentCleanup = () => mq.removeListener(handler);
      }
    } catch {
      currentCleanup = null;
    }
  };

  listen();
  return () => {
    disposed = true;
    if (currentCleanup) currentCleanup();
  };
}
