/**
 * CARILLON v1.0 — Zero-Dependency Single-File Classic-Script IIFE Bundler
 * Compiles index.html + styles.css + src/** into standalone dist/carillon.html.
 *
 * Uses a deterministic JS state-machine tokenizer (tracking comments, quotes,
 * nested `${...}` template literals, regex literals, and brace depth) so ONLY
 * top-level ES module `import` / `export` statements are rewritten into a
 * static `__mods` / `__req` module registry wrapped in a classic IIFE.
 *
 * Opens cleanly under Chrome `file://` with ZERO ES modules, ZERO external URLs,
 * ZERO XSS sinks, and built-in `new vm.Script()` compile verification.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BUNDLE_BYTES = 750 * 1024; // v1.1 bundles pure-JS offline WAV synth + Arm B shaders + Card Veil
const SVG_NS_URI = "http://www.w3.org/2000/svg";

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "else",
  "do",
  "yield",
  "await",
  "instanceof"
]);

const REGEX_PREV_PUNCT = new Set([
  "(", "[", "{", ",", ";", ":", "?", "=", "!", "&", "|", "^", "~",
  "+", "-", "*", "%", "<", ">", "==", "!=", "===", "!==", "<=", ">=",
  "&&", "||", "??", "+=", "-=", "*=", "/=", "%=", "=>", "..."
]);

function isIdentStart(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

/**
 * Deterministic JS lexer/tokenizer.
 * Produces flat tokens with { type, value, start, end, depth }.
 * Handles comments, strings, nested template expressions `${...}`, and regex literals.
 */
export function tokenizeJs(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let braceDepth = 0;
  // Stack of template expression brace depths to resume template tails on matching `}`
  const templateBraceStack = [];
  let prevSig = null;

  function canStartRegex() {
    if (!prevSig) return true;
    if (prevSig.type === "ident") return REGEX_PREV_KEYWORDS.has(prevSig.value);
    if (prevSig.type === "punct") {
      if (prevSig.value === ")" || prevSig.value === "]" || prevSig.value === "++" || prevSig.value === "--") {
        return false;
      }
      return REGEX_PREV_PUNCT.has(prevSig.value) || prevSig.value === "}";
    }
    return false;
  }

  function scanTemplateChunk(startIdx, openChar) {
    let j = startIdx + 1;
    while (j < len) {
      const c = source[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "`") {
        const end = j + 1;
        const tok = {
          type: "template",
          value: source.slice(startIdx, end),
          start: startIdx,
          end,
          depth: braceDepth
        };
        tokens.push(tok);
        prevSig = tok;
        return end;
      }
      if (c === "$" && source[j + 1] === "{") {
        const end = j + 2;
        const tok = {
          type: "template_head",
          value: source.slice(startIdx, end),
          start: startIdx,
          end,
          depth: braceDepth
        };
        tokens.push(tok);
        templateBraceStack.push(braceDepth);
        braceDepth += 1;
        prevSig = { type: "punct", value: "{" };
        return end;
      }
      j += 1;
    }
    throw new Error(`Unterminated template literal starting at offset ${startIdx} (${openChar})`);
  }

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === "/" && source[i + 1] === "/") {
      const start = i;
      i += 2;
      while (i < len && source[i] !== "\n") i += 1;
      tokens.push({ type: "comment", value: source.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // Multi-line comment
    if (ch === "/" && source[i + 1] === "*") {
      const start = i;
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i = Math.min(len, i + 2);
      tokens.push({ type: "comment", value: source.slice(start, i), start, end: i, depth: braceDepth });
      continue;
    }

    // String literal ('...' or "...")
    if (ch === "'" || ch === "\"") {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < len) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      const tok = { type: "string", value: source.slice(start, i), start, end: i, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      continue;
    }

    // Template literal start
    if (ch === "`") {
      i = scanTemplateChunk(i, "`");
      continue;
    }

    // Closing brace: may close a template `${...}` expression!
    if (ch === "}") {
      const nextDepth = Math.max(0, braceDepth - 1);
      if (templateBraceStack.length > 0 && templateBraceStack[templateBraceStack.length - 1] === nextDepth) {
        templateBraceStack.pop();
        braceDepth = nextDepth;
        i = scanTemplateChunk(i, "}");
        continue;
      }
      braceDepth = nextDepth;
      const tok = { type: "punct", value: "}", start: i, end: i + 1, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      i += 1;
      continue;
    }

    if (ch === "{") {
      const tok = { type: "punct", value: "{", start: i, end: i + 1, depth: braceDepth };
      braceDepth += 1;
      tokens.push(tok);
      prevSig = tok;
      i += 1;
      continue;
    }

    // Regex literal vs division operator
    if (ch === "/" && canStartRegex()) {
      const start = i;
      i += 1;
      let inCharClass = false;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          i += 2;
          continue;
        }
        if (c === "[") {
          inCharClass = true;
          i += 1;
          continue;
        }
        if (c === "]") {
          inCharClass = false;
          i += 1;
          continue;
        }
        if (c === "/" && !inCharClass) {
          i += 1;
          while (i < len && isIdentStart(source[i])) i += 1;
          break;
        }
        i += 1;
      }
      const tok = { type: "regex", value: source.slice(start, i), start, end: i, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(source[i])) i += 1;
      const tok = { type: "ident", value: source.slice(start, i), start, end: i, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      continue;
    }

    // Number literal
    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1]))) {
      const start = i;
      i += 1;
      while (i < len && (isIdentPart(source[i]) || source[i] === ".")) {
        if ((source[i] === "e" || source[i] === "E") && (source[i + 1] === "+" || source[i + 1] === "-")) {
          i += 2;
        } else {
          i += 1;
        }
      }
      const tok = { type: "number", value: source.slice(start, i), start, end: i, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      continue;
    }

    // Multi-char punctuation
    const three = source.slice(i, i + 3);
    if (three === "===" || three === "!==" || three === "...") {
      const tok = { type: "punct", value: three, start: i, end: i + 3, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === "==" || two === "!=" || two === "<=" || two === ">=" ||
      two === "&&" || two === "||" || two === "??" || two === "=>" ||
      two === "++" || two === "--" || two === "+=" || two === "-=" ||
      two === "*=" || two === "/=" || two === "%="
    ) {
      const tok = { type: "punct", value: two, start: i, end: i + 2, depth: braceDepth };
      tokens.push(tok);
      prevSig = tok;
      i += 2;
      continue;
    }

    const tok = { type: "punct", value: ch, start: i, end: i + 1, depth: braceDepth };
    tokens.push(tok);
    prevSig = tok;
    i += 1;
  }

  return tokens;
}

function unquoteString(strTokVal) {
  return strTokVal.slice(1, -1);
}

function resolveModuleId(fromModId, specifier) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    throw new Error(`Disallowed non-relative import "${specifier}" in ${fromModId}`);
  }
  const fromDir = path.posix.dirname(fromModId);
  const resolved = path.posix.normalize(path.posix.join(fromDir, specifier));
  if (!resolved.startsWith("src/")) {
    throw new Error(`Import "${specifier}" in ${fromModId} escapes src/ -> "${resolved}"`);
  }
  return resolved;
}

function parseSpecifierList(sigTokens, startIdx) {
  // sigTokens[startIdx] === '{'
  const specs = [];
  let idx = startIdx + 1;
  while (idx < sigTokens.length && sigTokens[idx].value !== "}") {
    if (sigTokens[idx].value === ",") {
      idx += 1;
      continue;
    }
    const localOrImported = sigTokens[idx].value;
    idx += 1;
    let alias = localOrImported;
    if (idx < sigTokens.length && sigTokens[idx].type === "ident" && sigTokens[idx].value === "as") {
      idx += 1;
      alias = sigTokens[idx].value;
      idx += 1;
    }
    specs.push({ original: localOrImported, alias });
  }
  if (idx >= sigTokens.length || sigTokens[idx].value !== "}") {
    throw new Error("Unterminated specifier list in import/export");
  }
  return { specs, endIdx: idx };
}

function extractBindingNamesFromPattern(sigTokens, startIdx) {
  // Extracts identifiers bound by const/let/var pattern (identifier, { a, b: c }, [a, b])
  const names = [];
  let idx = startIdx;

  function parsePattern() {
    const t = sigTokens[idx];
    if (!t) return;
    if (t.type === "ident") {
      names.push(t.value);
      idx += 1;
      return;
    }
    if (t.value === "{") {
      idx += 1;
      while (idx < sigTokens.length && sigTokens[idx].value !== "}") {
        if (sigTokens[idx].value === ",") {
          idx += 1;
          continue;
        }
        if (sigTokens[idx].value === "...") {
          idx += 1;
          if (sigTokens[idx] && sigTokens[idx].type === "ident") {
            names.push(sigTokens[idx].value);
            idx += 1;
          }
          continue;
        }
        const keyTok = sigTokens[idx];
        idx += 1;
        if (sigTokens[idx] && sigTokens[idx].value === ":") {
          idx += 1;
          parsePattern();
        } else if (keyTok.type === "ident") {
          names.push(keyTok.value);
        }
        if (sigTokens[idx] && sigTokens[idx].value === "=") {
          idx += 1;
          skipInitializerExpr();
        }
      }
      if (sigTokens[idx] && sigTokens[idx].value === "}") idx += 1;
      return;
    }
    if (t.value === "[") {
      idx += 1;
      while (idx < sigTokens.length && sigTokens[idx].value !== "]") {
        if (sigTokens[idx].value === ",") {
          idx += 1;
          continue;
        }
        if (sigTokens[idx].value === "...") {
          idx += 1;
        }
        parsePattern();
        if (sigTokens[idx] && sigTokens[idx].value === "=") {
          idx += 1;
          skipInitializerExpr();
        }
      }
      if (sigTokens[idx] && sigTokens[idx].value === "]") idx += 1;
    }
  }

  function skipInitializerExpr() {
    let p = 0;
    let b = 0;
    let k = 0;
    while (idx < sigTokens.length) {
      const v = sigTokens[idx].value;
      if (v === "(") p += 1;
      else if (v === ")") {
        if (p === 0) break;
        p -= 1;
      } else if (v === "[") b += 1;
      else if (v === "]") {
        if (b === 0) break;
        b -= 1;
      } else if (v === "{") k += 1;
      else if (v === "}") {
        if (k === 0) break;
        k -= 1;
      } else if (p === 0 && b === 0 && k === 0 && (v === "," || v === ";")) {
        break;
      }
      idx += 1;
    }
  }

  // Handle comma-separated declarations: export const A = 1, B = 2;
  while (idx < sigTokens.length) {
    parsePattern();
    if (sigTokens[idx] && sigTokens[idx].value === "=") {
      idx += 1;
      skipInitializerExpr();
    }
    if (sigTokens[idx] && sigTokens[idx].value === ",") {
      idx += 1;
      continue;
    }
    break;
  }

  return names;
}

/**
 * Rewrite a single ES module into a CommonJS-like factory body using `__exp` and `__req`.
 * Returns { deps: string[], code: string }.
 */
export function transformModule(modId, source) {
  const allTokens = tokenizeJs(source);
  const sig = allTokens.filter((t) => t.type !== "comment");

  // Reject dynamic import() anywhere
  for (let k = 0; k < sig.length - 1; k += 1) {
    if (sig[k].type === "ident" && sig[k].value === "import" && sig[k + 1].value === "(") {
      throw new Error(`Dynamic import() is forbidden by bundler contract in ${modId}`);
    }
  }

  const deps = [];
  const edits = []; // { start, end, replacement }
  const deferredExports = []; // { exportedName, localName }
  let reexportCounter = 0;

  let i = 0;
  while (i < sig.length) {
    const tok = sig[i];

    // Only consider top-level statements (depth === 0)
    if (tok.depth !== 0) {
      i += 1;
      continue;
    }

    // Skip member property names like obj.export or obj.import
    if (i > 0 && sig[i - 1].value === ".") {
      i += 1;
      continue;
    }

    if (tok.type === "ident" && tok.value === "import") {
      const stmtStart = tok.start;
      const next = sig[i + 1];
      if (!next) break;

      let replacement = "";
      let endTokenIdx = i;

      if (next.type === "string") {
        // import "./side-effect.js";
        const depId = resolveModuleId(modId, unquoteString(next.value));
        deps.push(depId);
        replacement = `__req(${JSON.stringify(depId)});`;
        endTokenIdx = i + 1;
      } else if (next.value === "*") {
        // import * as ns from "./x.js";
        const nsName = sig[i + 3].value;
        const fromStr = sig[i + 5];
        const depId = resolveModuleId(modId, unquoteString(fromStr.value));
        deps.push(depId);
        replacement = `const ${nsName} = __req(${JSON.stringify(depId)});`;
        endTokenIdx = i + 5;
      } else if (next.value === "{") {
        // import { a, b as c } from "./x.js";
        const { specs, endIdx } = parseSpecifierList(sig, i + 1);
        const fromStr = sig[endIdx + 2];
        const depId = resolveModuleId(modId, unquoteString(fromStr.value));
        deps.push(depId);
        const bindings = specs.map((s) => (s.original === s.alias ? s.original : `${s.original}: ${s.alias}`));
        replacement = `const { ${bindings.join(", ")} } = __req(${JSON.stringify(depId)});`;
        endTokenIdx = endIdx + 2;
      } else {
        throw new Error(`Unsupported default/mixed import in ${modId} near "${next.value}" (named imports only!)`);
      }

      if (sig[endTokenIdx + 1] && sig[endTokenIdx + 1].value === ";") {
        endTokenIdx += 1;
      }
      edits.push({ start: stmtStart, end: sig[endTokenIdx].end, replacement });
      i = endTokenIdx + 1;
      continue;
    }

    if (tok.type === "ident" && tok.value === "export") {
      const stmtStart = tok.start;
      const next = sig[i + 1];
      if (!next) break;

      if (next.type === "ident" && next.value === "default") {
        throw new Error(`Forbidden 'export default' in ${modId} (named exports only!)`);
      }

      if (next.value === "*") {
        // export * from "./x.js";
        const fromStr = sig[i + 3];
        const depId = resolveModuleId(modId, unquoteString(fromStr.value));
        deps.push(depId);
        let endTokenIdx = i + 3;
        if (sig[endTokenIdx + 1] && sig[endTokenIdx + 1].value === ";") endTokenIdx += 1;
        edits.push({
          start: stmtStart,
          end: sig[endTokenIdx].end,
          replacement: `Object.assign(__exp, __req(${JSON.stringify(depId)}));`
        });
        i = endTokenIdx + 1;
        continue;
      }

      if (next.value === "{") {
        const { specs, endIdx } = parseSpecifierList(sig, i + 1);
        const after = sig[endIdx + 1];
        if (after && after.type === "ident" && after.value === "from") {
          // export { a, b as c } from "./x.js";
          const fromStr = sig[endIdx + 2];
          const depId = resolveModuleId(modId, unquoteString(fromStr.value));
          deps.push(depId);
          let endTokenIdx = endIdx + 2;
          if (sig[endTokenIdx + 1] && sig[endTokenIdx + 1].value === ";") endTokenIdx += 1;
          reexportCounter += 1;
          const tmp = `__re_${reexportCounter}`;
          const assigns = specs.map((s) => `__exp.${s.alias} = ${tmp}.${s.original};`).join(" ");
          edits.push({
            start: stmtStart,
            end: sig[endTokenIdx].end,
            replacement: `const ${tmp} = __req(${JSON.stringify(depId)}); ${assigns}`
          });
          i = endTokenIdx + 1;
          continue;
        }
        // export { a, b as c };
        let endTokenIdx = endIdx;
        if (sig[endTokenIdx + 1] && sig[endTokenIdx + 1].value === ";") endTokenIdx += 1;
        const assigns = specs.map((s) => `__exp.${s.alias} = ${s.original};`).join(" ");
        edits.push({ start: stmtStart, end: sig[endTokenIdx].end, replacement: assigns });
        i = endTokenIdx + 1;
        continue;
      }

      if (next.type === "ident" && next.value === "async" && sig[i + 2] && sig[i + 2].value === "function") {
        const fnName = sig[i + 3].value;
        deferredExports.push({ exportedName: fnName, localName: fnName });
        edits.push({ start: stmtStart, end: next.start, replacement: "" });
        i += 4;
        continue;
      }

      if (next.type === "ident" && (next.value === "function" || next.value === "class")) {
        const declName = sig[i + 2].value;
        deferredExports.push({ exportedName: declName, localName: declName });
        edits.push({ start: stmtStart, end: next.start, replacement: "" });
        i += 3;
        continue;
      }

      if (next.type === "ident" && (next.value === "const" || next.value === "let" || next.value === "var")) {
        if (next.value === "let") {
          throw new Error(`Forbidden 'export let' in ${modId} (immutable named exports only!)`);
        }
        const boundNames = extractBindingNamesFromPattern(sig, i + 2);
        for (const n of boundNames) {
          deferredExports.push({ exportedName: n, localName: n });
        }
        edits.push({ start: stmtStart, end: next.start, replacement: "" });
        i += 2;
        continue;
      }

      throw new Error(`Unsupported export form in ${modId} near "${next.value}"`);
    }

    i += 1;
  }

  // Apply edits back-to-front
  let out = source;
  for (let e = edits.length - 1; e >= 0; e -= 1) {
    const { start, end, replacement } = edits[e];
    out = out.slice(0, start) + replacement + out.slice(end);
  }

  if (deferredExports.length > 0) {
    const tail = deferredExports.map((x) => `__exp.${x.exportedName} = ${x.localName};`).join("\n");
    out = `${out}\n${tail}\n`;
  }

  return { deps, code: compactJsPreservingTokens(out, modId) };
}

function needsHorizontalSpace(prev, tok) {
  const prevWord = prev.type === "ident" || prev.type === "number";
  const nextWord = tok.type === "ident" || tok.type === "number";
  if (prevWord && nextWord) return true;
  if (prev.type === "ident" && tok.type === "regex") return true;
  if (prev.type === "number" && tok.value === ".") return true;
  if (prev.type === "punct" && tok.type === "punct") {
    const a = prev.value[prev.value.length - 1];
    const b = tok.value[0];
    if ((a === "+" && b === "+") || (a === "-" && b === "-")) return true;
    if (a === "/" && (b === "/" || b === "*")) return true;
    if (a === "<" && b === "!") return true;
  }
  return false;
}

function compactGlslInner(inner) {
  const noBlock = inner.replace(/\/\*[\s\S]*?\*\//g, "");
  const lines = noBlock
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line.length > 0);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith("#")) {
      out.push(`${line}\n`);
    } else {
      out.push(`${line}\n`);
    }
  }
  return out.join("");
}

function compactGlslTemplate(rawTemplateToken, isShaderModule, tokType) {
  const isVersionStart =
    rawTemplateToken.startsWith("`#version 300 es") ||
    rawTemplateToken.startsWith("`\n#version 300 es");
  if (!isVersionStart && !isShaderModule) {
    return rawTemplateToken;
  }
  const openDelim = rawTemplateToken[0]; // ` or }
  const closeDelim = tokType === "template_head" ? "${" : "`";
  const inner = rawTemplateToken.slice(1, rawTemplateToken.length - closeDelim.length);
  const compacted = compactGlslInner(inner);
  if (isVersionStart && !compacted.startsWith("#version 300 es")) {
    return rawTemplateToken;
  }
  return openDelim + compacted + closeDelim;
}

const NO_ASI_AFTER_PUNCT = new Set([
  ";", "{", ",", "(", "[", ".", "=", ":", "?", "&&", "||", "??", "=>",
  "===", "!==", "==", "!=", "<=", ">=", "<", ">", "*", "%", "+=", "-=", "*=", "/=", "%="
]);
const NO_ASI_BEFORE_PUNCT = new Set([
  ")", "]", "}", ",", ";", "&&", "||", "??", ":", "?"
]);
const RESTRICTED_ASI_KEYWORDS = new Set([
  "return", "throw", "break", "continue", "yield", "debugger"
]);

/**
 * Strip JS comments and redundant inter-token indentation/whitespace while
 * emitting every non-comment token verbatim (safely trimming GLSL #version 300 es
 * shader comments/indentation) and preserving line breaks wherever ASI could trigger.
 */
export function compactJsPreservingTokens(source, modId = "") {
  const isShaderModule = typeof modId === "string" && modId.endsWith("/shaders.js");
  const tokens = tokenizeJs(source);
  const sig = tokens.filter((t) => t.type !== "comment");
  if (sig.length === 0) return "";

  const parts = [];
  for (let i = 0; i < sig.length; i += 1) {
    const tok = sig[i];
    if (i > 0) {
      const prev = sig[i - 1];
      const gap = source.slice(prev.end, tok.start);
      if (gap.includes("\n")) {
        const prevRestricted =
          (prev.type === "ident" && RESTRICTED_ASI_KEYWORDS.has(prev.value)) ||
          (prev.type === "punct" && (prev.value === "++" || prev.value === "--"));
        const safeNoNewline =
          !prevRestricted &&
          ((prev.type === "punct" && NO_ASI_AFTER_PUNCT.has(prev.value)) ||
            (tok.type === "punct" && NO_ASI_BEFORE_PUNCT.has(tok.value)));
        if (safeNoNewline) {
          if (needsHorizontalSpace(prev, tok)) parts.push(" ");
        } else {
          parts.push("\n");
        }
      } else if (gap.length > 0 && needsHorizontalSpace(prev, tok)) {
        parts.push(" ");
      }
    }
    const raw = source.slice(tok.start, tok.end);
    parts.push(
      tok.type === "template" || tok.type === "template_head"
        ? compactGlslTemplate(raw, isShaderModule, tok.type)
        : raw
    );
  }
  return parts.join("");
}

function compactCss(css) {
  // Strip block comments and redundant whitespace while preserving spaces inside calc() & strings
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return noComments
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .replace(/\s*([{};])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/,\s+/g, ",");
}

function scanSecurityViolations(jsCode, htmlCode) {
  const errors = [];

  // 1. Check JS tokens for zero residual top-level import/export keywords
  const tokens = tokenizeJs(jsCode);
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === "ident" && t.depth === 0 && (t.value === "import" || t.value === "export")) {
      errors.push(`Residual top-level "${t.value}" keyword found at offset ${t.start}`);
    }
  }

  // 2. Check forbidden XSS / dynamic eval sinks (in code, not inside comments)
  const forbiddenPatterns = [
    { name: "innerHTML", re: /\binnerHTML\b/ },
    { name: "outerHTML", re: /\bouterHTML\b/ },
    { name: "insertAdjacentHTML", re: /\binsertAdjacentHTML\b/ },
    { name: "document.write", re: /\bdocument\.write\b/ },
    { name: "eval(", re: /\beval\s*\(/ },
    { name: "new Function", re: /\bnew\s+Function\b/ }
  ];
  const codeOnly = tokens
    .filter((t) => t.type !== "comment")
    .map((t) => t.value)
    .join(" ");
  for (const fp of forbiddenPatterns) {
    if (fp.re.test(codeOnly)) {
      errors.push(`Forbidden security sink detected in bundle: ${fp.name}`);
    }
  }

  // 3. Check zero external http:// or https:// URLs except SVG namespace URI
  const urlRe = /https?:\/\/[^\s"'`)<>]+/gi;
  for (const m of htmlCode.matchAll(urlRe)) {
    if (m[0] !== SVG_NS_URI) {
      errors.push(`Forbidden external URL detected in dist/carillon.html: ${m[0]}`);
    }
  }

  // 4. Verify zero external script/link tags or ES module tags remain in HTML
  if (/<script[^>]+type\s*=\s*["']module["']/i.test(htmlCode)) {
    errors.push("Forbidden <script type=\"module\"> remains in dist/carillon.html");
  }
  if (/<script[^>]+src\s*=/i.test(htmlCode)) {
    errors.push("External <script src=...> remains in dist/carillon.html");
  }
  if (/<link[^>]+rel\s*=\s*["']stylesheet["']/i.test(htmlCode)) {
    errors.push("External <link rel=\"stylesheet\"> remains in dist/carillon.html");
  }

  return errors;
}

export function bundleCarillon({
  rootDir = DEFAULT_ROOT,
  entryId = "src/app.js",
  outPath = path.join(rootDir, "dist", "carillon.html")
} = {}) {
  const indexHtmlPath = path.join(rootDir, "index.html");
  const stylesCssPath = path.join(rootDir, "styles.css");

  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const stylesCss = fs.readFileSync(stylesCssPath, "utf8");

  // DFS topological sort from entryId
  const visiting = new Set();
  const visited = new Set();
  const ordered = []; // Array<{ id, code }>

  function visit(modId) {
    if (visited.has(modId)) return;
    if (visiting.has(modId)) {
      throw new Error(`Circular dependency detected involving ${modId}`);
    }
    visiting.add(modId);
    const fullPath = path.join(rootDir, ...modId.split("/"));
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing module file referenced in bundle graph: ${modId} (${fullPath})`);
    }
    const raw = fs.readFileSync(fullPath, "utf8");
    const { deps, code } = transformModule(modId, raw);
    for (const dep of deps) {
      visit(dep);
    }
    visiting.delete(modId);
    visited.add(modId);
    ordered.push({ id: modId, code });
  }

  visit(entryId);

  const chunks = [];
  chunks.push("(function () {");
  chunks.push("  \"use strict\";");
  chunks.push("  const __mods = Object.create(null);");
  chunks.push("  const __cache = Object.create(null);");
  chunks.push("  function __req(id) {");
  chunks.push("    if (__cache[id]) return __cache[id].exports;");
  chunks.push("    if (!__mods[id]) throw new Error(\"Unknown module: \" + id);");
  chunks.push("    const m = { exports: Object.create(null) };");
  chunks.push("    __cache[id] = m;");
  chunks.push("    __mods[id](m.exports, __req);");
  chunks.push("    return m.exports;");
  chunks.push("  }");
  for (const mod of ordered) {
    chunks.push(`  __mods[${JSON.stringify(mod.id)}] = function (__exp, __req) {\n${mod.code}\n  };`);
  }
  chunks.push(`  __req(${JSON.stringify(entryId)});`);
  chunks.push("})();");

  const bundledJs = chunks.join("\n");

  // Compile-only verification via Node vm.Script (catches any syntax error immediately!)
  new vm.Script(bundledJs, { filename: "dist/carillon.bundle.js" });

  // Escape any </script inside JS literals and </style inside CSS
  const safeJsForHtml = bundledJs.replace(/<\/script/gi, "<\\/script");
  const safeCssForHtml = compactCss(stylesCss).replace(/<\/style/gi, "<\\/style");

  const standaloneCsp =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; base-uri 'none'; form-action 'none';\">";

  let outHtml = indexHtml;

  const cspMetaRe = /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i;
  if (!cspMetaRe.test(outHtml)) {
    throw new Error("Expected Content-Security-Policy <meta> tag in index.html");
  }
  outHtml = outHtml.replace(cspMetaRe, standaloneCsp);

  const cssLinkRe = /<link\s+rel=["']stylesheet["']\s+href=["']\.\/styles\.css["']\s*\/?>/i;
  if (!cssLinkRe.test(outHtml)) {
    throw new Error("Expected <link rel=\"stylesheet\" href=\"./styles.css\"> in index.html");
  }
  outHtml = outHtml.replace(cssLinkRe, () => `<style>\n${safeCssForHtml}\n  </style>`);

  const scriptTagRe = /<script\s+type=["']module["']\s+src=["']\.\/src\/app\.js["']\s*><\/script>/i;
  if (!scriptTagRe.test(outHtml)) {
    throw new Error("Expected <script type=\"module\" src=\"./src/app.js\"></script> in index.html");
  }
  outHtml = outHtml.replace(scriptTagRe, () => `<script>\n${safeJsForHtml}\n  </script>`);

  const violations = scanSecurityViolations(bundledJs, outHtml);
  if (violations.length > 0) {
    throw new Error(`Bundle self-checks failed:\n- ${violations.join("\n- ")}`);
  }

  const byteLength = Buffer.byteLength(outHtml, "utf8");
  if (byteLength > MAX_BUNDLE_BYTES) {
    throw new Error(`Bundle size ${byteLength} B exceeds ${MAX_BUNDLE_BYTES} B sanity ceiling`);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outHtml, "utf8");

  return {
    outPath,
    moduleCount: ordered.length,
    modules: ordered.map((m) => m.id),
    byteLength
  };
}

const isDirectEntry =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const result = bundleCarillon();
  console.log(
    `Bundled ${result.moduleCount} modules -> ${result.outPath} (${(result.byteLength / 1024).toFixed(1)} KiB)`
  );
}
