/**
 * CARILLON v1.0 — UI, Copy Parity, Telemetry, Security, Server & Bundler Integration Suite
 * Covers: MICROCOPY §16 271-key parity (0 DERIVED), notes.js <-> scales.js parity,
 * telemetry 200-cap FIFO, static XSS/network/#8C6422-text scan, serve.mjs live loopback
 * security/MIME/CSP/traversal/symlink tests, and scripts/bundle.mjs -> dist/carillon.html integrity.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import http from "node:http";
import { fileURLToPath } from "node:url";

import {
  STRINGS,
  DERIVED_STRINGS,
  getCopy,
  formatCopy,
  formatWorldCount,
  formatDateEn,
  formatSlug,
  formatPostcardCopyMeta
} from "../src/ui/copy.js";
import {
  MAX_TELEMETRY_EVENTS,
  ALLOWED_EVENTS,
  initTelemetry,
  recordEvent,
  getTelemetryEvents,
  clearTelemetryEvents
} from "../src/ui/telemetry.js";
import { createCarillonServer, resolveSafeFilePath, STRICT_CSP, BUNDLE_CSP } from "../serve.mjs";
import { tokenizeJs, transformModule, bundleCarillon } from "../scripts/bundle.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(TESTS_DIR, "..");

function walkJsFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkJsFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      out.push(full);
    }
  }
  return out;
}

function dispatchInProcess(server, { method = "GET", reqPath = "/" }) {
  return new Promise((resolve) => {
    let status = 200;
    const headers = {};
    const chunks = [];
    const mockReq = { method, url: reqPath, headers: {} };
    const mockRes = {
      writeHead(code, hdrs = {}) {
        status = code;
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = v;
        }
      },
      end(data) {
        if (data !== undefined && data !== null) {
          chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
        }
        resolve({
          status,
          headers,
          body: Buffer.concat(chunks).toString("utf8")
        });
      }
    };
    server.emit("request", mockReq, mockRes);
  });
}

async function httpRequest({ server, port, method = "GET", reqPath = "/" }) {
  try {
    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method, path: reqPath },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString("utf8")
            });
          });
        }
      );
      req.on("error", reject);
      req.end();
    });
  } catch (err) {
    // In sandboxed environments where outbound loopback connect() returns EPERM,
    // dispatch cleanly through the live http.Server request listener.
    if (err && err.code === "EPERM" && server) {
      return dispatchInProcess(server, { method, reqPath });
    }
    throw err;
  }
}

// ── 1. MICROCOPY §16 Verbatim 271-Key Parity & 0 DERIVED ─────────────────────
test("copy.js matches MICROCOPY_CARILLON.md §16 verbatim (271 keys, 0 DERIVED)", () => {
  const md = fs.readFileSync(path.join(ROOT_DIR, "docs", "MICROCOPY_CARILLON.md"), "utf8");
  const sec16Idx = md.indexOf("## 16. STRINGS");
  assert.ok(sec16Idx >= 0, "Could not locate ## 16. STRINGS in MICROCOPY_CARILLON.md");
  const afterSec16 = md.slice(sec16Idx);
  const jsonMatch = afterSec16.match(/```json\s*\n([\s\S]*?)\n```/);
  assert.ok(jsonMatch, "Could not extract JSON block from MICROCOPY_CARILLON.md §16");

  const expected = JSON.parse(jsonMatch[1]);
  const expectedKeys = Object.keys(expected);
  const actualKeys = Object.keys(STRINGS);

  assert.equal(expectedKeys.length, 271, "Expected exactly 271 keys in MICROCOPY §16");
  assert.equal(actualKeys.length, 271, "Expected exactly 271 keys in copy.js STRINGS");
  assert.deepEqual(STRINGS, expected, "copy.js STRINGS must match MICROCOPY §16 byte-for-byte");
  assert.deepEqual(Object.keys(DERIVED_STRINGS), [], "DERIVED_STRINGS must be empty (0 unratified keys)");
  assert.equal(Object.isFrozen(STRINGS), true);
  assert.equal(Object.isFrozen(DERIVED_STRINGS), true);
});

test("copy formatting helpers obey MICROCOPY §12 and §14 rules", () => {
  assert.equal(getCopy("app.title"), "CARILLON");
  assert.equal(formatCopy("inspector.title", { index: 4 }), "World 4");
  assert.equal(formatWorldCount(0), "No worlds");
  assert.equal(formatWorldCount(1), "1 world");
  assert.equal(formatWorldCount(7), "7 worlds");

  // Fixed English month array, no leading zero on day
  const d = new Date(2026, 11, 24);
  assert.equal(formatDateEn(d), "24 December 2026");
  assert.equal(formatDateEn(new Date(2026, 0, 5)), "5 January 2026");

  assert.equal(formatSlug("Kepler\u2019s Chord"), "keplers-chord");
  assert.equal(formatSlug("Figure-8 Waltz"), "figure-8-waltz");
  assert.equal(formatSlug(""), "sky");

  // Untouched preset postcard metadata includes epigraph
  const metaClean = formatPostcardCopyMeta(
    { presetId: "keplers_chord", dirty: false, worldCount: 3, scaleId: "lydian", allWorldsTuned: true, ratiosLabel: "1 : 2 : 4" },
    "midnight",
    d
  );
  assert.equal(metaClean.title, "Kepler\u2019s Chord");
  assert.equal(metaClean.epigraph, STRINGS["preset.keplers_chord.note"]);
  assert.equal(metaClean.tuningLine, "Tuned in C Lydian");
  assert.equal(metaClean.ratiosLine, "Orbits in ratio 1 : 2 : 4");
  assert.equal(metaClean.dateLine, "Struck on 24 December 2026");
  assert.equal(metaClean.signature, "Composed in CARILLON");
  assert.equal(metaClean.filename, "carillon-keplers-chord-2026-12-24.png");

  // Edited preset omits epigraph and uses Revisited
  const metaEdited = formatPostcardCopyMeta(
    { presetId: "winter_solstice", dirty: true, worldCount: 5, scaleId: "dorian", allWorldsTuned: false, ratiosLabel: "" },
    "daylight",
    d
  );
  assert.equal(metaEdited.title, "Winter Solstice, Revisited");
  assert.equal(metaEdited.epigraph, "");
  assert.equal(metaEdited.ratiosLine, "");
  assert.equal(metaEdited.theme, "daylight");

  // Shared sky without presetId uses computed postcard.title.* in previewAlt too
  const metaShared = formatPostcardCopyMeta(
    { presetId: null, dirty: false, worldCount: 1, scaleId: "just", allWorldsTuned: false, ratiosLabel: "" },
    "midnight",
    d
  );
  assert.equal(metaShared.title, "A Sky of One World");
  assert.equal(metaShared.previewAlt, "Postcard of A Sky of One World, tuned in Just Intonation");
  assert.equal(metaShared.filename, "carillon-sky-2026-12-24.png");
});

// ── 2. Cross-Module Note Parity: src/engine/notes.js <-> src/audio/dsp/scales.js ─
test("src/engine/notes.js and src/audio/dsp/scales.js agree to 0 cents / 0 degree drift", async () => {
  const notesPath = path.join(ROOT_DIR, "src", "engine", "notes.js");
  const scalesPath = path.join(ROOT_DIR, "src", "audio", "dsp", "scales.js");
  assert.ok(fs.existsSync(notesPath), "Expected src/engine/notes.js on disk");
  assert.ok(fs.existsSync(scalesPath), "Expected src/audio/dsp/scales.js on disk");

  const notesMod = await import("../src/engine/notes.js");
  const scalesMod = await import("../src/audio/dsp/scales.js");

  const scaleIds = ["lydian", "dorian", "pentatonic", "hirajoshi", "just"];
  for (const sid of scaleIds) {
    const a = notesMod.SCALES[sid];
    const b = scalesMod.SCALES[sid];
    assert.ok(Array.isArray(a) && a.length > 0, `notes.js missing scale ${sid}`);
    assert.ok(Array.isArray(b) && b.length > 0, `scales.js missing scale ${sid}`);
    assert.equal(a.length, b.length, `Scale ${sid} length mismatch`);

    for (let i = 0; i < a.length; i += 1) {
      assert.equal(a[i].midi, b[i].midi, `${sid}[${i}] midi mismatch`);
      assert.equal(a[i].note, b[i].note, `${sid}[${i}] note mismatch`);
      assert.equal(a[i].noteSpoken, b[i].noteSpoken, `${sid}[${i}] noteSpoken mismatch`);
      const cents = Math.abs(1200 * Math.log2(a[i].freqHz / b[i].freqHz));
      assert.ok(cents < 1e-9, `${sid}[${i}] freqHz drift ${cents} cents`);
    }

    // Verify logarithmic radius -> degree mapping parity across 50 radii
    for (let k = 0; k <= 50; k += 1) {
      const r = 0.6 + (3.65 - 0.6) * (k / 50);
      const degEngine = notesMod.computeNoteForRadius(r, 0.6, 3.65, sid).noteIndex;
      const degAudio = scalesMod.radiusToScaleDegree(r, 0.6, 3.65, b.length);
      assert.equal(degEngine, degAudio, `${sid} radius ${r} degree mismatch (${degEngine} vs ${degAudio})`);
    }
  }
});

// ── 3. Telemetry Ring Buffer (200-Cap FIFO + Schema) ─────────────────────────
test("telemetry ring buffer enforces FIFO 200-entry cap and blocks prototype keys", () => {
  const mockWin = {};
  initTelemetry(mockWin);
  assert.equal(Array.isArray(mockWin.__CARILLON_EVENTS__), true);
  assert.equal(MAX_TELEMETRY_EVENTS, 200);
  assert.equal(ALLOWED_EVENTS.size, 9);

  for (let i = 1; i <= 250; i += 1) {
    recordEvent("meridian_chime", { body_id: `b-${i}`, note: "D4", voice: "celesta", pan: 0, __proto__: { x: 1 } }, mockWin);
  }
  const events = getTelemetryEvents(mockWin);
  assert.equal(events.length, 200);
  assert.equal(events[0].body_id, "b-51");
  assert.equal(events[199].body_id, "b-250");
  assert.equal(typeof events[0].ts, "number");
  assert.equal(({}).x, undefined, "Object.prototype must not be polluted");

  clearTelemetryEvents(mockWin);
  assert.equal(getTelemetryEvents(mockWin).length, 0);
});

// ── 4. Static XSS, Network, Bundler-Rule, and Daylight Contrast Hygiene Scan ──
test("static hygiene scan: zero XSS sinks, zero external URLs, zero #8C6422 text glyphs, named exports only", () => {
  const srcFiles = walkJsFiles(path.join(ROOT_DIR, "src"));
  assert.ok(srcFiles.length >= 8, "Expected src JS files on disk");

  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/
  ];

  for (const file of srcFiles) {
    const raw = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT_DIR, file);
    const tokens = tokenizeJs(raw);
    const codeOnly = tokens.filter((t) => t.type !== "comment").map((t) => t.value).join(" ");

    for (const re of forbiddenSinks) {
      assert.equal(re.test(codeOnly), false, `Forbidden sink ${re} in ${rel}`);
    }

    // Zero external URLs except SVG namespace URI
    for (const m of raw.matchAll(/https?:\/\/[^\s"'`)<>]+/gi)) {
      assert.equal(m[0], "http://www.w3.org/2000/svg", `Unexpected external URL ${m[0]} in ${rel}`);
    }

    // Bundler contract: zero export default, zero dynamic import(, zero export let
    const sig = tokens.filter((t) => t.type !== "comment");
    for (let i = 0; i < sig.length - 1; i += 1) {
      if (sig[i].depth === 0 && sig[i].type === "ident" && sig[i].value === "export") {
        assert.notEqual(sig[i + 1].value, "default", `Forbidden export default in ${rel}`);
        assert.notEqual(sig[i + 1].value, "let", `Forbidden export let in ${rel}`);
      }
      if (sig[i].type === "ident" && sig[i].value === "import" && sig[i + 1].value === "(") {
        assert.fail(`Forbidden dynamic import() in ${rel}`);
      }
    }

    // Audio contract: zero createDelay in src/audio/
    if (rel.startsWith(`src${path.sep}audio${path.sep}`)) {
      assert.equal(/\bcreateDelay\b/.test(codeOnly), false, `Forbidden createDelay in ${rel}`);
    }
  }

  // index.html semantic landmarks & zero inline script
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
  assert.match(indexHtml, /<html\s+lang="en"\s+data-theme="midnight">/);
  assert.match(indexHtml, /<header\b/);
  assert.match(indexHtml, /<main\b/);
  assert.match(indexHtml, /<aside\b/);
  assert.match(indexHtml, /<footer\b/);
  assert.match(indexHtml, /role="region"\s+aria-label="Messages"/);
  assert.match(indexHtml, /aria-live="polite"/);
  assert.equal(/<script(?![^>]*\bsrc=)/i.test(indexHtml), false, "index.html must contain zero inline JS");

  // styles.css: zero #8C6422 on color: rules, zero external URLs, [hidden] guard present
  const css = fs.readFileSync(path.join(ROOT_DIR, "styles.css"), "utf8");
  assert.equal(/https?:\/\//i.test(css), false, "styles.css must have zero external URLs");
  assert.equal(/color\s*:\s*[^;]*#8c6422/i.test(css), false, "styles.css must never apply #8C6422 to text color");
  assert.equal(/color\s*:\s*[^;]*--c-accent-line/i.test(css), false, "styles.css must never apply --c-accent-line to text color");
  assert.match(css, /:root\[data-theme="daylight"\][\s\S]*--c-accent:\s*#6E4D16/i);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /touch-action:\s*none/);
  assert.match(css, /svg\[hidden\]\s*\{\s*display:\s*none\s*!important;/);

  // SVG elements do not implement HTMLElement.prototype.hidden — verify chrome.js uses attribute toggling
  const chromeJs = fs.readFileSync(path.join(ROOT_DIR, "src", "ui", "chrome.js"), "utf8");
  assert.equal(/(playIcon|pauseIcon|soundIcon)[A-Za-z]*\.hidden\s*=/.test(chromeJs), false, "Never assign .hidden on SVGElement");
});

// ── 5. Hardened serve.mjs Live Loopback Tests (TC-6.4 / MC-32b) ──────────────
test("serve.mjs enforces 127.0.0.1 MIME, CSP headers, method checks, traversal & symlink rejection", async () => {
  const server = createCarillonServer(ROOT_DIR);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.equal(addr.address, "127.0.0.1", "serve.mjs must bind strictly to 127.0.0.1");
  const { port } = addr;

  try {
    const rootRes = await httpRequest({ server, port, reqPath: "/" });
    assert.equal(rootRes.status, 200);
    assert.equal(rootRes.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(rootRes.headers["content-security-policy"], STRICT_CSP);
    assert.equal(rootRes.headers["x-content-type-options"], "nosniff");
    assert.equal(rootRes.headers["referrer-policy"], "no-referrer");
    assert.equal(rootRes.headers["cross-origin-opener-policy"], "same-origin");
    assert.match(rootRes.body, /CARILLON/);

    const cssRes = await httpRequest({ server, port, reqPath: "/styles.css" });
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers["content-type"], "text/css; charset=utf-8");

    const jsRes = await httpRequest({ server, port, reqPath: "/src/ui/copy.js" });
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers["content-type"], "text/javascript; charset=utf-8");

    const headRes = await httpRequest({ server, port, method: "HEAD", reqPath: "/" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.body, "");

    const postRes = await httpRequest({ server, port, method: "POST", reqPath: "/" });
    assert.equal(postRes.status, 405);

    // /favicon.ico returns 204 cleanly (zero 404 console logErrors)
    const favRes = await httpRequest({ server, port, reqPath: "/favicon.ico" });
    assert.equal(favRes.status, 204);

    // CRB-06 strict allowlist: server/scripts/docs/tests files are forbidden
    for (const disallowed of ["/serve.mjs", "/scripts/bundle.mjs", "/docs/QA_PLAN_CARILLON.md", "/tests/ui_integration.test.mjs", "/PROJECT.md"]) {
      const r = await httpRequest({ server, port, reqPath: disallowed });
      assert.equal(r.status, 403, `Expected 403 for disallowed path ${disallowed}, got ${r.status}`);
    }

    // Path traversal & hostile request vectors (TC-6.4)
    const hostilePaths = [
      "/../PROJECT.md",
      "/..%2f..%2fetc/passwd",
      "/%2e%2e/QUALITY_BAR.md",
      "/.git/HEAD",
      "/%00index.html",
      "/..\\PROJECT.md",
      "/%E0%A4%A"
    ];
    for (const badPath of hostilePaths) {
      const r = await httpRequest({ server, port, reqPath: badPath });
      assert.ok(r.status === 400 || r.status === 403, `Expected 400/403 rejection for ${badPath}, got ${r.status}`);
      assert.notEqual(r.status, 200);
    }

    // MC-32b kill fixture: real parent/child webroot with existing ../outside_secret.html, ../index.html & ../outside_secret.js
    // Deleting the .. / containment guard would immediately serve outside files (including via /src/../../outside_secret.js) with 200!
    const tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), "carillon-mc32b-"));
    const tmpWebroot = path.join(tmpParent, "webroot");
    fs.mkdirSync(path.join(tmpWebroot, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpParent, "outside_secret.html"), "TOP_SECRET_OUTSIDE_FILE", "utf8");
    fs.writeFileSync(path.join(tmpParent, "outside_secret.js"), "export const SECRET = 1;", "utf8");
    fs.writeFileSync(path.join(tmpParent, "index.html"), "OUTSIDE_INDEX_SECRET", "utf8");
    fs.writeFileSync(path.join(tmpWebroot, "index.html"), "<!doctype html><title>OK</title>", "utf8");
    const symTarget = path.join(tmpWebroot, "styles.css");
    fs.symlinkSync(path.join(tmpParent, "outside_secret.html"), symTarget);
    const isoServer = createCarillonServer(tmpWebroot);
    try {
      const travRaw = resolveSafeFilePath("/../outside_secret.html", tmpWebroot);
      assert.equal(travRaw.ok, false);
      assert.equal(travRaw.status, 403);

      const travEnc = resolveSafeFilePath("/%2e%2e/outside_secret.html", tmpWebroot);
      assert.equal(travEnc.ok, false);
      assert.equal(travEnc.status, 403);

      const travIdx = resolveSafeFilePath("/../index.html", tmpWebroot);
      assert.equal(travIdx.ok, false);
      assert.equal(travIdx.status, 403);

      const travSrcJs = resolveSafeFilePath("/src/../../outside_secret.js", tmpWebroot);
      assert.equal(travSrcJs.ok, false);
      assert.equal(travSrcJs.status, 403);

      const travSrcEncJs = resolveSafeFilePath("/src/%2e%2e/%2e%2e/outside_secret.js", tmpWebroot);
      assert.equal(travSrcEncJs.ok, false);
      assert.equal(travSrcEncJs.status, 403);

      const travHttp = await dispatchInProcess(isoServer, { reqPath: "/src/../../outside_secret.js" });
      assert.equal(travHttp.status, 403);
      assert.equal(travHttp.body.includes("SECRET"), false);

      const travEncHttp = await dispatchInProcess(isoServer, { reqPath: "/%2e%2e/outside_secret.html" });
      assert.equal(travEncHttp.status, 403);
      assert.equal(travEncHttp.body.includes("TOP_SECRET_OUTSIDE_FILE"), false);

      const symRes = resolveSafeFilePath("/styles.css", tmpWebroot);
      assert.equal(symRes.ok, false);
      assert.equal(symRes.status, 403);
      assert.equal(symRes.reason, "symlink_rejected");
    } finally {
      fs.rmSync(tmpParent, { recursive: true, force: true });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ── 6. Bundler Tokenizer & Single-File dist/carillon.html Integrity ──────────
test("bundler tokenizer preserves strings/comments/templates/regex and rewrites top-level ESM cleanly", () => {
  const sample = [
    "// export const commentFake = 1;",
    "/* import { x } from './nope.js'; */",
    "import { alpha, beta as b2 } from './dep.js';",
    "export const GLSL = `",
    "  // import inside template literal",
    "  float v = ${alpha + 1};",
    "  // nested template inside interpolation: ${`export const inner = ${b2};`}",
    "`;",
    "export const RE = /export\\s+const/g;",
    "export const STR = \"import { fake } from './x.js'; </script>\";",
    "export function compute(x) { return x / 2 + b2; }",
    "export class Clock { tick() { return alpha; } }",
    "export const { p, q: qAlias } = { p: 1, q: 2 };"
  ].join("\n");

  const res = transformModule("src/sample.js", sample);
  assert.deepEqual(res.deps, ["src/dep.js"]);
  assert.doesNotMatch(res.code, /^\s*import\s+/m);
  assert.doesNotMatch(res.code, /^\s*export\s+/m);
  assert.match(res.code, /__exp\.GLSL\s*=\s*GLSL;/);
  assert.match(res.code, /__exp\.compute\s*=\s*compute;/);
  assert.match(res.code, /__exp\.Clock\s*=\s*Clock;/);
  assert.match(res.code, /__exp\.p\s*=\s*p;/);
  assert.match(res.code, /__exp\.qAlias\s*=\s*qAlias;/);

  // Execute transformed module inside vm.Script to verify runtime semantics
  const wrapped = `(function (__exp, __req) {\n${res.code}\n})`;
  const fn = new vm.Script(wrapped).runInNewContext({});
  const exp = {};
  fn(exp, (id) => {
    assert.equal(id, "src/dep.js");
    return { alpha: 10, beta: 3 };
  });
  assert.equal(exp.compute(8), 7);
  assert.equal(new exp.Clock().tick(), 10);
  assert.equal(exp.p, 1);
  assert.equal(exp.qAlias, 2);
  assert.equal(exp.RE.test("export const"), true);

  // Rejects forbidden export default, export let, dynamic import()
  assert.throws(() => transformModule("src/bad1.js", "export default 42;"), /export default/);
  assert.throws(() => transformModule("src/bad2.js", "export let x = 1;"), /export let/);
  assert.throws(() => transformModule("src/bad3.js", "const p = import('./a.js');"), /Dynamic import/);
});

test("scripts/bundle.mjs builds standalone dist/carillon.html when full module graph is present", async (t) => {
  const rendererPath = path.join(ROOT_DIR, "src", "render", "renderer.js");
  if (!fs.existsSync(rendererPath)) {
    t.skip("src/render/renderer.js not yet written by jimmy-2");
    return;
  }

  const outPath = path.join(ROOT_DIR, "dist", "carillon.html");
  const res = bundleCarillon({ rootDir: ROOT_DIR, outPath });
  assert.ok(res.moduleCount >= 15, `Expected >= 15 bundled modules, got ${res.moduleCount}`);
  assert.ok(res.byteLength > 10_000 && res.byteLength < 500 * 1024);

  const html = fs.readFileSync(outPath, "utf8");
  assert.match(html, /<style>[\s\S]*<\/style>/);
  assert.match(html, /<script>\s*\(function \(\) \{/);
  assert.equal(/<script[^>]+type=["']module["']/i.test(html), false);
  assert.equal(/<link[^>]+rel=["']stylesheet["']/i.test(html), false);
  assert.match(html, /script-src 'unsafe-inline'; style-src 'unsafe-inline'/);

  // Extract inline script body, confirm clean parse AND execute IIFE across all 30 modules
  const scriptMatch = html.match(/<script>\n([\s\S]*?)\n  <\/script>/);
  assert.ok(scriptMatch, "Expected classic inline <script> block in dist/carillon.html");
  const bundleScript = new vm.Script(scriptMatch[1], { filename: "dist/carillon.html" });
  const vmSandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map,
    Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array,
    ArrayBuffer, DataView, Promise, Error, TypeError, RangeError, JSON,
    TextEncoder, TextDecoder, URL, URLSearchParams,
    performance: { now: () => 0 }, setTimeout, clearTimeout,
    atob: globalThis.atob, btoa: globalThis.btoa
  };
  vmSandbox.globalThis = vmSandbox;
  bundleScript.runInNewContext(vmSandbox);
  assert.match(scriptMatch[1], /`#version 300 es\n/, "GLSL #version 300 es must remain on line 1");

  // Verify serve.mjs serves /dist/carillon.html with BUNDLE_CSP cleanly
  const server = createCarillonServer(ROOT_DIR);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const bRes = await httpRequest({ server, port, reqPath: "/dist/carillon.html" });
    assert.equal(bRes.status, 200);
    assert.equal(bRes.headers["content-security-policy"], BUNDLE_CSP);
    assert.equal(bRes.headers["content-type"], "text/html; charset=utf-8");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
