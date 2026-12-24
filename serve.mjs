/**
 * CARILLON v1.0 — Hardened 127.0.0.1 Local Loopback HTTP Server
 * Zero external dependencies. Strict CSP, safe MIME allowlist,
 * anti-path-traversal & symlink escape rejection (TC-6.4 / MC-32b).
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = Number(process.env.CARILLON_PORT) || 4173;

export const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
});

export const STRICT_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const BUNDLE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function securityHeaders(isBundleHtml = false) {
  return {
    "Content-Security-Policy": isBundleHtml ? BUNDLE_CSP : STRICT_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cache-Control": "no-store"
  };
}

function sendError(res, statusCode, message) {
  const body = `${statusCode} ${message}\n`;
  res.writeHead(statusCode, {
    ...securityHeaders(false),
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

const ALLOWED_EXACT_PATHS = new Set([
  "/index.html",
  "/styles.css",
  "/dist/carillon.html"
]);

function isAllowedServePath(normalizedRel) {
  if (ALLOWED_EXACT_PATHS.has(normalizedRel)) return true;
  if (normalizedRel.startsWith("/src/") && normalizedRel.endsWith(".js")) return true;
  return false;
}

/**
 * Resolve a request URL pathname strictly inside rootDir.
 * Rejects path traversal (encoded or raw), null bytes, backslashes, dotfiles,
 * symlinks, any realpath escaping rootDir, and paths outside the strict app allowlist.
 */
export function resolveSafeFilePath(rawUrl, rootDir = DEFAULT_ROOT) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return { ok: false, status: 400, reason: "invalid_url" };
  }

  const qIdx = rawUrl.indexOf("?");
  const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

  if (rawPath === "/favicon.ico") {
    return { ok: true, status: 204, noContent: true };
  }

  // Reject raw null bytes, backslashes, or encoded dot-dot / backslash / null BEFORE decode
  if (
    rawPath.includes("\0") ||
    rawPath.includes("\\") ||
    /%00/i.test(rawPath) ||
    /%5c/i.test(rawPath) ||
    /(^|\/)\.\.(\/|$)/.test(rawPath) ||
    /%2e%2e/i.test(rawPath)
  ) {
    return { ok: false, status: 403, reason: "forbidden_path" };
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { ok: false, status: 400, reason: "malformed_uri" };
  }

  if (
    !decoded.startsWith("/") ||
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.includes("..")
  ) {
    return { ok: false, status: 403, reason: "traversal_rejected" };
  }

  const normalizedRel = decoded === "/" ? "/index.html" : decoded;
  const segments = normalizedRel.split("/").filter(Boolean);
  for (const seg of segments) {
    if (seg === "." || seg === ".." || seg.startsWith(".")) {
      return { ok: false, status: 403, reason: "hidden_or_dot_segment" };
    }
  }

  const realRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(realRoot, "." + normalizedRel);
  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
    return { ok: false, status: 403, reason: "outside_root" };
  }

  // Check every intermediate path segment + target file for symlinks
  let walk = realRoot;
  for (const seg of segments) {
    walk = path.join(walk, seg);
    let lst;
    try {
      lst = fs.lstatSync(walk);
    } catch {
      return { ok: false, status: isAllowedServePath(normalizedRel) ? 404 : 403, reason: "not_found" };
    }
    if (lst.isSymbolicLink()) {
      return { ok: false, status: 403, reason: "symlink_rejected" };
    }
  }

  if (!isAllowedServePath(normalizedRel)) {
    return { ok: false, status: 403, reason: "disallowed_path" };
  }

  let stat;
  try {
    stat = fs.lstatSync(candidate);
  } catch {
    return { ok: false, status: 404, reason: "not_found" };
  }

  if (!stat.isFile()) {
    return { ok: false, status: 404, reason: "not_a_file" };
  }

  const realTarget = fs.realpathSync(candidate);
  if (!realTarget.startsWith(realRoot + path.sep)) {
    return { ok: false, status: 403, reason: "realpath_escape" };
  }

  const ext = path.extname(realTarget).toLowerCase();
  if (!Object.hasOwn(MIME_TYPES, ext)) {
    return { ok: false, status: 403, reason: "disallowed_extension" };
  }

  const isBundleHtml = normalizedRel === "/dist/carillon.html";
  return {
    ok: true,
    filePath: realTarget,
    mimeType: MIME_TYPES[ext],
    size: stat.size,
    isBundleHtml
  };
}

export function handleCarillonRequest(req, res, rootDir = DEFAULT_ROOT) {
  const method = (req.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    sendError(res, 405, "Method Not Allowed");
    return;
  }

  const resolved = resolveSafeFilePath(req.url || "/", rootDir);
  if (!resolved.ok) {
    sendError(res, resolved.status, resolved.status === 404 ? "Not Found" : "Forbidden");
    return;
  }

  if (resolved.noContent) {
    res.writeHead(204, securityHeaders(false));
    res.end();
    return;
  }

  const headers = {
    ...securityHeaders(resolved.isBundleHtml),
    "Content-Type": resolved.mimeType,
    "Content-Length": resolved.size
  };

  if (method === "HEAD") {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  try {
    const data = fs.readFileSync(resolved.filePath);
    headers["Content-Length"] = data.byteLength;
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    sendError(res, 500, "Internal Server Error");
  }
}

export function createCarillonServer(rootDir = DEFAULT_ROOT) {
  return http.createServer((req, res) => handleCarillonRequest(req, res, rootDir));
}

// Start CLI server only when invoked directly via `node serve.mjs`
const isDirectEntry =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const server = createCarillonServer(DEFAULT_ROOT);
  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : DEFAULT_PORT;
    console.log(`CARILLON observatory running at http://${DEFAULT_HOST}:${port}/`);
  });
}
